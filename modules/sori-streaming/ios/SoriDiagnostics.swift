import Foundation

/// A process-wide journal shared by the streaming module and the audio engine.
public final class SoriDiagnostics {
  public static let shared = SoriDiagnostics()

  private let queue = DispatchQueue(label: "sori.diagnostics", qos: .utility)
  private let slots = DispatchSemaphore(value: 1024)
  private let chunkLimit = 256 * 1024
  private let totalLimit = 12 * 1024 * 1024
  private let retentionMs: Double = 7 * 24 * 60 * 60 * 1000
  private var directory: URL?
  private var current: URL?
  private var currentSize = 0
  private var currentDay = 0
  private var sessionId = ""
  private var sequence = 0
  private var enabled = false
  private let stateLock = NSLock()
  private var accepting = false
  private var dropped = 0

  private init() {}

  public var isEnabled: Bool {
    stateLock.lock()
    defer { stateLock.unlock() }
    return accepting
  }

  func configure(directory: URL, sessionId: String, enabled: Bool) throws {
    stateLock.lock()
    accepting = false
    stateLock.unlock()
    try queue.sync {
      self.enabled = false
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      #if os(iOS)
      try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: directory.path)
      #endif
      var localDirectory = directory
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? localDirectory.setResourceValues(values)
      self.directory = directory
      if self.sessionId != sessionId {
        self.sessionId = sessionId
        sequence = 0
        current = nil
        currentSize = 0
      }
      prune(reserve: 0)
      self.enabled = enabled
    }
    stateLock.lock()
    accepting = enabled
    stateLock.unlock()
  }

  public func record(_ component: String, _ event: String, level: String = "info", fields: [String: Any] = [:]) {
    guard isEnabled else { return }
    guard slots.wait(timeout: .now()) == .success else {
      stateLock.lock()
      dropped += 1
      stateLock.unlock()
      return
    }
    let timestamp = Date().timeIntervalSince1970 * 1000
    queue.async {
      defer { self.slots.signal() }
      guard self.enabled else { return }
      self.sequence += 1
      self.stateLock.lock()
      let droppedBefore = self.dropped
      self.dropped = 0
      self.stateLock.unlock()
      let value: [String: Any] = [
        "timestampMs": timestamp, "sessionId": self.sessionId, "sequence": self.sequence,
        "component": component, "event": event, "level": level, "fields": fields, "droppedBefore": droppedBefore
      ]
      guard JSONSerialization.isValidJSONObject(value),
            var data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]),
            data.count < 16 * 1024 else { return }
      data.append(10)
      self.append(data, timestamp: timestamp)
    }
  }

  private func journalFiles() -> [URL] {
    guard let directory else { return [] }
    return ((try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.fileSizeKey, .contentModificationDateKey])) ?? [])
      .filter { $0.lastPathComponent.hasPrefix("journal-") && $0.pathExtension == "jsonl" }
      .sorted { $0.lastPathComponent < $1.lastPathComponent }
  }

  @discardableResult
  private func prune(reserve: Int) -> Bool {
    let cutoff = Date().timeIntervalSince1970 * 1000 - retentionMs
    var files: [(URL, Int)] = []
    for file in journalFiles() {
      let values = try? file.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
      let size = values?.fileSize ?? 0
      if let date = values?.contentModificationDate, date.timeIntervalSince1970 * 1000 < cutoff {
        if file == current { current = nil; currentSize = 0 }
        do {
          try FileManager.default.removeItem(at: file)
          continue
        } catch { }
      }
      files.append((file, size))
    }
    var total = files.reduce(0) { $0 + $1.1 }
    for (file, size) in files where total + reserve > totalLimit && file != current {
      do {
        try FileManager.default.removeItem(at: file)
        total -= size
      } catch { continue }
    }
    return total + reserve <= totalLimit
  }

  private func append(_ data: Data, timestamp: Double) {
    guard let directory else { return }
    let day = Int(timestamp / 86_400_000)
    if current == nil || currentSize + data.count > chunkLimit || currentDay != day {
      current = nil
      guard prune(reserve: chunkLimit) else { return }
      current = directory.appendingPathComponent("journal-\(Int64(timestamp))-\(UUID().uuidString).jsonl")
      currentSize = 0
      currentDay = day
    }
    guard let file = current else { return }
    do {
      if !FileManager.default.fileExists(atPath: file.path) {
        #if os(iOS)
        guard FileManager.default.createFile(atPath: file.path, contents: nil, attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]) else { return }
        #else
        guard FileManager.default.createFile(atPath: file.path, contents: nil) else { return }
        #endif
      }
      let handle = try FileHandle(forWritingTo: file)
      defer { try? handle.close() }
      try handle.seekToEnd()
      try handle.write(contentsOf: data)
      currentSize += data.count
    } catch {
      current = nil
    }
  }

  private func events() -> [[String: Any]] {
    let cutoff = Date().timeIntervalSince1970 * 1000 - retentionMs
    return journalFiles().flatMap { file -> [[String: Any]] in
      guard let text = try? String(contentsOf: file, encoding: .utf8) else { return [] }
      return text.split(separator: "\n").compactMap { line in
        guard let event = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any],
              let timestamp = event["timestampMs"] as? Double, timestamp >= cutoff else { return nil }
        return event
      }
    }.sorted {
      let a = $0["timestampMs"] as? Double ?? 0
      let b = $1["timestampMs"] as? Double ?? 0
      if a == b { return ($0["sequence"] as? Int ?? 0) < ($1["sequence"] as? Int ?? 0) }
      return a < b
    }
  }

  func summary() -> [String: Any] {
    queue.sync {
      prune(reserve: 0)
      let records = events()
      let errors = records.filter { $0["level"] as? String == "error" || $0["level"] as? String == "warn" }
      return [
        "eventCount": records.count, "errorCount": errors.count,
        "bytes": journalFiles().reduce(0) { $0 + ((try? $1.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) },
        "recentErrors": Array(errors.suffix(5).reversed()),
        "deviceModel": (records.last { $0["event"] as? String == "device_context" }?["fields"] as? [String: Any])?["model"] as? String ?? ""
      ]
    }
  }

  func export(to file: URL) throws {
    try queue.sync {
      prune(reserve: 0)
      let report: [String: Any] = [
        "schemaVersion": 1, "generatedAtMs": Date().timeIntervalSince1970 * 1000,
        "retentionDays": 7, "maxBytes": totalLimit, "events": events()
      ]
      let data = try JSONSerialization.data(withJSONObject: report, options: [.sortedKeys])
      try data.write(to: file, options: .atomic)
    }
  }

  func clear() throws {
    try queue.sync {
      current = nil
      currentSize = 0
      for file in journalFiles() { try FileManager.default.removeItem(at: file) }
    }
  }
}

import Foundation

public enum SoriAudioResumptionSignal {
  public static func recommendation(lifecycleValue: Int) -> Bool? {
    switch lifecycleValue {
    case 0: return false
    case 1: return true
    default: return nil
    }
  }
}

public struct SoriTrackTransitionObservation {
  private let startedAt: Double
  private var reportedWait = false

  public init(startedAt: Double) { self.startedAt = startedAt }

  public mutating func shouldReportWait(now: Double) -> Bool {
    guard !reportedWait, now - startedAt >= 5 else { return false }
    reportedWait = true
    return true
  }

  public func elapsedMs(now: Double) -> Double { max(0, now - startedAt) * 1000 }

  public static func hasStarted(positionMs: Double, playing: Bool) -> Bool {
    playing && positionMs.isFinite && positionMs >= 50
  }
}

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
  private var writer: FileHandle?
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
    var previous: [String: Any]?
    try queue.sync {
      self.enabled = false
      closeWriter()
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
        if enabled { previous = previousSessionContext(excluding: sessionId) }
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
    if let previous { record("system", "previous_session_context", fields: previous) }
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
        if file == current { closeWriter(); current = nil; currentSize = 0 }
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

  private func closeWriter() {
    try? writer?.close()
    writer = nil
  }

  private func previousSessionContext(excluding sessionId: String) -> [String: Any]? {
    var result: [String: Any] = [:]
    for file in journalFiles().suffix(2).reversed() {
      guard let text = try? String(contentsOf: file, encoding: .utf8) else { continue }
      for line in text.split(separator: "\n").reversed() {
        guard let event = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any],
              let session = event["sessionId"] as? String, session != sessionId else { continue }
        if result.isEmpty {
          result = [
            "previousSessionId": session, "lastEvent": event["event"] ?? "",
            "lastTimestampMs": event["timestampMs"] ?? 0
          ]
        }
        guard result["previousSessionId"] as? String == session else { continue }
        if result["lastPlayback"] == nil, (event["component"] as? String) == "queue_native",
           let fields = event["fields"] as? [String: Any], fields["state"] != nil {
          let keys: Set<String> = ["state", "intent", "positionMs", "occurrenceId", "generation", "sourceType", "reason"]
          result["lastPlayback"] = fields.filter { keys.contains($0.key) }
        }
        if result["lastLifecycleEvent"] == nil,
           let name = event["event"] as? String, ["native_foreground", "native_background", "state_changed"].contains(name) {
          result["lastLifecycleEvent"] = name
          result["lastAppState"] = (event["fields"] as? [String: Any])?["state"]
        }
        if result["lastPlayback"] != nil && result["lastLifecycleEvent"] != nil { return result }
      }
    }
    return result.isEmpty ? nil : result
  }

  private func append(_ data: Data, timestamp: Double) {
    guard let directory else { return }
    let day = Int(timestamp / 86_400_000)
    if current == nil || currentSize + data.count > chunkLimit || currentDay != day {
      closeWriter()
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
      if writer == nil {
        let handle = try FileHandle(forWritingTo: file)
        writer = handle
        try handle.seekToEnd()
      }
      try writer?.write(contentsOf: data)
      currentSize += data.count
    } catch {
      closeWriter()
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
      let records = events()
      let report: [String: Any] = [
        "schemaVersion": 2, "generatedAtMs": Date().timeIntervalSince1970 * 1000,
        "retentionDays": 7, "maxBytes": totalLimit, "events": records,
        "eventCount": records.count,
        "journalBytes": journalFiles().reduce(0) { $0 + ((try? $1.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) },
        "droppedEventsInWindow": records.reduce(0) { $0 + ($1["droppedBefore"] as? Int ?? 0) },
        "incidents": Self.incidents(in: records)
      ]
      let data = try JSONSerialization.data(withJSONObject: report, options: [.sortedKeys])
      try data.write(to: file, options: .atomic)
    }
  }

  // Windows reference the exported event stream. Repeated commands keep their
  // individual events without duplicating the surrounding playback timeline.
  static func incidents(in records: [[String: Any]]) -> [[String: Any]] {
    var groups: [[String: Any]] = []
    var latest: [String: Int] = [:]
    let window: Double = 30_000
    func commandKey(_ event: [String: Any], _ fields: [String: Any], _ sequenceKey: String) -> String? {
      guard let session = event["sessionId"] as? String, let player = fields["playerId"] as? String,
            let revision = fields["revision"] as? Int, let command = fields[sequenceKey] as? Int else { return nil }
      return "\(session)|\(player)|\(revision)|\(command)"
    }
    let disagreements = Set(records.compactMap { event -> String? in
      guard event["event"] as? String == "next_disagreement", let fields = event["fields"] as? [String: Any] else { return nil }
      return commandKey(event, fields, "commandSequence")
    })
    let commands = Set(records.compactMap { event -> String? in
      guard event["component"] as? String == "queue_native", event["event"] as? String == "command",
            let fields = event["fields"] as? [String: Any] else { return nil }
      return commandKey(event, fields, "commandSequence")
    })
    for event in records {
      guard let session = event["sessionId"] as? String, let component = event["component"] as? String,
            let name = event["event"] as? String, let timestamp = event["timestampMs"] as? Double,
            let sequence = event["sequence"] as? Int else { continue }
      let fields = event["fields"] as? [String: Any] ?? [:]
      let nextRejected = component == "queue_native" && name == "command" &&
        fields["command"] as? String == "next" && ["no_destination", "current_missing"].contains(fields["result"] as? String ?? "")
      let playInterrupted = component == "queue_native" && name == "command" &&
        fields["command"] as? String == "play" && fields["result"] as? String == "interrupted"
      let transitionOutcome = component == "queue_native" && name == "transition_outcome" &&
        fields["transitionReportedProblem"] as? Bool == true
      if name == "next_disagreement", let key = commandKey(event, fields, "commandSequence"), commands.contains(key) {
        continue
      }
      let disagreed = nextRejected && commandKey(event, fields, "commandSequence").map { disagreements.contains($0) } == true
      let warning = ["warn", "error"].contains(event["level"] as? String ?? "")
      guard nextRejected || playInterrupted || transitionOutcome || warning || name == "problem_marked" else { continue }
      let kind = nextRejected ? "next_unavailable" : (playInterrupted ? "play_interrupted" : name)
      let key = [session, component, kind, fields["fromOccurrenceId"] as? String ?? fields["occurrenceId"] as? String ?? fields["transferId"] as? String ?? "",
                 (fields["revision"] as? Int).map(String.init) ?? "", fields["result"] as? String ?? fields["reason"] as? String ?? fields["operation"] as? String ?? ""].joined(separator: "|")
      if let index = latest[key], let last = groups[index]["lastTimestampMs"] as? Double, timestamp - last <= window {
        groups[index]["attempts"] = (groups[index]["attempts"] as? Int ?? 1) + 1
        groups[index]["lastTimestampMs"] = timestamp
        groups[index]["lastSequence"] = sequence
        groups[index]["windowEndMs"] = timestamp + 15_000
        if disagreed { groups[index]["queueDisagreement"] = true }
      } else {
        latest[key] = groups.count
        groups.append([
          "sessionId": session, "component": component, "kind": kind, "attempts": 1,
          "queueDisagreement": disagreed,
          "firstTimestampMs": timestamp, "lastTimestampMs": timestamp,
          "firstSequence": sequence, "lastSequence": sequence,
          "windowStartMs": max(0, timestamp - window), "windowEndMs": timestamp + 15_000
        ])
      }
    }
    return Array(groups.filter { ($0["kind"] as? String != "next_unavailable") || ($0["attempts"] as? Int ?? 0) >= 2 || $0["queueDisagreement"] as? Bool == true }.suffix(100))
  }

  func clear() throws {
    try queue.sync {
      closeWriter()
      current = nil
      currentSize = 0
      for file in journalFiles() { try FileManager.default.removeItem(at: file) }
    }
  }
}

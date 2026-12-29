import Foundation

enum SoriAudioCacheError: String, Error, LocalizedError {
  case invalidRoot, invalidSession, invalidFormat, invalidStage, incompleteFile
  case invalidMP4, incompatibleInitialization, incompatibleSegment, invalidInterval
  case discontinuity, targetDurationChanged, formatChanged, incompleteTransfer

  var errorDescription: String? { rawValue }
}

// Fragmented MP4 normalization shared by all producers. Leave the timescales,
// sample tables and media bytes untouched; derive duration from the fragments.
enum SoriMP4 {
  struct Box {
    let type: String
    let payload: Int
    let end: Int
  }

  private static func integer(_ data: Data, _ offset: Int, _ width: Int) -> UInt64 {
    (offset..<(offset + width)).reduce(UInt64(0)) { ($0 << 8) | UInt64(data[$1]) }
  }

  static func boxes(_ data: Data, from start: Int, to end: Int) throws -> [Box] {
    guard start >= 0, end <= data.count, start <= end else { throw SoriAudioCacheError.invalidMP4 }
    var result: [Box] = []
    var offset = start
    while offset < end {
      guard end - offset >= 8 else { throw SoriAudioCacheError.invalidMP4 }
      var size = integer(data, offset, 4)
      let type = String(decoding: data[(offset + 4)..<(offset + 8)], as: UTF8.self)
      var header = 8
      if size == 1 {
        guard end - offset >= 16 else { throw SoriAudioCacheError.invalidMP4 }
        size = integer(data, offset + 8, 8)
        header = 16
      } else if size == 0 {
        size = UInt64(end - offset)
      }
      guard size >= UInt64(header), size <= UInt64(end - offset) else { throw SoriAudioCacheError.invalidMP4 }
      let boxEnd = offset + Int(size)
      result.append(Box(type: type, payload: offset + header, end: boxEnd))
      offset = boxEnd
    }
    return result
  }

  static func normalizeInitialization(_ bytes: Data) throws -> Data {
    var data = Data(bytes)
    let top = try boxes(data, from: 0, to: data.count)
    guard let movie = top.first(where: { $0.type == "moov" }) else { throw SoriAudioCacheError.invalidMP4 }
    let children = try boxes(data, from: movie.payload, to: movie.end)
    guard children.contains(where: { $0.type == "mvex" }),
          children.contains(where: { $0.type == "mvhd" }) else { throw SoriAudioCacheError.invalidMP4 }

    func zero(_ box: Box) throws {
      guard box.payload < box.end else { throw SoriAudioCacheError.invalidMP4 }
      let version = data[box.payload]
      guard version == 0 || version == 1 else { throw SoriAudioCacheError.invalidMP4 }
      let offset = box.payload + (box.type == "tkhd" ? (version == 1 ? 28 : 20) : (version == 1 ? 24 : 16))
      let width = version == 1 ? 8 : 4
      guard offset <= box.end - width else { throw SoriAudioCacheError.invalidMP4 }
      data.replaceSubrange(offset..<(offset + width), with: repeatElement(UInt8(0), count: width))
    }

    for box in children {
      if box.type == "mvhd" { try zero(box) }
      if box.type != "trak" { continue }
      for child in try boxes(data, from: box.payload, to: box.end) {
        if child.type == "tkhd" { try zero(child) }
        if child.type != "mdia" { continue }
        for media in try boxes(data, from: child.payload, to: child.end) where media.type == "mdhd" {
          try zero(media)
        }
      }
    }
    return data
  }

  static func validateMedia(_ bytes: Data) throws {
    let data = Data(bytes)
    let top = try boxes(data, from: 0, to: data.count)
    var pendingMedia = false
    var fragmentCount = 0
    for box in top {
      if box.type == "moof" {
        guard !pendingMedia else { throw SoriAudioCacheError.invalidMP4 }
        let children = try boxes(data, from: box.payload, to: box.end)
        guard children.contains(where: { $0.type == "traf" }) else { throw SoriAudioCacheError.invalidMP4 }
        pendingMedia = true
      } else if box.type == "mdat" {
        guard (pendingMedia || fragmentCount > 0), box.end > box.payload else { throw SoriAudioCacheError.invalidMP4 }
        if pendingMedia { fragmentCount += 1 }
        pendingMedia = false
      }
    }
    guard fragmentCount > 0, !pendingMedia else { throw SoriAudioCacheError.invalidMP4 }
  }
}

struct SoriAudioFormat: Codable, Hashable {
  let providerId: String
  let itag: Int
  let version: String
  let xtags: String?

  init(providerId: String, itag: Int, version: String, xtags: String? = nil) {
    self.providerId = providerId
    self.itag = itag
    self.version = version
    self.xtags = xtags
  }
}

struct SoriAudioSegmentInfo: Codable, Equatable {
  let number: Int
  let startMs: Double
  let endMs: Double
  let durationMs: Double
}

struct SoriAudioInterval: Codable, Equatable {
  let firstSegment: Int
  let lastSegment: Int
  let startMs: Double
  let endMs: Double
}

struct SoriAudioFile: Codable {
  let sourceId: String
  let fileUri: String
  let providerId: String
  let durationMs: Double
  let byteSize: Int64
}

struct SoriAudioSupply: Codable {
  let sessionId: String
  let sourceId: String?
  let providerId: String?
  let format: SoriAudioFormat?
  let durationMs: Double
  let startMs: Double
  let bufferedUntilMs: Double
  let publishedUntilMs: Double
  let resumeAtMs: Double
  let manifestId: String?
  let uri: String?
  let generation: Int
  let complete: Bool
  let rangeComplete: Bool
  let downloadedBytes: Int64
  let downloaded: [SoriAudioInterval]
  let published: SoriAudioInterval?
  let completeFile: SoriAudioFile?
}

struct SoriAudioAssembly {
  let sourceId: String
  let url: URL
  let byteSize: Int64
  let durationMs: Double
}

/// Minimal view consumed directly by the playback engine.
public struct SoriAudioCoverage {
  public let sourceId: String
  public let durationMs: Double
  public let startMs: Double
  public let publishedUntilMs: Double
  public let complete: Bool
  public let fileUri: String?
}

/// Process-scoped source index. Producers, consumers and the HTTP listener use
/// the same committed files. All mutations and reference changes are serialized.
public final class SoriAudioRegistry {
  public static let shared = SoriAudioRegistry()
  #if DEBUG
  static let resumeFileSavedNotification = Notification.Name("SoriAudioRegistry.resumeFileSaved")
  #endif
  private let queue = DispatchQueue(label: "sori.audio.registry")
  private let files = FileManager.default
  private let budget: Int64
  private let toleranceMs: Double = 150
  private var root: URL?
  private var staging: URL?
  private var resumeRoot: URL?
  private var resumeTrackId: String?
  private var resumeSourceId: String?
  private var downloadId: String?
  private var downloadSourceId: String?
  private var downloadFolders: Set<String>?
  private var sessionTracks: Set<String> = []
  private var entries: [String: Entry] = [:]
  private var formats: [SoriAudioFormat: String] = [:]
  private var aliases: [String: String] = [:]
  private var sessions: [String: Session] = [:]
  private var references: [String: Reference] = [:]
  private var accessSequence: UInt64 = 0
  private let diagnostics = SoriDiagnostics.shared

  init(budget: Int64 = 256 * 1024 * 1024) {
    self.budget = budget
  }

  private struct Segment {
    let info: SoriAudioSegmentInfo
    let url: URL
    let bytes: Int64
  }

  private struct ResumeCheckpoint: Codable {
    struct Fragment: Codable {
      let info: SoriAudioSegmentInfo
      let bytes: Int64
    }

    let trackId: String
    let format: SoriAudioFormat
    let durationMs: Double
    let targetDuration: Int
    let endSegment: Int?
    let completeBytes: Int64?
    let initializationBytes: Int64
    let fragments: [Fragment]
  }

  private final class Entry {
    let id: String
    let format: SoriAudioFormat
    let directory: URL
    var durationMs: Double
    var targetDuration: Int
    var endSegment: Int?
    var initialization: URL?
    var initializationBytes: Int64 = 0
    var segments: [Int: Segment] = [:]
    var complete: SoriAudioFile?
    var assembly: AssemblyWork?
    var invalidated = false
    var access: UInt64 = 0

    init(id: String, format: SoriAudioFormat, directory: URL, durationMs: Double, targetDuration: Int) {
      self.id = id
      self.format = format
      self.directory = directory
      self.durationMs = durationMs
      self.targetDuration = targetDuration
    }

    var bytes: Int64 {
      initializationBytes + segments.values.reduce(0) { $0 + $1.bytes } +
        (complete?.byteSize ?? 0) + (assembly?.candidate.byteSize ?? 0)
    }
  }

  private final class AssemblyWork {
    let candidate: SoriAudioAssembly
    let inputs: [URL]
    let ready = DispatchGroup()

    init(candidate: SoriAudioAssembly, inputs: [URL]) {
      self.candidate = candidate
      self.inputs = inputs
      ready.enter()
    }
  }

  private final class Session {
    let id: String
    let trackId: String
    var requestedMs: Double
    let address: String?
    let generation: Int
    let publishes: Bool
    var entryId: String?
    var manifest: URL?
    var manifestURI: String?
    var published: SoriAudioInterval?
    var targetDuration: Int?
    var anchor: Int?
    var ended = false
    var transferOpen = true
    var consumerOpen: Bool
    var stages: Set<URL> = []
    var cancelProducer: (() -> Void)?

    init(id: String, trackId: String, requestedMs: Double, address: String?, generation: Int, publishes: Bool) {
      self.id = id
      self.trackId = trackId
      self.requestedMs = requestedMs
      self.address = address
      self.generation = generation
      self.publishes = publishes
      self.consumerOpen = publishes
    }
  }

  private struct Reference {
    let entryId: String
    let sessionId: String?
    let uri: String
  }

  func configure(root requestedRoot: URL, resumeDirectory: URL? = nil) throws {
    try queue.sync {
      if let resumeDirectory { resumeRoot = resumeDirectory }
      let requested = requestedRoot.standardizedFileURL
      if let root {
        guard root == requested else { throw SoriAudioCacheError.invalidRoot }
        return
      }
      guard requested.isFileURL, requested.lastPathComponent == "sori-playback" else {
        throw SoriAudioCacheError.invalidRoot
      }
      // The index is session-only. Remove files from the previous process once.
      if files.fileExists(atPath: requested.path) { try files.removeItem(at: requested) }
      try files.createDirectory(at: requested, withIntermediateDirectories: true)
      let stages = requested.appendingPathComponent("staging", isDirectory: true)
      try files.createDirectory(at: stages, withIntermediateDirectories: true)
      #if os(iOS)
      try files.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: requested.path)
      try files.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: stages.path)
      #endif
      root = requested
      staging = stages
      diagnostics.record("audio_cache", "registry_initialized")
    }
  }

  public func selectResumeTrack(_ trackId: String?) {
    queue.sync {
      let prefix = "youtube-music:"
      let id = trackId.map { $0.hasPrefix(prefix) ? String($0.dropFirst(prefix.count)) : $0 }
      guard id != resumeTrackId || id == nil else { return }
      let previous = resumeTrackId
      resumeTrackId = id
      resumeSourceId = nil
      guard let id else { discardResumeCheckpoint(); return }
      sessionTracks.insert(id)
      if previous == nil { restoreResumeCheckpoint(trackId: id) }
      else { discardResumeCheckpoint() }
      if let sourceId = aliases[id], sourceId != resumeSourceId, let entry = entries[sourceId] {
        saveResumeCheckpoint(entry)
      }
    }
  }

  private func discardResumeCheckpoint() {
    guard let resumeRoot else { return }
    try? files.removeItem(at: resumeRoot)
    resumeSourceId = nil
  }

  private var downloadsRoot: URL? {
    resumeRoot?.deletingLastPathComponent().appendingPathComponent("sori-download-resume", isDirectory: true)
  }

  private func folderName(_ id: String) -> String {
    id.utf8.map { String(format: "%02x", $0) }.joined()
  }

  // SQLite owns requests. Only the current transfer writes new links, while
  // interrupted jobs retain their own independent sets of confirmed fragments.
  func planDownload(pending: [String], deferred: [String], blocked: Bool) -> String? {
    queue.sync {
      guard let downloadsRoot else { return nil }
      let prefix = "youtube-music:"
      let ids = pending.filter { $0.hasPrefix(prefix) && $0.count > prefix.count }
      let folders = Set(ids.map { folderName(String($0.dropFirst(prefix.count))) })
      let old = downloadFolders ?? Set((try? files.contentsOfDirectory(atPath: downloadsRoot.path)) ?? [])
      for folder in old.subtracting(folders) {
        try? files.removeItem(at: downloadsRoot.appendingPathComponent(folder))
      }
      downloadFolders = folders
      // Playback and prefetch can already be producing a compatible file.
      // Give their session time to publish it before opening another producer.
      let busy = Set(sessions.values.filter { $0.transferOpen }.map { prefix + $0.trackId })
      let waiting = Set(deferred).union(busy)
      let next = blocked ? nil : ids.first { !waiting.contains($0) }
      let id = next.map { String($0.dropFirst(prefix.count)) }
      if downloadId != id {
        if let previous = downloadId {
          diagnostics.record("downloads", "job_released", fields: [
            "trackId": previous, "reason": blocked ? "paused" : "queue_changed"
          ])
        }
        downloadId = id
        downloadSourceId = nil
      }
      guard let id else { return nil }
      let directory = downloadsRoot.appendingPathComponent(folderName(id))
      if aliases[id] == nil && files.fileExists(atPath: directory.path) {
        restoreResumeCheckpoint(trackId: id, download: directory)
      }
      if let source = aliases[id], let entry = entries[source], source != downloadSourceId {
        saveCheckpoint(entry, trackId: id, directory: directory, download: true)
      }
      diagnostics.record("downloads", "job_selected", fields: ["trackId": id, "priority": "download"])
      return next
    }
  }

  private func saveResumeCheckpoint(_ entry: Entry) {
    if let id = downloadId, aliases[id] == entry.id, let downloadsRoot {
      saveCheckpoint(entry, trackId: id, directory: downloadsRoot.appendingPathComponent(folderName(id)), download: true)
    }
    if let id = resumeTrackId, aliases[id] == entry.id, let resumeRoot {
      saveCheckpoint(entry, trackId: id, directory: resumeRoot, download: false)
    }
  }

  // The checkpoint links immutable, verified files. It survives clearing the
  // session directory without copying every segment on the transfer queue.
  private func saveCheckpoint(_ entry: Entry, trackId: String, directory resumeRoot: URL, download: Bool) {
    guard !entry.invalidated else { return }
    let complete = validComplete(entry)
    guard complete != nil || (entry.initialization != nil && !entry.segments.isEmpty) else { return }
    if (download ? downloadSourceId : resumeSourceId) != entry.id {
      try? files.removeItem(at: resumeRoot)
    }
    do {
      try files.createDirectory(at: resumeRoot, withIntermediateDirectories: true)
      #if os(iOS)
      var directory = resumeRoot
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try directory.setResourceValues(values)
      #endif
      func link(_ url: URL, as name: String) throws {
        let target = resumeRoot.appendingPathComponent(name)
        if !files.fileExists(atPath: target.path) { try files.linkItem(at: url, to: target) }
        guard try fileSize(target) == fileSize(url) else { throw SoriAudioCacheError.incompleteFile }
      }

      let fragments: [ResumeCheckpoint.Fragment]
      if let complete, let url = URL(string: complete.fileUri) {
        try link(url, as: "audio.m4a")
        fragments = []
      } else if let initialization = entry.initialization {
        try link(initialization, as: "init.mp4")
        fragments = try entry.segments.values.map { segment in
          try link(segment.url, as: segment.url.lastPathComponent)
          return ResumeCheckpoint.Fragment(info: segment.info, bytes: segment.bytes)
        }
      } else { return }
      let checkpoint = ResumeCheckpoint(trackId: trackId, format: entry.format,
        durationMs: entry.durationMs, targetDuration: entry.targetDuration, endSegment: entry.endSegment,
        completeBytes: complete?.byteSize, initializationBytes: entry.initializationBytes, fragments: fragments)
      try JSONEncoder().encode(checkpoint).write(
        to: resumeRoot.appendingPathComponent("checkpoint.json"), options: .atomic)
      if download {
        downloadSourceId = entry.id
        if fragments.count == 1 || fragments.count.isMultiple(of: 10) {
          diagnostics.record("downloads", "checkpoint_saved", fields: [
            "trackId": trackId, "segmentCount": fragments.count, "bytes": entry.bytes
          ])
        }
      } else { resumeSourceId = entry.id }
      if let complete {
        try? files.removeItem(at: resumeRoot.appendingPathComponent("init.mp4"))
        for url in (try? files.contentsOfDirectory(at: resumeRoot, includingPropertiesForKeys: nil)) ?? []
          where url.pathExtension == "m4s" {
          try? files.removeItem(at: url)
        }
        if download {
          diagnostics.record("downloads", "file_checkpoint", fields: ["trackId": trackId, "bytes": complete.byteSize])
          return
        }
        diagnostics.record("audio_cache", "resume_file_saved", fields: [
          "trackId": trackId, "providerId": complete.providerId, "sourceId": entry.id,
          "durationMs": complete.durationMs, "bytes": complete.byteSize
        ])
        #if DEBUG
        NSLog("[Sori][AudioCache] resume_file_saved: M4A completo guardado en caché persistente (%lld bytes)", complete.byteSize)
        NotificationCenter.default.post(name: Self.resumeFileSavedNotification, object: nil, userInfo: [
          "bytes": complete.byteSize
        ])
        #endif
      }
    } catch {
      let failure = error as NSError
      diagnostics.record("audio_cache", "resume_checkpoint_save_failed", level: "warn", fields: [
        "trackId": trackId, "sourceId": entry.id, "complete": complete != nil,
        "errorDomain": failure.domain, "errorCode": failure.code
      ])
    }
  }

  private func restoreResumeCheckpoint(trackId: String, download: URL? = nil) {
    guard let resumeRoot = download ?? self.resumeRoot, let root else {
      diagnostics.record("audio_cache", "resume_checkpoint_miss", fields: [
        "trackId": trackId, "reason": "registry_unconfigured"
      ])
      return
    }
    func discard() {
      if download != nil { try? files.removeItem(at: resumeRoot); downloadSourceId = nil }
      else { discardResumeCheckpoint() }
    }
    let metadata = resumeRoot.appendingPathComponent("checkpoint.json")
    guard files.fileExists(atPath: metadata.path) else {
      discard()
      diagnostics.record("audio_cache", "resume_checkpoint_miss", fields: [
        "trackId": trackId, "reason": "checkpoint_absent"
      ])
      return
    }
    guard let data = try? Data(contentsOf: metadata),
          let checkpoint = try? JSONDecoder().decode(ResumeCheckpoint.self, from: data),
          checkpoint.durationMs > 0, (6...3600).contains(checkpoint.targetDuration) else {
      discard()
      diagnostics.record("audio_cache", "resume_checkpoint_invalid", level: "warn", fields: [
        "trackId": trackId, "reason": "checkpoint_metadata"
      ])
      return
    }
    guard checkpoint.trackId == trackId else {
      discard()
      diagnostics.record("audio_cache", "resume_checkpoint_miss", fields: [
        "trackId": trackId, "reason": "different_track"
      ])
      return
    }
    if let existing = formats[checkpoint.format], let entry = entries[existing], !entry.invalidated {
      aliases[trackId] = existing
      return
    }
    let id = "source-\(UUID().uuidString)"
    let directory = root.appendingPathComponent(id, isDirectory: true)
    let entry = Entry(id: id, format: checkpoint.format, directory: directory,
      durationMs: checkpoint.durationMs, targetDuration: checkpoint.targetDuration)
    do {
      try files.createDirectory(at: directory, withIntermediateDirectories: true)
      func restore(_ name: String, bytes: Int64) throws -> URL {
        let saved = resumeRoot.appendingPathComponent(name)
        guard bytes > 0, try fileSize(saved) == bytes else { throw SoriAudioCacheError.incompleteFile }
        let url = directory.appendingPathComponent(name)
        try files.linkItem(at: saved, to: url)
        return url
      }

      if let bytes = checkpoint.completeBytes {
        let url = try restore("audio.m4a", bytes: bytes)
        entry.complete = SoriAudioFile(sourceId: id, fileUri: url.absoluteString, providerId: entry.format.providerId,
          durationMs: entry.durationMs, byteSize: bytes)
      } else {
        entry.initialization = try restore("init.mp4", bytes: checkpoint.initializationBytes)
        entry.initializationBytes = checkpoint.initializationBytes
        for fragment in checkpoint.fragments {
          let url = try restore("segment-\(fragment.info.number).m4s", bytes: fragment.bytes)
          entry.segments[fragment.info.number] = Segment(info: fragment.info, url: url, bytes: fragment.bytes)
        }
      }
      entry.endSegment = checkpoint.endSegment
      touch(entry)
      entries[id] = entry
      formats[entry.format] = id
      aliases[trackId] = id
      if download != nil { downloadSourceId = id } else { resumeSourceId = id }
      diagnostics.record("audio_cache", "resume_checkpoint_restored", fields: [
        "trackId": trackId, "providerId": entry.format.providerId, "sourceId": id,
        "complete": entry.complete != nil, "segmentCount": entry.segments.count,
        "durationMs": entry.durationMs, "bytes": entry.bytes
      ])
    } catch {
      try? files.removeItem(at: directory)
      discard()
      let failure = error as NSError
      diagnostics.record("audio_cache", "resume_checkpoint_invalid", level: "warn", fields: [
        "trackId": trackId, "reason": "checkpoint_file",
        "errorDomain": failure.domain, "errorCode": failure.code
      ])
    }
  }

  private func touch(_ entry: Entry) {
    accessSequence += 1
    entry.access = accessSequence
  }

  private func getSession(_ id: String) throws -> Session {
    guard let session = sessions[id] else { throw SoriAudioCacheError.invalidSession }
    return session
  }

  private func getEntry(_ session: Session) throws -> Entry {
    guard let id = session.entryId, let entry = entries[id], !entry.invalidated else { throw SoriAudioCacheError.invalidSession }
    return entry
  }

  private func fileSize(_ url: URL) throws -> Int64 {
    guard let size = try files.attributesOfItem(atPath: url.path)[.size] as? NSNumber else {
      throw SoriAudioCacheError.incompleteFile
    }
    return size.int64Value
  }

  private func validComplete(_ entry: Entry) -> SoriAudioFile? {
    guard !entry.invalidated, let file = entry.complete, let url = URL(string: file.fileUri),
          (try? fileSize(url)) == file.byteSize else { return nil }
    return file
  }

  private func contiguous(_ left: Segment, _ right: Segment) -> Bool {
    right.info.number == left.info.number + 1 && abs(right.info.startMs - left.info.endMs) <= toleranceMs
  }

  private func ranges(_ entry: Entry) -> [[Segment]] {
    let sorted = entry.segments.values.sorted { $0.info.number < $1.info.number }
    var result: [[Segment]] = []
    for segment in sorted {
      if let last = result.last?.last, contiguous(last, segment) {
        result[result.count - 1].append(segment)
      } else {
        result.append([segment])
      }
    }
    return result
  }

  private func interval(_ range: [Segment]) -> SoriAudioInterval? {
    guard let first = range.first, let last = range.last else { return nil }
    return SoriAudioInterval(firstSegment: first.info.number, lastSegment: last.info.number,
      startMs: first.info.startMs, endMs: last.info.endMs)
  }

  private func range(_ entry: Entry, for session: Session) -> [Segment] {
    guard entry.initialization != nil else { return [] }
    let groups = ranges(entry)
    if let anchor = session.anchor {
      return groups.first { group in group.contains { $0.info.number == anchor } }?
        .filter { $0.info.number >= anchor } ?? []
    }
    let position = session.requestedMs
    if let group = groups.first(where: { group in
      group.contains { position >= $0.info.startMs - toleranceMs && position < $0.info.endMs }
    }) {
      return group.filter { $0.info.endMs > position }
    }
    // A provider seek can land just after the requested time.
    if let next = groups.filter({ ($0.first?.info.startMs ?? -.infinity) >= position })
      .min(by: { ($0.first?.info.startMs ?? .infinity) < ($1.first?.info.startMs ?? .infinity) }),
      let first = next.first, first.info.startMs - position <= 2000 { return next }
    return []
  }

  private func reachesEnd(_ entry: Entry, _ range: [Segment]) -> Bool {
    guard let last = range.last, entry.endSegment == last.info.number else { return false }
    return abs(last.info.endMs - entry.durationMs) <= toleranceMs
  }

  private func coversWhole(_ entry: Entry, _ range: [Segment]) -> Bool {
    guard let first = range.first, first.info.startMs >= 0, first.info.startMs <= toleranceMs else { return false }
    return reachesEnd(entry, range)
  }

  private func sessionPinned(_ id: String) -> Bool {
    references.values.contains { $0.sessionId == id }
  }

  private func refreshManifest(_ session: Session, entry: Entry) throws {
    guard session.publishes, session.consumerOpen || sessionPinned(session.id),
          let address = session.address else { return }
    let available = range(entry, for: session)
    guard let coverage = interval(available) else { return }
    let ended = reachesEnd(entry, available)
    let requiredTarget = max(entry.targetDuration, Int(ceil(available.map { $0.info.durationMs / 1000 }.max() ?? 0)))
    if let fixed = session.targetDuration, requiredTarget > fixed {
      // EVENT target duration cannot change after it is exposed.
      throw SoriAudioCacheError.targetDurationChanged
    }
    if session.manifest == nil {
      let initial = max(8000, Double(requiredTarget * 1000 + 2000))
      guard ended || coverage.endMs - session.requestedMs >= initial else { return }
      session.anchor = coverage.firstSegment
      session.targetDuration = requiredTarget
      let name = "playlist-\(session.id).m3u8"
      session.manifest = entry.directory.appendingPathComponent(name)
      session.manifestURI = "\(address)/\(entry.id)/\(name)"
    }
    // EVENT only grows and becomes finite once. Repeated writes are unnecessary.
    if let previous = session.published {
      guard previous.firstSegment == coverage.firstSegment, coverage.lastSegment >= previous.lastSegment,
            !session.ended || (ended && previous == coverage) else {
        throw SoriAudioCacheError.discontinuity
      }
      if previous == coverage && session.ended == ended { return }
    }
    guard let manifest = session.manifest, let target = session.targetDuration else { return }
    var lines = [
      "#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-TARGETDURATION:\(target)",
      "#EXT-X-MEDIA-SEQUENCE:\(coverage.firstSegment)", "#EXT-X-PLAYLIST-TYPE:EVENT",
      "#EXT-X-START:TIME-OFFSET=0.0,PRECISE=YES", "#EXT-X-MAP:URI=\"init.mp4\""
    ]
    for segment in available {
      let seconds = String(format: "%.6f", locale: Locale(identifier: "en_US_POSIX"), segment.info.durationMs / 1000)
      lines.append("#EXTINF:\(seconds),")
      lines.append(segment.url.lastPathComponent)
    }
    if ended { lines.append("#EXT-X-ENDLIST") }
    lines.append("")
    try Data(lines.joined(separator: "\n").utf8).write(to: manifest, options: .atomic)
    session.published = coverage
    session.ended = ended
    diagnostics.record("hls", "manifest_published_native", fields: [
      "sourceId": entry.id, "manifestId": manifest.lastPathComponent, "transferId": session.id,
      "generation": session.generation, "firstSegment": coverage.firstSegment,
      "lastSegment": coverage.lastSegment, "startMs": coverage.startMs,
      "publishedUntilMs": coverage.endMs, "segmentCount": available.count, "ended": ended
    ])
  }

  private func refreshManifests(_ entry: Entry, requesting: Session) throws {
    for session in sessions.values where session.entryId == entry.id {
      do {
        try refreshManifest(session, entry: entry)
      } catch {
        diagnostics.record("audio_cache", "manifest_rejected", level: "warn", fields: [
          "sourceId": entry.id, "transferId": session.id,
          "reason": (error as? SoriAudioCacheError)?.rawValue ?? "write_failed"
        ])
        if session === requesting { throw error }
      }
    }
  }

  private func snapshot(_ session: Session) -> SoriAudioSupply {
    let entry = session.entryId.flatMap { entries[$0] }
    let available = entry.map { range($0, for: session) } ?? []
    let complete = entry.flatMap { validComplete($0) }
    let directFile = session.publishes && session.manifestURI == nil ? complete : nil
    let start = directFile != nil ? 0 : (session.published?.startMs ?? available.first?.info.startMs ?? session.requestedMs)
    let buffered = directFile?.durationMs ?? available.last?.info.endMs ?? session.requestedMs
    return SoriAudioSupply(sessionId: session.id, sourceId: entry?.id, providerId: entry?.format.providerId, format: entry?.format,
      durationMs: entry?.durationMs ?? 0, startMs: start, bufferedUntilMs: buffered,
      publishedUntilMs: directFile?.durationMs ?? session.published?.endMs ?? session.requestedMs,
      resumeAtMs: available.isEmpty ? session.requestedMs : max(session.requestedMs, buffered - 1),
      manifestId: session.manifest?.lastPathComponent, uri: session.manifestURI ?? directFile?.fileUri,
      generation: session.generation, complete: session.ended || directFile != nil,
      rangeComplete: complete != nil || (entry.map { reachesEnd($0, available) } ?? false),
      downloadedBytes: complete?.byteSize ?? (entry.map { $0.initializationBytes + $0.segments.values.reduce(0) { $0 + $1.bytes } } ?? 0),
      downloaded: entry.map { ranges($0).compactMap(interval) } ?? [], published: session.published,
      completeFile: complete)
  }

  func open(trackId: String, positionMs: Double, address: String?, generation: Int, publish: Bool) throws -> SoriAudioSupply {
    try queue.sync {
      guard root != nil, positionMs.isFinite, positionMs >= 0 else { throw SoriAudioCacheError.invalidSession }
      let id = UUID().uuidString
      let session = Session(id: id, trackId: trackId, requestedMs: positionMs, address: address, generation: generation, publishes: publish)
      if let entryId = aliases[trackId], let entry = entries[entryId], !entry.invalidated {
        session.entryId = entryId
        touch(entry)
      }
      sessions[id] = session
      do {
        if let entry = session.entryId.flatMap({ entries[$0] }) { try refreshManifest(session, entry: entry) }
        return snapshot(session)
      } catch {
        sessions.removeValue(forKey: id)
        throw error
      }
    }
  }

  func bind(sessionId: String, format: SoriAudioFormat, durationMs: Double, targetDuration: Double) throws -> SoriAudioSupply {
    try queue.sync {
      let session = try getSession(sessionId)
      guard session.transferOpen, let root, !format.providerId.isEmpty, format.itag > 0,
            durationMs.isFinite, durationMs > 0, targetDuration.isFinite,
            targetDuration > 0, targetDuration < 3600 else { throw SoriAudioCacheError.invalidFormat }
      let previous = session.entryId.flatMap { entries[$0] }
      if let previous, previous.format != format, session.manifest != nil {
        if aliases[session.trackId] == previous.id { aliases.removeValue(forKey: session.trackId) }
        throw SoriAudioCacheError.formatChanged
      }
      let entry: Entry
      if let id = formats[format], let existing = entries[id], !existing.invalidated {
        entry = existing
      } else {
        let id = "source-\(UUID().uuidString)"
        let dir = root.appendingPathComponent(id, isDirectory: true)
        try files.createDirectory(at: dir, withIntermediateDirectories: true)
        entry = Entry(id: id, format: format, directory: dir, durationMs: durationMs,
          targetDuration: max(6, Int(ceil(targetDuration))))
        entries[id] = entry
        formats[format] = id
      }
      if session.entryId != entry.id {
        guard session.manifest == nil else { throw SoriAudioCacheError.formatChanged }
        session.entryId = entry.id
        if let previous { cleanup(previous) }
      }
      aliases[session.trackId] = entry.id
      if session.manifest == nil { session.requestedMs = min(session.requestedMs, max(0, entry.durationMs - 20)) }
      touch(entry)
      try refreshManifest(session, entry: entry)
      diagnostics.record("audio_cache", "format_bound", fields: [
        "sourceId": entry.id, "providerId": format.providerId, "itag": format.itag, "transferId": session.id
      ])
      return snapshot(session)
    }
  }

  func allocateStage(sessionId: String) throws -> String {
    try queue.sync {
      let session = try getSession(sessionId)
      guard session.transferOpen, let staging else { throw SoriAudioCacheError.invalidSession }
      let url = staging.appendingPathComponent("\(session.id)-\(UUID().uuidString).part")
      session.stages.insert(url)
      return url.absoluteString
    }
  }

  private func stage(_ session: Session, uri: String, bytes: Int64) throws -> URL {
    guard let url = URL(string: uri), session.stages.contains(url), session.transferOpen,
          bytes > 0, (try? fileSize(url)) == bytes else { throw SoriAudioCacheError.invalidStage }
    return url
  }

  func discardStage(sessionId: String, uri: String) {
    queue.sync {
      guard let session = sessions[sessionId], let url = URL(string: uri), session.stages.remove(url) != nil else { return }
      try? files.removeItem(at: url)
    }
  }

  func commitInitialization(sessionId: String, uri: String, bytes: Int64) throws -> SoriAudioSupply {
    try queue.sync {
      let session = try getSession(sessionId)
      let entry = try getEntry(session)
      let staged = try stage(session, uri: uri, bytes: bytes)
      defer { session.stages.remove(staged); try? files.removeItem(at: staged) }
      let normalized = try SoriMP4.normalizeInitialization(Data(contentsOf: staged))
      if let initialization = entry.initialization {
        guard try Data(contentsOf: initialization) == normalized else {
          markInvalid(entry)
          throw SoriAudioCacheError.incompatibleInitialization
        }
      } else {
        let destination = entry.directory.appendingPathComponent("init.mp4")
        try normalized.write(to: staged, options: .atomic)
        try files.moveItem(at: staged, to: destination)
        entry.initialization = destination
        entry.initializationBytes = Int64(normalized.count)
        diagnostics.record("audio_cache", "initialization_committed", fields: [
          "sourceId": entry.id, "bytes": normalized.count, "transferId": session.id
        ])
      }
      touch(entry)
      return snapshot(session)
    }
  }

  func commitSegment(sessionId: String, uri: String, bytes: Int64, info: SoriAudioSegmentInfo,
                     endTimeMs: Double, endSegment: Int?) throws -> SoriAudioSupply {
    try queue.sync {
      let session = try getSession(sessionId)
      let entry = try getEntry(session)
      let staged = try stage(session, uri: uri, bytes: bytes)
      defer { session.stages.remove(staged); try? files.removeItem(at: staged) }
      guard entry.initialization != nil, info.number >= 0, info.number < Int.max,
            info.startMs.isFinite, info.endMs.isFinite, info.durationMs.isFinite,
            info.startMs >= 0, info.durationMs > 0, info.durationMs < 3600000,
            abs(info.endMs - info.startMs - info.durationMs) <= toleranceMs,
            info.endMs > info.startMs else { throw SoriAudioCacheError.invalidInterval }
      let data = try Data(contentsOf: staged)
      try SoriMP4.validateMedia(data)
      if let known = entry.segments[info.number] {
        guard abs(known.info.startMs - info.startMs) <= toleranceMs,
              abs(known.info.endMs - info.endMs) <= toleranceMs,
              known.bytes == bytes, try Data(contentsOf: known.url) == data else {
          markInvalid(entry)
          throw SoriAudioCacheError.incompatibleSegment
        }
      } else {
        let destination = entry.directory.appendingPathComponent("segment-\(info.number).m4s")
        try files.moveItem(at: staged, to: destination)
        entry.segments[info.number] = Segment(info: info, url: destination, bytes: bytes)
      }
      if endTimeMs.isFinite, endTimeMs > 0 { entry.durationMs = endTimeMs }
      if let endSegment, endSegment >= info.number { entry.endSegment = endSegment }
      touch(entry)
      diagnostics.record("audio_cache", "segment_committed", fields: [
        "sourceId": entry.id, "transferId": session.id, "segmentNumber": info.number,
        "startMs": info.startMs, "endMs": info.endMs, "bytes": bytes
      ])
      saveResumeCheckpoint(entry)
      try refreshManifests(entry, requesting: session)
      prune()
      return snapshot(session)
    }
  }

  func finish(sessionId: String, endTimeMs: Double = 0, endSegment: Int? = nil) throws -> SoriAudioSupply {
    try queue.sync {
      let session = try getSession(sessionId)
      let entry = try getEntry(session)
      if validComplete(entry) == nil {
        if endTimeMs.isFinite, endTimeMs > 0 { entry.durationMs = endTimeMs }
        if let endSegment, endSegment >= 0 { entry.endSegment = endSegment }
      }
      guard validComplete(entry) != nil || reachesEnd(entry, range(entry, for: session)) else {
        diagnostics.record("audio_cache", "incomplete_transfer", level: "warn", fields: [
          "sourceId": entry.id, "transferId": session.id,
          "ranges": ranges(entry).compactMap(interval).prefix(8).map { ["startMs": $0.startMs, "endMs": $0.endMs] }
        ])
        throw SoriAudioCacheError.incompleteTransfer
      }
      try refreshManifests(entry, requesting: session)
      return snapshot(session)
    }
  }

  func prepareAssembly(sessionId: String) throws -> SoriAudioAssembly? {
    let reservation: (AssemblyWork, Bool)? = try queue.sync {
      let session = try getSession(sessionId)
      let entry = try getEntry(session)
      if validComplete(entry) != nil { return nil }
      if let work = entry.assembly { return (work, false) }
      let available = ranges(entry)
      guard let initialization = entry.initialization,
            let completeRange = available.first(where: { coversWhole(entry, $0) }) else {
        diagnostics.record("audio_cache", "file_assembly_skipped", fields: [
          "trackId": session.trackId, "sourceId": entry.id, "durationMs": entry.durationMs,
          "reason": entry.initialization == nil ? "missing_initialization" : "incomplete_coverage",
          "ranges": available.compactMap(interval).prefix(8).map { ["startMs": $0.startMs, "endMs": $0.endMs] }
        ])
        return nil
      }
      let url = entry.directory.appendingPathComponent("candidate-\(UUID().uuidString).m4a")
      let expected = entry.initializationBytes + completeRange.reduce(0) { $0 + $1.bytes }
      let candidate = SoriAudioAssembly(sourceId: entry.id, url: url, byteSize: expected, durationMs: entry.durationMs)
      let work = AssemblyWork(candidate: candidate, inputs: [initialization] + completeRange.map(\.url))
      entry.assembly = work
      return (work, true)
    }
    guard let (work, ownsAssembly) = reservation else { return nil }
    let candidate = work.candidate
    // Copy on the producer thread, outside the registry's serialized index.
    // The assembly reservation pins the input files while HLS remains responsive.
    if !ownsAssembly {
      work.ready.wait()
      return queue.sync {
        entries[candidate.sourceId]?.assembly === work ? candidate : nil
      }
    }
    defer { work.ready.leave() }
    do {
      guard files.createFile(atPath: candidate.url.path, contents: nil) else { throw SoriAudioCacheError.incompleteFile }
      let output = try FileHandle(forWritingTo: candidate.url)
      defer { try? output.close() }
      var written: Int64 = 0
      for input in work.inputs {
        let handle = try FileHandle(forReadingFrom: input)
        defer { try? handle.close() }
        while let bytes = try handle.read(upToCount: 256 * 1024), !bytes.isEmpty {
          try output.write(contentsOf: bytes)
          written += Int64(bytes.count)
        }
      }
      try output.synchronize()
      guard written == candidate.byteSize, written > 0, try fileSize(candidate.url) == written else {
        throw SoriAudioCacheError.incompleteFile
      }
      return candidate
    } catch {
      queue.sync {
        try? files.removeItem(at: candidate.url)
        if let entry = entries[candidate.sourceId], entry.assembly === work {
          entry.assembly = nil
          cleanup(entry)
        }
      }
      throw error
    }
  }

  func confirmAssembly(_ assembly: SoriAudioAssembly, actualDurationMs: Double?) throws -> SoriAudioFile? {
    try queue.sync {
      guard let entry = entries[assembly.sourceId] else { return nil }
      if entry.invalidated {
        if entry.assembly?.candidate.url == assembly.url {
          entry.assembly = nil
          try? files.removeItem(at: assembly.url)
          cleanup(entry)
        }
        return nil
      }
      if let complete = validComplete(entry) { return complete }
      guard entry.assembly?.candidate.url == assembly.url else { return nil }
      defer { entry.assembly = nil; try? files.removeItem(at: assembly.url); cleanup(entry) }
      guard let actualDurationMs, actualDurationMs.isFinite,
            abs(actualDurationMs - assembly.durationMs) <= 2000,
            (try? fileSize(assembly.url)) == assembly.byteSize else {
        diagnostics.record("audio_cache", "assembly_rejected", level: "warn", fields: [
          "sourceId": entry.id, "durationMs": assembly.durationMs, "actualDurationMs": actualDurationMs ?? -1
        ])
        return nil
      }
      let destination = entry.directory.appendingPathComponent("audio-\(UUID().uuidString).m4a")
      try files.moveItem(at: assembly.url, to: destination)
      let complete = SoriAudioFile(sourceId: entry.id, fileUri: destination.absoluteString,
        providerId: entry.format.providerId, durationMs: entry.durationMs, byteSize: assembly.byteSize)
      entry.complete = complete
      touch(entry)
      saveResumeCheckpoint(entry)
      diagnostics.record("audio_cache", "file_completed", fields: [
        "sourceId": entry.id, "providerId": entry.format.providerId, "bytes": complete.byteSize,
        "durationMs": complete.durationMs, "actualDurationMs": actualDurationMs
      ])
      return complete
    }
  }

  func currentSupply(sessionId: String) throws -> SoriAudioSupply {
    try queue.sync { snapshot(try getSession(sessionId)) }
  }

  func lookup(trackId: String) -> SoriAudioFile? {
    queue.sync {
      guard let id = aliases[trackId], let entry = entries[id], let complete = validComplete(entry) else { return nil }
      touch(entry)
      return complete
    }
  }

  func invalidateTrack(_ trackId: String) {
    queue.sync {
      guard let id = aliases[trackId], let entry = entries[id] else { return }
      markInvalid(entry)
      diagnostics.record("audio_cache", "source_invalidated", fields: ["sourceId": id])
      cleanup(entry)
    }
  }

  public func invalidate(trackId: String, uri: String) {
    queue.sync {
      guard let entry = entries.values.first(where: { $0.complete?.fileUri == uri }) else { return }
      markInvalid(entry)
      diagnostics.record("audio_cache", "file_invalidated", level: "warn", fields: ["sourceId": entry.id])
      cleanup(entry)
    }
  }

  public func coverage(uri: String) -> SoriAudioCoverage? {
    queue.sync {
      guard let session = sessions.values.first(where: { $0.manifestURI == uri }),
            let id = session.entryId, let entry = entries[id], let published = session.published else { return nil }
      return SoriAudioCoverage(sourceId: id, durationMs: entry.durationMs,
        startMs: published.startMs, publishedUntilMs: published.endMs,
        complete: session.ended, fileUri: validComplete(entry)?.fileUri)
    }
  }

  /// Native playback and JavaScript download jobs retain by URI and distinct token.
  /// Adopting HLS transfers consumer ownership from the producer to the native item.
  @discardableResult
  public func retain(uri: String, token: String, adoptManifest: Bool = false) -> Bool {
    queue.sync {
      if let existing = references[token] { return existing.uri == uri }
      if let session = sessions.values.first(where: { $0.manifestURI == uri }),
         let id = session.entryId, let entry = entries[id] {
        references[token] = Reference(entryId: id, sessionId: session.id, uri: uri)
        if adoptManifest { session.consumerOpen = false }
        touch(entry)
        diagnostics.record("audio_cache", "reference_retained", fields: ["sourceId": id, "transferId": session.id])
        return true
      }
      if let entry = entries.values.first(where: { validComplete($0)?.fileUri == uri }) {
        references[token] = Reference(entryId: entry.id, sessionId: nil, uri: uri)
        touch(entry)
        diagnostics.record("audio_cache", "reference_retained", fields: ["sourceId": entry.id])
        return true
      }
      return false
    }
  }

  public func release(token: String) {
    queue.sync {
      guard let ref = references.removeValue(forKey: token) else { return }
      diagnostics.record("audio_cache", "reference_released", fields: ["sourceId": ref.entryId])
      if let id = ref.sessionId, let session = sessions[id] { cleanupSession(session) }
      if let entry = entries[ref.entryId] { cleanup(entry) }
      prune()
    }
  }

  /// A native producer can stop its live HTTP request when the adopted HLS
  /// consumer is detached, even if the React runtime has not seen the snapshot.
  func setConsumerCancellation(sessionId: String, handler: (() -> Void)?) {
    let cancelled: (() -> Void)? = queue.sync {
      guard let session = sessions[sessionId] else { return handler }
      guard session.publishes else { return nil }
      if !session.consumerOpen && !sessionPinned(sessionId) { return handler }
      session.cancelProducer = handler
      return nil
    }
    cancelled?()
  }

  func closeConsumer(sessionId: String) {
    queue.sync {
      guard let session = sessions[sessionId] else { return }
      session.consumerOpen = false
      cleanupSession(session)
      if let entry = session.entryId.flatMap({ entries[$0] }) { cleanup(entry) }
      prune()
    }
  }

  func closeTransfer(sessionId: String) {
    queue.sync {
      guard let session = sessions[sessionId] else { return }
      session.transferOpen = false
      for url in session.stages { try? files.removeItem(at: url) }
      session.stages.removeAll()
      cleanupSession(session)
      if let entry = session.entryId.flatMap({ entries[$0] }) { cleanup(entry) }
      prune()
    }
  }

  func closeSupplies(_ ids: Set<String>) {
    queue.sync {
      for session in ids.compactMap({ sessions[$0] }) {
        session.transferOpen = false
        session.consumerOpen = false
        for url in session.stages { try? files.removeItem(at: url) }
        session.stages.removeAll()
        cleanupSession(session)
      }
      for entry in Array(entries.values) { cleanup(entry) }
      prune()
    }
  }

  private func cleanupSession(_ session: Session) {
    if !session.consumerOpen && !sessionPinned(session.id) {
      if let cancellation = session.cancelProducer {
        session.cancelProducer = nil
        DispatchQueue.global().async { cancellation() }
      }
      if let manifest = session.manifest { try? files.removeItem(at: manifest) }
      session.manifest = nil
      session.manifestURI = nil
      session.published = nil
    }
    if !session.transferOpen && !session.consumerOpen && !sessionPinned(session.id) {
      sessions.removeValue(forKey: session.id)
    }
  }

  private func markInvalid(_ entry: Entry) {
    if downloadSourceId == entry.id, let downloadId, let downloadsRoot {
      try? files.removeItem(at: downloadsRoot.appendingPathComponent(folderName(downloadId)))
      downloadSourceId = nil
    }
    if resumeSourceId == entry.id { discardResumeCheckpoint() }
    entry.invalidated = true
    if formats[entry.format] == entry.id { formats.removeValue(forKey: entry.format) }
    aliases = aliases.filter { $0.value != entry.id }
  }

  private func isReferenced(_ entry: Entry) -> Bool {
    entry.assembly != nil || sessions.values.contains { $0.entryId == entry.id } ||
      references.values.contains { $0.entryId == entry.id }
  }

  private func cleanup(_ entry: Entry) {
    if entry.invalidated && !isReferenced(entry) { remove(entry); return }
    guard !entry.invalidated, validComplete(entry) != nil, entry.assembly == nil,
          !sessions.values.contains(where: { $0.entryId == entry.id }) else { return }
    if let initialization = entry.initialization { try? files.removeItem(at: initialization) }
    entry.initialization = nil
    entry.initializationBytes = 0
    for segment in entry.segments.values { try? files.removeItem(at: segment.url) }
    if !entry.segments.isEmpty {
      diagnostics.record("audio_cache", "segments_released", fields: ["sourceId": entry.id, "segmentCount": entry.segments.count])
    }
    entry.segments.removeAll()
  }

  private func remove(_ entry: Entry) {
    if formats[entry.format] == entry.id { formats.removeValue(forKey: entry.format) }
    aliases = aliases.filter { $0.value != entry.id }
    entries.removeValue(forKey: entry.id)
    try? files.removeItem(at: entry.directory)
    diagnostics.record("audio_cache", "source_evicted", fields: ["sourceId": entry.id, "bytes": entry.bytes])
  }

  private func prune() {
    var total = entries.values.reduce(Int64(0)) { $0 + $1.bytes }
    guard total > budget else { return }
    let newest = entries.values.max { $0.access < $1.access }?.id
    for entry in entries.values.sorted(by: { $0.access < $1.access })
      where total > budget && !isReferenced(entry) && entry.id != newest &&
        !sessionTracks.contains(where: { aliases[$0] == entry.id }) {
      total -= entry.bytes
      remove(entry)
    }
  }

  /// Restrict registered HLS paths to confirmed files and live manifests.
  /// Legacy paths are handled separately by the server.
  func readRegisteredPath(_ path: String) -> (managed: Bool, bytes: Data?) {
    queue.sync {
      let pieces = path.split(separator: "/", omittingEmptySubsequences: false)
      guard pieces.first?.hasPrefix("source-") == true else { return (false, nil) }
      guard pieces.count == 2, let entry = entries[String(pieces[0])] else { return (true, nil) }
      let name = String(pieces[1])
      let committed: URL?
      if name == entry.initialization?.lastPathComponent {
        committed = entry.initialization
      } else if let segment = entry.segments.values.first(where: { $0.url.lastPathComponent == name }) {
        committed = segment.url
      } else {
        committed = sessions.values.first { $0.entryId == entry.id && $0.published != nil && $0.manifest?.lastPathComponent == name }?.manifest
      }
      return (true, committed.flatMap { try? Data(contentsOf: $0) })
    }
  }
}

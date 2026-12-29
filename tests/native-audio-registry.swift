import Foundation

private enum RegressionError: Error {
  case assertion(String)
}

private func expect(_ condition: @autoclosure () throws -> Bool, _ message: String) throws {
  guard try condition() else { throw RegressionError.assertion(message) }
}

private func expectFailure(_ message: String, _ action: () throws -> Void) throws {
  do {
    try action()
  } catch {
    return
  }
  throw RegressionError.assertion(message)
}

private func box(_ type: String, _ payload: Data) -> Data {
  let size = UInt32(payload.count + 8)
  var result = Data([
    UInt8(truncatingIfNeeded: size >> 24), UInt8(truncatingIfNeeded: size >> 16),
    UInt8(truncatingIfNeeded: size >> 8), UInt8(truncatingIfNeeded: size)
  ])
  result.append(Data(type.utf8))
  result.append(payload)
  return result
}

private func durationHeader(_ type: String, version: UInt8, normalized: Bool) -> Data {
  var data = Data(repeating: 0x5a, count: 48)
  data[0] = version
  if normalized {
    let offset = type == "tkhd" ? (version == 1 ? 28 : 20) : (version == 1 ? 24 : 16)
    let width = version == 1 ? 8 : 4
    data.replaceSubrange(offset..<(offset + width), with: repeatElement(UInt8(0), count: width))
  }
  return box(type, data)
}

/// Deterministic structural fixture using v0 and v1 fragmented MP4 headers.
/// This is deliberately a byte-integrity fixture; playback of real AAC is tested by diagnostics.
private func initialization(normalized: Bool) -> Data {
  let movie = durationHeader("mvhd", version: 0, normalized: normalized)
  let track = durationHeader("tkhd", version: 1, normalized: normalized)
  let media = durationHeader("mdhd", version: 1, normalized: normalized)
  return box("ftyp", Data("M4A ".utf8)) +
    box("moov", movie + box("trak", track + box("mdia", media)) + box("mvex", Data()))
}

private func fragment(_ byte: UInt8) -> Data {
  box("moof", box("traf", box("tfhd", Data([0, 0, 0, 0])))) + box("mdat", Data(repeating: byte, count: 80))
}

private func segment(_ number: Int) -> SoriAudioSegmentInfo {
  SoriAudioSegmentInfo(number: number, startMs: Double(number * 10000),
    endMs: Double((number + 1) * 10000), durationMs: 10000)
}

private func stage(_ registry: SoriAudioRegistry, _ session: String, _ bytes: Data) throws -> String {
  let uri = try registry.allocateStage(sessionId: session)
  try bytes.write(to: URL(string: uri)!)
  return uri
}

private func commit(_ registry: SoriAudioRegistry, _ session: String, _ number: Int) throws -> SoriAudioSupply {
  let bytes = fragment(UInt8(number))
  let uri = try stage(registry, session, bytes)
  return try registry.commitSegment(sessionId: session, uri: uri, bytes: Int64(bytes.count),
    info: segment(number), endTimeMs: 40000, endSegment: 3)
}

private func runRegistryRegression(root: URL) throws {
  let registry = SoriAudioRegistry()
  try registry.configure(root: root)
  let raw = initialization(normalized: false)
  let normalized = initialization(normalized: true)
  try expect(SoriMP4.normalizeInitialization(raw) == normalized, "normalization changed bytes outside MP4 duration fields")
  try expectFailure("truncated initialization was accepted") {
    _ = try SoriMP4.normalizeInitialization(Data(raw.dropLast()))
  }
  let format = SoriAudioFormat(providerId: "fixture-a", itag: 140, version: "1")
  let first = try registry.open(trackId: "alias-a", positionMs: 0,
    address: "http://127.0.0.1:12345/test", generation: 1, publish: true)
  let bound = try registry.bind(sessionId: first.sessionId, format: format, durationMs: 40000, targetDuration: 10)
  let id = bound.sourceId!
  let initURI = try stage(registry, first.sessionId, raw)
  _ = try registry.commitInitialization(sessionId: first.sessionId, uri: initURI, bytes: Int64(raw.count))
  let initial = registry.readRegisteredPath("\(id)/init.mp4")
  try expect(initial.managed && initial.bytes == normalized, "initialization was not committed atomically")

  let interrupted = try stage(registry, first.sessionId, Data(fragment(0).dropLast()))
  try expectFailure("interrupted staging write entered the index") {
    _ = try registry.commitSegment(sessionId: first.sessionId, uri: interrupted, bytes: Int64(fragment(0).count),
      info: segment(0), endTimeMs: 40000, endSegment: 3)
  }
  registry.discardStage(sessionId: first.sessionId, uri: interrupted)
  let malformed = Data(fragment(0).dropLast())
  let malformedURI = try stage(registry, first.sessionId, malformed)
  try expectFailure("truncated MP4 media was accepted") {
    _ = try registry.commitSegment(sessionId: first.sessionId, uri: malformedURI, bytes: Int64(malformed.count),
      info: segment(0), endTimeMs: 40000, endSegment: 3)
  }
  try expect(try registry.currentSupply(sessionId: first.sessionId).downloaded.isEmpty,
    "rejected writes changed the confirmed interval")
  try expect(registry.readRegisteredPath("\(id)/segment-0.m4s").bytes == nil, "uncommitted media is served")

  let single = try commit(registry, first.sessionId, 0)
  try expect(single.bufferedUntilMs == 10000 && single.uri == nil,
    "initial HLS buffer was published before target + margin")
  let disjoint = try commit(registry, first.sessionId, 2)
  try expect(disjoint.downloaded.count == 2 && disjoint.bufferedUntilMs == 10000,
    "disjoint intervals were incorrectly joined")
  let suffix = try registry.open(trackId: "alias-b", positionMs: 20000,
    address: "http://127.0.0.1:23456/new", generation: 2, publish: true)
  let suffixBound = try registry.bind(sessionId: suffix.sessionId, format: format, durationMs: 40000, targetDuration: 10)
  try expect(suffixBound.sourceId == id && suffixBound.resumeAtMs == 29999, "aliases did not share the same format")
  let suffixEnded = try commit(registry, suffix.sessionId, 3)
  try expect(suffixEnded.complete && suffixEnded.startMs == 20000 && suffixEnded.generation == 2,
    "offset HLS did not end with its real offset and generation")
  _ = try registry.finish(sessionId: suffix.sessionId)
  try expect(try registry.prepareAssembly(sessionId: suffix.sessionId) == nil,
    "a complete suffix was incorrectly assembled as a complete song")
  let suffixPath = "\(id)/\(suffixEnded.manifestId!)"
  let suffixText = String(decoding: registry.readRegisteredPath(suffixPath).bytes!, as: UTF8.self)
  try expect(suffixText.contains("#EXT-X-MEDIA-SEQUENCE:2") && suffixText.contains("#EXT-X-ENDLIST"),
    "suffix EVENT has the wrong anchor or terminal state")

  let filled = try commit(registry, first.sessionId, 1)
  try expect(filled.downloaded.count == 1 && filled.complete && filled.startMs == 0 &&
    filled.publishedUntilMs == 40000 && filled.generation == 1, "gap fill did not publish the full contiguous interval")
  let firstPath = "\(id)/\(filled.manifestId!)"
  let firstText = String(decoding: registry.readRegisteredPath(firstPath).bytes!, as: UTF8.self)
  try expect(firstText.contains("#EXT-X-MEDIA-SEQUENCE:0") && firstText.contains("#EXT-X-ENDLIST"),
    "manifest lost its initial anchor")
  try expect(String(decoding: registry.readRegisteredPath(suffixPath).bytes!, as: UTF8.self) == suffixText,
    "filling the earlier gap rewrote an exposed suffix EVENT")
  _ = try registry.finish(sessionId: first.sessionId)
  let candidate = try registry.prepareAssembly(sessionId: first.sessionId)!
  let expected = normalized + fragment(0) + fragment(1) + fragment(2) + fragment(3)
  try expect(try Data(contentsOf: candidate.url) == expected, "assembled file differs from the normalized init + original media")
  try expect(registry.lookup(trackId: "alias-a") == nil, "unverified candidate exposed as ready")
  try expect(try registry.confirmAssembly(candidate, actualDurationMs: 10000) == nil, "wrong duration accepted")
  try expect(registry.lookup(trackId: "alias-a") == nil, "failed candidate survives confirmation")
  let replacement = try registry.prepareAssembly(sessionId: suffix.sessionId)!
  let complete = try registry.confirmAssembly(replacement, actualDurationMs: 40000)!
  try expect(registry.lookup(trackId: "alias-b")?.fileUri == complete.fileUri &&
    registry.lookup(trackId: "alias-a")?.fileUri == complete.fileUri, "complete audio is not shared across aliases")
  try expect(try Data(contentsOf: URL(string: complete.fileUri)!) == expected,
    "published complete file differs from the confirmed bytes")

  try expect(registry.retain(uri: filled.uri!, token: "native-hls", adoptManifest: true), "native HLS reference failed")
  registry.closeTransfer(sessionId: first.sessionId)
  registry.closeConsumer(sessionId: first.sessionId)
  registry.closeConsumer(sessionId: suffix.sessionId)
  registry.closeTransfer(sessionId: suffix.sessionId)
  try expect(registry.readRegisteredPath(suffixPath).bytes == nil, "unused suffix manifest was not released")
  try expect(registry.readRegisteredPath(firstPath).bytes != nil &&
    registry.readRegisteredPath("\(id)/segment-0.m4s").bytes != nil, "file removed while native engine still held HLS")
  try expect(registry.coverage(uri: filled.uri!)?.fileUri == complete.fileUri, "native engine cannot see verified promotion file")
  try expect(registry.retain(uri: complete.fileUri, token: "native-file"), "promotion could not retain its replacement")
  try expect(registry.readRegisteredPath("\(id)/segment-0.m4s").bytes != nil,
    "late HLS requests must remain readable while the replacement is retained")
  registry.release(token: "native-hls")
  try expect(registry.readRegisteredPath(firstPath).bytes == nil &&
    registry.readRegisteredPath("\(id)/segment-0.m4s").bytes == nil, "unused HLS files remained after detach")
  try expect(registry.lookup(trackId: "alias-a")?.fileUri == complete.fileUri, "complete source was lost with HLS cleanup")
  registry.release(token: "native-file")
  try expect(registry.retain(uri: complete.fileUri, token: "download-copy"), "download cannot retain shared complete file")
  registry.invalidate(trackId: "alias-a", uri: complete.fileUri)
  let completeURL = URL(string: complete.fileUri)!
  try expect(registry.lookup(trackId: "alias-a") == nil && FileManager.default.fileExists(atPath: completeURL.path),
    "invalidated file exposed to new consumers or removed during a copy")
  registry.release(token: "download-copy")
  try expect(!FileManager.default.fileExists(atPath: completeURL.path), "invalid source leaked after final reference released")
}

private func runResumeRegression(root: URL, checkpoint: URL) throws {
  let format = SoriAudioFormat(providerId: "audio-variant", itag: 140, version: "1")
  let registry = SoriAudioRegistry()
  try registry.configure(root: root, resumeDirectory: checkpoint)
  registry.selectResumeTrack("youtube-music:alias")
  let session = try registry.open(trackId: "alias", positionMs: 0, address: nil, generation: 0, publish: false)
  _ = try registry.bind(sessionId: session.sessionId, format: format, durationMs: 40000, targetDuration: 10)
  let raw = initialization(normalized: false)
  _ = try registry.commitInitialization(sessionId: session.sessionId,
    uri: stage(registry, session.sessionId, raw), bytes: Int64(raw.count))
  for number in 0...1 { _ = try commit(registry, session.sessionId, number) }
  registry.closeTransfer(sessionId: session.sessionId)

  let restarted = SoriAudioRegistry()
  try restarted.configure(root: root, resumeDirectory: checkpoint)
  restarted.selectResumeTrack("alias")
  let resumed = try restarted.open(trackId: "alias", positionMs: 3000, address: "http://127.0.0.1:12345",
    generation: 1, publish: true)
  try expect(resumed.uri != nil && resumed.bufferedUntilMs == 20000 && resumed.resumeAtMs == 19999,
    "a restart should serve verified fragments from the saved position")
  let later = try restarted.open(trackId: "alias", positionMs: 25000, address: "http://127.0.0.1:12345",
    generation: 1, publish: true)
  try expect(later.uri == nil, "cached fragments cannot serve a position outside their range")
  restarted.closeConsumer(sessionId: later.sessionId)
  restarted.closeTransfer(sessionId: later.sessionId)
  for number in 2...3 { _ = try commit(restarted, resumed.sessionId, number) }
  guard let assembly = try restarted.prepareAssembly(sessionId: resumed.sessionId),
        let complete = try restarted.confirmAssembly(assembly, actualDurationMs: 40000) else {
    throw RegressionError.assertion("restored fragments could not assemble into a complete track")
  }
  let verified = try Data(contentsOf: URL(string: complete.fileUri)!)
  restarted.closeConsumer(sessionId: resumed.sessionId)
  restarted.closeTransfer(sessionId: resumed.sessionId)

  let cold = SoriAudioRegistry()
  try cold.configure(root: root, resumeDirectory: checkpoint)
  cold.selectResumeTrack("alias")
  guard let restored = cold.lookup(trackId: "alias") else {
    throw RegressionError.assertion("verified M4A did not survive another restart")
  }
  try expect(try Data(contentsOf: URL(string: restored.fileUri)!) == verified, "restored M4A bytes changed")
  cold.selectResumeTrack("other-song")
  try expect(cold.lookup(trackId: "alias") != nil, "previous track no longer available in the session")
  try expect(!FileManager.default.fileExists(atPath: checkpoint.path), "previous track kept its persistent cache")
  let nextProcess = SoriAudioRegistry()
  try nextProcess.configure(root: root, resumeDirectory: checkpoint)
  nextProcess.selectResumeTrack("alias")
  try expect(nextProcess.lookup(trackId: "alias") == nil, "previous track survived the process restart")

  let reportFile = root.deletingLastPathComponent().appendingPathComponent("resume-report.json")
  try SoriDiagnostics.shared.export(to: reportFile)
  let report = try JSONSerialization.jsonObject(with: Data(contentsOf: reportFile)) as? [String: Any]
  let events = report?["events"] as? [[String: Any]] ?? []
  let saved = events.filter { $0["event"] as? String == "resume_file_saved" }
  let fields = saved.first?["fields"] as? [String: Any]
  try expect(saved.count == 1 && fields?["trackId"] as? String == "alias" &&
    fields?["bytes"] as? Int == verified.count, "the journal did not confirm the completed persistent M4A")
  let restores = events.filter { $0["event"] as? String == "resume_checkpoint_restored" }
  try expect(restores.count == 2 &&
    (restores.last?["fields"] as? [String: Any])?["complete"] as? Bool == true,
    "the journal did not distinguish restored fragments from a restored M4A")
}

private func runDownloadRegression(root: URL, checkpoint: URL) throws {
  let ids = ["youtube-music:first", "youtube-music:second"]
  let registry = SoriAudioRegistry()
  try registry.configure(root: root, resumeDirectory: checkpoint)
  try expect(registry.planDownload(pending: ids, deferred: [], blocked: true) == nil, "playback has priority")
  for (index, trackId) in ids.enumerated() {
    let id = String(trackId.dropFirst("youtube-music:".count))
    try expect(registry.planDownload(pending: ids, deferred: Array(ids.prefix(index)), blocked: false) == trackId,
      "scheduler must skip retries")
    let session = try registry.open(trackId: id, positionMs: 0, address: nil, generation: 0, publish: false)
    let format = SoriAudioFormat(providerId: id, itag: 140, version: "1")
    _ = try registry.bind(sessionId: session.sessionId, format: format, durationMs: 40000, targetDuration: 10)
    let raw = initialization(normalized: false)
    _ = try registry.commitInitialization(sessionId: session.sessionId,
      uri: stage(registry, session.sessionId, raw), bytes: Int64(raw.count))
    for number in 0...index { _ = try commit(registry, session.sessionId, number) }
    try expect(registry.planDownload(pending: ids, deferred: ids.filter { $0 != trackId }, blocked: false) == nil,
      "an active transfer must not be duplicated")
    registry.closeTransfer(sessionId: session.sessionId)
  }
  let cold = SoriAudioRegistry()
  try cold.configure(root: root, resumeDirectory: checkpoint)
  cold.selectResumeTrack("other-song")
  for (index, trackId) in ids.enumerated() {
    _ = cold.planDownload(pending: Array(ids.dropFirst(index)), deferred: [], blocked: false)
    let id = String(trackId.dropFirst("youtube-music:".count))
    let session = try cold.open(trackId: id, positionMs: 0, address: nil, generation: 0, publish: false)
    try expect(session.bufferedUntilMs == Double(index + 1) * 10000 && session.completeFile == nil,
      "restart must restore only confirmed fragments of this download")
    for number in (index + 1)...3 { _ = try commit(cold, session.sessionId, number) }
    guard let assembly = try cold.prepareAssembly(sessionId: session.sessionId) else {
      throw RegressionError.assertion("resumed file could not be assembled")
    }
    try expect(try cold.confirmAssembly(assembly, actualDurationMs: 40000) != nil, "verified download missing")
    cold.closeTransfer(sessionId: session.sessionId)
  }
  let last = SoriAudioRegistry()
  try last.configure(root: root, resumeDirectory: checkpoint)
  _ = last.planDownload(pending: [ids[1]], deferred: [], blocked: false)
  try expect(last.lookup(trackId: "second") != nil, "completed download lost before SQLite commit")
  _ = last.planDownload(pending: [], deferred: [], blocked: false)
  let directory = checkpoint.deletingLastPathComponent().appendingPathComponent("sori-download-resume")
  try expect(try FileManager.default.contentsOfDirectory(atPath: directory.path).isEmpty, "orphaned download")
}

@main
struct NativeAudioRegistryRegression {
  static func main() throws {
    let temporary = FileManager.default.temporaryDirectory.appendingPathComponent("sori-regression-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: temporary, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: temporary) }
    try runRegistryRegression(root: temporary.appendingPathComponent("sori-playback", isDirectory: true))
    try SoriDiagnostics.shared.configure(directory: temporary.appendingPathComponent("journal", isDirectory: true),
      sessionId: "resume-regression", enabled: true)
    try runResumeRegression(root: temporary.appendingPathComponent("sori-playback", isDirectory: true),
      checkpoint: temporary.appendingPathComponent("resume", isDirectory: true))
    try runDownloadRegression(root: temporary.appendingPathComponent("sori-playback", isDirectory: true),
      checkpoint: temporary.appendingPathComponent("resume", isDirectory: true))
    let result = "Native registry: restart checkpoints and atomic commits, MP4 byte equivalence, disjoint ranges, manifest generations, assembly and reference ownership verified"
    if CommandLine.arguments.count > 1 {
      try Data(result.utf8).write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
    }
    print(result)
  }
}

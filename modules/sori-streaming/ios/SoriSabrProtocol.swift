import Foundation

/// The supported wire subset is the audio-only VOD flow of googlevideo 5.2.0.
/// Errors carry controlled categories; provider payloads, URLs and tokens never
/// become diagnostic strings.
enum SoriSabrFault: Error {
  case malformedProtocol
  case unsupportedFormat
  case formatChanged
  case invalidDescriptor
  case renewDescriptor
  case protection(Int)
  case provider(Int)
  case http(Int)
  case responseType
  case timeout
  case network(Int)
  case storage(Int)
  case stalled
  case cancelled

  var category: String {
    switch self {
    case .malformedProtocol: return "malformed_protocol"
    case .unsupportedFormat: return "unsupported_format"
    case .formatChanged: return "format_changed"
    case .invalidDescriptor: return "invalid_descriptor"
    case .renewDescriptor: return "renew_descriptor"
    case .protection: return "protection"
    case .provider: return "provider_error"
    case .http: return "http_error"
    case .responseType: return "response_type"
    case .timeout: return "timeout"
    case .network: return "network"
    case .storage: return "storage"
    case .stalled: return "stall"
    case .cancelled: return "cancelled"
    }
  }

  var code: Int? {
    switch self {
    case .protection(let code), .provider(let code), .http(let code), .network(let code), .storage(let code): return code
    default: return nil
    }
  }

  var needsResolution: Bool {
    switch self {
    case .renewDescriptor, .invalidDescriptor, .formatChanged, .protection, .provider: return true
    case .http(let status): return [401, 403, 404, 410].contains(status)
    default: return false
    }
  }

  var retryable: Bool {
    switch self {
    case .timeout, .network, .stalled: return true
    case .http(let status): return status == 408 || status == 429 || status >= 500
    default: return false
    }
  }

  var allowsReferenceFallback: Bool {
    switch self {
    case .malformedProtocol, .unsupportedFormat, .responseType: return true
    default: return false
    }
  }
}

struct SoriSabrFormat: Codable {
  let itag: Int
  let lastModified: String
  let xtags: String?
  let mimeType: String
  let durationMs: Double
  let targetDurationSec: Double
  let bitrate: Int
  let audioTrackId: String?
  let isDrc: Bool
  let isVb: Bool?
  let audioCodec: Int?
  let spatialCapabilityBitmask: Int?
  let numChannels: Int?

  var identifier: SoriSabrFormatID {
    SoriSabrFormatID(itag: itag, lastModified: UInt64(lastModified), xtags: xtags)
  }
}

struct SoriSabrDescriptor: Codable {
  let providerId: String
  let url: String
  let ustreamerConfig: String
  let poToken: String?
  let clientName: Int
  let clientVersion: String
  let format: SoriSabrFormat

  func validatedURL() throws -> URL {
    guard let url = URL(string: url), SoriSabrProtocol.allowed(url),
          providerId.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) != nil,
          format.mimeType.hasPrefix("audio/mp4"), format.mimeType.contains("mp4a"),
          format.itag > 0, format.itag <= Int(Int32.max), UInt64(format.lastModified) != nil,
          format.durationMs.isFinite, format.durationMs > 0, format.durationMs < Double(Int64.max),
          format.targetDurationSec.isFinite, format.targetDurationSec > 0, format.targetDurationSec < 3600,
          clientName > 0, !clientVersion.isEmpty,
          let config = SoriSabrProtocol.base64(ustreamerConfig), !config.isEmpty,
          poToken == nil || SoriSabrProtocol.base64(poToken ?? "") != nil else {
      throw SoriSabrFault.invalidDescriptor
    }
    if let source = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "source" })?.value,
       source == "yt_live_broadcast" || source == "yt_premiere_broadcast" {
      throw SoriSabrFault.unsupportedFormat
    }
    return url
  }
}

enum SoriSabrProtocol {
  static func allowed(_ url: URL) -> Bool {
    guard let host = url.host?.lowercased(), url.scheme?.lowercased() == "https",
          url.user == nil, url.password == nil, url.port == nil || url.port == 443 else { return false }
    return host == "googlevideo.com" || host.hasSuffix(".googlevideo.com")
  }

  static func base64(_ value: String) -> Data? {
    let normalized = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    return Data(base64Encoded: normalized + String(repeating: "=", count: (4 - normalized.count % 4) % 4))
  }

  static func requestURL(_ url: URL, number: Int) throws -> URL {
    guard allowed(url), var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
      throw SoriSabrFault.invalidDescriptor
    }
    // Preserve the original percent-encoded signed query values where possible.
    // URLComponents otherwise changes escaped '+' characters on some runtimes.
    let original = components.percentEncodedQuery ?? ""
    let filtered = original.split(separator: "&", omittingEmptySubsequences: true).filter {
      $0.split(separator: "=", maxSplits: 1).first != "rn"
    }.map(String.init)
    components.percentEncodedQuery = (filtered + ["rn=\(number)"]).joined(separator: "&")
    guard let result = components.url else { throw SoriSabrFault.invalidDescriptor }
    return result
  }

  static func expired(_ url: URL, now: TimeInterval = Date().timeIntervalSince1970) -> Bool {
    guard let value = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "expire" })?.value,
          let deadline = Double(value) else { return false }
    return deadline <= now
  }

  static func nextFallback(_ url: URL) -> URL? {
    guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false),
          let host = components.host, let query = components.queryItems,
          let fvip = query.first(where: { $0.name == "fvip" })?.value,
          let raw = query.first(where: { $0.name == "mn" })?.value else { return nil }
    let oldCount = Int(query.first(where: { $0.name == "fallback_count" })?.value ?? "0") ?? 0
    guard oldCount >= 0, oldCount < Int.max else { return nil }
    let nodes = raw.split(separator: ",")
    let next = oldCount + 1
    guard nodes.indices.contains(next), let dot = host.firstIndex(of: ".") else { return nil }
    let prefix = host.hasPrefix("rr") ? "rr" : "r"
    components.host = "\(prefix)\(fvip)---\(nodes[next])\(host[dot...])"
    let original = components.percentEncodedQuery ?? ""
    let filtered = original.split(separator: "&", omittingEmptySubsequences: true).filter {
      $0.split(separator: "=", maxSplits: 1).first != "fallback_count"
    }.map(String.init)
    components.percentEncodedQuery = (filtered + ["fallback_count=\(next)"]).joined(separator: "&")
    guard let candidate = components.url, allowed(candidate) else { return nil }
    return candidate
  }
}

struct SoriProtoWriter {
  private(set) var data = Data()

  private mutating func varint(_ value: UInt64) {
    var remaining = value
    while remaining > 127 {
      data.append(UInt8(remaining & 0x7f) | 0x80)
      remaining >>= 7
    }
    data.append(UInt8(remaining))
  }

  mutating func uint(_ field: Int, _ value: UInt64) {
    varint(UInt64(field << 3)); varint(value)
  }

  mutating func int(_ field: Int, _ value: Int64) { uint(field, UInt64(bitPattern: value)) }
  mutating func bool(_ field: Int, _ value: Bool) { uint(field, value ? 1 : 0) }

  mutating func bytes(_ field: Int, _ value: Data) {
    varint(UInt64(field << 3 | 2)); varint(UInt64(value.count)); data.append(value)
  }

  mutating func string(_ field: Int, _ value: String) { bytes(field, Data(value.utf8)) }
}

struct SoriProtoReader {
  private enum Value {
    case integer(UInt64), bytes(Data), fixed64(UInt64), fixed32(UInt32)
  }

  private var fields: [Int: [Value]] = [:]

  private static func varint(_ data: Data, _ index: inout Int) throws -> UInt64 {
    var value: UInt64 = 0
    for byteIndex in 0..<10 {
      guard index < data.count else { throw SoriSabrFault.malformedProtocol }
      let byte = data[index]
      index += 1
      if byteIndex == 9 && byte > 1 { throw SoriSabrFault.malformedProtocol }
      value |= UInt64(byte & 0x7f) << (byteIndex * 7)
      if byte & 0x80 == 0 { return value }
    }
    throw SoriSabrFault.malformedProtocol
  }

  init(_ bytes: Data) throws {
    let data = Data(bytes)
    var index = 0
    while index < data.count {
      let tag = try Self.varint(data, &index)
      let field = Int(tag >> 3)
      guard field > 0, field <= 536870911 else { throw SoriSabrFault.malformedProtocol }
      let value: Value
      switch tag & 7 {
      case 0: value = .integer(try Self.varint(data, &index))
      case 1:
        guard data.count - index >= 8 else { throw SoriSabrFault.malformedProtocol }
        var result: UInt64 = 0
        for i in 0..<8 { result |= UInt64(data[index + i]) << (i * 8) }
        index += 8; value = .fixed64(result)
      case 2:
        let count = try Self.varint(data, &index)
        guard count <= UInt64(data.count - index) else { throw SoriSabrFault.malformedProtocol }
        value = .bytes(Data(data[index..<(index + Int(count))]))
        index += Int(count)
      case 5:
        guard data.count - index >= 4 else { throw SoriSabrFault.malformedProtocol }
        var result: UInt32 = 0
        for i in 0..<4 { result |= UInt32(data[index + i]) << (i * 8) }
        index += 4; value = .fixed32(result)
      default: throw SoriSabrFault.malformedProtocol
      }
      fields[field, default: []].append(value)
    }
  }

  func uint(_ field: Int) -> UInt64? {
    guard case .integer(let value)? = fields[field]?.last else { return nil }
    return value
  }

  func int(_ field: Int) -> Int64? { uint(field).map { Int64(bitPattern: $0) } }
  func bool(_ field: Int) -> Bool { (uint(field) ?? 0) != 0 }

  func bytes(_ field: Int) -> Data? {
    guard case .bytes(let value)? = fields[field]?.last else { return nil }
    return value
  }

  func strings(_ field: Int) -> String? { bytes(field).flatMap { String(data: $0, encoding: .utf8) } }

  func messages(_ field: Int) throws -> [SoriProtoReader] {
    try (fields[field] ?? []).compactMap { value in
      guard case .bytes(let bytes) = value else { return nil }
      return try SoriProtoReader(bytes)
    }
  }

  func message(_ field: Int) throws -> SoriProtoReader? {
    try bytes(field).map(SoriProtoReader.init)
  }

  func double(_ field: Int) -> Double? {
    guard case .fixed64(let value)? = fields[field]?.last else { return nil }
    return Double(bitPattern: value)
  }

  func repeatedInts(_ field: Int) throws -> [Int] {
    var result: [Int] = []
    for value in fields[field] ?? [] {
      switch value {
      case .integer(let integer):
        result.append(Int(Int32(truncatingIfNeeded: integer)))
      case .bytes(let bytes):
        var offset = 0
        while offset < bytes.count {
          result.append(Int(Int32(truncatingIfNeeded: try Self.varint(bytes, &offset))))
        }
      default: break
      }
    }
    return result
  }
}

/// UMP prefix integers are not protobuf varints. The first byte selects
/// 1...5 bytes, with the remaining bits stored little-endian.
final class SoriUMPDecoder {
  private var buffer = Data()
  private var offset = 0
  private let maximumPartBytes = 16 * 1024 * 1024

  private func integer(at index: Int) -> (Int, Int)? {
    guard index < buffer.count else { return nil }
    let first = buffer[index]
    let width = first < 128 ? 1 : first < 192 ? 2 : first < 224 ? 3 : first < 240 ? 4 : 5
    guard buffer.count - index >= width else { return nil }
    if width == 5 {
      var value: UInt32 = 0
      for i in 0..<4 { value |= UInt32(buffer[index + i + 1]) << (i * 8) }
      return (Int(value), index + width)
    }
    var value = Int(first & UInt8(0xff >> (width == 1 ? 1 : width)))
    let initialBits = width == 1 ? 7 : 8 - width
    for i in 1..<width { value |= Int(buffer[index + i]) << (initialBits + 8 * (i - 1)) }
    return (value, index + width)
  }

  /// The callback returns false to intentionally end the HTTP request after an
  /// already committed fragment (for the diagnostic initial-buffer probe).
  func feed(_ chunk: Data, onPart: (Int, Data) throws -> Bool) throws -> Bool {
    buffer.append(chunk)
    while let (type, sizeOffset) = integer(at: offset),
          let (size, payload) = integer(at: sizeOffset) {
      guard size <= maximumPartBytes else { throw SoriSabrFault.malformedProtocol }
      guard buffer.count - payload >= size else { break }
      offset = payload + size
      if try !onPart(type, Data(buffer[payload..<offset])) { return false }
    }
    if offset > 0 {
      buffer = Data(buffer.dropFirst(offset))
      offset = 0
    }
    guard buffer.count <= maximumPartBytes + 10 else { throw SoriSabrFault.malformedProtocol }
    return true
  }

  func finish() throws {
    guard buffer.count == offset else { throw SoriSabrFault.malformedProtocol }
  }
}

struct SoriSabrFormatID: Equatable {
  let itag: Int
  let lastModified: UInt64?
  let xtags: String?

  init(itag: Int, lastModified: UInt64?, xtags: String?) {
    self.itag = itag
    self.lastModified = lastModified
    self.xtags = xtags
  }

  init?(_ message: SoriProtoReader) {
    guard let itag = message.int(1), itag > 0, itag <= Int64(Int32.max) else { return nil }
    self.init(itag: Int(itag), lastModified: message.uint(2), xtags: message.strings(3))
  }

  var encoded: Data {
    var writer = SoriProtoWriter()
    writer.int(1, Int64(itag))
    if let lastModified { writer.uint(2, lastModified) }
    if let xtags { writer.string(3, xtags) }
    return writer.data
  }

  func matches(_ selected: SoriSabrFormatID) -> Bool {
    itag == selected.itag && (xtags ?? "") == (selected.xtags ?? "")
  }

  func versionMatches(_ selected: SoriSabrFormatID) -> Bool {
    guard let actual = lastModified, let expected = selected.lastModified, actual > 0, expected > 0 else { return true }
    return actual == expected
  }
}

struct SoriSabrMediaHeader {
  let headerId: Int
  let initialization: Bool
  let number: Int
  let startMs: Double
  let durationMs: Double
  let expectedBytes: Int64

  init(_ message: SoriProtoReader, targetDuration: Double) throws {
    let header = message.uint(1) ?? 0
    guard header < 256 else { throw SoriSabrFault.malformedProtocol }
    headerId = Int(header)
    initialization = message.bool(8)
    let segment = message.int(9) ?? (initialization ? 0 : -1)
    guard segment >= 0, segment < Int64(Int32.max) else { throw SoriSabrFault.malformedProtocol }
    number = Int(segment)
    let range = try message.message(15)
    let scale = Double(range?.int(3) ?? 0)
    let start = Double(message.int(11) ?? 0)
    let duration = Double(message.int(12) ?? 0)
    startMs = start > 0 ? start : scale > 0 ? floor(Double(range?.int(1) ?? 0) * 1000 / scale) : 0
    durationMs = duration > 0 ? duration : scale > 0 && (range?.int(2) ?? 0) > 0
      ? ceil(Double(range?.int(2) ?? 0) * 1000 / scale) : targetDuration * 1000
    expectedBytes = message.int(14) ?? 0
    guard expectedBytes >= 0, expectedBytes <= 16 * 1024 * 1024, startMs >= 0,
          initialization || (durationMs > 0 && durationMs < 3600000),
          (message.int(17) ?? 0) == 0 else { throw SoriSabrFault.unsupportedFormat }
  }
}

struct SoriSabrBufferedRange {
  let first: Int
  let last: Int
  let startMs: Double
  let endMs: Double

  init(_ interval: SoriAudioInterval) {
    first = interval.firstSegment; last = interval.lastSegment
    startMs = interval.startMs; endMs = interval.endMs
  }
}

/// Stateful protocol handling, independent of URLSession and file transport.
/// Only complete MEDIA_END-confirmed objects are handed to the source registry.
final class SoriSabrMachine {
  typealias InitializationSink = (Data) throws -> Void
  typealias SegmentSink = (SoriAudioSegmentInfo, Data, Double, Int?) throws -> Void
  private struct Pending {
    let header: SoriSabrMediaHeader
    var bytes = Data()
  }

  private let descriptor: SoriSabrDescriptor
  private let configuration: Data
  private let credential: Data?
  private let initializationSink: InitializationSink
  private let segmentSink: SegmentSink
  private let protectionObserver: (Int) -> Void
  private var pending: [Int: Pending] = [:]
  private var pendingBytes = 0
  private(set) var serverFormat: SoriSabrFormatID?
  private(set) var hasInitialization = false
  private(set) var endTimeMs: Double
  private(set) var endSegment: Int?
  private(set) var backoffMs = 0
  private var cookie: Data?
  private var contexts: [Int: Data] = [:]
  private var contextOrder: [Int] = []
  private var activeContexts: Set<Int> = []
  private var cuepoints: [String: Data] = [:]
  private var cuepointOrder: [String] = []
  private(set) var redirect: URL?
  private(set) var serverSeekMs: Double?
  private(set) var lastProtection: Int?

  init(descriptor: SoriSabrDescriptor, initialization: @escaping InitializationSink,
       segment: @escaping SegmentSink, protection: @escaping (Int) -> Void = { _ in }) throws {
    _ = try descriptor.validatedURL()
    self.descriptor = descriptor
    guard let config = SoriSabrProtocol.base64(descriptor.ustreamerConfig) else { throw SoriSabrFault.invalidDescriptor }
    configuration = config
    credential = descriptor.poToken.flatMap(SoriSabrProtocol.base64)
    initializationSink = initialization
    segmentSink = segment
    protectionObserver = protection
    endTimeMs = descriptor.format.durationMs
  }

  func beginResponse() {
    pending.removeAll()
    pendingBytes = 0
    redirect = nil
    serverSeekMs = nil
  }

  func requestBody(positionMs: Double, elapsedMs: Int64, bandwidth: Int64,
                   ranges: [SoriSabrBufferedRange]) -> Data {
    let format = descriptor.format
    var abr = SoriProtoWriter()
    abr.bool(22, false)
    abr.int(23, bandwidth)
    abr.int(28, Int64(positionMs.rounded()))
    abr.int(29, elapsedMs)
    abr.int(34, 2)
    abr.int(36, elapsedMs)
    if let audioCodec = format.audioCodec {
      var audio = SoriProtoWriter()
      audio.int(1, Int64(audioCodec))
      if let channels = format.numChannels { audio.int(2, Int64(channels)) }
      if let spatial = format.spatialCapabilityBitmask { audio.int(6, Int64(spatial)) }
      var capabilities = SoriProtoWriter()
      capabilities.bytes(2, audio.data)
      capabilities.int(5, 3)
      abr.bytes(38, capabilities.data)
    }
    abr.int(39, elapsedMs)
    abr.int(40, 1)
    abr.bool(46, format.isVb == true ? false : format.isDrc)
    if let track = format.audioTrackId { abr.string(69, track) }
    abr.bool(71, true)
    if let boost = format.isVb { abr.bool(76, boost) }
    abr.bool(85, false)

    var request = SoriProtoWriter()
    request.bytes(1, abr.data)
    if hasInitialization, let serverFormat {
      request.bytes(2, serverFormat.encoded)
      for range in ranges {
        var buffered = SoriProtoWriter()
        buffered.bytes(1, serverFormat.encoded)
        let start = Int64(range.startMs.rounded())
        let duration = max(0, Int64((range.endMs - range.startMs).rounded()))
        buffered.int(2, start)
        buffered.int(3, duration)
        buffered.int(4, Int64(range.first))
        buffered.int(5, Int64(range.last))
        var time = SoriProtoWriter()
        time.int(1, start); time.int(2, duration); time.int(3, 1000)
        buffered.bytes(6, time.data)
        request.bytes(3, buffered.data)
      }
    }
    request.bytes(5, configuration)
    request.bytes(16, format.identifier.encoded)
    var client = SoriProtoWriter()
    client.int(16, Int64(descriptor.clientName))
    client.string(17, descriptor.clientVersion)
    var streamer = SoriProtoWriter()
    streamer.bytes(1, client.data)
    if let credential { streamer.bytes(2, credential) }
    if let cookie { streamer.bytes(3, cookie) }
    for type in contextOrder where activeContexts.contains(type) {
      guard let value = contexts[type] else { continue }
      var context = SoriProtoWriter()
      context.int(1, Int64(type)); context.bytes(2, value)
      streamer.bytes(5, context.data)
    }
    for type in contextOrder where !activeContexts.contains(type) && contexts[type] != nil {
      streamer.int(6, Int64(type))
    }
    request.bytes(19, streamer.data)
    for id in cuepointOrder {
      if let info = cuepoints[id] { request.bytes(24, info) }
    }
    return request.data
  }

  func process(type: Int, bytes: Data) throws {
    switch type {
    case 42: try formatInitialization(SoriProtoReader(bytes))
    case 20: try mediaHeader(SoriProtoReader(bytes))
    case 21: try media(bytes)
    case 22: try mediaEnd(bytes)
    case 35:
      let policy = try SoriProtoReader(bytes)
      backoffMs = max(0, Int(policy.int(4) ?? 0))
      cookie = policy.bytes(7)
    case 43:
      let message = try SoriProtoReader(bytes)
      guard let raw = message.strings(1), let url = URL(string: raw),
            SoriSabrProtocol.allowed(url) else { throw SoriSabrFault.invalidDescriptor }
      redirect = url
    case 44:
      let code = try SoriProtoReader(bytes).int(2) ?? 0
      throw SoriSabrFault.provider(Int(clamping: code))
    case 45:
      let message = try SoriProtoReader(bytes)
      if message.int(3) == 10 {
        let scale = Double(message.int(2) ?? 1000)
        let position = floor(Double(message.int(1) ?? 0) * 1000 / max(1, scale))
        guard position >= 0, position < descriptor.format.durationMs else { throw SoriSabrFault.unsupportedFormat }
        serverSeekMs = position
        cuepoints.removeAll(); cuepointOrder.removeAll()
      }
    case 46: throw SoriSabrFault.renewDescriptor
    case 57: try updateContext(SoriProtoReader(bytes))
    case 58:
      let value = Int(clamping: try SoriProtoReader(bytes).int(1) ?? 0)
      if value != lastProtection { lastProtection = value; protectionObserver(value) }
      if value == 3 { throw SoriSabrFault.protection(value) }
    case 59: try contextPolicy(SoriProtoReader(bytes))
    case 69: try updateCuepoints(SoriProtoReader(bytes))
    case 12: throw SoriSabrFault.unsupportedFormat // encrypted/Onesie media is outside AAC VOD
    default: break // informational UMP parts ignored by SabrStream
    }
  }

  private func formatInitialization(_ message: SoriProtoReader) throws {
    guard message.strings(1) == descriptor.providerId,
          let raw = try message.message(2), let id = SoriSabrFormatID(raw),
          id.matches(descriptor.format.identifier) else { return }
    guard id.versionMatches(descriptor.format.identifier) else { throw SoriSabrFault.formatChanged }
    if let mime = message.strings(5), !mime.hasPrefix("audio/mp4") { throw SoriSabrFault.unsupportedFormat }
    serverFormat = id
    let ticks = Double(message.int(9) ?? 0)
    let scale = Double(message.int(10) ?? 1000)
    let duration = ticks > 0 && scale > 0 ? ceil(ticks * 1000 / scale) : Double(message.int(3) ?? 0)
    if duration > 0, duration.isFinite, duration < Double(Int64.max) { endTimeMs = duration }
    if let last = message.int(4), last > 0, last < Int64(Int32.max) { endSegment = Int(last) }
  }

  private func mediaHeader(_ message: SoriProtoReader) throws {
    guard message.strings(2) == descriptor.providerId, let serverFormat else { return }
    let rawId = try message.message(13).flatMap(SoriSabrFormatID.init)
    let id = rawId ?? SoriSabrFormatID(itag: Int(message.int(3) ?? 0),
      lastModified: message.uint(4), xtags: message.strings(5))
    guard id.matches(serverFormat) else { return }
    guard id.versionMatches(descriptor.format.identifier) else { throw SoriSabrFault.formatChanged }
    let header = try SoriSabrMediaHeader(message, targetDuration: descriptor.format.targetDurationSec)
    if let previous = pending[header.headerId] { pendingBytes -= previous.bytes.count }
    pending[header.headerId] = Pending(header: header)
  }

  private func media(_ bytes: Data) throws {
    guard let first = bytes.first else { throw SoriSabrFault.malformedProtocol }
    let id = Int(first)
    guard let current = pending[id] else { return }
    let count = bytes.count - 1
    guard current.bytes.count + count <= 16 * 1024 * 1024,
          pendingBytes + count <= 32 * 1024 * 1024 else { throw SoriSabrFault.malformedProtocol }
    pending[id]?.bytes.append(bytes.dropFirst())
    pendingBytes += count
  }

  private func mediaEnd(_ bytes: Data) throws {
    guard let first = bytes.first else { throw SoriSabrFault.malformedProtocol }
    guard let current = pending.removeValue(forKey: Int(first)) else { return }
    pendingBytes -= current.bytes.count
    let header = current.header
    guard !current.bytes.isEmpty,
          header.expectedBytes == 0 || header.expectedBytes == Int64(current.bytes.count) else {
      // Never commit a truncated segment. A new request will use the confirmed range.
      return
    }
    if header.initialization {
      try initializationSink(current.bytes)
      hasInitialization = true
    } else {
      let duration = Self.emsgDuration(current.bytes) ?? header.durationMs
      let info = SoriAudioSegmentInfo(number: header.number, startMs: header.startMs,
        endMs: header.startMs + duration, durationMs: duration)
      try segmentSink(info, current.bytes, endTimeMs, endSegment)
      hasInitialization = true
    }
  }

  private static func emsgDuration(_ data: Data) -> Double? {
    // googlevideo uses Target-Duration-Us from the ASCII headers in EMSG.
    // The box is ancillary and the actual MP4 bytes are retained unchanged.
    guard let boxes = try? SoriMP4.boxes(data, from: 0, to: data.count) else { return nil }
    var duration: Double?
    for box in boxes.prefix(32) where box.type == "emsg" {
      let body = String(decoding: data[box.payload..<box.end], as: UTF8.self)
      guard let range = body.range(of: "Target-Duration-Us:") else { continue }
      let tail = body[range.upperBound...].drop(while: { $0 == " " || $0 == "\t" })
      let digits = tail.prefix(while: { $0.isNumber || $0 == "." })
      if let micros = Double(digits), micros > 0, micros < 3_600_000_000 { duration = micros / 1000 }
    }
    return duration
  }

  private func updateContext(_ message: SoriProtoReader) throws {
    guard let type = message.int(1), type >= 0, type <= Int64(Int32.max),
          let value = message.bytes(3), !value.isEmpty else { return }
    let key = Int(type)
    if message.int(5) == 2, contexts[key] != nil { return }
    guard value.count <= 1024 * 1024, contexts.count < 128 || contexts[key] != nil else { throw SoriSabrFault.malformedProtocol }
    if contexts[key] == nil { contextOrder.append(key) }
    contexts[key] = value
    if message.bool(4) { activeContexts.insert(key) }
  }

  private func contextPolicy(_ message: SoriProtoReader) throws {
    activeContexts.formUnion(try message.repeatedInts(1))
    activeContexts.subtract(try message.repeatedInts(2))
    for type in try message.repeatedInts(3) {
      contexts.removeValue(forKey: type)
      contextOrder.removeAll { $0 == type }
    }
  }

  private func updateCuepoints(_ message: SoriProtoReader) throws {
    for info in try message.messages(1) {
      guard let cue = try info.message(1), let time = try info.message(4) else { continue }
      let id = cue.strings(6) ?? ""
      if cue.int(2) == 3 {
        cuepoints.removeValue(forKey: id); cuepointOrder.removeAll { $0 == id }; continue
      }
      if cuepoints[id] != nil { continue }
      let scale = max(1, Double(time.int(3) ?? 1000))
      let start = floor(Double(time.int(1) ?? 0) * 1000 / scale) - (cue.double(4) ?? 0) * 1000
      let duration = (cue.double(3) ?? 0) * 1000
      guard start.isFinite, duration.isFinite, abs(start) < Double(Int64.max),
            abs(duration) < Double(Int64.max), cuepoints.count < 128 else { throw SoriSabrFault.malformedProtocol }
      var writer = SoriProtoWriter()
      writer.string(7, id); writer.int(8, 11)
      writer.int(10, Int64(floor(start))); writer.int(11, Int64(duration))
      cuepoints[id] = writer.data; cuepointOrder.append(id)
    }
  }
}

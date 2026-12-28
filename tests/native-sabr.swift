import Foundation

private struct Fixture: Codable {
  let descriptor: SoriSabrDescriptor
  let initial: Data
  let first: Data
  let second: Data
  let third: Data
  let response: Data
  let tail: Data
  let requestInitial: Data
  let requestNext: Data
}

private enum TestFailure: Error { case failed(String) }

private func expect(_ condition: @autoclosure () throws -> Bool, _ message: String) throws {
  guard try condition() else { throw TestFailure.failed(message) }
}

private func expectFailure(_ work: () throws -> Void, category: String) throws {
  do { try work() }
  catch let error as SoriSabrFault {
    try expect(error.category == category, "Wrong protocol fault: \(error.category)")
    return
  }
  throw TestFailure.failed("Expected \(category)")
}

/// URLProtocol supplies real URLSession delegate callbacks without contacting
/// the provider. Its first response fails *after* handing off confirmed media.
private final class FixtureURLProtocol: URLProtocol {
  static let lock = NSLock()
  static var responses: [(Data, Bool)] = []
  static var bodies: [Data] = []
  private var stopped = false
  private let state = NSLock()

  static func configure(_ responses: [(Data, Bool)]) {
    lock.lock(); self.responses = responses; bodies.removeAll(); lock.unlock()
  }

  static func requests() -> [Data] {
    lock.lock(); defer { lock.unlock() }
    return bodies
  }

  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

  override func startLoading() {
    Self.lock.lock()
    let body: Data
    if let bytes = request.httpBody { body = bytes }
    else if let stream = request.httpBodyStream {
      stream.open()
      var chunks = Data()
      var buffer = [UInt8](repeating: 0, count: 8192)
      while stream.hasBytesAvailable {
        let count = stream.read(&buffer, maxLength: buffer.count)
        if count <= 0 { break }
        chunks.append(contentsOf: buffer.prefix(count))
      }
      stream.close()
      body = chunks
    } else { body = Data() }
    Self.bodies.append(body)
    let plan = Self.responses.isEmpty ? nil : Self.responses.removeFirst()
    Self.lock.unlock()
    guard let (bytes, fail) = plan, let url = request.url,
          let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/vnd.yt-ump"]) else {
      client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
      return
    }
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    let split = bytes.count / 2
    client?.urlProtocol(self, didLoad: Data(bytes.prefix(split)))
    client?.urlProtocol(self, didLoad: Data(bytes.dropFirst(split)))
    DispatchQueue.global().asyncAfter(deadline: .now() + 0.1) { [weak self] in
      guard let self else { return }
      self.state.lock(); let stopped = self.stopped; self.state.unlock()
      guard !stopped else { return }
      if fail { self.client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost)) }
      else { self.client?.urlProtocolDidFinishLoading(self) }
    }
  }

  override func stopLoading() {
    state.lock(); stopped = true; state.unlock()
  }
}

@main
struct NativeSabrTest {
  static func main() async throws {
    let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
    var initialization = Data()
    var fragments: [(SoriAudioSegmentInfo, Data)] = []
    var protections: [Int] = []
    let machine = try SoriSabrMachine(descriptor: fixture.descriptor,
      initialization: { initialization = $0 },
      segment: { info, bytes, end, number in
        guard end == 30000, number == 3 else { throw TestFailure.failed("Incorrect timeline") }
        fragments.append((info, bytes))
      },
      protection: { protections.append($0) })
    try expect(machine.requestBody(positionMs: 0, elapsedMs: 0, bandwidth: 0, ranges: []) == fixture.requestInitial,
      "Initial protobuf request differs from googlevideo")
    let decoder = SoriUMPDecoder()
    machine.beginResponse()
    // Split every prefix and payload boundary, including multi-byte UMP ints.
    for byte in fixture.response {
      _ = try decoder.feed(Data([byte])) { type, data in try machine.process(type: type, bytes: data); return true }
    }
    try decoder.finish()
    try expect(initialization == fixture.initial && fragments.count == 2,
      "Initialization/media or truncated segment handling differs")
    try expect(fragments[0].0.startMs == 0 && fragments[0].0.durationMs == 10000 &&
      fragments[0].1 == fixture.first && fragments[1].1 == fixture.second, "Time range decoding or audio bytes differ")
    try expect(protections == [1], "Unexpected protection status")
    let range = SoriAudioInterval(firstSegment: 1, lastSegment: 2, startMs: 0, endMs: 20000)
    try expect(machine.requestBody(positionMs: 20000, elapsedMs: 3000, bandwidth: 16000,
      ranges: [SoriSabrBufferedRange(range)]) == fixture.requestNext,
      "Cookie, contexts or buffered ranges differ from googlevideo")
    machine.beginResponse()
    let tailDecoder = SoriUMPDecoder()
    _ = try tailDecoder.feed(fixture.tail) { type, data in try machine.process(type: type, bytes: data); return true }
    try tailDecoder.finish()
    try expect(fragments.map { $0.0.number } == [1, 2, 3] && fragments.last?.1 == fixture.third,
      "Retry did not recover the full remaining segment")
    try expect(machine.redirect?.host == "rr2---sn-fixture.googlevideo.com", "Redirect not retained")
    try expectFailure({ try machine.process(type: 58, bytes: Data([8, 3])) }, category: "protection")
    try expectFailure({ try machine.process(type: 46, bytes: Data()) }, category: "renew_descriptor")
    let truncated = SoriUMPDecoder()
    _ = try truncated.feed(Data([21, 5, 1])) { _, _ in true }
    try expectFailure({ try truncated.finish() }, category: "malformed_protocol")
    try expect(!SoriSabrProtocol.allowed(URL(string: "https://googlevideo.com.example.com/a")!), "Foreign URL accepted")

    let temp = FileManager.default.temporaryDirectory.appendingPathComponent("sori-sabr-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: temp) }
    let registry = SoriAudioRegistry()
    try registry.configure(root: temp.appendingPathComponent("sori-playback", isDirectory: true))
    let supply = try registry.open(trackId: "retry", positionMs: 0, address: "http://127.0.0.1:1234/fixture", generation: 1, publish: true)
    FixtureURLProtocol.configure([(fixture.response, true), (fixture.tail, false)])
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [FixtureURLProtocol.self]
    var readyJobs: [String] = []
    let job = SoriSabrJob(sessionId: supply.sessionId, descriptor: fixture.descriptor,
      mode: .full, registry: registry, configuration: configuration) { id in
        readyJobs.append(id)
      }
    job.start()
    await job.wait()
    try expect(readyJobs == [job.id], "Expected exactly one first-buffer event across retries")
    let snapshot = job.snapshot()
    try expect(snapshot.state == "completed" && snapshot.supply?.rangeComplete == true,
      "Native HTTP retry failed: \(snapshot.state) \(snapshot.errorCategory ?? "")")
    try expect(snapshot.requests == 2 && snapshot.supply?.downloaded.first?.lastSegment == 3,
      "Native HTTP retry did not reuse confirmed media")
    let requests = FixtureURLProtocol.requests()
    try expect(requests.count == 2 && !requests[1].isEmpty, "Missing retry request body")
    // The fixture is structurally fragmented MP4 but contains no real AAC frames;
    // the registry must reject it as a playable M4A.
    try expect(snapshot.file == nil, "Invalid synthetic AAC exposed as a verified file")

    // Native cancellation after a first committed buffer, without a live HTTP
    // request left waiting for activation.
    let cancelledRegistry = SoriAudioRegistry()
    try cancelledRegistry.configure(root: temp.appendingPathComponent("cancel/sori-playback", isDirectory: true))
    let cancelledSupply = try cancelledRegistry.open(trackId: "cancel", positionMs: 0,
      address: "http://127.0.0.1:1234/fixture", generation: 2, publish: true)
    FixtureURLProtocol.configure([(fixture.response, false), (fixture.tail, false)])
    let waitingJob = SoriSabrJob(sessionId: cancelledSupply.sessionId, descriptor: fixture.descriptor,
      mode: .waitAfterBuffer, registry: cancelledRegistry, configuration: configuration)
    waitingJob.start()
    let deadline = ProcessInfo.processInfo.systemUptime + 5
    while waitingJob.snapshot().state == "running", ProcessInfo.processInfo.systemUptime < deadline {
      try await Task.sleep(nanoseconds: 20_000_000)
    }
    try expect(waitingJob.snapshot().state == "waitingResume", "Native initial-buffer wait did not close the request")
    cancelledRegistry.closeConsumer(sessionId: cancelledSupply.sessionId)
    await waitingJob.wait()
    try expect(waitingJob.snapshot().state == "cancelled" && FixtureURLProtocol.requests().count == 1,
      "Native consumer detach did not cancel the waiting producer")
    try expect(try cancelledRegistry.currentSupply(sessionId: cancelledSupply.sessionId).downloaded.first?.lastSegment == 2,
      "Cancellation removed confirmed bytes")

    let stalledSupply = try cancelledRegistry.open(trackId: "stall", positionMs: 0,
      address: "http://127.0.0.1:1234/fixture", generation: 2, publish: true)
    FixtureURLProtocol.configure(Array(repeating: (Data(), false), count: 10))
    let stalledJob = SoriSabrJob(sessionId: stalledSupply.sessionId, descriptor: fixture.descriptor,
      mode: .full, registry: cancelledRegistry, configuration: configuration)
    stalledJob.start()
    await stalledJob.wait()
    try expect(stalledJob.snapshot().errorCategory == "stall" && stalledJob.snapshot().requests == 7,
      "Empty successful responses bypassed the bounded retry limit")

    let evidence: [String: Any] = [
      "wireEquivalent": true, "confirmedSegments": fragments.map { $0.0.number },
      "cancelled": true, "retryRequest": requests[1].base64EncodedString()
    ]
    try JSONSerialization.data(withJSONObject: evidence).write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
  }
}

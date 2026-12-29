import Foundation
import AVFoundation

/// Shared verification for the JS producer and the native SABR producer.
func assembleVerifiedAudio(registry: SoriAudioRegistry, sessionId: String) async throws -> SoriAudioFile? {
  if let candidate = try registry.prepareAssembly(sessionId: sessionId) {
    let asset = AVURLAsset(url: candidate.url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let deadline = DispatchWorkItem { asset.cancelLoading() }
    DispatchQueue.global().asyncAfter(deadline: .now() + 15, execute: deadline)
    defer { deadline.cancel() }
    let duration = try? await asset.load(.duration)
    let playable = (try? await asset.load(.isPlayable)) ?? false
    let actual = playable ? duration.map { $0.seconds * 1000 } : nil
    return try registry.confirmAssembly(candidate, actualDurationMs: actual)
  }
  return try registry.currentSupply(sessionId: sessionId).completeFile
}

struct SoriSabrHTTPResult {
  let status: Int
  let bytes: Int64
  let elapsedMs: Int64
  let redirectedURL: URL?
  let stopped: Bool
}

/// One HTTP transaction. URLSession serially delivers chunks to this delegate;
/// parsing and committing the previous chunk finishes before another is consumed.
/// No response body or media byte is passed through React Native.
final class SoriSabrHTTPRequest: NSObject, URLSessionDataDelegate, URLSessionTaskDelegate, @unchecked Sendable {
  private let configuration: URLSessionConfiguration
  private let receive: (Data) throws -> Bool
  private let responseObserver: (Int) -> Void
  private let lock = NSLock()
  private var continuation: CheckedContinuation<SoriSabrHTTPResult, Error>?
  private var session: URLSession?
  private var task: URLSessionDataTask?
  private var original: URLRequest?
  private var wasCancelled = false
  // Below are only mutated on the serial delegate queue.
  private var failure: SoriSabrFault?
  private var status = 0
  private var byteCount: Int64 = 0
  private var redirectedURL: URL?
  private var stopped = false
  private let started = ProcessInfo.processInfo.systemUptime

  init(configuration: URLSessionConfiguration, response: @escaping (Int) -> Void,
       receive: @escaping (Data) throws -> Bool) {
    self.configuration = configuration
    self.responseObserver = response
    self.receive = receive
  }

  func execute(_ request: URLRequest) async throws -> SoriSabrHTTPResult {
    try await withCheckedThrowingContinuation { continuation in
      lock.lock()
      if wasCancelled {
        lock.unlock()
        continuation.resume(throwing: SoriSabrFault.cancelled)
        return
      }
      self.continuation = continuation
      original = request
      let operations = OperationQueue()
      operations.name = "sori.sabr.http"
      operations.maxConcurrentOperationCount = 1
      operations.qualityOfService = .userInitiated
      let session = URLSession(configuration: configuration, delegate: self, delegateQueue: operations)
      self.session = session
      let requestTask = session.dataTask(with: request)
      task = requestTask
      requestTask.resume()
      lock.unlock()
    }
  }

  func cancel() {
    lock.lock()
    wasCancelled = true
    let request = task
    lock.unlock()
    request?.cancel()
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                  completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    guard let http = response as? HTTPURLResponse else {
      failure = .responseType
      completionHandler(.cancel)
      return
    }
    status = http.statusCode
    responseObserver(status)
    guard (200..<300).contains(status) else {
      failure = .http(status)
      completionHandler(.cancel)
      return
    }
    let mime = (http.value(forHTTPHeaderField: "Content-Type") ?? "").split(separator: ";").first?.lowercased()
    guard mime == "application/vnd.yt-ump" else {
      failure = .responseType
      completionHandler(.cancel)
      return
    }
    if let url = http.url, SoriSabrProtocol.allowed(url) { redirectedURL = url }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    guard let url = newRequest.url, SoriSabrProtocol.allowed(url), var request = original else {
      failure = .invalidDescriptor
      completionHandler(nil)
      task.cancel()
      return
    }
    // SABR always posts the protobuf request; do not convert a redirect to GET.
    request.url = url
    redirectedURL = url
    completionHandler(request)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard failure == nil, !stopped else { return }
    byteCount += Int64(data.count)
    do {
      if try !receive(data) {
        stopped = true
        dataTask.cancel()
      }
    } catch {
      failure = (error as? SoriSabrFault) ?? Self.mapCacheError(error)
      dataTask.cancel()
    }
  }

  static func mapCacheError(_ error: Error) -> SoriSabrFault {
    if let fault = error as? SoriSabrFault { return fault }
    if let fault = error as? SoriAudioCacheError {
      switch fault {
      case .formatChanged, .incompatibleInitialization, .incompatibleSegment: return .formatChanged
      case .invalidMP4, .invalidInterval, .discontinuity, .targetDurationChanged: return .unsupportedFormat
      case .invalidSession: return .cancelled
      default: return .storage(0)
      }
    }
    let native = error as NSError
    return .storage(native.code)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    lock.lock()
    let completion = continuation
    continuation = nil
    self.task = nil
    self.session = nil
    let cancelled = wasCancelled
    lock.unlock()
    defer { session.finishTasksAndInvalidate() }
    guard let completion else { return }
    if cancelled { completion.resume(throwing: SoriSabrFault.cancelled); return }
    if let failure { completion.resume(throwing: failure); return }
    if let error = error as NSError?, !stopped {
      let code = error.code
      completion.resume(throwing: code == NSURLErrorTimedOut ? SoriSabrFault.timeout : SoriSabrFault.network(code))
      return
    }
    let elapsed = Int64((ProcessInfo.processInfo.systemUptime - started) * 1000)
    completion.resume(returning: SoriSabrHTTPResult(status: status, bytes: byteCount,
      elapsedMs: elapsed, redirectedURL: redirectedURL, stopped: stopped))
  }
}

struct SoriSabrJobSnapshot: Codable {
  let jobId: String
  let state: String
  let supply: SoriAudioSupply?
  let file: SoriAudioFile?
  let errorCategory: String?
  let errorCode: Int?
  let renewDescriptor: Bool
  let referenceFallback: Bool
  let requests: Int
  let receivedBytes: Int64
}

final class SoriSabrJob: @unchecked Sendable {
  enum Mode: String { case full, initialBuffer, waitAfterBuffer }

  let id = UUID().uuidString
  let sessionId: String
  private let descriptor: SoriSabrDescriptor
  private let registry: SoriAudioRegistry
  private let mode: Mode
  private let configuration: URLSessionConfiguration
  private let lock = NSLock()
  private let diagnostics = SoriDiagnostics.shared
  private var task: Task<Void, Never>?
  private var currentRequest: SoriSabrHTTPRequest?
  private var cancelled = false
  private let createdAt = ProcessInfo.processInfo.systemUptime
  private var firstSegment = true
  private var firstBuffer = true
  private let onBufferReady: ((String) -> Void)?
  private var resumed = false
  private var state = "running"
  private var finalSupply: SoriAudioSupply?
  private var resultFile: SoriAudioFile?
  private var fault: SoriSabrFault?
  private var requestCount = 0
  private var receivedBytes: Int64 = 0

  init(sessionId: String, descriptor: SoriSabrDescriptor, mode: Mode, registry: SoriAudioRegistry,
       configuration: URLSessionConfiguration? = nil, onBufferReady: ((String) -> Void)? = nil) {
    self.onBufferReady = onBufferReady
    self.sessionId = sessionId
    self.descriptor = descriptor
    self.mode = mode
    self.registry = registry
    if let configuration { self.configuration = configuration }
    else {
      let configuration = URLSessionConfiguration.ephemeral
      configuration.urlCache = nil
      configuration.httpCookieStorage = nil
      configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
      configuration.timeoutIntervalForRequest = 30
      configuration.timeoutIntervalForResource = 120
      configuration.waitsForConnectivity = false
      self.configuration = configuration
    }
  }

  private func withLock<T>(_ work: () -> T) -> T {
    lock.lock(); defer { lock.unlock() }
    return work()
  }

  func start() {
    withLock {
      task = Task.detached(priority: .userInitiated) { [weak self] in await self?.run() }
    }
  }

  func cancel() {
    let resources = withLock { () -> (Task<Void, Never>?, SoriSabrHTTPRequest?) in
      cancelled = true
      return (task, currentRequest)
    }
    resources.1?.cancel()
    resources.0?.cancel()
  }

  func resume() { withLock { resumed = true } }

  func wait() async {
    let worker = withLock { task }
    await worker?.value
  }

  func snapshot() -> SoriSabrJobSnapshot {
    let supply = try? registry.currentSupply(sessionId: sessionId)
    return withLock {
      SoriSabrJobSnapshot(jobId: id, state: state, supply: finalSupply ?? supply, file: resultFile,
        errorCategory: fault?.category, errorCode: fault?.code, renewDescriptor: fault?.needsResolution ?? false,
        referenceFallback: fault?.allowsReferenceFallback ?? false, requests: requestCount,
        receivedBytes: receivedBytes)
    }
  }

  private func checkCancellation() throws {
    if Task.isCancelled || withLock({ cancelled }) { throw SoriSabrFault.cancelled }
  }

  private func log(_ event: String, level: String = "info", fields: [String: Any] = [:]) {
    var values: [String: Any] = [
      "jobId": id, "transferId": sessionId, "providerId": descriptor.providerId, "itag": descriptor.format.itag
    ]
    values.merge(fields) { _, new in new }
    diagnostics.record("sabr_native", event, level: level, fields: values)
  }

  private func commit(_ bytes: Data, info: SoriAudioSegmentInfo? = nil,
                      endTimeMs: Double = 0, endSegment: Int? = nil) throws {
    try checkCancellation()
    let uri = try registry.allocateStage(sessionId: sessionId)
    defer { registry.discardStage(sessionId: sessionId, uri: uri) }
    guard let url = URL(string: uri), url.isFileURL else { throw SoriSabrFault.unsupportedFormat }
    try bytes.write(to: url, options: .atomic)
    try checkCancellation()
    let supply: SoriAudioSupply
    if let info {
      supply = try registry.commitSegment(sessionId: sessionId, uri: uri, bytes: Int64(bytes.count),
        info: info, endTimeMs: endTimeMs, endSegment: endSegment)
      if firstSegment {
        firstSegment = false
        log("first_segment", fields: ["elapsedMs": (ProcessInfo.processInfo.systemUptime - createdAt) * 1000, "segmentNumber": info.number])
      }
      if firstBuffer && supply.uri != nil {
        firstBuffer = false
        log("buffer_available", fields: ["elapsedMs": (ProcessInfo.processInfo.systemUptime - createdAt) * 1000,
          "bufferedUntilMs": supply.bufferedUntilMs, "publishedUntilMs": supply.publishedUntilMs])
        onBufferReady?(id)
      }
      log("segment_received", fields: ["segmentNumber": info.number, "startMs": info.startMs,
        "endMs": info.endMs, "bytes": bytes.count, "sourceId": supply.sourceId ?? "",
        "bufferedUntilMs": supply.bufferedUntilMs, "publishedUntilMs": supply.publishedUntilMs])
    } else {
      supply = try registry.commitInitialization(sessionId: sessionId, uri: uri, bytes: Int64(bytes.count))
      log("initialization_received", fields: ["bytes": bytes.count, "sourceId": supply.sourceId ?? ""])
    }
  }

  private func sleep(_ milliseconds: Int) async throws {
    guard milliseconds > 0 else { return }
    // Cancellation is tied to the native worker, including server-directed waits.
    try await Task.sleep(nanoseconds: UInt64(milliseconds) * 1_000_000)
    try checkCancellation()
  }

  private func waitForGate() async throws {
    withLock { state = "waitingResume" }
    log("waiting_initial_buffer")
    while !withLock({ resumed }) {
      try checkCancellation()
      try await sleep(100)
    }
    withLock { state = "running" }
    log("initial_buffer_resumed")
  }

  private func finish(_ supply: SoriAudioSupply, file: SoriAudioFile?, state terminal: String) {
    withLock {
      state = terminal
      finalSupply = supply
      resultFile = file
      currentRequest = nil
    }
    log(terminal == "bufferReady" ? "initial_buffer_ready" : "transfer_completed", fields: [
      "sourceId": supply.sourceId ?? "", "bufferedUntilMs": supply.bufferedUntilMs,
      "publishedUntilMs": supply.publishedUntilMs, "assembled": file != nil,
      "requests": withLock { requestCount }, "bytes": withLock { receivedBytes },
      "elapsedMs": (ProcessInfo.processInfo.systemUptime - createdAt) * 1000
    ])
  }

  private func run() async {
    do {
      var url = try descriptor.validatedURL()
      try checkCancellation()
      let format = descriptor.format
      var supply = try registry.bind(sessionId: sessionId,
        format: SoriAudioFormat(providerId: descriptor.providerId, itag: format.itag, version: format.lastModified, xtags: format.xtags),
        durationMs: format.durationMs, targetDuration: format.targetDurationSec)
      log("transfer_started", fields: ["sourceId": supply.sourceId ?? "", "resumeAtMs": supply.resumeAtMs])
      registry.setConsumerCancellation(sessionId: sessionId) { [weak self] in self?.cancel() }
      defer { registry.setConsumerCancellation(sessionId: sessionId, handler: nil) }
      let machine = try SoriSabrMachine(descriptor: descriptor, initialization: { [weak self] bytes in
        guard let self else { throw SoriSabrFault.cancelled }
        try self.commit(bytes)
      }, segment: { [weak self] info, bytes, end, number in
        guard let self else { throw SoriSabrFault.cancelled }
        try self.commit(bytes, info: info, endTimeMs: end, endSegment: number)
      }, protection: { [weak self] value in
        self?.log("protection_status", level: value == 3 ? "warn" : "info", fields: ["status": value])
      })
      var gateHandled = mode == .full
      var position = supply.resumeAtMs
      var bandwidth: Int64 = 0
      var consecutiveFailures = 0
      var noProgress = 0
      var lastProgress = ProcessInfo.processInfo.systemUptime
      let started = lastProgress
      var backoff = 0

      while !supply.rangeComplete {
        try checkCancellation()
        if !gateHandled, supply.uri != nil {
          if mode == .initialBuffer {
            finish(supply, file: supply.completeFile, state: "bufferReady")
            return
          }
          try await waitForGate()
          gateHandled = true
          lastProgress = ProcessInfo.processInfo.systemUptime
        }
        if SoriSabrProtocol.expired(url) { throw SoriSabrFault.renewDescriptor }
        // A stop at the initial buffer closes the request. Resume via a new
        // request with current confirmed ranges, never a stale live HTTP body.
        if backoff > 0 {
          guard backoff <= 60_000 else { throw SoriSabrFault.timeout }
          log("request_waiting", fields: ["delayMs": backoff])
          try await sleep(backoff)
        }
        machine.beginResponse()
        let number = withLock { () -> Int in
          let value = requestCount
          requestCount += 1
          return value
        }
        let requestURL = try SoriSabrProtocol.requestURL(url, number: number)
        let elapsed = Int64((ProcessInfo.processInfo.systemUptime - started) * 1000)
        let ranges = supply.downloaded.map(SoriSabrBufferedRange.init)
        var request = URLRequest(url: requestURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/x-protobuf", forHTTPHeaderField: "Content-Type")
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        request.setValue("application/vnd.yt-ump", forHTTPHeaderField: "Accept")
        request.httpBody = machine.requestBody(positionMs: position, elapsedMs: elapsed, bandwidth: bandwidth, ranges: ranges)
        let decoder = SoriUMPDecoder()
        let stopAtBuffer = !gateHandled
        let requestStarted = ProcessInfo.processInfo.systemUptime
        let transaction = SoriSabrHTTPRequest(configuration: configuration, response: { [weak self] status in
          self?.log("http_response", fields: [
            "requestNumber": number, "status": status,
            "elapsedMs": (ProcessInfo.processInfo.systemUptime - requestStarted) * 1000
          ])
        }, receive: { [weak self] chunk in
          guard let self else { throw SoriSabrFault.cancelled }
          try self.checkCancellation()
          return try decoder.feed(chunk) { type, payload in
            try self.checkCancellation()
            try machine.process(type: type, bytes: payload)
            if stopAtBuffer && type == 22 {
              let latest = try self.registry.currentSupply(sessionId: self.sessionId)
              if latest.uri != nil { return false }
            }
            return true
          }
        })
        withLock { currentRequest = transaction }
        if withLock({ cancelled }) { transaction.cancel(); throw SoriSabrFault.cancelled }
        log("http_request", fields: ["requestNumber": number, "positionMs": position, "rangeCount": ranges.count])
        let previous = supply
        let requestPosition = position
        do {
          let response = try await transaction.execute(request)
          withLock { currentRequest = nil; receivedBytes += response.bytes }
          if !response.stopped { try decoder.finish() }
          log("http_finished", fields: ["requestNumber": number, "elapsedMs": response.elapsedMs,
            "bytes": response.bytes, "stoppedAfterBuffer": response.stopped])
          if response.elapsedMs > 0, response.bytes > 0 {
            let estimated = min(Double(Int64.max) / 2, Double(response.bytes) * 900 / Double(response.elapsedMs))
            let sample = Int64(estimated)
            bandwidth = bandwidth == 0 ? sample : (bandwidth + sample) / 2
          }
          if let redirected = machine.redirect ?? response.redirectedURL {
            guard SoriSabrProtocol.allowed(redirected) else { throw SoriSabrFault.invalidDescriptor }
            url = redirected
          }
          if machine.redirect != nil { log("provider_redirect", fields: ["requestNumber": number]) }
          supply = try registry.currentSupply(sessionId: sessionId)
          backoff = machine.backoffMs
          position = machine.serverSeekMs ?? (supply.bufferedUntilMs > supply.startMs ? supply.bufferedUntilMs : supply.resumeAtMs)
          if supply.downloadedBytes > previous.downloadedBytes || supply.bufferedUntilMs > previous.bufferedUntilMs {
            noProgress = 0
            lastProgress = ProcessInfo.processInfo.systemUptime
          } else if !response.stopped {
            noProgress += 1
            if noProgress >= 5 || ProcessInfo.processInfo.systemUptime - lastProgress > 30 {
              if machine.lastProtection == 2 { throw SoriSabrFault.protection(2) }
              throw SoriSabrFault.stalled
            }
            backoff = max(backoff, 250)
          }
          if consecutiveFailures > 0, supply.downloadedBytes > previous.downloadedBytes {
            log("request_recovered", fields: ["requestNumber": number, "attempts": consecutiveFailures,
              "resumeAtMs": requestPosition, "bytesRecovered": supply.downloadedBytes - previous.downloadedBytes,
              "bufferedUntilMs": supply.bufferedUntilMs])
          }
          consecutiveFailures = 0
        } catch {
          withLock { currentRequest = nil }
          try checkCancellation()
          let fault = SoriSabrHTTPRequest.mapCacheError(error)
          supply = try registry.currentSupply(sessionId: sessionId)
          // Some responses commit valid segments before a connection failure.
          // The next request advertises only those confirmed bytes.
          if supply.rangeComplete && fault.retryable { break }
          if supply.downloadedBytes > previous.downloadedBytes || supply.bufferedUntilMs > previous.bufferedUntilMs {
            consecutiveFailures = 0
            lastProgress = ProcessInfo.processInfo.systemUptime
          }
          consecutiveFailures += 1
          guard fault.retryable, consecutiveFailures <= 2 else { throw fault }
          if let fallback = SoriSabrProtocol.nextFallback(url) { url = fallback }
          position = supply.resumeAtMs
          backoff = max(machine.backoffMs, 500 * consecutiveFailures)
          log("request_retry", level: "warn", fields: ["requestNumber": number, "reason": fault.category,
            "errorCode": fault.code ?? 0, "attempt": consecutiveFailures, "resumeAtMs": position,
            "requestPositionMs": requestPosition, "downloadedBytes": supply.downloadedBytes,
            "bufferedUntilMs": supply.bufferedUntilMs, "publishedUntilMs": supply.publishedUntilMs,
            "confirmedRangeCount": supply.downloaded.count, "backoffMs": backoff])
        }
      }
      try checkCancellation()
      registry.setConsumerCancellation(sessionId: sessionId, handler: nil)
      supply = try registry.finish(sessionId: sessionId, endTimeMs: machine.serverFormat == nil ? 0 : machine.endTimeMs, endSegment: machine.endSegment)
      let file = try await assembleVerifiedAudio(registry: registry, sessionId: sessionId)
      try checkCancellation()
      supply = try registry.currentSupply(sessionId: sessionId)
      finish(supply, file: file, state: "completed")
    } catch {
      let failure: SoriSabrFault
      if Task.isCancelled || withLock({ cancelled }) { failure = .cancelled }
      else if error is CancellationError { failure = .cancelled }
      else { failure = SoriSabrHTTPRequest.mapCacheError(error) }
      let supply = try? registry.currentSupply(sessionId: sessionId)
      withLock {
        finalSupply = supply
        fault = failure
        state = failure.category == "cancelled" ? "cancelled" : "failed"
        currentRequest = nil
      }
      log("transfer_failed", level: failure.category == "cancelled" ? "info" : "warn",
          fields: ["reason": failure.category, "errorCode": failure.code ?? 0,
                   "bufferedUntilMs": supply?.bufferedUntilMs ?? 0,
                   "publishedUntilMs": supply?.publishedUntilMs ?? 0])
    }
  }
}

final class SoriSabrJobRegistry {
  private let lock = NSLock()
  private var jobs: [String: SoriSabrJob] = [:]

  func start(sessionId: String, descriptor: SoriSabrDescriptor, mode: SoriSabrJob.Mode,
             registry: SoriAudioRegistry, onBufferReady: @escaping (String) -> Void) throws -> String {
    _ = try registry.currentSupply(sessionId: sessionId)
    let job = SoriSabrJob(sessionId: sessionId, descriptor: descriptor, mode: mode, registry: registry, onBufferReady: onBufferReady)
    lock.lock()
    if jobs.values.contains(where: { $0.sessionId == sessionId }) {
      lock.unlock()
      throw SoriSabrFault.invalidDescriptor
    }
    jobs[job.id] = job
    job.start()
    lock.unlock()
    return job.id
  }

  private func job(_ id: String) -> SoriSabrJob? {
    lock.lock(); defer { lock.unlock() }
    return jobs[id]
  }

  func snapshot(_ id: String) -> SoriSabrJobSnapshot? { job(id)?.snapshot() }
  func resume(_ id: String) { job(id)?.resume() }

  func release(_ id: String) async {
    guard let job = job(id) else { return }
    job.cancel()
    await job.wait()
    remove(id)
  }

  private func remove(_ id: String) {
    lock.lock(); jobs.removeValue(forKey: id); lock.unlock()
  }

  func cancelAll() {
    lock.lock()
    let running = Array(jobs.values)
    jobs.removeAll()
    lock.unlock()
    running.forEach { $0.cancel() }
  }
}

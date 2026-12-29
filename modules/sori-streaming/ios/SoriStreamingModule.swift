import CryptoKit
import ExpoModulesCore
import Foundation
import Network
import AVFoundation
#if os(iOS)
import UIKit
#endif

public final class SoriStreamingModule: Module {
  private let queue = DispatchQueue(label: "sori.streaming")
  private var listener: NWListener?
  private var root: URL?
  private var prefix = ""
  private var address: String?
  private var generation = 0
  private var serverWaiters: [(Result<ServerEndpoint, Error>) -> Void] = []
  private var healthConnection: NWConnection?
  private let registry = SoriAudioRegistry.shared
  private let sabrJobs = SoriSabrJobRegistry()
  private var ownedSupplies: Set<String> = []
  private let networkMonitor = NWPathMonitor()
  private var networkConnected: Bool?
  private var stopDownloadObserver: NSObjectProtocol?
  private var memoryObserver: NSObjectProtocol?
  #if DEBUG
  private var resumeFileObserver: NSObjectProtocol?
  #endif
  private let diagnostics = SoriDiagnostics.shared
  #if os(iOS)
  private let webPoProbe = SoriWebPoProbe()
  #endif

  private func startNetworkMonitor() {
    var previous: [Bool]?
    var offlineAt: Double?
    networkMonitor.pathUpdateHandler = { [weak self] path in
      guard let self else { return }
      let connected = path.status == .satisfied
      let wifi = path.usesInterfaceType(.wifi)
      let cellular = path.usesInterfaceType(.cellular)
      let flags = [connected, wifi, cellular, path.isExpensive, path.isConstrained]
      guard flags != previous else { return }
      let wasConnected = previous?.first
      previous = flags
      if self.networkConnected != connected {
        self.networkConnected = connected
        self.sendEvent("onDownloadNetworkChanged", ["connected": connected])
      }
      let now = ProcessInfo.processInfo.systemUptime
      var fields: [String: Any] = [
        "connected": connected, "wifi": wifi, "cellular": cellular,
        "expensive": path.isExpensive, "constrained": path.isConstrained
      ]
      if connected, let start = offlineAt {
        fields["offlineMs"] = (now - start) * 1000
        offlineAt = nil
      } else if !connected && offlineAt == nil {
        offlineAt = now
      }
      self.diagnostics.record("system", "network_changed", level: wasConnected == true && !connected ? "warn" : "info", fields: fields)
    }
    networkMonitor.start(queue: queue)
  }

  public func definition() -> ModuleDefinition {
    Name("SoriStreaming")
    #if os(iOS)
    Function("startupPulse") { SoriStartup.shared.pulse() }
    #endif
    #if DEBUG
    Events("onResumeFileSaved", "onSabrBufferReady", "onDownloadNetworkChanged", "onStopRestoredDownload")
    Function("supportsResumeFileSavedEvent") { true }
    #else
    Events("onSabrBufferReady", "onDownloadNetworkChanged", "onStopRestoredDownload")
    #endif
    AsyncFunction("syncDownloadActivity") { (json: String?) async throws in
      let state = try json.map { try JSONDecoder().decode(SoriDownloadAttributes.ContentState.self, from: Data($0.utf8)) }
      await SoriDownloadActivity.shared.sync(state)
    }

    Function("downloadNetworkConnected") { () -> Bool? in
      self.queue.sync { self.networkConnected }
    }
    Function("supportsSabrBufferReadyEvent") { true }

    AsyncFunction("configureDiagnostics") { (directory: String, sessionId: String, enabled: Bool) in
      guard let url = URL(string: directory), url.isFileURL else { throw StreamingError.invalidPath }
      try self.diagnostics.configure(directory: url, sessionId: sessionId, enabled: enabled)
      #if os(iOS)
      if enabled { SoriStartup.shared.attach() }
      var systemInfo = utsname()
      uname(&systemInfo)
      let model = withUnsafeBytes(of: &systemInfo.machine) { bytes in
        String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
      }
      #if targetEnvironment(simulator)
      let simulator = true
      #else
      let simulator = false
      #endif
      self.diagnostics.record("system", "device_context", fields: [
        "model": model, "osVersion": ProcessInfo.processInfo.operatingSystemVersionString,
        "simulator": simulator, "lowPowerMode": ProcessInfo.processInfo.isLowPowerModeEnabled,
        "appVersion": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
        "buildVersion": Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
      ])
      #endif
    }

    Function("recordDiagnostics") { (component: String, event: String, level: String, json: String) in
      guard let fields = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] else { return }
      self.diagnostics.record(component, event, level: level, fields: fields)
    }

    AsyncFunction("diagnosticsSummary") { self.diagnostics.summary() }

    AsyncFunction("exportDiagnostics") { (uri: String) in
      guard let file = URL(string: uri), file.isFileURL else { throw StreamingError.invalidPath }
      try self.diagnostics.export(to: file)
    }

    AsyncFunction("clearDiagnostics") { try self.diagnostics.clear() }

    OnCreate {
      self.stopDownloadObserver = NotificationCenter.default.addObserver(
        forName: .stopRestoredDownload, object: nil, queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onStopRestoredDownload", [:])
      }
      self.startNetworkMonitor()
      #if os(iOS)
      SoriStartup.shared.mark("streaming_module")
      #endif
      #if DEBUG
      self.resumeFileObserver = NotificationCenter.default.addObserver(
        forName: SoriAudioRegistry.resumeFileSavedNotification, object: nil, queue: nil
      ) { [weak self] notification in
        guard let bytes = notification.userInfo?["bytes"] as? Int64 else { return }
        DispatchQueue.main.async { [weak self] in
          self?.sendEvent("onResumeFileSaved", ["bytes": bytes])
        }
      }
      #endif
      #if os(iOS)
      self.memoryObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil
      ) { [weak self] _ in self?.diagnostics.record("system", "memory_warning", level: "warn") }
      #endif
    }

    OnAppEntersBackground { self.recordLifecycle("native_background") }
    OnAppEntersForeground { self.recordLifecycle("native_foreground") }

    AsyncFunction("start") { (directory: String, promise: Promise) in
      self.queue.async {
        do {
          let root = try self.cacheRoot(directory)
          self.ensureServer(root) { result in
            switch result {
            case .success(let endpoint): promise.resolve(endpoint.address)
            case .failure(let error): promise.reject("ERR_STREAM_SERVER", error.localizedDescription)
            }
          }
        } catch {
          promise.reject("ERR_STREAM_SERVER", error.localizedDescription)
        }
      }
    }

    AsyncFunction("listenerState") { (promise: Promise) in
      self.queue.async {
        let ready: Bool
        if let listener = self.listener, case .ready = listener.state { ready = true } else { ready = false }
        promise.resolve(["generation": self.generation, "ready": ready])
      }
    }

    AsyncFunction("reset") { (promise: Promise) in
      self.queue.async {
        self.diagnostics.record("hls", "server_reset", fields: ["generation": self.generation])
        self.stopServer()
        self.resolveWaiters(.failure(StreamingError.serverUnavailable))
        promise.resolve(nil)
      }
    }

    Function("configureAudioRegistry") { (directory: String) in
      let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      try self.registry.configure(root: self.cacheRoot(directory),
        resumeDirectory: support?.appendingPathComponent("sori-playback-resume", isDirectory: true))
    }

    AsyncFunction("planDownload") { (pending: [String], deferred: [String], blocked: Bool) -> String? in
      self.registry.planDownload(pending: pending, deferred: deferred, blocked: blocked)
    }

    AsyncFunction("persistDownload") { (trackId: String, sourceId: String, name: String) async throws -> [String: Any] in
      guard let file = self.registry.lookup(trackId: trackId), file.sourceId == sourceId,
            let source = URL(string: file.fileUri),
            name.range(of: #"^sori-[a-z0-9-]+\.m4a$"#, options: .regularExpression) != nil else {
        throw SoriAudioCacheError.incompleteFile
      }
      let manager = FileManager.default
      let directory = try manager.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil,
        create: true).appendingPathComponent("track-downloads", isDirectory: true)
      try manager.createDirectory(at: directory, withIntermediateDirectories: true)
      let destination = directory.appendingPathComponent(name)
      let part = destination.deletingPathExtension().appendingPathExtension("part.m4a")
      defer { try? manager.removeItem(at: part) }
      try manager.copyItem(at: source, to: part)
      let asset = AVURLAsset(url: part)
      let duration = try await asset.load(.duration).seconds * 1000
      guard duration.isFinite, duration > 0, abs(duration - file.durationMs) <= 2000,
            try await !asset.loadTracks(withMediaType: .audio).isEmpty else {
        throw SoriAudioCacheError.incompleteFile
      }
      let data = try Data(contentsOf: part, options: .mappedIfSafe)
      guard data.count == file.byteSize, !data.isEmpty else { throw SoriAudioCacheError.incompleteFile }
      // Match the existing SQLite checksum used by verifyDownloadedFiles.
      let checksum = Insecure.MD5.hash(data: data).map { String(format: "%02x", $0) }.joined()
      try Task.checkCancellation()
      try manager.moveItem(at: part, to: destination)
      self.diagnostics.record("downloads", "file_verified", fields: ["trackId": trackId, "bytes": file.byteSize])
      return ["durationMs": duration.rounded(), "byteSize": data.count, "checksum": checksum]
    }

    Function("lookupAudioFile") { (trackId: String) -> String? in
      guard let file = self.registry.lookup(trackId: trackId) else { return nil }
      return try self.json(file)
    }

    Function("invalidateAudioFile") { (trackId: String, uri: String) in
      self.registry.invalidate(trackId: trackId, uri: uri)
    }

    Function("invalidateAudioTrack") { (trackId: String) in
      self.registry.invalidateTrack(trackId)
    }

    Function("retainAudioFile") { (uri: String, token: String) -> Bool in
      self.registry.retain(uri: uri, token: token)
    }

    Function("releaseAudioFile") { (token: String) in
      self.registry.release(token: token)
    }

    AsyncFunction("openAudioSupply") { (directory: String, trackId: String, positionMs: Double, publish: Bool, promise: Promise) in
      self.queue.async {
        do {
          let root = try self.cacheRoot(directory)
          try self.registry.configure(root: root)
          if !publish {
            let supply = try self.registry.open(trackId: trackId, positionMs: positionMs, address: nil, generation: 0, publish: false)
            self.ownedSupplies.insert(supply.sessionId)
            promise.resolve(try self.json(supply))
            return
          }
          self.ensureServer(root) { result in
            do {
              let endpoint = try result.get()
              let supply = try self.registry.open(trackId: trackId, positionMs: positionMs,
                address: endpoint.address, generation: endpoint.generation, publish: true)
              self.ownedSupplies.insert(supply.sessionId)
              promise.resolve(try self.json(supply))
            } catch {
              promise.reject("ERR_AUDIO_SUPPLY", error.localizedDescription)
            }
          }
        } catch {
          promise.reject("ERR_AUDIO_SUPPLY", error.localizedDescription)
        }
      }
    }

    AsyncFunction("bindAudioSupply") { (sessionId: String, formatJSON: String, durationMs: Double, targetDuration: Double) -> String in
      let format = try JSONDecoder().decode(SoriAudioFormat.self, from: Data(formatJSON.utf8))
      return try self.json(self.registry.bind(sessionId: sessionId, format: format, durationMs: durationMs, targetDuration: targetDuration))
    }

    AsyncFunction("allocateAudioStage") { (sessionId: String) -> String in
      try self.registry.allocateStage(sessionId: sessionId)
    }

    AsyncFunction("discardAudioStage") { (sessionId: String, uri: String) in
      self.registry.discardStage(sessionId: sessionId, uri: uri)
    }

    AsyncFunction("commitAudioInitialization") { (sessionId: String, uri: String, bytes: Double) -> String in
      guard bytes.isFinite, bytes > 0, bytes < Double(Int64.max) else { throw SoriAudioCacheError.invalidStage }
      return try self.json(self.registry.commitInitialization(sessionId: sessionId, uri: uri, bytes: Int64(bytes)))
    }

    AsyncFunction("commitAudioSegment") { (sessionId: String, uri: String, bytes: Double, infoJSON: String, endTimeMs: Double, endSegment: Int?) -> String in
      guard bytes.isFinite, bytes > 0, bytes < Double(Int64.max) else { throw SoriAudioCacheError.invalidStage }
      let info = try JSONDecoder().decode(SoriAudioSegmentInfo.self, from: Data(infoJSON.utf8))
      return try self.json(self.registry.commitSegment(sessionId: sessionId, uri: uri, bytes: Int64(bytes),
        info: info, endTimeMs: endTimeMs, endSegment: endSegment))
    }

    AsyncFunction("finishAudioSupply") { (sessionId: String, endTimeMs: Double, endSegment: Int?) -> String in
      try self.json(self.registry.finish(sessionId: sessionId, endTimeMs: endTimeMs, endSegment: endSegment))
    }

    AsyncFunction("assembleAudioSupply") { (sessionId: String) async throws -> String? in
      guard let file = try await assembleVerifiedAudio(registry: self.registry, sessionId: sessionId) else { return nil }
      return try self.json(file)
    }

    #if os(iOS)
    AsyncFunction("startWebPoProbe") { (bundle: String, requests: String) in
      try self.webPoProbe.start(bundle: bundle, requestsJSON: requests)
    }.runOnQueue(.main)

    AsyncFunction("webPoProbeSnapshot") { (id: String) in
      try self.webPoProbe.snapshot(id)
    }.runOnQueue(.main)

    AsyncFunction("stopWebPoProbe") {
      self.webPoProbe.stop()
    }.runOnQueue(.main)
    #endif

    AsyncFunction("startSabrTransfer") { (sessionId: String, descriptorJSON: String, mode: String) -> String in
      let descriptor = try JSONDecoder().decode(SoriSabrDescriptor.self, from: Data(descriptorJSON.utf8))
      guard let mode = SoriSabrJob.Mode(rawValue: mode) else { throw SoriSabrFault.invalidDescriptor }
      return try self.sabrJobs.start(sessionId: sessionId, descriptor: descriptor, mode: mode, registry: self.registry) { [weak self] jobId in
        DispatchQueue.main.async { [weak self] in
          self?.sendEvent("onSabrBufferReady", ["jobId": jobId])
        }
      }
    }

    AsyncFunction("sabrTransferSnapshot") { (jobId: String) -> String? in
      guard let snapshot = self.sabrJobs.snapshot(jobId) else { return nil }
      return try self.json(snapshot)
    }

    Function("resumeSabrTransfer") { (jobId: String) in
      self.sabrJobs.resume(jobId)
    }

    AsyncFunction("releaseSabrTransfer") { (jobId: String) async in
      await self.sabrJobs.release(jobId)
    }

    AsyncFunction("audioSupplySnapshot") { (sessionId: String) -> String in
      try self.json(self.registry.currentSupply(sessionId: sessionId))
    }

    AsyncFunction("verifyAudioSupply") { (sessionId: String, promise: Promise) in
      self.queue.async {
        guard let supply = try? self.registry.currentSupply(sessionId: sessionId),
              let uri = supply.uri else { promise.resolve(false); return }
        if uri.hasPrefix("file:") { promise.resolve(supply.completeFile != nil); return }
        guard let root = self.root else { promise.resolve(false); return }
        self.ensureServer(root) { result in
          guard let endpoint = try? result.get() else { promise.resolve(false); return }
          promise.resolve(supply.generation == endpoint.generation && uri.hasPrefix(endpoint.address + "/"))
        }
      }
    }

    Function("closeAudioConsumer") { (sessionId: String) in
      self.registry.closeConsumer(sessionId: sessionId)
    }

    AsyncFunction("closeAudioTransfer") { (sessionId: String) in
      self.registry.closeTransfer(sessionId: sessionId)
    }

    AsyncFunction("publishPlaylist") { (relativePath: String, text: String) in
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
        self.queue.async {
          do {
            let file = try self.fileURL(relativePath)
            try Data(text.utf8).write(to: file, options: .atomic)
            self.diagnostics.record("hls", "manifest_written", fields: [
              "source": file.deletingLastPathComponent().lastPathComponent,
              "manifest": file.lastPathComponent, "bytes": text.utf8.count
            ])
            continuation.resume()
          } catch {
            self.diagnostics.record("hls", "manifest_write_error", level: "error")
            continuation.resume(throwing: error)
          }
        }
      }
    }

    OnDestroy {
      if let observer = self.stopDownloadObserver { NotificationCenter.default.removeObserver(observer) }
      #if DEBUG
      if let observer = self.resumeFileObserver { NotificationCenter.default.removeObserver(observer) }
      #endif
      #if os(iOS)
      DispatchQueue.main.async { self.webPoProbe.stop() }
      #endif
      if let observer = self.memoryObserver { NotificationCenter.default.removeObserver(observer) }
      self.sabrJobs.cancelAll()
      self.queue.async {
        self.networkMonitor.cancel()
        self.registry.closeSupplies(self.ownedSupplies)
        self.ownedSupplies.removeAll()
        self.stopServer()
        self.resolveWaiters(.failure(StreamingError.serverUnavailable))
      }
    }
  }

  private func recordLifecycle(_ event: String) {
    guard diagnostics.isEnabled else { return }
    var fields: [String: Any] = ["lowPowerMode": ProcessInfo.processInfo.isLowPowerModeEnabled]
    if let root = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first,
       let capacity = try? root.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity {
      fields["freeDiskBytes"] = capacity
    }
    diagnostics.record("system", event, fields: fields)
  }

  private enum StreamingError: Error { case invalidPath, serverUnavailable }
  private struct ServerEndpoint {
    let address: String
    let generation: Int
  }

  private func json<T: Encodable>(_ value: T) throws -> String {
    String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
  }

  private func cacheRoot(_ directory: String) throws -> URL {
    guard let url = URL(string: directory), url.isFileURL,
          let caches = appContext?.config.cacheDirectory ?? FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else {
      throw StreamingError.invalidPath
    }
    let root = url.resolvingSymlinksInPath().standardizedFileURL
    let expected = caches.resolvingSymlinksInPath().standardizedFileURL.appendingPathComponent("sori-playback")
    guard root.path == expected.path else { throw StreamingError.invalidPath }
    return root
  }

  private func resolveWaiters(_ result: Result<ServerEndpoint, Error>) {
    let waiters = serverWaiters
    serverWaiters.removeAll()
    waiters.forEach { $0(result) }
  }

  private func stopServer() {
    let probe = healthConnection
    healthConnection = nil
    probe?.cancel()
    let old = listener
    listener = nil
    address = nil
    old?.cancel()
  }

  private func ensureServer(_ requestedRoot: URL, completion: @escaping (Result<ServerEndpoint, Error>) -> Void) {
    if let root, root.path != requestedRoot.path {
      completion(.failure(StreamingError.invalidPath)); return
    }
    root = requestedRoot
    serverWaiters.append(completion)
    if serverWaiters.count > 1 { return }
    if let address, let listener, case .ready = listener.state, let port = listener.port {
      probeServer(port: port, address: address)
    } else {
      startServer()
    }
  }

  private func startServer() {
    stopServer()
    generation += 1
    prefix = UUID().uuidString
    do {
      let parameters = NWParameters.tcp
      parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
      let listener = try NWListener(using: parameters)
      self.listener = listener
      listener.newConnectionHandler = { [weak self, weak listener] connection in
        guard let self, let listener, self.listener === listener else { connection.cancel(); return }
        connection.start(queue: self.queue)
        self.readRequest(connection, data: Data())
        self.queue.asyncAfter(deadline: .now() + 15) { connection.cancel() }
      }
      listener.stateUpdateHandler = { [weak self, weak listener] state in
        guard let self, let listener, self.listener === listener else { return }
        switch state {
        case .ready:
          guard let port = listener.port else {
            self.stopServer()
            self.resolveWaiters(.failure(StreamingError.serverUnavailable))
            return
          }
          let address = "http://127.0.0.1:\(port.rawValue)/\(self.prefix)"
          self.address = address
          self.diagnostics.record("hls", "server_ready", fields: ["generation": self.generation])
          self.resolveWaiters(.success(ServerEndpoint(address: address, generation: self.generation)))
        case .failed(let error):
          self.diagnostics.record("hls", "server_failed", level: "error", fields: ["generation": self.generation])
          self.stopServer()
          self.resolveWaiters(.failure(error))
        case .cancelled:
          self.stopServer()
          self.resolveWaiters(.failure(StreamingError.serverUnavailable))
        default: break
        }
      }
      listener.start(queue: queue)
      queue.asyncAfter(deadline: .now() + 5) { [weak self] in
        guard let self, self.listener === listener, self.address == nil else { return }
        self.stopServer()
        self.resolveWaiters(.failure(StreamingError.serverUnavailable))
      }
    } catch {
      diagnostics.record("hls", "server_start_error", level: "error")
      resolveWaiters(.failure(error))
    }
  }

  private func probeServer(port: NWEndpoint.Port, address: String) {
    let probe = NWConnection(host: "127.0.0.1", port: port, using: .tcp)
    healthConnection = probe
    let currentGeneration = generation
    let startedAt = DispatchTime.now()
    let finish: (String) -> Void = { [weak self, weak probe] outcome in
      guard let self, let probe, self.healthConnection === probe else { return }
      self.healthConnection = nil
      probe.cancel()
      let healthy = outcome == "ready" && self.generation == currentGeneration
      let fields: [String: Any] = [
        "generation": currentGeneration,
        "outcome": outcome == "ready" && !healthy ? "generation_changed" : outcome,
        "elapsedMs": Double(DispatchTime.now().uptimeNanoseconds - startedAt.uptimeNanoseconds) / 1_000_000
      ]
      if healthy {
        self.diagnostics.record("hls", "listener_probe_completed", fields: fields)
        self.resolveWaiters(.success(ServerEndpoint(address: address, generation: currentGeneration)))
      } else {
        self.diagnostics.record("hls", "listener_unavailable", level: "warn", fields: fields)
        self.startServer()
      }
    }
    probe.stateUpdateHandler = { [weak self, weak probe] state in
      guard let self, let probe, self.healthConnection === probe else { return }
      switch state {
      case .ready:
        let request = Data("HEAD /\(self.prefix)/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n".utf8)
        probe.send(content: request, completion: .contentProcessed { error in
          if error != nil { finish("send_failed"); return }
          probe.receive(minimumIncompleteLength: 12, maximumLength: 4096) { data, _, _, error in
            let response = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            if error != nil { finish("receive_failed") }
            else { finish(response.hasPrefix("HTTP/1.1 200") ? "ready" : "invalid_response") }
          }
        })
      case .failed: finish("connection_failed")
      case .cancelled: finish("connection_cancelled")
      default: break
      }
    }
    probe.start(queue: queue)
    queue.asyncAfter(deadline: .now() + 2.5) { finish("timeout") }
  }

  private func fileURL(_ path: String) throws -> URL {
    guard let root else { throw StreamingError.invalidPath }
    let parts = path.split(separator: "/", omittingEmptySubsequences: false)
    guard !parts.isEmpty, parts.allSatisfy({
      !$0.isEmpty && $0 != "." && $0 != ".." &&
      $0.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" || $0 == ".") }
    }) else { throw StreamingError.invalidPath }
    let file = root.appendingPathComponent(path).resolvingSymlinksInPath().standardizedFileURL
    guard file.path.hasPrefix(root.path + "/") else { throw StreamingError.invalidPath }
    return file
  }

  private func readRequest(_ connection: NWConnection, data: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] bytes, _, complete, error in
      guard let self, error == nil else { connection.cancel(); return }
      var request = data
      if let bytes { request.append(bytes) }
      if request.count > 16384 { connection.cancel(); return }
      if request.range(of: Data("\r\n\r\n".utf8)) != nil {
        self.handleRequest(connection, request: request)
      } else if complete {
        connection.cancel()
      } else {
        self.readRequest(connection, data: request)
      }
    }
  }

  private func handleRequest(_ connection: NWConnection, request: Data) {
    guard let text = String(data: request, encoding: .utf8),
          let first = text.components(separatedBy: "\r\n").first else {
      respond(connection, code: 400, reason: "Bad Request"); return
    }
    let fields = first.split(separator: " ")
    guard fields.count >= 2, fields[0] == "GET" || fields[0] == "HEAD" else {
      respond(connection, code: 405, reason: "Method Not Allowed"); return
    }
    let head = fields[0] == "HEAD"
    let prefix = "/" + self.prefix + "/"
    let path = String(fields[1]).components(separatedBy: "?")[0]
    if path == prefix + "health" {
      respond(connection, code: 200, reason: "OK", head: head)
      return
    }
    guard path.hasPrefix(prefix),
          let file = try? fileURL(String(path.dropFirst(prefix.count))) else {
      respond(connection, code: 404, reason: "Not Found"); return
    }
    diagnostics.record("hls", "request", fields: [
      "requestId": String(ObjectIdentifier(connection).hashValue), "generation": generation,
      "source": file.deletingLastPathComponent().lastPathComponent, "file": file.lastPathComponent,
      "head": head, "range": text.components(separatedBy: "\r\n").contains { $0.lowercased().hasPrefix("range: bytes=") }
    ])
    let managed = registry.readRegisteredPath(String(path.dropFirst(prefix.count)))
    guard let bytes = managed.managed ? managed.bytes : (try? Data(contentsOf: file)) else {
      respond(connection, code: 404, reason: "Not Found"); return
    }
    let type: String
    switch file.pathExtension {
    case "m3u8": type = "application/vnd.apple.mpegurl"
    case "mp4": type = "audio/mp4"
    case "m4s": type = "video/iso.segment"
    default: respond(connection, code: 404, reason: "Not Found"); return
    }

    let range = text.components(separatedBy: "\r\n").first { $0.lowercased().hasPrefix("range: bytes=") }
    if let range {
      let values = range.dropFirst("range: bytes=".count).split(separator: "-", omittingEmptySubsequences: false)
      guard values.count == 2, bytes.count > 0 else {
        respond(connection, code: 416, reason: "Range Not Satisfiable", extra: "Content-Range: bytes */\(bytes.count)\r\n"); return
      }
      let start: Int
      let end: Int
      if values[0].isEmpty, let suffix = Int(values[1]), suffix > 0 {
        start = max(0, bytes.count - suffix); end = bytes.count - 1
      } else if let firstByte = Int(values[0]), firstByte >= 0 {
        start = firstByte
        if values[1].isEmpty { end = bytes.count - 1 }
        else if let lastByte = Int(values[1]) { end = min(lastByte, bytes.count - 1) }
        else { respond(connection, code: 416, reason: "Range Not Satisfiable"); return }
      } else {
        respond(connection, code: 416, reason: "Range Not Satisfiable"); return
      }
      guard start <= end, end < bytes.count else {
        respond(connection, code: 416, reason: "Range Not Satisfiable", extra: "Content-Range: bytes */\(bytes.count)\r\n"); return
      }
      respond(connection, code: 206, reason: "Partial Content", type: type,
              data: bytes.subdata(in: start..<(end + 1)), head: head,
              extra: "Content-Range: bytes \(start)-\(end)/\(bytes.count)\r\n")
      return
    }
    respond(connection, code: 200, reason: "OK", type: type, data: bytes, head: head)
  }

  private func respond(_ connection: NWConnection, code: Int, reason: String,
                       type: String = "text/plain", data: Data = Data(),
                       head: Bool = false, extra: String = "") {
    let header = "HTTP/1.1 \(code) \(reason)\r\nContent-Type: \(type)\r\nContent-Length: \(data.count)\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nConnection: close\r\n\(extra)\r\n"
    var response = Data(header.utf8)
    if !head { response.append(data) }
    let requestId = String(ObjectIdentifier(connection).hashValue)
    diagnostics.record("hls", "response", level: code >= 400 ? "warn" : "info", fields: [
      "requestId": requestId, "generation": generation, "status": code, "bytes": data.count, "head": head
    ])
    connection.send(content: response, completion: .contentProcessed { error in
      if error != nil {
        self.diagnostics.record("hls", "response_send_error", level: "warn", fields: ["requestId": requestId])
      }
      connection.cancel()
    })
  }
}

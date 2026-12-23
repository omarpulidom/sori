import ExpoModulesCore
import Foundation
import Network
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
  private var networkMonitor: NWPathMonitor?
  private var memoryObserver: NSObjectProtocol?
  private let diagnostics = SoriDiagnostics.shared

  public func definition() -> ModuleDefinition {
    Name("SoriStreaming")

    AsyncFunction("configureDiagnostics") { (directory: String, sessionId: String, enabled: Bool) in
      guard let url = URL(string: directory), url.isFileURL else { throw StreamingError.invalidPath }
      try self.diagnostics.configure(directory: url, sessionId: sessionId, enabled: enabled)
      #if os(iOS)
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
      self.queue.async {
        self.networkMonitor?.cancel()
        self.networkMonitor = nil
        if enabled {
          let monitor = NWPathMonitor()
          monitor.pathUpdateHandler = { path in
            self.diagnostics.record("system", "network_changed", fields: [
              "connected": path.status == .satisfied,
              "wifi": path.usesInterfaceType(.wifi), "cellular": path.usesInterfaceType(.cellular),
              "expensive": path.isExpensive, "constrained": path.isConstrained
            ])
          }
          monitor.start(queue: self.queue)
          self.networkMonitor = monitor
        }
      }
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
      #if os(iOS)
      self.memoryObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil
      ) { [weak self] _ in self?.diagnostics.record("system", "memory_warning", level: "warn") }
      #endif
    }

    OnAppEntersBackground { self.diagnostics.record("system", "native_background") }
    OnAppEntersForeground { self.diagnostics.record("system", "native_foreground") }

    AsyncFunction("start") { (directory: String, promise: Promise) in
      self.queue.async {
        do {
          if let address = self.address, let listener = self.listener, case .ready = listener.state {
            promise.resolve(address)
            return
          }
          guard let url = URL(string: directory), url.isFileURL else {
            throw StreamingError.invalidPath
          }
          self.root = url.resolvingSymlinksInPath().standardizedFileURL
          self.listener?.cancel()
          self.listener = nil
          self.address = nil
          self.generation += 1
          self.prefix = UUID().uuidString
          let parameters = NWParameters.tcp
          parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
          let listener = try NWListener(using: parameters)
          self.listener = listener
          listener.newConnectionHandler = { [weak self] connection in
            guard let self else { connection.cancel(); return }
            connection.start(queue: self.queue)
            self.readRequest(connection, data: Data())
            self.queue.asyncAfter(deadline: .now() + 15) { connection.cancel() }
          }
          var settled = false
          listener.stateUpdateHandler = { [weak self] state in
            guard let self else { return }
            guard self.listener === listener else {
              if !settled {
                settled = true
                promise.reject("ERR_STREAM_SERVER", "Servidor local cancelado")
              }
              return
            }
            switch state {
            case .ready:
              guard let port = listener.port else {
                settled = true
                self.listener = nil
                listener.cancel()
                promise.reject("ERR_STREAM_SERVER", "Puerto local no disponible")
                return
              }
              let address = "http://127.0.0.1:\(port.rawValue)/\(self.prefix)"
              self.address = address
              self.diagnostics.record("hls", "server_ready", fields: ["generation": self.generation])
              if !settled {
                settled = true
                promise.resolve(address)
              }
            case .failed(let error):
              self.diagnostics.record("hls", "server_failed", level: "error", fields: ["generation": self.generation])
              self.address = nil
              self.listener = nil
              listener.cancel()
              if !settled {
                settled = true
                promise.reject("ERR_STREAM_SERVER", error.localizedDescription)
              }
            case .cancelled:
              self.diagnostics.record("hls", "server_cancelled", fields: ["generation": self.generation])
              self.address = nil
              self.listener = nil
              if !settled {
                settled = true
                promise.reject("ERR_STREAM_SERVER", "Servidor local cancelado")
              }
            default:
              break
            }
          }
          listener.start(queue: self.queue)
        } catch {
          self.diagnostics.record("hls", "server_start_error", level: "error")
          promise.reject("ERR_STREAM_SERVER", error.localizedDescription)
        }
      }
    }

    AsyncFunction("listenerState") { (promise: Promise) in
      self.queue.async {
        var ready = false
        if let listener = self.listener, case .ready = listener.state { ready = true }
        promise.resolve(["generation": self.generation, "ready": ready])
      }
    }

    AsyncFunction("reset") { (promise: Promise) in
      self.queue.async {
        self.diagnostics.record("hls", "server_reset", fields: ["generation": self.generation])
        let listener = self.listener
        self.listener = nil
        self.address = nil
        listener?.cancel()
        promise.resolve(nil)
      }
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
      if let observer = self.memoryObserver { NotificationCenter.default.removeObserver(observer) }
      self.queue.async {
        self.networkMonitor?.cancel()
        self.networkMonitor = nil
        self.listener?.cancel()
        self.listener = nil
        self.address = nil
      }
    }
  }

  private enum StreamingError: Error { case invalidPath }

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
    guard let bytes = try? Data(contentsOf: file) else {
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

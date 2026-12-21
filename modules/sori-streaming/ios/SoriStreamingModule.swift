import ExpoModulesCore
import Foundation
import Network

public final class SoriStreamingModule: Module {
  private let queue = DispatchQueue(label: "sori.streaming")
  private var listener: NWListener?
  private var root: URL?
  private var prefix = ""
  private var address: String?

  public func definition() -> ModuleDefinition {
    Name("SoriStreaming")

    AsyncFunction("start") { (directory: String, promise: Promise) in
      self.queue.async {
        do {
          if let address = self.address {
            promise.resolve(address)
            return
          }
          guard let url = URL(string: directory), url.isFileURL else {
            throw StreamingError.invalidPath
          }
          self.root = url.resolvingSymlinksInPath().standardizedFileURL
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
              if !settled {
                settled = true
                promise.resolve(address)
              }
            case .failed(let error):
              self.address = nil
              self.listener = nil
              listener.cancel()
              if !settled {
                settled = true
                promise.reject("ERR_STREAM_SERVER", error.localizedDescription)
              }
            case .cancelled:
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
          promise.reject("ERR_STREAM_SERVER", error.localizedDescription)
        }
      }
    }

    AsyncFunction("reset") { (promise: Promise) in
      self.queue.async {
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
            continuation.resume()
          } catch {
            continuation.resume(throwing: error)
          }
        }
      }
    }

    OnDestroy {
      self.queue.async {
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
    guard path.hasPrefix(prefix),
          let file = try? fileURL(String(path.dropFirst(prefix.count))),
          let bytes = try? Data(contentsOf: file) else {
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
    connection.send(content: response, completion: .contentProcessed { _ in connection.cancel() })
  }
}

#if os(iOS)
import Foundation
import UIKit
import WebKit

/// Isolated, opt-in diagnostic. Its WKWebView and timers belong to the module,
/// so React rendering and the React Native event loop are not required.
final class SoriWebPoProbe: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
  private struct Request: Decodable {
    let providerId: String
    let delayMs: Int
    let reuse: Bool
  }

  private struct Result: Encodable {
    let providerId: String
    var state = "scheduled"
    var generation = 0
    var startState: String?
    var finishState: String?
    var scheduledAtMs: Double?
    var startedAtMs: Double?
    var finishedAtMs: Double?
    var token: [UInt8]?
    var estimatedTtlSecs: Double?
    var reusedMinter: Bool?
    var errorCategory: String?
  }

  private struct Snapshot: Encodable {
    let runId: String
    let results: [Result]
  }

  private let diagnostics = SoriDiagnostics.shared
  private var runId: String?
  private var requests: [Request] = []
  private var results: [Result] = []
  private var bundle = ""
  private var index = 0
  private var generation = 0
  private var view: WKWebView?
  private var ready = false
  private var scheduled: DispatchWorkItem?
  private var deadline: DispatchWorkItem?

  private var now: Double { Date().timeIntervalSince1970 * 1000 }
  private var appState: String {
    switch UIApplication.shared.applicationState {
    case .active: return "active"
    case .inactive: return "inactive"
    case .background: return "background"
    @unknown default: return "unknown"
    }
  }

  private func allowed(_ url: URL?) -> Bool {
    url?.scheme == "https" && url?.host == "www.youtube.com" && (url?.port == nil || url?.port == 443)
  }

  func start(bundle: String, requestsJSON: String) throws -> String {
    let requests = try JSONDecoder().decode([Request].self, from: Data(requestsJSON.utf8))
    guard !bundle.isEmpty, bundle.utf8.count <= 2_000_000, !requests.isEmpty, requests.count <= 8,
      requests.allSatisfy({ $0.providerId.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) != nil &&
        (0...300_000).contains($0.delayMs) }) else { throw SoriSabrFault.invalidDescriptor }
    stop()
    let id = UUID().uuidString
    self.runId = id
    self.bundle = bundle
    self.requests = requests
    results = requests.map { Result(providerId: $0.providerId) }
    index = 0
    schedule()
    return id
  }

  func snapshot(_ id: String) throws -> String? {
    guard id == runId else { return nil }
    return String(decoding: try JSONEncoder().encode(Snapshot(runId: id, results: results)), as: UTF8.self)
  }

  func stop() {
    scheduled?.cancel()
    deadline?.cancel()
    scheduled = nil
    deadline = nil
    destroyContext()
    requests.removeAll()
    results.removeAll()
    bundle = ""
    runId = nil
  }

  private func destroyContext() {
    ready = false
    view?.configuration.userContentController.removeScriptMessageHandler(forName: "soriWebPoProbe")
    view?.navigationDelegate = nil
    view?.stopLoading()
    view?.removeFromSuperview()
    view = nil
  }

  private func schedule() {
    guard let id = runId, requests.indices.contains(index) else { return }
    let job = index
    let delay = requests[job].delayMs
    results[job].scheduledAtMs = now + Double(delay)
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.runId == id, self.index == job else { return }
      self.startJob()
    }
    scheduled = work
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(delay), execute: work)
  }

  private func startJob() {
    guard let id = runId, requests.indices.contains(index) else { return }
    let job = index
    results[job].state = "running"
    results[job].startState = appState
    results[job].startedAtMs = now
    diagnostics.record("webpo_native", "probe_started", fields: [
      "runId": id, "jobId": job, "providerId": requests[job].providerId,
      "appState": appState, "scheduledAtMs": results[job].scheduledAtMs ?? now,
      "scheduleDelayMs": max(0, now - (results[job].scheduledAtMs ?? now))
    ])
    let timeout = DispatchWorkItem { [weak self] in
      guard let self, self.runId == id, self.index == job else { return }
      self.finish(error: "timeout")
    }
    deadline = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + 45, execute: timeout)
    if ready { dispatch() } else { createContext() }
  }

  private func createContext() {
    destroyContext()
    generation += 1
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    configuration.mediaTypesRequiringUserActionForPlayback = .all
    configuration.userContentController.add(self, name: "soriWebPoProbe")
    let bridge = """
      window.ReactNativeWebView = { postMessage: function(value) {
        window.webkit.messageHandlers.soriWebPoProbe.postMessage(value);
      }};
      """
    configuration.userContentController.addUserScript(WKUserScript(
      source: bridge + "\n" + bundle, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    let webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: configuration)
    webView.navigationDelegate = self
    webView.isUserInteractionEnabled = false
    webView.accessibilityElementsHidden = true
    webView.alpha = 0.01
    let window = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows).first(where: { $0.isKeyWindow })
    window?.addSubview(webView)
    view = webView
    webView.load(URLRequest(url: URL(string: "https://www.youtube.com/?app=desktop")!))
    diagnostics.record("webpo_native", "context_created", fields: ["generation": generation, "appState": appState])
  }

  private func dispatch() {
    guard let id = runId, requests.indices.contains(index), results[index].state == "running",
      let view, allowed(view.url) else { return }
    let job = index
    let request = requests[job]
    results[job].generation = generation
    // providerId has already been restricted to identifier characters.
    view.evaluateJavaScript("window.soriMintWebPo(\(job), '\(request.providerId)', \(request.reuse ? "true" : "false")); true;") { [weak self] _, error in
      guard let self, self.runId == id, self.index == job, self.results[job].state == "running" else { return }
      if error != nil { self.finish(error: "evaluation_failed") }
    }
  }

  private func finish(token: [UInt8]? = nil, ttl: Double? = nil, reused: Bool? = nil, error: String? = nil) {
    guard let id = runId, results.indices.contains(index), results[index].state == "running" else { return }
    deadline?.cancel()
    deadline = nil
    results[index].state = error == nil ? "completed" : "failed"
    results[index].finishState = appState
    results[index].finishedAtMs = now
    results[index].token = token
    results[index].estimatedTtlSecs = ttl
    results[index].reusedMinter = reused
    results[index].errorCategory = error
    diagnostics.record("webpo_native", "probe_finished", level: error == nil ? "info" : "warn", fields: [
      "runId": id, "jobId": index, "providerId": results[index].providerId,
      "generation": generation, "appState": appState, "startState": results[index].startState ?? "",
      "elapsedMs": max(0, now - (results[index].startedAtMs ?? now)),
      "result": error ?? "completed", "reusedMinter": reused ?? false, "estimatedTtlSecs": ttl ?? 0
    ])
    if error != nil { destroyContext() }
    index += 1
    schedule()
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    decisionHandler(navigationAction.targetFrame?.isMainFrame == false || allowed(navigationAction.request.url) ? .allow : .cancel)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard webView === view, allowed(webView.url), !ready else { return }
    ready = true
    diagnostics.record("webpo_native", "context_loaded", fields: ["generation": generation, "appState": appState])
    dispatch()
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    if webView === view { finish(error: "navigation_failed") }
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if webView === view { finish(error: "navigation_failed") }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    guard webView === view else { return }
    diagnostics.record("webpo_native", "context_lost", level: "warn", fields: ["generation": generation, "appState": appState])
    if results.indices.contains(index), results[index].state == "running" { finish(error: "context_lost") }
    else { destroyContext() }
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.name == "soriWebPoProbe", message.webView === view, message.frameInfo.isMainFrame,
      allowed(message.frameInfo.request.url), results.indices.contains(index), results[index].state == "running",
      let text = message.body as? String, text.utf8.count < 32768,
      let value = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any],
      value["requestId"] as? Int == index else { return }
    if let bytes = value["token"] as? [Int], !bytes.isEmpty, bytes.count <= 4096,
       bytes.allSatisfy({ (0...255).contains($0) }) {
      let ttl = value["estimatedTtlSecs"] as? Double
      finish(token: bytes.map(UInt8.init), ttl: ttl?.isFinite == true ? ttl : nil, reused: value["reusedMinter"] as? Bool)
    } else if value["error"] != nil { finish(error: "attestation_failed") }
  }
}
#endif

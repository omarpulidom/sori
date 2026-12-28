#if os(iOS)
import ExpoModulesCore
import UIKit
import Darwin

public final class SoriStartupSubscriber: ExpoAppDelegateSubscriber {
  public func subscriberDidRegister() { SoriStartup.shared.start() }
  public func appDelegateWillBeginInitialization() { SoriStartup.shared.mark("delegate_init") }
  public func application(_ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    SoriStartup.shared.mark("did_finish_launching")
    return true
  }
  public func customizeRootView(_ rootView: UIView) { SoriStartup.shared.mark("root_view") }
}

@MainActor
private final class StartupRefresh: NSObject {
  static func observe() {
    let link = CADisplayLink(target: StartupRefresh(), selector: #selector(nextRefresh(_:)))
    link.add(to: .main, forMode: .common)
  }

  @objc private func nextRefresh(_ link: CADisplayLink) {
    link.invalidate()
    SoriStartup.shared.mark("refresh_after_splash")
  }
}

// Only this queue owns the rolling samples and pre-journal buffer. Never wait for
// main, React or the logging queue, and keep at most one main-thread ping in flight.
final class SoriStartup: @unchecked Sendable {
  static let shared = SoriStartup()
  private let queue = DispatchQueue(label: "sori.startup", qos: .utility)
  private var pending: [(String, [String: Any])] = []
  private var attached = false
  private var started = false
  private var timer: DispatchSourceTimer?
  private var observers: [NSObjectProtocol] = []
  private var lastJS: Double?
  private var mainSent: Double?
  private var lastSample = 0.0
  private var lastTick = 0.0
  private var previousCPU = 0.0
  private var mainMax = 0.0
  private var jsMax = 0.0
  private var monitorMax = 0.0
  private var background = false
  private let registered = ProcessInfo.processInfo.systemUptime
  private let origin: Double
  private let processKnown: Bool

  private init() {
    // Convert the kernel's wall-clock birth time once. All subsequent timestamps
    // use monotonic uptime, including those captured before the JS bridge starts.
    var info = kinfo_proc()
    var length = MemoryLayout<kinfo_proc>.size
    var mib = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
    let ok = sysctl(&mib, 4, &info, &length, nil, 0) == 0 && length > 0
    let birth = info.kp_proc.p_starttime
    let age = Date().timeIntervalSince1970 - Double(birth.tv_sec) - Double(birth.tv_usec) / 1e6
    let known = ok && age >= 0 && age <= registered
    processKnown = known
    origin = registered - (known ? age : 0)
  }

  var elapsed: Double { (ProcessInfo.processInfo.systemUptime - origin) * 1000 }

  func start() {
    guard !started else { return }
    started = true
    mark("registered", ["processKnown": processKnown])
    for (name, phase) in [
      ("SoriStartupWeb", "web"), ("SoriStartupSplashHide", "splash_hide"),
      ("SoriStartupSplashRemoved", "splash_removed"), ("RCTContentDidAppearNotification", "react_content"),
      (UIApplication.didEnterBackgroundNotification.rawValue, "background"),
      (UIApplication.willEnterForegroundNotification.rawValue, "foreground")
    ] {
      observers.append(NotificationCenter.default.addObserver(forName: Notification.Name(name), object: nil, queue: nil) { [weak self] note in
        guard let self else { return }
        if phase == "web" {
          guard let fields = note.userInfo, let event = fields["phase"] as? String,
                ["web_request","web_policy_begin","web_policy_end","web_start","web_response","web_commit","web_finish"].contains(event),
                let created = fields["created"] as? Double, let ready = fields["ready"] as? Double,
                let navigation = fields["navigation"] as? NSNumber else { return }
          self.mark(event, ["createAtMs": (created - self.origin) * 1000,
                            "createMs": (ready - created) * 1000, "navigation": navigation])
        } else {
          self.mark(phase)
          if phase == "splash_removed" {
            DispatchQueue.main.async { StartupRefresh.observe() }
          }
          if phase == "background" || phase == "foreground" {
            self.queue.async { self.background = phase == "background" }
          }
        }
      })
    }
    queue.async {
      let defaults = UserDefaults.standard
      let key = "sori.startup.build"
      let previous = defaults.string(forKey: key)
      let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
      let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
      // Distinguish local rebuilds that keep the same marketing and build numbers.
      let modified = Bundle.main.executableURL.flatMap {
        try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
      }
      let current = version + "+" + build + "-" + String(modified?.timeIntervalSince1970 ?? 0)
      self.mark("launch_context", ["launch": previous == nil ? "first_observed" : previous == current ? "repeat" : "updated"])
      if previous != current { defaults.set(current, forKey: key) }
      let timer = DispatchSource.makeTimerSource(queue: self.queue)
      self.timer = timer
      timer.schedule(deadline: .now(), repeating: .milliseconds(100), leeway: .milliseconds(10))
      timer.setEventHandler { [weak self] in self?.tick() }
      timer.resume()
    }
  }

  func attach() {
    queue.async {
      if self.attached { return }
      self.attached = true
      for (name, fields) in self.pending { self.emit(name, fields) }
      self.pending.removeAll()
    }
  }

  private func emit(_ name: String, _ fields: [String: Any]) {
    if attached {
      SoriDiagnostics.shared.record("startup", name, level: name == "stall" ? "warn" : "info", fields: fields)
    } else if pending.count < 160 {
      pending.append((name, fields))
    }
  }

  func mark(_ phase: String, _ fields: [String: Any] = [:]) {
    let now = elapsed
    queue.async {
      self.emit(phase, fields.merging(["atMs": now]) { _, new in new })
    }
  }

  func pulse() -> Double {
    let now = elapsed
    queue.async {
      if let previous = self.lastJS { self.jsMax = max(self.jsMax, now - previous - 100) }
      self.lastJS = now
    }
    return now
  }

  private func tick() {
    let now = elapsed
    if lastTick > 0 { monitorMax = max(monitorMax, now - lastTick - 100) }
    lastTick = now
    if let sent = mainSent {
      mainMax = max(mainMax, now - sent)
    } else {
      mainSent = now
      DispatchQueue.main.async {
        let delay = self.elapsed - now
        self.queue.async {
          self.mainMax = max(self.mainMax, delay)
          self.mainSent = nil
        }
      }
    }
    if let lastJS { jsMax = max(jsMax, now - lastJS - 100) }
    let done = ProcessInfo.processInfo.systemUptime - registered >= 30
    guard done || lastSample == 0 || now - lastSample >= 490 else { return }
    var usage = rusage()
    getrusage(RUSAGE_SELF, &usage)
    let cpu = Double(usage.ru_utime.tv_sec + usage.ru_stime.tv_sec) * 1000
      + Double(usage.ru_utime.tv_usec + usage.ru_stime.tv_usec) / 1000
    var fields: [String: Any] = [
      "atMs": now, "windowMs": now - lastSample, "mainDelayMs": mainMax,
      "monitorDelayMs": monitorMax, "cpuMs": max(0, cpu - previousCPU),
      "background": background, "jsObserved": lastJS != nil
    ]
    if lastJS != nil { fields["jsDelayMs"] = jsMax }
    var memory = mach_task_basic_info()
    var count = mach_msg_type_number_t(MemoryLayout.size(ofValue: memory) / MemoryLayout<integer_t>.size)
    let result = withUnsafeMutablePointer(to: &memory) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
        task_info(mach_task_self_, task_flavor_t(MACH_TASK_BASIC_INFO), $0, &count)
      }
    }
    if result == KERN_SUCCESS { fields["residentBytes"] = memory.resident_size }
    emit(max(mainMax, jsMax, monitorMax) >= 300 && !background ? "stall" : "sample", fields)
    lastSample = now
    previousCPU = cpu
    mainMax = 0
    jsMax = 0
    monitorMax = 0
    if done {
      timer?.cancel()
      timer = nil
      for observer in observers { NotificationCenter.default.removeObserver(observer) }
      observers.removeAll()
    }
  }
}
#endif

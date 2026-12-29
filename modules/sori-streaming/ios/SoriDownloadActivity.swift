import ActivityKit
import UIKit

// Restored downloads have no surviving BGContinuedProcessingTask. This
// indicator is independent of execution time and only starts in foreground.
@MainActor
final class SoriDownloadActivity {
  static let shared = SoriDownloadActivity()
  private typealias Indicator = Activity<SoriDownloadAttributes>
  private var current: Indicator?
  private var dismissed = false

  func sync(_ state: SoriDownloadAttributes.ContentState?) async {
    let log = SoriDiagnostics.shared
    if current == nil { current = Indicator.activities.first }
    guard let state, !state.finished else {
      let activity = current
      current = nil
      dismissed = false
      let final = state.map { ActivityContent(state: $0, staleDate: nil) }
      if let activity {
        await activity.end(final, dismissalPolicy: state == nil ? .immediate : .after(Date().addingTimeInterval(5)))
        log.record("downloads", "recovery_activity_ended", fields: ["success": state != nil])
      }
      return
    }
    let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(60))
    if let activity = current {
      if activity.activityState == .dismissed || activity.activityState == .ended {
        dismissed = true
        current = nil
        return
      }
      await activity.update(content)
      return
    }
    guard !dismissed, UIApplication.shared.applicationState == .active else { return }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else {
      log.record("downloads", "recovery_activity_disabled")
      dismissed = true
      return
    }
    do {
      current = try Indicator.request(attributes: SoriDownloadAttributes(), content: content, pushType: nil)
      log.record("downloads", "recovery_activity_started", fields: ["ready": state.ready, "total": state.total])
    } catch {
      log.record("downloads", "recovery_activity_failed", level: "warn", fields: ["errorCode": (error as NSError).code])
    }
  }
}

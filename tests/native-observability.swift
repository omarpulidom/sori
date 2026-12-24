import Foundation

@main
struct Test {
  static func main() throws {
    precondition(SoriAudioResumptionSignal.recommendation(lifecycleValue: 0) == false)
    precondition(SoriAudioResumptionSignal.recommendation(lifecycleValue: 1) == true)
    precondition(SoriAudioResumptionSignal.recommendation(lifecycleValue: 99) == nil)
    var transition = SoriTrackTransitionObservation(startedAt: 10)
    precondition(!transition.shouldReportWait(now: 14.9))
    precondition(transition.shouldReportWait(now: 15))
    precondition(!transition.shouldReportWait(now: 20))
    precondition(!SoriTrackTransitionObservation.hasStarted(positionMs: 0, playing: true))
    precondition(!SoriTrackTransitionObservation.hasStarted(positionMs: 500, playing: false))
    precondition(SoriTrackTransitionObservation.hasStarted(positionMs: 50, playing: true))
    let journal = SoriDiagnostics.shared
    let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    try journal.configure(directory: root, sessionId: "first", enabled: true)

    for command in 1...21 {
      journal.record("queue_native", "command", fields: [
        "command": "next", "result": "no_destination", "revision": 5,
        "fromOccurrenceId": "a", "playerId": "p", "commandSequence": command
      ])
    }
    journal.record("queue", "next_disagreement", level: "warn", fields: [
      "revision": 5, "playerId": "p", "commandSequence": 21
    ])
    journal.record("queue_native", "sample", fields: ["positionMs": 2345, "intent": true, "state": "playing"])
    _ = journal.summary()
    try journal.configure(directory: root, sessionId: "second", enabled: true)
    journal.record("queue_native", "command", fields: [
      "command": "next", "result": "no_destination", "revision": 5,
      "fromOccurrenceId": "a", "playerId": "p", "commandSequence": 21
    ])
    journal.record("sabr_native", "request_retry", level: "warn", fields: ["reason": "network"])
    for command in 22...23 {
      journal.record("queue_native", "command", fields: [
        "command": "play", "result": "interrupted", "revision": 5,
        "fromOccurrenceId": "a", "playerId": "p", "commandSequence": command
      ])
    }
    journal.record("queue_native", "transition_waiting", level: "warn", fields: [
      "fromOccurrenceId": "a", "destinationOccurrenceId": "b", "pendingCount": 3,
      "nextFileReady": true, "stillAtStart": true
    ])
    journal.record("queue_native", "transition_outcome", fields: ["outcome": "started", "transitionReportedProblem": true])
    journal.record("queue_native", "transition_outcome", fields: ["outcome": "started", "transitionReportedProblem": false])

    let file = root.appendingPathComponent("report.json")
    try journal.export(to: file)
    let report = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as! [String: Any]
    precondition(report["schemaVersion"] as? Int == 2)
    let records = report["events"] as! [[String: Any]]
    let incidents = report["incidents"] as! [[String: Any]]
    precondition(incidents.count == 5)
    precondition(incidents.contains { $0["kind"] as? String == "transition_waiting" })
    precondition(incidents.filter { $0["kind"] as? String == "transition_outcome" }.count == 1)
    let interruption = incidents.first { $0["kind"] as? String == "play_interrupted" }
    precondition(interruption?["attempts"] as? Int == 2)
    let queue = incidents.first { $0["kind"] as? String == "next_unavailable" }!
    precondition(queue["sessionId"] as? String == "first")
    precondition(queue["attempts"] as? Int == 21)
    precondition(queue["queueDisagreement"] as? Bool == true)
    precondition((queue["lastTimestampMs"] as! Double) + 15000 == queue["windowEndMs"] as! Double)
    let previous = records.first { $0["event"] as? String == "previous_session_context" }?["fields"] as! [String: Any]
    let lastPlayback = previous["lastPlayback"] as! [String: Any]
    precondition(lastPlayback["positionMs"] as? Int == 2345)
    try journal.clear()
    let summary = journal.summary()
    precondition(summary["eventCount"] as? Int == 0)
  }
}

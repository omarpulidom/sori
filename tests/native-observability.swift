import Foundation

@main
struct Test {
  static func main() throws {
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

    let file = root.appendingPathComponent("report.json")
    try journal.export(to: file)
    let report = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as! [String: Any]
    precondition(report["schemaVersion"] as? Int == 2)
    let records = report["events"] as! [[String: Any]]
    let incidents = report["incidents"] as! [[String: Any]]
    precondition(incidents.count == 2)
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

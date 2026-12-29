import Foundation

@main
enum QueueRegression {
  static func main() throws {
    let entries = (0..<5000).map {
      SoriQueueEntry(id: "item-\($0)", trackId: "same", title: "Title", artist: "Artist",
                     albumTitle: "Album", artworkUrl: nil, durationMs: 180000)
    }
    let audible = "item-4999"
    var order = SoriQueueOrder()
    func full(_ revision: Int, _ entries: [SoriQueueEntry], select: Bool = false) -> SoriQueueConfiguration {
      SoriQueueConfiguration(revision: revision, entries: entries, baseRevision: nil,
                             selected: audible, select: select, positionMs: 0, intent: true, repeatMode: "all")
    }
    func delta(_ revision: Int, _ base: Int, id: String = "item-0") throws -> SoriQueueConfiguration {
      let json = """
      {"revision":\(revision),"selected":"\(id)","baseRevision":\(base),"select":true,"positionMs":0,"intent":false,"repeatMode":"all"}
      """
      return try JSONDecoder().decode(SoriQueueConfiguration.self, from: Data(json.utf8))
    }
    precondition(order.apply(full(1, entries, select: true), audible: nil))
    let valid = try delta(2, 1)
    precondition(order.apply(valid, audible: audible))
    precondition(!order.apply(valid, audible: audible))
    let stale = try delta(3, 1)
    let missing = try delta(3, 2, id: "missing")
    precondition(!order.apply(stale, audible: audible))
    precondition(!order.apply(missing, audible: audible))
    precondition(!order.apply(full(3, [entries[0],entries[0]]), audible: audible))
    precondition(order.revision == 2 && order.indices[audible] == 4999)
    // Only the first predecessor survives a concurrent edit.
    precondition(order.apply(full(3, [entries[0]]), audible: audible))
    precondition(order.retainedAcrossEdit && order.indices[audible] == 1)
    let pending = try delta(4, 3)
    precondition(!order.apply(pending, audible: audible))
    precondition(order.apply(full(4, Array(entries.reversed())), audible: audible))
    precondition(!order.retainedAcrossEdit && order.indices[audible] == 0)
    let paused = try delta(5, 4)
    precondition(!paused.intent && order.apply(paused, audible: audible))
    precondition(order.indices.count == 5000)
    try "queue verified".write(toFile: CommandLine.arguments[1], atomically: true, encoding: .utf8)
  }
}

// The AVQueuePlayer and SoriQueueCoordinator are real. Only the Expo wrapper
// and its event sink are replaced, so transitions run without JS projections.
import AVFoundation
import Foundation

typealias SoriAudioSessionActivation = (((Bool) -> Void)?) -> Void

struct Metadata {
  var title = ""
  var artist = ""
  var albumTitle = ""
  var artworkUrl: URL?
}

final class AudioPlaylist {
  var ref = AVQueuePlayer()
  var metadata: Metadata?
  let id = "synthetic"
  func soriPublish(_ raw: String) {}
}

@main
enum QueuePlaybackRegression {
  static func main() throws {
    let dir = URL(fileURLWithPath: CommandLine.arguments[1])
    let url = dir.appendingPathComponent("silent.wav")
    let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
    let silence = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 44100)!
    silence.frameLength = 44100
    silence.floatChannelData![0].update(repeating: 0, count: 44100)
    let file = try AVAudioFile(forWriting: url, settings: format.settings)
    try file.write(from: silence)
    file.close()

    for (command, wasPlaying) in [("play", false), ("seek", false), ("seek", true)] {
      try checkFilePromotion(url: url, command: command, wasPlaying: wasPlaying)
    }

    let playlist = AudioPlaylist()
    let queue = SoriQueueCoordinator(playlist: playlist)
    defer { queue.close() }
    let entries = (0..<10).map {
      SoriQueueEntry(id: "item-\($0)", trackId: "synthetic-\($0)", title: "Synthetic",
                     artist: "Test", albumTitle: "Album", artworkUrl: nil, durationMs: 1000)
    }
    func snapshot() -> [String: Any] {
      try! JSONSerialization.jsonObject(with: Data(queue.snapshot().utf8)) as! [String: Any]
    }
    func check(_ condition: Bool, _ message: String) {
      if !condition { fatalError("\(message) \(snapshot())") }
    }
    let initial = SoriQueueConfiguration(revision: 1, entries: entries, baseRevision: nil,
      selected: entries[0].id, select: true, positionMs: 0, intent: false, repeatMode: "off")
    check(queue.apply(initial), "initial queue")
    for (i, entry) in entries.enumerated() {
      let source = SoriQueueSource(id: "file-\(i)", uri: url.absoluteString, providerId: entry.trackId,
        durationMs: 1000, startMs: 0, bufferedUntilMs: 1000, complete: true, kind: "download",
        sourceId: nil, manifestId: nil)
      let request = i == 0 ? snapshot()["request"] as! Int : -1
      check(queue.supply(source, occurrence: entry.id, revision: 1, request: request), "supply")
    }
    for (revision, index) in [(2, 1), (3, 2), (4, 0)] {
      let delta = SoriQueueConfiguration(revision: revision, entries: nil, baseRevision: revision - 1,
        selected: entries[index].id, select: true, positionMs: 0, intent: revision != 4, repeatMode: "off")
      check(queue.apply(delta), "selection")
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.35))
    check(snapshot()["playing"] as? Bool == false && queue.positionMs < 1, "late playback after pause")
    check(snapshot()["order"] == nil, "unexpected full order")
    queue.command("play")
    let deadline = Date().addingTimeInterval(22)
    while Date() < deadline {
      RunLoop.main.run(until: Date().addingTimeInterval(0.025))
      if snapshot()["state"] as? String == "ended" { break }
    }
    let starts = snapshot()["starts"] as! [[String: Any]]
    check(starts.compactMap { $0["occurrenceId"] as? String } == entries.map(\.id), "transitions")
    check(snapshot()["state"] as? String == "ended", "end")
    try "10 starts".write(to: dir.appendingPathComponent("result"), atomically: true, encoding: .utf8)
  }

  static func checkFilePromotion(url: URL, command: String, wasPlaying: Bool) throws {
    let playlist = AudioPlaylist()
    let queue = SoriQueueCoordinator(playlist: playlist)
    defer { queue.close() }
    let entry = SoriQueueEntry(id: "occurrence", trackId: "track", title: "Synthetic",
      artist: "Test", albumTitle: "Album", artworkUrl: nil, durationMs: 1000)
    func snapshot() -> [String: Any] {
      try! JSONSerialization.jsonObject(with: Data(queue.snapshot().utf8)) as! [String: Any]
    }
    func waitFor(_ condition: () -> Bool, _ message: String) {
      let deadline = Date().addingTimeInterval(3)
      while !condition() && Date() < deadline {
        RunLoop.main.run(until: Date().addingTimeInterval(0.01))
      }
      precondition(condition(), "\(message) \(snapshot())")
    }

    precondition(queue.apply(SoriQueueConfiguration(revision: 1, entries: [entry], baseRevision: nil,
      selected: entry.id, select: true, positionMs: 250, intent: wasPlaying, repeatMode: "off")))
    // The local fixture stands in for a healthy HLS item with a seekable buffer.
    let stream = SoriQueueSource(id: "hls", uri: url.absoluteString, providerId: entry.trackId,
      durationMs: 1000, startMs: 0, bufferedUntilMs: 800, complete: false, kind: "hls",
      sourceId: nil, manifestId: nil)
    let file = SoriQueueSource(id: "file", uri: url.absoluteString, providerId: entry.trackId,
      durationMs: 1000, startMs: 0, bufferedUntilMs: 1000, complete: true, kind: "file",
      sourceId: nil, manifestId: nil)
    let initial = snapshot()
    let generation = initial["generation"] as! Int
    precondition(queue.supply(stream, occurrence: entry.id, revision: 1, request: initial["request"] as! Int))
    let readyState = wasPlaying ? "playing" : "paused"
    waitFor({ snapshot()["state"] as? String == readyState }, "initial stream ready")
    precondition(queue.offerPromotion(file, occurrence: entry.id, generation: generation))
    RunLoop.main.run(until: Date().addingTimeInterval(0.2))
    precondition(snapshot()["sourceId"] as? String == stream.id)

    let seeks = command == "seek"
    let destination = seeks ? 600 : 250.0
    queue.command(command, position: seeks ? destination : nil)
    let willPlay = !seeks || wasPlaying
    waitFor({ snapshot()["sourceId"] as? String == file.id && !["loading", "buffering"].contains(snapshot()["state"] as? String ?? "") }, "preferred local file")
    let result = snapshot()
    precondition(result["occurrenceId"] as? String == entry.id && result["generation"] as? Int == generation)
    precondition(result["intent"] as? Bool == willPlay && result["playing"] as? Bool == willPlay)
    precondition(abs(queue.positionMs - destination) < 150, "unexpected position \(result)")
  }
}

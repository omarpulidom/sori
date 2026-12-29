import ActivityKit
import ImageIO
import SwiftUI
import UIKit
import WidgetKit

private typealias State = SoriDownloadAttributes.ContentState

private struct AppIcon: View {
  let size: CGFloat

  // A frame only scales the layout. Send WidgetKit a small bitmap that fits
  // the presentation, including the compact Dynamic Island.
  private static func thumbnail(points: CGFloat) -> Image {
    guard let url = Bundle.main.url(forResource: "icon-gray", withExtension: "png"),
          let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let bitmap = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: Int(points * 3)
          ] as CFDictionary) else { return Image(systemName: "music.note") }
    return Image(uiImage: UIImage(cgImage: bitmap, scale: 3, orientation: .up))
  }

  private static let full = thumbnail(points: 38)
  private static let compact = thumbnail(points: 18)

  var body: some View {
    (size <= 18 ? Self.compact : Self.full)
      .renderingMode(.original)
      .resizable()
      .frame(width: size, height: size)
      .clipShape(RoundedRectangle(cornerRadius: size * 0.23, style: .continuous))
      .accessibilityHidden(true)
  }
}

private struct DownloadRing: View {
  let state: State
  var compact = false

  var body: some View {
    let size: CGFloat = compact ? 18 : 36
    let line: CGFloat = compact ? 2 : 4
    ZStack {
      Circle().strokeBorder(.primary.opacity(0.22), lineWidth: line)
      Circle().inset(by: line / 2)
        .trim(from: 0, to: min(1, max(0, state.progress)))
        .stroke(.primary, style: StrokeStyle(lineWidth: line, lineCap: .round))
        .rotationEffect(.degrees(-90))
      if state.finished || state.waiting {
        Image(systemName: state.finished ? "checkmark" : "wifi.slash")
          .font(.system(size: size * 0.44, weight: .semibold))
      } else if !compact {
        RoundedRectangle(cornerRadius: 3).frame(width: 13, height: 13)
      }
    }
    .frame(width: size, height: size)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(state.title))
    .accessibilityValue(Text(state.progress, format: .percent.precision(.fractionLength(0))))
  }
}

private struct DownloadDetails: View {
  let state: State
  let stale: Bool

  var body: some View {
    HStack(spacing: 14) {
      AppIcon(size: 38)
      VStack(alignment: .leading, spacing: 1) {
        Text(state.title).font(.headline)
        Text(state.subtitle).font(.subheadline).monospacedDigit().foregroundStyle(.secondary)
      }
      .lineLimit(1)
      .minimumScaleFactor(0.8)
      .frame(maxWidth: .infinity, alignment: .leading)
      if #available(iOS 17.0, *), !state.finished {
        Button(intent: StopRestoredDownloadIntent()) {
          DownloadRing(state: state).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: Locale.current.language.languageCode == "es" ? "Detener descarga" : "Stop download"))
      } else {
        DownloadRing(state: state)
      }
    }
    .opacity(stale ? 0.65 : 1)
  }
}

@main
struct SoriDownloadWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: SoriDownloadAttributes.self) { context in
      DownloadDetails(state: context.state, stale: context.isStale)
        .padding(.leading, 14).padding(.trailing, 10).padding(.vertical, 10)
        .environment(\.colorScheme, .light)
        .activityBackgroundTint(.white)
        .activitySystemActionForegroundColor(.black)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.center) {
          DownloadDetails(state: context.state, stale: context.isStale)
            .padding(.horizontal, 6)
        }
      } compactLeading: {
        AppIcon(size: 18)
      } compactTrailing: {
        DownloadRing(state: context.state, compact: true)
      } minimal: {
        DownloadRing(state: context.state, compact: true)
      }
    }
  }
}

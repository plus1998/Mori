import ActivityKit
import SwiftUI
import WidgetKit

@main
struct MoriLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: MoriActivityAttributes.self) { context in
      LockScreenCard(context: context)
    } dynamicIsland: { context in
      let status = Status(context)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 6) {
            BrandIcon(harness: status.harness, size: 20, dark: true)
              .accessibilityHidden(true)
            Text(status.brandLabel)
              .font(.footnote.weight(.semibold))
              .lineLimit(1)
              .minimumScaleFactor(0.85)
          }
          .padding(.leading, 6)
        }
        DynamicIslandExpandedRegion(.trailing) {
          status.badge(dark: true)
            .padding(.trailing, 8)
        }
        DynamicIslandExpandedRegion(.bottom) {
          Text(status.title)
            .font(.subheadline.weight(.semibold))
            .lineLimit(2)
            .truncationMode(.tail)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 8)
            .padding(.top, 2)
        }
      } compactLeading: {
        BrandIcon(harness: status.harness, size: 20, dark: true)
          .accessibilityHidden(true)
      } compactTrailing: {
        if let start = status.timerStart {
          Text(timerInterval: start...start.addingTimeInterval(8 * 60 * 60), countsDown: false)
            .font(.caption2.monospacedDigit())
            .frame(maxWidth: 49)
            .foregroundStyle(status.tint(dark: true))
            .accessibilityLabel(status.label)
        } else if status.stale || status.phase == .waiting {
          Text(status.shortLabel)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(status.tint(dark: true))
            .lineLimit(1)
        } else {
          Image(systemName: status.icon)
            .foregroundStyle(status.tint(dark: true))
            .accessibilityLabel(status.label)
        }
      } minimal: {
        BrandIcon(harness: status.harness, size: 18, dark: true)
          .accessibilityLabel(status.brandLabel + ", " + status.label)
      }
      .keylineTint(status.tint(dark: true))
      .widgetURL(context.attributes.url)
    }
  }

  private enum Harness: String {
    case claude, codex, pi, cursor, antigravity

    var name: String {
      switch self {
      case .claude: return "Claude Code"
      case .codex: return "Codex"
      case .pi: return "π"
      case .cursor: return "Cursor"
      case .antigravity: return "Antigravity"
      }
    }

    var assetName: String {
      switch self {
      case .claude: return "HarnessClaude"
      case .codex: return "HarnessCodex"
      case .pi: return "HarnessPi"
      case .cursor: return "HarnessCursor"
      case .antigravity: return "HarnessAntigravity"
      }
    }

    var isTemplate: Bool { self == .codex }
    var hasDarkPlate: Bool { self == .pi || self == .cursor }
  }

  private struct MoriMark: View {
    let size: CGFloat

    var body: some View {
      Image("MoriMark")
        .resizable()
        .scaledToFit()
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
    }
  }

  private struct BrandIcon: View {
    let harness: Harness?
    let size: CGFloat
    let dark: Bool

    var body: some View {
      if let harness {
        if harness.isTemplate {
          Image(harness.assetName)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .foregroundStyle(dark ? .white : .black)
            .frame(width: size, height: size)
        } else if harness.hasDarkPlate {
          let radius = size * 0.24
          Image(harness.assetName)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay {
              if dark {
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                  .strokeBorder(Color.white.opacity(0.18), lineWidth: 0.75)
              }
            }
        } else {
          Image(harness.assetName)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
        }
      } else {
        MoriMark(size: size)
      }
    }
  }

  private struct LockScreenCard: View {
    @Environment(\.colorScheme) private var colorScheme
    let context: ActivityViewContext<MoriActivityAttributes>

    var body: some View {
      let dark = colorScheme == .dark
      let status = Status(context)
      VStack(alignment: .leading, spacing: 9) {
        HStack(spacing: 6) {
          BrandIcon(harness: status.harness, size: 22, dark: dark)
            .accessibilityHidden(true)
          Text(status.brandLabel)
            .font(.subheadline.weight(.semibold))
            .lineLimit(1)
          if status.harness != nil {
            Text("· Mori")
              .font(.caption)
              .foregroundStyle(Palette.secondary(dark: dark))
              .lineLimit(1)
          }
          Spacer(minLength: 8)
          status.badge(dark: dark)
        }
        Text(status.title)
          .font(.headline)
          .lineLimit(2)
          .truncationMode(.tail)
        if context.state.phase == .completed, let preview = context.state.preview {
          Text(verbatim: preview)
            .font(.caption)
            .lineLimit(2)
            .truncationMode(.tail)
            .foregroundStyle(Palette.secondary(dark: dark))
        } else {
          status.detail.font(.caption).foregroundStyle(Palette.secondary(dark: dark))
        }
      }
      .padding(16)
      .activityBackgroundTint(dark ? Palette.color(0x1C1C1E) : .white)
      .activitySystemActionForegroundColor(dark ? .white : .black)
      .foregroundStyle(dark ? .white : .black)
      .widgetURL(context.attributes.url)
    }
  }

  // Mirrors the corresponding iOS colors in the Flutter EcoColors theme.
  private enum Palette {
    static func color(_ hex: UInt32) -> Color {
      Color(
        red: Double((hex >> 16) & 0xFF) / 255,
        green: Double((hex >> 8) & 0xFF) / 255,
        blue: Double(hex & 0xFF) / 255
      )
    }

    static func secondary(dark: Bool) -> Color {
      color(dark ? 0xEBEBF5 : 0x3C3C43).opacity(dark ? 0.70 : 0.60)
    }
  }

  private struct Status {
    let phase: MoriActivityAttributes.ContentState.Phase
    let stale: Bool
    let zh: Bool
    let updatedAt: Date
    let timerStart: Date?
    let taskTitle: String?
    let harness: Harness?

    init(_ context: ActivityViewContext<MoriActivityAttributes>) {
      taskTitle = context.state.title ?? context.attributes.title
      phase = context.state.phase
      stale = context.isStale
      zh = context.attributes.language == "zh"
      harness = context.attributes.harness.flatMap(Harness.init(rawValue:))
      updatedAt = Date(timeIntervalSince1970: TimeInterval(context.state.updatedAt))
      if !context.isStale, context.state.phase == .running, let start = context.attributes.startedAt {
        timerStart = Date(timeIntervalSince1970: TimeInterval(start))
      } else {
        timerStart = nil
      }
    }

    var brandLabel: String { harness?.name ?? "Mori" }

    var label: String {
      if stale { return zh ? "待更新" : "Stale" }
      switch phase {
      case .running: return zh ? "运行中" : "Running"
      case .waiting: return zh ? "待确认" : "Waiting"
      case .completed: return zh ? "已完成" : "Done"
      case .interrupted: return zh ? "已中断" : "Interrupted"
      }
    }

    var shortLabel: String {
      if zh { return label }
      return stale ? "Stale" : "Review"
    }

    var title: String {
      if let taskTitle, !taskTitle.isEmpty { return taskTitle }
      if stale { return zh ? "状态待更新" : "Status out of date" }
      switch phase {
      case .running: return zh ? "任务正在运行" : "Task in progress"
      case .waiting: return zh ? "有一项操作需要确认" : "Your input is needed"
      case .completed: return zh ? "任务已完成" : "Task complete"
      case .interrupted: return zh ? "任务运行中断" : "Task interrupted"
      }
    }

    var icon: String {
      if stale { return "arrow.clockwise.circle" }
      switch phase {
      case .running: return "circle.dotted"
      case .waiting: return "exclamationmark.circle.fill"
      case .completed: return "checkmark.circle.fill"
      case .interrupted: return "exclamationmark.triangle.fill"
      }
    }

    func tint(dark: Bool) -> Color {
      if stale { return Palette.secondary(dark: dark) }
      switch phase {
      case .running: return Palette.color(dark ? 0x30D158 : 0x248A3D)
      case .waiting: return Palette.color(dark ? 0xFFD60A : 0xC93400)
      case .completed: return Palette.color(dark ? 0x0A84FF : 0x0066D6)
      case .interrupted: return Palette.color(dark ? 0xFF6961 : 0xFF3B30)
      }
    }

    func badge(dark: Bool) -> some View {
      Label(label, systemImage: icon)
        .font(.caption2.weight(.semibold))
        .foregroundStyle(tint(dark: dark))
        .lineLimit(1)
    }

    var detail: some View {
      HStack(spacing: 4) {
        Text(zh ? "更新于" : "Updated")
        Text(updatedAt, style: .relative)
      }
      .accessibilityElement(children: .combine)
    }
  }
}

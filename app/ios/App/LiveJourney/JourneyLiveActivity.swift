import ActivityKit
import SwiftUI
import WidgetKit

/// The journey live on the Lock Screen and in the Dynamic Island. Everything it says comes with the state
/// (JourneyAttributes, from shared/live.ts), already in the device's language; the countdown and the progress
/// bar run by themselves. A tap opens the journey in the app (useLiveJourney.ts).
struct JourneyLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: JourneyAttributes.self) { context in
            LockScreenView(state: context.state)
                .widgetURL(journeyURL)
        } dynamicIsland: { context in
            let state = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    LineBadge(state: state, compact: false)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Countdown(state: state)
                        .font(.title3.monospacedDigit().weight(.semibold))
                        .foregroundStyle(toneColor(state.tone))
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(state.title)
                        .font(.headline)
                        .lineLimit(1)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(state.text)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                        JourneyProgress(state: state)
                    }
                }
            } compactLeading: {
                LineBadge(state: state, compact: true)
            } compactTrailing: {
                Countdown(state: state)
                    .monospacedDigit()
                    .frame(maxWidth: 56)
                    .foregroundStyle(toneColor(state.tone))
            } minimal: {
                Image(systemName: state.tone == "alert" ? "exclamationmark.triangle.fill" : "tram.fill")
                    .foregroundStyle(toneColor(state.tone))
            }
            .widgetURL(journeyURL)
            .keylineTint(toneColor(state.tone))
        }
    }
}

/// Where a tap leads: the journey (app/src/lib/liveJourney.ts, LIVE_URL).
private let journeyURL = URL(string: "bahnpilot://journey")

struct LockScreenView: View {
    let state: JourneyAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Circle()
                    .fill(toneColor(state.tone))
                    .frame(width: 8, height: 8)
                Text(state.head)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                Spacer(minLength: 4)
                Countdown(state: state)
                    .font(.headline.monospacedDigit())
                    .foregroundStyle(toneColor(state.tone))
                    .frame(maxWidth: 96, alignment: .trailing)
            }
            HStack(spacing: 8) {
                LineBadge(state: state, compact: false)
                Text(state.title)
                    .font(.headline)
                    .lineLimit(2)
            }
            Text(state.text)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .lineLimit(2)
            JourneyProgress(state: state)
        }
        .padding(14)
    }
}

/// Counts down to the moment the title is about; nothing once it has come.
struct Countdown: View {
    let state: JourneyAttributes.ContentState

    var body: some View {
        if let timer = state.timer.map({ Date(timeIntervalSince1970: $0) }), timer > Date() {
            Text(timerInterval: Date()...timer, countsDown: true)
                .multilineTextAlignment(.trailing)
        } else {
            Text("")
        }
    }
}

/// The line of the vehicle that matters now, in its color; a walker without one.
struct LineBadge: View {
    let state: JourneyAttributes.ContentState
    let compact: Bool

    var body: some View {
        if let line = state.line, !line.isEmpty {
            Text(line)
                .font(.system(size: compact ? 12 : 14, weight: .bold))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.horizontal, compact ? 5 : 7)
                .padding(.vertical, 2)
                .foregroundStyle(modeTextColor(state.mode))
                .background(RoundedRectangle(cornerRadius: 5).fill(modeColor(state.mode)))
        } else {
            Image(systemName: "figure.walk")
                .foregroundStyle(toneColor(state.tone))
        }
    }
}

/// The whole journey from setting off to the goal; it fills up by itself.
struct JourneyProgress: View {
    let state: JourneyAttributes.ContentState

    var body: some View {
        let start = Date(timeIntervalSince1970: state.start)
        let end = Date(timeIntervalSince1970: max(state.end, state.start + 1))
        ProgressView(timerInterval: start...end, countsDown: false) {
            EmptyView()
        } currentValueLabel: {
            EmptyView()
        }
        .tint(toneColor(state.tone))
    }
}

private func hexColor(_ value: UInt32) -> Color {
    Color(red: Double((value >> 16) & 0xff) / 255, green: Double((value >> 8) & 0xff) / 255, blue: Double(value & 0xff) / 255)
}

/// As the app's MODE_STYLE (app/src/lib/theme.ts); tests/native.test.ts checks they stay the same.
private let modeColors: [String: UInt32] = [
    "longdistance": 0xd9414a,
    "regional": 0x3a8fd0,
    "suburban": 0x2f9e44,
    "subway": 0x2f5fb0,
    "monorail": 0x1a9688,
    "tram": 0xe07b1f,
    "bus": 0x8a63c7,
    "coach": 0xe3b12b,
    "other": 0x6b7480
]

private func modeColor(_ mode: String?) -> Color {
    hexColor(modeColors[mode ?? "other"] ?? 0x6b7480)
}

/// Dark text on the yellow of coaches, white on the rest.
private func modeTextColor(_ mode: String?) -> Color {
    mode == "coach" ? hexColor(0x23272b) : .white
}

/// ok and done green, warn orange, alert red
private func toneColor(_ tone: String) -> Color {
    if tone == "alert" { return hexColor(0xd9414a) }
    if tone == "warn" { return hexColor(0xe07b1f) }
    return hexColor(0x2f9e44)
}

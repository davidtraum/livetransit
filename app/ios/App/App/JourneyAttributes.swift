import ActivityKit
import Foundation

/// The journey live as a Live Activity (Lock Screen, Dynamic Island). Built into the app and into the widget
/// extension LiveJourney, which draws it. What it shows comes from shared/live.ts (`activityState`): the words
/// in the device's language, the times on its clock, in seconds since 1970. The server sends the same as an
/// ActivityKit push (worker/src/fcm.ts, `ACTIVITY_TYPE`): the names here and there must stay the same.
@available(iOS 16.1, *)
struct JourneyAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        /// ok, warn, alert or done
        var tone: String
        /// where it goes and when it gets there
        var head: String
        /// what to do next
        var title: String
        /// line, time, track
        var text: String
        /// the vehicle that matters now, and its kind (for its color)
        var line: String?
        var mode: String?
        /// what the countdown counts to
        var timer: Double?
        /// the whole journey, for the progress bar
        var start: Double
        var end: Double
        /// when it was worked out
        var at: Double
    }

    /// the journey (key of the connection)
    var key: String
}

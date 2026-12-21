import SwiftUI
import WidgetKit

/// The widget extension of the app: only the journey live as a Live Activity (JourneyLiveActivity).
@main
struct LiveJourneyBundle: WidgetBundle {
    var body: some Widget {
        JourneyLiveActivity()
    }
}

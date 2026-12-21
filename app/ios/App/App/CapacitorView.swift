import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        MainViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// The app's own plugins, which live in the app rather than in a package.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        // the journey live as a Live Activity (LiveJourneyPlugin.swift, app/src/lib/liveJourney.ts)
        bridge?.registerPluginInstance(LiveJourneyPlugin())
    }
}

import Capacitor
import Foundation

/// The live notification for the app (app/src/lib/liveJourney.ts): on iOS a Live Activity, see LiveActivities.
/// Registered in MainViewController (CapacitorView.swift).
@objc(LiveJourneyPlugin)
public class LiveJourneyPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LiveJourneyPlugin"
    public let jsName = "LiveJourney"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "show", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "end", returnType: CAPPluginReturnPromise)
    ]

    override public func load() {
        LiveActivities.shared.listen(
            token: { [weak self] key, token in
                self?.notifyListeners("token", data: ["key": key, "token": token], retainUntilConsumed: true)
            },
            startToken: { [weak self] token in
                self?.notifyListeners("startToken", data: ["token": token], retainUntilConsumed: true)
            }
        )
    }

    @objc func configure(_ call: CAPPluginCall) {
        LiveActivities.shared.configure(api: call.getString("api"), device: call.getString("device"))
        call.resolve()
    }

    @objc func status(_ call: CAPPluginCall) {
        call.resolve(LiveActivities.shared.status())
    }

    @objc func show(_ call: CAPPluginCall) {
        guard let card = call.getObject("card") else {
            call.reject("no card")
            return
        }
        guard #available(iOS 16.2, *) else {
            call.resolve()
            return
        }
        let plain = card as [String: Any]
        Task {
            await LiveActivities.shared.show(plain)
            call.resolve()
        }
    }

    @objc func end(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *) else {
            call.resolve()
            return
        }
        let key = call.getString("key")
        Task {
            await LiveActivities.shared.end(key: key)
            call.resolve()
        }
    }
}

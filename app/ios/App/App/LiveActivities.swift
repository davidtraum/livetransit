import ActivityKit
import Foundation
import UIKit

/// The journey live as a Live Activity. While the app runs, it starts and updates it (LiveJourneyPlugin, with the
/// card from shared/live.ts); while it does not, the server does by push (worker/src/fcm.ts): it starts one with the
/// token from `pushToStartTokenUpdates` (iOS 17.2 and later) and updates it through the Live Activity's own token.
/// Both tokens go to the app (for its sync with the server) and, so that a Live Activity started while the app is
/// not running gets its updates, straight to the server (POST /api/watch/live). One journey at a time; a Live
/// Activity the user swiped away does not come back for that journey.
final class LiveActivities {
    static let shared = LiveActivities()

    private let lock = NSLock()
    private var onToken: ((String, String) -> Void)?
    private var onStartToken: ((String) -> Void)?
    private var startToken: String?
    private var current: (key: String, token: String)?
    private var watched = Set<String>()
    /// Live Activities this app ended itself (not swiped away)
    private var endedHere = Set<String>()
    private var observing = false

    private let defaults = UserDefaults.standard
    private static let apiKey = "livetransit.live.api"
    private static let deviceKey = "livetransit.live.device"
    private static let dismissedKey = "livetransit.live.dismissed"

    private func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    /// Where the server is and who this device is (from the app, kept for when it is not running).
    func configure(api: String?, device: String?) {
        if let api, !api.isEmpty { defaults.set(api, forKey: Self.apiKey) }
        if let device, !device.isEmpty { defaults.set(device, forKey: Self.deviceKey) }
    }

    /// The app's listeners; tokens known already come right away.
    func listen(token: @escaping (String, String) -> Void, startToken: @escaping (String) -> Void) {
        let (known, start) = locked { () -> ((key: String, token: String)?, String?) in
            onToken = token
            onStartToken = startToken
            return (current, self.startToken)
        }
        if let known { token(known.key, known.token) }
        if let start { startToken(start) }
    }

    func status() -> [String: Any] {
        guard #available(iOS 16.2, *) else {
            return ["supported": false, "enabled": false, "start": NSNull(), "activity": NSNull()]
        }
        let (start, activity) = locked { () -> (String?, (key: String, token: String)?) in (startToken, current) }
        let known: Any = activity.map { ["key": $0.key, "token": $0.token] as Any } ?? NSNull()
        return [
            "supported": true,
            "enabled": ActivityAuthorizationInfo().areActivitiesEnabled,
            "start": start.map { $0 as Any } ?? NSNull(),
            "activity": known
        ]
    }

    /// At launch (AppDelegate), also when iOS starts the app in the background for a Live Activity started by push.
    func observe() {
        guard #available(iOS 16.2, *) else { return }
        let first = locked { () -> Bool in
            defer { observing = true }
            return !observing
        }
        guard first else { return }
        Task {
            for activity in Activity<JourneyAttributes>.activities { watch(activity) }
            for await activity in Activity<JourneyAttributes>.activityUpdates { watch(activity) }
        }
        if #available(iOS 17.2, *) {
            Task {
                for await data in Activity<JourneyAttributes>.pushToStartTokenUpdates {
                    let token = Self.hex(data)
                    let listener = locked { () -> ((String) -> Void)? in
                        startToken = token
                        return onStartToken
                    }
                    listener?(token)
                }
            }
        }
    }

    @available(iOS 16.2, *)
    private func watch(_ activity: Activity<JourneyAttributes>) {
        let isNew = locked { watched.insert(activity.id).inserted }
        guard isNew else { return }
        let key = activity.attributes.key
        Task {
            for await data in activity.pushTokenUpdates {
                let token = Self.hex(data)
                let listener = locked { () -> ((String, String) -> Void)? in
                    current = (key, token)
                    return onToken
                }
                listener?(key, token)
                post(key: key, token: token)
            }
        }
        Task {
            for await state in activity.activityStateUpdates where state == .dismissed || state == .ended {
                // gone without the app or the journey's end: the user swiped it away
                let byApp = locked { endedHere.contains(activity.id) }
                if !byApp && activity.content.state.tone != "done" { defaults.set(key, forKey: Self.dismissedKey) }
                locked { () -> Void in
                    if current?.key == key { current = nil }
                }
                break
            }
        }
    }

    /// Shows the card (from the app) or brings it up to date; another journey's Live Activity ends.
    @available(iOS 16.2, *)
    func show(_ card: [String: Any]) async {
        guard let key = card["key"] as? String, let state = Self.state(card) else { return }
        guard defaults.string(forKey: Self.dismissedKey) != key else { return }
        let until = (card["until"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue) }
        let content = ActivityContent(state: state, staleDate: until)
        for activity in Activity<JourneyAttributes>.activities where activity.attributes.key != key {
            locked { _ = endedHere.insert(activity.id) }
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        if let activity = Activity<JourneyAttributes>.activities.first(where: { $0.attributes.key == key }) {
            if state.tone == "done" {
                locked { _ = endedHere.insert(activity.id) }
                await activity.end(content, dismissalPolicy: .after(until ?? Date()))
            } else {
                await activity.update(content)
            }
            return
        }
        guard state.tone != "done", ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        do {
            let activity = try Activity<JourneyAttributes>.request(attributes: JourneyAttributes(key: key), content: content, pushType: .token)
            watch(activity)
        } catch {
            print("live activity", error)
        }
    }

    /// Ends the Live Activity of journey `key`, or all of them.
    @available(iOS 16.2, *)
    func end(key: String?) async {
        for activity in Activity<JourneyAttributes>.activities where key == nil || activity.attributes.key == key {
            locked { _ = endedHere.insert(activity.id) }
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        locked { () -> Void in
            if key == nil || current?.key == key { current = nil }
        }
    }

    /// The card's words and times as the Live Activity keeps them; nil if they do not fit.
    @available(iOS 16.1, *)
    private static func state(_ card: [String: Any]) -> JourneyAttributes.ContentState? {
        guard JSONSerialization.isValidJSONObject(card), let data = try? JSONSerialization.data(withJSONObject: card) else { return nil }
        return try? JSONDecoder().decode(JourneyAttributes.ContentState.self, from: data)
    }

    /// Hands the server the token of a Live Activity, with a little time in the background to do it.
    private func post(key: String, token: String) {
        guard let api = defaults.string(forKey: Self.apiKey), let url = URL(string: api), let device = defaults.string(forKey: Self.deviceKey) else { return }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["device": device, "key": key, "token": token])
        DispatchQueue.main.async {
            var background: UIBackgroundTaskIdentifier = .invalid
            background = UIApplication.shared.beginBackgroundTask(withName: "live activity token") {
                UIApplication.shared.endBackgroundTask(background)
                background = .invalid
            }
            URLSession.shared.dataTask(with: request) { _, _, _ in
                DispatchQueue.main.async {
                    guard background != .invalid else { return }
                    UIApplication.shared.endBackgroundTask(background)
                    background = .invalid
                }
            }.resume()
        }
    }

    private static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}

package com.traummedia.livetransit;

import android.util.Log;
import androidx.annotation.NonNull;
import com.google.firebase.messaging.RemoteMessage;
import io.capawesome.capacitorjs.plugins.firebase.messaging.MessagingService;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Firebase Cloud Messaging for the app (in place of the messaging plugin's own service, see
 * AndroidManifest.xml): the live notification's data messages from the server (worker/src/fcm.ts)
 * are drawn here, also while the app is closed; everything else goes to the plugin as before.
 */
public class JourneyMessagingService extends MessagingService {

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        String live = data.get("live");
        if (live != null) {
            try {
                LiveNotification.show(this, new JSONObject(live));
            } catch (JSONException e) {
                Log.w("JourneyMessaging", "live card", e);
            }
            return;
        }
        String end = data.get("liveEnd");
        if (end != null) {
            LiveNotification.end(this, end);
            return;
        }
        super.onMessageReceived(message);
    }
}

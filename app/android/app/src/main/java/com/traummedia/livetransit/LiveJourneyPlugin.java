package com.traummedia.livetransit;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/**
 * The live notification for the app (app/src/lib/liveJourney.ts): the app hands over the card
 * while it runs, the server sends it as a data message while it does not (JourneyMessagingService).
 */
@CapacitorPlugin(name = "LiveJourney")
public class LiveJourneyPlugin extends Plugin {

    /** Only iOS sends anything to the server itself. */
    @PluginMethod
    public void configure(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject();
        result.put("supported", true);
        result.put("enabled", LiveNotification.enabled(getContext()));
        result.put("start", JSONObject.NULL);
        result.put("activity", JSONObject.NULL);
        call.resolve(result);
    }

    @PluginMethod
    public void show(PluginCall call) {
        JSObject card = call.getObject("card");
        if (card == null) {
            call.reject("no card");
            return;
        }
        JSObject channel = call.getObject("channel", new JSObject());
        LiveNotification.ensureChannel(getContext(), channel.getString("name"), channel.getString("description"));
        LiveNotification.show(getContext(), card);
        call.resolve();
    }

    @PluginMethod
    public void end(PluginCall call) {
        LiveNotification.end(getContext(), call.getString("key"));
        call.resolve();
    }
}

package com.traummedia.livetransit;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // the journey live in a notification that stays (LiveJourneyPlugin, app/src/lib/liveJourney.ts)
        registerPlugin(LiveJourneyPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // until the page is drawn: no white flash in the system's dark mode (values-night/colors.xml); no bridge without a webview
        if (getBridge() != null) {
            getBridge().getWebView().setBackgroundColor(ContextCompat.getColor(this, R.color.app_background));
        }
    }
}

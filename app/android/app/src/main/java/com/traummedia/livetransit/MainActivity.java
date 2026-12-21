package com.traummedia.livetransit;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // the journey live in a notification that stays (LiveJourneyPlugin, app/src/lib/liveJourney.ts)
        registerPlugin(LiveJourneyPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}

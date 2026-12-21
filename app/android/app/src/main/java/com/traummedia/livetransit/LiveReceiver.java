package com.traummedia.livetransit;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The live notification's own events: swiped away, and the alarm that moves its progress bar on (LiveNotification). */
public class LiveReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (LiveNotification.ACTION_DISMISSED.equals(action)) LiveNotification.dismissed(context);
        else if (LiveNotification.ACTION_TICK.equals(action)) LiveNotification.tick(context);
    }
}

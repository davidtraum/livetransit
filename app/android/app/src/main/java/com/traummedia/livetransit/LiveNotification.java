package com.traummedia.livetransit;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The journey live in an ongoing notification (a "Live Update" from Android 16 on):
 * draws the card that the app (LiveJourneyPlugin) or the server (a data message,
 * JourneyMessagingService) hands over. The card already holds the words in the
 * device's language and its times on the device's clock (shared/live.ts): this
 * only draws it, counts down to its moment and moves the progress bar along
 * (an alarm every minute while the screen is on). One card at a time; a newer one
 * replaces it. Swiped away by the user, the journey stays away until another one comes.
 */
final class LiveNotification {

    /** Channel "live" (created by the app, see useNotifications.ts): quiet, it changes all the time. */
    static final String CHANNEL = "live";
    static final String ACTION_TICK = "com.traummedia.livetransit.LIVE_TICK";
    static final String ACTION_DISMISSED = "com.traummedia.livetransit.LIVE_DISMISSED";
    /** Where a tap leads: the journey (useLiveJourney.ts). */
    static final String OPEN_URL = "bahnpilot://journey";

    private static final String TAG = "live";
    private static final int ID = 4711;
    private static final String PREFS = "livetransit.live";
    private static final String KEY_CARD = "card";
    private static final String KEY_DISMISSED = "dismissed";
    /** The progress bar moves on this often (when the device is awake anyway). */
    private static final long TICK_MS = 60_000;

    /** As the app's MODE_STYLE (app/src/lib/theme.ts); tests/native.test.ts checks they stay the same. */
    private static final Map<String, Integer> MODE_COLORS = new HashMap<>();

    static {
        MODE_COLORS.put("longdistance", Color.parseColor("#d9414a"));
        MODE_COLORS.put("regional", Color.parseColor("#3a8fd0"));
        MODE_COLORS.put("suburban", Color.parseColor("#2f9e44"));
        MODE_COLORS.put("subway", Color.parseColor("#2f5fb0"));
        MODE_COLORS.put("monorail", Color.parseColor("#1a9688"));
        MODE_COLORS.put("tram", Color.parseColor("#e07b1f"));
        MODE_COLORS.put("bus", Color.parseColor("#8a63c7"));
        MODE_COLORS.put("coach", Color.parseColor("#e3b12b"));
        MODE_COLORS.put("other", Color.parseColor("#6b7480"));
    }

    private static final int GREEN = Color.parseColor("#2f9e44");
    private static final int ORANGE = Color.parseColor("#e07b1f");
    private static final int RED = Color.parseColor("#d9414a");
    /** walks and waits on the progress bar */
    private static final int GREY = Color.parseColor("#979ea5");

    private LiveNotification() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @Nullable
    private static JSONObject stored(Context c) {
        String raw = prefs(c).getString(KEY_CARD, null);
        if (raw == null) return null;
        try {
            return new JSONObject(raw);
        } catch (JSONException e) {
            return null;
        }
    }

    /** Whether notifications of the channel can show (allowed, and the channel not switched off). */
    static boolean enabled(Context c) {
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (!nm.areNotificationsEnabled()) return false;
        android.app.NotificationChannel channel = nm.getNotificationChannel(CHANNEL);
        return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    /** Creates the channel if the app has not yet (names in the app's language). */
    static void ensureChannel(Context c, @Nullable String name, @Nullable String description) {
        if (name == null || name.isEmpty()) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        android.app.NotificationChannel channel = new android.app.NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_LOW);
        if (description != null) channel.setDescription(description);
        channel.setShowBadge(false);
        nm.createNotificationChannel(channel);
    }

    /** Shows the card, unless an older one, or its journey was swiped away. */
    static synchronized void show(Context c, JSONObject card) {
        String key = card.optString("key", "");
        if (key.isEmpty() || key.equals(prefs(c).getString(KEY_DISMISSED, null))) return;
        JSONObject current = stored(c);
        if (current != null && key.equals(current.optString("key")) && current.optDouble("at", 0) > card.optDouble("at", 0)) return;
        prefs(c).edit().putString(KEY_CARD, card.toString()).apply();
        render(c, card);
    }

    /** Puts away the card of journey `key` (any card without a key). */
    static synchronized void end(Context c, @Nullable String key) {
        JSONObject current = stored(c);
        if (key != null && current != null && !key.equals(current.optString("key"))) return;
        prefs(c).edit().remove(KEY_CARD).apply();
        NotificationManagerCompat.from(c).cancel(TAG, ID);
        alarms(c).cancel(broadcast(c, ACTION_TICK));
    }

    /** The alarm: the progress bar moves on, or the card goes once its time is up. */
    static synchronized void tick(Context c) {
        JSONObject card = stored(c);
        if (card != null) render(c, card);
    }

    /** Swiped away: this journey stays away. */
    static synchronized void dismissed(Context c) {
        JSONObject card = stored(c);
        SharedPreferences.Editor edit = prefs(c).edit().remove(KEY_CARD);
        if (card != null) edit.putString(KEY_DISMISSED, card.optString("key"));
        edit.apply();
        alarms(c).cancel(broadcast(c, ACTION_TICK));
    }

    private static void render(Context c, JSONObject card) {
        long now = System.currentTimeMillis();
        long until = seconds(card, "until");
        if (now >= until) {
            end(c, null);
            return;
        }
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (nm.getNotificationChannel(CHANNEL) == null) return;

        String tone = card.optString("tone", "ok");
        long start = seconds(card, "start");
        long timer = card.isNull("timer") ? 0 : seconds(card, "timer");
        String line = card.isNull("line") ? null : card.optString("line", null);

        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setColor("alert".equals(tone) ? RED : "warn".equals(tone) ? ORANGE : GREEN)
            .setContentTitle(card.optString("title"))
            .setContentText(card.optString("text"))
            .setSubText(card.optString("head"))
            .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(open(c))
            .setDeleteIntent(broadcast(c, ACTION_DISMISSED))
            .setRequestPromotedOngoing(true);

        // counting down to the moment the title is about (also in the status bar chip); without one, the line there
        if (timer > now) {
            b.setWhen(timer).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true);
        } else {
            b.setShowWhen(false);
            if (line != null && !line.isEmpty()) b.setShortCriticalText(line);
        }

        // the journey in stretches: rides in the color of their vehicle, walks and waits grey, the changes as points
        JSONArray parts = card.optJSONArray("parts");
        JSONArray marks = card.optJSONArray("marks");
        int total = 0;
        if (Build.VERSION.SDK_INT >= 36 && parts != null && parts.length() > 0) {
            NotificationCompat.ProgressStyle style = new NotificationCompat.ProgressStyle();
            for (int i = 0; i < parts.length(); i++) {
                JSONObject part = parts.optJSONObject(i);
                if (part == null) continue;
                int length = Math.max(1, part.optInt("length", 1));
                total += length;
                Integer color = "ride".equals(part.optString("kind")) ? MODE_COLORS.get(part.optString("mode")) : null;
                style.addProgressSegment(new NotificationCompat.ProgressStyle.Segment(length).setColor(color != null ? color : GREY));
            }
            if (marks != null) {
                for (int i = 0; i < marks.length(); i++) {
                    int at = marks.optInt(i, 0);
                    if (at <= 0 || at >= total) continue;
                    NotificationCompat.ProgressStyle.Point point = new NotificationCompat.ProgressStyle.Point(at);
                    if ("alert".equals(tone)) point.setColor(RED);
                    style.addProgressPoint(point);
                }
            }
            style.setProgress(clamp((int) ((now - start) / 1000), 0, total));
            b.setStyle(style);
        } else {
            long end = seconds(card, "end");
            int max = (int) Math.max(1, (end - start) / 1000);
            b.setStyle(new NotificationCompat.BigTextStyle().bigText(card.optString("text")));
            b.setProgress(max, clamp((int) ((now - start) / 1000), 0, max), false);
        }

        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        try {
            nm.notify(TAG, ID, b.build());
        } catch (SecurityException e) {
            Log.w("LiveNotification", "not allowed", e);
            return;
        }
        // the next step of the progress bar; RTC wakes no device, it comes when the screen is on anyway
        alarms(c).set(AlarmManager.RTC, Math.min(now + TICK_MS, until), broadcast(c, ACTION_TICK));
    }

    private static long seconds(JSONObject card, String key) {
        return (long) (card.optDouble(key, 0) * 1000);
    }

    private static int clamp(int v, int min, int max) {
        return Math.max(min, Math.min(max, v));
    }

    private static AlarmManager alarms(Context c) {
        return (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
    }

    private static PendingIntent open(Context c) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(OPEN_URL), c, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, 1, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent broadcast(Context c, String action) {
        Intent intent = new Intent(c, LiveReceiver.class).setAction(action);
        return PendingIntent.getBroadcast(c, action.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}

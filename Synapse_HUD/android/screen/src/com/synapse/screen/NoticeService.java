package com.synapse.screen;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.regex.Pattern;

/** Items sent to phone (issue 335): while this app is paired over Tailscale it asks the PC, at its tailnet address,
 *  for the attention items that waited too long (GET /phone/notices, held open by the PC up to its wait_s), raises
 *  each as one Android notification (its title, and who sent it and how urgent it is: never the body, which the PC
 *  never sends), tells the PC it has (POST /phone/taken), and asks again; after a failed ask it waits the PC's
 *  retry_s. Tapping a notification opens the screen's Attention view in ScreenActivity. An item is raised once: the
 *  ids raised are kept, so one given again is not raised twice.
 *
 *  Started by the PC from adb's shell only (it needs DUMP, which an app gets only from someone with adb):
 *  am start-foreground-service -n com.synapse.screen/.NoticeService --es action pair --es base 'http://ADDR:PORT/'
 *  --es s SERIAL --es t TOKEN; --es action unpair forgets the pairing and clears what it raised. This app starts it
 *  itself (action run) when ScreenActivity opens and after the phone starts (BootReceiver). */
public class NoticeService extends Service {
    static final String RUN = "run";
    private static final String ATTENTION = "attention", LISTENING = "listening", SHOWN = "shown";
    private static final int ONGOING = 2, KEEP_SHOWN = 200, CONNECT_MS = 15000, FIRST_WAIT_S = 50, FIRST_RETRY_S = 30;
    private static final Pattern ITEM = Pattern.compile("[0-9a-f]{16}");
    private volatile int generation = 0;
    private String listening = null, channel = null;

    @Override
    public IBinder onBind(Intent i) {
        return null;
    }

    @Override
    public int onStartCommand(Intent i, int flags, int startId) {
        foreground();
        String action = i == null ? RUN : i.getStringExtra("action");
        if ("pair".equals(action)) {
            Paired.save(this, i.getStringExtra("base"), i.getStringExtra("s"), i.getStringExtra("t"));
        } else if ("unpair".equals(action)) {
            Paired.clear(this);
            getSystemService(NotificationManager.class).cancelAll();
            getSharedPreferences(SHOWN, MODE_PRIVATE).edit().clear().commit();
        }
        final int mine = ++generation;  // A loop from before this start stops at its next turn.
        if (!Paired.on(this)) {
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                loop(mine);
            }
        }, "synapse-notices").start();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        generation++;
        super.onDestroy();
    }

    private void foreground() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(LISTENING, "Synapse Screen",
                NotificationManager.IMPORTANCE_MIN));
        Notification n = new Notification.Builder(this, LISTENING).setSmallIcon(android.R.drawable.ic_popup_reminder)
                .setContentTitle(listening == null ? "Synapse Screen" : listening).setOngoing(true).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(ONGOING, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(ONGOING, n);
    }

    private void loop(int mine) {
        int waitS = FIRST_WAIT_S, retryS = FIRST_RETRY_S;
        PowerManager.WakeLock lock = getSystemService(PowerManager.class)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "synapse:notices");
        while (mine == generation && Paired.on(this)) {
            String url = Paired.url(this, "phone/notices", "");
            try {
                JSONObject reply = new JSONObject(http(url, null, (waitS + 20) * 1000));
                lock.acquire(30000);  // Raise and say so before the phone sleeps again.
                try {
                    waitS = clamp(reply.optInt("wait_s", waitS), 1, 300);
                    retryS = clamp(reply.optInt("retry_s", retryS), 1, 3600);
                    words(reply.optJSONObject("words"));
                    List<String> taken = raise(reply.optJSONArray("notices"));
                    if (!taken.isEmpty() && mine == generation) {
                        http(Paired.url(this, "phone/taken", "").split("\\?", 2)[0],
                                Paired.body(this, ",\"ids\":" + new JSONArray(taken).toString()), CONNECT_MS);
                    }
                } finally {
                    if (lock.isHeld()) lock.release();
                }
            } catch (Exception e) {  // The PC or the tailnet away, or a refusal: ask again later.
                try {
                    Thread.sleep(retryS * 1000L);
                } catch (InterruptedException stop) {
                    return;
                }
            }
        }
    }

    private static int clamp(int v, int lo, int hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private void words(JSONObject w) {
        if (w == null) return;
        String c = w.optString("channel", ""), l = w.optString("listening", "");
        if (!c.isEmpty() && c.length() <= 80) channel = c;
        if (!l.isEmpty() && !l.equals(listening) && l.length() <= 300) {
            listening = l;
            foreground();
        }
    }

    /** Raise each notice not raised before; the ids of every well-formed notice (raised now or before). */
    private List<String> raise(JSONArray notices) throws Exception {
        List<String> taken = new ArrayList<String>();
        if (notices == null) return taken;
        SharedPreferences kept = getSharedPreferences(SHOWN, MODE_PRIVATE);
        LinkedHashSet<String> shown = new LinkedHashSet<String>(
                Arrays.asList(kept.getString(SHOWN, "").split(",")));
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(ATTENTION, channel == null ? "Attention" : channel,
                NotificationManager.IMPORTANCE_HIGH));
        for (int n = 0; n < notices.length() && n < 50; n++) {
            JSONObject o = notices.getJSONObject(n);
            String id = o.optString("id", "");
            if (!ITEM.matcher(id).matches()) continue;
            if (!shown.contains(id)) {
                Intent open = new Intent(this, ScreenActivity.class).setAction(ScreenActivity.ATTENTION)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                PendingIntent tap = PendingIntent.getActivity(this, 0, open,
                        PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
                Notification note = new Notification.Builder(this, ATTENTION)
                        .setSmallIcon(android.R.drawable.ic_popup_reminder)
                        .setContentTitle(cut(o.optString("title", ""), 200))
                        .setContentText(cut(o.optString("text", ""), 300))
                        .setContentIntent(tap).setAutoCancel(true).setOnlyAlertOnce(true)
                        .setCategory(Notification.CATEGORY_REMINDER).build();
                nm.notify(id, 1, note);
                shown.add(id);
            }
            taken.add(id);
        }
        List<String> keep = new ArrayList<String>(shown);
        keep.remove("");
        if (keep.size() > KEEP_SHOWN) keep = keep.subList(keep.size() - KEEP_SHOWN, keep.size());
        kept.edit().putString(SHOWN, android.text.TextUtils.join(",", keep)).commit();
        return taken;
    }

    private static String cut(String s, int n) {
        return s.length() > n ? s.substring(0, n) : s;
    }

    /** GET url (body null) or POST body as JSON to url; the reply's text. Only the paired tailnet address is asked. */
    private String http(String url, String body, int readMs) throws Exception {
        if (Allowed.url(url, Paired.host(this)) == null) throw new IllegalStateException("not this PC's");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(CONNECT_MS);
            c.setReadTimeout(readMs);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            if (body != null) {
                byte[] out = body.getBytes(StandardCharsets.UTF_8);
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                c.setFixedLengthStreamingMode(out.length);
                OutputStream os = c.getOutputStream();
                os.write(out);
                os.close();
            }
            if (c.getResponseCode() != 200) throw new IllegalStateException("refused " + c.getResponseCode());
            InputStream in = c.getInputStream();
            ByteArrayOutputStream got = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            for (int r; (r = in.read(buf)) > 0; ) {
                got.write(buf, 0, r);
                if (got.size() > 1 << 20) throw new IllegalStateException("too large");
            }
            return new String(got.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            c.disconnect();
        }
    }

    /** Start the service when this app is paired (ScreenActivity, BootReceiver). */
    static void start(Context c) {
        if (Paired.on(c)) c.startForegroundService(new Intent(c, NoticeService.class).putExtra("action", RUN));
    }
}

package com.synapse.screen;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.IBinder;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

/** Overlay panels drawn over whatever the screen is showing, each a page from this PC.
 *
 *  Show or move: am start-foreground-service -n com.synapse.screen/.OverlayService --es action show --es id camera
 *      --es url 'http://localhost:PORT/...' --es corner bottom_right --ei w 480 --ei h 300
 *  Remove one:   the same with --es action stop --es id camera (and no url); with no id, every panel goes.
 *
 *  Only a caller holding DUMP (adb's shell) may start it (AndroidManifest.xml). A panel is an application overlay that
 *  is not focusable and not touch-modal, so the remote and the app underneath keep their focus and keys, and touches
 *  outside it pass through. It takes touches inside it, which keeps it fully opaque: Android 12 and later draw a window
 *  that passes touches through at 80% at most. Its page closes it through the PC (the page's x, on a touch screen), so
 *  a page is given no bridge into the app. A show at the panel's place and size draws a new window and then removes
 *  the one it replaces; a show that moves or resizes it changes its one window in place (loading the URL only if it
 *  changed), so the old and new places never show together. Without the overlay permission (taken away since the PC
 *  gave it) the window manager refuses the window, nothing is drawn and nothing fails; the PC reads the permission
 *  before and after it draws. Settings.canDrawOverlays is not asked, since on Android 8.0 it can stay false after the
 *  permission is given again while the app runs. w and h are in dp, kept to the screen; corner is top_left, top_right,
 *  bottom_left or bottom_right (anything else: bottom_right). A URL that is not this PC's, or a panel id that is not 1
 *  to 32 of a-z, 0-9 and -, is refused and nothing changes. A screensaver covers the panels; they show again when the
 *  screen wakes. With no panel left the service stops. */
public class OverlayService extends Service {
    private static final Pattern ID = Pattern.compile("[a-z0-9-]{1,32}");
    private static final int MARGIN_DP = 24, MIN_DP = 80;
    private final Map<String, WebView> panels = new HashMap<String, WebView>();
    private final Map<String, String> urls = new HashMap<String, String>();  // id -> the URL its panel was given
    private WindowManager wm;

    @Override
    public IBinder onBind(Intent i) {
        return null;
    }

    @Override
    public int onStartCommand(Intent i, int flags, int startId) {
        foreground();  // Within the 5 s Android allows after start-foreground-service, whatever the intent says.
        String action = i == null ? "stop" : i.getStringExtra("action");
        String id = i == null ? null : i.getStringExtra("id");
        if ("show".equals(action) && id != null && ID.matcher(id).matches()) {
            String url = Allowed.url(i.getStringExtra("url"));
            if (url != null) show(id, url, i.getStringExtra("corner"), i.getIntExtra("w", 480), i.getIntExtra("h", 300));
        } else if ("stop".equals(action)) {
            if (id == null) {
                for (String each : panels.keySet().toArray(new String[0])) remove(each);
            } else {
                remove(id);
            }
        }
        if (panels.isEmpty()) stopSelf();
        return START_NOT_STICKY;
    }

    private void foreground() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("overlay", "Synapse overlay",
                NotificationManager.IMPORTANCE_MIN));
        Notification n = new Notification.Builder(this, "overlay").setSmallIcon(android.R.drawable.ic_menu_view)
                .setContentTitle("Synapse overlay").build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(1, n);
    }

    private WindowManager.LayoutParams layout(String corner, int wDp, int hDp) {
        DisplayMetrics m = getResources().getDisplayMetrics();
        float dp = m.density;
        int margin = Math.round(MARGIN_DP * dp), least = Math.round(MIN_DP * dp);
        int w = Math.max(least, Math.min(Math.round(wDp * dp), m.widthPixels - 2 * margin));
        int h = Math.max(least, Math.min(Math.round(hDp * dp), m.heightPixels - 2 * margin));
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(w, h,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.OPAQUE);
        lp.alpha = 1f;
        lp.gravity = "top_left".equals(corner) ? Gravity.TOP | Gravity.START
                : "top_right".equals(corner) ? Gravity.TOP | Gravity.END
                : "bottom_left".equals(corner) ? Gravity.BOTTOM | Gravity.START
                : Gravity.BOTTOM | Gravity.END;
        lp.x = margin;
        lp.y = margin;
        return lp;
    }

    private void show(String id, String url, String corner, int wDp, int hDp) {
        // No Settings.canDrawOverlays check: on Android 8.0 it can stay false after the permission is given again
        // while the app runs (TASK-0009 #69). The window manager checks the permission itself at addView.
        if (wm == null) wm = getSystemService(WindowManager.class);
        WindowManager.LayoutParams lp = layout(corner, wDp, hDp);
        WebView old = panels.get(id);
        if (old != null && moved((WindowManager.LayoutParams) old.getLayoutParams(), lp)) {
            try {  // A move or resize changes the one window, so the old and new places never show together (#70).
                wm.updateViewLayout(old, lp);
                if (!url.equals(urls.get(id))) old.loadUrl(url);
                urls.put(id, url);
                return;
            } catch (RuntimeException e) {  // No longer attached (#144): drawn anew below, where the PC put it,
                remove(id);  // rather than kept where it was while the PC counts it as moved.
            }
        }
        WebView web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        web.setFocusable(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return Allowed.url(r.getUrl().toString()) == null;  // This PC's pages only.
            }
        });
        try {
            wm.addView(web, lp);
        } catch (RuntimeException e) {  // Refused by the window manager (no overlay permission): not drawn.
            web.destroy();
            return;
        }
        web.loadUrl(url);
        remove(id);  // The window it replaces at the same place and size, if any, once the new one is up.
        panels.put(id, web);
        urls.put(id, url);
    }

    private static boolean moved(WindowManager.LayoutParams was, WindowManager.LayoutParams now) {
        return was == null || was.gravity != now.gravity || was.width != now.width || was.height != now.height;
    }

    private void remove(String id) {
        urls.remove(id);
        WebView web = panels.remove(id);
        if (web != null) {
            try {
                wm.removeView(web);
            } catch (RuntimeException e) {  // Already gone from the window manager: nothing left to take down.
            }
            web.destroy();
        }
    }

    @Override
    public void onDestroy() {
        for (String each : panels.keySet().toArray(new String[0])) remove(each);
        super.onDestroy();
    }
}

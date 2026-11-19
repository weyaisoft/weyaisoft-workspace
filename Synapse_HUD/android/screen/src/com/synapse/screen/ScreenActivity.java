package com.synapse.screen;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** One page from the screens service, with no tabs or address bar, in a single task.
 *  Start: am start -n com.synapse.screen/.ScreenActivity -d 'http://localhost:PORT/screen?s=SERIAL&t=TOKEN'
 *  [--ez full true|false]. Full screen (TASK-0064) hides the status and navigation bars (immersive, so a swipe shows
 *  them for a moment); false shows them. What it was last told is kept, so opening it from its icon or after a restart
 *  is the same; never told, it is full screen (a TV, which has no bars to show). Only a start the PC has just sent sets
 *  it: Android rebuilds the activity after its process ended, and starts it from Recents, with the intent that first
 *  made the task, whose full extra the PC may have changed since (onNewIntent's setIntent does not change that one).
 *  A URL that is not this PC's is refused: the page stays as it was (or blank on a first start). Links to anything
 *  else are not followed. When the tunnel or the service is away, the page is tried again every 3 s. The screen sleeps
 *  as its own settings say, as it would for any app: the page does not keep it on.
 *  Away from home (issue 335): once the PC has paired this app (NoticeService), the tailnet address it was paired with
 *  loads too, and the ATTENTION action (a notification's tap) opens the screen's page there on its Attention view.
 *  Opening this window starts NoticeService when the app is paired. */
public class ScreenActivity extends Activity {
    /** Opens the paired screen's Attention view over Tailscale (issue 335): an item sent to phone's notification. */
    static final String ATTENTION = "com.synapse.screen.ATTENTION";
    private static final int RETRY_MS = 3000;
    private static final String FULL = "full", KEPT = "screen";
    private boolean full = true;
    private WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        full = getSharedPreferences(KEPT, MODE_PRIVATE).getBoolean(FULL, true);
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return allowed(r.getUrl().toString()) == null;  // This PC's pages only.
            }

            @Override
            public void onReceivedError(final WebView v, WebResourceRequest r, WebResourceError e) {
                final String again = r.isForMainFrame() ? allowed(r.getUrl().toString()) : null;
                if (again != null) {
                    main.removeCallbacksAndMessages(null);
                    main.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            v.loadUrl(again);
                        }
                    }, RETRY_MS);
                }
            }
        });
        setContentView(web);
        web.requestFocus();
        NoticeService.start(this);
        Intent i = getIntent();
        load(i, state == null && i != null && (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0);
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        load(i, true);
    }

    /** Show i's page; told: i is a start just sent, so its full extra (if any) is what the PC says now. */
    private void load(Intent i, boolean told) {
        if (told && i != null && i.hasExtra(FULL)) {
            full = i.getBooleanExtra(FULL, true);
            getSharedPreferences(KEPT, MODE_PRIVATE).edit().putBoolean(FULL, full).apply();
        }
        bars();
        String url = i != null && ATTENTION.equals(i.getAction())
                ? allowed(Paired.url(this, "screen", "&view=attention")) : allowed(i == null ? null : i.getDataString());
        if (url != null) {
            main.removeCallbacksAndMessages(null);
            web.loadUrl(url);
        }
    }

    /** url when it is one of this PC's pages: on localhost, or on the tailnet address this app was paired with. */
    private String allowed(String url) {
        return Allowed.url(url, Paired.host(this));
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) bars();
    }

    /** The bars as the PC last said: hidden (immersive) when full, else shown, the theme's FLAG_FULLSCREEN cleared. */
    private void bars() {
        Window w = getWindow();
        if (full) {
            w.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        } else {
            w.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
    }

    /** Back on the remote reaches the page first: a WebView's page never gets the
     *  Back key, so the app asks its synapseRemote("back") (on the Feed: stop speaking, or let go of a focused control),
     *  and goes back itself only when the page did nothing with it. OK and the DPAD reach the page as its own keys. */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript(BACK, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String used) {
                if ("true".equals(used)) return;
                if (web.canGoBack()) web.goBack();
                else ScreenActivity.super.onBackPressed();
            }
        });
    }

    private static final String BACK = "(function(){try{return !!(window.synapseRemote&&window.synapseRemote('back'));}"
            + "catch(e){return false;}})()";

    @Override
    protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        web.destroy();
        super.onDestroy();
    }
}

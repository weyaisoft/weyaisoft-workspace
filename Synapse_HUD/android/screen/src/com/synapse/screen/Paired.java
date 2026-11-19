package com.synapse.screen;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.regex.Pattern;

/** This app's Tailscale pairing (issue 335), kept in its private storage (allowBackup is off, so it never leaves the
 *  device): the PC's tailnet address, the screen's serial and its device token, as the PC gave them over adb. */
final class Paired {
    private static final String KEPT = "paired", HOST = "host", SERIAL = "serial", TOKEN = "token";
    static final Pattern SERIAL_RULE = Pattern.compile("[A-Za-z0-9._-]{1,64}");
    static final Pattern TOKEN_RULE = Pattern.compile("[0-9a-f]{64}");

    private Paired() {
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(KEPT, Context.MODE_PRIVATE);
    }

    /** Keep a pairing; false (nothing kept) unless base, serial and token are each what they must be. */
    static boolean save(Context c, String base, String serial, String token) {
        String host = Allowed.base(base);
        if (host == null || serial == null || token == null || !SERIAL_RULE.matcher(serial).matches()
                || !TOKEN_RULE.matcher(token).matches()) return false;
        return prefs(c).edit().putString(HOST, host).putString(SERIAL, serial).putString(TOKEN, token).commit();
    }

    static void clear(Context c) {
        prefs(c).edit().clear().commit();
    }

    /** The paired tailnet address, or null. */
    static String host(Context c) {
        String host = prefs(c).getString(HOST, null);
        return host != null && Allowed.inNetworks(host) ? host : null;
    }

    static boolean on(Context c) {
        return host(c) != null && prefs(c).getString(SERIAL, null) != null && prefs(c).getString(TOKEN, null) != null;
    }

    /** base + path + "?s=SERIAL&t=TOKEN" + more, or null when not paired. */
    static String url(Context c, String path, String more) {
        if (!on(c)) return null;
        SharedPreferences p = prefs(c);
        return "http://" + host(c) + ":" + Config.PORT + "/" + path + "?s=" + p.getString(SERIAL, "") + "&t="
                + p.getString(TOKEN, "") + more;
    }

    /** The JSON body naming this screen, with more fields after it ("" for none). */
    static String body(Context c, String more) {
        SharedPreferences p = prefs(c);
        return "{\"s\":\"" + p.getString(SERIAL, "") + "\",\"t\":\"" + p.getString(TOKEN, "") + "\"" + more + "}";
    }
}

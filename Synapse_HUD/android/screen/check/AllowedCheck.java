package com.synapse.screen;

/** Run by scripts/build_screen_app.py on this PC before the app is packed: the pages Synapse Screen may
 *  load are this PC's only, on the hosts the build took from the HUD's data (Config.HOSTS) and on the tailnet address
 *  it was paired with, inside Config.NETWORKS (issue 335). Prints "Allowed: N cases passed" and exits 0, or names each
 *  failure and exits 1. Not part of the app. */
public final class AllowedCheck {
    public static void main(String[] args) {
        String p = Integer.toString(Config.PORT), other = Integer.toString(Config.PORT == 1 ? 2 : Config.PORT - 1);
        String h = Config.HOSTS[0];
        String net = Config.NETWORKS[0];
        long first = dotted(net.substring(0, net.indexOf('/')));
        int bits = Integer.parseInt(net.substring(net.indexOf('/') + 1));
        String paired = text(first + 1), last = text(first + (1L << (32 - bits)) - 1);
        String below = text(first - 1), beyond = text(first + (1L << (32 - bits)));
        String[] yes = {
            "http://" + h + ":" + p + "/",
            "http://" + h + ":" + p + "/screen?s=R3CTA0RS62R&t=" + repeat("a", 64),
            "http://" + h + ":" + p + "/camera/overlay?panel=camera&s=TV0001&t=" + repeat("0", 64),
        };
        String[] no = {
            null, "", "about:blank", "file:///sdcard/x.html", "javascript:alert(1)",
            "https://" + h + ":" + p + "/", "http://" + h + ":" + other + "/screen",
            "http://" + h + "/screen", "http://127.0.0.1:" + p + "/screen", "http://" + h.toUpperCase() + ":" + p + "/",
            "http://" + h + ":" + p + "@evil.example/", "http://user@" + h + ":" + p + "/",
            "http://" + h + ":" + p + ".evil.example/", "http://" + h + ":" + p,
            "http://" + h + ":" + p + "/a b", "http://" + h + ":" + p + "/\\evil", "http://" + h + ":" + p + "/\n",
            "http://" + h + ":" + p + "/café", "http://" + h + ":" + p + "/" + repeat("a", 2100),
            " http://" + h + ":" + p + "/",
            // Not paired: no tailnet address loads.
            "http://" + paired + ":" + p + "/screen",
        };
        // Paired with paired: that address loads, at this port only; no other address in or out of the range does.
        String[] pairedYes = {
            "http://" + paired + ":" + p + "/screen?s=R3CTA0RS62R&t=" + repeat("b", 64) + "&view=attention",
            "http://" + paired + ":" + p + "/phone/notices?s=R3CTA0RS62R&t=" + repeat("b", 64),
            "http://" + h + ":" + p + "/screen",
        };
        String[] pairedNo = {
            "http://" + last + ":" + p + "/screen", "http://" + paired + ":" + other + "/screen",
            "https://" + paired + ":" + p + "/screen", "http://" + paired + ":" + p,
            "http://" + paired + "." + "evil.example:" + p + "/", "http://" + paired + ":" + p + "@evil.example/",
            "http://user@" + paired + ":" + p + "/", "http://0.0.0.0:" + p + "/", "http://192.0.2.5:" + p + "/",
        };
        // What the PC may pair the app with: a plain address inside the range, at this port, and nothing else.
        String[] baseYes = {"http://" + paired + ":" + p + "/", "http://" + last + ":" + p + "/"};
        String[] baseNo = {
            null, "", "http://" + below + ":" + p + "/", "http://" + beyond + ":" + p + "/",
            "http://0.0.0.0:" + p + "/", "http://127.0.0.1:" + p + "/", "http://192.0.2.5:" + p + "/",
            "http://10.0.0.5:" + p + "/", "http://" + h + ":" + p + "/", "http://" + paired + ":" + other + "/",
            "https://" + paired + ":" + p + "/", "http://" + paired + ":" + p, "http://" + paired + ":" + p + "/x",
            "http://0" + paired + ":" + p + "/", "http://" + paired + ".1:" + p + "/",
            "http://user@" + paired + ":" + p + "/", "http://" + paired.replace(".", "%2e") + ":" + p + "/",
        };
        int failed = 0, cases = 0;
        for (String u : yes) { cases++; if (Allowed.url(u) == null) failed += say("refused but should load", u); }
        for (String u : no) { cases++; if (Allowed.url(u) != null) failed += say("loaded but should be refused", u); }
        for (String u : pairedYes) {
            cases++;
            if (Allowed.url(u, paired) == null) failed += say("paired: refused but should load", u);
        }
        for (String u : pairedNo) {
            cases++;
            if (Allowed.url(u, paired) != null) failed += say("paired: loaded but should be refused", u);
        }
        cases++;
        if (Allowed.url("http://192.0.2.5:" + p + "/", "192.0.2.5") != null) {
            failed += say("paired outside the range: loaded but should be refused", "192.0.2.5");
        }
        for (String b : baseYes) {
            cases++;
            if (!paired.equals(Allowed.base(b)) && !last.equals(Allowed.base(b))) failed += say("base refused", b);
        }
        for (String b : baseNo) { cases++; if (Allowed.base(b) != null) failed += say("base taken", b); }
        if (failed > 0) System.exit(1);
        System.out.println("Allowed: " + cases + " cases passed");
    }

    private static int say(String what, String u) {
        System.out.println(what + ": " + u);
        return 1;
    }

    private static long dotted(String s) {
        long out = 0;
        for (String part : s.split("\\.")) out = (out << 8) | Integer.parseInt(part);
        return out;
    }

    private static String text(long ip) {
        return ((ip >> 24) & 255) + "." + ((ip >> 16) & 255) + "." + ((ip >> 8) & 255) + "." + (ip & 255);
    }

    private static String repeat(String s, int n) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < n; i++) b.append(s);
        return b.toString();
    }
}

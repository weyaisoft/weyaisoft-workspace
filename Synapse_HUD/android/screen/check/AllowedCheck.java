package com.synapse.screen;

/** Run by scripts/build_screen_app.py on this PC before the app is packed: the pages Synapse Screen may
 *  load are this PC's only. Prints "Allowed: N cases passed" and exits 0, or names each failure and exits 1. Not
 *  part of the app. */
public final class AllowedCheck {
    public static void main(String[] args) {
        String p = Integer.toString(Config.PORT), other = Integer.toString(Config.PORT == 1 ? 2 : Config.PORT - 1);
        String[] yes = {
            "http://localhost:" + p + "/",
            "http://localhost:" + p + "/screen?s=R3CTA0RS62R&t=" + repeat("a", 64),
            "http://localhost:" + p + "/camera/overlay?panel=camera&s=TV0001&t=" + repeat("0", 64),
        };
        String[] no = {
            null, "", "about:blank", "file:///sdcard/x.html", "javascript:alert(1)",
            "https://localhost:" + p + "/", "http://localhost:" + other + "/screen",
            "http://localhost/screen", "http://127.0.0.1:" + p + "/screen", "http://LOCALHOST:" + p + "/",
            "http://localhost:" + p + "@evil.example/", "http://user@localhost:" + p + "/",
            "http://localhost:" + p + ".evil.example/", "http://localhost:" + p,
            "http://localhost:" + p + "/a b", "http://localhost:" + p + "/\\evil", "http://localhost:" + p + "/\n",
            "http://localhost:" + p + "/café", "http://localhost:" + p + "/" + repeat("a", 2100),
            " http://localhost:" + p + "/",
        };
        int failed = 0;
        for (String u : yes) {
            if (Allowed.url(u) == null) {
                System.out.println("refused but should load: " + u);
                failed++;
            }
        }
        for (String u : no) {
            if (Allowed.url(u) != null) {
                System.out.println("loaded but should be refused: " + u);
                failed++;
            }
        }
        if (failed > 0) System.exit(1);
        System.out.println("Allowed: " + (yes.length + no.length) + " cases passed");
    }

    private static String repeat(String s, int n) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < n; i++) b.append(s);
        return b.toString();
    }
}

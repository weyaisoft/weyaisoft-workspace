package com.synapse.screen;

import java.net.URI;
import java.net.URISyntaxException;

/** The one rule both parts keep: a URL is loaded only when it is http://localhost:PORT/..., PORT being the
 *  service port the app was built for (Config.PORT). Anything else, a user name, another host, port or scheme, a
 *  backslash or a control character, is refused. Plain Java (java.net.URI), so the build checks it on this PC
 *  (android/screen/check/AllowedCheck.java) before it packs the app. */
final class Allowed {
    static final String BASE = "http://localhost:" + Config.PORT + "/";

    private Allowed() {
    }

    /** url when it is one of this PC's pages, else null. */
    static String url(String url) {
        if (url == null || url.length() > 2048 || !url.startsWith(BASE)) return null;
        for (int i = 0; i < url.length(); i++) {
            char c = url.charAt(i);
            if (c <= 0x20 || c >= 0x7f || c == '\\') return null;
        }
        try {
            URI u = new URI(url);
            if (!"http".equals(u.getScheme()) || !"localhost".equals(u.getHost()) || u.getPort() != Config.PORT
                    || u.getRawUserInfo() != null) return null;
        } catch (URISyntaxException e) {
            return null;
        }
        return url;
    }
}

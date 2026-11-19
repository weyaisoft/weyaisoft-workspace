package com.synapse.screen;

import java.net.URI;
import java.net.URISyntaxException;

/** The one rule every part keeps: a URL is loaded only when it is http://HOST:PORT/..., PORT being the service port the
 *  app was built for (Config.PORT) and HOST one of the host names the build took from the HUD's data (Config.HOSTS:
 *  localhost, through the adb reverse tunnel), or the tailnet address this app was paired with (issue 335), which must
 *  itself lie in one of Config.NETWORKS (Tailscale's 100.64.0.0/10). Anything else, a user name, another host, port or
 *  scheme, an address written any other way, a backslash or a control character, is refused. Plain Java
 *  (java.net.URI), so the build checks it on this PC (android/screen/check/AllowedCheck.java) before it packs the
 *  app. */
final class Allowed {
    private Allowed() {
    }

    /** url when it is one of this PC's pages through the adb reverse tunnel (Config.HOSTS), else null. */
    static String url(String url) {
        return url(url, null);
    }

    /** url when it is one of this PC's pages on Config.HOSTS or on paired, the tailnet address this app was paired
     *  with (null: none), else null. */
    static String url(String url, String paired) {
        if (url == null || url.length() > 2048) return null;
        for (int i = 0; i < url.length(); i++) {
            char c = url.charAt(i);
            if (c <= 0x20 || c >= 0x7f || c == '\\') return null;
        }
        String host;
        try {
            URI u = new URI(url);
            host = u.getHost();
            if (!"http".equals(u.getScheme()) || host == null || u.getPort() != Config.PORT
                    || u.getRawUserInfo() != null) return null;
        } catch (URISyntaxException e) {
            return null;
        }
        boolean named = false;
        for (String h : Config.HOSTS) named |= h.equals(host);
        if (!named && !(paired != null && paired.equals(host) && inNetworks(host))) return null;
        return url.startsWith("http://" + host + ":" + Config.PORT + "/") ? url : null;
    }

    /** The tailnet address of base when it is exactly http://ADDRESS:PORT/ with ADDRESS a plain IPv4 address in one of
     *  Config.NETWORKS, else null: what the PC may pair this app with. */
    static String base(String base) {
        if (base == null || base.length() > 40) return null;
        String head = "http://", tail = ":" + Config.PORT + "/";
        if (!base.startsWith(head) || !base.endsWith(tail) || base.length() <= head.length() + tail.length()) return null;
        String host = base.substring(head.length(), base.length() - tail.length());
        return inNetworks(host) ? host : null;
    }

    /** Whether host is a plain dotted IPv4 address (four parts of 0 to 255, no leading zeros) in Config.NETWORKS. */
    static boolean inNetworks(String host) {
        long ip = ipv4(host);
        if (ip < 0) return false;
        for (String net : Config.NETWORKS) {
            int slash = net.indexOf('/');
            long base = ipv4(net.substring(0, slash));
            int bits = Integer.parseInt(net.substring(slash + 1));
            long mask = bits == 0 ? 0 : (0xFFFFFFFFL << (32 - bits)) & 0xFFFFFFFFL;
            if (base >= 0 && (ip & mask) == (base & mask)) return true;
        }
        return false;
    }

    private static long ipv4(String s) {
        if (s == null) return -1;
        String[] parts = s.split("\\.", -1);
        if (parts.length != 4) return -1;
        long out = 0;
        for (String p : parts) {
            if (p.isEmpty() || p.length() > 3 || (p.length() > 1 && p.charAt(0) == '0')) return -1;
            for (int i = 0; i < p.length(); i++) if (p.charAt(i) < '0' || p.charAt(i) > '9') return -1;
            int n = Integer.parseInt(p);
            if (n > 255) return -1;
            out = (out << 8) | n;
        }
        return out;
    }
}

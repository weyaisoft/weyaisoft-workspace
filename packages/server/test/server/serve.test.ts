// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0115 REQ-0119 TST-0117
// The server serves Evo Auth over real HTTP: started on a port the system chooses on 127.0.0.1, over a database file,
// behind a proxy on the same host that adds X-Forwarded-For (127.0.0.1 is in trustedProxies). A browser starts a
// sign-in, the provider sends it back, the callback signs it in; it gets a token, refreshes and reads /me. The server is
// closed and a new one started on the same file: the session is still there, and the browser refreshes, reads /me and
// signs out against it.

import { describe, expect, it } from "vitest";
import { createServer, createSqliteStorage } from "../../src/index.js";
import { closeAfter } from "../storage/support.js";
import { Browser, makeSetup, serverOver } from "./support.js";

describe("the server over HTTP", () => {
  it("signs in, issues and refreshes a token, reads /me and signs out, and keeps the session across a restart", async () => {
    const setup = await makeSetup();
    const { server, path } = serverOver(setup, { trustedProxies: ["127.0.0.1"] });
    const { host, port } = await server.listen();
    expect(host).toBe("127.0.0.1");
    expect(port).toBeGreaterThan(0);
    const browser = new Browser(port);

    // Sign-in: start sends the browser to the provider, which sends it back to the callback.
    const started = await browser.send("/auth/github/start");
    expect(started.status).toBe(302);
    const back = setup.fake.authorize(started.headers["location"] as string);
    expect(back.startsWith("/auth/github/callback?")).toBe(true);
    const signedIn = await browser.send(back);
    expect(signedIn.status).toBe(303);
    // Every Set-Cookie line arrives on its own: the session, refresh and uat cookies and the oauth cookie cleared.
    expect(signedIn.setCookie.length).toBeGreaterThanOrEqual(3);
    const uat = browser.cookie("uat") as string;
    const sessionId = uat.slice(uat.indexOf(".") + 1);
    expect(sessionId).toMatch(/^[A-Za-z0-9_-]{22}$/);

    // A token, then a refresh: each POST /token rotates the refresh cookie and returns the new access token.
    const token = await browser.send("/auth/token", { method: "POST" });
    expect(token.status).toBe(200);
    const first = (JSON.parse(token.body) as { accessToken: string }).accessToken;
    expect(first).toBe(browser.cookie("session"));
    const refreshed = await browser.send("/auth/token", { method: "POST" });
    expect(refreshed.status).toBe(200);
    const second = (JSON.parse(refreshed.body) as { accessToken: string }).accessToken;
    expect(second).not.toBe(first);

    const me = await browser.send("/auth/me", { bearer: second });
    expect(me.status).toBe(200);
    expect(JSON.parse(me.body)).toMatchObject({ user: { displayName: "Ada Lovelace" }, session: { id: sessionId } });

    // Restart on the same file: close() released the lease and closed the database, so a new server starts on it.
    await server.close();
    const reopened = closeAfter(createServer({ config: setup.config, secrets: setup.secrets, storage: createSqliteStorage({ path }), listen: { port: 0 }, trustedProxies: ["127.0.0.1"], logger: () => undefined }));
    const again = new Browser((await reopened.listen()).port);
    for (const [name, value] of browser.jar) again.jar.set(name, value);

    const afterRestart = await again.send("/auth/token", { method: "POST" });
    expect(afterRestart.status).toBe(200);
    const third = (JSON.parse(afterRestart.body) as { accessToken: string }).accessToken;
    const meAgain = await again.send("/auth/me", { bearer: third });
    expect(meAgain.status).toBe(200);
    expect(JSON.parse(meAgain.body)).toMatchObject({ session: { id: sessionId } });

    // Sign-out clears the cookies and revokes the session: its refresh token no longer works.
    const refreshCookie = again.cookie("refresh") as string;
    const signedOut = await again.send("/auth/signout", { method: "POST" });
    expect(signedOut.status).toBe(200);
    expect(again.cookie("session")).toBeUndefined();
    expect(again.cookie("uat")).toBe("0");
    for (const [name] of browser.jar) if (name.endsWith("refresh")) again.jar.set(name, refreshCookie);
    expect((await again.send("/auth/token", { method: "POST" })).status).toBe(401);
  });
});

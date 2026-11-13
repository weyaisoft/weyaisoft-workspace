// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0072 REQ-0115 TST-0112
// TST-0112 (ARC-0063): through core's handler on the SQLite adapter, a sign-in and a refresh exchange, with the
// signing of the access token observed: an ECDSA sign whose input is a JWS signing input (header.payload), which
// leaves out core's one-time check of the key pair. At the moment each such signing starts, a second connection reads
// the file: the session row the operation wrote, with its new generation, must already be there.

import { afterEach, describe, expect, it, vi } from "vitest";
import { secondConnection } from "./support.js";
import { Browser, createWorld } from "./world.js";

afterEach(() => {
  vi.restoreAllMocks();
});

/** At one access-token signing: the token's payload, and each session on disk with its current generation. */
interface Snapshot {
  readonly payload: string;
  readonly sessions: ReadonlyMap<string, number>;
}

const SIGNING_INPUT = /^[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)$/;

describe("a commit is visible from a second connection before the token exists", () => {
  it("holds for a sign-in and for a refresh exchange", async () => {
    const world = await createWorld();
    const reader = secondConnection(world.path);
    const snapshots: Snapshot[] = [];
    const sign = crypto.subtle.sign.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "sign").mockImplementation(async (algorithm, key, data) => {
      const name = typeof algorithm === "string" ? algorithm : algorithm.name;
      const input = SIGNING_INPUT.exec(new TextDecoder().decode(data as Uint8Array));
      if (name === "ECDSA" && input !== null) {
        const rows = reader.all(`SELECT "doc" FROM "sessions"`, []).map((row) => JSON.parse(row["doc"] as string) as { sessionId: string; currentGeneration: number });
        const payload = Buffer.from(input[1] as string, "base64url").toString("utf8");
        snapshots.push({ payload, sessions: new Map(rows.map((row) => [row.sessionId, row.currentGeneration])) });
      }
      return sign(algorithm, key, data);
    });

    const browser = new Browser(world);
    const signedIn = await browser.signIn();
    expect(signedIn.status).toBe(303);
    const sessionId = browser.sessionId();
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.payload).toContain(sessionId);
    expect(snapshots[0]?.sessions.get(sessionId)).toBe(0);

    const refreshed = await browser.send("/token", "POST");
    expect(refreshed.status).toBe(200);
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]?.payload).toContain(sessionId);
    expect(snapshots[1]?.sessions.get(sessionId)).toBe(1);
  });
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0075 TST-0048
// TST-0048: the sealed sign-in cookie opens only for the attempt that made it, within its life, and every other
// value gets the same refusal (oauth_failed). The clock is a number passed in ctx, so the test sets the time.
// Keys come from master secrets generated here; no real secret is used.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateConfig } from "../../src/config/index.js";
import { createCookies } from "../../src/cookies/index.js";
import { base64urlDecode, base64urlEncode, deriveOAuthFlowKey, newCodeVerifier, newSessionId, newState, randomBytes, seal } from "../../src/crypto/index.js";
import { hkdfSha256 } from "../../src/crypto/keys.js";
import { AuthError, renderAuthError } from "../../src/errors/index.js";
import {
  FLOW_LIFETIME_SECONDS,
  type FlowAttemptInput,
  type FlowContext,
  type OpenFlowResult,
  openFlow,
  openRerun,
  sealFlow,
  sealRerun,
} from "../../src/oauth/flow-cookie.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });
const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] });
const jar = createCookies(config);

const START_MS = 1_790_000_000_123;
const START_S = Math.floor(START_MS / 1000);

const masterSecret = randomBytes(32);
const key = await deriveOAuthFlowKey(masterSecret);
const ctxAt = (nowMs: number, overrides: Partial<FlowContext> = {}): FlowContext => ({
  key,
  cookieName: jar.names.oauth,
  nowMs,
  ...overrides,
});
const ctx = ctxAt(START_MS);

function signIn(extra: Partial<FlowAttemptInput> = {}): FlowAttemptInput {
  return { state: newState(), codeVerifier: newCodeVerifier(), nonce: newState(), provider: "github", redirect: "/dashboard", intent: "signin", ...extra };
}

function reverify(): FlowAttemptInput {
  return { ...signIn(), intent: "reverify", redirect: "/account", sessionId: newSessionId() };
}

/** The error's stack from its first line through the openFlow frame: the part the library writes, not the caller. */
function libraryStack(error: AuthError): string {
  const lines = (error.stack ?? "").split("\n");
  const at = lines.findIndex((line) => /\bat (async )?openFlow\b/.test(line));
  expect(at).toBeGreaterThan(0);
  return lines.slice(0, at + 1).join("\n");
}

const render = (error: AuthError) =>
  renderAuthError(error, { navigation: false, publicUrl: config.publicUrl, signInUrl: config.signInUrl });

const refusals: AuthError[] = [];

async function expectRefused(value: unknown, queryState: unknown, context: FlowContext = ctx): Promise<void> {
  const result: OpenFlowResult = await openFlow(context, value, queryState);
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error).toBeInstanceOf(AuthError);
  expect(result.error.code).toBe("oauth_failed");
  expect(result.error.message).toBe("oauth_failed");
  expect(result.error.cause).toBeUndefined();
  refusals.push(result.error);
}

/** Replaces one character in the middle of the sealed part with another base64url character. */
function flipSealedChar(value: string, at: number): string {
  const dot = value.indexOf(".");
  const i = dot + 1 + at;
  const swapped = value[i] === "A" ? "B" : "A";
  return value.slice(0, i) + swapped + value.slice(i + 1);
}

/** Seals any payload text the way sealFlow frames it, so the shape checks after opening can be reached. */
async function sealRaw(payload: unknown, clearExp: number | string = START_S + FLOW_LIFETIME_SECONDS): Promise<string> {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  return `${clearExp}.${await seal(key, jar.names.oauth, text)}`;
}

afterEach(() => vi.restoreAllMocks());

describe("TST-0048 sealed sign-in cookie", () => {
  it("round trip: the good value opens with its query state and returns the attempt", async () => {
    const attempt = signIn();
    const value = await sealFlow(ctx, attempt);
    expect(value.startsWith(`${START_S + FLOW_LIFETIME_SECONDS}.`)).toBe(true);
    const result = await openFlow(ctxAt(START_MS + 1000), value, attempt.state);
    expect(result).toEqual({ ok: true, attempt: { ...attempt, sessionId: null, exp: START_S + 600 } });
    expect(Object.isFrozen(result)).toBe(true);
    if (result.ok) expect(Object.isFrozen(result.attempt)).toBe(true);
  });

  it("round trip of a reverification carries intent and sessionId", async () => {
    const attempt = reverify();
    const value = await sealFlow(ctx, attempt);
    const result = await openFlow(ctx, value, attempt.state);
    expect(result).toEqual({ ok: true, attempt: { ...attempt, exp: START_S + 600 } });
  });

  it("round trip of a link carries intent link and sessionId (ARC-0042)", async () => {
    const attempt: FlowAttemptInput = { ...reverify(), intent: "link" };
    const value = await sealFlow(ctx, attempt);
    const result = await openFlow(ctx, value, attempt.state);
    expect(result).toEqual({ ok: true, attempt: { ...attempt, exp: START_S + 600 } });
  });

  it("each seal uses a fresh IV, so the same attempt never seals to the same value", async () => {
    const attempt = signIn();
    expect(await sealFlow(ctx, attempt)).not.toBe(await sealFlow(ctx, attempt));
  });

  it("refuses a tampered value", async () => {
    const attempt = signIn();
    const value = await sealFlow(ctx, attempt);
    const sealedLength = value.length - value.indexOf(".") - 1;
    for (const at of [0, 5, 16, Math.floor(sealedLength / 2), sealedLength - 10]) {
      await expectRefused(flipSealedChar(value, at), attempt.state);
    }
    // A flipped byte in the decoded bytes, re-encoded, is refused too.
    const dot = value.indexOf(".");
    const bytes = base64urlDecode(value.slice(dot + 1)) as Uint8Array;
    bytes[20] = bytes[20]! ^ 0x01;
    await expectRefused(`${value.slice(0, dot)}.${base64urlEncode(bytes)}`, attempt.state);
  });

  it("refuses a truncated value", async () => {
    const attempt = signIn();
    const value = await sealFlow(ctx, attempt);
    const dot = value.indexOf(".");
    for (const length of [value.length - 1, value.length - 4, value.length - 22, dot + 1 + 27, dot + 1, dot]) {
      await expectRefused(value.slice(0, length), attempt.state);
    }
  });

  it("refuses a malformed value, before any decryption", async () => {
    const attempt = signIn();
    const value = await sealFlow(ctx, attempt);
    const sealedPart = value.slice(value.indexOf(".") + 1);
    const exp = START_S + 600;
    const decrypt = vi.spyOn(crypto.subtle, "decrypt");
    const malformed: unknown[] = [
      undefined,
      null,
      42,
      {},
      "",
      sealedPart,
      `.${sealedPart}`,
      `+${exp}.${sealedPart}`,
      `-${exp}.${sealedPart}`,
      `0${exp}.${sealedPart}`,
      ` ${exp}.${sealedPart}`,
      `${exp} .${sealedPart}`,
      `1${"0".repeat(15)}.${sealedPart}`,
      `${exp}e0.${sealedPart}`,
      `${exp}_5.${sealedPart}`,
      `0x${exp.toString(16)}.${sealedPart}`,
      `\u0661\u0667\u0669\u0660.${sealedPart}`,
    ];
    for (const bad of malformed) await expectRefused(bad, attempt.state);
    expect(decrypt).not.toHaveBeenCalled();
    // The spy sees decryption: the good value opens through it.
    expect((await openFlow(ctx, value, attempt.state)).ok).toBe(true);
    expect(decrypt).toHaveBeenCalledTimes(1);
  });

  it("refuses an expired value without opening it, and opens it one millisecond before", async () => {
    const attempt = signIn();
    const value = await sealFlow(ctx, attempt);
    const expMs = (START_S + FLOW_LIFETIME_SECONDS) * 1000;
    expect((await openFlow(ctxAt(expMs - 1), value, attempt.state)).ok).toBe(true);
    const decrypt = vi.spyOn(crypto.subtle, "decrypt");
    for (const now of [expMs, expMs + 1, expMs + 3_600_000]) await expectRefused(value, attempt.state, ctxAt(now));
    // A clear exp of 0 is well formed and always in the past.
    await expectRefused(`0.${value.slice(value.indexOf(".") + 1)}`, attempt.state);
    expect(decrypt).not.toHaveBeenCalled();
    expect((await openFlow(ctxAt(expMs - 1), value, attempt.state)).ok).toBe(true);
    expect(decrypt).toHaveBeenCalledTimes(1);
  });

  it("refuses a value under another cookie name", async () => {
    const attempt = signIn();
    const value = await sealFlow(ctx, attempt);
    const devJar = createCookies(validateConfig({ publicUrl: "http://localhost:3000/auth", cookies: { devMode: true }, providers: [github()] }));
    const otherPrefix = createCookies(validateConfig({ publicUrl: "https://app.example.com/auth", cookies: { prefix: "other" }, providers: [github()] }));
    for (const cookieName of [devJar.names.oauth, otherPrefix.names.oauth, jar.names.session, jar.names.uat]) {
      expect(cookieName).not.toBe(jar.names.oauth);
      await expectRefused(value, attempt.state, ctxAt(START_MS, { cookieName }));
    }
  });

  it("refuses a value under another key: another label, and another master secret", async () => {
    const attempt = signIn();
    const value = await sealFlow(ctx, attempt);
    const otherLabelRaw = await hkdfSha256(masterSecret, new TextEncoder().encode("evo-auth"), new TextEncoder().encode("evo-auth/v1/other"), 32);
    const otherLabel = await crypto.subtle.importKey("raw", otherLabelRaw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    const otherSecret = await deriveOAuthFlowKey(randomBytes(32));
    for (const other of [otherLabel, otherSecret]) await expectRefused(value, attempt.state, ctxAt(START_MS, { key: other }));
    // And the other way round: sealed under the other key, opened under the right one.
    await expectRefused(await sealFlow(ctxAt(START_MS, { key: otherSecret }), attempt), attempt.state);
  });

  it("refuses a value whose sealed exp differs from the clear one", async () => {
    const attempt = signIn();
    const value = await sealFlow(ctx, attempt);
    const sealedPart = value.slice(value.indexOf(".") + 1);
    const exp = START_S + 600;
    // The clear exp is not authenticated data, so a changed clear exp still decrypts; the sealed exp check refuses it.
    for (const clear of [exp + 1, exp + 86_400, exp - 1]) await expectRefused(`${clear}.${sealedPart}`, attempt.state);
    // A sealed exp that differs from a correct-looking clear exp.
    const payload = { ...attempt, sessionId: null, exp: exp + 60 };
    await expectRefused(await sealRaw(payload, exp), attempt.state);
  });

  it("refuses a state that differs from the query's, or a query state that is missing or empty", async () => {
    const attempt = signIn();
    const value = await sealFlow(ctx, attempt);
    const otherStates: unknown[] = [newState(), attempt.state.slice(0, -1), `${attempt.state}A`, attempt.state.toLowerCase(), "", undefined, null, 1, [attempt.state], `${attempt.state.slice(0, -1)}\uD800`];
    for (const queryState of otherStates) await expectRefused(value, queryState);
  });

  it("refuses a sealed payload that is not the expected shape", async () => {
    const good = { ...signIn(), sessionId: null, exp: START_S + 600 };
    const { sessionId: _omit, ...missingSessionId } = good;
    const shapes: unknown[] = [
      "not json",
      "",
      "null",
      "[]",
      "42",
      JSON.stringify([good]),
      missingSessionId,
      { ...good, extra: 1 },
      { ...good, state: "" },
      { ...good, state: 1 },
      { ...good, codeVerifier: null },
      { ...good, nonce: "" },
      { ...good, nonce: 7 },
      { ...good, provider: "" },
      { ...good, redirect: 7 },
      { ...good, intent: "signup" },
      { ...good, intent: "Reverify" },
      { ...good, sessionId: newSessionId() },
      { ...good, intent: "reverify", sessionId: null },
      { ...good, intent: "reverify", sessionId: "" },
      { ...good, intent: "link", sessionId: null },
      { ...good, intent: "link", sessionId: "" },
      { ...good, intent: "Link" },
      { ...good, exp: START_S + 600.5 },
      { ...good, exp: String(START_S + 600) },
      `{"__proto__":{"x":1},${JSON.stringify(good).slice(1, -1).replace(/,"exp":\d+/, "")}}`,
    ];
    for (const shape of shapes) await expectRefused(await sealRaw(shape), good.state);
    // The same framing with the good payload opens, so the refusals above come from the shape alone.
    expect((await openFlow(ctx, await sealRaw(good), good.state)).ok).toBe(true);
  });

  it("a second sign-in overwrites the first: the first tab's callback is refused, the second opens", async () => {
    // The browser's cookie store, keyed by cookie name, filled from Set-Cookie headers as a browser would.
    const store = new Map<string, string>();
    const setCookie = (header: string): void => {
      const pair = header.split("; ")[0] as string;
      const eq = pair.indexOf("=");
      store.set(pair.slice(0, eq), pair.slice(eq + 1));
    };
    const cookieHeader = (): string => [...store].map(([name, value]) => `${name}=${value}`).join("; ");

    const first = signIn({ redirect: "/first" });
    setCookie(jar.oauth(await sealFlow(ctx, first)));
    const second = signIn({ redirect: "/second" });
    setCookie(jar.oauth(await sealFlow(ctxAt(START_MS + 5_000), second)));
    expect(store.size).toBe(1);

    const stored = jar.read(cookieHeader()).oauth;
    await expectRefused(stored, first.state, ctxAt(START_MS + 10_000));
    const won = await openFlow(ctxAt(START_MS + 10_000), stored, second.state);
    expect(won.ok && won.attempt.redirect).toBe("/second");
  });

  it("the value passes through the cookie module's writer and reader unchanged, and the cookie fits the browser limit", async () => {
    const attempt = reverify();
    const long = { ...attempt, redirect: `/${"a".repeat(299)}` };
    expect(long.redirect).toHaveLength(300);
    for (const item of [attempt, long]) {
      const value = await sealFlow(ctx, item);
      const header = jar.oauth(value);
      expect(header.startsWith(`${jar.names.oauth}=${value}; `)).toBe(true);
      expect(header).toContain(`Max-Age=${FLOW_LIFETIME_SECONDS};`);
      const read = jar.read(`${jar.names.oauth}=${value}`).oauth;
      expect(read).toBe(value);
      expect((await openFlow(ctx, read, item.state)).ok).toBe(true);
    }
    const value = await sealFlow(ctx, long);
    const bytes = new TextEncoder().encode(`${jar.names.oauth}${value}`).length;
    console.info(`TST-0048 size: a 300-character redirect seals to a ${value.length}-character value; name plus value ${bytes} bytes`);
    expect(bytes).toBeLessThan(4096);
  });

  it("sealFlow refuses an attempt openFlow would refuse, naming the member and never its value", async () => {
    const bad: unknown[] = [
      null,
      "attempt",
      [signIn()],
      { ...signIn(), exp: 1 },
      { ...signIn(), extra: true },
      { ...signIn(), state: "" },
      { ...signIn(), codeVerifier: 5 },
      { ...signIn(), nonce: "" },
      { ...signIn(), nonce: undefined },
      { ...signIn(), provider: undefined },
      { ...signIn(), redirect: "/a\uDC00" },
      { ...signIn(), intent: "signup" },
      { ...signIn(), sessionId: newSessionId() },
      { ...reverify(), sessionId: null },
      { ...reverify(), sessionId: undefined },
      { ...reverify(), intent: "link", sessionId: null },
      { ...reverify(), intent: "link", sessionId: undefined },
    ];
    for (const attempt of bad) {
      await expect(sealFlow(ctx, attempt as FlowAttemptInput)).rejects.toThrow(TypeError);
    }
    const secretLooking = newState();
    const error: unknown = await sealFlow(ctx, { ...signIn(), state: ` ${secretLooking}\uD800` }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TypeError);
    expect((error as TypeError).message).toContain("attempt.state");
    expect((error as TypeError).message).not.toContain(secretLooking);
    // A sign-in may leave sessionId out or set it to null; both seal it as null.
    for (const attempt of [signIn(), signIn({ sessionId: null })]) {
      const result = await openFlow(ctx, await sealFlow(ctx, attempt), attempt.state);
      expect(result.ok && result.attempt.sessionId).toBe(null);
    }
  });

  it("exp is the time in ctx rounded down to a second plus 600", async () => {
    for (const nowMs of [START_S * 1000, START_S * 1000 + 999, START_S * 1000 + 999.9]) {
      const value = await sealFlow(ctxAt(nowMs), signIn());
      expect(value.slice(0, value.indexOf("."))).toBe(String(START_S + 600));
    }
  });

  it("a wrong ctx is a programming fault and throws TypeError", async () => {
    const hmac = await crypto.subtle.importKey("raw", randomBytes(32), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const aes128 = await crypto.subtle.importKey("raw", randomBytes(16), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    const wrong: unknown[] = [
      null,
      {},
      { ...ctx, key: hmac },
      { ...ctx, key: aes128 },
      { ...ctx, key: undefined },
      { ...ctx, cookieName: "" },
      { ...ctx, cookieName: undefined },
      { ...ctx, nowMs: Number.NaN },
      { ...ctx, nowMs: -1 },
      { ...ctx, nowMs: "1790000000000" },
    ];
    const value = await sealFlow(ctx, signIn());
    for (const context of wrong) {
      await expect(sealFlow(context as FlowContext, signIn())).rejects.toThrow(TypeError);
      await expect(openFlow(context as FlowContext, value, "x")).rejects.toThrow(TypeError);
    }
  });

  it("every refusal is the same: same code, message, status, body and library stack frames, with no cause", async () => {
    expect(refusals.length).toBeGreaterThan(50);
    const first = refusals[0] as AuthError;
    const firstBody = await render(first).text();
    expect(JSON.parse(firstBody)).toEqual({ error: "oauth_failed" });
    for (const error of refusals) {
      expect(Object.getOwnPropertyNames(error).sort()).toEqual(Object.getOwnPropertyNames(first).sort());
      expect({ code: error.code, message: error.message, status: error.status, cause: error.cause }).toEqual({
        code: first.code,
        message: first.message,
        status: first.status,
        cause: undefined,
      });
      expect(libraryStack(error)).toBe(libraryStack(first));
      const response = render(error);
      expect(response.status).toBe(400);
      expect(await response.text()).toBe(firstBody);
    }
  });

  it("start writes no storage: the module imports only crypto and errors, and neither function takes storage", () => {
    const source = readFileSync(new URL("../../src/oauth/flow-cookie.ts", import.meta.url), "utf8");
    const imports = [...source.matchAll(/^import\s.*?from\s+"([^"]+)";$/gms)].map((match) => match[1]);
    expect(imports.sort()).toEqual(["../crypto/digest.js", "../crypto/seal.js", "../errors/index.js"]);
    expect(sealFlow.length).toBe(2);
    expect(openFlow.length).toBe(3);
  });
});

describe("TST-0048 the hub's rerun in the sealed sign-in cookie", () => {
  const back = "/auth/oidc/authorize?response_type=code&client_id=https%3A%2F%2Fnotes.example.net&state=s";

  it("a reverify attempt carries rerunStartedAt sealed and opens with it; other attempts open without the member", async () => {
    const attempt = { ...reverify(), rerunStartedAt: START_MS - 5 };
    const opened = await openFlow(ctx, await sealFlow(ctx, attempt), attempt.state);
    expect(opened).toEqual({ ok: true, attempt: { ...attempt, exp: START_S + 600 } });
    for (const plain of [reverify(), { ...reverify(), rerunStartedAt: null }]) {
      const result = await openFlow(ctx, await sealFlow(ctx, plain), plain.state);
      expect(result.ok && Object.hasOwn(result.attempt, "rerunStartedAt")).toBe(false);
    }
  });

  it("sealFlow refuses rerunStartedAt outside a reverification or not whole milliseconds, and openFlow refuses such a payload", async () => {
    for (const bad of [
      { ...signIn(), rerunStartedAt: START_MS },
      { ...reverify(), intent: "link" as const, rerunStartedAt: START_MS },
      { ...reverify(), rerunStartedAt: -1 },
      { ...reverify(), rerunStartedAt: 1.5 },
      { ...reverify(), rerunStartedAt: "1" as unknown as number },
    ]) {
      await expect(sealFlow(ctx, bad)).rejects.toThrow(/rerunStartedAt/);
    }
    const good = { ...reverify(), sessionId: newSessionId(), exp: START_S + 600 };
    for (const shape of [
      { ...good, intent: "signin", sessionId: null, rerunStartedAt: START_MS },
      { ...good, rerunStartedAt: -1 },
      { ...good, rerunStartedAt: null },
      { ...good, rerunStartedAt: String(START_MS) },
      { ...good, rerunStartedAt: START_MS, extra: 1 },
    ]) {
      await expectRefused(await sealRaw(shape), good.state);
    }
    expect((await openFlow(ctx, await sealRaw({ ...good, rerunStartedAt: START_MS }), good.state)).ok).toBe(true);
  });

  it("a pending rerun opens to its way back and start within its life, and never after it", async () => {
    const value = await sealRerun(ctx, { redirect: back, startedAt: START_MS });
    expect(value.startsWith(`${START_S + 600}.`)).toBe(true);
    expect(value.includes("notes")).toBe(false);
    expect(await openRerun(ctxAt(START_MS + 599_000), value)).toEqual({ redirect: back, startedAt: START_MS });
    expect(await openRerun(ctxAt((START_S + 600) * 1000), value)).toBeNull();
  });

  it("a pending rerun and an attempt never open as each other, and a tampered, foreign-key or renamed value opens as nothing", async () => {
    const rerun = await sealRerun(ctx, { redirect: back, startedAt: START_MS });
    const attempt = reverify();
    const sealedAttempt = await sealFlow(ctx, attempt);
    expect(await openRerun(ctx, sealedAttempt)).toBeNull();
    await expectRefused(rerun, attempt.state);
    expect(await openRerun(ctx, flipSealedChar(rerun, 5))).toBeNull();
    expect(await openRerun(ctxAt(START_MS, { key: await deriveOAuthFlowKey(randomBytes(32)) }), rerun)).toBeNull();
    expect(await openRerun(ctxAt(START_MS, { cookieName: "__Host-other" }), rerun)).toBeNull();
    expect(await openRerun(ctx, `${START_S + 6000}${rerun.slice(rerun.indexOf("."))}`)).toBeNull();
    for (const value of [undefined, null, 7, "", ".", "x.y", `${START_S + 600}`]) expect(await openRerun(ctx, value)).toBeNull();
  });

  it("refuses a pending rerun payload of any other shape", async () => {
    const exp = START_S + 600;
    const raw = async (payload: unknown): Promise<string> => `${exp}.${await seal(key, `${jar.names.oauth}#rerun`, JSON.stringify(payload))}`;
    const good = { redirect: back, startedAt: START_MS, exp };
    expect(await openRerun(ctx, await raw(good))).toEqual({ redirect: back, startedAt: START_MS });
    for (const shape of [
      { ...good, extra: 1 },
      { redirect: back, startedAt: START_MS },
      { ...good, redirect: "" },
      { ...good, redirect: 7 },
      { ...good, startedAt: -1 },
      { ...good, startedAt: 1.5 },
      { ...good, exp: exp + 1 },
      [good],
      null,
    ]) {
      expect(await openRerun(ctx, await raw(shape))).toBeNull();
    }
  });

  it("sealRerun refuses a redirect or startedAt it could not open, naming the member", async () => {
    for (const [bad, member] of [
      [{ redirect: "", startedAt: START_MS }, "rerun.redirect"],
      [{ redirect: "/a\uDC00", startedAt: START_MS }, "rerun.redirect"],
      [{ redirect: back, startedAt: -1 }, "rerun.startedAt"],
      [{ redirect: back, startedAt: Number.NaN }, "rerun.startedAt"],
    ] as const) {
      await expect(sealRerun(ctx, bad)).rejects.toThrow(member);
    }
  });
});

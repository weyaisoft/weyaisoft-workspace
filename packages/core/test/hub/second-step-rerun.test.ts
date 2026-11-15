// Review 16 section 17 point 12, through auth.handler on the in-memory adapter with the fake GitHub as the hub's one
// provider: "sign in again" at the shared sign-in server for a person with two-step sign-in on. reverifyStart refuses
// a user with a confirmed authenticator, so a prompt=login request is not a provider rerun but a fresh sign-in at the
// hub, which stops at the hub's own second step; the right authenticator code finishes it, the way back carries no
// prompt, and the code it yields has a newer auth_time. The key is obviously fake fixed bytes; codes are computed from
// the secret the set-up answered, as an authenticator app would.

import { afterEach, describe, expect, it, vi } from "vitest";
import { base64urlDecode, base64urlEncode } from "../../src/crypto/encoding.js";
import { computeTotp, stepAt } from "../../src/second-factor/index.js";
import { type Browser, ORIGIN, SECOND, type World, signInThrough } from "../handler/support.js";
import { authorizePath, exchange, follow, goodForm, hubWorld, locationOf, newAttempt, sendHub, signInFrom } from "./support.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

const SECOND_FACTOR_KEY = base64urlEncode(new Uint8Array(32).fill(0x5f));

function decodePayload(jwt: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64urlDecode(jwt.split(".")[1] as string) as Uint8Array)) as Record<string, unknown>;
}

/** RFC 4648 base32 without padding, decoded: the secret as an authenticator app reads it. */
function fromBase32(text: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const character of text) {
    acc = (acc << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >>> bits) & 255);
    }
  }
  return new Uint8Array(out);
}

function codeNow(world: World, secret: string): Promise<string> {
  return computeTotp(fromBase32(secret), stepAt(Math.floor(world.clock.now() / 1000)));
}

async function post(browser: Browser, path: string, body?: unknown, bearer?: string): Promise<Response> {
  return browser.send(path, {
    method: "POST",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(bearer === undefined ? {} : { bearer }),
  });
}

/** Turns two-step sign-in on for the signed-in browser: a fresh verification, start and a right code; the secret. */
async function turnOn(world: World, browser: Browser): Promise<string> {
  const token = browser.accessToken();
  const sessionId = decodePayload(token)["sid"] as string;
  const row = world.adapter.dump("sessions").find((session) => session.sessionId === sessionId);
  await world.adapter.transact((tx) => tx.patch("sessions", row?._id as string, { lastVerifiedAt: tx.now() }));
  const started = await post(browser, "/second-factor/totp/start", undefined, token);
  expect(started.status).toBe(200);
  const { secret } = (await started.json()) as { secret: string };
  const confirmed = await post(browser, "/second-factor/totp/confirm", { code: await codeNow(world, secret) }, token);
  expect(confirmed.status).toBe(200);
  return secret;
}

describe("review 16 section 17 point 12: prompt=login at the hub for a two-step user", () => {
  it("is a fresh sign-in at the hub that passes the second step and returns a newer auth_time", async () => {
    const world = await hubWorld({ config: { secondFactor: { enabled: true } }, env: { EVO_AUTH_SECOND_FACTOR_KEY: SECOND_FACTOR_KEY } });
    const { browser, response } = await signInThrough(world);
    expect(response.status).toBe(303);
    const secret = await turnOn(world, browser);
    const sessionBefore = decodePayload(browser.accessToken())["sid"];

    // The code the hub gives the app before "sign in again": its auth_time is the first sign-in's.
    const firstAttempt = await newAttempt();
    const first = await sendHub(browser, authorizePath(firstAttempt));
    expect(first.status).toBe(303);
    const firstToken = await exchange(world, goodForm(locationOf(first).searchParams.get("code") as string, firstAttempt));
    const firstAuthTime = decodePayload(((await firstToken.json()) as { id_token: string }).id_token)["auth_time"] as number;

    world.clock.advance(120 * SECOND);
    const attempt = await newAttempt({ prompt: "login" });
    const toStart = await sendHub(browser, authorizePath(attempt));
    // Not a provider rerun: the hub's own sign-in, with no intent=reverify, and a way back without prompt or max_age.
    expect(toStart.status).toBe(302);
    const start = locationOf(toStart);
    expect(start.origin + start.pathname).toBe(`${world.config.publicUrl}/github/start`);
    expect(start.searchParams.has("intent")).toBe(false);
    const back = start.searchParams.get("redirect") as string;
    const backParams = new URL(back, ORIGIN).searchParams;
    expect(backParams.has("prompt") || backParams.has("max_age")).toBe(false);

    // The provider signs the person in; the hub stops at its second step and makes no session yet.
    const pending = await signInFrom(browser, toStart);
    expect(pending.status).toBe(303);
    expect(locationOf(pending).searchParams.get("evo_step")).toBe("second_factor");
    expect(world.adapter.dump("signInChallenges")).toHaveLength(1);

    world.clock.advance(5 * SECOND);
    const signedInAt = world.clock.now();
    const verified = await post(browser, "/signin/second-factor/verify", { method: "authenticator", code: await codeNow(world, secret) });
    expect(verified.status).toBe(200);
    const { redirect } = (await verified.json()) as { redirect: string };
    expect(redirect).toBe(back);
    expect(decodePayload(browser.accessToken())["sid"]).not.toBe(sessionBefore);

    // Back at authorize, the new session gets a code at once: no second round, and auth_time is the new sign-in's.
    const answer = await follow(browser, new Response(null, { status: 303, headers: { location: redirect } }));
    expect(answer.status).toBe(303);
    const location = locationOf(answer);
    expect(location.searchParams.get("state")).toBe(attempt.state);
    const token = await exchange(world, goodForm(location.searchParams.get("code") as string, attempt));
    expect(token.status).toBe(200);
    const authTime = decodePayload(((await token.json()) as { id_token: string }).id_token)["auth_time"] as number;
    expect(authTime).toBe(Math.floor(signedInAt / 1000));
    expect(authTime).toBeGreaterThan(firstAuthTime);
  });
});

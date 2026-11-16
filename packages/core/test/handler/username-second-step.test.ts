// TST-0210, the second step (review 18 section 9, "a username sign-in is a password sign-in"; ARC-0136): through
// auth.handler on the in-memory adapter, a username sign-in of a user with an authenticator answers the pending step and
// no session, exactly as address plus password does, and signs in after a right code; under secondFactor.required a user
// with none is taken to set-up. Codes are computed from the secret the start answer gave, as an authenticator app would.
// The keys and the pepper are obviously fake fixed bytes.

import { describe, expect, it } from "vitest";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { computeTotp, stepAt } from "../../src/second-factor/index.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { Browser, type World, cookieLine, createWorld } from "./support.js";

const SECOND_FACTOR_KEY = base64urlEncode(new Uint8Array(32).fill(0x5f));
const PEPPER = base64urlEncode(new Uint8Array(32).fill(0x3c));
const ADA = "ada@example.test";
const PASSWORD = "a long enough passphrase";

async function stepWorld(required = false): Promise<{ world: World; mail: MemorySender }> {
  const mail = memorySender();
  const world = await createWorld({
    config: {
      email: { sender: mail },
      emailAuth: { password: true, signUp: true, code: false, link: false },
      password: { breachCheck: false },
      usernames: { enabled: true },
      secondFactor: { enabled: true, required },
    },
    env: { EVO_AUTH_PASSWORD_PEPPER: PEPPER, EVO_AUTH_SECOND_FACTOR_KEY: SECOND_FACTOR_KEY },
  });
  return { world, mail };
}

async function send(browser: Browser, path: string, body?: unknown, bearer?: string): Promise<Response> {
  const response = await browser.send(path, { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }), ...(bearer === undefined ? {} : { bearer }) });
  await browser.world.runJobs();
  return response;
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.clone().json()) as Record<string, unknown>;
}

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

const codeFor = (world: World, secret: string): Promise<string> => computeTotp(fromBase32(secret), stepAt(Math.floor(world.clock.now() / 1000)));

/** Ada signed up through the routes, holding the name "ada"; the signed-in browser and her id. */
async function ada(world: World, mail: MemorySender): Promise<{ browser: Browser; userId: string }> {
  const browser = new Browser(world);
  expect((await send(browser, "/email/sign-up", { email: ADA, password: PASSWORD })).status).toBe(200);
  expect((await send(browser, "/email/verify", { code: mail.lastTo(ADA)?.code })).status).toBe(200);
  const userId = world.adapter.dump("accounts").find((row) => row.providerUserId === ADA)?.userId as string;
  await world.adapter.transact((tx) => tx.patch("users", userId, { username: "ada" }));
  return { browser, userId };
}

describe("TST-0210: the second step after a username sign-in", () => {
  it("answers the pending step and no session, as address plus password does, and signs in after a right code", async () => {
    const { world, mail } = await stepWorld();
    const { browser } = await ada(world, mail);
    // Turn on an authenticator for Ada: a fresh verification, start, and a right code.
    const sid = JSON.parse(atob(browser.accessToken().split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/") as string)).sid as string;
    const session = world.adapter.dump("sessions").find((row) => row.sessionId === sid);
    await world.adapter.transact((tx) => tx.patch("sessions", session?._id as string, { lastVerifiedAt: tx.now() }));
    const started = await send(browser, "/second-factor/totp/start", undefined, browser.accessToken());
    const { secret } = (await bodyOf(started)) as { secret: string };
    expect((await send(browser, "/second-factor/totp/confirm", { code: await codeFor(world, secret) }, browser.accessToken())).status).toBe(200);
    world.clock.advance(30_000);

    const byAddress = await send(new Browser(world), "/email/sign-in/password", { email: ADA, password: PASSWORD });
    const byNameBrowser = new Browser(world);
    const byName = await send(byNameBrowser, "/username/sign-in", { username: "ada", password: PASSWORD });
    expect(byName.status).toBe(200);
    expect(Object.keys(await bodyOf(byName))).toEqual(["secondFactor"]);
    expect(Object.keys((await bodyOf(byName)).secondFactor as object).sort()).toEqual(Object.keys((await bodyOf(byAddress)).secondFactor as object).sort());
    const names = byName.headers.getSetCookie().map((line) => line.slice(0, line.indexOf("=")));
    expect(names).toContain(world.cookies.names.signin);
    expect(names).not.toContain(world.cookies.names.session);

    world.clock.advance(30_000);
    const verified = await send(byNameBrowser, "/signin/second-factor/verify", { method: "authenticator", code: await codeFor(world, secret) });
    expect(verified.status).toBe(200);
    expect(Object.keys(await bodyOf(verified)).sort()).toEqual(["accessToken", "expiresAt", "redirect"]);
    expect(cookieLine(verified, world.cookies.names.session)?.value.length).toBeGreaterThan(0);
  });

  it("takes a user with no second factor to set-up under secondFactor.required, as the address route does", async () => {
    const { world, mail } = await stepWorld(true);
    // Sign-up under required ends at set-up too; the user and the name exist all the same.
    const browser = new Browser(world);
    expect((await send(browser, "/email/sign-up", { email: ADA, password: PASSWORD })).status).toBe(200);
    await send(browser, "/email/verify", { code: mail.lastTo(ADA)?.code });
    const userId = world.adapter.dump("accounts").find((row) => row.providerUserId === ADA)?.userId as string;
    await world.adapter.transact((tx) => tx.patch("users", userId, { username: "ada" }));
    const byAddress = await bodyOf(await send(new Browser(world), "/email/sign-in/password", { email: ADA, password: PASSWORD }));
    const byName = await bodyOf(await send(new Browser(world), "/username/sign-in", { username: "ada", password: PASSWORD }));
    expect(Object.keys(byName)).toEqual(["secondFactor"]);
    expect(byName.secondFactor).toEqual(byAddress.secondFactor);
  });
});

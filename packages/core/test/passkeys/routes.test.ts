// The passkey routes end to end (ARC-0075, ARC-0078): every request goes through auth.handler over the in-memory
// adapter, with real responses made by a software authenticator (a P-256 key generated here). Register, sign in,
// reverify, list, rename and remove, the admin's view and removal, and each refusal once. Private keys stay in memory.

import { describe, expect, it } from "vitest";
import { createCookies } from "../../src/cookies/index.js";
import { sha256 } from "../../src/crypto/digest.js";
import { base64urlDecode, base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { credentialIdHash } from "../../src/passkeys/ceremony.js";
import type { PasskeyFields, Transaction } from "../../src/storage/index.js";
import { type Person, type World, claimsOf, createWorld, refreshCookie, reverified, run, setLastVerifiedAt } from "../admin/support.js";
import { AT, type Authenticator, UP, UV, attestationObject, authData, clientData, concat, newEs256Authenticator } from "./authenticator.js";

const ORIGIN = "https://app.example.com";
const RP_ID = "app.example.com";
const GENERIC = JSON.stringify({ error: "invalid_request" });

function passkeyWorld(options: Parameters<typeof createWorld>[0] = {}): Promise<World> {
  return createWorld({ ...options, config: { passkeys: { enabled: true }, ...options.config } });
}

function cookieName(world: World): string {
  return createCookies(world.config).names.passkey;
}

/** The passkey cookie a response set, as a Cookie header pair, or null; and its Set-Cookie line. */
function passkeyCookie(world: World, response: Response): { pair: string | null; line: string | undefined } {
  const name = cookieName(world);
  const line = response.headers.getSetCookie().find((candidate) => candidate.startsWith(`${name}=`));
  const value = line?.slice(name.length + 1, line.indexOf(";"));
  return { pair: value === undefined || value === "" ? null : `${name}=${value}`, line };
}

function expectCleared(world: World, response: Response): void {
  const { line } = passkeyCookie(world, response);
  expect(line).toMatch(/; Max-Age=0; /);
}

async function expectGeneric(world: World, response: Response): Promise<void> {
  expect(response.status).toBe(400);
  expect(await response.clone().text()).toBe(GENERIC);
  expectCleared(world, response);
}

async function expectReason(response: Response, reason: string): Promise<void> {
  expect(response.status).toBe(400);
  expect(await response.clone().json()).toEqual({ error: "invalid_request", reason });
}

/** POSTs an options route and returns its JSON and the cookie pair it set. */
async function options(world: World, path: string, as?: Person): Promise<{ response: Response; json: Record<string, unknown>; cookie: string }> {
  const response = await world.send(path, { method: "POST", ...(as === undefined ? {} : { as }) });
  expect(response.status).toBe(200);
  const cookie = passkeyCookie(world, response).pair;
  if (cookie === null) throw new Error("test: the options set no passkey cookie");
  return { response, json: (await response.clone().json()) as Record<string, unknown>, cookie };
}

function challengeOf(json: Record<string, unknown>): Uint8Array {
  const bytes = base64urlDecode(json.challenge);
  if (bytes === null) throw new Error("test: the options carry no challenge");
  return bytes;
}

interface RegistrationShape {
  readonly origin?: string;
  readonly rpId?: string;
  readonly flags?: number;
  /** The id written into the authenticator data, when it differs from the authenticator's. */
  readonly signedId?: Uint8Array;
  /** The id sent as id and rawId, when it differs from the authenticator's. */
  readonly sentId?: Uint8Array;
}

async function registrationCredential(auth: Authenticator, challenge: Uint8Array, shape: RegistrationShape = {}): Promise<Record<string, unknown>> {
  const data = clientData({ type: "webauthn.create", challenge, origin: shape.origin ?? ORIGIN });
  const authenticatorData = await authData({
    rpId: shape.rpId ?? RP_ID,
    flags: shape.flags ?? UP | UV | AT,
    attested: { credentialId: shape.signedId ?? auth.credentialId, cose: auth.cose },
  });
  const id = base64urlEncode(shape.sentId ?? auth.credentialId);
  return {
    id,
    rawId: id,
    type: "public-key",
    response: { clientDataJSON: base64urlEncode(data), attestationObject: base64urlEncode(attestationObject(authenticatorData)), transports: ["internal"] },
    clientExtensionResults: {},
    authenticatorAttachment: "platform",
  };
}

interface AssertionShape {
  readonly origin?: string;
  readonly rpId?: string;
  readonly flags?: number;
  readonly signCount?: number;
  /** The user handle as text, or null to send none. */
  readonly userHandle?: string | null;
  /** Signs with this authenticator instead (a wrong key for the credential id). */
  readonly signer?: Authenticator;
}

async function assertionCredential(auth: Authenticator, challenge: Uint8Array, userId: string, shape: AssertionShape = {}): Promise<Record<string, unknown>> {
  const data = clientData({ type: "webauthn.get", challenge, origin: shape.origin ?? ORIGIN });
  const authenticatorData = await authData({ rpId: shape.rpId ?? RP_ID, flags: shape.flags ?? UP | UV, signCount: shape.signCount ?? 0 });
  const signature = await (shape.signer ?? auth).sign(concat(authenticatorData, await sha256(data)));
  const handle = shape.userHandle === undefined ? userId : shape.userHandle;
  const id = base64urlEncode(auth.credentialId);
  return {
    id,
    rawId: id,
    type: "public-key",
    response: {
      clientDataJSON: base64urlEncode(data),
      authenticatorData: base64urlEncode(authenticatorData),
      signature: base64urlEncode(signature),
      userHandle: handle === null ? null : base64urlEncode(utf8(handle)),
    },
    clientExtensionResults: {},
  };
}

/** A reverified person adds a passkey through the two register routes; returns the verify response. */
async function register(world: World, person: Person, auth: Authenticator, name = "Work laptop"): Promise<Response> {
  await reverified(world, person);
  const { json, cookie } = await options(world, "/passkeys/register/options", person);
  const credential = await registrationCredential(auth, challengeOf(json));
  return world.send("/passkeys/register/verify", { method: "POST", as: person, cookie, body: JSON.stringify({ name, credential }) });
}

/** A browser with no session signs in with the passkey; returns the verify response. */
async function signIn(world: World, auth: Authenticator, userId: string, shape: AssertionShape = {}): Promise<Response> {
  const { json, cookie } = await options(world, "/passkeys/signin/options");
  const credential = await assertionCredential(auth, challengeOf(json), userId, shape);
  return world.send("/passkeys/signin/verify", { method: "POST", cookie, body: JSON.stringify({ credential }) });
}

function jwtSub(token: string): unknown {
  const payload = base64urlDecode(token.split(".")[1]);
  return JSON.parse(new TextDecoder().decode(payload as Uint8Array)).sub;
}

function sessionOf(world: World, sessionId: string) {
  return world.adapter.dump("sessions").find((row) => row.sessionId === sessionId);
}

function tables(world: World): string {
  const names = ["users", "accounts", "sessions", "rateLimits", "authEvents", "passkeys"] as const;
  return JSON.stringify(names.map((name) => world.adapter.dump(name)));
}

describe("passkey routes are in the table only while passkeys are on", () => {
  it("answers not_found on every passkey path, the admin's included, with passkeys off", async () => {
    const world = await createWorld();
    for (const [path, method] of [
      ["/passkeys/register/options", "POST"],
      ["/passkeys/register/verify", "POST"],
      ["/passkeys/signin/options", "POST"],
      ["/passkeys/signin/verify", "POST"],
      ["/passkeys/reverify/options", "POST"],
      ["/passkeys/reverify/verify", "POST"],
      ["/passkeys", "GET"],
      ["/passkeys/rename", "POST"],
      ["/passkeys/remove", "POST"],
      ["/admin/user/passkeys/remove", "POST"],
    ] as const) {
      const response = await world.send(path, { method, as: world.people.A as Person });
      expect(response.status, path).toBe(404);
    }
  });

  it("takes only GET and POST, with no id in a path", async () => {
    const world = await passkeyWorld();
    expect((await world.send("/passkeys/remove", { method: "DELETE" })).status).toBe(405);
    expect((await world.send("/passkeys/some-id", { method: "PATCH" })).status).toBe(404);
    expect((await world.send("/passkeys/signin/options", { method: "GET" })).status).toBe(405);
  });
});

describe("registering a passkey", () => {
  it("gives the creation options and the challenge cookie, and writes nothing", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    await reverified(world, person);
    const before = tables(world);
    const { response, json } = await options(world, "/passkeys/register/options", person);
    expect(tables(world)).toBe(before);
    expect(json).toMatchObject({
      rp: { id: RP_ID },
      user: { id: base64urlEncode(utf8(person.userId)), name: person.login, displayName: "B name" },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      attestation: "none",
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
      excludeCredentials: [],
    });
    expect(challengeOf(json)).toHaveLength(32);
    expect(passkeyCookie(world, response).line).toMatch(/^__Host-evo_passkey=[0-9]+\.[A-Za-z0-9_-]+; Max-Age=120; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  });

  it("stores a verified passkey, uses up the reverification and lists it without its key", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const auth = await newEs256Authenticator();
    const response = await register(world, person, auth);
    expect(response.status).toBe(200);
    const { id } = (await response.clone().json()) as { id: string };
    expectCleared(world, response);
    expect(sessionOf(world, person.sessionId)?.lastVerifiedAt).toBeUndefined();
    const [row] = world.adapter.dump("passkeys");
    expect(row).toMatchObject({ _id: id, userId: person.userId, name: "Work laptop", credentialId: base64urlEncode(auth.credentialId), transports: ["internal"] });
    expect(row?.credentialIdHash).toBe(await credentialIdHash(auth.credentialId));

    const listed = await world.send("/passkeys", { as: person });
    expect(listed.status).toBe(200);
    const text = await listed.text();
    expect(JSON.parse(text)).toEqual({ passkeys: [{ id, name: "Work laptop", createdAt: row?.createdAt, lastUsedAt: null, synced: false }] });
    expect(text).not.toContain(row?.credentialId as string);
    expect(text).not.toContain(row?.publicKey as string);

    // A second passkey needs another reverification, and the options now exclude the first.
    expect((await world.send("/passkeys/register/options", { method: "POST", as: person })).status).toBe(403);
    await reverified(world, person);
    const again = await options(world, "/passkeys/register/options", person);
    expect(again.json.excludeCredentials).toEqual([{ type: "public-key", id: base64urlEncode(auth.credentialId), transports: ["internal"] }]);
  });

  it("refuses without a recent reverification, at options and at verify", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    expect((await world.send("/passkeys/register/options", { method: "POST", as: person })).status).toBe(403);
    await reverified(world, person);
    const { json, cookie } = await options(world, "/passkeys/register/options", person);
    await setLastVerifiedAt(world, person.sessionId, undefined);
    const credential = await registrationCredential(await newEs256Authenticator(), challengeOf(json));
    const response = await world.send("/passkeys/register/verify", { method: "POST", as: person, cookie, body: JSON.stringify({ name: "Laptop", credential }) });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "reverification_required" });
    expectCleared(world, response);
    expect(world.adapter.dump("passkeys")).toHaveLength(0);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["65 characters", "x".repeat(65)],
    ["a control character", "Laptop\u0007"],
    ["not text", 7],
  ])("refuses a name that is %s by name, and invents none", async (_label, name) => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    await reverified(world, person);
    const { json, cookie } = await options(world, "/passkeys/register/options", person);
    const credential = await registrationCredential(await newEs256Authenticator(), challengeOf(json));
    const body = name === undefined ? { credential } : { name, credential };
    const response = await world.send("/passkeys/register/verify", { method: "POST", as: person, cookie, body: JSON.stringify(body) });
    await expectReason(response, "passkey_name");
    expect(world.adapter.dump("passkeys")).toHaveLength(0);
  });

  it("refuses a credential id the authenticator data does not carry, and one over 1,023 bytes", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const auth = await newEs256Authenticator();
    for (const shape of [{ sentId: crypto.getRandomValues(new Uint8Array(16)) }, { sentId: new Uint8Array(1024), signedId: new Uint8Array(1024) }]) {
      await reverified(world, person);
      const { json, cookie } = await options(world, "/passkeys/register/options", person);
      const credential = await registrationCredential(auth, challengeOf(json), shape);
      const response = await world.send("/passkeys/register/verify", { method: "POST", as: person, cookie, body: JSON.stringify({ name: "Laptop", credential }) });
      await expectGeneric(world, response);
    }
    expect(world.logLines.map(([event]) => event)).toEqual(expect.arrayContaining(["passkey.credential_mismatch", "passkey.malformed_input"]));
    expect(world.adapter.dump("passkeys")).toHaveLength(0);
  });

  it("refuses a credential already registered, for this user or another, with a plain reason", async () => {
    const world = await passkeyWorld();
    const auth = await newEs256Authenticator();
    expect((await register(world, world.people.B as Person, auth)).status).toBe(200);
    await expectReason(await register(world, world.people.B as Person, auth), "passkey_exists");
    await expectReason(await register(world, world.people.C as Person, auth), "passkey_exists");
    expect(world.adapter.dump("passkeys")).toHaveLength(1);
  });

  it("refuses a 21st passkey with a plain reason", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    await run(world, async (tx: Transaction) => {
      for (let i = 0; i < 20; i += 1) await tx.insert("passkeys", await passkeyRow(person.userId, tx.now()));
    });
    await reverified(world, person);
    const response = await world.send("/passkeys/register/options", { method: "POST", as: person });
    await expectReason(response, "passkey_limit");
  });

  it("refuses a ceremony whose challenge was made for another session, another purpose, or has expired", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const other = world.people.C as Person;
    const auth = await newEs256Authenticator();
    await reverified(world, person);
    await reverified(world, other);
    const theirs = await options(world, "/passkeys/register/options", other);
    const signin = await options(world, "/passkeys/signin/options");
    const mine = await options(world, "/passkeys/register/options", person);
    world.clock.advance(121 * 1000);
    await reverified(world, person);
    for (const made of [theirs, signin, mine]) {
      const credential = await registrationCredential(auth, challengeOf(made.json));
      const response = await world.send("/passkeys/register/verify", { method: "POST", as: person, cookie: made.cookie, body: JSON.stringify({ name: "Laptop", credential }) });
      await expectGeneric(world, response);
    }
    const credential = await registrationCredential(auth, challengeOf(mine.json));
    await expectGeneric(world, await world.send("/passkeys/register/verify", { method: "POST", as: person, body: JSON.stringify({ name: "Laptop", credential }) }));
    expect(world.adapter.dump("passkeys")).toHaveLength(0);
  });
});

async function passkeyRow(userId: string, now: number): Promise<PasskeyFields> {
  const id = crypto.getRandomValues(new Uint8Array(16));
  return {
    userId,
    credentialId: base64urlEncode(id),
    credentialIdHash: await credentialIdHash(id),
    publicKey: base64urlEncode(new Uint8Array(77)),
    algorithm: -7,
    signCount: 0,
    transports: [],
    backupEligible: false,
    backedUp: false,
    name: "Seeded",
    createdAt: now,
  };
}

describe("signing in with a passkey", () => {
  it("finds a passkey registered through the route and signs its owner in as a provider sign-in does", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const auth = await newEs256Authenticator();
    expect((await register(world, person, auth)).status).toBe(200);

    const before = world.calls.length;
    const { json } = await options(world, "/passkeys/signin/options");
    expect(world.calls.length).toBe(before);
    expect(json).toMatchObject({ rpId: RP_ID, userVerification: "required", allowCredentials: [] });

    const response = await signIn(world, auth, person.userId);
    expect(response.status).toBe(200);
    const body = (await response.clone().json()) as { accessToken: string; expiresAt: number };
    expect(jwtSub(body.accessToken)).toBe(person.userId);
    expect(typeof body.expiresAt).toBe("number");
    const names = response.headers.getSetCookie().map((line) => line.slice(0, line.indexOf("=")));
    expect(names).toEqual(["__Host-evo_session", "__Secure-evo_refresh", "__Host-evo_uat", "__Host-evo_passkey"]);
    expectCleared(world, response);
    const listed = (await (await world.send("/passkeys", { as: person })).json()) as { passkeys: { lastUsedAt: number | null }[] };
    expect(listed.passkeys[0]?.lastUsedAt).toBe(world.clock.now());
  });

  it("refuses a replayed response once the counter has moved, and a response sent again without the cleared cookie", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const auth = await newEs256Authenticator();
    expect((await register(world, person, auth)).status).toBe(200);
    const { json, cookie } = await options(world, "/passkeys/signin/options");
    const credential = await assertionCredential(auth, challengeOf(json), person.userId, { signCount: 5 });
    const body = JSON.stringify({ credential });
    expect((await world.send("/passkeys/signin/verify", { method: "POST", cookie, body })).status).toBe(200);
    await expectGeneric(world, await world.send("/passkeys/signin/verify", { method: "POST", cookie, body }));
    await expectGeneric(world, await world.send("/passkeys/signin/verify", { method: "POST", body }));
    expect(world.logLines.map(([event]) => event)).toEqual(expect.arrayContaining(["passkey.counter_regressed", "passkey.challenge_refused"]));
  });

  it("refuses each failed check with the same answer, logged by its code alone", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const other = world.people.C as Person;
    const auth = await newEs256Authenticator();
    const stranger = await newEs256Authenticator();
    expect((await register(world, person, auth)).status).toBe(200);
    const cases: [string, () => Promise<Response>][] = [
      ["passkey.wrong_origin", () => signIn(world, auth, person.userId, { origin: "https://evil.example.com" })],
      ["passkey.wrong_rp_id", () => signIn(world, auth, person.userId, { rpId: "example.org" })],
      ["passkey.user_not_verified", () => signIn(world, auth, person.userId, { flags: UP })],
      ["passkey.bad_signature", () => signIn(world, auth, person.userId, { signer: stranger })],
      ["passkey.unknown_credential", () => signIn(world, stranger, person.userId)],
      ["passkey.storage_refused", () => signIn(world, auth, person.userId, { userHandle: null })],
      ["passkey.storage_refused", () => signIn(world, auth, other.userId)],
    ];
    for (const [event, attempt] of cases) {
      world.logLines.length = 0;
      await expectGeneric(world, await attempt());
      expect(world.logLines.map(([name]) => name), event).toContain(event);
    }
    const secrets = [base64urlEncode(auth.credentialId), person.userId, world.adapter.dump("passkeys")[0]?.publicKey as string];
    for (const [event] of world.logLines) for (const secret of secrets) expect(event).not.toContain(secret);
    expect(world.adapter.dump("sessions").filter((row) => row.userId === person.userId)).toHaveLength(1);
  });

  it("refuses a banned or deleted user without saying which", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const auth = await newEs256Authenticator();
    expect((await register(world, person, auth)).status).toBe(200);
    await run(world, (tx) => tx.patch("users", person.userId, { bannedAt: tx.now() }));
    await expectGeneric(world, await signIn(world, auth, person.userId));
    await run(world, (tx) => tx.patch("users", person.userId, { bannedAt: undefined, deletedAt: tx.now() }));
    await expectGeneric(world, await signIn(world, auth, person.userId));
  });

  it("counts every verify against passkey_signin for the address, before anything else", async () => {
    const world = await passkeyWorld({ config: { passkeys: { enabled: true }, rateLimits: { passkey_signin: { limit: 2, windowSeconds: 600 } } } });
    for (let i = 0; i < 2; i += 1) await expectGeneric(world, await world.send("/passkeys/signin/verify", { method: "POST", body: "{}" }));
    const limited = await world.send("/passkeys/signin/verify", { method: "POST", body: "{}" });
    expect(limited.status).toBe(429);
    expectCleared(world, limited);
    expect(world.adapter.dump("rateLimits").map((row) => row.key.split(":")[0])).toEqual(["passkey_signin"]);
  });
});

describe("confirming identity with a passkey", () => {
  it("lists only the user's own passkeys and stamps the session's reverification", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const auth = await newEs256Authenticator();
    expect((await register(world, person, auth)).status).toBe(200);
    expect(sessionOf(world, person.sessionId)?.lastVerifiedAt).toBeUndefined();

    const { json, cookie } = await options(world, "/passkeys/reverify/options", person);
    expect(json.allowCredentials).toEqual([{ type: "public-key", id: base64urlEncode(auth.credentialId), transports: ["internal"] }]);
    const credential = await assertionCredential(auth, challengeOf(json), person.userId, { userHandle: null });
    const send = async (pairs: string) => world.send("/passkeys/reverify/verify", { method: "POST", as: person, cookie: pairs, body: JSON.stringify({ credential }) });
    // Without a refresh cookie of this session nothing is stamped (ARC-0121: the answer carries a new token).
    expect((await send(cookie)).status).toBe(401);
    expect(sessionOf(world, person.sessionId)?.lastVerifiedAt).toBeUndefined();
    const response = await send(`${cookie}; ${await refreshCookie(world, person)}`);
    expect(response.status).toBe(200);
    const body = (await response.clone().json()) as { done: boolean; accessToken: string; expiresAt: number };
    expect(Object.keys(body).sort()).toEqual(["accessToken", "done", "expiresAt"]);
    expect(body.done).toBe(true);
    expectCleared(world, response);
    expect(sessionOf(world, person.sessionId)?.lastVerifiedAt).toBe(world.clock.now());
    // TST-0190: the answer's token carries the stamp just written as vat.
    expect(claimsOf(body.accessToken).vat).toBe(Math.floor(world.clock.now() / 1000));
  });

  it("refuses another user's passkey for this session, and a user with none gets no options", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const other = world.people.C as Person;
    const theirs = await newEs256Authenticator();
    expect((await register(world, other, theirs)).status).toBe(200);
    expect((await world.send("/passkeys/reverify/options", { method: "POST", as: person })).status).toBe(400);

    expect((await register(world, person, await newEs256Authenticator())).status).toBe(200);
    const { json, cookie } = await options(world, "/passkeys/reverify/options", person);
    const credential = await assertionCredential(theirs, challengeOf(json), other.userId);
    const pairs = `${cookie}; ${await refreshCookie(world, person)}`;
    await expectGeneric(world, await world.send("/passkeys/reverify/verify", { method: "POST", as: person, cookie: pairs, body: JSON.stringify({ credential }) }));
    expect(sessionOf(world, person.sessionId)?.lastVerifiedAt).toBeUndefined();
  });
});

describe("renaming and removing", () => {
  it("renames the user's own passkey, refuses a bad name by name, and another user's is not found", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const response = await register(world, person, await newEs256Authenticator());
    const { id } = (await response.json()) as { id: string };
    const ok = await world.send("/passkeys/rename", { method: "POST", as: person, body: JSON.stringify({ id, name: "Phone" }) });
    expect(await ok.json()).toEqual({ done: true });
    expect(world.adapter.dump("passkeys")[0]?.name).toBe("Phone");
    await expectReason(await world.send("/passkeys/rename", { method: "POST", as: person, body: JSON.stringify({ id, name: "a\nb" }) }), "passkey_name");
    expect((await world.send("/passkeys/rename", { method: "POST", as: world.people.C as Person, body: JSON.stringify({ id, name: "Mine" }) })).status).toBe(404);
  });

  it("removes after a recent reverification, keeps the reverification, and the passkey no longer signs in", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const auth = await newEs256Authenticator();
    const { id } = (await (await register(world, person, auth)).json()) as { id: string };
    const body = JSON.stringify({ id });
    expect((await world.send("/passkeys/remove", { method: "POST", as: person, body })).status).toBe(403);
    await reverified(world, person);
    const stamp = sessionOf(world, person.sessionId)?.lastVerifiedAt;
    expect((await world.send("/passkeys/remove", { method: "POST", as: world.people.C as Person, body })).status).toBe(403);
    const removed = await world.send("/passkeys/remove", { method: "POST", as: person, body });
    expect(await removed.json()).toEqual({ done: true });
    expect(sessionOf(world, person.sessionId)?.lastVerifiedAt).toBe(stamp);
    expect(world.adapter.dump("passkeys")).toHaveLength(0);
    await expectGeneric(world, await signIn(world, auth, person.userId));
  });

  it("refuses to remove the last way to sign in", async () => {
    const world = await passkeyWorld();
    const person = world.people.B as Person;
    const { id } = (await (await register(world, person, await newEs256Authenticator())).json()) as { id: string };
    await run(world, async (tx) => {
      for (const account of await tx.query("accounts", "by_userId", { eq: [person.userId], limit: 10 })) await tx.delete("accounts", account._id);
    });
    await reverified(world, person);
    const response = await world.send("/passkeys/remove", { method: "POST", as: person, body: JSON.stringify({ id }) });
    expect(response.status).toBe(400);
    expect(world.adapter.dump("passkeys")).toHaveLength(1);
  });
});

describe("the admin's view and removal", () => {
  it("lists a user's passkeys on the user page and removes one, recording the admin", async () => {
    const world = await passkeyWorld();
    const admin = world.people.A as Person;
    const person = world.people.B as Person;
    const { id } = (await (await register(world, person, await newEs256Authenticator())).json()) as { id: string };
    const page = await world.send(`/admin/user?userId=${encodeURIComponent(person.userId)}`, { as: admin });
    const view = (await page.json()) as { passkeys: unknown[] };
    expect(view.passkeys).toEqual([{ id, name: "Work laptop", createdAt: expect.any(Number), lastUsedAt: null, synced: false }]);

    const body = JSON.stringify({ userId: person.userId, passkeyId: id });
    expect((await world.send("/admin/user/passkeys/remove", { method: "POST", as: world.people.C as Person, body })).status).toBe(404);
    const removed = await world.send("/admin/user/passkeys/remove", { method: "POST", as: admin, body });
    expect(await removed.json()).toEqual({ done: true });
    expect(world.adapter.dump("passkeys")).toHaveLength(0);
    expect(world.adapter.dump("authEvents").find((event) => event.type === "passkey_removed")).toMatchObject({ userId: person.userId, actorUserId: admin.userId });
    expect(world.adapter.dump("rateLimits").some((row) => row.key.startsWith("admin_write:"))).toBe(true);
    expect((await world.send("/admin/user/passkeys/remove", { method: "POST", as: admin, body })).status).toBe(404);
  });

  it("refuses a removal on another admin and a malformed body", async () => {
    const world = await passkeyWorld();
    const admin = world.people.A as Person;
    const otherAdmin = world.people.D as Person;
    expect((await world.send("/admin/user/passkeys/remove", { method: "POST", as: admin, body: JSON.stringify({ userId: otherAdmin.userId, passkeyId: "x" }) })).status).toBe(400);
    expect((await world.send("/admin/user/passkeys/remove", { method: "POST", as: admin, body: JSON.stringify({ userId: (world.people.B as Person).userId }) })).status).toBe(400);
  });
});

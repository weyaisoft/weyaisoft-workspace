// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0033 REQ-0056 ARC-0031 IMP-0029
// The secrets loader fromEnv(env, role) of ARC-0031: the one place that reads the EVO_AUTH_* variables listed in the
// config definition, for one role. Each name is written once here and bound to its definition entry at module load;
// a provider's two names come from the naming rule, providerCredentialNames(id) (ARC-0043). It never reads a global
// environment: the caller passes process.env or Convex's. Refusals name the variable and never its value.
//
// fromEnv is synchronous, so the app can pass its result straight into a factory at module load. It refuses every
// fault it can find without Web Crypto. Importing the keys and computing their thumbprints happen once, on first
// use, behind the async publicKeys() and signingKey() methods.
//
// The returned objects keep their values in private class fields, read through members on the prototype, so a
// spread, Object.entries, structuredClone or JSON.stringify copies nothing out, and toJSON, toString and the Node
// inspection hook print [redacted]. Secret material is handed out only by methods, never getters, so no inspection
// option (getters: true included) can run one. Each role has its own class and guard, so a consumer can refuse another
// role's object at run time, and a hand-built look-alike has no private field and fails the guard.
//
// A provider the evoHub() preset made takes no credential variable (ARC-0054): its client id is the origin of the
// app's own publicUrl and it has no secret. fromEnv has no config, so the handler asks bindHubClients for an auth
// object that answers those providers' ids with that client id; isEvoHubProvider, a test of function identity that
// no id or copied property passes, decides which providers they are. Every other provider is read from the
// environment by the naming rule, unchanged.
//
// A provider apple() made computes its client secret from a private key, so its second variable is
// EVO_AUTH_APPLE_PRIVATE_KEY, not EVO_AUTH_APPLE_CLIENT_SECRET (review 15 section 5 c). Which providers those are is
// decided, as for the hub, by function identity (secretVariableOf), never by the id: an app's own oidc() provider with
// the id apple still reads the naming rule's two names. bindHubClients binds those names on the object the handler and
// createAuth read, and providerCredentialNamesOf gives evo-auth check the same names.

import { ENV_VARIABLES, type EnvRole, type EnvVariableDefinition, type ProviderCredentialNames, providerCredentialNames } from "../config/definition.js";
import { isEvoHubProvider, secretVariableOf } from "../providers/oidc.js";
import { bindProviderPattern, bindVariable } from "./bind.js";
import { type Es256PrivateJwk, type Es256PublicJwk, importSigningKey, importVerifyKey, jwkThumbprint, signEs256, verifyEs256 } from "../crypto/ecdsa.js";
import { type Bytes, base64urlDecode } from "../crypto/encoding.js";
import { MIN_MASTER_SECRET_BYTES } from "../crypto/keys.js";

/** The environment the caller passes in: a plain record of strings such as process.env. */
export type SecretsEnv = Readonly<Record<string, string | undefined>>;

/** One refusal: the variable it concerns and what is wrong, never the value. */
export interface SecretsIssue {
  readonly variable: string;
  readonly problem: string;
}

/** Thrown by fromEnv, and the rejection of a key that fails to import. Names variables and problems only. */
export class SecretsError extends Error {
  override readonly name = "SecretsError";
  readonly issues: readonly SecretsIssue[];

  constructor(issues: readonly SecretsIssue[]) {
    super(`Invalid evo-auth secrets: ${issues.map((i) => `${i.variable}: ${i.problem}`).join("; ")}`);
    this.issues = Object.freeze(issues.map((i) => Object.freeze({ ...i })));
  }
}

const MASTER_SECRET = bindVariable(ENV_VARIABLES, "EVO_AUTH_SECRET", ["auth"]);
const PROXY_SECRET = bindVariable(ENV_VARIABLES, "EVO_AUTH_PROXY_SECRET", ["proxy", "auth"]);
const PASSWORD_PEPPER = bindVariable(ENV_VARIABLES, "EVO_AUTH_PASSWORD_PEPPER", ["auth"]);
const SECOND_FACTOR_KEY = bindVariable(ENV_VARIABLES, "EVO_AUTH_SECOND_FACTOR_KEY", ["auth"]);
const SECOND_FACTOR_PREVIOUS_KEY = bindVariable(ENV_VARIABLES, "EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS", ["auth"]);
const SIGNING_KEY = bindVariable(ENV_VARIABLES, "EVO_AUTH_SIGNING_KEY", ["auth"]);
const PUBLIC_KEYS = bindVariable(ENV_VARIABLES, "EVO_AUTH_PUBLIC_KEYS", ["render", "auth"]);
bindProviderPattern(ENV_VARIABLES);

const REDACTED = "[redacted]";
const INSPECT: unique symbol = Symbol.for("nodejs.util.inspect.custom");
/** Only this module can construct a secrets object; a constructor reached through a prototype refuses. */
const TOKEN: unique symbol = Symbol("evo-auth secrets");

function refuseForeignConstruction(token: symbol): void {
  if (token !== TOKEN) throw new TypeError("secrets objects are made only by fromEnv");
}

/** One key of the public set, its kid recomputed as the RFC 7638 thumbprint (a kid member is never read). */
export interface PublicKeyEntry {
  readonly kid: string;
  readonly jwk: Readonly<Es256PublicJwk>;
  readonly key: CryptoKey;
}

/**
 * One entry of the public set as fromEnv validated it: the key members only (kty, crv, x and y), plus removeAfter as
 * written where the entry has one. fromEnv does not check removeAfter; the key module does. Public data only, with
 * no kid: the kid is recomputed wherever a key is read.
 */
export type PublicJwkRecord = Readonly<Es256PublicJwk> & { readonly removeAfter?: unknown };

/** The active private key, imported as a non-extractable ES256 signing key, and its recomputed kid. */
export interface SigningKeyEntry {
  readonly key: CryptoKey;
  readonly kid: string;
}

/** One provider's OAuth credentials. */
export interface ProviderCredentials {
  readonly clientId: string;
  /**
   * The value of the provider's secret variable: its client secret by the naming rule, or for a provider apple() made
   * the private key it signs each exchange's client secret with.
   */
  readonly clientSecret: string;
}

/**
 * The two variables the provider's credentials are read from (ARC-0043): EVO_AUTH_{ID}_CLIENT_ID and
 * EVO_AUTH_{ID}_CLIENT_SECRET, or EVO_AUTH_{ID}_PRIVATE_KEY in place of the secret for a provider apple() made, which
 * secretVariableOf decides by function identity. A TypeError for an id outside the grammar.
 */
export function providerCredentialNamesOf(provider: { readonly id: string }): ProviderCredentialNames {
  return providerCredentialNames(provider.id, secretVariableOf(provider));
}

/**
 * What a provider evoHub() made is given (ARC-0054): the origin of the app's publicUrl as its client id, and no
 * secret, since it is a public client. Internal to this module and exported from no entry point.
 */
interface HubClientCredentials {
  readonly clientId: string;
}

/** Imports the shape-checked public set; a key that fails to import rejects naming the variable. */
async function importPublicKeys(jwks: readonly Es256PublicJwk[]): Promise<readonly PublicKeyEntry[]> {
  const entries: PublicKeyEntry[] = [];
  for (const [index, jwk] of jwks.entries()) {
    try {
      entries.push(Object.freeze({ kid: await jwkThumbprint(jwk), jwk, key: await importVerifyKey(jwk) }));
    } catch {
      throw new SecretsError([{ variable: PUBLIC_KEYS.name, problem: `entry ${index} is not a valid P-256 public key` }]);
    }
  }
  return Object.freeze(entries);
}

/** The fixed message the first-use step signs to prove that the signing key's d belongs to its x and y. */
const KEY_PAIR_CHECK_MESSAGE = "evo-auth signing key pair check";

/**
 * Imports the shape-checked signing key; a key that fails to import rejects naming the variable. Runtimes import
 * through different Web Crypto libraries, and not every one is known to compare d with x and y, so the import is not
 * relied on to refuse a d taken from another key. A signature over a fixed message, verified with the public key
 * imported from the same x and y, proves the pair on every runtime without any curve arithmetic here.
 */
async function importSigning(jwk: Es256PrivateJwk): Promise<SigningKeyEntry> {
  let entry: SigningKeyEntry;
  let pairMatches: boolean;
  try {
    const key = await importSigningKey(jwk);
    const publicKey = await importVerifyKey({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
    const signature = await signEs256(key, KEY_PAIR_CHECK_MESSAGE);
    pairMatches = await verifyEs256(publicKey, signature, KEY_PAIR_CHECK_MESSAGE);
    entry = Object.freeze({ key, kid: await jwkThumbprint(jwk) });
  } catch {
    throw new SecretsError([{ variable: SIGNING_KEY.name, problem: "is not a valid P-256 private key" }]);
  }
  if (!pairMatches) {
    throw new SecretsError([{ variable: SIGNING_KEY.name, problem: "its d does not belong to its x and y" }]);
  }
  return entry;
}

/** Role render: the public key set only, for createGetAuth. */
class RenderSecrets {
  readonly #publicJwks: readonly Es256PublicJwk[];
  readonly #publicRecords: readonly PublicJwkRecord[];
  #publicKeys: Promise<readonly PublicKeyEntry[]> | undefined;

  constructor(token: symbol, publicJwks: readonly Es256PublicJwk[], publicRecords: readonly PublicJwkRecord[]) {
    refuseForeignConstruction(token);
    this.#publicJwks = publicJwks;
    this.#publicRecords = publicRecords;
  }

  /** The validated public set, synchronously: frozen public JWKs with removeAfter where an entry has one. */
  publicJwks(): readonly PublicJwkRecord[] {
    return this.#publicRecords;
  }

  /** The public set, imported on the first call; every call returns the same promise. */
  publicKeys(): Promise<readonly PublicKeyEntry[]> {
    return (this.#publicKeys ??= importPublicKeys(this.#publicJwks));
  }

  static is(value: unknown): value is RenderSecrets {
    return typeof value === "object" && value !== null && #publicJwks in value;
  }

  toJSON(): string {
    return REDACTED;
  }

  toString(): string {
    return REDACTED;
  }

  [INSPECT](): string {
    return REDACTED;
  }
}

/** Role proxy: the proxy secret only, for createAuthProxy. */
class ProxySecrets {
  readonly #proxySecret: Bytes;

  constructor(token: symbol, proxySecret: Bytes) {
    refuseForeignConstruction(token);
    this.#proxySecret = proxySecret;
  }

  /** The decoded proxy secret, a fresh copy on each call. base64urlEncode gives back its one accepted spelling. */
  proxySecret(): Bytes {
    return new Uint8Array(this.#proxySecret);
  }

  static is(value: unknown): value is ProxySecrets {
    return typeof value === "object" && value !== null && #proxySecret in value;
  }

  toJSON(): string {
    return REDACTED;
  }

  toString(): string {
    return REDACTED;
  }

  [INSPECT](): string {
    return REDACTED;
  }
}

interface AuthValues {
  readonly masterSecret: Bytes;
  readonly signingJwk: Es256PrivateJwk;
  readonly publicJwks: readonly Es256PublicJwk[];
  readonly publicRecords: readonly PublicJwkRecord[];
  readonly proxySecret: Bytes | null;
  /** The decoded password pepper (ARC-0100), or null when EVO_AUTH_PASSWORD_PEPPER is not set. */
  readonly passwordPepper: Bytes | null;
  /** The decoded second-factor key (ARC-0111), or null when EVO_AUTH_SECOND_FACTOR_KEY is not set. */
  readonly secondFactorKey: Bytes | null;
  /** The decoded previous second-factor key (REQ-0210), or null when EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is not set. */
  readonly secondFactorPreviousKey: Bytes | null;
  /** The environment fromEnv was given, read again only for provider credentials, by property read. */
  readonly env: object;
}

/**
 * One provider's credentials from env (ARC-0043): its two names, each read as env[name]. Null when both are unset; a
 * SecretsError naming the variable when only one is set or one is empty, as fromEnv refuses a variable a role can do
 * without.
 */
function readProviderCredentials(env: object, names: ProviderCredentialNames): ProviderCredentials | null {
  // Each variable is read once, so the values checked are the values kept.
  const clientId = lookup(env, names.clientId);
  const clientSecret = lookup(env, names.clientSecret);
  if (clientId === undefined && clientSecret === undefined) return null;
  // Both are required once either is set; a provider is left out by removing both. An empty value is refused with
  // the advice fromEnv gives for a variable a role can do without.
  const issues: SecretsIssue[] = [];
  for (const [name, value] of [
    [names.clientId, clientId],
    [names.clientSecret, clientSecret],
  ] as const) {
    if (value === undefined) issues.push({ variable: name, problem: "is not set" });
    else if (value === "") issues.push({ variable: name, problem: "is set but empty; remove it or give it a value" });
  }
  if (issues.length > 0) throw new SecretsError(issues);
  return Object.freeze({ clientId: clientId as string, clientSecret: clientSecret as string });
}

/** What providerCredentials(id) found the first time it was asked: the credentials, null, or the refusal. */
type CredentialsOutcome = ProviderCredentials | null | SecretsError;

/** Role auth: everything, for createAuth and the auth endpoints. */
class AuthSecrets {
  readonly #values: AuthValues;
  #publicKeys: Promise<readonly PublicKeyEntry[]> | undefined;
  #signingKey: Promise<SigningKeyEntry> | undefined;
  readonly #credentials = new Map<string, CredentialsOutcome>();
  /** The ids of the providers evoHub() made, each with its credentials: the app's origin and no secret. */
  readonly #hubClients: ReadonlyMap<string, HubClientCredentials>;
  /** The ids of the providers whose variables are not the naming rule's two (apple()), each with its names. */
  readonly #names: ReadonlyMap<string, ProviderCredentialNames>;

  constructor(
    token: symbol,
    values: AuthValues,
    hubClients: ReadonlyMap<string, HubClientCredentials> = new Map(),
    names: ReadonlyMap<string, ProviderCredentialNames> = new Map(),
  ) {
    refuseForeignConstruction(token);
    this.#values = values;
    this.#hubClients = hubClients;
    this.#names = names;
  }

  /**
   * A new auth object over the same values that answers the given hub providers' ids and reads the given providers'
   * credentials from their own names. Only this module can call it.
   */
  static withBindings(
    token: symbol,
    source: AuthSecrets,
    hubClients: ReadonlyMap<string, HubClientCredentials>,
    names: ReadonlyMap<string, ProviderCredentialNames>,
  ): AuthSecrets {
    refuseForeignConstruction(token);
    return new AuthSecrets(token, source.#values, hubClients, names);
  }

  /** The decoded master secret, the HKDF input for every internal key; a fresh copy on each call. */
  masterSecret(): Bytes {
    return new Uint8Array(this.#values.masterSecret);
  }

  /** The active private key and its kid, imported on the first call; every call returns the same promise. */
  signingKey(): Promise<SigningKeyEntry> {
    return (this.#signingKey ??= importSigning(this.#values.signingJwk));
  }

  /** The public set, imported on the first call; every call returns the same promise. */
  publicKeys(): Promise<readonly PublicKeyEntry[]> {
    return (this.#publicKeys ??= importPublicKeys(this.#values.publicJwks));
  }

  /** The validated public set, synchronously: frozen public JWKs with removeAfter where an entry has one. */
  publicJwks(): readonly PublicJwkRecord[] {
    return this.#values.publicRecords;
  }

  /** The decoded proxy secret, a fresh copy on each call, or null when it is not set. Set means proxy mode. */
  proxySecret(): Bytes | null {
    const secret = this.#values.proxySecret;
    return secret === null ? null : new Uint8Array(secret);
  }

  /**
   * The decoded password pepper (ARC-0100), a fresh copy on each call, or null when EVO_AUTH_PASSWORD_PEPPER is not set.
   * createAuth refuses to start while emailAuth.password is true and this is null. Consumers never log it.
   */
  passwordPepper(): Bytes | null {
    const pepper = this.#values.passwordPepper;
    return pepper === null ? null : new Uint8Array(pepper);
  }
  /**
   * The decoded second-factor key (ARC-0111), a fresh copy on each call, or null when EVO_AUTH_SECOND_FACTOR_KEY is not
   * set. createAuth asks for it only while secondFactor.enabled is true, and refuses to start while it is null. Consumers
   * never log it.
   */
  secondFactorKey(): Bytes | null {
    const key = this.#values.secondFactorKey;
    return key === null ? null : new Uint8Array(key);
  }
  /**
   * The decoded previous second-factor key (REQ-0210, ARC-0111), a fresh copy on each call, or null when
   * EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is not set. createAuth asks for it only while secondFactor.enabled is true;
   * resealSecondFactors asks for it whatever the setting and refuses to run while it is null. Consumers never log it.
   */
  secondFactorPreviousKey(): Bytes | null {
    const key = this.#values.secondFactorPreviousKey;
    return key === null ? null : new Uint8Array(key);
  }


  /**
   * The credentials of the provider `id` (ARC-0031, ARC-0043): EVO_AUTH_{ID}_CLIENT_ID and EVO_AUTH_{ID}_CLIENT_SECRET,
   * read by property read the first time this object is asked for that id. From then on every call for the id gives the
   * same outcome: the same frozen object, null when both variables are unset, or the same SecretsError, naming the
   * missing or empty one, when only one is usable. The outcome is kept on this object only, which fromEnv makes for
   * one createAuth, so nothing is kept between requests where each request builds its own. A TypeError for an id
   * outside the provider id grammar. Consumers never log the result. For a provider evoHub() made, on an object
   * bindHubClients returned, the answer is its client id, the app's origin, with no secret, and no variable is read.
   * For a provider apple() made, on such an object, the second variable is EVO_AUTH_APPLE_PRIVATE_KEY.
   */
  providerCredentials(id: string): ProviderCredentials | null {
    const hub = this.#hubClients.get(id);
    // The one place credentials without a secret leave as ProviderCredentials, the type the routes carry to
    // exchangeCode. #hubClients holds only ids bindHubClients found isEvoHubProvider true for, and refuses an id that
    // another provider in the same list also has, so the route asking for this id has the preset, whose exchange never
    // reads a secret. No other object is answered this way, and no secret is made up.
    if (hub !== undefined) return hub as ProviderCredentials;
    let outcome = this.#credentials.get(id);
    if (outcome === undefined && !this.#credentials.has(id)) {
      try {
        outcome = readProviderCredentials(this.#values.env, this.#names.get(id) ?? providerCredentialNames(id));
      } catch (error) {
        if (!(error instanceof SecretsError)) throw error;
        outcome = error;
      }
      this.#credentials.set(id, outcome);
    }
    if (outcome instanceof SecretsError) throw outcome;
    return outcome ?? null;
  }

  static is(value: unknown): value is AuthSecrets {
    return typeof value === "object" && value !== null && #values in value;
  }

  toJSON(): string {
    return REDACTED;
  }

  toString(): string {
    return REDACTED;
  }

  [INSPECT](): string {
    return REDACTED;
  }
}

for (const type of [RenderSecrets, ProxySecrets, AuthSecrets]) {
  Object.freeze(type.prototype);
  Object.freeze(type);
}

export type { AuthSecrets, ProxySecrets, RenderSecrets };

/**
 * The auth object the handler and createAuth use (ARC-0054): `secrets` itself when every provider in the list reads
 * the naming rule's two variables, otherwise a new auth object over the same values whose providerCredentials answers
 * each evoHub() provider's id with the origin of publicUrl as its client id and no secret, reading no variable for it,
 * and reads each apple() provider's credentials from EVO_AUTH_APPLE_CLIENT_ID and EVO_AUTH_APPLE_PRIVATE_KEY. Every
 * other id is answered from the environment as before. A provider is either only when isEvoHubProvider or
 * secretVariableOf says so; its id alone, or any property an app can set, never makes it one.
 */
export function bindHubClients(secrets: AuthSecrets, providers: readonly unknown[], publicUrl: string): AuthSecrets {
  if (!AuthSecrets.is(secrets)) throw new TypeError("bindHubClients: secrets must be the auth-role object from fromEnv");
  const hubClients = new Map<string, HubClientCredentials>();
  const names = new Map<string, ProviderCredentialNames>();
  const otherIds = new Set<unknown>();
  for (const provider of providers) {
    if (!isEvoHubProvider(provider)) {
      const id = (provider as { readonly id?: unknown } | null)?.id;
      otherIds.add(id);
      if (typeof id === "string" && secretVariableOf(provider) !== "CLIENT_SECRET") names.set(id, providerCredentialNames(id, secretVariableOf(provider)));
      continue;
    }
    hubClients.set((provider as { readonly id: string }).id, Object.freeze({ clientId: new URL(publicUrl).origin }));
  }
  // validateConfig already refuses two providers with one id; this keeps the answer above to the preset alone even
  // for a list it did not check.
  for (const id of hubClients.keys()) {
    if (otherIds.has(id)) throw new TypeError("bindHubClients: a provider evoHub() made shares its id with another provider");
  }
  return hubClients.size === 0 && names.size === 0 ? secrets : frozen(AuthSecrets.withBindings(TOKEN, secrets, hubClients, names));
}

/** True only for an object fromEnv made for role render. */
export function isRenderSecrets(value: unknown): value is RenderSecrets {
  return RenderSecrets.is(value);
}

/** True only for an object fromEnv made for role proxy. */
export function isProxySecrets(value: unknown): value is ProxySecrets {
  return ProxySecrets.is(value);
}

/** True only for an object fromEnv made for role auth. */
export function isAuthSecrets(value: unknown): value is AuthSecrets {
  return AuthSecrets.is(value);
}

/**
 * Fixed-time equality of two byte strings. crypto/digest.ts's timingSafeEqual hashes with Web Crypto and is async,
 * so this loop runs over the longer length with no early exit; a length difference only makes the result false.
 */
function fixedTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

function isCoordinate(value: unknown): value is string {
  return base64urlDecode(value)?.length === 32;
}

/**
 * The shape of a P-256 JWK, without Web Crypto: kty EC, crv P-256, x and y (and d for a private key) each canonical
 * base64url of 32 bytes; alg, when present, ES256 and use, when present, sig. A public key may not hold d. Only the
 * key members are kept, so a kid or removeAfter member is never read. Checking that the point is on the curve, and
 * that d belongs to x and y, needs Web Crypto, which is async, while fromEnv stays synchronous so the app can pass
 * its result to a factory at module load; those checks therefore run in the first-use step, and evo-auth check runs
 * that step before deployment. No curve arithmetic is done here.
 */
function readEcJwk(value: unknown, part: "public"): Es256PublicJwk | null;
function readEcJwk(value: unknown, part: "private"): Es256PrivateJwk | null;
function readEcJwk(value: unknown, part: "public" | "private"): Es256PublicJwk | Es256PrivateJwk | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const j = value as Record<string, unknown>;
  if (j.kty !== "EC" || j.crv !== "P-256" || !isCoordinate(j.x) || !isCoordinate(j.y)) return null;
  if (j.alg !== undefined && j.alg !== "ES256") return null;
  if (j.use !== undefined && j.use !== "sig") return null;
  if (part === "private") {
    return isCoordinate(j.d) ? Object.freeze({ kty: "EC", crv: "P-256", x: j.x, y: j.y, d: j.d }) : null;
  }
  return j.d === undefined ? Object.freeze({ kty: "EC", crv: "P-256", x: j.x, y: j.y }) : null;
}

/** JSON.parse that never lets the parser's message, which can quote the text, escape. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The variable's value, read as env[name] and nothing else; anything other than a string counts as unset. The
 * environment object is never enumerated or asked whether it has a name: Convex's process.env answers a property read
 * with the value but has no own keys, answers `in` with false and gives no property descriptor.
 */
function lookup(env: object, name: string): string | undefined {
  const value: unknown = (env as Record<string, unknown>)[name];
  return typeof value === "string" ? value : undefined;
}

/** Reads variables for one role, collecting every issue; required-ness comes from the definition entry. */
class Reader {
  readonly issues: SecretsIssue[] = [];
  /** The entries publicSet() accepted, with removeAfter as written where present; set only on success. */
  publicRecords: readonly PublicJwkRecord[] | null = null;
  readonly #env: object;
  readonly #role: EnvRole;

  constructor(env: object, role: EnvRole) {
    this.#env = env;
    this.#role = role;
  }

  refuse(variable: string, problem: string): null {
    this.issues.push({ variable, problem });
    return null;
  }

  /**
   * The text; undefined when unset and optional in this role; null (with an issue) when faulty. An empty value is
   * refused with what to do about it: a blank line copied from an env template is the usual way to get one, and
   * removing it is advice only for a variable this role can do without.
   */
  text(name: string, required: boolean, removable = !required): string | null | undefined {
    const value = lookup(this.#env, name);
    if (value === undefined) return required ? this.refuse(name, "is not set") : undefined;
    if (value === "") {
      const advice = removable ? "remove it or give it a value" : "give it a value";
      return this.refuse(name, `is set but empty; ${advice}`);
    }
    return value;
  }

  #required(variable: EnvVariableDefinition): boolean {
    return variable.requiredIn.includes(this.#role);
  }

  /** A secret of base64url text without padding that decodes to at least 32 bytes (REQ-0056). */
  secret(variable: EnvVariableDefinition): Bytes | null | undefined {
    const { name } = variable;
    const value = this.text(name, this.#required(variable));
    if (value === null || value === undefined) return value;
    const bytes = base64urlDecode(value);
    if (bytes === null) return this.refuse(name, "is not base64url text without padding");
    if (bytes.length < MIN_MASTER_SECRET_BYTES) {
      return this.refuse(name, `decodes to fewer than ${MIN_MASTER_SECRET_BYTES} bytes`);
    }
    return bytes;
  }

  /** The public set: a JSON list of at least one P-256 public JWK. */
  publicSet(): readonly Es256PublicJwk[] | null {
    const { name } = PUBLIC_KEYS;
    const value = this.text(name, this.#required(PUBLIC_KEYS));
    if (value === null || value === undefined) return null;
    const list = parseJson(value);
    if (!Array.isArray(list)) return this.refuse(name, "is not a JSON list of ES256 public JWKs");
    if (list.length === 0) return this.refuse(name, "lists no key");
    const jwks: Es256PublicJwk[] = [];
    const records: PublicJwkRecord[] = [];
    for (const [index, item] of list.entries()) {
      const jwk = readEcJwk(item, "public");
      if (jwk === null) return this.refuse(name, `entry ${index} is not an ES256 public JWK`);
      jwks.push(jwk);
      const hasRemoveAfter = Object.hasOwn(item as object, "removeAfter");
      records.push(hasRemoveAfter ? Object.freeze({ ...jwk, removeAfter: (item as { removeAfter: unknown }).removeAfter }) : jwk);
    }
    this.publicRecords = Object.freeze(records);
    return Object.freeze(jwks);
  }

  /** The active private key: an ES256 private JWK as JSON. */
  signingKey(): Es256PrivateJwk | null {
    const { name } = SIGNING_KEY;
    const value = this.text(name, this.#required(SIGNING_KEY));
    if (value === null || value === undefined) return null;
    return readEcJwk(parseJson(value), "private") ?? this.refuse(name, "is not an ES256 private JWK");
  }

  fail(): void {
    if (this.issues.length > 0) throw new SecretsError(this.issues);
  }
}

/** Freezes a secrets object; Object.freeze's Readonly<T> would drop the private fields from its type. */
function frozen<T extends object>(value: T): T {
  Object.freeze(value);
  return value;
}

/**
 * The refusal for a configured provider whose two credential variables are both unset: both named, neither value.
 * createAuth throws it; evo-auth check reports the same pair. `names` are the provider's own
 * (providerCredentialNamesOf), the naming rule's by default.
 */
export function unsetCredentialIssues(id: string, names: ProviderCredentialNames = providerCredentialNames(id)): SecretsIssue[] {
  const problem = `provider ${id} is enabled in the config, so ${names.clientId} and ${names.clientSecret} must both be set`;
  return [
    { variable: names.clientId, problem },
    { variable: names.clientSecret, problem },
  ];
}

/**
 * For evo-auth check, which reads an env file and has no secrets object when another variable is faulty: what
 * providerCredentials(id) would refuse in env, by name. Empty when both variables are usable or both are unset; the
 * values themselves are never returned.
 */
export function providerCredentialIssues(
  env: SecretsEnv,
  id: string,
  names: ProviderCredentialNames = providerCredentialNames(id),
): readonly SecretsIssue[] {
  try {
    readProviderCredentials(env, names);
    return [];
  } catch (error) {
    if (error instanceof SecretsError) return error.issues;
    throw error;
  }
}

/**
 * Reads one role's secrets from env (ARC-0031), synchronously. Role render requires and returns the public key set;
 * role proxy the proxy secret; role auth the master secret, the signing key and the public key set, plus the proxy
 * secret when it is set (proxy mode), the password pepper when it is set (createAuth requires it with passwords on) and the
 * second-factor key when it is set (createAuth requires it with secondFactor.enabled on). fromEnv has no config, so it does not know the provider ids: role auth keeps env
 * and reads a provider's two variables when providerCredentials(id) is first asked for that id (ARC-0043). Role auth refuses a proxy
 * secret, a pepper or a second-factor key or a previous second-factor key that decodes to the same bytes as the master secret, either of them equal to the pepper, and a signing key whose public part is not in the
 * public set. Throws one SecretsError naming every faulty variable and never a value. The result is frozen; its
 * keys are imported on first use.
 */
export function fromEnv(env: SecretsEnv, role: "render"): RenderSecrets;
export function fromEnv(env: SecretsEnv, role: "proxy"): ProxySecrets;
export function fromEnv(env: SecretsEnv, role: "auth"): AuthSecrets;
export function fromEnv(env: SecretsEnv, role: EnvRole): RenderSecrets | ProxySecrets | AuthSecrets {
  if (typeof env !== "object" || env === null) throw new TypeError("fromEnv: env must be an object of strings");
  if (role !== "render" && role !== "proxy" && role !== "auth") {
    throw new TypeError("fromEnv: role must be render, proxy or auth");
  }
  const reader = new Reader(env, role);
  switch (role) {
    case "render": {
      const publicJwks = reader.publicSet();
      reader.fail();
      return frozen(new RenderSecrets(TOKEN, publicJwks!, reader.publicRecords!));
    }
    case "proxy": {
      const proxySecret = reader.secret(PROXY_SECRET);
      reader.fail();
      return frozen(new ProxySecrets(TOKEN, proxySecret!));
    }
    case "auth": {
      const masterSecret = reader.secret(MASTER_SECRET);
      const proxySecret = reader.secret(PROXY_SECRET);
      const passwordPepper = reader.secret(PASSWORD_PEPPER);
      const secondFactorKey = reader.secret(SECOND_FACTOR_KEY);
      const secondFactorPreviousKey = reader.secret(SECOND_FACTOR_PREVIOUS_KEY);
      const signingJwk = reader.signingKey();
      const publicJwks = reader.publicSet();
      if (masterSecret && proxySecret && fixedTimeEqual(masterSecret, proxySecret)) {
        reader.refuse(PROXY_SECRET.name, `decodes to the same bytes as ${MASTER_SECRET.name}; they must differ`);
      }
      if (masterSecret && passwordPepper && fixedTimeEqual(masterSecret, passwordPepper)) {
        reader.refuse(PASSWORD_PEPPER.name, `decodes to the same bytes as ${MASTER_SECRET.name}; they must differ`);
      }
      if (masterSecret && secondFactorKey && fixedTimeEqual(masterSecret, secondFactorKey)) {
        reader.refuse(SECOND_FACTOR_KEY.name, `decodes to the same bytes as ${MASTER_SECRET.name}; they must differ`);
      } else if (passwordPepper && secondFactorKey && fixedTimeEqual(passwordPepper, secondFactorKey)) {
        reader.refuse(SECOND_FACTOR_KEY.name, `decodes to the same bytes as ${PASSWORD_PEPPER.name}; they must differ`);
      }
      // The previous key has the key's rules (REQ-0210). Equal to the current key is accepted: the operator sets it first,
      // while the key still holds the same value, and the checks warn about it.
      if (masterSecret && secondFactorPreviousKey && fixedTimeEqual(masterSecret, secondFactorPreviousKey)) {
        reader.refuse(SECOND_FACTOR_PREVIOUS_KEY.name, `decodes to the same bytes as ${MASTER_SECRET.name}; they must differ`);
      } else if (passwordPepper && secondFactorPreviousKey && fixedTimeEqual(passwordPepper, secondFactorPreviousKey)) {
        reader.refuse(SECOND_FACTOR_PREVIOUS_KEY.name, `decodes to the same bytes as ${PASSWORD_PEPPER.name}; they must differ`);
      }
      if (signingJwk && publicJwks && !publicJwks.some((k) => k.x === signingJwk.x && k.y === signingJwk.y)) {
        reader.refuse(SIGNING_KEY.name, `its public key is not in ${PUBLIC_KEYS.name}`);
      }
      reader.fail();
      return frozen(
        new AuthSecrets(TOKEN, {
          masterSecret: masterSecret!,
          signingJwk: signingJwk!,
          publicJwks: publicJwks!,
          publicRecords: reader.publicRecords!,
          proxySecret: proxySecret ?? null,
          passwordPepper: passwordPepper ?? null,
          secondFactorKey: secondFactorKey ?? null,
          secondFactorPreviousKey: secondFactorPreviousKey ?? null,
          env,
        }),
      );
    }
  }
}

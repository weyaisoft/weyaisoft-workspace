// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0033 REQ-0056 ARC-0031 IMP-0029
// The secrets loader fromEnv(env, role) of ARC-0031: the one place that reads the EVO_AUTH_* variables, for one
// role. The names come from the config definition; this module never spells them. It never reads a global
// environment: the caller passes process.env or Convex's. Refusals name the variable and never its value.
//
// The returned objects keep their values in private class fields, read through getters on the prototype, so a
// spread, Object.entries, structuredClone or JSON.stringify copies nothing out, and toJSON, toString and the Node
// inspection hook print [redacted]. Each role has its own class and guard, so a consumer can refuse another
// role's object at run time, and a hand-built look-alike has no private field and fails the guard.

import { ENV_VARIABLES, PROVIDER_CREDENTIALS, type EnvRole } from "../config/definition.js";
import { timingSafeEqual } from "../crypto/digest.js";
import { type Es256PublicJwk, importSigningKey, importVerifyKey, jwkThumbprint } from "../crypto/ecdsa.js";
import { type Bytes, base64urlDecode } from "../crypto/encoding.js";
import { MIN_MASTER_SECRET_BYTES } from "../crypto/keys.js";

/** The environment the caller passes in: a plain record of strings such as process.env. */
export type SecretsEnv = Readonly<Record<string, string | undefined>>;

/** One refusal: the variable it concerns and what is wrong, never the value. */
export interface SecretsIssue {
  readonly variable: string;
  readonly problem: string;
}

/** Thrown (as a rejection) by fromEnv. Its message and issues name variables and problems only. */
export class SecretsError extends Error {
  override readonly name = "SecretsError";
  readonly issues: readonly SecretsIssue[];

  constructor(issues: readonly SecretsIssue[]) {
    super(`Invalid evo-auth secrets: ${issues.map((i) => `${i.variable}: ${i.problem}`).join("; ")}`);
    this.issues = Object.freeze(issues.map((i) => Object.freeze({ ...i })));
  }
}

// The variable names, taken from the definition by their roles. The master secret and the signing key read the same
// roles, so they are told apart by their order in the definition, where the master secret comes first; the tests
// check each refusal against the documented name, so a reordering fails them.
const NAMED = ENV_VARIABLES.filter((v) => v.provider === undefined);

function onlyName(matches: readonly { readonly name: string }[], what: string): string {
  if (matches.length !== 1) throw new Error(`secrets: the config definition does not list exactly one ${what} variable`);
  return matches[0]!.name;
}

const PUBLIC_KEYS = onlyName(NAMED.filter((v) => v.requiredIn.includes("render")), "public key set");
const PROXY_SECRET = onlyName(NAMED.filter((v) => v.requiredIn.includes("proxy")), "proxy secret");
const AUTH_ONLY = NAMED.filter((v) => v.secret && v.roles.length === 1 && v.roles[0] === "auth");
if (AUTH_ONLY.length !== 2) throw new Error("secrets: the config definition does not list the master secret and signing key");
const MASTER_SECRET = AUTH_ONLY[0]!.name;
const SIGNING_KEY = AUTH_ONLY[1]!.name;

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

/** One provider's OAuth credentials. */
export interface ProviderCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** Role render: the public key set only, for createGetAuth. */
class RenderSecrets {
  readonly #publicKeys: readonly PublicKeyEntry[];

  constructor(token: symbol, publicKeys: readonly PublicKeyEntry[]) {
    refuseForeignConstruction(token);
    this.#publicKeys = publicKeys;
  }

  get publicKeys(): readonly PublicKeyEntry[] {
    return this.#publicKeys;
  }

  static is(value: unknown): value is RenderSecrets {
    return typeof value === "object" && value !== null && #publicKeys in value;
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

  /** The decoded proxy secret, a fresh copy on each read. base64urlEncode gives back its one accepted spelling. */
  get proxySecret(): Bytes {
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
  readonly signingKey: CryptoKey;
  readonly signingKid: string;
  readonly publicKeys: readonly PublicKeyEntry[];
  readonly proxySecret: Bytes | null;
  readonly providers: ReadonlyMap<string, ProviderCredentials>;
}

/** Role auth: everything, for createAuth and the auth endpoints. */
class AuthSecrets {
  readonly #values: AuthValues;

  constructor(token: symbol, values: AuthValues) {
    refuseForeignConstruction(token);
    this.#values = values;
  }

  /** The decoded master secret, the HKDF input for every internal key; a fresh copy on each read. */
  get masterSecret(): Bytes {
    return new Uint8Array(this.#values.masterSecret);
  }

  /** The active private key, imported as a non-extractable ES256 signing key. */
  get signingKey(): CryptoKey {
    return this.#values.signingKey;
  }

  /** The active key's kid, recomputed as its RFC 7638 thumbprint; it is in publicKeys. */
  get signingKid(): string {
    return this.#values.signingKid;
  }

  get publicKeys(): readonly PublicKeyEntry[] {
    return this.#values.publicKeys;
  }

  /** The decoded proxy secret, a fresh copy on each read, or null when it is not set. Set means proxy mode. */
  get proxySecret(): Bytes | null {
    const secret = this.#values.proxySecret;
    return secret === null ? null : new Uint8Array(secret);
  }

  /** The credentials for a provider id, or null when the environment holds none for it. */
  providerCredentials(id: string): ProviderCredentials | null {
    return this.#values.providers.get(id) ?? null;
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

const NOT_A_STRING = Symbol("not a string");

/** The variable's own value; undefined when unset. Inherited properties are never read. */
function lookup(env: object, name: string): string | undefined | typeof NOT_A_STRING {
  if (!Object.hasOwn(env, name)) return undefined;
  const value = (env as Record<string, unknown>)[name];
  if (value === undefined) return undefined;
  return typeof value === "string" ? value : NOT_A_STRING;
}

class Reader {
  readonly issues: SecretsIssue[] = [];

  constructor(private readonly env: object) {}

  refuse(variable: string, problem: string): null {
    this.issues.push({ variable, problem });
    return null;
  }

  /** The variable's text; null (with an issue) when it is required and unset, or is not a string. */
  text(name: string, required: boolean): string | null | undefined {
    const value = lookup(this.env, name);
    if (value === NOT_A_STRING) return this.refuse(name, "is not a string");
    if (value === undefined) return required ? this.refuse(name, "is not set") : undefined;
    return value;
  }

  /** A secret of base64url text without padding that decodes to at least 32 bytes (REQ-0056). */
  secret(name: string, required: boolean): Bytes | null | undefined {
    const value = this.text(name, required);
    if (value === null || value === undefined) return value;
    const bytes = base64urlDecode(value);
    if (bytes === null) return this.refuse(name, "is not base64url text without padding");
    if (bytes.length < MIN_MASTER_SECRET_BYTES) {
      return this.refuse(name, `decodes to fewer than ${MIN_MASTER_SECRET_BYTES} bytes`);
    }
    return bytes;
  }

  /** The public set: a JSON list of ES256 public JWKs, at least one, each kid recomputed. */
  async publicKeys(): Promise<readonly PublicKeyEntry[] | null> {
    const value = this.text(PUBLIC_KEYS, true);
    if (value === null || value === undefined) return null;
    const list = parseJson(value);
    if (!Array.isArray(list)) return this.refuse(PUBLIC_KEYS, "is not a JSON list of ES256 public JWKs");
    if (list.length === 0) return this.refuse(PUBLIC_KEYS, "lists no key");
    const entries: PublicKeyEntry[] = [];
    for (const [index, item] of list.entries()) {
      let entry: PublicKeyEntry;
      try {
        const key = await importVerifyKey(item);
        const { kty, crv, x, y } = item as Es256PublicJwk;
        entry = Object.freeze({ kid: await jwkThumbprint(item), jwk: Object.freeze({ kty, crv, x, y }), key });
      } catch {
        return this.refuse(PUBLIC_KEYS, `entry ${index} is not an ES256 public JWK`);
      }
      entries.push(entry);
    }
    return Object.freeze(entries);
  }

  /** The active private key: an ES256 private JWK as JSON, imported non-extractable, with its recomputed kid. */
  async signingKey(): Promise<{ key: CryptoKey; kid: string } | null> {
    const value = this.text(SIGNING_KEY, true);
    if (value === null || value === undefined) return null;
    const jwk = parseJson(value);
    try {
      return { key: await importSigningKey(jwk), kid: await jwkThumbprint(jwk) };
    } catch {
      return this.refuse(SIGNING_KEY, "is not an ES256 private JWK");
    }
  }

  /** Each provider whose credentials are present: both loads it, neither leaves it out, one alone is refused. */
  providers(): ReadonlyMap<string, ProviderCredentials> {
    const providers = new Map<string, ProviderCredentials>();
    for (const [id, names] of Object.entries(PROVIDER_CREDENTIALS)) {
      const idSet = lookup(this.env, names.clientId) !== undefined;
      const secretSet = lookup(this.env, names.clientSecret) !== undefined;
      if (!idSet && !secretSet) continue;
      const clientId = this.text(names.clientId, true);
      const clientSecret = this.text(names.clientSecret, true);
      if (clientId === "") this.refuse(names.clientId, "is empty");
      if (clientSecret === "") this.refuse(names.clientSecret, "is empty");
      if (clientId && clientSecret) providers.set(id, Object.freeze({ clientId, clientSecret }));
    }
    return providers;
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

/** JSON.parse that never lets the parser's message, which can quote the text, escape. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Reads one role's secrets from env (ARC-0031). Role render requires and returns the public key set; role proxy
 * the proxy secret; role auth the master secret, the signing key, the public key set and the credentials of each
 * provider present in env, plus the proxy secret when it is set (proxy mode). The signing key's public part must be
 * in the public set, and role auth refuses a proxy secret that decodes to the same bytes as the master secret.
 * Rejects with one SecretsError naming every faulty variable and never a value. The result is frozen.
 */
export function fromEnv(env: SecretsEnv, role: "render"): Promise<RenderSecrets>;
export function fromEnv(env: SecretsEnv, role: "proxy"): Promise<ProxySecrets>;
export function fromEnv(env: SecretsEnv, role: "auth"): Promise<AuthSecrets>;
export async function fromEnv(env: SecretsEnv, role: EnvRole): Promise<RenderSecrets | ProxySecrets | AuthSecrets> {
  if (typeof env !== "object" || env === null) throw new TypeError("fromEnv: env must be an object of strings");
  const reader = new Reader(env);
  switch (role) {
    case "render": {
      const publicKeys = await reader.publicKeys();
      reader.fail();
      return frozen(new RenderSecrets(TOKEN, publicKeys!));
    }
    case "proxy": {
      const proxySecret = reader.secret(PROXY_SECRET, true);
      reader.fail();
      return frozen(new ProxySecrets(TOKEN, proxySecret!));
    }
    case "auth": {
      const masterSecret = reader.secret(MASTER_SECRET, true);
      const proxySecret = reader.secret(PROXY_SECRET, false);
      const signing = await reader.signingKey();
      const publicKeys = await reader.publicKeys();
      const providers = reader.providers();
      if (masterSecret && proxySecret && (await timingSafeEqual(masterSecret, proxySecret))) {
        reader.refuse(PROXY_SECRET, `decodes to the same bytes as ${MASTER_SECRET}; they must differ`);
      }
      if (signing && publicKeys && !publicKeys.some((entry) => entry.kid === signing.kid)) {
        reader.refuse(SIGNING_KEY, `its public key is not in ${PUBLIC_KEYS}`);
      }
      reader.fail();
      return frozen(
        new AuthSecrets(TOKEN, {
          masterSecret: masterSecret!,
          signingKey: signing!.key,
          signingKid: signing!.kid,
          publicKeys: publicKeys!,
          proxySecret: proxySecret ?? null,
          providers,
        }),
      );
    }
    default:
      throw new TypeError("fromEnv: role must be render, proxy or auth");
  }
}

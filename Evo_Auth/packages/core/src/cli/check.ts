// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0071 REQ-0074 ARC-0007 ARC-0012 ARC-0023 ARC-0031 IMP-0017 IMP-0042
// evo-auth check (ARC-0023, REQ-0060): loads evo-auth.config.ts and the env file, validates both with the config
// definition, runs the secrets object's first-use step (key import, thumbprints, the on-curve and d-matches checks,
// ARC-0031), compares the local public set with the one published at {publicUrl}/.well-known/jwks.json and, with
// --convex, with the Convex environment's EVO_AUTH_PUBLIC_KEYS (ARC-0007), and prints the callback URLs, the
// client-address mode (ARC-0012) and the cookie mode. Every missing, weak or differing item is named and counted, and
// any one makes the exit code 1. No value of any variable is ever printed: lines name variables, settings, files, kids
// (public thumbprints) and URLs from the config, never what a secret holds. For each oidc() provider it also reads the
// issuer's discovery document and compares it with the config by name (ARC-0043): an endpoint that differs, a
// token_endpoint_auth_methods_supported list without client_secret_basic (the one method oidc() uses) and a document
// that cannot be read are each a problem. A provider made by another copy's oidc() (it carries oidc()'s mark, but
// this copy cannot read its settings) is a problem too, named under the same heading, so no oidc() provider is skipped
// without a word. A provider without the mark, which the app wrote itself whatever its kind, is not compared and not
// reported. Nothing the document says is printed. For a named provider with an issuer template (microsoft()), the
// document's issuer may be that template with its own placeholder or one tenant's value in place of the claim, as
// Microsoft's common, organizations and consumers documents give it. A provider apple() made is asked for
// EVO_AUTH_APPLE_CLIENT_ID and EVO_AUTH_APPLE_PRIVATE_KEY, and the key's value is redacted like any secret.
//
// A provider the evoHub() preset made (ARC-0054) is compared the same way, expecting none in place of
// client_secret_basic among token_endpoint_auth_methods_supported, since it exchanges a code without a secret; a
// document that cannot be read is the same problem as for any oidc() provider, whatever else the config lists. For it
// check asks no EVO_AUTH_{ID}_* variable, prints the exact callback address the hub must list in hub.allowedClients
// (this app's {publicUrl}/{id}/callback, review 14 section 16.3) and says no client secret is needed.
//
// On the hub's own deployment, check prints one warning for each wildcard in hub.allowedClients, naming the domain it
// covers: a wildcard is for a domain the operator owns, and on a shared hosting name it would let every app on that
// host sign in through the hub (review 12 section 10). A warning is a note: it is not a problem and leaves the exit
// code as it was.
//
// Under the config, check prints the fingerprint of organizations.roles (ARC-0082, review 14 section 11 ruling 9): the
// SHA-256 of their canonical JSON (object keys sorted at every level, lists in their order) in base64url, computed from
// the config alone exactly as evo-auth-server check computes it, so an app that verifies tokens with its own copy of the
// config can be compared with the auth server. The report of memberships whose role is gone needs storage and stays in
// evo-auth-server check.
//
// The env file is read, never written. Its variables are the only environment check reads; the running process's own
// environment is not consulted, so the report describes the file the deployments are set from.

import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { runHidden } from "./child.js";
import { convexCli, redactValues } from "./convex.js";
import { DEFAULT_ENV_FILE, STAGED_SIGNING_KEY_VARIABLE, type TargetFile, exists, readAssignments, readText, targetFile } from "./key-file.js";
import type { CliIo } from "./main.js";
import { CONFIG_FILE } from "./templates.js";
import { CLIENT_ADDRESS_MODES, type ClientAddressMode } from "../address/index.js";
import { ENV_VARIABLES, PROVIDER_ID_PATTERN, providerCredentialNames } from "../config/definition.js";
import { type AuthConfig, checkConfig } from "../config/validate.js";
import { parseClientEntry } from "../hub/clients.js";
import { type Es256PrivateJwk, importSigningKey, importVerifyKey, jwkThumbprintSync, signEs256, verifyEs256 } from "../crypto/ecdsa.js";
import { base64urlDecode } from "../crypto/encoding.js";
import { KeysError, PUBLIC_KEYS_VARIABLE, type PublicKeySet, buildJwks, isKeyLive, loadSigningKey, publicSetOf } from "../keys/index.js";
import { type OidcSettings, isEvoHubProvider, oidcMarked, oidcSettingsOf } from "../providers/oidc.js";
import { USER_AGENT, requestJsonObject } from "../providers/request.js";
import { type AuthSecrets, SecretsError, fromEnv, providerCredentialIssues, providerCredentialNamesOf } from "../secrets/index.js";

const PROXY_SECRET_VARIABLE = "EVO_AUTH_PROXY_SECRET";
const PASSWORD_PEPPER_VARIABLE = "EVO_AUTH_PASSWORD_PEPPER";
const SECOND_FACTOR_KEY_VARIABLE = "EVO_AUTH_SECOND_FACTOR_KEY";
const SECOND_FACTOR_PREVIOUS_KEY_VARIABLE = "EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS";
const [PROXY_MODE, CONNECTION_MODE, CONVEX_DEV_MODE] = CLIENT_ADDRESS_MODES;

/** How long check waits for the published JWKS before reporting it unreachable. */
const JWKS_TIMEOUT_MS = 10_000;

/** The operator's order on Convex (ARC-0023): the auth routes read the variables on each request. */
export const CONVEX_ORDER = "On Convex the order is: set the variables, push, then run evo-auth check.";

export const CHECK_USAGE = "Usage: evo-auth check [--file <file>] [--convex]";

/** The exit code for a usage error, as the rest of the command line uses it. */
export const EXIT_USAGE = 2;

/** One missing, weak or differing item: what it concerns and what is wrong, never a value. */
export interface Problem {
  readonly subject: string;
  readonly problem: string;
}

/** The options of check and keys activate, and the plain arguments keys activate takes. */
export interface ParsedArgs {
  readonly envFile: string;
  readonly convex: boolean;
  readonly positional: readonly string[];
}

/** A kid as the command line prints it: an RFC 7638 thumbprint, 43 base64url characters, which may begin with "-". */
const KID_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Reads --file <file>, --convex and up to `positionals` plain arguments. An argument shaped like a kid is a plain
 * argument even when it begins with "-", since a thumbprint can. Returns a message for anything else, or an option
 * given twice; the caller prints it with its usage line and exits 2.
 */
export function parseArgs(args: readonly string[], positionals: number): ParsedArgs | string {
  let envFile: string | undefined;
  let convex = false;
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--file") {
      if (envFile !== undefined) return "--file is given more than once.";
      const value = args[i + 1];
      if (value === undefined || value.startsWith("--")) return "--file needs a value.";
      envFile = value;
      i++;
    } else if (arg === "--convex") {
      if (convex) return "--convex is given more than once.";
      convex = true;
    } else if (arg.startsWith("-") && !KID_SHAPE.test(arg)) {
      return `${arg} is not an option of this command.`;
    } else if (positional.length < positionals) {
      positional.push(arg);
    } else {
      return `${arg} is not expected here.`;
    }
  }
  return { envFile: envFile ?? DEFAULT_ENV_FILE, convex, positional };
}

/** The env file, its text (null when there is none) and its variables. A name assigned twice is refused. */
export interface EnvFile {
  readonly file: TargetFile;
  readonly text: string | null;
  readonly values: ReadonlyMap<string, string>;
}

export function readEnvFile(cwd: string, envFile: string): EnvFile {
  const file = targetFile(cwd, envFile);
  const text = readText(file);
  return { file, text, values: readAssignments(text, file) };
}

const PROVIDER_SECRET_NAME = /^EVO_AUTH_([A-Z][A-Z0-9]{1,31})_(CLIENT_SECRET|PRIVATE_KEY)$/;

/**
 * True for a name the naming rule gives as some provider's client secret (ARC-0043), or as the private key a provider
 * computes its secret from (EVO_AUTH_APPLE_PRIVATE_KEY).
 */
function isProviderSecretName(name: string): boolean {
  const match = PROVIDER_SECRET_NAME.exec(name);
  const id = match?.[1]?.toLowerCase();
  return id !== undefined && PROVIDER_ID_PATTERN.test(id) && providerCredentialNames(id, match?.[2]).clientSecret === name;
}

/**
 * The secret values of the env file, so any text from a child process can be redacted before it is shown: each
 * secret variable of the definition, and every provider client secret the file assigns, whichever provider it is for.
 */
export function secretValues(values: ReadonlyMap<string, string>): string[] {
  const names = ENV_VARIABLES.filter((variable) => variable.secret && variable.provider === undefined).map((variable) => variable.name);
  for (const name of values.keys()) if (isProviderSecretName(name)) names.push(name);
  return names.map((name) => values.get(name)).filter((value): value is string => value !== undefined && value !== "");
}

/** The issues a ConfigError carries, read by shape: the config module may load its own copy of the library. */
function configIssuesOf(error: unknown): readonly Problem[] | null {
  if (!(error instanceof Error) || error.name !== "ConfigError") return null;
  const issues = (error as { issues?: unknown }).issues;
  if (!Array.isArray(issues)) return null;
  const problems: Problem[] = [];
  for (const issue of issues) {
    const { setting, problem } = (issue ?? {}) as { setting?: unknown; problem?: unknown };
    if (typeof setting !== "string" || typeof problem !== "string") return null;
    problems.push({ subject: setting, problem });
  }
  return problems;
}

/** An error's name and code only: its message could quote the file it came from. */
function described(error: unknown): string {
  if (!(error instanceof Error)) return "an error";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? `${error.name} ${code}` : error.name;
}

/** The code Node gives when it cannot run a TypeScript file at all. */
const NO_TYPESCRIPT = "ERR_UNKNOWN_FILE_EXTENSION";

/**
 * Loads evo-auth.config.ts from the folder through Node's own TypeScript type stripping and validates its default
 * export with the config definition. Returns the validated config, or null with every problem found.
 */
export async function loadConfig(cwd: string): Promise<{ readonly config: AuthConfig | null; readonly problems: readonly Problem[] }> {
  const path = join(cwd, CONFIG_FILE);
  if (!exists(path)) {
    return { config: null, problems: [{ subject: CONFIG_FILE, problem: "does not exist in this folder; evo-auth init writes one" }] };
  }
  let loaded: { default?: unknown };
  try {
    loaded = (await import(pathToFileURL(path).href)) as { default?: unknown };
  } catch (error) {
    const issues = configIssuesOf(error);
    if (issues !== null) return { config: null, problems: issues };
    const hint =
      (error as { code?: unknown }).code === NO_TYPESCRIPT
        ? `; Node ${process.version} does not run TypeScript files without a flag: use a Node version the engines field of @evo-auth/core names`
        : "";
    return { config: null, problems: [{ subject: CONFIG_FILE, problem: `could not be loaded (${described(error)})${hint}` }] };
  }
  if (loaded.default === undefined) {
    return { config: null, problems: [{ subject: CONFIG_FILE, problem: "has no default export; it must export default validateConfig({...})" }] };
  }
  const checked = checkConfig(loaded.default);
  if (!checked.ok) return { config: null, problems: checked.issues.map((issue) => ({ subject: issue.setting, problem: issue.problem })) };
  return { config: checked.config, problems: [] };
}

/** The issues of a SecretsError or KeysError as problems; any other error is passed on. */
export function problemsOf(error: unknown): readonly Problem[] {
  if (error instanceof SecretsError) return error.issues.map((issue) => ({ subject: issue.variable, problem: issue.problem }));
  if (error instanceof KeysError) return [{ subject: error.subject, problem: error.problem }];
  throw error;
}

/** The fixed message the pair check signs, as the secrets object's first use does (ARC-0031). */
const KEY_PAIR_CHECK_MESSAGE = "evo-auth signing key pair check";

/** What reading a private key variable gives: the key and its recomputed kid, or the problem with it. */
export type ReadPrivateKey = { readonly jwk: Es256PrivateJwk; readonly kid: string } | { readonly problem: string };

/**
 * Reads a private key variable's text as an ES256 private JWK and proves it the way the secrets object's first use
 * proves the signing key: it must import, and a signature made with it must verify with the public key built from
 * its own x and y, so an off-curve point or a d from another key is refused. Only kty, crv, x, y and d are kept.
 */
export async function readPrivateKey(text: string): Promise<ReadPrivateKey> {
  const notPrivate = { problem: "is not an ES256 private JWK (kty EC, crv P-256, x, y and d of 32 bytes)" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return notPrivate;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return notPrivate;
  const j = parsed as Record<string, unknown>;
  if (base64urlDecode(j.d)?.length !== 32) return notPrivate;
  let kid: string;
  try {
    kid = jwkThumbprintSync({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });
  } catch {
    return notPrivate;
  }
  const jwk: Es256PrivateJwk = { kty: "EC", crv: "P-256", x: j.x as string, y: j.y as string, d: j.d as string };
  let matches: boolean;
  try {
    const key = await importSigningKey(jwk);
    const publicKey = await importVerifyKey({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
    matches = await verifyEs256(publicKey, await signEs256(key, KEY_PAIR_CHECK_MESSAGE), KEY_PAIR_CHECK_MESSAGE);
  } catch {
    return { problem: "is not a valid P-256 private key" };
  }
  return matches ? { jwk, kid } : { problem: "its d does not belong to its x and y" };
}

/** The kids of a public set, each recomputed (buildJwks adds the thumbprint). */
export function kidsOf(set: PublicKeySet): string[] {
  return buildJwks(set).keys.map((key) => key.kid);
}

/** A public set read from somewhere else: its kids, or why they could not be read. */
export type RemoteSet = { readonly kids: readonly string[] } | { readonly problem: string };

/**
 * Reads the JWKS a deployment publishes. Every key must be an ES256 public key served with its own thumbprint as kid,
 * since a verifier looks keys up by kid.
 */
export async function readPublishedJwks(url: string): Promise<RemoteSet> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(JWKS_TIMEOUT_MS) });
  } catch {
    return { problem: "could not be reached" };
  }
  if (!response.ok) return { problem: `answered HTTP ${response.status}` };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { problem: "is not JSON" };
  }
  const keys = typeof body === "object" && body !== null ? (body as { keys?: unknown }).keys : undefined;
  if (!Array.isArray(keys)) return { problem: "is not a JWKS document (it has no keys list)" };
  const kids: string[] = [];
  for (const [index, key] of keys.entries()) {
    const k = (typeof key === "object" && key !== null ? key : {}) as Record<string, unknown>;
    let kid: string;
    try {
      kid = jwkThumbprintSync({ kty: k.kty, crv: k.crv, x: k.x, y: k.y });
    } catch {
      return { problem: `key ${index} is not an ES256 public key` };
    }
    if (k.kid !== kid) return { problem: `key ${index} is not served under its own thumbprint ${kid} as kid` };
    kids.push(kid);
  }
  return { kids };
}

/**
 * Reads the Convex environment's EVO_AUTH_PUBLIC_KEYS through the project's Convex command line (convex env get), the
 * way --convex sets it, and checks it through fromEnv(env, 'render') and publicSetOf. The child's own messages are
 * passed on with every secret of the env file redacted. Convex prints nothing on standard output for a variable that
 * is not set.
 */
export function readConvexSet(cli: string, cwd: string, hide: readonly string[], print: (text: string) => void): RemoteSet {
  const result = runHidden(process.execPath, [cli, "env", "get", PUBLIC_KEYS_VARIABLE], cwd);
  if (result.errorCode !== null || result.status !== 0) {
    const output = redactValues(`${result.stdout}${result.stderr}`, hide).trim();
    if (output !== "") print(output);
    return { problem: "could not be read with the Convex command line (convex env get); fix the Convex error above" };
  }
  const text = result.stdout.replace(/\r?\n$/, "");
  if (text === "") return { problem: "is not set on the Convex deployment" };
  try {
    return { kids: kidsOf(publicSetOf(fromEnv({ [PUBLIC_KEYS_VARIABLE]: text }, "render"))) };
  } catch (error) {
    return { problem: problemsOf(error).map((p) => p.problem).join("; ") };
  }
}

/** How another set differs from the local one, by kid, or null when they hold the same keys. */
export function difference(local: readonly string[], other: readonly string[], localName: string): string | null {
  const lacks = local.filter((kid) => !other.includes(kid));
  const extra = other.filter((kid) => !local.includes(kid));
  const parts: string[] = [];
  if (lacks.length > 0) parts.push(`it lacks ${lacks.map((kid) => `kid ${kid}`).join(", ")}`);
  if (extra.length > 0) parts.push(`it has ${extra.map((kid) => `kid ${kid}`).join(", ")}, which ${localName} lacks`);
  return parts.length > 0 ? parts.join("; ") : null;
}

/** The report check prints: sections of lines, each problem marked and counted. */
export class Report {
  problems = 0;
  readonly #io: CliIo;

  constructor(io: CliIo) {
    this.#io = io;
  }

  heading(text: string): void {
    this.#io.out("");
    this.#io.out(text);
  }

  note(text: string): void {
    this.#io.out(`  ${text}`);
  }

  problem({ subject, problem }: Problem): void {
    this.problems++;
    this.#io.out(`  problem: ${subject}: ${problem}`);
  }
}

/** The comparison of the public sets, as check prints it and keys activate shows it before asking. */
export interface Comparison {
  readonly published: RemoteSet | null;
  readonly convex: RemoteSet | null;
}

export interface CompareOptions {
  readonly localKids: readonly string[];
  readonly localName: string;
  readonly config: AuthConfig | null;
  readonly convexCli: string | null;
  readonly cwd: string;
  readonly hide: readonly string[];
  readonly stagedKid: string | null;
  readonly print: (text: string) => void;
}

/**
 * Prints the comparison of the local public set with the published JWKS (when the config is known) and with the
 * Convex environment's (with --convex), and whether each lists the staged key. A difference or an unreadable set is
 * a problem.
 */
export async function comparePublicSets(report: Report, options: CompareOptions): Promise<Comparison> {
  const { localKids, localName, stagedKid } = options;
  const compare = (where: string, remote: RemoteSet): void => {
    if ("problem" in remote) {
      report.problem({ subject: where, problem: remote.problem });
      return;
    }
    const differs = difference(localKids, remote.kids, localName);
    if (differs === null) report.note(`${where}: the same keys as ${localName}.`);
    else report.problem({ subject: where, problem: `differs from ${localName}: ${differs}` });
    if (stagedKid !== null) {
      report.note(`${where}: ${remote.kids.includes(stagedKid) ? "lists" : "does not list"} the staged key (kid ${stagedKid}).`);
    }
  };
  let published: RemoteSet | null = null;
  if (options.config !== null) {
    const url = `${options.config.publicUrl}/.well-known/jwks.json`;
    published = await readPublishedJwks(url);
    compare(`the JWKS at ${url}`, published);
  } else {
    report.note("The published JWKS is not compared: the config did not load, so its publicUrl is unknown.");
  }
  let convex: RemoteSet | null = null;
  if (options.convexCli !== null) {
    convex = readConvexSet(options.convexCli, options.cwd, options.hide, options.print);
    compare(`the Convex deployment's ${PUBLIC_KEYS_VARIABLE}`, convex);
  }
  return { published, convex };
}

/** Each member of the discovery document check compares, with the option of oidc() it must equal. */
const DISCOVERY_MEMBERS = [
  ["issuer", "issuer"],
  ["authorization_endpoint", "authorizationEndpoint"],
  ["token_endpoint", "tokenEndpoint"],
  ["jwks_uri", "jwksUri"],
  ["userinfo_endpoint", "userinfoEndpoint"],
] as const satisfies readonly (readonly [string, keyof OidcSettings])[];

/** A placeholder in an issuer: an identifier in braces. */
const ISSUER_PLACEHOLDER = /\{[A-Za-z_][A-Za-z0-9_]*\}/;

/**
 * Whether a discovery document's issuer is the provider's issuer template with, in place of its placeholder, a
 * placeholder of the document's own naming (Microsoft writes {tenantid} where the preset's claim is tid) or one value
 * an issuer template accepts (1 to 128 letters, digits, _ or -). False when the provider has no template.
 */
export function matchesIssuerTemplate(listed: unknown, template: string | null): boolean {
  if (template === null || typeof listed !== "string") return false;
  const placeholder = ISSUER_PLACEHOLDER.exec(template);
  if (placeholder === null) return false;
  const before = template.slice(0, placeholder.index);
  const after = template.slice(placeholder.index + placeholder[0].length);
  if (listed.length <= before.length + after.length || !listed.startsWith(before) || !listed.endsWith(after)) return false;
  const middle = listed.slice(before.length, listed.length - after.length);
  return new RegExp(`^${ISSUER_PLACEHOLDER.source}$`).test(middle) || /^[A-Za-z0-9_-]{1,128}$/.test(middle);
}

/** The address of an issuer's discovery document (OpenID Connect Discovery section 4.1). */
export function discoveryUrl(issuer: string): string {
  return `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`;
}

/**
 * Compares an oidc() provider's settings with its issuer's discovery document (ARC-0043). The document is read under
 * the provider request rule (no redirect followed, the 10-second timeout, the 1 MiB cap). Each member that differs
 * from the configured value is a problem naming both; userinfo_endpoint only when the config sets one. A
 * token_endpoint_auth_methods_supported list that is present without client_secret_basic is a problem; an absent one
 * means client_secret_basic, the specification's default. For tokenAuth post the list must be present and list
 * client_secret_post, except for a named provider whose tokenAuth was settled from the provider's own documentation
 * (tokenAuthDocumentedAt, linkedin()): an absent list is accepted for it, and `note` is given a line saying so and
 * why. For a provider that exchanges without a secret
 * (tokenAuth none, the evoHub() preset, ARC-0054) the list must be present and list none. Returns the problems,
 * empty when the document matches.
 */
export async function compareDiscovery(providerId: string, settings: OidcSettings, note: (line: string) => void = () => {}): Promise<Problem[]> {
  const url = discoveryUrl(settings.issuer);
  const subject = `the discovery document of provider ${providerId} (${url})`;
  const document = await requestJsonObject(url, { method: "GET", headers: { Accept: "application/json", "User-Agent": USER_AGENT } });
  if (document === undefined) {
    return [{ subject, problem: "could not be read: it must answer HTTP 200 with a JSON object, with no redirect, within 10 seconds" }];
  }
  const problems: Problem[] = [];
  for (const [member, option] of DISCOVERY_MEMBERS) {
    const configured = settings[option];
    if (configured === null) continue;
    const listed = Object.hasOwn(document, member) ? document[member] : undefined;
    // A named provider with a per-tenant issuer (microsoft()): the document gives the issuer as the template itself,
    // as https://login.microsoftonline.com/{tenantid}/v2.0, or with one tenant's value in it.
    if (member === "issuer" && matchesIssuerTemplate(listed, settings.issuerTemplate ?? null)) continue;
    if (listed !== configured) {
      problems.push({ subject, problem: `${member} ${listed === undefined ? "is missing" : "differs from the config"}; the config's ${option} is ${configured}` });
    }
  }
  const methods = Object.hasOwn(document, "token_endpoint_auth_methods_supported") ? document["token_endpoint_auth_methods_supported"] : undefined;
  if (settings.tokenAuth === "none") {
    // The specification's default for an absent list is client_secret_basic, which a public client cannot use.
    if (!(Array.isArray(methods) && methods.includes("none"))) {
      problems.push({
        subject,
        problem: "token_endpoint_auth_methods_supported does not list none, the method evoHub() uses (no client secret), so sign-in through this provider cannot work",
      });
    }
  } else if (settings.tokenAuth === "post") {
    // An absent list means client_secret_basic alone, so a provider that posts its secret needs the list to name it,
    // unless a preset inside the package settled the method from the provider's own documentation.
    if (methods === undefined && settings.tokenAuthDocumentedAt !== undefined) {
      note(
        `The discovery document of provider ${providerId} lists no token_endpoint_auth_methods_supported. Accepted: this provider's client_secret_post was settled from the provider's own documentation (${settings.tokenAuthDocumentedAt}).`,
      );
    } else if (!(Array.isArray(methods) && methods.includes("client_secret_post"))) {
      problems.push({
        subject,
        problem: "token_endpoint_auth_methods_supported does not list client_secret_post, the method this provider uses, so sign-in through it cannot work",
      });
    }
  } else if (methods !== undefined && !(Array.isArray(methods) && methods.includes("client_secret_basic"))) {
    problems.push({
      subject,
      problem: "token_endpoint_auth_methods_supported does not list client_secret_basic, the only method oidc() uses, so sign-in through this provider cannot work",
    });
  }
  return problems;
}

/** When a key's removeAfter falls: an ISO 8601 date and time in this machine's time zone, with its offset. */
export function whenRemoved(removeAfter: number): string {
  const at = new Date(removeAfter * 1000);
  const two = (n: number): string => String(n).padStart(2, "0");
  const offset = -at.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  const zone = `${sign}${two(Math.floor(Math.abs(offset) / 60))}:${two(Math.abs(offset) % 60)}`;
  const date = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `${date}T${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}${zone}`;
}

/**
 * One warning line for each wildcard entry of hub.allowedClients, naming its position and the domain it covers, in
 * the list's order. The domain comes from the config, never from a variable.
 */
export function wildcardWarnings(config: AuthConfig): string[] {
  return config.hub.allowedClients.flatMap((text, index) => {
    const entry = parseClientEntry(text);
    if (entry?.kind !== "wildcard") return [];
    return [
      `WARNING: hub.allowedClients[${index}] is a wildcard: every site at https://<name>.${entry.domain} may sign in through this hub. Use a wildcard only for a domain you own; a hub on a shared hosting name such as my-hub.vercel.app would otherwise let every app on that host sign in through it.`,
    ];
  });
}

/** JSON with every object's keys sorted, at every level; lists keep their order. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The fingerprint of the roles: the SHA-256 of their canonical JSON, in base64url, as evo-auth-server check prints it. */
export function rolesFingerprint(roles: unknown): string {
  return createHash("sha256").update(canonicalJson(roles)).digest("base64url");
}

/** The client-address mode the deployment runs in: proxy with a proxy secret, otherwise by host and cookie mode. */
function addressMode(proxySecretSet: boolean, convex: boolean, devMode: boolean): ClientAddressMode | null {
  if (proxySecretSet) return PROXY_MODE;
  if (!convex) return CONNECTION_MODE;
  return devMode ? CONVEX_DEV_MODE : null;
}

/** Runs check and returns its exit code: 0 when nothing is missing, weak or different, 1 otherwise, 2 for bad usage. */
export async function check(io: CliIo, args: readonly string[]): Promise<number> {
  const parsed = parseArgs(args, 0);
  if (typeof parsed === "string") {
    io.err(parsed);
    io.err(CHECK_USAGE);
    return EXIT_USAGE;
  }
  const report = new Report(io);
  const cli = parsed.convex ? convexCli(io.cwd) : null;
  const { file, text, values } = readEnvFile(io.cwd, parsed.envFile);
  const hide = secretValues(values);
  const now = Math.floor(Date.now() / 1000);

  io.out(`evo-auth check: ${CONFIG_FILE} and ${file.shown}${cli !== null ? ", compared with the Convex deployment" : ""}. No value is printed.`);
  if (cli !== null) io.out(CONVEX_ORDER);

  report.heading("Config");
  const { config, problems: configProblems } = await loadConfig(io.cwd);
  for (const problem of configProblems) report.problem(problem);
  if (config !== null) {
    report.note(`${CONFIG_FILE} is valid.`);
    report.note(`Organisation roles: fingerprint ${rolesFingerprint(config.organizations.roles)}`);
  }

  report.heading(`Environment (${file.shown})`);
  if (text === null) report.note(`${file.shown} does not exist, so every variable is read as not set.`);
  const variables = Object.fromEntries(values);
  let secrets: AuthSecrets | null = null;
  try {
    secrets = fromEnv(variables, "auth");
  } catch (error) {
    for (const problem of problemsOf(error)) report.problem(problem);
  }
  // Each configured provider's two variables, by the naming rule (ARC-0043), or apple()'s own (its private key in place
  // of the secret): both missing, or one missing or empty.
  for (const provider of config?.providers ?? []) {
    // The evoHub() preset has no credential variables (ARC-0054): its client id is this app's origin.
    if (isEvoHubProvider(provider)) continue;
    const names = providerCredentialNamesOf(provider);
    if (!values.has(names.clientId) && !values.has(names.clientSecret)) {
      report.problem({ subject: `${names.clientId} and ${names.clientSecret}`, problem: `are not set, and the config enables ${provider.id}` });
      continue;
    }
    for (const issue of providerCredentialIssues(variables, provider.id, names)) report.problem({ subject: issue.variable, problem: issue.problem });
  }
  const devMode = config?.cookies.devMode ?? false;
  const proxySecretSet = values.has(PROXY_SECRET_VARIABLE);
  if (cli !== null && !proxySecretSet && !devMode) {
    report.problem({
      subject: PROXY_SECRET_VARIABLE,
      problem: "is not set; on Convex, outside the development cookie mode, every auth route answers unavailable until it is set",
    });
  }
  // Passwords need their pepper (ARC-0098): createAuth refuses to start without it while emailAuth.password is true.
  if (config?.emailAuth.password === true && !values.has(PASSWORD_PEPPER_VARIABLE)) {
    report.problem({ subject: PASSWORD_PEPPER_VARIABLE, problem: "is not set, and the config turns on emailAuth.password; evo-auth init generates it" });
  }
  // Two-step sign-in needs its key (ARC-0111): createAuth refuses to start without it while secondFactor.enabled is true.
  if (config?.secondFactor.enabled === true && !values.has(SECOND_FACTOR_KEY_VARIABLE)) {
    report.problem({ subject: SECOND_FACTOR_KEY_VARIABLE, problem: "is not set, and the config turns on secondFactor.enabled; evo-auth init generates it" });
  }
  // While the second-factor key is being replaced (REQ-0210, ARC-0111): a warning naming the variable and never a value,
  // which leaves the exit code as it was. The env file cannot say how many rows are still under the old key; the reseal does.
  if (values.has(SECOND_FACTOR_PREVIOUS_KEY_VARIABLE)) {
    report.note(previousKeyWarning(values.get(SECOND_FACTOR_PREVIOUS_KEY_VARIABLE) === values.get(SECOND_FACTOR_KEY_VARIABLE)));
  }
  if (secrets !== null) report.note("Every variable the auth deployment reads is set and well formed.");

  report.heading("Keys");
  let activeKid: string | null = null;
  if (secrets !== null) {
    const firstUse: Problem[] = [];
    await secrets.signingKey().catch((error: unknown) => firstUse.push(...problemsOf(error)));
    await secrets.publicKeys().catch((error: unknown) => firstUse.push(...problemsOf(error)));
    if (firstUse.length === 0) {
      try {
        activeKid = (await loadSigningKey(secrets)).kid;
      } catch (error) {
        firstUse.push(...problemsOf(error));
      }
    }
    for (const problem of firstUse) report.problem(problem);
  } else {
    report.note("The keys are not imported: the variables above must be fixed first.");
  }
  let localSet: PublicKeySet | null = null;
  try {
    localSet = publicSetOf(secrets ?? fromEnv(variables, "render"));
  } catch (error) {
    // A fault in the variable itself is already reported above, where the auth role read it.
    if (secrets !== null) for (const problem of problemsOf(error)) report.problem(problem);
  }
  let stagedKid: string | null = null;
  const stagedText = values.get(STAGED_SIGNING_KEY_VARIABLE);
  if (stagedText !== undefined) {
    const staged = await readPrivateKey(stagedText);
    if ("problem" in staged) report.problem({ subject: STAGED_SIGNING_KEY_VARIABLE, problem: staged.problem });
    else stagedKid = staged.kid;
  }
  let localKids: string[] | null = null;
  if (localSet !== null) {
    localKids = kidsOf(localSet);
    for (const [index, record] of localSet.entries()) {
      const kid = localKids[index]!;
      const roles: string[] = [];
      if (kid === activeKid) roles.push("active");
      if (kid === stagedKid) roles.push("staged");
      if (record.removeAfter !== undefined) roles.push(`retiring, removeAfter ${whenRemoved(record.removeAfter)}`);
      report.note(`${PUBLIC_KEYS_VARIABLE} lists kid ${kid}${roles.length > 0 ? ` (${roles.join("; ")})` : ""}.`);
      if (!isKeyLive(record, now)) {
        report.problem({
          subject: PUBLIC_KEYS_VARIABLE,
          problem: `kid ${kid} is past its removeAfter (${whenRemoved(record.removeAfter!)}); remove that entry`,
        });
      }
    }
    if (stagedKid !== null) {
      const staged = localSet[localKids.indexOf(stagedKid)];
      if (staged === undefined) {
        report.problem({
          subject: STAGED_SIGNING_KEY_VARIABLE,
          problem: `its kid ${stagedKid} is not in ${PUBLIC_KEYS_VARIABLE}, so it can never be activated; remove the ${STAGED_SIGNING_KEY_VARIABLE} line`,
        });
      } else if (!isKeyLive(staged, now)) {
        report.problem({
          subject: STAGED_SIGNING_KEY_VARIABLE,
          problem: `kid ${stagedKid} is past its removeAfter (${whenRemoved(staged.removeAfter!)}), so the rollback to it has closed; remove the ${STAGED_SIGNING_KEY_VARIABLE} line and that key's entry in ${PUBLIC_KEYS_VARIABLE} (the next keys rotate does both)`,
        });
      }
    }
  }

  report.heading("Public key sets");
  if (localKids !== null) {
    await comparePublicSets(report, { localKids, localName: file.shown, config, convexCli: cli, cwd: io.cwd, hide, stagedKid, print: io.err });
  } else {
    report.note(`Not compared: ${PUBLIC_KEYS_VARIABLE} in ${file.shown} must be fixed first.`);
  }

  const oidcProviders = (config?.providers ?? []).flatMap((provider) => {
    const settings = oidcSettingsOf(provider);
    return settings === null && !oidcMarked(provider) ? [] : [{ id: provider.id, settings, hub: isEvoHubProvider(provider) }];
  });
  if (oidcProviders.length > 0) {
    report.heading("OpenID Connect discovery");
    for (const { id, settings, hub } of oidcProviders) {
      if (settings === null) {
        report.problem({
          subject: `provider ${id}`,
          problem:
            "its discovery document was not compared: oidc() made it but this command cannot read its settings, which happens when evo-auth.config.ts imports another copy of @evo-auth/core than the one running evo-auth check",
        });
        continue;
      }
      const problems = await compareDiscovery(id, settings, (line) => report.note(line));
      for (const problem of problems) report.problem(problem);
      if (problems.length === 0) report.note(`The discovery document of provider ${id} (${discoveryUrl(settings.issuer)}) matches the config.`);
      // These two hold whether or not the hub answered: they come from the config alone (ARC-0054).
      if (hub && config !== null) {
        report.note(`Provider ${id} is the shared sign-in server: it must list this app's exact callback address in hub.allowedClients: ${config.publicUrl}/${id}/callback`);
        report.note(`Provider ${id} needs no client secret: this app signs in to it as a public client, with its origin as the client id.`);
      }
    }
  }

  report.heading("Deployment");
  if (config !== null) {
    for (const line of wildcardWarnings(config)) report.note(line);
    for (const provider of config.providers) {
      // The shared sign-in server's callback address was printed above, as the entry its hub.allowedClients needs.
      if (isEvoHubProvider(provider)) continue;
      report.note(`Register this callback URL with ${provider.label}: ${config.publicUrl}/${provider.id}/callback`);
      if (provider.id === "github") {
        report.note("WARNING: wildcard redirect matching must be off on the GitHub OAuth app. Register exactly the callback URL above.");
      }
    }
  }
  const mode = addressMode(proxySecretSet, cli !== null, devMode);
  report.note(`Client-address mode: ${mode ?? `none (every auth route answers unavailable until ${PROXY_SECRET_VARIABLE} is set)`}`);
  report.note(`Development cookie mode: ${config === null ? "unknown (the config did not load)" : devMode ? "on" : "off"}`);

  io.out("");
  if (report.problems === 0) {
    io.out("check found no problems.");
    return 0;
  }
  io.out(`check found ${report.problems} problem${report.problems === 1 ? "" : "s"}.`);
  return 1;
}

/**
 * The warning both checks print while EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is set (REQ-0210; review 20 section 11 R4): the
 * variable named and never a value. Equal to the key is the first step of a rotation, worded so.
 */
export function previousKeyWarning(equalToKey: boolean): string {
  return equalToKey
    ? `WARNING: ${SECOND_FACTOR_PREVIOUS_KEY_VARIABLE} is set to the same value as ${SECOND_FACTOR_KEY_VARIABLE}: a rotation has started. Set ${SECOND_FACTOR_KEY_VARIABLE} to a new value, run the reseal until it reports 0 and 0, then remove ${SECOND_FACTOR_PREVIOUS_KEY_VARIABLE}.`
    : `WARNING: ${SECOND_FACTOR_PREVIOUS_KEY_VARIABLE} is set: the second-factor key is being replaced. Run the reseal until it reports 0 and 0, then remove ${SECOND_FACTOR_PREVIOUS_KEY_VARIABLE}.`;
}

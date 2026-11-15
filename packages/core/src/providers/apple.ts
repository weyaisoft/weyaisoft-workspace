// SPDX-License-Identifier: MIT
// apple() (ARC-0107, REQ-0173): Sign in with Apple on the web, an oidc() provider with Apple's settings written out.
// The issuer is https://appleid.apple.com, and the authorize, token and JWKS endpoints are those of Apple's discovery
// document (https://appleid.apple.com/.well-known/openid-configuration, read 2026-11-14), which lists
// client_secret_post as the only token endpoint authentication method. Nothing is discovered at run time; evo-auth
// check compares them with the document.
//
// Its rules beyond oidc() (review 15 section 3, and section 5 c):
//   1. The client secret is an ES256-signed JWT made for each exchange (Apple's "Creating a client secret",
//      https://developer.apple.com/documentation/accountorganizationaldatasharing/creating-a-client-secret, read
//      2026-11-14): header alg ES256 and kid the key id; claims iss the team id, iat now, exp five minutes on (Apple
//      allows up to six months), aud https://appleid.apple.com and sub the client id (the Services ID). It is signed
//      with the private key Apple gives as a .p8 file (PKCS#8, P-256), read from EVO_AUTH_APPLE_PRIVATE_KEY, and sent
//      in the form body with client_id. The team id and key id are not secret, so they are options; the credentials
//      reader returns the client id (EVO_AUTH_APPLE_CLIENT_ID) and the key, and never EVO_AUTH_APPLE_CLIENT_SECRET.
//   2. It asks for the name and email scopes, so the authorize request carries response_mode=form_post, which Apple
//      requires whenever a scope is asked for ("Incorporating Sign in with Apple into other platforms",
//      https://developer.apple.com/documentation/signinwithapple/incorporating-sign-in-with-apple-into-other-platforms,
//      read 2026-11-14), and Apple answers with a POST to the callback, which core hands over to the GET one.
//   3. Apple sends the user's name only on the first sign-in, as {"name":{"firstName","lastName"},"email"} in the posted
//      user field, and never in the id_token. The display name is read from that field when it is there; on a later
//      sign-in without it, core's sign-in stores the login (the email) as the display name, as for any provider that
//      gives no name.
//   4. Apple has no username claim, so login is the email (a private relay address when the user hides theirs).
//   5. It carries Apple's logo-only artwork (logos.ts).
// The private key is a secret: it is never logged and never put in an error message.

import { base64urlEncode, utf8 } from "../crypto/encoding.js";
import { signEs256 } from "../crypto/ecdsa.js";
import type { ProviderCredentials } from "../secrets/index.js";
import { APPLE_ICON } from "./logos.js";
import { oidcPreset } from "./oidc.js";
import { optionChecks } from "./options.js";
import type { OidcProvider } from "./types.js";

/** The options of apple(). Neither is secret. */
export interface AppleOptions {
  /** The 10-character Team ID of the Apple Developer account. */
  readonly teamId: string;
  /** The 10-character Key ID of the Sign in with Apple private key in EVO_AUTH_APPLE_PRIVATE_KEY. */
  readonly keyId: string;
}

/** The endpoints apple() talks to, by oidc() option name. */
export interface AppleEndpoints {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
}

/** Apple's issuer, as its discovery document gives it, and the audience of the client secret. */
export const APPLE_ISSUER = "https://appleid.apple.com";

/** Apple's endpoints, as its discovery document gives them. */
export const APPLE_ENDPOINTS: AppleEndpoints = Object.freeze({
  authorizationEndpoint: "https://appleid.apple.com/auth/authorize",
  tokenEndpoint: "https://appleid.apple.com/auth/token",
  jwksUri: "https://appleid.apple.com/auth/keys",
});

/** How long each client secret lives, in seconds: one exchange's worth. */
export const APPLE_SECRET_SECONDS = 300;

const OPTIONS = ["teamId", "keyId"] as const;
const ENDPOINTS = ["authorizationEndpoint", "tokenEndpoint", "jwksUri"] as const;
/** A Team ID or Key ID: 10 upper-case letters or digits. */
const APPLE_ID = /^[A-Z0-9]{10}$/;
/** The variable the key is read from, as errors name it. */
const KEY_VARIABLE = "EVO_AUTH_APPLE_PRIVATE_KEY";
const KEY_REFUSED = `apple(): ${KEY_VARIABLE} is not the PKCS#8 P-256 private key of a .p8 file`;

/**
 * The DER bytes of the private key as written in the variable: the .p8 file's text, with its BEGIN and END lines,
 * whose line breaks may be real or written as \n, or the base64 between them alone. Null when it is neither.
 */
function keyBytes(text: string): Uint8Array<ArrayBuffer> | null {
  const body = text
    .replace(/\\n/g, "\n")
    .replace(/^\s*-----BEGIN PRIVATE KEY-----/, "") // pragma: allowlist secret (the PEM label the parser strips, not a key)
    .replace(/-----END PRIVATE KEY-----\s*$/, "")
    .replace(/\s+/g, "");
  if (body === "" || !/^[A-Za-z0-9+/]+={0,2}$/.test(body) || body.length % 4 !== 0) return null;
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The private key, imported for signing only and not extractable; a TypeError naming the variable, never its value. */
async function importKey(text: string): Promise<CryptoKey> {
  const bytes = keyBytes(text);
  if (bytes === null) throw new TypeError(KEY_REFUSED);
  try {
    return await crypto.subtle.importKey("pkcs8", bytes, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  } catch {
    throw new TypeError(KEY_REFUSED);
  }
}

/** The name in Apple's posted user field: firstName and lastName joined by a space, or undefined when it has neither. */
function postedName(user: Readonly<Record<string, unknown>>): string | undefined {
  const name = user["name"];
  if (name === null || typeof name !== "object" || Array.isArray(name)) return undefined;
  const parts = [(name as Record<string, unknown>)["firstName"], (name as Record<string, unknown>)["lastName"]];
  const joined = parts.filter((part): part is string => typeof part === "string" && part.trim() !== "").map((part) => part.trim()).join(" ");
  return joined === "" ? undefined : joined;
}

/**
 * Builds the Apple provider against the given endpoints, for the caller named in errors, keeping Apple's issuer, the
 * client secret's audience and every other rule. apple() passes Apple's own endpoints; the provider tests pass a fake's.
 * Not exported from the provider module's index or the package.
 */
export function appleAt(caller: string, endpoints: AppleEndpoints, options: unknown): OidcProvider {
  const checks = optionChecks(caller);
  const given = checks.readPlain("options", options, OPTIONS);
  for (const option of OPTIONS) {
    const value = given[option];
    if (typeof value !== "string" || !APPLE_ID.test(value)) throw checks.fault(option, "must be the 10 upper-case letters or digits Apple gives");
  }
  const teamId = given["teamId"] as string;
  const keyId = given["keyId"] as string;
  const at = checks.readPlain("endpoints", endpoints, ENDPOINTS);
  const settings = Object.create(null) as Record<string, unknown>;
  settings["id"] = "apple";
  settings["label"] = "Apple";
  settings["issuer"] = APPLE_ISSUER;
  for (const name of ENDPOINTS) settings[name] = at[name];
  settings["scopes"] = ["openid", "name", "email"];
  settings["profile"] = { login: "email" };
  settings["tokenAuth"] = "post";

  // The client secret for one exchange: a JWT signed with the team's key, for this client, made now.
  const clientSecret = async (credentials: ProviderCredentials, nowSeconds: number): Promise<string> => {
    const key = await importKey(credentials.clientSecret);
    const part = (value: unknown): string => base64urlEncode(utf8(JSON.stringify(value)));
    const header = part({ alg: "ES256", kid: keyId });
    const claims = part({ iss: teamId, iat: nowSeconds, exp: nowSeconds + APPLE_SECRET_SECONDS, aud: APPLE_ISSUER, sub: credentials.clientId });
    const input = `${header}.${claims}`;
    return `${input}.${base64urlEncode(await signEs256(key, input))}`;
  };

  return oidcPreset(checks, settings, {
    otherIssuers: [],
    reauthenticate: "login",
    hostedDomain: null,
    selectAccount: false,
    icon: APPLE_ICON,
    clientSecret,
    secretVariable: "PRIVATE_KEY",
    responseMode: "form_post",
    postedUserName: postedName,
  });
}

/**
 * The provider for Sign in with Apple. Its endpoints are fixed, so a config cannot point it elsewhere. Throws a
 * TypeError naming the option, never its value, for an option it does not take or a teamId or keyId that is not 10
 * upper-case letters or digits.
 */
export function apple(options: AppleOptions): OidcProvider {
  return appleAt("apple", APPLE_ENDPOINTS, options);
}

<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0094 ARC-0040 ARC-0043 IMP-0057 -->
# Sign-in providers

A provider is the object in `providers` that knows how to talk to one sign-in service. `github()` makes one. You can also write your own, for a service EVO_AUTH does not ship, and list it beside `github()`. This page says what the object holds, what EVO_AUTH does around it, and where its client id and secret go.

## What a provider object is

A provider is a plain object with exactly six members. Its type is `Provider`, exported from `@evo-auth/core`.

| Member | Type | What it is |
| --- | --- | --- |
| `id` | text | The provider's name in URLs and variable names. See [The id](#the-id). |
| `kind` | `"oauth2"` or `"oidc"` | The protocol family. |
| `label` | text | The text on the sign-in button, such as `Acme`. Not empty, no control characters. |
| `authorizationUrl` | `(input) => string` | Builds the URL the browser is sent to at the provider. Synchronous. |
| `exchangeCode` | `(input) => Promise<result>` | Swaps the code from the callback for an access token. |
| `fetchProfile` | `(tokens) => Promise<result>` | Reads who signed in, with that access token. |

`validateConfig` checks every provider, whichever way it was made: the id, the label, that `kind` is one of the two values, that the three functions are functions, and that no two providers share an id. Each refusal names the provider by its place in the list, and by its id once the id is valid. The object must be a plain object whose members are its own data properties: a class instance, a getter or any seventh member is refused. `validateConfig` copies the members into a new frozen object, so changing your object afterwards changes nothing.

## The three functions

`authorizationUrl` receives `{ clientId, state, codeChallenge, redirectUri, reauthenticate }` and returns the authorize URL as absolute URL text. Put `state`, `codeChallenge` with `code_challenge_method=S256`, and `redirectUri` on it. `reauthenticate` is `true` when the user is confirming who they are before a sensitive action, such as deleting their account. Turn it into your provider's way of asking again, if it has one: `github()` adds `prompt=select_account`. If it has none, ignore it; the round trip then proves the user still controls the provider account, not that they typed a password just now.

`exchangeCode` receives `{ code, codeVerifier, redirectUri, credentials }`, where `credentials` is `{ clientId, clientSecret }`, your provider's own pair. Send `redirectUri` and `codeVerifier` to the token endpoint. Return `{ ok: true, tokens: { accessToken } }`, or `{ ok: false, error }` with `error` set to `new AuthError("oauth_failed")`.

`fetchProfile` receives `{ accessToken }`. Return `{ ok: true, profile }` or the same failure. `profile` is:

| Field | Required | What it is |
| --- | --- | --- |
| `providerUserId` | yes | The provider's stable id for the account, as text of 1 to 255 characters. Sign-in finds the user by this id and the provider's id, never by email. |
| `login` | no | The account's handle. |
| `name` | no | The display name. |
| `avatarUrl` | no | A picture URL. |

`login`, `name` and `avatarUrl` are cut and filtered by the same rules as the access token's claims before anything is stored.

## What EVO_AUTH keeps to itself

Your provider is your code, and it is trusted for its own logic. It gets the inputs above and its own credentials, and nothing else: no storage, cookie, session, master secret or other provider's credentials. EVO_AUTH makes the state and the PKCE verifier, seals the attempt into the sign-in cookie, checks the state when the browser comes back, completes the sign-in and makes the session, whatever the provider does.

A provider function that throws, returns a promise that rejects, or returns anything other than the shapes above ends the sign-in with `oauth_failed`. No session is made, and one log line names the event, `oauth.provider_failed`, and nothing the provider said. Only the documented members of a result are read. EVO_AUTH does not time your provider's requests out, so give each one its own timeout, as the example below does with `AbortSignal.timeout`. Refuse redirects on any request that carries the client secret or the access token (`redirect: "error"`), so neither is sent on to another address.

## The id

An id is a lower-case letter followed by 1 to 31 lower-case letters or digits: `github` and `acme` are ids, `Acme`, `a`, `acme-id` and a 33-character name are not. The id is used in two places:

- The callback URL, `{publicUrl}/{id}/callback`. Register exactly this URL with the provider. `evo-auth check` prints it.
- The names of the two variables below.

## The client id and secret

Each provider's credentials are two environment variables, named from its id in upper case:

| Variable | Holds |
| --- | --- |
| `EVO_AUTH_{ID}_CLIENT_ID` | The client id the provider gave you. |
| `EVO_AUTH_{ID}_CLIENT_SECRET` | The client secret. |

`github()` reads `EVO_AUTH_GITHUB_CLIENT_ID` and `EVO_AUTH_GITHUB_CLIENT_SECRET`. A provider with id `acme` reads `EVO_AUTH_ACME_CLIENT_ID` and `EVO_AUTH_ACME_CLIENT_SECRET`.

Set both where the auth endpoints run, and nowhere else. On Convex that is the deployment's environment (see [Variables](convex.md#variables)); on another host it is the environment of the process that calls `createAuth`. The app server's render and proxy roles never read them. Locally, keep them in `.env.local`, which `evo-auth init` makes sure git ignores.

Only the auth role reads them: `fromEnv(env, "auth")` gives an object whose `providerCredentials(id)` reads the two variables the first time it is asked for that id. `createAuth` asks for every provider in `providers` and refuses to start when both variables of one are missing, naming both, or when only one is set or one is empty, naming that one. No value is ever printed. `evo-auth init` writes both variables, empty, into `.env.example` for each provider of the config it writes, and `evo-auth check` reports any that is missing by name.

## Example

A provider for a service that speaks OAuth 2 with PKCE and has a user-info endpoint. It sends the client credentials in the token request body, as this service asks.

```ts mount=node
import { AuthError, validateConfig, type Provider } from "@evo-auth/core";

const AUTHORIZE_URL = "https://id.acme.example/oauth/authorize";
const TOKEN_URL = "https://id.acme.example/oauth/token";
const USERINFO_URL = "https://id.acme.example/oauth/userinfo";

const failed = { ok: false, error: new AuthError("oauth_failed") } as const;

/** One request that must answer 200 with a JSON object; null for anything else, a timeout included. */
async function jsonObject(url: string, init: RequestInit): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (response.status !== 200) return null;
    const body: unknown = await response.json();
    return body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const acme: Provider = {
  id: "acme",
  kind: "oauth2",
  label: "Acme",
  authorizationUrl({ clientId, state, codeChallenge, redirectUri, reauthenticate }) {
    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", "profile");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    if (reauthenticate) url.searchParams.set("prompt", "login");
    return url.href;
  },
  async exchangeCode({ code, codeVerifier, redirectUri, credentials }) {
    const body = await jsonObject(TOKEN_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
      }),
    });
    const accessToken = body?.["access_token"];
    return typeof accessToken === "string" && accessToken !== "" ? { ok: true, tokens: { accessToken } } : failed;
  },
  async fetchProfile({ accessToken }) {
    const body = await jsonObject(USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" } });
    const id = body?.["sub"];
    const name = body?.["name"];
    if (typeof id !== "string" || id === "" || id.length > 255) return failed;
    return { ok: true, profile: { providerUserId: id, ...(typeof name === "string" ? { name } : {}) } };
  },
};

export default validateConfig({
  publicUrl: "https://app.example.com/auth",
  providers: [acme],
});
```

With this config, set `EVO_AUTH_ACME_CLIENT_ID` and `EVO_AUTH_ACME_CLIENT_SECRET` on the auth side, and register `https://app.example.com/auth/acme/callback` with the service.

## See also

- [Configuration](configuration.md)
- [Register a GitHub OAuth app](github-oauth-app.md)
- [The command line](command-line.md): `evo-auth check` reports a provider whose variables are missing.
- [Configuration reference](reference/configuration.md)

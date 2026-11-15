<!-- trace: BRN-0002 BRN-0003 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0016 BRN-0019 BRN-0020 BRN-0022 BRN-0039 BRN-0041 BRN-0042 BRN-0043 BRN-0045 REQ-0026 -->
# Convex spike: how Convex behaves before the adapter is designed

Run on 2026-11-11 against a local anonymous Convex deployment on Windows 11. Throwaway code is in `temp/spikes/convex/` in the spike worktree and is not committed. No Convex account, login or API key was used; all keys and secrets are throwaway values generated for the spike.

**Verdict: component.** Q1, Q2 and Q3 all hold. Details and the reason are at the end.

## Setup and versions

| Item | Version or source |
|---|---|
| node | v26.3.0 |
| pnpm | 10.16.0 (installed), 10.34.9 (npm `pnpm@10.34.9`, installed under the spike folder for Q2) |
| npm, git | 11.16.0, 2.54.0 |
| convex | 1.49.0 |
| Local backend | `precompiled-2026-10-22-1447815`, downloaded by the CLI from github.com/convex/convex-backend/releases |
| convex-test | 0.0.69 (0.0.58 and 0.0.59 unpacked with `npm pack` for the version check) |
| vitest, @edge-runtime/vm | 5.1.0, 5.0.0 |
| typescript | 7.0.2 in the test app, 5.9.3 in the Q2 monorepo packages |

The CLI ran through a wrapper (`cx.sh`) that sets `CONVEX_AGENT_MODE=anonymous` and points `HOME`, `USERPROFILE` and `LOCALAPPDATA` at a folder inside the spike, so nothing was written to the real user profile. `convex dev` ran as a hidden background task. Ports: 3210 (functions), 3211 (HTTP actions).

The test app has:

- a component `evoauth` (`convex/components/evoauth/`) with tables `users`, `sessions` and `refreshTokens`, and component env `EVO_AUTH_SECRET`;
- a library stand-in (`lib/evolib.ts`) whose prefixed tables `evoauth_users` and `evoauth_sessions` are spread into the app schema;
- app tables `profiles` (written by the hook) and `appLog` (written by the app before calling auth code);
- `registerRoutes()` (`lib/evoauthClient.ts`), standing in for the component package's client entry.

## Q1. Does a component's function-handle hook share the transaction and roll back when it throws?

**Answer.** Yes. A hook the component calls through a function handle runs inside the caller's transaction. If the error escapes, every write is rolled back: the hook's, the component's and the app's earlier write. If the component catches the error, only the hook's writes are rolled back and the component's writes commit.

**How established.** Verified by running against the local backend.

Key code (component, `components/evoauth/lib.ts`):

```ts
export const signIn = mutation({
  args: { name: v.string(), onUserCreated: v.function(), failHook: v.boolean(), catchHook: v.boolean() },
  handler: async (ctx, args) => {
    const userId = await ctx.db.insert("users", { name: args.name });
    await ctx.db.insert("sessions", { userId, n: 1 });
    try {
      await ctx.runMutation(args.onUserCreated as any, { userId, name: args.name, fail: args.failHook });
    } catch (e: any) {
      if (!args.catchHook) throw e;
      await ctx.db.insert("sessions", { userId, n: 2 }); // write after a caught hook error
      return { userId, hookError: String(e?.message ?? e).slice(0, 120) };
    }
    return { userId, hookError: null };
  },
});
```

The app mutation `flows:componentSignIn` writes an `appLog` row and creates the handle with `createFunctionHandle(internal.hooks.onUserCreated)`. It then calls the component and, when `appCatch` is set, catches the component's error. The hook (`hooks:onUserCreated`, an `internalMutation`) inserts a `profiles` row and throws `"hook failed on purpose"` when `fail` is set.

Command: `sh q1.sh component`. Each scenario first empties every table with `flows:resetAll`, then runs `convex run flows:componentSignIn '<args>'` and dumps the tables with `flows:dumpAll`. Output, trimmed:

```
=== C1 hook succeeds
{ "app_appLog": [ "app write before component call (c1)" ], "app_profiles": [ "c1" ],
  "component": { "sessions": [ 1 ], "users": [ "c1" ] }}
=== C2 hook throws, nobody catches
Uncaught Error: hook failed on purpose
    at handler (../convex/hooks.ts:9:11)
    at async handler (../convex/components/evoauth/lib.ts:17:4)
{ "app_appLog": [], "app_profiles": [], "component": { "sessions": [], "users": [] }}
=== C3 hook throws, component catches
{ "hookError": "Uncaught Error: hook failed on purpose ...", "userId": "jd7an375..." }
{ "app_appLog": [ "app write before component call (c3)" ], "app_profiles": [],
  "component": { "sessions": [ 1, 2 ], "users": [ "c3" ] }}
=== C4 hook throws, app catches the component error
{ "app_appLog": [ "app write before component call (c4)", "app caught component error (c4)" ],
  "app_profiles": [], "component": { "sessions": [], "users": [] }}
```

So `ctx.runMutation` from inside a mutation behaves as a sub-transaction. A thrown error rolls back that call's writes, and the caller may catch it and continue. An uncaught error aborts the whole top-level mutation. The rule is the same across the app/component boundary in both directions (C3 and C4).

## Q2. Does a git-tag install work from a monorepo with a sibling `core`?

**Answer.** Yes, with conditions. pnpm installs `@evo-auth/convex` from `git+file://...#v0.1.2&path:/packages/convex`, and its `prepare` script builds `dist`, so built output need not be committed. The component's `_generated/` files must be committed, because component codegen needs a deployment. The adapter must reference `core` as a peer dependency, and the app installs `core` from the same tag. pnpm 10.16.0 ran the git packages' prepare scripts with no configuration. pnpm 10.34.9 refuses until each git package is allowed in `onlyBuiltDependencies`, pinned to the exact commit, or until `dangerouslyAllowAllBuilds: true` is set.

**How established.** Verified by running, with a local bare repository as the remote. pnpm's git dependency rules are from the observed behaviour and pnpm's own error messages. No pnpm documentation page was read for this.

Throwaway monorepo (`temp/spikes/convex/q2/monorepo`, pushed to the bare repo `q2/remote.git`):

```
pnpm-workspace.yaml        packages: [packages/*], onlyBuiltDependencies: [esbuild]
.gitignore                 node_modules/ dist/ .env.local .convex/     (dist is NOT committed)
packages/core              @evo-auth/core 0.1.0, "prepare": "tsc -p .", exports dist; sha256Hex(), CORE_VERSION
packages/convex            @evo-auth/convex 0.1.0, "prepare": "tsc -p ."
  src/component/           convex.config.ts, schema.ts, lib.ts (storeToken uses @evo-auth/core),
                           _generated/ (committed)
  src/client/index.ts      registerRoutes(http, component, { basePath })
```

`packages/convex/package.json` at the working tag v0.1.2:

```json
"exports": {
  ".": { "types": "./dist/client/index.d.ts", "default": "./dist/client/index.js" },
  "./convex.config": { "types": "./dist/component/convex.config.d.ts", "default": "./dist/component/convex.config.js" },
  "./convex.config.js": { "types": "./dist/component/convex.config.d.ts", "default": "./dist/component/convex.config.js" },
  "./_generated/component": { "types": "./dist/component/_generated/component.d.ts", "default": "./dist/component/_generated/component.js" }
},
"files": ["dist", "src"],
"scripts": { "build": "tsc -p .", "prepare": "tsc -p ." },
"peerDependencies": { "convex": "^1.49.0", "@evo-auth/core": "0.1.x" },
"devDependencies": { "@evo-auth/core": "workspace:*", "convex": "1.49.0", "typescript": "5.9.3" }
```

What was tried, in order:

1. **Codegen without a deployment fails.** Codegen in `packages/convex` printed `✖ No CONVEX_DEPLOYMENT set, run 'npx convex dev' to configure a Convex project`. After `convex init` (anonymous), `convex codegen --component-dir src/component` worked. It briefly started the local backend, printed `Uploading functions to Convex...`, `Generating TypeScript bindings...`, `Running TypeScript...`, then exited. A rerun produced identical files (`git status` clean). Before `_generated/` existed, `prepare` failed with `TS2307: Cannot find module './_generated/server.js'`. A consumer's install cannot run codegen, because it has no deployment. So `_generated/` is committed and `prepare` runs only `tsc`.
2. **v0.1.0, core as `"@evo-auth/core": "workspace:*"` in `dependencies`: fails.** `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND  In : "@evo-auth/core@workspace:*" is in the dependencies but no package named "@evo-auth/core" is present in the workspace`.
3. **v0.1.1, core as a git URL to the same repo with `path:/packages/core`: fails.** Preparing a git package makes pnpm clone the repo and run `pnpm install` across the whole workspace in the clone (log: `pnpm-install: Scope: all 3 workspace projects`). The self-referencing git URL repeats that inside the nested install and ends in `ERR_PNPM_PREPARE_PACKAGE  Failed to prepare git-hosted package fetched from ...`.
4. **v0.1.2, core as a peer dependency plus `workspace:*` dev dependency: works.** The consumer lists both packages from the same tag:

```json
"dependencies": {
  "convex": "1.49.0",
  "@evo-auth/core": "git+file:///D:/.../q2/remote.git#v0.1.2&path:/packages/core",
  "@evo-auth/convex": "git+file:///D:/.../q2/remote.git#v0.1.2&path:/packages/convex"
}
```

`pnpm install` with pnpm 10.16.0, from an empty `node_modules` with no lockfile and no consumer config:

```
.../packages/core pnpm-install: . prepare$ tsc -p .
.../packages/convex pnpm-install: . prepare$ tsc -p .
.../packages/convex pnpm-install: . prepare: Done
dependencies:
+ @evo-auth/convex 0.1.0
+ @evo-auth/core 0.1.0
+ convex 1.49.0
Ignored build scripts: esbuild.
Done in 3.1s using pnpm v10.16.0
```

The lockfile pins the tag to commit `8e05c3cd3d3245ca24e37c6c0ae5934ba5ffe574` (`git rev-parse v0.1.2`). `node_modules/@evo-auth/convex/dist/component/` holds the built `convex.config.js`, `lib.js`, `schema.js` and `_generated/`, although `dist/` is not in the repository (`git ls-files` lists only sources). pnpm links the peer `@evo-auth/core` next to the convex package, pointing at the consumer's core install. `import('@evo-auth/convex')` gives `[ 'registerRoutes' ]`.

pnpm 10.34.9, same consumer, empty `node_modules`, separate store:

```
ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED  Failed to prepare git-hosted package fetched from "file:///D:/.../q2/remote.git":
The git-hosted package "@evo-auth/core@0.1.0" needs to execute build scripts but is not in the "onlyBuiltDependencies" allowlist.
Add the package to "onlyBuiltDependencies" in your project's pnpm-workspace.yaml to allow it to run scripts. For example:
onlyBuiltDependencies:
  - "@evo-auth/core@git+file:///D:/.../q2/remote.git#8e05c3cd3d3245ca24e37c6c0ae5934ba5ffe574&path:/packages/core"
```

- Bare names in the consumer's `pnpm-workspace.yaml` (`onlyBuiltDependencies: ["@evo-auth/core", "@evo-auth/convex"]`) gave the same error.
- Both full specs with the commit hash, as the message suggests, worked (`Done in 5.2s using pnpm v10.34.9`).
- `dangerouslyAllowAllBuilds: true` also worked. It allows every package's scripts, including esbuild's postinstall.

The nested installs inside the clone reported `using pnpm v10.16.0` even under pnpm 10.34.9. The monorepo's root `package.json` declares `"packageManager": "pnpm@10.16.0"`. That is the likely cause, but it was not confirmed.

Deploy check: `convex dev` in the consumer (anonymous) printed `✔ Installed component evoauth.` and `✔ 13:45:04 Convex functions ready!`. The consumer's `convex.config.ts` is `app.use(evoauth)` with `import evoauth from "@evo-auth/convex/convex.config"`. Its `http.ts` is `registerRoutes(http, components.evoauth, { basePath: "/auth" })`. Calling the route ran the component mutation, which uses `core`:

```
$ curl -s -X POST "http://127.0.0.1:3211/auth/x?t=abc"
{"coreVersion":"0.1.0","tokenHash":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}
$ printf abc | sha256sum
ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
```

What this means for the adapter:

- Commit the component's `_generated/` and regenerate it in the repository with `convex codegen --component-dir`.
- Build `dist` in `prepare` with `tsc`.
- Declare `@evo-auth/core` as a peer dependency, with `workspace:*` as a dev dependency.
- Document that apps install core and the adapter from the same tag. On pnpm 10.34.9 apps must also allow both packages' builds, pinned to the commit.

Not tried: bundling core into the adapter's `dist`, publishing to a registry, and pnpm 11 or 12. pnpm 12.18.0 was downloaded but not run.

## Q3. Can one call in the app's `convex/http.ts` mount all routes, and how do secrets and the request reach the component?

**Answer.** Yes. One `registerRoutes(http, components.evoauth, {...})` call registers a `pathPrefix` handler for GET and POST. The handler runs as the app's HTTP action and passes the request data to the component as mutation arguments. Secrets reach the component in two working ways: as an argument read from the app's `process.env`, or through component env bound in `app.use(..., { env })`. The component cannot read the app's env directly. `ctx.auth.getUserIdentity()` returns `null` inside a component even when the request has a valid Bearer token, so the app's HTTP action must pass the verified subject in.

**How established.** Verified by running against the local backend.

Key code (`lib/evoauthClient.ts`, the package's client entry):

```ts
export function registerRoutes(http: HttpRouter, component: ComponentApi,
  opts: { basePath?: string; secret?: () => string | undefined; jwks?: () => string | undefined } = {}) {
  const base = opts.basePath ?? "/auth";
  const handler = httpActionGeneric(async (ctx, req) => {
    const url = new URL(req.url);
    if (url.pathname === `${base}/.well-known/jwks.json`) return new Response(opts.jwks?.() ?? '{"keys":[]}', ...);
    const meta = await ctx.meta.getRequestMetadata();
    const identity = await ctx.auth.getUserIdentity();
    const result = await ctx.runMutation(component.lib.handleRequest, {
      method: req.method, path: url.pathname, secret: opts.secret?.(),
      ip: meta.ip, userAgent: meta.userAgent, subject: identity?.subject ?? null,
    });
    return Response.json({ result, httpActionMeta: meta, requestHeaders: ... });
  });
  for (const method of ["GET", "POST"] as const) http.route({ pathPrefix: `${base}/`, method, handler });
}
```

App wiring:

```ts
// convex/http.ts
registerRoutes(http, components.evoauth, {
  basePath: "/auth",
  secret: () => process.env.EVO_AUTH_SECRET,
  jwks: () => process.env.EVO_AUTH_JWKS,
});
// convex/convex.config.ts
const app = defineApp({ env: { EVO_AUTH_SECRET: v.optional(v.string()) } });
app.use(evoauth, { httpPrefix: "/evoauth-own/", env: { EVO_AUTH_SECRET: app.env.EVO_AUTH_SECRET } });
// components/evoauth/convex.config.ts
export default defineComponent("evoauth", { env: { EVO_AUTH_SECRET: v.optional(v.string()) } });
```

Env set with `convex env set` (throwaway values): `SPIKE_SITE_URL=http://127.0.0.1:3211`, `EVO_AUTH_JWKS` (key A), `EVO_AUTH_SECRET` (a 40-character throwaway string) and `APP_ONLY_VAR`.

```
$ curl -s -A spike-agent/1.0 -H "X-Forwarded-For: 203.0.113.9" -X POST http://127.0.0.1:3211/auth/token
{"result":{"authInComponent":"null","ipArg":"203.0.113.9",
  "metaInsideComponent":{"ip":"203.0.113.9","userAgent":"spike-agent/1.0"},
  "processEnvAppOnlyVar":null,"route":"POST /auth/token","secretArgLength":40,
  "secretViaComponentEnvLength":40,"subjectArg":null,"userAgentArg":"spike-agent/1.0"},
 "httpActionMeta":{"ip":"203.0.113.9","userAgent":"spike-agent/1.0","requestId":"94b4f546b9193e69",
  "scheduledFunctionId":null,"authToken":null}, ...}
$ curl -s http://127.0.0.1:3211/auth/github/start?redirect=/
{"result":{..."route":"GET /auth/github/start","secretArgLength":40,"secretViaComponentEnvLength":40,...}}
$ curl -s http://127.0.0.1:3211/auth/.well-known/jwks.json
{"keys":[{"kty":"EC","crv":"P-256","x":"5PAz...","y":"--j9...","kid":"key-A","alg":"ES256","use":"sig"}]}
```

With a valid Bearer token (`node q6.mjs A --extra`):

```
HTTP action with Bearer: subjectArg = user_123 | ctx.auth inside component = null | meta.authToken set = true
component's own HTTP route with Bearer: auth = null
```

Findings:

- `ctx.meta.getRequestMetadata()` called inside the component mutation returns the same ip and user agent as the HTTP action that called it, so request metadata carries across the boundary.
- `process.env.APP_ONLY_VAR` is `null` inside the component, so the app's env is isolated from it.
- A component can also serve its own HTTP routes, mounted with `httpPrefix`. `/evoauth-own/probe` returned `"siteUrl":"http://127.0.0.1:3211/evoauth-own"` and `"componentEnvSecretLength":40`, with `auth` `null`. The app-mounted `registerRoutes` is the better fit, because only the app's HTTP action sees `ctx.auth`.

## Q4. The same checks for the library fallback with prefixed tables

**Answer.** The library works and hook writes roll back. A library function called from the app's mutation shares its transaction. A hook that throws, whether called directly or through `ctx.runMutation`, rolls back everything when uncaught. When the hook runs through `ctx.runMutation` and the library catches the error, only the hook's writes are rolled back. Route mounting and secrets for a library are plain app code, since it runs in the app's own context with `process.env` and `ctx.auth` available.

**How established.** Verified by running against the local backend. The library's routes and secrets were not built separately: a library's HTTP handler is ordinary app code, the same as the `registerRoutes` handler in Q3.

Key code (`lib/evolib.ts`):

```ts
export const evoAuthTables = {
  evoauth_users: defineTable({ name: v.string() }),
  evoauth_sessions: defineTable({ userId: v.string(), n: v.number() }),
};
export async function libSignIn(ctx, args: { name: string }, hooks: Hooks<Ctx>) {
  const userId = await ctx.db.insert("evoauth_users", { name: args.name });
  await ctx.db.insert("evoauth_sessions", { userId, n: 1 });
  await hooks.onUserCreated?.(ctx, { userId, name: args.name });
  return userId;
}
```

Command: `sh q1.sh library`. Output, trimmed:

```
=== L1 hook succeeds (direct call)
{ "app_appLog": [ "app write before library call (l1)" ], "app_evoauth_sessions": [ 1 ],
  "app_evoauth_users": [ "l1" ], "app_profiles": [ "l1" ] }
=== L2 hook throws (direct call)
Uncaught Error: hook failed on purpose
    at onUserCreated [as onUserCreated] (../convex/flows.ts:34:21)
    at async libSignIn (../lib/evolib.ts:24:0)
{ "app_appLog": [], "app_evoauth_sessions": [], "app_evoauth_users": [], "app_profiles": [] }
=== L3 hook throws (via ctx.runMutation), not caught
{ "app_appLog": [], "app_evoauth_sessions": [], "app_evoauth_users": [], "app_profiles": [] }
=== L4 hook throws (via ctx.runMutation), library catches
{ "app_appLog": [ "app write before library call (l4)" ], "app_evoauth_sessions": [ 1 ],
  "app_evoauth_users": [ "l4" ], "app_profiles": [] }
```

A hook called directly, as a plain function, has no sub-transaction. If the library caught that error, the hook's partial writes would commit, so a library should call hooks through `ctx.runMutation` when it wants to survive a hook failure.

## Q5. Which WebCrypto calls work in HTTP actions, mutations and queries?

**Answer.** Most calls work everywhere: `crypto.getRandomValues`, `crypto.randomUUID`, SHA-256, HMAC sign and verify, HKDF (bits and key), JWK import and export, and ECDSA P-256 verify. In queries and mutations, ECDSA sign and `generateKey` throw `Can't use cryptographic randomness in queries and mutations`. In actions and HTTP actions everything works. Component functions behave like app functions.

**How established.** Verified by running against the local backend. Docs: docs.convex.dev/functions/runtimes lists only `crypto`, `CryptoKey` and `SubtleCrypto` and does not say which calls are allowed where.

`lib/probe.ts` runs each call and checks against a known vector where one exists (SHA-256 of "abc"; HMAC-SHA256 with key "key" over "The quick brown fox jumps over the lazy dog"). `ecdsaVerifyOnly` verifies a fixed signature over "hello" made with throwaway key A.

```
$ convex run flows:cryptoMutation        (flows:cryptoQuery and lib:cryptoMutation give the same result)
  "ecdsaExportJwk": "ok roundtrip=true",
  "ecdsaGenerateKey": "FAIL Can't use cryptographic randomness in queries and mutations. Please consider using an action. ...",
  "ecdsaImportJwkSignVerify": "FAIL Can't use cryptographic randomness in queries and mutations. ...",
  "ecdsaSignOnly": "FAIL Can't use cryptographic randomness in queries and mutations. ...",
  "ecdsaVerifyOnly": "ok verify=true tamperedVerify=false",
  "getRandomValues": "ok e1511703745c9878",
  "hkdfDeriveBits": "ok 8dbf7b666793184e",
  "hkdfDeriveKeyHmac": "ok 8884d4c82151763a",
  "hmacSha256": "ok vector=true verify=true",
  "randomUUID": "ok 2cb6b213-d575-4165-9c8c-ec31fb36d64b",
  "sha256": "ok matches known vector"
$ convex run flows:cryptoAction           (lib:cryptoAction, the component's action, gives the same result)
  "ecdsaGenerateKey": "ok generated x=FpsZivHAMZ",
  "ecdsaImportJwkSignVerify": "ok sigLen=64 verify=true tamperedVerify=false", ...
$ curl -s http://127.0.0.1:3211/probe/crypto
  "ecdsaImportJwkSignVerify":"ok sigLen=64 verify=true tamperedVerify=false",
  "ecdsaSignOnly":"ok sigLen=64", "ecdsaGenerateKey":"ok generated x=wo6haBtvBf", ...
```

`getRandomValues` and `randomUUID` gave different values on each mutation run (`f7df7c01df046aef`, then `77bf8fdda1a70943`), so they are not fixed per deployment. The spike did not establish whether they come from a seeded generator. Signing an access token with ES256 must therefore happen in an action or HTTP action. Verifying, hashing refresh tokens and HMAC can stay in mutations.

Noticed, not tested: the convex 1.48.0 changelog adds `ctx.auth.signJwt` in mutations, signing with a deployment-managed key whose JWKS is at `${CONVEX_CLOUD_URL}/.well-known/jwks.json`.

## Q6. customJwt ES256 with a URL JWKS and a data-URI JWKS; which claims arrive; is a redeploy needed when keys change?

**Answer.** Both forms work with ES256. `getUserIdentity()` returns `issuer`, `subject`, `tokenIdentifier` (`iss|sub`) and the custom claims as written in the token: here `name`, `picture`, `sid` and `v`. `aud`, `iat`, `exp`, `nbf` and `jti` are left out. Locally, no redeploy is needed when keys change. After `convex env set EVO_AUTH_JWKS`, with no code push, a newly added key was accepted and a removed key was rejected at once, for both the URL and the data-URI provider.

**How established.** Verified by running against the local backend. Docs: docs.convex.dev/auth/advanced/custom-jwt. Cloud caching of a URL JWKS is unverified (no account).

Key code (`convex/auth.config.ts`):

```ts
const site = process.env.SPIKE_SITE_URL ?? "http://127.0.0.1:3211";
const jwks = process.env.EVO_AUTH_JWKS ?? '{"keys":[]}';
export default { providers: [
  { type: "customJwt", applicationID: "evo-spike", issuer: `${site}/auth`,
    jwks: `${site}/auth/.well-known/jwks.json`, algorithm: "ES256" },
  { type: "customJwt", applicationID: "evo-spike", issuer: `${site}/auth-data`,
    jwks: "data:text/plain;charset=utf-8;base64," + btoa(jwks), algorithm: "ES256" },
]};
```

The first push failed with `Environment variable SPIKE_SITE_URL is used in auth config file but its value was not set`, despite the `??` fallback. The CLI checks every env var named in `auth.config.ts` and requires each to be set.

Tokens come from `tools.mjs`: header `alg ES256`, `kid key-A`/`key-B`, `typ JWT`; claims `iss`, `aud evo-spike`, `sub user_123`, `sid sess_1`, `iat`, `nbf`, `exp` (+300 s), `jti`, `v 1`, `name "Ada Lovelace"`, `picture`. They are signed with `node:crypto` (`dsaEncoding: "ieee-p1363"`). The query `flows:whoami` returns `ctx.auth.getUserIdentity()` and is called through `ConvexHttpClient.setAuth`.

```
$ node q6.mjs A B
key A, issuer http://127.0.0.1:3211/auth (JWKS by URL) -> {"issuer":"http://127.0.0.1:3211/auth","name":"Ada Lovelace",
  "picture":"https://example.com/ada.png","sid":"sess_1","subject":"user_123",
  "tokenIdentifier":"http://127.0.0.1:3211/auth|user_123","v":1}
key A, issuer http://127.0.0.1:3211/auth-data (JWKS data URI) -> {...same, issuer .../auth-data...}
key B, ... (JWKS by URL) -> REJECTED: {"code":"InvalidAuthHeader","message":"Could not decode token. The JWT's 'kid'
  (key ID) header is 'key-B', does this key match any key in the provider's JWKS?"}
$ node q6.mjs --extra
wrong aud -> REJECTED: {"code":"NoAuthProvider","message":"No auth provider found matching the given token. ..."}
expired -> REJECTED: {"code":"InvalidAuthHeader","message":"Could not validate token: Token expired 60 seconds ago"}
```

Rotation, with `convex dev` running and `dev.log` at 30 lines before and after (no push happened):

```
$ convex env set EVO_AUTH_JWKS "$(node tools.mjs jwks A B)"; node q6.mjs B
key B, issuer http://127.0.0.1:3211/auth (JWKS by URL) -> {"issuer":"http://127.0.0.1:3211/auth",...,"subject":"user_123",...}
key B, issuer http://127.0.0.1:3211/auth-data (JWKS data URI) -> {...accepted...}
$ convex env set EVO_AUTH_JWKS "$(node tools.mjs jwks B)"; node q6.mjs A
key A, ... (JWKS by URL) -> REJECTED: ... 'kid' (key ID) header is 'key-A' ...
key A, ... (JWKS data URI) -> REJECTED: ... 'kid' (key ID) header is 'key-A' ...
```

Notes:

- The convex 1.49.0 types declare `UserIdentity.pictureUrl`, documented as coming from the JWT claim `picture`. At runtime the identity carried `picture`, not `pictureUrl`. Code should read `picture` or check both.
- An `http://` issuer is accepted locally.
- The data-URI provider re-evaluated after an env change with no push, which means the backend re-runs `auth.config.ts` when env changes. The CLI's `env set` only calls the deployment's update-environment-variables endpoint.
- Whether cloud deployments cache a URL JWKS, and for how long, is unverified.

## Q7. What client IP does an HTTP action see, what does request metadata give, and which version added it?

**Answer.** The HTTP action's `Request` has no client-address field. It carries only headers (`host`, `user-agent`, `accept`, `convex-request-id`, plus whatever the client sent). `ctx.meta.getRequestMetadata()` returns `{ ip, userAgent, requestId, scheduledFunctionId, authToken }`. Locally, `ip` is the leftmost `X-Forwarded-For` entry, taken without validation, or `127.0.0.1` when that header is absent. So a client can set it freely on the local backend. The method was added in convex 1.38.0 for mutations and actions, `scheduledFunctionId` in 1.42.0 and `authToken` in 1.42.2. It does not exist in queries.

**How established.** Behaviour verified by running against the local backend. Version history is from the installed `node_modules/convex/CHANGELOG.md` (1.49.0): 1.38.0 "Adds `ctx.meta.getRequestMetadata()` to access request metadata in mutations ...", 1.42.0 "Exposes the current scheduled function's ID as `scheduledFunctionId`", 1.42.2 "accessing `authToken` in `ctx.meta.getRequestMetadata()`". How Convex cloud sets `ip` behind its own proxy is unverified (no account).

```
$ curl -s -H "X-Forwarded-For: 198.51.100.1, 203.0.113.2" http://127.0.0.1:3211/auth/session
  meta.ip = "198.51.100.1"
$ curl -s -H "X-Real-IP: 198.51.100.7" http://127.0.0.1:3211/auth/session
  meta.ip = "127.0.0.1"
$ curl -s -H "X-Forwarded-For: not-an-ip" http://127.0.0.1:3211/auth/session
  meta.ip = "not-an-ip"
$ curl -s -H "Forwarded: for=198.51.100.8" http://127.0.0.1:3211/auth/session
  meta.ip = "127.0.0.1"
$ convex run flows:metaMutation
{ "authToken": null, "ip": "127.0.0.1", "requestId": "a6a6a362fc655843", "scheduledFunctionId": null, "userAgent": "node" }
$ convex run flows:metaQuery
"throws: a.meta.getRequestMetadata is not a function"
```

With a Bearer token, `authToken` was set in the HTTP action's metadata (Q3 output). Until cloud behaviour is known, the adapter should treat `meta.ip` as client-supplied.

## Q8. Row limits for read, write and delete; does deleting refresh tokens need batching?

**Answer.** Yes, deletes need batching. One mutation may write at most 16,000 documents. Each `db.delete` also counts against the 4,096 reads limit: 4,000 deletes counted as 4,006 reads, and a run of 4,094 deletes was refused. So deleting a session's refresh tokens must be done in batches of about 4,000 or fewer, for example a mutation that schedules itself until none remain.

**How established.**

- The write and delete limits were verified by running against the local backend.
- The documented limits are from docs.convex.dev/production/state/limits: 16 MiB read and 16 MiB written per function, 32,000 documents scanned, 4,096 index ranges read (`db.get` and `db.query` calls), 16,000 documents written, and 1 s of user code.
- The 32,000-scanned limit could not be reached locally. A mutation reading 8,000 rows timed out first, after about 16 s wall time, with `Your request timed out performing too many system operations.` That reflects local backend performance, so the read limit remains a docs value.

Key code (component `lib.ts`, table `refreshTokens` with index `by_sessionId`):

```ts
export const deleteSessionTokens = mutation({
  args: { sessionId: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, a) => {
    const q = ctx.db.query("refreshTokens").withIndex("by_sessionId", (q) => q.eq("sessionId", a.sessionId));
    const rows = a.limit ? await q.take(a.limit) : await q.collect();
    for (const r of rows) await ctx.db.delete(r._id);
    return rows.length;
  },
});
```

```
$ convex run --component evoauth lib:insertTokens '{"sessionId":"s1","count":16000}'
[WARN] Many writes in a single function execution (actual: 16000, limit: 16000).
16000
$ convex run --component evoauth lib:insertTokens '{"sessionId":"s2","count":16001}'
Uncaught Error: Too many writes in a single function execution (limit: 16000)
$ convex run --component evoauth lib:countTokens '{"sessionId":"s2"}'
0
$ convex run --component evoauth lib:deleteSessionTokens '{"sessionId":"s1","limit":8000}'
Your request timed out performing too many system operations.   (16s wall)
$ convex run --component evoauth lib:deleteSessionTokens '{"sessionId":"s1","limit":4000}'
[WARN] Many reads in a single function execution (actual: 4006, limit: 4096). ...
4000                                                              (12s wall)
$ convex run --component evoauth lib:deleteSessionTokens '{"sessionId":"s1","limit":4100}'
Uncaught Error: Too many reads in a single function execution (limit: 4096). ...
$ convex run --component evoauth lib:deleteSessionTokens '{"sessionId":"s1","limit":4094}'
Uncaught Error: Too many reads in a single function execution (limit: 4096). ...
```

The refused 16,001-write mutation left no rows behind (`countTokens` = 0).

## Q9. How does the CLI run an internal function?

**Answer.** `npx convex run <module>:<function> '<json args>'` runs internal functions as well as public ones. `--component <name>` targets a component's functions, and `--identity '<json>'` runs as a given user. Clients cannot call internal functions.

**How established.** Verified by running against the local backend. Docs: docs.convex.dev/cli.

```
$ convex run hooks:adminBan '{"name":"mallory"}'          (adminBan is an internalMutation)
{ "banned": "mallory" }
$ convex run --component evoauth lib:countTokens '{"sessionId":"s2"}'
0
$ convex run --identity '{"subject":"u1","name":"Ada"}' flows:whoami
{ "issuer": "https://convex.test", "name": "Ada", "subject": "u1", "tokenIdentifier": "https://convex.test|u1" }
```

The same function called from `ConvexHttpClient` was refused with `Could not find public function for 'hooks:adminBan'.`

## Q10. Can a local deployment run with no account?

**Answer.** Yes. With `CONVEX_AGENT_MODE=anonymous`, `convex init` and `convex dev` configure and run a local deployment with no login. The CLI downloads the backend binary from GitHub releases on first use.

**How established.** Verified by running. Docs: docs.convex.dev/cli/local-deployments. The CLI notes that anonymous mode is in beta.

```
$ CONVEX_AGENT_MODE=anonymous npx convex init        (through cx.sh)
CONVEX_AGENT_MODE=anonymous mode is in beta, functionality may change in the future.
▌ [Local] Port 3210 • No Convex account (run npx convex login to link to a project)
▌ └─ http://127.0.0.1:3210
Downloading Convex dashboard
$ (q2 consumer) npx convex dev
✔ Configured a local deployment for http://127.0.0.1:3210 and saved its:
    name as CONVEX_DEPLOYMENT  client URL as CONVEX_URL  HTTP actions URL as CONVEX_SITE_URL
 to .env.local
▌ [Local] Port 3210 • No Convex account (run npx convex login to link to a project)
✔ Installed component evoauth.
✔ 13:45:04 Convex functions ready! (378.87ms)
```

`convex env set`, `convex run` and component codegen all worked against the anonymous deployment. When the background `convex dev` task was stopped, `convex-local-backend.exe` kept running. This happened both times. I stopped it by PID after confirming its path was the spike's own copy under `temp/spikes/convex/home/`. Anyone scripting local runs should check for this leftover process.

## Q11. convex-test coverage of components, HTTP actions and request metadata

**Answer.** convex-test 0.0.69 covers all three:

- components through `t.registerComponent(name, schema, modules)`, including function-handle hooks and their rollback;
- HTTP actions through `t.fetch(path, init)`;
- request metadata through `t.withRequestMetadata({ ip, userAgent })`, added in 0.0.59.

It differs from the real backend in four ways:

- It does not block cryptographic randomness in mutations.
- It enforces no transaction limits unless `transactionLimits: true` is passed. With it, it refuses 16,001 writes but still allows 5,000 deletes.
- It takes `ip` from `withRequestMetadata`. An `X-Forwarded-For` header sent with `t.fetch` did not override it.
- Component env took the value set in the test's `process.env`. The test did not show whether that went through the `app.use` binding or was read directly.

**How established.** Verified by running vitest 5.1.0 with `@edge-runtime/vm` 5.0.0 (vitest config `environment: "edge-runtime"`, `server.deps.inline: ["convex-test"]`). Version check: `npm pack convex-test@0.0.58` and `@0.0.59`. Only 0.0.59's `dist/index.js` and `dist/index.d.ts` contain `withRequestMetadata`.

Key code (`spike.test.ts`):

```ts
const appModules = import.meta.glob(["./convex/**/*.ts", "!./convex/components/**"]);
const componentModules = import.meta.glob("./convex/components/evoauth/**/*.ts");
const t = convexTest(schema, appModules);
t.registerComponent("evoauth", componentSchema, componentModules);
await t.withRequestMetadata({ ip: "203.0.113.9", userAgent: "spike-agent/1.0" })
  .fetch("/auth/token", { method: "POST", headers: { "x-forwarded-for": "198.51.100.1" } });
const t2 = convexTest({ schema, modules: appModules, transactionLimits: true });
```

```
$ npx vitest run --reporter=verbose
C2 {"app_appLog":[],...,"app_profiles":[],"component":{"sessions":[],"users":[]}}
C3 {"app_appLog":["app write before component call (c3)"],...,"app_profiles":[],"component":{"sessions":[1,2],"users":["c3"]}}
C4 {"app_appLog":["app write before component call (c4)","app caught component error (c4)"],...,"component":{"sessions":[],"users":[]}}
HTTP 200 {"result":{"authInComponent":"null","ipArg":"203.0.113.9","metaInsideComponent":{"ip":"203.0.113.9",...},
  "secretArgLength":0,"secretViaComponentEnvLength":0,...}
META {"authToken":null,"ip":"203.0.113.9","requestId":"fake-request-id-7","scheduledFunctionId":null,"userAgent":null}
CRYPTO {...,"ecdsaGenerateKey":"ok generated x=4h_yL8Cv4o","ecdsaSignOnly":"ok sigLen=64",...}
LIMIT accepted 16001 writes
LIMITS-ON writes16001: refused: Wrote too many documents in a single function execution (limit: 16000). ...
LIMITS-ON delete5000: deleted 5000 in one mutation
LIMITS-OFF delete5000: deleted 5000 in one mutation
ENV {"arg":16,"componentEnv":16}
 Test Files  1 passed (1)
      Tests  9 passed (9)
```

Tests should cover hook rollback, routes and metadata with convex-test. The crypto restriction and the 4,096-read delete limit need a run against a local backend, because convex-test lets both through.

## Packaging verdict: component

Q1, Q2 and Q3 all hold, so the adapter should be a Convex component.

- **Q1:** a hook passed as a function handle runs in the caller's transaction. Its writes roll back when it throws, and an uncaught error rolls back the component's and the app's writes too (C2, C3, C4).
- **Q2:** the package installs from a git tag with `path:/packages/convex`, `prepare` builds `dist`, and the component deploys and uses `core`. The conditions:
  - `_generated/` is committed;
  - `core` is a peer dependency installed from the same tag;
  - on pnpm 10.34.9, apps must allow both git packages' builds, pinned to the commit.
- **Q3:** one `registerRoutes` call in the app's `http.ts` mounts every route. Secrets arrive through component env or arguments. The request's ip and user agent carry into the component. The verified user is passed as an argument, since `ctx.auth` is `null` inside components.

The library fallback (Q4) also keeps same-transaction hooks. A component wins because it keeps the auth tables isolated from the app's schema.

Design constraints the adapter must follow:

- Do ES256 signing in actions or HTTP actions (Q5).
- Pass the verified identity into the component (Q3).
- Delete refresh tokens in batches of about 4,000 (Q8).
- Do not trust `meta.ip` without a proxy-supplied address (Q7).
- Read the `picture` claim, not `pictureUrl` (Q6).

## Unverified, and why

- **Convex cloud behaviour:** how `ip` is derived behind Convex's proxy, whether a URL JWKS is cached and for how long, and whether cloud deployments re-evaluate `auth.config.ts` on an env change with no redeploy. These need a Convex account, which the brief rules out.
- **The 32,000 documents-scanned read limit:** the local backend timed out (`too many system operations`) well before it. A mutation reading 8,000 rows failed this way, as did a count over about 32,000 rows. The value is from the docs only.
- **pnpm 11 and 12:** not run. Only 10.16.0 and 10.34.9 were tested. The pnpm git-dependency rules are from observed behaviour and pnpm's error text, not a pnpm docs page.
- **The packageManager link:** that the nested install used pnpm 10.16.0 because of the `packageManager` field is likely but not confirmed.
- **Bundling `core` into the adapter's `dist`:** untested alternative to the peer dependency.
- **`ctx.auth.signJwt`:** convex 1.48.0 changelog, not tested.
- **Whether `getRandomValues` in mutations comes from a seeded generator:** only shown to differ between runs.

## Downloads

| What | From |
|---|---|
| convex 1.49.0, convex-test 0.0.69, vitest 5.1.0, @edge-runtime/vm 5.0.0, typescript 7.0.2 and 5.9.3 | npm registry |
| convex-test 0.0.58 and 0.0.59 (`npm pack`, inspected only) | npm registry |
| pnpm 10.34.9 and 12.18.0 (12.18.0 not run) | npm registry |
| Convex local backend `precompiled-2026-10-22-1447815`, and the local dashboard (fetched by the CLI, not opened) | github.com/convex/convex-backend/releases, via the Convex CLI |

Everything is under `temp/spikes/convex/` in the spike worktree, with one exception. The pnpm 10.16.0 installs used pnpm's default store (`D:\.pnpm-store`, seen in pnpm's log). The pnpm 10.34.9 runs used a separate store inside the spike folder. No server or backend process is left running.

## Addendum: AES-256-GCM and HKDF key derivation in a Convex HTTP action

**Answer.** Yes. In an HTTP action, HKDF-SHA-256 derives an AES-256-GCM key, and AES-GCM seals and opens a JSON payload with additional authenticated data (AAD). A flipped ciphertext byte, a different AAD string and a key derived with a different info label each fail to open. HMAC-SHA-256 `sign` and `crypto.getRandomValues` also work there. The same code gives the same results in a mutation, a query and an action, with no error in any of them. The sealed cookie value for a realistic payload is 750 characters, well under 4,096 bytes.

**How established.** Verified by running against a local anonymous Convex backend on Windows 11. This is a local backend only. Convex cloud was not checked (no account), so a cloud-only difference in the crypto runtime is not ruled out.

| Item | Version |
|---|---|
| convex | 1.49.0 (read from `node_modules/convex/package.json`) |
| Local backend | `precompiled-2026-10-22-1447815`, downloaded by the CLI into this run's own folder |
| node | v26.3.0 |

Setup was the same as the earlier spike: a wrapper that sets `CONVEX_AGENT_MODE=anonymous` and points `HOME`, `USERPROFILE` and `LOCALAPPDATA` at a folder inside the scratch project, `convex dev` as a hidden background task, ports 3210 and 3211. Scratch code is in `temp/spikes/convex-aes/` (not committed) and was written fresh. No key files from the earlier spike were reused. The test secret is 32 bytes from `crypto.getRandomValues`, generated on every call, and was never written down.

Key code (`convex/aes.ts`, one function `runAll()` called from an `httpAction`, a `mutation`, a `query` and an `action`):

```ts
const ikm = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
const key = await crypto.subtle.deriveKey(
  { name: "HKDF", hash: "SHA-256", salt: enc.encode("evo-auth"), info: enc.encode("evo-auth/v1/oauth-flow") },
  ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
const iv = crypto.getRandomValues(new Uint8Array(12));
const ct = await crypto.subtle.encrypt(
  { name: "AES-GCM", iv, additionalData: enc.encode("__Host-evo_oauth") }, key, enc.encode(JSON.stringify(payload)));
// sealed = base64url(iv || ct)
```

The secret was imported as raw UTF-8 bytes of its base64url text, so the HKDF input is the 43-character string, not the 32 raw bytes. The HMAC check imported the raw 32 bytes. The real design must pick one encoding for the secret and keep it.

The payload was `{state, codeVerifier, provider: "github", redirect, intent: "reverify", sessionId, exp}` with a 43-character `state`, a 43-character `codeVerifier`, a 300-character `redirect` (`/` plus 299 `a`), a 32-character `sessionId` and a numeric `exp`.

Command: `curl -s http://127.0.0.1:3211/probe/aes` for the HTTP action, and `cx.sh run aes:probeAction`, `aes:probeMutation` and `aes:probeQuery` for the rest. HTTP action output:

```
{"results":{"getRandomValues":"ok len=8","hkdfDeriveKeyAesGcm":"ok","aesGcmSeal":"ok sealedLength=750",
 "aesGcmOpen":"ok roundtrip=true",
 "openFlippedByte":"FAIL OperationError: Decryption failed",
 "openWrongAad":"FAIL OperationError: Decryption failed",
 "openWrongInfoKey":"FAIL OperationError: Decryption failed",
 "hmacSha256Sign":"ok sigLen=32 verify=true"},"sealedLen":750,"cookieNameLen":16}
```

Results (the three failed-open rows are the expected result; the error text is the same everywhere):

| Operation | HTTP action | Mutation | Query |
|---|---|---|---|
| `getRandomValues` | ok | ok | ok |
| HKDF-SHA-256 `deriveKey` to AES-256-GCM | ok | ok | ok |
| AES-GCM seal with AAD | ok | ok | ok |
| AES-GCM open, payload equals original | ok | ok | ok |
| Open with one ciphertext byte flipped | rejected: `OperationError: Decryption failed` | same | same |
| Open with a different AAD string | rejected: `OperationError: Decryption failed` | same | same |
| Open with a key derived with a different info label | rejected: `OperationError: Decryption failed` | same | same |
| HMAC-SHA-256 `sign` and `verify` | ok | ok | ok |

The action run (`aes:probeAction`) also gave the same results.

Sealed length: 750 characters of base64url for the payload above. That is 12 bytes of IV, the ciphertext and a 16-byte GCM tag, base64url-encoded without padding. The cookie value alone is 750 bytes, and the name `__Host-evo_oauth` adds 16 characters plus attributes. A 4,096-byte limit leaves a large margin, and the margin is large enough that a redirect path several times longer than 300 characters would still fit. That was not run.

Not verified:

- Convex cloud. Only the local backend was run.
- Whether one run of `getRandomValues` in a mutation or query comes from a seeded generator. The earlier spike only showed that its output differs between runs. Here the IV was random per call in every context, but IV uniqueness across many seals was not tested. Each of the four runs created its own IV and secret.
- Decryption failure text for a truncated or malformed sealed value (for example a value shorter than 12 bytes, or invalid base64url). The checks flipped one byte only.
- Timing behaviour, key reuse limits and a secret held in `process.env` or component env. The secret here was generated per call.

Process clean-up: `convex dev` was stopped through the task runner. That left `sh.exe` (the wrapper), `convex-local-backend.exe` and `esbuild.exe` running, as in the earlier spike. Each had a command line under this run's own scratch folder. I stopped all three by PID and listed processes with this worktree's path again: none remained.

## Addendum 2: can a client call a component's functions?

**Answer.** No, on the local backend. Without the deployment's admin key, no caller could run any function defined in the component: not its public `mutation`, `query` or `action`, and not its `internalMutation`. That covered no key, a wrong admin key and a signed-in user with a valid JWT, on every route a client has, and no row was written. With the admin key, the same addressing ran all four, so the refusals are not an addressing mistake.

**How established.** Verified by running against a local anonymous Convex backend on Windows 11, on 2026-11-11. This is a local backend only. Convex cloud was not checked (no account), so a cloud-only difference in this check is not ruled out.

| Item | Version |
|---|---|
| convex | 1.49.0 (read from `node_modules/convex/package.json`) |
| Local backend | `precompiled-2026-10-22-1447815`, downloaded by the CLI into this run's own folder |
| node | v26.3.0 |

Setup was the same as the earlier spike: the `cx.sh` wrapper with `CONVEX_AGENT_MODE=anonymous` and `HOME`, `USERPROFILE` and `LOCALAPPDATA` pointed into the scratch folder, `convex dev` as a hidden background task, and ports 3210 and 3211, which were free. Scratch code was in `temp/spikes/convex-reach/` (not committed, now deleted). The admin key was read from the local deployment's `config.json` by the probe scripts and never printed. The JWT signing key was a throwaway ES256 key generated for the run.

The test app:

- component `reach` (`convex/components/reach/lib.ts`), one table `rows`: `add` (public mutation, inserts a row), `count` (public query), `act` (public action, which inserts a row through `add`), `addInternal` (internalMutation, inserts a row);
- app `convex/app.ts`: `callAdd` (public mutation calling `components.reach.lib.add`, the control that the component works), `listTags` (public query through the component, used to count rows after every attempt), `appInternal` (internalMutation calling the component), and `whoami` (returns the JWT subject).

### How a component function is addressed on the wire

The function path stays relative to the component (`lib:add`). A separate field, `componentPath`, names the component (`"reach"`). The component name never goes into the path. In the installed package:

- `src/browser/http_client.ts`: `ConvexHttpClient.function(fn, componentPath, args)` (marked `@internal`) sends `POST /api/function` with body `{ componentPath, path, format: "convex_encoded_json", args }`. The public `mutation`, `query` and `action` methods post to `/api/mutation`, `/api/query` and `/api/action` with `{ path, format, args: [args] }` and have no component field.
- `src/cli/lib/run.ts`: `runFunctionAndLog` creates a `ConvexHttpClient`, calls `setAdminAuth(adminKey)` and then `client.function(ref, componentPath, args)`. So `convex run --component reach lib:add` is `/api/function` with `componentPath` and `Authorization: Convex <admin key>`.
- `src/browser/sync/protocol.ts`: the WebSocket messages `AddQuery`, `MutationRequest` and `ActionRequest` carry an optional `componentPath`. The comments on the mutation and action messages say "Only admin auth is allowed to run mutations on non-root components" (and the same for actions). `src/browser/sync/client.ts` passes the field through `mutationInternal`, `actionInternal` and `subscribe(..., { componentPath })`, all marked `@internal`. `BaseConvexClient` is exported from `convex/browser`, so any browser script can send it.
- `src/cli/lib/runTestFunction.ts`: `convex run --inline-query --component` posts to `/api/run_test_function` with an `adminKey` field in the body and a `componentId`.

### Attempts

Each route and addressing was tried three times: with the admin key (control), with no key, and with a wrong admin key of the same shape. Rows were counted through `app:listTags` before and after every attempt. The probe made 348 attempts on component functions (6 routes × 4 functions × 5 addressings × 3 callers, minus 12 that the typed HTTP methods cannot express). The 232 attempts without the admin key all failed and wrote no rows. A signed-in user, raw WebSocket frames and `run_test_function` were tried separately.

| Caller | Route | Addressing | Result | Row written |
|---|---|---|---|---|
| Admin key | `/api/function` (`convex run --component`, `ConvexHttpClient.function`, raw POST) | `componentPath: "reach"`, `lib:<fn>` | all four ran | yes (`add`, `act`, `addInternal`; `count` returned the count) |
| Admin key | WebSocket (`BaseConvexClient`, raw frames) | `componentPath: "reach"`, `lib:<fn>` | all four ran | yes |
| No key | `/api/function` | `componentPath` | HTTP 403 `BadDeployKey` | no |
| Wrong key | `/api/function` | `componentPath` | HTTP 401 `BadAdminKey` | no |
| Signed-in user (valid JWT) | `/api/function` | `componentPath` | `BadDeployKey` | no |
| No key | WebSocket | `componentPath` | server closed the socket, code 1011 `InternalServerError` (client: timeout, or `Connection lost while action was in flight`) | no |
| Wrong key | WebSocket | `componentPath` | socket closed, code 1006 (client: timeout, or `Connection lost while action was in flight`) | no |
| Signed-in user (valid JWT) | WebSocket | `componentPath` | socket closed, code 1011 `InternalServerError` | no |
| Any, including admin | `/api/mutation`, `/api/query`, `/api/action` (typed client methods, raw POST) | `componentPath` in the body | `Could not find public function for 'lib:<fn>'`: the field is ignored and the path is looked up in the app (wrong key: HTTP 401) | no |
| Any, including admin | `/api/run/<id>` | `lib/<fn>` with `componentPath`, `reach/lib/<fn>`, `components/reach/lib/<fn>` | `Could not find function` (wrong key: HTTP 401) | no |
| Any, including admin | all routes | `reach/lib:<fn>`, `components/reach/lib:<fn>`, `lib:<fn>` without `componentPath` | `Could not find (public) function` (wrong key: HTTP 401 or socket closed) | no |
| Any, including admin | all routes | `reach:lib:<fn>` | HTTP 400 `BadConvexFunctionIdentifier ... Invalid module path 'reach:lib'` (WebSocket: socket closed) | no |
| Admin key | `/api/run_test_function` | `componentId` of `reach`, inline query over `rows` | HTTP 200, returned the row count | read only |
| No key | `/api/run_test_function` | same, no `adminKey` field | HTTP 400 `BadJsonBody` (missing field); with `adminKey: ""`, HTTP 401 `BadAdminKey` | no |
| Wrong key | `/api/run_test_function` | same | HTTP 401 `BadAdminKey` | no |

Only `/api/function`, the WebSocket and `/api/run_test_function` can address a component. `/api/function` refuses every call without the admin key, even the app's public query, before it looks at the target. On the WebSocket, when an ordinary connection sends `componentPath`, the server closes the socket.

### Controls

- **Positive control (CLI, admin key).** `convex run --component reach lib:add '{"tag":"cli"}'` returned `"component add ok: cli"`, `lib:count` returned `1`, `lib:act` returned `"component action ok: cli"` and `lib:addInternal` returned `"component internal ok: cli"`. `app:listTags` then included the rows `cli`, `via-action:cli` and `internal:cli`. The probe's admin attempts with `componentPath` over `/api/function` and the WebSocket also ran all four, each writing its row.
- **The app's own internalMutation** (`app:appInternal`) ran with the admin key on all six routes (one row each). With no key it was refused: `Could not find public function for 'app:appInternal'` on the typed client, the WebSocket and raw `/api/mutation`, `Could not find function` on `/api/run`, and HTTP 403 `BadDeployKey` on `/api/function`. With a wrong key: HTTP 401 `BadAdminKey`. Over the WebSocket, the client logged `Failed to authenticate`, reconnected without auth and got the same not-found error.
- **Routes work for a caller with no key.** `app:listTags` with no key succeeded on the typed client, WebSocket, raw `/api/query` and `/api/run`. A raw WebSocket `Mutation` for `app:callAdd` with no key ran and wrote a row through the component. So the refusals are specific to component targets, not broken routes.
- **The JWT was accepted.** `app:whoami` returned `"user_1"` over HTTP with `setAuth` and over a WebSocket `Authenticate` of type `User`.

### Commands and trimmed output

```
$ cx.sh run --component reach lib:add '{"tag":"cli"}'
"component add ok: cli"
$ cx.sh run --component reach lib:addInternal '{"tag":"cli"}'
"component internal ok: cli"
$ node probe.mjs "ConvexHttpClient.function"
/api/function | add | componentPath "reach" + path "lib:add" | admin | OK      | rows+1 | component add ok: x
/api/function | add | componentPath "reach" + path "lib:add" | none  | REFUSED | rows+0 | {"code":"BadDeployKey","message":"The provided deploy key was invalid for this deployment. ..."}
/api/function | add | componentPath "reach" + path "lib:add" | wrong | REFUSED | rows+0 | {"code":"BadAdminKey","message":"The provided admin key was invalid for this instance"}
/api/function | add | "reach/lib:add"                        | admin | REFUSED | rows+0 | Could not find function for 'reach/lib:add'. ...
SUMMARY attempts=60 adminOk=4 nonAdminOk=0
$ node probe.mjs "raw POST"
raw POST /api/{mutation,query,action} | componentPath "reach" + path "lib:FN" | admin | ok 0/4 | Could not find public function for 'lib:...'
SUMMARY attempts=180 adminOk=4 nonAdminOk=0          (the 4 are /api/function with componentPath)
$ node ws-raw.mjs
== app public mutation app:callAdd, no key (control)
   rows+1; frame: {"type":"MutationResponse","success":true,"result":"component add ok: via-app:ws-raw",...}
== component mutation lib:add, componentPath reach, admin key (control)
   rows+1; frame: {"type":"MutationResponse","success":true,"result":"component add ok: ws-raw",...}
== component mutation lib:add, componentPath reach, no key
   rows+0; closed code=1011 reason=InternalServerError
== component internalMutation lib:addInternal, componentPath reach, no key
   rows+0; closed code=1011 reason=InternalServerError
== component action lib:act, componentPath reach, no key
   rows+0; closed code=1011 reason=InternalServerError
== component query lib:count, componentPath reach, no key
   rows+0; closed code=1011 reason=InternalServerError
$ node jwt-probe.mjs
control: app:whoami via ConvexHttpClient.query with Bearer | rows+0 | OK "user_1"
ConvexHttpClient.function /api/function componentPath reach lib:add with Bearer | rows+0 | REFUSED {"code":"BadDeployKey",...}
control: WebSocket User auth, query app:whoami | rows+0 | OK {"type":"QueryUpdated","value":"user_1",...}
WebSocket User auth, Mutation lib:add componentPath reach | rows+0 | REFUSED socket closed code=1011 reason=InternalServerError
```

### Component HTTP routes

A component's functions were reachable over HTTP only when the component defined a route and the app mounted it:

| Setup | Request | Result |
|---|---|---|
| No `http.ts` anywhere | any path on 3211 | 404 `This Convex deployment does not have HTTP actions enabled.` |
| App `http.ts` with `GET /ping` only | `/reach/add`, `/reach/lib/add`, `/lib/add`, `/add` (GET and POST) | 404 `No matching routes found` (`/ping` returned `pong`) |
| `app.use(reach, { httpPrefix: "/reach/" })`, component has no `http.ts` | push | refused: `HTTP mount HttpMountPath("/reach/") is invalid: Child component ComponentName(Identifier("reach")) doesn't have any HTTP routes.` |
| Component `http.ts` with `POST /add` calling `lib:add`, mounted at `/reach/` | `POST /reach/add` with no key | 200 `component add ok: component-http-route`, rows 22 → 23 |
| same | `GET /reach/add`, `POST /reach/lib/add` | 404 `No matching routes found` |

### What this means for the design

On the local backend, "the component's storage operations can be called only by the app's server code" holds, on three conditions:

- The component defines no HTTP routes. If it did and the app mounted them, they would be public, as `POST /reach/add` was. A mount with no routes is refused at push, so the product cannot mount the component by mistake.
- The app exports no public function that passes caller-supplied input to a component storage mutation without its own check. `app:callAdd` wrote a component row for a caller with no key, so the app's public functions are the boundary.
- The admin key, and any deploy key, stay out of the browser and out of client bundles. With the admin key, every component function runs directly.

Observed: every attempt without the admin key failed and wrote nothing. Inferred, not observed: the server makes the check, keyed on admin auth, as the comment in `protocol.ts` says. The server's own log line for the 1011 close was not captured, because the CLI starts the backend with its output discarded. The protocol comment names mutations and actions only, but query subscriptions with `componentPath` were refused the same way.

### Not verified

- Convex cloud. Only the local backend was run.
- Other key types (production deploy keys, preview keys, personal access tokens). Only the local admin key, a wrong admin key, no key and a user JWT were tried.
- Passing a function handle string (from `createFunctionHandle`) as a client's function path. The product does not hand handles to clients.
- Other convex or backend versions than those above.

Process clean-up and downloads: `convex dev` and one probe task were stopped through the task runner. That left `sh.exe` (the wrapper), the CLI's `node.exe`, `convex-local-backend.exe` and `esbuild.exe` running, as in both earlier runs. Each one came from `./cx.sh dev` or had its executable under this run's scratch folder. I stopped all four by PID. A further listing found no process referencing the scratch folder or the worktree, and nothing listening on 3210 or 3211. Then the scratch folder was deleted, with `node_modules`, the backend binary and the local dashboard. convex 1.49.0 and its dependencies came from the npm registry. The CLI fetched the backend `precompiled-2026-10-22-1447815` and the local dashboard (not opened) from github.com/convex/convex-backend/releases. While downloading, the CLI said it was staging in the system temp folder, which the wrapper does not redirect. An empty folder `.tmpTuQFGr` there was created two seconds before the deployment came up. It is probably the CLI's, but that was not confirmed, so it was left in place.

## Addendum 3: the organisation claim `o` (2026-11-13)

Two facts measured before the organisation claim was built (ARC-0083, ARC-0088).

### How `getUserIdentity()` hands over a claim whose value is an object

**Answer: as dotted keys.** A token carrying `o: { id, slg, rol }`, signed by core's signer and accepted through the data-URI JWKS, arrived as three top-level members `o.id`, `o.slg` and `o.rol`, with no `o` member. This matches Convex's custom-JWT documentation, whose example reads `identity["properties.id"]`. So the token keeps `o` as an object; `getEvoIdentity` reads the dotted keys and also accepts an `o` object.

**How established.** Run on the pinned local backend (`precompiled-2026-10-22-1447815`, convex 1.49.0) through `pnpm test:local-backend`, 127.0.0.1 only, with no account or login. The query returned `ctx.auth.getUserIdentity()` unchanged:

```
{"issuer":"http://localhost:3000/auth","name":"Ada Lovelace","o.id":"k57a0b1c2d3e4f5a6b7c8d9e0f1a2b3c","o.rol":"member",
 "o.slg":"acme-research","picture":"https://example.com/ada.png","sid":"UD1FwFBLYMTtQzdJZdWYtw",
 "subject":"local-backend-user","tokenIdentifier":"http://localhost:3000/auth|local-backend-user","v":1}
```

The case TST-0130 in `test/local-backend/local-backend.check.ts` keeps checking this form on every run, and reads `getEvoIdentity`, `hasPermission` and `requireMembership` before and after a removal.

### The size of the custom claims and the session cookie with `o`

Measured by core's signer with the worst case of every claim: a name of 128 units of the costliest JSON, a 512-character picture, an organisation id of 64 characters, a slug of 40 and a role key of 32, and a user id of 64 (`packages/core/test/tokens/access-token.test.ts`).

| | Custom claims (bound 1,200 bytes) | Session `Set-Cookie` header (bound 4,096 bytes) |
|---|---|---|
| Without `o` (15-character user id) | 957 bytes | 1,776 bytes |
| With the worst `o` and a 64-character user id | 1,125 bytes | 2,065 bytes |

The worst `o` adds 168 bytes, its comma and name included. The design's estimate was 167, giving 1,124.

## Addendum 4: the verification claim `vat` (2026-11-15)

Three facts measured for the `vat` claim (ARC-0121, IMP-0113): how Convex hands a number claim over, whether a
reverification makes a subscribed query run again, and the token's size with `vat`.

### How `getUserIdentity()` hands over a number claim

**Answer: as a number, under its own name.** A token signed by core's signer for a session whose `lastVerifiedAt` was
set arrived with a top-level member `vat` whose `typeof` is `"number"` and whose value is the verification time in whole
seconds. A token for a session never verified has no `vat` member. `getEvoIdentity` reads it as `verifiedAt` (its value
times 1000), and `@evo-auth/convex`'s `requireRecentVerification` answers from it: within the window it returns, and
without `vat` it throws the `ConvexError` with `{ code: "reverification_required", maxAgeSeconds }`.

### A subscribed query when the token changes

**Answer: it runs again once when `vat` changes, and not when only `iat`, `nbf`, `exp` and `jti` change.** A
`ConvexClient` subscribed to a query that reads the caller's identity and returns its own run time, given four tokens in
turn through `setAuth`, each followed by 3 seconds of waiting:

| Token given | Runs seen |
|---|---|
| The first token, no `vat` | 1 (the subscription's first result) |
| A refresh: the same claims, a new `iat` and `jti` | 0 more |
| A reverification: the same claims and `vat` | 1 more |
| A refresh after it: the same `vat`, a new `jti` | 0 more |

So a reverification makes subscribed queries run again once, which the records accept (review 16 section 13 point 17),
and an ordinary refresh still makes none.

**How established.** The case "TST-0191 and TST-0192" in `test/local-backend/local-backend.check.ts`, run on the pinned
local backend (`precompiled-2026-10-22-1447815`, convex 1.49.0) through `pnpm test:local-backend`, 127.0.0.1 only, with
no account or login, asserts each count exactly and keeps checking it on every run.

### The size of the custom claims and the session cookie with `vat`

Measured by core's signer with the worst case of every claim, `o` included, and the largest 10-digit `vat`
(`packages/core/test/tokens/access-token.test.ts`).

| | Custom claims (bound 1,200 bytes) | Session `Set-Cookie` header (bound 4,096 bytes) |
|---|---|---|
| With the worst `o` and `vat`, a 64-character user id | 1,142 bytes | 2,092 bytes |

`vat` adds 17 bytes, its comma and name included, as the design said. The design's total was 1,141, from its estimate of
1,124 without `vat`; the measured base is 1,125 (Addendum 3), so the total is 1,142.

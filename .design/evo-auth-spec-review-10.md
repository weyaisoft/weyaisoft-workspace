<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 10

The spec author's rulings of 2026-11-11 on two points that came out of applying review 9 to the planning records. This file records the author's reply as given; the questions are summarised from the message that asked them. Where this file differs from `evo-auth-spec.md` or from reviews 1 to 9, this file wins.

## 1. Where Convex gets the public keys (review 9, ruling 7)

**Question.** Review 9's ruling 7 says "Convex's auth config points at the JWKS route under publicUrl; a data-URI JWKS, if ever needed, is derived from EVO_AUTH_PUBLIC_KEYS, never from a second copy." The accepted records (ARC-0007, ARC-0015, REQ-0026, IMP-0040, IMP-0025) already give Convex's auth config a data-URI JWKS derived from `EVO_AUTH_PUBLIC_KEYS`. The agent applying review 9 kept the data URI, for two reasons: a Convex cloud deployment cannot fetch a localhost `publicUrl`, which is the usual development setup; and how Convex caches a URL JWKS was not verified by the Convex spike, so a key added before it signs could be refused for an unknown time. Is the data URI the one design, or the URL?

**Ruling.** Data URI only, with no setting. The author withdraws the first sentence of review 9's ruling 7: it was written without checking ARC-0007, and the records were already correct. Both reasons hold. The JWKS route under `publicUrl` stays for other verifiers.

**Addition.** One thing to verify in the remaining spike work, alongside AES-GCM and the production-cookie probe: whether changing `EVO_AUTH_PUBLIC_KEYS` on the deployment is enough for `auth.config` to pick up the new key, or whether a redeploy is also needed. The documented rotation steps and the `keys` activate step follow whatever that shows. The activate step stays refused until Convex accepts a token signed by the new key.

## 2. What createAuthProxy and getAuth take

**Question.** ARC-0004 says `getAuth` and `createAuthProxy` take the config with the render-role and proxy-role objects. ARC-0016 defines the proxy as `createAuthProxy({target, clientAddress}, secrets, { logger })` with no config, yet the proxy needs `basePath` and the cookie names (`cookies.prefix`, `cookies.devMode`). Proposal: pass the shared config first, with `target` and `clientAddress` both required and no defaults; and say how `getAuth` receives its config.

**Ruling.** The proposal is accepted, with these signatures:

```ts
createAuthProxy(
  config: AuthConfig,
  options: { target: string; clientAddress: (request: Request) => string },
  secrets: ProxySecrets,                 // fromEnv("proxy")
  extras?: { logger?: Logger },
): (request: Request) => Promise<Response>

createGetAuth(
  config: AuthConfig,
  secrets: RenderSecrets,                // fromEnv("render")
  extras?: { logger?: Logger },
): (request: Request) => Promise<AuthState>
```

- `target` and `clientAddress` are both required, with no defaults. `publicUrl` and `target` differ by design, so `target` is never derived from `publicUrl`.
- `basePath`, `cookies.prefix` and `cookies.devMode` come from the shared config, so they cannot drift.
- The `getAuth` factory is named `createGetAuth`, matching `createAuth` and `createAuthProxy`. The app writes `const getAuth = createGetAuth(config, fromEnv("render"))`, so `getAuth(request)` in the React text stays correct as written.

**Records the author names.** ARC-0004 and ARC-0016 for the signatures; the items that carry the React text and the example app; the generated API reference; and, for point 1, the key-rotation docs and the `keys` activate step (the author expects IMP-0040 and IMP-0025 and has not read them).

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

## 3. Addendum: how keys activate knows Convex has the new key

**Question.** Section 1's addition says the activate step stays refused until Convex accepts a token signed by the new key. The records give `evo-auth keys activate` no way to observe that: before activation nothing signs with the new key, Convex accepts or refuses a token only inside a Convex function, and the command line cannot rely on any function of the user's app. Options put to the author: (a) a probe route registered on Convex that the command line calls with a short-lived probe token signed by the staged key; (b) no new surface, with the rule reworded around `evo-auth check` and the operator.

**Ruling.** (b), with no probe route. The author withdraws the wording "until Convex accepts a token": it asked for an observation the command line cannot make without new attack surface. A probe token signed with the staged key would be a valid Convex identity for its lifetime, so any app function that only checks that `ctx.auth.getUserIdentity()` is not null would treat its holder as signed in, and a probe claim protects only code that knows to look for it. A rollback is cheap, because the previous key stays in the public set throughout, so an operator step is enough.

The rule depends on the result of the key-pickup check in the local-backend suite (TST-0047). The records carry both rules and the command-line task follows whichever result is recorded:

- **If a pushless change reaches `auth.config`:** `evo-auth keys activate` is refused until `evo-auth check` shows the staged key's thumbprint in the Convex environment's `EVO_AUTH_PUBLIC_KEYS`. Setting the variable is then the whole condition, and the command line enforces it with no flag.
- **If a redeploy is needed:** `evo-auth keys activate` is refused until `evo-auth check` shows the staged key's thumbprint in the Convex environment's `EVO_AUTH_PUBLIC_KEYS`, and the operator passes `--confirm-redeployed`. The docs put "set the variable, then deploy" before activation. Without the flag, activate refuses and prints that step. The flag exists only in this case.
- **Either way:** activate prints the rollback command, `evo-auth keys activate <previous kid>`.
- **A deployment without Convex** needs nothing new: `check` compares the public set that deployment reads with the staged key, as it does now.

**Records the author names.** ARC-0007, ARC-0023, IMP-0042 and IMP-0025 for the reworded rule; IMP-0041 and TST-0047, whose recorded result selects the rule; the key-rotation docs; and the command-line reference for `--confirm-redeployed`.

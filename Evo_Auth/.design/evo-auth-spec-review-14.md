<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 14

The spec author's rulings of 2026-11-13 on what is built after phase 2. The owner changed the direction that day (DEC-0012). His words: "this isnt just about my apps i already highlighted i might opensource this so having a complete product is probably the best route and prevents work further down the line dont you think? push back if you disagree", then "lets think about it another way then what if i wanted to SaaS this?". The lead asked: "Do you want it designed so a hosted service stays possible, without committing to running one? My default is yes." He answered: "yes". Review 13 section 20's "phase 3 waits for a project that needs it" no longer holds.

The lead asked five things: (A) organisations, roles, permissions and invitations; (B) what to reserve so that several isolated apps on one server is an addition and not a rewrite; (C) passkeys; (D) a Google preset; (E) the order, the review level, the owner's checks and the risks. This file records the author's reply as given, in the author's order. The author read the built code (storage, token, provider and config shapes) and checked Clerk's `o` claim, Google's OpenID Connect reference and Playwright's release notes online that day.

The author agrees with the direction and with the order: Google, then passkeys, then organisations. One addition goes first: three small changes to code that is already built (section 1). Each would break existing users if it waited until after a public release.

No hosted service, customer dashboard, billing or company single sign-on is built. Email sign-in needs a mail-sending account, which is the owner's call and was not asked for.

## 1. Several isolated apps on one server (B)

**One process (or one `createServer`) and one file per app already isolates, and a hosting layer would sit above.** The built code already supports it:

- storage arrives per request (`handler(request, {storage})`);
- secrets are an object passed to `createAuth`, not read from the environment inside;
- core's only module-level state is weak-keyed caches and constants.

So a host that maps each origin to its own config, secrets and storage needs no tenant column, no tenant parameter in the storage contract and no change to ids. Confidence: 80%.

**Change now, before any public release:**

1. **Access-token verifier.** It refuses any claim it does not know (`packages/core/src/tokens/verify.ts:171-172`). Adding `o` would then break every older verifier. In the phase 2 layout the server and the app are separate deployments, so their versions will drift. The fix: version 1 verifiers ignore unknown claims and keep checking every claim they do know, and `v` stays the switch for a real breaking change. JWT's own standard (RFC 7519) says claims not understood are ignored. Stricter review. Confidence: 85%.
2. **`checkPublicConfig` in React.** It refuses unknown fields, and provider entries holding anything beyond `id` and `label` (`packages/react/src/provider/config.ts:57`, `:66-68`). Passkeys will add a field. The fix: ignore unknown fields and keep checking known ones. Confidence: 75%. This bites less often than the verifier, because core and react usually ship together in one app, but pnpm can leave them at different versions.
3. **An isolation test.** Two `createAuth` instances in one process, with different config, secrets and storage, share no sessions, rate limits or keys. Confidence: 80%.

**Reserve now in the architecture, with no code:**

- **One app is one origin. Apps never share a host by path.** `__Host-` cookies require `Path=/`, so two apps on one host would share cookies.
- **Issuer, audience and keys are per app.** The issuer (publicUrl) and audience (appId) are unique to each app, and each app has its own signing key set. Key ids are thumbprints, so they never collide.
- **Ids are unique within an app only.** Nothing may assume they are unique across apps.
- **Webhook endpoints get an `events` list later.** An endpoint without one receives only the three user events. That makes organisation events opt-in, so older receivers never see them, which matters because `verifyWebhook` refuses unknown types (`packages/core/src/webhooks/index.ts:235-250`).
- **On Convex, one deployment or component instance per app.**

## 2. Google preset (D)

Google needs four things beyond a named factory and docs:

1. **Reverification.** `oidc()` sends `prompt=login` and `max_age=0` (`oidc.ts:216-219`). Google's OpenID reference lists only `none`, `consent` and `select_account` for `prompt`, and does not list `max_age` (checked by the author that day). The author expects Google to refuse `prompt=login`, and has not confirmed it. `google()` should send only `prompt=select_account`, as `github()` does. A missing `auth_time` already passes (`id-token.ts:205-209`).
   - The consequence: a Google reverification confirms which account, but does not force a fresh login. The docs should say so, and that passkey reverification is the strong one.
   - Confidence: 80%.
2. **Issuer.** Google says `iss` is "always `https://accounts.google.com` or `accounts.google.com`". `google()` should accept both, through an internal list and not a public option. Confidence: 75%.
3. **Login.** Google sends no `preferred_username`, so `google()` should map login to email through `oidc()`'s existing `profile` option. It stays display only. Confidence: 85%.
4. **Optional `hostedDomain`.** It sends `hd` and refuses an id_token whose `hd` claim is not that domain. Google says to check the claim and never the email domain. A company app restricting sign-in to its own domain is a normal use, and doing it wrong is a security hole. Confidence: 70%.

Google requires the client secret even with PKCE. The owner's by-hand check needs a Google OAuth client in his own Google Cloud console.

## 3. Passkeys (C)

**How it fits:**

- **It is not a Provider.** Provider's `kind` stays `oauth2 | oidc`. Passkeys get their own config block, `passkeys: { enabled, rpId? }`, and their own flows.
  - `rpId` defaults to publicUrl's hostname and may be set to a parent domain.
  - The expected origin is publicUrl's origin, matched exactly.
  - Confidence: 85%.
- **Add only, with no sign-up by passkey.** A signed-in user adds a passkey, and adding one uses up a recent reverification, exactly like linking: `link.ts` clears `lastVerifiedAt`, so one reverification covers one link. Clerk works the same way, and it avoids users who have no profile. Confidence: 80%.

**The ceremonies:**

- **Settings.**
  - Registration: `residentKey: required`, `userVerification: required`, `attestation: none`.
  - Algorithms: ES256 (-7) and RS256 (-257). Windows Hello still uses RS256 on many machines.
  - Sign-in: a discoverable credential with an empty `allowCredentials` and `userVerification: required`.
  - Ed25519 stays out until the Convex runtime is proven to support it.
  - Confidence: 80%.
- **Account rule.** A passkey sign-in finds the user by credential id only, through a SHA-256 hash index. It never uses email, and never the user handle alone. The user handle is the user's `_id`, and it is checked against the passkey's owner. Confidence: 90%.
- **Challenges.**
  - Each challenge is 32 random bytes in a short-lived cookie, sealed with the same AES-GCM sealing as the OAuth flow cookie.
  - It is bound to its purpose (register, sign-in or reverify). For register and reverify it is also bound to the session id.
  - It lasts 120 s and is cleared on use.
  - Nothing is written to storage before a ceremony finishes, so unauthenticated options requests cost no writes, as with OAuth start. A replay would need the victim's HttpOnly cookie and the signed response together.
  - Confidence: 80%.
- **Sign counter.** If the stored and the returned counter are both non-zero and the returned one is not greater, refuse with the generic refusal and log `passkey.counter_regressed`. Synced passkeys report 0 and pass. Confidence: 85%.

**Storage and rules:**

- **A new `passkeys` table.** Fields: `userId`, `credentialId`, `credentialIdHash`, `publicKey` (COSE, base64url), `algorithm`, `signCount`, `transports`, `backupEligible`, `backedUp`, `name`, `createdAt`, `lastUsedAt`.
  - Indexes: `by_userId`, and `by_credentialIdHash` as unique.
  - Both adapters carry it. SQLite moves to schema version 2 through the existing migration, which is that machinery's first real use.
- **Last sign-in method.** The "can't remove the last sign-in method" rule counts passkeys along with accounts.
- **Removal, deletion and bans.** Removing a passkey needs a recent reverification. Deleting a user removes their passkeys through the cleanup chain. A ban blocks passkey sign-in like any other.
- **Reverifying with a passkey.** The assertion is limited to the user's own credentials, with user verification required. Then the existing reverify flow stamps `lastVerifiedAt`, so it stays the only code that writes it.
- **Events.** New auth events `passkey_added` and `passkey_removed`. Adding or removing a passkey also fires `user.updated` through the webhook slot, by the same rule as link and unlink.

**Endpoints**, under the self-service origin and CSRF rules:

- POST `{basePath}/passkeys/register/options` and `/register/verify`
- POST `/signin/options` and `/signin/verify`, with a per-address bucket on verify
- POST `/reverify/options` and `/reverify/verify`
- GET `/passkeys`, PATCH `/passkeys/{id}` to rename, DELETE `/passkeys/{id}`

**No new dependency.** Core gains three small pieces:

- a minimal CBOR decoder: maps, arrays, integers, byte and text strings; length-capped; refusing indefinite lengths and duplicate keys;
- COSE key import into WebCrypto for EC2 P-256 and RSA;
- ECDSA DER-to-raw signature conversion.

With `attestation: none` there is no certificate parsing. It is a few hundred lines, tested against vectors from the spec and against real credentials. Confidence: 75%. The risk is parser bugs, hence the stricter review.

**On Convex**, verification runs in the HTTP action. Whether RSA (RSASSA-PKCS1-v1_5) and ECDSA verify work in the Convex runtime is unproven, so a spike settles that first.

**React:**

- `SignIn` shows "Sign in with a passkey" when passkeys are on and the browser has `PublicKeyCredential`.
- `UserProfile` gets a Passkeys section: a list with name, when created, when last used, and synced or this device only; plus add, rename and remove.
- A new `usePasskeys()` hook.
- The reverify dialog offers a passkey when the user has one.
- Convert base64url by hand and not with `parse*FromJSON`, which older Safari lacks.

Mockups needed: the `UserProfile` Passkeys section, the `SignIn` button, and the passkeys block on the admin user page.

**Admin and hub.** The admin user page lists passkeys, and an admin can remove one; the event records which admin did it. Passkeys live at the hub, and client apps see nothing new.

**What the three-browser suite can prove.** The repo pins Playwright 1.65.0. Its `browserContext.credentials` virtual authenticator arrived in 1.61, and the release notes say it "works in all browsers".

- It can prove: register, sign out, sign in with only the passkey, reverify, rename, remove and then be refused, refusal of a passkey made for another `rpId`, counter regression (the `signCount` option arrived in 1.64), and refusal for a banned or deleted user.
- It cannot prove real platform authenticators (Windows Hello, iCloud Keychain, Google Password Manager), phone sign-in by QR code, or real user-verification prompts. Those go in the owner's check.

**Stays out:** passkey autofill in the sign-in field, sign-up by passkey, attestation and authenticator-model names, telling the browser about deleted credentials, and Ed25519.

## 4. Organisations (A)

**Opt-in.** `organizations.enabled` defaults to false. While it is off nothing changes, and tokens carry no `o`.

**Data model**, on both adapters, with SQLite schema version 3. Confidence: 80%.

- `organizations`: `name`, `slug`, `imageUrl` (or null), `createdBy`, `createdAt`, `updatedAt`, `publicMetadata`, `privateMetadata`.
  - The slug is lower case `a-z0-9-`, at most 40 characters.
  - Indexes: `by_slug` (unique) and `by_creationTime`.
- `memberships`: `organizationId`, `userId`, `role`, `createdAt`, `updatedAt`.
  - Indexes: `by_organizationId_userId` (unique), `by_userId` and `by_organizationId`.
- `invitations`: `organizationId`, `role`, `tokenHash` (unique), `invitedBy`, `createdAt`, `expiresAt`.
  - A row is deleted when accepted or revoked, and a new sweep removes expired ones.
- `sessions` gains `activeOrganizationId?`, and `users` gains `lastActiveOrganizationId?`.

**Roles live in config, not the database.** Confidence: 80%.

- `organizations.roles` maps each role to a label and permissions. The defaults are `admin` and `member`, and `creatorRole` defaults to `admin`.
- Core fixes five system permissions: `org:profile:manage`, `org:profile:delete`, `org:memberships:read`, `org:memberships:manage` and `org:invitations:manage`.
- App permissions are `feature:action` names: lower case, at most 48 characters, at most 32 per role.
- Roles in a repo's config can be reviewed and set by any user or agent, which a dashboard cannot offer.
- A membership whose role disappears from config has no permissions, and `evo-auth check` reports it.
- Every organisation keeps at least one member holding `org:memberships:manage`. Removing or demoting the last one is refused, and app admins can repair an organisation from the admin page.

**Who can create organisations:** `organizations.creation` is `"anyone"` or `"admins"`, default `"anyone"`, with a rate-limit bucket on creation. Confidence: 75%.

**The claim** is `o: { id, slg, rol }`, present only while an organisation is active. It carries no permission list and none of Clerk's feature claims (`fea`, `fpm`). Permissions are worked out from the role through the config every verifier already holds: `getEvoIdentity` and `createGetAuth` both take it. Confidence: 75%.

- **Size.** Today's worst case is 957 of the 1,200-byte budget for custom claims. The worst-case `o` (id at most 64, slug 40, role key 32) adds 167 bytes, giving 1,124. A permission list would not fit.
- **The cost.** The issuer's and verifier's role configs must agree, so `evo-auth check` should print a fingerprint of the roles.

**The active organisation** is per session, as in Clerk. Confidence: 80%.

- POST `/organizations/active` with an organisation id or null checks membership, writes the session and returns a new access token straight away.
- Every refresh re-reads the membership and drops `o` if it is gone.
- A new session starts at `lastActiveOrganizationId` if the user is still a member, and with none otherwise.
- A role change or removal reaches tokens within one access-token lifetime (60 to 900 s). Evo Auth's own organisation endpoints always read storage, never the claim.

**Invitations without email.** Confidence: 80%.

- POST `/organizations/{id}/invitations` takes a role and an expiry (default 7 days, maximum 30). It returns the link once: `{organizations.invitationUrl}?evo_invitation={token}`. The token is 32 random bytes, and only its hash is stored.
- A hook, `onInvitationCreated({organization, role, url, invitedBy})`, lets an app send the link itself. Nothing logs the token or the URL.
- Links are single-use. Whoever opens one while signed in joins with that role.
  - Accepting is POST `/invitations/accept`; it needs sign-in and refuses someone who is already a member.
  - GET `/invitations/{token}` previews the organisation's name and the role only.
- An existing user can also be added directly by user id, through the server API or the admin page.
- Invitations are never tied to or matched by email.

**Endpoints**, under `basePath` with the self-service rules:

- `/organizations`: GET (my organisations) and POST (create)
- POST `/organizations/active`
- `/organizations/{id}`: GET, PATCH and DELETE. DELETE needs `org:profile:delete` and a recent reverification.
- GET `/organizations/{id}/members`
- `/organizations/{id}/members/{userId}`: PATCH and DELETE. Deleting yourself is leaving.
- `/organizations/{id}/invitations`: GET and POST, plus DELETE `/organizations/{id}/invitations/{invitationId}`
- GET `/invitations/{token}` and POST `/invitations/accept`

The server API mirrors these:

- organisations: `createOrganization`, `getOrganization`, `listOrganizations`, `updateOrganization`, `deleteOrganization`;
- members: `addMember`, `setMemberRole`, `removeMember`, `listMembers`;
- invitations: `createInvitation`, `revokeInvitation`;
- plus organisation metadata.

The admin routes under `{basePath}/admin/` get the same set.

**What changes in core:**

- A new `organizations` flow family on the existing Transaction interface. The contract itself does not change: there are new tables and indexes in `records.ts`, and new contract-suite cases.
- Token issue and refresh read `activeOrganizationId`.
- The user-deletion chain removes memberships.
- A new sweep removes expired invitations.
- New auth events: organisation created and deleted; member added, removed and role changed; invitation created, revoked and accepted.

**The Convex function check:**

- `getEvoIdentity` gains `organization: {id, slug, role, permissions} | null`, built from the claim plus config, and a `hasPermission(identity, "x:y")` helper.
- For a mutation that must not trust a claim up to one token lifetime old, `requireMembership(ctx, components.evoAuth, organizationId, permission)` reads the component.
- `createGetAuth` gets the same pair.
- Confidence: 75%.

**React:**

- Hooks: `useOrganization()` (active organisation, role and `has()`) and `useOrganizationList()` (memberships, `setActive`, create).
- Components: `OrganizationSwitcher`, `CreateOrganization`, `OrganizationProfile` (members, invitations, settings), `AcceptInvitation`, and `<Protect permission role>`, which only hides UI.
- All of them need mockups, as do the admin Organizations list, the admin organisation page and the memberships block on the admin user page.

**Admin surface.** App admins can act on any organisation whatever their organisation role. It adds an Organizations tab, an organisation page (members, invitations, metadata, delete) and the user's memberships on the user page.

**Webhooks** are opt-in through the `events` list. Confidence: 75%.

- New events: `organization.created/updated/deleted` and `organizationMembership.created/updated/deleted`.
- There are no invitation events; an accepted invitation shows up as `organizationMembership.created`.
- Deleting an organisation sends only `organization.deleted`, and the receiver drops its memberships.
- Deleting a user sends `organizationMembership.deleted` for each membership, through the cleanup chain.

**Hub.** Organisations are per app. The hub does not carry them, and each client app keeps its own. Confidence: 75%.

**Stays out:**

- SAML and enterprise single sign-on;
- verified domains and joining by email domain, which the email rule forbids anyway;
- billing, plans and Clerk's feature claims;
- organisation metadata in the token;
- per-organisation custom roles, seat limits and nested teams;
- more than one active organisation per session;
- impersonation, email sending and email-bound invitations;
- organisations shared across apps through the hub.

## 5. Order, review and checks (E)

| # | Task | Review | Owner's check |
|---|---|---|---|
| 1 | Section 1's changes: verifier, publicConfig, isolation test | stricter | none |
| 2 | Google preset | stricter (sign-in) | Sign in with Google on the example, see the avatar, confirm identity again through Google. |
| 3 | Spike: RSA and ECDSA verify in the Convex runtime; Playwright credentials in all three browsers | none | none |
| 4 | Passkey and organisation mockups together | owner review | Approves the mockups. |
| 5 | WebAuthn verification in core | stricter | none |
| 6 | Passkey storage, flows and endpoints on both adapters; SQLite v2 | stricter | none |
| 7 | Passkey React, admin block, three-browser cases | normal | On his PC: add a passkey with Windows Hello, sign out, sign in with only the passkey, confirm identity with it, remove it and see it refused. |
| 8 | Organisation storage, flows and server API; SQLite v3 | stricter on permission rules | none |
| 9 | Organisation endpoints, active organisation, `o` claim, identity helpers | stricter | none |
| 10 | Invitations | stricter | none |
| 11 | Organisation webhooks | normal | none |
| 12 | Organisation React and admin, three-browser cases | normal | Create an organisation and copy an invite link into a second browser. That user joins as a member and cannot open settings. Make them admin, and within one token lifetime they can. Switch between personal and the organisation. Remove them and they lose access. The admin page shows each step. |

**Why this order:** Google is the smallest piece and stands alone. Passkeys are self-contained and change no claim. Organisations are the largest, touch the token, and depend on the verifier change from step 1 being shipped first. Confidence in the order: 80%.

**Largest risks:**

1. Our own WebAuthn parsing code.
2. RSA or ECDSA verify missing from the Convex runtime (step 3 settles it).
3. Role changes taking up to one token lifetime to reach tokens, and role configs drifting between issuer and verifier.
4. Leaked invitation links.
5. The size of the organisation UI.
6. Google reverification being weaker than its name suggests.

Author's rating: complexity high, confidence 75%. What holds it down is the unproven Convex crypto and the size of the organisation UI.

Author's recommendation: start with step 1. The verifier change is small now, but it cannot be made after a public release without breaking deployed apps.

Author's sources: Clerk session tokens (clerk.com/docs/guides/sessions/session-tokens), Google OpenID Connect (developers.google.com/identity/openid-connect/openid-connect), Google security bundle (developers.google.com/identity/siwg/security-bundle), Playwright release notes (playwright.dev/docs/release-notes).

## 6. The lead's defaults

Within DEC-0001, each the lead's and not the owner's words:

- **Mockups.** Every new screen is in the look the owner has already approved, so each mockup is made, shown to him and built; none is put to him as a question (his rule of 13 November). The author's "owner review" for step 4 is read that way.
- **The owner's by-hand checks** (Google, Windows Hello, the organisation walk-through) are his own checks, like TST-0106, and block nothing. The Google check needs a Google OAuth client from him and the passkey check needs his PC; the three-browser suite proves each path with a fake provider or a virtual authenticator meanwhile.
- **Steps 1, 2 and 3 do not depend on each other** and are built at once.

## 7. Rulings after the spike and the records pass (2026-11-13)

The spike of section 5 step 3 is recorded in `docs/spikes/webauthn.md`: both unproven facts hold. Records pass 23 found four points that needed the author's ruling. The author's reply, as given.

1. **Passkeys at the hub: the chooser page gets a plain link, and still no script.** The chooser page stays as built: no script, same content policy. When passkeys are on, it adds one link, "Sign in with a passkey". The link goes to the hub's own `signInUrl` and carries the current authorize request as the place to return to. That is a hub-origin address, so the existing redirect rule allows it. The hub's React sign-in page runs the passkey ceremony, which gives the person a hub session, and the browser goes back to authorize, which now issues the code. Two changes follow:
   - **When the chooser shows.** Today it shows only when the hub has more than one provider. That becomes "more than one way in", counting the passkey as one. Otherwise a hub with one provider plus passkeys sends everyone straight to that provider, and someone who has only a passkey cannot get in at all.
   - **No loop on `prompt=login`.** The trip back uses the same return-to-authorize path the provider links already use, so a request carrying `prompt=login` does not send the person round in a circle. If they are already signed in at the hub, the hub page does a passkey reverification instead of a fresh sign-in.

   So the person with only a passkey clicks the link, uses their passkey, and lands back at the client app signed in. That is a hub case in the three-browser suite. Confidence: 85%.

2. **The `o` claim on Convex: keep it as an object.** Convex's custom-JWT documentation says nested claims come through `getUserIdentity()` as dotted keys; its example reads `identity["properties.id"]`. So `getEvoIdentity` reads `o.id`, `o.slg` and `o.rol`, and also accepts an `o` object if the runtime passes one whole. IMP-0089 confirms which form actually arrives, with a token carrying `o` read through `getUserIdentity()` on the local backend, before its dependants are briefed. If neither form comes through, the fallback is flat claims named `o_id`, `o_slg` and `o_rol`, and never a JSON string, which means a second parse and escaped quotes eating into the 1,200-byte budget. Either way the token's shape is settled before any release. The author would not go flat from the start: the documentation answers the question, and the object matches Clerk's claim. Confidence: 80%. It is the only ruling here that rests on documentation and not on something run.

3. **Routes: the existing style.** GET and POST only, fixed paths, ids in the JSON body: for example `POST /passkeys/rename`, `POST /passkeys/remove`, `POST /organizations/members/remove` and `POST /organizations/active`. Reads stay GET wherever the existing GET routes already take parameters. This adds no path parsing and no new methods through the proxy, and the existing Origin and CSRF rules carry over unchanged. The REST shapes of sections 3 and 4 (PATCH, DELETE and id segments) are replaced by this. One security rule goes with it: **the invitation token never appears in a request address.** Preview and accept are both POST with the token in the body, `POST /invitations/preview` and `POST /invitations/accept`, which keeps it out of server logs and out of the Referer header; and `AcceptInvitation` reads the token from the link, then removes it from the address bar with `history.replaceState`. Confidence: 85%.

4. **The export check: exact names per task, and the pattern deleted at the end.** Each task's brief lists the exact names it lets through, as `verifyWebhook` was, never a looser pattern. The last task of each feature (step 7 for passkeys, step 12 for organisations) deletes that feature's left-out pattern and its exceptions, so the exception list does not keep growing. Where names go:
   - **core root:** `hasPermission`; `OrganizationChangeEvent` beside `UserChangeEvent`; the API row types `AuthApiOrganization`, `AuthApiMembership` and `AuthApiInvitation`. `google` needs no exception. Server API methods such as `createOrganization` are members of `createAuthApi`'s result, not exports.
   - **core `./storage`:** the record types the adapters need: the passkey, organisation, membership and invitation fields.
   - **never exported:** the WebAuthn internals: CBOR, COSE and the signature conversion.
   - **react root:** `usePasskeys`, `useOrganization`, `useOrganizationList`, `OrganizationSwitcher`, `CreateOrganization`, `OrganizationProfile`, `AcceptInvitation` and `Protect`. `react/admin` exports nothing new.
   - **convex root:** `requireMembership`, plus `hasPermission` re-exported from core so there is one implementation. `getEvoIdentity` gains a field, not a name.

   Confidence: 80%.

**What the spike changes: almost nothing.**

- **Credential encoding.** WebKit on Windows has no `toJSON`, so React turns credentials into JSON by hand as well as converting the base64url by hand, and never calls `credential.toJSON()`.
- **Ed25519** works on Convex but stays out: no normal authenticator offers only Ed25519, and the browser suite cannot produce one.
- **Server-side checks.** The rp.id hash check, the user-verification refusal and the synced label tested in core are the right split. A real browser would block a wrong rp.id itself, but the server checks it anyway.
- **Signature format.** The spike verified raw `r||s` signatures. A WebAuthn ES256 signature arrives DER-encoded, so the conversion from DER is ours and needs its own test vectors.

Author's rating for these rulings: complexity low, confidence 82%. Author's source: Convex custom JWT documentation (docs.convex.dev/auth/advanced/custom-jwt).

## 8. Rulings from drawing the passkey screens (2026-11-13)

The passkey mockups (`PRD/mockups/REQ-0133.html`, `REQ-0135.html`, `REQ-0136.html`) raised four points. The lead gave a default for each and the author's reply, as given: all four stand, with two additions to point 2.

1. **An app admin cannot remove a user's last way to sign in either.** The admin's removal is refused by the same rule as the user's. The plain message points to ban, which is reversible, or delete. If the passkey's device was lost or stolen, a ban cuts it off just as well and can be undone, and an account nobody can sign in to is only good for deleting. Confidence: 85%.

2. **A cancelled browser prompt goes back quietly.** When the user cancels the browser's own passkey prompt (`NotAllowedError`) during sign-in, add or confirm, the card or dialog returns to its normal state with no error box. `NotAllowedError` also covers a timeout and "no passkey on this device", and returning quietly fits those too. A cancel makes no server call, and the challenge cookie simply expires. The red refusal is shown when the server refused a completed ceremony. Two additions:
   - **Already registered.** The add request sends the user's existing passkey ids as `excludeCredentials`, so the same device is not registered twice. When the browser then throws `InvalidStateError`, a plain message is shown, not a quiet return: "This device already has a passkey for your account."
   - **Other browser errors.** Anything other than `NotAllowedError` or `InvalidStateError` (for example `SecurityError` from a misconfigured `rpId`, or `NotSupportedError`) gets the generic refusal box. Those are not the user's choice, and staying silent would hide a fault.

   Confidence: 85%.

3. **The default name is "Passkey on Windows"**, from the browser's system the way the Sessions list reads it. React computes it from the user agent and the user can edit it. The server receives only the name the user confirms, and holds it to a length limit with control characters removed. "Passkey" is the fallback when the system cannot be read. Confidence: 85%.

4. **A passkey is offered for every reverified action alike; none is provider-only.** Removing a passkey, deleting the account, disconnecting an account and the admin's ban, unban and delete all go through the one reverify flow that stamps `lastVerifiedAt`. A passkey with user verification is the strongest reverification the product has, stronger than Google's or GitHub's account picker, so refusing it anywhere would weaken that action. Removing a passkey after confirming with that same passkey is fine, because it proves the user holds it. Confidence: 90%.

Author's rating: complexity trivial, confidence 86%. Author's recommendation: `excludeCredentials` in the add options is the one new requirement here; without it the "already has a passkey" message can never appear.

## 9. Rulings after passkey storage was built (2026-11-13)

The developer of passkey storage (IMP-0086 stage 1) made choices where the design left room, and the organisation mockups raised two points. The lead gave a default for each of twelve points; the author's reply, as given: eleven stand, and point 1 is corrected.

**Passkey storage**

1. **The counter rule is corrected.** Section 3's rule ("refuse only when both counters are non-zero") was weaker than WebAuthn Level 3 section 7.2, which says: "If authData.signCount is nonzero or credentialRecord.signCount is nonzero", a value "less than or equal to" the stored one is "a signal, but not proof, that the authenticator may be cloned". The rule: once the stored counter is non-zero, any returned value that is not greater is refused, a returned 0 included, and logged as `passkey.counter_regressed`. Synced passkeys, which report 0 every time, pass. The stored value is the highest seen. Confidence: 80%; the author knows of no normal authenticator that drops from a non-zero counter back to 0, and on security the stricter side is taken.
2. **The user handle.** Sign-in refuses a response with no user handle. Reverify accepts a missing one and checks it when present; the passkey must be the session user's either way. It matches section 7.2: when the user is identified first, a present handle must equal theirs; when they are not, the handle must be present. Confidence: 90%.
3. **A passkey name with a control character is refused by name, not cleaned.** This replaces section 8 ruling 3's "control characters removed": telling the user is better than silently changing what they typed. Confidence: 85%.
4. **Removing a passkey does not use up the reverification**, as unlinking an account does not; adding one does. Confidence: 85%.
5. **Renaming a passkey records no auth event and fires no webhook.** The name is not in the webhook payload, and auth events are for security changes. Confidence: 85%.
6. **`rpId` has no public-suffix check.** When set it must equal publicUrl's hostname or be a parent domain of it with at least two labels, and never when the host is an IP address. A wrong value fails safe, because the browser refuses the ceremony; the docs say so. Confidence: 85%.
7. **At most 20 passkeys per user**, refused at add with a plain message. Confidence: 85%.
8. **The verify endpoint compares the credential id with the browser's own copy** and refuses a mismatch, plus two more checks at registration that section 7.1 says the server should fail the ceremony on: a credential id longer than 1023 bytes, and a credential id already registered for any user, which gets the plain refusal and not a storage error from the unique index. Confidence: 90%.

**Organisations**

9. **`GET /organizations` answers `{ organizations, canCreate }`**, computed on the server for the caller, so the switcher can leave out "Create organisation" when `organizations.creation` is `"admins"` and the person is not an app admin. Nothing about it goes in publicConfig, and the create endpoint still enforces the rule itself. Confidence: 90%.
10. **The mockups' presentation is confirmed**: the organisation page reached from the switcher as "Manage", creating as a dialog, and tabs for Members, Invitations and Settings. Nothing in the design depends on the shape. Endpoints take the organisation id in the body, so "Manage" works for any organisation the person belongs to, not only the active one. Confidence: 90%.

**Order**

11. **The hub chooser's passkey link (section 7 ruling 1) goes into the passkey React task** (section 5 step 7), with `packages/core/src/hub/**` in its paths and the stricter review on the hub part. It carries the rule that the chooser shows whenever there is more than one way in. Confidence: 85%.
12. **Organisation storage (step 8) starts as soon as passkey storage is merged, in parallel with the passkey endpoints**, provided the endpoints change no schema and leave `records.ts` alone. If they turn out to need either, that is merged first and organisation storage branches after it. Confidence: 85%.

Author's rating: complexity low, confidence 85%. Author's source: WebAuthn Level 3 (w3.org/TR/webauthn-3), sections 7.1 and 7.2.

## 10. Ruling after the hub chooser's passkey link was built (2026-11-13)

The developer of the chooser's passkey link (section 7 ruling 1) found a gap: a person whose only way in is a passkey, already signed in at the hub, who arrives at authorize with `prompt=login` or `max_age=0` (what a client app sends to re-confirm identity). The built rerun sends the person to the provider of their first linked account; they have none, so the hub refuses with `oauth_failed` and such a person can never re-confirm through the hub. The lead gave defaults; the author's reply, as given: all three stand, with one guard added.

1. **Only the person with no account at a listed provider goes to the passkey.** In the rerun branch, when passkeys are on and the user has no account at a listed provider (a provider since removed from the config included), the rerun goes to the same `signInUrl` link, with the rerun sealed in its cookie exactly as now. Everyone else keeps today's provider rerun, so built behaviour does not change for existing users. The link carries an explicit reverify marker: without it the hub's sign-in page, seeing a signed-in person, would redirect them straight back. The page then runs a passkey reverification and navigates back to authorize. Confidence: 85%.
2. **A passkey reverification satisfies `prompt=login` and `max_age=0`**, with the same stamp and the same `auth_time` rule as a provider rerun. OpenID Connect Core 3.1.2.1 asks for reauthentication, and a passkey assertion with user verification required is one. Confidence: 90%.
3. **Nothing new is refused on security grounds, and two rules go with it.** The reverify operation already refuses banned and deleted users and a regressed counter.
   - **No second redirect.** If authorize sees the same sealed rerun come back without a fresh verification, it does not send the person to the sign-in page again: it returns `login_required` to the client's `redirect_uri` ("If it cannot reauthenticate the End-User, it MUST return an error, typically login_required"). This stops any loop between the page and authorize and gives the page a proper Cancel: a person who dismisses the browser's prompt stays on the page with "Try again" and "Cancel", and Cancel goes back to authorize, which hands the client that error.
   - **Same session.** The return must be the hub session the rerun was sealed for. The reverify creates no session, so this holds; a check that binds by user is equally fine.

   Confidence: 80%.

One three-browser case is added: a passkey-only hub user re-confirms from a client app and gets a code with a fresh `auth_time`; a second run cancels the prompt and the client receives `login_required`.

Author's rating: complexity low, confidence 84%. Author's source: OpenID Connect Core 1.0, section 3.1.2.1.

## 11. Rulings after organisation storage was built (2026-11-13)

The developer of organisation storage (section 5 step 8) made choices where section 4 left room. The lead put ten points to the author with the default "stands as built"; the author's reply, as given: two change, one is newly ruled, the rest stand.

1. **Role escalation is closed: nobody grants beyond their own role.** As built, `org:memberships:manage` quietly equalled admin: a custom "manager" role could make itself admin. The rule: inside an organisation, a member may do the following only when the role involved holds no permission the actor's own role lacks:
   - give that role to anyone, themselves included;
   - create an invitation for that role (otherwise a second account gets round the rule);
   - change or remove a member whose current role holds that permission set.

   With the default roles nothing changes, because admin holds every permission. App admins in the admin routes and the server API are exempt. It is a security rule, so it lives in the storage operations, not only in the routes. It is deliberately stricter than Clerk. Confidence: 80%. It must be in storage before step 9 is briefed; the invitation case is built with invitations (step 10).
2. **`creatorRole` must hold `org:memberships:manage`**, refused at start-up otherwise. Stands. Confidence: 90%.
3. **A banned user can neither act in an organisation nor be added to one; a member whose user is deleted is not counted as a manager.** Stands. Confidence: 85%.
4. **`not_found` for someone who is not a live member, `forbidden` for a member without the permission.** Stands; non-members learn nothing. Confidence: 90%.
5. **The `organization_create` bucket counts only successful creations by members.** Stands. Confidence: 80%.
6. **Bounds and events.** Organisation name 1 to 64 characters; `imageUrl` https only, at most 2,048 characters; a role's label 1 to 64 characters; duplicate permissions in a role refused; no `organization_updated` auth event, since auth events are for security changes. The `organization.updated` webhook still fires for receivers keeping a copy. Stands. Confidence: 85%.
7. **`privateMetadata` is for the server API only**, as for users. Stands. Confidence: 90%.
8. **Roles reach storage as a policy argument** built by core from the validated config on the server. On Convex it relies on component functions being unreachable from clients, which the earlier spike confirmed. Stands. Confidence: 85%.
9. **The roles fingerprint is printed by both checks.** It is computed from config alone, so `evo-auth check` prints it as well as `evo-auth-server check`: a Convex app verifies tokens in its page-rendering code with its own copy of the config, so drift is possible there too. The role report (memberships whose role is no longer in config) needs storage and stays in `evo-auth-server check` only. Confidence: 75%. It does not block step 9.
10. **Only deleting an organisation needs a recent reverification**, on the member's route and the admin route alike. Removing another member and changing roles do not: both are reversible, and the last-manager rule prevents the damaging case. Confidence: 80%.

Author's rating: complexity low, confidence 82%.

## 12. Rulings after the organisation routes were built (2026-11-13)

The developer of the organisation routes (section 5 step 9, the routes half) raised four points. The lead gave a default for each; the author's reply, as given: three stand and point 3 changes.

1. **One refusal shape, and no 403 code.** Every refusal a screen must tell apart is 400 `invalid_request` with a `reason` member, the shape the passkey routes use: `forbidden`, `role_above_own`, `unknown_role`, `not_member`, `last_manager`, `slug_taken`, `creation_not_allowed`, `already_member`. A non-member gets the generic 404. Screens hide the actions a member's permissions rule out, which come from `GET /organizations/detail`, so `forbidden` appears only when a permission changed while the page was open. Confidence: 80%.
2. **The browser learns about organisations from publicConfig**, built in step 12 with the screens: `organizations: { enabled, roles: [{ key, label }] }`, with no permission lists. Role keys and labels are product wording an app ships on its pages anyway, so signed-out visitors seeing them is fine; the config reference says plainly that labels are public. The tolerant reader of section 1 means the new field breaks no older React package. Confidence: 80%.
3. **The member count is exact, kept on the organisation's row.** A `memberCount` field on the organisation row is written in the same transaction as every membership insert and delete, the batches that delete a user's memberships included. Both adapters run each operation in one transaction, so the count cannot drift while every path updates it; a contract case checks the count equals the membership rows after each operation. The admin list then shows exact counts with no extra reads on Convex. Organisation storage is not released, so the field needs no migration now; added after a release it would need one and a backfill. Member lists carry `createdAt` as the join date. It lands in the storage flows before the admin list of step 12 is briefed. Confidence: 80%.
4. **The config reference's text for `organizations.roles`** is corrected with the next core change to say both checks print the fingerprint (section 11 ruling 9). No objection.

Author's rating: complexity low, confidence 80%.

## 13. Rulings after invitations and the active organisation were built (2026-11-13)

Invitations (section 5 step 10), the member count (section 12 ruling 3) and the active organisation with its claim (step 9) were built. The lead put four points to the author with the default "stands as built"; the author's reply, as given: point 1 changes, point 2 gets one change, point 3 stands, and point 4 stands except the member count's fallback.

1. **The invitation hook runs after the commit, and only the hash crosses into storage.** As built, `createInvitation` ran `onInvitationCreated` inside the operation's transaction, so on Convex the link, which holds the token, was passed into the component mutation as an argument. Convex's log streams carry only the size of a function's arguments, but the problem is what the hook is for: an app delivering the link from inside a mutation cannot send anything there, so it would schedule an action with the URL as an argument, and scheduled functions keep their arguments, which would store the token in Convex's system tables; on SQLite a delivery call inside the transaction would hold the write lock while it waits on the network. The rule:
   - The token is made and hashed in the HTTP action (Convex) or before the transaction (server). Only the hash crosses into the component mutation or the storage operation.
   - `onInvitationCreated({ organization, role, url, invitedBy })` runs after the commit; on Convex that is in the HTTP action, which can call a mail service directly.
   - If the hook throws, the invitation still exists and the response still returns the link for the inviter to copy; `invitation.hook_failed` is logged.
   - The server API's `createInvitation` returns the URL to its caller.
   - ARC-0084 is amended: this hook delivers after the commit, unlike the data hooks, which stay inside the transaction.

   What is given up: an app cannot record "invitation sent" in the same transaction as the invitation. Confidence: 80%. Before any release.
2. **`requireMembership(ctx, component, organizationId, permission, config)` stands with its fifth argument**, matching `getEvoIdentity(ctx, config)`, and `hasPermission` stands as one standalone function. One change: with organisations off it throws a configuration error naming `organizations.enabled`, not `forbidden`; that is a developer's mistake, and `forbidden` would send them looking at roles. Not a member, or a role lacking the permission, stay `forbidden`; no identity stays `unauthenticated`. Confidence: 75%.
3. **The active organisation through a refresh rotation stands**: `POST /organizations/active` answers its new access token through a refresh-token rotation, a refresh cookie from another session is refused with nothing written, setting the active organisation records no event and fires no webhook, and a membership that is gone clears the session's field and leaves the user's last-organisation field, since a new session re-checks membership before using it. Confidence: 85%.
4. **Invitation details stand, except one.** Accepting records `invitation_accepted` only, as long as the admin events view shows it as a join. A refused accept leaves the link usable; expired rows are left for the sweep, and accept still refuses an expired row by its expiry time; revoking needs `org:invitations:manage` and no role check, since it can only take power away. The list is at most 100 open invitations with a truncated flag; `POST /invitations/preview` counts one `self_read` hit per client address; `invitedBy` is the caller's own id for a member or an admin, and the server API names an existing live user. **Change:** SQLite schema version 3 is not released either, so `memberCount` is required there too and the read-time fallback is dropped. Confidence: 80%.

Author's rating: complexity low, confidence 80%.

5. **The server API's `createInvitation` returns the link and runs no hook, on every adapter** (added after ruling 1 was built; the author's reply, as given). On Convex the server API runs inside the app's own mutation, so nothing can run after that mutation commits; running the hook after the commit on the standalone server alone would make one API whose hook fires on one adapter and not the other, and an app moved from the server to Convex would lose delivery without an error. The caller already holds the link and delivers it itself. `onInvitationCreated` therefore fires only for invitations created through the HTTP routes. `docs/server-api.md` says so, with one line for Convex: deliver the link from an action that called the mutation (`runMutation` returns it), and never pass it to `ctx.scheduler`, because scheduled functions keep their arguments and the token would then be stored. Confidence: 85%.

## 15. Rulings after the owner's real-account session (2026-11-14)

The owner ran his four own checks by hand with real accounts on 14 Nov 2026 (TST-0095, TST-0106, TST-0135, TST-0136, all passed). His session raised four design points. The author's rulings follow as given, numbered 15 by the author.

### 15.1 Real provider logos

**Ruling:** logos come through one optional provider field, `icon`. The built-in `github()` and `google()` set it to the official marks. Everything else keeps the letter tile unless the app supplies its own.

**What changes**
- **core, the provider interface.**
  - New optional member `icon: { light: string; dark?: string }`.
  - Each value must be a `data:image/svg+xml` or `data:image/png` URI of at most 8 KB. `validateConfig` checks it and refuses anything else by name, including `https:` URLs.
  - Data URIs are required for two reasons: the hub page's content policy allows images only from `data:`, and an icon then needs no network.
  - `dark` falls back to `light`.
- **core, `github()` and `google()`.**
  - Both set `icon` from the official files, unmodified.
  - GitHub: the mark, black on light and white on dark. Its brand page allows the marks "only... in white, black", and forbids "changing the color, dimensions, or combining with other words".
  - Google: the standard full-colour "G" in both themes. Google says "you can't change the size or color" and "Don't use monochrome versions".
  - Sources: `brand.github.com/GitHub_Logos.zip` and Google's `signin-assets.zip`. Download each into its own folder, check it, then commit only the SVG data.
- **core, `publicConfig`.** Provider entries gain `icon`. The tolerant reader from IMP-0081 means older React packages ignore it.
- **core, the hub chooser page.** It renders `icon` as `<img>` inside its existing policy, with `light` and `dark` switched by `prefers-color-scheme`.
- **react.**
  - `ProviderTile` renders `<img src={icon}>` when a provider has one, and the letter tile otherwise.
  - It applies everywhere tiles appear: the sign-in card, the profile's linked accounts, the confirm-identity dialog and the admin provider chips.
  - Never inline the SVG markup. An `<img>` can't run script from an SVG an app supplies.
- **Notice.** The marks aren't covered by the MIT licence. Add a trademark notice beside it saying they're the owners' marks, included only to identify the sign-in provider and not to be modified.

**What stays**
- The button wording. "Sign in with {provider}" and "Continue with {provider}" are both wording Google recommends.
- Button size and weight. All provider buttons are already equal, which meets Google's rule to display its button "at least as prominently as other third party sign-in options".
- `oidc()`, `oauth2()` and `evoHub()` show the letter tile unless the app passes `icon`.

**The check**
- Three-browser screenshots in light and dark: the sign-in card, the profile, the confirm-identity dialog and the admin chips show the GitHub mark and the Google G.
- The hub chooser shows both, with no refused image in the console.
- A custom `oidc()` provider shows its letter tile, and a provider given a data-URI `icon` shows that icon.
- `validateConfig` refuses an `https:` icon and one over 8 KB.

Confidence: 85%.

### 15.2 Admin search as you type

**Ruling:** login and email become prefix matches that run as the admin types. Search by id stays exact.

**What changes**
- **core, the admin flow and route.**
  - For `searchBy` login or email, the term is put through `searchForm` (lower case) and read as an index range on `by_loginLower` or `by_emailLower`.
  - The range runs from the term up to the term with its last character replaced by the next character. Core computes that bound once; each adapter doesn't.
  - Paging is the existing cursor, with the page size as now.
  - A contract case covers a prefix range containing a non-ASCII character.
- **react, the admin page.**
  - A search starts after a short pause in typing, about 250 ms, with no Enter needed.
  - A newer search cancels the one still in flight, and an answer that arrives out of order is dropped.
  - "Load more" works as now.

**What stays**
- The `searchBy` picker.
- Id search stays an exact lookup, because a prefix of a random id means nothing. It runs on the same pause, so it needs no Enter either.
- Display names stay unsearchable, since they have no index.

**The check**
- Three-browser: typing "mar" filters the list without Enter, and a mixed-case term finds a lower-case login.
- An email prefix finds its user.
- A pasted full id finds that user.
- With the first response held back and answering after the second, the list shows the second.

Confidence: 85%.

### 15.3 Two pictures in the header

**Ruling:** agreed. The switcher's Personal state shows a neutral person mark from the product's own icon set and never the user's picture. The user's picture appears once, in `UserButton`.

**What changes:** react `OrganizationSwitcher`, the Personal state only. An active organisation still shows its image or initial.

**The check:** a header screenshot with no organisation active shows one avatar and the person mark.

Confidence: 90%.

### 15.4 Which GitHub or Google account

**Ruling:** `github()` and `google()` ask which account on every sign-in by default.

**What changes**
- **core, `github()` and `google()`.**
  - Both send `prompt=select_account` on every authorize request, not only on reverification.
  - A new option, `selectAccount: false`, turns it off for an app that wants sign-in to go straight through.
  - GitHub documents the parameter: it "forces the account picker to appear". So does Google: `select_account` "prompts the user to select a user account".

**Why on by default:** the owner signed in as the wrong account twice without being asked. Signing in happens once per session lifetime, so one extra click costs little, and landing in the wrong account is confusing and hard to notice.

**What stays:** `evoHub()`, `oidc()` and `oauth2()` are unchanged. Reverification already sends `select_account`.

**The check**
- A unit test: both factories put `prompt=select_account` in the authorize URL by default, and leave it out with `selectAccount: false`.
- The fake provider in the three-browser suite receives the parameter.
- The owner's next by-hand pass shows GitHub's picker with his two accounts.

Confidence: 75%. This is partly taste, which is why the option exists.

**Order:** 15.3 and 15.4 are small and stand alone. 15.2 touches the admin flow and the contract suite. 15.1 is the largest: it touches the provider interface, `publicConfig`, the hub page and React, and needs the stricter review for the `validateConfig` icon rule and the hub page.

Sources: [GitHub brand toolkit](https://brand.github.com/foundations/logo), [Google sign-in branding guidelines](https://developers.google.com/identity/branding-guidelines), [GitHub account picker changelog](https://github.blog/changelog/2024-06-07-account-picker-updates-for-oauth-and-github-app-sign-in/), [Authorizing OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps), [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect).

### 15.5 Addendum to 15.1: Google's mark, equal weight, and the image policy (2026-11-14)

Asked by the lead after 15.1 was built on a branch, because the build met two things the ruling did not cover. The author's rulings follow as given.

**1. Google's mark: the icon-only button PNGs stand.**

The author checked the archive. It has 133 entries and no G on its own. Its icon-only SVGs are 10.6 to 10.8 KB and use `foreignObject`. The Light square at @2x is 80×80 px and 2,947 bytes. So the implementor's choice is the only official, unmodified file that fits the rule.

The rules for using it:
- **Never crop or trim the file.** Google says "Stick with the Google 'G' with fixed padding and size". Its square, border and corner radius stay as Google drew them, and the slight corner difference from our tiles is accepted.
- **The G inside a button boundary is the form Google allows on its own.** Its guidelines say to use the G alone only as an action button, never without the button boundary. That form fits the identification uses too: the profile and the admin chips.
- **Equal weight (added).** Every provider shows the same 20 px square. Google's is its own button square. GitHub's mark is drawn at the size of a letter-tile glyph, centred on a plain tile, not filling the whole 20 px. Otherwise GitHub's mark would be about twice the size of the G, which breaks Google's rule that its option has "similar visual weight". GitHub's mark stays unmodified, only placed smaller.
- **Light and dark** use the Light and Dark @2x files, drawn at 20 CSS px.

**The check:** light and dark screenshots of the sign-in card, the profile, the confirm-identity dialog, the admin chips and the hub chooser. The GitHub and Google marks read at the same size, and both match the letter tiles.

Confidence: 85%.

**2. `img-src 'self' https: data:` stands as the recipe.**

A `data:` image can't run script or send anything anywhere. The existing `https:` was already the wider of the two, because it lets an image load from any site. The only narrower choice would be serving icons from new same-origin routes, which adds surface to protect nothing. Two notes for the recipe:
- The docs should say `data:` is needed only when a provider has an icon. An app using only the letter tiles may leave it out.
- The hub page's own policy stays `img-src data:`.

Confidence: 85%.

Source: [Google sign-in branding guidelines](https://developers.google.com/identity/branding-guidelines).

## 16. Rulings on the security comparison's findings (2026-11-14)

The owner asked for Evo Auth's security to be compared with other open-source auth systems. A researcher read Better Auth, Auth.js, Convex Auth, Lucia, SuperTokens, Ory, Keycloak, Supabase Auth and Logto and their 162 published advisories against this code on 14 Nov 2026 and reported four findings, S1 to S4. The author's rulings follow as given, numbered 16 by the author. S1, S2 and S3 are real holes and get fixed. S4 isn't a hole, and the documented limit stays. The comparison's one open question, whether anyone outside can call the Convex component's public functions, was settled by a test the same day: neither a stranger nor a signed-in user can (`packages/convex/test/local-backend/component-direct-call.check.ts`).

### 16.1 (S1) An invitation outlives its creator

**Ruling:** it's a hole. It breaks section 11's rule that nobody grants beyond their own role, just later in time. Fix it by checking the creator's standing when the link is used, and don't void links when people change.

**Why check on use rather than void:** one check at accept covers removal, demotion, ban, deletion and a role edited in config, with no writes spread across every change path. Voiding would miss the config case and would need to run in four places.

**What changes**
- **core, invitations storage.**
  - The row records who issued it: `member`, `admin` or `api`. The schema isn't released, so this needs no migration.
  - `acceptInvitation` and `previewInvitation` both re-check the issuer:
    - **member:** a live member of the organisation, not banned or deleted, whose current role covers the invited role under section 11's subset rule;
    - **admin:** still listed in `admins.userIds` and live;
    - **api:** no check, because it's the app's own backend.
  - A link that fails the check answers `not_found`, the same as a revoked link, so the person holding it learns nothing more.
- **Both adapters.** No new table, only the extra field.
- **docs/security-model.md:** a link stops working when its creator loses the right to grant it.

**What stays:** single use, the expiry and the managers' revoke.

**The check:** unit tests on all adapters for each case:
- creator removed: refused;
- creator demoted below the invited role: refused;
- creator banned: refused;
- creator deleted: refused;
- admin creator taken off `admins.userIds`: refused;
- a server-API link: still works;
- the plain case: still joins;
- preview: answers the same way as accept in each case.

Confidence: 85%. Security review size.

### 16.2 (S2) Unlinking or removing a passkey ends no session

**Ruling:** it's a hole. The fix: when a user unlinks an account or removes a passkey, every other session of theirs ends. Sessions don't record how they were made.

**Why all others rather than only those made that way:** it's the simplest mechanism, and it's the safe outcome for the person this protects. Someone unlinking because they think the account was compromised wants every intruder out, including one who later confirmed identity some other way. The cost is that unlinking a harmless old account also signs out the user's other devices. It's a rare, deliberate action, and the confirm dialog can say so.

**What changes**
- **core, the link and passkey flows.**
  - A user's own unlink or passkey removal revokes every live session of that user except the current one, in the same operation.
  - An admin's passkey removal revokes all of that user's sessions, since none of them is the admin's.
  - New revoke reason `credential_removed`, recorded on each `session_revoked` event.
- **react.** The unlink and remove confirm dialogs add one line: "Your other devices will be signed out."
- **docs/security-model.md:** on Convex, an access token already issued keeps working until it expires (300 s by default), the same documented limit as signing out everywhere.

**What stays:** the current session, the reverification rules and the last-sign-in-method rule.

**The check**
- Unit: sessions A, B and C. Unlink from A ends B and C with reason `credential_removed` and leaves A. Passkey removal does the same. An admin removal ends all three.
- Three-browser: a second browser signed in through GitHub is signed out within one token lifetime after the first browser unlinks GitHub.

Confidence: 80%. Security review size.

### 16.3 (S3) The hub accepts any return address on an allowed site

**Ruling:** it's a hole. A victim's code, and so their id_token with name and email, can be sent to any page on an allowed origin that leaks its address. The fix is exact return addresses, as OAuth 2.1, RFC 9700 and every other system read here require.

**What changes**
- **core config, `hub.allowedClients`.**
  - Each entry becomes an exact callback address, such as `https://app.example.com/api/auth/hub/callback`.
  - The host wildcard from earlier rulings stays, as `https://*.example.com/api/auth/hub/callback`, with the same parent-domain and trailing-dot rules. The path must be exact and the entry may have no query.
  - `validateConfig` refuses an origin-only entry and its message names the form needed.
  - The hub isn't publicly released, so this format change breaks no outside user. The example's config is updated with it.
- **core, `checkClient`** (`hub/clients.ts:155`).
  - `client_id` stays the origin. `redirect_uri` must equal a matching entry byte for byte, with the wildcard host replaced by the matched host.
  - Any other path, an added query or a trailing slash is refused.
- **core CLI.** On a client app using `evoHub()`, `evo-auth check` prints the exact callback address to register at the hub, because that address is its fixed `{publicUrl}/{providerId}/callback`.
- **docs/hub.md:** the new entry form.

**What stays:** `prompt=none` still issues a code with nothing shown, which is safe once the address is exact. PKCE, the byte-for-byte check at the token route and the per-client buckets all stay.

**The check**
- Unit: an exact address passes. Each of these is refused: another path on the same origin, an added query, a trailing slash, an origin-only config entry.
- A wildcard entry passes for a matching host and exact path, and refuses another path.
- Three-browser hub cases pass with the new config, including the passkey rerun.

Confidence: 85%. Security review size.

### 16.4 (S4) A passkey challenge is used up only in the browser's cookie

**Ruling:** this isn't a hole. Keep the documented limit, `docs/security-model.md:84` and `:87`.

**Why:** the race needs two things at once, the victim's HttpOnly passkey cookie and their signed response. Anyone holding both in time can already sign in with them, and could equally take the session cookie that comes back. So winning the race gives an attacker nothing they didn't already have. SuperTokens fixed theirs, but their challenge lived where this precondition didn't hold. The OAuth flow cookie works the same way and was ruled acceptable on the same reasoning (review 14 section C).

**What changes:** one sentence in the security model saying why this is accepted, so a later reviewer doesn't reopen it. No code.

**The check:** none beyond the docs reading. Normal review size.

Confidence: 75%.

**Order:** S3 first. It changes a config format, and the owner's hub config has to move to it before anything else is built on the hub. Then S1, then S2. Brief S3 before 15.1's logo work touches the hub page, so the hub's config format and page change in separate reviews, not in one combined change.

### 16.5 Addendum to 16.1: the invite permission (2026-11-14)

Asked by the lead after 16.1 was built, because the member issuer check as worded did not require the invite permission.

- **Member issuer: yes, they must also still hold `org:invitations:manage`, checked at both accept and preview.** The 16.1 wording missed that half: inviting is a right of its own. Without it, someone demoted to member can still bring in one account of their choosing, which is exactly what 16.1's heading says must stop. The check: a manager makes a member link, is moved to member, and the link is refused. Confidence: 90%.
- **Admin issuer: nothing more to check.** Still listed in `admins.userIds` and live is enough, because app admins can act on any organisation whatever their organisation role. Confidence: 90%.

The test on the Convex component's public functions confirms 16.4's premise, so 16.4 stands.

## 17. Rulings on the OpenID conformance run (2026-11-14)

A test agent ran the OpenID Foundation's open-source conformance suite (commit `daca6ad2`, plan `oidcc-test-plan`: code flow, public client, static client, discovery) against hub mode built from master `09c53ef`, inside a VM, with the suite patched locally to send S256 PKCE and to start without a user-info endpoint. The lead confirmed the two faults in the code and asked the author for rulings on three points.

### 17.1 `max_age` above 0

**Ruling:** honour it.

- **Where the decision is made.** It moves from `readAuthorize` (`hub/routes.ts:239-240`) to after the hub session has been read, because the decision needs the session.
- **The rule.** A request is a rerun when `prompt` contains `login`, or when `max_age` is present and the whole seconds since `lastSignInAt(session)` are greater than `max_age`.
- **Source of the time.** `lastSignInAt(session)` is the later of the session's `createdAt` and `lastVerifiedAt` (`storage/flows/hub.ts:99`), the value issued as `auth_time`, so the client's own check of `auth_time` and the hub's decision always agree.
- **Skew: none.** Both times come from the hub's own clock. Compare in whole seconds, as `auth_time` is written.
- **What a rerun does.** Exactly the `prompt=login` path: the provider rerun of the primary account, or the passkey reverification, with the same stamp, the same refusals and the same `startedAt` check.
- **`max_age=0`** keeps its meaning of always rerun.
- **The return path** keeps leaving out `prompt` and `max_age`, so a slow round trip cannot loop.
- **With `prompt=none`.** `prompt` holding `none` with another value, such as `none login`, stays `invalid_request`. `prompt=none` beside a `max_age` the session is too old for, `0` included, answers `login_required` to the client: the request is valid, and the hub cannot satisfy it without showing a page.

**The check:** `max_age=1` with a session older than a second reruns and returns a newer `auth_time`; `max_age=3600` with a recent session returns a code at once; `prompt=none` with `max_age=1` and an old session gets `login_required` with `state`; `prompt=none login` stays `invalid_request`. The conformance plan's max_age tests are run again afterwards.

Confidence: 85%. Security review size, because it changes when the hub will issue a code without a fresh sign-in.

### 17.2 Request objects

**Ruling:** build it in the same change as 17.1.

- After the client and `redirect_uri` checks as today, a request carrying `request` answers `error=request_not_supported`, and one carrying `request_uri` answers `error=request_uri_not_supported`, to `redirect_uri`, with `state` when the query has a valid one.
- Neither parameter is ever read, parsed or fetched.
- The discovery document adds `request_parameter_supported: false` and `request_uri_parameter_supported: false`. The second was missing, and missing means true by the Discovery default.

**The check:** each parameter gets its own error code with `state`; discovery shows both fields as false; neither request produces an outbound fetch.

Confidence: 80%.

### 17.3 Deliberate differences

**Ruling:** all stand except one, and `docs/hub.md` gains the list.

- **Changes: token refusals.** A refusal caused by the code answers `invalid_grant`, as RFC 6749 section 5.2 names: a used, expired or unknown code, or a mismatched `redirect_uri` or code verifier. A malformed request stays `invalid_request`. Confidence: 70%.
- **Stand:** ES256 only; nonce required; no user-info endpoint; no refresh token; scopes `openid profile email` only; `name` and `preferred_username` always in the id_token; no `acr`.
- **The docs list.** `docs/hub.md`, under "What this version does not do": the hub is a small OpenID provider for your own apps, not a certified one; each departure above with the standard it departs from; and a line saying it was run against the OpenID Foundation's oidcc test plan with these known departures.

**The check:** that docs wording, and a unit test that a reused code answers `invalid_grant`.

Confidence: 85% on the list.

**Order:** 17.1, 17.2 and 17.3 are built together, and the same conformance plan is run again in a VM afterwards.

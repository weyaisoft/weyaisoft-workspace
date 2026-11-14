<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 4

The spec author's rulings of 2026-11-11 on the points raised by a second independent security check, which looked at the fixes made after review 3. This file records the author's reply as given; the questions are summarised from the message that asked them. Where this file differs from `evo-auth-spec.md` or from reviews 1 to 3, this file wins.

The second check found nothing that forges a token. Points 1 and 2 change rulings A and E of review 3.

## 1. Duplicate refresh values that carry the victim's own session id

**Question.** After review 3 the records said: when more than one refresh value carries the prefix matching uat, the request is a transient refusal that changes no cookie. A session id is not secret (it is in uat, in the token's `sid` claim, in `useAuth().sessionId` and in `GET /sessions`). A sibling subdomain that knows it sets `__Secure-evo_refresh={sid}.junk; Domain=example.com; Path=/auth` with a long Max-Age. Every handshake, `POST /token`, reverify start and sign-out is then a transient refusal, so the victim can neither refresh nor sign out. Proposed: look each matching value up by secret hash and use the one whose row exists, with a cap of 4 lookups per request.

**Ruling.** The real value has to win. No cap: a cap is the burying route again. The browser sends longer paths first, so five tossed values at `Path=/auth/token` would push the real cookie past a cap of 4. Use one read instead of one per value:
- Read the session's live token rows by session id: the current row, plus the previous row while it is inside the grace window.
- Hash every value that carries the matching prefix and compare the hashes in memory. Use the value that matches. Junk with the victim's id then costs no extra reads, however many values there are, and the Cookie header size limit bounds the hashing.
- Only when no value matches a live row, look the values up in history for reuse detection. Cap that lookup at 4. The real cookie is not present in that case, so the cap buries nothing.
- If no value matches a live row and none hits history, ignore them all, as ruling A says.

## 2. A fresh sign-in counting as a fresh verification

**Question.** The records said a new session is created with `lastVerifiedAt` set to now. Script on the app origin can navigate to `/auth/github/start?redirect=/`. For a user who has already authorised the app, GitHub returns with no picker, so the script gets a new session that counts as verified for 600 s, reads the token and posts `/account/delete`. The `prompt=select_account` step of ruling E is bypassed. Proposed: a new session starts with `lastVerifiedAt` unset, and only a reverify callback sets it. The alternative was to send `prompt=select_account` on every sign-in.

**Ruling.** Agree with the proposal. A new session starts with `lastVerifiedAt` unset, and only a reverify callback whose authorize request carried `prompt=select_account` sets it. Showing the picker on every sign-in would cost every user an extra click to save the rare user who deletes an account straight after signing in. The docs say that a script on the app origin can still navigate to reverify; the picker then needs a real click on github.com, so this limits script injection but does not defeat it.

## 3. Changes applied without a ruling being needed

The message listed these as being applied and asked for objections.

a. Sign-out and the "replaced" revocation at sign-in look the matching refresh value up by secret hash in the same operation and act only when a row exists whose session id equals the prefix. The operations take the secret hash, never a bare session id. As written before, anyone who knew a session id could revoke it with a forged cookie pair sent from outside a browser.

b. Start has no rate-limit bucket and writes no storage. A request carrying nothing to check (a callback without the oauth cookie; a handshake or `POST /token` with no refresh value matching uat) and a request refused by the Origin check count toward no bucket. Per-address refusal buckets count only refusals made after a storage read or after the oauth cookie opened. Reason: any web page can fire cookieless cross-site GETs at callback, handshake and start and use up the visitor's address buckets, locking out everyone behind the same address. The security model says users sharing an address can still use up each other's refusal buckets.

c. A limiter write deletes only its own key's row when that row's window has ended. Other expired rows go through the batched cleanup, not inside every limiter write, which made every refresh contend on the same oldest expired rows. Whether a Convex component can register its own cron is unverified, so the cleanup is the self-rescheduling one already in the design.

d. `redirect_fallback` events also get one site-wide bucket of 100 per 600 s. Above it the fallback still happens and only the event is skipped.

e. The cookie reader is pinned: split pairs on `;` and each pair at its first `=`; trim only ASCII space and tab; compare names byte for byte; ignore a pair with no `=`. Tests cover names starting with U+00A0, U+FEFF and U+2000. A reader using `String.prototype.trim` would read a ` __Host-evo_uat` cookie, set with `Domain` by a sibling, as the real uat. This comes from published cookie-parsing research and was not tested in a browser.

f. The documented and example ban function is an `internalMutation`, and a test asserts it is absent from the app's public API.

g. Reverify start's revoking read gets a named storage operation, and the requirement's handshake line names the refresh cookie alongside the session and uat cookies.

**Ruling.** Agree with a, b, c, d, f and g. Two notes:
- (c) The self-rescheduling cleanup needs a singleton guard: a document holding the scheduled job's id, so restarts and concurrent triggers cannot start a second chain.
- (e) One rule is corrected. The message proposed that a pair whose raw name has anything besides ASCII space or tab around it makes that name count as absent. Instead such a pair is ignored. As proposed, a sibling sets ` __Host-evo_uat`, the real uat counts as absent, and the victim renders signed out at will. Under byte-for-byte names the odd pair simply never matches. A name counts as absent only when it appears byte-identically more than once, and a sibling cannot cause that for a `__Host-` name. Keep the U+00A0, U+FEFF and U+2000 tests, asserting that the real cookie is still read.

## 4. Choices made while applying review 3

The message listed these choices of the agents that applied review 3 and asked whether any was wrong:
- `/handshake` answers HEAD with 405, and HEAD or prefetch requests are never sent to a handshake.
- The oauth cookie value is `{exp}.{sealed}`: `exp` in clear so it can be checked before opening, and the sealed copy must equal it.
- Sign-out with no matching refresh value revokes nothing, clears the session cookie and sets uat to 0.
- `Retry-After` on every 429 and on the loop-guard 307.
- Sign-in successes limited to 10 per 600 s per account.
- `EVO_AUTH_SECRET` is base64url that decodes to at least 32 bytes; the decoded bytes are the HKDF input; `evo-auth init` generates it.
- Name limited to 128 characters; picture must be https and at most 512 characters.
- Auth-event retention was not added, because it would be a new setting.

**Ruling.** All fine, with two corrections:
- Handshake and prefetch: the client cannot guarantee prefetches never reach the handshake, because browsers and extensions prefetch on their own. The handshake refuses any request carrying `Sec-Purpose: prefetch` without rotating anything, alongside the 405 for HEAD.
- Sign-out with no matching refresh value also expires the product's own host-only refresh cookie. The user asked to sign out, the POST has already passed the Origin check, and leaving a valid refresh cookie behind would let the next handshake sign them back in.

The rest stands: `{exp}.{sealed}`, `Retry-After`, 10 sign-ins per 600 s per account, the secret format, the name and picture limits, and no retention setting. Log retention as a tracked item.

## The author's assessment

Complexity: High · Confidence: 85% for the design after these changes. The author named three points as unproven: AES-GCM inside a Convex HTTP action, GitHub's checks at the exchange (only turning wildcard matching off fully covers those), and the Unicode cookie cases, which come from published research and not from a browser run.

Note by the lead, not part of the reply: AES-GCM and HKDF in a Convex HTTP action were verified on a local backend (`docs/spikes/convex.md`, addendum). What stays unverified is the same on Convex cloud.

Order advised: build the cookie reader and the token-matching path with their tests first, including a Playwright run of the tossing and Unicode cases in all three browsers. Ruling A of review 3, ruling 1 here and note 3e all rest on how real browsers order and send these cookies, and nothing has measured that yet.

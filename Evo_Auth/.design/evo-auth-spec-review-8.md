<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 8

The spec author's rulings of 2026-11-11 on two points from the last security look at the applied records, and on the Convex check asked for in review 7. This file records the author's reply as given; the questions are summarised from the message that asked them. Where this file differs from `evo-auth-spec.md` or from reviews 1 to 7, this file wins.

## Q1. A caller on the victim's public address can keep reuse detection switched off

**Question.** The token and handshake refusal bucket is per address, 300 per 600 s, and is peeked before the read (review 4). When it is tripped the request gets 429 and the session is never read. A thief steals a refresh token and rotates it. From the same public address as the victim (the same office, cafe or carrier NAT, or malware on the victim's machine), the thief replays a valid-MAC token of a throwaway session they have revoked. Each request is refused after the read and counts, so 300 requests per 600 s keep the bucket tripped. The victim's browser then sends its old token, gets 429, and reuse is not detected while this continues.

Options offered: (a) accept it and add a line to the security model; (b) when a request carries a candidate whose MAC verifies, read the session even when the bucket is tripped, so reuse is still detected and revoked.

**Ruling.** One step past (b): drop the per-address refusal bucket from the four routes that act on a refresh value: the handshake, `POST /token`, sign-out and reverify start.

Under (b), a request with a valid-MAC candidate always gets its read. Once that read has happened, blocking the outcome saves nothing, and the bucket itself writes a limiter row on every refusal until it trips. The bucket was there to stop probing and cheap guessing. With MAC tokens that threat no longer exists: junk is rejected in memory at no cost (review 7 B), and nobody can forge a valid MAC.

- Junk makes no storage call and counts nowhere, as now.
- A valid-MAC candidate is always read, and the outcome is acted on in full. A live match rotates, still under the per-session success limit. Reuse revokes. Any other refusal gets the generic refusal.
- That leaves nothing shared to trip. A thief on the same NAT cannot switch off reuse detection or block the victim's normal refresh.
- The security model gets one line: someone holding a real token, even one from a revoked session, can make the server do that small fixed set of reads per request with no limit from EVO_AUTH. Raw request volume is left to the host's rate limiting.
- The callback bucket stays, because it protects GitHub calls, and so does the per-session success limit.

## Q2. A database restore can record a false theft

**Question.** The records say a restore "signs users out and revokes nobody". A user holding a grace sibling issued after the backup presents the current generation with a nonce the restored row does not hold, which is reuse, so the session is revoked as `refresh_reuse`. Options: (a) reword to "a restore signs users out; a user holding a grace sibling issued after the backup is revoked as refresh_reuse instead"; (b) leave it.

**Ruling.** (a). The user is signed out either way, and the logged reason should say what really happened.

## Details the lead said it would apply

1. `verifyRefresh(key, value, sessionId)` returns junk unless the token's sid equals the session id from uat, byte for byte. The verified candidate carries no sid, so only the reader's prefix filter tied a token to the uat session.
2. "No operation revokes on a bare session id" is scoped to the operations that act on a refresh value (`exchangeRefresh`, `signOut`, `reverifyStart`, `completeSignIn` for the replaced session). The others (`revokeSession`, `revokeAllSessions`, `banUser`, `deleteUserStart`, the `sign_failed` revocation) take ids from a verified Bearer token, an admin call or the operation just committed, never from a cookie.
3. Reverify start peeks the refusal bucket only when at least one candidate's MAC verifies.
4. "Never reused" is credited to the 128 random bits; the refusal of an existing id is only a guard.

**Ruling.** 1, 2 and 4 agreed. On 1: the prefix filter alone is not a security boundary. 3 is no longer needed: with no bucket on reverify start there is nothing to peek.

## Component reach

**Reported.** On a local backend (convex 1.49.0), no caller without the admin key could run any component function, public or internal, on any client route: no key, a wrong key and a signed-in user with a valid JWT, 232 refused attempts, no row written. The same addressing with the admin key ran all four functions. It holds on three conditions: the component defines no HTTP routes; the app-side package exports no public function that forwards caller input to a refresh operation; admin and deploy keys never reach the browser. Convex cloud unverified. The run is recorded in `docs/spikes/convex.md`, Addendum 2.

**Ruling.** The three conditions are right. Give each its check: no `http.ts` in the component, a test over the app package's public exports, and a scan that no key reaches the client bundle.

## The author's assessment

Complexity: High · Confidence: 88%. Dropping the bucket removes a mechanism instead of adding one. What remains is the production-cookie browser probe, AES-GCM inside a Convex HTTP action, GitHub's checks at the exchange, and the Convex cloud checks.

Note by the lead, not part of the reply: AES-GCM and HKDF in a Convex HTTP action were verified on a local backend (`docs/spikes/convex.md`, first addendum). What stays unverified is the same on Convex cloud.

Order advised: apply Q1 and Q2, then run the production-cookie probe. It is the last assumption that can be proven on a developer machine, and if it fails it changes a ruling.

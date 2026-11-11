<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 5

The spec author's rulings of 2026-11-11 on the points raised by the independent recheck of the review 4 fixes. This file records the author's reply as given; the questions are summarised from the message that asked them. Where this file differs from `evo-auth-spec.md` or from reviews 1 to 4, this file wins.

The recheck's verdict was "fit to build on": every point of the second security check and every review 4 ruling is closed, and nothing forges a token or takes over a session. It raised five low-severity points. Point 1 changes review 4 ruling 1.

## 1. The history lookup cap of 4

**Question.** Review 4 ruling 1 capped the history lookup at 4 values, on the reasoning that "the real cookie isn't present in that case". That fails in the theft case. A thief has stolen and rotated the victim's refresh token, so the victim's own cookie is now an old token. After the grace window the victim's next request finds no live match, and detecting the theft depends on looking the victim's cookie up in history. A thief who also controls a sibling subdomain sets four values `__Secure-evo_refresh={sid}.x; Domain=...; Path=/auth/token` (longer paths are sent first). The victim's cookie is then fifth and is never looked up, the request is ignored, the victim is signed out locally and the thief keeps the session until its absolute expiry. No fixed window (first 4, last 4, both) avoids it. Options: (a) keep the cap and state the limit in the security model; (b) with no live match, look every candidate up in history, bounded by the Cookie header (roughly 100 to 170 index reads per refused request at a typical 8 KB limit; inferred, not measured), and count the request toward the per-address refusal bucket. The reviewer recommended (a).

**Ruling.** (b), with two guards. The recheck is right and the review 4 reasoning was wrong: in the theft case the victim's own cookie is the old token, so a cap can bury exactly the value that detection needs. Security gets the stricter treatment, and (b) is also simpler code, since the cap and its special case both go. The guards that keep the cost bounded:
- History lookups run only after the live-row read has found a live session for the session id. A made-up or dead session id stops there, after one read.
- Deduplicate the candidates first, then count a refused request toward the per-address refusal bucket and a per-session refusal bucket. Without the per-session bucket, an attacker sending crafted headers for their own session from rotating IPv6 /64s gets about 170 reads per request with no limit. With it, the cost stops at their own session, and new sessions are already capped at 10 sign-ins per 600 s per account.

The roughly 170 reads at an 8 KB Cookie header is an inference, and it stays well inside the Convex read limit that was measured. Record the measured figure when the code exists.

## 2. Changes applied without a ruling being needed

The message listed these as being applied and asked for objections.

a. Reverify start was the one route that read storage with no bucket: `GET /auth/github/start?intent=reverify` with a made-up uat and refresh pair cost one mutation and up to five index reads, refused and uncounted. Fix: a reverify start refused after its storage read counts toward the token and handshake refusal bucket per address (300 per 600 s), peeked before the read. A start without candidates, and every plain start, still touch no bucket. A cross-site image sends no Lax cookies, so this does not reopen the cross-site lockout.

b. The three-browser cookie probe ran only in development cookie mode, which drops the `__Host-` prefix that review 4 note 3e relies on. Add a run with the production cookie names over HTTPS on two sibling hosts under one registrable domain. From the sibling, plant a nameless cookie whose value starts with `__Host-{prefix}_uat=`, the lowercase name `__host-{prefix}_uat` with Domain, and the U+00A0, U+FEFF and U+2000 lookalikes. It passes when no browser sends a planted value as the real uat, and records what each browser does.

c. `redirect_fallback`: the site-wide bucket is hit first and the per-address bucket only when the site bucket admits, so above 100 per 600 s neither bucket writes a row.

d. Under the recorded fallback design only (rows in place of the sealed cookie): start stores and counts only when `Sec-Fetch-Dest` is `document` or the header is absent; any other destination is refused with no row written.

e. A refresh value that matches no live row but hits history counts as reuse at sign-out and at sign-in too, since one matcher serves every route. The requirement states the rule once, and tests cover an old real token at sign-out and at sign-in.

f. Auth-event retention is logged as a tracked item.

**Ruling.** Agree with all six. One addition to b: the nameless-cookie plant is the case that matters most. If a browser sends `__Host-{prefix}_uat=...` from a nameless cookie while the real uat is present, the duplicate reads as absent, which is only a nuisance. On a signed-out victim the planted uat would stand alone, and paired with a tossed refresh token it reopens login CSRF. So a browser that sends a planted value as the real uat blocks release until that hole is closed; it is not just a finding to record.

## The author's assessment

Complexity: High · Confidence: 85%. The author named three things as unproven: the production-cookie browser probe in 2b, AES-GCM inside a Convex HTTP action, and GitHub's checks at the exchange, which only turning wildcard matching off fully covers.

Note by the lead, not part of the reply: AES-GCM and HKDF in a Convex HTTP action were verified on a local backend (`docs/spikes/convex.md`, addendum). What stays unverified is the same on Convex cloud.

Order advised: run the 2b probe before building on the cookie design. It is the one check whose failure would reopen a closed attack.

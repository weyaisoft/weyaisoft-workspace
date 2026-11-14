<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 6

The spec author's ruling of 2026-11-11 on one point found while applying review 5. This file records the author's reply as given; the question is summarised from the message that asked it. Where this file differs from `evo-auth-spec.md` or from reviews 1 to 5, this file wins.

This ruling changes the refresh token format again and replaces review 5 ruling 1 and the history lookup of review 4 ruling 1.

## 1. The per-session refusal bucket lets a thief switch off reuse detection

**Question.** As applied from review 5 ruling 1: when no refresh value matches a live row and the session is live, the matcher removes duplicates, peeks the per-session bucket `refresh_refusal_session` (30 per 600 s) and, unless it is tripped, looks every candidate up in history with no cap. When the lookups find nothing it counts the bucket. A tripped bucket stops the history lookups, and the route answers with a transient refusal.

The session id is not secret, and a thief has it because they stole the token. After rotating, the thief sends 30 requests per 600 s from anywhere, each with `uat={sid}` and one junk refresh value. Each finds no live match and no history hit, so each counts the bucket, and it stays tripped. The victim's next request carries their old token, finds no live match, meets the tripped bucket and gets a transient refusal with no history lookup. Reuse is never detected for as long as the thief keeps this up. This needs no sibling subdomain, so it is worse than the cap of 4 that review 5 removed.

Options offered: (a) requests with at most 4 distinct candidates skip the bucket, which leaves the case of a thief who also controls a sibling subdomain; (b) drop the bucket and accept about 85 times more reads per refused request from rotating addresses; (c) something else, for example keeping recent rotated hashes on the session row.

**Ruling.** Neither (a) nor (b). The ruling is (c), in a form that needs no history reads and no per-session bucket. The bucket gives a thief a suppression route; that was a mistake in review 5.

Make refresh tokens prove their own origin. Use the format `{sid}.{gen}.{nonce}.{mac}`, where `mac` is an HMAC over sid, gen and nonce. The key comes from `EVO_AUTH_SECRET` through HKDF, with its own label. The Convex spike showed HMAC and HKDF work in queries and mutations.

- Live match: after the one session-row read, gen equals the session's current generation (or the previous one inside the grace window), the MAC verifies, and the nonce is one the row holds for that generation.
- Reuse: the MAC verifies and gen is older than the live window. Only the server can produce a valid MAC, so that proves a token issued for this session has come back, and the session is revoked. This replaces the history lookup completely.
- Junk: the MAC fails in memory. It costs no read and counts toward nothing but the per-address refusal bucket.

What this gives:
- Every refused request costs exactly one read, however many candidates arrive. The HMAC check for each candidate takes microseconds.
- Nothing is left to keep tripped, so a thief cannot suppress detection, with or without a sibling subdomain. The residual case of review 5 goes too.
- The per-session refusal bucket and the history lookups for reuse both go. The deduplication and the per-address refusal bucket stay.
- A read-only database leak still yields no usable tokens, as with the stored hashes, because the MAC key is not in the database.
- Grace and sibling rules stay as they are. Only the reuse test changes, and the same matcher runs at the handshake, `POST /token`, sign-out, sign-in and reverify start.

Cost, which the docs must state: rotating `EVO_AUTH_SECRET` now signs everyone out, because every refresh MAC fails. That fits the existing rotation note, which already says in-flight sign-ins fail and limiter rows reset.

The stored nonce for each generation must keep the review 4 property that the real value wins among duplicates. With in-memory checks it does, because there is no cap anywhere.

## 2. Two small repairs

The message said it would apply these unless the author objected:
- A delivery task says "nothing in the product reads a session without rotating", which reverify start contradicts, since it reads and issues nothing. The sentence becomes "nothing issues tokens without rotating".
- The reverification test gains the dependency on the start route's task that it already exercises.

**Ruling.** Both are fine.

## The author's assessment

Complexity: High · Confidence: 85%. The token format changes again, but the change is small and removes moving parts. The open items are unchanged: the production-cookie browser probe, AES-GCM inside a Convex HTTP action, and GitHub's checks at the exchange.

Note by the lead, not part of the reply: AES-GCM and HKDF in a Convex HTTP action were verified on a local backend (`docs/spikes/convex.md`, addendum). What stays unverified is the same on Convex cloud.

Order advised: have the independent recheck look at this matcher alone before it is applied across the records. It replaces a mechanism that has needed three rounds of repairs, and a narrow check is cheaper than a fourth.

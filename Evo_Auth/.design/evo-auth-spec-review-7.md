<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 7

The spec author's rulings of 2026-11-11 on the independent check of the review 6 refresh token. This file records the author's reply as given; the questions are summarised from the message that asked them. Where this file differs from `evo-auth-spec.md` or from reviews 1 to 6, this file wins.

The check looked at the `{sid}.{gen}.{nonce}.{mac}` matcher alone and found it sound once the details below were settled. A valid MAC on a generation behind the live window is proof of reuse, provided the MAC is only ever computed after the state change commits.

## A. A request carries both a live token and a valid old one

**Question.** L: the first live match wins and the old one is ignored (review 4 ruling 1). R: any valid old token revokes the session, whatever else is present. The check recommended R.

**Ruling.** R: any valid old token revokes the session.
- An honest browser sends two refresh values only after a nested `basePath` change, and signing each user out once is an acceptable price for that.
- An old token sent alone already revokes, so R gives an attacker nothing new.
- R keeps the evidence when a thief plants their newer token through a sibling subdomain.

This replaces review 4 ruling 1's "first live match wins" wherever a valid old token is present.

## B. Requests whose candidates all fail the MAC

**Question.** (i) They make no storage call and count toward no bucket, as review 4 note 3b has it for requests with nothing to check. (ii) They count toward the per-address refusal bucket, as review 6 says. The check recommended (i).

**Ruling.** (i): junk counts nowhere. It makes no storage call, counts toward no bucket and gets the generic refusal. Review 6's "counts toward nothing but the per-address refusal bucket" was wrong: a limiter write per junk request undoes the point of the in-memory check. Junk still costs an HTTP action call. That is host-level abuse, and EVO_AUTH does not try to solve it.

## Details the lead said it would apply as the check worded them

1. The MAC is verified in the route handler before any storage call, because the Convex component cannot read environment variables and holds no secrets. Storage operations take the session id and the verified candidates as `{generation, nonceHash}`, through a type only core's verify function produces. No operation revokes on a session id without a valid-MAC candidate.
2. The MAC for a new token is computed after its storage operation commits, from the session id and generation the operation returns. The signing pipeline's step 1 makes the nonce and its hash; step 3 computes the MAC and signs the access token; a failure there is `signing_failed` with no Set-Cookie and the committed change stands.
3. Storage keeps only SHA-256 of the nonce, on the session row (`currentNonceHashes`, `previousNonceHash`, `previousUsedAt`). The `refreshTokens` table and all token history go. Hashing means the master secret plus a database copy still yields no usable token.
4. Construction: key from HKDF-SHA-256 with label `evo-auth/v1/refresh-mac`; HMAC-SHA-256, full 32 bytes, over the ASCII text `{sid}.{gen}.{nonce}`; no field can contain a dot; `gen` is strict decimal, at most 9 digits; nonce is 32 random bytes as 43 base64url characters; comparison with `timingSafeEqual`. Parse failure, wrong length and wrong MAC are one outcome: junk.
5. Cases review 6 did not name. A valid MAC on the previous generation with a nonce that is not the used one (a dropped grace sibling) is reuse. A valid MAC on the current generation with a nonce the row does not hold is reuse. A valid MAC with a generation newer than current matches nothing and revokes nothing.
6. A session id is never reused, even after its row is deleted.
7. Docs state two costs: rotating `EVO_AUTH_SECRET` signs everyone out; and anyone holding the master secret can forge a token for a known session id and force that session's revocation.
8. "Every refused request costs exactly one read" becomes "the same small fixed set of reads" (the session, its user for the liveness check, and the limiter row).

**Ruling.** Agreed, with three changes.
- **6, session ids.** Do not depend on Convex never reusing document ids. Generate the session id as 128 random bits in base64url and store it as an indexed field. Non-reuse then holds by construction, and one item comes off the unverified list.
- **3 and 4, the nonce hash.** Take the hash over the exact nonce text that was MACed, not over decoded bytes. A non-canonical base64url spelling of the same bytes then cannot match.
- **1, component mutations.** Its guarantee rests on component mutations being unreachable from clients, which is unverified. Add a check to the existing spike: call a component mutation from a client and expect a refusal. Run it before building item 1 on that assumption.

Items 2, 5, 7 and 8 stand as worded. In item 5, a generation newer than current also covers a database restored from backup: users are signed out quietly, with nothing revoked, which is the right outcome.

Unverified, still carried: HKDF to an HMAC key on Convex cloud. Testing it needs a Convex cloud deployment; until one exists the local backend result stands.

## The author's assessment

Complexity: High · Confidence: 87%. The matcher is now small and checked. What remains is the production-cookie browser probe, AES-GCM inside a Convex HTTP action, GitHub's checks at the exchange, and the two Convex checks above.

Note by the lead, not part of the reply: AES-GCM and HKDF in a Convex HTTP action were verified on a local backend (`docs/spikes/convex.md`, addendum). What stays unverified is the same on Convex cloud.

Order advised: apply A, B and the details, then run one spike covering every remaining local check: component mutations from a client, AES-GCM in an HTTP action, and the production-cookie probe. Each one, if it fails, changes a ruling.

<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 9

The spec author's rulings of 2026-11-11 on nine gaps the first build tasks found in the accepted records (the configuration task IMP-0007, the lint task IMP-0028 and the scaffold review). This file records the author's reply as given; the questions are summarised from the message that asked them. Where this file differs from `evo-auth-spec.md` or from reviews 1 to 8, this file wins.

All nine proposals were accepted. Items 3, 6, 7, 8 and 9 carry additions.

## 1. Rate-limit setting names

**Question.** ARC-0011 names two buckets (`redirect_fallback_site`, `redirect_fallback`). The other five have defaults and no name, and the name is public: the config key `rateLimits.<name>.{limit, windowSeconds}` and the storage key prefix.

**Ruling.** Yes, with the defaults already in the records:

| Name | Subject | Default |
|---|---|---|
| `callback_refusal` | client address | 20 per 600 s |
| `sign_in_account` | provider account | 10 per 600 s |
| `session_refresh` | session (token and handshake) | 60 per 600 s |
| `self_read` | client address (GET /me, GET /sessions) | 300 per 600 s |
| `self_service` | session (self-service POSTs) | 30 per 600 s |

## 2. The 405

**Question.** ARC-0010 answers 405 for a method not in the table and ARC-0026 allows the status, but none of the 13 codes carries it.

**Ruling.** Yes: a fourteenth code `method_not_allowed` (405) with an `Allow` header listing the route's methods. This also covers OPTIONS, since there is no CORS, and HEAD at the handshake (`Allow: GET`).

## 3. Statuses the records do not pin

**Question.** The developer chose, from ARC-0010's allowed set: `proxy_refused` 403, `oauth_failed` 400, `unauthenticated` 401, `unavailable` 503, and 401 for `invalid_refresh`, `session_ended` and `refresh_reuse`.

**Ruling.** Confirmed. One addition: HTTP requires a 401 to carry a `WWW-Authenticate` header, so every 401 sends `WWW-Authenticate: Bearer realm="evo-auth"`.

## 4. Limits the definition table must state

**Question.** `reverification.maxAgeSeconds` has a default (600) and no range; the rate-limit fields have none either.

**Ruling.** Yes: `reverification.maxAgeSeconds` 60 to 3600; each bucket's `limit` a whole number from 1 to 1,000,000; `windowSeconds` 1 to 86,400; every seconds setting a whole number.

## 5. How the logger reaches createAuth

**Question.** The task says "one injected logger, console by default", but the config is a plain frozen object shared with the Convex deployment and listed in the generated docs, and `createAuth(config, secrets)` has no third argument.

**Ruling.** Yes: `createAuth(config, secrets, { logger })`, an optional third argument, kept out of the config.

## 6. EVO_AUTH_PROXY_SECRET strength

**Question.** REQ-0056 gives `EVO_AUTH_SECRET` a strength rule; none is stated for the proxy secret.

**Ruling.** Yes, the same rule: at least 32 bytes of base64url, refused at start-up otherwise. Also refuse start-up when it equals `EVO_AUTH_SECRET`. The proxy secret sits on the app server, so a reused value would put the master secret there, which REQ-0033 forbids.

## 7. EVO_AUTH_JWKS

**Question.** The name appears only in the Convex spike notes and the brainstorm, not in any accepted item; the definition lists `EVO_AUTH_SIGNING_KEY` and `EVO_AUTH_PUBLIC_KEYS`.

**Ruling.** Confirmed: it is not a product variable. Convex's auth config points at the JWKS route under `publicUrl`. If a data-URI JWKS is ever needed, derive it from `EVO_AUTH_PUBLIC_KEYS`, never from a second copy.

## 8. Globals in core

**Question.** REQ-0061, REQ-0004 and the lint task cover imports only, but core has one tsconfig, so library code can still use Node or DOM globals and type-check. oxlint 1.93.0 supports `no-restricted-globals`.

**Ruling.** Yes: `no-restricted-globals` across `packages/core/src` except `src/cli`, with fixtures, and stated in REQ-0061. The list is `process`, `Buffer`, `global`, `__dirname`, `__filename`, `require`, `module`, `setImmediate`, `window`, `document`, `localStorage` and `sessionStorage`. `crypto`, `fetch`, `Request`, `Response`, `Headers`, `URL`, `TextEncoder` and `TextDecoder` stay allowed.

## 9. Auth-event retention

**Question.** An open point from reviews 4 and 5: how long are auth event rows kept and what removes them?

**Ruling.** Yes: a setting `authEvents.retentionSeconds`, default 7,776,000 (90 days), range 86,400 to 34,560,000 (1 to 400 days). `expiresAt` is set when each row is written, and the ARC-0036 guarded sweep removes at most 1,000 per run. Two additions:

- Changing the setting does not rewrite existing rows; the docs say so.
- If the records do not already require it, account deletion also removes that user's auth events, through the same batched deletion.

## The author's recommendation

Record these, then add the item 6 and item 8 checks to the first lint and config tasks: both cost almost nothing to add now and are awkward to add after code depends on the loose behaviour.

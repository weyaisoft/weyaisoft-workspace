> This file is generated from the table of reason codes in `@evo-auth/core` (`packages/core/src/errors/index.ts`). Do not edit it by hand: change the source, then run `pnpm docs:generate` to write it again. `pnpm check:docs` fails when this file differs from the generated output.

# Error-code reference

Every refusal carries one of these reason codes, in the order the table lists them.

| Code | HTTP status | Meaning | What to do |
| --- | --- | --- | --- |
| `invalid_request` | 400 | The request was malformed or of a kind the endpoint does not accept, such as a prefetch of the handshake. | Integrator: send the documented method, path and parameters. User: reload the page. |
| `origin_refused` | 403 | A POST carried a missing, null or unlisted Origin header, so it was refused as a possible cross-site request. | Integrator: add the page's exact origin to allowedOrigins. User: use the site from its own address. |
| `proxy_refused` | 403 | Proxy mode is on and the request did not carry the right proxy secret or a valid client address. | Integrator: send auth requests through the app's proxy with the same EVO_AUTH_PROXY_SECRET on both sides. User: reload the page; if it keeps failing, tell the site's owner. |
| `rate_limited` | 429 | A rate-limit bucket is full for this window. | Wait for the number of seconds in Retry-After, then try again. Integrator: if real users reach the limit, raise that bucket's limit or windowSeconds in rateLimits, or find the client that retries too often. |
| `oauth_failed` | 400 | The sign-in with the provider could not be completed: the sign-in cookie was missing, expired or altered, the state did not match, or the provider refused. | User: start the sign-in again. Integrator: check the provider's callback URL and credentials with evo-auth check. |
| `invalid_refresh` | 401 | No refresh token in the request matched the signed-in session. | User: sign in again. |
| `session_ended` | 401 | The session has expired or was revoked. | User: sign in again. |
| `refresh_reuse` | 401 | An old refresh token was used again, so the session was revoked in case the token was stolen. | User: sign in again. Integrator: if this happens without theft, check for clients that retry refreshes outside the grace window. |
| `unauthenticated` | 401 | The request needs a valid access token and did not carry one. | Integrator: send the access token as Authorization: Bearer. User: sign in. |
| `not_found` | 404 | The path does not exist, or the item asked for does not exist or is not yours. | Integrator: check the path against the endpoint list. User: reload the page. |
| `method_not_allowed` | 405 | The path exists but does not answer this method, OPTIONS included because there is no CORS, and HEAD at the handshake. The Allow header lists the methods it answers. | Integrator: use a method from the Allow header. |
| `reverification_required` | 403 | The action needs a recent sign-in with the provider, and the session's last one is too old. | User: confirm with the provider again, then repeat the action. |
| `signing_failed` | 503 | A token could not be signed, for example because the active key is missing from the public key set; no cookie was set. | Integrator: run evo-auth check and fix the keys. User: try again shortly. |
| `unavailable` | 503 | An unexpected error or a storage failure stopped the request. | User: try again shortly. Integrator: check the server log for the logged event name. |

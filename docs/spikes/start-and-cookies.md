<!-- trace: BRN-0002 BRN-0003 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0016 BRN-0020 BRN-0022 BRN-0039 BRN-0041 BRN-0042 BRN-0043 BRN-0045 BRN-0046 REQ-0032 -->
# Spike: TanStack Start and browser cookie behaviour

Run on 2026-11-11 on Windows 11. Throwaway code lived under `temp/spikes/start/` (git-ignored); nothing from it ships. Each answer is marked **verified** (I ran it and saw the output below), **docs** (from a URL), or **unverified** (with what blocked it).

## Answers at a glance

| # | Answer | Status |
|---|---|---|
| 1 | Yes. A server route `src/routes/auth/$.ts` proxies `/auth/*` and relays several `Set-Cookie` headers, 302 and 307 untouched, `Cookie`/`Authorization`/`User-Agent`/`Origin`, and POST bodies (3 MB streamed too). | verified (dev and Node production build) |
| 2 | Yes. Global request middleware reads cookies and answers a real 307 with an empty body before any render. `setResponseHeader` sets `Cache-Control: private, no-store` and `Vary: Cookie` on the 200 and on the 307. | verified (dev and Node production build) |
| 3 | A route `loader` calls a `createServerFn` that reads the cookie; the result is written into the HTML in one inline `<script>` and the client hydrates from it with no refetch. `<` becomes `\x3C`, quotes and backslashes are escaped, U+2028/2029 become ` `/` `. | verified in HTML and in 3 browsers |
| 4 | `getRequestIP()` from `@tanstack/react-start/server` returns the Node socket address and ignores forwarding headers. `getRequestIP({ xForwardedFor: true })` trusts a client-sent `X-Forwarded-For`. The `Request` object itself carries no address. | verified (dev and Node production build) |
| 5 | `@tanstack/react-start` 1.169.5, `@tanstack/react-router` 1.170.46 (versions below). The docs call Start stable, but names and behaviours changed between recent minors and Nitro is still `-rc`. | docs plus third-party reports; churn not measured by me |
| 6 | Chromium and Firefox store and send `Secure`, `__Host-` and `__Secure-` cookies on `http://localhost`. Playwright's WebKit build stores them but never sends them. | verified |
| 7 | Yes in all three. A `Path=/auth` cookie goes to `/auth/token`, `/auth`, `/auth/` and `/auth/handshake`; it is withheld from `/`, `/dashboard` and `/authx`. | verified |
| 8 | Chromium and Firefox: `SameSite=Lax` is sent on top-level GET navigations (redirect, link, GET form) and withheld on cross-site POST, fetch, img and iframe. Playwright's WebKit build does not enforce SameSite at all. | verified |
| 9 | Yes in all three, when the browser accepts the cookies. The second page request carries the new cookies. A clearing handshake ends in a normal signed-out page. A handshake that changes nothing loops until the browser stops it at about 20 redirects. | verified |
| 10 | Web Locks and BroadcastChannel exist in all three. A lock in one tab blocks the same lock in another tab of the same origin, and is released when the holding tab closes. | verified |

## Versions and installs

All from the npm registry or Playwright's download host. No accounts, keys or logins.

| Item | Version |
|---|---|
| Node | v26.3.0 |
| pnpm | 10.16.0 |
| `@tanstack/react-start` | 1.169.5 |
| `@tanstack/react-router` | 1.170.46 |
| `@tanstack/router-core` (pulled in) | 1.171.39 |
| `@tanstack/start-server-core` (pulled in) | 1.169.45 |
| `@tanstack/start-client-core` (pulled in) | 1.170.39 |
| `nitro` (Node production build) | 3.0.261103-rc |
| `vite` | 8.3.8 |
| `@vitejs/plugin-react` | 6.3.0 |
| `react`, `react-dom` | 19.3.1 |
| `playwright` (library, not `@playwright/test`) | 1.65.0 |
| Chromium | 158.0.8127.18 |
| Firefox | 159.0 |
| WebKit | 27.2 (Playwright build v2388, Windows) |

TypeScript was not installed, so the TS code below was never type-checked; Vite strips the types.

Setup commands (app in `temp/spikes/start/app`, browsers in `temp/spikes/start/pw`):

```sh
pnpm add @tanstack/react-start @tanstack/react-router react react-dom
pnpm add -D vite @vitejs/plugin-react
pnpm add nitro                      # only for the Node production build
# in pw/
pnpm add -D playwright
pnpm exec playwright install chromium firefox webkit
```

`vite.config.ts` (plugin order is from the docs: Start first, React after):

```ts
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
export default defineConfig({
  server: { port: 3000 },
  resolve: { tsconfigPaths: true },
  plugins: [tanstackStart(), nitro(), viteReact()],
})
```

Run: dev with `pnpm dev` (`vite dev --port 3000 --host 127.0.0.1`); production with `pnpm build` then `HOST=127.0.0.1 PORT=3000 node .output/server/index.mjs`. The Q1 to Q4 script printed identical output on both (compared with `diff`, trailing spaces ignored).

The stand-in auth host is `upstream.mjs`, a `node:http` server on port 4000. The cookie lab is `cookie-lab.mjs`, two `node:http` servers: A on `http://localhost:15000` (owns the cookies and echoes the `Cookie` header it receives) and B on `http://127.0.0.1:15001` (the "other site"). Port 5000 was already taken on this machine by something else, so the lab uses 15000 and 15001.

## Q1. Proxy `/auth/*` from a server route

**Answer:** yes. **Verified** by running; the route API is also in the docs (https://tanstack.com/start/latest/docs/framework/react/guide/server-routes).

`src/routes/auth/$.ts` (the `$` makes it a splat; `server.handlers` maps methods to functions that take `{ request }` and return a `Response`):

```ts
import { createFileRoute } from '@tanstack/react-router'
import { getRequestIP } from '@tanstack/react-start/server'

const UPSTREAM = 'http://127.0.0.1:4000'
const DROP_REQ = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive'])
const DROP_RES = new Set(['connection', 'transfer-encoding', 'keep-alive', 'content-encoding', 'content-length'])

async function proxy({ request }: { request: Request }): Promise<Response> {
  const url = new URL(request.url)
  const target = UPSTREAM + url.pathname + url.search
  const headers = new Headers()
  for (const [k, v] of request.headers) if (!DROP_REQ.has(k)) headers.set(k, v)
  // Never trust these from the browser; the proxy is the only one allowed to set them.
  headers.delete('x-evo-client-ip')
  headers.delete('x-evo-proxy-secret')
  headers.set('x-evo-client-ip', getRequestIP() ?? '')
  headers.set('x-evo-proxy-secret', 'spike-placeholder-not-a-secret')
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  const upstream = await fetch(target, {
    method: request.method,
    headers,
    body: hasBody ? request.body : undefined,
    // @ts-expect-error Node's fetch needs duplex when a stream body is sent
    duplex: 'half',
    redirect: 'manual', // relay 302/307 untouched
  })
  const out = new Headers()
  for (const [k, v] of upstream.headers) if (!DROP_RES.has(k)) out.append(k, v)
  out.delete('set-cookie')
  for (const c of upstream.headers.getSetCookie()) out.append('set-cookie', c)
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out })
}

export const Route = createFileRoute('/auth/$')({
  server: { handlers: { GET: proxy, POST: proxy, PUT: proxy, DELETE: proxy } },
})
```

Command and output (`node q1-q4.mjs`; the script sends a POST with `Cookie`, `Authorization`, `User-Agent`, `Origin` and a JSON body to a path where the upstream echoes what it received and sets three cookies):

```text
Q1 status                          200
Q1 Set-Cookie count                3
Q1 Set-Cookie[0]                   __Host-evo_session=AAA; Path=/; HttpOnly; Secure; SameSite=Lax
Q1 Set-Cookie[1]                   __Secure-evo_refresh=BBB; Path=/auth; HttpOnly; Secure; SameSite=Lax
Q1 Set-Cookie[2]                   __Host-evo_uat=123; Path=/; Secure; SameSite=Lax; Expires=Wed, 21 Oct 2026 07:28:00 GMT
Q1 upstream saw cookie             a=1; b=2
Q1 upstream saw authorization      Bearer tok123
Q1 upstream saw user-agent         SpikeUA/9
Q1 upstream saw origin             http://localhost:3000
Q1 upstream saw content-type       application/json
Q1 upstream saw body               {"hello":"world"}
Q1 upstream saw method+url         POST /auth/echo?x=1
Q1 302 status/location             302 /auth/landed302
Q1 302 set-cookie                  a=1; Path=/
Q1 307 status/location             307 /auth/landed307
Q1 307 set-cookie                  b=2; Path=/
Q1 3 MB POST body echoed length    3000000
```

Things the experiment showed that matter for the real proxy:

- `redirect: 'manual'` is what keeps the 302 and 307 intact. Without it the fetch follows them.
- Appending each value from `getSetCookie()` keeps the three cookies separate. The script reads them back with `getSetCookie()` and gets three.
- The request body is streamed (`duplex: 'half'`). Because `content-length` is dropped, the upstream saw `transfer-encoding: chunked`, not a length.
- Node's `fetch` added headers the browser did not send: `accept-language: *`, `sec-fetch-mode: cors`, and `accept-encoding: gzip, deflate` (seen in a curl test with no such headers). Compressed upstream bodies and `content-encoding` were not tested.
- On the dev server only, responses also carried `Access-Control-Allow-Origin` and `Vary: Origin`, which Vite adds. I did not check this on the production build.
- The client `X-Forwarded-For` passed through the proxy untouched (`q4-proxy-ip.mjs`); a proxy that wants to hide it must drop it.

## Q2. Page request: read cookies, answer 307, set cache headers

**Answer:** yes to all. **Verified** by running. The docs do not show it: the middleware page (https://tanstack.com/start/latest/docs/framework/react/guide/middleware) says only that a middleware can "short circuit the middleware chain" and shows `throw new Error`, with no redirect example and no header example.

`src/start.ts` (a global request middleware, which is the docs' mechanism for all requests):

```ts
import { createStart, createMiddleware } from '@tanstack/react-start'
import { redirect } from '@tanstack/react-router'
import { getCookie, setResponseHeader } from '@tanstack/react-start/server'

const gate = createMiddleware().server(async ({ next, request }) => {
  const url = new URL(request.url)
  if (url.pathname.startsWith('/auth/') || url.pathname.startsWith('/_serverFn')) return next()

  // Set before any early exit so redirects (and rendered pages) are never cached.
  setResponseHeader('Cache-Control', 'private, no-store')
  setResponseHeader('Vary', 'Cookie')

  const session = getCookie('__Host-evo_session') ?? getCookie('evo_session')
  const uat = Number(getCookie('__Host-evo_uat') ?? getCookie('evo_uat') ?? '0')

  if (url.pathname === '/dashboard' && !session && uat > 0) {
    throw redirect({
      href: '/auth/handshake?redirect=' + encodeURIComponent(url.pathname + url.search),
      statusCode: 307,
    })
  }
  return next()
})

export const startInstance = createStart(() => ({ requestMiddleware: [gate] }))
```

A second form also works: `return new Response(null, { status: 307, headers: { Location: '...' } })` from the same middleware.

Output (`node q1-q4.mjs`, same on dev and production build):

```text
Q2 handshake state                 307 /auth/handshake?redirect=%2Fdashboard
Q2   cache-control / vary          private, no-store / Cookie
Q2   307 body length               0
Q2 signed-out                      200
Q2   cache-control / vary          private, no-store / Cookie
Q2 signed-in                       200
Q2   cache-control / vary          private, no-store / Cookie
Q2 /mw-redirect-throw              307 /auth/handshake?redirect=%2Fmw-redirect-throw
Q2 /mw-redirect-return             307 /auth/handshake?redirect=/x
```

Notes:

- My first version set the two headers after the redirect branches. The 307 then had neither header. Set them first.
- `setResponseHeader` replaces an existing value: the dev server's `Vary: Origin` was replaced by `Vary: Cookie` on the 200.
- The `/_serverFn` skip is mine, so server-function calls (client-side navigation) never ran through the gate. What a 307 does to a server-function call was not tested (see "Left unverified").

## Q3. How server-loaded state reaches the React tree, and how it is escaped

**Answer:** the route `loader` calls a `createServerFn` that reads the cookie on the server. During SSR the loader result is serialised into one inline `<script data-tsr-stream-part>` in the HTML; the client reads it from there and hydrates, so no server function is called after load. **Verified** by reading the HTML and by loading it in all three browsers. The docs page I read (https://tanstack.com/start/latest/docs/framework/react/guide/execution-model) says loaders run on both server and client and the client "takes over after initial server render", but it does not describe the payload or its escaping; what follows is observed.

`src/routes/dashboard.tsx` (the name comes from a cookie only so the test can inject a hostile string):

```tsx
import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getCookie } from '@tanstack/react-start/server'

export const loadAuth = createServerFn({ method: 'GET' }).handler(async () => {
  const token = getCookie('__Host-evo_session') ?? getCookie('evo_session') ?? null
  const raw = getCookie('evo_name')
  const name = raw ? decodeURIComponent(raw) : 'Ada'
  return { accessToken: token, expiresAt: Date.now() + 60000, user: { name } }
})

export const Route = createFileRoute('/dashboard')({
  loader: () => loadAuth(),
  component: Dashboard,
})

function Dashboard() {
  const auth = Route.useLoaderData()
  return (
    <main>
      <h1 id="who">Hello {auth.user.name}</h1>
      <p id="tok">{auth.accessToken ?? 'none'}</p>
    </main>
  )
}
```

Escaping test: the name cookie is `</script><script>window.pwn=1</script><!-- U+2028 " \ &amp; U+2029`. `node q3-escape.mjs` output (production build; dev is the same):

```text
raw "</script><script>window.pwn" occurrences: 0
hydration <script> found: true | raw U+2028/U+2029 inside it: false
SSR <h1>: "<h1 id=\"who\">Hello <!-- -->&lt;/script&gt;&lt;script&gt;window.pwn=1&lt;/script&gt;&lt;!--   &quot; \\ &amp;amp;  </h1>"
payload: l:$R[13]={accessToken:"eyJhbGciOi.PAYLOAD.sig",expiresAt:1794403417541,user:$R[14]={name:"\x3C/script>\x3Cscript>window.pwn=1\x3C/script>\x3C!--   \" \\ &amp;  "}},ssr:!0}
```

- In the payload, `<` is written `\x3C`, `"` and `\` are backslash-escaped, and U+2028 and U+2029 are written as ` ` and ` `. No raw `</script>` appears anywhere.
- In the server-rendered markup, React HTML-escapes the text. (The script also reported raw U+2028 in the page as a whole; that is in this rendered text, which is harmless. The check above shows none inside the script.)
- `node pw/q3-browser.mjs` in Chromium 158, Firefox 159 and WebKit 27.2: the `<h1>` text equals the hostile string, `window.pwn` is `undefined`, the token shows after hydration, there were no page errors, and zero `/_serverFn` requests were made after load.
- The page carries three inline scripts (scroll restoration, the `$_TSR` hydration payload and a stream-boundary script). A strict CSP without `unsafe-inline` therefore needs a nonce. Third-party guides and a GitHub issue say `createRouter({ ssr: { nonce } })` covers them, and the issue (https://github.com/TanStack/router/issues/8789) reports a regression for a nonce set after router creation in router-core 1.171.31 and later. I did not run a CSP test: **unverified**.
- Client-side navigation would call the loader through `/_serverFn`, not through the page request. Not tested.

## Q4. Client address on a Node host

**Answer:** `getRequestIP()` (from `@tanstack/react-start/server`) returns the TCP socket address. `getRequestIP({ xForwardedFor: true })` returns the first `X-Forwarded-For` value, which a client can set. The `Request` object has no address. **Verified** by running, in middleware and in a server route, on the dev server and the Nitro Node build. The function name came from a search result for the server-core reference; the docs page I fetched (https://tanstack.com/start/latest/docs/framework/react/guide/server-entry-point) does not document it.

Output of `node q1-q4.mjs` (client sends `X-Forwarded-For: 203.0.113.9`), and of `node q4-proxy-ip.mjs` (client sends forged `x-evo-client-ip`, `x-evo-proxy-secret` and `x-forwarded-for`; the proxy route above deletes the first two and sets its own):

```text
Q4 getRequestIP() (no XFF trust)   127.0.0.1
Q4 getRequestIP({xForwardedFor})   203.0.113.9
upstream saw x-evo-client-ip   : 127.0.0.1 (sent by client: 6.6.6.6)
upstream saw x-evo-proxy-secret: spike-placeholder-not-a-secret (sent by client: attacker-guess)
upstream saw x-forwarded-for   : 7.7.7.7 (sent by client: 7.7.7.7)
```

So the proxy design in review point 5 works: the route reads the socket address, overwrites `X-Evo-Client-IP`, and a forged value from the browser never reaches the upstream. Behind a real reverse proxy the socket address would be that proxy's. This spike connected directly, so a trusted proxy in front of Start was not tested.

## Q5. Versions and stability

**Versions used:** see the table at the top. `@tanstack/react-start` 1.169.5, `@tanstack/react-router` 1.170.46, `nitro` 3.0.261103-rc, Vite 8.3.8.

**Answer:** the docs call it stable, but the API is not frozen in practice.

- Docs, https://tanstack.com/start/latest/docs/framework/react/overview: "TanStack Start is stable. If you're upgrading from a release candidate, follow [Migrate from the Release Candidate]". The same page says React Server Components are experimental.
- Docs, https://tanstack.com/start/latest/docs/framework/react/guide/hosting: for Vite the Node build goes through Nitro, and the `nitro/vite` plugin "is still under active development and receives regular updates". Verified: the version I installed is `3.0.261103-rc`.
- Third-party reports from a web search, not checked by me against changelogs: the server-function validator method was renamed `inputValidator` then `validator` across recent releases (one report ties the removal of `inputValidator` to `@tanstack/react-start` 1.169.0); `getWebRequest` became `getRequest` and `getHeaders` became `getRequestHeaders`; server routes moved from `createServerFileRoute` to `createFileRoute({ server: { handlers } })`. The official tracking thread is https://github.com/TanStack/router/discussions/2863.
- The nonce regression above shows a patch release changing SSR behaviour.
- Verified: `@tanstack/react-start` 1.169.5 resolved `@tanstack/router-core` 1.171.39, so the packages move on their own version numbers.

Practical reading: pin exact versions, keep the Start adapter small (a proxy route, one middleware, one loader helper), and re-run this spike's scripts when upgrading.

## Q6. `Secure`, `__Host-` and `__Secure-` on `http://localhost`

**Answer:** Chromium and Firefox store the cookies and send them on `http://localhost` and `http://127.0.0.1`. Playwright's WebKit build stores them in its jar but sends none of them (only the plain cookie). **Verified.** The docs agree on the Chromium and Firefox side: MDN (https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie) says "The `https:` requirements are ignored when the `Secure` attribute is set by localhost." The WebKit behaviour is from running only; the MDN page has no Safari note.

Method: `node pw/q6.mjs` (headless). The lab sets nine cookies in one response: a plain control, `Secure`, `__Host-`, `__Secure-`, `__Secure-` with `Path=/auth`, and four that the prefix rules must reject (`__Host-` without `Secure`, `__Secure-` without `Secure`, `__Host-` with `Path=/x`, `__Host-` with `Domain`). A `fetch` then reads back which cookies the next request carries.

| Browser | Cookies sent to `/` on `localhost` | Notes |
|---|---|---|
| Chromium 158.0.8127.18 | `__Host-h`, `__Secure-s`, `plain`, `secure_flag` | The four negative controls were rejected. Same result on `127.0.0.1`. |
| Firefox 159.0 | the same four, plus `__Host-dom` | Firefox accepted `__Host-dom=1; Path=/; Secure; Domain=localhost` on `localhost`, against the prefix rule. On `127.0.0.1` it rejected it. |
| WebKit 27.2 | `plain` only | `__Host-h`, `__Secure-s` and `secure_flag` are in the jar but are not sent and not in `document.cookie`. Same on `127.0.0.1`. |

Raw output (`localhost`):

```text
===== chromium =====
sent to /           : __Host-h,__Secure-s,plain,secure_flag
sent to /auth/x     : __Host-h,__Secure-p,__Secure-s,plain,secure_flag
document.cookie     : "plain=1; secure_flag=1; __Host-h=1; __Secure-s=1"
===== firefox =====
sent to /           : __Host-dom,__Host-h,__Secure-s,plain,secure_flag
sent to /auth/x     : __Host-dom,__Host-h,__Secure-p,__Secure-s,plain,secure_flag
===== webkit =====
sent to /           : plain
sent to /auth/x     : plain
document.cookie     : "plain=1"
browser jar         : __Host-h[secure=true,path=/]  __Secure-s[secure=true,path=/]  plain[secure=false,path=/]  secure_flag[secure=true,path=/]
```

The `Path=/auth` cookie `__Secure-p` is stored in all three browsers. Chromium and Firefox send it to `/auth/x`; WebKit sends no `Secure` cookie anywhere over `http:`.

Key code of the lab (`cookie-lab.mjs`, plain `node:http`; server A on 15000 answers every other path with the request's `Cookie` header as JSON):

```js
if (p === '/set') { res.setHeader('Set-Cookie', url.searchParams.getAll('c')); return json(res, { set: cookies }) }
// ... any other path:
json(res, { method: req.method, path: p, cookie: req.headers.cookie ?? null,
            secFetchSite: req.headers['sec-fetch-site'] ?? null })
```

and the test reads back with `fetch('/echo-root')` and `fetch('/auth/x')` from a page on the same origin, plus `ctx.cookies()` for the jar.

## Q7. `Path=/auth` cookie: sent to `/auth/token`, withheld from `/` and `/dashboard`

**Answer:** yes, in Chromium, Firefox and WebKit alike. **Verified.** Run `node pw/q7.mjs`. Server A sets `refresh=R; Path=/auth; HttpOnly; SameSite=Lax` and `root=1; Path=/; SameSite=Lax` (both without `Secure`, so WebKit is not affected by Q6), and the test requests each path by `fetch` and by top-level navigation. Output, identical in all three browsers:

```text
jar: refresh[path=/auth,httpOnly=true]  root[path=/,httpOnly=false]
fetch /auth/token      -> cookies sent: refresh,root
fetch /auth            -> cookies sent: refresh,root
fetch /auth/           -> cookies sent: refresh,root
fetch /authx           -> cookies sent: root
fetch /                -> cookies sent: root
fetch /dashboard       -> cookies sent: root
fetch /auth/handshake  -> cookies sent: refresh,root
navigate /dashboard    -> cookies sent: root
navigate /             -> cookies sent: root
POST /auth/token     -> cookies sent: refresh,root
document.cookie (HttpOnly hidden): "root=1"
```

`Path=/auth` matches `/auth` and everything under `/auth/`, not `/authx`. The handshake endpoint receives the refresh cookie; page routes do not. This is the split review point 1 relies on.

## Q8. `SameSite=Lax` after a cross-site redirect and on cross-site POST

**Answer:** in Chromium and Firefox a `Lax` cookie is sent on a top-level GET that arrives from another site (redirect, link, GET form) and withheld on cross-site POST, fetch, image and iframe requests. Playwright's WebKit build sends `Lax` and `Strict` cookies on every one of them, so it does not enforce `SameSite`. **Verified.** MDN's description of `Lax` (https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie) matches Chromium and Firefox: sent for top-level navigations with a safe method, not for `fetch`, subresources, iframes, or `POST`.

Method: `node pw/q8.mjs`. Site A is `http://localhost:15000` and owns four cookies (`lax`, `strict`, `none_secure` = `SameSite=None; Secure`, `unspec` = no `SameSite`). Site B is `http://127.0.0.1:15001`; a different host makes it cross-site (checked: A saw `Sec-Fetch-Site: cross-site`). Server A logs every request it receives; the test reads that log, so it reports what the server actually got. Core of the script:

```js
// 1: from an app page, go to the provider, which 302s back
await page.goto(A + '/page')
await Promise.all([page.waitForURL(/localhost:15000\/callback/),
  page.evaluate(() => (location.href = 'http://127.0.0.1:15001/redirect-to-a'))])
// B: case '/redirect-to-a': res.writeHead(302, { Location: 'http://localhost:15000/callback?from=redirect' })
// 5: top-level cross-site POST: a <form method=POST action=A/callback> on a B page, submitted
// 6: fetch('http://localhost:15000/sub-post', { method:'POST', mode:'no-cors', credentials:'include', body:'x' })
```

Was the `lax` cookie sent to A? (Full raw output is in the run; `yes` and `no` are what the server logged.)

| Request | Chromium 158 | Firefox 159 | WebKit 27.2 |
|---|---|---|---|
| 1 top-level GET, app page to B to 302 back to A | yes | yes | yes |
| 2 top-level GET, address bar to B to 302 to A | yes | yes | yes |
| 3 top-level GET, link click on a B page | yes | yes | yes |
| 4 top-level GET, GET form on a B page | yes | yes | yes |
| 5 top-level cross-site POST, form on a B page | no | no | yes |
| 6 cross-site `fetch` POST, credentials included | no | no | yes |
| 7 cross-site `fetch` GET, credentials included | no | no | yes |
| 8 cross-site `<img>` | no | no | yes |
| 9 cross-site `<iframe>` | no | no | yes |
| 10 same-site `fetch` POST (control) | yes | yes | yes |

Raw lines for the two cases the question names, Chromium: `1 top-level GET ... -> GET /callback site=cross-site cookies=lax,none_secure,strict,unspec` and `5 top-level cross-site POST ... -> POST /callback site=cross-site cookies=none_secure,unspec`. Other facts from the same run:

- `strict` was sent in cases 1 and 2 in Chromium but in none of cases 1 to 4 in Firefox. Neither withheld it from the same-site control (case 10). WebKit sent it everywhere.
- `unspec` (no `SameSite`) behaves differently per engine: Chromium treats it as `Lax` but still sent it on the cross-site top-level POST (the two-minute exception MDN describes for default-`Lax`); Firefox stored it as `None` and sent it everywhere; WebKit also sent it everywhere. An explicit `SameSite=Lax` has no such exception: Chromium withheld `lax` on the POST.
- `none_secure` was sent everywhere in Chromium and Firefox, and never in WebKit (Q6).

## Q9. 307 to the handshake, cookies set, 307 back

**Answer:** yes. In all three browsers the second page request carries the cookies the handshake set, so the page renders signed in on that request. When the handshake clears the cookies instead, the browser lands on a normal signed-out page and a reload does not redirect again. **Verified.** One failure remains: a handshake that changes no cookies loops until the browser stops it.

Method: `node pw/q9.mjs`, using the real stack. Start (Node production build, port 3000) gates `/dashboard` with the Q2 middleware and proxies `/auth/*` (Q1) to the stand-in upstream on port 4000. The upstream's handshake is:

```js
// mode ok | clear | noop (set through /auth/config); names are prefixed+Secure or plain
if (url.pathname === '/auth/handshake') {
  const redirect = url.searchParams.get('redirect') || '/'
  let cookies = []
  if (mode === 'ok') cookies = [`${n.session}=FRESH; Path=/; HttpOnly; SameSite=Lax${n.attrs}`,
                                `${n.uat}=999; Path=/; SameSite=Lax${n.attrs}`]
  else if (mode === 'clear') cookies = [`${n.session}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${n.attrs}`,
                                        `${n.uat}=0; Path=/; SameSite=Lax${n.attrs}`]
  const head = { Location: redirect }
  if (cookies.length) head['Set-Cookie'] = cookies
  res.writeHead(307, head); return res.end()
}
```

`/auth/seed` sets only `uat=5`, which is the "signed in but the session cookie expired" state. The test then loads `/dashboard` and records every document response. The dashboard page prints the session cookie value, so the second request is shown to carry the cookie when the page shows `FRESH`. `prefixed=1` uses `__Host-evo_session` and `__Host-evo_uat` with `Secure`; `prefixed=0` uses `evo_session` and `evo_uat` with no `Secure`.

Result (the same in Chromium and Firefox; WebKit only differs in the `prefixed=1` rows below):

```text
mode=ok    chain: 307 /dashboard -> 307 /auth/handshake?redirect=%2Fdashboard -> 200 /dashboard
           page shows token "FRESH"; jar __Host-evo_session=FRESH __Host-evo_uat=999; reload: 200 /dashboard (no redirect)
mode=clear chain: 307 /dashboard -> 307 /auth/handshake?redirect=%2Fdashboard -> 200 /dashboard
           page shows token "none"; jar __Host-evo_uat=0 only; reload: 200 /dashboard (no redirect)
mode=noop  chain: 307 /dashboard -> 307 /auth/handshake... -> 307 /dashboard -> ... (19 responses in Chromium, 21 in Firefox, 20 in WebKit)
           Chromium: net::ERR_TOO_MANY_REDIRECTS   Firefox: NS_ERROR_REDIRECT_LOOP   WebKit: Load cannot follow more than 20 redirections
WebKit, prefixed=1 (all three modes): chain: 200 /dashboard; token "none"; jar __Host-evo_uat=5
```

- `prefixed=0` gave the same chains and results as `prefixed=1` in Chromium and Firefox, and WebKit matched them too.
- WebKit with the prefixed `Secure` cookies never sent the `uat` cookie back (Q6), so the server saw a signed-out request: no handshake, no loop, and a user who is signed in gets a signed-out page.
- `mode=noop` is a control: it shows what happens if a handshake answer does not change the cookies.

## Q10. Web Locks and BroadcastChannel

**Answer:** both exist in all three browsers on `http://localhost` and `http://127.0.0.1`. A lock held in one tab blocks the same lock name in another tab of the same origin (`ifAvailable` returns no lock; a queued request waits), the queued request runs once the holder releases, and a lock held by a tab that closes is released. A `BroadcastChannel` message from one tab reaches another. A separate browser context (a separate profile) is not blocked. **Verified.** MDN (https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API) agrees: locks are scoped to the origin and shared across tabs and workers, and the API is for secure contexts only.

Method: `node pw/q10.mjs`; two tabs in one context, then a third. Core:

```js
// tab 1 takes and holds the lock
navigator.locks.request('evo-refresh', () => new Promise((release) => { window.held = true; window.release = release }))
// tab 2
await navigator.locks.request('evo-refresh', { ifAvailable: true }, (l) => l !== null)   // false while held
navigator.locks.request('evo-refresh', () => { window.got = true })                      // queued; runs after tab 1 calls release()
// BroadcastChannel
new BroadcastChannel('evo-auth').postMessage({ type: 'token', exp: 123 })              // received by the other tab
```

Output, identical in Chromium, Firefox and WebKit, on both hosts:

```text
available in tab 1: {"isSecureContext":true,"locks":"object","request":"function","BroadcastChannel":"function"}
tab 2 ifAvailable while tab 1 holds     -> false (false = blocked)
tab 2 queued request granted after 500ms -> false
navigator.locks.query() from tab 2      -> {"held":["evo-refresh"],"pending":["evo-refresh"]}
tab 2 granted after tab 1 released      -> true
lock held by closed tab: before close ifAvailable=false, after close ifAvailable=true
BroadcastChannel tab 3 -> tab 2          -> [{"type":"token","exp":123}]
other context, same origin, ifAvailable  -> true (true = not blocked; separate profile)
```

`navigator.locks` exists only in secure contexts (MDN). On a plain `http:` origin that is not localhost it is undefined; I did not run that case.

## What this means for the three-cookie and handshake design

**Holds as review 1 assumes (all verified above):**

- The `Path=/auth` refresh cookie never reaches `/` or `/dashboard` and does reach `/auth/token` and `/auth/handshake`, in all three browsers (Q7).
- The handshake round trip works end to end through a Start proxy, including the clearing variant (Q1, Q9).
- A Start server route can proxy `/auth/*` with several cookies, redirects and bodies intact, and can hide a forged client-address header (Q1, Q4).
- Start middleware can answer a 307 before render and set `Cache-Control: private, no-store` and `Vary: Cookie` (Q2).
- The access token the server read from the session cookie reaches the client through the loader payload with no refetch, and hostile text in it stays inert (Q3).
- Web Locks single-flight across tabs works in all three, and a closed tab frees its lock (Q10).

**Does not work as review 1 assumes, or needs a change:**

1. **Dev cookies on WebKit.** Review 1 drops the `__Host-` and `__Secure-` prefixes and `Secure` on `http://localhost`. The spike shows this is required, not cosmetic: Playwright's WebKit build stores `Secure` cookies on `http://localhost` and `http://127.0.0.1` but never sends them (Q6). With prefixed names the `uat` cookie never reached the server, so a signed-in user got a signed-out page and no handshake ran (Q9). With plain names it worked. The `__Host-evo_oauth` cookie in section 5 is also `Secure` and prefixed, so it needs the same dev switch (inferred from Q6; the OAuth flow itself was not run).
2. **SameSite is not a CSRF defence in every browser.** Review 3's "`SameSite=Lax` is enough" is right for the OAuth callback: a top-level GET from another site carried the `Lax` cookie in all three browsers (Q8). But Playwright's WebKit build sent `Lax` and `Strict` cookies on cross-site POST, fetch, image and iframe requests. So the POST endpoints (`/auth/token`, sign-out, delete) must keep the `Origin` check as mandatory, and `Lax` must not be described as the protection for them. Real Safari was not tested.
3. **The app server does handle the refresh cookie.** Review 2 says "The app server never handles the long-lived credential itself." In the proxy design it does: the browser sends `__Secure-evo_refresh` to every `/auth/*` path (Q7), and the Start proxy route receives it and forwards it (Q1). It never reaches page routes or page rendering, but the proxy process sees it on `/auth/token`, `/auth/handshake` and sign-out. The proxy must not log request headers, and the "out of your app's logs" benefit applies to page logs, not to proxy logs.
4. **"A failure can never loop" needs the cookies to change.** Review 2 relies on the handshake clearing the cookies and setting `evo_uat=0` on failure. That works when the `Set-Cookie` headers are relayed and accepted (Q9, `clear`). If the headers are lost or the browser refuses them, the loop is real: the browser gives up after about 20 redirects with an error page (Q9, `noop`). The gate should carry its own loop guard, for example a counter in the handshake `redirect` value, and fall back to the signed-out render after one round trip. This is my recommendation; I did not test a guard.
5. **Set the cache headers before any early exit.** Review 7 says signed-in responses carry `Cache-Control: private, no-store` and `Vary: Cookie`. It works, but the 307 handshake responses should carry them too, and in Start that means setting them first in the middleware (Q2: my first version missed them on the 307).
6. **Handshake only for document requests.** The handshake was tested on page requests only. Client-side navigation loads data through `/_serverFn`, where a 307 to a handler that answers with a page cannot work. Use the browser refresh there (`POST {basePath}/token` under a Web Lock) and keep the handshake for full page loads. Inferred, not run. A 307 also keeps the method, so only `GET` and `HEAD` page requests should be handshaken.
7. **Strict CSP.** Section 11 says components use no inline scripts so they work under a strict CSP. Start's own server render adds three inline scripts to every page (Q3), so a strict CSP needs a nonce on the router, and a nonce regression was reported in a recent router release (issue 8789). Unverified here.
8. **Cookie writer must never emit `Domain`.** Firefox accepted `__Host-` with `Domain=localhost` on `localhost` (Q6). The spec never sets `Domain`, so nothing changes, but a test that asserts no `Domain` attribute is cheap.

## Left unverified

- Real Safari and iOS. WebKit here is Playwright's Windows build (27.2), which is not Safari; its `Secure`-on-`http://localhost` and `SameSite` behaviour may differ from Safari's.
- Real Chrome and Edge channels, mobile browsers, and Firefox or WebKit on other operating systems. Only Playwright's Chromium 158, Firefox 159 and WebKit 27.2 on Windows were run.
- CSP nonce behaviour (Q3), and the effect of a 307 on `/_serverFn` calls and on `POST` page requests (Q2, point 6 above).
- Compressed upstream responses, `HEAD` and `OPTIONS` through the proxy, and a trusted reverse proxy in front of Start (Q1, Q4).
- TypeScript type-checking of the code above (TypeScript was not installed).
- The stability claims in Q5 beyond the two docs pages and the installed `nitro` version are third-party reports; I did not read the changelogs.
- No real GitHub, Convex or auth host was involved; the "upstream" is a short stand-in script.

## Cleanup

Every server was started as a background task and stopped before finishing; afterwards ports 3000, 4000, 15000 and 15001 no longer answered. One Vite dev process outlived its stopped task (the task wrapper ended but the child kept the port); I found it by its command line, which pointed into this worktree, and stopped it. Browsers ran headless and closed after each script.

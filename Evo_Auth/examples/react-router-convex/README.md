# Example: React Router on Convex

A React Router 8.5 framework-mode app that signs people in with GitHub, by email and by password through
`@evo-auth/convex`, using `@evo-auth/react-router`. It has the pages of the TanStack Start example in
`examples/tanstack-convex` (home, protected, profile, organisation, settings, admin, accept invitation, sign in, sign up
and the development mailbox), built with the same components. It runs against a Convex deployment: for local work, the
local Convex backend on `127.0.0.1`, which needs no Convex account and no login. The app is one process:

- the app, on `http://localhost:3010`, served by a short Express server (`server.ts`, with its parts in `server/app.ts`).
  The browser talks to the app for pages, for `/auth` (its route `app/routes/auth.ts` relays everything under `/auth` to the
  deployment's HTTP actions) and for each route's data and actions, and to the Convex deployment itself for the data its
  queries read, over its own address and a WebSocket. `app/lib/auth.server.ts` passes that address's two origins
  (`app/lib/csp.server.ts`) to `createEvoAuth`'s `policy.connectSrc`, so the page policy allows them.

The Express server is there for the client address the auth endpoints rate-limit by: `react-router-serve` gives the app no
access to the connection, so `server.ts` puts the socket's address in the load context. Behind a reverse proxy, use the
recipe in `docs/react-router.md` instead.

The Convex side is in `convex/` and `shared/auth-config.ts`; the React Router side is `app/lib/auth.server.ts`, `app/root.tsx`
(the middleware, the loader and the Convex provider), the auth route and the document entry. The protected page runs one
Convex query, `whoami` (`convex/whoami.ts`), which answers the viewer's user id from the identity of the token the app
sends, below what the page's own loader says.

## Run it

You need Node 26.3 or later and pnpm 10. The deployment below is the local Convex backend; `docs/convex.md` covers a
Convex cloud deployment.

1. **Build the workspace.** In the repository root:

   ```
   pnpm install
   pnpm build
   ```

2. **Start the local Convex backend** and note the two addresses it prints: the deployment's API address (`CONVEX_URL`
   below) and its HTTP actions address (`CONVEX_SITE_URL`). `packages/convex/test/local-backend/` has the pinned backend and
   the commands that fetch and start it; the example's own scripts (`convex:dev`, `convex:run`, `convex:env`) run the
   `convex` command line from this folder against a deployment named in the environment.

3. **Make a GitHub OAuth app** (GitHub, Settings, Developer settings, OAuth Apps, New OAuth App), with the homepage URL
   `http://localhost:3010` and the authorization callback URL `http://localhost:3010/auth/github/callback`. Keep its
   client id, and generate a client secret.

4. **Set the deployment's variables**, each with `pnpm exec convex env set NAME` and the value on standard input, never as
   an argument (`docs/convex.md`, "Environment variables"). `evo-auth init` makes the master secret, the password pepper and
   the second-factor key, and `evo-auth keys generate --convex` makes the signing key and sets the public key set;
   `.env.example` lists all the names. Set `EVO_AUTH_PUBLIC_KEYS` before the first push.

5. **Push the functions:** `pnpm exec convex deploy`.

6. **Write the app's variables** into `.env.local` in this folder: `CONVEX_URL`, `CONVEX_SITE_URL`, `EVO_AUTH_PUBLIC_KEYS`
   and `EVO_AUTH_PROXY_SECRET` (the same proxy secret as the deployment's). The app reads both addresses when its server
   starts, and hands `CONVEX_URL` to the browser, so `pnpm build` needs none of the four.

7. **Start the app** in this folder:

   ```
   pnpm dev
   ```

   `pnpm dev` gives Node `.env.local` with `--env-file-if-exists` and `--conditions=development` (the flag `server.ts` needs
   for the development server, `docs/react-router.md`) and serves the app on `http://127.0.0.1:3010/` in development mode.
   For a production build instead, run `pnpm build` and then `pnpm start`.

8. **Open `http://localhost:3010`** (as `localhost`, the address the config names), choose Sign in, and sign in with GitHub.
   The protected page shows who the app server says you are, then who Convex says you are.

To sign in by email instead, type an address on the sign-in card and choose Continue, then enter your password or choose
"Email me a code". "Create an account" on the card opens `/sign-up`, where an address and a password make an account once the
emailed code is entered; "Forgot password?" resets the password by email. The example sends no email: its sender is a
development mailbox, which keeps each message in the deployment's `devMailbox` table and works only on a local backend. Open
`http://localhost:3010/mailbox` (Mailbox in the header, in development only) to read the six-digit code or open the link.

The admin page is `http://localhost:3010/admin` (`app/routes/admin.tsx`). It shows "Not available" until your user id is
listed in `admins.userIds` in `shared/auth-config.ts`: open Profile, copy the id under your name, put it in that list as a
string, and deploy the functions again.

The protected page's "Export my data" is a route action. It reads the session with `evo.requireAuthForAction()`, and the page
calls it through `useFreshFetcher`, which refreshes the token once when the action finds it expired.

Stop the app with Ctrl+C.

## Before you deploy it anywhere but your own machine

- `shared/auth-config.ts`: `publicUrl` and `organizations.invitationUrl` become your https origin, and
  `cookies: { devMode: true }` goes. With it off, `EVO_AUTH_PROXY_SECRET` is required on the Convex deployment as well.
- `server/app.ts`: behind a reverse proxy, trust proxy bounded to the proxy's address and the client address from the header
  its edge overwrites (`docs/react-router.md`).
- `CONVEX_URL` and `CONVEX_SITE_URL` name your cloud deployment.
- The development mailbox works only on a local backend: give `email.sender` your own action that calls your mail service.
- The GitHub app's callback URL becomes `publicUrl` plus `/github/callback`.

The React Router guide, `docs/react-router.md` in the repository, explains each file and has a section on Convex. The Convex
guide, `docs/convex.md`, covers the deployment.

# Example: Next.js on the Evo Auth server

A Next.js 16.4 App Router app that signs people in with GitHub through `@evo-auth/server`, using `@evo-auth/nextjs`,
and keeps its own copy of its users, filled by signed webhooks from that server. It has the pages of the TanStack Start
example in `examples/tanstack-server`, built with the same components. It runs as two processes on one machine:

- the Evo Auth server, `evo-auth-server start`, on `http://127.0.0.1:3011`, with its SQLite file in `data/`;
- the app, on `http://localhost:3010`, served by a short custom server (`server.mjs`). The browser only ever talks to
  the app: its route `app/auth/[...path]/route.ts` relays everything under `/auth` to the server, and the server sends
  its webhooks to the app's `/webhooks/evo-auth`. The app keeps its users table in `data/app.sqlite`.

The custom server is there for the client address the auth endpoints rate-limit by: bare `next start` keeps an
`X-Forwarded-For` header a client sent, so the custom server replaces it with the connection's address before Next.js
sees the request. Behind a reverse proxy or on a hosting platform, use the recipe in `docs/nextjs.md` instead.

The settings are in `server/settings.ts` and `shared/auth-config.ts`; the Next.js side is `lib/auth.ts`, `proxy.ts`,
the auth route and `app/layout.tsx`. `evo-auth.server.mjs` is the options file every `evo-auth-server` command reads.
Secrets live only in two git-ignored files in this folder: `.env.server.local` for the server and `.env.local` for the
app.

The example's scripts switch Next.js's telemetry off (`NEXT_TELEMETRY_DISABLED=1`).

## Run it

You need Node 26.3 or later and pnpm 10.

1. **Build the workspace.** In the repository root:

   ```
   pnpm install
   pnpm build
   pnpm install
   ```

   The second `pnpm install` links the `evo-auth-server` command, whose file the build makes.

2. **Make a GitHub OAuth app** (GitHub, Settings, Developer settings, OAuth Apps, New OAuth App), with the homepage URL
   `http://localhost:3010` and the authorization callback URL `http://localhost:3010/auth/github/callback`. Keep its
   client id, and generate a client secret.

3. **Write the server's variables** into `.env.server.local`. In this folder, `examples/nextjs-server`, run these two
   commands. The first writes the signing key and the public key set; the second adds the master secret, the proxy
   secret, the webhook secret, the password pepper and the second-factor key, each made from random bytes:

   ```
   pnpm exec evo-auth keys generate --file .env.server.local
   node -e "const r = (n) => require('node:crypto').randomBytes(n); require('node:fs').appendFileSync('.env.server.local', 'EVO_AUTH_SECRET=' + r(32).toString('base64url') + '\nEVO_AUTH_PROXY_SECRET=' + r(32).toString('base64url') + '\nEVO_AUTH_WEBHOOK_APP_SECRET=whsec_' + r(32).toString('base64') + '\nEVO_AUTH_PASSWORD_PEPPER=' + r(32).toString('base64url') + '\nEVO_AUTH_SECOND_FACTOR_KEY=' + r(32).toString('base64url') + '\n')"
   ```

   Then open `.env.server.local` and add the GitHub app's two values:

   ```
   EVO_AUTH_GITHUB_CLIENT_ID=<the client id>
   EVO_AUTH_GITHUB_CLIENT_SECRET=<the client secret>
   ```

4. **Write the app's variables** into `.env.local`: the same `EVO_AUTH_PUBLIC_KEYS`, `EVO_AUTH_PROXY_SECRET` and
   `EVO_AUTH_WEBHOOK_APP_SECRET` lines as the server's file. This command copies those three lines:

   ```
   node -e "const fs = require('node:fs'); const names = ['EVO_AUTH_PUBLIC_KEYS', 'EVO_AUTH_PROXY_SECRET', 'EVO_AUTH_WEBHOOK_APP_SECRET']; const lines = fs.readFileSync('.env.server.local', 'utf8').split(/\r?\n/).filter((line) => names.some((name) => line.startsWith(name + '='))); fs.writeFileSync('.env.local', lines.join('\n') + '\n')"
   ```

5. **Start the server and the app**, each in its own terminal, in this folder:

   ```
   pnpm run server
   ```

   ```
   pnpm dev
   ```

   Write `run` in the first: `pnpm server` is one of pnpm's own commands. `pnpm run server` runs
   `evo-auth-server start`, which loads `.env.server.local` through `evo-auth.server.mjs` and prints
   `evo-auth-server is listening on http://127.0.0.1:3011` once it is up. `pnpm dev` gives Node `.env.local` with
   `--env-file-if-exists` and serves the app on `http://127.0.0.1:3010/` in development mode.

   For a production build instead, run `pnpm build` and then `pnpm start`. `pnpm build --webpack` builds with
   webpack instead of Turbopack, and `pnpm dev --webpack` runs the development server with webpack.

6. **Open `http://localhost:3010`** (as `localhost`, the address the config names), choose Sign in, and sign in with
   GitHub.

7. **Open the users page**, `http://localhost:3010/users` (Users in the header). You are listed, marked "You", with the
   name GitHub gives you; the line at the top says the last webhook was `user.created`. The page reads the app's own
   table when it renders and when you press Refresh.

To sign in by email instead, type an address on the sign-in card and choose Continue, then enter your password or
choose "Email me a code". "Create an account" on the card opens `/sign-up`, where an address and a password make an
account once the emailed code is entered; "Forgot password?" resets the password by email. The example sends no email:
its sender is a development mailbox, which keeps each message in the app's memory. Open `http://localhost:3010/mailbox`
(Mailbox in the header, in development only) to read the six-digit code or open the link.

The admin page is `http://localhost:3010/admin` (`app/admin/page.tsx`). It shows "Not available" until your user id is
listed in `admins.userIds` in `shared/auth-config.ts`: open Profile, copy the id under your name, put it in that list as
a string, and restart `evo-auth-server`.

The protected page's "Export my data" is a server action. It reads the session with `evo.requireAuthForAction()`, and
the page calls it through `useFreshSession`, which refreshes the token once when the action finds it expired.

Stop each process with Ctrl+C. Everything the two processes keep is in `data/`; delete that folder to start again
empty.

## Before you deploy it anywhere but your own machine

- `shared/auth-config.ts`: `publicUrl` becomes your https origin plus `/auth`, and `cookies: { devMode: true }` goes.
- `server/settings.ts`: the webhook endpoint's `url` becomes your https origin plus `/webhooks/evo-auth`.
- `lib/client-address.ts`: behind a reverse proxy or on a hosting platform, read the header its edge overwrites
  (`docs/nextjs.md`).
- The GitHub app's callback URL becomes `publicUrl` plus `/github/callback`.

The Next.js guide, `docs/nextjs.md` in the repository, explains each file. The server guide, `docs/server.md`, covers
running the server for real.

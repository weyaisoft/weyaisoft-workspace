# Example: React Router on the Evo Auth server

A React Router app in framework mode that signs people in with GitHub through `@evo-auth/server`, and keeps its own copy of its users,
filled by signed webhooks from that server. It runs as two processes on one machine:

- the Evo Auth server, `evo-auth-server start`, on `http://127.0.0.1:3011`, with its SQLite file in `data/`;
- the app, `server.ts`: Express in front of React Router, on `http://localhost:3010`. The browser only ever talks to the app: it relays everything under `/auth` to
  the server, and the server sends its webhooks to the app's `/webhooks/evo-auth`. The app keeps its users table in
  `data/app.sqlite`.

The settings are in `server/settings.ts` and `shared/auth-config.ts`; the app's auth object is in `app/lib/auth.server.ts`, and
`docs/react-router.md` in the repository explains each of the app's auth files. `evo-auth.server.mjs` is the options file every
`evo-auth-server` command reads. Secrets live only in two git-ignored files in this folder, `.env.server.local` for the
server and `.env.local` for the app; `.env.example` lists the names.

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

3. **Write the server's variables** into `.env.server.local`. In this folder, `examples/react-router-server`, run these two
   commands. The first writes the signing key and the public key set; the second adds the master secret, the proxy
   secret, the webhook secret and the password pepper (the example signs in with passwords too), each made from random
   bytes:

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
   `--env-file-if-exists` and serves the app on `http://127.0.0.1:3010/` through Vite. It starts Node with
   `--conditions=development`, so Node loads the same development copy of React Router that Vite loads for the app;
   without it every page fails with "useRevalidator must be used within a data router".

   To run the production build instead: `pnpm build`, then `pnpm start`.

6. **Open `http://localhost:3010`** (as `localhost`, the address the config names), choose Sign in, and sign in with
   GitHub.

7. **Open the users page**, `http://localhost:3010/users` (Users in the header). You are listed, marked "You", with the
   name GitHub gives you; the line at the top says the last webhook was `user.created`. The page reads the app's own
   table when it loads and when you press Refresh.

To sign in by email instead, type an address on the sign-in card and choose Continue, then enter your password or
choose "Email me a code". "Create an account" on the card opens `/sign-up`, where an address and a password make an
account once the emailed code is entered; "Forgot password?" resets the password by email. The example sends no email:
its sender is a development mailbox, which keeps each message in the app's memory. Open `http://localhost:3010/mailbox`
(Mailbox in the header) to read the six-digit code or open the link. Each email is shown as it would arrive, named for
the app by `appName: "Example app"` in `shared/auth-config.ts`; Refresh, under the list, reads the mailbox again.

The development mailbox works only when the app is reached on this machine: a local Convex backend, or the Node example
opened at `localhost`. On a cloud dev deployment, or through a tunnel, it is switched off. To receive codes there, set
`email.sender` in `shared/auth-config.ts` to a real sender.

To see a row go, delete your account on the profile page (`/profile`, Delete account; you confirm with GitHub first).
The server sends `user.deleted` and the row leaves the users page; sign in again to come back as a new user.

The admin page is `http://localhost:3010/admin`. It shows "Not available" until your user id is listed in
`admins.userIds` in `shared/auth-config.ts`: open Profile, copy the id under your name, put it in that list as a
string, and restart `evo-auth-server`.

Stop each process with Ctrl+C. Everything the two processes keep is in `data/`; delete that folder to start again
empty.

## Commands you can run against the server's file

Every `evo-auth-server` command run in this folder reads `evo-auth.server.mjs` and, through it, `.env.server.local`:

```
pnpm exec evo-auth-server check
pnpm exec evo-auth-server users ban <user id>
pnpm exec evo-auth-server webhooks failed
```

`check` reports the database's schema version, the runner lease, the webhook endpoint and which secrets are present,
by name only. The `users` commands need no webhook secret; they record the webhooks their change calls for, and the
running server sends them.

## Before you deploy it anywhere but your own machine

- `shared/auth-config.ts`: `publicUrl` becomes your https origin plus `/auth`, and `cookies: { devMode: true }` goes.
- `server/app.ts`: behind a reverse proxy, `trust proxy` is set to the proxy's own address (never `true`), and the
  client address is read from the header the proxy overwrites. The deployment section of `docs/react-router.md` gives
  both, and the rule for React Router's `allowedActionOrigins`.
- `server/settings.ts`: the webhook endpoint's `url` becomes your https origin plus `/webhooks/evo-auth`.
- The GitHub app's callback URL becomes `publicUrl` plus `/github/callback`.

The server guide, `docs/server.md` in the repository, covers running the server for real.

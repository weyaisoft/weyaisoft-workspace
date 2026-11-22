<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0032 REQ-0079 REQ-0006 REQ-0074 REQ-0057 REQ-0045 ARC-0007 ARC-0016 ARC-0028 ARC-0010 ARC-0012 REQ-0082 REQ-0083 REQ-0084 REQ-0089 ARC-0038 IMP-0025 -->
# The `evo-auth` command line

This page is for the developer or operator who sets up, checks and rotates keys. The command is the `bin` entry of `@evo-auth/core`: after you install the package, run it with `pnpm exec evo-auth`, or with npm `npx @evo-auth/core`. Never give npx the bare name `evo-auth`: where the package is not installed, npx fetches whoever owns that unscoped name on npm and runs it with your env file. It uses only Node's own modules and needs Node `^22.18.0 || >=23.6.0`.

```
evo-auth <command> [options]
evo-auth --help
```

| Command | What it does |
| --- | --- |
| `init` | Writes `evo-auth.config.ts` and `.env.example`, writes a new `EVO_AUTH_SECRET` and a new `EVO_AUTH_PASSWORD_PEPPER` to the env file, and prints the command that installs the packages. With `--server` it also writes the server options file. With `--stack` it writes a working starting point for one of three stacks instead. |
| `keys generate` | Makes a signing key and writes `EVO_AUTH_SIGNING_KEY` and `EVO_AUTH_PUBLIC_KEYS` to the env file. |
| `keys rotate` | Stages a new signing key. Signing does not change. |
| `keys activate <kid>` | Moves signing to the staged key, after you type `yes`. Also the rollback. |
| `check` | Checks the config, the environment and the keys, compares the public key sets, and prints what to register with each provider. |

There is no ban command in `evo-auth`. On Convex, banning is a function you write on your own server: see [the Convex guide](convex.md#banning-a-user). On a server project, use [`evo-auth-server users ban`](#evo-auth-server).

**Exit codes:** `0` done, `1` refused or failed, `2` unknown command or option. A usage error prints the reason and the usage text. A refusal prints a message that names files, variables and options, never values.

## What the key file is

`init` and the `keys` commands write to one **env file**, `.env.local` by default; `--file <file>` names another. It holds the master secret, the signing key, the public keys and a staged key. These rules protect it:

- It is written only if git confirms the file is ignored. If git cannot say so, or the file is tracked, the command refuses and changes nothing. The project must be a git repository whose ignore rules cover the file.
- It is never written through a symbolic link, and an existing key is never replaced.
- It is created with mode `0600`: read and write for its owner only. **On Windows the mode restricts nothing.** The file gets its folder's permissions, so keep the project in a folder only your account can read.
- It is replaced whole, through a temporary file in the same folder and a rename. An interrupted write can leave that temporary file behind, holding a key. Delete it.
- No command prints a secret or key value.

Name the file with `--file`, not with Node's `--env-file`. Node loads a file named by `--env-file` before `evo-auth` runs, then `evo-auth` refuses the option.

## `evo-auth init`

```
evo-auth init [--from <where>] [--file <file>] [--hub <url>] [--server]
evo-auth init --stack <stack> [--from <where>]
```

- `--stack <stack>`: write a starting point that signs in with no OAuth app and no mail account, for `tanstack-server`, `tanstack-convex` or `nextjs-server`. See [`init --stack`](#init---stack) below. It cannot be combined with `--file`, `--hub`, `--server` or `--convex`.

- `--from <where>`: install from the release tarballs instead of the registry. An `http` or `https` URL prefix (no user name, password, query or fragment), or a folder.
- `--file <file>`: the env file for the master secret. The default is `.env.local`.
- `--hub <url>`: `Sign in through the shared sign-in server at <url>, its publicUrl: the config lists evoHub({ url }) instead of github(), and .env.example has no provider variable.` `<url>` is the server's own `publicUrl`: an `https` URL, or `http` on a loopback host (`localhost`, `127.0.0.0/8` or `[::1]`) for development, made of its origin followed by its `basePath`, such as `https://auth.example.com/auth`. It must have that path, with no trailing slash, no user name, password, query or fragment, and be written as a URL parser writes it back (lower-case scheme and host, no default port, no `.` or `..` segment). See [evoHub()](providers.md#evohub-the-shared-sign-in-server).

- `--server`: a project that runs `@evo-auth/server`. It also writes `evo-auth.server.mjs`, the options file every `evo-auth-server` command reads (see [`evo-auth-server`](#evo-auth-server)), and the install command it prints is for the server package. It cannot be combined with `--convex`, which a server project has no use for. An existing `evo-auth.server.mjs` is refused like the other files.

It checks everything first, and refuses, changing nothing, when:

- `evo-auth.config.ts` or `.env.example` already exists. It never overwrites a file.
- The env file already assigns `EVO_AUTH_SECRET`. Remove that line to generate a new one.
- Git does not confirm the env file is ignored.
- `--from` is neither a URL prefix nor an existing folder.
- `--hub` is not a `publicUrl` of the form above. The refusal says which rule it breaks and does not repeat the URL.

Otherwise it writes:

- `EVO_AUTH_SECRET` to the env file: 32 random bytes as base64url.
- `EVO_AUTH_PASSWORD_PEPPER` to the env file: 32 random bytes as base64url, made separately from the secret. It is the pepper of password hashes, which `emailAuth.password` needs, and it is written now so that turning passwords on later needs no step. A pepper already in the file is kept, never replaced, because replacing it makes every user reset their password (see [Email and password](email-password.md#the-pepper)).
- `EVO_AUTH_SECOND_FACTOR_KEY` to the env file: 32 random bytes as base64url, made separately from the secret and the pepper. It is the key two-step sign-in seals authenticator secrets and backup codes under, which `secondFactor.enabled` needs, and it is written now so that turning two-step sign-in on later needs no step. A key already in the file is kept, never replaced by `init`: a key is replaced by the steps in [Rotating secrets](rotating-secrets.md#replacing-evo_auth_second_factor_key), with a previous key and a reseal, so nobody sets up again.
- `evo-auth.config.ts`: a skeleton that default-exports `validateConfig({ publicUrl: "http://localhost:3000/auth", cookies: { devMode: true }, providers: [github()] })`. It is valid for local development. It enables GitHub, so the auth side refuses to start until the GitHub client id and secret are set. For production, set an https `publicUrl` and remove `cookies.devMode`. With `--hub <url>` the skeleton lists `providers: [evoHub({ url: "<url>" })]` instead of `github()`, and it needs no provider variable: this app's origin is its client id, and it has no client secret. The skeleton's comment names this app's callback address, `http://localhost:3000/auth/evo/callback`, and `evo-auth check` then prints the exact callback address to add to the server's `hub.allowedClients` and says that no client secret is needed.
- `.env.example`: every `EVO_AUTH_*` name from the config definition. The required ones are empty assignments. Each provider of the skeleton gets both of its variables, `EVO_AUTH_{ID}_CLIENT_ID` and `EVO_AUTH_{ID}_CLIENT_SECRET` with its id in upper case, as empty assignments: `EVO_AUTH_GITHUB_CLIENT_ID` and `EVO_AUTH_GITHUB_CLIENT_SECRET` for `github()`. The optional ones, such as `EVO_AUTH_PROXY_SECRET`, `EVO_AUTH_PASSWORD_PEPPER` and `EVO_AUTH_SECOND_FACTOR_KEY`, are commented out, so a copied template with its optional lines untouched still starts: a variable that is set but empty is refused. `EVO_AUTH_STAGED_SIGNING_KEY` is left out, because the command line writes it. With `--hub <url>` no provider variable is written: the `evoHub()` provider has none, so the file holds only the `EVO_AUTH_*` names that are not a provider's. If you add a provider to the config, add its two variables yourself; see [Sign-in providers](providers.md).

It then prints the install command, for the package manager it was run under (read from `npm_config_user_agent`, which pnpm, npm, yarn and bun set for the programs they run; `npm install` when it is not set):

```
pnpm add @evo-auth/core@0.1.1 @evo-auth/convex@0.1.1 @evo-auth/react@0.1.1
```

With `--from` it prints `npm install` of the release tarballs instead: with `--from https://example.com/releases/` the three URLs, with a folder the three file paths in it. Nothing is fetched. A URL install works only if the tarballs are published at that address.

### `init --stack`

```
pnpm exec evo-auth init --stack tanstack-server
```

Run it in the app's folder after creating the app and installing the packages. The folder must be a git repository whose ignore rules cover `.env.local`. It checks everything first, and refuses, changing nothing, when:

- any file it would write already exists. It never overwrites a file, and never edits one: `package.json` is never touched.
- git is missing, the folder is not in a git repository, or git does not confirm `.env.local` is ignored.
- `.env.local` already assigns `EVO_AUTH_SECRET`, `EVO_AUTH_SIGNING_KEY`, `EVO_AUTH_PUBLIC_KEYS`, `EVO_AUTH_STAGED_SIGNING_KEY` or `EVO_AUTH_PROXY_SECRET`. It never replaces a secret or a key. Its other lines, such as the ones `npx convex dev` writes, are kept.
- for `tanstack-convex`, the `convex` package is not installed.

Otherwise it writes `EVO_AUTH_SECRET`, `EVO_AUTH_SIGNING_KEY`, `EVO_AUTH_PUBLIC_KEYS`, `EVO_AUTH_PROXY_SECRET`, `EVO_AUTH_PASSWORD_PEPPER` and `EVO_AUTH_SECOND_FACTOR_KEY` to `.env.local` (a pepper or second-factor key already there is kept), and nowhere else: no file it writes holds a secret, and nothing it prints shows one. Each process that needs them loads `.env.local` itself with `process.loadEnvFile`, in a file `init` writes, keeping any variable already set in the environment.

Every stack gets `evo-auth.config.ts`: `publicUrl` `http://localhost:3000/auth`, `cookies.devMode`, no provider, `emailAuth: { password: true, signUp: true }` and `email.sender: devConsoleSender()`, which prints each code in the auth side's terminal (see [Email](email.md)). Then:

| Stack | It also writes |
| --- | --- |
| `tanstack-server` | `evo-auth.server.mjs` (loads `.env.local`, listens on `127.0.0.1:3001`), `src/lib/evo-auth.server.ts`, `src/routes/auth/$.ts`, `src/middleware/evo-auth.ts`, `src/components/evo-auth-root.tsx`, `src/routes/sign-in.tsx`, `src/routes/sign-up.tsx`, and `src/start.ts` if the app has none |
| `tanstack-convex` | `convex/convex.config.ts`, `convex/auth.config.ts`, `convex/http.ts`, `convex/auth.ts`, and the same `src/` files with `ConvexProviderWithEvoAuth` in the root component. It then sets the six variables on the Convex deployment, each value on standard input |
| `nextjs-server` | `evo-auth.server.mjs`, `lib/auth.ts`, `proxy.ts`, `app/auth/[...path]/route.ts`, `app/sign-in/page.tsx`, `app/sign-up/page.tsx` (under `src/` when the app keeps `app/` there), and `server.mjs`, the custom server that loads `.env.local` and sets `x-forwarded-for` to each connection's address |

It prints each edit to an existing file for you to make, with the file's name: the three edits to the root route or layout, the line for `src/start.ts` when that file exists, and the `.gitignore` line for the server's database. Last it prints the install command and the commands that start it.


## `evo-auth keys generate`

```
evo-auth keys generate [--file <file>] [--convex]
```

Makes a P-256 signing key and writes `EVO_AUTH_SIGNING_KEY` (the private key) and `EVO_AUTH_PUBLIC_KEYS` (the public set) to the env file. It refuses when the file already holds `EVO_AUTH_SIGNING_KEY`, `EVO_AUTH_PUBLIC_KEYS` or `EVO_AUTH_STAGED_SIGNING_KEY`. Use `keys rotate` to change keys.

## `evo-auth keys rotate`

```
evo-auth keys rotate [--file <file>] [--convex]
```

Stages a new key. It adds the new public key to `EVO_AUTH_PUBLIC_KEYS` and keeps the new private key as `EVO_AUTH_STAGED_SIGNING_KEY`. `EVO_AUTH_SIGNING_KEY` does not change, so signing does not move until `keys activate`. It prints the id of the staged key (its `kid`, the RFC 7638 thumbprint of its public part) in its last line:

```
Next: once every verifier has the new EVO_AUTH_PUBLIC_KEYS, run evo-auth keys activate <staged kid>.
```

It refuses when the file holds no signing key, when the public set cannot be read, and when the file already holds a staged key that is waiting to be activated (it names that key's `kid`: activate it, or remove the line). If the staged key is a kept rollback key from an earlier activation, `keys rotate` replaces it and says so, because that closes the rollback window early:

```
It replaces the kept rollback key kid <previous kid> in EVO_AUTH_STAGED_SIGNING_KEY, which closes the rollback window early: evo-auth keys activate <previous kid> no longer rolls back. Kid <previous kid> stays in EVO_AUTH_PUBLIC_KEYS until <time>.
```

## `evo-auth keys activate`

```
evo-auth keys activate <kid> [--file <file>] [--convex]
```

Switches signing to the staged key, once every verifier has the new public set. The `kid` is required and must equal the staged key's. A bare `keys activate` is refused with exit code `2`. When a key is staged, the message names its `kid`; when nothing is staged, it says the file holds no staged key and to run `evo-auth keys rotate` first. A `kid` that is not the staged key's is refused with exit code `1` and "Nothing was written." So a rollback never happens by accident: the key in `EVO_AUTH_STAGED_SIGNING_KEY` is the one you name.

It then:

1. Shows the comparison `check` makes of the public sets and asks `Make kid <staged kid> the signing key and retire kid <previous kid>? Type yes to confirm:`. Any answer but `yes`, or no answer, changes nothing (`Not confirmed. Nothing was written.`, exit code `1`). It reads the answer from standard input.
2. Writes the staged key as `EVO_AUTH_SIGNING_KEY`, sets the retiring key's `removeAfter` to now plus `accessToken.lifetimeSeconds`, `clockSkewSeconds` and 300 seconds, and moves the previous signing key into `EVO_AUTH_STAGED_SIGNING_KEY`. The line is not removed.
3. Prints the rollback command and when its window closes:

```
Activated kid <staged kid> in .env.local (mode 0600; on Windows the mode does not restrict access): it is now EVO_AUTH_SIGNING_KEY. The previous signing key, kid <previous kid>, is kept as EVO_AUTH_STAGED_SIGNING_KEY for a rollback and stays in EVO_AUTH_PUBLIC_KEYS until <time>.
Set EVO_AUTH_SIGNING_KEY and EVO_AUTH_PUBLIC_KEYS from .env.local where your deployments read them; values are not printed.
To roll back: evo-auth keys activate <previous kid> (available until <time>)
```

`<time>` is an ISO 8601 date and time in this machine's time zone, with its offset, for example `2026-11-12T14:07:12+00:00`.

**There is no flag to skip a check and no flag for a redeploy.** Without `--convex`, `activate` compares the public sets `check` compares and nothing about Convex. Set the new variables where your deployments read them, as the second line says.

### `--convex`

With `--convex`, `activate` is refused, before it asks, until the Convex deployment's `EVO_AUTH_PUBLIC_KEYS` lists the staged key. Set that variable first (`evo-auth keys rotate --convex` does it) and run `evo-auth check --convex` until it says the deployment lists the staged `kid`. A key added to the variable is picked up with no push on the local backend; on Convex cloud that is unverified, so push after setting the variable and before `keys activate` (see [the Convex guide](convex.md#rotating-the-signing-keys)).

After the file is written, `--convex` sets `EVO_AUTH_SIGNING_KEY` and `EVO_AUTH_PUBLIC_KEYS` on the deployment, each value on standard input and shown as `[redacted]` in the Convex output. The staged private key never goes to Convex, so a rollback sets the same two variables.

### Rolling back

Run the `To roll back:` line it printed. It works until the retiring key's `removeAfter`. After that `activate` refuses that `kid` (`can no longer be activated: its rollback window closed`), and the next `keys rotate` removes the key and stages a new one. `check` reports a staged key whose `removeAfter` has passed, or whose `kid` is not in the public set, and tells you to remove it.

A rollback is itself an activation: it asks you to confirm, keeps the key it replaces as the staged key, and prints a new `To roll back:` line.

## `evo-auth check`

```
evo-auth check [--file <file>] [--convex]
```

Checks `evo-auth.config.ts` in the current folder and the env file (`.env.local`, or `--file`). It reads the env file only, not the running process's environment, so its report describes the file your deployments are set from. It prints no value.

The report has five sections, and a sixth when the config has an `oidc()` provider. A passing run:

```
evo-auth check: evo-auth.config.ts and .env.local. No value is printed.

Config
  evo-auth.config.ts is valid.

Environment (.env.local)
  Every variable the auth deployment reads is set and well formed.

Keys
  EVO_AUTH_PUBLIC_KEYS lists kid <active kid> (active).

Public key sets
  the JWKS at http://localhost:3000/auth/.well-known/jwks.json: the same keys as .env.local.

Deployment
  Register this callback URL with GitHub: http://localhost:3000/auth/github/callback
  WARNING: wildcard redirect matching must be off on the GitHub OAuth app. Register exactly the callback URL above.
  Client-address mode: connection_address
  Development cookie mode: on

check found no problems.
```

| Section | What it checks |
| --- | --- |
| Config | The config loads and is valid. A setting that is missing or breaks a rule is named. |
| Environment | Every variable the auth deployment reads is set and well formed. A master secret or proxy secret that is not base64url or decodes to under 32 bytes, a proxy secret equal to the master secret, a malformed key, and a configured provider whose client id and secret are not set are each named. A provider's two variables are named by the rule `EVO_AUTH_{ID}_CLIENT_ID` and `EVO_AUTH_{ID}_CLIENT_SECRET` from its id, or for `apple()` `EVO_AUTH_APPLE_CLIENT_ID` and `EVO_AUTH_APPLE_PRIVATE_KEY`: both missing are named together, and one missing or empty is named alone. A config with `emailAuth.password` on and no `EVO_AUTH_PASSWORD_PEPPER` is a problem, and so is one with `secondFactor.enabled` on and no `EVO_AUTH_SECOND_FACTOR_KEY`. With `--convex`, a missing `EVO_AUTH_PROXY_SECRET` outside the development cookie mode is a problem. While the file sets `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS`, it prints `WARNING: EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is set: the second-factor key is being replaced.`, followed by what to do; a warning, not a problem. |
| Keys | The keys import, the active key's thumbprint is in the public set, and each key in `EVO_AUTH_PUBLIC_KEYS` is listed by `kid` with its role: `active`, `staged`, or `retiring, removeAfter <time>`. A key past its `removeAfter`, and a staged key that is not in the public set or whose rollback window has closed, are problems. |
| Public key sets | The local set is compared with the JWKS published at `{publicUrl}/.well-known/jwks.json` (10-second timeout). With `--convex` it is also compared with the Convex deployment's `EVO_AUTH_PUBLIC_KEYS`. A difference, or a set that cannot be read, is a problem. With a staged key, it says whether each set lists it. |
| OpenID Connect discovery | Only with an `oidc()` provider. Each one's discovery document, `{issuer}/.well-known/openid-configuration`, read with no redirect followed and a 10-second timeout, is compared with the config: an `issuer`, `authorization_endpoint`, `token_endpoint`, `jwks_uri` or (when the config sets one) `userinfo_endpoint` that differs or is missing is a problem naming the member and the config's option, as is a `token_endpoint_auth_methods_supported` list without the method the provider uses: `client_secret_basic` for `oidc()` and most presets, `client_secret_post` for a provider with `tokenAuth: "post"`, and `none` for `evoHub()`. A document without that list passes for `client_secret_basic`, and fails for the others except `linkedin()`, which is accepted with a line saying why. A document that cannot be read is a problem. Nothing the document says is printed. |
| Deployment | On a shared sign-in server, one warning for each wildcard in `hub.allowedClients`, naming the domain it covers and saying to use a wildcard only for a domain you own: on a shared hosting name such as `my-hub.vercel.app`, `https://*.vercel.app` would let every app on that host sign in through the hub. The callback URL to register with each provider, `{publicUrl}/{id}/callback`, and for GitHub the wildcard warning; the client-address mode (`proxy`, `connection_address`, or `convex_dev_metadata`); and whether the development cookie mode is on. |

Every problem is one line starting `problem:` and is counted. Any problem makes the exit code `1`; the last line is `check found <n> problem(s).` A usage error exits `2`. A line starting `WARNING:` is not a problem and does not change the exit code.

The JWKS comes from your running app, so `check` finds one problem until the app serves it. Before that, the Public key sets section says:

```
  problem: the JWKS at http://localhost:3000/auth/.well-known/jwks.json: could not be reached
```

The other sections are still worth reading.

### `--convex`

`--convex` also compares the keys with the Convex deployment's `EVO_AUTH_PUBLIC_KEYS`, read through the project's own Convex command line (the `convex` package must be installed in the project). It then starts with `On Convex the order is: set the variables, push, then run evo-auth check.`

Loading `evo-auth.config.ts` relies on Node's built-in TypeScript type stripping, so `evo-auth` needs Node `^22.18.0 || >=23.6.0`, the `engines` range of `@evo-auth/core`.

## `evo-auth-server`

```
evo-auth-server <command> [--options <file>]
evo-auth-server --help
```

`evo-auth-server` is the `bin` entry of `@evo-auth/server`, the sign-in server that keeps its data in one SQLite file. Run it with `pnpm exec evo-auth-server` in your project folder, or with npm `npx @evo-auth/server`; never give npx the bare name `evo-auth-server`, for the same reason.

**The options file.** Every command reads `evo-auth.server.mjs` in the folder you run it from; `--options <file>` names another. `evo-auth init --server` writes one. It is a JavaScript module whose default export holds `config` (what `validateConfig` returns), `database.path` (relative to the options file's folder), `listen` (`{ host?, port, public? }`) and, if you use them, `trustedProxies`, `webhooks` (a list of `{ id, url }`) and `hooks`. Secrets are never in it: they are `EVO_AUTH_*` environment variables, including `EVO_AUTH_WEBHOOK_<ID>_SECRET` for each webhook endpoint.

| Command | What it does |
| --- | --- |
| `start` | Opens the database file (creating it if it is missing), takes the runner lease, runs the background work and listens. It prints one line saying where. On SIGTERM or SIGINT it finishes the requests in progress, releases the lease and exits `0`. It refuses, exit `1`, on a bad option, a missing secret, a lease held by another server or a port in use. |
| `migrate` | Brings the database file to the schema version this release reads. An older file is first copied beside itself as `<file>.pre-v<N>-<timestamp>.bak`; a newer file is refused and changed in no way. |
| `backup <dest>` | Writes a consistent copy of the database to `<dest>`, a file that does not exist yet. It is safe while the server runs. |
| `check` | Reads the database and the environment and changes nothing. It prints the file's schema version beside the version this release reads, the runner lease (free, or held until a time), each webhook endpoint's URL, and whether each secret the server needs is present, by variable name and never by value. It prints `Organisation roles: fingerprint <value>`, the SHA-256 of `organizations.roles` as canonical JSON (keys sorted, lists in their order) in base64url: the same roles give the same fingerprint, so two configs can be compared by it. It names each role that memberships in the file hold and `organizations.roles` no longer lists, with how many hold it: those memberships have no permissions. It exits `1` if anything is missing or wrong, such a role included. It reports `EVO_AUTH_SECOND_FACTOR_KEY` present, or unused while `secondFactor.enabled` is off. While `secondFactor.enabled` is off and users still have a confirmed second factor, it prints `WARNING: <n> users have a second factor, which is not being enforced while secondFactor.enabled is off.` (`<n> user has` for one). That is a warning, not a problem: `check` still exits `0`, because turning the setting off can be deliberate. While `usernames.enabled` is off and users still hold a username, it prints `WARNING: <n> users hold a username, which sign nobody in while usernames.enabled is off.` (`<n> user holds a username, which signs` for one). Whatever that setting, when held names are on `usernames.reserved` or the built-in reserved list, it prints `WARNING: <n> held usernames are on the reserved list and stay held, since the list applies to new choices only: <names>.` (`username is` and `stays` for one), naming them. Both are warnings, not problems. While `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS` is set, it prints `WARNING: EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is set: the second-factor key is being replaced.`, then to run `second-factor reseal` until it reports 0 and 0 and remove the variable; while it equals the key, the warning says a rotation has started and the key needs a new value. Also a warning, never a value, and the exit code is unchanged; only the reseal counts the rows still under the old key. |
| `users ban <id>`, `users unban <id>`, `users delete <id>` | Does what the admin API does for that user, in the database file. A ban writes its `user.updated` webhook rows, and the app's `hooks` run. It works while the server runs and while it is stopped. An id that no user has is refused. |
| `users second-factor remove <id>` | Removes the user's second factor, for someone who has lost their authenticator and backup codes. Every session of the user ends, and `second_factor_removed` is recorded with no actor. While `email.sender` is set and the user has an email account, the administrator's wording of the removal notice is queued, and the running server sends it. A user that does not exist or has no second factor is refused. It works while the server runs and while it is stopped, needs no secret, and writes no webhook row: the factor is not in the user payload. See [Two-step sign-in](second-factor.md#recovery). |
| `second-factor reseal` | While `EVO_AUTH_SECOND_FACTOR_KEY` is being replaced, seals again under the current key every second factor still under `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS`, in pages of 200 rows. It prints `Resealed: <n>`, `Still under the previous key: <m>` and `Open under neither key: <k>`, then the user ids counted in `<k>`: those were sealed under a third, older key, and each must be removed with `users second-factor remove <id>`. A row whose backup codes were stored before codes were sealed is printed on its own line, `Backup codes in the old format: <n> (the person makes new codes, or the factor is removed)`, with its user ids. It exits `0` when `<m>`, `<k>` and `<n>` are all 0 and `1` otherwise, so it is run until it exits `0`. A row someone changed while it was read (a backup code used, an authenticator replaced) is left as it is and counted in `<m>`. It refuses without `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS`, naming it, and prints counts and user ids only, never a key or a value. It works while the server runs. See [Rotating secrets](rotating-secrets.md#the-reseal). |
| `webhooks failed` | Lists the webhook deliveries that gave up: id, endpoint, event type, when first tried (UTC) and attempts. |
| `webhooks redeliver <id>` | Makes a failed delivery due again, with the same id. A delivery that is unknown, or not failed, is refused. |

A user id may start with a hyphen; an id that starts with two hyphens follows a lone `--`, as in `evo-auth-server users ban -- --abc`. Only `start` takes the lease or runs jobs and deliveries. The `users` and `webhooks redeliver` commands write their rows and never send them: the running server's delivery loop and job runner do that. A `users` command checks each webhook endpoint's id and URL but needs no webhook secret, because only the running server signs; `start` and `check` do read the secrets.

**Exit codes:** `0` done, `1` refused or failed (for `check`, something is missing or wrong), `2` unknown command or option. No command prints a secret.

## See also

- [Rotating secrets](rotating-secrets.md)
- [Security model](security-model.md#where-secrets-live)
- [Configuration](configuration.md)

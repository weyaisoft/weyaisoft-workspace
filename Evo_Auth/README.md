<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0032 REQ-0079 REQ-0006 REQ-0074 REQ-0057 REQ-0045 ARC-0007 ARC-0016 ARC-0028 ARC-0010 ARC-0012 REQ-0082 REQ-0083 REQ-0084 REQ-0089 ARC-0038 IMP-0025 -->
# Evo Auth

Evo Auth is a self-hosted authentication system for web applications. It provides sign-in, first-party session cookies and short-lived signed access tokens, with a Convex backend or a standalone Node/SQLite server. The core is designed around web-standard APIs without runtime dependencies.

The MIT-licensed workspace contains six packages. The quick start below covers the original three-package Convex/React path; other integrations have separate guides. See the [security model](docs/security-model.md) for threat boundaries and limitations before deploying.

| Package | Responsibility |
| --- | --- |
| [core](packages/core/README.md) | Authentication primitives and the CLI |
| [convex](packages/convex/README.md) | Convex component and server API |
| [react](packages/react/README.md) | Provider, hooks and components |
| [server](packages/server/README.md) | Standalone Node server and SQLite storage |
| [nextjs](packages/nextjs/README.md) | Next.js App Router integration |
| [react-router](packages/react-router/README.md) | React Router framework integration |

**Examples:** [Next.js with Convex](examples/nextjs-convex/README.md), [Next.js with Node/SQLite](examples/nextjs-server/README.md), [React Router with Convex](examples/react-router-convex/README.md), [React Router with Node/SQLite](examples/react-router-server/README.md) and [TanStack with Node/SQLite](examples/tanstack-server/README.md). See the [architecture overview](../docs/architecture.md#evo-auth) for the component relationships.

## Quick start

For an app that uses Convex and a React server such as TanStack Start. You need Node `^22.18.0 || >=23.6.0` (the `engines` range of `@evo-auth/core`), a git repository for your project, and a GitHub account. Each command runs in your project's folder. Each step links to the page that explains it.

1. **Install the three packages from npm.** You cannot run `evo-auth init` before this install, because the command comes from the core package. Once installed, `evo-auth init` prints the same command.

   ```
   npm install @evo-auth/core@0.1.1 @evo-auth/convex@0.1.1 @evo-auth/react@0.1.1
   ```

   Your project also needs the peer packages it uses: `convex` and `react`.

2. **Set up the files.** `init` writes `evo-auth.config.ts` and `.env.example`, and writes a new `EVO_AUTH_SECRET` into `.env.local`. It refuses unless git confirms `.env.local` is ignored, so add it to `.gitignore` first.

   ```
   npx @evo-auth/core init
   ```

3. **Make the signing key.** This writes `EVO_AUTH_SIGNING_KEY` and `EVO_AUTH_PUBLIC_KEYS` to `.env.local`. With `--convex` it also sets them on your Convex deployment.

   ```
   npx @evo-auth/core keys generate
   ```

4. **Register a GitHub OAuth app** and put its client id and secret in `.env.local` as `EVO_AUTH_GITHUB_CLIENT_ID` and `EVO_AUTH_GITHUB_CLIENT_SECRET`: [Register a GitHub OAuth app](docs/github-oauth-app.md).

5. **Share the config.** `evo-auth.config.ts` default-exports the object `validateConfig` returned. Import that one object in your Convex code and in your app server, so both read the same `basePath`, cookie names and providers. See [Configuration](docs/configuration.md).

6. **Set the variables where each deployment reads them.** `.env.local` is only your local copy. Before the app runs, set `EVO_AUTH_SECRET`, `EVO_AUTH_SIGNING_KEY`, `EVO_AUTH_PUBLIC_KEYS` and the GitHub pair on the Convex deployment, `EVO_AUTH_PROXY_SECRET` there too unless `cookies.devMode` is on, and `EVO_AUTH_PUBLIC_KEYS` and `EVO_AUTH_PROXY_SECRET` on the app server. Until they are set, every auth route answers 503 `unavailable`. See [Variables](docs/convex.md#variables) for the table and how to set each one.

7. **Mount the auth routes and the proxy.** On Convex, mount the routes in `convex/http.ts` and install the component, then proxy `/auth/*` from your app server: [Convex guide](docs/convex.md) and [TanStack Start guide](docs/tanstack-start.md). Other hosts: [The proxy and the client address](docs/proxy-and-client-address.md) and [Handler mounts](docs/handler-mounts.md).

8. **Run.** Start your Convex deployment and your app. Open the app and sign in. The working reference for every step is `examples/tanstack-convex/`.

9. **Check.** With the app running, `check` reports anything missing or weak by name without printing a value, compares your keys with the key set your app publishes at `{publicUrl}/.well-known/jwks.json`, and prints the callback URL to register with GitHub. It exits 0 when it finds no problem. Add `--convex` to compare with the Convex deployment too.

   ```
   npx @evo-auth/core check
   ```

   You can run it earlier. Its Config, Environment and Keys sections are complete without the app, and the one problem it then reports is that the JWKS could not be reached. [The command line](docs/command-line.md#evo-auth-check) shows the whole report.

## The guides

| Page | What it is for |
| --- | --- |
| [Convex guide](docs/convex.md) | Install the component, mount the routes, set the variables, rotate the signing keys. |
| [TanStack Start guide](docs/tanstack-start.md) | The proxy route, middleware, the nonce and the content security policy, and hosting the built example. |
| [The proxy and the client address](docs/proxy-and-client-address.md) | What the proxy forwards, and how to get the client address on each host. |
| [Handler mounts](docs/handler-mounts.md) | Mount the handler on Hono, Bun, Deno or Node with your own storage. |
| [Server API and hooks](docs/server-api.md) | Read, list, ban and delete users from server code, and the hooks. |
| [React components, hooks and strings](docs/react.md) | The provider, hooks, components, their look and their text. |
| [Organisations in React](docs/organizations.md) | The organisation hooks and components, the admin page's Organisations section, and a walk-through in the example. |
| [The command line](docs/command-line.md) | `init`, `keys generate`, `keys rotate`, `keys activate` and `check`. |
| [Configuration](docs/configuration.md) | How the config is made and shared, the routes, and the rules the tables leave out. |
| [Security model](docs/security-model.md) | The cookies, how rotation works, and the limits of the design. |
| [Rotating secrets](docs/rotating-secrets.md) | Replace `EVO_AUTH_SECRET` or `EVO_AUTH_PROXY_SECRET`. |
| [Register a GitHub OAuth app](docs/github-oauth-app.md) | Create the app and put its credentials where they belong. |
| [Providers](docs/providers.md) | Write a sign-in provider of your own, and how each provider's credentials are named. |
| [The shared sign-in server](docs/hub.md) | Run one deployment that your other apps sign in through, point an app at it, and move existing users over. |
| [The standalone server](docs/server.md) | Run Evo Auth without Convex, on one Node process and one SQLite file: install, options, a proxy in front, webhooks, backup and a systemd service. |
| [Troubleshooting](docs/troubleshooting.md) | Symptoms, causes and fixes, and the console lines that are normal. |
| [Configuration reference](docs/reference/configuration.md) and [error reference](docs/reference/errors.md) | Every setting, variable and error code, generated from the code. |
| [Upgrading](docs/upgrading.md) and [Supported versions](docs/supported-versions.md) | How versions change, and what the project has been tested on. |

## Working on this repository

EVO_AUTH is a pnpm workspace in strict TypeScript, built with `tsc -b` to ESM. The six packages are listed above; reference applications live under `examples/`. Core has no runtime dependency; the adapters take it as a peer dependency (`0.1.x`).

```
pnpm install
pnpm build           # tsc -b, then copies packages/react/src/styles.css into dist
pnpm lint
pnpm test:core test/tokens --bail 1   # one package's unit tests, narrowed to a folder
pnpm check:packed    # builds from clean, packs each package, unpacks the tarball and checks its package.json
pnpm check:docs      # the generated reference pages match the code
pnpm check:snippets  # every documented mount snippet type-checks
```

`check:packed` also runs the check on the fixture packages in `scripts/fixtures/packed`; each broken one must fail. Run one by name to see its message: `pnpm run check:packed script-prepare`. It starts pnpm without a shell and only runs under pnpm, so do not run `scripts/check-packed-manifest.mjs` with a bare `node` for a full check. Release tarballs come from `pnpm pack` in each package directory. Run the tests that cover your change, by package and folder (`pnpm test:core`, `test:convex`, `test:react`, `test:server`, `test:nextjs`); browser cases run one spec file at a time, as in `pnpm exec playwright test <spec file> --project=acceptance-chromium`. Browser tests need Playwright's browsers once: `pnpm exec playwright install chromium firefox webkit`. Keep real secrets in `.env` or `.env.local`; both are ignored and never committed.

The planning records are in `PRD/`; start with `PRD/README.md`.

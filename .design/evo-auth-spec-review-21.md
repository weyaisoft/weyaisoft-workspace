# Evo Auth spec: review 21 (2026-11-16)

The spec author's design for gap 7 of stage 2 of `.design/competitor-gap-list.md`: published packages on npm, versioned releases, a public docs site and a five-minute quickstart. All 23 competitors have it; today there are tarballs only (DEC-0007) and guides in the repository. The lead asked for it in two parts, because publishing is the owner's decision each time: Part A is everything an agent can build and prove without publishing anything or creating an account; Part B is the owner's acts. Nothing in Part A depends on Part B: a local registry in a VM stands in for npm, and the docs site is built and viewed only in the VM. React Router's design becomes review 22. Nothing is built yet; it is put to a design attack before any build.

**What the author checked on main `37b8da82`:** the four `package.json` files; `release.mjs`, `check-packed-manifest.mjs`, `check-public-files.mjs`, `check-versions.mjs`, `check-dependencies.mjs`, `check-docs-drift.mjs` and `check-snippets.mjs`; `CHANGELOG.md`, `docs/upgrading.md`, `docs/supported-versions.md`, `cli/init.ts` with `templates.ts`, and `docs/command-line.md`; the examples' dev mailbox, `pnpm-workspace.yaml` and DEC-0007. Online: npm's current publishing rules, and the state of VitePress, Starlight and Pagefind.

**Gaps the author found:**

- No package folder has a README or LICENSE, and `files` is `["dist"]`. So the tarballs carry neither, and the npm page would be blank. Core ships brand marks (Google's and Apple's) without `TRADEMARKS.md`.
- There's no check on the exported names or the wire surface: cookies, routes, error codes and setting defaults.
- `--install-proof` installs into `temp/` inside the repo. Node looks up parent folders for `node_modules`, so a missing peer dependency could be found in the repo root and hidden.
- `init`'s skeleton turns on `github()`. A first sign-in therefore needs a GitHub OAuth app, and the dev mailbox exists only in the example.
- The supported-versions table is empty: no full-suite run is recorded.
- `CHANGELOG.md`'s `[Unreleased]` holds upgrade notes for states nobody outside the project has ever run.

## Part A: built and proven without publishing

### A1. The packages, ready to publish

**Names:** `@evo-auth/core`, `@evo-auth/convex`, `@evo-auth/react`, `@evo-auth/server`, plus `@evo-auth/nextjs` from review 19. Whether the scope is free is checked at B0. If it isn't, renaming is one mechanical slice (the names in the manifests, imports, docs and snippets) before any publish.

**Each tarball carries:**

- `dist`;
- `package.json`;
- `README.md` (new, one per package): what the package is, the install line, a minimal example (one mount snippet, checked by `check:snippets`), and links to the docs site and the changelog;
- `LICENSE`: the build copies the root file into each package folder, and the copy is git-ignored;
- core only: `TRADEMARKS.md`, because core contains the provider marks.

**Fields added:** `description`, `keywords`, `publishConfig: { access: "public" }`, and `sideEffects` (`["*.css"]` for react, `false` for the others).

- `homepage` is written by the release script only when a docs URL is configured (B4). Until then it's absent.
- `repository` is left out while the repository is private, because a link to it would answer 404 to the public.

**The exports map is a promise.** A new `check:api` writes and compares a snapshot of each entry point's exported names and kinds (value, type, class). It reads them from the built `.d.ts` files with the installed TypeScript compiler, and the snapshot lives at `scripts/fixtures/api/released.json`. It's the twin of `check:schema`: a removed name, or one whose kind changed, is a breaking change (A2). The state-change walk extends the same check to the wire surface.

**Peer ranges:** as today, kept by `check-dependencies`. Adapters peer `@evo-auth/core` at `0.MINOR.x`; react peers `react ^19` and optionally `convex`; nextjs peers `next ^16.4`.

**`check:packed` gains:** each tarball must hold README, LICENSE (and `TRADEMARKS.md` for core). Its README links must be absolute URLs or none. Its `package.json` must have no `repository` while the configured flag says the repo is private.

**Where the build came from.** npm's provenance attestations come only from trusted publishing on GitHub Actions, GitLab CI or CircleCI, and attestations are only made for a public package from a public repository, which this isn't; the repository also has no CI (`AGENTS.md`). So:

- The release notes record the commit, the Node and pnpm versions, and each tarball's SHA-256 (as today).
- The release run in a clean VM rebuilds from that commit and compares. Identical SHA-256 is the goal. If `pnpm pack` stamps something that varies, the check falls back to identical unpacked contents, and the notes say which held.

**The install proof moves outside the repository:**

1. In the VM, a local registry (Verdaccio, a task download in the VM only) receives the packed tarballs.
2. A fresh project made by the framework's own create command installs `@evo-auth/*@<version>` by name from that registry, exactly as from npm.
3. That project follows the quickstart and signs in in a browser.

This replaces `--install-proof`'s in-repo scratch project as the release gate. The old flag stays for a quick local look.

Confidence: 70%. What holds it down: whether `pnpm pack` output is byte-reproducible; Verdaccio's behaviour with scoped packages on Node 26, until it has been tried.

### A2. Versioned releases

- **Versioning rule (0.x):** every package moves in lockstep to one shared version, as `check:versions`' shared-version reading assumes, and as Better Auth ships its packages. Before 1.0:
  - anything breaking bumps the minor (0.1 → 0.2);
  - everything else is a patch.
- **What counts as breaking**, each found by a check rather than by memory:
  - a Convex component table change that `check:schema` fails on;
  - a SQLite schema version that a running earlier release can't read. Any version bump counts: the earlier release refuses the file. It's breaking for rollback, not for upgrade;
  - a removed or re-kinded export (`check:api`);
  - a cookie whose name, prefix, Path or SameSite changed;
  - a route removed or moved;
  - an error code removed or with a changed status;
  - a setting removed, or its default changed (from the generated `docs/reference/configuration.md`);
  - a localization key removed or renamed;
  - an access-token claim removed.

  Changing a default string's wording isn't breaking. It goes under "Changed".
- **The changelog:** one hand-written `CHANGELOG.md` in Keep a Changelog form, as today. Lockstep versions make one file correct; Better Auth's per-package generated files suit packages that version separately. The release rule gains one set: every break `check:api` finds must be listed under `### Breaking changes` with `Upgrade:` steps, exactly as `check:schema`'s are now.
- **The first public release:**
  - the `[Unreleased]` upgrade notes describing never-released states are removed;
  - the entry is "Added" only;
  - the schema and api snapshots are taken from that commit.
- **The release script's dry run** (it stops before any tag or upload), in order:
  1. the cookie-probe gate (exists);
  2. a clean build and `check:packed` (exists, extended);
  3. `check:schema` and `check:api` against the previous release's snapshots, with the CHANGELOG rule;
  4. a refusal unless `docs/tested-versions.json` holds a full-suite run for this commit, so `supported-versions.md` is never empty at a release;
  5. version agreement across packages, and no `workspace:` left in any packed manifest;
  6. pack, notes and SHA-256 (exists);
  7. it moves `[Unreleased]` to `[x.y.z] - date`, and writes the new snapshots and notes into `temp/release/<version>/` for the release commit.
- **The VM leg** runs A1's reproducible-build comparison, the registry install with sign-in, A3's docs build and A4's timed quickstart. Its record goes beside the notes.
- **New `--verify-published <version>`:** a read-only fetch of the published tarballs from the registry, compared against the notes. It's proven against the VM registry, and used at B2.
- **`--tag-and-upload` is retired.** Publishing is B2's commands, and the tag is B3.
- **`docs/upgrading.md` keeps its promises,** and gains the list of what counts as breaking above, and the rule that every release's entry says whether rolling back is possible: a SQLite version bump means restoring the `.bak` copy; a Convex optional field means changing rows first.
- **`docs/supported-versions.md`:** unchanged, now filled by the step 4 gate.

Confidence: 75%. What holds it down: reading cookie, route and error snapshots out of the code needs one source table each. Error codes and settings already have generated docs; cookies and routes may need a small table added in core.

### A3. A docs site from `docs/`

**Generator: VitePress 1.6.4, pinned exactly, in a new private workspace package `site/`** with `srcDir: "../docs"`.

Why VitePress:

- it turns the relative `.md` links the guides already use into site links natively, so `docs/` stays the one source and reads the same on GitHub;
- its local search builds a client-side index, so no hosted search service is needed;
- it fails the build on a dead page link;
- the output is plain static files.

Vite, Vitest and Hono document themselves with it.

Rejected:

- **Starlight 0.42:** relative `.md` links need a plugin, and it's still pre-1.0, with frequent breaking releases.
- **Fumadocs:** a Next.js app to host, too much for a static site.
- **A home-made generator:** it would mean owning a Markdown pipeline and its highlighting.

The risk: VitePress's stable line hasn't moved since 1.6.4 (August 2025). It's a dev-only tool pinned exactly, so that's acceptable. Leaving it means moving the config, not the content.

**Anchors:** `markdown.anchor.slugify` is set to GitHub's rule. VitePress's default prefixes headings that start with a digit, which would break links like `server.md#8-upgrading`.

**Structure:** the sidebar is grouped into:

- Start: Quickstart, Supported versions;
- Guides by stack: TanStack Start, Convex, server, Next.js;
- Features: providers, email and password, passkeys, second factor, organisations, hub;
- Operating: rotating secrets, upgrading, troubleshooting, security model;
- Reference: configuration, errors, command line, server API;
- Changelog: rendered from `CHANGELOG.md` through a one-line include page.

`docs/spikes/` is left out of the sidebar and the search.

**One version:** the site documents the latest release, and the footer names that version. A build from `main` between releases carries a banner reading "Unreleased: documents main". Better Auth and Clerk document one version too.

**Kept true by:**

- `check:docs` and `check:snippets`, unchanged;
- VitePress's dead-link failure;
- a new `check:links`, which checks every `#anchor` against the target page's headings with the same slug rule.

**Looked at in a VM:** `pnpm --filter site build`, then `vitepress preview` inside the VM. Headless screenshots in light and dark of a guide page, the search open, a reference table and a code block. Nothing opens on the owner's PC.

**The look: new, so a mockup needs the owner's approval first.** The product has an approved look for its components, not for a documentation site's layout (sidebar, search, page chrome). The site uses the product's own tokens (colours, type, radius from `@evo-auth/react`'s stylesheet) on VitePress's default layout. The first slice's screenshots go into `PRD/mockups/docs-site.html` as finished screens for approval. The content slices don't wait on it; only B4 does.

Confidence: 75%. What holds it down: VitePress 1.6.4 on Node 26 and pnpm 10 is unconfirmed; the slug override has to match GitHub's rule on the real headings.

### A4. A five-minute quickstart

**One page per stack:** `docs/quickstart/tanstack-server.md`, `docs/quickstart/tanstack-convex.md`, and `docs/quickstart/nextjs-server.md` once review 19 step 1 is merged.

**The path signs in with email and password, not GitHub.** A provider needs an OAuth app, which no five-minute path can include. Clerk's and Better Auth's quickstarts also start without a third-party app.

Each page:

1. **Create** the app with the framework's create command, at the version the page names.
2. **Install:**
   ```
   pnpm add @evo-auth/core@<v> @evo-auth/react@<v> @evo-auth/server@<v>
   ```
   (the Convex page installs `@evo-auth/convex` in place of the server package).
3. **Initialise:**
   ```
   pnpm exec evo-auth init --stack <stack>
   ```
4. **Paste** one change to an existing file: the root's `AuthProvider`.
5. **Start:** two commands, the auth side and the app.
6. **Sign up** in the browser. The code arrives in the terminal of the auth side.

**What `init` has to do that it doesn't today:**

- **`--stack tanstack-server|tanstack-convex|nextjs-server`:**
  - writes the stack's new files when they don't exist (the auth route or mount, the middleware or proxy file, the server options file for the server stacks), and refuses an existing file as it already does;
  - never edits an existing file: it prints the one edit to make, with the file name;
  - the skeleton config turns on `emailAuth.password` and `email.sender: devConsoleSender()`, with no provider.
- **A new export in core, `devConsoleSender()`:** it writes each message's code or link to the auth side's log. `validateConfig` refuses it unless `cookies.devMode` is on, so it can never reach production. On Convex the message shows in the `npx convex dev` terminal.
- **The install line** becomes the registry form for the package manager it was run under, read from `npm_config_user_agent`. `--from` keeps the tarball and URL forms.
- **`npx @evo-auth/core init` works before anything is installed,** because core has exactly one bin.

**How five minutes is measured:**

- A sub-agent given only the page's text (no repo, no other docs) follows it in a clean VM with Node and pnpm already installed, as the page's stated prerequisites, using the VM registry.
- Three runs per stack. Each records:
  - the commands' wall time, from the first command to a screenshot of the signed-in page;
  - the number of steps;
  - every place the agent had to guess.
- The target is all of:
  - median command time of 3 minutes or less, downloads included;
  - 8 steps or fewer;
  - each file edit a single paste;
  - no guesses.
- Agent thinking time isn't counted: it measures the agent, not the page. The 3-minute budget leaves a person two minutes to read and paste.

Confidence: 65%. What holds it down: the frameworks' create commands change their generated files between versions; the timing threshold is the author's estimate of what fits in five minutes.

### A5. What a first-time developer meets that a competitor's doesn't

In this gap, because each blocks the first hour:

- **Installing from tarballs** in place of `npm install`: A1 and B2.
- **A blank npm page and no licence in the package:** A1.
- **No site and no search:** A3.
- **A first sign-in needing a GitHub OAuth app:** A4's email-and-password path.
- **An empty supported-versions table:** A2's step 4 gate.
- **No single "what changed" view:** the changelog on the site.

Not in this gap: error messages linking to the docs site, a `create-evo-auth` template, and framework guides beyond the three stacks. Each is logged as its own item, because the first hour works without them.

Confidence: 80%.

## Part B: the owner's acts, done in one sitting

The agent prepares each act and checks it afterwards. Only the owner performs it.

**B0. Is the scope free?** A read-only lookup, by the owner or by the agent with his yes, since it sends the name to npm:

```
npm view @evo-auth/core
```

A 404 means the name is free. Also check whether npmjs.com/org/evo-auth exists. If it's taken, he picks a name, and the agent's rename slice runs before B2.

**B1. npm account and organisation.**

- **What he needs:** an npm account with two-factor turned on for sign-in and writes, using an authenticator app, and the free organisation `evo-auth` for public packages. That's a new sign-up, so it's his call.
- **What the agent prepares:** nothing. No token is made: publishing is interactive with two-factor. That's the path npm keeps open while it removes token publishing that skips two-factor (target January 2027).

**B2. Publish one release.**

- **Prepared by the agent:** `temp/release/<v>/` holding the five tarballs, `release-notes.md` and the VM record, all from the dry run on the release commit.
- **His commands**, from that folder, in this order:
  ```
  npm login
  npm publish evo-auth-core-<v>.tgz --access public
  npm publish evo-auth-convex-<v>.tgz --access public
  npm publish evo-auth-react-<v>.tgz --access public
  npm publish evo-auth-server-<v>.tgz --access public
  npm publish evo-auth-nextjs-<v>.tgz --access public
  ```
  npm asks for the two-factor code at each publish. Core goes first because the others peer on it.
- **Checked by:** `pnpm run release --verify-published <v>`. The registry's tarballs must match the notes' SHA-256 values.

**B3. After the first publish, and at every release:**

- **Lock publishing to two-factor and no tokens, once per package:**
  ```
  npm access set mfa=publish @evo-auth/<name>
  ```
- **Tag the release commit and push the tag to the backup remote:**
  ```
  git tag v<v> <commit>
  git push origin v<v>
  ```
- **Checked by:** `npm access get status @evo-auth/<name>` and `git ls-remote --tags origin`.

**B4. Docs site host and domain.**

- **What he needs:** a static host and, if he wants one, a domain. Both are his choice and possibly a sign-up or a purchase.
- **What the agent prepares:** `site/dist` (plain files) and, once he names the host, that host's exact upload command, written out before he runs it. It also sets the docs URL that turns on the `homepage` field.
- **Checked by:** `check:links` run against the live URL (read-only), plus screenshots in the VM.

No act needs another one beyond this order: B0 and B1, then B2 and B3, then B4 whenever he wants, since the quickstart pages' install lines only work once B2 has happened.

## Build steps

1. **Docs site.**
   - **Scope:** `site/` (VitePress, config, theme tokens), the `pnpm-workspace.yaml` line, `check:links`, the VM screenshots and the `PRD/mockups/docs-site.html` mockup.
   - **Review:** normal.
   - **Beside other work:** runs beside username steps 2 and 3, review 20 and Next.js step 1. It edits no file of theirs: the site reads `docs/` but doesn't change it.
2. **Release gates.**
   - **Scope:** `check:api` and its snapshot, the CHANGELOG rule extended, `release.mjs` (full-suite gate, VM leg, `--verify-published`, retiring `--tag-and-upload`), and the package list read from the workspace rather than written out four times.
   - **Review:** security, because it decides what goes out.
   - **Ordering:** after Next.js step 1 merges, since both change `check-packed-manifest.mjs`, `check-dependencies.mjs` and `release.mjs`.
3. **Package readiness and `init`.**
   - **Scope:** the per-package READMEs, LICENSE and TRADEMARKS copying, the manifest fields, the `check:packed` extensions, `init --stack`, the registry install line and `devConsoleSender()`.
   - **Review:** security, for the sender's devMode refusal.
   - **Ordering:** after review 20 merges (both touch `cli/templates.ts`) and after step 2 (both touch `check-packed-manifest.mjs`).
4. **Quickstart pages and the timed runs.**
   - **Scope:** `docs/quickstart/*.md`, the VM registry harness, and three timed runs per stack.
   - **Review:** normal.
   - **Ordering:** after steps 1 and 3. The Next.js page waits for review 19 step 1.
5. **First release dry run.**
   - **Scope:** the `CHANGELOG.md` cleanup, first snapshots, the full dry run with its VM leg, and the B list handed to the owner.
   - **Review:** normal.

**Checks for each step, scoped:** each new check's fixtures (in the style of `check:schema` and `check:packed`), `check:snippets` on the new READMEs and pages, and the VM legs named above. No step publishes, tags or uploads.

## State-change walk: what a release changes for someone already running

| What | What a release can change | How it's found | What the developer is told |
|---|---|---|---|
| SQLite file | Schema version moves; migrated on `migrate` or the first `start`, after a `.bak` copy | A migration test from each earlier released version's file to the current one; the release keeps a fixture file per released version | Rollback means restoring `.bak` |
| Convex component | Tables change | `check:schema` against the previous release's snapshot. A non-backward-compatible change needs its migration and listed steps, or the release refuses. Convex itself refuses to deploy a schema existing rows break, so a missed case fails safe | Upgrade notes per release |
| Cookies | A rename or attribute change signs everyone out, or breaks the handshake | Wire snapshot | Listed as breaking |
| Settings | A changed default changes behaviour silently | Generated reference compared with the released copy | Listed as breaking |
| Mixed versions | An app and the auth side on different versions | Peer ranges keep adapters on core's minor. `upgrading.md`'s promise stands: the auth side may be upgraded before the apps that read its tokens and public config | As today |

**Before letting a version out,** the release checks: A2's dry-run steps 1 to 7, the VM leg (reproduced build, registry install with sign-in, docs build with no dead links or anchors, timed quickstart), and that the version isn't already in a released snapshot.

Confidence: 75%.

## What stays out

- **npm provenance and trusted publishing:** they need CI on a public repository; this repository is private and has no CI. A reproduced build plus the noted SHA-256 values stand in for it.
- **A token or automation publishing:** publishing is the owner's act each time.
- **Versioned docs:** one version until 1.0.
- **A hosted search service:** search is built in.
- **Per-package independent versions and Changesets:** lockstep is simpler and matches peers on core's minor.
- **A `create-evo-auth` package:** a sixth package to publish and keep up with three frameworks' templates; `init --stack` covers the same ground.
- **A GitHub OAuth app in the quickstart.**
- **Hosting and domain choices:** the owner's.

**Overall confidence: 72%.** What holds it down: build reproducibility, VitePress on Node 26, the frameworks' create commands drifting, and the cookie and route source tables in core.

## Drawn from

- **Better Auth:** read by the author this session (changesets, per-package changelogs, a bot crediting releases).
- **npm's publishing changes:** read by the author this session.
- **From the author's memory, not re-read this session:** Clerk's per-framework quickstarts; Convex Auth's `npx @convex-dev/auth` wiring; VitePress as the docs tool of Vite, Vitest and Hono.

Sources the author gave:

- [npm roadmap discussion](https://github.com/orgs/community/discussions/208130)
- [Trusted publishing vs granular tokens](https://pocketlantern.dev/briefs/npm-trusted-publishing-vs-granular-tokens-after-classic-token-revocation)
- [Publishing without long-lived tokens](https://hidekazu-konishi.com/entry/publishing_npm_and_pypi_packages_without_long_lived_tokens.html)
- [VitePress on npm](https://www.npmjs.com/package/vitepress?activeTab=versions)
- [Starlight releases](https://github.com/withastro/starlight/releases)
- [Pagefind releases](https://github.com/pagefind/pagefind/releases)
- [Better Auth repository](https://github.com/better-auth/better-auth)
- [Better Auth core changelog](https://github.com/better-auth/better-auth/blob/c50200bfc716cf43f5c29a2dd5766f6485c46aa1/packages/core/CHANGELOG.md)

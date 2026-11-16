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

## Rulings on the design attack, before any build (2026-11-16)

A reviewer attacked the design on paper against main `39c9484e` and the tools' own pages: as someone who wants to hurt the project through a release, as the owner doing Part B once from the page, as a developer following the quickstart cold, and as the builder. It raised 19 findings (Q1 to Q19): three that can hurt users or can't be undone, six that break a step a person follows, five wrong facts and five gaps. The lead checked Q1, Q5, Q8, Q10, Q11, Q12 and Q13 against the code and added three questions (A, B, C). The author checked Q3, Q4, Q7 and Q9 against main `05d57fb0`, npm's `npm stage` page and Convex's local-deployment pages before ruling. **Where this section and the sections above disagree, this section wins: it is what the builder builds and what the owner's page says.**

### The rulings

**Q1. Hole: the guides' bare `npx evo-auth …` lines.** Six lines in the guides (`docs/convex.md:247`, `:250`, `:251`; `docs/github-oauth-app.md:27`; `docs/rotating-secrets.md:34`; `docs/command-line.md:199`) tell people to run `npx evo-auth …` or `npx evo-auth-server`. Run from a folder where the package isn't installed, npx looks up `evo-auth` as an unscoped package on npm and runs whoever owns that name, with the developer's env file and Convex access. Ruled as proposed:

- Every page uses `pnpm exec evo-auth …` or `npx @evo-auth/core …`, and never a bare command name.
- `check:docs` refuses `npx evo-auth` and `npx evo-auth-server`.
- The fix goes in step 3b, because two of the six affected pages are rewritten by review 20.
- The owner's list asks whether the unscoped `evo-auth` and `evo-auth-server` names are taken; holding them is his call.

**Q2. Hole and privacy: the VM registry's default uplink.** Verdaccio's default config proxies scoped packages to npm, so the harness would send the project's names to npmjs.org without the owner's yes, and a miss could serve someone else's package into the proof. Ruled as proposed: the harness config puts `'@evo-auth/*': { access: $all, publish: $anonymous }` with no proxy above the default `'@*/*'` rule, and the VM record must show Verdaccio's log with no uplink request for `@evo-auth/*`.

**Q3. Irreversible: five publishes in a row with no way back.** A version that goes out can never be reused, and lockstep then forces a new version for every package. Ruled as proposed, with three additions. npm's own page says staged publishing "will allow you to create a new package if it does not exist", so it works for a first release; the page doesn't say `npm stage publish` takes a tarball path.

- If it refuses the tarball path, the package is staged from the tarball's unpacked `package/` folder, and the comparison is by unpacked contents. The notes say which way was used.
- If npm refuses the same version after a reject, every package moves to the next patch version.
- If core has been approved and another package can't be, core's lone version gets `npm deprecate` pointing at the next version, and the rest are rejected.

The replaced B2 below has the commands.

**Q4. Security: `devConsoleSender()` on a cloud deployment.** `cookies.devMode` is not enough: a cloud deployment made by `npx convex dev` runs the same config with devMode on, and codes and sign-in links would sit in its logs (`examples/tanstack-convex/convex/devMailbox.ts:8-13` says why the dev mailbox has the same rule). Ruled as proposed: the sender uses the mailbox's rule at send time. The auth side must be local: a loopback listen host on the server, or a loopback `CONVEX_CLOUD_URL` on Convex. Anywhere else it refuses and logs `email.send_failed`. The sender contract (`config/definition.ts:606`) names it as the one sender that may log a code.

**Q5. Break: the tag.** `origin` is the private shared monorepo, not a backup remote, and a plain `git push` of a tag would upload this checkout's history under a tag name every project there shares. Ruled as proposed: the tag is `evo-auth/v<v>`, made locally and recorded in the notes. Pushing it is a new `workspace_sync.py tag` command, run only with the owner's yes.

**Q6. Break: B3's check proved nothing.** `npm access get status` reports public or private, not the two-factor setting. Ruled as proposed; the replaced B3 below has it.

**Q7. Break: no release commit could pass step 4.** Recording a full-suite run makes a new commit, and step 7 makes another. Ruled as proposed, with one extra rule: the release refuses if any file outside the release records differs between run T and the release commit. The replaced A2 below has it.

**Q8 and A. The quickstart as written reached no signed-in page; ruled as a full path per stack.**

- `init --stack` makes the signing keys.
- It places every secret where the process that reads it will find it, by having the files it generates call `process.loadEnvFile` on the env file. So `package.json` is never edited. If a first check shows that doesn't reach the TanStack dev server, `init` adds a new script and never rewrites an existing one.
- It writes sign-in and sign-up routes.
- On Convex, the page uses a local deployment without an account (`npx convex dev --once` provisions one), and `init` sets the deployment's variables itself.
- The root file's three edits are counted as three pastes.
- Git is stated as a prerequisite.
- Step 3 splits into 3a (package readiness, normal review) and 3b (`init --stack`, security review).

The replaced A4 below has each stack's steps.

**Q9. Break: the docs site's build on VitePress 1.6.4.** Ruled as proposed:

- The two README links (`docs/convex.md:8`, `docs/hub.md:12`) are rewritten to the site's own pages.
- The changelog page is written by copying `CHANGELOG.md` with its links rewritten, not by an include.
- `docs/spikes/` is excluded from the build (`srcExclude`): they're internal measurement notes. `docs/second-factor.md:198` keeps the sentence and drops the link.

**Q10. `check:api` extends the check that exists.** As proposed; the replaced A1 below has it.

**Q11, Q12, Q13, Q19. Wrong facts, corrected** in the replaced text below: `docs/tested-versions.json` holds 20 recorded runs and the table is empty only because no rows were ever written; the one-shared-version rule is `release.mjs:89-98`; core's tarball already carries `dist/TRADEMARKS.md`, and `description` and `sideEffects` already exist; provenance also works with `--provenance` on GitHub Actions or GitLab CI.

**Q14. Settled by order.** The host and address are chosen before publishing, so 0.1.0's READMEs and `homepage` carry real links. The site's files are uploaded right after publishing, so it never shows install lines that answer 404.

**Q15. The `site/` package's dependency.** As proposed: step 1 amends REQ-0048 to approve `vitepress` and adds `site/` to `check:deps`. The docs site is built beside Next.js step 1; whichever of the two merges second regenerates `pnpm-lock.yaml` and runs the full suite.

**Q16. The timing measure.** As proposed; the replaced A4 below has it.

**Q17. The scope lookup.** As proposed: a 404 from `npm view` proves nothing, so the owner looks at both the organisation's and the user's page, and creating the organisation is the deciding test.

**Q18. Every listed surface gets a snapshot except one:**

| Surface | Snapshot taken from |
|---|---|
| CSS custom properties and class names | `styles.css`, by pattern |
| Admin strings | Joined to the localization keys |
| Email template keys | `EMAIL_MESSAGE_TYPES` |
| Required variables | `ENV_VARIABLES` |
| Webhook event names | Their list. The payload types are exported, so the declaration-text comparison (Q10) covers the fields |
| The `o` claim | Joins a claims list kept apart from `CLAIM_NAMES`, which is the signer's order |
| Storage contract operations | Covered by the declaration-text comparison of `./storage` and `./testing` |

CLI flags are checked only if the CLI parses them from a table. If it doesn't, `upgrading.md` names them as unchecked.

### The owner's list, in order, with what each act sends outside (replaces Part B's order)

| Step | Act | What it sends outside |
|---|---|---|
| 1 | Look at npmjs.com/org/evo-auth, npmjs.com/~evo-auth, npmjs.com/package/evo-auth and npmjs.com/package/evo-auth-server in a browser | The names, to npm (page visits) |
| 2 | Create the npm account with two-factor for sign-in and writes, then the organisation `evo-auth`. If the organisation can't be created, stop: the agent runs the rename slice, and he starts again at 1 | His email and the organisation name, to npm (a sign-up) |
| 3 | Optional, his call: hold the unscoped `evo-auth` and `evo-auth-server` names | A placeholder package for each, to npm |
| 4 | Choose the docs host and address, and set them up. The agent then writes the docs address into the release settings and reruns the dry run, so the READMEs and `homepage` carry links | The site's name and domain, to the host (a sign-up, and a purchase for a domain) |
| 5 | Stage every package (the replaced B2 below); the agent compares each staged download with the notes; he approves core first, then the rest | The tarballs, to npm. Not public until approved |
| 6 | The agent runs `--verify-published`, which reads https://registry.npmjs.org | Package names, to npm (a read) |
| 7 | `npm access set mfa=publish` on one package, checked on its Settings, Publishing access page; then the rest | Settings, to npm |
| 8 | Upload the site; the agent runs `check:links` against the live address | The site files, to the host |
| 9 | The local tag `evo-auth/v<v>`. Optional, with his yes: `workspace_sync.py tag` | Nothing, unless he says yes to the monorepo tag (the private GitHub repository) |

### The build steps (replaces "Build steps")

| Step | Review | When it starts |
|---|---|---|
| 1. Docs site | Normal; full suite at merge (lockfile) | In a build lane beside the other lanes' work. Its screenshots go to the owner as the mockup for the look. Its only edits to `docs/` are three one-line link fixes (`convex.md:8`, `hub.md:12`, `second-factor.md:198`) |
| 2. Release gates | Security | After Next.js step 1 merges (shared `check-packed-manifest.mjs`, `check-dependencies.mjs`, `release.mjs`) |
| 3a. Package readiness | Normal | After step 2 |
| 3b. `init --stack`, the sender and Q1's doc fixes | Security | After review 20 merges (shared `cli/templates.ts`, `rotating-secrets.md` and `command-line.md`) |
| 4. Quickstart pages and timed runs | Normal | After steps 1 and 3b. The Next.js page also waits for review 19 step 1 |
| 5. First release dry run | Normal | Last |

### The corrected text

**A1 (replaces the fields, TRADEMARKS, the provenance paragraph and the exports paragraph).**

- **Manifests:** `description` and `sideEffects` already exist in all four. A1 adds only `keywords` and `publishConfig: { access: "public" }`.
- **TRADEMARKS:** core's tarball already carries `dist/TRADEMARKS.md` (`copy-assets.mjs:10`). `check:packed` checks that it's there.
- **READMEs** carry absolute links to the docs site and the changelog page, taken from the docs address the release settings hold (the owner's list, step 4). The release refuses to pack a README with a link it can't resolve.
- **Provenance:** npm's provenance attestations need a build on a supported CI provider. GitHub Actions and GitLab CI make them, with or without trusted publishing. Attestations are only made for a public package from a public repository. This repository is private and has no CI, so the reproduced build and the noted SHA-256 values stand in for it.
- **`check:api`** extends `tests/acceptance/exports/check-exports.mjs` (Node built-ins, the built `.d.ts` files, 13 fixtures):
  - it adds each export's kind and its full declaration text, against a release snapshot;
  - every changed declaration must be named in the `CHANGELOG.md` entry, either under `### Breaking changes` with `Upgrade:` steps, or under `### Changed` marked "not breaking";
  - `upgrading.md` says what the check can't see: behaviour behind an unchanged declaration.
- **Wire and surface snapshots, beside `check:api`:** cookies, routes, error codes, setting names and defaults (from the generated reference), localization and admin string keys, CSS custom properties and class names, email template keys, `ENV_VARIABLES` with required flags, webhook event names, and the claims list including `o`. CLI flags are included only where the CLI parses them from a table; otherwise `upgrading.md` names them as unchecked.
- **The VM registry** (Verdaccio) is set up with `'@evo-auth/*': { access: $all, publish: $anonymous }` and no proxy, above the default `'@*/*'` rule. The VM record includes Verdaccio's log, showing no uplink request for the scope.

**A2 (replaces the version rule's reference and steps 4 and 7).**

- **Shared version:** the one-shared-version rule is `release.mjs:89-98` (`sharedVersion()`).
- **Step 4:** `docs/tested-versions.json` holds 20 recorded runs, and the supported-versions table is empty only because no rows were ever added. Step 4 accepts a recorded full-suite run on commit T when the diff from T to the release commit touches only the release records: `tested-versions.json`, `supported-versions.md`, `CHANGELOG.md` and the snapshots. It refuses if any other file differs. The release script writes the table's rows from the run it accepted. `run-gate.mjs` records a run only from a clean tree.
- **Step 7** writes `CHANGELOG.md` and the snapshots into the release commit. The notes name the build commit (what was packed) and the tagged commit separately.

**A3 (replaces the changelog page and adds the exclusions).**

- **The changelog page** is generated by copying `CHANGELOG.md` into the site with its links rewritten to site paths, never by an include.
- **Exclusions:** `docs/spikes/` is excluded (`srcExclude`), and `second-factor.md:198` keeps its sentence without the link. The two README links (`convex.md:8`, `hub.md:12`) point at the site's quickstart and TanStack pages.
- **Dependencies:** `site/` is added to `check:deps`' list, and REQ-0048 is amended to approve `vitepress`.

**A4 (replaces the path and the measure).**

**Prerequisites stated on every page:** Node (26.3 or newer for the server stack), pnpm, and git. `init` refuses without git, or when the env file isn't git-ignored.

**`init --stack <stack>`:**

- writes only files that don't exist, and refuses any that do;
- makes the signing keys;
- writes every secret to `.env.local`;
- has each process load it with `process.loadEnvFile` in the files `init` generates;
- never edits `package.json`. If a first check shows `loadEnvFile` doesn't reach the TanStack dev server, `init` adds a new script and never rewrites an existing one.

**TanStack Start on the server:**

1. `pnpm create @tanstack/start@<pinned> my-app` with its no-questions flags, then `cd my-app`, then `git init` if the create command didn't.
2. `pnpm add @evo-auth/core@<v> @evo-auth/react@<v> @evo-auth/server@<v>`
3. `pnpm exec evo-auth init --stack tanstack-server`, which writes:
   - `evo-auth.config.ts`;
   - `.env.local`;
   - `evo-auth.server.mjs` (loads `.env.local`, listens on `127.0.0.1`);
   - `src/routes/auth/$.ts`;
   - `src/lib/evo-auth.server.ts`;
   - `src/components/evo-auth-root.tsx` (`AuthProvider` and the stylesheet);
   - `src/routes/sign-in.tsx` and `src/routes/sign-up.tsx`;
   - the request-middleware file if the app has none, or else it prints that as a paste.
4. to 6. Three pastes into `src/routes/__root.tsx`: one import, the loader, the wrap.
7. `pnpm exec evo-auth-server start`
8. `pnpm dev`
9. Sign up at `/sign-up`; the code shows in step 7's terminal.

**TanStack Start on Convex (local, no account):**

1. Create the app, as above.
2. `pnpm add convex@<pinned> @evo-auth/core@<v> @evo-auth/react@<v> @evo-auth/convex@<v>`
3. `npx convex dev --once`. If asked, choose to develop locally without an account; the page shows that prompt.
4. `pnpm exec evo-auth init --stack tanstack-convex`, which writes:
   - `convex/convex.config.ts`, `convex/auth.config.ts`, `convex/http.ts` and `convex/auth.ts`;
   - the same `src/` files as the server stack, with `ConvexProviderWithEvoAuth` in the root component;
   - and sets the deployment's variables through `npx convex env set` on the local deployment.
5. to 7. Three pastes into `__root.tsx`.
8. `npx convex dev`
9. `pnpm dev`
10. Sign up; the code shows in step 8's terminal.

**Next.js:** its page follows the same shape after review 19 step 1, with `init` writing `lib/auth.ts`, `proxy.ts`, `app/auth/[...path]/route.ts`, the sign-in and sign-up pages and the custom server, and the page counting its layout pastes.

**The measure:**

- Each run uses a pseudo-terminal and logs every prompt it met. A prompt the page names isn't a guess. A guess is any command not on the page.
- The target is all of: median command time of 3 minutes or less, downloads included; the step counts above (9, 10); each paste a single block; no guesses.

**A5 (corrects one line).** The supported-versions table is empty because no rows were ever written, not because no run was recorded; A2's step 4 now writes them.

**B2 (replaces it).**

- **What the owner runs**, from `temp/release/<v>/`, for each package in the order the script prints (generated from the workspace; core first):
  ```
  npm stage publish ./<tarball>.tgz
  npm stage download <stage-id>
  ```
  The agent compares each download with the notes' SHA-256, or by unpacked contents if the package had to be staged from its folder. Then he runs `npm stage approve <stage-id>` for core first, then for the others.
- **If a step fails:**
  - before any approval: `npm stage reject` every staged version, fix the cause, and stage again. If npm refuses the same version, every package moves to the next patch version;
  - after core's approval: retry the others' approval. If one can't be approved, reject the rest, publish the next patch version of every package, and `npm deprecate @evo-auth/core@<v> "incomplete release, use <next>"`.
- **Check:** `--verify-published <v>` reads https://registry.npmjs.org explicitly, never the npm config's registry.

**B3 (replaces it).**

- `npm access set mfa=publish @evo-auth/<name>`, once per package, after its first publish: one package first, checked on its Settings, Publishing access page, which must read "Require two-factor authentication and disallow tokens"; then the rest.
- The tag is local: `git tag evo-auth/v<v> <tagged commit>`. A push only through `workspace_sync.py tag`, with the owner's yes.

**The state-change walk (adds):** the surfaces in Q18, each with its snapshot, and the tag and commit rule from Q7.

**Overall confidence: 70%.** What holds it down:

- `process.loadEnvFile` in TanStack's dev server;
- `npm stage publish` with a tarball path;
- VitePress 1.6.4 with a `srcDir` outside its own package;
- Verdaccio and `pnpm pack`'s reproducibility on Node 26;
- the create commands' no-questions flags.

### Not checked by the reviewer

- Whether the scope or the unscoped `evo-auth` and `evo-auth-server` names are taken: checking sends the names to npm, which is the owner's act (step 1 of his list).
- VitePress 1.6.4 on Node 26 and pnpm 10, with a `srcDir` outside the project root; how it treats the link to `tested-versions.json`.
- Verdaccio on Node 26, and whether it asks npm about packages it already holds.
- `pnpm pack`'s byte-reproducibility on 10.16; whether npm serves the uploaded tarball byte for byte.
- Whether TanStack Start loads `.env.local` in development; whether `npm_config_user_agent` is set under `pnpm exec`; whether the TanStack CLI's `.gitignore` covers `.env.local`.

Sources the author gave for these rulings:

- [npm-stage command reference](https://docs.npmjs.com/cli/v11/commands/npm-stage/)
- [InfoQ: npm staged publishing available](https://www.infoq.com/news/2026/08/npm-stage-available/)
- [Convex local deployments](https://docs.convex.dev/cli/local-deployments)
- [Convex agent mode](https://docs.convex.dev/cli/agent-mode)
- [Convex anonymous development](https://stack.convex.dev/anonymous-development)

## Rulings on the readings of records pass 42 (2026-11-16)

- **R18. As read.** The docs site's look is approved through the owner's check TST-0250, on the built site shown as it is. The mockup name `PRD/mockups/docs-site.html` in this review broke the README's rule that a mockup is named by its requirement, and is withdrawn; no mockup is drawn.
- **R19. As read.** The `workspace_sync.py tag` command is built in step 2 (IMP-0129).
- **R20. As read.** The paths for steps 2 to 5 are derived from the files this review names.
- **R21. As read.** Roles: steps 2 and 3b complex, the rest standard.
- **R22. As read.** TST-0256 also verifies REQ-0240, the build order.
- **C3. As done.** REQ-0048 approves vitepress for `site/` only (Q15); step 1 had merged without that change.
- **Order.** When both are ready, IMP-0129 (release gates) is built before React Router's slice 2 (IMP-0126), because it makes the package lists read from the workspace. A preference, not a dependency.

## Ruling on the tag after the move to plain git (2026-11-16)

Q5 was ruled for a standalone checkout that reached the monorepo through a subtree sync, where a pushed tag would have carried that checkout's own history. On 16 November 2026 the project became the `Evo_Auth/` folder of a normal clone, and `scripts/workspace_sync.py` was removed (pull request 201). So Q5's command can't be built. **This ruling replaces Q5's last two sentences, row 9 of "The owner's list, in order", B3's second bullet and R19. Where it disagrees with any text above, this ruling wins.**

**The name and the commit.**

- The tag is annotated: `evo-auth/v<v>`. Git's own page says annotated tags are for releases. The `evo-auth/` prefix keeps it apart from other projects' tags in the shared namespace.
- It sits on the tagged commit that the notes name (A2 step 7): the release commit itself, not the merge commit on main.
- Merges here are merge commits only, so after the release branch merges the release commit stays on main unchanged. Its `Evo_Auth/` folder is exactly what was released. Other projects' folders at that commit come with it and are harmless.
- The merge commit isn't used. Another lane may have merged into `Evo_Auth/` between the release branch joining main and its own merge.

**What a push sends now.** `git push` sends the named ref and "all necessary data that isn't already on the remote" (git-push). Once the tagged commit is on origin's main, pushing `refs/tags/evo-auth/v<v>` sends one tag object: the name, the commit id, the tagger's name and email, and the message. No commit goes with it. The old reason for the sync command is gone, provided the commit is on origin's main first. The check below holds that.

**Who pushes.** The owner makes the tag and pushes it, as step 9 of his list. It stays optional and his call. No agent makes or pushes the tag. This keeps REQ-0239's rule that the agent prepares and checks each act and only the owner performs it.

**What replaces `workspace_sync.py tag`: `pnpm run release --tag-check`.** It is a read-only mode of `release.mjs`, built in step 2 (IMP-0129) beside the retiring of `--tag-and-upload`:

- It takes the tagged commit and version from the notes in `temp/release/<v>/`, and runs `git fetch origin main` (a read).
- It refuses unless the tagged commit is an ancestor of `origin/main`.
- It refuses if a tag named `evo-auth/v<v>`, locally or on origin, names any other commit.
- Otherwise it prints whichever of the owner's two commands are still to run:
  ```
  git tag -a evo-auth/v<v> <tagged commit> -m "Evo Auth <v>"
  git push origin refs/tags/evo-auth/v<v>
  ```
  Or, once the tag is on origin, it reports that origin's tag resolves to the tagged commit. The agent runs it before and after his act and records the result beside the notes.
- The decision is a pure function over the notes' commit, the ancestry result and the existing tags, tested in `--self-test` the same way `publishRefusal` is today.
- Nothing in `release.mjs` runs `git tag` or `git push`.

**What stands between an agent and an accidental push.**

- No agent makes the tag, so no clone holds an `evo-auth/*` tag until the owner makes one right before he pushes it. Pushing a branch, which is all AGENTS.md has agents push, sends no tag under git's default `push.default=simple` unless `push.followTags` is set, and this clone doesn't set it.
- `--tag-and-upload` and its bare `v<version>` push go in step 2. Until then pitfalls.json's first entry stands: never run it.
- `--tag-check` can't send anything.
- No hook is added. The root `.githooks` are the monorepo's, outside this folder's commits, and a refusing hook would also stop the owner's own push.

**Step 9 of the owner's list now reads:**

| Step | Act | What it sends outside |
|---|---|---|
| 9 | Optional, his call. Once the release commit is on main, the agent runs `--tag-check`. He runs the two commands it prints. The agent runs `--tag-check` again to confirm | One tag object (name, commit id, his name and email, message) to the private monorepo. No commit |

**B3's second bullet now reads:** The tag is `git tag -a evo-auth/v<v> <tagged commit>`, made and pushed by the owner with the commands `--tag-check` prints, only after the tagged commit is on origin's main.

**R19 now reads:** `--tag-check` is built in step 2 (IMP-0129). No sync command is built.

**What the author checked:** Q5, the owner's list, B3 and R19 above; REQ-0239, ARC-0163 and IMP-0129; `publishRefusal` and `tagAndUpload` in `scripts/release.mjs`; the clone (git 2.54.0, only `remote.origin.*` set, no `push.default` or `push.followTags`, no local tag, none on origin, no `pre-push` hook); and git's own pages for push and tag. Not checked by the author: that a tag named exactly `evo-auth` cannot share the repository with `evo-auth/v<v>` (git's ref-naming rule, from memory; no such tag exists).

**Checked by the lead afterwards:** GitHub has no tag rule on the monorepo. The rulesets API answers 403 "Upgrade to GitHub Pro or make this repository public to enable this feature", so no ruleset can exist there, and the repository lists no tags.

**Records:** REQ-0239, ARC-0163, IMP-0129 and TST-0252 go to revision 2 with this ruling. That `--tag-check`'s cases belong to TST-0252 is the lead's reading: the ruling names the self-test and not the test record.

**Confidence:** complexity Low, 85%. What holds it down: A2 step 7 has to write the tagged commit into the notes in a form `--tag-check` can read, and that format is built in the same step, so the builder agrees the two.

## devConsoleSender's local rule, by host (2026-11-16)

The IMP-0131 build (pull request 229, branch `auth/init-stack`, head `00561e5c`) found three gaps in Q4: core cannot see `evo-auth-server`'s listen host, so every send on the server stacks was refused; reading `CONVEX_CLOUD_URL` in core needs `globalThis.process`, which the `[evo-auth/core-globals]` lint rule forbids; and bare `npx evo-auth` lines remained outside the task's paths. The spec's author ruled as follows. Q4's rule (the auth side must be local) stands; this says how each host tells core.

**W1. The host says whether the auth side is local; core reads nothing itself.** Core reads no environment variable and no global and never looks at a request. `packages/core/src/email/dev-console.ts` loses `runtimeEnv()` and its environment-reading `isLocalAuthSide`, whose export leaves `email/index.ts` (it was never a root export). The sender prints only when its second argument holds `localAuthSide === true`; missing or false, it throws before writing anything, so core logs `email.send_failed` with no code and the person's answer does not change. No `process` or `globalThis.process` is left in core.

**W2. One optional field, `localAuthSide?: boolean`, on two contexts:** `EmailJobContext` (for `auth.sendEmailChallenge`) and `AuthHandlerContext` (for `auth.handler`, from which the member and admin invitation routes send, `selfservice/organizations.ts:626` and `admin/index.ts:1026`, through `sendInvitationEmail`). Each entry checks it as it checks `sendEmail`: anything given that is not a boolean is a TypeError naming `context.localAuthSide`; missing counts as false.

**W3. How it reaches the sender.** The job (`email/job.ts`) and the handler (`handler/index.ts`, where it picks `wired.context.sendEmail ?? configSender`) each wrap the chosen sender once per call, `(m, o) => sender(m, { ...o, localAuthSide })`, through a small helper in `email/send.ts`. `EmailSender`'s second argument gains `readonly localAuthSide?: boolean`. `deliverEmail`'s signature and the admin and self-service contexts do not change.

**W4. The standalone server, and so the Next.js server stack, whose auth side is `evo-auth-server start`.** `createServer` keeps a flag, false at first, set once `listen()` has bound its address to whether that host passes the existing `isLoopback`. The email job (`create-server.ts:289`) and every `auth.handler` call pass `localAuthSide` from the flag at the time of the call. An app that mounts `handler` and calls only `start()` never sets the flag, so the sender refuses there: the configured host is not where a mounted handler is served. `createServer`'s options do not change and nothing reads `CONVEX_CLOUD_URL`. `evo-auth-server start` calls `listen()` (`cli/start.ts:82`), so all three stacks get their codes printed.

**W5. Convex.** `packages/convex/src/client/env.ts`, already the one place that package names `process.env`, gains `localAuthSide()`: the hostname of `CONVEX_CLOUD_URL` is `localhost`, `[::1]` or in 127.0.0.0/8; an address that does not parse is false. `createEmailJob`'s handler and `registerRoutes`' HTTP action call it on each run and pass the result in both contexts.

**W6.** A Node server with a loopback `CONVEX_CLOUD_URL` no longer counts as local: core does not read it (W1) and the server never does (W4).

**W7. A self-hosted Convex backend left on its default `CONVEX_CLOUD_URL` but served publicly stands, as the dev mailbox's rule does.** With devMode on, `validateConfig` already requires an http `publicUrl` on a loopback host (`validate.ts:757-762`), so every link, cookie and redirect points at the operator's own machine; Convex's self-hosting guide has the operator set `CONVEX_CLOUD_ORIGIN` to the public URL when a domain routes to the backend, and the `http://127.0.0.1:3210` default applies only when it is unset; and the code goes only to the deployment's own log, read by the operator who already holds the database and keys. The same covers a devMode server behind a proxy on the same machine. `docs/email.md` gains one sentence: on a self-hosted backend, set `CONVEX_CLOUD_ORIGIN` before anyone reaches it from elsewhere, because left at its loopback default it counts as local.

**W8. The remaining bare `npx` lines join IMP-0131:** `docs/server.md:31` and `:46`, `docs/troubleshooting.md:4`, `README.md:23`, `:29` and `:45`. A scan of every tracked `.md` file outside `.design/`, `PRD/`, `.claude/` and `.fleet/` found no others.

**W9. check:docs scans** `docs/**/*.md`, the root `README.md`, `packages/*/README.md` and `examples/*/README.md`, and leaves out `.design/` and `PRD/`, which quote the forbidden form on purpose. Its self-test asserts the list includes `README.md` and `packages/core/README.md`.

**W10. Public API and CHANGELOG.** Additions only: `localAuthSide?` on `AuthHandlerContext`, `EmailJobContext` and `EmailSender`'s second argument; `createServer` and the Convex adapter take no new option. One bullet under `[Unreleased]` → `### Added` in `CHANGELOG.md`:

> - `devConsoleSender()` in `@evo-auth/core`, the development sender `evo-auth init --stack` sets: it prints each message's code and link in the auth side's terminal instead of sending it. `validateConfig` refuses it without `cookies.devMode`, and each send is refused, logged as `email.send_failed`, unless the host says the auth side is local: `evo-auth-server` once `listen()` has bound a loopback address, and the Convex adapter when the deployment's `CONVEX_CLOUD_URL` is on a loopback host. A host says so through the new optional `localAuthSide` member of `auth.handler`'s and `auth.sendEmailChallenge`'s context, and a sender reads it from its second argument.

`docs/email.md`'s sentence "every send is refused until the server tells core its listen host" is replaced with the W4 and W5 rule and the note on mounted handlers.

**Paths added to IMP-0131:** `packages/core/src/handler/index.ts`, `packages/server/src/server/create-server.ts`, `packages/server/test/server/listen.test.ts`, `packages/convex/src/client/env.ts`, `packages/convex/src/client/http-actions.ts`, `packages/convex/test/client/email.test.ts`, `docs/server.md`, `docs/troubleshooting.md`, `README.md`, `CHANGELOG.md`.

**Tests, each with `--bail 1`:**

- T1, fails at `00561e5c` (`packages/core/test/email/dev-console.test.ts`): with `CONVEX_CLOUD_URL` stubbed to `http://127.0.0.1:3210` and no `localAuthSide`, `deliverEmail(devConsoleSender(), …)` prints nothing and logs `email.send_failed` with no code; `localAuthSide: true` prints the code and link; `false` and missing refuse.
- T2 (same folder, `createAuth` over the testing adapter): `sendEmailChallenge` with `{ localAuthSide: true }` prints, without it refuses; `localAuthSide: "yes"` is a TypeError; a member invitation through `auth.handler` with `localAuthSide: true` prints the link, without it refuses.
- T3, fails without the fix (`packages/server/test/server/listen.test.ts`): `createServer` with a devMode config and `devConsoleSender()`, `listen()` on `127.0.0.1` port 0, a password sign-up: the job prints the code; a server given only `start()`, its `handler` called directly, refuses.
- T4 (`packages/convex/test/client/email.test.ts`): the email job prints with `CONVEX_CLOUD_URL` `http://127.0.0.1:3210` and refuses with `https://happy-otter-123.convex.cloud`.
- Checks: `pnpm test:core test/email test/config`, `pnpm test:server test/server/listen.test.ts`, `pnpm test:convex test/client/email.test.ts`, `pnpm lint`, `pnpm check:docs`, and after `pnpm build`, `node tests/acceptance/exports/check-exports.mjs`.

**Not settled by the author:** a running local backend was not checked for setting `CONVEX_CLOUD_URL` to `http://127.0.0.1:3210` (the dev mailbox relies on the same read); `check:api` has no previous release to compare with.

**Confidence:** complexity Medium, 85%. What holds it down: how the server and Convex test harnesses run the job and catch the log (T3, T4).

**Records:** IMP-0131 goes to revision 3 (paths, the rule by host, the test line) and TST-0254 to revision 2 (T1 to T4).

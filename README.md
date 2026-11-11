# Evo_Auth

Initialized with Fleet 1.0.0, using JSON planning and working records.

Start with `PRD/README.md` and record the project intent before implementation.
Run the Fleet skill with `--check` to inspect setup (`/fleet` in Claude, `$fleet` in Codex). The PRD adoption remains in progress; generated starter files are not product acceptance or sign-off.

Local hooks provide the records brief and tracking snapshot at SessionStart, request prd-records before stopping with unreviewed changes, and save pending reviews at SessionEnd. See the prd-records skill for the validated review checkpoint. The Jev memory scout is active: it retrieves source-linked context for each prompt and replays it after compaction. It reads `JEV_API_KEY` or `TYPESAFE_API_KEY` from the environment or `.env`, which Fleet copies whole from the machine's master env file; `.env.example` lists its key names without values. Without a key it returns a manual-search notice. The Jev pre-tool guard checks each tool call against the repository rules and denies tools whenever TypeSafe is unavailable, so it stays staged under `.fleet/host-hooks/` unless setup was given `--guard-advisory` or `--guard-block`. Switch it with the Fleet skill's `--adopt` plus `--guard-advisory`, `--guard-block` or `--guard-off`; `--check` reports its state. Never commit `.env`.

`agents.json` sets which sub-agents may run here (the claude preset): each kind of work names its provider, model and effort range. The roadshow-progress mod reads and enforces it; edit it there or by hand.

## Workspace

EVO_AUTH is a pnpm workspace in strict TypeScript, built with `tsc -b` to ESM and licensed MIT. Packages: `packages/core` (`@evo-auth/core`), `packages/convex` (`@evo-auth/convex`), `packages/react` (`@evo-auth/react`) and `examples/tanstack-convex`. Core has no runtime dependency; the adapters take it as a peer dependency (`0.1.x`).

```
pnpm install
pnpm build           # tsc -b, then copies packages/react/src/styles.css into dist
pnpm lint
pnpm test
pnpm check:packed    # builds from clean, packs each package, unpacks the tarball and checks its package.json
```

`check:packed` also runs the check on the fixture packages in `scripts/fixtures/packed`; each broken one must fail. Run one by name to see its message: `pnpm run check:packed script-prepare`. The check starts pnpm without a shell and only runs under pnpm, so do not run `scripts/check-packed-manifest.mjs` with a bare `node` for a full check. Release tarballs come from `pnpm pack` in each package directory; nothing is published to npm. Browser tests need Playwright's browsers once: `pnpm exec playwright install chromium firefox webkit`. Keep real secrets in `.env` or `.env.local`; both are ignored.

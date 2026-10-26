<!-- trace: BRN-0007 REQ-0007 BRN-0018 REQ-0013 -->
# What TradeSniper's app shell teaches Capsuleer

Read-only review of `D:/Projects/TradeSniper-V2`, made on 2026-10-26 by a reviewer agent (Claude Opus 5.5) from that
repo's records, code and git history. Nothing in TradeSniper was changed. Times are UK time. Claims cite the files and
commits below; anything that couldn't be confirmed is listed at the end.

## In short

TradeSniper's app shell went from a Pools page to a multi-app "Capsuleer" platform in about 30 hours, and broke at
the peak, mostly because one capsule was described in five or six places that drifted apart. On 25 Oct the owner froze
new UI work (19:42 GMT); on 26 Oct at 10:29 GMT he dropped Capsuleer from that repo (DEC-0029), with stabilisation
unfinished. Capsuleer's schema set prevents the biggest data-level causes. It doesn't yet cover anything at run time:
code drifting from the catalogue, performance, failure isolation, the writer's storage limits, or checking the
rendered screen.

## How the shell grew

The repo's first commit was 24 Oct 09:25 BST; it has 1,783 commits (359 on 24 Oct, 1,124 on 25 Oct, 300 on 26 Oct).

| When (UK) | Stage | Evidence |
|---|---|---|
| 24 Oct 14:23 BST | Pools capsule UI, the first UI commit | 4eb4f689 |
| 24 Oct 16:21 BST | Capsule pages with personal and shared settings | 32a00acc (CHG-0001 to CHG-0003) |
| 24 Oct 17:45 BST | The app shell: bars, placement, Header, "any capsule anywhere" | 24fe0769 (T-0005, CHG-0004) |
| 24 Oct 19:14 BST | Drag and drop, split bars, resizing | 83774eb5 (CHG-0012) |
| 24 Oct 20:11 to 22:10 BST | "Everything on screen becomes a capsule"; capsules hold capsules; placement schema v2 | CHG-0027; 7c4a1baf, e463ba6f |
| 24 Oct 23:58 BST | Theming stored in the database | b3efaf8f (CHG-0005) |
| Overnight 24 to 25 Oct | Many GPT agent merges: cogs, resize, app map, global overrides, behaviours, settings as capsules | 738344c6, b41d224a; CHG-0028, CHG-0019 |
| 25 Oct 08:00 GMT | Shell renamed Capsuleer, aimed at a sellable desktop app | DEC-0017, DEC-0018 |
| 25 Oct daytime | Layouts, Help, About, editor; Wallets, Bots and Blacklist pages in the shell | 45a4b792, 16fc65aa, fd6e27f8 |
| 25 Oct 18:37 to 19:53 GMT | Capsule contract written down, stabilise-first freeze, no more worker agents | DEC-0022, DEC-0023, DEC-0024 |
| 26 Oct 10:29 GMT | Capsuleer dropped from TradeSniper | DEC-0029 (9f3db7f4) |

On 25 Oct, 172 commits and 52 merge commits touched `ui/src`; 72 commits in the history are labelled "agent result,
not yet reviewed".

## What broke, and why

| What broke | Root cause | Fixed? |
|---|---|---|
| Whole page blank when settings arrived in pieces (BUG-0017) | A reader accepted a half-filled value; no error boundary, so one capsule took down the shell | Fixed (4c77153, bdbda89; PAT-0014); still no error boundaries in `ui/src` |
| Navigation empty for about 10 minutes (BUG-0071, PAT-0047) | A carry-over stopped on a description over the registry's 1,024-byte limit before copying rows; every new field meant a new kind version and hand-written migration (PAT-0044) | Outage cleared; the seed check still misses the limit (BUG-0071 still new) |
| Rerunning carry-overs would undo a person's reset (BUG-0023) | Scripts checked only active entries | Fixed, 7 tests (PAT-0016) |
| Settings sync down 06:51 to 06:56 GMT (BUG-0027) | ui-text passed the registry's 1,024-entry listing limit, with no paging | Fixed (ad5b327); host limit raised to 16,384 |
| New labels showed raw keys (BUG-0111) | ui-text hit its 2,000-entry cap; retired entries count | Fixed (49027e1c) |
| Bare "invalid" refusals (BUG-0074; PAT-0015, -0019, -0024, -0052) | The registry's refusals carry no reason | Now logged with the field (9e1427c2); BUG-0074 still new |
| Pools controls couldn't change (BUG-0026) | A kind missing from the hard-coded `DISPLAY_KINDS` | Fixed (2c61e3e); enforced by `check_seed.py` (PAT-0029) |
| Menu lost close and "Move to"; a fixed capsule could be dragged (BUG-0053, BUG-0049) | Agent merges deployed after running only their own new tests (PAT-0041) | Fixed (ccad196) |
| "Janky mess" (DEC-0023) | About 30 UI merges in an afternoon; the capsule rule lived only in prose (DEC-0022) | The capsule check (BUG-0047, T-0080) was never finished |
| Bots tiles not capsules; no fold on Bots capsules (BUG-0087, BUG-0114) | Pages built outside the contract; placement fill copied `foldable:false` into saved layouts | Fixed (af85e9c2, a9ab2b95) |
| Popups ignore size settings and overflow (BUG-0075) | Shell turns resizing off for popups, which have no settings of their own | Fix d45fe701 unmerged |
| Hard-coded exceptions for `appmap`, `appmap.restore`, `cog.top` (BUG-0077) | Capsule types never built, so protection is by key | Still there (Shell.tsx lines 324, 326, 552, 564, 1159, 1181, 1186, 1250) |
| Layout switching stuck, false recovery, stale connection (BUG-0041, -0045, -0048) | Cross-tab claims, lagging subscription reads, a stale connection getter | Fixed (d2f963c, 347907d, 4116fc8); live check on the owner's account still needed for 0045 and 0048 |
| Site unresponsive while bots trade (BUG-0113) | About 30 table hooks in the shell; every bot step re-rendered the app | Fixed by throttling (f38f824a, e4f55746) |
| Dropdown closes before picking (BUG-0031) | Live re-renders re-ran a focus effect about 8 times a second | Fixed (b428279) |
| Bot steps 370 ms to 1.5 s (BUG-0121) | Fork views rebuild in full on every write (PAT-0057) | Fixed |
| Override catalogue stale (BUG-0068) | A generated copy with no freshness check; the generator takes the last-listed version, not the highest | Still stale; the generator fault is newly found here |
| Layout size ceiling | The module refuses writes over 16 KiB (about 180 placements) while the schema allows 256 | Open question in `memory.json` |

## The causes underneath, and whether Capsuleer's schema set prevents them

| Cause | Capsuleer today |
|---|---|
| One capsule described in five or six places (code, a 125-entry catalogue with enforcement deferred, 29 settings kinds, hard-coded module lists, a generated override file, ui_text) | Prevented at the data level by one catalogue, one First Capsule and one set of types; nothing yet ties renderers to the catalogue, and text keys aren't checked |
| Settings grown as whole per-feature kinds, each change a new version and hand-written migration | Mostly prevented: sparse values, one setting per entry with `since`, declarative migrations. Not checked: every catalogue version has a migration, `since` within the catalogue version, no setting removed, reruns safe after a reset |
| Rules in prose, checks added after breakage | Partly: data rules are enforced with refused examples; rules about the rendered screen need a browser check the set doesn't have |
| UI coupled to logic: a 1,402-line Shell that builds every capsule and calls every page's hooks each render | Partly, in the model: capsules are data, renderers named, hosts typed, `lifecycle` settings replace key exceptions; renderer contracts are open and nothing covers render isolation |
| One external writer in front of a registry with hard limits | Not in the schema; partly by decision `stack_on_the_fork`. Whether Capsuleer uses the Fork registry, and its limits, is unknown |
| Hard-coded lists | Prevented if the app follows it: settings carry their own scopes, types replace key exceptions |
| No failure isolation | Partly: logic has unknown and error values; nothing says a crashing capsule is contained |
| Performance | Barely: refresh and staleness settings and the stack decision only |
| Generated copies drifting | Not yet: types are to be generated, with no generator or freshness check |
| Pace and process: parallel agents, merges tested only against their own tests | Outside the schema; covered by pull requests, the traceability check and decision `push_and_merge_without_asking`'s checkpoints |

## Worth keeping from TradeSniper

- Named whole-shell layouts: cross-tab claims, a journal, automatic rollback, recovery and screenshot previews
  (CHG-0102, CHG-0103, `layoutClaims.ts`). Capsuleer has only a `switch_layout` key action.
- Every refused write shown with its reason and failing field (Shell.tsx lines 574–591, BUG-0003, BUG-0074).
- "Readers wait for every field" (PAT-0014) and the settings-reader audit (`scripts/tests/settings_reader_audit.mjs`).
- The capsule audit walker (`evidence/audits/capsules/walk.mjs`, `inventory.csv`), the basis of a runtime contract
  check.
- An agent skill generated from the catalogue and kept fresh by the pre-commit hook (`scripts/shell_skills.py`), and
  the screen map (`screenMap.ts`).
- Carry-over discipline: dry run, safe to rerun, confirm the new version before restarting sync (PAT-0016, -0044,
  -0047).
- The unmerged popup-size design (d45fe701): one size path for every placement and a single `allowedSettings` seam,
  close to Capsuleer's type policy.
- A throttled data store with a poll setting, and a load-test gate of 200 frames per 5 seconds (BUG-0113).

## The reviewer's recommendation

Before anything is built on the schema set, add five validator checks: text keys exist; every catalogue version has a
migration; `since` is within the catalogue version; no setting is removed; generated copies are fresh. They are the
cheapest of TradeSniper's failures to prevent, and the ones that caused its outages.

## Couldn't confirm

- Whether the 72 "not yet reviewed" agent results were reviewed after merging (some were, e.g. c5c7058a, e463ba6f).
- Why the owner's subscription lagged in BUG-0045 ("not proven" in the record).
- "About 30 merges" is DEC-0023's own figure; the reviewer counted 52 merge commits over all of 25 Oct.
- Whether Capsuleer will use the Fork's settings registry.

## Evidence

- TradeSniper records: `decisions.json` (DEC-0003 line 45, DEC-0017 208, DEC-0021 255, DEC-0022 267, DEC-0023 279,
  DEC-0024 291, DEC-0029 351); `patterns.json` (PAT-0014 line 121, 0016 135, 0023 184, 0029 228, 0031 242, 0032 249,
  0041 330, 0044 357, 0046 375, 0047 384, 0052 427, 0057 466); `issues/bugs.json` (BUG-0003 line 120, 0017 758,
  0023 1027, 0026 1158, 0027 1198, 0031 1302, 0041 1697, 0045 1883, 0047 1979, 0049 2053, 0053 2207, 0054 2247,
  0068 2647, 0071 2738, 0074 2835, 0075 2858, 0077 2939, 0078 2957, 0087 3284, 0095 3586, 0111 4166, 0113 4244,
  0114 4283); `issues/requests.json` (CHG-0004 line 141, 0007 276, 0012 511, 0019 890, 0027 1220, 0028 1267,
  0041 1767, 0075 3133, 0129 4834, 0139 5002); `tracking.json` (T-0056 line 203, T-0080 391, T-0081 412);
  `memory.json` line 144.
- TradeSniper code: `ui/src/shell/Shell.tsx` (1,402 lines; 397–404, 419–491, 1005–1008 and the BUG-0077 lines);
  `ui/src/capsules/shared/types.ts` line 5; `ui/src/capsule-catalogue.json` line 3; `module/src/lib.rs` lines 969,
  980, 983; `ui/src/shell/generateOverrideCatalog.mjs` line 7 and `overrideCatalog.ts`; `settings/seed.json`
  (51 kinds, 29 `ui-*`); `.githooks/pre-commit` lines 40–46.
- Git: 5b126f25, 4eb4f689, 32a00acc, 24fe0769, 83774eb5, 7c4a1baf, e463ba6f, b3efaf8f, 2b36f2a7, f998aaa7, 3b708cd8,
  9f3db7f4, d45fe701 (unmerged).
- Capsuleer: `capsuleer-schemas/validate.mjs` (no `label_key` check; migration check limited), `decisions.yaml`
  (`stack_on_the_fork`).

## What TradeSniper's shell already had (seen live, 2026-10-26)

Looked at in the running app (`http://127.0.0.1:5180`, owner's Chrome) and its manual's roadmap
(`ui/public/manual/roadmap.html`, 25 Oct; data in `help-roadmap.json`, updated 26 Oct 22:41).

- **The shell, live:** a left bar (Pools, Editor, Wallets and pots, Bots, Blacklist), capsule pages with live charts and
  tables, a bottom dock of controls, a status bar, right-click menus and behaviours, a global override cog, deleting
  capsules you made, every setting as a capsule, themes with live wallpapers, video and SVG capsules, a manual with a
  generated reference and roadmap, and a capsule audit and database audit.
- **The Editor ("Build beside your app"):** the running app, a code editor and a pair session side by side, where an
  agent proposes changes one hunk at a time and the person accepts or rejects each. This is the agent harness's GUI in
  early form (CHG-0080, in flight).
- **The app map:** a 2D map of every bar, page, capsule and setting, with layers for parent capsules, logic and wires,
  data bindings and settings, plus search and a minimap (CHG-0018, live). A 3D mock exists in
  `evidence/ui/CHG-0028/map3d.html`.
- **The agent harness (CHG-0077, merged):** `harness/`, a minimal sandboxed harness that runs one ticket against any
  OpenAI-compatible model server (local Qwen through llama-server, so no API keys). Its only tools are read, search,
  edit within the brief's allowed paths, run the brief's named checks, and finish with a report; no network, no shell
  and no secrets; per-ticket time and token budgets; a JSON progress stream meant for a shell capsule. The roadmap
  reports 9 of 10 benchmark tasks in 1.6 minutes with Qwen on the XTX, against 9 of 10 in 8.5 minutes through
  `codex exec` (TradeSniper's figures, not re-run here). Brief: `build/codex_briefs/harness.md`.
- **Planned, not built:** agents operating the shell (CHG-0007), Capsuleer building and hosting apps on the Fork
  (CHG-0064, which became the Fork's Capsuleer hosting line), a capability model and live capability matrix (CHG-0065,
  CHG-0013), a capsule SDK and schemas (CHG-0042, now capsuleer-schemas), code, terminal and browser capsules
  (CHG-0021, CHG-0022, CHG-0020), automations, agent voices and avatars, and a Tauri desktop app (CHG-0031, deferred).
  Waiting on owner there: monetising as free, personal, business and enterprise (CHG-0086).

owner on the CHG-0077 harness (2026-10-26): it was a standard Python harness, a generic tool loop outside the world,
so it isn't the basis for Capsuleer's. Capsuleer's harness is made of capsules (BRN-0021).

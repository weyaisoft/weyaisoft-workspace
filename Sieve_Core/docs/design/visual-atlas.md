# Visual identity: what agents can see changed (design, revised 2026-11-25)

**Status: a design for the owner to read. Nothing is built, installed or run** (owner, 2026-11-25: r-a92faa07 sets
the scope; r-1b577287 the first draft; r-2dbffd8e this revision, after analysing how Sieve's existing systems work).
Each experiment and any build comes back as its own read-back.

Labels: **checked (code)** read in the source at `main` f11a1782, with the place; **checked (run)** tried on this PC
on 2026-11-25; **assumption** not yet checked, with how it would be.

## What it is for

Sieve lets agents check their work against the owner's decisions and rules, with who, what, where and why on record.
For code, SemAtlas gives every function a lasting id and links it to the approved items and changes that shaped it.
This does the same for **anything a user sees**: an agent changing user-facing visual work can see exactly what
changed visually, which recorded change caused it, who asked for it and why, and which decisions and rules govern
that part of the screen. Three jobs, all in scope (r-a92faa07):

1. **Point at a picture, get the record**: which screen and region it is, which code draws it, which decisions and
   changes are behind it.
2. **See visual change before claiming done**: an agent's change to visual work is captured and compared with how it
   looked before; the comparison is evidence tied to the exact commit, and a claim that the work is done needs it.
3. **Look-and-feel decisions held against the visual**: a decision about how something looks is linked to the region
   it governs, so a later change that alters that region is shown the decision, and stopped or flagged until the
   owner's word replaces it.

Web UIs first; renders from tools such as Blender are in scope with the same model (§10).

## 1. What exists and how each piece would use it

| Piece of this design | What exists (checked, code) | Use | What can't be reused, and why |
|---|---|---|---|
| Where the feature lives | Extensions: manifest `parts`, `background`, `commands`, `metrics`, `answers` (`src/extensions.ts:28-46`); parts on any hook event (`hook.ts:73-105`, dispatch `:422-479`); off by default, switched per repo (`extensions.ts:230`, `:381-411`) | **reuse**: a shipped extension `visual`, like `meaning` | an extension can't add a foreground (blocking) Stop part (`hook.ts:422,464-466`; `install.ts:74`) |
| Capturing in the background | `background` parts run as Claude Code async hooks with no deadline unless set (`install.ts:66-71`, `hook.ts:548-551`); `meaning` guards overlap with a pid lock (`extensions/meaning/describe.ts:139-160`) | **reuse**: captures at SessionStart/Stop and on request, never blocking a call | — |
| Storing captures | per-extension files under the state root, by convention (`state.ts:12-15`); `meaning` keys its store by SemAtlas id (`describe.ts:24-51`) | **adjust**: `<state>/visual/`, keyed by visual id and commit | **no binary store exists anywhere**: the change record replaces new binary content with a stand-in and keeps no bytes (`parts/changes.ts:348-379`); extension stores have no schema checks (`describe.ts:53-56`). Captures need a new content-addressed image store with a versioned schema, held to SemAtlas's standard |
| Visual identity (ids that follow regions) | SemAtlas: map, links, corrections, each schema-checked (`atlas/schema.ts`); one interface (`atlas/index.ts`); labelled cases and `sieve atlas eval` (`atlas/eval.ts`, `config/atlas-cases.json`) | **adjust**: a sibling module `src/visual/`, the same standard (schemas, corrections, labelled cases, eval) | the identity rule is for code text (`atlas/identity.ts`); regions need their own. The boundary test allows `src/visual/` to import `atlas/index.js` only, and nothing inside `src/atlas/` may import the change record or buckets (`test/atlas-standard.test.ts:24-56`), so visual identity sits **beside** SemAtlas, not in it |
| Region → code | `governs(file:line)` exported from the core (`index.ts:99`; `parts/atlas.ts:504-543`): units whose span holds the line, plus the file id for that line | **reuse**, fed by the source location React records | `file:line:col` breaks its parse: the column must be stripped (`atlas.ts:506`); the line is read against the file on disk in the main checkout, so a capture from an older build or a worktree can hit the wrong unit (needs the capture's own commit) |
| Where React records the source | React 18 attaches file and line to each element in **development builds** (`_debugSource`) | **assumption**: to check in V2 | `sieve app` serves the production build, which has none, so captures with sources need the dev server; React 19 removed `_debugSource`, so a build step that writes the source location onto each element is the lasting route (V2 checks both) |
| CSS, HTML and other non-code files | every file gets a file-level id; only TypeScript/JavaScript and Python have units (`atlas/units.ts:11,61-65`); changes to any file are recorded and tied (`changes.ts:982`, `itemFor :1206-1242`) | **reuse**: a stylesheet change is recorded and tied today | a stylesheet is one id: a link says "this file", not "this rule". Which rule changed a region comes from the structural diff (computed styles), not from SemAtlas |
| Linking decisions to regions | SemAtlas links only read-back items (`r-…`) and commitments (`c-…`) (`changes.ts:72-82`, `namedReasons :1271-1291`); decisions reach code indirectly through `readback_items` (`atlas.ts:329`); decision → turn work is kept on the bucket item (`decision-work.ts:224`) | **adjust** | a decision (`d-…`) can't be a link target today. Holding a look-and-feel decision against a region needs decisions as link targets, at least for visual links (**core change**) |
| Shown before an edit | before-edit context on Edit/MultiEdit/Write/NotebookEdit only, once per item per session (`atlas.ts:53,452,462-483`) | **reuse the pattern**: the extension adds its own PreToolUse part: the regions the touched code draws and the decisions on them | shell edits get no context there either (same limit as code) |
| Stopping a change that goes against a decision | the decisions judge: candidates by text values and keywords from the decisions bucket, judged by the `judge` role, released by a read-back naming its id (`parts/standing.ts:155-207,268-291,382-403`) | **reuse its judge call and release** (`callRole` with a new instructions file) | it judges only PreToolUse tool calls (`standing.ts:347-357`, `callText :53-70`) and never uses code ids. "This capture shows a governed region changed" is a new kind of event: a new entry point is needed (**core change** if it must stop) |
| "Done" needs a capture | evidence extension: claims read by the judge (`claims.ts:185-242`), checked against test/lint/build/check runs, "the code changed after the last run" (`extensions/evidence/index.ts:94-99,506-540`) | **adjust** | claim kinds are hard-coded (`claims.ts:32-33`) and so are run kinds (`evidence/index.ts:36`); a visual claim kind and a capture as evidence need a **core change**. Checked today: a model check run as a script (the cliproxy image check below) wasn't recognised as evidence, which is the same limit |
| Blocking a done-claim | the core's own records rules stop a reply at Stop (foreground); extensions can answer the core's `stopcheck.delegated` question (`hook.ts:264`, `extensions.ts:58,361-374`) | **adjust** | an extension can't block. Either a new core question at the done check that extensions answer (smallest change, same `answers` mechanism) or the check moves into the core |
| Model judging pictures | `callRole` sends text only (`models.ts:43-44,131-140`) | **adjust** | needs image parts in the request (**core change**). **Checked (run):** the cliproxy passes images: a generated 16×16 red PNG sent as an `image_url` part through Sieve's own `localProxy` was answered "Red" by Claude Sonnet 5.5 (1.2 s) and GPT-6.2 Sol (2.7 s) |
| Pictures the owner pastes | **checked (run, this session's transcript):** a pasted image is an `image` part (base64 PNG) in the user's message; in T3 the text beside it also says where it was saved ("[Attached image "image.png" is saved at: C:\Users\owner\.t3\userdata\attachments\….png]"). Sieve knows the `image` part kind but reads only text parts (`author.ts:161-162,178-184`; `transcript.ts:50,88,112,154,190`) | **adjust**: read the image part (works outside T3), or the saved path when present | nothing reads images today; the hook's prompt text carries no image |
| Captures made by an agent's tools | the change record counts only file tools and shell writes (`readback.ts:661-666`) | — | screenshots taken by MCP tools (e.g. T3's preview tools) are never seen by Sieve's hooks; Sieve has to capture for itself |
| Command line and app | extension commands get a CLI word (`extensions.ts:341-350`; `cli/src/sieve.ts:803-807`); metrics show in the app (`extensions.ts:317-338`) | **reuse**: `sieve visual …`, numbers in the app | showing pictures in the app is new UI |

**In short.** Most of it fits Sieve's existing extension machinery and SemAtlas's standard. Five things need changes
to the core, each small and each its own read-back when the time comes:

1. image parts in model calls (`models.ts`);
2. decisions as link targets for visual links;
3. a visual claim kind and captures as evidence (`claims.ts`, the evidence extension's run kinds);
4. a core question at the done check that an extension can answer to stop a claim;
5. a judge entry point for an event that isn't a tool call (a capture showing a governed region changed).

And one new thing: an image store with a schema, since Sieve keeps no binary content anywhere today.

## 2. Visual units and their ids

- **Screens are declared, not guessed.** A repository lists what to capture in the extension's settings: each
  screen's route, the steps that put it in the state to capture, and the viewports. Suggesting screens from the app's
  routes is a later convenience, marked as a suggestion.
- **Regions come from the structure**, not from cutting up pixels: every element with a box on screen, grouped by
  component where the framework says so; a region's picture is the screenshot cropped to its box.
- **Identity rule**, in the spirit of SemAtlas's: a region continues across versions when the structure says so (role
  and accessible name, test id or key, place in the tree), checked against position and look; moved, restyled or
  renamed regions are followed when enough agree, and said so; copies and splits are ambiguous; no continuation is
  lost. Signals and weights are settled by V1 on labelled cases, not chosen in advance.
- **Per checkout and per commit**: like SemAtlas's maps (one per checkout, `atlas/map.ts:100-104`), a capture records
  the checkout and the commit it was taken at, because a worktree's app can differ from the main checkout's.

## 3. Visual diff: three kinds, kept apart

| Kind | What it says | Assurance | Known limits |
|---|---|---|---|
| **Pixel** | which pixels of a region changed, by how much | measured | rendering differs by machine, browser, fonts and headless mode: a baseline per platform; the tolerance comes from measured noise (V3), never guessed |
| **Structural** | which regions appeared, went, moved, resized, changed text, role, accessible name or computed style | observed | sees only what the structure carries |
| **Described** | a model's words for what changed | judged | can be wrong; always labelled; never the only evidence for a claim |

Each diff is between two captures of the same unit at two exact commits and is tied to the recorded changes between
them (the change record already holds each change's trees, `changes.ts:100-155`). Two derived checks:

- **Unintended change**: a region whose look or structure changed though no code the change touched draws it.
- **Change against a decision**: a region governed by a look-and-feel decision changed without an item replacing it.

## 4. When captures happen

| Moment | What happens | Uses |
|---|---|---|
| Before tool | before an edit to code that draws declared regions: those regions and the decisions on them | an extension PreToolUse part, as `atlas.onTool` does for code |
| After tool | an edit to code drawing a declared screen marks it as needing a capture | the change record's files (`changes.ts:982`) |
| On stop (background) | marked screens captured at the working state and diffed against the last capture at HEAD; what changed, what changed unintended, and governed regions that changed, reported to the agent | a `background` Stop part; reported on the next prompt as the evidence extension does, or stopping the claim once core change 4 exists |
| After a commit | captures become evidence for that commit; earlier evidence for regions whose drawing code changed is marked stale | SemAtlas's links from regions to units |
| When asked | `sieve visual look <screen or picture>`, `sieve visual where`/`governs` for a region, `sieve visual diff <screen> [from] [to]` (names provisional) | extension commands |

Captures never block a tool call; every child process starts hidden.

## 5. How a capture is taken (open; V0)

Sieve has no browser dependency today. Options, to be decided by V0: a headless Chrome or Edge driven through its
DevTools protocol with Node's own WebSocket (no new package; Chrome, Edge and Playwright's Chromium builds are on this
PC, **checked (run)**: the tool inventory taken 2026-11-25 for the parked research), or Playwright as a dependency of the extension
only. Either way it runs on the machine the code is on (the Ubuntu PC for heavy work when it is back).

## 6. A picture the owner pastes

Read from the message's `image` part (or the saved path T3 adds), matched against the latest captures: which screen
(by look and by its text), then which region (a point, a box, or what the owner's words name), mapped to the capture's
regions at the same scale. The answer is the region's record. A match that isn't sure says so and offers the
candidates (V5).

## 7. Evidence and staleness

A capture and its diffs are evidence about one exact commit and screen state; once core change 3 exists, "the visual
work is done" needs a capture after the last change to code drawing that screen, its diffs shown, and nothing
unintended left unexplained. Evidence goes stale when the code drawing its regions changes (SemAtlas links), the same
question the parked research asks of evidence in general.

## 8. Where it sits

**Leaning, on this analysis:** a shipped extension `visual` (off by default, switched on per repo, like `meaning`),
with visual identity in its own module `src/visual/` held to SemAtlas's standard and reaching SemAtlas only through
`atlas/index.js`; plus the five core changes in §1, each justified by the analysis there. Putting all of it in the
core would give every repository a browser dependency it may not need. Decided with the owner after V0–V6.

## 9. Smallest experiments, before any build

Each comes to the owner as its own read-back. Subject: Sieve's own app (React 18.3.1, 9 commits to its UI including
the desktop redesign, d-dab6f6b1).

| # | Question | Method | Baseline | Fails if |
|---|---|---|---|---|
| V0 | Can Sieve capture a screen with its structure without a new dependency? | drive headless Chrome/Edge over its DevTools protocol from Node: screenshot, element boxes, accessibility tree, computed styles | Playwright | it can't get all four reliably, or costs much more than Playwright |
| V1 | Does a region keep its id across real changes? | capture the app's screens at the commits in its UI history; label by hand, before tuning, which region is which; score the rule | structure alone; position alone; pixels alone | no better than the best single signal, or merges regions a person says differ |
| V2 | Can a region be tied to the code that draws it? | dev build: read each region's recorded source; strip the column; `governs file:line` at the capture's commit. Also a build step writing source onto elements | text and class-name matching | most visible regions get no exact link, or links hit the wrong unit on a checked sample |
| V3 | How noisy is the pixel diff? | the same commit captured repeatedly, headless and not | — | noise can't be told from a one-pixel real change at any tolerance |
| V4 | Does the regional diff catch unintended change? | planted leaks (a shared style edited for one screen alters another) and clean changes | whole-page pixel diff | misses planted leaks the baseline catches, or flags clean changes more |
| V5 | Can a pasted screenshot be matched to its screen and region? | real pasted screenshots and new ones at other sizes, each with the region meant | — | names the wrong screen with confidence |
| V6 | Are model descriptions of a change reliable enough to show? | planted changes with written ground truth; Claude and GPT through the cliproxy (images checked to work) | the structural diff's own words | adds wrong claims more than real ones |

## 10. Beyond web UIs

The same model with other capture: for Blender, a screen is a camera view of a scene at a frame, regions are the
scene's objects (with their boxes in the render), structure is the scene graph read through Blender's Python, and the
pixel and structural diffs carry over (Blender 5.1 is on this PC). Animation adds frames; games add states reached by
scripted input. Not first; in scope.

## 11. What this does not claim

A matching pixel diff isn't "the UI is right": it says nothing changed, not that it is what was wanted. A model's
description is judgement. A clean record says who changed what and why, never that it looks right. Captures cover the
declared screens and states only; anything undeclared is unknown, and said so.

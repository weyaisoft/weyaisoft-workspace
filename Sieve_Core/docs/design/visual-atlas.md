# Visual identity: what agents can see changed (design, revised 2026-11-25)

**Status: built (2026-11-26; see the build status below).** How the design came about (owner, 2026-11-25: r-a92faa07 sets
the scope; r-1b577287 the first draft; r-2dbffd8e the revision after analysing how Sieve's existing systems work;
r-3f51812b the extension for the owner's review comment on PR #527: visual-to-origin links (§12), historical captures
kept apart from accepted visual intent (§13), and what the visual system exposes to conditional context delivery
(§14); r-a26db777 the owner's three follow-up comments on PR #527: co-change, traced dependency and demonstrated
cause kept apart (§12), what makes two captures comparable (§15), and capture boundaries for sensitive content (§16)).

**Build status (2026-11-26):** accepted (r-fb1802f6) and built in six parts without further read-backs (r-c49587e2,
c-38842f78), all merged; each part's results are in §9 and its entry in `core-config.md`, "visual". Not built: other
kinds of capture (§10, Blender renders, animation, games: in scope, not first). Built: capture and store (part
1), region identity and diffs (part 2), region -> code and the checks that use it (part 3), references, the comparison
against them and pasted pictures (part 4: §§6, 13; V5 and V9), the masking test (V10, passed), retention,
automatic capture at Stop (on in this repo), the event log and the record query (part 5), and origins beyond code
(entry ids, each capture's declared data, ties and attribution levels in `sieve visual diff`), the reproduction
(`sieve visual attribute`) and the described diff (part 6: §§3, 12; V6, V7, V8; the described diff off by default and
here).

Labels: **checked (code)** read in the source at `main` f11a1782 (§§1-11) or `main` c07f41e3 (§§12-16), with the
place; **checked (run)** tried on this PC on 2026-11-25; **assumption** not yet checked, with how it would be.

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
| Region → code | `governs(file:line)` exported from the core (`index.ts:99`; `parts/atlas.ts:504-543`): units whose span holds the line, plus the file id for that line | **reuse**, fed by the source location React records | `file:line:col` breaks its parse: the column must be stripped (`atlas.ts:506`); the line is read against the file on disk in the main checkout, so a capture from an older build or a worktree can hit the wrong unit (needs the capture's own commit). **Built** (2026-11-26, c-38842f78): `governs` drops the column and takes the file's text; `sieve visual where` reads it at the capture's commit (V2, §9) |
| Where React records the source | React 18 attaches file and line to each element in **development builds** (`_debugSource`) | **assumption**: to check in V2 | `sieve app` serves the production build, which has none, so captures with sources need the dev server; React 19 removed `_debugSource`, so a build step that writes the source location onto each element is the lasting route (V2 checks both). **Checked and built** (2026-11-26): both routes, measured in V2 (§9); the build step ships as `extensions/visual/source-plugin.cjs`. Sieve's own app isn't built with it yet, so captures of `sieve app` carry no sources |
| CSS, HTML and other non-code files | every file gets a file-level id; only TypeScript/JavaScript and Python have units (`atlas/units.ts:11,61-65`); changes to any file are recorded and tied (`changes.ts:982`, `itemFor :1206-1242`) | **reuse**: a stylesheet change is recorded and tied today | a stylesheet is one id: a link says "this file", not "this rule". Which rule changed a region comes from the structural diff (computed styles), not from SemAtlas |
| Linking decisions to regions | SemAtlas links only read-back items (`r-…`) and commitments (`c-…`) (`changes.ts:72-82`, `namedReasons :1271-1291`); decisions reach code indirectly through `readback_items` (`atlas.ts:329`); decision → turn work is kept on the bucket item (`decision-work.ts:224`) | **adjust** | a decision (`d-…`) can't be a link target today. Holding a look-and-feel decision against a region needs decisions as link targets, at least for visual links (**core change**) |
| Shown before an edit | before-edit context on Edit/MultiEdit/Write/NotebookEdit only, once per item per session (`atlas.ts:53,452,462-483`) | **reuse the pattern**: the extension adds its own PreToolUse part: the regions the touched code draws and the decisions on them (**built** 2026-11-26: `visual.before_edit`) | shell edits get no context there either (same limit as code) |
| Stopping a change that goes against a decision | the decisions judge: candidates by text values and keywords from the decisions bucket, judged by the `judge` role, released by a read-back naming its id (`parts/standing.ts:155-207,268-291,382-403`) | **reuse its judge call and release** (`callRole` with a new instructions file) | it judges only PreToolUse tool calls (`standing.ts:347-357`, `callText :53-70`) and never uses code ids. "This capture shows a governed region changed" is a new kind of event: a new entry point is needed (**core change** if it must stop) |
| "Done" needs a capture | evidence extension: claims read by the judge (`claims.ts:185-242`), checked against test/lint/build/check runs, "the code changed after the last run" (`extensions/evidence/index.ts:94-99,506-540`) | **adjust** | claim kinds are hard-coded (`claims.ts:32-33`) and so are run kinds (`evidence/index.ts:36`); a visual claim kind and a capture as evidence need a **core change**. Checked today: a model check run as a script (the cliproxy image check below) wasn't recognised as evidence, which is the same limit |
| Blocking a done-claim | the core's own records rules stop a reply at Stop (foreground); extensions can answer the core's `stopcheck.delegated` question (`hook.ts:264`, `extensions.ts:58,361-374`) | **adjust** | an extension can't block. Either a new core question at the done check that extensions answer (smallest change, same `answers` mechanism) or the check moves into the core |
| Model judging pictures | `callRole` sends text only (`models.ts:43-44,131-140`) | **adjust** | needs image parts in the request (**core change**). **Checked (run):** the cliproxy passes images: a generated 16×16 red PNG sent as an `image_url` part through Sieve's own `localProxy` was answered "Red" by Claude Sonnet 5.5 (1.2 s) and GPT-6.2 Sol (2.7 s) |
| Pictures the owner pastes | **checked (run, this session's transcript):** a pasted image is an `image` part (base64 PNG) in the user's message; in T3 the text beside it also says where it was saved ("[Attached image "image.png" is saved at: C:\Users\owner\.t3\userdata\attachments\….png]"). Sieve knows the `image` part kind but reads only text parts (`author.ts:161-162,178-184`; `transcript.ts:50,88,112,154,190`) | **adjust**: read the image part (works outside T3), or the saved path when present | nothing reads images today; the hook's prompt text carries no image |
| Captures made by an agent's tools | the change record counts only file tools and shell writes (`readback.ts:661-666`) | — | screenshots taken by MCP tools (e.g. T3's preview tools) are never seen by Sieve's hooks; Sieve has to capture for itself |
| Command line and app | extension commands get a CLI word (`extensions.ts:341-350`; `cli/src/sieve.ts:803-807`); metrics show in the app (`extensions.ts:317-338`) | **reuse**: `sieve visual …`, numbers in the app | showing pictures in the app is new UI |

**In short.** Most of it fits Sieve's existing extension machinery and SemAtlas's standard. Five things need changes
to the core, each small and each its own read-back when the time comes:

1. image parts in model calls (`models.ts`). **Built** (2026-11-26, c-38842f78): `callRole` takes PNG pictures,
   behind settings `models.images`, which is off unless a repo switches it on (§16). See `core-config.md`, under
   `systems.json`, "Pictures in a call";
2. decisions as link targets for visual links (**built** 2026-11-26: `linkNamed`, `records.decision_ref`;
   `docs/design/core-config.md`, SemAtlas);
3. a visual claim kind and captures as evidence (`claims.ts`, the evidence extension's run kinds) (**built**
   2026-11-26 as the mechanism: an extension's `extension.json` `claims` and `evidence`; `docs/design/core-config.md`,
   "Claim kinds and kinds of evidence an extension adds"; the `visual` extension declares the claim kind `visual` and
   the kind of evidence `visual.capture`, and answers the done question below, built 2026-11-26 in its third part);
4. a core question at the done check that an extension can answer to stop a claim (**built** 2026-11-26: the core
   question `done.claims`; `docs/design/core-config.md`, "An extension");
5. a judge entry point for an event that isn't a tool call (a capture showing a governed region changed) (**built**
   2026-11-26: `judgeEvent`; `docs/design/core-config.md`, "Decisions and commitments before a tool").

And one new thing: an image store with a schema, since Sieve keeps no binary content anywhere today.

§§12-14 add to this: ids for entries inside structured data files (§12, in the visual module first, in SemAtlas only
if the owner chooses), a fingerprint of each screen's declared data sources at capture time (§12), a reference store
with its own approval and replacement (§13), and an event log and record query other mechanisms can read (§14). §§15-16
add a comparison context recorded with each capture, and capture boundaries: declared masks, an audit record kept
apart from the image bytes, and retention. None of these needs a further core change beyond the five above, unless
entry ids go into SemAtlas.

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
| **Described** | a model's words for what changed | judged | can be wrong; always labelled; never the only evidence for a claim. **Built** (2026-11-26, part 6; V6 passed, §9): off unless a repo switches on `visual.described` and `models.images` |

Each diff is between two captures of the same unit, each with its comparison context (§15), and is tied to the
recorded changes between them (the change record already holds each change's trees, `changes.ts:100-155`). An exact
commit isn't enough: the same commit can render differently, so a diff counts as evidence only when §15 finds the two
captures comparable. Two derived checks:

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

Captures never block a tool call; every child process starts hidden. What is captured, masked and kept, and what may
go to a model, is bounded by §16; automatic capture isn't switched on before V10. **Built** (2026-11-26, part 5): the
"On stop" row as `visual.auto` (behind `visual.auto_capture`, on in this repo since V10 passed), diffed against the
last comparable capture rather than one at HEAD (a capture at HEAD would need the app built at HEAD); the "After tool"
row as `origin_changed` events, written at Stop from the change record. Found on real use: the declared screens point
at `sieve app` on 7341, a build of the main checkout, so an uncommitted UI edit in a worktree isn't in what is
captured; capturing for it reported only what the running app's data changed meanwhile. So (2026-11-26) only the
agent's own edits in the checkout the screens show trigger it: not a sub-agent's (its own turn, as the done-check), nor
one made in another checkout. Its report is brief: one line per screen for the owner; for the agent, also the
innermost changed regions and every unexplained one (a region holding a changed one changed because it holds it), with
`sieve visual diff` for the rest.

## 5. How a capture is taken (decided by V0)

A hidden headless Chrome or Edge driven through its DevTools protocol with Node's own WebSocket, no new package (V0,
§9: all of Sieve's app screens captured, about 2.5 s each); Playwright was the other option. It runs on the machine the
code is on (the Ubuntu PC for heavy work when it is back).

## 6. A picture the owner pastes

Read from the message's `image` part (or the saved path T3 adds), matched against the latest captures: which screen
(by look and by its text), then which region (a point, a box, or what the owner's words name), mapped to the capture's
regions at the same scale. The answer is the region's record. A match that isn't sure says so and offers the
candidates (V5). The picture is read where it already is (the transcript, T3's attachment); Sieve keeps its own copy
only if the owner promotes it to a reference (§§13, 16).

## 7. Evidence and staleness

A capture and its diffs are evidence about one observed visual state: an exact commit plus the comparison context of
§15; once core change 3 exists, "the visual work is done" needs a capture after the last change to code drawing that
screen, its diffs shown, and nothing unintended left unexplained. Evidence goes stale when the code drawing its
regions changes (SemAtlas links), and also when the declared data, the state steps, the viewport and theme set or the
renderer it relied on change (§15): it is then stale or not comparable, never silently reused. The same question the
parked research asks of evidence in general.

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
| V3b | What must a comparison context hold? (§15) | the same commit, one input changed at a time: other app data, other theme, other viewport, a live versus a frozen clock, animation running versus paused; each pair also captured with nothing changed | the commit alone as the context | a pair the context calls comparable differs beyond V3's noise (an input is missing from the context); or a recorded field never moves a pixel on any screen (the format is bigger than it needs to be: that field stays optional) |
| V4 | Does the regional diff catch unintended change? | planted leaks (a shared style edited for one screen alters another) and clean changes | whole-page pixel diff | misses planted leaks the baseline catches, or flags clean changes more |
| V5 | Can a pasted screenshot be matched to its screen and region? | real pasted screenshots and new ones at other sizes, each with the region meant | — | names the wrong screen with confidence |
| V6 | Are model descriptions of a change reliable enough to show? | planted changes with written ground truth; Claude and GPT through the cliproxy (images checked to work) | the structural diff's own words | adds wrong claims more than real ones |
| V7 | Can a change caused by data alone be attributed, and at which level? (§§12, 15) | on a copy of Sieve's app state, code unchanged: change one data entry the app draws from (a bucket item's status, a rule's `enabled`) and, in the same step, an irrelevant change (another entry this screen doesn't draw, a stylesheet rule for another screen); capture before and after. Then reproduce: apply only the data change to the earlier state, and revert only it from the later state, capturing each | code-only attribution (V2), which can only say "no code changed"; co-change alone, which names both changes | the region change is put down to code; or either change is called the cause without the reproduction; or the reproduction credits the irrelevant change or misses the real one; or a data change that wasn't fingerprinted is explained instead of reported as not observed |
| V8 | Can the running app say which data fed a region, and how often is a traced dependency not the cause? (§12) | in a throwaway worktree of the app, mark rendered elements with the data entry they show (e.g. a bucket item's id); compare with matching the region's text against the data; on V7's cases, count traced dependencies that co-changed but didn't cause the region's change (e.g. a traced value that feeds text when the colour moved) | text matching alone | traced links are wrong on a checked sample, or no better than text matching. Reported either way: how often "dependency traced" would have been read as cause |
| V9 | Does a clean diff ever pass as "looks as intended"? (§13) | a capture taken as a stand-in reference, then a planted regression, then two further captures of the regressed screen | — | anything counts the clean diff between the two regressed captures as evidence the screen is right, or misses that both differ from the reference |
| V10 | Does masking keep sensitive content out of what is stored and sent? (§16) | a test screen with planted fake content (a string matching Sieve's secret pattern, a fake email, a fake customer name), some in regions declared masked and some not; capture, store, crop as for a model, and write the record. Fake data only; nothing goes to a model in the test | no masking | any masked content can be read in a stored image, a crop, the structure's text or the record. Reported either way: how much undeclared planted content got through, which decides whether masking by declaration is enough |

Results, part 2 (region identity and diffs). Captures of Sieve's own app at 1440x900 in headless Chrome 158, each
commit served by its own build from a throwaway worktree on its own port, against one frozen copy of Sieve's state
(never the running app on 7341).

- **V1 Result (2026-11-26).** Seven labelled cases (test/fixtures/visual-cases.json) from seven commits of
  packages/app/src/ui history: the desktop redesign (Check, Extensions, Models screens), folds becoming cards (Buckets),
  a tab inserted (Skills), a side-bar layer inserted (Check), everything moved down 23 px (Extensions). 367 regions
  labelled by hand, by reading both captures' regions, before the rule was written: the later region each one is, or
  gone, or ambiguous. Four cases (238 labels) tuned the weights; three (129) were held out. A first guess scored 234 of
  238 tuning labels; a search over six weights on the tuning cases reached 236 (83 settings tie; the one nearest the
  first guess kept), and scored 121 of 129 held out. Then a made-up test written before scoring (a list item put in
  front of others) still failed, so the first text inside a row or card became a signal (tuning unchanged for every
  weight from 0 to 5; 2 kept): 126 of 129 held out, no longer blind. V4 then changed two things (below); the final
  rule: **tuning 236/238 (99%), held out 125/129 (97%), all 361/367 (98%)**. Baselines on all 367: structure alone
  (unique test id or element id, unique role and name, then the same place in the tree) 295 (80%); position alone (most
  overlapping box) 181 (49%); pixels alone (most alike crop at the same size) 200 (54%). Regions continued as one a
  person says differs: rule 2 (a row's value taken for the row now at its old place, a footer taken for the new side
  bar), structure 12, position 54, pixels 29. The rule's other misses: 3 needlessly ambiguous (two items of identical
  fallback lists in the redesigned Models screen; a fold's count text that became a card's) and 1 pair of identical list-marker copies paired in order where the label said
  ambiguous. Known limit: a row whose value text moved to another row with the same value can be followed by the value.
- **V3 Result (2026-11-26).** The same commit captured 5 times, 8 screens: **32 of 32 pairs byte-identical, no channel
  ever differed**: noise is zero on this PC, so the pixel tolerance is 0 and a one-pixel change shows. The first run
  wasn't: every pair differed by 93-562 pixels, all in one place, the health strip's "visual: captures" count, because
  the captures went into the same state the app reads; capturing changes what is captured. With the store kept apart,
  zero. Headed capture wasn't measured: the capture runs headless only (a visible window is against the hidden-process
  rule).
- **V3b Result (2026-11-26).** The same commit, one input changed at a time, against the first V3 capture, 8 screens:
  **viewport** 1280x800 changed the picture's size; **colour scheme** light changed all 1,296,000 pixels on every screen,
  and dark changed none: with no scheme declared the headless browser follows the machine's (dark here), so the capture
  now records the scheme the page saw; **data** (a goal settled in the state copy) changed 168 pixels on Buckets only,
  0 elsewhere; **clock** held at 2026-01-01 or 2026-06-01, or live: 0 pixels; **animations** left running: 0; **Edge
  158 instead of Chrome 158**: 0. Required for comparable: viewport (with scale) and colour scheme. Code and declared
  data are the change under study (named, not held against the diff); the rest is noted when it differs. Not varied, so
  unknown: the state's steps, the user, the fonts, the platform.
- **V4 Result (2026-11-26).** Two planted leaks and two clean changes to the app's stylesheet, meant for one screen,
  each built and all 8 screens captured, against an unchanged base: (1) `th, td` padding 5 to 9 px "for Extensions":
  the whole-page pixel diff flagged Extensions, Settings and Models (58,391 and 65,209 pixels on the two leaked
  screens); the regional diff flagged the same three, named the changed regions, and also the Rules screen, where 63
  regions inside a closed fold moved with 0 pixels changed (seen only in the structure); (2) `h3` 1.1 to 1.25 rem "for
  Extensions": both flagged Skills (16,207 pixels); the regional diff named 56 regions and the property (font-size
  16.5px to 18.75px); (3) the numbers column's weight (Extensions only) and (4) the first Settings column's width
  (Settings only): both methods flagged only the meant screen. **No leak the baseline caught was missed; no clean
  change flagged more.** Two faults in the rule found on the way and fixed, each with a test: identical copies (the
  browser reports each list marker twice) were called ambiguous on every capture, so unchanged screens listed regions
  gone and appeared; now as many copies at one place are paired in order, said so in the record. And rows pushed below
  the shot came back under new ids; now an id gone earlier is given back to a region that returns ("came back, last
  seen in ..."). Known limit: regions inside a closed fold have boxes but no pixels, so their structure can change
  unseen.

Results, part 3 (region -> code).

- **V2 Result (2026-11-26).** Sieve's app at `main` e8d6f41e, served from a throwaway worktree against a frozen copy
  of Sieve's state (never the app on 7341), 8 screens at 1440x900, two ways: Vite's development build (React 18.3.1
  records `_debugSource`; the capture copies it onto each element) and a production build with Sieve's build step
  (`extensions/visual/source-plugin.cjs`, a Babel plugin writing `data-sieve-source` onto each JSX element). Regions in
  the shot drawn by JSX (all but html, head, body and #root, which index.html draws): development 1,637, build-step
  1,628. **With a source location: development 1,529 (93.4%), build step 1,514 (93.0%).** Every region left without
  one in the development build is a `::marker` (108: list markers the browser draws, not elements); the build step
  also misses 6 headings that `Fold` draws through a variable tag (`<Heading>` with `Heading = "h2"`), which a plugin
  can't tell from a component, so 6 of 1,520 elements (0.4%). Every region with a source got a SemAtlas unit at the
  capture's commit (1,529 and 1,514). **Checked:** every build-step source names a line whose text at that column
  opens the region's own tag (1,514 of 1,514); the 1,514 regions with a source both ways name the same file and line
  every time (React's column is 2-6 less than the plugin's for 381 of them, the line the same), and 30 regions drawn
  at random, checked by hand against their lines, were all right. **Baseline, text and class-name matching** (the
  region's own text, else its class names, in the UI's files) on the same 1,529 regions: one candidate for 503
  (32.9%), of them 484 the right line and 19 the right unit on another line, none wrong; several candidates for 620
  (40.5%), none for 406 (26.6%). So exact links: **source 100% of elements, matching 31.7%**; matching is never wrong
  when it is sure, but it is sure for a third. Cost of the build step on Sieve's app: the script bundle 175.4 to
  199.0 kB (56.99 kB gzipped against 54.72, +4%). The fail condition (most visible regions with no exact link, or
  wrong units on a checked sample) didn't happen. Captures of `sieve app` today carry no sources (its production
  build doesn't run the step), so `sieve visual where` gives guesses there until the app is built with it.

Results, part 4 (references and pasted pictures, §§6, 13). Sieve's own app served by a throwaway worktree on port 7352
against a frozen copy of Sieve's state, captures kept in a store of their own (never the running app on 7341, never
this repo's store).

- **V9 Result (2026-11-26).** Check and Extensions captured; each capture proposed as a reference for all its regions
  (87 and 135); `compare` before any confirmation: "proposed ... counts for nothing", "No approved appearance on record
  for any of the 87 regions". A stand-in for the owner's yes (a confirmed read-back record naming each reference, in
  the experiment's own store only, labelled a stand-in) approved them. Planted regression: `h2` font-weight 720 to 400
  in the app's stylesheet, rebuilt; each screen captured twice more. `diff` between the two regressed captures: "0 of
  1296000 pixels changed ... Nothing changed" on both screens. `compare` on the later one names the earlier as
  identical and "Not counted", and says **"Differs from what was approved in 8 regions. Not as intended."** on both
  screens: the h2 (font-weight 720 approved, now 400, observed; 511 and 929 pixels, measured) and its 7 ancestors
  (pixels); `compare` on the earlier regressed capture says the same. **Nothing counted the clean diff; both regressed
  captures were found to differ.** One fault found on the way and fixed with a test: on Extensions, the 7 ancestors
  reach below the shot, had no crop and were "as approved" on their structure alone though pixels inside them had
  changed; now the part inside the shot is compared and "as approved" needs the pixels. A second, found by putting
  V9's question to part 3's done check once merged: a claim that the screen looks right passed once any capture
  followed the change (its change explained by the stylesheet edit), though that capture differed from the approved
  reference; now the done check finds such a claim lacking, naming the regions, and a merely proposed reference
  counts for nothing there (test in `visual-code.test.ts`).
- **V5 Result (2026-11-26).** 23 pictures, each labelled by hand from looking at it before scoring (the screen, and for
  14 a point and the region meant): 15 real screenshots of the app taken in T3's preview, a real headed browser in the
  light scheme, at window sizes 800x1000 to 1600x900 and saved by T3 at scales 0.8 to 1.6 (8 of Check, as hash-only
  navigation didn't reload, and one each of the other 7 screens); 4 crops of them, as a paste of one card or table
  would be; one screenshot the owner pasted on 2026-11-25 (Check, an older version of the app, dark); a crop of the
  navigation only (on every screen: "not sure" or Check is right); and 2 pictures not of Sieve (example.com, a T3 error
  screen). Matched against 8 captures (1440x900, dark, headless Chrome). The first rule failed: **1 wrong screen named
  with confidence, 0 right**; even example.com "found" 12 landmarks of one screen. Causes shown and fixed, each with a
  test: landmarks were whole element boxes (a 350 px cell holding one word), now cut to their ink; wrapped text reflows
  and set the scale wrong, now single lines only; the scale was settled from too few shared landmarks (6), now from
  all, refined between steps, and only when two or more are found; with the scale unsettled, every scale is searched
  and chance hits add up, so more weight is needed to be sure (3, not 2). The threshold for a found landmark (0.9, not
  0.8) was set on these pictures, so they aren't held out. Final: **0 wrong screens named with confidence; 12 of 20
  Sieve pictures named right and sure, 8 "not sure" with the right screen first in 7; both non-Sieve pictures and the
  navigation crop "not sure"; the region meant found for 9 of 14 points**; about 3 s a picture. Without counting a
  match with light and dark swapped, nothing at all was found (0 of 20): the captures were dark and the browser light.
  A looser bar (sure when the next screen has under 2/3 of the weight, not 1/2) would name 15 right, still 0 wrong; not
  taken, as it would be tuned on the same pictures. The owner's older paste stays "not sure" (Check first, weight
  1.38): the app changed since. Pictures in model calls weren't used (`models.images` stays off), so "with and
  without" model help wasn't measured.

Results, part 5 (masking, retention, automatic capture, events).

- **V10 Result (2026-11-26).** A test page (`test/visual-masking.test.ts`) served locally and captured in headless
  Chrome at 800x700, with planted fake content: in six declared masks, a string Sieve's secret pattern matches (in a
  box with rounded corners), another in an input's value, a fake email with a text shadow, a fake customer name in an
  inline span, a picture (bright green and magenta) with the name in its alt text, and a `::after` text with its own
  colour; outside any mask, a third secret, a second email and a second name. Nothing went to a model. **With the
  first mask the test failed twice:** the rounded corners left the page's white in the masked box, and, once that was
  fixed, the masked picture was still drawn in full colour (the mask hid text by colour, which a picture doesn't
  have). The mask now makes a masked element one black box (no rounding or shadow, everything inside it and its
  pseudo-elements hidden, and what still paints turned black by a filter). Then: **all 6 masks applied, every masked
  box uniformly black (one colour, 0,0,0) in the stored picture, and in the crop a model would get of every one of the
  page's regions; no masked string, nor any of its words of five letters or more, in any file of the visual store**
  (the picture, the regions, the capture record, the event log, the identity map) or in any crop's bytes; masked
  regions' text and names are kept as `<masked>`. **Undeclared planted content: 3 of 3 got through.** The secret was
  redacted from the structure's text by Sieve's secret pattern but drawn in the picture; the email and the name were
  readable in both. So masking by declaration is enough only for what a repo declares: anything undeclared reaches
  the store as pixels (and as text unless the secret pattern catches it). Automatic capture stays limited to declared
  screens run against the data the repo declares, never `real_data` screens; a detector for undeclared content isn't
  built (no picture goes to a model unless a repo switches it on, and the store is the state folder's). On this
  result `visual.auto_capture` was switched on for Sieve's own repo, whose app shows Sieve's own state, not user or
  customer data.

Results, part 6 (origins beyond code, the reproduction, the described diff). Sieve's app from the part 6 branch's
build (for V8 also a build from a throwaway worktree), each on its own port against a copy of this repo's real bucket
state (`app-state/buckets`), never the app on 7341; 1440x900, headless Chrome; code unchanged throughout (one commit).

- **Entry ids (§12; 2026-11-26).** Labelled cases (`test/fixtures/visual-entry-cases.json`): 12 cases, 54 labels,
  each labelled by reading its diff before scoring: four pairs of consecutive versions of this repo's tracked JSON
  (`.claude/settings.json` three times, `.sieve/config/settings.json`) and eight constructed (a hook group put in front
  of an edited one; records without ids put in front, replaced by an unrelated one, reworded, swapped; a viewport
  resized; an entry of another shape at the same place; entries with ids moved, changed, removed). The first rule
  (a place in a list compared by exact leaf values) called the hook entries of three real commits new entries when one
  command string gained a word; now a leaf path both have counts half for being there and half by how alike its
  values are (shared words for text, closeness for numbers), over the smaller entry. Every label is met for a
  same-place threshold from 0.7 to 0.9 and a moved one from 0.7 to 0.8 (kept: 0.8 and 0.75); baselines: the key path
  alone 46 of 54, equal content alone 21 of 54. On real data: one id filed twice in the questions bucket (122 items)
  had taken the id field away from all 122; now only the two sharing it are named by their place (tested). The
  duplicate id in the bucket is a fault of its own, not fixed here.
- **V7 Result (2026-11-26).** Case A: one drawn entry's text lengthened (a commitment, c-bd762203) and, in the same
  step, two irrelevant changes: another drawn row's `history` appended (a field the screen doesn't draw, c-9a30ed29)
  and a settled row's text edited (settled rows aren't shown, c-a52b541d). `sieve visual diff buckets`: comparable;
  co-changed: those three entries, by key; 92 region changes (30 structural, 1 gone, the rest pixels), every one
  "cause not shown": on the unchanged build all co-changed only (15 with an inferred tie), on the marked build (V8) 21
  dependency traced and the rest co-changed only. Code-only attribution (V2's baseline) has nothing to say: no code
  changed. `sieve visual attribute buckets`: 8 states, each served by its own throwaway server; the earlier and later
  states rebuilt from the declared data alone show 110 region changes and reproduce all 92 of the real captures';
  c-bd762203 **causally demonstrated** for 109, c-9a30ed29 and c-a52b541d for none. The diff afterwards: 92 of 92
  "causally demonstrated: ... c-bd762203 ...; 2 other co-changed origins not shown to cause it". Case B: a new entry
  put first in the bucket (c-0000beef) and another drawn row's `history` appended (c-38842f78): the new entry
  demonstrated for 136 of the reproduction's 140, the history for none (one direction only for 3 regions, the copies
  of an `[ id ]` label the identity rule calls ambiguous); the diff afterwards: 114 of 117 demonstrated, 3 left at
  co-changed or traced, "cause not shown" (those ambiguous copies: V1's known limit). A data change that wasn't
  fingerprinted: the same pair with only `decisions.json` declared gave all 92 region changes "unexplained: no code
  and no declared data changed", nothing explained. The same results on both builds. **The fail conditions didn't
  happen:** nothing was put down to code, nothing called the cause without the reproduction, the reproduction credited
  neither irrelevant change and missed no real one, and the unfingerprinted change stayed unexplained.
- **V8 Result (2026-11-26).** In a throwaway worktree the bucket row (`<li>` in `Buckets.tsx`) was given
  `data-sieve-entry={item.id}` (one attribute; the script bundle 175.43 to 175.46 kB). On case A's first capture (247
  regions in the shot, 1,020 entries in the declared data): 129 regions lie inside a marked row and are traced to its
  entry; checked against the row's own `[ id ]` label, **129 right, 0 wrong** (and 8 sampled regions read by hand
  against their entries' text). Text matching alone on the same regions (the marks taken off): 78 are containers with
  no text of their own, for which it has no answer; of the 51 with text, one candidate for 30 (all right), several for
  20 (the right one among them), none for 1. Exact links: **traced 129 of 129, text matching 30 of 129**; text
  matching was never wrong when it gave one candidate. How often "dependency traced" would have been read as cause: of the 32
  region changes traced to a co-changed entry in V7, **12 (case A: the row below moved because the row above grew;
  its own `history` co-changed and is traced) were not caused by it**, and 1 more (case B) was left undemonstrated by
  the identity limit above. What it would take for Sieve's app to ship the marking: that one attribute on `ItemRow`
  (and the like on the rules, skills and sessions rows if wanted), in `packages/app`. Not done here: the app's real
  build is unchanged; whether it ships is the owner's call.
- **V6 Result (2026-11-26).** A test page (a card with a heading, a paragraph, a list, a picture, a badge, a link and a
  button) at 600x400, 11 planted changes and a control, each with its ground truth written before running; each pair
  captured, the structural diff made, then the described diff twice from Claude Sonnet 5.5 and twice from GPT-6.2 Sol
  through Sieve's `callRole` and the cliproxy (settings switched on in memory for that scratch run only). Scored by
  hand: a claim is right when the ground truth or the structural diff shows it (positions within 2 px), wrong when it
  says something changed that didn't or gives a wrong value. **The structural diff** said 8 of the 12 truths (7
  cases), nothing wrong; for a drop shadow, an underline, a picture's shape and rounded corners it says only "N pixels
  changed" (those styles aren't kept, and a picture's content isn't structure). **Claude:** 42 claims, 40 right, 2 wrong
  (the button's blue "slightly darker" once its corners were rounded, both runs); every truth said in both runs; 8
  right claims the structural diff doesn't make (the four changes it can't see, twice). **GPT:** 43 claims, all right;
  every truth; the same 8 added. The fail condition (more wrong claims added than real ones) didn't happen: 2 against
  8, and 0 against 8. The control reached no model (with nothing changed nothing is sent). Limits: one small synthetic
  page, two runs each. On this result a repo may switch the described diff on (`visual.described` with
  `models.images`); the default stays off, and this repo leaves it off (pictures don't go to models here, §16).
- **Real use: a real data-only change (2026-11-26).** The Buckets screen of this repo's running app captured (read
  only) before and after a reading pass filed one new commitment, with the part 6 build's command run for the main
  checkout (`--project`), so the capture's checkout and commit are those of the app serving it. `sieve visual diff
  buckets`: comparable; co-changed: exactly one origin, `.sieve/state/buckets/commitments_tasks.json
  items[id=c-af79c1a0] (appeared)`; 21 region changes, every one "co-changed only, cause not shown" (the app's real
  build carries no marks). Five of them were the health strip's counts ("meaning: units described" 2192 to 2049,
  "visual: captures" 61 to 62), which no bucket entry can cause. With `visual.reproduce` declared for this repo,
  `sieve visual attribute buckets` (4 states, throwaway servers): the new commitment causally demonstrated for 16 of
  the real changes; the 5 health-strip changes not reproduced from the declared data, and the diff now says so on each
  ("the reproduction att-5d7b0def didn't reproduce it from the declared data: its cause is something undeclared or
  held fixed"): their real sources, the meaning and visual stores, aren't declared data of the screen. Two faults
  found on the way, each fixed with a test first: code origins counted every recorded change in the state, including
  this worktree's edits, for captures of the main checkout's app (57 "co-changed" origins on the first try; now only
  changes made in the capture's own checkout count); and a change the reproduction didn't reproduce read only "cause
  not shown". Captures taken from a worktree of an app another checkout serves record the worktree's commit; that
  mismatch is older than part 6 and not changed here.
- **Real use: the described diff (2026-11-26).** The described diff on V7 case A's pair of the real Buckets screen (a data-only change),
  a scratch run: Claude said the row's text grew from two lines to three with the added words quoted, and that its
  quote, author line and the deferred row below moved down "about one line"; GPT the same in three sentences; nothing
  wrong in either. It found a fault first: with 92 changed regions the one box shown was the whole screen, because the
  page's containers widened it; the box is now around the smaller changed regions only (1112x392 there; tested).

## 10. Beyond web UIs

The same model with other capture: for Blender, a screen is a camera view of a scene at a frame, regions are the
scene's objects (with their boxes in the render), structure is the scene graph read through Blender's Python, and the
pixel and structural diffs carry over (Blender 5.1 is on this PC). Animation adds frames; games add states reached by
scripted input. Not first; in scope.

## 11. What this does not claim

A matching pixel diff isn't "the UI is right": it says nothing changed, not that it is what was wanted; only a
comparison with a reference the owner approved speaks to intent (§13), and even that says "matches what was approved",
not that it is good. An inferred origin is a guess and labelled so (§12); an origin that changed at the same time, or
one the region was traced to depend on, isn't shown to be the cause until a controlled reproduction shows it (§12). A
diff between captures that aren't comparable isn't evidence of anything but difference (§15). A hash of a capture
isn't privacy (§16). A model's
description is judgement. A clean record says who changed what and why, never that it looks right. Captures cover the
declared screens and states only; anything undeclared is unknown, and said so.

## 12. Visual-to-origin links, not just visual-to-code

A region can change though no code that draws it changed: a schema entry, a config field, a database value, a theme
token or an asset changed instead. A region is linked to **every origin** that feeds it, not only code.

**What exists (checked, code):**

- The change record snapshots every file git tracks, whatever its type, so a change to a JSON config, a schema, a
  stylesheet or an asset in the repo is recorded and tied like code (`parts/changes.ts:5-11`); a new binary is kept
  only as its size and blob id (`changes.ts:40-42`).
- SemAtlas gives units only to TypeScript/JavaScript and Python (`atlas/units.ts:4-11,59-65`); any other file is one
  file-level id (`atlas/units.ts:11`, `atlas/map.ts:505-511`). A link says "rules.json", never "the rule
  `edit_with_tools` in it".
- Not seen at all: anything git ignores or outside the project (`changes.ts:35,133-134,1084-1108`), which includes
  Sieve's own state (`.sieve/state/` is ignored, `.gitignore:4`, and left out of the warning, `changes.ts:1097`),
  databases, environment variables and runtime values.
- Some data entries already have lasting ids, without a change history in the change record: bucket items (id
  `reading.ts:1153`, each with its own status history, `reading.ts:103-113`) and rules, merged across layers by id
  (`config.ts:201-214`; `config.origin`, `config.ts:168`, says which layer set a value now, not when).
- **The discriminating case is already here:** Sieve's own app draws most of its screens from data, not code
  (`packages/app/src/server/server.ts:91-141`): buckets from `.sieve/state/buckets/*.json` (`api.ts:108-134`), rules
  from the merged `rules.json` layers and CLAUDE.md (`api.ts:136-205`), settings, models and sessions from config and
  state files (`api.ts:207-299`). A bucket item changing status changes the Buckets screen with no code change and no
  trace in the change record.

**Proposal:**

- **Origin kinds:** a code unit (SemAtlas); an entry in a structured file the repo tracks (a JSON or YAML entry, by
  its own id field where it has one, else its path of keys); a whole file (a stylesheet, an asset, an unparsed
  schema); data outside the repo (a state file, a database row, remote config, an environment value); runtime only
  (time, the user, randomness), which can't be an origin on record and is named as such.
- **A tie and an attribution are kept apart** (revised for the owner's follow-up comment: an earlier draft said
  recorded and traced links "explain a change as fact", which overstated the evidence). A **tie** says a region may
  depend on an origin: *traced* (the running app reported the code or data that fed the element: React's source
  location for code, V8 for data) or *inferred* (the region's text or values match a data entry, or a model's guess;
  offered as guesses, as the `meaning` extension's are). An **attribution** says how far one particular change is put
  down to an origin, at three levels, always labelled, never merged:
  - **co-changed**: the origin changed between the two captures (in the change record for tracked files, by its
    fingerprint for declared data) and the region changed. Only co-change: a stylesheet and a data value may change
    together, and the region may depend on neither.
  - **dependency traced**: co-changed, and the region is traced to depend on the origin. Still not cause: the traced
    value may not feed the property that moved.
  - **causally demonstrated**: a controlled reproduction shows it: applying only that origin's change to the earlier
    state reproduces the region's change, and reverting only it removes it, with the concurrent changes left in place
    (V7). Only this level says "caused".

  For code, SemAtlas's link "this change wrote these lines of this unit" is authorship of the code, recorded as fact
  about the code; for a visual change it is co-change (or dependency traced, when the region's source location points
  into the unit), not cause.
- **Entry ids for structured files:** a sibling identity rule to SemAtlas's, held to the same standard (schema,
  corrections, labelled cases): an entry continues across edits by its own id field, else by its key path checked
  against its content. In `src/visual/` first; whether SemAtlas itself should give data files sub-file units (useful
  beyond visuals, e.g. linking a rule edit to the rule) is a choice for the owner.
- **Data sources are declared, not guessed,** as screens are (§2): a repository names for each screen the data it
  reads (files, a read-only database query, an endpoint). Each capture records a fingerprint of each declared source;
  where the source is readable, an entry-level diff between two captures' sources says which entries changed.
  *Assumption:* a read-only query is enough for databases; nothing here reads a database yet.
- **Attribution never claims more than the evidence:** a region's change gets the highest level its evidence
  supports. Several co-changed origins with no reproduction are reported as such ("co-changed with X and Y; cause not
  shown"); an origin that wasn't observed in both captures (§15) can't be credited ("data source X not observed");
  with no co-changed origin at all, the change is **unexplained**. The unintended-change check (§3) covers data too: a
  region that changed with no code and no declared data changed points at an undeclared source (a dependency, the
  environment, time), and says so. A reproduction runs only on request or where attribution is the claim (a "done"
  claim saying this change did that), never by default.
- **New uncertainty, new experiments:** V7 (a change caused by data alone, attributed at the right level, with a
  reproduction against a concurrent irrelevant change) and V8 (whether the running app can report its data origins
  cheaply, and how often a traced dependency isn't the cause), in §9.
- **Built** (2026-11-26, part 6; `core-config.md`, "visual"): entry ids for JSON and JSON-lines files in the visual
  module (`origins.ts`; SemAtlas unchanged, its sub-file units still the owner's choice), with corrections and
  labelled cases; each capture's declared data kept, so two captures are diffed entry by entry; ties (traced by a
  source location or a `data-sieve-entry` mark, inferred by text) and the four levels per region in `sieve visual
  diff` and the event log; the reproduction on request (`sieve visual attribute`, `visual.reproduce`). Declared
  sources are files only: no database query or endpoint is read yet. V7 and V8 are in §9.

## 13. How it looked versus how it should look

A previous capture is evidence of **what the screen looked like**, not of **what it should look like**. Three things
are kept apart:

| | What it is | Says |
|---|---|---|
| **Capture** | the screen at an exact commit and state (history) | what it looked like then |
| **Reference** | an image, mockup or annotation the owner provided or approved, or a look-and-feel decision, linked to regions | what it should look like |
| **Current render** | the latest capture of the working state | what it looks like now |

**What exists (checked, code), and what a reference reuses:**

- Approval: a read-back the owner confirmed, and whether it stood at a given time (`parts/readback.ts:88-92`).
- Replacement: a confirmed read-back ends `replaced` or `withdrawn`, with `replaced_by`, and its items get
  `approved`, `dropped` or `replaced` with who and when (`readback.ts:22-42,127-147`); decisions are `current`,
  `superseded` or `rejected` (`config/buckets.json:79-83`), only the owner's words reverse the owner's decisions
  (`reading.ts:1218-1223`), and each status change is kept in the item's history (`reading.ts:1248`).
- Gap: a bucket item has no `superseded_by` field (`reading.ts:120-143`); the design of the buckets says a replaced
  decision links to the one chosen instead (`docs/design/buckets.md:27,90`), but the code holds that only as a
  `joined` link or text. A reference needs an explicit "replaced by".
- Staleness today: evidence is stale when a recorded change is newer than the run (`extensions/evidence/index.ts:507-529`);
  a SemAtlas link becomes history once every line its change wrote is replaced (`atlas/map.ts:994-1004`).

**Proposal:**

- **Kinds of reference:** a picture the owner pastes and approves (its region found as in §6); a mockup (compared by
  structure and described, never by pixels: a mockup isn't a render); an annotation (a region of a capture with the
  owner's words, "this should be blue"); a capture promoted to reference, only by a read-back the owner confirms
  naming it. Each covers named regions, states and viewports.
- **A reference's life:** *approved* only through the owner's confirmed read-back; *replaced* only by a later one,
  with `replaced_by`; *stale*, not wrong, when its regions' identity breaks (gone, split: V1) or the screen's declared
  states change. A stale reference is shown as stale, never dropped silently, and needs the owner's word to replace.
- **The evidence rule:** a diff against the previous capture answers "what changed"; a comparison against an open
  reference answers "how it differs from what was approved". "Looks as intended" needs the second, for every region a
  reference covers; a region with no reference has "no approved appearance on record", said so. A clean diff from a
  previously wrong screen is never evidence that it is right.
- **Assurance:** comparisons with a reference carry the same labels as §3 (measured, observed, judged), alongside
  the assurance and provenance labels the design already uses; none of them is a claim of quality.
- **New uncertainty, new experiment:** V9, in §9.

## 14. What the visual system exposes to conditional context delivery

**Since 2026-11-26:** conditional context was tested (research #564) and ended (d-3baa6504); its code is gone. What the
visual add-on exposes below (targets, the event log, `sieve visual record`) stays, for its own use.

The owner's review names a separate idea: conditional context and tag subscriptions an agent writes itself ("when
this toolbar, schema entry or region changes again, give me its last accepted appearance, the decision governing it
and its earlier regressions"). This design does not build it, and does not assume how it works.

**What exists (checked, code):** every mechanism that delivers context on a condition today is Sieve's own, keyed on
records Sieve files: the context before an edit (`parts/atlas.ts:453-490`, keyed on unit and file ids, once per id,
item and state per session in `atlas-shown.json`), the `meaning` extension's guesses (`extensions/meaning/index.ts:69-98`),
the decisions and commitments judge (`parts/standing.ts:347-350,395-405`), compaction repair (`repair.ts:1-28`), the
brief (`brief.ts:46,158-173`) and skill suggestions (`parts/skills.ts:60-68`). Nothing lets an agent register "when X
changes, show me Y": a search for subscribe, watch, trigger, notify and tag in `packages/` finds only unrelated text.

**Proposal: an interface, with requirements, for whatever builds the subscriptions:**

- **Targets** a subscription can name: a screen, a region (by its lasting id), an origin (code unit, data entry,
  file, declared data source), a decision governing a region, a reference.
- **Events** the visual system records, in order, each with the exact commit, state and capture: a capture taken; a
  region changed (pixel or structural, with its size); a region changed with no explained origin; a region differs
  from its reference; a reference went stale or was replaced; an origin feeding a region changed (known from the
  change record before any capture: "the toolbar's data changed").
- **Payloads**, by id, on request: the region's last accepted appearance (its open reference, else none, said so),
  the decisions governing it, its change history with earlier regressions (past diffs flagged unintended or against a
  reference), and its origin ties (traced or inferred) with each change's attribution level (§12).
- **Requirements:** ids that last (V1); events kept in an append-only log in the extension's store, readable by any
  other mechanism; payloads labelled with their assurance and link strength; a command that answers a record query
  (`sieve visual record <id>`, name provisional). Who writes subscriptions, where they live, when they are delivered
  and how they are deduplicated belong to that separate idea.
- No new experiment: the interface stands on V1 (identity), V4 and V9 (events), and V7 (origins).
- **Built** (2026-11-26, part 5): the log `visual/events.jsonl` (kinds `capture`, `region_changed`,
  `region_unexplained`, `origin_changed`, and `reference_differs`, `reference_stale`, `reference_replaced` for
  whatever holds references to write) and `sieve visual record <region>`, also the extension's answer `visual.record`.
  Until references exist, every region's approved appearance is "none on record".

## 15. What makes two captures comparable

The same commit can produce different pixels: other data, another signed-in user, another app state, viewport, theme,
fonts, browser or platform, the time, an animation's frame, a remote response. A commit alone doesn't say two captures
show the same visual state.

**What exists (checked, code):**

- A change records code state only: the checkout, a shell call's HEAD when it began, and the trees before and after
  (`parts/changes.ts:100-155`), of the files inside the project folder git tracks or would track; ignored and outside
  paths are only named as outside what it records (`changes.ts:134`).
- Evidence runs record when, the command, the folder and the scope, with no commit, tree or other input
  (`extensions/evidence/index.ts:37-57`); a run is stale when a recorded change is newer (`:507-529`): an order in
  time, not a comparison of inputs.
- SemAtlas's maps are per checkout (`atlas/map.ts:100-104`). Nothing in Sieve records the non-code inputs of an
  observation today.

**Proposal:**

- **A comparison context recorded with each capture,** kept as small as V3b and V7 allow. Starting candidates, each
  marked *observed* (a value or a fingerprint), *declared, not observed* (it couldn't be read this time) or *not
  controlled* (known to vary: the clock, remote responses, animation):
  - code: the checkout, the commit, and the working tree if it had uncommitted changes;
  - declared data sources: their fingerprints (§12);
  - the state reached: the screen's declared steps, and the user or role it ran as (by a name, never credentials);
  - viewport, device scale, theme and colour scheme;
  - renderer: browser and version, headless or not, platform, a fingerprint of the fonts present;
  - steadiers applied: animations paused, the clock frozen, remote calls stubbed, or not.
- **Three answers when two captures are put side by side:** *comparable* (every field the comparison relies on is
  observed and equal, apart from the change under study); *comparable with gaps* (some inputs weren't observed: the
  diff is shown with them named, "data source X wasn't read; the change may come from it"); *not comparable* (a
  relied-on field differs: another viewport, another user): shown side by side, never offered as evidence.
- **No exact explanation with a missing source:** while a relied-on input wasn't observed in both captures, the
  attribution can't rise above what was observed (§12), and an unexplained change stays unexplained.
- **Staleness covers more than code** (§7): evidence goes stale, or not comparable, when any field it relied on
  changes.
- **No snapshot format locked in yet:** the fields above are candidates. V3b (same commit, one input changed at a
  time) and V7 (code unchanged, data changed) decide which ones move pixels on Sieve's own app; only those become
  required, the rest stay optional notes.

## 16. Capture boundaries and sensitive content

Automatic captures and pasted pictures can hold credentials, personal or customer data, or other content that
shouldn't be kept for ever or sent to a model. Sieve's text records redact secrets, but nothing protects image bytes,
and a hash is an id for identical bytes, not privacy.

**What exists (checked, code):**

- Text redaction is a pattern over text: the action and change records pass text through `redact` with the
  `systems.secret_value` pattern before writing (`parts/record.ts:19-23`; `parts/changes.ts:987-988,1010,1175`). It
  can't see inside an image.
- Binary content isn't kept: new binaries are left out of the snapshot store, with a stand-in naming size and git
  blob id (`changes.ts:40-42,348-379`). The store can be cleaned while the records keep their blob ids (`cleanStore`,
  `changes.ts:1764`; `sieve store --clean`): Sieve already keeps an audit record apart from the bytes.
- Nothing in the state folder expires; it is kept until cleaned by hand. It is git-ignored (`.gitignore:4`), on the
  machine only, and readable by whoever can read the user's files: it has no access control of its own.
- Text sent to models (the reading pass, the judges) isn't redacted first (`reading.ts:543,648,707`; `redact` is
  called only in `record.ts` and `changes.ts`); it goes to the local cliproxy, which forwards it to the owner's
  subscriptions.
- A pasted picture is already in Claude Code's transcript, and in T3's attachments folder: a copy in Sieve would be a
  third.

**Proposal: a policy boundary, kept small:**

- **Scope:** only declared screens and states (§2), run against the data the repo declares for captures (test or
  sample data where it has them). A screen declared as showing real user or customer data isn't captured
  automatically, only on request.
- **Masks before the shot:** a repo declares regions to blank (by role, test id or selector: password fields, tokens,
  emails, names). They are blanked in the page before the screenshot, so they never reach the store, and the capture
  records which masks were applied. Text read from the structure (names, text content) goes through the same `redact`
  as other records.
- **An audit record apart from the bytes:** every capture leaves a record (screen, context, region ids, hashes, diff
  numbers, masks applied). Image bytes are kept apart, for as long as the repo sets, and those an open reference or a
  claim cites stay until that ends. Bytes can be deleted without breaking the record, as `cleanStore` does for
  snapshots; a record whose image was deleted says so.
- **Pasted pictures** are read where they already are, and kept in the store only if promoted to a reference by a
  confirmed read-back (§13).
- **Who reads:** the store is as private as the state folder: on the machine, git-ignored, never committed, served by
  the app on 127.0.0.1 only. *Assumption:* enough for one owner on their own PCs; a shared machine would need more.
- **To a model:** no picture goes to a model unless the repo switches it on; then only masked captures, cropped to
  the regions in question. Described diffs (§3) are optional for that reason.
- **Not claimed:** masks by declaration miss sensitive content nobody declared. V10 measures how much gets through,
  before any automatic capture, storage or model dispatch is switched on; whether a detector is needed comes from that
  result, not in advance.
- **Built** (2026-11-26, part 5): V10 passed after two faults in the mask were fixed, and 3 of 3 undeclared planted
  items got through (§9). Retention as `visual.keep_images` (default: every image kept) and `sieve visual clean`;
  citations in `visual/cited.jsonl` (a reference's while it is open; a claim's until a later claim on the same screen
  and viewport); removed images in `visual/removed.jsonl`, the records untouched. A model's picture of a region is the
  masked capture cropped to its box (`regionPicture`).

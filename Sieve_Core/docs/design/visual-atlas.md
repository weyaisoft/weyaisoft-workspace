# Visual identity: what agents can see changed (design, 2026-11-25)

**Status: a design for the owner to read. Nothing is built, installed or run** (owner, 2026-11-25: r-a92faa07 sets
the scope, r-1b577287 this document; each experiment and any build comes back as its own read-back).

## What it is for

Sieve lets agents check their work against the owner's decisions and rules, with who, what, where and why on record.
For code, SemAtlas gives every function a lasting id and links it to the approved items and changes that shaped it.
This does the same for **anything a user sees**: an agent changing user-facing visual work can see exactly what
changed visually, which recorded change caused it, who asked for it and why, and which decisions and rules govern
that part of the screen. Three jobs, all in scope (r-a92faa07):

1. **Point at a picture, get the record.** The owner (or an agent) points at a screenshot or a part of one; Sieve says
   which screen and region it is, which code draws it, and which decisions and changes are behind it.
2. **See visual change before claiming done.** An agent's change to visual work is captured and compared with how it
   looked before; the comparison is evidence tied to the exact commit, and a claim that the work is done needs it.
3. **Look-and-feel decisions held against the visual.** A decision about how something looks is linked to the region
   it governs, so a later change that alters that region is shown the decision before it lands, and the change is
   stopped or flagged until the owner's word replaces it.

Web UIs first; renders from tools such as Blender are in scope with the same model (§9).

## 1. How it maps onto what exists

| Code today (SemAtlas, `core-config.md` "SemAtlas") | Visual (proposed) |
|---|---|
| A unit: a function, class, method, file | A **visual unit**: a *screen* (a route in a stated state at a stated viewport) and its *regions* (the elements and components on it) |
| Parsed from source text | Captured: a screenshot plus the page's structure (element tree and accessibility tree, with each element's box), from a headless browser |
| A lasting id that follows the unit across edits, renames, moves; ambiguous or lost said with the reason | A lasting id that follows a region across versions, matched by structure, position and look; ambiguous or lost said with the reason, never guessed |
| Links: item ids and change ids, and the lines each change wrote | Links: the code unit(s) that draw the region (by SemAtlas id), and through them, and directly, the items and changes |
| `sieve where`, `sieve governs`, before-edit context | the same questions for a region, a screen, or a point on a picture |
| Corrections, recorded with who and why | the same, for a wrong visual id or link |
| A labelled case set and `sieve atlas eval` | a labelled visual case set, scored the same way |
| Line origins: which change wrote each line | Region history: which change last altered each region's look or structure |

The standard SemAtlas was rebuilt to (owner, 2026-11-23, d-2aab4ebc) applies unchanged: one job, versioned schemas
checked on every read and write, correctable by recorded corrections, easily evaluated, no caps.

## 2. Visual units and their ids

- **Screens are declared, not guessed.** A repository lists what to capture in its layer: each screen's route, the
  steps that put it in the state to capture (e.g. "open the Rules page, expand the first rule"), and the viewports.
  Capturing what the agent's change could affect is then a lookup, not a crawl. Suggesting screens from the app's
  routes is a later convenience, marked as a suggestion.
- **Regions come from the structure**, not from cutting up pixels: every element with a box on screen, grouped by
  component where the framework says so. A region's own picture is the screenshot cropped to its box.
- **Identity rule**, like SemAtlas's: a region continues across versions when the structure says so (same role and
  accessible name, same test id or key, same place in the tree), checked against position and look; a region that
  moved, was restyled, or was renamed is followed when enough of those agree, and said "moved", "restyled" or
  "renamed"; copies and splits are ambiguous; a region with no continuation is lost. Which signals count and their
  weights are settled by experiment V1, measured on labelled cases, not chosen in advance.

## 3. Links: from a region to code, decisions and changes

- **Region → code.** In a development build, React records where each element was written: React 18 attaches the
  source file and line to each component (`_debugSource`, development builds only; Sieve's app is React 18.3.1).
  A region's file and line go to `sieve governs file:line`, which gives the SemAtlas unit and everything linked to it.
  Where a framework records nothing, a build step can add the source location to each element as an attribute; where
  neither exists, a match by text or class name is a **guess**, marked as one, as the meaning extension does. How much
  of a real screen is reached exactly is experiment V2.
- **Region → decisions and changes.** Mostly through the code: the items linked to the units that draw a region govern
  it. Directly, when the owner names a region ("this button", on a screenshot): the decision is linked to the region's
  id, and holds even if the region is later drawn by different code.
- **What SemAtlas keeps and doesn't.** As now: ids, links and history. Reasons, approvals, who said what stay in the
  change record and the buckets.

## 4. Visual diff: three kinds, kept apart

| Kind | What it says | Assurance (`law-driven/04` §4.1) | Known limits |
|---|---|---|---|
| **Pixel** | which pixels of a region changed, by how much | measured | rendering differs by machine, browser version, fonts and headless mode: a baseline per platform, and the tolerance set from measured noise (V3), never guessed |
| **Structural** | which regions appeared, went, moved, resized, changed text, role or accessible name | observed | sees nothing the structure doesn't carry (a colour or an image's content) |
| **Described** | a model's words for what changed ("the Save button is now below the form") | judged | a vision model can be wrong; always labelled as judgement; never the only evidence for a claim |

Every diff is between two captures of the same unit at two exact commits, and is tied to the recorded change(s)
between them. Two derived checks matter most for agents:

- **Unintended change.** A region whose look or structure changed though no code the change touched draws it (a CSS
  rule that leaked to another screen). Shown to the agent before it claims the work is done. Whether this catches
  real leaks better than a whole-page diff is experiment V4.
- **Change against a decision.** A region governed by a look-and-feel decision changed, and the change isn't tied to
  an item that replaces that decision: shown before the edit (from the code links), and checked after the capture.
  The decisions judge's pattern (stop until the owner's word) is the model; whether it stops or warns is set per rule,
  like Sieve's other rules.

## 5. A picture the owner pastes

When the owner attaches a screenshot (as with the Check page this session), Sieve matches it against the latest
captures: which screen (by look and by the text on it), then which region the owner means (a point, a box, or what
their words name), mapped to the capture's regions at the same scale. The answer is the region's record: the code that
draws it, the decisions and changes behind it, and how it looked at earlier commits. A match that isn't sure says so
and offers the candidates. Experiment V5 measures it on real pasted screenshots.

## 6. When captures happen (the four moments)

| Moment | What happens |
|---|---|
| After tool | an edit to code that draws a declared screen marks that screen as needing a capture; nothing is captured mid-edit |
| On stop, or before a claim that visual work is done | the marked screens are captured at the working state and diffed against the last capture at HEAD; the agent is shown what changed, what changed that it didn't intend, and any region governed by a decision that changed |
| Before tool | before an edit to a component, the regions it draws and the decisions governing them (as the before-edit context does for code) |
| After a commit | the captures become evidence tied to that commit; earlier evidence for regions whose drawing code changed is marked stale |
| When asked | `sieve look <screen or picture>`, `sieve where`/`sieve governs` for a region, `sieve vdiff <screen> [from] [to]` (names provisional) |

Captures run in the background or on request, never blocking a tool call; every child process starts hidden.

## 7. Evidence, done-claims and staleness

A capture and its diffs are evidence about one exact commit and screen state. The evidence extension's claim check
gains a kind: "the visual change is done / looks right" needs a capture after the last change to code drawing that
screen, its diffs shown, and nothing unintended left unexplained. Evidence is marked stale when the code drawing its
regions changes, using SemAtlas's links (the same question the parked research asks for evidence in general: this is
that, for one discipline).

## 8. Where it sits (to be decided on evidence)

Leaning, open until the experiments: **visual identity as its own module beside SemAtlas, held to the same standard
and the same one-interface rule**, linking to SemAtlas only by code ids; **capturing, pixel and described diffs as an
extension** (`visual`), off in a new repository and switched on per repo, because it needs a headless browser and can
cost model calls, as the `meaning` extension does. The opposite choice (all in the core) would give every repository
browser dependencies it may not need. Decided after V1–V6, with the owner.

## 9. Beyond web UIs

The same model with other capture: for Blender, a *screen* is a camera view of a scene at a stated frame, regions are
the scene's objects (with their boxes in the render), structure is the scene graph read through Blender's Python
(names, transforms, materials, mesh counts), and the pixel and structural diffs carry over. Animation adds frames;
games add states reached by scripted input. None of this is first; all of it stays in scope.

## 10. Smallest experiments, before any build

Each would come to the owner as its own read-back (what runs, what it installs, cost, what would fail it). Sieve's own
app is the subject: it has a real history (9 commits to its UI, including the desktop redesign, d-dab6f6b1) and runs
locally.

| # | Question | Method | Baseline | Fails if |
|---|---|---|---|---|
| V1 | Does a region keep its id across real changes? | capture the app's screens at the commits in its UI history; label by hand, before tuning, which region at each commit is which (the visual equivalent of `atlas-cases.json`); score the identity rule | structure path alone; position alone; pixels alone | the rule is no better than the best single signal, or calls regions the same that a person says differ |
| V2 | Can a region be tied to the code that draws it? | development build of the app; for each visible region, read its recorded source location, resolve with `sieve governs` | text and class-name matching | most visible regions get no exact link, or links point at the wrong unit on a checked sample |
| V3 | How noisy is the pixel diff? | capture the same commit repeatedly, headless and not, on this PC (and the Ubuntu PC when back) | — | noise can't be told from a one-pixel real change at any tolerance; the tolerance is then taken from this, never guessed |
| V4 | Does the regional diff catch unintended change? | planted changes that leak (a shared style rule edited for one screen that alters another), plus clean changes | a whole-page pixel diff | it misses planted leaks the baseline catches, or flags clean changes more |
| V5 | Can a pasted screenshot be matched to its screen and region? | real screenshots the owner has pasted (and new ones at other sizes), each with the region they meant | — | the wrong screen is named with confidence; uncertain matches must say so |
| V6 | Are model descriptions of a change reliable enough to show? | planted changes with a written ground truth; a vision model through the cliproxy describes each diff | the structural diff's own words | its descriptions add wrong claims more than they add real ones |

What each depends on, to check before its read-back: a headless browser driver (Playwright's browsers are already on
this PC; Sieve has no dependency on it yet); a pixel-diff library or our own; whether the cliproxy passes images to
the models (not yet checked).

## 11. What this does not claim

A matching pixel diff isn't "the UI is right": it says nothing changed, not that what is there is what was wanted. A
model's description is judgement. A clean record says who changed what and why, never that it looks right. Captures
cover the declared screens and states only; anything undeclared is unknown, and said so.

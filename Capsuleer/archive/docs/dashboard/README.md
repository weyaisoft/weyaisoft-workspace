<!-- trace: BRN-0042 REQ-0053 ARC-0025 IMP-0029 -->
# Project dashboard

A read-only HTML view of Capsuleer's planning and tracking records. The local server reads the source files;
there is no database or second set of progress checkboxes. No extra packages are needed beyond the traceability
validation environment (PyYAML).

## Run

From the repository root on Windows:

```bash
temp/traceability-venv/Scripts/python.exe scripts/docs_dashboard.py
```

On Linux, use `temp/traceability-venv/bin/python` instead. Open `http://127.0.0.1:8766`.
The desktop preview configuration is named `project-dashboard`. The server does not open a browser or a console.
`--port` changes the loopback port; `--root` selects a repository for tests. Stop the owning background process to
stop serving. Opening the HTML directly cannot read local YAML; use the server.

## Views

- **Overview:** first-release scope, delivery and test counts, active tasks and latest changes.
- **Plan:** ideas, requirements, architecture and delivery, with search and status/stage filters. Expand a row for
  its description, dependencies, downstream items, evidence, mapped files and revision history.
- **Active work:** every task in `memory.yaml`, including acceptance checks, blockers and recorded work.
- **Verification:** acceptance tests, recorded evidence, the CAS failure log and file traceability.
- **Documents:** every file under `PRD/`, the root records and entry-point guides, plus mapped Markdown guides
  outside private/tool/vendor directories. Markdown has a readable view and its original source; other text is
  shown verbatim. Archives are listed, not extracted or executed.
- **Decisions & history:** the complete changelog, decisions, reusable lessons and the remaining project context.

The page checks the files every three seconds while visible, and immediately when it becomes visible again.
Refresh checks on demand. Changed sources update the view without discarding filters, expanded rows or scroll
position. A document open in the reader refreshes too. Tabs support arrow keys, Home and End; Escape closes the
reader. No source content is treated as executable HTML.

## Dark mode and live charts

The sun/moon button in the top bar switches light and dark mode. The first visit follows the system theme;
an explicit choice is saved in this browser and survives reloads. If browser storage is disabled, the switch
still works for the open page. Both themes cover the document reader, controls, status badges and charts.

The overview charts refresh with the source files:

- **Delivery status:** implementation items grouped by their recorded status, excluding retired items.
- **Acceptance tests:** test items grouped by their recorded status, excluding retired items. Accepted does not
  mean passed.
- **Changelog by date:** verified changelog entries grouped by their recorded date. An entry can describe
  several tasks, so these bars are not task throughput or a release burndown. Only recorded dates are plotted;
  missing or invalid dates are counted separately, never guessed.

Hover or focus a bar for its exact count. Select it to open the matching records. Each chart also has a data
table; keyboard users can activate bars with Enter or Space and dismiss tooltips with Escape. Long date series
scroll inside the chart rather than widening the page. Missing sources show an unavailable state, not zero.

Chart fills use `#2a78d6` on the light `#ffffff` surface and `#4289d2` on the dark `#182432` surface. Both pass the
dataviz palette validator. Category labels and data tables make values independent of colour; forced-colour
and printed charts use a hatch pattern.

## Heading help

The `?` beside a heading explains the section or count. Hover or focus it to read the help, or click/tap to keep
it open. Click/tap again, press Escape or click outside to dismiss it. Open help stays attached to its heading
when the source files refresh. Help is centred above its icon, with a small gap, and flips below when there
isn't room above. Chart values appear beside the pointer or focused bar. Positioning accounts for page scaling,
scrolling and the visible viewport; tooltips also stay above the document reader.

Explanations stay in these tooltips. Errors, missing sources, undated entries and active filters stay visible.

## What the numbers mean

Delivery counts include `implemented` and `verified` implementation items and exclude `retired` items from the
denominator. Test counts include only `verified` acceptance tests, also excluding retired items. These are
separate counts, not a release-completion percentage. Ideas, accepted requirements and accepted designs are not
reported as completed implementation. The page does not infer completion from a commit, an evidence string or a
changelog mention, and does not run tests or validate traceability. Source status labels are preserved.

The status in the top bar is the file refresh state, not the health of the product. Missing or malformed sources
produce a visible warning and incomplete counts. If the server disconnects, the last loaded data stays visible
and is labelled out of date. File times use Europe/London; source timestamps remain unchanged in the reader.

## Boundaries

The server binds only to `127.0.0.1`, accepts only same-origin loopback requests, and serves a fixed set of assets
and document paths. There is no general filesystem endpoint, mutation endpoint, external font, analytics or CDN.
Symlinks and junctions are refused. Keep it local: this is not an authenticated public documentation service.

## Checks

```bash
temp/traceability-venv/Scripts/python.exe -m unittest scripts.tests.test_docs_dashboard -f
```

The browser check uses the project's installed `app/node_modules/playwright-core` and a local Chrome/Edge or
`CAPSULEER_BROWSER` executable. It starts isolated fixture servers as hidden child processes, checks all tabs,
source edits, errors and narrow layouts, then stops its own servers. It never changes the real project records.

```bash
node docs/dashboard/dashboard.browser.test.mjs
```

To run the tooltip geometry regression on its own:

```bash
node docs/dashboard/dashboard.browser.test.mjs --tooltip-position
```

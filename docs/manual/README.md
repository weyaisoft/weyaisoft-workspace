<!-- trace: BRN-0023 REQ-0034 -->
# The Capsuleer manual

What Capsuleer is, what it can do today, how it's built and checked, what's planned, and how far along it is.
Everything here is taken from the repository on `main` at commit `4eb57a5b` (2 November 2026): the planning records
in `PRD/`, the tracking records (`memory.yaml`, `changelog.yaml`, `decisions.yaml`), the code and its tests. The
screenshots were taken from that commit in a headless Chrome on owner's Windows PC.

Contents:

1. [What Capsuleer is](#1-what-capsuleer-is)
2. [How far along it is](#2-how-far-along-it-is)
3. [The ideas everything rests on](#3-the-ideas-everything-rests-on)
4. [A tour of CAS, the first app](#4-a-tour-of-cas-the-first-app)
5. [Under the hood](#5-under-the-hood)
6. [Logic and scripting](#6-logic-and-scripting)
7. [How it's built and checked](#7-how-its-built-and-checked)
8. [What's planned](#8-whats-planned)
9. [Feature status at a glance](#9-feature-status-at-a-glance)
10. [Running it yourself](#10-running-it-yourself)

---

## 1. What Capsuleer is

Capsuleer is a platform where **everything is a capsule**: every panel, bar, page, tab, button, setting field, menu,
hotkey map and piece of logic is one kind of record, checked against one schema and drawn by one generic renderer.
There are no hand-written screens. An app is a tree of capsules under an app capsule, so it can be found, versioned
and shipped as one thing (BRN-0015, BRN-0024).

The longer aim (BRN-0018, BRN-0021) is a world built out of capsules, where agents build screens, logic and apps
while a person watches live, reviews each change and keeps what's good. Because every capsule says what it is, why
it exists and who made it, an agent's work stays readable, and refusals come back with a reason and a suggested fix
instead of a broken screen.

The project goes in releases:

| Release | What it is | State |
|---|---|---|
| **CAS** (the Capsule App Shell) | The application shell that became TradeSniper, rebuilt with everything a capsule and no trading content (REQ-0022). It's the foundation shell every later app and agent uses. | In progress: the frame, forms, menus, placement, settings, help and a real local store work; layouts, the app map and several lifecycles are still to build. |
| **The agent harness** | An agent made of capsules, inside Capsuleer, that builds what you ask for out of capsules while you watch, then you review and keep it (REQ-0016 to REQ-0021). | Planned (draft items). |

## 2. How far along it is

Capsuleer's repository started on 26 October 2026. On 2 November 2026:

- **300 pull requests** have merged into `main`, almost all as InterChat tickets that went through implement,
  review, QA and the lead's sign-off.
- The **schema set** has 25 capsule types, 17 renderers, 127 settings, 65 logic ops and 474 example documents
  (valid ones that must pass and invalid ones that must be refused).
- The **capsule compiler** (`capc`, Rust) checks a whole world of capsules and emits the compiled app image; the
  **logic runtime** (Rust, built to WebAssembly) runs in the browser; the **capsule store** runs in a local Fork
  database; the **renderer** (React and Vite) draws CAS from the image.
- **CAS itself** is 26 capsules plus their English text table. The compiled image the app loads holds 458 capsules,
  because it also carries the compiler's example world.
- The app's test suite is **75 test files, 1,558 tests** (3 skipped), run on every push to `main`, plus a screen
  check that draws every CAS page in a real browser at 1440 and 375 px and injects faults to prove it catches them.

The planning records track every item from idea to verified result. Their recorded statuses:

| Stage | Items | Status breakdown |
|---|---|---|
| Brainstorm (ideas) | 44 | 38 accepted, 6 draft |
| Requirements | 53 | 2 verified, 5 implemented, 37 accepted, 9 draft |
| Architecture | 25 | 19 accepted, 6 draft |
| Implementation and tests | 65 | 9 verified, 9 implemented, 47 accepted |

A note on reading these: an item is only marked implemented or verified when the traceability validator can see the
required code, tests and evidence for the *whole* item. Much of CAS (the frame, forms, menus, placement, settings)
is built and tested piece by piece through tickets, but its implementation items stay "accepted" until every part
of them is done. Section 9 gives the real feature-by-feature picture.

**Overall:** the foundation (schemas, compiler, runtime, store, renderer, checks) is in place and working end to end
on owner's PC. CAS is past its first three milestones (logic runs in the browser and drives the frame; changes
persist in the store; live updates without a reload) and is filling in the rest of its scope. The agent harness
hasn't started.

## 3. The ideas everything rests on

### Everything is a capsule

One schema, the **First Capsule**, describes every capsule. A capsule's record holds its identity, text keys, its
home (which capsule and host it sits in), its renderer inputs, ports, bindings and, for logic capsules, its op, wires
and script flow. Here is a real one, the text on CAS's Home page (`packages/cas/frame/pages.home.text.json`, cut
down):

```json
{
  "schema": "capsuleer/capsule@1",
  "id": "cas.pages.home.text",
  "type": { "id": "text", "version": 1 },
  "revision": 1,
  "owner": { "kind": "system", "id": "capsuleer" },
  "text": {
    "title_key": "cas.pages.home.text.title",
    "help_key": "cas.pages.home.text.help",
    "intent": "Explain the purpose of Home.",
    "description": "This base-locale text introduces the workspace without trading content."
  },
  "home": { "capsule": "cas.pages.home", "host": "main" },
  "origin": { "made_by": { "kind": "agent", "id": "cap-dev" }, "created_ms": 1793225742201 }
}
```

### Every capsule must explain itself

A capsule is refused unless it has an id, a label whose text exists in English, a one-line **intent** (why it
exists), a **description** (what it does) and a **maker** (a person, an agent, a package or the system) with a time.
Placeholders such as TODO or "test" are refused, and so is an intent that only repeats the label (REQ-0014). This
came straight from the lessons of TradeSniper's app shell, where screens nobody could explain made the world
unreadable.

### Types set defaults; every capsule has every setting

A capsule type doesn't add or remove fields. It picks the renderer, the forms the capsule can take, its hosts (where
children may go) and, for each setting, a default and a policy: **on** (editable), **locked** (fixed, shown
read-only with the reason), **hidden** (in force, not shown) or **off** (no effect). Change a type and every capsule
of that type changes at the next compile, so thousands of capsules never need editing one by one.

The 25 core types: app, group, page, bar, dock, panel, control, tab, table, chart, text, setting_field, cell, rule,
program, variable, use, script, step, menu, keymap, state_machine, secret, test and trace.

### Settings in seventeen groups, resolved in six layers

The catalogue holds 127 settings in seventeen groups: Identity, Text, Content, Structure, Placement, Layout,
Behaviour, Lifecycle, Appearance, Design, Interaction, Attention, Data, Logic, Settings, Access and State. A value is
decided lowest layer first, each replacing the one below where it has a value:

1. the catalogue default
2. the capsule type's default
3. the capsule's own value
4. **shared**, for everyone
5. **personal**, the viewer's own
6. a **global override**, when switched on

A locked setting always resolves to the type's value, and every layer above refuses writes. Only values that differ
are stored.

### Design without CSS

Any capsule's named parts (frame, head, title, body, grip, icon, and so on) can be restyled per state (base, hover,
active, focus, selected, disabled) from a fixed list of properties: colours, borders, radius, shadow, font, padding,
opacity, blur and a named animation. Values are literal or a theme token, and the checker makes sure a colour token
isn't used as a font size. There is no free-text CSS, and part names are stable, so renaming a class can't break
anyone's styling.

### Menus and hotkeys are capsules too

A right-click menu is a capsule: its items can be built-in actions, any setting (as a toggle, a picker or its own
field), any Design part, nested submenus and links to other menu capsules. A keymap is a capsule binding chords, key
sequences, held keys with the wheel or a click, or a long press, to actions, settings, menus or capsules. Every
capsule names the menu and keymap it uses.

### Nothing on screen except compiled capsules

The running app draws only the compiled app image. Every renderer is bound to exactly one catalogue renderer id, and
a renderer without a catalogue entry (or the reverse) fails the build. No product code holds screen content or
behaviour outside capsules (REQ-0023).

## 4. A tour of CAS, the first app

### The frame

CAS opens on Home: the **header** bar across the top (the Capsuleer brand, the CAS title and Home, Settings and Help
tabs), the **navigation** bar on the left, the page in the middle and a **floating note** over it.

![CAS Home at 1440 px](img/cas-home-1440.png)

Bars sit on any of the four edges, in order, and every bar behaviour is a setting:

- **Show**: always open, slide open and closed, or open on hover.
- **Opens**: by hand (clicking its own heading, rail or strip) or on selection (when focus enters it).
- **Closed**: a rail (thin, with its children compact), a strip (an 8 px edge) or nothing but an edge zone.
- **Push or float**: take space beside the page, or lie over it.
- **Thickness**: dragged with a grip between its minimum and maximum.
- **Phone rule** below 700 px: keep, hide, or move to the top or bottom edge.

CAS's own bars use these settings:

| Bar | Edge | Thickness | Show | Closed | Push | On a phone |
|---|---|---|---|---|---|---|
| Header | top | 72 px | always | strip | push | keep |
| Navigation | left | 224 px | always | rail | push | moves to the bottom |
| Workspace | right | 264 px | hover | hidden | float | hidden |
| Workspace status | bottom | 40 px | slide | strip | float | moves to the top |

The **Workspace** bar on the right opens on hover or keyboard focus and holds a **dock** with Notes, Activity and
Reference: one shown at a time, the others as tabs.

![The Workspace bar open, with its dock](img/cas-workspace-bar-1440.png)

At phone width the same capsules lay out differently, from their phone rules alone: the navigation moves to the
bottom and fits its tabs in one row.

![CAS at 375 px](img/cas-home-375.png)

### Forms

A capsule can draw in any form its type allows: **full** (framed with heading and body), **compact** (heading only),
**icon** (a 40 px square), **plain** (no frame), **inline** (text flowing with its neighbours), **control** (a
single chip), **line** and **toolbar**. A bar drawn as an icon takes the icon's size and keeps its thickness for when
it changes back.

### Folding

Any foldable capsule folds from the button in its heading, the keyboard or its menu. With a store, a fold is kept per
person and survives a reload; another profile sees its own folds.

![The navigation bar folded](img/cas-folded-nav-1440.png)

### The right-click menu, Move and Place-in

Right-click a capsule (or press Shift+F10 or the context-menu key) for its menu. **Move** opens Place-in: the places
the capsule's move rule allows, plus **Earlier** and **Later** to reorder it among its siblings, **Float over the
page**, and **Swap with**, which exchanges places with a capsule in another host. Every choice is saved as the
person's own placement in one change set. Items that need a part of CAS not built yet say "Not available yet".

![The menu's Move submenu](img/cas-move-submenu-1440.png)

Capsules that may move also have a **move grip**: drag a docked capsule onto any allowed host (allowed hosts are
outlined while you drag), or drag or arrow-key a floating capsule to a new spot. Floating capsules with resizing on
have a resize grip too. Escape cancels a drag and saves nothing.

### Rename

**Rename** gives a capsule your own name for it, stored as your personal `text.name` and shown in its heading, tabs
and menus. Reset brings back the next layer's name. Long names are shortened in menus but kept whole in headings.

![Rename, on a local store](img/cas-rename-store-1440.png)

### Settings as capsules

Each setting field is itself a capsule bound to one setting of another capsule. It shows the setting's label, the
right control for its value type (a switch, a number with its unit and bounds, a list or a text box), a tag saying
which layer the value came from (Default, Type default, Set by this capsule, Shared, Yours, Set for everyone),
**Reset** and **Reset all**. With a store, a change saves at once as your personal value; a value that doesn't fit
is refused on the field before anything is sent, and a refusal from the store shows its reason in place.

CAS's Settings page has three fields: the navigation bar's thickness, whether the status line shows, and the floating
note's opacity.

![Settings on a local store, editable](img/cas-settings-store-1440.png)

Without a store, the same fields show their values read-only and say why.

![Settings with no store, read-only](img/cas-settings-static-1440.png)

### Keyboard everywhere

Tab and Shift+Tab move through every drawn capsule in placement order, with a visible focus ring. Hotkeys come only
from keymap capsules; two bindings on the same keys are reported as a clash and do nothing rather than guess. Every
menu opening route works from the keyboard, Escape closes the topmost menu or dialog, and focus returns where it
was, including after a live update redraws the capsule you were on.

### Help and About

**F1** on any capsule opens its Help: its title and help text from the text table. Every CAS capsule has help text,
and a test keeps it so.

![Help for the Home text](img/cas-help-panel-1440.png)

Clicking the Capsuleer brand opens **About**: the app's title and description, the catalogue versions, the schema
digest and the capsule count.

![About](img/cas-about-1440.png)

The **manual of capsule types and capsules** (`packages/cas/manual.md`) is generated by `capc` from the catalogue and
each capsule's own intent and description, and the build refuses a stale one.

### Theme and appearance

CAS draws in its dark theme until a person picks Light under Settings, Theme, which restyles the whole workspace at
once and is kept as their own value; Reset brings dark back. Every colour, spacing, radius, font and shadow comes from
theme tokens; both checkers
refuse a theme whose text, border or background pairs fail WCAG 2.2 contrast, and reduced motion stops every
animation. Per capsule, `appearance.opacity`, `appearance.frameless` and `appearance.show_title` change its look, and
`layout.on_top` and `layout.layer` decide what draws above what where capsules overlap. A host spaces its children
by `layout.child_gap`, and each capsule's `gap_before`, `gap_after` and `padding` adjust the space around and inside
it.

### Failure stays contained

Each capsule draws inside its own error boundary: a capsule that fails shows its reason in place while every other
capsule keeps working. A bad stored value is left out with an error on its capsule, never guessed. If the store can't
be reached, the app says so instead of drawing a stale screen.

### A live store

Started against the local Fork capsule store, CAS reads the image and every stored value from it, saves folds,
placements, names and setting values there as change sets, and **updates live** without a reload when anything
changes, in this window or another. A refused or failed save puts the screen back and shows the store's reason.

## 5. Under the hood

Capsuleer's tools form three circles (BRN-0029): **Build** (schemas, catalogue, packages), **Check** (examples,
screen check, keyboard pass, failure log) and **Run** (the capsule store, the logic runtime, the renderer). The
compiler and change sets sit where they overlap.

```text
 capsule files (packages/cas/...)          capsuleer-schemas/ (schemas, catalogue, themes, examples)
            \                                   /
             '------------> capc (Rust compiler) <---- the one implementation of the rules
                                   |
                     app image + source map (canonical JSON)
                                   |
      .----------------------------+------------------------------.
      |                            |                              |
 capsule store (Fork)      logic runtime (Rust -> WebAssembly)   renderer (React + Vite)
 one write path: the           runs programs, scripts and        draws only the image,
 change set, all or nothing    state machines in the browser     reports every capsule's box
```

### The capsule compiler (capc)

`capc` checks a world of capsules, or a world plus a change set, against every rule of the schema set: identity,
types, references, logic, text, family bindings, catalogue evolution, ownership and access, test and trace
acceptance, and confidentiality. Every refusal carries a stable code, the capsule, the field path and a suggested
fix, with the nearest valid names for a typo. From a world that passes it emits the **app image**: references pinned
at their revisions, settings as ready-to-resolve layers, each program as an evaluation order, each script as a flow
graph, text per locale and a source map back to every capsule and field. It also generates the capability matrix
and the capsule manual.

Measured properties recorded in the changelog: compiling the same world twice gives identical bytes; the compiler
runs as WebAssembly at about native speed; checking grows close to linearly with world size; and checking a change
set costs about what it touches, not the whole world.

### The capsule store

A Fork (SpacetimeDB-based) database holds the world: schemas, catalogues, capsules, the text table, setting values by
scope and each local profile's own state. Its only write is a change set, checked with the compiler inside the store
and committed all or nothing. It keeps its checked world between calls, so a write checks only what it touches, and a
50,000-capsule world loads in batches within the Fork's limits. It exposes one public table, a single row of world
and image revisions, which is what the app subscribes to for live updates; personal data is only ever returned to
its own profile.

### The logic runtime

A Rust runtime built to WebAssembly runs on the CPU only, so every run replays exactly. It evaluates programs in
compiled order with unknown and error values carried through, runs a script's flow when its trigger fires, and runs
state machines. CAS's bars and pop-outs are driven by state machine capsules named in their settings
(`behaviour.show_machine`, `behaviour.pop_out_machine`), one instance per capsule.

### The renderer

One React component per catalogue renderer id (17 of them), checked against the catalogue at build time. It draws only
the image, tags every capsule's outer element with its id, and exposes `window.capsuleBoxes()`: every drawn capsule's
box, centre and corners. That box map is what the screen check uses today and what agents will use to see where
things are.

## 6. Logic and scripting

Logic capsules use the same schema as screen capsules: a logic rule is a capsule with Logic switched on.

- **Rules and programs**: a rule runs one of 65 catalogued ops on typed ports; a program wires rules and cells into
  a true/false verdict. `select` chooses a value by a condition, `fallback` gives a second value when the first is
  unknown or an error, and `cache` rides out a short data gap up to a maximum age.
- **Variables**: a named, typed value with its unit, read anywhere, written by exactly one script.
- **Reuse**: a `use` capsule points at a program or script pinned to a revision, or following its latest.
- **Scripts**: steps joined by flow from a trigger (branch, loop with a maximum count, set, call, return, effect).
  The checker proves every script reachable, acyclic and bounded, and the only way out is a declared, permissioned
  effect; moving money needs approval.
- **Run rules**: each run reads one snapshot and writes at its end; runs queue with a stated policy; step, time,
  memory and chain budgets stop runaway logic with coded errors; errors are caught by code with finally paths and
  compensating effects.
- **State machines**: states, guarded transitions in priority order, entry and exit actions and a bounded number of
  steps per event.
- **Data types**: exact decimals with units, three-state values (known, unknown, error), records, lists, maps,
  intervals, dates and times.
- **Secrets**: a secret capsule holds a handle, never the value. Logic can pass a secret on but never read, format,
  compare or log it; traces show only its handle.
- **Traces, logs and tests**: every run leaves a trace that follows the access rules of what it records; test capsules
  run logic with effects stubbed.

The schemas, the compiler's checks and much of the runtime (scripts, catch and finally, queues, timeouts, chains,
compensation, byte budgets, timer steps) are on `main` with tests. What a person can see today is the state machines
driving CAS's bars and pop-outs; a visual editor for logic belongs to the app map (section 8).

## 7. How it's built and checked

### The team

Capsuleer is built by an InterChat team: this repository's Claude Code session is the tech lead, and seats running
GPT-6.1 Sol take the developer, reviewer and QA stages, with a DeepSeek seat as the inline fixer for small review
findings. Each role follows its own workflow skill in the repository. Every ticket goes **spec** (failing acceptance
tests first) → **scout** (code context for the developer) → **implement** → **review** → **QA** → **the lead's
sign-off** → **merge**. Nobody reviews or QAs their own work.

### The checks

- **Traceability**: every tracked file is mapped to the planning items it serves, every change keeps those links and
  their reviewed revisions current, and the `Traceability` check must pass before anything merges into `main`.
- **Fail fast, fix first**: CAS is compiled by `capc` in the Git hooks and in CI and stops at the first refusal;
  every failure is logged in `packages/cas/failures.yaml` with its class and fix, and a schema gap or compiler fault
  can only close with a test that covers it.
- **The screen check**: builds and serves the app, opens it in a hidden headless browser at 1440 and 375 px, and
  checks every page's capsules, boxes, keyboard order and focus rings, horizontal overflow and console errors. With
  `--faults` it injects an element outside the image, a hidden capsule, an overflow and keyboard faults and must catch
  each one. It also runs a responsiveness gate: 50 capsules updating ten times a second must still draw smoothly.
- **The test suite**: unit, real-timer and real-browser tests (75 files), run in full on every push to `main`.
- **Git hooks**: commits are refused if a staged line looks like a secret; pushes run the same checks as the pull
  request.
- **Windows checks by the lead**: at sign-off the lead runs the full suite and the screen check on owner's Windows PC,
  and looks at screenshots of anything visual.

### The project dashboard

`scripts/docs_dashboard.py` serves a read-only page at <http://127.0.0.1:8766> that brings the plan, active work,
verification, documents and history together, refreshing as the source files change.

## 8. What's planned

### The rest of CAS

The implementation plan's items for CAS, with what's done and what's next:

| Item | What it covers | Done | Still to build |
|---|---|---|---|
| IMP-0014 Frame | app, header, navigation, pages, bars, docks | Bars on all edges with every show/open/close/push/phone setting, docks, page tabs, resizing | Saving the shown page, dock choices and dragged thicknesses |
| IMP-0015 Forms and lifecycles | forms, fold, lifecycles | Eight forms, folding kept per person | The status line, pop-out windows, protected, transient and run-while-hidden lifecycles, restore from the app map |
| IMP-0016 Settings | setting fields, layers, cog | Fields, six layers, type locks, reset, reset all, refusals shown on the field | The capsule's cog that lists its setting fields (designed), make default |
| IMP-0017 Placement and layouts | moves, sizes, layouts | Move rules, Place-in, Earlier/Later, Swap with, drag to a host, floating move and resize, return home, gaps | Layout weight, collapse order, the layout lock, named whole-shell layouts with preview, hotkeys and rollback |
| IMP-0018 Menus and keys | menus, keymaps | Menus by every route, submenus, keymaps, clashes, Escape, focus return | Hide, delete, pin, restore and the other menu actions |
| IMP-0019 Appearance | themes | Dark and light themes picked in Settings, tokens, contrast check, reduced motion | Presets, following the device's light or dark, theme rules, backgrounds and shapes |
| IMP-0020 Text, Help, About, manual | words and help | Help on every capsule, About, the generated manual | Keeping every word on every screen behind a text key, checked by the screen check |
| IMP-0021 The app map | the whole shell as a map | Not started | Structure, logic in Blueprint style, bindings and settings layers, search, minimap, locate, restore and zooming into a capsule |
| IMP-0024 to IMP-0026 | spatial awareness, signals, history and rollback, the command bar | Not started | Capsules that know where they are and what changed, history and selective rollback, and a command bar that previews commands live and saves on Enter |
| IMP-0027 Assemble and run CAS | one command on owner's PC | `scripts/cas.py` starts the store and app hidden | Local profiles, keeping the shell across restarts as a release build |

CAS is complete when its release acceptance test (TST-0021) passes on the release build and owner uses the shell and
accepts it.

The work queued next, in order: a fix so one browser test (floating D6) finishes well inside its time limit (ticket
2220, in progress); the settings cog (decision `cog_lists_compiled_fields`); the status line (decision
`status_line_from_status_port`); the layout lock; then layout weight and collapse order.

### After CAS: the agent harness

A person asks the agent in Capsuleer for something. It builds it out of capsules in its own space while the person
watches; the person reviews the change as a diff of capsules added, changed and removed, and accepts or rejects it.
The agent is itself made of capsules (its skills, tools, routines, room and record), acts only through checked tool
capsules, can see what it built through screenshots and the box map, and leaves a record of what it tried and
couldn't do. A first experiment (BRN-0027) gave Qwen 3.8 27B and GPT-6.1 Sol one capsule and no direction; both found
the same gap in the platform, which the schema revision then fixed.

### Ideas recorded, not yet planned

From the brainstorm and owner's parked proposals:

- **Connectors as capsules** (draft): a wire made of capsules, so it can carry a name, a style, a unit conversion or
  a delay.
- **A 3D app map** (draft): assemble capsules and connectors in a 3D space.
- **A decision model as a capsule** (draft): a fast local model for typed choices, such as reading command-bar intent.
- **Presentation contracts** (draft): each renderer declares its accessibility, target size and narrow-width
  behaviour, and the screen check verifies it.
- **Tickets and receipts for work done in the app** (draft): every requested change leaves an immutable receipt.
- **Plain English and voice commands** (draft): the agent turns a spoken or typed request into a strict command and
  previews it.
- **Encrypted secrets** (draft): secret values encrypted by the operating system's key store, unwrapped only inside
  effect handlers.
- **Guided walkthroughs** (parked, needs owner's OK): a guide capsule whose steps each name a capsule to glow (the
  theme's attention animation), an instruction shown beside it and the event that completes the step, so CAS can teach
  someone by making the next thing to click light up. Agents could write guides on the spot from the same capsule ids.
- **Others parked for owner**: InterChat's own UI rebuilt in Capsuleer, a starter kit for agents, schema gaps found
  in TradeSniper's UI, a token-keyed image format and rules as data.

## 9. Feature status at a glance

"Working" means built, on `main`, covered by tests and seen working in a real browser. "Partly" means some of the
requirement works and the rest is listed in section 8.

| Area | Requirement | Status |
|---|---|---|
| Schema set and validator | REQ-0007 | Working: 25 types, 127 settings, 474 examples, checked by `capc` |
| Identity rules | REQ-0014 | Working |
| Variables, select, fallback, cache, reuse | REQ-0008 to REQ-0010, REQ-0015 | Working in the schemas and compiler |
| Scripts proven bounded and safe | REQ-0011 | Working in the compiler; scripts run in the runtime |
| Apps and groups | REQ-0012 | Working |
| Nothing on screen but compiled capsules | REQ-0023 | Working, enforced by the build and the screen check |
| Compiler and app image | REQ-0024 | Working |
| Change sets, all or nothing | REQ-0025 | Working in the compiler and the store |
| Catalogue lookup for builders | REQ-0026 | Working |
| Fail fast and the failure log | REQ-0027 | Working |
| The frame | REQ-0028 | Partly |
| Forms and lifecycles | REQ-0029 | Partly |
| Placement, sizing and layouts | REQ-0030 | Partly |
| Settings as capsules | REQ-0031 | Partly (the cog is next) |
| Menus and keys | REQ-0032 | Partly |
| Appearance | REQ-0033 | Partly |
| Text, Help, About and the manual | REQ-0034 | Partly |
| The app map | REQ-0035 | Not started |
| Containment and responsiveness | REQ-0036 | Partly (loading, empty and stale states still to do) |
| Run rules, errors, data types, events, effects and traces | REQ-0037 to REQ-0041 | Largely in the schemas, compiler and runtime |
| See-and-run experiment | REQ-0042 | Planned |
| Spatial awareness, signals, history, rollback | REQ-0043 to REQ-0046 | Planned |
| Commands, command bar, capability matrix | REQ-0047, REQ-0048, REQ-0050 | The matrix is generated; commands planned |
| Secrets | REQ-0051 | Working in the schemas and compiler |
| The agent harness | REQ-0013, REQ-0016 to REQ-0021 | Planned (draft) |
| Repository tooling (traceability, role skills, records, housekeeping, hooks, dashboard) | REQ-0001 to REQ-0006, REQ-0053 | Working |

Known gaps found while writing this manual:

- The local store keeps the world it first loaded. A store created before later CAS changes (such as the Settings
  page's fields) doesn't get them without `--reset`, which discards saved values. Recorded for a ticket.
- Main's post-merge GitHub check has failed on one browser test (floating D6) whose screen check runs close to its
  240-second limit on a loaded machine; ticket 2220 is fixing it.

## 10. Running it yourself

From the repository root, start the capsule store and the app, hidden:

```bash
temp/traceability-venv/Scripts/python.exe -B scripts/cas.py
```

It prints the address to open (by default `http://127.0.0.1:5173/?store=...&db=capsuleer-dev&profile=...`). Add
`--stop` to stop both. Before the first start, install the app's packages and build the runtime:

```bash
npm ci --offline --cache vendor/npm
```

```bash
cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline
```

The first command runs in `app/`, the second in the repository root. Without a store, `npm run dev` in `app/` draws
CAS from its compiled image, read-only; add `?image=/demo-image.json` for the climate example compiled from the
schema examples:

![The climate example app](img/demo-climate-1440.png)

More detail lives beside the code: `app/README.md` (the app), `capsuleer-schemas/README.md` (the schema set),
`fork/capsule-store/README.md` (the store), `packages/cas/manual.md` (every capsule type and CAS capsule) and
`PRD/README.md` (the planning method).

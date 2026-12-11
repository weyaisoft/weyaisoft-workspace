<!-- trace: ARC-0013 IMP-0011 -->
<!-- trace: ARC-0014 IMP-0010 REQ-0022 -->
<!-- trace: BRN-0007 REQ-0007 BRN-0008 REQ-0008 BRN-0009 REQ-0009 BRN-0010 REQ-0010 BRN-0011 REQ-0011 BRN-0012 BRN-0015 BRN-0016 REQ-0012 BRN-0017 BRN-0019 REQ-0014 BRN-0020 REQ-0015 -->
# Capsuleer schema set, version 1 (draft, awaiting the owner's approval)
<!-- trace: REQ-0024 ARC-0009 ARC-0012 IMP-0009 -->
<!-- trace: ARC-0023 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0028 REQ-0050 TST-0035 -->

<!-- trace: BRN-0027 BRN-0030 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0018 IMP-0022 TST-0009 TST-0024 -->
<!-- trace: BRN-0013 BRN-0021 BRN-0025 -->
<!-- trace: BRN-0022 BRN-0023 BRN-0024 BRN-0028 ARC-0012 TST-0025 TST-0026 -->
<!-- trace: TST-0008 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 REQ-0051 BRN-0039 -->
<!-- trace: IMP-0015 REQ-0027 REQ-0029 TST-0013 -->

The foundation for Capsuleer: what a capsule is, every setting it can have, how capsule types work, how capsules are
styled, wired and shipped. Written 26 October 2026; the history behind it is recorded in `PRD/`.

## Theme in the app image

`capc emit` copies every checked theme under `themes/` (`dark.json` and `light.json`) into the image's `themes`, keyed
by id, and the default of the `appearance.theme` setting (`dark`) into its top-level `theme`, so a reader of one theme
keeps working. Each carries the theme's id, version, colour scheme and every named token's kind and value, using the
theme schema. Design values remain as written, whether `{"token": "surface"}` or a literal. `appearance.theme` is a
choice of the shipped theme ids (shared and personal, appearance group); the app draws the theme the app capsule's
value picks. Emit refuses a choice or default that names a theme it doesn't ship, and a theme whose token names or
kinds differ from the default theme's, since a switch restyles through the same token names. The contrast check runs
in every shipped theme, so a theme failing it is refused with its failing pair, and a literal pair that fails is refused
once per theme.

Settings catalogue 8 adds two more (decision `theme_follow_rules_and_shapes`). `appearance.theme_follow_device` is on or
off (default off; shared and personal): on, the app takes the theme whose colour scheme matches the device's light or
dark mode, preferring the one `appearance.theme` names, then the default theme, then the first by id, and restyles live
when the device flips. `appearance.theme_rules` is a list of up to 32 rules (shared only), each naming a `theme` the
world holds and optionally a `page` (a capsule) and a window `from` and `to` (times of day; `from` inclusive, `to`
exclusive; a window whose `from` is after its `to` wraps midnight). The first rule that matches the page shown and the
local time wins, and a window's edge restyles with no reload. A value the person set for themselves (personal layer or a
global override) comes first: their Follow device on, else their own `appearance.theme`; then the rules; then Follow
device for everyone, then `appearance.theme` and the default. A rule naming a theme the world lacks is refused, never
passed over.

## Decisions this set is built on (the owner, 26 Oct 2026)

1. **Everything is a capsule:** screen panels, bars, pages, docks, controls, tabs, table cells, setting fields and
   program logic all use one schema, the First Capsule.
2. **Every capsule has every setting.** A capsule type doesn't add or remove fields. It only sets defaults and says, per
   setting, whether it is **on** (editable), **locked** (fixed at the type's value, shown read-only with the reason),
   **hidden** (in force, not shown) or **off** (no effect).
3. **Design is its own group.** Any capsule's named parts can be restyled from a fixed list of properties, with values
   that can follow the theme. There is no free-text CSS.
4. **One schema for logic and screen capsules.** A logic rule is a capsule with Logic switched on.
5. **Capsules from other projects are data only.** A package names built-in renderers and carries no code. Sandboxed
   code capsules can come later as their own permissioned capability.
6. **The right-click menu is a capsule.** Its items can be anything in a capsule's schema: actions, any setting (as a
   toggle, a picker or its own field), any Design part, nested submenus, and other menu capsules as reusable groups
   people follow through. Every capsule points at the menu capsule it uses.
7. **Hotkeys can be assigned to anything that makes sense** (draft for approval). A keymap is a capsule; every capsule
   points at the keymap it uses. Bindings join keys, key sequences, held keys with the mouse wheel or a click, or a
   long press, to actions, settings, menus or capsules.

<!-- trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 TST-0007 -->
## JSON parsing

The reference validator and Rust compiler apply the same parse contract before
schema checking. A document may nest objects and arrays up to 64 levels in total;
the root container counts as level 1. Deeper input is refused with `P_JSON_DEPTH`.
Brackets and braces inside strings do not count.

A JSON string or property name containing an unpaired UTF-16 surrogate escape
is refused with `P_JSON_SURROGATE`. A high surrogate (`\uD800`–`\uDBFF`)
must be immediately followed by a low surrogate (`\uDC00`–`\uDFFF`);
paired escapes and ordinary Unicode text are accepted. An escaped backslash
followed by `ud800` is literal text.

A JSON number literal that overflows a finite double, such as `1e400` or `-1e400`,
is refused at parse with `P_JSON_NUMBER_RANGE` and the message
`JSON number exceeds finite double range`. This applies even to a value overwritten
by a later duplicate property. Digits inside strings and property names remain text.
Finite boundary values are accepted; numbers that underflow to zero (`1e-400`)
or a subnormal (`5e-324`) retain their existing behaviour.
Other malformed JSON uses `P_JSON`.
The parse refusals have fixtures in `examples/invalid/parse-*.json`; capc's
`tests/parse_limits.rs` checks both sides of the depth boundary and valid surrogate pairs.

## The layers

Start with `schemas/index.json` to find every schema by filename, `$id` and one-line purpose. Its shape is
defined by its own schema, `schemas/schema-index.schema.json` (`urn:capsuleer:schema-index:1`): only `schema`
and `schemas` at the top level, and entries with exactly `file`, `$id` and a one-line `purpose` containing a
letter or digit. That schema is listed in the index like every other; the index document itself is a manifest,
not a schema, so it isn't listed. What a schema can't say is checked in code: that each listed file exists, is
listed once and declares the entry's `$id`, and that every installed schema is listed. capc checks the index
before anything else and report every problem it has in one run; a broken index stops the
run before any example is checked.

| File | What it defines |
|---|---|
| `schemas/change-set.schema.json` | Capsule puts, type and setting catalogue revisions, schema adoptions, revisioned deletions and locale text checked together against a base world revision |
| `schemas/value-types.schema.json` | The building blocks: bool, int (range, unit), exact decimal, text (byte limit, format), choice, colour, length, duration, timestamp, reference, list, map, record, signal, style; unit declarations (id, dimension, scale); runtime values known / unknown / error |
| `schemas/setting-definition.schema.json` | One setting: id, group, value type, default, allowed scopes, labels, dependencies, summonable, versioning |
| `schemas/setting-catalogue.schema.json` | The single list of every setting (`catalogue/settings.json`) |
| `schemas/text.schema.json` | One locale's words for every text key (`catalogue/text.en-GB.json`); every key must resolve in en-GB. The catalogue's text also holds the words the platform itself draws in every world (the `cas.*` keys the app's code names: a capsule's menu, Rename, Help, History, the Map and the rest), so a world gets them from the store's baseline, not from a package; a world's own capsules' words stay in its package |
| `schemas/setting-ledger.schema.json` | Every setting id ever shipped (`catalogue/setting-ledger.json`), so a removed setting is caught, and the SHA-256 of each shipped catalogue version's canonical JSON from version 2 on, so a setting added or revised without a version step is caught (capc's `E_CATALOGUE_UNSTEPPED`). Each version's migration ships beside the catalogue (`catalogue/setting-migration-<version>.json`) and loads with it, and each earlier version's exact catalogue is kept in `catalogue/releases/` (Adding a setting catalogue release) |
| `schemas/setting-value.schema.json` | One stored value, sparse, with scope, person / locale, revision (compare-and-swap) |
| `schemas/capsule.schema.json` | **The First Capsule**: identity, family, text keys, home, renderer inputs, ports, bindings, logic op, wires, verdict, script flow, instance values |
| `schemas/capsule-type.schema.json` | A capsule type: renderer, forms, defaults, policy, Design parts, hosts, fixed ports, family, logic op |
| `schemas/design.schema.json` | Design: named parts and the part style (properties per state: base, hover, active, focus, selected, disabled) |
| `schemas/theme.schema.json` | A theme: kinded tokens (colour, px, font, font size, shadow, animation), and an optional wallpaper, density and shape, each named for its kind |
| `schemas/keymap.schema.json` | Hotkeys: triggers (chord, sequence, hold + wheel, hold + click, long press), targets (action, setting, menu, capsule), scope (global, focused, hovered) |
| `schemas/menu.schema.json` | A right-click menu's items: action, setting (toggle, picker or field), part style, submenu, linked menu, Layouts, separator |
| `schemas/renderer-contracts.json` | Each catalogue renderer's input contract, keyed by renderer id: the `content.props` it reads (name, value type, required, default) |
| `schemas/renderer-props.schema.json` | The format of the renderer contract table |
| `schemas/core.schema.json` | What the app ships: approved renderers, core units, core types, every op's signature, the events logic listens to, the effect actions scripts take, and built-in capsules such as the default menu (`catalogue/core.json`) |
| `schemas/package.schema.json` | How another project ships capsules: data only, namespaced, with any units, events and effect actions of its own |
| `schemas/held-revision.schema.json` | A revision of a component an exact use still pins, kept as it was when a change set raised the component past it (goal 20); the compiler writes and drops these documents, never a person |
| `schemas/migration.schema.json` | Moving stored data between versions: declarative steps, one version at a time |
| `schemas/schema-index.schema.json` | The format of `schemas/index.json`: each installed schema's file, `$id` and one-line purpose |

## The First Capsule's seventeen groups

Groups marked * live in the capsule record itself; the others are settings in the catalogue.

| Group | Holds | Examples |
|---|---|---|
| Identity* | one canonical dotted id for every kind of capsule, type and version, revision, owner, origin | `rooms.main`, revision 4, owner system |
| Text | title, purpose and help as text-table keys (per locale), a person's own name, keywords | `text.name`, `text.keywords` |
| Content | which approved renderer draws it, its inputs, renderer settings | `content.table.page_size`, `content.chart.range` |
| Structure* | hosts it offers, its home, family membership and binding; as settings, a link's two ends and how they relate (a text capsule with both ends set is a link on the Map page's canvas) | `header.tabs.lounge` binds record `lounge`; `structure.link_from`, `structure.link_to`, `structure.link_relation` |
| Placement | where it sits now (`float` overlays the page at its viewport-clamped floating position), display form, order, where it may move, phone rule | `placement.moves`, `placement.float_x` |
| Layout | width, height and their limits, resize switches, padding and gaps, free-space weight (whole number 0–100, default 1, shared/personal; zero keeps content size), collapse order (whole number 0–99, default 50, shared/personal; a one-row host that overflows turns children into icons, lowest order first, ties later id first), bar edge, thickness, length, layer; the app's lock hides handles and prevents moves | `layout.weight`, `layout.collapse_order`, `layout.locked`, `layout.resize_x`, `layout.gap_after` |
| Behaviour | fold, pop out, bar show/open/close/push/expand, split, tabs, transitions | `behaviour.tabs`, `behaviour.transition` |
| Lifecycle | protected, removable, ask first, restorable, transient, runs while hidden | `lifecycle.runs_hidden` |
| Appearance | whole-capsule look: frameless, shape, opacity, edge colour, icon, title and status line shown; the app's theme | `appearance.opacity`, `appearance.theme` |
| Design | per-part styles from the type's named parts | `design.parts` |
| Interaction | drag handle, which menu capsule and which keymap capsule it uses, slash command, searchable, long press | `interaction.menu`, `interaction.keymap` |
| Attention | attachable to the attention bar, sounds per event, speech, alert repeat and quiet hours, edge highlight | `attention.sounds` |
| Data | freshness, refresh, sample data; ports and bindings are in the record | `data.stale_after_s` |
| Logic | the bypass lever, program limits; op, wires and verdict are in the record | `logic.bypassed`, `logic.max_nodes` |
| Settings | cog shown, fields summonable onto the screen | `settings.summonable` |
| Access | who sees it, who changes its shared values, consent needed | `access.visible_to` |
| State | where fold state is kept, empty states, loading delay, reduced motion | `state.fold_kept` |

## What every capsule must say

A capsule is refused unless it says what it is, why it exists and who made it:
- **id**, **type**, **revision** and **owner**, as before;
- **label**: its `title_key`, which must have text in en-GB, as every text key must;
- **intent**: one line on why it exists (10 to 160 characters);
- **description**: what it does and how it behaves (20 to 1,000 characters);
- **made by**: `origin.made_by` (a person, an agent, a package or the system) and `origin.created_ms`.

Intent and description are the maker's own words in the base language, like a commit message, so an agent states
its reason as it builds. Placeholders are refused (TODO, TBD, FIXME, test, n/a, lorem ipsum and the like), and so are
an intent that only repeats the label and a description that only repeats the intent. A family member (a cell per
field, a tab per record) takes its family's intent and description, so thousands of members need no prose of their own.

## How a value is decided

Lowest first, each layer replacing the one below where it has a value:

1. the catalogue default
2. the capsule type's default
3. the capsule's own instance value
4. shared, which applies to everyone
5. personal, the viewer's own
6. global override, when switched on

A **locked** setting always resolves to the type's value, and every layer above refuses writes. **Off** settings have
no effect. System settings have no personal layer. Locale settings keep one value per language. Only values that differ are
stored.

## Capsule types (core)

| Type | Renderer | What it is |
|---|---|---|
| app | app | the root of an app: every capsule the app is made of sits under it; it has no home. Its logic host holds the app's scripts, programs, variables and machines, never drawn |
| group | group | organises capsules into a neat container and adds no behaviour; its members count as its parent's |
| page | page | a page and its main host |
| bar | bar | an edge bar, which can be a rail, strip, panel or expanded |
| dock | dock | one child shown at a time, the others as tabs |
| panel | frame | the standard framed capsule that holds children |
| control | control | a button, switch, value or chip drawn as itself |
| tab | tab | a family: one tab per record |
| table | table | a data table, with toolbar and filter hosts |
| chart | chart | a chart, with a toolbar host |
| text | text | text from the text table |
| setting_field | setting_field | a family: one capsule per setting, summonable |
| cell | cell | a family: one capsule per data field, can feed logic |
| rule | logic_node | runs an op from the catalogue |
| program | logic_graph | wired rules and cells with a true/false verdict |
| variable | logic_node | a named, typed value, local to a program or script or shared |
| use | logic_node | a program or script used by reference, pinned to a revision |
| script | logic_graph | steps joined by flow from a trigger, with rules, cells and variables as its values |
| step | logic_node | a script step: trigger, branch, loop, set, return or effect |
| menu | menu | a right-click menu, opened at the pointer, anchored, or pinned on a page as a palette |
| keymap | keymap | a set of hotkeys any capsule can use, shown as a cheat sheet |
| launcher | launcher | the store's apps as tiles, each with its mark, name and purpose; choosing one opens it. Compact, it is the app switcher |
| shell | shell | capsules every app of its owner takes on (navigation, a command line, a tool rail); it has no home and holds no logic |
| requests | requests | what waits for the person in the app that is open: file saves to approve and notices; as an icon, how many wait |
| script_text | script_text | any script in the image as text, edited and saved as its capsules (core 23) |

### Scripts as text (BRN-0111, core 23)

A `script_text` capsule (CAS's is `cas.pages.map.scripts`, on the Map page) shows any script in the image as text and
saves an edit as the script's own capsules; the capsules stay the source and the text is drawn from them each time they
change. `app/src/script-text.ts` writes and reads the text: the script's line (`script`, its op's settings, its intent
after `#`) with its ports and `finally` indented under it; one line per capsule in its `steps` host (its type, name,
op and settings as `name=value`, a bare word or JSON, and its intent after `#`) with its bindings (`port <- kind ref`)
and ports (`in|out name {value type}`) indented under it; then `flow from [exit] -> to` and `wire from.port -> to.port`
in the script's order. A capsule is named by its id less the script's and a dot, or by `@` and its whole id.

Saving reads the text back and sends one change set: a put at the next revision for each capsule whose logic, ports,
bindings or intent changed, a delete for each line taken away, and a new capsule (owned by the person, with a title
text entry from its name) for each line added, which needs its intent after `#`. Text read back unchanged makes no
change; `app/src/script-text.test.ts` checks that for every script in the CAS and demo images. A line that can't be
read is refused before anything is sent, and a compiler or store refusal names the line of the capsule, flow entry,
wire, port or binding it is about.

### Several apps in one store (goal 28f, core 19)

A store holds any number of apps. Each is an `app` capsule with no home, and a capsule belongs to the app at the top
of its chain of homes. Logic and data that aren't drawn sit in the app's `logic` host (scripts, programs, variables,
state machines, uses and secrets), so they are the app's too; the app renderer never draws that host. A capsule whose
chain ends anywhere else is loose, and joins the app its references reach.

capc keeps each app's logic and data to itself with `R_APP_REACH`: every reference a capsule makes (as
`capsule_references` lists them: a trigger's `from` or `ref`, a set's variable, a state read or write, a wire, a
variable binding, a flow, a timer, a machine's actions and guard), and a content capsule's output binding (the program
it reads), except its own `home` and a use of a loose component (a shared program or script, which runs in its caller's
run), ties its app to the target's. A capsule in one app that names a capsule in another is refused, and so is loose
logic that two apps both reach (`examples/invalid/app-reach-other-app.json`, `examples/invalid/app-reach-loose.json`,
`examples/invalid/app-reach-output.json`;
`examples/valid/several-apps.json` holds two apps that keep to themselves). A tab bound to another app's root (family
binding `record`, key the root's id) is navigation, not a reference: it opens that app.

The app draws one app at a time, the one the address names (`?app=`). With none, it opens the first app, by id, that
says what it is for (`text.purpose_key`) and holds a `launcher`; else the first that says what it is for; else the
first app. A launcher lists the apps that say what they are for (the schema examples a store holds beside them say
nothing, so they stay out of it): the app it sits in first, marked as open, then the rest by name, each with its
`appearance.icon` drawn in that app's own theme, its title and its purpose text. Opening one loads the page at that
app's address, so a reload stays in it, and only that app's scripts start: a button, event or timer of another app's
script is never heard there, and a timer another app started waits, kept on the device, for that app to open again.

### A shared shell, requests and the app switcher (issue #659, core 34)

A `shell` capsule has no home, like an app, and is never drawn as a root. The capsules in its `contents` host (bars, a
command line, a launcher, a requests capsule) are drawn in the frame of every app of the same owner while that app is
open, beside the app's own capsules and in one order with them, so each app keeps the same navigation and tool rail
without a copy of its own. An app puts its own capsules into a shell's host with `placement.target`
(`<shell capsule>/<host>`, its page tabs into the shell's side bar, say); each is drawn there only while its app is open.
The shell's `layout.locked` holds the lock for every app it frames: such an app's layout is locked while its shell's
`layout.locked` is on, whatever the app's own value; an app no shell frames is locked by its own `layout.locked`.

The shell is drawn in every app, so capc keeps it apart from them all. `R_SHELL_LOGIC` refuses logic under a shell
(anything drawn as a logic graph or node: scripts, programs, variables, machines, uses, secrets, rules, steps), and
`R_SHELL_REACH` refuses any reference across its edge, either way: a shell capsule that names a capsule outside it, or
an app capsule that names one inside it (as `capsule_references` lists them; only a capsule's own `home` joins it to the
shell). A tab's family binding (an app, or a page) and a setting field's (a setting) are navigation and an edit, not
references, and `placement.target` only says where a capsule is drawn. `R_HOME_ROOT` refuses a shell with a home
(`examples/valid/shell.json`; `examples/invalid/shell-reach-out.json`, `shell-reach-in.json`, `shell-logic.json`,
`shell-with-home.json`).

A tab bound to a page of another app (family binding `record`, key the page's id) opens that app on that page, so a
shell's Help tab works in every app.

A `requests` capsule draws what waits for the person in the app that is open, read from the runtime: how many file saves
wait for approval or for a place, and each notice the app gave, with Dismiss. A save itself is approved, denied and given
its place in the platform's `cas.file_save` dialog, which shows while one waits. As an icon (in a tool rail) it is a
button with its mark and how many saves wait, which opens the count in a panel from the right. While an app draws one,
its notices are the capsule's to draw, at the foot of the screen; without one they show above the app's frame as before.

The `launcher` drawn `compact` is the app switcher: a button naming the app that is open, in its mark and type, which
opens a menu of the store's apps and All apps, leading to the app that holds a launcher in full.

A `page` takes a `lead_key` prop, a line under its title saying what the page is for. A `setting_field` drawn as a
`control` is its title and its editor only; its `inverted` prop counts an on or off setting as on while it is off, so
an Edit layout switch can edit `layout.locked`. Drawn as a `toolbar`, a field bound to an on or off setting is a bar at the
foot of the screen while that setting is on (counted as `inverted` says): its title, its `hint_key` line, Undo, which
undoes the person's newest change set saved since the setting went on, one at a time, and Done, which turns the setting
off. While the setting is off it draws nothing. CAS's shell holds one bound to its `layout.locked`, saying the layout is
being edited; the bar is that capsule, not a side effect of the switch.

The core catalogue lists the glyphs the app draws (`icons`), and capc refuses an `appearance.icon` outside the list with
`R_UNKNOWN_ICON`, naming the nearest (`examples/invalid/icon-unknown.json`).

## Design

Each type lists its parts. The standard frame has frame, head, title, status_line, follows_chip, body, toolbar, grip,
fold_toggle, edges, resize_handle, count_badge, icon and cog; a table adds table, header_cell, row, cell, pinned_row,
pager, chip, badge and empty_state.

A part style sets, per state:
- background and text colour
- border width, style, colour and radius
- shadow
- font family, size, weight, letter spacing and case
- padding
- opacity and blur
- a named animation and its speed

Values are literal or `{"token": name}`. The validator checks that a token exists in a theme and is the right kind,
so a colour token can't be used as a font size. Part names are stable targets, never CSS classes, so renaming a class
can't break anyone's styling.

## Status line

A capsule's interface output named `status` supplies its status line text. It must be an output (`direction: out`)
with value type `text`, declared at most once per capsule across its type and its own ports. Its type must declare
a `status_line` part. capc refuses a broken declaration with `T_STATUS_PORT`.

This applies to the capsule's own interface, including a program's or script's interface. Ports supplied by an
op's signature, such as a record field, a component call or a step's input, have no status-line meaning, whether
they are declared explicitly or filled in from the signature.

The line shows the output's text when it has a value, the value is not empty and `appearance.show_status_line` is
on. Otherwise it is not drawn. The output is optional; an empty or not-yet-valued output is valid. This defines the
schema contract; the app will draw the line in a later ticket. See `examples/valid/status-line.json` for a panel
whose status output is wired from a text rule, and a panel without a status output.

## Right-click menus

A menu is a capsule of type `menu`. Like any capsule it has:
- Design parts: menu, item (hover, active, disabled), label, icon, hotkey hint, toggle, check, separator, submenu
  arrow, section title
- its own cog, settings and placement: `content.menu.opens` is pointer, anchored or pinned

Its items are the setting `content.menu.items`:
- built-in actions: settings, move, fold, rename, help, hide, restore, delete, pin, explorer, activate, behaviours
- **any setting in the catalogue**, shown as a toggle, a picker or its own field, writing to shared or personal
- any Design part, opening its style
- submenus written in place, nested as deep as needed
- **links to other menu capsules**, opened as submenus: reusable groups (Layout, Look, Place...) that many menus
  share and that people follow through from group to group
- `{ "kind": "layouts" }`: the Layouts submenu (Save layout, then the person's saved layouts), wherever a menu lists it;
  the catalogue's default menu lists it straight after Move (setting catalogue version 3)
- separators

Every capsule names its menu capsule in `interaction.menu`. The built-in `menus.default` is used unless a type or
capsule says otherwise. One menu can serve every table, a capsule can have its own, and a person can point at their
own menu. All of it layers like every other setting.

The validator checks a menu against each capsule that uses it. It refuses an item that offers a setting that's off
for that capsule's type, a toggle on a setting that isn't on/off, a picker on one that isn't a choice, a write to a
scope the setting doesn't allow, or a part the capsule doesn't have. It follows linked groups all the way through,
and refuses links that loop (A opens B opens A) or point at something that isn't a menu. Nesting has no depth of its own:
submenus written in place are bounded by the 64-level JSON nesting every document has, and linked menus end where a link would
loop. capc walks each linked menu once and the app builds a linked menu only when it is reached, so menus linked by two
paths don't multiply the work (issue 1011; that work is what the six-level cap REQ-0010 step 7 removed had bounded).

## Interaction state machines

`behaviour.show_machine` defaults to `machines.bar_show`, whose states must be exactly `hidden` and `visible`.
`behaviour.pop_out_machine` defaults to `machines.pop_out`, whose states must be exactly `docked` and `floating`.
`behaviour.drag_machine` defaults to `machines.drag`, whose states must be exactly `resting` and `dragging`.
`behaviour.layout_machine` defaults to `machines.layout_switch`, whose states must be exactly `settled` and `choosing`;
the app reads it on its root capsule. Each setting accepts a capsule reference at shared or personal scope. The engine
runs one instance of the named machine per capsule that uses it. A missing capsule, a non-machine, or a machine with
different states is refused.

| Example | What it checks |
|---|---|
| [custom-show-machine.json](examples/valid/custom-show-machine.json) | A bar names its own show machine |
| [show-machine-missing.json](examples/invalid/show-machine-missing.json) | Missing show machine |
| [show-machine-not-machine.json](examples/invalid/show-machine-not-machine.json) | Show reference is not a machine |
| [show-machine-wrong-states.json](examples/invalid/show-machine-wrong-states.json) | Wrong show states |
| [pop-out-machine-missing.json](examples/invalid/pop-out-machine-missing.json) | Missing pop-out machine |
| [pop-out-machine-not-machine.json](examples/invalid/pop-out-machine-not-machine.json) | Pop-out reference is not a machine |
| [pop-out-machine-wrong-states.json](examples/invalid/pop-out-machine-wrong-states.json) | Wrong pop-out states |

## Frame types

Each type the CAS frame uses has a valid example and a refused one, refused for a rule of its own type.

| Example | What it checks |
|---|---|
| [dock-tabs.json](examples/valid/dock-tabs.json) | A dock on a page with two children in its tabs host |
| [text-note.json](examples/valid/text-note.json) | A text capsule on a page |
| [dock-wrong-host.json](examples/invalid/dock-wrong-host.json) | A dock's only host is tabs |
| [text-as-host.json](examples/invalid/text-as-host.json) | A text capsule has no host to hold children |
| [codes-layout-on-a-text.json](examples/invalid/codes-layout-on-a-text.json) | A text capsule declares a layout: only a layout capsule does |
| [codes-text-unknown-prop.json](examples/invalid/codes-text-unknown-prop.json) | A text capsule's content names a prop the text type doesn't have |
| [content-placeholder.json](examples/invalid/content-placeholder.json) | A text key names a {placeholder} in en-GB that is not an input port |
| [page-order.json](examples/valid/page-order.json) | A page ordered after the panel beside it by its placement.order, which a page takes from core 20 (#688) |
| [page-setting-off.json](examples/invalid/page-setting-off.json) | A setting a page's type turns off |
| [page-placement-locked.json](examples/invalid/page-placement-locked.json) | The rest of placement stays locked for a page: it can't move itself with placement.target |
| [several-apps.json](examples/valid/several-apps.json) | Jot and its home page each keep a place on the Map page's canvas (placement.map_position), which apps and pages take from core 31 while the rest of their placement stays locked (IMP-0017) |
| [variable-as-of-zone.json](examples/invalid/variable-as-of-zone.json) | A variable's as_of (core 21, #742) names a zone the pinned tzdata release doesn't have |
| [folders.json](examples/valid/folders.json) | A script that grants a folder to a group capsule, lists it, reads a file in it and saves into it, through the folder effects of core 22 (BRN-0141) |
| [folders-not-group.json](examples/invalid/folders-not-group.json) | A folder effect's folder names a variable: a granted folder is a group capsule |
| [folders-save-undeclared.json](examples/invalid/folders-save-undeclared.json) | A script takes save_to_folder without declaring files: ["write"] |
| [agent-tools.json](examples/valid/agent-tools.json) | The agent's rename, create and tree tools as scripts: in ports for the inputs, a call trigger, one change effect, and for create and tree a wait on the result event wired to the return (core 29, BRN-0152); with core 30, its order tool (IMP-0011) |
| [agent-tool-input-unwired.json](examples/invalid/agent-tool-input-unwired.json) | A tool script leaves its rename effect's name input unwired |
| [agent-tool-action-not-effect.json](examples/invalid/agent-tool-action-not-effect.json) | A tool script's effect step names focus, a command order of the person's layer, not an effect |
| [agent-tool-result-type.json](examples/invalid/agent-tool-result-type.json) | A tool script returns capsule.created's capsule reference into a text output |
| [agent-order-to-text.json](examples/invalid/agent-order-to-text.json) | An order tool script wires a text input into the order effect's to, a step's capsule reference (core 30) |
| [effect-handler-unknown.json](examples/invalid/effect-handler-unknown.json) | A package effect names a handler the engine hasn't got |
| [setting-field-binds-record.json](examples/invalid/setting-field-binds-record.json) | A setting field bound to a record, not a setting |

## Named layouts

A named layout is a capsule of type `layout`, owned by the person who saved it. The type has no renderer, forms or
hosts: a named layout is data that is never drawn, so it has no home. Its `layout` field holds the person's name for it
and one entry `{capsule, setting, value}` per personal value they held for a placement or layout setting when they saved
it: `placement.*`, `layout.*` except `layout.locked`, and `state.fold_kept`. Applying it writes the entries as their own
values in one change set and resets their values for the settings it doesn't list; previewing draws them without
saving. capc checks each entry: the capsule exists, the setting is one of those, the value fits the setting's
value type, and no capsule and setting appear twice. Only a layout capsule declares a `layout`, and it must.

| Example | What it checks |
|---|---|
| [named-layout.json](examples/valid/named-layout.json) | Four entries over two capsules |
| [named-layout-setting-outside.json](examples/invalid/named-layout-setting-outside.json) | An appearance setting and the layout lock, which a layout doesn't record |
| [named-layout-value-type.json](examples/invalid/named-layout-value-type.json) | A value that doesn't fit the setting's value type |
| [named-layout-unknown-capsule.json](examples/invalid/named-layout-unknown-capsule.json) | An entry for a capsule that doesn't exist |
| [named-layout-duplicate.json](examples/invalid/named-layout-duplicate.json) | The same capsule and setting twice |

## Hotkeys

A keymap is a capsule of type `keymap`. Its bindings are the setting `content.keymap.bindings`, and its cheat-sheet
view has Design parts: sheet, binding, keys, key cap, action, clash, section title. Every capsule names its keymap in
`interaction.keymap`. The built-in `keymaps.default` holds the app-wide keys, and keymaps layer like every other
setting: type, capsule, shared, personal, override.

A binding has a trigger, a target and a scope.

**Triggers:**
- a key combination (Ctrl+Shift+M)
- a sequence of up to three (g then p)
- **held keys plus the mouse wheel**: each notch steps the target forward or back. With preview on, it shows each step
  while the keys are held and acts when they're released, as the layout switcher does.
- held keys plus a click
- a long press

**Targets:**
- a built-in action: the menu's actions plus focus, open menu, close and the switches (layout, page, tab, theme, zoom)
- any setting: toggle an on/off, cycle a choice, step a number by a set amount, or set a value
- a menu capsule, opened at the pointer
- any capsule: show, focus, open, pop out, show/hide

**Scope:**
- global: works anywhere
- focused: only while the capsule using the keymap, or one inside it, has focus
- hovered: only while the pointer is over it

**Built in** (`keymaps.default`):

| Keys | Does |
|---|---|
| Ctrl+Alt + wheel | switch layout, with preview |
| Shift+F10 and the context-menu key | open the menu |
| Ctrl+Shift+D | debug colour |
| Escape | close |
| F1 | help |

The example table keymap adds:
- Shift + wheel: step page size by 25
- Alt+P: pinned first, on or off
- Ctrl+Shift+M: the table menu
- g then r: go to Rooms
- Alt + click: move

**The validator refuses:**
- the same keys bound twice in one keymap and scope
- the same keys bound app-wide by two keymaps
- keys the browser or operating system keep for themselves (Ctrl+W, Ctrl+T, Alt+F4 and the like)
- the wheel driving something that can't step
- toggling a setting that isn't on/off, or cycling one that isn't a choice
- a focused binding changing a setting that's off for the capsule using it
- links to menus or capsules that don't exist

Menu items show the keys bound to them from the keymap, so keys are never written in two places.

## Logic

The logic engine's model:
- exact 9-decimal numbers
- units that never mix (wires must match type and unit; see Units)
- known / unknown / error values, where only a known true passes
- the 22 ops: program, input, const, disabled, clock, compare, range, member, math, clamp, round, convert, all, any,
  not, count_in_window, timer, cycle, latch, sample, peak, emit
- one writer per input
- loops allowed only through a stateful op
- a program's verdict must be true/false
- running programs pin capsule revisions, so editing never changes a running program

Added on top of the engine's model (BRN-0008 to BRN-0011):
- **Variables.** A variable capsule declares a value type, starting value, lifetime and audience. A local
  one lives inside a program or script and is read by wire from its `value` output; a shared one is read anywhere
  through a `variable` binding. Only `set` steps change it, and they must all be in one script.
- **select and fallback.** select gives `then` or `else` by its true/false `when`; fallback gives `otherwise` when
  `value` is unknown or an error. Inputs and output share one value type.
- **is_known, ne, mod, abs and neg (core 28).** is_known gives true for a known value and false for an unknown or an
  error: the one op that reads them as values. compare's `ne` is true when a and b differ. math's `mod` gives the
  remainder with a's sign, `div_by_zero` by zero; `abs` and `neg` take only `a`, an int or a decimal, and a result past
  the safe range is `overflow`.
- **cache.** Passes `value` through to `out` and remembers it. While `value` is unknown or an error it keeps giving
  the last known value until that is older than `max_age_ms` (at most a day), then gives unknown, so a short data
  blip doesn't stop a program. It is stateful, like sample. Caching a capsule's resolved settings belongs in the app,
  keyed by revisions, never as stored copies (decision `capsule_caches`).
- **Reuse by reference.** A `use` capsule runs a program or script by id at a pinned revision, with exactly that
  component's interface ports. Inside a component, its own input ports feed its children and its outputs are fed
  by them. A component can't use itself, directly or through others.
- **Scripts.** A script is a capsule whose body is capsules: steps run in `flow` order when a `trigger` fires
  (a call, a catalogued event, a button's press gesture, a clock or a declared value change). `branch` exits then or else; `loop` repeats
  its body for each item or until a condition, never more than `max_iterations`; `set` writes a variable; a `use`
  of a script is a call; `return` gives the script's outputs; `effect` is the only way out, and one that can move
  money must need approval. Each exit leads to one step, every step is reachable from a trigger, and the flow has
  no cycles. A script states `max_effects`, the most effects one run may take: each effect step counts once per
  pass of every loop it sits in, a call counts the called script's own maximum, and both ways out of a branch
  count. Executions through a loop's body and done exits add when they reach the same step: a three-pass loop
  reaching one notify step through both exits needs `max_effects` of at least four.
  No money-moving effect runs in a loop unless the whole batch is approved at once (decision `scripting_choices`;
  scripts have no parallel branches, so loops and a `use` with `each` are the only batches). Every step a loop's `body` exit reaches runs
  once per pass. A money-moving effect step there, directly, through a nested loop or through a `use` of a script
  that can move money, is refused unless that loop or an enclosing one sets `batch_approval: true`. A loop that
  sets it asks one approval request before its first pass. The request states the list of money-moving actions
  every pass up to `max_iterations` would take and covers them all. The approval itself is unchanged: owner
  gives it, and it expires and fails closed. A money-moving effect outside any loop asks as before. Every path
  counts: the step is refused when any path from a trigger enters an unbatched loop's body and reaches it without
  entering a batched loop's body, so a batched loop covers only the passes that run inside it, not a sibling loop
  that shares the step. An effect that moves no money but whose `compensate` chain does counts as money-moving,
  since a failed run undoes it once per completed pass. A `use` with `each` runs its script once per list item,
  outside any loop, so a `use` with `each` of a script that can move money is a batch too (decision
  `money_loop_batch_approval`). It is refused unless it sets `batch_approval: true` itself or every path to it
  enters a batched loop's body; set, it asks one approval request before its first call, stating every
  money-moving action the calls up to `max_items` would take. In an unbatched loop it keeps the loop's refusal
  alone, even with its own `batch_approval`, since the loop repeats the batch. `batch_approval` on a `use` without
  `each` is refused (`L_USE_EACH`). A plain `use` of such a script outside loops asks as each of its effects does.
  capc applies this rule.

  | Example | What it checks |
  |---|---|
  | [loop-batch-approval.json](examples/valid/loop-batch-approval.json) | A loop with `batch_approval` around a money-moving effect |
  | [loop-batch-inner.json](examples/valid/loop-batch-inner.json) | An unbatched outer loop around an inner loop that sets it |
  | [loop-money-sibling-batched.json](examples/invalid/loop-money-sibling-batched.json) | Two loops share the money-moving step and only one sets it |
  | [loop-money-compensation-unbatched.json](examples/invalid/loop-money-compensation-unbatched.json) | A loop repeats an effect whose compensation moves money, without it |
  | [loop-money-unbatched.json](examples/invalid/loop-money-unbatched.json) | A money-moving effect directly in a loop body without `batch_approval` |
  | [loop-money-nested-unbatched.json](examples/invalid/loop-money-nested-unbatched.json) | One in a nested loop, where neither loop sets it |
  | [loop-money-use-unbatched.json](examples/invalid/loop-money-use-unbatched.json) | A loop body that uses a script that can move money, without it |
  | [use-each-batch-approval.json](examples/valid/use-each-batch-approval.json) | A `use` with `each` of a script that can move money, setting `batch_approval` |
  | [use-each-batch-loop.json](examples/valid/use-each-batch-loop.json) | The same `use` with `each`, without it, inside a loop that sets it |
  | [use-each-money-unbatched.json](examples/invalid/use-each-money-unbatched.json) | A `use` with `each` of a script that can move money, with neither |
  | [use-batch-approval-without-each.json](examples/invalid/use-batch-approval-without-each.json) | `batch_approval` on a `use` without `each` |

  Operation lookup uses a capsule's own `logic.op`, falling back to its type's `logic.op`. A program or
  script can therefore be used by reference without repeating the operation in its instance record.
  A script recognised through its type with no instance `logic` field takes its type's `logic.max_effects`,
  which the image records in the capsule's `execution.op`; a script with no `max_effects` on itself or its type is
  refused. Calls use that same budget; a script containing effects must have a sufficient `max_effects`.
  Rules, cells, variables and uses of programs are its values, wired and checked as in a program. A text
  view of a script is an editor feature over the same capsules, so it needs nothing here.
- **Op signatures.** `core.json` has an `ops` section with one entry per op the capsule schema allows: its
  parameters, type variables and what they may be, its ports (name, direction, type or type variable, required,
  many), the exits of a script step and whether it keeps state. A logic capsule's ports are exactly its op's: a
  port declared on the capsule or its type that the op lacks is refused with the nearest names suggested, and
  each type variable is bound to one
  value type per capsule, so a compare's `a` and `b` must share a type. Ports the op fixes may be left out and are
  filled in. Ports that come from elsewhere say so: a variable's, an input's and a const's from their
  `value_type`, a set's from its variable, a use's from its component, a trigger's from its event, an emit's from
  its event, an effect's from its action and a return's from its script's outputs.
  Each required input needs a wire or binding, including inferred ports. A fixed value comes from a wired const
  capsule. Component interface inputs are supplied at each use; declaring a port alone supplies no value.
  Unknown event, effect and capsule type names suggest up to three catalogued names valid at that use site by edit distance, then lexical order, with no distance cut-off.
<!-- trace: IMP-0008 REQ-0024 REQ-0025 REQ-0026 ARC-0011 -->
- **Events.** The `events` section gives each event an id, a payload and who may raise it. The renderer raises a
  closed list of gestures, reported once each: `gesture.press`, `gesture.drag`, `gesture.long_press` and
  `gesture.resize`; every decision about them stays in capsule logic (decision `scripting_choices`). A trigger on
  an event names a catalogued event and its outputs are the payload; a button trigger is the press gesture on its
  capsule. `emit` raises only a catalogued event that logic may raise; anything outside the app goes through an
  effect step. A package declares its own events, starting with its name and raised by logic.
- **Effect actions.** The `effects` section gives each action a handler from the engine's fixed list (`notice`,
  `navigate`, `request`, `signals`, `files`, and `change` from core 29), its parameters, `moves_money`, `needs_approval` and how long an approval request lasts
  (`request_lifetime_ms`, one hour when absent). A request nobody answers in time fails closed. The `request`
  handler always needs approval, including for package-declared actions regardless of their flags. An action
  that moves money needs approval from owner; other approvals follow `access.edit_shared`. An effect
  step names a catalogued action, its ports are the action's, and it can't lower `moves_money` or
  `needs_approval`. An action may declare a `rate_limit` (from core 25, BRN-0130 J5): at most `count` of it are
  handed to the host in any `per_ms` of the run's recorded time, across every run in a session; one more fails its
  step with `rate_limited` (a catch exit can take it) and isn't handed on, and a run with no recorded time fails
  closed. `notify` allows 5 in 10 seconds. [secret-uses.json](examples/valid/secret-uses.json) declares one on a
  package action; [effect-rate-limit-zero.json](examples/invalid/effect-rate-limit-zero.json) is refused for a count
  of 0. A package declares its own actions, starting with its name, on the same handlers. The core
  seeds only what the shell plainly needs:
  - `notify` (notice): shows a person a notice, so a script can say what it did or why it stopped, such as a
    finished layout switch or a refused change;
  - `open_capsule` (navigate): opens, shows and focuses a capsule, so a script can take a person to a page or
    pop-out it is about.
  - `retokenise` and `reset_signals` (signals): work a capsule's token out again, or take new baselines for the
    signals it has switched on (Signals).
  - the agent tool's operations (change, core 29): below.
- **Groups.** For hosts and for belonging to a program, script or state machine, a group's members count as its parent's: a host
  that takes a type takes it inside a group too.

### The agent tool's operations as effects (BRN-0152, core 29)

The agent harness builds each of its tools as a script (decision harness-tools-skills): its interface in ports are the
tool's inputs, a call trigger starts it, one effect step does the operation, and it returns. Core 29 adds what those
effect steps take, with no new capsule type. The `change` handler reads or changes the world's own declarations through
the store's checked change-set path (`apply_change_set` and `undo_change_set`), never a person's layer, so its effects
are not the command orders of core 24 (`rename`, `move` and the rest in `actions`), which write the person's own layer.
The agent tool runs them; the app runs none, and shows each as not runnable here (`cas.effect.agent_only`), as it does
a request.

- **Write effects**, one per change operation of `scripts/agent-tool`, each one checked change set made by the agent
  (a refused change writes nothing and fails the step): `create`, `rename`, `move`, `delete`, `set_setting`, `undo`,
  `set_text`, `add_theme`, `add_script`, `add_trigger`, `add_step`, `set_value`, `change_logic`, `remove_logic`,
  `add_variable`, `change_variable`, `bind`, `add_rule`, `wire`, `add_output`, from core 30 `order` and from core 32 `add_input`. Their inputs are the operation's
  arguments, by the same names: a capsule as a capsule reference, a type or theme as a reference to one, an argument
  the operation may leave out as an `optional`, and a free-shaped one (a setting's value, a step, an op, a value type,
  a theme's tokens) as JSON text, since no value type takes any value. `create` raises `capsule.created` with the new
  capsule and its host, since the id it makes when none is given (from the parent and the name, not yet taken) can't
  be worked out in logic.
- **Read effects**: `list_types`, `tree`, `positions` and `screenshot` raise `types.listed`, `tree.read`,
  `positions.read` and `screenshot.taken`. Each event carries the result as JSON content kept once by its hash, as
  `file.opened` carries a file (`result`; up to 16 MiB, above the 11.5 MB CAS image a tree is drawn from), and
  `positions.read` and `screenshot.taken` the PNG (`image`). A tool script waits on its event and wires the payload to
  its return. The events are the engine's (`raised_by: engine`), so no capsule type raises them.

[agent-tools.json](examples/valid/agent-tools.json) holds the rename, create and tree tool scripts.

Core 30 (REQ-0008, IMP-0011) adds `order`, the running-order line the Map page draws thick: its inputs are `script`,
`from` (an object of `step` and `exit`, the step the line leaves and the exit it leaves by) and `to` (a step of the
same script), and it joins that exit to that step, replacing the line already leaving the exit, raising the script's
`max_effects` to what a run may then take (both ways out of a branch count). The compiler judges the
script's flow as for any change: the step must have the exit, every step must still be reached and the order must not
loop. [agent-order-to-text.json](examples/invalid/agent-order-to-text.json) is refused for wiring a text into its `to`.

Core 32 (REQ-0009, FAIL-0112) adds `add_input`: its inputs are `program`, `name` and `value_type` (JSON text), and it
gives the program an input port of that type (giving a name it already has changes its type). The program's rules read
it by wire, so a list op can run the program once per item, the compiler checking its ports against the op as for any
component (`T_COMPONENT_INTERFACE`). [agent-tools.json](examples/valid/agent-tools.json) holds its tool script too.

## Variable lifetime, instance state and timer controls

Variables require `lifetime` and `audience` alongside `value_type` and starting `value`. Unknown or
missing declarations are refused. `audience` replaces the old `scope` field without changing its
local/shared meaning: local variables live inside a program, script or state machine and are wired there; shared
variables may be read by permitted components through a variable binding. All set steps for one
variable belong to one writing script or state machine. CAS machine variables declare session lifetimes.

| Lifetime | Value lasts | Kept by |
|---|---|---|
| `run` | Until the run ends; a new run starts from the declared value/default | The run |
| `session` | Until the app closes or restarts | The runtime Session |
| `device` | On this device until cleared, one value for every profile on it | The host's device storage |
| `person` | With the person's local profile | The store, per profile |
| `world` | For everyone | The store |

The runtime applies one rule to local and shared variables, in scripts, programs and state machines alike
(decision `variable_lifetimes`): a run reads the last committed value of a variable that outlasts a run, else
its declared value; its writes commit only when it ends without an error; a run variable never keeps a write past
its run; and a machine's locals belong to each instance. A called script keeps its lasting locals from one call to
the next, in the same run or a later one. A Session holds session, device, person and world values only through the host:
the host gives the values it kept when it opens the Session (`Session::keep`; the wasm ABI's `open` takes them as
`kept`), and reads back what the Session then holds after each machine or script run (`Session::lasting`; each run's
reply and `inspect` carry them as `lasting`). The host carries session values into the Session that replaces one while the app runs (when
the image changes); after an app restart only device, person and world values come back, and a different device or
profile starts from what its own storage holds.

Person state belongs to the active local profile (REQ-0022, decision `plan_audit_choices`); no sign-in
or global person id is required. Audience controls which components can see a value. It does not let
one profile read another profile's personal state.

Every capsule instance can declare typed state with defaults, for example:

```json
"state_fields": {
  "folded": {
    "value_type": {"kind":"bool"},
    "default": false,
    "lifetime": "person",
    "audience": "shared"
  }
}
```

Field defaults must fit their descriptors, including nested values and units. Every field requires
a lifetime and audience. Local instance fields can be read or written only by that instance's
contained logic; shared fields are available to other permitted components. Fields belong to the
instance, so two instances have separate values. Reads and writes of undeclared fields are refused.
Lasting writes use the store's atomic change-set path when a run ends. A waiting run keeps its starting
snapshot; waiting does not commit writes early or refresh that snapshot.

The catalogue adds these signatures. All steps have next/catch/finally exits and error_code/error_reason
outputs using the existing error descriptors. State_get is a rule with no exits. Here `T` is the exact
descriptor of `capsule.state_fields[field]`, and an event's payload ports come from its catalogue entry.

| Op and parameters | Inputs → outputs | Stateful |
|---|---|---|
| `state_get(capsule, field)` | none → `out: T` | false |
| `state_set(capsule, field)` | `value: T` → error outputs | false |
| `wait(event, timeout_ms?)` | none → event payload and error outputs | false |
| `debounce(event, duration_ms, timeout_ms?)` | none → latest event payload after a quiet period, plus error outputs | true |
| `throttle(event, duration_ms, edge, timeout_ms?)` | none → event payload and error outputs | true |
| `timer_start(timer)` | none → `started: signal` and error outputs | false |
| `timer_cancel(timer)` | none → error outputs | false |

Debounce waits for an event and restarts its quiet period whenever another arrives. Throttle passes at
most one event per window across runs of the same step: `edge: leading` takes the first; `trailing`
takes the latest at the window end. Both name catalogued events, preserve their payload types and use
the existing logic.wait_timeout_ms default and applicable ceilings; expiry reports timeout. Their
duration, timer duration and clock period must meet logic.min_period_ms.

The existing timer rule retains start/stop/reset signal inputs and due output. Timer_start names a
timer rule in the same script and must wire its started output to that timer's start input. Timer_cancel
must name a timer owned by the same script, and every flow path to cancellation must pass a successful
timer_start for that timer. A foreign timer, an unstarted timer and a branch or trigger that bypasses
the start are refused. A start's catch/finally route does not establish a successful start.

A timer trigger (`on: timer`, goal 28d) names one of its own script's timer rules in `ref` and starts a run with
no payload when that timer comes due; the run takes the due, so a one-shot timer stops and a repeating one is next
due one period after the due time it passed. A timer trigger without `ref` is refused with `L_TRIGGER`, and one
naming a timer another script owns, or anything but a timer, with `L_TIMER_OWNER`. A script's running timer is a
lasting value the host keeps on the device, under the timer's id, until it comes due or is cancelled, so it keeps its
phase across a store refresh, Hide and Restore, a reload and an app restart. A program's own timer rule is kept the
same way (its next due time, on the clock its evaluations are given), so a new session keeps its phase too.

`core.json.trigger_kinds` is the closed list: call, event, button, clock, change and timer. Packages cannot add
kinds. Existing event and button triggers retain their catalogued payloads.

An event trigger on an event whose payload names the capsule it came from (every core event does) names the capsules
it listens to in `from` (core 17, issue #584), and the event starts its script only when the payload's capsule is one
of them, so several apps in one image never run each other's scripts: a row of one table runs that table's scripts,
and an input's value only the scripts naming that input. capc refuses such a trigger without `from`, and `from` on any
other trigger, with `L_TRIGGER`, and a named capsule that doesn't exist or doesn't raise the event with
`L_TRIGGER_SOURCE`: a table raises `table.row_selected`, an input `input.<its kind>`, a capsule declaring
`behaviour.signal_<name>` or `behaviour.spatial` true its `signal.<name>` or `layout.box`, a variable or a capsule with
state fields `state.changed`, and a drawn capsule any other renderer event. A test capsule whose trigger payload names
a capsule the trigger doesn't listen to is refused with `X_TEST_SOURCE`. The runtime refuses a run from such a trigger
whose payload's capsule it doesn't name (`R_TRIGGER`), and a write notifies only the `state.changed` triggers naming
what it wrote; the app delivers an event only to the triggers naming its capsule. There is no listen-to-everything
form: a script that serves several capsules names each of them. The refused examples are
`examples/invalid/event-trigger-unsourced.json`, `examples/invalid/event-trigger-wrong-source.json` and
`examples/invalid/test-trigger-wrong-source.json`. A change trigger declares
`source: variable` with ref naming the variable, or `source: state` with ref naming the instance and
field naming its declared field. Its payload is the engine's catalogued `state.changed` event:
capsule (a capsule reference) and field (token text). Variable changes use field value. Packages cannot
raise engine events. Unrelated trigger parameters and unknown kinds, events, variables or fields are refused.

A script is refused if its own emit names an event that triggers it, or its own set/state_set writes
the variable or field that triggers it. An event trigger on state.changed also conflicts with the
script's own writes to a capsule it names in `from`. A script is also refused when it re-triggers itself through other scripts:
its writes fire another script's trigger by the same rules, and so on back to it. Every script on
such a loop is refused, naming the shortest way round (`examples/invalid/state-chain-self-trigger.json`).
A script's writes include those of every script or program it calls with `use` or a list op (`map`,
`filter`, `reduce`, `group`), since a call runs in the caller's run. A script refused for firing itself
directly is not refused again for a longer loop.
Causal-chain limits continue to bound event chains that don't loop. `examples/valid/state-and-time.json` covers the declarations and all new ops;
the state-*.json refused examples and their expect-capc.json pins cover invalid contracts. Executing timers,
keeping values across the named boundaries and proving actual timing remain IMP-0011's work.

**state_set at run time (goal 28c).** The runtime runs state_set and state_get by the variable rule above. A state_set
write applies when the run ends without an error; until then a local field reads it as the run's working state (a
state_get after the write sees it) and a shared one reads the field as the run found it. A run-lifetime field never
keeps a write past its run. A session, device or person field is held by the Session and reaches the host the way a
lasting variable does: the host gives what it kept (`Session::keep_state`; the wasm ABI's `kept` takes
`{capsule, field, value}` beside variables) and reads back what runs left (`Session::held_state`; each run's `lasting`
carries `{capsule, field, lifetime, value}` after the variables). CAS keeps session state in page memory, device state in
the device's storage and person state in the store's person-state rows for the profile (the change set's `state`
entries, above), so a script's counter survives a reload and a restart and each profile has its own. The store keeps
person state only, so capc refuses a state_set of a world-lifetime field (`L_STATE_WORLD`,
`examples/invalid/state-set-world.json`); a value for everyone belongs in a world-lifetime variable. A committed write
starts the change triggers on its field (`source: state`) as a shared variable's write starts those on the variable.

## Data value types

These descriptors work on ports and in stored values. Records, lists and maps reuse `ObjectType`, `ListType`
and `MapType`; their shapes are checked on const and variable values and preserved across wires. Existing
const and cache capsules carry the examples in `examples/valid/data-value-types.json`. Their computing
signatures and control forms are listed below.

| Type | Descriptor example | Value example |
|---|---|---|
| Optional | `{"kind":"optional","of":{"kind":"date"}}` | `null` (absent), or `"2024-02-29"` |
| Tagged union | `{"kind":"union","cases":{"date":{"kind":"date"},"ready":{"kind":"bool"}}}` | `{"case":"ready","value":true}` |
| Record | `{"kind":"object","fields":{"ready":{"kind":"bool"}},"required":["ready"]}` | `{"ready":true}` |
| List | `{"kind":"list","item":{"kind":"date"},"max_items":4}` | `["2024-02-29"]` |
| Map | `{"kind":"map","value":{"kind":"zone"},"max_entries":4}` | `{"local":"Europe/London"}` |
| Interval | `{"kind":"interval","of":{"kind":"decimal","unit":"percent","min":"0","max":"100"},"with_best":true}` | `{"lo":"18.5","hi":"21","best":"20"}` |
| Date | `{"kind":"date"}` | `"2024-02-29"` |
| Time of day | `{"kind":"time_of_day"}` | `32400000` ms after midnight |
| Zone | `{"kind":"zone"}` | `"Europe/London"`, `"Etc/GMT+5"` or `"UTC"` |

An optional wraps any value type: null is absence; a present value must fit `of`. A union value contains
exactly `case` and `value`; unknown cases and extra fields are refused. Records refuse unknown fields and
require every field named in `required`. Lists check each item, size and uniqueness; maps check each value,
size and Token-shaped keys. These types can nest inside one another.

Intervals wrap int, decimal, duration or timestamp descriptors. Every supplied `lo`, `hi` and `best` must
fit `of`, including its range and units. Either bound may be omitted for an open end; `lo_inclusive` and
`hi_inclusive` default to true. Supplied lower bounds cannot exceed upper bounds. `with_best` defaults to
false; when true, a value may include `best`, which must lie inside the bounds, respecting exclusivity.
Empty intervals are allowed without a best value. Decimal comparisons use scaled integers, preserving
all nine decimal places even when the integer part is large; no floating-point conversion is used.

Dates use four-digit years and valid Gregorian months and days, including leap-year checks. Times of day
are integers from 0 through 86399999 ms. A zone must have the identifier shape (letters, digits, underscore,
plus or minus, optionally separated by slashes, with each component beginning with a letter) and name a zone or
link of the pinned IANA tzdata release; `zone Mars/Olympus is not in tzdata 2026f` is refused
(`examples/invalid/data-zone-unknown.json`). The host's zone database is never consulted: the release is the
vendored `vendor/tzdata/tzdata2026f.tar.gz`, which `scripts/tzdata_table.py` reads offline into the committed table
`tzdata/zones.json` (`--check` says whether the table is current). capc checks against that
table, and the app image pins the rules of each zone its documents name (`zone_rules`, below).

## Ops on structured values

These are static contracts for REQ-0039; executing them belongs to IMP-0011. All new ops are stateless,
have no flow exits, and run on `rule` capsules. `catalogue/core.json` lists their parameters and ports;
`schemas/capsule.schema.json` checks the parameter shapes. `value_type` supplies the exact descriptor
shown as `V` below. Ports preserve nested descriptors, including units, bounds and list constraints.
An input is required unless marked `?`. An optional value is written `optional<T>`.

| Op and parameters | Inputs → outputs |
|---|---|
| `record_get(value_type: object, field)` | `record: V` → `out: field type`, wrapped as optional when the field is not required |
| `record_make(value_type: object, field_ports?)` | One input per declared field, optionally renamed by field_ports, required according to `V.required` → `out: V` |
| `record_with(value_type: object, fields)` | `record: V`, plus one required input per field named in `fields`, of that field's type → `out: V`: a copy with those fields replaced (core 28) |
| `map(value_type: list, component, revision)` | `items: V` → `out: list<component.out>` |
| `filter(value_type: list, component, revision)` | `items: V` → `out: V` with `min_items: 0` |
| `reduce(value_type: list, result_type: A, component, revision)` | `items: V, initial: A` → `out: A` |
| `sort(value_type: list, order: asc/desc, by?)` | `items: V` → `out: V`; with `by`, records ordered by that required ordered field (core 28) |
| `count(value_type: list, component, revision)` | `items: V` → `out: int` in count: how many items the program keeps (core 28) |
| `find_first(value_type: list, component, revision)` | `items: V` → `found: bool, out: optional<V.item>`: the first item the program keeps, stopping there (core 28) |
| `list(value_type: list, fn)` | `items: V`, and by fn (core 28): `length` → `out: int` in count; `at`, `index: int` → `found: bool, out: optional<V.item>`; `contains`, `value: V.item` → `out: bool`; `slice`, `start, end: int` → `out: V` with `min_items: 0`; `append`, `item: V.item` → `out: V`; `concat`, `other: V` → `out: V`; `distinct` → `out: V` with `min_items: 0`; `sum`, `min`, `max` → `out: V.item` |
| `group(value_type: list, component, revision)` | `items: V` → `out: map<list<V.item>>` keyed by token text |
| `optional_make(value_type: optional<T>)` | `value: T` → `out: V`; use `const` null for absence |
| `optional_read(value_type: optional<T>)` | `value: V, fallback: T` → `present: bool, out: T` |
| `union_make(value_type: union, case)` | `value: V.cases[case]` → `out: V` |
| `union_read(value_type: union, case)` | `value: V` → `matched: bool, out: optional<V.cases[case]>` |
| `interval_make(value_type: interval<T>, lo_inclusive?, hi_inclusive?)` | `lo?: T, hi?: T, best?: T` → `out: V` |
| `interval_read(value_type: interval<T>)` | `value: V` → `lo: optional<T>, hi: optional<T>, best: optional<T>, lo_inclusive: bool, hi_inclusive: bool, width: optional<W>`: W is T from zero up, or a duration for timestamps (width from core 28) |
| `interval_math(value_type: interval<T>, fn: add/sub/min/max/intersect)` | `a: V, b: V` → `out: V`; intersect (core 28) gives the values both hold, unknown when they share none |
| `interval_contains(value_type: interval<T>)` | `interval: V, value: T` → `out: bool` |
| `interval_overlaps(value_type: interval<T>)` | `a: V, b: V` → `out: bool`: whether they share a value (core 28) |
| `interval_clamp(value_type: interval<T>)` | `interval: V, value: T` → `out: T`: value held inside, refused past an exclusive bound (core 28) |
| `date_add()` | `date: date, days: Days, zone: zone` → `out: date`; declare `days` as an int descriptor in `count` |
| `time_add(fn: add/sub)` | `at: timestamp, duration: Duration, zone: zone` → `out: timestamp`; declare `duration` as a duration descriptor |
| `time_at()` | `date: date, time: time_of_day, zone: zone` → `out: timestamp` |
| `time_parts()` | `at: timestamp, zone: zone` → `date: date, time: time_of_day` |
| `time_between()` | `from: timestamp, to: timestamp` → `out: Duration`, the time left until `to`, zero once it isn't after `from`; declare `out` as a duration descriptor |
| `format(value_type: object, text_key)` | `args: V` → `out: text` (plain, at most 16384 UTF-8 bytes) |
| `join(value_type: list, separator)` | `items: V` of token or text_key text or a choice → `out: text` (plain, at most 16384 UTF-8 bytes) (core 28) |

Record field and union case names must exist. `record_make` reserves `out` for its result; use
`field_ports: {"out":"value"}` to build a record containing an out field. Aliases must name declared
fields and produce unique input names. The `best` port exists on interval make/read only when `with_best` is true.
Missing interval bounds are open ends; inclusivity defaults to true. Interval arithmetic supports int,
decimal and duration, using exact comparisons and matching inner units; it does not add timestamps.
Bounds propagate under the chosen operation, with best absent unless both inputs supply it. Runtime
checks reject results outside the descriptor and a best value outside its bounds.

List functions name a pinned **program** interface: map takes `item → out`; filter takes
`item → out: bool`; group takes `item → out: text` with format `token` and `max_bytes: 64`;
reduce takes `item, accumulator → out`, with accumulator and out exactly `result_type`. The interface
combines ports declared by the component's type and the component itself. Extra ports,
wrong directions and mismatched item or result types are refused. These calls participate in cycle and
depth checks, including when a component takes its op from its type. Map preserves order and the input
maximum length; its result does not promise uniqueness or a minimum length. Filter preserves order and
uniqueness. Reduce folds left, returning initial for an empty list. Sort is stable and accepts int,
decimal, duration, timestamp, date and time_of_day items. Group preserves item order within each key;
its entry and group-size bounds are the input maximum length.

**Compute ops (core 28, BRN-0130).** Every list function makes at most one pass over the list (distinct compares
pairs), so its cost is bounded by the declared `max_items`, at most the world's `data.list_items`; `count` and `find_first` run their program
once per item at most, as map does. Nothing out of range panics: `at` past the end gives `found: false` and an absent
`out`; a `slice` bound past the end stops at the end, and an end before the start gives no items; `min` and `max` of no
items give unknown, and `sum` of none gives zero in the item's unit; an `append`, `concat` or `map_put` past
`max_items` or `max_entries`, and a `join` past the out text's 16384 bytes, are refused when the result is checked
against its port; a sum past the decimal range is `overflow`. `map_get(value_type: map)` takes `map: V, key: token` and
gives `found: bool, out: optional<V.value>`; `map_put` takes `map, key, value: V.value` and gives `out: V`, replacing an
entry already there; `map_keys` gives the keys as a unique token list in key order. `join`'s separator is one of none,
space, comma, comma_space, dot, slash, colon, dash, underscore or pipe, never free text: display text comes from
`format`. capc refuses a `format` whose template, in any locale, names a placeholder its args record doesn't declare or
leaves one unclosed (`TXT_FORMAT_PLACEHOLDER`); before core 28 that was found only when it ran. `record_with` refuses a
field its record doesn't declare (`T_RECORD_FIELD`, with the nearest names) and one named `record` or `out`.
`examples/valid/compute-ops.json` uses every one; each has a refused example `examples/invalid/compute-*.json`.

Date addition uses signed civil days in the supplied zone. Time addition uses elapsed milliseconds;
subtraction selects `fn: sub`. `time_at` and `time_parts` use the zone's offset in force at the instant,
daylight saving included, from the rules the app image pins; combining a local date and time with a zone
refuses a local time the clocks skip or repeat, and a zone the image pins no rules for, at runtime. UTC
and the fixed Etc/GMT offsets need no rules. Arithmetic execution is outside this validator. Formatting
resolves `text_key` in the text table and substitutes the named args; a literal template or missing key
is refused before a run. The rendered result is plain text.

The existing control ops have these additional forms:

| Op and parameters | Ports and flow |
|---|---|
| `branch(kind: union, value_type, cases: [{case, exit}])` | Input `value: V`; each named case exit plus required `default` |
| `branch(kind: ranges, value_type, ranges: [{interval, exit}])` | Input `value: V`; first matching interval exit plus required `default` |
| `loop(kind, max_iterations, batch_approval)` | Existing items/item or until ports, plus `index: int` in count, from 0 through 99999; body/done exits; `batch_approval` (optional) approves every money-moving action of all passes at once |
| `return()` | Inputs are the containing script's outputs; ends the current run immediately, including from a branch or loop body |
| `use(component, revision, each: true, max_items, batch_approval)` | Each interface port becomes a list of its original type, bounded by max_items; script calls retain next/catch/finally; `batch_approval` (optional, with each only) approves every money-moving action of all calls at once |

A branch without kind keeps its boolean `when` input and then/else exits. Multi-way branches require a
flow edge for every arm and default; case names and arm exits cannot repeat. Arm exits cannot reuse
the reserved control exit names. Unlisted union cases, unknown values and values outside all ranges
take default. Range bounds are checked as interval values of the branch's scalar type. Ordered,
overlapping ranges use their declaration order. All branch forms also permit catch/finally.

The loop index is zero-based and only readable in body steps or rules wired into those steps, never
after done. Every flow path to an index consumer must enter through that loop's body exit; a second
trigger or another path cannot bypass it. Return uses the existing finally routing when cleanup is declared. With `use.each`, all
input lists must have equal length at runtime and calls run in list order; empty lists make no calls.
Outputs collect results in the same order. Each and max_items must appear together. A script call's
maximum effects are multiplied by max_items when checking its caller; ordinary calls keep their
existing signatures and timeout checks. The calls are a batch: a `use.each` of a script that can move money
needs its own `batch_approval: true`, or a batched loop around it on every path, as the Scripts section
describes. `batch_approval` is valid only with each.

**Saved records (goal 28c).** Records a script adds to, changes and removes are a shared variable whose value type is a
list of records, with the lifetime the records should have: `person` keeps them in the store for the active profile,
so they survive a reload and a restart and another profile sees its own (`world` keeps one list for everyone, `device`
one per device). The store keeps the whole list as the variable's one lasting value. A table shows it by binding its
`rows` port to the variable. Three rules work on such a list, each naming the `key` field that identifies an item: a
required text, int, choice or date field, matched by its value as text, exactly as a table's key is, so the key a
`table.row_selected` gives wires straight in.

| Op and parameters | Inputs → outputs |
|---|---|
| `records_find(value_type: list of records, key)` | `items: V, key: text` (plain, up to 256 bytes) → `found: bool, out: optional<V.item>`: the first item whose key is `key` |
| `records_put(value_type: list of records, key)` | `items: V, record: V.item` → `out: V`: the first item with record's key replaced in place, else record added at the end |
| `records_remove(value_type: list of records, key)` | `items: V, key: text` → `out: V`: every item whose key is `key` dropped, the rest in order |

A put past the list's `max_items`, or a removal below its `min_items`, is refused when the result is checked against
`V`. A script reads the list through a variable binding on `items` and keeps the result with a `set`; new ids usually
come from the script's own state (state_set, above). capc refuses a value type whose item isn't a record
(`T_RECORDS_ITEM`) and a key that isn't a required text, int, choice or date field of it (`T_RECORDS_KEY`, with the
nearest field names). `examples/valid/records-and-state.json` adds, renames and removes records and counts ids in the
script's own state; `records-item-not-record`, `records-key-unknown` and `records-key-kind` in `examples/invalid/` are
pinned in `expect-capc.json`. Shopping (`packages/cas/frame/shop.*.json` and `pages.shop*.json`) is built from them.

`examples/valid/new-type-ops.json` covers every new op, typed wires, both multi-way branches, early
returns, loop index and list application of programs and scripts. Each new op has a refused signature
in `examples/invalid/ops-*.json` and a pin in `expect-capc.json`, with additional checks for units,
component interfaces and cycles, interval best, formatting keys, branch defaults and batch effects.

## Value type equality

Value types compare in canonical form: object keys are sorted at every level, arrays keep their order, and
fields equal to their documented default are treated as absent. A list descriptor with `unique: false`
equals one without `unique`; interval `with_best: false` likewise equals omission. Normalisation also
reaches descriptors inside optionals, unions and intervals. For ordinary data, `const`, `enum`, `uniqueItems`
and list `unique` checks use plain canonical form: every field remains significant, even in a record that
resembles a descriptor.

`examples/valid/value-types-canonical.json` demonstrates nested reordered keys and an explicit default;
`examples/invalid/value-types-different.json` changes the uniqueness rule and is refused.
`examples/valid/unique-record-data.json` keeps records with an absent flag and an explicit false flag distinct.

## Units

A unit is declared, never assumed. Each has an id, the dimension it measures and its scale to that dimension's base
unit, as an exact decimal. The core catalogue declares seven:

| Unit | Dimension | Scale |
|---|---|---|
| none | none | 1 |
| count | count | 1 |
| ratio | ratio | 1 |
| percent | ratio | 0.01 |
| ms | time | 1 |
| px | length | 1 |
| px_per_ms | speed | 1 |

Positions and boxes are plain records in these units, not types of their own: a point is `x` and `y` in px, a
vector is `x` and `y` in px_per_ms, and a box is `x`, `y`, `width` and `height` in px. A wire from a vector into a
point is refused, since speed is not length (`examples/valid/spatial-records.json`,
`examples/invalid/spatial-speed-as-position.json`).

The core `layout.box` event carries these records. The renderer raises it for a capsule whose `behaviour.spatial`
setting is on, after a layout pass or a resize, and logic reads it in its next step
(`examples/valid/spatial-layout-box.json` starts a script on it). Its payload:

| Field | Meaning |
|---|---|
| box | the capsule's box in px, from the top left of the document |
| centre, corners | the middle and the four corners of that box, in px |
| screen | the window's inner width and height in px (the viewport) |
| fraction | the box divided by the screen's width and height, so a capsule below the first screenful has a y above 1 |
| relations | one entry for each capsule it is connected to or names, never all pairs |

Each relation names the other capsule and gives its box, measured the same way. `left_of` is true when that box
ends at or before this one's left edge, and `above` when it ends at or before this one's top edge. `inside` is true
when that box lies wholly within this one, `overlapping` when the two share any area, and `distance` is the
straight-line distance between their nearest points in px, 0 when they touch or overlap. The list holds up to 1024 entries,
under the world's `data.list_items` (4,963 by default, [Platform limits](#platform-limits)).

**Units in mul and div (V8, core 28).** add, sub, min, max, mod and compare need one unit. mul and div need a side in
`none` or `ratio` (an int with no unit counts as none): mul may take it on either side, div only as `b`, and `out` takes
the other side's unit, so 300 px by a ratio of 0.5 is 150 px. When both sides are none or ratio, a ratio side makes the
result a ratio. px by px, percent by percent, none divided by px, or any product of two durations has no unit and is
refused: capc says why (`T_OP_UNIT`) and the runtime refuses it too. The catalogue states it on math's type variable
(`scale_when`). Derived units such as px per ms stay declared units that `convert` reaches, not products.

A package declares more in its `units`, each id starting with its name and a hyphen (`acme-lux`). The validator
refuses a value type, port or op naming a unit nobody declares, a unit declared twice, and a `convert` between
dimensions: percent converts to ratio, never to ms.

## Signals

A capsule can switch on, one by one, signals that say how it stands (decision capsule_signals, REQ-0044). Each is a
bool setting in the behaviour group, off by default, with shared and personal scopes:

| Setting | Event | Raised by | Value |
|---|---|---|---|
| `behaviour.signal_changed` | `signal.changed` | engine | true while its token differs from the baseline token |
| `behaviour.signal_moved` | `signal.moved` | renderer | true while its box differs from the baseline box |
| `behaviour.signal_visible` | `signal.visible` | renderer | true while it is drawn, not hidden or folded, and at least partly in the viewport; being covered doesn't count |
| `behaviour.signal_focused` | `signal.focused` | renderer | true while focus is in it |
| `behaviour.signal_status` | `signal.status` | engine | `ready`, `loading`, `empty`, `stale` or `error` |

Each event raises when its value flips, and carries the capsule, the new `value` and `signals`: every signal the
capsule has switched on with its value now, so a script that starts on one reads them all. The first observation after
a signal is switched on, or after a reset, sets the baseline and raises nothing. The token is the runtime's hash of the
capsule's canonical resolved state (its compiled content and every setting after all layers, so a write hidden under a
higher layer leaves it alone); it lives in the running app and is never stored. Two effect actions with the `signals`
handler act on a capsule a script names: `retokenise` works its token out again, and `reset_signals` takes new
baselines. Status is `ready` or `error` until goal 21 brings loading, empty and stale. A signal run carries the chain
of the run that caused it, so a capsule reacting to its own signals stops at its chain budget. With every signal off
nothing is measured, hashed or raised (`examples/valid/signal-events.json` starts a script on `signal.visible` and
resets the capsule's signals).

## Packages (data only)

A package is namespaced by its name, and must name every renderer it needs. The app refuses one that needs a renderer
it doesn't ship. Every object is closed (no unknown fields), so there is nowhere to put a script, a URL to load or a
hook. Ownership comes from the installing app, never from the package.

## Checking

### Example corpus

`capc corpus` (`cargo run --offline -p capsule-compiler --bin capc -- corpus`) checks the examples as CI does: every
`examples/valid` document passes together, and each `examples/invalid` file is refused with the refusal
[examples/expect-capc.json](examples/expect-capc.json) pins for it, its code, path (from `.` in the refused file) and
message in capc's words. The pins sit beside `invalid/`, not in it, so nothing reads them as an example.
capc is the only checker: the reference checker `validate.mjs`, its compiler differential and the reasons it pinned in
`invalid/expect.json` were retired in ticket 2717.

### Change sets

`schemas/change-set.schema.json` defines `capsuleer/change-set@1`. It carries an id, maker, intent,
`base_world_revision`, `check_only`, whole-capsule `put` entries with `replaces_revision`, revisioned `delete`
entries and text entries keyed by locale. New capsules use `replaces_revision: null`; edits and deletions must
name the current capsule revision. A replacement's own `revision` must equal the stored revision plus one;
keeping, lowering or skipping revisions is refused. A capsule may appear only once across puts and deletes.

Types change through the same set. Each `types` entry carries a whole `capsuleer/capsule-type@1` document and
`replaces_version`. A new type has `replaces_version: null` and version 1; a held one names its held version and gives
exactly that version plus one, so a stale, missing or skipped version is refused. The world holds one version per type
id. Every capsule that survives the set pinned to the replaced version must be re-put in it, pinned to the new one, or
the set is refused naming each ("capsule X still pins type T version N"), and a put pinned to a version no `types`
entry provides is refused as before. A core type changes only with a release, never by a change set. A package's type
can be revised only in a set made by that package or the system; anyone may add or revise a standalone type. A type
id may appear only once in `types`. Puts in the set are checked against the new version, and the whole trial is then
checked as usual, so a change to a type's parts, hosts, forms, policy or renderer passes only if every surviving
capsule and stored value still does. Its text keys must resolve like a capsule's. The checked session checks a set
with `types` in full rather than through its incremental shortcut. The store saves each type with the rest of the set:
a standalone type replaces its document, a package's type its entry in the package's `types`, and a new type is a
document of its own. The saved world is then checked in full, and the catalogue identity the checkpoint is bound to
is recomputed in the same commit.

| Example | What it checks |
|---|---|
| [change-set-type-revision.json](examples/valid/change-set-type-revision.json) | A package's type gains a part and its one capsule is re-pinned |
| [change-set-type-new.json](examples/valid/change-set-type-new.json) | A new standalone type and a capsule of it |
| [change-set-type-unpinned.json](examples/invalid/change-set-type-unpinned.json) | A capsule left on the replaced version |
| [change-set-type-stale.json](examples/invalid/change-set-type-stale.json) | A stale replaces_version |
| [change-set-type-replaces-null.json](examples/invalid/change-set-type-replaces-null.json) | A held type given as new |
| [change-set-type-version-skip.json](examples/invalid/change-set-type-version-skip.json) | A skipped version |
| [change-set-type-core.json](examples/invalid/change-set-type-core.json) | A core type |
| [change-set-type-owner.json](examples/invalid/change-set-type-owner.json) | A package's type revised by a person |
| [change-set-type-twice.json](examples/invalid/change-set-type-twice.json) | One type twice |
| [change-set-type-put-unrevised.json](examples/invalid/change-set-type-put-unrevised.json) | A put pinned to a version no entry provides |
| [change-set-type-host-removed.json](examples/invalid/change-set-type-host-removed.json) | A removed host a surviving capsule lives in |

The setting catalogue's next version changes through the same set too. A `catalogues` entry is a delta:
`{catalogue: "setting_catalogue", replaces_version, version, add, revise, migration?}`. `replaces_version` is the held
version and `version` exactly one more. The core catalogue changes only with a release, so `catalogue: "core"` is
refused, and there is no new setting catalogue, so a null `replaces_version` is refused; the setting catalogue appears
at most once. Each `add` entry is a new setting definition whose `since` is the new version, and the ledger grows by the
added ids in that order. Each `revise` entry replaces an existing setting's definition, keeping its group, its since and
every scope a stored value uses (an override isn't one of a setting's scopes). The step needs exactly one migration
from the held version: the `migration` the entry carries, or one the world already holds, never both. Its
`map_value` and `retire_values` steps apply to held stored and own values before the trial checks them, so a value that
no longer fits its revised type is refused unless the migration maps or retires it, and its rename and retype targets
must exist. The set's own puts and `set` entries stay as written: each must fit the new version as given. The entry applies before `set`, `reset` and `state`. The checked session checks a set with `catalogues` in
full. The store saves the entry with the rest of the set: the catalogue's document gets the added and revised settings
and the new version, the ledger the added ids, a carried migration is a document of its own, and the values the step's
migration maps or retires move with it. The saved world is then checked in full, and the catalogue identity the
checkpoint is bound to is recomputed in the same commit. The store saves only the version its build ships (images
built against another are refused with `R_CATALOGUE`), refusing any other with `R_CATALOGUE_SHIPPED`, and saves a step only when its catalogue and any carried migration are the
ones released for that version, whoever sends it (`R_CATALOGUE_RELEASED`, naming what differs); file mode checks any next
version.

| Example | What it checks |
|---|---|
| [change-set-catalogue-revision.json](examples/valid/change-set-catalogue-revision.json) | The next version (3) adds one setting and carries its migration, since the world holds none from 2 |
| [change-set-catalogue-stale.json](examples/invalid/change-set-catalogue-stale.json) | A stale replaces_version |
| [change-set-catalogue-version-skip.json](examples/invalid/change-set-catalogue-version-skip.json) | A skipped version |
| [change-set-catalogue-core.json](examples/invalid/change-set-catalogue-core.json) | The core catalogue |
| [change-set-catalogue-new.json](examples/invalid/change-set-catalogue-new.json) | A new catalogue (null replaces_version) |
| [change-set-catalogue-twice.json](examples/invalid/change-set-catalogue-twice.json) | The setting catalogue twice |
| [change-set-catalogue-add-exists.json](examples/invalid/change-set-catalogue-add-exists.json) | An added setting that exists |
| [change-set-catalogue-add-since.json](examples/invalid/change-set-catalogue-add-since.json) | An added setting since an older version |
| [change-set-catalogue-revise-unknown.json](examples/invalid/change-set-catalogue-revise-unknown.json) | A revised setting that doesn't exist |
| [change-set-catalogue-revise-group.json](examples/invalid/change-set-catalogue-revise-group.json) | A revised setting moved to another group |
| [change-set-catalogue-revise-since.json](examples/invalid/change-set-catalogue-revise-since.json) | A revised setting's since changed |
| [change-set-catalogue-revise-scope.json](examples/invalid/change-set-catalogue-revise-scope.json) | A dropped scope a stored value uses |
| [change-set-catalogue-value-fit.json](examples/invalid/change-set-catalogue-value-fit.json) | A stored value that no longer fits, with no migration mapping it |
| [change-set-catalogue-migration-held.json](examples/invalid/change-set-catalogue-migration-held.json) | A second copy of the held migration |
| [change-set-catalogue-migration-step.json](examples/invalid/change-set-catalogue-migration-step.json) | A carried migration for another step |
| [change-set-catalogue-migration-target.json](examples/invalid/change-set-catalogue-migration-target.json) | A carried migration that renames to an unknown setting |

The corpus holds every shipped migration (to 3), so a missing migration, a carried one, and a value the migration maps
or retires are checked by capc on the corpus without the example that steps to 4 ([catalogue_changes.rs](../crates/capsule-compiler/tests/catalogue_changes.rs),
with its cases in `crates/capsule-compiler/tests/catalogue-change-cases.json`).

#### Platform limits

<!-- trace: REQ-0010 ARC-0007 -->
Setting catalogue 15 marks the platform's limits (REQ-0010 step 3, ARC-0007 points 2 to 4). A setting whose definition
has `limit` is one: `limit.section` says where the Settings page shows it (`runs`, `program_size` or `data_sizes`) and
`limit.evidence` what backs its range and default: `measured` (an `evidence/` file, the day it was checked and a note),
`source` (a URL or repository path, the day and a note) or `unproven` (how it will be measured). The note and measure
words are catalogue text keys (`note_key`, `measure_key`), checked as every text key is. The fifteen run budgets
(`logic.step_budget` to `logic.max_fan_out`) keep their ranges and defaults and are unproven. Four data limits are new,
scope system: `data.list_items` (items in a list or entries in a map, 1 to 249,999, default 2,499, measured in
`evidence/BRN-0161/list-measurements.md`), `data.text_bytes` (1 to 16,384), `data.file_bytes` (1 to 1,048,576) and
`data.folder_files` (1 to 1,000), each unproven with today's number as its default and most.

Setting catalogue 16 sets every limit's range and default from `evidence/BRN-0161/budget-measurements.md` under Rule B,
a person's wait (the owner's choice, 23 Nov 2026: time 10 s at most and 1 s by default, memory 256 MiB and 16 MiB), and
marks each measured: the run budgets and data sizes take that file's Rule B column, `data.list_items` moves with
`logic.step_budget` under its own rule (1 to 49,641, default 4,963), and the three timeouts and `logic.min_period_ms`
keep their ranges. `logic.time_budget_ms` counts a run's working time: the recorded clock's advance while it waits (a
wait, an awaited event or an effect's completion) is not counted, and the timeouts bound the waiting; a called
script's own work counts.
`setting-migration-16.json` maps the shipped values over a new ceiling to it (Lifts' 200,000 steps, the old ceilings the
run-rules example and CAS's showcase and run-cancel scripts declared), so a store holding them steps to 16; any other
value outside its new range refuses the step with its range, and the store stays at 15.

A size bound in a value type (a text's `max_bytes`, a list's `max_items`, a map's `max_entries`, an int's `max`) is a
whole number or names a limit, `{"limit": "data.list_items"}`, and the schema's own 1,024 and 16,384 ceilings are gone. capc gives a
named limit the world's value of that setting and refuses a capsule's own number above the world's `data.list_items`
(lists, maps and a use with each) or `data.text_bytes` (texts), naming it (`T_LIMIT`); a name that isn't a whole-number
limit is refused the same way. The world's value is, for now, the newest stored system value for every capsule (`"*"`),
else the default, as `logic.max_nodes` and the other run budgets are read today. A port the catalogue names a limit on
carries that value in the image, so the runtime and the app see a number; the runtime reads a limit a declaration
names as the shipped default until step 4. Core 35's ports name the limit they copied: the change effects' value and
JSON inputs `logic.value_bytes` (issue 964), `records_find`'s and `records_remove`'s key (issue 604),
`read_folder_file`'s name and `bind`'s output `data.text_bytes`, the file size ports `data.file_bytes`, `csv_read`'s rows
`data.list_items` and `folder.listed`'s files `data.folder_files`. A test declaration's files (test.schema.json) are
bounded by `data.file_bytes` too; a JSON-schema length can't name a setting, so the test runner refuses a longer file,
naming it.

A wire or a binding joins two ports by the way values flow (the ARC-0007 point 4 ruling): the types have the same
shape, and each bound of the source lies inside the target's (`max_bytes`, `max_items` and `max_entries` no larger, an
int's `min` and `max` inside). A narrower source joins a wider target; a wider one is refused with `L_WIRE_TYPE` or
`T_BINDING_TYPE`, as before. A named limit compares by its world value. A control's or input's value bound to a
variable reads it and writes it back, so both ways must fit there.
[join_rule.rs](../crates/capsule-compiler/tests/join_rule.rs) proves each case. So an input that names a wider limit
still takes every document wired to it.

Core 36 (issue 985) names the limit on the output ports that still copied a number: the count and list length outputs,
`layout.box`'s relations and `csv_read`'s refused rows `data.list_items`; the error reasons, `csv_read`'s refused reason,
`table.row_selected`'s key and `input.text`'s value `data.text_bytes`. A list declared up to `data.list_items` items is
then counted in full ([list_counts.rs](../crates/capsule-runtime/tests/list_counts.rs)), and a run-time value's reason
no longer has value-types' 200 (the runtime holds one within `data.text_bytes`, the app's save reason too). An output is
the source of its wires, so each document joined to one moved with it (ARC-0007 point 11): `capc widen` checks a world
and, while a join is refused, raises the narrower side's type where it is written (a declared port, an op's
`value_type` or `result_type`, a variable's type) to what the wider side carries, copying a named limit as named, until
the world is accepted. It only raises a maximum or lowers a minimum, so every kept value still fits. `capc widen --write
FILE ...` rewrote the shipped worlds' documents this way, and a store's core adoption widens its own copies in the same
system revision, listing them (`widened`) in its outcome and log
([core_adoption.rs](../crates/capsule-store/tests/core_adoption.rs), from a store at main's core 35).

Core 37 (REQ-0013) adds the outside call actions `call_web` and `call_web_with_secret` with the schema's new
`answers`, the agent tool's `add_secret` and `add_call` change actions and the `call_failed` error; it removes and
narrows nothing, so a store adopts it as it is. [Outside calls](#outside-calls-req-0013-core-37) says what they do.

Core 38 (REQ-0014) adds the agent harness: the `agent_prompt` and `agent_reply` change actions, the `agent.continued`
event and the `agent_failed` error; it also removes and narrows nothing. [The agent harness](#the-agent-harness-req-0014-core-38)
says what they do.

A store holding an older catalogue adopts core 35 after its catalogue step, since core 35's group policy names catalogue
15's settings: the dev store's refresh tries the core first and, refused while a step is due, steps the catalogue and
then adopts it. [core_adoption.rs](../crates/capsule-store/tests/core_adoption.rs) proves it on a store holding main's
core 34, catalogue 14 and agent package.

A limit's world value has one place, `platform.settings`: a world-level group capsule (ARC-0007 point 1). Core 35's
group type turns every limit setting on after `"group:logic": "off"`, and `A_LIMIT_PLACE` refuses a limit setting's
value on any other group. A second `platform.settings` is refused as declared twice (`R_DUPLICATE`). The world-wide
stored rows (`"*"`) still hold today's values until step 4 moves them into `platform.settings`, so they are not refused
yet. [limit_settings.rs](../crates/capsule-compiler/tests/limit_settings.rs) proves each refusal with a case that passes
beside it, and [list-over-limit.json](examples/invalid/list-over-limit.json) and
[limit-on-group.json](examples/invalid/limit-on-group.json) are the refused examples.

Core 35 also drops a family's `max_members`, which nothing read, and the ceilings on a loop's `max_iterations`, a use
with each's `max_items`, a plain wait's `duration_ms` and a cache's `max_age_ms` (the run budgets bound the first three;
the last bounded no resource).

REQ-0010 step 7 sorted the document-shape caps by what each protects
([caps-reasons.md](../evidence/BRN-0161/caps-reasons.md)). The caps that keep one capsule inside one Convex document,
bound a machine's checking cost or a document's nesting, or keep a catalogue inside one store call stay at their
values. The rest, which protected nothing, are gone from the schemas: a record's 64 fields (and `record_with`'s copy),
a choice's 64 values, an int's 8 special values, every identifier's length (capsule, dotted, setting, type and maker
ids, and each field that copies one), every renderer-contract prop's own size (each now names `data.text_bytes` or
`data.list_items`, as a value type must state one), a menu's 48 items, a submenu's 32 and capc's six-level
`A_MENU_DEPTH`, a keymap's 128 bindings, 3 chord steps, 3 held keys and 3,000 ms long press, a named layout's 80-character
name, and a theme's 512 tokens with the theme and Design maxima (px, font size, letter spacing, blur, animation).
Minimums, format rules, the 4 modifiers and opacity's percentage stay. No schema carries a revision of its own, so,
as core 35's removals were, the files changed in place; this paragraph is their history entry.

#### Adding a setting catalogue release

A store more than one version behind is stepped by the build's refresh (`scripts/dev_store.py`, run by
`scripts/cas.py`) through every version in turn, one checked change set each, so each step uses that version's own
catalogue and migration (decision catalogue_steps_through_releases, amending Q3). The store saves the version its build ships and
the versions it released on the way, which are the ones `catalogue/setting-ledger.json` records. A refused step stops
the refresh there, and the store keeps the version it reached. To release version N+1 when `catalogue/settings.json` is
at N:

1. Copy `catalogue/settings.json`, unchanged, to `catalogue/releases/settings-N.json`. `releases/` holds every released
   version from 2 below the shipped one; `settings.json` is always the newest.
2. Make the change in `catalogue/settings.json`, set its `version` to N+1, and give any added setting `since: N+1` and
   its id in the ledger's `settings`.
3. Record version N+1 and the SHA-256 of the new catalogue's canonical JSON in the ledger's `versions`. The hash is
   `sha256` in `scripts/tests/test_setting_catalogue_versions.py`.
4. Add `catalogue/setting-migration-<N+1>.json`, the step from N, with at least one step. Every baseline finds it by
   name (`capsule_compiler::setting_migrations`, `crates/capsule-store/build.rs` and `dev_store.setting_migrations`), so
   nothing lists it by hand.
5. Rebuild what the catalogue feeds (the CAS and demo images, the matrix, the generated types and the app-image fixtures'
   `built_against`), and move the version numbers in the catalogue change examples and tests on by one.

`test_setting_catalogue_versions.py` checks that each release in `releases/` matches its ledger hash and that none is
missing. The refresh checks the same before its first write, and refuses naming the release that doesn't match.

A set can also bring themes (ticket 2697). Each `themes` entry is a whole `capsuleer/theme@1` document that adds a theme
the world lacks, or replaces a held one at a newer version (an older or equal version is refused with `R_THEME_VERSION`,
and a theme id appears at most once, `R_THEME_TWICE`). It is checked as a shipped theme is: the theme schema, the same
token names and kinds as the world's default theme (appearance.theme's default, or every other theme when the world has
no such setting; `T_TOKEN`), and every token reference and contrast pair in every theme (`T_TOKEN`, `T_CONTRAST`, naming
the theme, capsule, part, state and pair). Themes apply before `catalogues`, so a catalogue step can offer a theme the
same set brings, and the checked session checks a set with `themes` in full. The store saves a new theme as a document
of its own and a newer version in place of the held document, so the next emit carries it. The store refuses a theme
with the id of a theme CAS ships unless it is exactly the shipped theme (`R_THEME_SHIPPED`): every person shares those,
and a new version comes only with a CAS release. A store can still hold a theme at a shipped id with other content,
saved before a release shipped that id or before the store refused it; no change set can replace it once its version is
the shipped one or higher. The store's core adoption (`adopt_shipped_core`, which takes nothing from its caller) puts
the shipped theme back in that row, whatever its version, and leaves an exact shipped theme and a theme with an id of
its own as they are; `scripts/dev_store.py`'s refresh calls it when such a theme is held. A value naming the theme still
refers to it, since the id stays. capc's
[themes.rs](../crates/capsule-compiler/tests/themes.rs) and the store's catalogue revision tests check them.

A set can also move the world to the next version of a schema. A `schemas` entry is `{adopt, replaces}`, each a
`urn:capsuleer:<name>:<version>` `$id`. The set adopts by reference a schema the installed toolchain already ships and
never carries schema text: `adopt` must be installed and listed in `schemas/index.json`, name the same schema as
`replaces` and be exactly its next version. `replaces` is the name's held version, so a stale one is refused, and it can
be `null` only for a schema the world holds no version of. In file mode a name's held version is the version the
world's documents of that name carry, which is 1 for every name today, including names no document uses; so a null
`replaces` is always refused there. A name appears at most once in `schemas`. The entries apply to the trial before
the puts. The trial then reads its document tags (`capsuleer/<name>@<version>`) and its menu, keymap and style value
schemas through the adopted set, so the set's puts, every stored document of an adopted name and every stored or own
value of that schema are checked against the adopted version, and one that fails it is refused. A set without
`schemas` is checked exactly as before. The checked session checks a set with `schemas` in full. Saving one is refused
until the store records the adopted set and the image digest follows it.

| Example | What it checks |
|---|---|
| [change-set-schema-not-installed.json](examples/invalid/change-set-schema-not-installed.json) | The next keymap schema, which no toolchain ships yet |
| [change-set-schema-version-skip.json](examples/invalid/change-set-schema-version-skip.json) | A skipped version, of a schema that isn't installed either |
| [change-set-schema-other-name.json](examples/invalid/change-set-schema-other-name.json) | One schema adopted in place of another |
| [change-set-schema-stale.json](examples/invalid/change-set-schema-stale.json) | A replaces that isn't the held version |
| [change-set-schema-replaces-null.json](examples/invalid/change-set-schema-replaces-null.json) | A null replaces for a schema the world holds |
| [change-set-schema-twice.json](examples/invalid/change-set-schema-twice.json) | One schema twice |

Only version 1 of each schema is installed, so an accepted adoption, and a stored document or value that fails the
adopted version, are shown on a copy of this folder with a next version installed
(`crates/capsule-compiler/tests/schema_adoption.rs`).

Stored setting values change through the same set. Each `set` entry carries a whole `capsuleer/setting-value@1`
document and the `replaces_revision` of the value stored at its address (capsule, setting, scope, and person or
locale where the scope needs one), or `null` when nothing is stored there; the value's own `revision` is then `1`, or
exactly that revision plus one. A global override is a `set` entry with scope `override`; `enabled: false` switches it
off and keeps its value. Each `reset` entry removes one stored value, named by that address and the `revision` it
removes; a stale revision, or a reset of a value that isn't stored, is refused. A personal reset names its person
and a locale reset its locale. Every set value is then checked as a stored value is: an unknown capsule or setting, a
scope the setting doesn't allow, a missing person or locale, `enabled` outside an override, a setting the capsule's
type locks or switches off, and a value its setting's type or limits refuse. An address may appear only once across
sets and resets. Refusals name `set[i]` or `reset[i]`; an entry for a capsule whose put failed its shape is named
unchecked. No shipped setting allows the locale scope yet, so the examples cover locale values only through a reset.

Person-lifetime state uses optional `state` and `state_reset` arrays. A write is
`{capsule, field, profile, value, replaces_revision}`: `profile` is the Token naming the local profile,
and `replaces_revision` is `null` for a first write or the stored state revision it replaces. The session assigns
revision 1, or the replaced revision plus one. A reset is `{capsule, field, profile, revision}` and removes that
profile's stored value so the field's default applies again. A stale revision or missing stored value is refused
by the incremental session. Each capsule/field/profile address occurs only once across both arrays; other profiles
have independent values and revisions. The capsule must exist after the change, the field must be declared in
`state_fields` with lifetime `person`, and the value must fit its `value_type`. Run, session, device and world state
cannot be stored this way. Refusals name `state[i]` or `state_reset[i]`; entries behind a shape-refused put are unchecked.
File worlds have no standalone state-row documents: capc checks the entries' shape, declarations, types and
duplicates there, while `Session.check_change_set` also checks revisions against the state the session holds, a
complete snapshot of rows shaped as `{capsule, field, profile, value, revision}` indexed by capsule (the retired
validate.mjs took the same snapshot through `newWorld(revision, heldRows)`). capc refuses deleting a capsule
with held rows, or removing, retyping or changing the lifetime of a field so a held row no longer fits, unless
the same change set resets each affected row at its stored revision. Those resets refer to the held rows even
when the new declaration is gone. Replacing a value does not substitute for that reset. Checks inspect only the
rows belonging to capsules the change set puts or deletes; other capsules' rows remain untouched.
An accepted write changes held state only through explicit `advance`; `check_only` has no advance token and writes
nothing. Saved compiler sessions preserve these rows and their revisions. Database persistence belongs to the store.

The validator applies the whole set to a private copy of the supplied world, then checks every capsule and
reference against that copy. A script and its trigger, or a capsule and its title text, can be created together.
Deleting a capsule is refused while surviving homes, wires, bindings, component uses or other checked references
still name it. The same set may remove or change those users. Errors name their item paths, including puts and
deletions; structurally invalid capsules do not stop checks of other sound entries.

Both values of `check_only` perform validation without changing the supplied world or any files. Saving,
atomic commits and recovery after interrupted writes belong to the store (IMP-0010). Several change sets are
checked independently against the supplied baseline; successful checks do not become stored input for later sets.

The file-based fixture world has revision `0`. To check a set against a supplied world revision, use
`capc check --world-revision 412 file.json ...`. Ordinary document arguments join the baseline before
change sets are checked. The example change sets are checks, rather than part of that baseline.

### Run rules and budgets

<!-- trace: TST-0022 -->

Programs and scripts declare run limits in sparse `values` settings under `logic`. Omitted values inherit
their type or catalogue defaults. Numeric values outside the catalogue range are refused. Stored system
limits also bound component declarations. Revisions select the current version of each setting record
separately. App-wide and capsule-specific ceilings combine by taking the smaller value; minimum periods
combine by taking the larger floor. These checks apply
before a run. Snapshot reads, FIFO queue handling, budget measurement and coded runtime failures belong to
IMP-0011; this validator does not run scripts or simulate overruns.

| Setting (`logic.` prefix) | Default | Allowed range / choices | Runtime overrun code |
|---|---:|---|---|
| queue_length | 873 | 0–2940 waiting triggers | queue_full |
| queue_policy | refuse | drop_oldest, drop_newest, refuse | queue_full |
| step_budget | 19856 | 1–198568 executed steps | step_budget |
| time_budget_ms | 1000 | 1–10000 ms of working time on the run's recorded clock, waits not counted | time_budget |
| memory_bytes | 4994186 | 1–79906987 live bytes | memory_budget |
| value_bytes | 2497103 | 1–39953648 encoded bytes per value | value_size |
| chain_steps | 19856 | 1–198568 steps shared across causally started runs | chain_budget |
| chain_length | 6618 | 1–66189 runs in one causal chain | chain_budget |
| min_period_ms | 10 | 1–60000 ms | — |

Queues are FIFO. A full queue drops its oldest or newest trigger, or refuses the incoming trigger, according
to `queue_policy`; all three report `queue_full`. A queue length of zero permits no waiting triggers. Runs
started by events a run caused share the causal chain's step and length budgets. The `errors` section in
`catalogue/core.json` declares the stable codes and their descriptions.

The validator also enforces the existing logic settings on every program and script:

| Setting | Default | Ceiling | What counts |
|---|---:|---:|---|
| logic.max_nodes | 804 | 2383 | Executable or port-bearing descendants, including through groups and nested components; referenced components are checked separately |
| logic.max_depth | 4 | 64 | Nested `use` calls; containment exposes nested uses without adding a call |
| logic.max_fan_in | 32 | 512 | Incoming wires, flow edges and bindings per node |
| logic.max_fan_out | 32 | 512 | Outgoing wires, flow edges and variable bindings per node |

These settings have a minimum of one. Use cycles are refused. Timer durations, clock-trigger periods and
count-in-window windows must meet the containing component's `logic.min_period_ms`. The valid `run-rules.json`
example covers queue policies, budget boundaries, graph limits, nested uses and minimum periods; refused
examples cover declarations outside their ranges and graphs or periods outside their configured limits.

### Coded errors, catch, finally and compensation

<!-- trace: TST-0023 -->

The `errors` catalogue adds `unknown_input`, `div_by_zero`, `overflow`, `timeout`, `refused`, `cancelled`,
`not_approved`, `parse_failed` and `approval_expired` alongside the run-budget codes above. Every code has a
description. `fail` runs on a rule or step capsule and declares `code` and `reason_key`; the code must exist
and the reason must resolve to non-empty base-language text. Error-state runtime values carry `code` and
`reason`. The valid error-handling example declares a failure for every catalogued code.

A script catches failures with flow entries such as
`{"from":"example.step","exit":"catch","codes":["timeout"],"to":"example.recover"}`.
Omitting `codes` catches all errors. Unknown codes, overlapping catches from one step and `codes` on another
kind of exit are refused. A failure exposes `error_code` and `error_reason` outputs on fail, wait, effect
and use capsules. An uncaught failure ends the run with its code and reason.

To declare cleanup, a script names its `finally` entry step. Every step before that entry has an explicit
`finally` exit to it: on an ordinary step this is the route for an uncaught failure; on a terminal return
it is the route for successful completion. Normal exits and catch paths must also reach the entry. The
validator refuses missing routes, branches that end early, wrong cleanup targets and cycles. The finally
entry cannot be a compensation-only step. Cleanup itself can fail, ending the run with that failure's code.
Scripts without cleanup do not declare `finally` or finally exits.

An effect can name a `compensate` effect-step id in its op. That step belongs to the same script, stays out
of normal flow and uses the same catalogue action signatures, required inputs, timeouts and approval rules
as every other effect. A failed or cancelled run undoes completed effects in reverse order. Compensation
chains must not recurse, and their effects count towards the script's `max_effects`. A money-moving
compensation still needs owner's approval; an unanswered approval expires with `approval_expired` and
fails closed. Lasting writes belong to the store's atomic change set; compensation covers outside effects.

`wait` names a catalogued event, gives its payload on output and has `next`, `catch` and `finally` exits.
Every wait, effect and script call has a timeout measured on the recorded clock. The optional op field
`timeout_ms` overrides its default; declarations outside the catalogue range or above an applicable system
ceiling are refused. System ceilings targeting the executing effect, wait or call capsule, its containing
script, or the whole app all apply; the smallest ceiling wins regardless of the records' relative revisions.
A use of a
program does not wait and cannot declare a call timeout.

| Default setting | Default | Allowed timeout | Failure code |
|---|---:|---|---|
| logic.wait_timeout_ms | 10000 ms | 1–300000 ms | timeout |
| logic.effect_timeout_ms | 30000 ms | 1–300000 ms | timeout |
| logic.call_timeout_ms | 30000 ms | 1–300000 ms | timeout |

`examples/valid/error-handling.json` declares a layout-switch failure, recovery, cleanup and restoration
effect. Refused examples cover unknown codes and events, missing reasons, invalid compensation signatures
and inputs, approval and compensation bounds, skipped cleanup and timeouts outside their ranges. These
are static checks. Taking catch exits, timing out, running cleanup and restoring a failed switch belong
to IMP-0011's runtime tests.

### Schema and example checks

```bash
cargo run --offline -p capsule-compiler --bin capc -- corpus
```

capc checks every schema and refuses any schema keyword it doesn't support, so nothing goes silently unchecked. It
checks the schema index, catalogue, core types and that every op has a signature. The valid examples must pass
together. Each invalid example must be refused with the refusal `examples/expect-capc.json` pins for it:

| Area | Refused examples |
|---|---|
| Packages | a script field, an unshipped renderer |
| Run rules | queue policy and numeric budget ranges, node count, fan in and out on programs and scripts, use depth, timer and clock periods, counting windows |
| Errors | unknown failure and catch codes, missing reasons, overlapping catches, invalid compensation, skipped finally paths and invalid wait/effect/call timeouts |
| Change sets | a bad capsule among good ones, a stale replaced revision, unchanged or lowered replacement revisions, a deletion still used by other capsules; setting values of the wrong type, out of range, locked by the type, without their person, with `enabled` outside an override, on a stale revision, or for an unknown capsule or setting; resets without their locale, of a value not stored, or of a stale revision |
| Ops, events and effects | a port the op lacks, a compare of two different types, a trigger on an unknown event, an emit of an uncatalogued event, an effect step on an unknown action, an effect step lowering `moves_money`, a script over its `max_effects` |
| Approval and supplied inputs | a request action without approval, a select without its then input, an effect without its amount parameter |
| Type ports and joined loop exits | an unknown port on a package-defined logic type, a shared body/done effect exceeding its script's maximum |
| Canonical types and schema index | value types differing in uniqueness, an index missing a schema, unknown index fields at the top level or in an entry, an index with every kind of problem at once (all ten are listed) |
| Secrets | a secret read by math, formatted, compared (even with eq), converted, recorded in a trace's log, fixed as text in a test, or reaching an effect its secret doesn't list |
| Variables, reuse, cache | a cache with input and output of different types, a cache with no maximum age, two scripts setting one variable, a binding to a local variable, a use of itself, a use pinned past the component's revision |
| Scripts | a loop with no maximum, an unreachable step, a flow that loops, an unapproved effect that moves money, a step outside a script, select inputs of different types |
| App and groups | an app with a home, a host refusing a type placed inside a group |
| Capsule identity | no intent, no description, a placeholder, an intent repeating the label, no maker, a text key with no en-GB text |
| Catalogue history | a setting newer than its catalogue, a setting missing from the ledger, a ledger setting gone from the catalogue, a gap in the migration chain, a catalogue version with no migration to it |
| Wiring | units that don't match, two writers on one input, a loop with no stateful op, a verdict that isn't true/false |
| Units | a unit nobody declares, a unit declared twice, a convert between dimensions |
| Settings | an unknown setting in a type's policy, a value for a locked setting, out of range, too many bytes, a personal value for a system setting |
| Structure | an unknown Design part, a theme token of the wrong kind, a home loop, a family id without its family's prefix |
| Menus | a setting that's off for the capsule, an unknown setting, a toggle on a non-on/off setting, a missing menu capsule, linked groups that loop, a link to something that isn't a menu |
| Hotkeys | keys reserved by the browser or system, the same keys twice in one keymap, the same keys app-wide in two keymaps, the wheel on something that can't step, toggling a non-on/off setting, a focused binding changing a setting that's off for the capsule |

`capc check file.json ...` checks documents of your own against the catalogue, core types and examples.
It also accepts a `capsuleer/schema-index@1` manifest to check against the index schema and the installed schema files.

## Traces, logs and isolated tests

`capsuleer/trace@1` records a run's target revision, world revision, source access
list and ordered steps. A step names its capsule and op, input/output values, exit
and error code. A `trace`
capsule holds the same document in its `trace` field. Its access list names
exactly what the target could reach: the target, everything homed under it and every
component it calls. It also names the data the target's steps read from outside it:
the variables they bind or watch, the state owners they read and the capsules wired
into them. A recorded value's provenance can name those. They stay data: a recorded
step must still be one of the target's own. Readers must satisfy all those capsules'
access rules. Access
must not depend on the run, or it would say which arm of a branch ran. So naming only
the recorded steps is refused, and so is naming a capsule the target can't reach.
Reach is judged against the loaded world for every trace, whatever its revision. An
older revision is no evidence of what the target could reach then, and an extra name
could still carry what ran. So an old trace naming a capsule its target no longer
reaches is refused, and such names must be dropped from old traces, as values
declared secret since must be redacted in them.

A trace is checked against the snapshot it recorded: the world at its `world_revision`.
The validator holds one snapshot, the loaded world, and an older revision proves
nothing. So every trace, whatever its revision, gets every check that doesn't depend
on its target's exact past form: access lists, step membership and ops, and
confidentiality and outcome redaction judged by today's declarations. A value
declared secret since must be redacted in old traces too. A trace older than the
loaded world relaxes only what later revisions may have changed. Its target revision
may be any up to the current one, and a port or exit shape that no longer holds (a
port since renamed or retyped, an exit since renamed) is accepted only redacted,
since nothing today vouches that it was public. A record whose port or source no
longer resolves, at a step a secret can reach today, isn't relaxed: it is refused, and
the trace must be rewritten or dropped (see Secret capsules below). A trace at the loaded revision must
name the loaded target revision and today's ports and exits. A trace newer than the
loaded world is refused.

A change set's proposed world is the revision it produces. Traces already stored are
older than it, so raising a traced program's revision
([change-set-trace-snapshot.json](examples/valid/change-set-trace-snapshot.json))
leaves them valid. A trace the change set stores must record that produced revision;
a newly supplied trace naming an older revision is refused.

Every recorded value carries provenance and an explicit `secret` marker.
`secret: true` permits only the source reference, with no payload. Settings,
stored setting values, capsules and ports can declare `secret: true`; bindings,
wires and stored values propagate confidentiality through one dataflow helper.
It connects variable `set`/read and instance `state_set`/`state_get` channels,
record and list operations, component interfaces, calls and returns. No operation
declassifies its inputs. Event payloads and change notifications retain the same
markers. State fields are identified by both owning capsule and field name.
Component outputs conservatively retain confidentiality from internal values;
caller context references to declared input names retain it from interface inputs.
An `event.<field>` context read retains confidentiality from each possible receiver
of that declared event payload. Missing payload fields and unresolved context,
table-field or future binding sources are confidential by default: traces must
redact them or be refused. External table fields have no confidentiality contract
in this schema set; matching a capsule or state-field name does not establish one.
No unresolved read is assumed public.
Control flow is part of the same dataflow and follows one program-counter label: for
each step, how secret it is that the step runs at all (decision
`trace_confidentiality_pc_label`). Everything a step computes is at least as secret as
its label. A step's decision is at least as secret as its label, its inputs and its
own confidentiality. The decision is which exit it takes and how it fails: a branch,
a `union` or `ranges` choice, a loop or effect exit, a catch. For a call, the decision
also covers how the called component ended, which is at least as secret as every
decision inside it. The label after a decision is at least as secret as the decision:
- every flow edge, catch and loop exits included, leads from a step's decision to the
  next step's label;
- a component's executable members run under its label, and a call runs its
  component under the call's label, with or without inputs. A component is judged by
  its most confidential caller, since a trace doesn't say who called it;
- an emit fires its event under its label and its `when` input, and the event's
  receivers (triggers and waits) run under that; a set or state_set fires the change
  triggers watching it;
- a state machine's guards and transition events decide its actions through one
  decision node per machine, so its checking grows with transitions plus actions,
  never with their product. The capsule and image schemas bound a machine to 64
  states, 32 entry and 32 exit actions each, and 256 transitions.

Anything unresolved, such as an unknown binding source, is confidential.

A trace records a step whose decision is confidential with its outcome redacted:
`exit` and `error_code` are both `{"secret": true}` (`RedactedOutcome` in
[trace.schema.json](schemas/trace.schema.json)). An outcome is redacted whole, exit
and error code together, and redacting a public outcome is allowed. A step whose
label is confidential isn't recorded at all, since its presence, order and count
would show which way the run went. A step deciding on a confidential value is
recorded at most once: its next visit, such as a loop's next iteration, runs under
that decision.
The validator's channel table checks public, leaking and redacted forms, including
reversed processing order, and confirms unrelated state fields stay independent.
Its outcome rows do the same for a branch, a union and a ranges choice, a loop exit
and an effect exit. They also refuse a step recorded past the redacted outcome, and a
half-redacted one. Its path rows do the same for a component called on a secret
branch's path, a loop's count and an event gated by a secret condition, where
redacting values and outcomes alone isn't enough. Two more rows come from Codex on
PR 69: a callee whose ending is decided by a secret makes its caller's outcome and
next step confidential, and access that names only the arm taken is refused.
A public-looking provenance reference cannot override a secret input or derived
result. Ordinary record fields
such as `lookup_key` or `title_key` are data when carried as typed values.
These markers describe confidentiality. A secret itself is a secret capsule, below.

### Secret capsules

A secret is a capsule that logic can pass on but never read (decision `secrets_as_handles`, REQ-0051). A capsule
of the core `secret` type runs the `secret` op, which declares what the secret is for (its `value_type`,
`{"kind": "secret", "purpose": ...}`), who may use it (`users`, people, agents, packages or the system), the effect
actions that may consume it (`effects`) and its `handle`: the name of the key store entry holding the value. It
holds the handle, never the value, and its `out` output carries the handle.

`SecretType` is opaque and only ports carry it (`PortType`: a capsule's or type's ports, an effect action's
parameters, the app image's ports). It isn't a `ValueType`, so no setting, state field, variable, constant or other
stored value can be a secret, and a test or trace that writes a value for a secret port is refused. A secret port
joins only a secret port of the same purpose. The check is the op's signature, not a list of op names: an op passes
a secret on only unchanged, through a stateless op whose type variable allows any kind and reaches an output
(`select`, `fallback`), or to a port its signature types as that secret (an effect action's parameter, a component's
or script's interface). Any other op would read it (`math`, `compare` even with `eq`, `convert`, `format`, and
stateful ops such as `cache`, which would keep it). No setting, variable or event value is a secret, so a secret port
is bound only to its component's secret input of the same purpose. Each action a secret lists must take a secret of its purpose,
and wherever its handle is passed on, it may reach only those actions.

Which secrets a port can carry is tracked per use of a component. A handle sent into a component through one use
comes back out only through that use, so two uses of the same secret-passing component each carry their own secret
to their own effect. Each component is summarised once (which of its secret inputs reach which of its secret outputs,
its own uses routed by their summaries), and every use is routed by that summary, so the work grows with the world's
ports and components, not with the number of call paths through shared components. Inside the component, its ports
carry what every use sends in. A secret that starts inside the component comes back out through every use, as does
one that reaches its outputs without entering through a use.
The effect check and the trace rule below both read this one provenance (`secret_flow` in capc's types phase), so
both judge each use on its own.

A secret-typed value is secret by its type, so the confidentiality dataflow above applies: its records are
redacted, and an effect step consuming it has its outcome redacted. A redacted record of a secret port carries
`handle` (`SecretHandle` in the trace schema): the secret capsule it carried and that capsule's revision. One rule
covers every field of the record that could name or tell apart which secret arrived: the handle (whether it's
there, its capsule, its revision) and the source (its kind, capsule and port). The rest can't: `secret` is true on
every such record, a redacted record has no value, and the step, op and port are the step's own. Each field is
accepted only where the wiring alone fixes it, as exactly one secret can arrive at the port: then the handle names
that secret at its revision, and the source names the record's own port or that secret's output. Where several
could (a `select` between two secrets, say), which one arrived would show what chose it, so the record has no handle
and its source is its own port. The rule runs first, on every record of every step, before and apart from every other
trace check and relaxation, so no path that accepts or skips a record bypasses it: today's traces, older traces whose
shape holds or whose exits changed, older records whose port was renamed or whose source no longer resolves, and
records refused for another reason. Where an older record's port or source no longer resolves, its provenance is
unknown and every field of it, the record's own key included, is the trace's word alone. At a step a secret can
reach under today's wiring (one with a secret-typed port, or a port a secret's handle reaches), such a record is
refused outright, withheld or not: the trace must be rewritten or dropped. Only away from secrets does the older-trace
relaxation stand, and there the record fails closed: redacted, no handle, and its own port as source
(`old_traces_fail_closed`). capc's types phase (`secret_record`) applies the same
rule to today's traces, and refuses unresolved provenance near a secret on older traces (`T_SECRET_UNRESOLVED`); the rest of an older trace's acceptance is unported in capc. Records keep that and nothing else. A token, the fingerprint of a capsule's canonical
resolved state, can only hold the handle too, since no field holds a value. The capability matrix records the
secret type and the actions' parameters only. The value itself is kept encrypted by the operating system's key store
and unwrapped only by the local handler at the moment of an outside call (REQ-0013, below); other connectors come
with REQ-0052.

[secrets.json](examples/valid/secrets.json) wires a secret capsule to an effect that declares it, and
[secret-trace.json](examples/valid/secret-trace.json) records a run of it that shows only the handle.
[secret-uses.json](examples/valid/secret-uses.json) sends two secrets through two uses of one passing program, each to
the effect its secret lists, and [secret-uses-trace.json](examples/valid/secret-uses-trace.json) names the first
use's secret at its effect. The refused `secret-*.json` examples cover each leak path: read, format, compare,
convert, log (a trace recording the value), text (a test fixing the value as text), an undeclared effect, and one
use's secret wired to the other use's effect (secret-use-crossed.json).

### Outside calls (REQ-0013, core 37)

Core 37 adds two effect actions on the `request` handler: `call_web` (method, address, optional headers and body) and
`call_web_with_secret` (the same, plus a `web_credential` secret and the header that carries it; an optional port
can't hold a secret, so the secret call is its own action). Both need approval, wait at most `request_lifetime_ms`,
and declare `answers`: the step outputs (`status`, `reply_headers`, `reply_body`) their handler gives back. The
schema's `EffectAction.answers` is new with them. An effect step taking an action with `answers` makes the live run
wait at that step until the answer or a failure comes back (`live_complete` in the runtime); a failure carries a core
error (`not_approved` when refused, `call_failed` when it couldn't be made) and leaves through the step's catch exit,
as any failed step does. A command can't request an answering action, since nothing would wait for its answer.

The call waits as the profile's request in the store, on the path a file save takes, with its port values; a secret
port's value is its handle (`{"secret": {"capsule", "revision"}}`, naming a capsule whose op is `secret`), never a
value. The platform's `cas.web_call` dialog (`placement.target` `web_call`) shows it: what it calls, the headers and
body, the secret by name. Its value field is an `input` with the new `masked` prop (a password field), which capc
allows only for a text input inside a dialog capsule (`T_INPUT_MASKED`). The value goes from that field to the local
handler beside the store (`app/outside-calls.ts`), which keeps it in the operating system's key store (DPAPI on
Windows, the Secret Service on Linux, `scripts/os_vault.py`) under the secret's handle and never in the store, an
image or a file in the repository. Approve has that handler unwrap the value, send the call and record the use (who,
which request, method, address and header, never the value) in the store's data folder; the answer's copies of the
value, if a server echoes it, come back withheld. Replacing a set value is a rotation: the value is kept for the
next revision and one change set raises the secret capsule to it, so History shows the rotation and never the value.

[outside-call.json](examples/valid/outside-call.json) calls a weather service with its key in a header, keeps the
answer and keeps why when the call is refused or fails. Refused: [outside-call-unapproved.json](examples/invalid/outside-call-unapproved.json)
drops the approval the action needs (`L_APPROVAL`), [outside-call-secret-as-text.json](examples/invalid/outside-call-secret-as-text.json)
wires a text constant into the secret port (`L_SECRET_WIRE`), and [input-masked-outside-dialog.json](examples/invalid/input-masked-outside-dialog.json)
puts a masked field on a page (`T_INPUT_MASKED`).

### The agent harness (REQ-0014, core 38)

Core 38 lets an Agent group's own script be the agent's loop. `agent_prompt` (handler `change`) takes the Agent, the
conversation so far (`memory`), the person's words or the tools' results (`results`, tool_result blocks as JSON) and
the model settings (`model`, `effort`, `max_tokens`), and answers the Messages API request `body`, the `conversation`
with those words appended and the `chat` (who said what) to show. `agent_reply` takes the call's `status`,
`reply_body` and `problem` (each optional: a refused or failed call leaves them unknown) and answers the
`conversation` with the model's reply appended, the `chat`, the `log` of tools it ran (each tool and its outcome) and
`done`. The app runs both, for a script in an Agent group only, from the world as it is when they run: the request's
instructions are the Agent's skills and its tools are its Tools group's scripts. While the model asks for tools, the
app runs them as the agent's change sets and raises `agent.continued` on the Agent with their results, which the loop
takes as a trigger. Only the engine raises it, so a script can't loop the agent's turns itself (`L_EMIT_SOURCE`), and
the compiler refuses a script that re-triggers itself anyway. A failure of either action carries `agent_failed`.

The call between them is an ordinary `call_web_with_secret`. The `cas.web_call` dialog gains Approve for this session
(`approve_session`): the page approves this call and later ones from the same script, effect, method, address, secret
and header, at the same revision, without asking, until the standing notice it shows is dismissed (which revokes the
grant) or the page reloads. The local handler records the grant and its revocation (`use: grant`) and marks each call
made under it with the grant (`approval: {session}`), where an approved one is `once`.

[harness-loop.json](examples/valid/harness-loop.json) is the Agent's loop as its own package: a turn when the person
sends a message or the tools have run, the model call with its secret, and the conversation, chat and log kept for the
session. Refused: [agent-loop-raises-itself.json](examples/invalid/agent-loop-raises-itself.json) raises
`agent.continued` from a script (`L_EMIT_SOURCE`).

The `log(level, message_key)` step has no value ports and writes only to the run
trace, exiting through `next`, `catch` or `finally`. Levels come from core.json's
closed `log_levels` catalogue: debug, info, warning and error. The message must
resolve in the text table. A trace's log record must agree with its log op.

A `test` capsule holds a `test` declaration naming a program or script and a
minimum compatible target revision; checks use the currently loaded target.
`inputs` fixes its interface inputs, `triggers` fixes script trigger payloads,
and `bindings` fixes every bound read in its call graph. Those snapshots replace
live settings, variables, tables and context.
Signal bindings use `signal: true` instead of `value` to fix an occurrence without
storing a payload; the marker is refused on value ports. A signal port elsewhere in a
test is fixed the same way: a fixed input, trigger payload, expected output or stub
output on a signal port is the occurrence `{"signal": true}` (`SignalOccurrence` in
[test.schema.json](schemas/test.schema.json)), and a stored value there is refused.
A test that replays a run declares `recording: {at, clock?, events}`: the start time,
optional per-step clock readings, and events shaped as `{event, at, payload}`. An effect
stub response may declare `at`, its completion time; an emit stub has no completion, and one that declares `at`
is refused. Times are whole milliseconds since
1970, from 0 to 9007199254740991, at or after the start; clock readings never go backwards.
Whole-number spellings such as `1.0` have the same meaning as `1`. Event ids and payload
types come from the catalogue. Events and stub completions enter the runtime inputs in
time order; events retain declaration order for ties. A timed completion is consumed once
per run and must arrive at or after its effect request; the effect's timeout and any
caller deadline still apply. Untimed stubs keep their immediate response behavior.
A trigger may declare `at`, its run's start in place of the recording's, at or after it: the triggers run in order
in one session, so a later trigger's run can take the due of a timer an earlier one started, and none starts before
the trigger before it (`X_TEST_RECORDING`).
A required signal interface input must occur. Expectations name typed outputs,
program verdicts, step exits or catalogued error codes, and a script test's `writes` name variables with the value
the last set step to run gave each, typed as the variable is; a variable no set step in the target sets is refused
(`X_TEST_WRITE`), and one no run sets fails as not set. A run that stops with an
error expects the step's exit as `null` with its `error_code`. A stubbed step's
expected result must be its stub's, so a test whose stub returns `exit: null`,
`error_code: "refused"` passes only when it expects exactly that. `mode: isolated` and
`effects.mode: stub` are required. Every reachable effect and emit, including
ones in called components, needs a typed stub response. Test declarations never
dispatch an effect.

[observability.json](examples/valid/observability.json) demonstrates logging,
redaction, fixed inputs and stub effects. It also shows a test expecting an error
exit, a required signal input fixed as an occurrence, and a trace recording a secret
branch's outcome redacted.
[script-tests.json](examples/valid/script-tests.json) supplies test declarations
for the existing script examples; [test-new-script.json](examples/valid/test-new-script.json)
creates a script and its test in one checked change set. These examples pass
static validation. Producing traces and executing tests belong to IMP-0011.

Scripts declare `max_effects` on their op or inherit an explicit volume from
their type. Existing branch, loop, call and compensation counting still applies.
Their volume includes emissions from called and nested programs; list calls and
`use each` multiply the called program's bound by their declared item limit.
Programs default to zero emissions; ones that emit declare `max_effects`,
including emissions through components. Every emit declares `needs_approval`,
which cannot lower the event catalogue's requirement. Approved emits follow the
same access.edit_shared approval path as effects.

## Capability matrix

Run `capc matrix` (`cargo run --offline -p capsule-compiler --bin capc -- matrix`) from the
repository root to regenerate the canonical JSON in `capsuleer-schemas/matrix/`. The generator
loads the catalogue, core types and checked valid example packages as capc's baseline.
Pairing probes retain capsule dependencies and use each type's catalogued version.
Invalid probe setup fails explicitly instead of appearing as an unsupported pairing.

- `types.json` lists forms, supported setting groups, declared event producers and
  switchable boolean settings. Accepted actions stay empty until IMP-0026 supplies
  capability lists.
- `contains.json` lists hosts, allowed child types and Design parts, using the
  checker's containment rule. A group's children still obey its surrounding host.
- `drives.json` lists events and script targets, all op and effect signatures, and
  groups of compatible input/output ports at an exact value type and unit.
  Port groups describe the concrete signatures exercised by checked examples;
  witness capsule IDs identify their parameters. Keep those parameters and obey
  component boundaries, required bindings and script flow when assembling a graph.

`report.json` records sources and discovery gaps. An event with no receiver or an
action with no triggering step is reported without failing. An event with no
producer type or an action lacking help (the current effect `purpose`) fails.
Renderer producers reflect the catalogue's renderer role, rather than a runtime
gesture test. The report also names ops without concrete port witnesses.

State-machine transitions receive catalogued events, but the matrix currently
lists receivers through op payloads. Including machine transition receivers is
left for the matrix follow-up (ticket 108).

Run `capc matrix --check` to refuse stale or missing committed output and contract
errors. `cargo test --offline -p capsule-compiler --test matrix_views` runs the
determinism, catalogue coverage, real checker pairing probes and planted error/gap
regressions. JSON uses sorted keys and LF endings so regeneration is byte-identical.

<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0023 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0012 ARC-0018 IMP-0022 TST-0009 -->
## Renderer input contracts

The contracts are one table, `schemas/renderer-contracts.json`, listed in the schema index. It is a schema whose
`const` is the table, since capc reads every top-level file in `schemas/` as a schema. Look a renderer up by
id at `const.renderers.<renderer id>`. The table's format is `schemas/renderer-props.schema.json`.

A contract lists the inputs the renderer reads from a capsule's `content.props`. For each input it gives a purpose, a
value type from value-types.schema.json, and whether it's required. An optional input always has a default, which
must fit its value type. A renderer that takes no props says so in `no_props`, with where it reads its inputs
instead. There is exactly one contract per catalogue renderer, at the renderer's catalogue version.

Props are checked against the contract's inputs:

- a prop the contract doesn't name is refused;
- a required input must be given;
- every value must fit its input's value type;
- an optional input left out takes its default.

`bar`'s optional `about` (bool, default false) makes the bar's title the app's brand, a button that opens the About
panel. CAS's header sets it in its own document (`packages/cas/frame/header.json`), so no capsule is the brand by its
id. `control` and `input` are decided under Controls and inputs below. Other inputs have a home elsewhere:

- settings: table columns, sort, paging and pinning; chart height, legend, crosshair, range and line count; menu items;
  keymap bindings
- the capsule's hosts: its children, nodes, steps or tabs
- `text.title_key`: its label
- bindings and ports: a cell's value and unit, and a table's, chart's or text's content (below)
- the family binding: a tab's record, a setting field's setting
- the logic op: a logic node

### Content renderers (version 2: table, chart, text)

Goal 28a decided where a table's rows, a chart's series and a text's body come from. A contract may also list the
input `ports` its renderer reads, each with a `shape` (`records`: a list whose item is an object) and the props it
`needs` once declared, and may name a text-key prop whose `{placeholders}` are the capsule's other input ports
(`placeholders`). A prop may mark that it names fields of a port's records (`field_of`, with the `field_kinds` those
fields may have) or values of their choice fields (`values_of`).

A content capsule declares the port as an input on itself and binds it (`bindings`) to where the value comes from:

- `variable`: a shared variable, read as a run would read it (its last committed value, else its declared value);
- `output`: a program's interface output, `ref` `<program id>/<port>`, evaluated as a status line's program is. Only a
  content capsule takes an output binding; a logic capsule takes a program's output by wire or use.

The renderers:

- **table**: draws the records bound to `rows`, in `content.table.columns` (every record field, in order, when it lists
  none), sorted by `content.table.sort` until a heading is pressed, `content.table.page_size` to a page with a pager.
  Props: `key` names the field that identifies a row, `pinned` a true/false field whose rows draw first in the
  `pinned_row` part while `content.table.pinned_first` is on, `label_keys` each column's heading as a text key, and
  `tones` a tone (neutral, accent, gain, warning or loss) for values of its choice fields, which draw as chips,
  `value_keys` a text key for values of its choice fields, whose chips draw in its words (any other value as itself), and
  `plain`, true for a table to read (a capsule's Help actions): headings that don't sort, no row count, rows that aren't
  focus stops or pressed, more rows than a page still paged, and `checks`, a true/false field each row's check box
  shows (Roll back's `cas.rollback.rows`): a box at the start of each row, in a column headed by `label_keys` for that
  field (Chosen without one), named by the row's first and key columns
  and described by the others, which sends the row's key as selecting the row does; `checks_off` names a true/false
  field that turns a row's box off. A table with checks has no pressed rows. `headings_row` true takes the first
  record as the headings (a file save's preview, `cas.file_save.rows`, whose columns are the file's own): each column is
  headed by that record's value in it, a column whose heading is blank isn't drawn, and the rest are the rows. Pressing
  a row (a click, or Enter or Space) selects it and raises the core event `table.row_selected` with the table, the
  row's place in the bound list and its key field's value as text, so a script whose trigger names the table in
  `from` can react.
- **chart**: draws the records bound to `rows`, one per x value. Props: `x` the x-axis field (a timestamp, date, number
  or label), `y` the numeric fields drawn as series (sharing one unit), `kind` line, bar or area, and `label_keys` each
  series' legend name. With `rows` declared, `x` and `y` must be given. It uses `content.chart.height`, `legend`,
  `crosshair`, `range` (h1, h6 and h24 window a timestamp axis to its last hours; fit fits the y axis to the values)
  and `max_lines` (it draws the first that many series). Series take the theme's colours in order.
- **text**: shows `body_key`'s text under its title, each `{name}` filled from its input port of that name, formatted by
  its value type (grouped numbers, a percent sign, UK dates); blank lines split paragraphs.

A table or chart with no records bound is empty (Goal 21's capsule states), so its frame says so. capc checks every
content capsule: the port's shape (`T_PORT_SHAPE`), an input port the contract doesn't read (`T_PORT_UNKNOWN`), an
unbound input port (`T_PORT_UNBOUND`), a prop the port needs (`T_PORT_NEEDS`), a field a prop or table setting names
that the records lack (`T_FIELD_UNKNOWN`) or whose kind it can't take (`T_FIELD_KIND`), series that mix units
(`T_FIELD_UNIT`), a tone for a value no choice field has (`T_FIELD_VALUE`), an output binding to no program's output
(`T_BINDING_SOURCE`) or of another type (`T_BINDING_TYPE`, as for a variable binding), and a body whose placeholders and
input ports differ in any locale (`TXT_PLACEHOLDER_PORT`). The text keys `body_key`, `label_keys` and `value_keys` name must resolve
(`TXT_MISSING_KEY`). `examples/valid/content-display.json` uses all three renderers and both binding kinds; each check
has a refused `examples/invalid/content-*.json`, pinned in `expect-capc.json`. CAS's Wholesale page
(`packages/cas/frame/pages.wholesale*.json`) is built from them.


`cargo test --offline -p capsule-compiler --test renderer_props` checks:

- the table against the format, with capc's schema checker;
- every optional input's default against its value type;
- that there is one contract per catalogue renderer and none for anything else;
- that every valid example capsule's props pass its renderer's contract.

Values are checked by capc's own value checker. The test runs it on a probe capsule whose one setting has the
input's value type.

`examples/renderer-props/synthetic-contracts.json` holds a contract for a
renderer that doesn't exist, with inputs: a required text key, an optional size and an optional choice. With it:

- `valid/` props resolve with their defaults.
- `invalid/` refuses a missing required prop, a value of the wrong type and a choice outside its values.
- `invalid/` also refuses catalogue props a contract doesn't name: table columns, chart series, a setting field's
  setting.

`invalid-contracts/` refuses contracts that break the format or its rules: a required input with a default, an
optional one without, a value type that isn't one, a default of the wrong type, and an empty `props` with no
`no_props`. Each refused contract passes once its `fix` is applied, so it fails only for its stated flaw.

capc checks every capsule's `content.props` against the contract its type's renderer declares
here. It refuses a prop the contract doesn't name (`setting_field: unknown prop setting`), a required input left out
(`missing required prop`) and a value that doesn't fit its input's value type. Each reason names the capsule, the
renderer and the prop. A capsule with no props, or `props: {}`, passes unless its contract requires one. A
renderer with no contract here isn't checked. capc also runs the props examples: `valid/` passes, and each
`invalid/` example is refused with the reason pinned in `invalid/expect.json`. capc gives that check to callers as
`Session::renderer_props`. The retired validate.mjs worded a choice outside its values differently, so
`value-out-of-range.json` pins only the input it names.

The app image carries `content` as the capsule has it, so these contracts also govern the props it holds.

### Controls and inputs (goal 28b)

**control**, version 2, takes one prop, `kind` (choice, default `button`):

- `button` draws its label (`text.title_key`) as a button. A click, Enter or Space raises `gesture.press` on the capsule,
  and each script whose trigger is `{on: button, ref: <the control>}` runs from that trigger, with the press's payload.
- `switch` flips the value on its `value` port: a bool.
- `value` edits it, a whole number or a decimal: a number field with steps of one either side. Enter or leaving the
  field sets it; a value that doesn't fit is refused where it was typed and changes nothing.
- `chip` shows it: a bool, number, text, choice or date. Its `choices` (a list of `{value, label_key}`, default empty,
  only a chip's) label the values it may show: it shows the label of the value it reads, else the value itself.

The contract names the port in the content renderers' format: `ports.value`, shape `value` (one plain value: a bool,
whole number, decimal, duration, text, choice or date). A switch, value field or chip declares it as an input and binds it like a
content capsule's port: to a shared variable, or for a chip also to a program's output.

A switch or value field sets its variable as a value the host keeps (the runtime's `keep` op), the way lasting values
are given back to a session, so the variable must outlast a run: its lifetime is session, device, person or world, and
the page keeps the value where that lifetime says (`app/src/lasting.ts`). Anything the session holds is read back at
once, so what a script or a set changes shows straight away.

**input**, version 1, takes `kind` (choice: `text`, `number`, `date` or `choice`; default `text`) and `choices` (a list
of `{value, label_key}`, default empty); a number input also takes `whole` (bool, default false: whole numbers only)
and `min` and `max` (optional decimals, default none: the smallest and largest it takes, each included). Its label is
`text.title_key`. Enter in a text, number or date field with a value in it, a date picked from the date field's
calendar, or a new choice picked in a choice input, raises the input's event with `capsule` (the input) and `value`:

| Kind | Event | `value` |
| --- | --- | --- |
| text | `input.text` | text, plain, up to 1024 bytes |
| number | `input.number` | decimal, unit none |
| date | `input.date` | date (YYYY-MM-DD) |
| choice | `input.choice` | the choice's value token |

A script starts on one with an event trigger naming its inputs (`{on: event, ref: input.text, from: [<the input>]}`),
so it hears only them, not every input of that kind in the image. The app's engine checks each value against the input's props before it
raises anything (`app/src/entries.ts`): a number that isn't one, has a fraction where `whole` is set, or falls outside
`min` and `max`, a date that isn't whole, or a choice the input doesn't list is refused, sends nothing, and the field
says what it takes ("Type a whole number from 1 up.").

An input may also declare and bind a `value` port (`ports.value`, shape `value`), as a control does, to show the current
value: a choice input marks the choice it reads and a date field shows its date, from the first draw. It only shows the
value; a script on the input's event sets it. A field with no binding clears once its value is sent.

A choice input's `menu` (on or off, off by default) draws its choices as a drop-down list one line high instead of a row
of buttons, for more choices than fit across its capsule; picking one sends it at once, as a button does.

A text or number input's `submit_key` (a text key) draws a button after the field, labelled with that text, which sends
what is typed exactly as Enter does; a choice or date input sends at once and draws none. An input whose
`layout.place_contents` is `fill` takes its capsule's whole width instead of the field's usual 24em.

capc checks what the props can't say (`T_CONTROL`, `T_INPUT_CHOICES`, `T_INPUT_NUMBER`, `T_INPUT_VALUE`):

- a switch, value or chip declares its `value` port; a switch's is a bool, a value field's a whole number, a decimal or a duration;
  the port's shape (`T_PORT_SHAPE`), its binding (`T_PORT_UNBOUND`) and the binding's type (`T_BINDING_TYPE`) are the
  content renderers' checks;
- a switch's or value field's port is bound to a shared variable, which outlasts a run;
- only a chip takes `choices`, each value once;
- a choice input lists at least one choice, each value once, and no other input lists any;
- only a number input takes `whole`, `min` or `max`; a whole-number input's `min` and `max` are whole numbers, and `min`
  is at most `max`;
- an input's value port holds what its kind sends: text or a choice for text and choice inputs, a whole number or a
  decimal for a number input, a date for a date input.

Each has a refused example in `examples/invalid/` (`control-switch-unbound`, `control-switch-not-bool`,
`control-value-run-lifetime`, `control-chip-list`, `control-button-choices`, `input-choice-empty`, `input-text-choices`,
`input-text-whole`, `input-whole-fraction-min`, `input-date-value-number`), and `examples/valid/controls-and-inputs.json`
uses every kind. CAS's Door page (`packages/cas/frame/pages.tally*.json`) is built from them.

## State machines

A `state_machine` capsule declares `machine.states`, `initial`, `transitions` and
`max_steps_per_event`. Each state has a token `name` and ordered `entry` and `exit`
arrays of owned action capsule IDs. Each transition declares `from`, `to`, a
catalogued `event`, integer `priority` and an optional `guard` port reference.
An event takes at most one transition: the highest-priority eligible transition
from the current state. Its exit actions run before the state changes, then its
target's entry actions run. The same event is not re-checked from the new state.
Initial entry runs when the machine starts. A guard selects only on a known true
value; an omitted guard makes a transition unconditional for its event.

Guards read boolean output ports from children in the machine's `nodes` host.
Actions run those children's catalogued ops. `set` and `effect` steps can be
machine actions; other script control steps belong in a script called through
`use`. The ordinary op signatures, required inputs, unit checks, effect approval
and timeout rules still apply. Local variables may belong to a machine.
Machines can wire their children and are covered by the existing node, fan and
component-depth limits. An effect or set child must appear in an entry or exit.

Unknown states or events, ambiguous equal priorities for one state/event,
unreachable states and cycles consisting entirely of unguarded transitions are
refused. Guarded cycles can progress across events. The compiler requires
`max_steps_per_event` not to exceed the catalogue's
`logic.step_budget` ceiling. It also multiplies it by the largest transition cost
(one dispatch plus the source's exit and target's entry action counts, at least
one), add the initial state's entry action count, and require the result not to
exceed the effective `logic.step_budget`, including applicable system overrides.
This is a conservative static bound; the runtime ignores `max_steps_per_event`
and takes at most one transition per event. Runtime dispatch and action invocations
consume the run's step budget. Guard evaluation,
called components, time, memory and emitted causal chains share the run budgets;
the runtime enforces these counters and fails an exhausted limit with its coded
run error.

For example, `casmachines.popout` in [state-machines.json](examples/valid/state-machines.json)
starts `docked`. `gesture.long_press` moves it to `floating`, where ordered entry
actions set its local mode and invoke `open_capsule` on the event's capsule.
A guarded `gesture.press` returns it to `docked`. The same fixture expresses drag
release deltas, a bar's hidden/visible modes and compact/full layout switching.
Drag events arrive once on release; pointer tracking remains the renderer's job.

### Nested states, regions, history, waits and the state variable (BRN-0130, core 27)

A state may name a `parent`, so states nest, at most 8 deep. A state with children is compound and names the
`initial` child it starts in, unless it is `parallel`: then each child is a region, active at once (at most 8), and
each region is a compound state with its own `initial`. A state with `history` (`shallow` or `deep`) sits in a
compound state and has no children, actions or transitions of its own; a transition to it re-enters its parent with
the child (shallow) or every descendant (deep) the parent had when it was last left, or the parent's initial child the
first time. Entering a state enters its ancestors and default descendants, outermost first, running their entry
actions; a transition leaves the active states inside its domain (the nearest compound state holding both its ends,
its source excluded), deepest first, running their exit actions. An event takes at most one transition per active
region: each active simple state, in path order, offers its highest-priority eligible transition for the event, or
else its nearest ancestor's, and one that would leave a state an earlier one leaves is passed over.

A transition names `after_ms` instead of an event to wait: the host wakes the machine (`Session::machine_wake`, the
wasm ABI's `machine_wake`) on its recorded time, never the wall clock, and the wait fires once its source has been
active that long; leaving the source cancels it. Each run reports `due`, when the next wait falls due, and every run of
a machine that waits needs a recorded time. Waits stay out of the unguarded-cycle check, since each needs a later wake.

`state_variable` names a plain text variable the machine owns. Every run that succeeds sets it to the current state:
each active simple state's dotted path (`working.task.review`), sorted and joined by `, `, which is just the state's
name for a flat machine. A shared one is read through a variable binding like any shared variable, so other logic and
the renderer show it; no set step may write it. capc refuses a state variable that isn't the machine's own plain text
variable or is too short for every simple state's path.

A machine that lives in an app (by home, in its `logic` host) and that no capsule's machine setting names is the
app's own: the app starts it with the session, sends it each press on a control and each event the host raises (with
`event.capsule` the capsule the event came from), and wakes its waits when they fall due. The Gallery's State machine
panel (`cas.pages.showcase.machine`) is one.

capc's budget bound for a nested machine counts one transition per simple state and every state's exit and entry
actions once.

| Example | What it checks |
|---|---|
| `casmachines.work` in [state-machines.json](examples/valid/state-machines.json) | Nesting, a parallel state, shallow and deep history, waits and a state variable a program reads |
| [machine-after.json](examples/invalid/machine-after.json) | A transition both waits and names an event (`L_MACHINE_AFTER`) |
| [machine-nesting.json](examples/invalid/machine-nesting.json) | A state nested inside itself (`L_MACHINE_PARENT`; deeper than 8 is `L_MACHINE_DEPTH`) |
| [machine-region.json](examples/invalid/machine-region.json) | A parallel region with no initial state (`L_MACHINE_REGION`) |
| [machine-history.json](examples/invalid/machine-history.json) | A history state outside a compound state (`L_MACHINE_HISTORY`) |
| [machine-state-variable.json](examples/invalid/machine-state-variable.json) | A state variable that isn't the machine's own variable (`L_MACHINE_STATE_VARIABLE`) |

<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0023 REQ-0024 ARC-0011 IMP-0009 -->
## App image

The app image is what the compiler writes for a world that passes and the only thing the renderer and runtime read
(ARC-0011). `schemas/app-image.schema.json` (`capsuleer/app-image@1`) pins the format so both sides can be built
against it before the compiler emits one. An image holds:

| Field | What it holds |
|---|---|
| `format_version`, `built_against` | The image format (1), the setting catalogue and core versions, and `schema_index`. That is a sha256 of the sorted `$id`s of the image schema, of each schema a value the image carries is checked against by its value type's kind (keymap, menu, or design for a style; capc loads these by kind, not through `$ref`), and of every schema those reach through `$ref`, each listed in `schemas/index.json`. The values are the declared typed fields: setting values in declarations and setting layers, by the setting's type, and state-field defaults and op values, by their `value_type`. Each is walked by its declared type, the same walk that finds pins, so record data that merely looks like a type declaration adds nothing. The runtime refuses an image built against catalogue, core or schema versions it doesn't ship. A schema the image doesn't use can be added without touching images, and a new keymap schema leaves an image without a keymap alone; a new major version of one it uses changes the digest. |
| `capsules` | Every capsule, keyed by id. Its `declaration` is the capsule exactly as written, checked by the capsule schema itself, so a field a schema step adds is carried with no change to the image. Beside it are the compiled forms: `renderer` (the catalogue renderer id from its type), its text with a family member's intent and description filled in, and every port resolved from its op, type and declaration. References are pinned: `home` and `family.of` carry the revision, and `pins` pins every other capsule reference inside the declaration. A reference is a field whose declared meaning is a capsule, as the schema's `ResidualReferences` lists: the op parameters capc counts when it refuses deleting a capsule in use (a use's component, a set's variable, an effect's `compensate`, a button or change trigger's ref, a state op's capsule, a timer op's timer), a binding to a variable, and typed values (a setting value, a state field default or an op's value whose type is a ref to a capsule, a menu link, a keymap target, or a value a keymap target sets, read by that setting's type). Text that merely equals a capsule id is not a reference. A family member's borrowed fields are listed in `family.provides`. `DeclarationFields` in the schema says how each capsule field is carried. |
| `capsules.*.settings` | Per setting, the type's policy and, unless it's off, all six layers in resolution order: `catalogue_default`, `type_default`, `own`, `shared`, `personal`, `global_override`. A layer is a value with its source, `empty`, a runtime `store` (system, shared, locale, personal or override, as the setting's scopes allow) or `closed` because the scopes don't allow it. A setting the type locks has its own layer shape: `own`, `shared`, `personal` and `global_override` are all `closed: locked`, so nothing can override the type default. Every setting the type turns off, locks or hides is listed, and so is every setting with a type default or an own value. Any other setting resolves plainly: policy on, catalogue default, the stores its scopes allow. |
| `capsules.*.capabilities` | The capability list (ARC-0022), empty until IMP-0026. |
| `programs` | Each program's nodes in evaluation order (every node after the nodes that feed it, ties broken by capsule id), its wires and its verdict. |
| `scripts` | Each script's steps; its flow graph as edges (step, exit, step), a catch edge keeping the error `codes` it handles; its data wires between steps; and its `finally` entry, when it has one. |
| `machines` | Each state machine: its initial state and `max_steps_per_event`; its states by name, each with its entry and exit actions in run order as pinned capsules and, as declared, its parent, initial child, parallel flag and history kind; its transitions (from, to, an event or an `after_ms` wait, priority, an optional pinned guard port), sorted by state, event, priority (highest first) and target; its pinned state variable, when it has one; the capsules it owns; and its wires. |
| `text` | Per locale, every world text entry (from text documents and packages) that the image names. Catalogue text comes with the catalogue version. |
| `effects` | Each package effect action the image's effect steps take, keyed by id: its handler, `moves_money` and `needs_approval` as its package declares them, and its source. Core actions come with the core version and are never listed; the runtime refuses an image that lists one. |
| `zone_rules` | The tzdata release (`tzdata`) and, keyed by the name as written, the rules of each zone a typed value of the image names (a setting value, a state-field default or an op value of zone type, walked as for `schema_index`), copied from `tzdata/zones.json`; a link carries its target's rules. Each zone has its initial offset, its transitions as `[UTC second, offset]` pairs through 2037 (or a year past its last dated rule), and its ongoing yearly `rule` after them, or null. Offsets and savings are less than a day either way, change times within a day before to two days after midnight, and instants within the years 0000 to 9999; the runtime refuses an image outside them when it loads, so reading the rules can't overflow. UTC and the fixed Etc/GMT offsets are never listed. An image that names no other zone has no `zone_rules`. |

Every compiled part carries a `source`: the capsule, type, catalogue part, package or text document it came from and a
path to the field. That is the source map, and because the schema requires it, a part with no source in the world
can't be written. Renderer ids must be catalogue tokens, and every reference is a pinned `{capsule, revision}`.

Resolved ports keep the declaration's optional boolean `secret` flag unchanged, including an explicit `false` or
an omitted flag. As on capsule ports, confidential data is redacted in records and propagates through computation.
The original declaration also remains in the image. Each capsule has `execution`: `null` when it has no operation,
or `{op, source}` with the compiler-resolved effective operation and its execution limits, including inherited
`max_effects`. An explicit `logic.op` overrides the type's logic. The source points to the capsule's `/logic/op`
or the type's `/logic` using the same named source paths as other compiled fields. The runtime consumes this
metadata for both core and package types; missing or malformed metadata is refused.

A source's path is a JSON Pointer, with one rule that keeps sources valid as the catalogue grows. In a catalogue,
type or package source, a step into a list of named entries uses the entry's `name` or `id`, never its position:

- `{"catalogue": "core", "path": "/ops/wait/ports/error_code"}`
- `{"catalogue": "settings", "path": "/settings/layout.width/default"}`
- `{"package": "alerts", "path": "/events/alerts.alert/payload/who"}`

These documents gain entries without a new revision, so a position would point at a different entry after the next
addition. The schema refuses an all-digit step there. A capsule source may use positions (`/wires/0`, `/flow/3`),
because the image pins the capsule's revision and the source names the field in that revision.

The same world always gives the same bytes. An image is canonical JSON:

- UTF-8, with object keys sorted by UTF-16 code unit at every level, as capc's `canonical` module does.
- No insignificant whitespace, and one line feed at the end of the file.
- Strings escaped only where JSON requires it (quote, backslash, control characters).
- Numbers in ECMAScript's shortest round-trip form: no plus sign, no leading zeros, no trailing fractional zeros, no
  exponent between 1e-6 and 1e21, and -0 written as 0. Exact decimals stay strings, as they are in the world.
- Anything without a meaningful order is an object keyed by id, so key order fixes it. Arrays follow their own rule:
  ports by direction (in before out), then name; wires by target capsule, then port; script steps by capsule id;
  edges by source step, exit, target step, then codes; catch `codes`, `family.provides` and `capabilities` sorted;
  program order as above.

`cargo test --offline -p capsule-compiler --test app_image` checks the examples in `examples/app-image/` against the
schema, with capc's schema checker. Each valid image is built from the catalogue and core with these valid examples:

| Image | Built from | It covers |
|---|---|---|
| `valid/damp-and-loop.json` | `program-damp`, `rule-gate`, `rule-minimum`, `cell-family`, `cell-humidity`, `loop-exits-effects`, `text.en-GB` | a program, a family, a loop script |
| `valid/alerts-and-errors.json` | `logic-script`, `error-handling`, `text.en-GB` | script data wires, catch codes, a finally entry |
| `valid/machines.json` | `state-machines` | four state machines with entry and exit actions, guarded transitions and wires |
| `valid/confidential-ports.json` | `observability`, `table-rooms`, `text.en-GB`, `keymap-tables`, `menu-tables`, `page-rooms`, `menu-layout`, `menu-place` | compiler-emitted confidential ports, including program and script interfaces; the refused `port-secret-type.json` changes a flag to a string |

The test also checks that every field of the capsule schema is named in the image schema's `DeclarationFields`, with
its compiled form where it needs one. A field a schema step adds therefore fails the test until that decision is
made. It shows such a field, a `trace` added to a copy of the capsule schema, being carried in a declaration with no
change to the image schema.

For each image, the test checks that:

- it is canonical;
- each capsule's declaration is the capsule exactly as written;
- every capsule reference left in a declaration has a pin with the capsule's revision, and every pin is such a reference;
  `ResidualReferences` covers the op and binding references observed when deleting example capsules, a description equal to a capsule id needs no
  pin, and a setting value typed as a ref to a capsule does, as does a keymap target setting `interaction.menu` to a
  capsule (setting a text setting to the same string doesn't) and a capsule ref inside a record inside a list;
- `built_against.schema_index` matches the schemas it was built with, including those chosen by the kinds of the
  values it carries (keymap, menu and style values, as capc's image records them);
  the test also shows that an unused new schema leaves it
  unchanged, a new major version of a used one changes it, and a new keymap or menu schema changes the digest of an
  image carrying a keymap or menu value but not of the same image less those capsules, nor of one whose record-typed
  state field merely holds keymap-shaped text;
- it holds exactly its world's capsules, programs, scripts and state machines, with their revisions, types and renderers;
- every wire, flow edge, catch filter and finally entry survives;
- every machine state, entry and exit action (in order), transition, guard, initial state and step limit survives;
- every source names a field that exists; a named step must match exactly one entry.

To refresh the example digests after a schema change, run the test with `CAPSULEER_WRITE_DIGESTS=1` set; this writes
only changed `schema_index` digests in the canonical valid images, using the digests capc emits for their worlds. The
normal test command writes no files.

Each file in `invalid/` applies changes to a valid image and must be refused for its stated reason:

- a program wire with no source;
- a script wire with no source;
- a setting missing a layer;
- a locked setting with an own value;
- catch codes on a non-catch exit;
- a home without its revision;
- a flow edge naming a bare step id;
- a renderer id that isn't a token;
- a catalogue source naming an op's port by position;
- a machine entry action without its revision;
- a machine transition with no source;
- an effect's `compensate` reference with its pin removed.

Where a refused image gives a `fix`, the fixed image must pass, so it fails only for that reason.
`examples/app-image/.gitattributes` keeps the images' line feeds in every checkout.

## Open, not in version 1

- The slash-command grammar (menus and hotkeys have their actions)
- The sound and icon asset library
- The screen map and effect map for agents (CHG-0008)
- Search (CHG-0127)
- Splitting a capsule and declaring the space between capsules (CHG-0012)
- Sandboxed code capsules (CHG-0042): superseded by scripts as capsules (BRN-0011)
- Connectors as capsules (BRN-0012) and the 3D app map for assembling capsules (BRN-0017)
- Per-app identity and themes (CHG-0075)

Each one can be added as settings, types or a new layer without changing what's here.

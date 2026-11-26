<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0027 REQ-0028 REQ-0036 ARC-0012 IMP-0012 IMP-0013 IMP-0014 TST-0011 TST-0012 TST-0020 -->
# The CAS app

The React and Vite app draws a compiled app image (ARC-0012, IMP-0012). It loads a complete image once and runs
each hand-opened bar and pop-out capsule on the WebAssembly runtime. It does not read a raw world. Started against a local capsule store, it
reads the store's emitted image and stored setting values instead (below), and saves a person's folds there.

## Load an image

Install Rust's `wasm32-unknown-unknown` target first. `npm run dev`, `npm run build` and `npm test` build
`crates/capsule-runtime-wasm` offline in release mode before starting Vite or the tests. Run `npm run dev`
from `app/`, then open the URL Vite prints. The default image is `cas-image.json`.
The climate example remains available in the dev server at `/?image=/demo-image.json`.
To use another emitted file, put it under `app/` and open `/?image=/your-image.json`. A same-origin URL or a
URL whose server permits browser CORS also works; URL-encode it as the `image` query parameter. Fetch and format
errors appear as load errors. The reader refuses unknown image formats, mismatched core/setting catalogue
versions, and missing, malformed or incompatible schema digests before drawing any capsules. It hashes the sorted
ids of its own indexed schemas reached from the image schema, the schemas used by declared typed values
(keymap, menu and style), and their transitive `$ref` dependencies. Unused schemas and type-shaped ordinary data
do not enter the digest. SHA-256 uses Web Crypto; serve the app on localhost or HTTPS. `capc emit` remains
responsible for schema and semantic validation.

The image does not embed package setting definitions. When a setting's type is unavailable, the reader compares
the digest against each possible addition of the keymap, menu and style schema roots. Every candidate retains
the dependencies found in known typed values and uses only the reader's own indexed schema versions. This accepts
compatible package values without guessing their types from data shape. When all setting types are available,
there is one exact dependency set. The compiler remains responsible for validating package values.

`?locale=en-GB` selects the image's locale table (the default is `en-GB`). There is no fallback to another locale
or to raw key text. Missing text is an error inside the capsule that requested it.

`?app=tea.app` selects the app drawn (goal 28f); with none, the app holding the store's launcher (CAS) is drawn
(`src/launcher.tsx`, capsuleer-schemas/README.md "Several apps in one store"). Children follow their
compiled homes unless their fixed `placement.target` is `capsule-id/host`. Invalid targets show an error at the
compiled home. A well-formed target naming a capsule that isn't loaded, or a host that capsule doesn't have, isn't
an error: the capsule draws at its home in its own order, and moves to the target when a later image (a live
update included) has that place again (ticket 1981). Fixed `placement.shown: false` removes
a capsule and its subtree, and `placement.order` orders siblings, with id breaking ties. The first placed page
is shown; `?page=page-id` selects another placed page at load time. Bars, docks and page tabs are below;
persisted selections come later.

Settings resolve the image's layers in its order: catalogue default, type default, own, shared, personal and
global override, respecting the compiled off and closed layers. A static image's shared, personal and override
layers are descriptors with no value, so they don't apply; only a store's stored values fill them (below).

`appearance.opacity` applies the resolved percentage to the capsule's outer element, including stored shared and
personal layers. At 0% the capsule is invisible but keeps its placement, size and box-map entry. Pointer input,
keyboard focus and screen-reader exposure follow the capsule's other settings, not its opacity. At 100% its
normal appearance is unchanged. Capsule opacity multiplies the outer Design part's opacity in every state;
inner parts keep their own opacity, and opacity animations retain the capsule's factor. The screen check accepts declared zero opacity
on a capsule or its ancestors while still refusing undeclared CSS transparency, hiding and missing geometry.
Opened menus use their menu capsule's opacity too: inline submenus share that owner, while linked menus use their own
capsule's resolved opacity and Design. Menu geometry, pointer input, keyboard navigation and focus return are unchanged.

`appearance.frameless` removes the capsule's own background, border and shadow, including its outer Design styles;
its contents and child capsules keep their normal appearance. `appearance.show_title: false` hides its heading.
Both settings use the same resolved shared and personal layers as opacity. A title-less capsule keeps its accessible
name and keyboard focus. Focus it and use the keymap's Fold action or open its menu with Shift+F10 (or the context-menu
key) and choose Fold. F1 and the menu's Help action still open Help. The hidden heading's fold button is not a Tab stop.

`state.reduced_motion` decides whether the app animates, from the drawn app capsule's resolved value. `on` turns every
animation and transition off and `off` keeps them on, whatever the device's `prefers-reduced-motion` says;
`follow_device`, the default, is the device's own answer, as the stylesheet's media rule always was. A stored shared
or personal value applies on the next redraw, and a refused stored value shows as that setting's error while the next
layer decides. The setting changes motion only: layout, sizes and appearance stay the same.

Where existing placement overlaps capsules, such as a floating bar over a page, `layout.on_top` puts a capsule above
ordinary capsules; within either group, a higher `layout.layer` (1–99) draws above a lower one. Equal priorities retain
the frame's existing order. A frameless capsule
keeps its box-map entry; the screen check requires visibly drawn content unless zero opacity was explicitly declared.
Overlapping priorities also work through an ancestor's opacity or Design painting group. The engine uses a top-layer
surface with a layout anchor where needed, carrying ancestor opacity once while keeping the capsule's own opacity,
DOM ancestry and keyboard routing. Menus and Help remain above these surfaces. SVG icons count as visible content
only when their geometry has visible fill or stroke paint.

### Start against a local store
<!-- trace: REQ-0025 REQ-0026 ARC-0014 IMP-0010 -->

From the repository root, run `temp/traceability-venv/Scripts/python.exe -B scripts/cas.py` (on Linux,
`temp/traceability-venv/bin/python -B scripts/cas.py`; the root README's Setup lists what to install first).
It starts the local store, a self-hosted Convex backend, and Vite on 127.0.0.1, hidden, then prints the address to
open. Both keep running after the command returns. Run the same command again to reuse them and keep the store's saved
values. The first start fetches the pinned backend for this platform (`scripts/dev_store.py` names its release and sha256) into
`temp/convex-backend/`, deploys the store's functions (`app/convex/`) and loads CAS; every start deploys them again,
which keeps every row. Each start compares the stored CAS declarations and text with `packages/cas/frame/` and applies
differences in one checked change set, keeping saved settings and every profile's person state. It reports
capsule and text counts; an unchanged package causes no writes. A refused refresh prints the store's reason
and opens CAS against the existing world. Add `--stop` to stop the recorded app and store processes; it checks each PID's creation time
before stopping it. No browser opens. Logs and process records live in `temp/cas/` (`--data-dir` changes it).
Use `--app-port` to change Vite's default 5173, or `--port`, `--db` and `--profile` for the store connection.
An occupied port without a matching process record is refused before either server starts.

`--blank` starts a blank world instead of CAS's: the store's baseline (the catalogues, text and themes
`crates/capsule-store/build.rs` embeds as `BASELINE`) and `packages/blank/`, an app root holding one text capsule, with
no schema examples and no CAS frame. It has a store of its own, `capsuleer-blank` in `temp/cas-blank/` (`--db` and
`--data-dir` change them), so CAS's store and saved values are untouched. `packages/blank/` is a seed: a new store
takes it in as one change set made by `dev-store` (revision 1 in History), so an agent's first change to it can be
undone, and a restart never puts it back, so what an agent built survives. A blank store made before the seed was
logged says so on start, with the steps to load it again (`scripts/dev_store.py --blank --reset --data-dir
temp/cas-blank`, which clears what was built). Stop it with `--blank --stop`. It takes the same ports by
default; give it others (`--port 3399 --app-port 5273`) to run it beside CAS. A store loaded with one world is refused
when started as the other.

Before the first start, run `npm ci --offline --cache vendor/npm` in `app/` (the cache is `app/vendor/npm`, tracked), with an official Node.js 22.18 or later on the `PATH` ([setup](../README.md#setup)). Each start builds the runtime the app
loads (`cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline`, which does nothing
when it is current), so the app never runs a runtime older than the store's image. The launcher reports missing
dependencies or a failed runtime build without starting either server.
The store's module is built from `crates/capsule-store` by the same start.

`/?store=<url>&db=<store name>&profile=<local profile id>` loads the image from the capsule store's `app_image`
query and the stored values from `setting_values` with the profile as the person, through Convex's HTTP API
(`POST <url>/api/query` or `/api/mutation` with the function's name and its named arguments). For example,
`/?store=http://127.0.0.1:3299&db=capsuleer-dev&profile=person.one`. The store must be loopback over http or https
(127.0.0.1, ::1 or localhost); anything else, or a store without its `db` and `profile`, is refused with an error and
no request. No redirect is followed, so a store can't send the app's requests anywhere else. The store returns every
non-personal value and only that profile's own personal values; it never sends another profile's, and the app refuses
one that arrives. Each value document must match `setting-value.schema.json` and name its person (personal) or locale
(locale), and only an override has `enabled`. The app puts shared values, the profile's personal values and enabled
overrides into each open layer. A stored value that doesn't fit its setting's value type, as capc checks it
(styles against the design schema and theme, menus and keymaps against their schemas and meaning), is left out with
an error on its capsule. That error shows even on a closed or hidden bar, and on the app root, naming the capsule,
when the capsule isn't drawn. The runtime opens the image as the store emitted it; the stored values are for drawing.
A store that can't be reached, has no image yet or replies with anything malformed shows its error in place of the
frame; the static image is never drawn instead.
`&branch=<id>` (REQ-0015) draws that branch of the world instead of the shared world, and the person works on it: every
read of the world is the branch's (`branch_read`), its notice is followed live (`read_branch_revision`), and every
change set the app saves goes on the branch (`branch_apply`), never the shared world; a command that asks for effects
and a rollback aren't made there. A note above the app says which branch is drawn, with Back to the shared world.
History's Branches section (`src/branches.tsx`) lists the open branches live, each with what it changes, Show (which
draws the app on it), Promote, Discard and New branch; `src/branches.test.tsx` checks the routing and the section. The profile's person state is read there too, and its folds are
saved there (Fold, below); a malformed `person_state` reply, or a row for another profile, is refused the same way.
Replies are Convex's: a value is the Rust struct as named JSON fields, with null for an absent one, and a function
the store refused answers HTTP 560 with the store's reason as the error's data (a compiler report's JSON for a
refused change set). The client decodes AppImage, SettingValue, PersonState and WorldRevision (the
`read_world_revision` reply a saved fold is read back at) separately, checks their fields and JSON payloads, and
refuses positional rows. The fake store answers the same way.
The store client is `src/store.ts`; tests use a fake store (`src/fixtures/store.ts`). Without `store`, the app reads its
static image as above.

For store-only development, `scripts/dev_store.py` remains available with its own data directory
(`temp/dev-store/` by default), and `--stop` stops its backend. Open the app on that store with
`scripts/cas.py --data-dir temp/dev-store`: the store refuses every call but its revision notice without its access key,
which the app gets only from `scripts/cas.py` (as `VITE_CAS_STORE_KEY`), so an app started with `npm run dev` can't
use it. Convex answers any web page that calls it, and the key keeps other pages out. To
reset the launcher's store, stop CAS, then use `scripts/dev_store.py --data-dir temp/cas --reset` with the validation
venv's Python. `crates/capsule-store/README.md` describes the store-only options.

Started against a store, the app also updates live, without a reload (`src/live-store.ts`, ticket 1741). It connects
to the same loopback store over the Convex client's WebSocket (`src/store-watch.ts`) and subscribes to one query,
`read_world_revision`: a single row of `world_revision`, `image_revision` and `image_changed` that holds nothing private, which Convex
sends again whenever it changes. No other query is subscribed to; personal data still comes only through
`setting_values` and `person_state`, which filter by profile. When `image_revision` rises with `image_changed`, the app reads the image, the stored values and the person state again; when
only `world_revision` rises, or `image_revision` rises with `image_changed` as it was (a save of values alone leaves the
image's text as it was, #1118), the stored values and the person state. A revision that hasn't risen does nothing, and
rises in quick succession, or during a read, end in one read of the newest. The open page, open menus and Help, keyboard
focus and folds still being saved stay as they were where the capsule still exists; a capsule the new image doesn't
have drops its menu, Help and fold quietly. If the selected page disappears, the frame chooses a surviving page, or
shows no page when none remain. A read that fails keeps the last good screen with one app-level error, and
the next rise retries. A lost connection shows a small status note and reconnects with a backoff (one second, doubling
to at most 30 seconds); after reconnecting the app reads again if the revision moved meanwhile. The bar and pop-out
machines start again from their initial states when a new image arrives. Without `store`, nothing connects and the
static image doesn't change. The app calls the store's functions by name, so there are no generated bindings; the
functions' arguments are in `app/convex/store.ts`.

`useKeepFocus` returns keyboard focus to the same capsule or part after its focused element is removed and drawn
again, including a child redraw committed after the live view changed. It watches DOM replacements while focus
belongs to a capsule, and leaves focus alone while its element remains in place. A missing capsule or part waits
until it is drawn again. Moving to another capsule, a menu, a dialog or an outside control cancels the old target;
typing there is left alone. The observer and focus listener are removed when the keeper unmounts.

The components draw static labels and host contents, plus declared ports for logic nodes and explicitly labelled
menu items. Table/chart data sources and control kinds are undecided in the current contracts; this stage does
not fabricate rows, series, values or actions. Focus and keys, the theme and right-click menus are below; other logic,
pop-out windows, drag and drop, and the remaining menu actions (hide, delete and the rest) remain
later work.

## Setting fields
<!-- trace: REQ-0031 ARC-0015 IMP-0016 -->
<!-- trace: TST-0015 -->

A `setting_field` capsule shows one setting of another capsule (`src/setting-field.tsx`, ticket 1877). Its
family binding names the setting as `<capsule id>/<setting id>`. The field draws its type's parts: the `label` (the
setting's label from its definition), the `value` as the control its value type calls for (a switch for on/off, a number
with its bounds and unit for a whole number, a list for a choice, a text box otherwise), the `provenance_tag` naming the
layer the value came from in plain words (ticket 2064): Default, Type default, Set by this capsule, Shared, Yours or
Set for everyone, each from a `cas.setting.layer.<layer>` text key with that English when the table lacks it, the
`reset_link`, and a `refusal` when the store sent a value for that setting that doesn't fit it. The control's
description is its provenance, and its refusal when there is one. With a store, a setting that takes a personal value
and that no type lock or enabled global override pins is edited from its field (ticket 1972): a switch or choice saves
when it changes, a number or text when it's committed with Enter or by leaving it. Each save is one change set with one
personal `set` entry through `saveSettings` (`src/store.ts`), naming the stored revision it replaces and the store's
world revision. A number outside its bounds or text that doesn't fit its type is refused on the field before anything
is sent. Reset is enabled while the value comes from the person's own layer; it sends one change set whose single
`reset` entry names the capsule, setting, personal scope, person and stored revision (`resetSetting`). Beside it,
Reset all (ticket 2029) counts the person's own values on the bound capsule in its name, "Reset all (3)" (the store's,
and any being saved now), and is enabled with a store and at least one. It sends one change set with a `reset` entry
per value, each at its stored revision, through the same `resetSetting`; shared, locale and override values and other
people's are never included, and every field bound to that capsule then shows its next layer. It isn't the
`reset_link` part, so a live update can't hand its keyboard focus to Reset; instead the redrawn button takes the
keyboard back itself when it had it, so Enter still activates it. Make default (ticket 2373), beside Reset all, turns the
person's own value into everyone's: one change set through `makeDefault` (`src/store.ts`) puts it as the setting's
shared value (no person, replacing the stored shared revision, or revision 1 when there is none) and resets the
person's value at its stored revision, so the field then shows it with the Shared tag. It's enabled only with a store,
when the field shows the person's own value, the setting's scopes include shared and its shared layer is open, its type
doesn't lock it and no save of the field is pending; otherwise it's disabled and its description says why. CAS runs
for one person, so no permission beyond the setting's scopes and type locks is asked. After an accepted
write the store is read again, so the field shows what it keeps; a refused or failed write puts the value back and shows
the store's reason in the field's `refusal`, unless a newer action on the field has come since. A number or text typed
and not yet committed survives a live update that redraws the field, which keeps the keyboard. An enabled control and
Reset are focus stops of their own (`data-focus-stop`), so a click or Tab leaves the keyboard in the editor rather than
on the field's capsule, which is one focus stop otherwise. Without a store, or for a setting that can't take a personal value, the
control and reset stay disabled and the description adds why, from the `cas.setting.*` text keys. The value is resolved as the bound capsule resolves it, so with a store the field shows the stored values and follows them
live, and without one it shows the image's. capc leaves out a setting a capsule's type has on with no own or type
value; such a setting resolves through its definition's default layers (the image's `settings` table for a package
setting, the catalogue's scopes otherwise), so the field shows its default, and a stored value for it applies. A binding of another kind, to a capsule or setting that doesn't exist, or to
a setting the bound capsule's type turns off shows one error on the field, and the rest of the page still draws.

CAS's Settings page has five fields: the navigation bar's `layout.thickness`, the app's `appearance.show_status_line`,
the floating note's `appearance.opacity`, the app's `layout.locked` and the app's `appearance.theme`
(`packages/cas/frame/pages.settings.navigation-thickness.json`, `pages.settings.status-line.json`,
`pages.settings.note-opacity.json`, `pages.settings.layout-lock.json` and `pages.settings.theme.json`). The app and the
floating note set `appearance.show_status_line` and `appearance.opacity` to their catalogue defaults as their own values,
so the compiled image carries their store layers and a stored value for them applies. `src/setting-field.test.tsx` checks the controls, provenance from each layer, a
refused value and bad bindings; `setting-field-browser.test.mjs` checks the three CAS fields at 1440 px.

Above them, Settings' Platform limits section (REQ-0010 step 5, ARC-0007 point 5) is one setting field per platform limit,
bound to `platform.settings/<setting id>` (`packages/cas/frame/pages.settings.limits*.json`: the section's panel, its
Runs, Data sizes and Program size panels, and a field in each for every limit whose catalogue section it is). A field
bound to a setting whose catalogue definition has `limit` draws as a row (`LimitRow` in `src/setting-field.tsx`): its
label, value and where it sits along its range (a dashed end for an unproven ceiling, red at the ceiling, a tick for the
default once the world moved it), its ceiling and its evidence, all from the definition and its text keys
(`src/platform-limits.ts`; a byte limit, whose catalogue unit is count, is read as bytes by its `_bytes` id). Pressing a
row opens New value, the range and who set it, where the ceiling came from (the evidence's note and source, or how it
will be measured) and what happens at it. Enter sends `set_setting` on `platform.settings` made by the person, the
operation the agent's tool runs (`src/map-operations.ts`), one change set the store judges: past the range is refused
with the range, below what a capsule declares or keeps names its app, and nothing changes; an accepted change closes the
row, shows at once and leaves a line with Undo (the person's undo) and History. A panel whose setting fields are limits of
one section draws its help beside its title; the section's whole panel adds the tally of measured, sourced and unproven
limits and how many the world set (`limitHeading`, `FrameRenderer`). The CAS image holds `packages/platform/` too
(`packages/cas/emit.mjs`), as every store's world does. `src/platform-limits.test.tsx` checks the bindings, the rows, the
refusals and the Map's Platform settings card.

The capsule's Settings action opens these same compiled fields in a dialog, ordered by `placement.order`, then id.
Fields on inactive pages remain reachable; hidden fields, hidden ancestors and fields outside the drawn app are excluded.
The dialog shares the page's editing context, so saves, resets, refusals and live drafts stay in sync. Adding more
fields means adding compiled capsules to the package; the dialog generates none.

## Runtime and capsule machines
<!-- trace: REQ-0040 ARC-0013 -->

`src/runtime.ts` loads the built module with the platform WebAssembly API. `loadRuntime(bytes | Response)`
returns a runtime whose `open(imageJson, locale?)` creates a session. Sessions expose `start(machine, inputs?, instance?)`,
`event(machine, event, inputs?, instance?)`, `evaluate(program, inputs?)`, `state(machine, instance?)`, `states(instance?)`, `snapshot()` and `close()`. Omitting
`instance` selects the default instance; a string selects that named instance. Input maps are
`{capsule: {port: value}}`; the wrapper translates these into the ABI's `ports` triples. Refusals throw
`RuntimeRefusal` with the runtime's `.code`. `evaluate` returns the program's interface outputs, which is how the
status line reads its `status` output. Each request and result buffer is freed, including on refusal.
Vite includes the cargo-built module as a hashed asset and serves it during development.

`src/capsule-machines.ts` resolves each hand-opened bar's `behaviour.show_machine` and each capsule with
`behaviour.pop_out` on's `behaviour.pop_out_machine`. It starts each instance when its capsule is first drawn, passing the capsule's id
as the runtime instance key. A capsule's `behaviour.drag_machine` and the app root's `behaviour.layout_machine` start
the first time an event reaches them (a grab, or a held or menu layout switch), and again after a session swap. `src/bar-runtime.ts` keeps them in one session per loaded image and closes that session
when the image is replaced or unmounted. Two capsules naming the same machine keep separate state while sharing
the app session's variables and budgets. The contracts module reads only hidden/visible for bars, docked/floating
for pop-out, resting/dragging for a drag and settled/choosing for the layout switch; machine ids come from resolved settings. Initial states and transitions are the machines' decisions.
Instances survive redraws and temporary unmounts until the image's session closes. State reads share one inspection
snapshot, refreshed after a start or event, so drawing several capsules does not repeatedly inspect the session.

The bar's pointer and keyboard presses, Escape, pointer-leave and window-blur closes report `gesture.press`.
A held pointer (`gesture.long_press`, after the capsule's `interaction.long_press_ms`) opens any capsule's menu at the
pointer, as a right-click does (ticket 2529, REQ-0032); the click on release is suppressed. The pop-out machine moves
on the menu's Pop out (`menu.pop_out`, on a docked capsule) and Dock (`menu.dock`, on a floating one), whose words are
`cas.menu.pop_out` and `cas.menu.dock`; a press doesn't reach it. Child capsules and native controls
own their gestures, and consumed keymap events take precedence. The host fills declared `event.target_matches`
and `event.capsule` context inputs for the targeted instance; it does not force guards or transitions. Refused events leave the screen
unchanged. Startup errors stay separate for show and pop-out: the capsule shows every error and its other machine
keeps running. Small pointer movements within the capsule keep a hold alive; leaving, cancellation or blur ends it.
A missing or invalid runtime module, or a refused session open, shows one app-level alert naming the problem.
Capsules keep their normal forms. Bound bars stay closed and pop-outs stay docked; machine presses and holds are
ignored until a runtime session is available. The app never falls back to opening a bound bar through React state.
Failures starting an individual capsule's machine still show on that capsule, separately for show and pop-out.

There is no pop-out window yet. The pop-out machine's floating state draws the capsule over the page using the same geometry as `placement.target: float`,
with a visible “Floating” marker and an accessible name; a press can dock it again if its machine allows it. `window.capsuleMachines()` reads instance states
as `{capsuleId: {show?, pop_out?}}`.

Set `placement.target` to `float` to draw a capsule and its subtree over the page, outside its home's flow.
`placement.float_x` and `placement.float_y` are pixel offsets from the app content area's top-left (default 0).
`placement.float_width` is its auto width in pixels (default 380), and `placement.float_layer` sets its floating layer
(default 5). These use the usual resolved settings, including shared and personal values. The engine narrows and
clamps the drawn box inside the viewport without changing stored values; tall content scrolls inside it.
Floating capsules draw above docked content, ordered by `layout.on_top`, then float layer, then `layout.layer`,
then current order. Menus and dialogs stay above them. Keyboard focus follows the capsule's home position,
including its controls, and the box map reports its drawn position. CAS Home includes a floating note fixture.

<!-- trace: REQ-0030 IMP-0017 -->
A floating capsule whose resolved `placement.moves` isn't `nowhere` has a move grip in its top right corner, named
by the `cas.app.move` text. Dragging the grip moves the capsule; with the grip focused, an arrow
key moves it 10 px and Shift+arrow 50 px. It stays inside the viewport and doesn't go above or left of the content
area, so its position is never negative. Escape cancels a move in progress: the capsule goes back exactly where the
gesture started and saves nothing. Without a store the move lasts for the session. With one, each gesture
(drags and arrow keys together, until the pointer is released, cancelled or loses its capture, or 600 ms after the
last arrow key when no pointer is held) saves `placement.float_x` and `placement.float_y` once, as the profile's
personal values in one change set, at the drawn position from the content area's top-left. Nothing is saved while
the pointer is held, and a live update during a gesture neither ends nor saves it. A refused or
failed save puts the capsule back and shows the reason on it; a reload or another window's live update draws it at
the saved position.

With `layout.resize_x` on, `layout.width` sets the floating capsule's width; with `layout.resizable` on,
`layout.height` sets its height. A missing value or `-1` keeps that side auto. Explicit sizes are clamped to
`layout.min_width`, `layout.max_width`, `layout.min_height` and `layout.max_height`, then to the viewport,
without changing stored values. Content that does not fit scrolls inside the capsule.
Either resize flag adds a bottom-right grip named by `cas.app.resize`, even when moving is disabled.
Drag it to resize the enabled sides, or focus it and use arrows for 10 px steps and Shift+arrows for 50 px.
Escape during a drag restores the previous size and saves nothing. The same gesture boundaries as moving
apply: each gesture saves only its changed dimensions, once, as personal values in one change set.
Without a store, resizing lasts for the session. A refused or failed save restores the previous size and
shows its reason on the capsule; reloads and live updates draw the saved size. Both grips sit clear of
the capsule's focus ring.

`runtime.test.mjs` tests the wrapper against the built module. `runtime-browser.test.mjs` verifies the build
and dev server, repeated pointer and keyboard cycles, other closes, and app-level failed-module errors at 1440 px.
`runtime-edges.test.mjs` checks session disposal, byte views and successful Responses, window blur, and network,
ABI and machine-start failures.

## Theme and Design values
<!-- trace: BRN-0007 BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0023 REQ-0033 ARC-0012 IMP-0012 IMP-0019 -->

`src/theme.ts` draws the theme the drawn app capsule's `appearance.theme` picks from the image's `themes` (capc writes
them, with the default as `theme`; see `capsuleer-schemas/README.md`). A stored value, from the Settings field or a
live update, restyles every capsule at once with no reload, since only the root's custom properties change. An image
without `themes` carries only its default theme, and a pick the image doesn't carry is an error in place of the app,
never a fallback. The reader refuses an image without a valid theme: one with no colour scheme, an unknown token kind,
or a value outside its kind's range, in `theme` or any of `themes`, and a theme list without the default theme or with a
theme filed under another id.
The drawn app root gets `color-scheme` from the theme's colour scheme and one custom property per token,
`--theme-<name>`, by kind:

| Kind | Custom property value |
| --- | --- |
| `colour` | the hex value |
| `px`, `font_size` | the number in px |
| `font` | a font stack: `inter`, `system`, `serif` or `mono` (Inter isn't bundled; `inter` falls back to the system UI font) |
| `shadow` | a box shadow: `none`, `standard`, `deep` or `glow` |
| `animation` | one of the engine's keyframe animations in `style.css`: `none`, `pulse`, `glow`, `shimmer`, `fade_in`, `slide_in`; reduced motion turns them off |

`style.css` draws every capsule from these properties: backgrounds (`surface`, `surface_2`), text (`text`,
`text_2`), borders and edge zones (`line_2`), focus and selection (`accent`), errors (`loss`), spacing (`pad`),
corners (`radius`), type (`body_font`, `title_size`) and floating bars' shadow (`panel_shadow`). A theme without one
of these tokens, at its kind, is an error in place of the app, never a fallback. A test computes contrast from each
shipped theme's tokens: body and secondary text, the accent and error text all meet WCAG AA (4.5:1) on the surfaces
they're drawn on. `theme-browser.test.mjs` picks Light from the app's Settings at 1440 px, checks the frame, a
page, a bar and the floating note change at once with no navigation, that a reload keeps Light and that the Settings
page's Reset brings dark back.

A capsule's `design.parts` (its fixed layers, as for every setting) reaches the parts it names. Each drawn part
is marked `data-part` with `data-part-of` naming its capsule: the outer element (`frame` for framed renderers,
otherwise the renderer's own part such as `bar`, `tab` or `page`; a bar closed to a rail or a strip is its `rail`
or `strip` part), the heading (`head`, `bar_head`) and its title text
(`title`, `bar_name`, `label`), a chart's `chart`, a logic node's `port` and a menu's `item`. The capsule's own
`<style>` element carries one rule per part and state, scoped to those attributes. `hover`, `active` and `disabled`
are the part's own state; `focus` and `selected` are its capsule's. A `{"token": name}` value becomes
`var(--theme-<name>)`, and a literal is used as given. Only the Design properties in `design.schema.json` exist, so
there is no free-text CSS. A value naming a token the theme lacks or of another kind, an unknown property or state,
or a value out of range is that capsule's own error. Values for parts a renderer doesn't draw yet (table rows, key
caps, dock tabs) are still checked, but have no element to style.

## Forms
<!-- trace: BRN-0007 REQ-0023 REQ-0029 ARC-0012 IMP-0012 IMP-0015 TST-0013 -->

`src/forms.tsx` draws each capsule in the form its resolved `placement.display` chooses (REQ-0029): the fixed
layers, type default then the capsule's own value, as for every setting. Nothing about a capsule's id or key enters
into it. Where the frame decides a form (a dock's unchosen tab is compact or an icon, a rail's children are compact,
a closed bar is a rail, strip or nothing), the frame's form comes first. Otherwise the capsule takes its own, unless
its row has run out of room and it gave way to its icon (`layout.collapse_order`, below).
`data-form` on its outer element names the form it is drawn in. Every form keeps the capsule's id tag, its error
boundary, its focus stop and the theme's tokens.

| Form | What it draws |
| --- | --- |
| `full` | the framed panel: heading and whole body (its hosts and the renderer's content) |
| `compact` | the framed heading, with the capsule's status line under the title when it has one |
| `icon` | a 40 px square with the capsule's icon, named by its title (`role="img"`, `aria-label`); no heading or body |
| `plain` | heading and body with no frame: no border, background or padding |
| `inline` | the title as text, with no frame, flowing in its host's text: inline siblings next to each other share one block of text, each as wide as its words |
| `control` | a single control: the title in a small framed chip as wide as its text |
| `line` | one line over a rule: the title, cut off with an ellipsis, or the capsule's status line in its place |
| `toolbar` | the heading and the body's children laid out in a row that wraps |

Choices where `capsule-type.schema.json` says more than this stage draws:
- `icon`: version 1 has no icon library (`capsuleer-schemas/README.md`), so `src/forms.tsx` holds a small set of
  named glyphs, each its own inline SVG drawn in the text colour: `capsule` (the `appearance.icon` default), `home`,
  `settings`, `help`, `notes`, `activity` and `reference`. The icon draws the glyph its resolved `appearance.icon`
  names, kept in `data-icon`; any other name is the capsule's own error. The icon is the capsule's `icon` Design
  part, so `design.parts.icon` styles it. Opening as a pop-out comes later.
- Status line: a capsule whose type has a `status_line` part and whose own interface declares a text output named
  `status` draws that output's text when the value is non-empty and its resolved `appearance.show_status_line` is on.
  `full` draws it below the body, `compact` under the title, and `line` in place of the title. It is plain text cut
  off with an ellipsis at the part's width, is the capsule's `status_line` Design part (`design.parts.status_line`
  styles it), and is announced with `role="status"`/`aria-live="polite"` without becoming a focus stop. Ports copied
  from an operation's signature are the operation's, not the capsule's own interface, so they draw no line.
- `inline` and `control`: the capsule stays the one focus stop, with no button inside it. A host lays out its
  children in a grid, so each run of inline children next to each other is drawn as one block of text within it
  (`capsule-flow`, inside the parent capsule), and the capsules flow in it, not each as a grid row of its own.
- `toolbar`: the schema mounts a toolbar in its parent's heading row. This stage lays the toolbar's own children
  in a row where it is placed; moving it into the parent's heading is a placement change for later.

A value set by the capsule's type or the capsule itself must be one of its type's forms (a package type's forms
are bounded by its renderer's), or it is that capsule's own error and it draws in full. The same goes for a value
outside the eight. The catalogue's default, `full`, also applies to types that don't list `full` and set no default
of their own (tab, control and cell today); they keep drawing as their renderer draws full.

`src/forms.test.tsx` checks each form on `src/fixtures/forms.ts`: one capsule per form, with two children each,
under its own app `forms.app`, and two inline capsules either side of `forms.inline` as the text it flows in. It
also checks distinct glyphs per icon name and an unknown name's error. `src/forms-browser.test.mjs` (run by
`npm test`) draws them in the real browser at 1440 px and checks each one is visible, themed and shaped as its form
says. It also checks that the inline capsule stays inline, as wide as its words, on one line with its neighbours, and
that `design.parts.icon` colours the glyph. With `CAPSULEER_CAPTURE=1` it saves
[forms-1440x900.png](screenshots/forms-1440x900.png).

## Frame: bars, docks and pages

A host spaces its children by its resolved `layout.child_gap` (default 16 px), at every width.
`layout.gap_before` and `layout.gap_after` replace that gap on the capsule's respective sides; when two
facing sides are set, the larger request wins. A side moves the distance to its neighbour the way the host
drew that neighbour: across a row (a toolbar, a top or bottom bar, an auto-fit grid's columns), down a column
(a plain host, a left or right bar), or within an inline run. Inline capsules share one host cell and wrap
within it; their gaps follow those internal rows too. A run's first and last capsule's outer sides space the
whole run from the host's neighbouring cells, in that neighbour's direction, rather than indenting or padding
the run's inside. A row's first and last sides space it from
the rows above and below. `src/App.tsx` reads the rows from the drawn layout, so a host that wraps to one child
per row at a narrow width carries the sides down with it, and the spacing follows the host's width and its
children as they change.
`layout.padding` sets the capsule's inner padding. A value of `-1` leaves a side at its host's gap, or padding
at the existing form and theme rules, including the narrow-width padding rule. Shared and personal values,
including live updates, redraw immediately; invalid stored values show their reason and leave the next layer drawn.
Floating capsules do not reserve gaps in their former host, and bar slots keep their existing edge spacing.
`layout.place_contents` (setting catalogue 11) places what a capsule holds: `start`, the default, as above, or
`centre`, which draws its hosts' children at their own width in the middle of the capsule, both ways. The blank
world's app root uses it to put its first capsule in the middle of the window.

In toolbar and filters rows and bar bodies, `layout.weight` shares any unused main-axis space after content
and gaps. The whole-number weight is 0–100, default 1; zero keeps the content size. Each share stays within
the child's width or height limits. All-zero weights leave the space empty, and content-sized hosts have no
space to share. Shared and personal weights, including live updates and refusal fallback, use the same setting layers.

When such a row (a toolbar or filters row, or a top or bottom bar's body) is narrower than its children, they give way to
their icon form one at a time (ticket 2427, REQ-0030): the lowest resolved `layout.collapse_order` first (0–99, default
50), ties broken by the later capsule id first, until the row fits or every child whose type has an icon form has; a
capsule already drawn as an icon, or whose type has none, stays as it is. As the row widens they come back in the
reverse order. The decision is taken from the children's own widths, before `layout.weight` shares out the free space,
and one width always settles on the same row: the last child to give way comes back only when the full width it had
fits again. A child that gave way keeps its icon's size and the capsule's id tag, focus stop, name, menu and Help; it
stays an icon even while it shows an error, which is drawn and announced inside it. Columns and side bars never
collapse, and no CAS row has a child that can give way, so CAS draws as before.

`src/frame.tsx` draws the frame from capsule settings (REQ-0028, IMP-0014). The choices made while the app runs
(the shown page, bars without a runtime binding, dock choices) live in the view and redraw in place, so focus
stays where it was. They are not saved yet; a bar's dragged thickness is (below).

When an app's contents include a bar, the app lays them out as a frame: bars on the edge `layout.edge` names,
`layout.edge_order` 1 nearest the edge, with pages and other capsules in the main area. A bar's open thickness is
`layout.thickness` (width on the left and right, height on the top and bottom). With `layout.resizable` an open
bar has a grip on its inner edge; dragging it changes the thickness between `layout.min_thickness` and
`layout.max_thickness`. With a store, letting go of the drag saves the new thickness as the person's own
`layout.thickness` in one change set (`src/bar-size.ts`), so a reload draws the bar at it; a refused or failed save puts the
bar back at the last thickness the store confirmed (its last kept save, else its stored value) and shows the reason on the
bar, as a refused float save does; while a later drag's save is still queued, that save decides where the bar ends. Without a store the drag
lasts for the session and nothing is saved. While the layout lock is on no resize starts.
In icon form a bar uses the icon's 40×40 px dimensions at every viewport width, and its edge slot reserves 40 px.
Its saved and dragged thicknesses remain available when it changes back to another form.
On the left or right edge, an icon bar forced into full form by an error uses that saved or dragged width.

Each bar sits in a slot (the parent's markup) at its ordered place on its edge. The slot holds the bar, or, for a
bar closed to nothing, its 8 px edge zone, so the zone is exactly where the bar opens.

- `behaviour.show`: `always` is open and never closes; `slide` starts closed and slides between closed and open;
  `hover` starts closed and opens when the pointer enters its slot (the rail, strip or zone).
A slide or hover bar closes when the pointer leaves its slot (bar and zone together, a native `pointerleave`)
  and when the window loses focus.
- `behaviour.opens` (slide and hover bars): `manual` opens and closes when the bar's own markup (its heading, rail
  or strip, not a child capsule) is clicked; `selection` opens when focus enters the bar and closes when it leaves.
- `behaviour.closed`: `rail` keeps the bar at `layout.min_thickness` with its children in compact form; `strip` is
  an 8 px edge with nothing in it; `hidden` draws nothing of the bar, only its edge zone; clicking the zone opens
  the bar.

From the keyboard, the zone is a Tab stop: a button named by the bar's title. Focus, Enter or Space opens the bar
and moves focus into it, and focus leaving the bar closes it. A bar that opens by hand opens and closes with Enter or
Space on its own outer element, as with a click. Escape inside an open slide or hover bar closes it. Where a keymap
binds Escape (CAS's `keymaps.default` binds it to the `close` action), the bar closes on that action's
`capsule-dispatch`. Page and dock tabs ignore Enter or Space when a keymap binding or pending sequence has already
taken the key. A bar placed in a dock is one of the dock's children: shown in full when chosen, otherwise a tab.
A page tab placed in a dock is chosen in the dock and then shows its page. When a bar closes while focus is inside
it (pointer leaving, Escape, the close action, or the window losing focus), focus goes back to its zone (closed to
nothing) or to the bar itself (rail or strip), and that focus doesn't reopen it. Focus that moves elsewhere stays
where it went.
- `behaviour.push`: `push` takes space beside the main area; `float` lies over it, open or closed.
- Below 700 px wide, `placement.phone` applies: `keep` leaves the bar on its edge, `hide` removes it (and its
  edge zone), and `top` or `bottom` moves it to that edge. Widening the window puts it back. A left or right bar
  moved to the top or bottom lays its contents out in a row and fits them: its thicknesses are widths, so when open
  it takes no `layout.thickness` height and has no grip. Closed, it keeps its rail or strip size.

A dock shows one child in full, the first placed one until another is chosen. With `behaviour.tabs` on (the dock
type's default), the others are compact tabs; with it off, they are 40 px icons (the icon form below), named by
their title.
Clicking one, or Enter or Space on it, shows that one instead.

A tab whose family binds a record whose key is the id of a page placed in the root app switches pages: clicking it
(or Enter or Space) shows that page, and only the selected page is drawn. Every tab for that page is marked
selected (`data-selected`, `aria-current="page"`), whether it is in the header or the navigation. A tab bound to any
other record is a plain tab. A bad bar setting is an error at that bar; the rest of the frame still draws.

Unit tests (`src/frame.test.tsx`) use `src/fixtures/frame.ts`, a small image in the shape of CAS's frame capsules
built with the same helpers as `App.test.tsx`. `frame-browser.test.mjs` (run by `npm test`) builds the app into a
temporary folder and drives the headless browser the screen check uses, at 1440 px. On each edge, with CAS's bars
taken off, a hover bar ordered second and closed to nothing, a rail or a strip opens when the pointer enters its
trigger. The trigger is where the bar opens. The bar closes when the pointer leaves the app, which runs in a frame
inside a larger page so the pointer can really leave it. The browser tests also drag each edge's grip and check
its measured thickness and min/max clamps, and compare push and float geometry. The browser fixtures alter copies of the CAS image for these checks.
Hover feel under a physical mouse and slide animation still need a person's check.

The screen check expects bars as they are first drawn. A bar shown always is open. A slide or hover bar closed to a
rail is expected with its children in compact form, a strip with nothing inside, and one closed to nothing is
expected absent, with everything in it. Below 700 px a bar that `placement.phone` hides is expected absent too.
A capsule the frame draws in full is expected in its `placement.display` form, and with its children only when that
form draws a body (full, plain, toolbar). Every other check is unchanged. CAS's `cas.bar.right` (hover, closed to nothing, hidden on phones) is absent at
1440 px.

## Words
<!-- trace: BRN-0124 -->

No word CAS shows is written in app code; code holds text keys (BRN-0124). `src/words.ts` gives a key's words: the
image's text table for the locale, else the shipped catalogue (`capsuleer-schemas/catalogue/text.en-GB.json`, which
every world's store holds). Code with no image at hand (a store reply, a runtime load, a change set's intent) says its
words from the catalogue with `said` or throws them with `failure`. A key neither has shows the catalogue's
`cas.text.missing_key` naming it, never a made-up word. A capsule's own title and body keys still go through `text`,
which refuses a missing key. `src/no-english.test.ts` reads every source file in `src/` but tests with the TypeScript
parser and fails on JSX text, or a string that reads as words (two plain words, one beside a `{placeholder}`, or one
capitalised word that is not a key or event name), and on any key said through `words.ts` that the catalogue lacks.
Strings only compared (the store's own refusal words its replies are read by), patterns and CSS are not words.

## Registry and input contracts

`src/renderers.tsx` contains the registry the engine actually uses: one component for each of the 17 catalogue
renderer ids. A Vite build plugin compares it with `core.json` and `renderer-contracts.json`, including versions;
missing components, extra entries and reused components fail the build. Tests run both missing/extra cases
through Vite's production build.

All current contracts take no `content.props`. The contract reader rejects undeclared inputs before reading their
values, supplies optional defaults and refuses missing required inputs inside the capsule's boundary. Components
receive only that resolved input object, never raw `content.props`. Synthetic input contracts exercise defaults,
required inputs and value checks. New prop kinds require an explicit reader; unknown kinds fail closed.

## Box map

Call `window.capsuleBoxes()` after the image has rendered. It returns an array of:

```text
{ id, box: { x, y, width, height }, centre: { x, y },
  corners: { topLeft: { x, y }, topRight: { x, y },
             bottomRight: { x, y }, bottomLeft: { x, y } } }
```

Values are page pixels: `getBoundingClientRect()` plus the current scroll offset. Each call measures the registered
outer elements afresh, including capsule errors and compact dock labels. Hidden/unplaced capsules are absent.
There is no polling or retained geometry. Every registered outer element has `data-capsule-id` and `data-renderer`;
host wrappers and renderer markup belong to their enclosing capsule. The function is removed on unmount.

## CAS frame
<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0028 ARC-0015 IMP-0014 TST-0012 -->

`packages/cas/frame/` holds CAS's capsules and their en-GB text table. Since issue #659 (direction A, Workbench) every app
of the profile is framed by one shell, `cas.shell`: a left side bar, `cas.sidebar` (the app switcher, the command line,
the open app's page tabs, and at its foot Edit layout, Settings and Help), and a quiet tool rail on the right, `cas.rail`
(Requests, then the Notes, Activity and Reference frames). Shell capsules join the app's contents as `scene()` in
`src/App.tsx` draws them; a capsule another app puts into a shell host isn't drawn, so no app reaches another's.
The old top bar `cas.header`, the right bar `cas.bar.right`, the bottom bar `cas.bar.bottom` and the floating note
are kept but hidden (`placement.shown` false); the Map lists them as hidden rows with Restore. The tabs bind to page
records; page selection uses `?page=cas.pages.home`, `?page=cas.pages.settings` or `?page=cas.pages.support` (Help).

The layout starts locked: `cas.shell` sets `layout.locked` true, and an app the shell frames takes its lock from the
shell alone. The side bar's Edit layout switch (`cas.sidebar.foot.lock`, a setting field with `inverted`) turns it
off for the person; while it is off, the shell's `cas.shell.editing` capsule (a setting field drawn in the `toolbar`
form) shows "Editing the layout" at the foot of the screen with Undo and Done, and Done saves the lock back on.

Only instance values that differ from catalogue/type defaults are written. The effective bar settings are:

| Bar | Edge | Edge order | Thickness (px) | Show | Opens | Closed | Push | Phone | Shown |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Side bar | left | 1 | 248 | always | manual | rail | push | bottom | yes |
| Tool rail | right | 1 | 52 | always | manual | rail | push | hide | yes |
| Header | top | 1 | 72 | always | manual | strip | push | keep | no |
| Workspace | right | 2 | 264 | hover | selection | hidden | float | hide | no |
| Status | bottom | 3 | 40 | slide | manual | strip | float | top | no |

The look is `src/workbench.css`, keyed only on generic attributes and drawn from theme tokens (see its header comment
for the few structural literals it keeps).

This part supplies the checked capsules. The renderer places the bars on their edges and applies the frame
interactions described above. There is no trading content in the CAS package.

From the repository root, check and rebuild the unedited compiler output:

```text
python -B scripts/cas_pipeline.py
node packages/cas/emit.mjs
```

The emit helper prints and runs `cargo run --offline -p capsule-compiler --bin capc -- emit --output
app/cas-image.json` followed by every JSON file in `packages/cas/frame/`, sorted by filename, and then those in
`packages/platform/` (the world's Platform settings, which Settings' Platform limits section binds to).
The image includes the compiler's installed example world as well as CAS; the renderer selects `cas.app`.
After `npm run build`, run `node screen-check.mjs cas-image.json` from `app/` to check CAS at 1440 px and run the responsiveness gate.
The screen-check script's no-argument demo remains the climate fixture.

The headless Chromium capture of the committed CAS image's default view, drawn in its dark theme, is [1440 by 900](screenshots/cas-frame-1440x900.png). To refresh it, run
`CAPSULEER_CAPTURE=1 npm test -- --bail 1 frame-browser.test.mjs -t 'capture the committed CAS image'` on Linux;
on PowerShell set `$env:CAPSULEER_CAPTURE='1'` before the same npm command.

The Map page's capsule map has a Structure | Canvas switch beside its title (`src/map-canvas.tsx`, IMP-0012). Canvas
draws the zoomed capsule's children as boxes at their `placement.map_position`, or in the zoom diagram's columns while
they have none, with their ports, thin value wires, thick running order and links (text capsules with
`structure.link_from` and `structure.link_to`) as curves labelled with their relation. With nothing zoomed it draws
the store's apps. Beside them it draws the world's Platform settings (`platform.settings`, REQ-0010 step 5), listed as the agent's group is: its box says how many limits it holds and how many are measured, from a source and unproven, and its side card gives those counts, how many the world set and the limits at their ceilings, with Open in Settings (the section that holds the fields bound to it) and History. Open on a selected box, a double-click or Enter goes inside it; the breadcrumb or Escape comes back
out. Dragging a box by its body saves where it is dropped as the person's `set_setting` (`src/map-operations.ts`), so
History lists it as theirs; the toolbar's Undo runs the person's `undo` and History shows the History page. Dragging
from an out port to an in port wires them (`wire` inside a script or program, `bind` from a program's output to a drawn
capsule's input) and from a step's exit to a step joins them in running order (`order`), as the person (IMP-0014); a
step shows every exit its op leaves by. Which view shows is not saved.

The Map page's Scripts as text (`cas.pages.map.scripts`, folded) shows any script in the store as text and saves an
edit as the script's capsules (`src/script-text-view.tsx`, `src/script-text.ts`; capsuleer-schemas/README.md "Scripts
as text"). A refusal names its line, marked beside the text; Ctrl+S saves.

## Focus and keys

`src/keys.ts` attaches one controller to the drawn app. Every drawn capsule's outer element can take focus and
nothing else is made focusable. Tab and Shift+Tab move through the drawn capsules in document order, which is
placement order, wrapping at either end; capsules that are not displayed are skipped. Focus that lands inside a
capsule's markup moves to the capsule. The focused capsule has a blue outline. The one exception is a frame control
marked `data-focus-stop` (a closed bar's edge zone): it is a Tab stop in document order and keeps its focus.

Bindings come only from keymap capsules in the image: the app's own keymap, the one the root capsule's
`interaction.keymap` names (CAS's resolves to `keymaps.default`, the catalogue default), is always active, and each
drawn capsule adds the keymap its `interaction.keymap` resolves to (the fixed layers, as for every setting; `off` adds none).
A reused keymap counts once, at the innermost capsule using it. Scopes follow the schema: global anywhere in the
app, acting on the focused capsule or the app; focused while focus is in the using capsule or inside it; hovered
while the pointer is over it. The built-in keymap's focused and hovered keys follow whichever capsule has focus
or the pointer. Each binding, and the keymap around its accepted bindings, is checked against
`keymap.schema.json` itself (read as data, with its `value-types` references). A missing keymap, a binding that
doesn't match, or a keymap whose other fields don't, is listed under `errors` and not used; a schema keyword the
checker doesn't know is an error too, never skipped.

Call `window.capsuleInput()` beside `window.capsuleBoxes()`. It returns a copy of:

```text
{ focused, hovered, raised: [{ capsule, keymap, scope, trigger, target, direction?, steps?, pointer? }],
  preview?, clashes: [{ keys, keymaps, capsules }], errors: [{ capsule, keymap, message }] }
```

A bound key raises its declared target (action, setting, menu or capsule) through one dispatch point. It is
appended to `raised` and sent as a bubbling `capsule-dispatch` event from the capsule; nothing else runs. Later
stages connect logic there. Two active bindings with the same trigger, or a key that both completes one binding
and starts a longer sequence, are a clash: they raise nothing and are listed once (also as a
`capsule-keymap-clash` event), with the keys, the keymaps and the capsules using them. Static clashes are found
whenever focus or the pointer changes; prefix clashes when the key is pressed.

Triggers:
- chord: the key as shown, or the physical key when Shift or Alt changes the character (Shift+1 is `1`).
  Held keys raise once; only Tab repeats. A binding on Tab takes it over from focus movement.
- sequence: each step within one second of the first; a started sequence holds back the key's default. Moving
  focus or the pointer between steps keeps its progress while the binding is still active there, and drops it
  otherwise. Hovered sequences drop when the pointer leaves their capsule; global sequences survive pointer moves.
- hold + wheel: exactly the held modifiers. Each wheel event is one step, down forward and up back; either axis
  counts, since some browsers turn Shift + wheel sideways. With `preview`, `preview` shows the running total and
  one record is raised when a held key is let go; losing window focus or focus moving drops it.
  Hovered previews drop when the pointer leaves their capsule; global previews keep their count across pointer moves.
- hold + click: exactly the held modifiers and the button, recording the page position.
- long press: the primary button held on one capsule for `ms`. Releasing, a browser pointer cancel, or leaving
  the capsule ends it. The click that follows a long press is swallowed.

Not supported yet:
- keys the browser or operating system keep (Ctrl+W, Ctrl+T, Alt+F4, Ctrl+Alt+Delete and the like) never reach
  the page; the validator refuses binding them.
- precision touchpads send many small wheel events per gesture, so one swipe can be many steps.
- right-button hold + click depends on the browser sending `auxclick` after a prevented context menu; macOS
  Ctrl+click arrives as a right click.
- a long press that starts on a touch screen may be taken over by the browser's own long-press menu or text
  selection.
- store-backed keymap layers (shared, personal, override) are descriptors in the image and are not read yet.

### About
<!-- trace: REQ-0034 ARC-0015 IMP-0020 TST-0018 BRN-0124 -->

Click the Capsuleer brand in the header, or focus it and press Enter or Space, to open About. The brand is the title
of any bar whose document sets the bar renderer's `about` input (CAS's header, `packages/cas/frame/header.json`, sets
`content.props.about` to true); it is named by `cas.about.open_named` with its title in place of `{name}`, or by its
title alone when the table lacks that word.
About is the `cas.about` capsule (`capsuleer-schemas/platform/about*.json`, in every world), a dialog capsule (see Dialogs below) about the app
drawn: its title, description, core and setting catalogue versions, the first 12 characters of its schema digest and
its capsule count, every word from its capsules' text keys. `about-browser.test.mjs` checks it at 1440 px.

### Help
<!-- trace: REQ-0034 IMP-0020 BRN-0124 -->

The `help` action opens Help for the capsule it targets: the binding's own capsule, or the focused one for a global
binding. An explicit `target.capsule` selects that capsule instead. CAS currently uses the existing focused F1 binding
from `keymaps.default`. A second global F1 binding in CAS would be active alongside it: the two would clash and raise
nothing, so CAS adds none. Help is the `cas.help` capsule (`capsuleer-schemas/platform/help*.json`, in every world), a dialog capsule about
that capsule: its title, its help text (or its `text.intent`, labelled Intent, when it has no `help_key`) and a table
of the actions in its capabilities with how many of its settings each can change. A title or help text the table lacks
shows that capsule's missing line, never the key. `help-browser.test.mjs` checks it at 1440 px. Run it
with `CAPSULEER_CAPTURE=1` to write `screenshots/cas-help-1440x900.png`.

### Dialogs
<!-- trace: BRN-0124 -->

A capsule whose `placement.target` is `about`, `help`, `rename`, `hide`, `save_layout`, `settings`, `missing`,
`redraw`, `rollback` or `file_save` is a dialog
(`src/dialog.tsx`): it is never drawn in its home's host, and while it is open the frame draws it by its own renderer
in a modal dialog beside the app root, outside every capsule, so the keymap leaves its keys to the browser. `about`
opens from the app's brand, about the app drawn; `help` opens from the `help` action, about the capsule it targets;
the other four open from a capsule's menu (Rename, Hide when it asks first, Layouts > Save layout, Settings), about
that capsule; `rollback` opens from History's Roll back to here… and a command's refused request, about the capsule
holding the control, with the revision as a fact for its screen, and closing it gives focus back to that control. Three
the app opens by itself, about the app drawn, until their screen closes them: `file_save` while a file save waits for
approval (goal 28e; first, over anything else open, one save at a time, oldest first; Deny, Escape or the close button
deny it, and one approved and left without a file ends as a cancelled pick), `missing` when the
address's `?app=` names an app the store doesn't hold and no refused entry says why (issue 648; the app holding the
launcher is drawn under it, and All apps, the close button or Escape put that app's address in place of the one asked),
and `redraw` while History shows how the app looked after a revision (goal 24d). `redraw` is a banner, not modal:
fixed over the bottom edge, with everything else the app draws inert while it shows, Back to now or Escape anywhere
returning to now; it is drawn from now's image, so a revision from before the banner existed still has it. The
platform's own dialogs (`cas.about`, `cas.help`, `cas.rename`, `cas.hide`, `cas.save_layout`, `cas.settings_dialog`,
`cas.app_missing`, `cas.redraw`, `cas.rollback`, `cas.file_save`) are in
`capsuleer-schemas/platform/`, part of the baseline every world holds (crates/capsule-store/build.rs, capc's default
world), with their words in the catalogue text; a store loaded before them gains them on its next refresh
(`scripts/dev_store.py` platform_capsules). A world with no such capsule opens nothing. The capsule the
dialog is about is its subject. The dialog capsule's own input ports take what the frame knows of the subject, by port
name: `title`, `description`, `help`, `intent`, `actions` (records of `label`, `settings` and `help`), the build's
`core`, `setting_catalogue`, `schema_index` (12 characters) and `capsules`, and the flags `has_title`,
`title_missing`, `has_description`, `has_help`, `help_missing`, `has_intent`, `has_nothing` and `has_actions`. The
capsules inside it read them through `context` bindings that name those ports, and show or hide by a `shown` port bound
the same way. The dialog uses the theme and fits the viewport; focus moves to its close button, named by `keys.close`
(the base table's when the locale lacks it; with neither there is no button, and Escape still closes it). Escape or
the close button returns focus to where it was opened from. The frame and open bars stay in place while it is open
(`data-over-frame`).

Rename, Hide, Save layout, Settings, Roll back and the file save each have a screen (`src/dialog-screens.tsx`, with the
screens in `src/rename.tsx`, `src/hide-confirm.tsx`, `src/layouts.tsx`, `src/settings-dialog.tsx`, `src/rollback.tsx`
and `src/file-effects.tsx`): what the person typed and
why it can't be done, given to the dialog's ports before the subject's, and what each control does. A button, switch or
text field inside the dialog whose `value` port binds by `context` to one of the dialog's ports is that port's control:
a button takes its action and is disabled while the action can't run, a switch sets it (capc lets a switch bind by
context only inside a dialog, FAIL-0079), a field holds what is typed, is marked invalid while its value is refused,
and Enter in it takes its action. A group whose `members` port binds to one draws what the screen lists there
(Settings' setting fields, each by its own renderer), and a table whose `rows` port binds to one sends a check box's
row key to that port's control (Roll back's rows, drawn with the table's `checks` prop; the file save's preview is a
table with `headings_row`, the file's own first row heading its columns). A dialog capsule's title fills each `{port}` from its ports
(`cas.hide.title` is "Hide {title}?"). Inside a dialog Tab moves from control to control (its capsules aren't focus
stops), the screen's control takes focus on opening and again after a refusal, Enter outside a button or field takes
the screen's main action, the dialog's title is its heading, its describing lines (Hide's "You can bring it back from
the Map.") its description, and a refusal is spoken through a hidden alert. While a save runs the dialog can't be
closed. When a dialog the app opened by itself goes and focus went with it, focus goes back to where it was when the
dialog came up.

### Fold
<!-- trace: REQ-0029 ARC-0015 IMP-0015 -->

A capsule folds when its resolved `behaviour.foldable` is true (the catalogue's default), and starts folded when its
resolved `behaviour.folded_default` is true. Folded, it draws only its heading, in the same place; its body
(hosts and content) isn't drawn. `src/fold.tsx` holds which capsules are folded.

There are two ways to fold or unfold a capsule:
- The `fold` action, raised as Help's is: a binding's own capsule, the focused one for a global binding, or an
  explicit `target.capsule`. CAS's keymaps bind no key to `fold` yet; the right-click menu's Fold item raises it
  (Right-click menus, below).
- The fold control in its heading. A capsule drawn in full whose renderer has a heading part and a body (bar,
  frame, group, dock, table, chart and logic graph) gets one; a bar open in full folds like the rest. A bar closed
  to a rail or strip draws no control. It's a button named
  by `part.fold_toggle` from the locale's text table, with `aria-expanded` for its state, so Enter and Space work it.
  It's a Tab stop of its own, right after its capsule (`data-focus-stop`; the screen check names it
  `fold:<capsule id>`). Focus stays in the capsule; focus inside a body that folds moves back to the capsule. Other
  forms draw no control, and neither does a text table without `part.fold_toggle`: the name isn't made up.

With `behaviour.foldable` false there's no control, and the action does nothing: no error, no change.

A capsule's fold is kept per person when it declares the person-lifetime bool state field `state_fields.folded`, as
CAS's foldable capsules do (`packages/cas/frame`), and the app was started against a store (above). At load the app
reads the profile's person state through the store's `person_state` procedure with the profile, and each such
capsule starts from its stored row, or from `behaviour.folded_default` without one. Each fold or unfold, from the
control, the keymap or the menu, sends one change set to the store's `apply_change_set` reducer on the same route,
with a single `state` entry for the capsule's `folded` field and the profile (a Token), naming the stored revision it
replaces (null for a first write) and the world revision of the newest store read. Folds go one at a time, and the
store is the only source of what is kept: after a save settles, the app reads the store again (its `read_world_revision`
procedure, then the same coalesced read a live update does) before the next save, and nothing is worked out from the
save's acknowledgement. While a capsule's saves are pending it shows the person's latest toggle; once none is, it shows
what that read returns, and a row that is gone means `behaviour.folded_default`. If the store refuses one (a stale revision, another writer, an unreachable
store), the fold goes back to what the store last kept and the capsule shows the reason; folds of it still waiting
are dropped. A foldable capsule that doesn't declare the field folds for the session only; a database fold without a
store does too, starting from its folded default after a reload.

Whether a declared fold is saved is the capsule's resolved `state.fold_kept`: `database` (the default) saves it to the
store as above; `none` keeps it for the session only and sends nothing. `device` saves it in this browser's
localStorage, by app, profile (or `default` without a store) and capsule, and sends nothing to the store. If storage is
unavailable, including private mode or quota failures, folding still works for the session.
`src/fold-store.test.tsx` checks this against the fake store; `fold-store-browser.test.mjs` folds CAS's navigation bar
at 1440 px, reloads with the same profile and finds it still folded, while a second profile sees it unfolded.
Live revision updates refresh the profile's stored folds. When a capsule's last pending save settles, the app reads
the store again; the returned person state replaces its optimistic fold override, without comparing revisions.

`src/forms-browser.test.mjs` checks folding at 1440 px, CAS's navigation bar included. Run it with `CAPSULEER_CAPTURE=1` to write
`screenshots/cas-fold-1440x900.png`, a folded CAS capsule.

### Right-click menus
<!-- trace: REQ-0029 ARC-0012 IMP-0018 TST-0016 -->
<!-- trace: REQ-0030 ARC-0015 IMP-0017 -->

A right-click on a capsule opens the menu capsule its `interaction.menu` resolves to (the catalogue default is
`menus.default`), instead of the browser's own menu; so does the keymap's `open_menu` action, which CAS binds to the
context-menu key and Shift+F10. `src/menu.tsx` draws it from that menu capsule's `content.menu.items`, in order:
actions, separators, submenus written in place, linked menu capsules (opened beside it; a link back into a menu already open is not followed) and the Layouts
submenu, wherever an item of kind `layouts` stands. No menu gets an entry by its id. It opens at
the pointer, or against its capsule when `content.menu.opens` is `anchored` or `pinned`, or when a key opened it, and
it stays inside the viewport. It sits beside the app root, outside every capsule, so the keymap leaves its keys to it.

It's an ARIA menu: arrow keys move through every item, disabled ones too; Home and End jump; Right, Enter or Space
open a submenu, and Left or Escape close it; Enter, Space or a click activate an item. Every submenu draws Back
first, labelled `cas.menu.back` (an image without that key falls back to "Back"); activating it with Enter, Space or
a click closes that submenu and returns focus to the item that opened it, as Left does. Escape, Tab or a press outside
closes the menu, and focus goes back to the capsule. An item's label is its own `label_key`, else
`action.<name>.label`, `setting.<id>.label`, `part.<name>` or the linked menu's title, from the text table.

Settings opens the `cas.settings_dialog` capsule (see Dialogs) named for the capsule's resolved shown name, listing
its bound setting-field capsules (`src/settings-dialog.tsx`). Without a valid shown field in this app, the item is
disabled with `cas.setting.none` ("No settings for this capsule"). Close or Escape returns focus to the current
capsule, and the frame and open bars keep their positions.

Rename opens the `cas.rename` dialog capsule with the capsule's current shown title; its words are the image's
`cas.rename.*` text. Save trims the name and writes one personal
`text.name` value through the store; names over 40 UTF-8 bytes are refused before saving. Reset removes just the
profile's personal name, revealing the next layer. Cancel and Escape discard the draft and return focus to the
capsule. Rename is unavailable without a store or when the setting's policy forbids a personal value; the menu
shows the setting-field reason. A refused save or reset leaves the name unchanged and shows the store's reason in
the dialog. Headings, tab labels, menu titles and Move's destination and partner labels use resolved `text.name`
when it is nonempty, otherwise the title text key. Stored names follow live updates and survive reloads.
Menu titles, submenu labels and Move's destination and partner labels shorten capsule names longer than 40
characters at the last word boundary, followed by an ellipsis (or cut at 40 characters for a single long word).
Their visible text and accessible names match. Drawn headings and Rename keep the full title. The header brand's
accessible name uses `cas.about.open_named` ("About {name}", also the English fallback), including its current shown name.

Two actions work, through the same `capsule-dispatch` the keymap raises: Fold (where the capsule's heading has a
fold control's place, `data-folds`) and Help. Move works too (ticket 2019): it opens a Place-in submenu of the places
the capsule's `placement.moves` allows (`src/place-in.ts`). When the drawn app's resolved `layout.locked` is true,
Move is disabled with “The layout is locked”, and all move, resize and bar-thickness grips disappear. A live lock
cancels unfinished gestures without saving and restores their starting geometry. Unlocking restores the controls
without a reload. CAS Settings and the app's Settings dialog expose the personal lock field; other actions keep working.
With `anywhere` that is Home (its compiled home), Float and
every host of a capsule drawn under the current app root whose type's host accepts the capsule's type (or `*`), has room under its
`max_children` and isn't the capsule or inside it; with `only`, the `placement.move_to` entries that name such a place,
in their order, leaving out the rest with no error. The place it is in now isn't listed. A host is named with its
capsule's title and the host's label; Home and Float with CAS's `cas.place.home` and `cas.place.float`. Home uses the same
host checks. Home and Float are unavailable if their compiled home parent isn't drawn or has moved inside the capsule:
a float retains that parent in the drawing tree. Unplaced examples, other apps and hidden capsules aren't destinations,
including entries in an `only` list. With `nowhere`, or no place left, Move is disabled with the reason. It is also
disabled when `placement.target` is locked by its type, pinned by a global override or can't take a personal value,
using the setting fields' read-only reasons. Choosing a place saves `placement.target` as the profile's personal
value in one change set, through the float save's queue (`src/stacking.tsx`); the capsule draws there at once, and the
store's next snapshot takes over. A refused or failed save leaves it where it was, with the reason on it. Without a
store, the choice lasts for the session. Above the places, Earlier and Later (ticket 2058, `cas.place.earlier` and
`cas.place.later`) move the capsule one place among its drawn siblings in the host it is in now, in the order scene()
draws them (`placement.order`, ties by capsule id; hidden capsules and floats hold no place, a float being a capsule
drawn afloat, declared by `placement.target` or popped out by its machine). The new sequence is saved as personal
`placement.order` indexes 0, 1, 2 ... in one change set, for each sibling whose order changes, through the same save
path. A direction is offered only when the move rule isn't `nowhere` and the capsule's order, and every order
it would change, can take a personal value (the same read-only checks as `placement.target`); otherwise it's left out.
Move opens when a step, a place or a swap partner is left. A refused or failed reorder leaves the order as it was and shows the
reason on the capsule. `src/reorder.test.tsx` and `reorder-browser.test.mjs` check it. Below the places, Swap with
(ticket 2083, `cas.place.swap`) opens a list of partners to exchange places with: drawn, shown capsules that aren't
afloat, this capsule, inside it or containing it, in a different host. Each capsule's move rule must allow the other's
host (its type accepted there and, for `only`, that host named in `placement.move_to`); a full host still qualifies,
since the swap replaces its occupant. Both capsules' `placement.target` and `placement.order` must take a personal value.
A partner is named by its title, then its host capsule's title and the host's label. Choosing one saves four personal
values in one change set through the same save path: each capsule takes the other's current host and order. A refusal
leaves both where they were, with the reason on the chosen capsule; without a store the swap lasts for the session.
With no partner, Swap with isn't shown. `src/swap.test.tsx` and `swap-browser.test.mjs` check it. Every other action, and every setting or part item, needs the store or
a setting editor: it's disabled, says `action.unavailable` from the text table, and does nothing. The menu capsule's
Design parts (`menu`, `item`, `label`, `separator`, `submenu_arrow`) take its `design.parts`. `src/menu.test.tsx` and
`menu-browser.test.mjs` (CAS's navigation bar at 1440 px) check it; `src/place-in.test.tsx` and
`place-in-browser.test.mjs` (at 1440 px) check Place-in.

<!-- trace: REQ-0030 ARC-0015 IMP-0017 TST-0014 -->
A docked capsule has the same move grip when Place-in offers at least one host destination (ticket 2123).
Its grip is pointer-only; use Place-in from the keyboard. While dragging, allowed hosts have dashed outlines and
the host under the pointer has a solid outline. The capsule stays put until release. A drop on an allowed host saves
the same personal placement as Place-in, keeps focus with the capsule and survives a reload. A drop elsewhere or
on its current host does nothing. Escape, pointer cancellation, lost capture or window blur cancel without
saving; a live redraw keeps the drag. A refused or failed save leaves the capsule where it was with the reason on it.
Without a store the move lasts for the session. This gesture does not drop into Home or Float, reorder, or swap.
`src/drag-move.test.tsx` and `drag-move-browser.test.mjs` (at 1440 px) check it.

## Rebuild the climate demo

From the repository root:

```text
node app/emit-demo.mjs
```

The script runs `cargo run --offline -p capsule-compiler --bin capc -- emit --output app/demo-image.json`
from the repository root. The committed image contains the default valid corpus, including the climate app from
`examples/valid/logic-variables-select.json` and package-defined settings from `examples/valid/package-acme.json`.
The renderer draws only the selected app's placed subtree; other compiled capsules remain available in the image.
Do not hand-edit the generated image.

## Screen check
<!-- trace: REQ-0032 TST-0016 -->

Run `npm run build` first to build the runtime module. From `app/`, run `node screen-check.mjs` for the demo,
or pass image JSON paths as arguments. The script builds
and serves the app locally, then uses separate hidden headless browser pages concurrently at 1440 px. It checks the selected app's
placed subtree, capsule tags, box geometry, console errors and horizontal overflow.
If a declared higher layer covers a capsule's centre, the check requires an exposed corner: it samples both 1 px
inside the box and inside each corner's border radius. Fully covered capsules and undeclared overlays still fail.
Add `--faults`
to exercise the injected outside element, hidden capsule, overflow and keyboard fault cases. It selects every page
with its keyboard tab and checks forward and reverse focus order, control reachability and focus indicators at each
width. Visibility checks read their immutable expected image through a local JSON route, avoiding repeated browser-protocol
encoding of the whole image. After both pages close, it runs a five-second frame
gate on a 50-capsule fixture. The fixture injects React value updates at 10 Hz; it does not use live subscriptions.
The result prints the host, browser version, build identifier, frame count and duration. The sample counts frames in the five seconds from the first callback, with a 15-second
host deadline for a stalled page.
Run `npm test -- screen-timing.test.mjs` for the timing regressions. Each screen check builds and serves its own temporary folder, removes it on exit, and leaves `app/dist/` untouched.

Floating-browser D6 runs the full check with `--faults` on the first shipped image that resolves a float placement,
at 1440 px. It must finish within 120 seconds, including under the loaded acceptance run. The workflow's separate
screen-check step still checks both CAS and demo with all fault injections, keyboard checks and responsiveness budgets.

On 2026-10-28, `--faults` passed on windows-host (win32 x64), Chrome 156.0.8078.49: 600 frames in the
257.9–5257.9 ms window,
with at least 50 injected updates observed per fixture capsule. The built harness HTML SHA-256 was
`090e93dc57e6d30be64ffda7848d310871abe35100ae5374eaa0a9ce47ceeaf7`.

For keyboard checks, press Tab and Shift+Tab, check the focus outline at 1440 px, and read
`window.capsuleInput()` after Escape, Ctrl+Shift+D and Ctrl+Alt + wheel (released). jsdom has no layout or
PointerEvent, so the unit tests cover focus order, triggers and records with synthetic events.

## Screenshots

`shots.mjs` is the way to take screenshots of the app on this PC, for proof in a hand-over or a review. Don't write a
script of your own that builds the app or starts a browser: those left their folders in the system temp folder
until it filled the disk (issue 660).

```text
node shots.mjs --out <folder> [--url <address> | --image <file.json>] [--size 1440x900] [--page <path> ...] [--steps <file.json>] [--timeout 30000]
```

Without `--url` it builds the app from this checkout (run `npm run build` once first, for the runtime module) and
serves it locally; with `--url` it uses an app that is already running, such as the address `scripts/cas.py` prints.
`--image` draws that image file instead of the bundled CAS image. Each `--page` (a path or query relative to the
address, `/` by default) gives one PNG, `page-1.png`, `page-2.png` and so on, at 1440 by 900 unless `--size` says
otherwise. It runs a hidden headless Chrome, waits for a capsule to show, prints each PNG's path and writes console
errors to stderr. It can run from any folder; relative paths are read from where it is run. Git Bash rewrites an
argument that starts with `/` into a Windows path, so there write pages without it (`--page '?locale=en-GB'`);
the tool refuses a page that arrives as a Windows path.

For clicks, keys and waits before a shot, list the visits in a JSON file and pass it with `--steps`:

```json
[
  { "name": "home", "page": "/" },
  { "name": "settings-narrow", "page": "/", "size": "1024x768",
    "steps": [ { "click": "text=Settings" }, { "waitFor": "[data-capsule-id]" }, { "shot": "settings-open" },
               { "press": "Tab" }, { "hover": "text=Help" }, { "wait": 300 } ] }
]
```

Each visit opens a fresh window at its `page` and size and waits for `ready` (a selector, `[data-capsule-id]` by
default; `null` to skip). A visit's `clock` (a date and time such as `"2026-12-03T10:00:00Z"`) fixes the time the page
reads, so it shows as it would on that day; its timers still run. Steps are `click` (a selector; `"button": "right"` right-clicks, to open a capsule's menu), `hover` and `waitFor` (selectors), `gone` (a selector: waits until nothing it matches has shown for `for` ms in a row, 3000 by default, within the visit's timeout, such as an agent's turns ending), `choose` (a selector whose click opens a file chooser, with `files`, the paths it picks), `press` (a key such as `Tab` or
`Control+K`), `fill` (a selector, with `text`, or `textEnv`, the name of an environment variable holding the text, so a secret never sits in the steps file), `select` (a selector for a drop-down, with the `value` to choose), `wait` (milliseconds), `resize` (a new window size such as
`1100x900`, keeping the page, so a shot can show what a resize changed), `drag` (a selector, with `by`: `[across, down]` pixels, or `to`: a selector whose first match's middle it moves to; presses the mouse at the middle of the first match, or at `at`: `[across, down]` pixels from its top left (a Map canvas box's edge), moves and lets go, as a bar's grip is dragged; `"hold": true` keeps the mouse pressed, so a shot shows the drag under way, until a `release` step lets go where it is), `scroll` (a selector; scrolls the window so the top of its first match is at the top), `dblclick` (a selector, with an optional `at`: `[across, down]` pixels from the first match's top left, else its middle; double-clicks there, as on the Map canvas's empty space), `shot` (a name) and `boxes` (a name), which
saves the page's box map (`window.capsuleBoxes`: each drawn capsule's box, centre and corners in page pixels, in
document order, `parent`, the drawn capsule it is drawn in or null, and `spills`, how far in px its content runs past the right and bottom of its own box where the box lets it show, left out when it fits) with the window's size and the page's address as `<name>.boxes.json` beside the shots. A visit
writes `<name>.png` at the end unless its last step is a shot; `"fullPage": true` captures the whole page. Shot names
must be unique, and so must box map names. A `time` step (a name) times how long the page's runtime took to open its
image, in the browser: a visit with one times each `open` call to the runtime module with the page's clock, waits for the
first to return and writes `<name>.time.json`, with each open's `ms` and `request_bytes` in order and
`since_navigation_ms`, the time from the page's navigation to the step. An image that draws no capsule needs
`"ready": null` on its visit. `crates/capsule-runtime-wasm/measure.mjs --open` times the same call in Node (issue 1004).
Timing names must be unique. `"pickers": false` on a visit takes away the browser's file pickers, so the
app opens a file through its file input (which `choose` drives) and saves one as a download.

Called from a test, `shots()` (exported) also takes `store: { origin, answer }`: every store call the page makes to
`origin` goes to `answer(kind, path, args)` instead of a running store, which gives `{ value }` or `{ refused }`. With
convex-test's store module behind `answer`, a page that reads and writes the store is shot without starting one (the
page's live updates, a WebSocket, stay disconnected, so its capsules show as stale).

Its build, Vite and Chrome's profile go in a `capsuleer-screenshot-run-<pid>-*` folder in the system temp folder
(`temp-runs.mjs`), removed when it finishes, fails or is stopped with Ctrl+C. If the process is killed outright, the
next start of `shots.mjs`, `screen-check.mjs` or an app test run removes the folder.

## Install, build and test (offline)

Installs run offline, so `vendor/npm` (here, `app/vendor/npm`) holds every package tarball `package-lock.json` pins, including the
esbuild and Rollup binaries for both Windows x64 and Linux x64 (glibc). From this folder:

```text
npm ci --offline --cache vendor/npm
npm run build
npm test
```

The scripts use Vite's runner config loader: its default bundled loader attempts ancestor-directory discovery
outside a sandboxed checkout. No npm dependencies were added. Vitest stops at its first failure.

Vitest runs three projects in order: fast unit files with two workers, real-timer units each in its own process
(two at a time, after every unit file), then browser/screen files in parallel. The timer project contains the float-move, fold-device,
fold-store, live-store, setting-field-edit, place-in, reset-all and drag-move units; the browser project includes `*-browser.test.mjs`, `*-screen.test.mjs` and
`screen-*.test.mjs`, also under `src/`, and `runtime-edges.test.mjs`, which launches Chrome under another name.
`test-scheduling.test.mjs` fails a unit file that waits on real time (`setTimeout` or the fake store's `latency`) or
imports Playwright without being in the matching project. Test isolation stays on. Jsdom units and timers share
10 s testing-library async patience and a 60 s whole-test timeout, leaving time for async assertions and real waits
under load. The scheduling guard checks that the test timeout exceeds async patience and rejects shorter test,
suite or runtime overrides. Focus assertions after a redraw wait for focus to return to the capsule.
The browser project's hook patience is 60 s because a loaded Windows machine can take that long to close a browser
in `afterAll`, and its `expect.poll`
patience is 60 s instead of 1 s. Browser tests share a 250 s whole-test timeout so multi-window edits, reloads and
screen harnesses have time on a loaded machine; the guard rejects shorter per-test overrides. The 250 s retains the
longest former browser test allowance. `browser-test-setup.mjs` gives Playwright actions and navigations 120 s in
implicit contexts, explicit contexts and popups; screen-check subprocesses inherit it through Node's preload option.
Shorter default setters fail immediately, and the scheduling guard rejects shorter machine-only per-call overrides.
Screen subprocesses share 240 s of process patience within the 250 s test allowance, including builds.
The setting-field edit check starts each window in its own context, brings it forward and waits for its first render
before opening the next. Startup failures save console and request timings before querying the renderer; DOM and
visibility diagnostics each have a separate 2 s collection limit so a stalled page cannot prevent the log being saved.
Float-move checks that assert nothing saves before the 600 ms deadline use a controlled clock, including live redraws
and a pointer taking over a pending keyboard drop. Bar-machine keyboard checks wait for the active page, DOM focus,
the app's focused capsule and the machine's expected state before sending Enter or Space.
The pointer is clear of the bar slots during keyboard checks, so a changing slot cannot close a bar by pointerleave.
The pending-save Reset all check holds its request until the assertion completes, instead of racing a transport delay.
Ticket 2246's runner-like runs force DejaVu Sans from the committed `test-fonts/DejaVuSans.ttf` (see its README):
each page loads that face from its bytes into its own font set and applies it before the app's first frame, and a
run refuses to start unless the face loads and a family the browser lacks is refused. No host font or fontconfig is
involved, so the runner's metrics are used on Linux, in a seat's container and on Windows alike.
Product sleeps and deadlines (including the 600 ms drop and screen responsiveness budgets) are unchanged. To select a file,
use the usual `npm test -- <file>`; `--project unit`, `--project timers` or `--project browser` selects a whole project.

The store's Convex functions have their own tests (`convex/store.test.ts`, run with `--project convex`): they run the
real store module in convex-test's backend on the CAS world.

## A real browser for checks

`playwright-core` (no bundled browsers) drives a headless browser for the screen check. On Windows it uses the
installed Google Chrome (`channel: 'chrome'`), and so does CI on Linux, which sets `CAPSULEER_CHROME=1`. Other
Linux runs need a Chromium matching `playwright-core` 1.64.1, which ships no browser: for example from Microsoft's
Playwright image (`mcr.microsoft.com/playwright:v1.64.1-noble`, Chromium under `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`).

## Changing a dependency

This needs the network: change `package.json`, run `npm install`, then rebuild
`vendor/npm` from the lockfile's `resolved` URLs (`npm cache add <url> --cache vendor/npm`), adding the other
platform's esbuild and Rollup binaries, and update `vendor/LICENSES.md`. Check with `npm ci --offline` in a fresh
copy, on Windows and with `--os linux --cpu x64 --libc glibc`.

# Capsuleer

Capsuleer is a schema-driven application platform in which capsules define user interfaces, state and behaviour. CAS (Capsule App Shell) is its first application and provides an environment for composing and running capsule-based worlds.

The project combines a Rust runtime, a web application and a self-hosted Convex store. The examples below demonstrate the current capabilities; the planning and evidence records document requirements and verification.

## Explore

- **Architecture:** [compiler](crates/capsule-compiler/README.md), [runtime](crates/capsule-runtime/README.md), [store](crates/capsule-store/README.md) and [schema reference](capsuleer-schemas/README.md).
- **Demonstration:** [Fernhouse](#demo-fernhouse) and [six additional apps](#apps), with recorded screenshots and launch commands.
- **Evidence:** [runtime and compiler budget measurements](evidence/BRN-0161/budget-measurements.md) and [planning records](PRD/README.md).
- **Status:** a working application shell and demo worlds; individual requirements and checks document implemented and remaining work.

See the workspace [architecture overview](../docs/architecture.md#capsuleer) for the component map.

Start CAS and its local store (a self-hosted Convex backend, fetched on the first start) hidden with
`temp/traceability-venv/Scripts/python.exe -B scripts/cas.py` on Windows or `temp/traceability-venv/bin/python -B
scripts/cas.py` on Linux; add `--stop` to stop both ([setup](#setup), [details](app/README.md#start-against-a-local-store)).
Add `--blank` to start a new, blank world instead: one capsule in the middle of the screen, in a store of its own
(`temp/cas-blank/`), so CAS's store is untouched. Use `--blank --stop` to stop it, and `--port` and `--app-port` to
run it beside CAS. The blank world's first capsule is a seed: what you or your agent build from it is kept when CAS
starts again. An agent changes the running world through the [agent tool](#agent-tool). To keep what was built so anyone
can open it, `scripts/cas.py --blank --export packages/<name>` writes it from the running store into that folder as a
seed (every capsule, text entry and theme made in the world, not what the world loads), replacing the JSON files there;
a world in `WORLDS` (`scripts/dev_store.py`) whose seed is that folder then starts from it with `--world <name>`.
CAS runs on Windows x64 and Linux x64, the platforms the pinned backend is built for.

## Setup

You need Git, Python 3 with venv, Rust (rustup) with the `wasm32-unknown-unknown` target and Node.js 22.18 or later
from an official build (nodejs.org), which has npm and runs the [agent tool](#agent-tool)'s TypeScript as it is.
Ubuntu's own `nodejs` package has neither npm nor that TypeScript support, whatever its version. Cargo works offline
from `vendor/` and npm from `app/vendor/npm` (both tracked) once these are installed. On Ubuntu 24.04:

```sh
sudo apt-get update && sudo apt-get install -y git curl build-essential python3-venv
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y && . "$HOME/.cargo/env"
rustup target add wasm32-unknown-unknown
```

With no such Node on the machine (on Linux x64), put the pinned official build in the checkout's `temp/node`, no
install needed, and put it first on the `PATH` of each shell that runs CAS or the agent tool:

```sh
mkdir -p temp/node && curl -fsSL https://nodejs.org/dist/v26.13.0/node-v26.13.0-linux-x64.tar.xz -o temp/node.tar.xz
echo "d28a96af6c38596f6d9d97c0ee531c13d238d757742387d1928de822d959e997  temp/node.tar.xz" | sha256sum -c
tar -xJf temp/node.tar.xz -C temp/node --strip-components=1 && rm temp/node.tar.xz
export PATH="$PWD/temp/node/bin:$PATH"
```

Then, from the repository root (on Windows use `temp/traceability-venv/Scripts/python.exe` for the venv's Python):

```sh
python3 -m venv temp/traceability-venv
temp/traceability-venv/bin/python -m pip install -r scripts/requirements.lock
(cd app && npm ci --offline --cache vendor/npm)
temp/traceability-venv/bin/python -B scripts/cas.py
```

The [agent tool](#agent-tool)'s `screenshot` and `positions` drive a headless browser through `app/shots.mjs`, and
`playwright-core` brings none. On Windows they use the installed Google Chrome. On Linux, once `npm ci` has run, fetch
the Chromium headless shell that `playwright-core` pins (the system libraries it needs come through `sudo apt-get`):

```sh
(cd app && npx playwright-core install --with-deps --only-shell chromium)
```

The venv is for the checks; `scripts/cas.py` and `scripts/dev_store.py` use only Python's standard library, so on a
machine without `python3-venv` (such as a shared server) `python3 -B scripts/cas.py` starts CAS just the same.

The first start builds the store and runtime modules and fetches the backend, then prints the address to open in a
browser. Run it again to reuse what is running; `--stop` stops it, and the store's values stay for the next start.

## Serve a world to your Tailscale network

One world can be used by several people at once from their own machines on your Tailscale network, and only there
(REQ-0016). Add `--serve-tailnet` to any start, for example on a Linux host:

```sh
temp/traceability-venv/bin/python -B scripts/cas.py --blank --serve-tailnet
```

It starts the world as usual, then prints a second address, `http://<this machine's Tailscale address>:<app port + 1>/`
(`--tailnet-port` changes the port); open it on any machine on the tailnet. `--stop` stops it with the rest.

- **What listens where.** The store and Vite stay on `127.0.0.1` as always. Only `app/tailnet-gate.mjs` listens beyond
  this machine, on its Tailscale address alone (`tailscale ip -4`), so no other network reaches it. It refuses any request
  whose peer isn't on a tailnet (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`) or that Tailscale can't name, and any that comes
  to another host name than its own (so a page elsewhere can't rebind a name to it) or, for a call, from a page of
  another origin. It serves the app (built without the store's key into `<data-dir>/tailnet-app`), the store's calls and
  live WebSocket at `/store`, and the local handler for outside calls at `/__cas`.
- **Who each person is.** No password: the gate asks Tailscale who each request comes from (`tailscale whois`: the
  machine and its signed-in login, which Tailscale proves with the machine's own keys). The machine's own Tailscale user is
  the owner, `--profile` (the configured owner profile), on every machine they are signed in on. Anyone else is named in a people
  file passed with `--people FILE` ([`scripts/tailnet-people.schema.json`](scripts/tailnet-people.schema.json)): a
  `login` names everyone signed in with it, a `machine` names whoever uses that machine (one you lend, signed in as you;
  it is pinned to the machine Tailscale has by that name when the gate starts, so renaming it later changes nothing, and
  a name the tailnet doesn't have stops the start); anyone not named is refused. The page opens as that person's profile, every change they make is recorded as theirs,
  and History names them.
- **The store's key** stays on this machine: the gate adds it to each call and cuts it out of every answer. Each call is
  checked first against the person: every profile, person and maker it names must be theirs (the agent inside CAS, which
  runs in their page, keeps its own name), so nobody reads another's own values or changes the world as someone else.
- **Plain http, carried by Tailscale.** The page is served over http (Tailscale encrypts the traffic between machines),
  which browsers don't count as a secure context, so the app stands in for the two crypto calls such a page lacks
  (`app/src/insecure-context.ts`).
- **The agent.** Anyone may talk to the agent in the chat, but its model calls use the loop's proxy key secret, whose
  users are people by profile (REQ-0013): someone not among them sees the call dialog say so and can only deny it.
- **Live and concurrent.** Everyone with the world open sees each change live through the store's revision notices, as
  one person does today. Two changes made on the same world at once are checked by the store as always: the second is
  refused if the first moved what it replaces, and the page says why.

```json
{ "schema": "capsuleer/tailnet-people@1", "people": [{ "profile": "sam", "login": "sam@example.com" }] }
```

## Demo: Fernhouse

Fernhouse is a plant-care app an agent built live through the [agent tool](#agent-tool), from the blank world and
entirely from capsules, then exported with `--export` into `packages/demo/`. Open it, after [Setup](#setup), with:

```sh
temp/traceability-venv/bin/python -B scripts/cas.py --world demo
```

(on Windows, `temp/traceability-venv/Scripts/python.exe`). It starts a store of its own (`capsuleer-demo`, data in
`temp/cas-demo/`) on ports of its own (3499, and 5373 for the app), so it runs beside CAS's world, and prints the address
to open; `--world demo --stop` stops it. Its six pages sit behind one navigation, the left bar:

- **Today**: a greeting for the time of day and a line saying what the plants need, three cards (plants that need
  water, plants doing well, the last watering round), the watering list as a table, and soil moisture over the last
  fortnight as a chart. **Mark round done** runs a script that sets the count to 0 and the last round to now, marks the
  plants on the list watered today (so Plants shows them doing well), hides the list and shows a done note naming the
  day the next round is due, whose **Start a new round** puts them back.
- **Plants**: the eight plants in a table; the **Show care tips** switch shows and hides the care tips under it.
- **Journal**: type a note and press **Save note** or Enter; a script numbers it, stamps the time and saves it to your
  profile, so it is still there after a reload.
- **Preferences**: **Holiday mode** shows a notice at the top of Today; **Days between rounds** is a number with less and
  more buttons, and moves the next round's date wherever it is shown.
- **Map**: the app map of every capsule Fernhouse is made of, with its **Structure** and **Canvas** views; on the canvas
  Fernhouse is a box, and opening it shows its pages and capsules as boxes with their ports and wires, which can be
  dragged to a new place and put back with the toolbar's **Undo**.
- **History**: the changes saved to the world, newest first, with who made each; the canvas toolbar's **History** link
  opens it.

The words that follow the state (the greeting, the line under it, the doing-well count, the next round's date in the
done note and the holiday notice) come from one program, Today words, which the runtime works out again whenever the
clock, the last round, the days between rounds or the thirsty count changes.

The seeded dates (the last round, when each plant was watered, the moisture readings and the journal's notes) are
written as of 15 Nov 2026 (`as_of` on each variable), so they move with the day the demo is opened: the last round is
always three days back and the next one due that day, until you mark a round done.

Screenshots at 1440 by 900, taken with `app/shots.mjs` from a clean clone opened with the command above:

| | |
|---|---|
| ![Today](docs/manual/img/fernhouse-today-1440.png) Today | ![Today after Mark round done](docs/manual/img/fernhouse-round-done-1440.png) Today, round done |
| ![Plants](docs/manual/img/fernhouse-plants-1440.png) Plants | ![Plants with care tips shown](docs/manual/img/fernhouse-tips-1440.png) Plants, care tips shown |
| ![Journal](docs/manual/img/fernhouse-journal-1440.png) Journal | ![Journal after adding two notes and reloading](docs/manual/img/fernhouse-notes-after-reload-1440.png) Journal, two new notes after a reload |
| ![Preferences](docs/manual/img/fernhouse-preferences-1440.png) Preferences | ![Today with Holiday mode on](docs/manual/img/fernhouse-holiday-1440.png) Today, Holiday mode on |
| ![Plants after Mark round done](docs/manual/img/fernhouse-plants-round-done-1440.png) Plants, round done | |

Every page change writes `?page=` to the address, so Back, Forward and reload work. Values you set are saved for your
profile; to start again from the package, stop it and run `scripts/dev_store.py --world demo --reset --data-dir temp/cas-demo`,
then `scripts/cas.py --world demo`. To change it, set `CAS_WORLD=demo` in `.mcp.json`'s `env` and ask an agent; export
again with `scripts/cas.py --world demo --export packages/demo`.

## Apps

Six apps, each built live by an agent through the [agent tool](#agent-tool) from the blank world, entirely from
capsules, then exported into `packages/apps/<name>/` (REQ-0009). Each opens in a store of its own on ports of its own,
so any of them runs beside CAS's world and the demo:

```sh
temp/traceability-venv/bin/python -B scripts/cas.py --world <name>
```

`--world <name> --stop` stops it. Each app's page says what it is for, how to use it, and shows it at 1440 by 900.

| App | What it is for | Open with |
|---|---|---|
| [Tempo](docs/apps/tempo.md) | A focus timer: work and break sessions, a log of each, and how much focus each day got | `--world tempo` |
| [Housemates](docs/apps/housemates.md) | A shared house's bills: who paid what, who owes whom, settling up | `--world housemates` |
| [Shelf](docs/apps/shelf.md) | A reading log: books to read, reading and read, ratings, and pages read each month | `--world shelf` |
| [Streaks](docs/apps/streaks.md) | A habit tracker: daily check-offs, streaks and the week at a glance | `--world streaks` |
| [Mise](docs/apps/mise.md) | Recipes and a week's meals: a recipe scales to the servings, and the week's shopping list adds itself up | `--world mise` |
| [Lifts](docs/apps/lifts.md) | A workout log: sets, reps and weights, personal bests, progress over time and a rest timer | `--world lifts` |

An app's world is listed once its folder holds an export (`scripts/dev_store.py`, `APPS`). To change one, start it,
set `CAS_WORLD=<name>` in `.mcp.json`'s `env` and ask an agent; export again with
`scripts/cas.py --world <name> --export packages/apps/<name>`.

## Where things are

- `app/`: the React app that draws a compiled app image.
- `crates/`: the capsule compiler (`capc`), runtime, types and their WebAssembly builds.
- `app/convex/`: the capsule store's Convex functions, which run the store module (`crates/capsule-store`) as wasm.
- `capsuleer-schemas/`: the schemas, catalogue, themes and examples.
- `packages/cas/`: CAS's capsule documents.
- `packages/agent/`: the agent's own capsules, which every world takes in ([Agent tool](#agent-tool)).
- `packages/platform/`: the world's Platform settings (`platform.settings`), which holds this world's value of each
  platform limit (REQ-0010). Every world takes it in after `packages/agent/`, at its top level and kept off every page; a
  store made before it took it in at its next start. A limit it holds no value for is the setting catalogue's default.
  The agent changes one with `set_setting` on `platform.settings`, checked like any change and undone from History; a
  person changes one in Settings' Platform limits section, and the Map lists it beside the apps.
- `packages/blank/`: the blank world's seed; `packages/demo/`: the demo world's, [Fernhouse](#demo-fernhouse), exported from what an agent built. `packages/apps/<name>/`: each of the [apps](#apps), exported the same way.
- `scripts/`: start CAS (`cas.py`, `dev_store.py`), check packages (`cas_pipeline.py`), build the runtime
  (`build_wasm.py`) and regenerate the time-zone table (`tzdata_table.py`), with their tests; `agent-tool/` is the MCP
  server agents change the running world through ([Agent tool](#agent-tool)).
- `tools/worldgen/`: generates deterministic test worlds for load and scaling measurements.
- [`docs/manual/`](docs/manual/README.md): the manual, with screenshots.
- `archive/`: the old working process (rules, records, planning, hooks, skills and helper scripts), kept for
  reference and not used.
- `temp/`: ignored scratch space.

## Agent tool

An agent in Claude Code changes the running CAS world through `scripts/agent-tool/`, a local MCP server
(`server.ts`, run by Node from its TypeScript with `--experimental-strip-types`, and `--import ./scripts/agent-tool/hooks.ts`
so Node loads the app's own modules it uses, such as the runtime's wrapper; no install step, but it needs an
official Node.js 22.18 or later, [setup](#setup): Ubuntu's own `nodejs` refuses it with `ERR_NO_TYPESCRIPT`). `.mcp.json`
registers it for this project as `cas`, so a Claude Code session started in the repository offers its tools once you
approve the server. Start a world first, for example `scripts/cas.py --blank`, which also builds the runtime the tools
run in (`target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm`).

The tools and the server's instructions are the world's own capsules (REQ-0007, `capsules.ts` and `mcp.ts`): the tool
list is the Agent's Tools group, one tool per script, named by the script's title, described by its intent and
description and taking its input ports, each by its value type; the instructions are the text of its Skills group. A
call reads the world's compiled image, runs that tool's script from its call trigger in the runtime with the call's
arguments, and carries out the change effect it hands over with the operation below of the same name, answering a
result event (`capsule.created`, `tree.read` and the other reads) so the script goes on to its return. The reply is
the store's report of the change (its revision and intent, and what it made, deleted or undid) with the script's
outputs. Only scripts in the Tools group run, one call at a time. A script with no call trigger, a name that isn't a
tool name or no operation behind it, and an operation with no script, are left out; the server logs why and a call by
that name says why. Every few seconds, and after each call, the server checks the world's tools and tells Claude Code
when they changed (`notifications/tools/list_changed`). Claude Code logs that notice, but the model keeps the tool
descriptions and instructions it loaded when the session began, so a change to the agent's tools or skill reaches
Claude Code in its next session, not the running one.

The operations, in `tools.ts`, `logic.ts` and `sight.ts`:

- `create` makes a capsule of any drawable type inside a parent, with a name, an intent and a description, and the
  settings it starts with (`content.props.<name>` among them, so a choice input starts with its kind and its choices);
  `rename`, `move` (into another capsule) and `delete` (with what it holds) change one; `set_setting` sets any
  catalogue setting (`layout.place_contents`, `layout.columns`, `layout.weight`, `placement.shown`, `design.parts`
  and so on), `text.title`, `text.help`, `text.purpose`, `content.props.<name>`, `content.props` (several props at
  once as an object, for props checked together such as an input's `kind` and `choices`) or its `type`; `undo` takes back the
  agent's last change not yet undone; `list_types` names the drawable types and, for one type, the settings it takes,
  each with its label and help from the catalogue. Siblings are drawn in `placement.order`, then by id, and an app shows
  one page at a time (the first, until a script opens another), with the capsules beside its pages kept on screen.
  The blank world shows only what is built in it, History too: ask the agent for a capsule of type `history` to see
  every change.
- Logic (`logic.ts`): `add_script` makes a script in the logic of the app holding a capsule, with steps that run in
  order and, with `when`, a trigger: a press on a capsule (`gesture.press`, the default) or another catalogued event it
  raises. A step opens a capsule (`open`: a page is shown, anything else focused), sets a value (`set`: a variable, the
  variable bound to a capsule's value port, or with part `shown` whether a capsule is shown) or shows or hides one.
  `add_trigger`, `add_step` and `set_value` add to a script; `change_logic` changes a step or trigger and `remove_logic`
  removes a step, a trigger, a rule or the whole script. Every script, step, trigger, constant and variable is a capsule.
  Changing a capsule's `type` moves its children into the new type's host (a panel's children to a page's `main`).
- Data and rules (`logic.ts`): `add_variable` makes a named, typed variable with a starting value in the app's logic
  (lifetime `person`, the default, keeps what is set in the store for the person across reloads), and with `as_of`
  (`{"date", "zone"}`, the day the starting value was written for) its dates and timestamps move to today until something
  sets it, so seeded data stays as recent as when it was written; `change_variable` changes an existing variable's
  starting value or `as_of`, whose `"by": "month"` (or `"year"`) moves the dates by whole calendar months (or years)
  instead of days, each keeping its day of the month, so a series of months keeps its months (core 33); `bind` binds a
  capsule's port to one (a table's or chart's `rows`, a control's or input's `value`, `shown`, or a rule's input).
  `add_rule` puts a rule in a script, any op of the logic engine (`clock`, `math`, `select`, `not`, `record_make`,
  `records_put`, `format`...), with its inputs bound to variables or wired from rules and triggers in the script, and its
  ports declared when the op takes a type variable; `wire` joins two ports there. `order` joins one exit of a step
  (`next`, or a branch's `then` or `else`) to another step of the same script, replacing the line already leaving that
  exit, and raises the script's `max_effects` when both ways out of a branch now reach an effect; the compiler refuses an
  exit the step hasn't got, a step left unreached and a loop. A set step takes `from`, the output it
  sets, in place of a fixed value; a script may start with no steps, so its rules come first. Only one script sets a
  variable, so two buttons that change the same values start the same script.
- Programs (`logic.ts`): words or numbers that follow the state, such as a greeting by the time of day or a count left
  over, come from a program rather than a script. `create` with type `program` in the app's `logic` host makes one;
  `add_rule` and `wire` with `program` in place of `script` put rules in it (their inputs bound to variables or wired from
  its other rules); `add_output` gives it an output fed by one of its rules; and `bind` with `output`
  (`<program>/<port>`) shows that output in a drawn capsule, such as a text's `{placeholder}`. The runtime works it out
  again whenever a variable it reads changes, and every second while it reads the clock. `remove_logic` removes a
  program's rule (with the wires into and out of it) or the whole program. `add_input` gives a program an input its rules
  read by wire (`from` the program and that port), so a list op (`map`, `filter`, `count`, `find_first`, `group`,
  `reduce`) in another program or a script can name it as its component, pinned to its revision, and run it once per
  item: its input `item` takes the list's item type, and for `reduce` `accumulator` the result type.
- Outside calls and secrets (`logic.ts`, REQ-0013): `add_secret` makes a secret capsule in a script (who may use it,
  `users`, people by id), holding only a handle: its value is never something the agent gives or sees. `add_call` adds a
  step that calls a web address (`method`, `address`, `headers` as an object of name to value, `body`), with `secret` and
  `secret_header` sending that secret's value in a header; it always waits for a person to approve it, and gives the
  answer's `status`, `reply_headers` and `reply_body` to the steps after it, while a refusal (`not_approved`) or a call
  that couldn't be made (`call_failed`) leaves by its `catch` exit, which `order` joins to a step. When the script runs,
  the call shows in the `cas.web_call` dialog: the person types the secret's value there once (it goes to the local
  handler beside the store, which keeps it in the operating system's key store, never the store), then approves or
  denies; the local handler makes the call and records each use of a secret, never its value
  ([capsuleer-schemas README](capsuleer-schemas/README.md#outside-calls-req-0013-core-37)).
- Look and words (`tools.ts`): `add_theme` adds a theme of the agent's own (every token the light theme has, checked for
  contrast in every theme), which `appearance.theme` on the app then uses; `create` with `stands_for` makes a tab a
  navigation entry for a page, drawn as chosen while that page shows; `set_text` adds a text entry of a capsule's own for
  what its content names by key (a table's `label_keys`, a text's `body_key`); `set_setting` also takes `text.intent`
  and `text.description`.
- Each change is one change set made by the agent (`made_by` kind `agent`, id `claude`, or `CAS_AGENT_ID`) sent through
  the store's `apply_change_set`, and undo goes through `undo_change_set`; the compiler in the store decides. A refused
  change comes back as the compiler's reasons and writes nothing. Changes show at once and are listed in History, where
  the person using CAS can undo any of them: each agent change's row has Undo, which goes through the same
  `undo_change_set` with the same checks (a later change to what it changed is refused, naming the revision to undo
  first) and is listed as the person's own change.
- The tool changes the shared world, as it always has, unless `CAS_AGENT_BRANCH=1` is in its `env`: then it works on a
  branch of the world of its own (REQ-0015, `branch.ts`), opened at its first change: its reads are the branch's, its
  changes are saved on it, its screenshots show the app drawn on it, and the person promotes or discards it in CAS's
  History (below).
- The tool changes the blank world and nothing else unless told otherwise: `CAS_WORLD` (in `.mcp.json`'s `env`) names
  the world, `blank` by default or `cas` for CAS's own. It finds that world's store, started by `scripts/cas.py` or
  `scripts/dev_store.py` from this checkout, by the world its record says it holds; `CAS_DATA_DIR` names one data folder,
  whose store must still hold that world. When that world isn't running (or runs from two folders) the tool refuses
  and changes nothing, even with another world running, so an agent never changes CAS's world by accident.
- The server derives the store's access key from its admin key in the data folder. The key is never printed, logged or
  returned, and is cut out of any reason the store gives. Every reply names the world it changed.
- The agent sees what it built: `screenshot` takes the running world at a window size (`1440x900` by default) and
  returns the PNG's path; `positions` reads CAS's own box map at that size: each drawn capsule's box, centre and
  corners in px, the capsule it is drawn inside, which capsules inside the same one it is left of, above and
  overlapping, and its distance in px from each of them (0 when they touch or overlap); `tree` lists what is inside what from the store's image, with each capsule's id, type, name, host,
  own settings and own text (its text entries, key to words in en-GB, so the agent reads a capsule's words, its skill
  included, before `set_text` replaces the whole entry; a child capsule's entries are listed under the child). Screenshots and positions open the app `scripts/cas.py` started beside that store, through
  `app/shots.mjs`, and keep their PNGs and box maps in `temp/agent-shots/`.

The agent's own skill and tools are capsules too (REQ-0007), in `packages/agent/`: the Agent group for the agent called
claude, holding a Skills group with the builder skill (how to build in a world with these tools) and a Tools group with
one script per operation above, each saying what it does and what each input means. A second skill, "Your skills",
tells the agent where its skills are and how to add one: a text entry holds at most 2,000 characters (each packaged skill
stays at 1,900 or under, so edits have room), so more words go in another text capsule in the Skills group, which the
tool joins into its instructions in placement order, after these two and a third, the chat skill (how to answer in the
Agent's chat, REQ-0014). Every world (CAS's, the blank world
and the demo) takes it in as a seed set of its own after its other contents, with the Agent in its app root, drawn
beside every page with its chat (below) and its Skills and Tools groups hidden; a store made before it existed takes it in at its next start, and a store that took it in before a later
addition to it (a new tool, listed in `scripts/dev_store.py` `AGENT_ADDITIONS`) takes that addition in at its next
start, once, as a seed set of its own. It is never refreshed, so what the agent
changes in its own skill and tools is kept and can be undone from History (the Undo on that change's row), and `--export` leaves it out. To see its Skills and
Tools in CAS, open Map, search for Agent and zoom in: their rows are marked Hidden, and Restore draws one in place. A
store that took the Agent in while it was hidden draws it at its next start, once, unless the Agent or those groups were
changed since. The agent tool runs these scripts and offers them as its tools (above).

The Agent also runs inside CAS, with no Claude Code (REQ-0014, core 38): its Chat group holds what was said, a field to
type in (Enter sends), the log of what the agent did and History, and its loop script (hidden) takes a turn each time
the person sends a message or its tools have run. A turn is three steps: `agent_prompt`, which the app answers with the
request body (the agent's skills as its instructions, its tool scripts as its tools, read from the world as it is now,
so a change to its own tools or skills reaches its next turn); a `call_web_with_secret` call to the owner's model proxy
(CLIProxyAPI's Messages API, `POST /v1/messages`, never a provider API key), whose access key is the loop's secret
`cliproxyapi-access-key`, kept in the operating system's key store and typed once in the call dialog like any other
secret; and `agent_reply`, which the app answers with the conversation, chat and log. When the model asks for tools,
the app runs each as the agent tool would, as the Tools group's scripts through the same operations and sight, so each
change is the agent's own in History (`claude (agent)`) and can be undone there, and then raises `agent.continued` for
the next turn. The model, effort (`claude-opus-5-5`, `high`), `max_tokens` and the proxy address are constants in the
loop, which a person changes like any other capsule; the address is `http://127.0.0.1:8317/v1/messages`. The
conversation is kept for the session (a reload starts it again). The model calls ask once: the call dialog's Approve
for this session approves that loop's calls to that address with that secret until the notice it leaves is dismissed
or the page reloads; the local handler records the grant, its revocation and each call made under it, and every other
outside call still asks each time ([capsuleer-schemas README](capsuleer-schemas/README.md#the-agent-harness-req-0014-core-38)).

The agent inside CAS works on a branch of the world of its own (REQ-0015): what it builds from the chat is saved on its
branch, opened at its first change, and the shared world stays as it was. History, which the chat holds, lists each
open branch at its top with what it changes (capsules made, changed and deleted, values and words), and Show draws the
whole app on it as it would look, where the person can also work on it (New branch opens one of their own). Promote
applies it to the shared world, each change a revision in History, still undoable there; Discard drops it. A branch the
shared world has moved under is checked again, and one that changes what the shared world changed since it began can't
be promoted: it says so, naming the capsules ([capsule store README](crates/capsule-store/README.md#branches-of-the-world-req-0015)).

`app/convex/agent-tool.test.ts` and `app/convex/agent-logic.test.ts` run the change and logic tools, as tool scripts in
the runtime, against the real store module on the blank world with `packages/agent/` taken in; `agent-tool.test.ts` also
drives the MCP server's methods (`mcp.ts`): the tool list and instructions from the capsules, the notice when the agent
changes its own tool, what is left out and why, and one call at a time. `app/src/agent-sight.test.ts` runs the sight
operations on a box map saved from the walkthrough and on the CAS image; `app/convex/agent-package.test.ts` loads
`packages/agent/` into each world, and `app/convex/agent-harness.test.ts` runs the in-world agent's turns against a
stand-in model server.

## Checks

With the venv from [Setup](#setup) (`temp/traceability-venv/bin/python` on Linux):

```powershell
temp/traceability-venv/Scripts/python.exe -m unittest discover -s scripts/tests -f
cargo test --offline
cd app; npm test
```

An app test run keeps its temporary files in a `capsuleer-test-run-<pid>-*` folder of its own under the system temp
folder (`app/test-temp-run.mjs`). A test file takes its folders with `tempFolder()` from `app/test-temp.mjs`, which
removes them when the file ends; anything still there when the run ends fails the run. The screen check and the
screenshot tool do the same with `capsuleer-screen-check-run-<pid>-*` and `capsuleer-screenshot-run-<pid>-*`
(`app/temp-runs.mjs`), also when stopped with Ctrl+C. A run killed outright leaves its folder, and the next start of
any of the three removes it.

A platform fix (a schema, catalogue, compiler, renderer, runtime, store or agent tool change on a `fix/` branch)
adds an entry to the failure log, `packages/cas/failures.yaml`; the workflow skill's Failure log section says how,
and the pre-push hook (`.githooks/pre-push`, `scripts/failure_log.py`; Git runs it once
`git config core.hooksPath .githooks` is set) refuses the push without one.

The same hook also runs three checks that no test run covers, each only when the pushed commits change files under the
path it checks, and stops at the first failure (`scripts/push_checks.py`; every child starts hidden): `npx tsc -b` in
`app/` for `app/` (vitest does not type-check), the planning check `scripts/validate_planning.py` for `PRD/`, and
`node --test frame-examples.test.mjs` in `capsuleer-schemas/` for `capsuleer-schemas/` (no vitest project runs it). A
check reads the working tree, so push the checked-out branch; the hook says when it skips another ref.

Before a PR, list the tests that read the files you changed. Each PR otherwise runs only the tests of the files it
touched, and a change to shared data (`app/cas-image.json`, `packages/cas/frame/*.json`, a schema example, the icon
list in `app/src/forms.tsx`) breaks tests that read it without touching them:

```powershell
temp/traceability-venv/Scripts/python.exe -B scripts/tests_reading.py --since origin/main   # every file the branch changes
temp/traceability-venv/Scripts/python.exe -B scripts/tests_reading.py --why app/cas-image.json   # named files, and how each test reads them
```

It prints one test file per line: vitest, node, Rust and Python tests that import, name or glob the file, or a folder
holding it, directly or through the local modules they import. A frame file also lists the tests that read
`app/cas-image.json`, which it is built into. A source file lists direct importers only (`vitest --findRelatedTests`
follows source further). It does not see a path built at run time, so a test that joins pieces to read a file is
missed. Run the tests it lists, fail-fast (`npx vitest run --configLoader runner --bail 1 <file>`, one browser file
at a time), not the whole suite. `scripts/tests/test_tests_reading.py` tests it.

To prove something on screen, take screenshots with `app/shots.mjs` (see [Screenshots](app/README.md#screenshots)),
not a script of your own: it builds and serves the app, or uses a running CAS, and cleans up after itself.

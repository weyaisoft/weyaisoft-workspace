<!-- trace: BRN-0011 BRN-0013 BRN-0027 BRN-0030 REQ-0011 REQ-0025 -->
# What capsule scripting needs: a gap analysis

Written 27 October 2026 (GMT) for owner. It compares what real scripting languages give their users with what
Capsuleer's logic and scripts can express today, and proposes what the schema set should add before CAS is built.
It is research: nothing here is decided until it becomes planning items.

## 1. Summary

**What Capsuleer has.** The capsule schema names 34 ops: the 22 from TradeSniper's engine plus select, fallback,
cache, variable, use, script and the six script steps (trigger, branch, loop, set, return, effect)
(`cap:136-138`). The foundations are sound and rarer than they look:
- exact decimals with declared units, never floats (`vt:5`, `vt:45-49`);
- three-state values, known, unknown or error with a reason, where only a known true passes (`vt:467-519`);
- one writer per variable (`val:515-518`, `val:660`) and per wired input (`val:607`);
- bounded loops (`cap:160`), acyclic flow (`val:656`), no recursion (`val:661-677`), wire loops only through a
  stateful op (`val:610-621`);
- reuse pinned to a revision (`cap:152-154`);
- effects as the only way out, with money needing approval (`cap:164-166`, `val:519`).

**The most important gaps.**
1. **Ops, events and effects have no signatures.** A rule declares its own ports, so their names are guessed and a
   compare's two inputs are never checked against each other. Event names and effect actions are free text.
   `emit` can name an outside action with no approval check (`cap:190`, no rule in `validate.mjs`).
2. **No atomic edit.** A script and its trigger can't be saved one at a time. Change sets (REQ-0025) are drafted
   but have no schema.
3. **No error handling.** Nothing can fail a run, catch a failure, time out, retry or roll back. CAS needs rollback
   for a failed layout switch (REQ-0030).
4. **Run semantics are unwritten.** When wired values are read, what happens when a trigger fires during a run, how
   a script waits, and the step and time budget per run are all unstated. The logic limits in the catalogue
   (`settings.json:1876-1942`) are not enforced by `validate.mjs`.
5. **Little to compute with.** No op reads a record field, works over a list, formats or parses text, or handles
   dates, local time or zones. There is no range or uncertainty value, which Sol hit (one-capsule.md:98).
6. **No state machines, and variables have no lifetime or audience.** CAS's drag, pop-outs, bar states and layout
   switching are state machines. Folds are per person, dock tabs per session, theme cache per device; a variable is
   only local or shared (`cap:149-151`).
7. **No trace, log or tests for logic,** so a failure can't be shown in place (REQ-0036) or turned into a test
   (BRN-0026).

**Recommendation.** Design the rows marked CAS in section 2 as one schema revision before CAS work starts, in this
order: op, event and effect catalogues; change sets; run semantics (snapshot, re-entry, budgets, error codes and
exits, timeouts); data ops and the new value types; variable lifetime; the state machine type; trace, log and
test capsules. Each new op or step brings a valid and a refused example, as BRN-0026 asks. Leave the harness and
later rows as planned items so they are designed when their release is.

Complexity: High · Confidence: 75% that the CAS rows cover CAS without a redesign. What lowers it: question Q2 (where
the renderer stops and capsule logic starts for pointer handling) is open, and none of these semantics has run yet.

**How to read the citations.** `cap` is `capsuleer-schemas/schemas/capsule.schema.json`, `vt` is
`value-types.schema.json`, `val` is `capsuleer-schemas/validate.mjs`, `core` and `settings.json` are in
`capsuleer-schemas/catalogue/`, `ui.md` is `PRD/tradesniper-inventory/ui.md` and `one-capsule.md` is
`PRD/experiments/one-capsule.md`. Numbers are line numbers. External sources are linked; the full list is at the end.

## 2. Needs, how others meet them, and what to add

Priority: **CAS** = needed for CAS's first release (REQ-0022); **Harness** = needed for the agent harness
(REQ-0016 to REQ-0021); **Later** = neither. Risk names the platform guarantee at stake: bounded, deterministic, no
foreign code, permissioned effects.

### Values and types

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| V1 Optional and missing values | A reader must wait until every field has arrived (REQ-0036). | [CEL `has()`][cel]; [JSON Logic `var` with a default, `missing`][jsonlogic]. | Runtime unknown and error (`vt:467-519`); `fallback` (`cap:144`); port `required` (`cap:128`). No op asks whether a value is known. | `is_known` op (any value to bool). `default` on in-ports (F1). An absent optional record field reads as unknown. | CAS | None. |
| V2 Tagged unions (variants) | A drop target is a page, a float, a bar or a host (ui.md:99). An effect returns done or refused with a reason. | [Python `match` class and mapping patterns, §8.6][py-compound]; [Unreal Switch on Enum][ue-flow]; [ASL Choice][asl]. | None. `choice` is bare tokens (`vt:229-251`). | `variant` type: `{kind: variant, cases: {token: ValueType or null}}`, value `{case, value}`. Read with the `match` step (C1) or a `case_of` op. | CAS | None; checked statically. |
| V3 Records: read and build | A placement entry is key, target, display, shown, foldable (ui.md:98); a script must read its target. | [CEL field selection and `has()`][cel]; [ASL `States.JsonMerge`][sfn-intrinsics]. | `object` type exists (`vt:409-440`), but no op reads or builds one. | `get` op (field name as a parameter; output typed from that field); `make` op (record from named inputs); `with` op (copy with one field changed). | CAS | None. |
| V4 Lists and maps as data | Theme rules are an ordered list of up to 64 where the first match wins (ui.md:270). Placement holds up to 256 entries (ui.md:98). | [CEL `all`, `exists`, `map`, `filter`][cel]; [JSON Logic `map`, `filter`, `reduce`][jsonlogic]; [Excel REDUCE][xl-reduce]; [ASL ArrayLength, ArrayContains, ArrayUnique][sfn-intrinsics]. | Lists and maps capped at 1,024 (`vt:372-376`, `vt:402-406`). Only `loop for_each` (`cap:158-160`) and `member` against fixed text (`cap:171`). | Ops: `length`, `at`, `contains`, `slice`, `append`, `concat`, `distinct`, `sort_by` (field, direction, stable), `group_by`, `sum`, `min`, `max`, `count`, `map_get`, `map_put`, `keys`. Higher-order `each`, `keep`, `fold`, `find_first` name a program by pinned `use` (F3). | CAS | Bounded by list size times program size, counted in the step budget (D1). |
| V5 Ranges and intervals | Sol's interfaces couldn't carry a range (one-capsule.md:98). Sizes have a minimum and maximum (ui.md:115). | [PostgreSQL range types: inclusive or exclusive bounds, unbounded ends, empty][pg-range]; [JSON Logic three-argument `<` and `<=`][jsonlogic]. | `range` op tests a value against lo and hi inputs (`cap:170`). No interval value. | `interval` value type (section 3, finding C). Ops: `contains`, `overlaps`, `intersect`, `width`, `clamp_into`; `range` accepts an interval input. | CAS (owner: fix the experiment's lessons before CAS, BRN-0027) | None. |
| V6 Uncertainty | Sol could say "20" but not "about 20, between 18 and 21" (one-capsule.md:98). | [GUM, JCGM 100:2008][gum] (standard uncertainty; content not read, unverified); interval bounds as in [PostgreSQL ranges][pg-range]. | None. | `interval` with an optional `best` value. Arithmetic on intervals uses interval rules with outward rounding. See Q1. | CAS (same reason) | None if bounds only. Statistical spread would add modelling assumptions. |
| V7 Dates, times of day and zones | Alert quiet windows and theme rules by time (ui.md:270-271); UK local time across BST and GMT (memory.yaml:81). | [JS Temporal: Instant, ZonedDateTime, PlainDate, PlainTime, Duration][temporal-js], now a finished proposal expected in ES2027 ([TC39][tc39-finished]); [CEL timestamp and duration][cel]; [ASL Wait Timestamp][asl]. | Timestamp in UTC ms and duration in ms (`vt:299-334`). No date, time of day or zone; no date ops. | Types `date` ("YYYY-MM-DD") and `time_of_day` (ms after midnight). Ops: `local_parts` (timestamp and zone to date, time of day, weekday); `from_local` (with a stated rule for clock-change gaps and repeats); `add` and `diff` for durations; `in_daily_window` (wraps midnight). Zone is a choice from a catalogue list, default Europe/London. | CAS | Deterministic only if the zone rules are data pinned in the app image. |
| V8 Units in arithmetic | Pixels per second for motion; a count per minute for a rate limit. Percent times ms means nothing. | Most surveyed languages have no units. TradeSniper never combined units except through ratio or convert (module-and-records.md:89). | Units carry a dimension and scale (`vt:22-44`); core units are none, count, ratio, percent, ms and px (`core:176`). `math` ports are declared per capsule, so the unit of a product or quotient is undefined. `convert` stays in one dimension (`val:482-487`). | Op signatures (finding B) state it: add, sub, min, max and compare need one unit; mul and div need a `none` or ratio side, or produce a declared derived unit (dimension like `length/time`). | CAS (the rule); Later (derived units, currencies) | None. |
| V9 Number edge cases | Averaging an empty list divides by zero. A 9-place decimal can overflow. | [Python decimal: ROUND_HALF_EVEN default, DivisionByZero signal][py-decimal]; [CEL int, uint, double types][cel]; [ASL MathAdd integer range][sfn-intrinsics]. | Decimal up to 27 integer digits and 9 places (`vt:45-49`); four rounding modes (`cap:193`). Division by zero, overflow and inexact division are not stated. TradeSniper used checked arithmetic (module-and-records.md:90). | State it in the op catalogue: division by zero and overflow give an error value with a code (X2); inexact division rounds half-even to 9 places unless a `round` follows. | CAS | Improves determinism. |
| V10 Text formatting | Labels fill `{x}` placeholders (ui.md:46, 68); "3 of 12 shown"; plurals. | [ICU MessageFormat: named arguments, plural, select][icu-mf]; [ASL `States.Format`][sfn-intrinsics]; [JSON Logic `cat`, `substr`][jsonlogic]. | `text` type only (`vt:201-228`); no text ops. Labels must be text keys (`cap:47-56`). | `format` op: a text key with named placeholders, plural and select forms, and locale number and date formats. Its input ports are the key's placeholders, checked against the text table. A plain `join` for tokens and ids only. | CAS | Output capped by `max_bytes`. Keeps the rule that no display text is literal. |
| V11 Parsing text into values | The agent's model reply must become a typed record. A typed number must become a decimal. | [ASL `States.StringToJson`, `States.StringSplit`][sfn-intrinsics]. | None. | `parse` op: text to a declared value type, checked by the same rules as stored values; failure gives `parse_failed` naming the field. No regular expressions (section 4). | Harness | Input size capped; refuse, never guess. |
| V12 Comparison and maths coverage | "Not equal" needs two capsules today. A drag starts after 5 px of movement (ui.md:230), which needs an absolute difference. | [JSON Logic `!=`, `%`][jsonlogic]; [CEL operators][cel]. | compare has eq, lt, le, gt, ge (`cap:169`); math has add, sub, mul, div, min, max (`cap:172`). | Add `ne`; math `abs`, `neg`, `mod`; `sum` and `avg` as list ops (V4). | CAS | None. |

### Variables and scope

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| S1 Variable lifetime and audience | Folds are kept per person in the database, the dock tab only in memory, the theme cache on the device (ui.md:308-317). ARC-0013 says lasting changes go to the store and the rest stays in the session, but the schema can't say which is which. | [Node-RED context: node, flow, global; memory or file stores][nr-context]; [Scratch: this sprite only, all sprites, cloud][scratch-vars] (community wiki). | `scope` is local or shared (`cap:149-151`). | Add `keep`: `run`, `session`, `device`, `person` or `world`, beside `scope`. Lasting values are written through change sets (E1). | CAS | None. |
| S2 State per capsule instance | Each capsule's fold state, per person (ui.md:136-138); families can have thousands of members. | [Scratch local variables, one copy per clone][scratch-vars]; [Node-RED node context][nr-context]. | A variable holds one value (`cap:149-151`). | `keyed_by`: `capsule`, `person` or both, with `max_entries`. Reads and sets address the key of the trigger's subject. | CAS | Memory bounded by `max_entries`. |
| S3 Constants | A limit set once and read everywhere (BRN-0008). | [Lua `<const>`, §3.3.7][lua]; [Starlark: top-level values frozen after load][starlark]; [Excel LET][xl-let]. | `const` op (`cap:168`). A shared variable that no script sets is constant in effect. | Nothing new. The compiler reports a variable no script sets as a constant. | Later | None. |
| S4 Named values within a run | One computed value used by several steps. | [Excel LET: names scoped to the function, computed once][xl-let]; [Lua locals][lua]. | A rule's output can feed many inputs (fan-out default 32, `settings.json:1927-1942`); local variables. | Nothing new beyond S1: state that a `keep: run` local variable starts fresh each run. | CAS (the definition) | None. |

### Control flow

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| C1 Multi-way branch | A bar shows always, on slide or on hover (ui.md:146); the phone rule is keep, hide, bottom or top (ui.md:111). | [Python `match` with guards, §8.6][py-compound]; [Unreal Switch on Int, String, Enum][ue-flow]; [ASL Choice with Default][asl]. | `branch` on a bool only (`cap:144`, `val:413`). | `match` step on a choice or variant input, one exit per value (`case.<token>`) plus `else`. Exhaustive or has an else. The flow exit enum (`cap:110`) becomes a pattern allowing `case.<token>`. | CAS | None. |
| C2 Loop passes, index, break | Find the first theme rule that matches, then stop. | [Python `break`, `continue`, loop `else`, §8.2-8.3][py-compound]; [Unreal ForLoopWithBreak][ue-flow]; [Lua `break`, §3.3.4][lua]. | `loop` with body and done exits (`val:413`), up to 100,000 passes (`cap:160`). How a pass ends isn't written down; no index, no break. | A pass ends when its body path reaches a step with no exit. `index` output on `for_each`. A `break` step leaves to the loop's done exit; reaching the end is continue. | CAS (pass end, index); Harness (break) | None; still bounded. |
| C3 Early end with a result | Stop when a guard fails. | [Python `return`][py-compound]; [ASL Succeed and Fail states][asl]. | `return` step (`cap:144`, `val:526-533`). | Keep. Add `fail` (X1). | CAS | None. |

### Functions

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| F1 Parameters with defaults | One "allowed drop" check, used with and without a move list. | [Excel LAMBDA, up to 253 parameters][xl-lambda]; [JSON Logic `var` default][jsonlogic]. | Interface ports with `required` (`cap:128`); no default. | `default` on an in-port, checked against its type. An unwired optional port with no default is unknown. | Harness | None. |
| F2 Recursion and call depth | Components use components. | [Starlark: a function calling itself is a dynamic error][starlark]; [Dhall: no recursion][dhall]; [Excel LAMBDA: #NUM! on too many recursive calls][xl-lambda]. | Use cycles refused (`val:661-677`). `logic.max_depth` (default 4, up to 16), `max_nodes` and the fan limits exist (`settings.json:1876-1942`), but the catalogue doesn't say what depth counts and `validate.mjs` enforces none of them. | Define `max_depth` as the depth of nested `use`. Enforce it, `max_nodes` and the fan limits in the compiler. | CAS | Closes bounds that exist only on paper. |
| F3 Higher-order use | "Keep the rules whose page matches" needs a test per item. | [CEL `map` and `filter` macros][cel]; [Excel REDUCE with LAMBDA][xl-reduce]; [JSON Logic `map`, `filter`, `reduce`][jsonlogic]. | None. | Collection ops name a component by pinned `use`. Functions are never runtime values. | CAS | None; static, so the compiler can bound cost. |

### Errors

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| X1 Fail with a reason | A layout switch that can't apply must stop and say why (REQ-0030). | [Lua `error` with any value, §2.3][lua]; [Starlark `fail`][starlark] (its definition not read); [ASL Fail state][asl]. | Error values exist at runtime (`vt:501-517`); no step raises one. | `fail` step with an error code and a text key. The run ends with its outputs in the error state. | CAS | None. |
| X2 Error codes | Logic must tell "timed out" from "refused". | [ASL error names: States.ALL, States.Timeout, States.TaskFailed][sfn-errors]; [Python `except` by class][py-compound]. | An error carries free text, up to 200 characters (`vt:509-515`). | Add `code`: a token from a catalogue list (unknown_input, div_by_zero, overflow, timeout, refused, cancelled, budget_exceeded, not_approved, parse_failed); packages add namespaced codes. The reason stays for people. | CAS | None. |
| X3 Catching errors | If the switch fails, take the rollback path. | [ASL Catch: ErrorEquals and Next][sfn-errors]; [Node-RED Catch node and `msg.error`][nr-errors]; [Python `try`/`except`, §8.4][py-compound]. | Effect and use steps have only a `next` exit (`val:413`). | An `error` exit on effect, call, wait and parse steps, with an optional `codes` list. The code and reason appear on the step's outputs. An unhandled error fails the run. | CAS | None. |
| X4 Finally, rollback and compensation | "A failed layout switch restores the previous layout" (REQ-0030 acceptance). | [Python `finally` and `with`, §8.4-8.5][py-compound]; [SCXML `onexit`][scxml]; [ASL Catch to a clean-up state][sfn-errors]. | None. | A run's lasting writes commit as one change set when it ends, so a failed run writes nothing to the world. An outside effect may declare an `undo` effect in the effect catalogue (J1); undos run in reverse order on failure or cancellation. | CAS | Undo is itself an effect, so it stays bounded and permissioned. |
| X5 Retry with backoff | The agent's model call fails briefly; a data connection reconnects after 2 s (ui.md:251). | [ASL Retry: MaxAttempts, IntervalSeconds, BackoffRate, MaxDelaySeconds, JitterStrategy][sfn-errors]; [Temporal retry policy; activities retry by default][tmp-retry]. | None. | `retry` on an effect step: codes, `max_attempts` (capped), `interval_ms`, `backoff`, `max_delay_ms`. Only on effects declared idempotent (J3). No jitter. | Harness | Bounded by attempts and delays inside the run's time budget (D2). |
| X6 Timeouts | A layout switch that hangs; a model call that never answers. | [ASL TimeoutSeconds and HeartbeatSeconds][asl]; [Python `asyncio.timeout`][py-asyncio]; [`AbortSignal.timeout()`][abort]. | None. | `timeout_ms` on effect, call and wait steps, giving code `timeout`. Every step that can wait must have one. | CAS | Guarantees runs end. |

### Events and time

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| T1 Trigger kinds | ARC-0013 says clicks, keys, drops and value changes reach scripts as triggers (architecture.yaml:355). CAS also needs shown and hidden, and the narrow-width switch. | [SCXML events][scxml]; [Node-RED Inject: intervals and cron-style schedules][nr-nodes]; [XState delayed transitions][xs-after]. | `on` is call, event, button or clock (`cap:155-157`). | Add `action` (a keymap or menu action), `drop`, `change` (a variable, setting or table field), `lifecycle` and `schedule` (T6), each with a payload declared in the catalogue (T2). | CAS | A script that sets what triggers it can loop. Refuse that, directly or through other scripts. |
| T2 Declared events and payloads | Qwen guessed port names 33 times (one-capsule.md:54); event names would go the same way. | [SCXML events, `done.state`, `error.execution`][scxml]; [Node-RED `msg` properties][nr-errors]. | A trigger's `ref` is free text, checked only for buttons (`val:510-514`). `emit` names a token, unchecked (`cap:190`). | Events declared in the catalogue or as `event` capsules: name, payload ports, who may raise them. Triggers, `emit` and `wait` must name a declared event and match its payload. | CAS | None. |
| T3 Wait inside a script | Hide a toast after 6 s (ui.md:313); wait for owner's approval. | [ASL Wait: Seconds or Timestamp][asl]; [Temporal durable timers][tmp-wf]; [Unreal Delay][ue-delay]; [Scratch broadcast and wait][scratch-bw] (community wiki). | No script step waits. `timer` exists in programs (`cap:176`). | `wait` step: for a duration, until a time, or for a declared event with a filter. Exits next and timeout (X6). A wait that must outlive the session needs `keep: person` or `world` and is durable. | CAS (short waits); Harness (durable) | Required timeout keeps it bounded. |
| T4 Debounce and throttle | Lint delay (ui.md:157); the live size tag while resizing; typing in a filter. | [Unreal Retriggerable Delay resets its countdown][ue-retrig], where [Delay ignores re-calls][ue-delay]; [Node-RED Delay node rate limiting][nr-rate]. | `count_in_window` (`cap:175`), `timer` (`cap:176`), `cache` (`cap:146-148`). | Trigger options: `debounce_ms` (fire once after quiet) and `throttle_ms` (at most once per period, leading or trailing). | CAS | None. |
| T5 A trigger during a run | A double-click on a layout switch; a clock tick while the last run still waits. | [Temporal: one open run per workflow id; conflict policy Fail, Use Existing or Terminate Existing][tmp-id]; [Unreal Delay against Retriggerable Delay][ue-delay]. | Not specified. | Script setting `on_retrigger`: `queue` (default, bounded), `drop`, `restart` (cancels the running run, with X4 rollback) or `parallel` (at most n, only for scripts that set no variables). | CAS | None; queue bounded. |
| T6 Schedules and minimum periods | Theme rules by time of day (ui.md:270). A clock every 1 ms would starve the shell. | [Node-RED Inject cron-style schedules][nr-nodes]; [ASL Wait Timestamp][asl]. | Clock trigger `every_ms` from 1 (`cap:157`); `timer` from 1 ms (`cap:176`); `count_in_window` from 1 ms (`cap:175`). | System setting `logic.min_period_ms` as a floor for all three. A structured `schedule` trigger (local time, weekdays, zone), never a cron string. | CAS (floor); Harness (schedule) | Closes a starvation hole. |
| T7 Cancelling timers | A pop-out's auto-close timer must stop when it closes. | [XState: delayed transitions cancelled when the state exits][xs-after]; [SCXML `cancel`][scxml] (detail not read); [AbortController][abort]. | `timer` has no listed ports (`cap:176`), so no stop or reset. | List timer ports (start, stop, reset, due) in the op catalogue. Timers belonging to a state stop when it exits (H1). | CAS | None. |

### Concurrency

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| P1 Parallel branches and join | The agent runs two tool calls at once and goes on when both finish. | [ASL Parallel; Map MaxConcurrency][asl]; [`Promise.all`, `allSettled`][js-promise]; [Python `asyncio.TaskGroup`][py-asyncio]. | None. | `parallel` step with up to 8 branch exits and a `done` exit once all end. A failing branch cancels the rest, as TaskGroup does. Branches may not set the same variable. | Harness | Order of interleaving: branches read the run's snapshot and their writes can't overlap, so the result doesn't depend on order. |
| P2 Race | Approval or timeout, whichever comes first. | [`Promise.race`, `Promise.any`][js-promise]; [`AbortSignal.any`][abort]. | None. | `parallel` mode `first`: the first branch to finish wins, the rest are cancelled. | Harness | The winner depends on timing; it is recorded in the trace, so replay is exact. |
| P3 Cancellation | Escape cancels a drag (ui.md:231); owner stops an agent. | [AbortController and AbortSignal][abort]; [asyncio `Task.cancel`, TaskGroup][py-asyncio]; [XState: invoked actors stop when the state exits][xs-invoke]. | None. | A run is cancelled by its owner, by `restart` (T5), by a failing parallel sibling or by its state exiting. Children cancel first, undos run (X4), and it ends with code `cancelled`. | CAS | None. |
| P4 Writes from overlapping runs | Two queued runs of one script both change a person's layout. | [Starlark: frozen values shared without locks][starlark]; [Temporal: one open run per id][tmp-id]; the Fork has one writer per database (decisions.yaml:149). | One script writes a variable (`val:515-518`, `val:660`). What two runs of that script see is unstated. | Each run reads a snapshot taken at its start plus its own writes and commits lasting writes as one change set at the end. Runs of a script that writes are serialised (T5 `queue`). | CAS | None; no locks needed. |

### State machines

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| H1 State machine capsule | Drag (idle, pressed, dragging, over a target, dropped, cancelled), bar open and closed, pop-outs, layout switch progress and rollback (ui.md:315), the voice state machine (ui.md:272). | [SCXML: state, parallel, transition with event and cond, history, final][scxml]; [XState history][xs-history], [delayed][xs-after] and [eventless][xs-always] transitions; [ASL states][asl]. | `latch` (`cap:143`) and `cycle` (`cap:177-189`) only. | `machine` type hosting `state` capsules (nested to a capped depth, with parallel regions, shallow and deep history, final states). `transitions` like `flow`: from, event, guard (a program's verdict), to, and a script to run by `use`. Entry and exit scripts. `after` transitions cancelled on exit. The current state is a choice output others can wire. | CAS | Eventless transitions can loop, as XState warns. Cap the steps per event and refuse a cycle of unguarded eventless transitions. |
| H2 Guards and priority | Two transitions match one drop. | [SCXML microsteps and macrosteps, §3.13][scxml]; [Python `match`: first matching case][py-compound]. | None. | Transitions are tried in listed order; the first enabled one wins. Guards are programs, so they have no effects. | CAS | Order keeps it deterministic. |

### Modules and reuse

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| M1 Interfaces and compatible upgrades | Fixing a component once should reach its users (BRN-0010) without breaking them. | [Temporal patching and worker versioning][tmp-ver]; [Starlark `load`][starlark]; [Node-RED subflows with per-instance properties][nr-subflows]. | `use` pins an exact revision (`cap:152-154`, `val:520-525`). | A rule for a compatible revision: keeps every port and type, adds only in-ports with defaults. The compiler lists users that can move up. Optional `interface` capsules (ports only) that a component declares it meets. | Harness | None. |
| M2 Content pinning | A pin must mean the same content everywhere, including from packages. | [Dhall semantic sha256 integrity checks][dhall]. | Pinned by revision number (`cap:19`, `cap:152-154`). | The compiled image records each pinned component's content hash and refuses a mismatch. | Harness | None. |

### Side effects and permissions

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| J1 Effect catalogue | Effect names would be guessed like port names. ARC-0013 calls the handlers "the engine's fixed, permissioned list", but no schema lists them. | [ASL Task resources and named errors][sfn-errors]; [Node-RED core nodes][nr-nodes]. | `action` is any token (`cap:164-166`); the only check is that money needs approval (`val:519`). | Per action: in-ports, out-ports (its result), error codes, `idempotent`, `undo` action, `moves_money`, `needs_approval` (forced for money), who may run it, rate limit. Effect steps are checked against it. | CAS | Closes unchecked effects. |
| J2 `emit` in programs | `emit` takes an action but has no approval fields (`cap:190`), and `validate.mjs` has no rule for it, so a program could act outside without the effect checks. | [SCXML `send`][scxml]. | As described. | `emit` raises only a declared in-app event (T2). Anything outside goes through an effect step. | CAS | Closes a permission bypass. |
| J3 Idempotency | A retried "accept change" must not apply twice; later, an order must never be placed twice. | [Stripe idempotency keys][stripe-idem]; [Temporal: one open run per id][tmp-id]. | None. | An effect is declared idempotent in J1, or the engine supplies a key made from the run id and step id. Retry (X5) only on idempotent effects. | Harness (CAS for store writes) | None. |
| J4 Approval | owner reviews each change before it joins his world (REQ-0016); "don't ask again" confirmations (ui.md:150). | [ASL `.waitForTaskToken` pattern][sfn-test] (name only; not read further). | `needs_approval` flag (`cap:166`). | Approval is a wait with exits approved, refused and timeout. Who may approve comes from access settings. A timeout fails closed. See Q3. | Harness | Money approvals fail closed. |
| J5 Effect volume | An effect inside a 100,000-pass loop (`cap:160`). | [ASL Map MaxConcurrency][asl]; [Step Functions: 25,000 events per standard execution][sfn-quotas]. | No limit. | System setting `logic.max_effects_per_run`; per-action rate limits (J1). Money effects refused inside loops and parallel branches unless approved as a batch (Q4). | CAS | Closes a hole. |

### Determinism and bounds

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| D1 Step budget per run | Nested loops multiply: two loops of 100,000 passes allow 10 billion. | [CEL: cost model, time and space bounded by program size times input size][cel]; [Lua count hook, §6.10][lua]; [Step Functions history limit][sfn-quotas]. | A cap per loop (`cap:160`). The node and depth limits aren't enforced (F2). | `logic.max_steps_per_run`. The compiler computes a worst case (steps times enclosing loop bounds times collection sizes) and refuses a script over it. The runtime meters too and fails with `budget_exceeded`. | CAS | Core to "bounded". |
| D2 Time budget | The shell stays responsive (REQ-0036). | [Step Functions maximum execution time: 1 year standard, 5 minutes express][sfn-quotas]; [`asyncio.timeout`][py-asyncio]. | None. | `logic.max_busy_ms_per_event` (compute without waiting) and `logic.max_run_ms` (including waits). | CAS | Time isn't deterministic. Overrunning is reported as an error and never changes a result silently. |
| D3 Memory and value size | A list of lists of 1,024 holds a million items. | [Step Functions: 256 KiB per state's input or output][sfn-quotas]; [CEL size model][cel]. | Caps per type (`vt:214-218`, `vt:372-376`, `vt:402-406`). | `logic.max_value_bytes` (canonical JSON size) and a per-run total; a cap on value-type nesting depth. | CAS | Core to "bounded". |
| D4 When values are read | A step reading a live table field mid-run could see two different values. | [SCXML: no events processed while executable content runs][scxml]; [Temporal: same history, same decisions][tmp-wf]. | REQ-0011 says a script's values come from wired rules, cells and variables; when they are read is unstated. | A run takes a snapshot of its inputs when it starts. A step's wired values are computed when it runs, from that snapshot plus the run's own sets. Programs have no effects. | CAS | Core to "deterministic". |
| D5 Clock and randomness | `now` makes a run hard to reproduce. | [Temporal: avoid `Date.now` and random numbers in workflow code][tmp-wf]; [ASL `States.MathRandom` with a seed][sfn-intrinsics]; [Starlark: deterministic and hermetic][starlark]. | `clock` op with no parameters (`cap:143`) and no stated output. No randomness. | `now` reads the run's clock and each reading is recorded in the trace. A seeded `random` (seed from the run id, recorded) can follow. | CAS (clock); Later (random) | Replay stays exact. |

### Debugging and observability

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| O1 Run trace | Show a failure's reason in place (REQ-0036); the agent's record of attempts (REQ-0017). | [Temporal event history and replay][tmp-wf]; [Step Functions execution history][sfn-quotas]; [Node-RED Debug node][nr-nodes]. | None. | Every run writes a trace: run id, pinned revisions, trigger payload, each step's inputs, outputs, exit and time, clock readings, effect results and errors. Retention is a setting. | CAS | Traces follow the access rules of what they record and never hold secrets. |
| O2 Log step | Note a decision for later reading. | [JSON Logic `log`][jsonlogic]; [Node-RED Debug node][nr-nodes]. | None. | `log` step: a text key and values, written to the trace only. | CAS | None. |
| O3 Test fixtures | Every failure leaves a test (BRN-0026). | [Step Functions TestState: one state tested with mocked integrations, retries and catches][sfn-test]. | Valid and refused examples check structure and meaning only (`val:767-786`). | `test` capsule type: trigger payload, starting variables, clock and mocked effect results, against expected exits, outputs, effects and errors. The compiler runs them on every build. | CAS | Tests never run real effects. |
| O4 Step-through and replay | owner watches the agent build (REQ-0016). | [Lua debug hooks][lua]; [TestState inspection levels][sfn-test]; [Temporal replay][tmp-wf]. | None. | Replay a trace in a sandbox with effects mocked; pause at a step. | Later | None. |

### The edit-time model

| Need | Why it matters | How others do it | Capsuleer today | Proposed design | Priority | Risk |
|---|---|---|---|---|---|---|
| E1 Atomic change sets | A script and its trigger can't be saved one at a time (one-capsule.md:57). | Step Functions takes a whole definition at once and checks it first (its ValidateStateMachineDefinition and UpdateStateMachine actions, [quotas][sfn-quotas]); [Temporal keeps running workflows on their code through patching][tmp-ver]. | REQ-0025 is a draft with no schema. `validate.mjs` already checks several files as one world (`val:760-762`), and a package document holds capsules and text together (`val:156-164`). | `capsuleer/change-set@1` (section 3, finding A). | CAS | None. |
| E2 Dry run | Sol read capsules back 2,133 times to confirm saves (one-capsule.md:87). | TestState and ValidateStateMachineDefinition, as above. | None. | `check_only: true` on a change set returns every refusal and saves nothing. | CAS | None. |
| E3 Deleting what others use | Deleting a variable a script sets. | None of the surveyed languages has a whole-world store, so none answers this. | Dangling references are refused on the next check. | A delete is refused unless every user is also changed or deleted in the same change set; the refusal names the users. | CAS | None. |
| E4 Changing a running script or machine | A machine waits in a state that a new revision renames. | [Temporal patching][tmp-ver]. | A running program pins its revisions (`cap:19`). | A run finishes on its pinned revision. A durable machine moves to a new revision only through a declared state mapping. | Harness | None. |
| E5 A text view of scripts | BRN-0011 says a text view can show and edit a script as text. | (No survey row; Lua, Python and JavaScript are text-first.) | None. | Defer. A text view must round-trip to capsules exactly and never become a second language. | Later | No foreign code, if it stays a view. |

## 3. The experiment's constraint findings, with a fix for each

**A. A script and its trigger can't be saved one at a time.** The schema needs a script to have a trigger
(`val:644`) and a step to live in a script (`val:495`), while the kit's tools saved one capsule per call. The
validator itself can check several documents as one world (`val:760-762`). What is missing is a document that
carries several changes as one unit. Fix: a `capsuleer/change-set@1` schema.

```json
{
  "schema": "capsuleer/change-set@1",
  "id": "cs.kiln.start-script",
  "made_by": { "kind": "agent", "id": "qwen" },
  "intent": "Add the start script and its trigger.",
  "base_world_revision": 412,
  "check_only": false,
  "put": [ { "capsule": { "...": "a whole capsule document" }, "replaces_revision": null } ],
  "delete": [ { "id": "kiln.old", "revision": 3 } ],
  "text": { "en-GB": { "capsule.kiln.start.title": "Start" } }
}
```

Rules:
- the world plus the whole set is checked as one, and saved all or nothing;
- `replaces_revision` must equal the stored revision, so a stale edit is refused rather than lost;
- a refusal lists every failing item with its path and saves nothing;
- `check_only` returns the same refusals without saving (E2);
- deletions follow E3.

Text in the same set also fixes "a title saved before its text" (one-capsule.md:61). Capsules that don't exist yet
can be homes and wire targets inside the same set, which fixes the 12 refusals at one-capsule.md:59.

**B. Port names aren't listed anywhere.** A rule declares its own ports (for example the compare in
`examples/valid/rule-gate.json` declares `a`, `b` and `out`). The validator gives op ports only to variable, use,
set, branch and repeat_until (`val:391-400`). It checks a shared type only for select, fallback and cache
(`val:497-504`), so a compare of a percent against a duration passes. TradeSniper had fixed ports per op
(module-and-records.md:93); Capsuleer lost them. Fix: an `ops` section in `core.json`, one entry per op name:

```json
{ "op": "compare",
  "params": { "cmp": ["eq", "ne", "lt", "le", "gt", "ge"] },
  "type_vars": { "T": { "orderable_when": ["lt", "le", "gt", "ge"] } },
  "ports": [
    { "name": "a",   "direction": "in",  "type": "T", "required": true },
    { "name": "b",   "direction": "in",  "type": "T", "required": true },
    { "name": "out", "direction": "out", "type": { "kind": "bool" } } ],
  "stateful": false }
```

Rules:
- a rule's ports are exactly its op's ports, with each type variable bound once per capsule;
- a port name not listed is refused, with the nearest names suggested (REQ-0026);
- `many` inputs (all, any) are marked on the op;
- the same table gives the units rule (V8), the edge cases (V9), the exits of each step and the timer's ports (T7);
- event payloads (T2) and effect actions (J1) use the same shape, so nothing an agent wires is guessed.

**C. A port carries one value, never a range or an uncertainty.** Fix: one new value type, `interval`, covering both.

```json
"IntervalType": {
  "type": "object", "additionalProperties": false, "required": ["kind", "of"],
  "properties": {
    "kind": { "const": "interval" },
    "of": { "oneOf": [ { "$ref": "#/$defs/IntType" }, { "$ref": "#/$defs/DecimalType" },
                       { "$ref": "#/$defs/DurationType" }, { "$ref": "#/$defs/TimestampType" } ] },
    "with_best": { "type": "boolean" }
  }
}
```

A value is `{"lo": "18.5", "hi": "21", "lo_inclusive": true, "hi_inclusive": true, "best": "20"}`. Either bound may
be left out for an open end. The checks are: lo is at most hi, `best` lies inside when `with_best` is set, every part
fits `of`, and units follow `of`. The ops are in V5 and V6. Sol's note says "only single whole numbers"
(one-capsule.md:98), but `decimal` already exists (`vt:178-200`); the gap is the range, not the number kind.

**D. Value types were compared by key order.** `same` is `JSON.stringify(a) === JSON.stringify(b)` (`val:54`). It
compares value types at `val:473`, `val:502`, `val:508`, `val:531` and `val:604`, so `{"kind":"decimal","unit":"percent"}`
and `{"unit":"percent","kind":"decimal"}` were refused as different (20 refusals, one-capsule.md:56). The same
function checks `const` and `enum` (`val:63-64`). The same way of comparing appears in `uniqueItems` (`val:78`) and
list `unique` (`val:242`), so two equal records with fields in different orders count as different items. IMP-0007
already plans the fix. Fix:
- compare canonical forms, with object keys sorted at every level and arrays kept in order;
- write the rule into `value-types.schema.json`: two value types are equal when they have the same fields and
  values, in any order, after dropping fields that equal their default (an absent `unique` equals
  `"unique": false`);
- give each case a regression example, a valid one with reordered keys and a refused one that really differs.

## 4. What not to add, and why

- **`eval` or loading code from text.** Lua's `load` runs a chunk given as a string ([§6.1][lua]). Anything like it
  brings foreign code in by the back door. A text view (E5) stays a view of capsules.
- **Unbounded loops, `goto` and flow cycles.** Unreal's WhileLoop has no built-in limit and only a warning about
  freezing the game ([flow control][ue-flow]). Every Capsuleer loop keeps `max_iterations`, and flow stays acyclic.
- **Recursion.** Starlark makes a function calling itself an error ([spec][starlark]); Dhall has none ([safety
  guarantees][dhall]); Excel fails with #NUM! after too many calls ([LAMBDA][xl-lambda]). Keep refusing use cycles.
- **Closures and functions as runtime values.** Higher-order ops name a component statically (F3), so the compiler can
  bound their cost.
- **Threads, locks, shared memory and user-visible coroutines.** One writer, snapshots and serialised runs (P4)
  replace locks. Waits (T3) and state machines (H1) cover what coroutines are used for.
- **Exceptions that unwind invisibly.** Errors are values with codes and explicit exits (X2, X3), visible in the flow
  and the trace.
- **Regular expressions.** Backtracking engines can take exponential time on hostile input. Offer plain text ops. If
  a pattern matcher is ever needed, it must be linear-time and size-capped.
- **Floats and loose equality.** Decimals only (`vt:5`). No implicit conversion between types or units; JSON Logic
  keeps both `==` and `===` ([operations][jsonlogic]), a split Capsuleer shouldn't copy.
- **Mini-languages inside strings.** Cron strings, JSONPath, JSONata, Mustache templates and ASL's intrinsic
  functions written in strings ([intrinsics][sfn-intrinsics]) are each a second language the validator can't see
  into. Use structured fields, ops and text keys.
- **Reading the wall clock, the network or files from logic.** Time comes from the run's recorded clock (D5).
  Everything outside goes through declared effects (J1).
- **Logic spawned at runtime.** A script doesn't create logic capsules on the fly. New capsules arrive through
  change sets, as the agent's tools do (REQ-0018), so the compiler sees them first.
- **User-written effect handlers.** Handlers stay the engine's fixed list (ARC-0013). Packages add actions only as
  catalogue entries that map to those handlers.
- **Unseeded randomness.** If randomness comes, it is seeded and recorded (D5).

## 5. Open questions for owner

**Q1. What does "uncertain" mean for a value?** Bounds (it lies between 18 and 21, best guess 20), or a statistical
spread (20 with a standard uncertainty of 0.8, as in the GUM)? *Recommendation:* bounds now, through the `interval`
type. It is exact with decimals, needs no assumption about independence, and covers Sol's case. A statistical form
can be added beside it when a real need (such as trading) appears.

**Q2. Where does the renderer stop and capsule logic start for pointer handling?** REQ-0023 says no product code
holds behaviour outside capsules. Tracking a pointer every frame (the 5 px drag start, the 550 ms long press,
resize handles; ui.md:230-234) as capsule scripts would be slow and hard to bound. *Recommendation:* the renderer
provides fixed gestures (press, drag, long press, resize) configured only by settings, and reports them as declared
events (T2). Every decision (may this drop happen, what moves, what is saved) is capsule logic. The gesture list is
closed and in the catalogue, so it counts as engine vocabulary like the ops, not as hidden behaviour.

**Q3. Who may approve an effect that needs approval, and does a request expire?** *Recommendation:* only you approve
anything that moves money; other approvals follow `access.edit_shared`. A request expires after a set time and then
fails closed, so the run takes its refused path.

**Q4. May a money-moving effect run inside a loop or a parallel branch?** *Recommendation:* no, unless the whole
batch is approved at once. One approval covers one stated list of actions, never "whatever the loop produces".

## Method and limits

- Capsuleer sources read in full: `capsule.schema.json`, `value-types.schema.json`, `validate.mjs`, the logic
  examples, `core.json`'s types and units, the logic settings, BRN-0008 to BRN-0011, BRN-0020, BRN-0025 to
  BRN-0027, REQ-0008 to REQ-0011, REQ-0015, REQ-0025, REQ-0026, ARC-0013, `one-capsule.md` and `ui.md`.
- External claims were checked against the linked pages on 27 October 2026. Not confirmed, so not relied on:
  - Scratch restarting a script when its broadcast arrives mid-run;
  - Node-RED's Delay node dropping messages, and its deploy modes;
  - Starlark's `fail` behaviour beyond its existence;
  - the SCXML `cancel` details;
  - the GUM's text (only its identity and BIPM listing);
  - Excel `ISOMITTED`;
  - optional types in CEL (not in the language definition).
- Temporal (JavaScript) reaching Stage 4 rests on the TC39 finished-proposals list (expected in ES2027) and
  [Igalia's report][igalia].
- The Scratch Wiki is community-written, not an official Scratch document.
- Nothing here has been run. The priorities are a judgement from REQ-0022 to REQ-0036 and `ui.md`, not a measured
  CAS build.

## Sources

[lua]: https://www.lua.org/manual/5.4/manual.html
[js-promise]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise
[abort]: https://dom.spec.whatwg.org/#interface-abortcontroller
[temporal-js]: https://tc39.es/proposal-temporal/docs/
[tc39-finished]: https://github.com/tc39/proposals/blob/main/finished-proposals.md
[igalia]: https://www.igalia.com/2026/03/13/Temporal-Reaches-Stage-4.html
[py-compound]: https://docs.python.org/3/reference/compound_stmts.html
[py-asyncio]: https://docs.python.org/3/library/asyncio-task.html
[py-decimal]: https://docs.python.org/3/library/decimal.html
[starlark]: https://github.com/bazelbuild/starlark/blob/master/spec.md
[cel]: https://github.com/google/cel-spec/blob/master/doc/langdef.md
[jsonlogic]: https://jsonlogic.com/operations.html
[ue-flow]: https://dev.epicgames.com/documentation/en-us/unreal-engine/flow-control-in-unreal-engine
[ue-delay]: https://dev.epicgames.com/documentation/en-us/unreal-engine/BlueprintAPI/Utilities/FlowControl/Delay
[ue-retrig]: https://dev.epicgames.com/documentation/unreal-engine/BlueprintAPI/Utilities/FlowControl/RetriggerableDelay
[scratch-vars]: https://en.scratch-wiki.info/wiki/Variable
[scratch-bw]: https://en.scratch-wiki.info/wiki/Broadcast_()_and_Wait_(block)
[nr-errors]: https://nodered.org/docs/user-guide/handling-errors
[nr-context]: https://nodered.org/docs/user-guide/context
[nr-nodes]: https://nodered.org/docs/user-guide/nodes
[nr-rate]: https://cookbook.nodered.org/basic/rate-limit-messages
[nr-subflows]: https://nodered.org/docs/user-guide/editor/workspace/subflows
[scxml]: https://www.w3.org/TR/scxml/
[xs-after]: https://stately.ai/docs/delayed-transitions
[xs-always]: https://stately.ai/docs/eventless-transitions
[xs-history]: https://stately.ai/docs/history-states
[xs-invoke]: https://stately.ai/docs/invoke
[asl]: https://states-language.net/spec.html
[sfn-errors]: https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html
[sfn-quotas]: https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html
[sfn-intrinsics]: https://docs.aws.amazon.com/step-functions/latest/dg/intrinsic-functions.html
[sfn-test]: https://docs.aws.amazon.com/step-functions/latest/dg/test-state-isolation.html
[tmp-wf]: https://docs.temporal.io/workflows
[tmp-retry]: https://docs.temporal.io/encyclopedia/retry-policies
[tmp-id]: https://docs.temporal.io/workflow-execution/workflowid-runid
[tmp-ver]: https://docs.temporal.io/develop/typescript/versioning
[xl-lambda]: https://support.microsoft.com/en-us/office/lambda-function-bd212d27-1cd1-4321-a34a-ccbf254b8b67
[xl-let]: https://support.microsoft.com/en-us/office/let-function-34842dd8-b92b-4d3f-b325-b8b8f9908999
[xl-reduce]: https://support.microsoft.com/en-us/office/reduce-function-42e39910-b345-45f3-84b8-0642b568b7cb
[pg-range]: https://www.postgresql.org/docs/current/rangetypes.html
[dhall]: https://docs.dhall-lang.org/discussions/Safety-guarantees.html
[icu-mf]: https://unicode-org.github.io/icu/userguide/format_parse/messages/
[stripe-idem]: https://docs.stripe.com/api/idempotent_requests
[gum]: https://www.bipm.org/en/doi/10.59161/jcgm100-2008e

- Lua 5.4 reference manual: <https://www.lua.org/manual/5.4/manual.html>
- MDN, Promise: <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise>
- WHATWG DOM, AbortController: <https://dom.spec.whatwg.org/#interface-abortcontroller>
- Temporal documentation: <https://tc39.es/proposal-temporal/docs/>; TC39 finished proposals:
  <https://github.com/tc39/proposals/blob/main/finished-proposals.md>; Igalia:
  <https://www.igalia.com/2026/03/13/Temporal-Reaches-Stage-4.html>
- Python: <https://docs.python.org/3/reference/compound_stmts.html>,
  <https://docs.python.org/3/library/asyncio-task.html>, <https://docs.python.org/3/library/decimal.html>
- Starlark specification: <https://github.com/bazelbuild/starlark/blob/master/spec.md>
- CEL language definition: <https://github.com/google/cel-spec/blob/master/doc/langdef.md>
- JSON Logic operations: <https://jsonlogic.com/operations.html>
- Unreal Engine: <https://dev.epicgames.com/documentation/en-us/unreal-engine/flow-control-in-unreal-engine>,
  Delay and Retriggerable Delay pages as linked above
- Scratch Wiki (community): <https://en.scratch-wiki.info/wiki/Variable>,
  <https://en.scratch-wiki.info/wiki/Broadcast_()_and_Wait_(block)>
- Node-RED: <https://nodered.org/docs/user-guide/handling-errors>, <https://nodered.org/docs/user-guide/context>,
  <https://nodered.org/docs/user-guide/nodes>, <https://cookbook.nodered.org/basic/rate-limit-messages>,
  <https://nodered.org/docs/user-guide/editor/workspace/subflows>
- SCXML (W3C Recommendation, 1 September 2015): <https://www.w3.org/TR/scxml/>
- XState: <https://stately.ai/docs/delayed-transitions>, <https://stately.ai/docs/eventless-transitions>,
  <https://stately.ai/docs/history-states>, <https://stately.ai/docs/invoke>
- Amazon States Language: <https://states-language.net/spec.html>; AWS Step Functions:
  <https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html>,
  <https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html>,
  <https://docs.aws.amazon.com/step-functions/latest/dg/intrinsic-functions.html>,
  <https://docs.aws.amazon.com/step-functions/latest/dg/test-state-isolation.html>
- Temporal: <https://docs.temporal.io/workflows>, <https://docs.temporal.io/encyclopedia/retry-policies>,
  <https://docs.temporal.io/workflow-execution/workflowid-runid>, <https://docs.temporal.io/develop/typescript/versioning>
- Excel: LAMBDA, LET and REDUCE pages as linked above
- PostgreSQL range types: <https://www.postgresql.org/docs/current/rangetypes.html>
- Dhall safety guarantees: <https://docs.dhall-lang.org/discussions/Safety-guarantees.html>
- ICU MessageFormat: <https://unicode-org.github.io/icu/userguide/format_parse/messages/>
- Stripe idempotent requests: <https://docs.stripe.com/api/idempotent_requests>
- GUM, JCGM 100:2008 (BIPM): <https://www.bipm.org/en/doi/10.59161/jcgm100-2008e>

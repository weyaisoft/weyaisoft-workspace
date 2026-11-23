# Budget measurements: the run budgets and sizes (for REQ-0010, point 6 step 6)

What a run's steps, runs, waits, program size and data sizes cost, in the browser's runtime and natively, so the
ranges of 18 platform limits can be set from measurement (REQ-0010 points 5a and 5b; ARC-0007 point 3). Today each is
marked unproven: its range is the number the catalogue shipped with, with no recorded reason
(`evidence/BRN-0161/limits-survey.md`, rows R1 to R9, D4, D13, D15 and the program-size rows). data.list_items was
measured first (`evidence/BRN-0161/list-measurements.md`, PR 982) and is not measured again here.

This file measures and proposes. The owner picks the rule that turns the figures into ranges; settings.json, the
catalogue text, ARC-0007 and REQ-0010 change only after his choice.

## Plan

Written before any run.

**Machine.** The Ubuntu PC (`owner-System-Product-Name`, AMD Ryzen 7 5800X, 8 cores and 16 threads, 45 GiB, Ubuntu
26.04.1 LTS), as PR 982 used: rustc 1.99.1 and Node v22.22.1 (Chrome's V8 engine). Its load is read with `uptime`
before each timed run and recorded beside it; a run starts only with the 1-minute load under 1.5. One run at a time.

**Harness.** PR 982's, extended, not a new one:
- `crates/capsule-runtime/tests/list_measure.rs` gains the cases below. Its proof test gains a known pass and a known
  fail for each; its ignored `table` test gains a second set, chosen with `LIST_MEASURE_SET=budgets`.
- `crates/capsule-runtime-wasm/measure.mjs` runs the new cases in the WebAssembly module through `capr_call`, as it runs
  the list cases, and fails unless their steps, byte figures and outcomes equal the native run's.
- Both stay behind the runtime's `measure` cargo feature, which no app, store or agent-tool build turns on.

**Real memory**, which PR 982 didn't record, beside the byte budget's own count:
- natively, the most heap the run allocated above what was live when it started, from a counting allocator in the
  test binary only. It is switched on for one extra untimed run of each case, so the timed runs pay nothing for it;
- in the browser's runtime, how much the module's memory grew during the call (WebAssembly memory only grows, so
  that is the call's peak, the reply included).

Times are the median of 3 runs: natively the call itself, in the browser's runtime the `capr_call`, each in a fresh
instance. `logic.time_budget_ms` reads a run's recorded clock, which the app doesn't give, so it refuses nothing; the
wall time is compared with it instead, as in PR 982.

**What bounds the figures.** The store's own limits are already measured: 20 s and 256 MiB a call
(`crates/capsule-store/README.md`, Limits, 13 Nov). The store doesn't run scripts or programs: it runs the compiler on
every save. So the compiler's figures (program size, a large starting text) are compared with the store's call
limits, and the runtime's with the run budgets.

**The cases, per limit.** Today's default and ceiling are given as default / ceiling.

| Limit | Today | What is measured | Cases and sizes |
|---|---|---|---|
| `logic.step_budget` (10,000 / 1,000,000) | steps | Time and memory per step, by kind of step | A1: PR 982's map, filter, reduce, script use each and program use each, over 1,024, 4,096 and 16,384 items of Lifts' 74-byte set and of a 1 KB item (30 rows; 65,536 is in PR 982's table). A2: map over 64 items of 16 KiB, 64 KiB and 256 KiB, for how a step's cost grows with the size of the value it handles. |
| `logic.chain_steps` (100,000 / 10,000,000) | steps | As step_budget: a chain's steps cost what a run's do | A1's script case runs in a chain, as the app runs it. |
| `logic.time_budget_ms` (1,000 / 60,000) | ms | The time per step that turns a step budget into wall time | A1 and A2. |
| `logic.memory_bytes` (16 MiB / 256 MiB) | bytes | Counted bytes per step against real memory per step | A1 and A2, with both real-memory columns. |
| `logic.value_bytes` (1 MiB / 16 MiB) | bytes | Time and memory of a step handling a value of a given size | A2: 64 items of 256 KiB make the 16 MiB ceiling's value. |
| `logic.chain_length` (64 / 1,024) | runs | Time and memory per run in a chain | B: a script of three steps (trigger, set a variable, return) run 64 and 1,024 times in one chain, the host handing each run the chain the last gave back, as the app does. |
| `logic.min_period_ms` (10 / 60,000) | ms | What one firing of the shortest timer costs: one run | B's time per run. |
| `logic.queue_length` (64 / 4,096) | triggers | Memory per waiting trigger, and the time to run the queue | C: a script waits; 64, 1,024 and 4,096 more triggers of it are queued, each carrying a 1 KB value; then the queue is run out. |
| `logic.wait_timeout_ms`, `effect_timeout_ms`, `call_timeout_ms` (10,000, 30,000, 30,000 / 300,000 each) | ms | What a run costs while it waits: memory held, and each wake | D: a run waiting at a debounce (whose events restart it) records 64, 1,024 and 2,499 events, data.list_items' default and the most a waiting run records. A waiting run is taken again from its start at each event, so each wake's time grows with the events it holds. The effect and call waits keep a run the same way; only the wait was run. |
| `logic.max_nodes` (500 / 5,000) | nodes | Compiler time and memory (the store's cost on a save), and run time per node | E1: a program of a chain of 500, 2,000, 5,000 and 8,000 nodes (the default, 4 times it, the ceiling and 16 times the default). |
| `logic.max_depth` (4 / 16) | uses | The same, per nested use | E2: programs nested 4, 16 and 64 uses deep. |
| `logic.max_fan_in`, `logic.max_fan_out` (32 / 256 each) | wires | The same, per wire into and out of one node | E3: one constant wired into every field of one record, 32, 128, 256 and 512 wires (out of the constant, into the record). |
| `data.text_bytes` (16,384 / 16,384) | bytes | A text's cost in the runtime (A2) and in the compiler | A2's items are texts of 16 KiB, 64 KiB and 256 KiB (today's ceiling, 4 and 16 times it). F1: a variable whose starting value is a text of those sizes, checked and emitted by the compiler. |
| `data.file_bytes` (1 MiB / 1 MiB) | bytes | Reading a file: csv_read, the only op that reads a file's content | F2: CSV files of 1 MiB, 4 MiB and 16 MiB, in rows of about 1 KB. |
| `data.folder_files` (1,000 / 1,000) | files | What a folder's listing costs the runtime | F3: a list of 1,000, 4,000 and 16,000 file handles, as `folder.listed` gives them, mapped to their names. |

The sizes past a ceiling are run through the `measure` feature's loader and unbudgeted runs, as PR 982 did, and for
the compiler cases in a measurement world whose setting catalogue raises that one setting's range; nothing shipped
changes.

**Proof that each case measures what it says**, at small sizes in `cargo test --features measure --test list_measure`,
each with a known pass and a known fail:
- A, E: steps equal the count worked out from the case's shape, the outputs are right, and each figure is the
  shipped runtime's own threshold (the figure passes, one less is refused), as PR 982's test does.
- The counting allocator: a run that allocates 1 MiB reads at least 1 MiB, and one that allocates nothing reads
  under 4 KiB.
- B: the chain finishes its runs; with logic.chain_length one less, the last run is refused `chain_budget`.
- C: every trigger past the first is queued; with the queue one shorter, the last is dropped `queue_full`.
- D: every event is recorded and the run still waits; one event past data.list_items ends it with the setting named.
- E: each world compiles at its size; with the setting one less, the compiler refuses it naming the setting.
- F: the CSV's rows all become records; a file one byte over data.file_bytes is refused.

**Smallest deciding run first.** Each case runs once at its smallest size natively and in the browser's runtime, and
its first rows are read for steps, outcomes and memory before any larger size runs.

**Not measured, by plan.** Drawing (a long text, a folder of files on a page) belongs to the app and the screen check,
not the runtime; the store saving a large value or file goes through Convex, whose limits are named sources (a
document holds 1 MiB, a function's arguments 16 MiB), recorded where they bound a limit.

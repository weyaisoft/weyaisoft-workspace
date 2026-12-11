# Budget measurements: the run budgets and sizes (for REQ-0010, point 6 step 6)

What a run's steps, runs, waits, program size and data sizes cost, in the browser's runtime and natively, so the
ranges of 18 platform limits can be set from measurement (REQ-0010 points 5a and 5b; ARC-0007 point 3). Today each is
marked unproven: its range is the number the catalogue shipped with, with no recorded reason
(`evidence/BRN-0161/limits-survey.md`, rows R1 to R9, D4, D13, D15 and the program-size rows). data.list_items was
measured first (`evidence/BRN-0161/list-measurements.md`, PR 982) and is not measured again here.

This file measures and proposes. The owner picks the rule that turns the figures into ranges; settings.json, the
catalogue text, ARC-0007 and REQ-0010 change only after his choice. The plan below was written before any run; what
ran, the figures and the three rules follow it ([Proposal](#proposal)). Raw data: `budget-measurements.csv` beside
this file, one row per case.

## Plan

Written before any run.

**Machine.** The Linux benchmark host (`linux-benchmark-host`, AMD Ryzen 7 5800X, 8 cores and 16 threads, 45 GiB, Ubuntu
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

## What ran

- **Machine**: the Linux benchmark host as planned, rustc 1.99.1, Node v22.22.1. The 1-minute load when each case started is in
  the CSV (`load_1min`): 0.38 to 1.39 for every timed case, under the plan's 1.5. Each group waited for a load under 1.5
  before it started; other processes on the PC kept it near 1.
- **Commits**: the harness at 54c012f0 ran A, B, C, D and F (23 Nov, 03:49 to 04:11 UTC). The program-size groups (E0 to
  E3) ran again at c58fefac (04:23 to 04:40 UTC), which only adds the timing of the browser's runtime opening their
  images; their compile times match the first run's within 3% and their run times within 10%.
- **Commands**, from the repository root, with `CARGO_TARGET_DIR` in the scratch folder:

  ```sh
  cargo test --offline -p capsule-runtime --features measure --test list_measure        # the proof, below
  LIST_MEASURE_OUT=<dir> LIST_MEASURE_SET=budgets LIST_MEASURE_CASES=<group> \
    cargo test --offline --release -p capsule-runtime --features measure --test list_measure table -- --ignored --nocapture
  node crates/capsule-runtime-wasm/measure.mjs --set budgets --wasm <measure build>.wasm --cases <dir>
  ```

  one group at a time (a1, a2, b, c, d, e0 to e3, f1 to f3), each at its plan's sizes, 3 timed runs.
- **The two runtimes agree**: each of the 58 cases with a browser run (E0 and F1 are compile only) ended the same way as natively (steps,
  byte figures and outcome, or the chain, queue and wait outcomes); `measure.mjs` printed PASS for each group.
- **One run stopped**: the first pass's browser run of the 8,000-node program was stopped by hand after 12 minutes,
  opening its image; the rerun at c58fefac timed that open (234 s) and finished.

**Proof that the harness measures what it says** (`the_budget_cases_measure_what_they_say`, passing at c58fefac), each a
known pass and a known fail:
- counting allocator: 1 MiB allocated reads at least 1 MiB; nothing allocated reads under 4 KiB;
- A2: map over 8 items of 4 KiB takes 1 + 4n steps; at its measured largest value it finishes, one byte less is refused
  `value_size`;
- B: 8 runs fit a chain of 8; at `logic.chain_length` 7 the eighth is refused `chain_budget`;
- C: 8 triggers queue behind a waiting run and all 9 runs end; with a queue of 7 one is dropped; 8 queued 1 KB notes hold
  at least 8 KiB;
- D: 8 presses are recorded and the run waits on; a ninth past `data.list_items` 8 ends the wait;
- E1, E2, E3: 40 nodes, 6 uses deep and 40 wires each way compile at their setting and are refused one below it, naming
  the setting; 5,001 nodes compile in a world that raises the ceiling;
- F1: a 20,000-byte starting text compiles at `data.text_bytes` 20,000 and is refused at 19,999, naming it;
- F2: every row of a CSV becomes a record; one byte over `data.file_bytes` is refused;
- F3: a listing maps to its names, each file costing the same nodes.

`measure.mjs --set budgets` was given a plan whose expected steps were changed from 500 to 501: it printed the
difference and exited 1. PR 982's own proof test (`the_figures_are_the_budgets_own_thresholds`) fails, on main
(3528b716) as here, at its check that the shipped loader refuses a widened list: issue 1001. This branch doesn't touch it.

**What the figures are**: as PR 982's, plus three:
- *Heap*: natively, the most heap the call held above what it began with (the counting allocator, one untimed run);
  in the browser's runtime, how much the module's memory grew during the call. The module keeps memory it has grown, so
  a call that fits in what opening the image left reads 0 there.
- *Open*: the browser's runtime opening the image as the app does (`Image::load`), in a fresh instance.
- *Compile*: capc's check and emit of the world in this process (`compiler_support::emit`), natively. The store runs the
  same compiler as WebAssembly on every save; it was not timed there.

## Results

Browser = the WebAssembly module under Node; native = the same runtime built natively. Times are medians of 3.

### Steps (A1, A2): `logic.step_budget`, `chain_steps`, `time_budget_ms`, `memory_bytes`, `value_bytes`

Per step and per item at 16,384 items (full table at 1,024, 4,096 and 16,384 in the CSV):

| Case | Item | Steps | Browser µs a step | Native µs a step | Counted peak a item | Browser memory a item | Native heap a item |
|---|---|---:|---:|---:|---:|---:|---:|
| map | 74 B | 65,537 | 19.9 | 10.8 | 152 B | 6,048 B | 7,573 B |
| map | 1 KB | 65,537 | 43.0 | 12.9 | 2,052 B | 12,660 B | 13,273 B |
| filter | 74 B | 49,153 | 22.3 | 9.0 | 94 B | 6,056 B | 7,571 B |
| filter | 1 KB | 49,153 | **50.4** | 10.5 | 1,281 B | 12,652 B | 13,271 B |
| reduce | 74 B | 65,538 | 18.6 | 7.6 | 75 B | 6,040 B | 7,571 B |
| reduce | 1 KB | 65,538 | 42.9 | 8.8 | 1,025 B | 12,640 B | 13,271 B |
| use each, program | 74 B | 65,537 | 24.5 | 10.8 | 152 B | 6,564 B | 8,126 B |
| use each, program | 1 KB | 65,537 | 46.5 | 13.2 | 2,052 B | 12,664 B | 13,273 B |
| use each, script (issue 978) | 74 B | 32,771 | 364.7 | 135.4 | 244 B | 8,892 B | 9,861 B |
| use each, script (issue 978) | 1 KB | 32,771 | 418.2 | 147.3 | 3,094 B | 22,428 B | 15,171 B |

- **A step's time rises with what the run holds.** Map over 1 KB items: 19.7 µs a step in the browser at 1,024 items,
  20.2 at 4,096, 43.0 at 16,384. The slowest outside issue 978 is filter over 1 KB items, 50.4 µs.
- **Real memory is far above the byte budget's count for small values.** The byte budget counts each value's compact
  JSON. The browser's runtime took about 6 KB an item whatever the item (40 times the count for a 74-byte set), and
  about 7 bytes more for each further byte of item. For large values the ratio falls: A2's 256 KiB texts took 3.4 times the counted peak.
- **A step on a large value costs by its size**: map over 64 texts (A2), in the browser:

| Text | Largest value | Browser | Native | Browser memory | Native heap |
|---:|---:|---:|---:|---:|---:|
| 16 KiB | 1.0 MiB | 15.0 ms | 8.7 ms | 5.6 MB | 6.8 MB |
| 64 KiB | 4.0 MiB | 48.6 ms | 30.3 ms | 24.4 MB | 25.6 MB |
| 256 KiB | 16.0 MiB | 273.9 ms | 119.6 ms | 112.7 MB | 101.1 MB |

  At the 16 MiB value ceiling a run's real memory was 6.7 times its largest value.

### Runs in a chain (B): `logic.chain_length`, `logic.min_period_ms`

| Runs | Browser | Native | Native heap |
|---:|---:|---:|---:|
| 64 | 5.4 ms (84 µs a run) | 0.74 ms (11.5 µs a run) | 12.9 KB |
| 1,024 | 46.1 ms (45 µs a run) | 11.8 ms (11.5 µs a run) | 12.9 KB |

A run of three steps costs 45 µs in the browser's runtime, so one timer firing at today's 10 ms floor takes 0.45% of
the page's thread, and at the 1 ms bottom of the range 4.5%. A chain holds no memory as it grows.

### Queued triggers (C): `logic.queue_length`

| Queued | Browser: queue, then run out | Native: queue, then run out | Native heap | Browser memory |
|---:|---:|---:|---:|---:|
| 64 | 4.2 ms, 8.7 ms | 0.5 ms, 1.8 ms | 375 KB | 0 |
| 1,024 | 608 ms, 695 ms | 15.7 ms, 39.0 ms | 6.1 MB | 1.1 MB |
| 4,096 | 9,153 ms, 9,817 ms | 234 ms, 288 ms | 24.4 MB | 16.3 MB |

A queued trigger with a 1 KB note holds 5.9 KB natively. The browser's time grows with about the square of the queue:
each live-run reply lists every run still waiting or queued (`crates/capsule-runtime-wasm/src/lib.rs`, `live`), so each
trigger costs more as the queue grows. At today's ceiling of 4,096, queuing them and running them out takes 19 s.

### A waiting run's events (D): `logic.wait_timeout_ms`, `effect_timeout_ms`, `call_timeout_ms`

| Events | Browser: all, last | Native: all, last | Native heap held |
|---:|---:|---:|---:|
| 64 | 17.9 ms, 0.49 ms | 10.5 ms, 0.30 ms | 68 KB |
| 1,024 | 3.4 s, 6.6 ms | 2.4 s, 4.6 ms | 1.0 MB |
| 2,499 | 20.1 s, 15.8 ms | 14.0 s, 11.2 ms | 2.7 MB |

A waiting run is taken again from its start at each event, replaying the events it holds, so each wake costs in
proportion to the events held (6.3 µs an event in the browser) and the whole wait with the square of them. The run holds
about 1.1 KB an event. A timeout itself costs nothing while nothing arrives; what a wait can cost is bounded by
`data.list_items`, the most events it holds (2,499 by default). Events 10 ms apart, as here, outrun the browser's runtime
from about 1,600 events, where a wake takes longer than the gap.

### Program size (E): `logic.max_nodes`, `max_depth`, `max_fan_in`, `max_fan_out`

| Case | Size | Compile | Compile heap | Image | Browser open (Node 22.22, V8 12.4) | Open memory | Run, browser |
|---|---:|---:|---:|---:|---:|---:|---:|
| the world alone (E0) | | 199 ms | 16.9 MB | 0.37 MB | | | |
| nodes (E1) | 500 | 440 ms | 57.3 MB | 3.0 MB | 0.38 s | 53 MB | 4.2 ms |
| nodes | 2,000 | 1,277 ms | 178.0 MB | 10.9 MB | 6.3 s | 191 MB | 26.9 ms |
| nodes | 5,000 | 3,121 ms | 426.6 MB | 26.7 MB | 68.8 s | 461 MB | not comparable |
| nodes | 8,000 | 5,086 ms | 671.1 MB | 42.5 MB | 234.2 s | 747 MB | not comparable |
| depth (E2) | 4 | 210 ms | 17.8 MB | 0.43 MB | 0.18 s | 11 MB | 0.49 ms |
| depth | 16 | 230 ms | 20.1 MB | 0.57 MB | 0.19 s | 14 MB | 0.61 ms |
| depth | 64 | 297 ms | 29.5 MB | 1.18 MB | 0.25 s | 22 MB | 1.23 ms |
| fan (E3) | 32 | 220 ms | 19.9 MB | 0.56 MB | 0.19 s | 13 MB | 0.26 ms |
| fan | 128 | 269 ms | 28.4 MB | 1.08 MB | 0.23 s | 21 MB | 0.96 ms |
| fan | 256 | 343 ms | 39.4 MB | 1.78 MB | 0.28 s | 32 MB | 1.97 ms |
| fan | 512 | 481 ms | 61.9 MB | 3.18 MB | 0.42 s | 57 MB | 4.81 ms |

- **A node costs 0.61 ms and 82 KB to compile and 5.3 KB of image**, linearly. A level of nesting costs 1.5 ms, a fan
  branch (one node and two wires) 0.54 ms.
- **Opening an image grows in line with the image, in Chrome and in the pinned Node** (corrected 23 Nov, issue 1004).
  The table's open figures grew much faster than the image (0.38 s at 3.0 MB, 6.3 s at 10.9 MB, 68.8 s at 26.7 MB; CAS's
  13.0 MB image took 7.3 s, timed once with a one-off script). They came from Ubuntu's Node 22.22.1, whose V8 12.4 is
  older than the browser's, and that V8 is what grew them, not the runtime. Rust's WebAssembly allocator grows the
  module's memory by only what each allocation lacks, a 64 KiB page or a few at a time: 2,350 times opening E1's 2,000
  nodes, 5,850 times for 5,000. V8 12.4 answers that growth with full garbage collections of the page's own heap, which
  holds the parsed image: 435 of them in the 2,000-node open and 1,330 in the 5,000-node one (`node --trace-gc`, "GC in
  old space requested"). A CPU profile of the 2,000-node open spent 3.3 s of its 4.9 s in the garbage collector. Both
  the number of collections and what each walks grow with the image. As a check, a scratch module that took an eighth
  of memory ahead whenever memory grew brought the 5,000-node open in V8 12.4 to 23 grows, 21 collections and 3.1 s.
  V8 14.6 (the pinned Node 26.13.0) and Chrome 156 collect nothing on growth and open the unchanged module in line with
  its size:

  | Image | Size | Node 22.22, V8 12.4 (before) | Node 26.13, V8 14.6 | Chrome for Testing 156 | Open memory |
  |---|---:|---:|---:|---:|---:|
  | E1, 500 nodes | 3.0 MB | 0.38 s | 0.32 s | 0.34 s | 53 MB |
  | E1, 2,000 nodes | 10.9 MB | 6.3 s | 0.86 s | 0.90 s | 191 MB |
  | E1, 5,000 nodes | 26.7 MB | 68.8 s | 2.20 s | 2.25 s | 461 MB |
  | CAS (`app/cas-image.json`) | 13.0 MB | 7.3 s | 1.37 s | 1.41 s | 218 MB |

  The CSV's `browser_open_ms` and `browser_open_grown_bytes` are the Node 22.22 figures. Each figure since is the
  median of 3 opens of the module built at e6d6bc77, each in a fresh instance, on the same Ubuntu PC.
  Node 26: `measure.mjs --set budgets` for E1 (PASS on all three) and `measure.mjs --open` for CAS, columns
  `node26_open_ms` and `node26_open_grown_bytes` in the CSV, with the 1-minute load at 2.0 from other work on the PC
  (three runs agreed within 2%). Chrome: `app/shots.mjs --image <image>` with a `time` step per visit (app/README.md,
  Screenshots), the app's own production module in headless Chrome for Testing 156.0.8078.4, timing the page's
  `open` call with the page's clock (CSV `chromium_open_ms`); its request bytes were each image's size, and the 5,000-node
  open took 6.5 times the 500-node one, so it timed the open. An open costs about 0.42 ms a node above 0.1 s; at 2.2 s for
  5,000 nodes it no longer bounds a program's nodes the way the table's figures did. The open memory is the module's
  growth under Node 22 and Node 26 alike.
- **A program past 4,000 nodes can't be one list of wires**: only a program holds wires, and a capsule lists at most
  4,096 (`capsule.schema.json`). E1's 5,000 and 8,000 were cut into nested programs of 4,000, which compile and count as
  nodes; their run counted only the 2 nested programs, so their run time is not comparable and was not used.
- Depth and fan stay small at 16 times their defaults: nothing measured comes near any bound.

### Sizes (F): `data.text_bytes`, `data.file_bytes`, `data.folder_files`

| Case | Size | Compile or read, browser | Native | Largest value | Browser memory | Native heap |
|---|---:|---:|---:|---:|---:|---:|
| starting text (F1) | 16 KiB | | 203 ms compile | | | 17.5 MB |
| starting text | 64 KiB | | 203 ms compile | | | 18.2 MB |
| starting text | 256 KiB | | 207 ms compile | | | 21.2 MB |
| CSV read (F2) | 1 MiB, 1,023 rows | 24.6 ms | 10.3 ms | 1,063,921 B | 12.8 MB | 12.6 MB |
| CSV read | 4 MiB, 4,095 rows | 111.8 ms | 48.5 ms | 4,258,801 B | 59.6 MB | 50.2 MB |
| CSV read | 16 MiB, 16,383 rows | 725.4 ms | 241.6 ms | 17,038,321 B | 251.1 MB | 200.8 MB |
| folder listing (F3) | 1,000 files | 16.7 ms | 9.4 ms | 136,001 B | 1.4 MB | 7.9 MB |
| folder listing | 4,000 files | 66.7 ms | 40.9 ms | 544,001 B | 21.3 MB | 31.6 MB |
| folder listing | 16,000 files | 529.3 ms | 200.1 ms | 2,183,001 B | 98.8 MB | 126.3 MB |

- A starting text costs the compiler almost nothing: 256 KiB adds 4 ms and 3.7 MB. In the runtime a text is a value, as
  in A2.
- **Today's two 1 MiB defaults disagree**: a CSV of 1 MiB reads into records of 1,063,921 bytes, over the 1,048,576 of
  `logic.value_bytes`' default, so a file at `data.file_bytes`' default is refused `value_size` when read. The records
  are 1.6% larger than the file.
- A CSV read takes 15 times the file in the browser's memory and 43 ns a byte. A file reaches the store as `put_file`'s
  text argument, which Convex holds to 16 MiB (`FUNCTION_MAX_ARGS_SIZE`, left at its default:
  `crates/capsule-store/README.md`, Limits).
- A listed file costs 33 µs and 6.2 KB in the browser's runtime.

### The two runners

At 16,384 items of 1 KB, PR 982's runner (`measure.mjs` without `--set`) times map at 1,589 ms in the browser's runtime
and this one at 2,552 ms, back to back on the same machine, with byte-identical requests (same SHA-256) into the same
module, each in a fresh instance. V8's baseline compiler (`--no-liftoff`) and collecting garbage before the call
changed neither. At 1,024 and 4,096 items this runner agrees with PR 982's recorded figures within 4%. The cause was not
found. The proposal uses this runner's slower figures; with PR 982's recorded ones (filter over 1 KB items: 21.1 µs a
step), the step-derived limits below would be 1.8 to 2.4 times higher.

## Proposal

**How each rule works.** A rule names two anchors for each of time and memory: a ceiling and a default. Every limit is
then worked out from the measured costs above, in the browser's runtime (the slower in every case, and where a person
waits):

| Limit | Worked out as |
|---|---|
| `logic.time_budget_ms` | the time anchor |
| `logic.step_budget`, `logic.chain_steps` | time ÷ 50.4 µs, the slowest step outside issue 978 (a chain is one person's action, so it gets the same time) |
| `logic.chain_length` | chain steps ÷ 3, the fewest steps a run that causes another takes |
| `logic.queue_length` | the most triggers queued and run out within the time (measured curve), and their memory |
| `logic.memory_bytes` | memory ÷ 3.36, real memory over counted peak at the 16 MiB value (A2) |
| `logic.value_bytes`, `data.text_bytes` | memory ÷ 6.72, real memory over the largest value (A2); a text is one value |
| `logic.max_nodes` | the fewest of: nodes whose image opens within the time; whose compile fits the store's 256 MiB; whose compile fits the time |
| `data.file_bytes` | the fewest of: value bytes ÷ 1.016 (records over file); memory ÷ 15; time ÷ 43 ns; 16 MiB (`put_file`'s argument) |
| `data.folder_files` | the fewest of: memory ÷ 6.2 KB; time ÷ 33 µs |

Rule-independent, from what was measured:
- `logic.min_period_ms`: range 1 to 60,000, default 10, kept, now measured: a firing costs 45 µs, 0.45% of the thread at
  10 ms.
- `logic.wait_timeout_ms`, `effect_timeout_ms`, `call_timeout_ms`: ranges kept (1 to 300,000; 10,000, 30,000 and
  30,000), now measured: a wait bounds no resource by its length; what it holds and replays is bounded by
  `data.list_items`.
- `logic.max_depth`: ceiling 64, default 4; `logic.max_fan_in`, `logic.max_fan_out`: ceiling 512, default 32. Sixteen
  times each default was measured and stays far inside every anchor, so the ceiling is the largest size measured, as
  REQ-0010 5f does for the document shapes.

**The three rules** (ceiling anchors / default anchors):
- **A, the store's call**: time 20 s / 1.25 s, memory 256 MiB / 16 MiB. The store's measured call
  (`crates/capsule-store/README.md`, 13 Nov), with defaults at a sixteenth, REQ-0010 5f's margin.
- **B, a person's wait (recommended)**: time 10 s / 1 s, memory 256 MiB / 16 MiB. 10 s is "about the limit for keeping
  the user's attention focused on the dialogue" and 1 s "the limit for the user's flow of thought to stay
  uninterrupted" (Jakob Nielsen, *Response Times: The 3 Important Limits*, 1993,
  nngroup.com/articles/response-times-3-important-limits). Memory as A.
- **C, least change**: today's ranges, with each ceiling over rule A's lowered to it and each default kept unless it is
  then over its ceiling.

| Limit | Today | Rule A | **Rule B** | Rule C |
|---|---:|---:|---:|---:|
| `logic.time_budget_ms` | 1,000 / 60,000 | 1,250 / 20,000 | **1,000 / 10,000** | 1,000 / 20,000 |
| `logic.step_budget` | 10,000 / 1,000,000 | 24,821 / 397,136 | **19,856 / 198,568** | 10,000 / 397,136 |
| `logic.chain_steps` | 100,000 / 10,000,000 | 24,821 / 397,136 | **19,856 / 198,568** | 100,000 / 397,136 |
| `logic.chain_length` | 64 / 1,024 | 8,273 / 132,378 | **6,618 / 66,189** | 64 / 1,024 |
| `logic.queue_length` | 64 / 4,096 | 998 / 4,209 | **873 / 2,940** | 64 / 4,096 |
| `logic.min_period_ms` | 10 (range 1 to 60,000) | kept | **kept** | kept |
| timeouts (wait, effect, call) | 10,000, 30,000, 30,000 / 300,000 | kept | **kept** | kept |
| `logic.memory_bytes` | 16,777,216 / 268,435,456 | 4,994,186 / 79,906,987 | **4,994,186 / 79,906,987** | 16,777,216 / 79,906,987 |
| `logic.value_bytes` | 1,048,576 / 16,777,216 | 2,497,103 / 39,953,648 | **2,497,103 / 39,953,648** | 1,048,576 / 16,777,216 |
| `logic.max_nodes` | 500 / 5,000 | 897 / 3,076 | **804 / 2,383** | 500 / 3,076 |
| `logic.max_depth` | 4 / 16 | 4 / 64 | **4 / 64** | 4 / 16 |
| `logic.max_fan_in`, `max_fan_out` | 32 / 256 | 32 / 512 | **32 / 512** | 32 / 256 |
| `data.text_bytes` | 16,384 / 16,384 | 2,497,103 / 39,953,648 | **2,497,103 / 39,953,648** | 16,384 / 16,384 |
| `data.file_bytes` | 1,048,576 / 1,048,576 | 1,120,748 / 16,777,216 | **1,120,748 / 16,777,216** | 1,048,576 / 1,048,576 |
| `data.folder_files` | 1,000 / 1,000 | 2,717 / 43,487 | **2,717 / 43,487** | 1,000 / 1,000 |

Each cell is default / ceiling; byte limits in bytes.

**Why B.** These budgets protect the person in front of the page: a run, a queue being run out and an image being
opened all happen in their browser while they wait. A and C bound them by the store's call, which was measured for the
store's own work. B's anchors are a published measure of waiting, and its defaults keep today's 1 s for a run's time.
Its memory anchors are A's, the only measured memory limit for one call.

**Outside what the rules allow, today**:
- Under every rule: the ceilings of `logic.time_budget_ms` (60,000), `logic.step_budget` (1,000,000),
  `logic.chain_steps` (10,000,000, and its default 100,000), `logic.memory_bytes` (268,435,456, and its default
  16,777,216 under A and B) and `logic.max_nodes` (5,000: its image takes 68.8 s to open under Node 22.22's V8 12.4, but
  2.2 s in Chrome 156 and the pinned Node 26; see Program size (E). The `logic.max_nodes` row above was worked out from
  the V8 12.4 open figures and has not been worked out again).
- Under B only: `logic.queue_length`'s ceiling 4,096 (19 s to queue and run out in the browser).
- `data.list_items`, decided 22 Nov (ceiling 249,999, default 2,499; not changed here):
  - its rule follows `logic.step_budget`, so a new step budget moves it: A gives 6,205 / 99,283, B 4,963 / 49,641;
  - its ceiling is outside every rule's memory anchor: 249,999 of Lifts' sets would take about 1.4 GB in the browser's
    runtime (6 KB an item); 256 MiB holds 44,384.
- Today's `data.file_bytes` default (1 MiB) is refused by today's `logic.value_bytes` default when read (above). Rules
  A and B keep a file's records inside the value budget; rule C keeps both defaults at 1 MiB, so under it the clash
  stays.

Choosing a rule is one line: "Rule A", "Rule B" or "Rule C". The catalogue, its text, ARC-0007 and REQ-0010 then change
in step 6's next part, each limit's evidence pointing here.

## Not measured, and why

- **The store running the compiler as WebAssembly.** Compile was timed natively; the store's save runs the same
  compiler in WebAssembly, untimed here (capsule-compiler-wasm's results file has its own ratio).
- **Drawing.** A long text, a folder of files or a large program on a page belongs to the app and the screen check.
- **The store keeping a large value or file.** Convex's limits are the named sources above; no store call was made.
- **Timeouts on effects and calls.** Only the wait was run; an effect or a call keeps its run waiting the same way.
- **Issue 978's script path** is in the table but left out of the rules, as the list measurement did.
- **The runners' difference** (above): found, not explained. Why an image's open grew faster than its size was
  explained on 23 Nov (Program size (E)): the measuring Node's V8 12.4. Whether the other browser figures here differ
  under Node 26 or Chrome was not measured.
- **Run time past 4,000 nodes**, for the reason above; the compile and the open were measured.

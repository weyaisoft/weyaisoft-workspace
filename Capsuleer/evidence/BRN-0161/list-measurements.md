# List measurements: data.list_items (for REQ-0010, point 6 step 2)

What map, filter, reduce and use each cost over long lists, in the browser's runtime and natively, measured so the
list limit's ceiling and default come from measurement (REQ-0010 point 5b and point 6 step 2; ARC-0007 point 3). Today
"Items in a list or map" is 1,024 with no recorded reason (`evidence/BRN-0161/limits-survey.md` rows D1, D2, R16).
Issue 962's fix (PR 977) is on main. Issue 978 is open and was measured, not fixed (see below).

**Result.** REQ-0010's rule is that the ceiling is the largest count that fits every run budget's ceiling, and the
default the largest that fits their defaults. Applied across every measured case: **ceiling 16,335, default 1,020;
binding budget `logic.value_bytes`**. The 1 KB item reaches it first, through map's result and both use eaches.
Lifts' own 74-byte set allows far more:
- default 2,499, bound by `logic.step_budget`;
- ceiling 217,829, bound by `logic.value_bytes`, or about 32,000 for a script's use each, which issue 978 holds back.

How the two disagree is under [Proposal](#proposal).
**Decided 22 Nov:** the owner chose the step budget, so data.list_items is ceiling 249,999 and
default 2,499 (REQ-0010 point 6 step 2, revision 5).

## Method

**Where and what.**
- Machine: the Linux benchmark host (`linux-benchmark-host`): AMD Ryzen 7 5800X (8 cores, 16 threads), 45 GiB, Ubuntu
  26.04.1 LTS. It was quiet (load under 1.5), with other users' processes holding about 29 GiB.
- Tools: rustc 1.99.1 and Node v22.22.1.
- Run 1, at commit 174cd1fb (21 Nov, 22:30 to 23:12), measured every case. Its script use each rows at 65,536 items
  disagreed between the runtimes (explained below).
- Run 2, at commit 667b883f (21 Nov 23:17 to 22 Nov 00:19), measured the script use each cases again at every count.
- The table takes the script rows from run 2 and everything else from run 1. Nothing those commits changed touches a
  program evaluation.

**The harness.** It is kept in the repo; the Measurement sections of `crates/capsule-runtime/README.md` and
`crates/capsule-runtime-wasm/README.md` say how to run it.
- `crates/capsule-runtime/tests/list_measure.rs` builds each case's capsules and compiles them with capc at 1,024
  items, as an app's would be. It then widens each list's declared size to the count measured. Its `table` test
  (ignored; run with `--release`) runs every case natively and writes the images and item lists for the browser's
  runtime.
- `crates/capsule-runtime-wasm/measure.mjs` runs the same images and items in the WebAssembly module. It goes through
  the `capr_call` boundary that the app's `app/src/runtime.ts` uses, in Node (Chrome's V8 engine), with a fresh
  instance per run. It fails unless every case's steps, byte figures and outcomes equal the native run's.

**The `measure` feature.** The shipped runtime refuses these runs before they start: the app-image schema caps a
declared list at 1,024 items, and a budget given above its catalogue range is refused. So the runtime gained a
`measure` cargo feature (`crates/capsule-runtime/src/measure.rs`), which no app, store or agent-tool build turns on.
It adds three things:
- a loader that reads declared counts over 1,024 as 1,024 for the schema check alone;
- an unbudgeted run: no step, time, memory, value or chain-step limit;
- two counters, taken where `ByteBudget` checks `logic.memory_bytes` and `logic.value_bytes`.

A measure build of the module goes in its own target folder; the app's module never has the feature.

**The items.** Lifts' set (`docs/apps/lifts.md:162-166`: id, day, lift, weight, reps), each exactly 74 bytes of
compact JSON as Lifts measured, or the same set padded to exactly 1 KB through its lift name. Each list is a program's
input (for the script case, a script's use step's input).

**The cases**, by what each does per item:
- **map**: each set with its weight raised by 2.5 (record_get, const, math add, record_with). Its result is as large as
  its input, making it the larger case for memory and for the largest value.
- **filter**: the sets with 9 or more reps, a quarter of them (record_get, const, compare).
- **reduce**: the total volume, weight times reps summed (two record_gets, two maths). Its accumulator stays small.
- **use each, script**: a script's use step with each, over a script component doing map's work. This is issue 978's
  path.
- **use each, program**: a program's use with each, over map's component. It does the same work through the path issue
  962 fixed, for comparison with the script's.

**The runs.** Each case ran at 1,024, 4,096, 16,384 and 65,536 items of each item size, three ways:
- **unbudgeted**: its true cost, timed as the median of three runs;
- **at the ceilings**: `logic.step_budget` 1,000,000, `logic.time_budget_ms` 60,000, `logic.memory_bytes` 256 MiB and
  `logic.value_bytes` 16 MiB, each given as the owner's value;
- **at the defaults**: 10,000 steps, 1,000 ms, 16 MiB and 1 MiB.

Scripts run in an event chain, as the app runs them (`run_in_chain`), so `logic.chain_steps` (default 100,000) also
counts their steps.

**What each column is.**
- *Steps*: what `logic.step_budget` counts. For a program, every node worked out, components included; for a script,
  every step taken, callees' included.
- *Peak memory*: the most live bytes any admission took the run to, as `ByteBudget` counts `logic.memory_bytes`. That
  is each known value's compact JSON size, with shared values counted once.
- *Largest value*: the largest single value admitted, as `ByteBudget` checks `logic.value_bytes`.
- *Native ms*: the evaluate or run call.
- *Browser ms*: the `capr_call`, which also parses the request and writes the reply inside the module. The app's own
  `JSON.stringify` and `JSON.parse` around it are not counted.
- *At ceilings*, *At defaults*: the run's outcome with those budgets: `finished`, or the code it was refused with.

`logic.time_budget_ms` is checked against a run's recorded clock. The app gives a run its start time and no clock
readings, so in the app, and in these runs, it refuses nothing. The tables compare the wall time with it instead.

**Proof that it measures what it says.** `cargo test --offline -p capsule-runtime --features measure --test
list_measure` passes at 667b883f. At 64 items of each size, for every case, it checks:
- Every run's steps equal the count worked out from its case's shape: map 1 + 4n, filter 1 + 3n, reduce 2 + 4n,
  program use each 1 + 4n, script use each 3 + 2n. Every row of the full table matches too.
- The outputs are right: each weight raised by 2.5, a quarter of the sets kept, the total volume.
- Each figure is the shipped runtime's own refusal threshold. Each run finishes with:
  - `logic.memory_bytes` at the measured peak;
  - `logic.value_bytes` at the measured largest value;
  - `logic.step_budget` (and for the script, `logic.chain_steps`) at the measured steps.

  With one less, it is refused with `memory_budget`, `value_size`, `step_budget` or `chain_budget`.
- A case that must be refused is refused: map over 1,024 sets of 1 KB is inside today's list limit, yet the shipped
  runtime refuses it `value_size` at the default budgets, as its figures say it must.
- The measurement loader changes nothing about a run: it gives the same figures as the shipped loader at 64 items. It
  still refuses a malformed image, and the shipped loader refuses a widened one.

**The two runtimes agree.** All 40 cases have the same steps, peak memory, largest value and outcomes natively and in
the browser's runtime. In run 1, the script's use each at 65,536 items did not agree:
- the native harness ran scripts with `Session::run`, which starts no chain;
- the module's `run` (the app's path) stopped them at `logic.chain_steps`' 100,000.

Commit f093217e runs the native scripts in a chain too, and gives an unbudgeted run no chain-step limit. Run 2 agrees.

**How the limits below are worked out.** The peak and the largest value rise exactly in proportion to the count: a
straight line through the 1,024 and 65,536 points meets the 4,096 and 16,384 points within 17 bytes, under one item.
So each budget's largest count below is worked out from that line, not run at exactly that count.

## Results

| Op | Items | Item | Steps | Peak memory (MiB) | Largest value (MiB) | Native ms | Browser ms | At ceilings | At defaults |
|---|---:|---|---:|---:|---:|---:|---:|---|---|
| map | 1,024 | set74 | 4,097 | 0.148 | 0.075 | 35 | 64 | finished | finished |
| map | 1,024 | item1k | 4,097 | 2.004 | 1.003 | 41 | 78 | finished | value_size |
| filter | 1,024 | set74 | 3,073 | 0.092 | 0.073 | 24 | 37 | finished | finished |
| filter | 1,024 | item1k | 3,073 | 1.251 | 1.001 | 26 | 49 | finished | value_size |
| reduce | 1,024 | set74 | 4,098 | 0.073 | 0.073 | 28 | 44 | finished | finished |
| reduce | 1,024 | item1k | 4,098 | 1.001 | 1.001 | 30 | 51 | finished | value_size |
| use_each_script | 1,024 | set74 | 2,051 | 0.238 | 0.075 | 57 | 121 | finished | finished |
| use_each_script | 1,024 | item1k | 2,051 | 3.021 | 1.003 | 64 | 131 | finished | value_size |
| use_each_program | 1,024 | set74 | 4,097 | 0.148 | 0.075 | 36 | 61 | finished | finished |
| use_each_program | 1,024 | item1k | 4,097 | 2.004 | 1.003 | 42 | 71 | finished | value_size |
| map | 4,096 | set74 | 16,385 | 0.594 | 0.301 | 159 | 255 | finished | step_budget |
| map | 4,096 | item1k | 16,385 | 8.016 | 4.012 | 179 | 326 | finished | value_size |
| filter | 4,096 | set74 | 12,289 | 0.366 | 0.293 | 100 | 162 | finished | step_budget |
| filter | 4,096 | item1k | 12,289 | 5.005 | 4.004 | 113 | 205 | finished | value_size |
| reduce | 4,096 | set74 | 16,386 | 0.293 | 0.293 | 115 | 178 | finished | step_budget |
| reduce | 4,096 | item1k | 16,386 | 4.004 | 4.004 | 130 | 222 | finished | value_size |
| use_each_script | 4,096 | set74 | 8,195 | 0.953 | 0.301 | 404 | 915 | finished | finished |
| use_each_script | 4,096 | item1k | 8,195 | 12.1 | 4.012 | 456 | 1,084 | finished | value_size |
| use_each_program | 4,096 | set74 | 16,385 | 0.594 | 0.301 | 152 | 255 | finished | step_budget |
| use_each_program | 4,096 | item1k | 16,385 | 8.016 | 4.012 | 184 | 315 | finished | value_size |
| map | 16,384 | set74 | 65,537 | 2.375 | 1.203 | 677 | 1,145 | finished | value_size |
| map | 16,384 | item1k | 65,537 | 32.1 | 16.0 | 796 | 1,605 | value_size | value_size |
| filter | 16,384 | set74 | 49,153 | 1.465 | 1.172 | 432 | 722 | finished | value_size |
| filter | 16,384 | item1k | 49,153 | 20.0 | 16.0 | 500 | 1,039 | value_size | value_size |
| reduce | 16,384 | set74 | 65,538 | 1.172 | 1.172 | 490 | 802 | finished | value_size |
| reduce | 16,384 | item1k | 65,538 | 16.0 | 16.0 | 557 | 1,117 | value_size | value_size |
| use_each_script | 16,384 | set74 | 32,771 | 3.810 | 1.203 | 4,485 | 11,800 | finished | value_size |
| use_each_script | 16,384 | item1k | 32,771 | 48.3 | 16.0 | 4,829 | 12,481 | value_size | value_size |
| use_each_program | 16,384 | set74 | 65,537 | 2.375 | 1.203 | 701 | 1,161 | finished | value_size |
| use_each_program | 16,384 | item1k | 65,537 | 32.1 | 16.0 | 832 | 1,564 | value_size | value_size |
| map | 65,536 | set74 | 262,145 | 9.501 | 4.814 | 2,798 | 4,855 | finished | value_size |
| map | 65,536 | item1k | 262,145 | 128.3 | 64.2 | 3,278 | 6,514 | value_size | value_size |
| filter | 65,536 | set74 | 196,609 | 5.859 | 4.688 | 1,777 | 3,279 | finished | value_size |
| filter | 65,536 | item1k | 196,609 | 80.1 | 64.1 | 2,039 | 4,395 | value_size | value_size |
| reduce | 65,536 | set74 | 262,146 | 4.688 | 4.688 | 2,000 | 3,564 | finished | value_size |
| reduce | 65,536 | item1k | 262,146 | 64.1 | 64.1 | 2,256 | 4,592 | value_size | value_size |
| use_each_script | 65,536 | set74 | 131,075 | 15.2 | 4.814 | 172,588 | 324,505 | chain_budget | value_size |
| use_each_script | 65,536 | item1k | 131,075 | 193.4 | 64.2 | 145,925 | 323,999 | value_size | value_size |
| use_each_program | 65,536 | set74 | 262,145 | 9.501 | 4.814 | 2,830 | 5,074 | finished | value_size |
| use_each_program | 65,536 | item1k | 262,145 | 128.3 | 64.2 | 3,386 | 6,410 | value_size | value_size |

## The largest count each budget allows

How each column is worked out:
- *steps*: from each case's step count;
- *memory* and *value*: from their straight lines;
- *time*: from the slower of the two runtimes, which was the browser's in every case. It is interpolated on a power
  curve between the two measured counts either side of the budget. Time past 65,536 items is extrapolated and marked ~.

**At the defaults** (10,000 steps, 1,000 ms, 16 MiB, 1 MiB):

| Case | Item | steps | time | memory | value | **binds** |
|---|---|---:|---:|---:|---:|---|
| map | set74 | 2,499 | 14,456 | 110,361 | 13,614 | steps 2,499 |
| map | item1k | 2,499 | 10,861 | 8,175 | 1,020 | value 1,020 |
| filter | set74 | 3,333 | 22,087 | 178,956 | 13,981 | steps 3,333 |
| filter | item1k | 3,333 | 15,855 | 13,094 | 1,023 | value 1,023 |
| reduce | set74 | 2,499 | 20,108 | 223,695 | 13,981 | steps 2,499 |
| reduce | item1k | 2,499 | 14,906 | 16,367 | 1,023 | value 1,023 |
| use each, script | set74 | 4,998 | 4,298 | 68,798 | 13,614 | time 4,298 |
| use each, script | item1k | 4,998 | 3,884 | 5,422 | 1,020 | value 1,020 |
| use each, program | set74 | 2,499 | 14,294 | 110,361 | 13,614 | steps 2,499 |
| use each, program | item1k | 2,499 | 11,130 | 8,175 | 1,020 | value 1,020 |

**At the ceilings** (1,000,000 steps, 60,000 ms, 256 MiB, 16 MiB):

| Case | Item | steps | time | memory | value | **binds** |
|---|---|---:|---:|---:|---:|---|
| map | set74 | 249,999 | ~731,904 | 1,765,790 | 217,829 | value 217,829 |
| map | item1k | 249,999 | ~589,926 | 130,815 | 16,335 | value 16,335 |
| filter | set74 | 333,333 | ~938,886 | 2,863,311 | 223,696 | value 223,696 |
| filter | item1k | 333,333 | ~808,556 | 209,510 | 16,368 | value 16,368 |
| reduce | set74 | 249,999 | ~904,350 | 3,579,136 | 223,696 | value 223,696 |
| reduce | item1k | 249,999 | ~813,990 | 261,888 | 16,368 | value 16,368 |
| use each, script | set74 | 499,998 | 32,347 | 1,100,777 | 217,829 | time 32,347 |
| use each, script | item1k | 499,998 | 31,967 | 86,763 | 16,335 | value 16,335 |
| use each, program | set74 | 249,999 | ~667,672 | 1,765,790 | 217,829 | value 217,829 |
| use each, program | item1k | 249,999 | ~590,394 | 130,815 | 16,335 | value 16,335 |

**`logic.chain_steps` binds nowhere first.** A script also spends its steps from `logic.chain_steps`, which stayed at
its default of 100,000 in both tables. That allows a script's use each 49,998 items, so with the four budgets at their
ceilings the script at 65,536 sets is refused `chain_budget` (see the results table). At the defaults the step budget
comes before it, and at the ceilings the script's time does (32,347).

**Memory never binds.** A run's peak is at most about three times its largest value: map and both use eaches hold the
list and its result, and the script's use each holds more (see Issue 978). `logic.memory_bytes` is 16 times
`logic.value_bytes`, at both its default and its ceiling.

## Issue 978

It shows, in memory and much more in time. These figures compare the script's use each with the program's use each,
which does the same work.

**Memory: about one more copy of each item stays live for the rest of the run.**
- Peak per 74-byte set: 243.9 bytes against 152.0 (+60%).
- Peak per 1 KB item: 3,093.9 bytes against 2,052.0 (+51%).
- At 65,536 items of 1 KB that is 193.4 MiB against 128.3 MiB, still under the 256 MiB ceiling.
- It changes no limit, since `logic.value_bytes` binds first.

**Time: it grows much faster than the count.** Between 16,384 and 65,536 items its time rises with about the 2.4th
power of the count in the browser (2.6 natively). Every other case rises roughly in proportion to it (between the
1.04th and 1.09th power).

| Items | Script use each | Program use each |
|---:|---:|---:|
| 1,024 sets | 121 ms | 61 ms |
| 16,384 sets | 11.8 s | 1.2 s |
| 65,536 sets, browser | 324.5 s | 5.1 s |
| 65,536 sets, native | 172.6 s | 2.8 s |

This is what binds the script case: 4,298 sets fit in the default's 1,000 ms, before its own step budget's 4,998, and
32,347 fit in the ceiling's 60 s.

Its likely cause, from reading the code and not separately tested: `flow_call_one`
(`crates/capsule-runtime/src/script.rs`) scans every byte slot the run holds after each callee returns, and the callee
frames' slots that issue 978 leaves behind grow with each item.

**Steps alone would favour the script.** Its use each counts 2 steps per item where the program's counts 4, because a
script counts its steps, not the rules they read. On steps alone it would run twice as many items.

## Proposal

**Decided 22 Nov: the owner chose the recommendation below, the step budget: ceiling 249,999, default 2,499.** REQ-0010
point 6 step 2 (revision 5) and ARC-0007 point 3 (revision 3) now say so; the rest of this section is the case as it
was put.

**By the rule as REQ-0010 states it, over every measured case: data.list_items ceiling 16,335 and default 1,020, with
`logic.value_bytes` binding** (16 MiB and 1 MiB).
- Both come from the 1 KB item through map and the use eaches, whose result list is a little larger than their input
  (1,027 bytes per item against 1,025).
- By the straight line, 16,335 sets of 1 KB fit 16 MiB and 16,336 don't; likewise 1,020 and 1,021 against 1 MiB.

For the owner to decide before step 3 writes it into the catalogue:
- **A default of 1,020 is under today's 1,024.** Lifts declares lists of 1,024 (its days, sessions and points: survey
  row D1's "stopped work"). REQ-0010 point 4 refuses a value lower than an app declares, naming the app. So this default
  would refuse Lifts until it declares 1,020 or less.
- **What binds is bytes, not items.** For Lifts' 74-byte set, the same rule gives:
  - a default of 2,499 (`logic.step_budget`, for map's and reduce's 4 nodes per item);
  - a ceiling of 217,829 (`logic.value_bytes`), or 32,347 while issue 978 slows a script's use each.

  A list of large items is refused `value_size` by `logic.value_bytes` whatever its count. A count limit set by 1 KB
  items repeats a check the value budget already makes, and holds back lists of small items that the budgets allow.

**My recommendation, not implemented.**
- Set data.list_items from the step budget, the one limit only a count stands for, using Lifts' set as the measured
  item: **default 2,499 and ceiling 249,999**. Map and reduce take 4 nodes per item, so their 1 + 4n and 2 + 4n steps
  fit inside 10,000 and 1,000,000 at those counts.
- Leave bytes to `logic.value_bytes` and `logic.memory_bytes`.
- Fix issue 978 before a script's use each is allowed past about 32,000 items.

A component with more nodes per item meets `logic.step_budget` sooner, whatever the list limit.

## Not measured, and why

- **Inside Chrome itself.** The browser's runtime ran in Node v22.22.1 (Chrome's V8 engine), not in a page; the brief
  allowed either. Timing in a page would also include the page's own work, which belongs to the app, not the runtime.
- **The app's own JSON work.** The browser times are the `capr_call` only. Not timed: `app/src/runtime.ts`'s
  `JSON.stringify` of the request and `JSON.parse` of the reply, and the store's load and save of a large list.
- **Maps.** data.list_items also bounds a map's entries (survey row D2). Only lists were measured, as the brief names.
- **Other list work.**
  - sort, group, count, find_first, the list functions and records;
  - a reduce that builds a list: each item copies the growing accumulator, so its work grows with the square of the
    count;
  - components larger than 3 or 4 nodes per item. Steps scale with a component's nodes, so a larger one meets
    `logic.step_budget` sooner.
- **The time budget as the runtime enforces it.** `logic.time_budget_ms` reads the recorded clock, which the app doesn't
  give, so it refused nothing; the wall time stands in for it. Time past 65,536 items is extrapolated (marked ~).
- **The exact boundary counts.** They come from the exact straight lines and the counted steps, and the test proves each
  figure is the runtime's own threshold. But no run was made at, for example, exactly 16,335 items.
- **Issue 978's fix**, per the brief: it was measured as it is.

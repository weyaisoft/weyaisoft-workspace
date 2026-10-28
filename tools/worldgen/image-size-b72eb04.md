<!-- trace: BRN-0007 REQ-0024 REQ-0025 ARC-0011 ARC-0014 IMP-0009 IMP-0010 -->
<!-- trace: BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 -->
# App image size and native capacity at b72eb04

Measured compiler `b72eb0425c04db3418e8797f7757abe8125ccb54`, release binary SHA-256 `cd0663ceb64693a8f939a38e1197eeaa646983164ec68ca4da6ed54679cdc229`. Seed `cas-s4`; host `windows-host`, `Windows-11-10.0.26300-SP0`; native run began `2026-10-28T08:38:30Z`. The original capacity JSON survived the interrupted ticket-423 turn. The retry reconstructed the analysis scripts and reran the JSON simulations against the retained, hash-checked images; native timings were not repeated.

At 10,000 capsules, source map entries occupy 53.7% of the image. Default pooling saves 2.6%. Relative body tokens leave 10,000 distinct bodies and grow the image by 1.4%. Plain compression saves much more on this workload. Prefer measuring representative real apps before selecting a token format.

## Byte breakdown

UTF-8 canonical JSON bytes, including the final LF. Each byte belongs to one row. A child owns its key, colon and preceding comma; containers own braces. Source objects (and their keys) are charged to source_map, so all other rows exclude source-map bytes. Declarations are the capsules as written; other_compiled includes expanded text, renderer, capabilities and capsule framing. Setting policy/framing includes every off-policy entry, locks and layer containers. Residual pins are the pins map; graph/port/home rows also contain revision pins. No section is silently dropped.

| Part (exclusive bytes) | 2,000 capsules | 10,000 capsules |
|---|---|---|
| compiled_ports | 177,364 | 795,244 |
| declarations | 1,565,792 | 7,853,487 |
| home_and_family | 214,178 | 1,231,716 |
| image_framing_and_versions | 185 | 185 |
| layer_catalogue_default | 75,858 | 421,853 |
| layer_global_override | 68,744 | 395,274 |
| layer_own | 117,546 | 608,928 |
| layer_personal | 56,185 | 323,383 |
| layer_shared | 51,620 | 297,424 |
| layer_type_default | 54,765 | 315,428 |
| machines | 29,767 | 156,637 |
| other_compiled_and_capsule_framing | 704,800 | 3,607,773 |
| program_graphs | 31,754 | 125,654 |
| residual_pins | 28,333 | 135,003 |
| script_graphs | 104,324 | 513,067 |
| setting_policy_and_framing | 3,122,987 | 16,214,947 |
| source_map | 7,551,520 | 39,429,945 |
| text_table | 207,906 | 960,787 |
| TOTAL | 14,163,628 | 73,386,735 |
| Source entries (count, not bytes) | 97,924 | 508,501 |

## Simulated formats

(a) Store catalogue_default and type_default layers once per canonical type id/version and setting key. The existing declaration type selects the pool, so no new per-capsule pointer is charged. Equal defaults are asserted. The simulation restores all original layers exactly.

(b) A body holds the compiled capsule plus its owned program/script/machine graph, before any personal setting is applied. Extract only declaration.id and declared/compiled home into each {id,location,token} instance; keep all other bytes, including text and provenance. The token is SHA-256 of canonical body JSON. The absolute trial keeps references unchanged. The relative trial changes semantic capsule references to {$relative:[up_count,suffix_segments]} from the dotted capsule id. It leaves catalogue/type names and JSON Pointer paths intact. Typed residual pins identify references inside user values; untyped prose and lookalike data are untouched. Every trial expands back to the exact input image, not merely equal declarations. These experimental hashes are not an implementation of the runtime fingerprint contract REQ-0044.

(c) An app root has declaration.type.id=app. The closure follows compiled source/revision pins, residual pins and declared family, wire, flow, machine, trace and test references. Home edges run both ways to retain owned descendants and ancestors. Graphs stay with their owner; text entries stay if their keys occur in the selected capsule/graph strings. This deliberately conservative static closure does not model runtime subscription or dynamic value-dependent reachability.

(d) Apply (a) and relative (b) independently to each image from (c). The table gives the largest app and the sum of all apps; the latter duplicates common dependencies. The whole-world (a)+(b) row isolates pooling from partitioning. Experimental JSON includes pool/instance/token framing and one LF; it is not claimed valid under the unchanged app-image schema.

| Variant (bytes / bodies where shown) | 2,000 | 10,000 |
|---|---|---|
| Current world | 14,163,628 / 2,000 | 73,386,735 / 10,000 |
| (a) pooled defaults | 13,843,418 / 2,000 | 71,490,858 / 10,000 |
| (b) absolute body refs | 14,481,361 / 2,000 | 74,946,520 / 10,000 |
| (b) relative body refs | 14,403,470 / 2,000 | 74,377,786 / 10,000 |
| (a)+(b), whole world | 14,083,260 / 2,000 | 72,481,909 / 10,000 |
| (c) largest app / bodies | 641,459 / 76 | 647,881 / 77 |
| (c) sum of all app bytes | 6,727,866 | 41,376,983 |
| (d) largest app / distinct bodies | 632,798 / 76 | 638,761 / 77 |
| (d) sum of all app bytes | 6,659,966 | 40,886,002 |
| App roots / union capsules / outside union | 13 / 806 / 1,194 | 72 / 4,927 / 5,073 |

At N=2,000, largest app `wgace7fc38_0.c385.climate.app` has 76 capsules. Per-root sizes and distinct-body counts are in the corresponding tracked analysis JSON.
At N=10,000, largest app `wgace7fc38_1.c2816.climate.app` has 77 capsules. Per-root sizes and distinct-body counts are in the corresponding tracked analysis JSON.

The generator makes unique title keys and literal descriptions, and bodies retain their source provenance. Consequently every body is distinct in both measured worlds, even with relative references. A small synthetic regression does pool two truly equal relative bodies into one. Partitioning is responsible for most of (d)'s apparent saving: capsules outside all app closures still need storage if the whole world must remain available.

## Compression

Node built-in zlib: gzip level 6; Brotli quality 5; no custom dictionary. Each result compresses one complete canonical buffer. (d) means the largest app, not the entire world.

| Representation | N | Raw bytes | gzip bytes | Brotli bytes |
|---|---|---|---|---|
| Current | 2000 | 14,163,628 | 527,276 | 144,135 |
| (d) largest app | 2000 | 632,798 | 27,775 | 9,647 |
| (d) sum of separately compressed apps | 2000 | 6,659,966 | 301,091 | 112,781 |
| (a)+(b) world | 2000 | 14,083,260 | 910,608 | 258,135 |
| Current | 10000 | 73,386,735 | 2,659,825 | 503,633 |
| (d) largest app | 10000 | 638,761 | 27,970 | 9,839 |
| (d) sum of separately compressed apps | 10000 | 40,886,002 | 1,831,786 | 661,766 |
| (a)+(b) world | 10000 | 72,481,909 | 4,446,482 | 1,187,790 |

## Native capacity

One fresh hidden check and one fresh hidden emit per size, serially, including 20,000 and above. The unchanged time.py runner samples the Windows kernel PeakWorkingSetSize every 10 ms. Wall time includes load, check, emit construction/validation, encoding and disk output; world generation is outside the capc process. Filesystem caches are warm and other seats may share the machine. These single observations are not medians. Every capc call exited successfully; input hashes, composition and image hashes are retained in image-capacity-b72eb04.json.

| Capsules | Check s | Check MiB | Emit s | Emit MiB | Image bytes |
|---|---|---|---|---|---|
| 500 | 0.235 | 29.59 | 0.602 | 66.02 | 3,094,665 |
| 1,000 | 0.371 | 42.79 | 1.044 | 119.70 | 6,751,086 |
| 2,000 | 0.676 | 68.70 | 2.031 | 226.02 | 14,163,628 |
| 5,000 | 1.790 | 144.03 | 5.561 | 545.53 | 36,459,351 |
| 10,000 | 6.158 | 270.32 | 18.115 | 1075.40 | 73,386,735 |
| 20,000 | 35.482 | 523.80 | 71.051 | 2137.73 | 147,550,366 |
| 50,000 | 199.940 | 1300.51 | 377.094 | 5328.63 | 370,756,119 |
| 100,000 | 826.808 | 2583.53 | 1500.363 | 10647.85 | 743,341,727 |


Largest completed paired probe: 100,000 capsules. A 200,000-capsule probe was not launched: the conservative max(observed emit peak/N) forecast was 25.79 GiB, against 23.05 GiB free physical memory. Total physical memory was 61.10 GiB. This is a shared-PC admission decision, not a measured hardware maximum or an OOM. The startup-heavy small-world ratio makes this stop conservative. No process was deliberately driven into swap/OOM.

Ordinary least squares over all eight sizes: peak bytes = intercept + slope × capsule count. Memory is approximately linear here; wall time is visibly not. No fitted time curve is used for memory admission.

| Workload | Intercept bytes | Bytes/capsule | R² | Max absolute residual MiB |
|---|---|---|---|---|
| check | 16163218.66 | 26923.4364 | 0.99999291 | 5.134 |
| emit | 13278159.61 | 111508.2675 | 0.99999992 | 1.780 |


The counts below are integer floors of fitted crossings, not experimentally verified exact maxima. The largest directly observed counts below those budgets are shown separately. Check has no token-format saving in this experiment.

| Model | Budget | Fitted capsule count | Largest observed below budget |
|---|---|---|---|
| Check, current or simulated (d) | 1 GiB | 39,280 | 20,000 |
| Emit, current | 512 MiB | 4,695 | 2,000 |
| Emit, current | 1 GiB | 9,510 | 5,000 |
| Emit (d), optimistic estimate | 512 MiB | 18,815 | unmeasured simulation |
| Emit (d), optimistic estimate | 1 GiB | 38,749 | unmeasured simulation |
| Emit (d), encoded-bytes-only estimate | 512 MiB | 5,016 | unmeasured simulation |
| Emit (d), encoded-bytes-only estimate | 1 GiB | 10,175 | unmeasured simulation |


For (d), only image sizes are simulated. Fit B(N), current encoded bytes, across the native observations; fit D(N), largest-app encoded bytes, through the two analyzed sizes. The optimistic model is C(N)+u+v×D(N), where C is full-world check memory and (u,v) fits observed (emit−check) peak against B. Here u=6793144.06 bytes, v=11.369956; D(N)=631307.25+0.745375×N bytes. It assumes all extra emit allocations shrink with the output; retained source-world and checker allocations may prevent that. The encoded-bytes-only model is E(N)−B(N)+D(N), retaining all other current emit memory. B(N)=-850999.19+7439.319207×N. These are sensitivity estimates, not bounds or measured token-emitter performance. The tiny largest-app slope reflects this generator's repeated fixed-size apps and should not be extrapolated to a single growing real app.

The read-only Fork guide wiki/web/low-latency-apps.md states about 60 seconds CPU and 1 GiB module memory per call. Windows native working set is neither Wasm linear memory nor Fork reducer memory; no result here establishes Fork compliance. 512 MiB is the requested comparison budget, not an asserted universal browser limit. Larger native checks also exceed the cited CPU duration in wall time.

## Reproduction and limitations

Build the recorded compiler commit in release mode offline. Then run:

```powershell
node tools/worldgen/image-size.test.mjs
& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B tools/worldgen/capacity.py temp/image-capacity-repro
node tools/worldgen/image-size.mjs temp/image-capacity-repro/image-2000.json tools/worldgen/image-size-b72eb04-2000.json
node tools/worldgen/image-size.mjs temp/image-capacity-repro/image-10000.json tools/worldgen/image-size-b72eb04-10000.json
& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B tools/worldgen/image-report.py
```

capacity.py saves after every successful child and on refusal/failure; --resume requires matching commit, binary, seed and host. It starts with 500, 1,000, 2,000, 5,000, 10,000, 20,000 and 50,000, then doubles while the prior measured peak-per-capsule forecast fits currently free physical and commit memory. It never edits compiler code or schemas. Report regeneration reads the tracked raw JSON, so it does not rerun capc.

Worldgen repeats a small set of valid UI, settings, logic, script, machine and confidential-port templates, with unique ids/title keys and many disconnected copies. Its full type/profile mix is in each native composition record. Real apps may have more sharing, larger literal values, deeper dependency closures, more personal data, or one growing root. Compression benefits from synthetic repetition even when exact token bodies do not. The measurements support a format decision for this workload; they do not establish a product-wide maximum capsule count.

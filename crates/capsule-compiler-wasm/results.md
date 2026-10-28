<!-- trace: BRN-0007 REQ-0024 ARC-0009 ARC-0014 IMP-0010 BRN-0025 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0023 BRN-0024 BRN-0039 BRN-0012 BRN-0038 REQ-0025 -->
# capc as WebAssembly: check and emit

QA's measured run (cap-qa, ticket 426 task 430) of `node crates/capsule-compiler-wasm/harness.mjs` with the wasm
release build, as the lead quoted it for this file. linux-host, where the crate was written, has no wasm32 target, so
these figures weren't re-run there.

- Commit: `beb1478`; host: Windows 10.0.26300 x64, AMD Ryzen 9 9950X3D; Node v26.3.0.
- WebAssembly: `capsule_compiler_wasm.wasm`, 1,478,837 bytes, SHA-256
  `417793fcdb382e520107a5e434cd7ce60b1f5ab803c2976336e2dc0f6a16d79e`.
- Native: capc release, SHA-256 `4cf8f2ca088e0fbab651b35c5f4db9a4fd16bb63c3fbb4ba1401515a279c29e1`.
- Worlds: tools/worldgen `generate.mjs`, seed `cas-s4`; each size includes the installed baseline.

## Parity

Verdicts and image bytes from the wasm module matched native capc's for the valid corpus and for the 500- and
2,000-capsule worlds. The timed emits at 10,000 capsules also matched.

## Timings

Each row is 3 runs, serially; the median. Native is a fresh capc process's wall time (loading the schemas and
baseline from disk, checking and, for emit, writing the image). WebAssembly is one call on a fresh instance in Node
(the module compiled once beforehand), measured after the request is placed in its memory: checking and, for emit,
building the image bytes. Peak memory is the instance's linear memory after the call - wasm memory only grows, so
that is its peak, the request and result included. Native memory isn't measured here; see
tools/worldgen/results-5bfe832.md.

| Capsules | Workload | Native median s | Wasm median s | Wasm / native | Wasm peak MiB | Request MiB | Image bytes | Fork reducer call |
|---:|---|---:|---:|---:|---:|---:|---:|---|
| 500 | check | 0.219 | 0.166 | 0.76 | 18.3 | 1.1 | — | fits: 0.3% of 60 s, 1.8% of 1 GiB |
| 500 | emit | 0.605 | 0.534 | 0.88 | 47.9 | 1.1 | 3094665 | fits: 0.9% of 60 s, 4.7% of 1 GiB |
| 2,000 | check | 0.665 | 0.515 | 0.78 | 45.1 | 2.5 | — | fits: 0.9% of 60 s, 4.4% of 1 GiB |
| 2,000 | emit | 2.032 | 1.990 | 0.98 | 176.3 | 2.5 | 14163628 | fits: 3.3% of 60 s, 17.2% of 1 GiB |
| 10,000 | check | 4.743 | 4.327 | 0.91 | 187.9 | 9.9 | — | fits: 7.2% of 60 s, 18.3% of 1 GiB |
| 10,000 | emit | 16.550 | 21.336 | 1.29 | 861.6 | 9.9 | 73386735 | fits, tight on memory: 35.6% of 60 s, 84.1% of 1 GiB |

For comparison, native check / emit seconds at commit 5bfe832, before ticket 395's faster emitter
(tools/worldgen/results-5bfe832.md): 0.234 / 6.867 at 500, 0.644 / 32.747 at 2,000 and 4.254 / 173.589 at 10,000.

## The Fork's limits

A reducer call has about 60 s of CPU and 1 GiB. The module runs single-threaded, so its wall time
bounds its CPU time from above; "fits" means both the median call and the peak memory are inside those limits.

- 500 and 2,000 capsules: check and emit fit with wide margins on both limits.
- 10,000 capsules: check fits easily. Emit fits but uses about 84% of the memory limit, about 162 MiB short of it,
  so an emit much larger than 10,000 capsules would approach the limit. Time isn't the constraint there: 36% of the
  CPU limit.

Not measured: the Fork's actual runtime and store overhead, and its reducer CPU accounting. These figures come from
Node's WebAssembly engine on the host above, not from a Fork module.

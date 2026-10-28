<!-- trace: BRN-0007 REQ-0024 ARC-0009 ARC-0014 IMP-0010 BRN-0025 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0023 BRN-0024 BRN-0039 BRN-0012 BRN-0038 REQ-0025 -->
# capc as WebAssembly: check and emit (native half only)

Written by `node crates/capsule-compiler-wasm/harness.mjs --native-only`.

- Commit: `unknown`; host: linux 7.0.0-38-generic x64, AMD Ryzen 7 5800X 8-Core Processor; Node v26.3.0.
- Native: `./target/release/capc`, SHA-256 `f3f5579255a15e171c2638bdcc76c30fc6232d223348cef6583a49718221f5e8`.
- WebAssembly: not run here (`--native-only`): this host has no wasm32-unknown-unknown target.
- Worlds: tools/worldgen `generate.mjs`, seed `cas-s4`; each size includes the installed baseline.

## Parity

Not checked: the wasm module wasn't run.

| World | Image bytes | Image SHA-256 |
|---|---:|---|
| valid corpus | 2412365 | `515556cf93cd22664e0c95088af0212bf7bf9f6867218ac499e193b1167ae739` |
| 500 capsules | 3094665 | `4a2399c658c7d5e9001d7d1c10f5cf46fc505a7057fff5e0c42c4aca14b1709e` |
| 2000 capsules | 14163628 | `c7fa9bf8a77814f0e200c109f996920896d8b848904963ef0171be1e7992c1c5` |

## Timings

Each row is 3 runs, serially; the median. Native is a fresh capc process's wall time (loading the schemas and
baseline from disk, checking and, for emit, writing the image). WebAssembly is one call on a fresh instance in Node
(the module compiled once beforehand): the request already in its memory, checking and, for emit, building the
image bytes. Peak memory is the instance's linear memory after the call - wasm memory only grows, so that is its
peak, the request and result included. Native memory isn't measured here; see tools/worldgen/results-5bfe832.md.

| Capsules | Workload | Native median s | Wasm median s | Wasm / native | Wasm peak MiB | Request MiB | Image bytes | Fork reducer call |
|---:|---|---:|---:|---:|---:|---:|---:|---|
| 500 | check | 0.200 | not run | not run | not run | not run | — | not run |
| 500 | emit | 0.577 | not run | not run | not run | not run | 3094665 | not run |
| 2,000 | check | 0.618 | not run | not run | not run | not run | — | not run |
| 2,000 | emit | 1.969 | not run | not run | not run | not run | 14163628 | not run |
| 10,000 | check | 4.357 | not run | not run | not run | not run | — | not run |
| 10,000 | emit | 12.129 | not run | not run | not run | not run | 73386735 | not run |

## The Fork's limits

A reducer call has about 60 s of CPU and 1 GiB. The module runs single-threaded, so its wall time
bounds its CPU time from above; "fits" means both the median call and the peak memory are inside those limits.
Not assessed: the wasm module wasn't run on this host.

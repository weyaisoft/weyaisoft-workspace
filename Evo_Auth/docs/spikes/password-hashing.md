# Password hashing spike: PBKDF2 and the breached-password check on Convex and Node

Run on 14 November 2026 on Windows 11, from `main` at `dc73f53`. It answers the four unmeasured points under review 15 section 2 (`.design/evo-auth-spec-review-15.md`): the hashing scheme (PBKDF2-HMAC-SHA256, 600,000 iterations, WebCrypto) and the Have I Been Pwned range check. The measuring code was throwaway, lives in `temp/spike/` in the spike worktree and is not committed. No Convex account, login or cloud deployment was used: the backend was the pinned local one, listening on 127.0.0.1 only. The only outside requests were five-hex-character range lookups for the made-up password `password123` (the five characters sent were `CBFDA`) plus downloads of the Convex docs and one Node zip.

**Verdict: the ruling holds as written.** Details and one caveat are at the end.

## The four answers

1. **PBKDF2 works everywhere asked.** `crypto.subtle.deriveBits` with PBKDF2 and SHA-256 worked in a Convex HTTP action, in a Convex action in the default runtime, in a Convex action in the Node runtime (`"use node"`), and on Node 26.3. All three Convex places gave the same bytes as Node's own `pbkdf2Sync` for the same password, salt and iteration count (checked on the first 8 bytes at all four iteration counts). Two differences: the default runtime refuses more than about 2 million iterations (see below), and the Node runtime needs Node 22 or 24 installed on the machine that runs the local backend.
2. **600,000 iterations take about 46 ms in Convex's default runtime** (HTTP action 45.8 ms median, action 46.8 ms median, slowest 49.6 ms), **71 ms in a Node-runtime action** (slowest 83.8 ms) and **58 ms on Node 26.3** (slowest 59.2 ms). At least twelve runs each; fifteen at 600,000. These are this PC's speeds, not Convex's hosted machines (see "What the local backend measures").
3. **Nothing in Convex stopped or warned.** No time limit, CPU limit or warning showed at any size up to 50 million iterations (4.7 s in a Node-runtime action). The function log recorded every call as `success` with no warning. The documented limits are 30 minutes for a default-runtime action and 10 minutes for a Node-runtime action, quoted below. One limit is not documented: the default runtime throws `OperationError: too many iterations` above a count between 2,000,000 (worked) and 3,000,000 (refused).
4. **The range API works from all three places.** Node, a Convex HTTP action, a default-runtime action and a Node-runtime action each got status 200 with `Add-Padding: true`, 78 to 85 KB and about 2,000 lines back, in about 41 ms typical and up to 290 ms for a first call. The check found the made-up password in the answer by comparing its other 35 characters locally, with 2,266,677 sightings.

## 1. Where PBKDF2 exists

| Place | Works | Notes |
|---|---|---|
| Node 26.3.0 (plain process) | yes | |
| Convex HTTP action | yes | Always the default runtime. |
| Convex action, default runtime | yes | |
| Convex action, Node runtime (`"use node"`) | yes | Ran on Node 24.22.3 (see below). |

Convex's runtime page lists `crypto`, `CryptoKey` and `SubtleCrypto` for the default runtime (https://docs.convex.dev/functions/runtimes, "Web Crypto APIs"). Every call used `importKey("raw", …, "PBKDF2", false, ["deriveBits"])` then `deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256)`, a 16-byte salt and 256 bits out. `SHA-1` through `crypto.subtle.digest` also worked in all three Convex places (the range check needs it).

**Iteration cap in the default runtime.** 1,000,000, 1,500,000 and 2,000,000 iterations worked in both the HTTP action and the default-runtime action; 3,000,000, 5,000,000, 10,000,000 and 20,000,000 and 50,000,000 failed in both with `OperationError: too many iterations`. The exact cut-off is between 2 and 3 million and was not narrowed further. The Node runtime and Node 26.3 have no such cap here (50,000,000 ran). 600,000 is far under the cap.

**Node runtime on the local backend.** The first deploy failed: `Deployment is not configured to deploy "use node" actions. Node.js v22 or 24 is not installed.` This PC has only Node 26.3. Convex's runtime page says: "We currently support Node.js 22 and 24" and, for self-hosted backends, that the version in `.nvmrc` is used instead of the `convex.json` setting. To measure the Node runtime I unpacked Node 24.22.3 from nodejs.org (`node-v24.22.3-win-x64.zip`, SHA-256 `e612af99…7d9f`, matched the published `SHASUMS256.txt`) into `temp/spike/node24` and put it first on the backend's `PATH` only. So "Node runtime" below means Node 24.22.3, not 26.3. The repository's existing local-backend fixture has no `"use node"` file, so this does not affect it, but any future test that deploys one needs the same step.

## 2. How long a derivation takes

Milliseconds for one 32-byte derivation, each cell median (slowest). Timed inside the function with `performance.now()` around `deriveBits`; `Date.now()` moves during actions and agreed within a millisecond. Runs per cell: 12, except 600,000 with 15. Each place had a warm-up call first.

| Iterations | Node 26.3 | Convex HTTP action | Convex action, default runtime | Convex action, Node runtime (Node 24) |
|---|---|---|---|---|
| 100,000 | 10.0 (10.6) | 7.7 (7.8) | 7.7 (7.8) | 13.7 (13.9) |
| 310,000 | 30.7 (33.5) | 24.2 (25.3) | 23.9 (24.1) | 31.2 (41.9) |
| **600,000** | **58.4 (59.2)** | **45.8 (47.8)** | **46.8 (49.6)** | **71.3 (83.8)** |
| 1,000,000 | 98.0 (106.2) | 76.9 (79.5) | 85.5 (96.2) | 126.9 (135.2) |

Cost is linear in iterations. Fastest single runs at 600,000: 57.9 ms Node, 45.6 ms both default-runtime places, 62.9 ms Node runtime.

Eight default-runtime actions at 600,000 started at once finished in 68 ms in total, each taking 53 to 60 ms: they ran side by side, not one after another. That is this PC's 16 cores; it says nothing about the hosted machine's cores.

Very long derivations, one run each, to look for a limit: 20,000,000 iterations took 1,999 ms on Node 26.3 and 1,905 ms in a Node-runtime action; 50,000,000 took 4,926 ms and 4,703 ms. Both finished with status `success`.

Why the default runtime is faster than Node 26.3 here was not looked into.

## 3. What Convex documents

From https://docs.convex.dev/production/state/limits (read 14 November 2026):

| Item | Documented |
|---|---|
| Convex runtime action execution time | 30 minutes |
| Node runtime action execution time | 10 minutes |
| Concurrent IO operations per function | 1000 ("e.g., a database operation, or a fetch request in an action") |
| Action memory | "Convex runtime: 64 MiB RAM. Node.js runtime: 512 MiB RAM." |
| HTTP action response size | 100 MiB ("There is no specific limit on request size") |
| Concurrent "Convex runtime actions and HTTP actions" (S16 / S256 / D1024 / D2048) | 64 / 512 / 1024 / 2048 |
| Concurrent "Node actions" (same classes) | 64 / 256 / 1024 / 2048 |
| Query/mutation execution time | 1 second (not actions; PBKDF2 must not run in either) |

The page lists no CPU-time cap for actions. The CPU-related line is billing: "Convex runtime: $0.16/GB-hour CPU time" for Business and Enterprise.

From https://docs.convex.dev/functions/runtimes: fetch is available "in Actions only"; "`Date.now()` will return the same result for the entirety of your function's execution" applies to queries and mutations, and the measured actions saw time move. The "too many iterations" cap above is not on either page.

Function log: the backend's log sink recorded one `function_execution` line per call, all `status: "success"` with `error_message: null`. A Node-runtime action reported `memory_used_mb: 512`. Nothing contained the word "warn".

## 4. The range API

Request: `GET https://api.pwnedpasswords.com/range/CBFDA` with `Add-Padding: true`, from each place. Only `CBFDA` left the machine. Eight calls from each place, after the first-run call shown below.

| Place | Status | Size per answer | Lines | Time, median (slowest of 8) | First call after start |
|---|---|---|---|---|---|
| Node 26.3 | 200 | 79.6 to 84.5 KB | 2,025 to 2,151 | 42 ms (103 ms) | 290 ms |
| Convex HTTP action | 200 | 78.4 to 84.6 KB | 1,995 to 2,153 | 41 ms (117 ms) | 304 ms |
| Convex action, default runtime | 200 | 77.9 to 85.2 KB | 1,982 to 2,170 | 41 ms (43 ms) | 41 ms |
| Convex action, Node runtime | 200 | 79.9 to 85.1 KB | 2,033 to 2,167 | 42 ms (119 ms) | 111 ms |

Time is the request plus reading the body, from inside the function. The slow calls are the first one in a fresh process (new connection); the first-call figures depend on what had run before in that backend and are one sample each. The answer's size and line count change from call to call for the same prefix, which fits the padding (random extra entries); I did not count the zero-count lines to confirm it.

## What the local backend measures

The local backend runs on this PC: an AMD Ryzen 9 9950X3D, 16 cores. It is the real Convex backend binary (`precompiled-2026-10-22-1447815`, SHA-256 matching the pin) and the real default runtime, so the answers on what exists, what errors and what the log says are the real ones. The times are this PC's. Convex's hosted machines can be slower per core, share cores between deployments, or cap CPU differently, so read the table as a lower bound on hosted time and the shape (linear, runtime order) as the useful part. The "too many iterations" cap was seen on this backend release; the hosted service may use another value.

## What I could not measure

- Time on Convex's hosted machines (needs a cloud deployment, which this project does not use).
- Where exactly the default runtime's iteration cap sits between 2 and 3 million, and whether hosted Convex has the same one.
- The 30-minute and 10-minute limits themselves, and any CPU limit hosted Convex enforces on long actions: nothing at 50 million iterations (about 5 s) tripped one here.
- Pwned Passwords under load, its rate limits and its behaviour when it is down or slow; I made about forty calls in total, all answered.
- Concurrent derivations beyond eight, or on a machine with fewer cores.

## Can the ruling stand as written?

Yes. PBKDF2-HMAC-SHA256 at 600,000 iterations through WebCrypto exists in every place core has to run, gives the same output in all of them, and takes about 46 ms in Convex's default runtime and 58 ms on Node on this PC, nowhere near any documented limit; the breached-password range request works from a Convex action, an HTTP action and Node. Two things for the author to settle in the design rather than a reason to change it: the default runtime refuses more than about 2 million iterations, so the stored hash should record its iteration count and a future raise stays below that cap (or moves to the Node runtime, which is about 1.5 times slower and needs Node 22 or 24); and hosted timings are unmeasured, so the 600,000 figure should be re-timed on a real hosted deployment before anyone relies on the 46 ms.

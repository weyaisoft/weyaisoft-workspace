# Second factor spike: authenticator codes on Convex and Node, and the test-only QR decoder

Run on 15 November 2026 on Windows 11, from `main` at `ca33dbb2`, Node 26.3.0. It settles the unproven facts under review 16 sections 3 and 12 (`.design/evo-auth-spec-review-16.md`; task IMP-0109, architecture items ARC-0112 and ARC-0113): the authenticator code is RFC 6238 with HMAC-SHA1 through WebCrypto, and core's QR encoder needs a decoder in its tests that never reaches the published packages. The probes were throwaway, live in `temp/spike/` in the spike worktree and are not committed. No Convex account, login or cloud deployment was used: the backend was the pinned local one (`precompiled-2026-10-22-1447815`, its SHA-256 checked against `backend-release.json` before it started), listening on 127.0.0.1 only, started hidden, and stopped at the end of each run. The Convex CLI was the repository's pinned 1.49.0.

**Verdict: review 16 section 3 can stand as written.** One wording point for ARC-0113 is at the end.

## The three answers

1. **HMAC-SHA1 through WebCrypto works in Convex and on Node, and gives every RFC 6238 Appendix B value.** `crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-1" }, false, ["sign"])` then `crypto.subtle.sign` ran in a Convex HTTP action, a Convex action, a Convex query, a Convex mutation (all in the default runtime) and on Node 26.3. All five gave the same six 8-digit values as the RFC and the same six last-six-digit codes. **A query or a mutation can do it too**, so the design is not forced into an action; the design does not need it there anyway, because the route handler (an HTTP action) opens the secret and checks the code, and the storage operation only compares steps (ARC-0112).
2. **One code check (three steps of the window) takes about 0.024 ms in Convex and about 0.096 ms on Node 26.3** on this PC, median of 30 calls that each ran 300 checks. A single check is far below the 1.4 to 2.2 ms a Convex call costs to make, so it is not a figure worth designing around.
3. **Use jsQR 1.4.0 as a development dependency, placed in the repository's root `package.json` and not in core's.** It is decoder only, Apache-2.0, 257 KB (311 KB installed), has no dependencies and no install scripts, and decoded every code an independent encoder made: 72 of 72 across versions 1 to 40 and all eight mask patterns, and the three realistic `otpauth://` URIs. In the root, a packed `@evo-auth/core` neither contains nor lists it; in core's own `package.json` it would be listed (shown below). The other candidate, `qr` 0.7.2, also decoded 72 of 72; the choice is close (see section 3).

## 1. The six vectors

The secret is the ASCII bytes of `12345678901234567890`. The code is the last six digits of the RFC's 8-digit value. The RFC column is from RFC 6238 Appendix B (SHA-1 rows). Every place gave the RFC value exactly.

| Time (s) | Step | RFC 8-digit | 6-digit code | Node 26.3 | Convex HTTP action | Convex action | Convex query | Convex mutation |
|---|---|---|---|---|---|---|---|---|
| 59 | 1 | 94287082 | 287082 | same | same | same | same | same |
| 1111111109 | 37037036 | 07081804 | 081804 | same | same | same | same | same |
| 1111111111 | 37037037 | 14050471 | 050471 | same | same | same | same | same |
| 1234567890 | 41152263 | 89005924 | 005924 | same | same | same | same | same |
| 2000000000 | 66666666 | 69279037 | 279037 | same | same | same | same | same |
| 20000000000 | 666666666 | 65353130 | 353130 | same | same | same | same | same |

"Same" means the place's own output matched the RFC value and the last six digits in the table row. The probe code was the RFC 4226 truncation of the 20-byte HMAC over the step as an 8-byte big-endian counter (the construction ARC-0112 names). The Convex query and mutation were called through the backend's function API with the run's throwaway admin key, so they ran in the real query and mutation runtime, not in `convex-test`. The last row's time is past 2^32 seconds, so it shows the step arithmetic does not wrap at 32 bits; it passed everywhere.

Not run: the Node runtime of Convex (`"use node"`), because this PC has only Node 26.3 and the local backend then refuses such actions (see the password-hashing spike). The design puts the check in an HTTP action, which is always the default runtime.

## 2. Timing

A check is the three steps of the ±1 window: for each of three steps, import the key, sign the 8-byte counter, truncate and compare the six digits in constant time. Time is per check, taken from outside the function, because Convex's own clocks inside a function are too coarse to time something this short: `performance.now()` moved in 0.1 ms steps or not at all (median 0 over 40 runs). So each place was called with 0, 1 and 300 checks per call, 5 warm-up calls and then 30 timed calls each, and the per-check time is (median of 300 minus median of 0) / 300. The query was given a different argument on each call, because Convex appears to return a stored result for a repeated query (a first run without that showed 0.4 ms for every size).

| Place | 0 checks per call (ms) | 300 checks per call (ms) | One check (ms) |
|---|---|---|---|
| Convex HTTP action | 2.218 | 9.696 | 0.025 |
| Convex action | 1.395 | 8.492 | 0.024 |
| Convex query | 1.645 | 8.668 | 0.023 |
| Convex mutation | 1.552 | 8.727 | 0.024 |
| Node 26.3 (in process) | 0.024 | 28.912 | 0.096 |

Medians of 30 calls. The slowest 300-check call was 13 to 17 ms in Convex and 51 ms on Node. On Node, timed inside the process with `performance.now()`, 40 single window checks gave a median of 0.100 ms (fastest 0.063, slowest 0.350). An earlier run of the same probe gave 0.021 to 0.022 ms in Convex (HTTP action, action, mutation) and 0.074 ms on Node, so read the figures as accurate to about 30 percent. A single check measured on its own (1 check minus 0) came out below the call-to-call noise in Convex and is not reported. Why Node is about four times slower per check than Convex's runtime was not looked into; the password spike saw the same direction.

These are this PC's speeds (AMD Ryzen 9 9950X3D, 16 cores), not Convex's hosted machines. The password spike recorded a one-second limit for queries and mutations; a check is tens of thousands of times under it.

## 3. The QR decoder

### What was compared

| | `jsqr` 1.4.0 (a development dependency) | `qr` 0.7.2 (a development dependency) | A small decoder kept under core's test folder |
|---|---|---|---|
| Licence | Apache-2.0 | MIT or Apache-2.0 | core's own (MIT) |
| Size | 257 KB bundle (`dist/jsQR.js`) plus type files; 311 KB installed | about 556 KB installed (it also contains an encoder) | not built |
| Its own dependencies | none | none | none |
| Install scripts | none (its `build` and `test` scripts do not run on install) | none | none |
| Last release | 24 April 2021 | 28 September 2026, released regularly | n/a |
| Decoded the independent encoder's codes | 72 of 72, plus 3 of 3 realistic URIs | 72 of 72, plus 3 of 3 | not tried |

The independent encoder was `qrcode` 1.5.4 (MIT, npm), error correction M, which shares no code with `jsqr` or `qr` and will share none with core's encoder. The 72 cases were random texts of 1, 20, 100, 200, 400, 800, 1,500 and 2,331 bytes (2,331 is version 40's capacity at level M), each with the encoder's automatic mask and each of the eight masks forced, rendered to pixels with a 4-module quiet zone; the automatic-mask cases came out as versions 1, 2, 6, 10, 15, 23, 32 and 40.

### What the recommended one decoded

The recommendation is **`jsqr` 1.4.0, pinned to that exact version**. The `otpauth://` URIs below were encoded by `qrcode` at level M, drawn to pixels (8 pixels a module), and read back by `jsqr`; each text came back byte for byte.

| URI | Length | Version | Modules | Decoded |
|---|---|---|---|---|
| `otpauth://totp/a:b?secret=…` (shortest) | 58 | 4 | 33 | exact |
| `otpauth://totp/Acme:ann@example.com?secret=…&issuer=Acme&algorithm=SHA1&digits=6&period=30` (about 100) | 121 | 7 | 45 | exact |
| `otpauth://totp/My%20Cool%20App:ann.o%27brien%2Btest%40example.com?secret=…&issuer=My%20Cool%20App&algorithm=SHA1&digits=6&period=30` (percent-encoded) | 162 | 9 | 53 | exact |

(The secret in all three is the base32 of the RFC's public test bytes, 32 characters.) The same three were also decoded from an SVG made as core's output will be, a background rectangle and one `<path>` of unit squares: a short helper read the path's squares back into pixels and `jsqr` decoded them to the exact text. That helper is the one piece core's tests must write themselves, about 12 lines, because `jsqr` takes pixel data and not an SVG.

### Why `jsqr`, and why it is a close call

- A decoder the same author writes beside the encoder shares the author's mistakes: a wrong mask rule or a wrong error-correction table would be reproduced on both sides and the test would pass. A third party's decoder is the independent check ARC-0113 asks for. A small decoder that skipped error correction would be about 150 lines (format bits, unmasking, interleaving, byte mode) and would still not check core's error-correction codewords; that estimate is mine, not measured.
- `jsqr` and `qr` both passed everything, so the evidence does not separate them. `jsqr` is decoder only and has been published since 2018; its weakness is that it has had no release since April 2021. `qr` is maintained and dual-licensed MIT or Apache-2.0, but is newer, larger and bundles an encoder too. A frozen, pinned, test-only package does not need updates, and its integrity hash is fixed by the lock file. If the author prefers a maintained package or the MIT licence, `qr` is a drop-in choice; its `decodeQR` takes the same pixel data.
- The Apache-2.0 licence is not a problem for a package that is installed only to run tests and is never part of a tarball. It does need to be named in whatever lists the development licences, if the repository keeps such a list; none was looked for here.

### The packed core stays free of it

`pnpm pack` was run in `packages/core` on this branch (pnpm 10.16 has no `--dry-run`, so the tarball went to a scratch folder and was listed). Core's `files` is `["dist"]`, its `tsconfig.json` includes only `src`, and its `package.json` has no `dependencies`, `devDependencies` or `peerDependencies`. Before this report was written, nothing in `packages/`, `docs/` or the root `package.json` mentioned `jsqr`. Core has no `dist` here (the worktree has no install or build), so the real tarball held only `package.json` and `LICENSE`, and the proof of where the decoder would show up is a copy of core's `package.json` with a stub `dist/index.js`, packed twice:

| Where `jsqr` is added | Tarball contents | Packed `package.json` mentions `jsqr` |
|---|---|---|
| The repository's root `package.json` `devDependencies` (where `vitest`, `jsdom` and the rest already are) | `dist/index.js`, `package.json`, `LICENSE` | no (0 matches) |
| Core's own `package.json` `devDependencies` | same three files | **yes**: `"devDependencies": { "jsqr": "1.4.0" }` |

So the tarball never contains the decoder either way (the test folder is outside `files` and outside the compile), but only the root placement keeps it out of the packed manifest, which is what ARC-0113 says the manifest must never list. Core's tests, which live under `packages/core/test/`, find a root dependency the way they already find `vitest`: Node looks in the parent folders' `node_modules`. The decoder import was not run from `packages/core/test/` here, because nothing was installed in the repository; that resolution is how every existing core test reaches `vitest`.

### The four limits the spec's author added

After the spike started the spec's author ruled that the decoder must be a development dependency only (a decoder kept in the repository is out), under MIT, Apache-2.0 or ISC, pinned to an exact version, and must make no network access. That removes the third column of the comparison table. `jsqr` 1.4.0 meets all four, so the pick stands. `qr` 0.7.2 meets the first three; its network behaviour was not checked.

| Limit | What shows `jsqr` 1.4.0 meets it |
|---|---|
| Development dependency only | It is declared in the repository's root `package.json` `devDependencies`, not in core's; nothing is kept in the repository. The packing table above shows the root placement leaves the tarball and the packed manifest without it. It has no `dependencies`, `peerDependencies` or `optionalDependencies` of its own (checked in its `package.json`). |
| Permissive licence | Apache-2.0: its `package.json` says `Apache-2.0`, the npm lock entry says `Apache-2.0`, and its `LICENSE` file is the Apache License, Version 2.0 text. |
| Exact version | `"jsqr": "1.4.0"` with no `^` or `~`, and the lock file fixes the tarball by integrity hash (`sha512-dxLob7q6…zU/A==`, from the registry file `jsqr-1.4.0.tgz`). The probe folder's own `package.json` used `^1.4.0`; that was only a scratch install, and the version under test was the 1.4.0 the lock file recorded. |
| No network access | Three checks. (a) In the 257 KB bundle there is no `XMLHttpRequest`, `fetch(`, `WebSocket`, `EventSource`, `require(`, `import(`, `node:` or `child_process`; the only URL is `http://en.wikipedia.org/wiki/Bresenham`, inside a comment. (b) At run time every network entry point (`fetch`, `WebSocket`, `XMLHttpRequest`, `EventSource`, `net`, `tls`, `http`, `https`, `dns`, `dgram`) was replaced by a trap that records the call; `jsqr` then decoded the 121-character URI exactly, and the traps recorded 0 calls. (c) The same decode ran under Node 26.3's permission model (`node --permission`, which denies network use), also exact, 0 calls. The one network use is `npm install` fetching the tarball, which is not the decoder running. |

Limits of that proof: the trap list covers Node's network entry points, not every possible way (a native addon could bypass it, but the package has none: it is one JavaScript bundle with no dependencies and no install scripts).

## What I could not check

- Hosted Convex: timings, and whether its runtime allows HMAC-SHA1 (this repository uses the local backend only). The runtime on the local backend is the real default runtime, but the hosted service may differ.
- Convex's Node runtime (`"use node"`), as noted above.
- Any real authenticator app scanning a QR code, and core's own encoder, which does not exist yet: the decoder was proved on a different encoder's output, and the SVG route on an SVG I generated in the shape ARC-0113 describes (one path of dark modules). Core's real SVG may differ in the path syntax, so the helper that turns the path into pixels will need to match it.
- `pnpm check:docs`: it compares two generated configuration pages with the committed ones and needs a built core; it does not read `docs/spikes/`, so it was not run. No repository test suite was run (the brief excludes them).
- Whether a hand-written small decoder is the harder route: not built, so the comparison on it rests on the reasoning above (the ruling above has since excluded it).
- The jsqr import from `packages/core/test/`, as above.

## What came from where

From the npm registry, into their own folders under `temp/spike/`, installed with install scripts turned off: `convex@1.49.0` (the CLI that deploys to the local backend; the version the repository pins), `qrcode@1.5.4` with its 28 dependencies (the independent encoder), `jsqr@1.4.0` and `qr@0.7.2` (the decoders). The backend binary was copied from the main checkout's `temp/local-backend/bin/` after its SHA-256 matched the pin. Nothing about this project or its owner went out in any request. No `.env` file was read. Every process was started hidden, ran on 127.0.0.1 and was stopped when the run ended.

## Can review 16 section 3 stand as written?

Yes. HMAC-SHA1 through WebCrypto runs in every Convex function kind that was tried and on Node 26.3, gives the RFC 6238 Appendix B values to the digit including the step that needs the full 8-byte counter, and costs about a quarter of a millisecond or less per check, so the route handler's check followed by a storage operation that only compares steps (ARC-0112) is sound, and nothing in the design has to change. The QR decoder question has a working answer. One wording point for the author: ARC-0113 says "a development dependency used only by core's tests"; to keep the packed manifest from listing it, it has to be declared in the repository's root `package.json`, not in `packages/core/package.json`, and the check in ARC-0028's packed-manifest step can assert that the packed manifest contains no `jsqr`.

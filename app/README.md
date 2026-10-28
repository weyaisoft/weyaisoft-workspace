<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012 -->
# The CAS app

The React and Vite app that draws the app image (ARC-0012, IMP-0012). For now it's an empty shell, so the renderer
ticket starts from a workspace that builds and tests offline.

## Install, build and test (offline)

Seats have no network, so `vendor/npm` holds every package tarball `package-lock.json` pins, including the
esbuild and Rollup binaries for both Windows x64 and Linux x64 (glibc). From this folder:

```text
npm ci --offline --cache vendor/npm
npm run build
npm test
```

React 18, Vite 7 and Vitest 3 follow the Fork's own React template (SpacetimeDB/templates/chat-react-ts at Fork
build 94), so the Fork's TypeScript SDK can be added later without a React upgrade.

## Changing a dependency

This needs the network, so it's the lead's job: change `package.json`, run `npm install`, then rebuild
`vendor/npm` from the lockfile's `resolved` URLs (`npm cache add <url> --cache vendor/npm`), adding the other
platform's esbuild and Rollup binaries, and update `vendor/LICENSES.md`. Check with `npm ci --offline` in a fresh
copy, on Windows and with `--os linux --cpu x64 --libc glibc`.

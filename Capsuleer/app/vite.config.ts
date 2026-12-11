// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
import { configDefaults, defineConfig } from 'vitest/config'
// trace: REQ-0040
import react from '@vitejs/plugin-react'
import { registryCheck } from './src/registry-check'
// REQ-0013: the local handler for outside calls and secrets (outside-server.ts).
import { outsideCalls } from './outside-server.mjs'

// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0032 TST-0016
// Keep real timers away from builds and browsers; real-timer units run one file at a time while fast units stay parallel.
// Include nested browser files and both screen naming conventions, including future files in those families, and files
// that launch Chrome under another name (test-scheduling.test.mjs fails a unit file that imports Playwright).
const browsers = ['**/*-browser.test.mjs', '**/*-screen.test.mjs', '**/screen-*.test.mjs', 'runtime-edges.test.mjs']
const timers = ['src/float-move.test.tsx', 'src/fold-device.test.tsx',
  'src/fold-store.test.tsx', 'src/live-store.test.tsx', 'src/setting-field-edit.test.tsx', 'src/place-in.test.tsx',
  'src/reset-all.test.tsx', 'src/drag-move.test.tsx', 'src/keep-focus.test.tsx', 'src/make-default.test.tsx',
  'src/bar-size.test.tsx', 'src/command-line.test.tsx', 'src/shown.test.tsx', 'src/live-history.test.tsx',
  'src/file-effects.test.tsx', 'src/map-canvas.test.tsx', 'tailnet-gate.test.mjs']
// Leave room for the shared 10 s async assertions and real waits, even when the machine is loaded.
const unitTestTimeout = 60000
// The store's Convex functions (convex/) run in Convex's edge runtime; their tests use convex-test.
const convex = ['convex/**/*.test.ts']
// A .wasm import gives a compiled WebAssembly.Module, as Convex's bundler does (convex/wasm.ts).
const wasmModule = { name: 'wasm-module', enforce: 'pre' as const,
  load: (id: string) => id.endsWith('.wasm')
    ? `import { readFileSync } from 'node:fs'
export default new WebAssembly.Module(readFileSync(${JSON.stringify(id)}))` : undefined }

export default defineConfig({
  plugins: [react(), registryCheck(), outsideCalls()],
  server: { fs: { allow: ['.', '../capsuleer-schemas', '../target/wasm32-unknown-unknown/release', '../scripts/agent-tool'] } },
  test: {
    environment: 'jsdom', setupFiles: ['./test-setup.mjs'], bail: 1,
    // Issue 642: the run's own temp folder, checked empty and removed at the end; leftovers of dead runs cleared.
    globalSetup: ['./test-temp-run.mjs'],
    // Vitest 3 sizes the shared pool from the root; a project-local maxWorkers is ineffective.
    maxWorkers: 2,
    projects: [
      { extends: true, test: { name: 'unit', testTimeout: unitTestTimeout,
        exclude: [...configDefaults.exclude, ...browsers, ...timers, ...convex], sequence: { groupOrder: 0 } } },
      // Real-timer files run after the unit files, each in its own process. singleFork ran them all in one process
      // with one shared jsdom, which kept every file's memory until the fork passed its 4 GB heap (map-canvas,
      // setting-field-edit, shown, then live-store died at 3.9 GB).
      { extends: true, test: { name: 'timers', include: timers, testTimeout: unitTestTimeout,
        pool: 'forks', sequence: { groupOrder: 1 } } },
      // Browser files keep their parallelism. On Windows in three full loaded runs every failure was afterAll's
      // browser.close() reaching a 10 s hook, with every assertion passing, so the hook patience grows; a loaded
      // sign-off run also exhausted poll and Playwright defaults while loading a second window.
      // Multi-window edits also need longer whole-test patience. Use one timeout, retaining the longest existing
      // screen harness allowance; the browser-only setup shares Playwright patience with screen subprocesses.
      // Product deadlines inside tests and screen-check.mjs keep their limits.
      // A browser file may draw an app the store compiles from its package (lifts-progress-browser.test.mjs), so it
      // loads the store's module as the convex project does.
      { extends: true, plugins: [wasmModule], test: { name: 'browser', include: browsers, testTimeout: 250000,
        setupFiles: ['./test-setup.mjs', './browser-test-setup.mjs'], server: { deps: { inline: ['convex-test'] } },
        hookTimeout: 60000, expect: { poll: { timeout: 60000 } },
        pool: 'forks', sequence: { groupOrder: 2 } } },
      // The store module takes about a second a call on the CAS world. This project does not extend the root config,
      // so it names the shared setup itself (its worker-yield after each test, issue 817).
      { plugins: [wasmModule], test: { name: 'convex', include: convex, environment: 'edge-runtime', testTimeout: 120000,
        setupFiles: ['./test-setup.mjs'],
        server: { deps: { inline: ['convex-test'] } }, sequence: { groupOrder: 3 } } },
    ],
  },
})

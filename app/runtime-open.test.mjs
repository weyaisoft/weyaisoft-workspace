// trace: REQ-0010
// @vitest-environment node
// Issue 1004: opening an image in the browser's runtime takes time in line with the image's size. Before the fix the
// module grew its memory a page or a few at a time, thousands of times an open, and V8 answered each run of growth with
// a full garbage collection of this heap, which holds the parsed image: so the open grew with the image's square.
// CAS's image (13.0 MB) took 4.1 times as long to open as the demo image (6.3 MB), twice its share; with the fix it
// takes about its share (evidence/BRN-0161/budget-measurements.md, Program size (E)). The ratio of the two, not a time,
// is what is checked, so a slower machine changes nothing.
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { expect, test } from 'vitest'
import { loadRuntime } from './src/runtime'

// Where cargo puts the module (`cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release`).
const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'

test('opening an image twice the size takes about twice as long, not four times', async () => {
  const wasm = await readFile(modulePath)
  // Each open in a fresh module, as the app opens a world; the quicker of two, so one pause elsewhere doesn't count.
  const open = async file => {
    const text = await readFile(file, 'utf8'), image = JSON.parse(text)
    let best = Infinity
    for (let i = 0; i < 2; i++) {
      const runtime = await loadRuntime(wasm)
      const started = performance.now()
      runtime.open(image)
      best = Math.min(best, performance.now() - started)
    }
    return { ms: best, bytes: text.length }
  }
  const demo = await open('demo-image.json'), cas = await open('cas-image.json')
  const time = cas.ms / demo.ms, size = cas.bytes / demo.bytes
  // In line with size the two ratios are about equal (0.9 measured); before the fix time ran 2.0 times size.
  expect(time / size, `CAS opened in ${cas.ms.toFixed(0)} ms, the demo in ${demo.ms.toFixed(0)} ms: ${time.toFixed(2)} times as long for ${size.toFixed(2)} times the size`).toBeLessThan(1.5)
}, 120000)

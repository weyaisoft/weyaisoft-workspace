// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 ARC-0012
import { afterEach } from 'vitest'

// Issue 817: vitest 3.2.4 sends its progress updates from the worker to the main process with a fixed 60 s reply
// deadline, and the reply is read by the worker's event loop. A file whose tests are long unbroken synchronous work
// (the store's wasm calls, fake-timer loops that only chain promises) never lets that loop run, so the file passes and
// still ends with 'Timeout calling "onTaskUpdate"'. One real macrotask after each test lets the loop take the reply.
// The timer is captured here, before a test's vi.useFakeTimers() replaces setTimeout. Every project loads this file.
const realSetTimeout = globalThis.setTimeout
afterEach(() => new Promise((resolve) => realSetTimeout(resolve, 0)))

// Node's storage globals can shadow jsdom's storage on newer Node versions.
// trace: REQ-0032 TST-0016
export const ASYNC_UTIL_TIMEOUT = 10000
if (typeof jsdom !== 'undefined') {
  // The unit and timers projects share async assertion patience; product clocks keep their own deadlines.
  const { configure } = await import('@testing-library/dom')
  configure({ asyncUtilTimeout: ASYNC_UTIL_TIMEOUT })
  for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(globalThis, name, { value: jsdom.window[name], configurable: true, writable: true })
  }
}

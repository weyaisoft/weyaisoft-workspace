// trace: BRN-0007 REQ-0022 ARC-0012
// Node's storage globals can shadow jsdom's storage on newer Node versions.
if (typeof jsdom !== 'undefined') {
  for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(globalThis, name, { value: jsdom.window[name], configurable: true, writable: true })
  }
}

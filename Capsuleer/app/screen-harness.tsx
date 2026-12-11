// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0027 REQ-0036 ARC-0012 IMP-0013 TST-0011 TST-0020
// TST-0020's timing fixture (goal 27d): the standard CAS fixture world (cas-image.json) drawn by the real app from a
// store, its values arriving through the live path - the read_world_revision subscription, then the store reads - as they
// do from the Convex store, the image re-emitted after each save as the store does. Only the connection boundary (src/fixtures/live-connection.ts) and the store's HTTP replies
// (src/fixtures/store.ts) are fakes, both in the page. start() picks 50 capsules of the world, those drawn first (CAS's
// first screen draws about 20), each with a setting the store keeps at shared scope and two values known to be valid for
// it (yes and no, or the catalogue default and the capsule's own value), and 10 times a second stores the other value for
// each and raises the world and image revisions, until stop().
import { createRoot } from 'react-dom/client'
import { App } from './src/App'
import { connection } from './src/store-watch'
import { live, watchRevision } from './src/fixtures/live-connection'
import { DB, fakeStore, stored, type ValueDocument } from './src/fixtures/store'
import cas from './cas-image.json'

interface Target { capsule: string; setting: string; values: [unknown, unknown] }
declare global { interface Window { screenHarness?: { start(): Target[]; stop(): void; sent(): number; values(): unknown[]; targets: Target[] } } }

const STORE = `${location.origin}/__store__`
const source = { image: cas, values: [] as ValueDocument[], at: STORE, revision: 1 }
const store = fakeStore(source)
connection.watch = watchRevision
live.latest = { worldRevision: 1n, imageRevision: 1n, imageChanged: 1n }
// The store keeps its emitted image as text and returns it as stored; the fake would serialise the 4.6 MB image again on
// every read, a cost on this page the app never pays, so app_image's reply is built from text serialised once.
const imageText = JSON.stringify(JSON.stringify(cas)), json = { 'Content-Type': 'application/json' }
const fetched = window.fetch.bind(window)
window.fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!url.startsWith(STORE)) return fetched(input, init)
  if (url === `${STORE}/api/query` && typeof init?.body === 'string' && JSON.parse(init.body).path === 'store:app_image')
    return Promise.resolve(new Response(`{"status":"success","value":{"singleton":0,"revision":${store.world.revision},"image":${imageText}},"logLines":[]}`,
      { status: 200, headers: json }))
  return store.fetch(input, init)
}
history.replaceState(null, '', `${location.pathname}?store=${encodeURIComponent(STORE)}&db=${DB}&profile=person.one`)

type Setting = { layers?: Record<string, { store?: string; value?: unknown }> }
const capsules = cas.capsules as unknown as Record<string, { settings?: Record<string, Setting> }>
// The capsule's first setting the store keeps at shared scope that has two distinct values known to be valid.
function toggle(id: string): Target | undefined {
  for (const [setting, entry] of Object.entries(capsules[id]?.settings ?? {})) {
    const layers = entry.layers ?? {}
    if (!Object.values(layers).some(layer => layer.store === 'shared') || !Object.hasOwn(layers.catalogue_default ?? {}, 'value')) continue
    const first = layers.catalogue_default!.value
    let own = first
    for (const layer of ['type_default', 'own']) if (Object.hasOwn(layers[layer] ?? {}, 'value')) own = layers[layer]!.value
    if (typeof first === 'boolean') return { capsule: id, setting, values: [first, !first] }
    if (JSON.stringify(own) !== JSON.stringify(first)) return { capsule: id, setting, values: [first, own] }
  }
}
let sent = 0, timer: ReturnType<typeof setInterval> | undefined
const harness = {
  targets: [] as Target[],
  sent: () => sent,
  // The value last stored for each target, in targets' order.
  values: () => harness.targets.map(t => source.values.find(v => v.capsule === t.capsule && v.setting === t.setting)?.value),
  stop: () => clearInterval(timer),
  start() {
    const drawn = [...new Set([...document.querySelectorAll<HTMLElement>('[data-capsule-id]')].map(e => e.dataset.capsuleId!))].sort()
    const rest = Object.keys(capsules).filter(id => !drawn.includes(id)).sort()
    harness.targets = [...drawn, ...rest].flatMap(id => toggle(id) ?? []).slice(0, 50)
    if (harness.targets.length < 50) throw Error(`only ${harness.targets.length} capsules hold a setting stored at shared scope with two known values`)
    let tick = 0
    timer = setInterval(() => {
      tick++
      source.values = harness.targets.map(t => stored(t.capsule, t.setting, 'shared', t.values[tick % 2], { revision: tick }))
      store.world.revision = tick + 1
      // The store re-emits the image after each save, and a save of values alone leaves its text as it was (#1118).
      live.publish(BigInt(tick + 1), BigInt(tick + 1), 1n)
      sent += harness.targets.length
    }, 100)
    return harness.targets
  },
}
window.screenHarness = harness
createRoot(document.getElementById('root')!).render(<App />)

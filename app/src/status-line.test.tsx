// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 IMP-0015 TST-0013
// #2299 spec. Expected red: the app draws no status line at all, so every positive case finds no
// [data-part="status_line"] element. The negative cases pass on the base (no line is drawn without a
// port, with an empty or missing value, or with the setting off) and guard against a line that ignores them.
// The value comes from the capsule's logic through the runtime (src/runtime.ts, evaluate), never from the image.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import type { AppImage } from './image'
import { schemaDigests } from './schema-digest'
import { setFixed } from './fixtures/compiled'
import { fakeStore, PROFILE, stored, storeQuery, type FakeStore, type ValueDocument } from './fixtures/store'
import { live } from './fixtures/live-connection'
import cas from '../cas-image.json'

const PANEL = 'statusline.panel.main', TWIN = 'statusline.no_status', MESSAGE = 'statusline.panel.main.message'

const runtime = vi.hoisted(() => ({ evaluations: [] as string[] }))
// Only the runtime boundary is replaced. Its evaluate mirrors the real ABI's Evaluation::to_json (an interface
// output named status carries {state: "known", value}), so the value still comes from the capsule's own rule.
vi.mock('./runtime', async original => {
  const actual = await original<typeof import('./runtime')>()
  const run = (machine: string, state: string) => ({ machine, event: null, state, transitions: [], actions: [],
    effects: [], emits: [], failure: null, variables: {} })
  return { ...actual, loadRuntime: async () => ({ open(image: AppImage) {
    const states: Record<string, { instances: Record<string, { state: string }> }> = {}
    return {
      start(machine: string, _inputs: unknown, instance: string) {
        const state = (image as unknown as { machines: Record<string, { initial: string }> }).machines[machine].initial
        ;(states[machine] ??= { instances: {} }).instances[instance] = { state }
        return run(machine, state)
      },
      event(machine: string, _event: string, _inputs: unknown, instance: string) {
        const current = states[machine].instances[instance]
        current.state = current.state === 'hidden' ? 'visible' : current.state === 'visible' ? 'hidden' : current.state
        return run(machine, current.state)
      },
      evaluate(program: string) {
        runtime.evaluations.push(program)
        const rule = Object.values(image.capsules).find(c => c.home?.capsule === program && c.renderer === 'logic_node')
        const value = rule?.declaration.logic?.op?.value
        return { program, values: {}, nodes: 0, wires: 0, verdict: null, emits: [], failure: null,
          outputs: { status: typeof value === 'string' ? { state: 'known', value }
            : { state: 'unknown', reason: 'the status rule has no value' } } }
      },
      state: () => undefined, states: () => ({}), snapshot: () => structuredClone(states), close() {},
    }
  } }) }
})
vi.mock('./module_bindings', async original => {
  const actual = await original<typeof import('./module_bindings')>()
  const fake = await import('./fixtures/live-connection')
  fake.live.tables = actual.tables
  return { ...actual, DbConnection: fake.DbConnection }
})

type Shape = { value?: string; show?: boolean; form?: string; design?: unknown }
// The valid status-line example's two panels, placed under the app: one whose status output is wired from a
// const text rule ("Ready") and one ordinary panel with no status port. The rule's value is the logic's value.
function fixture(shape: Shape = {}): AppImage {
  const image = structuredClone(cas) as unknown as AppImage
  const panel = image.capsules[PANEL]
  panel.home = { capsule: 'cas.app', host: 'contents', revision: 1 }
  setFixed(panel, 'placement.target', 'home'); setFixed(panel, 'placement.order', 90)
  if (shape.form) setFixed(panel, 'placement.display', shape.form)
  if (shape.show !== undefined) setFixed(panel, 'appearance.show_status_line', shape.show)
  if (shape.design !== undefined) setFixed(panel, 'design.parts', shape.design)
  const twin = image.capsules[TWIN]
  twin.home = { capsule: 'cas.app', host: 'contents', revision: 1 }
  setFixed(twin, 'placement.target', 'home'); setFixed(twin, 'placement.order', 91)
  image.text['en-GB']['statusline.twin.title'] = { text: 'Twin' }
  twin.text = { ...twin.text, title_key: 'statusline.twin.title' }
  if (shape.value !== undefined) image.capsules[MESSAGE].declaration.logic!.op!.value = shape.value
  return image
}
function digest(image: AppImage, schema_index: string): AppImage {
  image.built_against = { ...image.built_against, schema_index }
  return image
}
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)
const part = (container: HTMLElement, id = PANEL) =>
  container.querySelector<HTMLElement>(`[data-part="status_line"][data-part-of="${id}"]`)
const heading = (element: HTMLElement) => element.querySelector<HTMLElement>(':scope > .capsule-heading')
const follows = (first: Element, second: Element) => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

let index = ''
beforeEach(async () => {
  runtime.evaluations.length = 0
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  if (!index) index = [...await schemaDigests(fixture())][0]
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

async function draw(image: AppImage) {
  window.history.replaceState(null, '', '/?image=/statusline.json')
  vi.stubGlobal('fetch', vi.fn((input: string) => Promise.resolve(String(input).includes('capsule_runtime_wasm')
    ? new Response(new ArrayBuffer(8)) : new Response(JSON.stringify(digest(image, index))))))
  const view = render(<App />)
  await waitFor(() => expect(at(view.container, PANEL)).not.toBeNull())
  return view
}
async function throughStore(image: AppImage, values: ValueDocument[] = []) {
  const source: FakeStore = { image: digest(image, index), values }
  const fake = fakeStore(source)
  window.history.replaceState(null, '', storeQuery())
  vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) => String(input).includes('capsule_runtime_wasm')
    ? Promise.resolve(new Response(new ArrayBuffer(8))) : fake.fetch(input, init)))
  const view = render(<App />)
  await waitFor(() => expect(at(view.container, PANEL)).not.toBeNull())
  return { ...view, source, fake }
}

// ---------- done 1: the part is drawn, where the form promises, in plain text ----------

test('D1 full: the status output\'s text draws below the body as the capsule\'s status_line part', async () => {
  const { container } = await draw(fixture())
  const panel = at(container, PANEL)!
  const status = part(container)
  expect(status, 'full form draws the status line').not.toBeNull()
  expect(status!.textContent).toBe('Ready')
  expect(status!.children).toHaveLength(0)
  expect([status!.dataset.part, status!.dataset.partOf]).toEqual(['status_line', PANEL])
  const body = at(container, MESSAGE)!
  expect(follows(heading(panel)!, status!), 'below the heading').toBe(true)
  expect(follows(body, status!), 'below the body').toBe(true)
  expect(status!.contains(body), 'not inside the body').toBe(false)
})

test.each([['compact', 'beside or under the title'], ['line', 'in place of the title']] as const)(
  'D1 %s: the status line is drawn %s', async (form, _where) => {
    const { container } = await draw(fixture({ form }))
    const panel = at(container, PANEL)!
    expect(panel.dataset.form).toBe(form)
    const status = part(container)
    expect(status, `${form} draws the status line`).not.toBeNull()
    expect(status!.textContent).toBe('Ready')
    const head = heading(panel)
    if (form === 'compact') {
      // The title is still drawn, and the line sits in the heading or directly under it.
      expect(panel.textContent).toContain('Panel')
      expect((head?.contains(status!) ?? false) || head?.nextElementSibling === status, 'with the title').toBe(true)
    } else {
      // The line takes the title's place: the title text is no longer drawn.
      const titleShown = !!head && !head.hasAttribute('hidden') && head.style.display !== 'none' && !!head.textContent?.includes('Panel')
      expect(titleShown, 'the title is replaced').toBe(false)
      // Where the title was: inside or after the heading, or the capsule's first child when the heading is gone.
      expect((head?.contains(status!) ?? false) || head?.nextElementSibling === status ||
        panel.firstElementChild === status, 'where the title was').toBe(true)
    }
  })

test('D1: design.parts.status_line styles the part', async () => {
  const { container } = await draw(fixture({ design: { status_line: { base: { opacity: 50 } } } }))
  const status = part(container)
  expect(status, 'the design part is drawn').not.toBeNull()
  expect(getComputedStyle(status!).opacity).toBe('0.5')
})

test('D1 edge: a capsule with no status port draws no part and nothing else moves', async () => {
  const { container } = await draw(fixture())
  expect(part(container, TWIN)).toBeNull()
  const twin = at(container, TWIN)!
  expect(heading(twin)?.textContent).toContain('Twin')
  expect(twin.querySelector('[data-part="status_line"]')).toBeNull()
  expect(runtime.evaluations).not.toContain(TWIN)
})

test.each([['an empty', ''], ['a missing', undefined]] as const)(
  'D1 edge: %s status value draws no part', async (_, value) => {
    const image = fixture()
    if (value === undefined) delete image.capsules[MESSAGE].declaration.logic!.op!.value
    else image.capsules[MESSAGE].declaration.logic!.op!.value = value
    const { container } = await draw(image)
    expect(part(container)).toBeNull()
    expect(heading(at(container, PANEL)!)?.textContent).toContain('Panel')
  })

test('D1 edge: appearance.show_status_line off draws no part, and the title and body stay', async () => {
  const { container } = await draw(fixture({ show: false }))
  const panel = at(container, PANEL)!
  expect(part(container)).toBeNull()
  expect(heading(panel)?.textContent).toContain('Panel')
  expect(at(container, MESSAGE)).not.toBeNull()
})

// ---------- done 2: the value comes from the capsule's logic, and follows a live change ----------

test('D2: the value is read from the capsule\'s logic through the runtime, not from the image', async () => {
  const { container } = await draw(fixture())
  expect(part(container)?.textContent).toBe('Ready')
  expect(runtime.evaluations, 'the panel\'s program was evaluated').toContain(PANEL)
})

test('D2: a live value change redraws the line with no reload', async () => {
  const { container, source, fake } = await throughStore(fixture())
  await waitFor(() => expect(part(container)?.textContent).toBe('Ready'))
  source.image = digest(fixture({ value: 'Busy' }), index)
  fake.world.revision = 4
  act(() => live.publish(4n, 4n))
  await waitFor(() => expect(part(container)?.textContent).toBe('Busy'))
})

// ---------- done 3: the stored setting hides and shows it, and a refusal keeps the next layer ----------

test('D3: a personal value hides and shows the line without a reload', async () => {
  const off = stored(PANEL, 'appearance.show_status_line', 'personal', false)
  const { container, fake } = await throughStore(fixture(), [off])
  await waitFor(() => expect(at(container, PANEL)).not.toBeNull())
  expect(part(container)).toBeNull()
  fake.writeValue({ ...off, value: true, revision: 2 })
  act(() => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(part(container)?.textContent).toBe('Ready'))
})

test('D3: a shared value hides the line too', async () => {
  const { container } = await throughStore(fixture(), [stored(PANEL, 'appearance.show_status_line', 'shared', false)])
  await waitFor(() => expect(at(container, PANEL)).not.toBeNull())
  expect(part(container)).toBeNull()
})

test('D3: a refused value shows as the setting\'s error and the next layer\'s value is used', async () => {
  const { container } = await throughStore(fixture(), [stored(PANEL, 'appearance.show_status_line', 'personal', 'yes')])
  await waitFor(() => expect(part(container)?.textContent).toBe('Ready'))
  const panel = at(container, PANEL)!
  const errors = [...panel.querySelectorAll('[role="alert"]')].map(alert => alert.textContent ?? '')
  expect(errors.some(text => text.includes('appearance.show_status_line') && text.includes('ignored'))).toBe(true)
})

// ---------- done 4: assistive technology hears the status, and it is not a focus stop ----------

test('D4: the line is a live region named as the capsule\'s status and takes no focus stop', async () => {
  const { container } = await draw(fixture())
  const status = part(container)
  expect(status, 'the live region is drawn').not.toBeNull()
  const live = status!
  expect(live.getAttribute('role') === 'status' || live.getAttribute('aria-live') === 'polite').toBe(true)
  expect(live.tabIndex).toBe(-1)
  expect(live.hasAttribute('data-focus-stop'), 'not a Tab stop of its own').toBe(false)
})

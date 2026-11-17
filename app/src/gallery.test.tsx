// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 ARC-0012 IMP-0012 IMP-0015 TST-0013
// trace: ARC-0015
// Ticket 2682: CAS's Gallery page draws one capsule in each form, each from its settings and type; plain draws its
// content without its title; and a capsule's count badge is its own int output named count (src/status-line.ts),
// drawn in its heading or beside its icon. The real browser checks are gallery-browser.test.mjs.
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { ImageView } from './App'
import { resolvedSetting, type AppImage, type Capsule } from './image'
import type { BarRuntime } from './bar-runtime'
import { countBadge } from './status-line'
import { setFixed } from './fixtures/compiled'
import cas from '../cas-image.json'
import { machineStub } from './fixtures/machines'

afterEach(cleanup)

const GALLERY = 'cas.pages.showcase', COMPACT = `${GALLERY}.compact`, RUNNING = `${GALLERY}.running`
const image = () => structuredClone(cas) as unknown as AppImage
const runtime = (count: (program: string) => number | undefined): BarRuntime => ({ ready: true, hasBindings: false,
  has: () => false, draw: () => {}, isOpen: () => true, setOpen: () => {}, errorFor: () => undefined, popOut: () => undefined,
  floating: () => false, hasPopOut: () => false, menuEntry: () => {}, ...machineStub(), count })
function draw(source: AppImage, barRuntime?: BarRuntime) {
  const view = render(<ImageView image={source} appId="cas.app" pageId={GALLERY} barRuntime={barRuntime} />)
  return { ...view, at: (id: string) => view.container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)! }
}
const gallery = (source: AppImage) => Object.keys(source.capsules).filter(id => source.capsules[id].home?.capsule === GALLERY).sort()

test('the Gallery draws one capsule in each display form, and the forms follow the settings, not the ids', () => {
  const { at } = draw(image())
  const forms = (ids: string[]) => ids.map(id => at(id).dataset.form)
  const ids = gallery(image())
  expect(new Set(forms(ids))).toEqual(new Set(['full', 'compact', 'icon', 'plain', 'inline', 'control', 'line', 'toolbar']))
  cleanup()
  // Swap the full and plain panels' display settings: each now draws in the other's form.
  const swapped = image(), full = `${GALLERY}.full`, plain = `${GALLERY}.plain`
  const settings = (id: string) => swapped.capsules[id].settings
  ;[settings(full)['placement.display'], settings(plain)['placement.display']] = [settings(plain)['placement.display'], settings(full)['placement.display']]
  const view = draw(swapped)
  expect([full, plain].map(id => view.at(id).dataset.form)).toEqual(['plain', 'full'])
})

test('plain draws its content without its title; full draws both', () => {
  const { at } = draw(image())
  const heading = (id: string) => at(id).querySelector<HTMLElement>(':scope > .capsule-heading')!
  expect([heading(`${GALLERY}.plain`).hidden, heading(`${GALLERY}.full`).hidden]).toEqual([true, false])
  expect(at(`${GALLERY}.plain.text`)).not.toBeNull()
  expect(at(`${GALLERY}.full.text`)).not.toBeNull()
})

test('the count badge is the capsule\'s count output, in its heading in compact and beside its icon', () => {
  const asked: string[] = []
  const counted = runtime(program => { asked.push(program); return program === COMPACT ? 2 : undefined })
  const badge = (element: HTMLElement) => element.querySelector<HTMLElement>('[data-part="count_badge"]')
  const view = draw(image(), counted)
  const compact = view.at(COMPACT)
  expect(compact.dataset.form).toBe('compact')
  expect(badge(compact)?.textContent).toBe('2')
  expect(badge(compact)?.parentElement?.classList.contains('capsule-heading')).toBe(true)
  expect(badge(compact)?.dataset.partOf).toBe(COMPACT)
  // Only a capsule that declares the output asks the runtime for it: the compact and running capsules, and the Run
  // behaviour showcase's drop and queue lines, whose count badge is the row's finished runs (BRN-0130, core 26).
  expect(new Set(asked)).toEqual(new Set([COMPACT, RUNNING, `${GALLERY}.runs.drop.line`, `${GALLERY}.runs.queue.line`]))
  // No other Gallery capsule declares a count output, and here the programs other than the compact one give none.
  expect(view.container.querySelectorAll('[data-part="count_badge"]')).toHaveLength(1)
  cleanup()
  const icon = image()
  setFixed(icon.capsules[COMPACT], 'placement.display', 'icon')
  const drawn = draw(icon, counted).at(COMPACT)
  expect(drawn.dataset.form).toBe('icon')
  expect(badge(drawn)?.previousElementSibling?.getAttribute('role')).toBe('img')
})

test('countBadge draws only a whole number of at least 0 from an int output named count on a type with the part', () => {
  const source = image(), capsule = source.capsules[COMPACT]
  const with_ = (change: (capsule: Capsule, source: AppImage) => void, value: unknown = 2) => {
    const copy = structuredClone(source), target = copy.capsules[COMPACT]
    change(target, copy)
    return countBadge(copy, target, () => value as number)
  }
  expect(countBadge(source, capsule, () => 2)).toBe(2)
  expect(countBadge(source, capsule, () => 0)).toBe(0)
  expect(countBadge(source, capsule, () => undefined)).toBeUndefined()
  for (const value of [-1, 1.5, '2', Number.NaN, 2 ** 53]) expect(with_(() => {}, value), String(value)).toBeUndefined()
  // No count port, an input named count, or a count that isn't an int.
  expect(with_(c => { c.ports = c.ports.filter(port => port.name !== 'count') })).toBeUndefined()
  expect(with_(c => { c.ports.find(port => port.name === 'count')!.direction = 'in' })).toBeUndefined()
  expect(with_(c => { c.ports.find(port => port.name === 'count')!.value_type = { kind: 'text' } })).toBeUndefined()
  // A type without a count_badge part (a rule), or a package type whose parts the image doesn't carry.
  expect(with_(c => { c.declaration.type = { id: 'rule', version: 1 } })).toBeUndefined()
  expect(with_(c => { c.declaration.type = { id: 'acme.panel', version: 1 } })).toBeUndefined()
  // No program of its own.
  expect(with_((_, copy) => { delete (copy as unknown as { programs: Record<string, unknown> }).programs[COMPACT] })).toBeUndefined()
})

// Goal 2 (TST-0013): each lifecycle has its Gallery capsule, set by that capsule's own document, never by its id: the
// protected one, the one that can't be removed, the one that hides without asking, the one that hides for good, the one
// that keeps running while hidden and the transient one. Each other Gallery capsule takes the catalogue's default.
test('the Gallery has one capsule for each lifecycle, each from its own value', () => {
  const source = image()
  const lifecycles: [string, unknown, string][] = [
    ['lifecycle.protected', true, `${GALLERY}.protected`], ['lifecycle.removable', false, `${GALLERY}.unremovable`],
    ['lifecycle.ask_before_remove', false, `${GALLERY}.quiet`], ['lifecycle.restorable', false, `${GALLERY}.final`],
    ['lifecycle.runs_hidden', true, `${GALLERY}.running`], ['lifecycle.transient', true, `${GALLERY}.transient`]]
  for (const [setting, value, id] of lifecycles) {
    const holders = gallery(source).filter(other => resolvedSetting(source, source.capsules[other], setting)?.value === value)
    expect(holders, setting).toEqual([id])
    expect(resolvedSetting(source, source.capsules[id], setting)?.layer, setting).toBe('own')
  }
  // Moved to another capsule, the value takes its lifecycle with it.
  const moved = image()
  setFixed(moved.capsules[`${GALLERY}.full`], 'lifecycle.transient', true)
  expect(gallery(moved).filter(id => resolvedSetting(moved, moved.capsules[id], 'lifecycle.transient')?.value === true))
    .toEqual([`${GALLERY}.full`, `${GALLERY}.transient`])
})

// lifecycle.runs_hidden: the running capsule's count is in its count badge, which isn't announced, never a status line
// announced each second. A capsule watches its timed program only while it draws its status or count, so a step redraws
// that capsule; a capsule not drawn, on another page, watches nothing.
test('the running capsule draws compact, its count badge its program\'s count and no status line', () => {
  const drawn = draw(image(), runtime(program => program === RUNNING ? 7 : undefined)).at(RUNNING)
  expect(drawn.dataset.form).toBe('compact')
  expect(drawn.querySelector('[data-part="count_badge"]')?.textContent).toBe('7')
  expect(drawn.querySelector('[data-part="status_line"]')).toBeNull()
  expect(drawn.querySelector('[aria-live]')).toBeNull()
})

test('only a capsule drawing its status or count watches its program, and a step redraws its badge', () => {
  let value = 1, stamp = 0
  const watched: string[] = [], notifies: (() => void)[] = []
  const watching: BarRuntime = { ...runtime(program => program === RUNNING ? value : undefined),
    watch: (program, notify) => { watched.push(program); notifies.push(notify); return () => {} },
    stamp: program => program === RUNNING ? stamp : 0 }
  const view = draw(image(), watching)
  // The lifetimes capsule (goal 12d), the one that knows where it is (goal 14) and the signals showcase (goal 15) draw
  // their status lines too, as do the compute showcases (lists, numbers, ranges, records; core 28), the state machine's
  // state and the Run behaviour rows (core 26 and 27), each a program with a status or count output.
  const showcases = ['kept', 'where', 'signals', 'lists', 'numbers', 'ranges', 'records', 'machine.state',
    'runs.ask.line', 'runs.drop.line', 'runs.heavy.line', 'runs.long.line', 'runs.queue.line']
  expect(new Set(watched)).toEqual(new Set([COMPACT, RUNNING, ...showcases.map(name => `${GALLERY}.${name}`)]))
  const badge = () => view.at(RUNNING).querySelector('[data-part="count_badge"]')?.textContent
  expect(badge()).toBe('1')
  act(() => { value = 2; stamp = 1; notifies[watched.lastIndexOf(RUNNING)]() })
  expect(badge()).toBe('2')
  cleanup()
  // On Home the Gallery isn't drawn, so nothing watches its programs.
  watched.length = 0
  render(<ImageView image={image()} appId="cas.app" pageId="cas.pages.home" barRuntime={watching} />)
  expect(watched).toEqual([])
})

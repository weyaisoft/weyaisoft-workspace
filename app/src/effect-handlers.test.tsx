// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0041 TST-0026
// Goal 13 (REQ-0041, decision effect_handlers_in_cas): the app carries out what a live machine run hands it through the
// action's fixed handler (src/effect-handlers.tsx). navigate shows a page or focuses a capsule, notice shows its text
// key's words, and request, which needs an approval the app can't give yet, says so and runs nothing.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { BarRuntime, HandedEffect } from './bar-runtime'
import { useEffectHandlers } from './effect-handlers'
import { readImage, type AppImage } from './image'
import { machineStub } from './fixtures/machines'
import type { SignalControls } from './signals'
import cas from '../cas-image.json'

afterEach(() => { cleanup(); history.replaceState(null, '', '/') })
beforeEach(async () => vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto))
const words: Record<string, string> = {
  'app.saved': 'Your report was saved',
  'app.backup': 'Backup finished',
  'app.disk': 'Disk almost full',
  'cas.alert.level.quiet': 'Quiet',
  'cas.alert.level.urgent': 'Urgent',
  'cas.alert.quiet_list': 'Quiet alerts',
  'cas.effect.awaits_approval': "This needs an approval the app can't give yet, so it hasn't run:",
  'cas.effect.cannot_run': "The app can't run this action:",
  'cas.effect.agent_only': "This reads or changes the world's own capsules, which only the agent tool does, so it hasn't run here:",
  'cas.effect.dismiss': 'Dismiss',
  'cas.effect.no_value': "This action was given nothing the app can use, so it hasn't run:",
}
// BRN-0139: each capsule's attention.level, as its own value.
const level = (value: string) => ({ settings: { 'attention.level': { policy: 'on', layers: { own: { value } } } } })
const image = { capsules: { 'app.thing': {}, 'app.other': {}, 'app.calm': level('quiet'), 'app.fire': level('urgent'),
  'app.alarm': level('urgent'), 'app.plain': level('normal') },
  text: { 'en-GB': Object.fromEntries(Object.entries(words).map(([key, text]) => [key, { text }])) } } as unknown as AppImage
const known = (value: string) => ({ state: 'known', value })
const effect = (handler: string, action: string, ports: HandedEffect['ports'], capsule = 'app.thing'): HandedEffect =>
  ({ step: `${action}.step`, action, handler, ports, moves_money: false, needs_approval: handler === 'request', compensation_of: null, capsule })

function setUp(signals?: SignalControls) {
  const takers = new Set<(effect: HandedEffect) => void>()
  const runtime = { onEffect(take: (effect: HandedEffect) => void) { takers.add(take); return () => { takers.delete(take) } } } as unknown as BarRuntime
  const choosePage = vi.fn(), elements = new Map<string, HTMLElement>()
  function Host() {
    const { notices } = useEffectHandlers(runtime, image, 'en-GB', ['app.page'], choosePage, elements, 'app.thing', signals)
    return <div><button type="button" ref={element => { if (element) elements.set('app.thing', element) }}>Thing</button>{notices}</div>
  }
  const view = render(<Host />)
  const hand = (given: HandedEffect) => act(() => { for (const take of [...takers]) take(given) })
  return { view, hand, choosePage, takers }
}

test('a notice shows its text key\'s words until it is dismissed', () => {
  const { hand } = setUp()
  hand(effect('notice', 'notify', { to: known('me'), message: known('app.saved') }))
  expect(screen.getByRole('status')).toHaveTextContent('Your report was saved')
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(screen.queryByRole('status')).toBeNull()
})

test('an alert shows at the attention level of its capsule: urgent first and announced at once, quiet listed unannounced', () => {
  const { hand } = setUp()
  const notify = (message: string, capsule: string) => hand(effect('notice', 'notify', { to: known('me'), message: known(message) }, capsule))
  notify('app.backup', 'app.calm')
  notify('app.saved', 'app.plain')
  notify('app.disk', 'app.fire')
  notify('app.saved', 'app.alarm')
  // Urgent before normal, and urgent alerts in capsule id order (app.alarm before app.fire), whatever came first.
  expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual(['UrgentYour report was saved', 'UrgentDisk almost full'])
  expect(screen.getAllByRole('alert')[1].compareDocumentPosition(screen.getByRole('status')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getByRole('status')).toHaveTextContent('Your report was saved')
  expect(screen.getByRole('status')).not.toHaveTextContent('Urgent')
  // Quiet is in a list below the rest, named but not a live region, so nothing is announced.
  const quiet = screen.getByRole('list', { name: 'Quiet alerts' })
  expect(quiet).toHaveTextContent('QuietBackup finished')
  expect(quiet.closest('[role=status], [role=alert], [aria-live]')).toBeNull()
  expect(screen.getByRole('status').compareDocumentPosition(quiet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('navigate shows the page a capsule is, and focuses any other capsule', () => {
  const { hand, choosePage } = setUp()
  hand(effect('navigate', 'open_capsule', { capsule: known('app.page') }))
  expect(choosePage).toHaveBeenCalledWith('app.page')
  expect(screen.getByRole('button', { name: 'Thing' })).not.toHaveFocus()
  hand(effect('navigate', 'open_capsule', { capsule: known('app.thing') }))
  expect(screen.getByRole('button', { name: 'Thing' })).toHaveFocus()
  expect(screen.queryByRole('status')).toBeNull()
})

test('a request says it awaits an approval and runs nothing, and a handler the app doesn\'t know says it can\'t run', () => {
  const { hand, choosePage } = setUp()
  hand(effect('request', 'vault.post_status', { body: known('hello') }))
  hand(effect('teleport', 'app.beam', {}))
  expect(screen.getAllByRole('status').map(notice => notice.firstChild?.textContent)).toEqual([
    "This needs an approval the app can't give yet, so it hasn't run: vault.post_status",
    "The app can't run this action: app.beam",
  ])
  expect(choosePage).not.toHaveBeenCalled()
})

// Core 29 (BRN-0152): a change effect reads or changes the world's own declarations, which only the agent tool runs.
test('a change effect says only the agent tool runs it and changes nothing here', () => {
  const { hand, choosePage } = setUp()
  hand(effect('change', 'rename', { capsule: known('app.page'), name: known('Plants') }))
  hand(effect('change', 'tree', { root: known('app.thing') }))
  expect(screen.getAllByRole('status').map(notice => notice.firstChild?.textContent)).toEqual([
    "This reads or changes the world's own capsules, which only the agent tool does, so it hasn't run here: rename",
    "This reads or changes the world's own capsules, which only the agent tool does, so it hasn't run here: tree",
  ])
  expect(choosePage).not.toHaveBeenCalled()
})

test('the app stops taking effects once it is gone', () => {
  const { view, takers } = setUp()
  expect(takers.size).toBe(1)
  view.unmount()
  expect(takers.size).toBe(0)
})

test('in the app, a navigate effect shows the page it names and a notice shows on the app root', async () => {
  const takers = new Set<(effect: HandedEffect) => void>()
  const runtime: BarRuntime = { ready: true, hasBindings: false, has: () => false, draw() {}, isOpen: () => false, setOpen() {},
    errorFor: () => undefined, popOut: () => undefined, floating: () => false, hasPopOut: () => false, menuEntry() {}, ...machineStub(),
    onEffect(take) { takers.add(take); return () => { takers.delete(take) } } }
  const { container } = render(<ImageView image={await readImage(structuredClone(cas))} barRuntime={runtime} />)
  const shown = () => [...container.querySelectorAll<HTMLElement>('[data-renderer="page"]')].map(page => page.dataset.capsuleId)
  expect(shown()).toEqual(['cas.pages.home'])
  const hand = (given: HandedEffect) => act(() => { for (const take of [...takers]) take(given) })
  hand(effect('navigate', 'open_capsule', { capsule: known('cas.pages.settings') }))
  await waitFor(() => expect(shown()).toEqual(['cas.pages.settings']))
  // Issue 703: a page an open step shows is a page change in the address, so Back returns from it.
  expect(new URLSearchParams(location.search).get('page')).toBe('settings')
  hand(effect('notice', 'notify', { to: known('me'), message: known('cas.trace.show') }))
  const root = container.querySelector('[data-capsule-id="cas.app"]')!
  expect(root.querySelector('.effect-notice')).toHaveTextContent('Show trace')
})

test('dismissing a notice hands focus to the next notice Dismiss button, and the last one to the app root', () => {
  const { hand } = setUp()
  hand(effect('notice', 'notify', { to: known('me'), message: known('app.saved') }))
  hand(effect('request', 'vault.post_status', {}))
  const [first, second] = screen.getAllByRole('button', { name: 'Dismiss' })
  first.focus()
  fireEvent.click(first)
  expect(second).toHaveFocus()
  fireEvent.click(second)
  expect(screen.getByRole('button', { name: 'Thing' })).toHaveFocus()
  expect(screen.queryByRole('status')).toBeNull()
})

test('a navigate or notice given no usable value, such as a secret, says so and shows nothing of it', () => {
  const { hand, choosePage } = setUp()
  const secret = { state: 'known', value: { secret: { id: 'vault.key' } } }
  hand(effect('navigate', 'open_capsule', { capsule: secret }))
  hand(effect('notice', 'notify', { to: known('me'), message: secret }))
  expect(screen.getAllByRole('status').map(notice => notice.firstChild?.textContent)).toEqual([
    "This action was given nothing the app can use, so it hasn't run: open_capsule",
    "This action was given nothing the app can use, so it hasn't run: notify",
  ])
  expect(choosePage).not.toHaveBeenCalled()
})

// Goal 15 (REQ-0044, decision capsule_signals): on the signals handler, reset_signals makes the capsule it names take new
// baselines and retokenise works its token out again; one given no usable capsule says so, and an action the handler
// doesn't take can't run.
test('reset_signals and retokenise act on the capsule they name', () => {
  const signals = { reset: vi.fn(), retokenise: vi.fn(), refresh: vi.fn(), values: vi.fn() }
  const { hand } = setUp(signals)
  hand(effect('signals', 'reset_signals', { capsule: known('app.thing') }))
  expect(signals.reset).toHaveBeenCalledWith('app.thing')
  hand(effect('signals', 'retokenise', { capsule: known('app.other') }))
  expect(signals.retokenise).toHaveBeenCalledWith('app.other')
  expect(screen.queryByRole('status')).toBeNull()
  hand(effect('signals', 'reset_signals', { capsule: { state: 'secret' } as unknown as HandedEffect['ports'][string] }))
  hand(effect('signals', 'retokenise', { capsule: { state: 'unknown' } as unknown as HandedEffect['ports'][string] }))
  hand(effect('signals', 'reset_signals', { capsule: known('app.missing') }))
  expect(signals.reset).toHaveBeenCalledTimes(1)
  expect(signals.retokenise).toHaveBeenCalledTimes(1)
  const said = () => screen.getAllByRole('status').map(status => status.textContent)
  expect(said()[0]).toContain(`${words['cas.effect.no_value']} reset_signals`)
  expect(said()[1]).toContain(`${words['cas.effect.no_value']} retokenise`)
  expect(said()[2], 'a capsule the image has not got').toContain(`${words['cas.effect.no_value']} reset_signals`)
  hand(effect('signals', 'resample', { capsule: known('app.thing') }))
  expect(said()[3]).toContain(`${words['cas.effect.cannot_run']} resample`)
  // A name every object answers to is not a capsule of the image either.
  hand(effect('signals', 'retokenise', { capsule: known('constructor') }))
  expect(signals.retokenise).toHaveBeenCalledTimes(1)
  expect(said()[4]).toContain(`${words['cas.effect.no_value']} retokenise`)
})

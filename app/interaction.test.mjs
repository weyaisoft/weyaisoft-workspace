// trace: REQ-0023 IMP-0012
// @vitest-environment node
// Goal 28b (issue 577): CAS's Door page through the session layer (src/capsule-machines.ts) against the built .wasm. A
// button's press runs the scripts whose button triggers name it; a switch or value field sets its variable through the
// session, which refuses a value that doesn't fit; an input's value its props take reaches the scripts that start on its
// event, and one they don't take raises nothing; what each changes is read back from the session at once, as the page
// draws it. Device storage is the one boundary replaced.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { beforeAll, expect, test } from 'vitest'
import { loadRuntime } from './src/runtime'
import { startCapsuleMachines } from './src/capsule-machines'
import { LastingHost } from './src/lasting'
import { decimal } from './src/interact'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const P = 'cas.pages.tally', T = `${P}.tonight`
let runtime, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  if (!existsSync(modulePath)) throw Error(`The runtime module isn't built: ${modulePath} is missing.`)
  runtime = await loadRuntime(await readFile(modulePath))
})
const memory = () => { const items = new Map(); return { getItem: k => items.get(k) ?? null, setItem: (k, v) => items.set(k, String(v)) } }
function door(storage = memory()) {
  const lasting = new LastingHost(storage)
  lasting.adopt(undefined)
  return { machines: startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, { lasting }), storage }
}
// Each variable as the control or chip bound to it reads it (input), and the count as the summary line gives it.
const BOUND = { open: `${P}.open`, capacity: `${P}.capacity`, last_guest: `${P}.now.last_chip`, ticket: `${P}.now.ticket_chip`, date: `${P}.now.date_chip` }
const value = (machines, name) => name === 'count' ? machines.status(T).split(' ')[0] : machines.input(BOUND[name], 'value')

test('Check one in and Undo one run the tally script; the count never goes below zero, and the summary follows it', () => {
  const { machines } = door()
  expect(machines.status(T)).toBe('0 in · 120 places left of 120')
  expect(machines.pressed(`${P}.check_in`)).toBe(1)
  machines.pressed(`${P}.check_in`)
  expect(value(machines, 'count')).toBe('2')
  expect(machines.status(T)).toBe('2 in · 118 places left of 120')
  for (let i = 0; i < 3; i++) machines.pressed(`${P}.undo`)
  expect(value(machines, 'count')).toBe('0')
  // A control no script names runs nothing, and says nothing went wrong.
  expect(machines.pressed('cas.pages.showcase.control')).toBe(0)
  expect(machines.scriptFailures).toEqual({})
  machines.close()
})

test('a switch and a value field set their variables; a value that does not fit is refused and changes nothing', () => {
  const { machines, storage } = door()
  machines.setVariable(`${T}.open`, true)
  machines.setVariable(`${T}.capacity`, '80')
  expect(value(machines, 'open')).toBe(true)
  expect(machines.status(T)).toBe('0 in · 80 places left of 80')
  expect(() => machines.setVariable(`${T}.capacity`, 'eighty')).toThrow()
  expect(value(machines, 'capacity')).toBe('80')
  machines.close()
  // Device values outlast the session: a new one on this device starts from them.
  const again = door(storage).machines
  expect(value(again, 'open')).toBe(true)
  expect(value(again, 'capacity')).toBe('80')
  again.close()
})

test('each input event reaches its script: a name checks a guest in, a group adds its size, a choice and a date are kept', () => {
  const { machines } = door()
  // Each input reaches only the scripts that name it (issue 584), not the examples' own input scripts.
  expect(machines.enter(`${P}.add.guest`, 'Ana Ruiz')).toBeUndefined()
  expect(machines.enter(`${P}.add.group`, '4')).toBeUndefined()
  expect(machines.enter(`${P}.add.ticket_type`, 'concession')).toBeUndefined()
  expect(machines.enter(`${P}.add.date`, '2026-11-20')).toBeUndefined()
  expect([value(machines, 'last_guest'), value(machines, 'count'), value(machines, 'ticket'), value(machines, 'date')])
    .toEqual(['Ana Ruiz', '5', 'concession', '2026-11-20'])
  // Group size takes whole numbers from 1 (its props whole and min "1"); the engine refuses anything else, whatever the
  // field sends, and raises nothing. A choice the input doesn't list and a date that isn't one are refused the same way.
  expect(['2.5', '0', '-3', 'four'].map(v => machines.enter(`${P}.add.group`, v))).toEqual(['not_whole', 'below', 'below', 'not_number'])
  expect(machines.enter(`${P}.add.ticket_type`, 'vip')).toBe('not_choice')
  expect(machines.enter(`${P}.add.date`, '2026-02-30')).toBe('not_date')
  expect([value(machines, 'count'), value(machines, 'ticket'), value(machines, 'date')]).toEqual(['5', 'concession', '2026-11-20'])
  expect(machines.scriptFailures).toEqual({})
  // Raised past the engine's check, a date that isn't one is refused by the runtime and shows on the input that sent it.
  machines.raise('input.date', { capsule: `${P}.add.date`, value: '2026-02-30' }, true)
  expect(value(machines, 'date')).toBe('2026-11-20')
  expect(Object.keys(machines.scriptFailures)).toEqual([`${P}.add.date`])
  machines.close()
})

test('an input event reaches only the scripts that name its input, in this app or another', () => {
  const { machines } = door()
  // Door's guest name runs Door's tally script and not the examples' input.text script, nor Door's own group script.
  expect(machines.raise('input.text', { capsule: `${P}.add.guest`, value: 'Ana Ruiz' }, true)).toBe(1)
  expect([value(machines, 'last_guest'), value(machines, 'count')]).toEqual(['Ana Ruiz', '1'])
  // The examples' guest field (another app's text input) runs only its own script, and Door's count stays.
  expect(machines.raise('input.text', { capsule: 'tally.guest', value: 'Bo' }, true)).toBe(1)
  expect([value(machines, 'last_guest'), value(machines, 'count')]).toEqual(['Ana Ruiz', '1'])
  // Shopping's item name (another app on the same image) runs Shopping's script, not Door's: Last in stays.
  expect(machines.raise('input.text', { capsule: 'shop.pages.list.form.item', value: 'Milk' }, true)).toBe(1)
  expect([value(machines, 'last_guest'), value(machines, 'count')]).toEqual(['Ana Ruiz', '1'])
  // Door's group size runs only the script listening to it.
  expect(machines.raise('input.number', { capsule: `${P}.add.group`, value: '3' }, true)).toBe(1)
  expect(value(machines, 'count')).toBe('4')
  expect(machines.scriptFailures).toEqual({})
  machines.close()
})

test('what a person types for a number becomes a Decimal string, or nothing', () => {
  expect(['12', ' 3.50 ', '+007', '1,200', '-0', '.5', '-2.25'].map(decimal)).toEqual(['12', '3.5', '7', '1200', '0', '0.5', '-2.25'])
  expect(['', 'four', '1.2.3', '1e3', '0.1234567891', '--1'].map(decimal)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined])
})

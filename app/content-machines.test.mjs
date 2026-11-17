// @vitest-environment node
// trace: REQ-0023 ARC-0012 IMP-0012
// Goal 28a: CAS's Wholesale page reads its content through the runtime session against the built .wasm. The table's rows
// come from a shared variable, the chart's from a program's output, and selecting a row raises table.row_selected into
// the page's script, whose write the summary's placeholder then reads.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { beforeAll, expect, test } from 'vitest'
import { loadRuntime } from './src/runtime'
import { startCapsuleMachines } from './src/capsule-machines'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const TABLE = 'cas.pages.wholesale.table', CHART = 'cas.pages.wholesale.channels', SUMMARY = 'cas.pages.wholesale.summary'
let runtime, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  if (!existsSync(modulePath)) throw Error(`The runtime module isn't built: ${modulePath} is missing.`)
  runtime = await loadRuntime(await readFile(modulePath))
})

test('a table reads its variable, a chart its program output, and a selected row reaches the text through the script', () => {
  const machines = startCapsuleMachines(runtime, cas)
  try {
    const rows = machines.input(TABLE, 'rows')
    expect(rows).toHaveLength(18)
    expect(rows[0]).toMatchObject({ order: 'AR-1142', cafe: 'Hollin & Pike', status: 'awaiting_payment', bags: 24, priority: true })
    const months = machines.input(CHART, 'rows')
    expect(months).toHaveLength(12)
    expect(months[11]).toEqual({ month: '2026-10-01', wholesale: '30940', online: '7260', cafe: '11220' })
    expect(machines.input(SUMMARY, 'bags')).toBe(574)
    expect(machines.input(SUMMARY, 'selected')).toBe('none')
    expect(machines.input(SUMMARY, 'nothing')).toBeUndefined()
    // The image also compiles the schema examples, whose own selection script starts on the event too, from its own
    // table (issue 584): a row of Wholesale's table runs only Wholesale's script, and a row of the examples' table runs
    // only theirs and leaves Wholesale's selection alone.
    expect(machines.raise('table.row_selected', { capsule: TABLE, row: 3, key: 'AR-1139' })).toBe(1)
    expect(machines.scriptFailures).toEqual({})
    expect(machines.input(SUMMARY, 'selected')).toBe('AR-1139')
    expect(machines.raise('table.row_selected', { capsule: 'sales.table', row: 0, key: 'A-1' })).toBe(1)
    expect(machines.scriptFailures).toEqual({})
    expect(machines.input(SUMMARY, 'selected')).toBe('AR-1139')
  } finally { machines.close() }
})

test('#742: a table reads a variable written as of a day with its dates moved to the day it is read', () => {
  const image = structuredClone(cas)
  const held = image.capsules['cas.pages.wholesale.orders'], orders = held.declaration.logic.op
  // As capc writes it: in the declaration and in the compiled op beside it.
  orders.as_of = held.execution.op.as_of = { date: '2026-11-12', zone: 'UTC' }
  // Read on 1 Dec 2026, nineteen days after the day the orders were written for.
  const machines = startCapsuleMachines(runtime, image, 'en-GB', image, {}, { now: () => Date.UTC(2026, 11, 1, 12) })
  try {
    const rows = machines.input(TABLE, 'rows')
    expect(rows[0]).toMatchObject({ order: 'AR-1142', placed: '2026-12-01' })
    expect(rows.map(r => r.placed)).toEqual(orders.value.map(r => new Date(Date.parse(`${r.placed}T00:00Z`) + 19 * 86400000).toISOString().slice(0, 10)))
    expect(machines.input(SUMMARY, 'bags')).toBe(574)
  } finally { machines.close() }
})

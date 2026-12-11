// trace: REQ-0015 TST-0009
// REQ-0015: the app's side of branches of the world. At an address on a branch (&branch=) every read of the world is the
// branch's and every change set is saved on it, never in the shared world; a rollback and a command that asks for effects
// aren't made there. History's Branches section (src/branches.tsx) lists the open branches with their diff in words from
// the text catalogue, and Promote and Discard ask the store, showing what it said; a branch that can't be promoted says
// why and offers no Promote. The store is a fake that answers Convex's HTTP API and records each call.
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { BranchContext, Branches, branchLabel, diffLines, withheldLines, type BranchView } from './branches'
import { callStore, storeAddress, type BranchDiff, type BranchSummary } from './store'
import { said } from './words'

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs() })
const STORE = 'http://127.0.0.1:3000'
const at = (extra = '') => storeAddress(new URLSearchParams(`store=${encodeURIComponent(STORE)}&db=capsules&profile=owner${extra}`))!

// A store that answers each call from `answer`, recording its path, route and arguments.
function fake(answer: (name: string, args: Record<string, unknown>) => unknown) {
  const calls: { name: string; route: string; args: Record<string, unknown> }[] = []
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { path: string; args: Record<string, unknown>[] }
    const name = body.path.replace(/^store:/, ''), args = body.args[0]
    calls.push({ name, route: new URL(url).pathname, args })
    let value: unknown
    try { value = answer(name, args) } catch (error) {
      return new Response(JSON.stringify({ status: 'error', errorMessage: 'refused', errorData: (error as Error).message }), { status: 560 })
    }
    return new Response(JSON.stringify({ status: 'success', value: value ?? null }), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  return { calls, fetcher: fetcher as unknown as (input: string, init: RequestInit) => Promise<Response> }
}

test('&branch= names a branch of the world, a whole number from 1; anything else is refused before any request', () => {
  expect(at('&branch=3')).toMatchObject({ branch: 3 })
  expect(at()).not.toHaveProperty('branch')
  for (const bad of ['0', '-1', '1.5', 'x', '']) expect(() => at(`&branch=${bad}`), bad).toThrow(said('cas.store.address.branch', { branch: JSON.stringify(bad) }))
})

test('on a branch the world is read from the branch and every change set is saved on it, never in the shared world', async () => {
  vi.stubEnv('VITE_CAS_STORE_KEY', 'k'.repeat(64))
  const store = fake(name => name === 'read_branch_revision' ? { singleton: 0, world_revision: 9, image_revision: 9 } : null)
  const branch = at('&branch=4')
  await callStore(branch, 'app_image', {}, store.fetcher)
  await callStore(branch, 'setting_values', { capsule: null, person: 'owner' }, store.fetcher)
  await callStore(branch, 'history', { limit: 5, person: 'owner' }, store.fetcher)
  await callStore(branch, 'read_world_revision', {}, store.fetcher)
  const set = JSON.stringify({ schema: 'capsuleer/change-set@1', id: 'person.rename', base_world_revision: 9 })
  await callStore(branch, 'apply_change_set', { name: 'person.rename', change_set: set }, store.fetcher)
  await callStore(branch, 'apply_command', { name: 'command', change_set: set, profile: 'owner', requests: '[]' }, store.fetcher)
  await callStore(branch, 'undo_change_set', { revision: 9, profile: 'owner' }, store.fetcher)
  expect(store.calls.map(c => [c.name, c.route, c.args])).toEqual([
    ['branch_read', '/api/query', { branch: 4, op: 'app_image', args: {}, key: 'k'.repeat(64) }],
    ['branch_read', '/api/query', { branch: 4, op: 'setting_values', args: { capsule: null, person: 'owner' }, key: 'k'.repeat(64) }],
    ['branch_read', '/api/query', { branch: 4, op: 'history', args: { limit: 5, person: 'owner' }, key: 'k'.repeat(64) }],
    ['read_branch_revision', '/api/query', { branch: 4, key: 'k'.repeat(64) }],
    ['branch_apply', '/api/mutation', { branch: 4, name: 'person.rename', change_set: set, key: 'k'.repeat(64) }],
    ['branch_apply', '/api/mutation', { branch: 4, name: 'command', change_set: set, key: 'k'.repeat(64) }],
    ['branch_undo', '/api/mutation', { branch: 4, revision: 9, profile: 'owner', key: 'k'.repeat(64) }],
  ])
  // A command that asks for effects, and a rollback, aren't made on a branch: nothing is sent.
  const sent = store.calls.length
  await expect(callStore(branch, 'apply_command', { name: 'command', change_set: set, profile: 'owner', requests: '[{"effect":"notify"}]' }, store.fetcher))
    .rejects.toThrow(said('cas.branch.no_requests'))
  await expect(callStore(branch, 'rollback_plan', { revision: 1, capsules: [], change_set: '{}' }, store.fetcher)).rejects.toThrow(said('cas.branch.not_here'))
  expect(store.calls).toHaveLength(sent)
  // Off a branch the same calls are the shared world's.
  await callStore(at(), 'app_image', {}, store.fetcher)
  expect(store.calls.at(-1)?.name).toBe('app_image')
})

test("the person's own working state, saved on a branch's view, is the shared world's, at its revision", async () => {
  const store = fake(name => name === 'read_world_revision' ? { singleton: 0, world_revision: 7, image_revision: 7 } : null)
  const branch = at('&branch=4')
  await callStore(branch, 'person_state', { profile: 'owner', capsule: null }, store.fetcher)
  const fold = { schema: 'capsuleer/change-set@1', id: 'state.owner', made_by: { kind: 'person', id: 'owner' }, base_world_revision: 9, check_only: false,
    put: [], delete: [], text: {}, state: [{ capsule: 'blank.first', field: 'folded', profile: 'owner', value: true, replaces_revision: null }] }
  await callStore(branch, 'apply_change_set', { name: 'state.owner', change_set: JSON.stringify(fold) }, store.fetcher)
  expect(store.calls.map(c => c.name)).toEqual(['person_state', 'read_world_revision', 'apply_change_set'])
  expect(JSON.parse(store.calls[2].args.change_set as string)).toEqual({ ...fold, base_world_revision: 7 })
  // A change set that changes the world as well goes on the branch.
  const both = { ...fold, text: { 'en-GB': { 'blank.first.title': 'Hi' } } }
  await callStore(branch, 'apply_change_set', { name: 'person.rename', change_set: JSON.stringify(both) }, store.fetcher)
  expect(store.calls.at(-1)).toMatchObject({ name: 'branch_apply', args: { branch: 4, change_set: JSON.stringify(both) } })
})

const branch = (id: number, extra: Partial<BranchSummary> = {}): BranchSummary =>
  ({ id, made_by: { kind: 'agent', id: 'claude' }, base: 41, made_ms: 0, changes: 2, edited_ms: 5, ...extra })
const diff: BranchDiff = { branch: { changes: 2 }, revision: 43, refused: null,
  capsules: [{ id: 'blank.reading-log', title: 'Reading log', change: 'made', fields: [] }, { id: 'blank.app', title: 'Blank', change: 'changed', fields: ['placement.order'] }],
  values: [{ capsule: 'blank.app', title: 'Blank', setting: 'layout.width', scope: 'shared', change: 'set', value: 1111, secret: false },
    { capsule: 'blank.app', title: 'Blank', setting: 'web.key', scope: 'shared', change: 'changed', value: null, secret: true }],
  text: [{ locale: 'en-GB', key: 'blank.reading-log.title', change: 'added', value: 'Reading log' }] }

test('a branch\'s name and diff are said in the text catalogue\'s words', () => {
  expect(branchLabel(branch(3))).toBe("claude (agent)'s branch 3")
  expect(diffLines(diff)).toEqual(['Made Reading log (blank.reading-log)', 'Changed Blank (blank.app): placement.order',
    'Set layout.width on Blank (blank.app) to 1111', 'Changed web.key on Blank (blank.app) to a secret, kept hidden',
    'Added text blank.reading-log.title: Reading log'])
})

// Issue 1056: types, the person's own state and lasting values are said too, a secret's value kept hidden; what the diff
// withholds is said as why, and Promote isn't offered.
test('a branch\'s types, state and lasting values are said, and what it withholds stops Promote', async () => {
  const more: BranchDiff = { ...diff, capsules: [], values: [], text: [],
    types: [{ id: 'noticeboard', title: 'Panel', change: 'added', version: 1 }, { id: 'blank.card', title: null, change: 'changed', version: 3 }],
    state: [{ capsule: 'blank.app', title: 'Blank', field: 'folded', change: 'set', value: true, secret: false },
      { capsule: 'blank.vault', title: null, field: 'open', change: 'removed', value: null, secret: true }],
    lasting: [{ variable: 'blank.count', title: null, instance: '', scope: 'world', change: 'changed', value: 4, secret: false },
      { variable: 'blank.pin', title: null, instance: '', scope: 'person', change: 'set', value: null, secret: true }] }
  expect(diffLines(more)).toEqual(['Added type Panel (noticeboard)', 'Changed type blank.card to version 3', 'Set your folded on Blank (blank.app) to true',
    'Removed your open on blank.vault', 'Changed the value of blank.count for everyone to 4', 'Set the value of blank.pin for you to a secret, kept hidden'])
  const withheld: BranchDiff = { ...more, withheld: [{ change: 1, kind: 'catalogues', reason: 'release' }, { change: 2, kind: 'set', reason: 'personal' },
    { change: 2, kind: 'later', reason: 'unknown' }] }
  expect(withheldLines(withheld)).toEqual(['Change 1 steps the setting catalogue, which comes only with a CAS release, so this branch can\'t be promoted.',
    'Change 2 writes someone else\'s own values, which you can\'t see, so this branch can\'t be promoted.',
    'Change 2 holds a kind of change this list can\'t show (later), so this branch can\'t be promoted.'])
  const store = fake(name => name === 'branch_diff' ? withheld : null)
  shown({ list: [branch(3)], show: vi.fn() }, store)
  expect(await screen.findByText('Added type Panel (noticeboard)')).toBeInTheDocument()
  expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(withheldLines(withheld))
  expect(screen.getByRole('button', { name: "Promote claude (agent)'s branch 3 into the shared world" })).toBeDisabled()
})

function shown(view: BranchView, store: ReturnType<typeof fake>) {
  vi.stubGlobal('fetch', store.fetcher)
  return render(<BranchContext.Provider value={view}><Branches address={at()} locale="en-GB" revision={41} /></BranchContext.Provider>)
}

test('History lists each branch with its diff; Promote and Discard ask the store and say what came of it', async () => {
  const store = fake(name => name === 'branch_diff' ? diff : name === 'promote_branch' ? [42, 43] : null)
  const show = vi.fn()
  shown({ list: [branch(3)], show }, store)
  expect(await screen.findByText('Made Reading log (blank.reading-log)')).toBeInTheDocument()
  expect(screen.getByText("claude (agent)'s branch 3")).toBeInTheDocument()
  expect(store.calls[0]).toMatchObject({ name: 'branch_diff', args: { branch: 3, locale: 'en-GB', person: 'owner' } })
  fireEvent.click(screen.getByRole('button', { name: "Show claude (agent)'s branch 3 as it would look" }))
  expect(show).toHaveBeenCalledWith(3)
  fireEvent.click(screen.getByRole('button', { name: "Promote claude (agent)'s branch 3 into the shared world" }))
  expect(await screen.findByText("claude (agent)'s branch 3 promoted: revisions 42 to 43, listed below.")).toBeInTheDocument()
  expect(store.calls.find(c => c.name === 'promote_branch')).toMatchObject({ route: '/api/mutation', args: { branch: 3, profile: 'owner', changes: 2 } })
  fireEvent.click(screen.getByRole('button', { name: "Discard claude (agent)'s branch 3" }))
  expect(await screen.findByText("claude (agent)'s branch 3 discarded; the shared world is as it was.")).toBeInTheDocument()
  expect(store.calls.find(c => c.name === 'discard_branch')).toMatchObject({ args: { branch: 3, profile: 'owner' } })
})

test('a branch that conflicts says why, naming the capsule, and offers no Promote; a refused promote shows the store\'s reasons', async () => {
  const report = JSON.stringify({ refusals: [{ code: 'R_BRANCH_CONFLICT', capsule: 'blank.app', message: 'blank.app changed in the shared world at revision 42, after this branch began at revision 41' }] })
  const store = fake(name => {
    if (name === 'branch_diff') return { ...diff, revision: null, refused: report, capsules: [], values: [], text: [] }
    if (name === 'promote_branch') throw Error(report)
    return null
  })
  shown({ list: [branch(3), branch(4, { id: 4, made_by: { kind: 'person', id: 'owner' }, changes: 0 })], show: vi.fn() }, store)
  expect(await screen.findAllByText('Can\'t be promoted as it stands. R_BRANCH_CONFLICT: blank.app changed in the shared world at revision 42, after this branch began at revision 41'))
    .toHaveLength(2)
  for (const name of ["Promote claude (agent)'s branch 3 into the shared world", "Promote owner's branch 4 into the shared world"])
    expect(screen.getByRole('button', { name })).toBeDisabled()
  await waitFor(() => expect(store.calls.filter(c => c.name === 'branch_diff')).toHaveLength(2))
})

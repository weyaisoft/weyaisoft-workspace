// trace: REQ-0005 ARC-0003 IMP-0004
// IMP-0004: the agent tool's sight operations (scripts/agent-tool/sight.ts) through callTool, as the MCP server calls
// them. positions reads a box map shots.mjs saved from the walkthrough on the blank world (fixtures/walkthrough-boxes.json:
// Viewport filling the screen, banner holding tabs/nav, main centring app 1 at 300x200 and app 2 side by side); the
// camera, a browser, is the boundary handed in. tree reads the bundled CAS image as the store's app_image gives it.
// Each is the operation the change handler runs for a tool script's effect (REQ-0007); running it from its script, in
// the runtime against a store's image, is app/convex/agent-tool.test.ts's.
import { expect, test } from 'vitest'
// tools.ts first: it imports sight.ts for OPERATIONS, and the two import each other.
import { callOperation as callTool, type Store } from '../../scripts/agent-tool/tools.ts'
import { positions, tree, type BoxMap, type Camera, type Image } from '../../scripts/agent-tool/sight.ts'
import walkthrough from './fixtures/walkthrough-boxes.json'
import cas from '../cas-image.json'
import skillsGroup from '../../packages/agent/agent.claude.skills.json'
import buildSkill from '../../packages/agent/agent.claude.skills.build.json'
import agentText from '../../packages/agent/text.en-GB.json'

const storeOf = (image: unknown): Store => ({
  query: async name => { if (name !== 'app_image') throw Error(`unexpected query ${name}`); return { revision: 1, image: JSON.stringify(image) } },
  mutation: async name => { throw Error(`sight operations write nothing, but called ${name}`) },
})
const store = storeOf(cas)
// The walkthrough's capsules and their homes, as the blank world's image holds them.
const homes: Record<string, string> = { 'blank.first': 'blank.app', 'blank.banner': 'blank.first', 'blank.tabs-nav': 'blank.banner',
  'blank.main': 'blank.first', 'blank.app-1': 'blank.main', 'blank.app-2': 'blank.main' }
const blank: Image = { text: {}, capsules: Object.fromEntries(['blank.app', ...Object.keys(homes)].map(id =>
  [id, { declaration: { id }, ...(homes[id] ? { home: { capsule: homes[id], host: 'children' } } : {}) }])) }
const reply = (result: { content: { text: string }[]; isError?: boolean }) => ({ error: result.isError === true, text: result.content[0].text })

test('positions gives each capsule its box, the capsule it is inside and how it sits beside the others, from the box map', async () => {
  const asked: unknown[] = []
  const camera: Camera = { take: async request => { asked.push(request)
    return { png: 'shot.png', boxMap: { path: 'shot.boxes.json', map: walkthrough as BoxMap }, pageErrors: [] } } }
  const result = reply(await callTool(storeOf(blank), { agent: 'claude', camera } as never, 'positions',
    { capsules: ['blank.main', 'blank.app-1', 'blank.app-2', 'blank.gone'] }))
  expect(result.error).toBe(false)
  expect(asked).toEqual([{ name: 'positions', width: 1440, height: 900, boxes: true }])
  const out = JSON.parse(result.text)
  const at = Object.fromEntries(out.capsules.map((c: { id: string }) => [c.id, c]))
  expect(Object.keys(at)).toEqual(['blank.main', 'blank.app-1', 'blank.app-2'])
  expect(out.not_drawn).toEqual(['blank.gone'])
  expect(at['blank.app-1']).toMatchObject({ box: { x: 517.81, y: 446.25, width: 300, height: 200 }, centre: { x: 667.81, y: 546.25 },
    corners: { bottomRight: { x: 817.81, y: 646.25 } }, inside: 'blank.main', left_of: ['blank.app-2'], above: [], overlapping: [] })
  expect(at['blank.app-2']).toMatchObject({ inside: 'blank.main', left_of: [], above: [], overlapping: [] })
  // How far apart: the gap between the two apps' nearest edges, the same both ways.
  const gap = at['blank.app-2'].box.x - (at['blank.app-1'].box.x + at['blank.app-1'].box.width)
  expect(gap).toBeGreaterThan(0)
  expect(at['blank.app-1'].distance['blank.app-2']).toBeCloseTo(gap, 2)
  expect(at['blank.app-2'].distance['blank.app-1']).toBeCloseTo(gap, 2)
  expect(at['blank.main']).toMatchObject({ inside: 'blank.first', left_of: [], above: [] })
  // The two apps, side by side, are centred across main.
  const across = (at['blank.app-1'].box.x + at['blank.app-2'].box.x + at['blank.app-2'].box.width) / 2
  expect(Math.abs(across - at['blank.main'].centre.x)).toBeLessThan(0.5)

  // Every capsule: the banner is above main, and tabs/nav is inside the banner; the app root is inside nothing.
  const all = Object.fromEntries(positions(walkthrough as BoxMap, blank).capsules.map(c => [c.id, c]))
  expect(all['blank.banner']).toMatchObject({ inside: 'blank.first', above: ['blank.main'] })
  expect(all['blank.tabs-nav'].inside).toBe('blank.banner')
  expect(all['blank.app'].inside).toBeNull()

  // A capsule scrolled or spilling out of its host's box is still inside its host, and beside only its host's others.
  const spilt = structuredClone(walkthrough) as BoxMap
  const app2 = spilt.boxes.find(b => b.id === 'blank.app-2')!
  app2.box = { ...app2.box, y: 870 }
  expect(positions(spilt, blank, ['blank.app-2']).capsules[0]).toMatchObject({ inside: 'blank.main', above: [], overlapping: [] })
  // One drawn in another capsule than its home (its placement.target) is inside the capsule it is drawn in, not its home.
  app2.parent = 'blank.banner'
  expect(positions(spilt, blank, ['blank.app-2']).capsules[0]).toMatchObject({ inside: 'blank.banner' })
  expect(positions(spilt, blank, ['blank.app-1']).capsules[0].left_of).toEqual([])

  expect(reply(await callTool(store, { agent: 'claude', camera } as never, 'positions', { size: '10x10' })))
    .toEqual({ error: true, text: expect.stringContaining('size must be WIDTHxHEIGHT') })
  expect(reply(await callTool(store, { agent: 'claude' }, 'screenshot', {})))
    .toEqual({ error: true, text: expect.stringContaining('need a running CAS app') })
})

test("positions says how far a capsule's content spills past its own box, and nothing for one that fits (FAIL-0156)", () => {
  const map = structuredClone(walkthrough) as BoxMap
  map.boxes.find(b => b.id === 'blank.app-1')!.spills = { right: 186, bottom: 0 }
  const at = Object.fromEntries(positions(map, blank).capsules.map(c => [c.id, c]))
  expect(at['blank.app-1'].spills_past_box).toEqual({ right: 186, bottom: 0 })
  expect(at['blank.app-2']).not.toHaveProperty('spills_past_box')
})

test('tree gives what is inside what from the store\'s image, with each capsule\'s type, name, host and own settings', async () => {
  const result = reply(await callTool(store, { agent: 'claude' }, 'tree', { root: 'cas.bar.bottom' }))
  expect(result.error).toBe(false)
  const bar = JSON.parse(result.text)
  expect(bar).toMatchObject({ id: 'cas.bar.bottom', type: 'bar', renderer: 'bar', host: cas.capsules['cas.bar.bottom'].home!.host,
    settings: { 'layout.edge': 'bottom', 'layout.thickness': 40 } })
  expect(typeof bar.name).toBe('string')
  // The command line sits in the side bar since #659, with the side bar's own parts, in the image's order.
  const side = JSON.parse(reply(await callTool(store, { agent: 'claude' }, 'tree', { root: 'cas.sidebar' })).text)
  const inSide = Object.entries(cas.capsules as Record<string, { home?: { capsule: string } }>)
    .filter(([, c]) => c.home?.capsule === 'cas.sidebar').map(([id]) => id)
  expect(side.inside.map((c: { id: string }) => c.id)).toEqual(inSide)
  expect(side.inside.find((c: { id: string }) => c.id === 'cas.bar.bottom.command')).toMatchObject({ type: 'command', host: 'body' })

  const roots = JSON.parse(reply(await callTool(store, { agent: 'claude' }, 'tree', {})).text) as { id: string }[]
  expect(roots.every(r => !(cas.capsules as Record<string, { home?: unknown }>)[r.id].home)).toBe(true)
  expect(reply(await callTool(store, { agent: 'claude' }, 'tree', { root: 'no.such' })))
    .toEqual({ error: true, text: 'There is no capsule "no.such" in this world.' })
})

test('tree says a text capsule draws nothing when it has no body_key or its key has no words (FAIL-0167)', async () => {
  const image: Image = {
    capsules: {
      'a': { declaration: { id: 'a' } },
      'a.said': { renderer: 'text', declaration: { id: 'a.said', content: { props: { body_key: 'a.said.body' } } }, home: { capsule: 'a', host: 'children' } },
      'a.bare': { renderer: 'text', declaration: { id: 'a.bare' }, home: { capsule: 'a', host: 'children' } },
      'a.lost': { renderer: 'text', declaration: { id: 'a.lost', content: { props: { body_key: 'gone.body' } } }, home: { capsule: 'a', host: 'children' } },
    },
    text: { 'en-GB': { 'a.said.body': { text: '2 finished' } } } }
  const a = JSON.parse(reply(await callTool(storeOf(image), { agent: 'claude' }, 'tree', { root: 'a' })).text)
  const by = (id: string) => a.inside.find((c: { id: string }) => c.id === id)
  expect(by('a.said')).not.toHaveProperty('draws')
  expect(by('a.bare').draws).toBe('nothing: it has no body_key, so its box is empty')
  expect(by('a.lost').draws).toBe('nothing: its body_key gone.body has no words, so its box is empty')
  // Only a text capsule: a capsule of another renderer says nothing of it.
  expect(a).not.toHaveProperty('draws')
})

test('tree says a titled text capsule with no body draws only its title, not an empty box (FAIL-0167)', async () => {
  const image: Image = {
    capsules: {
      'a': { declaration: { id: 'a' } },
      'a.hello': { renderer: 'text', declaration: { id: 'a.hello', text: { title_key: 'a.hello.title' } }, home: { capsule: 'a', host: 'children' } },
      'a.gone': { renderer: 'text', declaration: { id: 'a.gone', text: { title_key: 'a.gone.title' }, content: { props: { body_key: 'gone.body' } } }, home: { capsule: 'a', host: 'children' } },
    },
    text: { 'en-GB': { 'a.hello.title': { text: 'Welcome' }, 'a.gone.title': { text: 'Summary' } } } }
  const a = JSON.parse(reply(await callTool(storeOf(image), { agent: 'claude' }, 'tree', { root: 'a' })).text)
  const by = (id: string) => a.inside.find((c: { id: string }) => c.id === id)
  expect(by('a.hello').draws).toBe('only its title: it has no body_key, so nothing shows under its title')
  expect(by('a.gone').draws).toBe('only its title: its body_key gone.body has no words, so nothing shows under its title')
})

// The case FAIL-0167 came from: the reading log's Summary had its title hidden, so with no body its box was empty.
test('tree says a text capsule with its title hidden and no body draws nothing (FAIL-0167)', async () => {
  const image: Image = {
    capsules: {
      'a': { declaration: { id: 'a' } },
      'a.summary': { renderer: 'text', declaration: { id: 'a.summary', text: { title_key: 'a.summary.title' }, values: { 'appearance.show_title': false } },
        home: { capsule: 'a', host: 'children' } },
    },
    text: { 'en-GB': { 'a.summary.title': { text: 'Summary' } } } }
  const a = JSON.parse(reply(await callTool(storeOf(image), { agent: 'claude' }, 'tree', { root: 'a' })).text)
  expect(a.inside[0].draws).toBe('nothing: it has no body_key, so its box is empty')
})

test('tree gives each capsule its intent, description and maker, so a change to a tool\'s words reads back (FAIL-0162)', async () => {
  const image: Image = {
    capsules: {
      'a': { declaration: { id: 'a', text: { title_key: 'a.title', intent: 'Why a is here.', description: 'What a does.' },
        origin: { made_by: { kind: 'agent', id: 'claude' }, created_ms: 1 } } },
      'a.b': { declaration: { id: 'a.b' }, home: { capsule: 'a', host: 'children' } },
    },
    text: { 'en-GB': { 'a.title': { text: 'A' } } } }
  const a = JSON.parse(reply(await callTool(storeOf(image), { agent: 'claude' }, 'tree', { root: 'a' })).text)
  expect(a).toMatchObject({ id: 'a', name: 'A', intent: 'Why a is here.', description: 'What a does.', made_by: { kind: 'agent', id: 'claude' } })
  // A capsule that says none of them has none of them.
  for (const key of ['intent', 'description', 'made_by']) expect(a.inside[0]).not.toHaveProperty(key)
  // A shipped capsule's intent reads back as the image holds it.
  const own = cas.capsules['cas.bar.bottom'] as { declaration?: { text?: { intent?: string } }; text?: { intent?: string } }
  const bar = JSON.parse(reply(await callTool(store, { agent: 'claude' }, 'tree', { root: 'cas.bar.bottom' })).text)
  expect(bar.intent).toBe(own.declaration?.text?.intent ?? own.text?.intent)
  expect(typeof bar.intent).toBe('string')
})

test('tree gives each capsule its own text, none of a child capsule\'s, and reads the builder skill back', async () => {
  const entry = (text: string) => ({ text })
  const image: Image = {
    capsules: { 'a': { declaration: { id: 'a' } }, 'a.b': { declaration: { id: 'a.b' }, home: { capsule: 'a', host: 'children' } },
      'a.b.c': { declaration: { id: 'a.b.c' }, home: { capsule: 'a.b', host: 'children' } } },
    text: { 'en-GB': { 'a.title': entry('A'), 'a.b.title': entry('B'), 'a.b.body': entry('words of b'), 'a.b.c.title': entry('C'), 'orphan.x': entry('none') },
      'fr-FR': { 'a.title': entry('Le A') } } }
  const a = JSON.parse(reply(await callTool(storeOf(image), { agent: 'claude' }, 'tree', { root: 'a' })).text)
  expect(a.text).toEqual({ 'a.title': 'A' })
  expect(a.inside[0].text).toEqual({ 'a.b.title': 'B', 'a.b.body': 'words of b' })
  expect(a.inside[0].inside[0].text).toEqual({ 'a.b.c.title': 'C' })
  // A capsule with no entries has no text.
  expect(tree({ ...image, text: {} }, 'a')).not.toHaveProperty('text')

  // The agent package's own skill: its body reads back, whole, from the skill capsule and not from the Skills group above it.
  const skills: Record<string, unknown> = { 'agent.claude.skills': skillsGroup, 'agent.claude.skills.build': buildSkill }
  const words = agentText.entries as Record<string, string>
  const pack: Image = { capsules: { 'agent.claude.skills': { declaration: skills['agent.claude.skills'] },
    'agent.claude.skills.build': { declaration: skills['agent.claude.skills.build'], home: { capsule: 'agent.claude.skills', host: 'members' } } },
  text: { 'en-GB': Object.fromEntries(Object.entries(words).map(([k, v]) => [k, entry(v)])) } }
  const group = JSON.parse(reply(await callTool(storeOf(pack), { agent: 'claude' }, 'tree', { root: 'agent.claude.skills' })).text)
  const build = group.inside[0]
  expect(build.id).toBe('agent.claude.skills.build')
  expect(build.text['agent.claude.skills.build.body']).toBe(words['agent.claude.skills.build.body'])
  expect(build.text['agent.claude.skills.build.body']).toContain('set_text replaces the whole entry')
  expect(Object.keys(group.text ?? {}).some(k => k.startsWith('agent.claude.skills.build.'))).toBe(false)
})

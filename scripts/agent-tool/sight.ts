// trace: REQ-0005 ARC-0003 IMP-0004 BRN-0124
// The agent tool's sight operations (REQ-0005): what the agent built, as CAS draws it and as the store holds it.
//
// - screenshot: the running world at a given size, through app/shots.mjs, the repo's screenshot tool.
// - positions: CAS's own box map (window.capsuleBoxes, app/src/App.tsx), saved by shots.mjs's boxes step beside the
//   shot: each drawn capsule's box, centre and corners, the capsule it sits inside, and which of the capsules beside
//   it (inside the same capsule) it is left of, above and overlapping, and how far it is from each, by
//   app/src/relation.ts's measure.
// - tree: what is inside what, from the store's image (app_image), with each capsule's id, type, name, intent,
//   description, maker, own settings and own text (the en-GB words of the text entries whose keys start with its id, none of a child capsule's).
//
// Each is an operation of the change handler (core 29): a tool script's effect step of the same name runs it (capsules.ts).
//
// Load it through tools.ts (which imports it for TOOLS) before importing it directly, as the two import each other.
// Like tools.ts this holds no Node code: the camera (taking a shot and reading its box map) is the server's
// (server.ts), handed in as options.camera, so a test runs the same operations with a recorded box map.
import { relation, type Rect } from '../../app/src/relation.ts'
import { Refused, type Options, type Store } from './tools.ts'

type Json = Record<string, any>
const LOCALE = 'en-GB'

/** One drawn capsule in the page's box map, as window.capsuleBoxes gives it, with the drawn capsule it is drawn in. */
export interface CapsuleBox { id: string; box: Rect; centre: { x: number; y: number }; corners: Record<string, { x: number; y: number }>
  parent: string | null
  // How far its content runs past the right and bottom of its own box, drawn over what is beside it (FAIL-0156).
  spills?: { right: number; bottom: number } }
/** The page's box map as shots.mjs's boxes step saves it. */
export interface BoxMap { page: string; screen: { width: number; height: number }; boxes: CapsuleBox[] }
/** What the camera took: the PNG's path, its size in bytes and SHA-256 (hex), which the change handler hands back as the
 * result event's picture (core 29), and the box map and where it was saved when asked for. */
export interface Taken { png: string; picture?: { size: number; hash: string }; boxMap?: { path: string; map: BoxMap }; pageErrors: string[] }
/** Takes a shot of the running world at a size, with its box map when asked. */
export interface Camera { take(request: { name: string; width: number; height: number; boxes: boolean }): Promise<Taken> }
export interface SightOptions extends Options { camera?: Camera }

const camera = (options: Options) => {
  const found = (options as SightOptions).camera
  if (!found) throw new Refused('Screenshots and positions need a running CAS app; none is available to this tool.')
  return found
}
function size(a: Json) {
  const text = a.size ?? '1440x900'
  const match = typeof text === 'string' ? /^(\d{3,4})x(\d{3,4})$/.exec(text) : null
  const [width, height] = match ? [Number(match[1]), Number(match[2])] : [0, 0]
  if (!match || width < 320 || height < 240 || width > 3840 || height > 2160) {
    throw new Refused(`size must be WIDTHxHEIGHT in px, from 320x240 to 3840x2160, like 1440x900: ${JSON.stringify(text)}`)
  }
  return { width, height }
}
const shotName = (a: Json, fallback: string) => {
  if (a.name === undefined) return fallback
  if (typeof a.name !== 'string' || !/^[\w-]{1,40}$/.test(a.name)) throw new Refused('name must be 1 to 40 letters, digits, - or _.')
  return a.name
}

const round = (n: number) => Math.round(n * 100) / 100
const roundPoint = (p: { x: number; y: number }) => ({ x: round(p.x), y: round(p.y) })

/**
 * Each capsule's place in the box map: its box, centre and corners in px from the page's top left, the capsule it is
 * inside (the drawn capsule CAS draws it in, as the box map says: where its placement put it, and still there when it
 * is scrolled or spills out of that capsule's box), and which capsules inside the same one it is left of, above and
 * overlapping, and how far it is from each of them (px between their nearest points, 0 when they touch or overlap).
 * A capsule whose content runs past its own box (a row of choices wider than its field) says how far, in
 * spills_past_box, so the agent sees what its box alone hides (FAIL-0156).
 * `only` keeps the entries for those capsules; the relations still count every capsule beside them.
 */
export function positions(map: BoxMap, image: Image = { capsules: {}, text: {} }, only?: string[]) {
  const boxes = map.boxes, titles = titlesOf(image), inside = boxes.map(entry => entry.parent ?? null)
  const wanted = only ? new Set(only) : undefined
  const missing = only?.filter(id => !boxes.some(b => b.id === id)) ?? []
  const entries = boxes.flatMap((entry, index) => {
    if (wanted && !wanted.has(entry.id)) return []
    const beside = boxes.filter((other, at) => at !== index && other.id !== entry.id && inside[at] === inside[index])
    // relation(other, theirs, mine) tells how mine sits against theirs: left_of there means mine is left of theirs.
    const against = beside.map(other => ({ id: other.id, r: relation(entry.id, other.box, entry.box) }))
    const r = entry.box
    return [{
      id: entry.id, ...(titles.has(entry.id) ? { name: titles.get(entry.id) } : {}),
      box: { x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height) },
      centre: roundPoint(entry.centre),
      corners: Object.fromEntries(Object.entries(entry.corners).map(([k, p]) => [k, roundPoint(p)])),
      inside: inside[index],
      left_of: against.filter(a => a.r.left_of).map(a => a.id),
      above: against.filter(a => a.r.above).map(a => a.id),
      overlapping: against.filter(a => a.r.overlapping).map(a => a.id),
      distance: Object.fromEntries(against.map(a => [a.id, round(Number(a.r.distance))])),
      ...(entry.spills ? { spills_past_box: entry.spills } : {}),
    }]
  })
  return { screen: map.screen, capsules: entries, ...(missing.length ? { not_drawn: missing } : {}) }
}

export interface Image { capsules: Record<string, Json>; text: Record<string, Record<string, { text?: string }>> }
// The image the call read already (capsules.ts reads it once per tool call), else the store's.
async function readImage(store: Store, options?: Options): Promise<Image> {
  if (options?.image) return options.image as Image
  const row = await store.query('app_image', {}) as { image?: string } | null
  if (!row?.image) throw new Refused('The store has no image of this world yet; try again once it has compiled.')
  return JSON.parse(row.image)
}
const titlesOf = (image: Image) => new Map(Object.entries(image.capsules).flatMap(([id, c]) => {
  const title = image.text[LOCALE]?.[c.text?.title_key ?? c.declaration?.text?.title_key]?.text
  return typeof title === 'string' ? [[id, title]] : []
}))
// The capsule a capsule's home names, when that is another capsule of the image.
const homeOf = (image: Image, id: string) => {
  const home = image.capsules[id]?.home?.capsule
  return typeof home === 'string' && home !== id && home in image.capsules ? home : undefined
}

// Each text entry (key <capsule id>.<name>) by the capsule it belongs to: the longest capsule id the key starts with,
// as ids nest by dots (agent.claude.skills.build.body belongs to agent.claude.skills.build, not agent.claude.skills).
function textOf(image: Image) {
  const owned = new Map<string, Record<string, string>>()
  for (const [key, entry] of Object.entries(image.text[LOCALE] ?? {})) {
    if (typeof entry?.text !== 'string') continue
    const parts = key.split('.')
    for (let n = parts.length - 1; n > 0; n--) {
      const id = parts.slice(0, n).join('.')
      if (!(id in image.capsules)) continue
      owned.set(id, { ...owned.get(id), [key]: entry.text })
      break
    }
  }
  return owned
}

/**
 * What is inside what, from the image: each capsule with its id, type, renderer, name, intent, description, who made it,
 * the host of its parent it sits in, its own settings (catalogue values set on it) and content props, its own text (key to words, en-GB; a text entry
 * belongs to the longest capsule id its key starts with, so a parent leaves out its children's), and the capsules
 * inside it. From `root`, or every capsule with no home.
 */
export function tree(image: Image, root?: string) {
  const titles = titlesOf(image), home = (id: string) => homeOf(image, id), words = textOf(image)
  const children = new Map<string, string[]>()
  for (const id of Object.keys(image.capsules)) {
    const parent = home(id)
    if (parent) children.set(parent, [...children.get(parent) ?? [], id])
  }
  const node = (id: string, seen: Set<string>): Json => {
    const c = image.capsules[id], d = c.declaration ?? {}
    const out: Json = { id, type: d.type?.id ?? null }
    if (c.renderer) out.renderer = c.renderer
    if (titles.has(id)) out.name = titles.get(id)
    // Its intent and description, where a tool's and a skill's own words live, and who made it, so the agent can read
    // back a change to them and tell its own capsules from others' (FAIL-0162).
    const own = d.text ?? c.text ?? {}, maker = d.origin?.made_by
    if (typeof own.intent === 'string') out.intent = own.intent
    if (typeof own.description === 'string') out.description = own.description
    if (typeof maker?.kind === 'string' && typeof maker?.id === 'string') out.made_by = { kind: maker.kind, id: maker.id }
    if (c.home?.host) out.host = c.home.host
    if (d.values && Object.keys(d.values).length) out.settings = d.values
    if (d.content?.props && Object.keys(d.content.props).length) out.props = d.content.props
    if (words.has(id)) out.text = words.get(id)
    // A text capsule draws its body_key's words; with no body_key, or one with no words, its box is empty, which the
    // agent described from memory after an undo took its body_key away (FAIL-0167). A titled one still draws its title,
    // unless appearance.show_title is off, as the reading log's Summary was.
    if (c.renderer === 'text') {
      const key = d.content?.props?.body_key, titled = titles.has(id) && d.values?.['appearance.show_title'] !== false
      const shows = titled ? 'only its title' : 'nothing', so = titled ? 'nothing shows under its title' : 'its box is empty'
      if (typeof key !== 'string') out.draws = `${shows}: it has no body_key, so ${so}`
      else if (typeof image.text[LOCALE]?.[key]?.text !== 'string') out.draws = `${shows}: its body_key ${key} has no words, so ${so}`
    }
    const inner = (children.get(id) ?? []).filter(child => !seen.has(child))
    if (inner.length) out.inside = inner.map(child => node(child, new Set([...seen, child])))
    return out
  }
  if (root !== undefined) {
    if (!(root in image.capsules)) throw new Refused(`There is no capsule ${JSON.stringify(root)} in this world.`)
    return node(root, new Set([root]))
  }
  return Object.keys(image.capsules).filter(id => !home(id)).map(id => node(id, new Set([id])))
}

async function screenshot(_store: Store, options: Options, a: Json) {
  const { width, height } = size(a)
  const taken = await camera(options).take({ name: shotName(a, 'screenshot'), width, height, boxes: false })
  return { screenshot: taken.png, size: `${width}x${height}`, ...(taken.pageErrors.length ? { page_errors: taken.pageErrors } : {}) }
}

async function positionsTool(store: Store, options: Options, a: Json) {
  const { width, height } = size(a)
  if (a.capsules !== undefined && !(Array.isArray(a.capsules) && a.capsules.every((c: unknown) => typeof c === 'string'))) {
    throw new Refused('capsules must be a list of capsule ids.')
  }
  const image = await readImage(store, options)
  const taken = await camera(options).take({ name: shotName(a, 'positions'), width, height, boxes: true })
  if (!taken.boxMap) throw new Refused('The screenshot tool saved no box map for this page.')
  return { screenshot: taken.png, box_map: taken.boxMap.path, ...positions(taken.boxMap.map, image, a.capsules),
    ...(taken.pageErrors.length ? { page_errors: taken.pageErrors } : {}) }
}

async function treeTool(store: Store, options: Options, a: Json) {
  if (a.root !== undefined && typeof a.root !== 'string') throw new Refused('root must be a capsule id.')
  return tree(await readImage(store, options), a.root)
}

/** The sight operations, joined to OPERATIONS in tools.ts by the change handler's effect actions. */
export const SIGHT_OPERATIONS: Record<string, (store: Store, options: Options, args: Json) => Promise<unknown>> = {
  screenshot, positions: positionsTool, tree: treeTool,
}

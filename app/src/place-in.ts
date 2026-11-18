// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017
// trace: REQ-0032 IMP-0018
// The places a capsule may move to from its menu's Move item (ticket 2019), as its resolved placement.moves allows:
// "nowhere" none; "anywhere" its compiled home, Float and every host of a drawn capsule whose type's host accepts the
// capsule's type (or "*"), has room under its max_children and isn't the capsule or inside it; "only" the entries of
// placement.move_to that name such a place, in their order, leaving out the rest with no error. The place the capsule
// is in now is never listed. A host is named with its capsule's title and the host's label; Home and Float with CAS's
// cas.place.home and cas.place.float. Earlier and Later (ticket 2058) and Swap with (ticket 2083) are further below.
// trace: TST-0016
import core from '../../capsuleer-schemas/catalogue/core.json'
import { hostsFor, numberSetting, placement, setting, settingEntry, text, type AppImage, type Capsule, type Fields } from './image'
import { settingDefinition } from './store'
import { capsuleLabel } from './rename'
import { said, word } from './words'

export interface Place { target: string; label: string }
// Only the app selected by ImageView controls the whole layout, never a child or another loaded app.
// Issue #659: the shells that frame an app: each shell (a shell capsule, which has no home) of the app's own owner, so a
// package's shell frames its own apps and not another publisher's held in the same store.
// A root the image doesn't hold, or holds as a left-out entry, has no shell.
export const shellsOf = (image: AppImage, root: string): string[] => {
  const declaration = Object.hasOwn(image.capsules, root) ? image.capsules[root].declaration : undefined
  if (!declaration) return []
  const owner = declaration.owner
  return Object.keys(image.capsules).filter(id => {
    const capsule = image.capsules[id], own = capsule.declaration.owner
    return capsule.renderer === 'shell' && !capsule.home && own?.kind === owner?.kind && own?.id === owner?.id
  }).sort()
}
// An app's layout is locked while its own layout.locked is on or, for an app a shell frames, while that shell's is
// (issue #659): the shell's Edit layout switch holds the lock for every app it frames, so the app's own value no longer
// counts there. Main's Settings bound its Layout lock to cas.app; a person who switched it on keeps that value, which
// no field edits now, and Edit layout must still unlock their layout (issue #975).
export const layoutLocked = (image: AppImage, root: string) => {
  if (!image.capsules[root]) return false
  const shells = shellsOf(image, root)
  return shells.length ? shells.some(id => setting(image.capsules[id], 'layout.locked') === true)
    : setting(image.capsules[root], 'layout.locked') === true
}

export function layoutLockReason(image: AppImage, locale: string): string {
  return word(image, locale, 'cas.layout.locked')
}
interface HostType { name: string; accepts?: string[]; max_children?: number; label_key?: string }
const TARGET = /^[^/]+\/[^/]+$/

// A capsule's placement chosen this session (ticket 2019's target, ticket 2058's order), standing in for the stored
// personal values until the store's next snapshot, or for the session when there is no store.
export interface Session { target?: string; order?: number }

// The capsule as it draws with a session value in place of its stored personal one; the capsule itself when none.
function personal(capsule: Capsule, id: string, value: unknown): Capsule {
  if (value === undefined) return capsule
  const entry = capsule.settings[id]
  // Keep its policy and layer metadata: a session value must not erase a type lock or a closed personal scope.
  return { ...capsule, settings: { ...capsule.settings, [id]: { ...entry, policy: entry?.policy ?? 'on',
    layers: { ...entry?.layers, personal: { ...entry?.layers?.personal, value } } } } }
}
export const targeted = (capsule: Capsule, target: string | undefined) => personal(capsule, 'placement.target', target)
// The image with each session value in place (App.tsx's ImageView draws it); the image itself when there are none.
export function withTargets(image: AppImage, session: ReadonlyMap<string, Session>): AppImage {
  const moved = [...session].filter(([id]) => Object.hasOwn(image.capsules, id))
  if (!moved.length) return image
  return { ...image, capsules: { ...image.capsules, ...Object.fromEntries(moved.map(([id, { target, order }]) =>
    [id, personal(targeted(image.capsules[id], target), 'placement.order', order)])) } }
}

// The same personal-layer checks and words as setting-field.tsx, including settings omitted by the compiler: why the
// capsule's placement.target (or, for ticket 2058's reordering, its placement.order) can't take a personal value.
export function moveReason(image: AppImage, capsule: Capsule, locale: string, id = 'placement.target'): string | undefined {
  const entry = settingEntry(image, capsule, id), own = entry?.layers?.personal as Fields | undefined
  const definition = settingDefinition(image, id)
  const blocked = entry?.policy === 'locked' || own?.closed === 'locked' ? 'cas.setting.locked'
    : !entry || entry.policy === 'off' || !(Array.isArray(definition?.scopes) && definition.scopes.includes('personal'))
      || !own || Object.hasOwn(own, 'closed')
      ? 'cas.setting.not_personal'
      : entry.layers?.global_override && Object.hasOwn(entry.layers.global_override, 'value')
        ? 'cas.setting.overridden' : undefined
  if (blocked) return word(image, locale, blocked)
}

// The places capsule id may move to; undefined when its move rule or its personal placement policy forbids it.
// Drawn ids come from the current ImageView's connected elements, not every capsule in the compiled image.
// session is a target chosen this session, which stands in for the stored one.
// How the image places capsules, as App.tsx's scene() does: loaded capsules (own entries only), a capsule's host types
// and where a capsule sits now (capsule-id/host): its target's host while that exists, otherwise its compiled home. A
// float keeps its home as its parent for this; it holds no place in a host. Worked out once per image, each capsule's
// place and each host's count with it: every grip asks on every redraw, and a walk of the world for each was most of a
// redraw's time on the CAS world under live updates (goal 27d, TST-0020). An image is never changed once drawn.
const placed = new WeakMap<AppImage, ReturnType<typeof placesOf>>()
function places(image: AppImage) {
  let found = placed.get(image)
  if (!found) placed.set(image, found = placesOf(image))
  return found
}
function placesOf(image: AppImage) {
  const loaded = (at: string) => Object.hasOwn(image.capsules, at) ? image.capsules[at] : undefined
  const hostType = (at: Capsule, host: string): HostType | undefined => {
    const type = core.types.find(t => t.id === at.declaration.type.id) as { hosts?: HostType[] } | undefined
    if (type) return type.hosts?.find(h => h.name === host)
    // A package type has its renderer's hosts (image.ts's hostsFor), with no limit of its own.
    return hostsFor(at).includes(host) ? { name: host, accepts: ['*'] } : undefined
  }
  const exists = (key: string) => { const [at, host] = key.split('/'); const c = loaded(at); return !!c && !!hostType(c, host) }
  const parentAt = (c: Capsule, target: unknown) => {
    try {
      const where = placement(targeted(c, typeof target === 'string' ? target : undefined))
      const key = where && `${where.parent}/${where.host}`
      if (key && exists(key)) return key
    } catch { /* A malformed target draws at home (with its error). */ }
    return c.home && `${c.home.capsule}/${c.home.host}`
  }
  // Where c sits now, by its stored target; with target given, where that target would put it.
  const parents = new Map<Capsule, string | undefined>()
  const parentOf = (c: Capsule, ...target: [unknown?]) => {
    if (target.length) return parentAt(c, target[0])
    if (!parents.has(c)) parents.set(c, parentAt(c, setting(c, 'placement.target')))
    return parents.get(c)
  }
  // Whether c holds a place in its host now, and how many capsules each host holds; floats hold no place.
  const holds = (c: Capsule) => setting(c, 'placement.shown') !== false && setting(c, 'placement.target') !== 'float'
  let counts: Map<string, number> | undefined
  const held = () => {
    if (!counts) {
      counts = new Map()
      for (const c of Object.values(image.capsules)) {
        const key = holds(c) ? parentOf(c) : undefined
        if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
    return counts
  }
  return { loaded, hostType, exists, parentOf, holds, held }
}
// A word of the image's table; else the given fallback (a host's own name), else the shipped catalogue's.
const wordIn = (image: AppImage, locale: string, key: unknown, fallback?: string) => {
  try { return text(image, locale, String(key)) } catch { return fallback ?? said(String(key)) }
}

export function placesFor(image: AppImage, id: string, locale: string, drawn: ReadonlySet<string>, session?: string): Place[] | undefined {
  const { loaded, hostType, exists, parentOf, holds, held: heldAll } = places(image)
  const moving = loaded(id)
  const moves = moving && setting(moving, 'placement.moves')
  if (!moving || moves === 'nowhere' || moveReason(image, moving, locale)) return undefined
  const word = (key: unknown, fallback?: string) => wordIn(image, locale, key, fallback)
  const homeKey = moving.home && loaded(moving.home.capsule) ? `${moving.home.capsule}/${moving.home.host}` : undefined
  const target = session ?? setting(moving, 'placement.target')
  const parent = target === 'float' ? undefined : parentOf(moving, target)
  const now = target === 'float' ? 'float' : !parent || parent === homeKey ? 'home' : parent
  // How many capsules a host holds now, the moving one aside; floats hold no place.
  const own = holds(moving) ? parentOf(moving) : undefined
  const held = (key: string) => (heldAll().get(key) ?? 0) - (key === own ? 1 : 0)
  // Whether capsule at is id or sits inside it, following each capsule's place up to the root.
  const inside = (at: string) => {
    const seen = new Set<string>()
    for (let node: string | undefined = at; node && !seen.has(node); node = parentOf(loaded(node)!)?.split('/')[0]) {
      if (node === id) return true
      seen.add(node)
      if (!loaded(node)) return false
    }
    return false
  }
  const accepts = (key: string) => {
    if (!TARGET.test(key)) return false
    const [at, host] = key.split('/'), c = loaded(at), type = c && hostType(c, host)
    if (!c || !type || !drawn.has(at) || inside(at)) return false
    if (!(type.accepts ?? ['*']).some(name => name === '*' || name === moving.declaration.type.id)) return false
    return type.max_children === undefined || held(key) < type.max_children
  }
  const label = (key: string): string => {
    if (key === 'home') return word('cas.place.home')
    if (key === 'float') return word('cas.place.float')
    const [at, host] = key.split('/'), c = loaded(at)!
    return `${capsuleLabel(image, locale, at)}: ${word(hostType(c, host)?.label_key, host)}`
  }
  // Home uses the same host checks: its parent may have moved inside this capsule since compilation.
  // A float retains its home as its DOM parent, so that parent must not introduce a cycle either.
  // It is listed as Home, so its host isn't listed again; the place it is in now isn't listed at all.
  const usable = (key: string) => key === 'home' ? !!homeKey && now !== 'home' && accepts(homeKey)
    : key === 'float' ? now !== 'float' && (!moving.home || (homeKey && exists(homeKey)
      && drawn.has(moving.home.capsule) && !inside(moving.home.capsule)))
    : key !== now && !(key === homeKey && (now === 'home' || moves !== 'only')) && accepts(key)
  const keys = moves === 'only'
    ? (Array.isArray(setting(moving, 'placement.move_to')) ? setting(moving, 'placement.move_to') as unknown[] : [])
      .filter((key): key is string => typeof key === 'string')
    : ['home', 'float', ...Object.entries(image.capsules).filter(([at]) => drawn.has(at))
      .flatMap(([at, c]) => hostsFor(c).map(host => `${at}/${host}`))]
  return [...new Set(keys)].filter(usable).map(key => ({ target: key, label: label(key) }))
}

// ---------- reordering within the host (ticket 2058) ----------
// Earlier and Later move the capsule one place among its drawn siblings in the host it is in now: the capsules scene()
// draws there in placement.order, ties broken by capsule id, leaving out hidden ones and floats, which hold no place.
// A capsule its machine pops out floats as a declared one does (App.tsx draws both with data-floating), so both the
// mover and its host-mates leave it out (review round 1, task-2067-finding-1).
// The new sequence is written as indexes 0, 1, 2 ... in drawn order, for each sibling whose order changes. A step is
// offered only when the move rule isn't "nowhere" and the capsule's order, and every order that would change, can take
// a personal value (moveReason's checks); otherwise it's left out, with no error.
export interface Step { label: string; writes: { capsule: string; value: number }[] }
export function stepsFor(image: AppImage, id: string, locale: string, drawn: ReadonlySet<string>,
  floating: (id: string) => boolean = () => false): Step[] {
  const { loaded, parentOf } = places(image)
  const moving = loaded(id)
  // floating names what the app actually draws afloat (its machine's pop-out state, as App.tsx reads it); a declared
  // float is the other way a capsule holds no place in a host.
  const afloat = (at: string, c: Capsule) => floating(at) || setting(c, 'placement.target') === 'float'
  if (!moving || setting(moving, 'placement.moves') === 'nowhere' || afloat(id, moving)
    || moveReason(image, moving, locale, 'placement.order')) return []
  const host = parentOf(moving)
  const order = (c: Capsule) => numberSetting(c, 'placement.order', 0)
  const siblings = Object.entries(image.capsules).filter(([at, c]) => drawn.has(at) && setting(c, 'placement.shown') !== false
    && !afloat(at, c) && parentOf(c) === host)
    .sort(([a, x], [b, y]) => (order(x) - order(y)) || a.localeCompare(b, 'en')).map(([at]) => at)
  const at = siblings.indexOf(id)
  if (!host || at < 0) return []
  // The host's pages are drawn one at a time in one place (frame.tsx arrange), so the page on screen stands for all of
  // them, hidden ones too: they move together and keep their own order, or the host would open on another page (#688).
  const pages = Object.entries(image.capsules).filter(([at, c]) => c.renderer === 'page' && setting(c, 'placement.shown') !== false
    && !afloat(at, c) && parentOf(c) === host)
    .sort(([a, x], [b, y]) => (order(x) - order(y)) || a.localeCompare(b, 'en')).map(([at]) => at)
  const step = (by: -1 | 1, key: string): Step[] => {
    const next = at + by
    if (next < 0 || next >= siblings.length) return []
    const swapped = [...siblings]
    ;[swapped[at], swapped[next]] = [swapped[next], swapped[at]]
    const sequence = [...new Set(swapped.flatMap(capsule => pages.includes(capsule) ? pages : [capsule]))]
    const writes = sequence.map((capsule, value) => ({ capsule, value })).filter(w => order(loaded(w.capsule)!) !== w.value)
    if (writes.some(w => moveReason(image, loaded(w.capsule)!, locale, 'placement.order'))) return []
    return [{ label: wordIn(image, locale, key), writes }]
  }
  return [...step(-1, 'cas.place.earlier'), ...step(1, 'cas.place.later')]
}

// ---------- swapping with a capsule in another host (ticket 2083) ----------
// Swap with exchanges the capsule's place with a partner's: each takes the other's current host (capsule-id/host, where
// scene() draws it now) and placement.order. A partner is drawn, shown and not afloat, isn't the capsule, inside it or
// containing it, and sits in a different host. Each capsule's move rule must allow the other's host: its type is accepted
// there, and for "only" its placement.move_to names that host (or "home" when the host is its compiled home). A swap
// replaces the host's occupant, so max_children doesn't apply. Both capsules' placement.target and placement.order must
// take a personal value (moveReason's checks); otherwise the partner is left out, with no error.
export interface Swap { label: string; writes: { capsule: string; target: string; order: number }[] }
export function swapsFor(image: AppImage, id: string, locale: string, drawn: ReadonlySet<string>,
  floating: (id: string) => boolean = () => false): Swap[] {
  const { loaded, hostType, parentOf } = places(image)
  const word = (key: unknown, fallback?: string) => wordIn(image, locale, key, fallback)
  const order = (c: Capsule) => numberSetting(c, 'placement.order', 0)
  const placed = (at: string, c: Capsule) => drawn.has(at) && setting(c, 'placement.shown') !== false && !floating(at)
    && setting(c, 'placement.target') !== 'float'
  const writable = (c: Capsule) => setting(c, 'placement.moves') !== 'nowhere'
    && !moveReason(image, c, locale) && !moveReason(image, c, locale, 'placement.order')
  // Whether capsule at sits inside capsule of (or is it), following each capsule's place up to the root.
  const within = (at: string, of: string) => {
    const seen = new Set<string>()
    for (let node: string | undefined = at; node && !seen.has(node); node = parentOf(loaded(node)!)?.split('/')[0]) {
      if (node === of) return true
      seen.add(node)
      if (!loaded(node)) return false
    }
    return false
  }
  const allows = (c: Capsule, key: string) => {
    const [at, host] = key.split('/'), holder = loaded(at), type = holder && hostType(holder, host)
    if (!type || !(type.accepts ?? ['*']).some(name => name === '*' || name === c.declaration.type.id)) return false
    if (setting(c, 'placement.moves') !== 'only') return true
    const to = setting(c, 'placement.move_to'), home = c.home && `${c.home.capsule}/${c.home.host}`
    return Array.isArray(to) && (to.includes(key) || (key === home && to.includes('home')))
  }
  const moving = loaded(id), here = moving && parentOf(moving)
  if (!moving || !here || !placed(id, moving) || !writable(moving)) return []
  return Object.entries(image.capsules).flatMap(([at, c]): Swap[] => {
    const there = parentOf(c)
    if (at === id || !there || there === here || !placed(at, c) || !writable(c)) return []
    if (within(at, id) || within(id, at) || !allows(moving, there) || !allows(c, here)) return []
    const [holder, host] = there.split('/'), parent = loaded(holder)!
    const label = `${capsuleLabel(image, locale, at)} (${capsuleLabel(image, locale, holder)}: ${word(hostType(parent, host)?.label_key, host)})`
    return [{ label, writes: [{ capsule: id, target: there, order: order(c) }, { capsule: at, target: here, order: order(moving) }] }]
  })
}

// ---------- beside or into another capsule (BRN-0135) ----------
// A command's move puts the capsule after, before or next to (after) another capsule, in the host that capsule sits in
// now, or into it, last among its contents in the first of its hosts Move offers. The host must be one Move offers
// (placesFor, so placement.moves and move_to, the host's accepts and max_children, and the capsule's personal
// placement.target all hold), or the one the capsule is in now, where only its order changes. Orders are written as
// Earlier and Later write them: 0, 1, 2 ... in the new order, for the capsule and each capsule whose order changes, and
// each of those must take a personal placement.order (moveReason). drawn is what the image draws; a float holds no place
// and gives none beside it. A refusal is its reason, in words.
export type BesideWord = 'after' | 'before' | 'next_to' | 'into'
export type Beside = { writes: { capsule: string; target?: string; order: number }[] } | { refused: string }
export function moveBeside(image: AppImage, id: string, word: BesideWord, other: string, locale: string,
  drawn: ReadonlySet<string>): Beside {
  const { loaded, parentOf } = places(image)
  const moving = loaded(id), there = loaded(other)
  const label = (at: string) => Object.hasOwn(image.capsules, at) ? capsuleLabel(image, locale, at) : at
  const said = (key: string, values: Record<string, string>) =>
    wordIn(image, locale, key).replace(/\{(\w+)\}/g, (all, name: string) => values[name] ?? all)
  const nowhere = (): Beside => ({ refused: said('cas.command.no_place', { capsule: label(id),
    place: wordIn(image, locale, `cas.command.place.${word}`), other: label(other) }) })
  if (!moving || !there) return nowhere()
  const blocked = setting(moving, 'placement.moves') === 'nowhere' ? wordIn(image, locale, 'cas.command.immovable')
    : moveReason(image, moving, locale) ?? moveReason(image, moving, locale, 'placement.order')
  if (blocked) return { refused: `${label(id)}: ${blocked}` }
  const afloat = (c: Capsule) => setting(c, 'placement.target') === 'float'
  const now = afloat(moving) ? undefined : parentOf(moving)
  const homeKey = moving.home && `${moving.home.capsule}/${moving.home.host}`
  const offered = (placesFor(image, id, locale, drawn) ?? []).map(p => p.target === 'home' ? homeKey : p.target)
  let host: string | undefined
  if (word === 'into') host = now?.startsWith(`${other}/`) ? now : offered.find(key => key?.startsWith(`${other}/`))
  else {
    const beside = afloat(there) ? undefined : parentOf(there)
    host = beside && (beside === now || offered.includes(beside)) ? beside : undefined
  }
  if (!host) return nowhere()
  const order = (c: Capsule) => numberSetting(c, 'placement.order', 0)
  const siblings = Object.entries(image.capsules).filter(([at, c]) => at !== id && drawn.has(at)
    && setting(c, 'placement.shown') !== false && !afloat(c) && parentOf(c) === host)
    .sort(([a, x], [b, y]) => (order(x) - order(y)) || a.localeCompare(b, 'en')).map(([at]) => at)
  const beside = siblings.indexOf(other)
  if (word !== 'into' && beside < 0) return nowhere()
  const at = word === 'into' ? siblings.length : beside + (word === 'before' ? 0 : 1)
  const sequence = [...siblings.slice(0, at), id, ...siblings.slice(at)]
  const writes = sequence.map((capsule, value) => ({ capsule, order: value }))
    .filter(w => w.capsule === id || order(loaded(w.capsule)!) !== w.order)
  for (const w of writes) {
    const reason = w.capsule === id ? undefined : moveReason(image, loaded(w.capsule)!, locale, 'placement.order')
    if (reason) return { refused: `${label(w.capsule)}: ${reason}` }
  }
  const target = host === now ? undefined : host === homeKey ? 'home' : host
  return { writes: writes.map(w => w.capsule === id && target !== undefined ? { ...w, target } : w) }
}

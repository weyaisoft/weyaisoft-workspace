// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017
// The places a capsule may move to from its menu's Move item (ticket 2019), as its resolved placement.moves allows:
// "nowhere" none; "anywhere" its compiled home, Float and every host of a loaded capsule whose type's host accepts the
// capsule's type (or "*"), has room under its max_children and isn't the capsule or inside it; "only" the entries of
// placement.move_to that name such a place, in their order, leaving out the rest with no error. The place the capsule
// is in now is never listed. A host is named with its capsule's title and the host's label; Home and Float with CAS's
// cas.place.home and cas.place.float.
import core from '../../capsuleer-schemas/catalogue/core.json'
import { hostsFor, placement, setting, text, type AppImage, type Capsule } from './image'

export interface Place { target: string; label: string }
interface HostType { name: string; accepts?: string[]; max_children?: number; label_key?: string }
const TARGET = /^[^/]+\/[^/]+$/

// The capsule as it draws with a session target in place of its stored placement.target (ticket 2019's moves without
// a store); the capsule itself when there is none.
export function targeted(capsule: Capsule, target: string | undefined): Capsule {
  if (target === undefined) return capsule
  return { ...capsule, settings: { ...capsule.settings, 'placement.target': { policy: 'on', layers: { own: { value: target } } } } }
}
// The image with each session target in place (App.tsx's ImageView draws it); the image itself when there are none.
export function withTargets(image: AppImage, targets: ReadonlyMap<string, string>): AppImage {
  const moved = [...targets].filter(([id]) => Object.hasOwn(image.capsules, id))
  if (!moved.length) return image
  return { ...image, capsules: { ...image.capsules, ...Object.fromEntries(moved.map(([id, target]) => [id, targeted(image.capsules[id], target)])) } }
}

// The places capsule id may move to, in the order the menu lists them; undefined when its move rule is "nowhere".
// session is a target chosen this session, which stands in for the stored one.
export function placesFor(image: AppImage, id: string, locale: string, session?: string): Place[] | undefined {
  const loaded = (at: string) => Object.hasOwn(image.capsules, at) ? image.capsules[at] : undefined
  const moving = loaded(id)
  const moves = moving && setting(moving, 'placement.moves')
  if (!moving || moves === 'nowhere') return undefined
  const word = (key: unknown, fallback: string) => { try { return text(image, locale, String(key)) } catch { return fallback } }
  const hostType = (at: Capsule, host: string): HostType | undefined => {
    const type = core.types.find(t => t.id === at.declaration.type.id) as { hosts?: HostType[] } | undefined
    if (type) return type.hosts?.find(h => h.name === host)
    // A package type has its renderer's hosts (image.ts's hostsFor), with no limit of its own.
    return hostsFor(at).includes(host) ? { name: host, accepts: ['*'] } : undefined
  }
  const exists = (key: string) => { const [at, host] = key.split('/'); const c = loaded(at); return !!c && !!hostType(c, host) }
  // Where a capsule sits now (capsule-id/host), as App.tsx's scene() places it: its target's host while that exists,
  // otherwise its compiled home. A float keeps its home as its parent for this; it holds no place in a host.
  const parentOf = (c: Capsule, target = setting(c, 'placement.target')) => {
    try {
      const where = placement(targeted(c, typeof target === 'string' ? target : undefined))
      const key = where && `${where.parent}/${where.host}`
      if (key && exists(key)) return key
    } catch { /* A malformed target draws at home (with its error). */ }
    return c.home && `${c.home.capsule}/${c.home.host}`
  }
  const homeKey = moving.home && loaded(moving.home.capsule) ? `${moving.home.capsule}/${moving.home.host}` : undefined
  const target = session ?? setting(moving, 'placement.target')
  const parent = target === 'float' ? undefined : parentOf(moving, target)
  const now = target === 'float' ? 'float' : !parent || parent === homeKey ? 'home' : parent
  // How many capsules a host holds now, the moving one aside; floats hold no place.
  const held = new Map<string, number>()
  for (const [other, c] of Object.entries(image.capsules)) {
    if (other === id || setting(c, 'placement.shown') === false || setting(c, 'placement.target') === 'float') continue
    const key = parentOf(c)
    if (key) held.set(key, (held.get(key) ?? 0) + 1)
  }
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
    if (!c || !type || inside(at)) return false
    if (!(type.accepts ?? ['*']).some(name => name === '*' || name === moving.declaration.type.id)) return false
    return type.max_children === undefined || (held.get(key) ?? 0) < type.max_children
  }
  const label = (key: string): string => {
    if (key === 'home') return word('cas.place.home', 'Home')
    if (key === 'float') return word('cas.place.float', 'Float')
    const [at, host] = key.split('/'), c = loaded(at)!
    return `${word(c.text?.title_key, at)}: ${word(hostType(c, host)?.label_key, host)}`
  }
  // Home uses the same host checks: its parent may have moved inside this capsule since compilation.
  // A float retains its home as its DOM parent, so that parent must not introduce a cycle either.
  // It is listed as Home, so its host isn't listed again; the place it is in now isn't listed at all.
  const usable = (key: string) => key === 'home' ? !!homeKey && now !== 'home' && accepts(homeKey)
    : key === 'float' ? now !== 'float' && (!moving.home || !inside(moving.home.capsule))
    : key !== now && !(key === homeKey && (now === 'home' || moves !== 'only')) && accepts(key)
  const keys = moves === 'only'
    ? (Array.isArray(setting(moving, 'placement.move_to')) ? setting(moving, 'placement.move_to') as unknown[] : [])
      .filter((key): key is string => typeof key === 'string')
    : ['home', 'float', ...Object.entries(image.capsules).flatMap(([at, c]) => hostsFor(c).map(host => `${at}/${host}`))]
  return [...new Set(keys)].filter(usable).map(key => ({ target: key, label: label(key) }))
}

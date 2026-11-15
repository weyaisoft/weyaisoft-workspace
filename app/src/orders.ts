// trace: BRN-0135 REQ-0047 REQ-0048 ARC-0022
// BRN-0135 (core 24): a command's orders, as the runtime's parser reads them (crates/capsule-runtime/src/command.rs), turned
// into what the shell's own menus write, so a command can do no more than they can. Each order is read on the image as
// the steps before it leave it, so a chain such as "Notes move after Clock : hide" reads its second step where the
// first put the capsule.
//   hide and show   the person's own placement.shown, false and true, as Hide and Restore write it, refused as they are:
//                   the layout lock, then the setting's personal layer (moveReason). Hide's lifecycle refusals
//                   (protected, not removable) hold for the whole command, as for any command (command.tsx hiddenRefusal).
//   rename          the person's own text.name, refused where Rename is (moveReason).
//   move            the person's own placement.target and placement.order, and the orders of the capsules it moves past,
//                   as Move, Earlier and Later write them (place-in.ts moveBeside), refused under the layout lock.
//   focus and press change nothing: they run once the command's change set is saved, in the command's order, focus
//                   by the navigate handler (it shows the capsule's page and moves keyboard focus to it) and press in the
//                   live session, as a click on the capsule would, so refused for a capsule the saved command leaves
//                   hidden or inside a hidden one. While the text previews they only show as pending.
// Setting steps (set and reset) pass through as they are. Anything refused throws with its reason in words; nothing is
// written.
import { layoutLocked, moveBeside, moveReason, type BesideWord } from './place-in'
import { NAME, capsuleLabel } from './rename'
import { SHOWN } from './shown'
import { commandValues, fittedImage, withStoredValues, type CommandStep, type StoredValue } from './store'
import { placement, setting, text, type AppImage } from './image'

export interface OrderStep { capsule: string; action: string; arguments: Record<string, unknown> }
export type ParsedStep = CommandStep | OrderStep
export const isOrder = (step: ParsedStep): step is OrderStep => Object.hasOwn(step, 'arguments')
// What saving the command does after its change set: each focus and press, in the command's order.
export type AfterSave = { action: 'focus' | 'press'; capsule: string }
export interface Resolved { steps: CommandStep[]; after: AfterSave[] }

export class OrderRefused extends Error {}

const WORDS: Record<string, [string, string]> = {
  locked: ['cas.layout.locked', 'The layout is locked'],
  unknown: ['cas.command.unknown_order', '{capsule} can\'t take the order {action}.'],
  hidden: ['cas.map.locate_hidden', 'It is hidden, so the shell doesn\'t draw it. Restore it first.'],
  inside: ['cas.map.locate_inside_hidden', 'It lives in {place}, which is hidden, so the shell doesn\'t draw it.'],
}
const BESIDE: readonly string[] = ['after', 'before', 'into', 'next_to']

// The app a capsule sits in: the first capsule up its compiled homes that the app renderer draws.
function appOf(image: AppImage, id: string): string | undefined {
  const seen = new Set<string>()
  for (let at: string | undefined = id; at && !seen.has(at) && Object.hasOwn(image.capsules, at); at = image.capsules[at].home?.capsule) {
    if (image.capsules[at].renderer === 'app') return at
    seen.add(at)
  }
  return undefined
}
// The image as the shell draws it with these stored values (store.ts withStoredValues, then fittedImage).
const drawnWith = (compiled: AppImage, values: readonly StoredValue[], profile: string) =>
  fittedImage(withStoredValues(compiled, [...values], profile).image).image

export function resolveOrders(compiled: AppImage, values: readonly StoredValue[], profile: string, parsed: readonly ParsedStep[],
  locale: string): Resolved {
  const word = (image: AppImage, [key, english]: [string, string], fill: Record<string, string> = {}) => {
    let said: string
    try { said = text(image, locale, key) } catch { said = english }
    return said.replace(/\{(\w+)\}/g, (all, name: string) => fill[name] ?? all)
  }
  const steps: CommandStep[] = [], after: AfterSave[] = []
  // Every capsule the image draws: a command may name one on any page.
  const drawn = new Set(Object.entries(compiled.capsules).filter(([, c]) => c.renderer !== undefined).map(([id]) => id))
  // The image as the steps so far leave it, drawn only when an order reads it.
  let drawnNow: AppImage | undefined
  const now = () => drawnNow ??= drawnWith(compiled, steps.length ? commandValues(steps, values, profile) : values, profile)
  for (const step of parsed) {
    if (!isOrder(step)) { steps.push(step); drawnNow = undefined; continue }
    const image = now()
    const { capsule: id, action } = step, label = () => capsuleLabel(image, locale, id)
    const capsule = Object.hasOwn(image.capsules, id) ? image.capsules[id] : undefined
    if (!capsule) throw new OrderRefused(word(image, WORDS.unknown, { capsule: id, action }))
    const refuse = (reason: string | undefined) => { if (reason) throw new OrderRefused(`${label()}: ${reason}`) }
    const root = appOf(image, id), locked = root !== undefined && layoutLocked(image, root)
    if (action === 'focus' || action === 'press') { after.push({ action, capsule: id }); continue }
    if (action === 'hide' || action === 'show') {
      if (locked) refuse(word(image, WORDS.locked))
      refuse(moveReason(image, capsule, locale, SHOWN))
      steps.push({ capsule: id, action: 'set', setting: SHOWN, value: action === 'show' })
    } else if (action === 'rename') {
      refuse(moveReason(image, capsule, locale, NAME))
      steps.push({ capsule: id, action: 'set', setting: NAME, value: step.arguments.to })
    } else if (action === 'move') {
      const [given, other] = Object.entries(step.arguments)[0] ?? []
      if (!BESIDE.includes(given) || typeof other !== 'string') throw new OrderRefused(word(image, WORDS.unknown, { capsule: id, action }))
      if (locked) refuse(word(image, WORDS.locked))
      const placed = moveBeside(image, id, given as BesideWord, other, locale, drawn)
      if ('refused' in placed) throw new OrderRefused(placed.refused)
      for (const write of placed.writes) {
        if (write.target !== undefined) steps.push({ capsule: write.capsule, action: 'set', setting: 'placement.target', value: write.target })
        steps.push({ capsule: write.capsule, action: 'set', setting: 'placement.order', value: write.order })
      }
    } else throw new OrderRefused(word(image, WORDS.unknown, { capsule: id, action }))
    drawnNow = undefined
  }
  // A press runs once the change set is saved, as a click would, so it can't reach a capsule the shell then doesn't
  // draw: one hidden, or living in a hidden one (as the Map's Locate says).
  for (const { action, capsule: id } of after) {
    if (action !== 'press') continue
    const image = now()
    const hidden = (at: string) => Object.hasOwn(image.capsules, at) && setting(image.capsules[at], SHOWN) === false
    const seen = new Set<string>()
    for (let at: string | undefined = id; at && !seen.has(at) && Object.hasOwn(image.capsules, at);) {
      if (hidden(at)) throw new OrderRefused(`${capsuleLabel(image, locale, id)}: ${at === id ? word(image, WORDS.hidden)
        : word(image, WORDS.inside, { place: capsuleLabel(image, locale, at) })}`)
      seen.add(at)
      let parent: string | undefined
      try { parent = placement(image.capsules[at])?.parent } catch { parent = image.capsules[at].home?.capsule }
      at = parent
    }
  }
  return { steps, after }
}

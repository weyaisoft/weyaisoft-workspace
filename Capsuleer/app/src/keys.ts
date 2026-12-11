// trace: REQ-0030 IMP-0017
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0028 IMP-0014
// trace: REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010
// trace: BRN-0012 REQ-0029 REQ-0032 ARC-0015
import { flushSync } from 'react-dom'
import { object, setting, type AppImage, type Fields } from './image'
import keymapSchema from '../../capsuleer-schemas/schemas/keymap.schema.json'
import valueTypesSchema from '../../capsuleer-schemas/schemas/value-types.schema.json'
import designSchema from '../../capsuleer-schemas/schemas/design.schema.json'
import menuSchema from '../../capsuleer-schemas/schemas/menu.schema.json'
import settingValueSchema from '../../capsuleer-schemas/schemas/setting-value.schema.json'
import { failure, said } from './words'

type Modifier = 'ctrl' | 'alt' | 'shift' | 'meta'
type Chord = { key: string; modifiers?: Modifier[] }
type Trigger = { kind: 'chord'; chord: Chord } | { kind: 'sequence'; steps: Chord[] } |
  { kind: 'hold_wheel'; hold: Modifier[]; preview?: boolean } |
  { kind: 'hold_click'; hold: Modifier[]; button: 'left' | 'middle' | 'right' } | { kind: 'long_press'; ms: number }
interface Binding { trigger: Trigger; target: Fields; scope: 'global' | 'focused' | 'hovered'; enabled?: boolean }
// owner uses the keymap; capsule is the one the raised target is for (the focused one, for global keys).
interface Use { keymap: string; index: number; owner: string; capsule: string; binding: Binding }
export interface Raised {
  capsule: string; keymap: string; scope: Binding['scope']; trigger: Trigger; target: Fields
  direction?: 'back' | 'forward'; steps?: number; pointer?: { x: number; y: number }
}
export interface InputSnapshot {
  focused?: string; hovered?: string; raised: Raised[]; preview?: Raised
  clashes: { keys: string[]; keymaps: string[]; capsules: string[] }[]
  errors: { capsule: string; keymap: string; message: string }[]
}
declare global { interface Window { capsuleInput?: () => InputSnapshot } }

const modifiers: Modifier[] = ['alt', 'ctrl', 'meta', 'shift']
const keyPattern = new RegExp(keymapSchema.$defs.Key.pattern)
const mods = (event: KeyboardEvent | MouseEvent) => modifiers.filter(m => event[`${m}Key` as 'altKey'])
const held = (hold: Modifier[], event: KeyboardEvent | MouseEvent) => [...hold].sort().join('+') === mods(event).join('+')
const chordKey = (chord: Chord) => [...(chord.modifiers ?? []).slice().sort(), chord.key].join('+')

// Tab moves focus through the drawn capsules and these: a frame control marked data-focus-stop (a closed bar's edge
// zone, in its parent's markup) is a Tab stop of its own, as is each control in a floating capsule. src/frame.tsx uses
// the same rule to find an opened bar's last stop.
export const controls = 'button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), a[href], [contenteditable="true"], [tabindex]'
const floatControl = (e: EventTarget | null) => e instanceof HTMLElement && !e.hasAttribute('data-capsule-id') &&
  !!e.closest('[data-floating="true"]') && e.matches(controls) && !e.matches(':disabled') && e.tabIndex >= 0
// A disabled control takes no focus, so it is no stop: Tab moving to one would leave focus where it was, every time.
export const focusStop = (e: EventTarget | null) => e instanceof HTMLElement &&
  ((e.hasAttribute('data-focus-stop') && !e.matches(':disabled')) || floatControl(e))

// Bindings are checked against keymap.schema.json itself, read as data. Only the keywords its definitions use are
// understood; any other keyword throws, so a schema change is refused rather than half-checked. store.ts checks stored
// setting values and their styles, menus and keymaps with the same reader (ticket 1596).
type Schema = Record<string, unknown>
const schemas: Record<string, Schema> = Object.fromEntries([keymapSchema, valueTypesSchema, designSchema, menuSchema, settingValueSchema]
  .map(schema => [schema.$id, schema as unknown as Schema]))
// Whether a value matches a shipped schema, or one of its $defs.
export function fitsSchema(id: string, def: string | undefined, value: unknown): boolean {
  const doc = schemas[id]
  if (!doc) throw failure('cas.schema.unsupported', { schema: id })
  return valid(def === undefined ? doc : resolve(`#/$defs/${def}`, doc)[0], value, doc)
}
function resolve(ref: string, doc: Schema): [Schema, Schema] {
  const [id, pointer] = ref.split('#'), target = id ? schemas[id] : doc
  const found = target && pointer?.startsWith('/$defs/') ? (target.$defs as Record<string, Schema>)[pointer.slice(7)] : undefined
  if (!found) throw failure('cas.schema.reference', { ref })
  return [found, target]
}
function typed(type: unknown, value: unknown): boolean {
  switch (type) {
    case 'object': return object(value)
    case 'array': return Array.isArray(value)
    case 'string': return typeof value === 'string'
    case 'integer': return Number.isInteger(value)
    case 'boolean': return typeof value === 'boolean'
    default: throw failure('cas.schema.type', { type: String(type) })
  }
}
function valid(schema: Schema, value: unknown, doc: Schema): boolean {
  return Object.entries(schema).every(([keyword, rule]) => {
    const text = typeof value === 'string', list = Array.isArray(value) ? value : undefined
    switch (keyword) {
      case 'description': case 'title': case '$schema': case '$id': return true
      case '$ref': { const [next, nextDoc] = resolve(String(rule), doc); return valid(next, value, nextDoc) }
      case 'type': return typed(rule, value)
      case 'enum': return (rule as unknown[]).includes(value)
      case 'const': return value === rule
      case 'pattern': return !text || new RegExp(String(rule), 'u').test(value)
      case 'maxLength': return !text || [...value].length <= Number(rule)
      case 'minimum': return typeof value !== 'number' || value >= Number(rule)
      case 'maximum': return typeof value !== 'number' || value <= Number(rule)
      case 'minItems': return !list || list.length >= Number(rule)
      case 'maxItems': return !list || list.length <= Number(rule)
      case 'uniqueItems': return !list || !rule || new Set(list.map(item => JSON.stringify(item))).size === list.length
      case 'items': return !list || list.every(item => valid(rule as Schema, item, doc))
      case 'required': return !object(value) || (rule as string[]).every(name => Object.hasOwn(value, name))
      case 'properties': return !object(value) || Object.entries(rule as Record<string, Schema>)
        .every(([name, sub]) => !Object.hasOwn(value, name) || valid(sub, value[name], doc))
      case 'additionalProperties':
        if (rule !== false) throw failure('cas.schema.keyword', { keyword: 'additionalProperties' })
        return !object(value) || Object.keys(value).every(name => Object.hasOwn((schema.properties ?? {}) as Schema, name))
      case 'oneOf': return (rule as Schema[]).filter(branch => valid(branch, value, doc)).length === 1
      default: throw failure('cas.schema.keyword', { keyword })
    }
  })
}
const defs = keymapSchema.$defs as unknown as Record<string, Schema>
// The key the user sees comes first. Shifted or Alt-composed characters fall back to the physical key.
function key(event: KeyboardEvent): string | undefined {
  const names: Record<string, string> = { ' ': 'space', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    PageUp: 'page_up', PageDown: 'page_down', ContextMenu: 'context_menu',
    '-': 'minus', '=': 'equals', ',': 'comma', '.': 'period', '/': 'slash', '\\': 'backslash', ';': 'semicolon',
    "'": 'quote', '`': 'backquote', '[': 'bracket_left', ']': 'bracket_right' }
  const codes: Record<string, string> = { Minus: 'minus', Equal: 'equals', Comma: 'comma', Period: 'period',
    Slash: 'slash', Backslash: 'backslash', Semicolon: 'semicolon', Quote: 'quote', Backquote: 'backquote',
    BracketLeft: 'bracket_left', BracketRight: 'bracket_right', Space: 'space' }
  const shown = names[event.key] ?? event.key.toLowerCase()
  if (keyPattern.test(shown)) return shown
  const physical = codes[event.code] ?? /^(?:Key([A-Z])|Digit([0-9]))$/.exec(event.code)?.slice(1).find(Boolean)?.toLowerCase()
  return physical && keyPattern.test(physical) ? physical : undefined
}
function signature(trigger: Trigger): string {
  switch (trigger.kind) {
    case 'chord': return chordKey(trigger.chord)
    case 'sequence': return trigger.steps.map(chordKey).join(' → ')
    case 'hold_click': return `${[...trigger.hold].sort().join('+')}+${trigger.button} click`
    case 'hold_wheel': return `${[...trigger.hold].sort().join('+')}+wheel`
    case 'long_press': return said('cas.keys.long_press', { ms: trigger.ms })
  }
}

// One controller owns the current rendered app. It records declared targets and never executes them.
export function attachKeys(image: AppImage, elements: ReadonlyMap<string, HTMLElement>, rootId: string): () => void {
  const first = elements.get(rootId)
  if (!first) return () => {}
  // Ticket 2618: a named layout's preview draws the app anew while the keys stay held, so the app's root element is read
  // when it is needed rather than kept from when the keys were attached.
  const app = () => { const now = elements.get(rootId); return now?.isConnected ? now : first }
  const doc = first.ownerDocument, state: InputSnapshot = { raised: [], clashes: [], errors: [] }
  const maps = new Map<string, Binding[]>(), reported = new Set<string>()
  let history: { key: string; time: number }[] = [], progress = new Map<string, Set<number>>()
  // A preview follows its binding's scope; keys a binding took are held back until they're let go.
  let preview: { use: Use; steps: number } | undefined
  const consumed = new Set<string>()
  let press: { pointer: number; capsule: string; timer: ReturnType<typeof setTimeout> } | undefined
  let suppressClick = false
  const drawn = (stops = false) => { const root = app(); return [...root.querySelectorAll<HTMLElement>(stops ? `[data-capsule-id], [data-focus-stop], ${controls}` : '[data-capsule-id]')].concat(root)
    .filter(e => (focusStop(e) || elements.get(e.dataset.capsuleId!) === e) && e.isConnected && !e.closest('[hidden], [inert]'))
    .filter(e => { for (let p: HTMLElement | null = e; p; p = p.parentElement) {
      const style = getComputedStyle(p); if (style.display === 'none' || style.visibility === 'hidden') return false
      if (p === root) break
    } return true })
    .sort((a, b) => a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1) }
  const owner = (node: EventTarget | null): string | undefined => {
    const element = node instanceof Element ? node.closest<HTMLElement>('[data-capsule-id]') : null
    const id = element?.dataset.capsuleId
    return id && elements.get(id) === element && app().contains(element) ? id : undefined
  }
  const withinApp = (target: EventTarget | null) => target === doc || target === doc.body || target === doc.documentElement || !!owner(target)
  const inScope = (ancestor: string, descendant?: string) => !!descendant && !!elements.get(ancestor)?.contains(elements.get(descendant) ?? null)
  // A built-in focused or hovered binding acts on whichever capsule has focus or the pointer, so that capsule is part
  // of its identity: progress made over one capsule never completes over another.
  const identity = (use: Use) => `${use.keymap}/${use.index}/${use.owner}` +
    (use.binding.scope !== 'global' && use.capsule !== use.owner ? `/${use.capsule}` : '')
  const depth = (id: string) => { let n = 0; for (let e = elements.get(id); e; e = e.parentElement ?? undefined) n++; return n }
  const error = (capsule: string, keymap: string, message: string) => {
    if (!state.errors.some(e => e.capsule === capsule && e.keymap === keymap && e.message === message)) state.errors.push({ capsule, keymap, message })
  }
  function bindings(id: string, capsule: string): Binding[] {
    if (maps.has(id)) return maps.get(id)!
    const map = image.capsules[id], content = map && setting(map, 'content.keymap.bindings')
    if (!map || map.renderer !== 'keymap' || !object(content) || !Array.isArray(content.bindings)) {
      error(capsule, id, said('cas.keys.missing')); return []
    }
    const result: Binding[] = []
    try {
      content.bindings.forEach((binding, index) => {
        if (valid(defs.Binding, binding, keymapSchema)) result.push(binding as Binding)
        else error(capsule, id, said('cas.keys.binding', { n: index + 1 }))
      })
      // The keymap around its accepted bindings (other fields, binding count) must match too, or none of it is used.
      if (!valid(defs.Keymap, { ...content, bindings: result }, keymapSchema)) {
        error(capsule, id, said('cas.keys.schema')); result.length = 0
      }
    } catch (failure) {
      error(capsule, id, (failure as Error).message); result.length = 0
    }
    maps.set(id, result); return result
  }
  function rootKeymap(): string | undefined {
    const root = image.capsules[rootId], named = root && setting(root, 'interaction.keymap')
    return typeof named === 'string' ? named : undefined
  }
  function active(): Use[] {
    const uses: Use[] = []
    // The built-in keymap belongs to the app, so its focused and hovered keys follow whichever capsule has them.
    const add = (id: string, owner: string, builtin = false) => bindings(id, owner).forEach((binding, index) => {
      if (binding.enabled === false) return
      const scope = binding.scope, here = scope === 'focused' ? state.focused : state.hovered
      const capsule = scope === 'global' ? state.focused ?? rootId : builtin ? here : owner
      if (!capsule || (!builtin && scope !== 'global' && !inScope(owner, here))) return
      const existing = uses.findIndex(use => use.keymap === id && use.index === index)
      const use = { keymap: id, index, owner, capsule, binding }
      // Reusing one keymap is one binding, with the closest using capsule. Distinct bindings still clash.
      if (existing < 0) uses.push(use)
      else if (depth(owner) > depth(uses[existing].owner)) uses[existing] = use
    })
    // The app's keymap is the one its root capsule's interaction.keymap names (goal 2: never a capsule id). A capsule
    // naming the same keymap shares the app's bindings rather than adding its own.
    const appKeymap = rootKeymap()
    if (appKeymap !== undefined && image.capsules[appKeymap]) add(appKeymap, rootId, true)
    for (const element of drawn()) {
      const id = element.dataset.capsuleId!, selected = setting(image.capsules[id], 'interaction.keymap')
      if (typeof selected === 'string' && selected !== appKeymap) add(selected, id)
    }
    return uses
  }
  function clash(uses: Use[]) {
    const identity = uses.map(use => `${use.keymap}/${use.index}/${use.owner}`).sort().join('|')
    if (reported.has(identity)) return
    reported.add(identity)
    const detail = { keys: [...new Set(uses.map(use => signature(use.binding.trigger)))],
      keymaps: [...new Set(uses.map(use => use.keymap))], capsules: [...new Set(uses.map(use => use.owner))] }
    state.clashes.push(detail)
    app().dispatchEvent(new CustomEvent('capsule-keymap-clash', { detail: structuredClone(detail), bubbles: true }))
  }
  function scan() {
    const groups = new Map<string, Use[]>()
    for (const use of active()) {
      const trigger = signature(use.binding.trigger), group = groups.get(trigger) ?? []
      group.push(use); groups.set(trigger, group)
    }
    for (const group of groups.values()) if (group.length > 1) clash(group)
  }
  const record = (use: Use, extra: Partial<Raised> = {}): Raised => structuredClone({ capsule: use.capsule,
    keymap: use.keymap, scope: use.binding.scope, trigger: use.binding.trigger, target: use.binding.target, ...extra })
  function dispatch(use: Use, extra: Partial<Raised> = {}) {
    const raised = record(use, extra)
    state.raised.push(raised)
    // Keymaps listen through native events. Commit their visual result before the next command, including
    // Fold and Help when the heading and its controls are hidden.
    flushSync(() => elements.get(use.capsule)?.dispatchEvent(new CustomEvent('capsule-dispatch', { detail: structuredClone(raised), bubbles: true })))
  }
  function fire(uses: Use[], extra: Partial<Raised> = {}): boolean {
    if (!uses.length) return false
    if (uses.length > 1) clash(uses)
    else dispatch(uses[0], extra)
    return true
  }
  const cancelPress = () => { if (press) clearTimeout(press.timer); press = undefined }
  // Ticket 2618: each change to a held preview, and its end, is raised on the app's root as capsule-preview (the preview's
  // Raised, or null when it ends), so the app can draw what letting go would choose. Letting go raises the binding's
  // target as before.
  const showPreview = () => app().dispatchEvent(new CustomEvent('capsule-preview', { detail: state.preview ? structuredClone(state.preview) : null, bubbles: true }))
  const cancelPreview = () => { const had = preview !== undefined; preview = undefined; delete state.preview; if (had) showPreview() }
  // After focus or the pointer moves, a started sequence keeps its progress while its binding is still active.
  function rescope() {
    const live = new Set(active().map(identity))
    for (const started of [...progress.keys()]) if (!live.has(started)) progress.delete(started)
    if (!progress.size) history = []
    if (preview && !live.has(identity(preview.use))) cancelPreview()
  }
  let pointerFocused: HTMLElement | undefined
  const keyboardInUse = () => { if (pointerFocused) delete pointerFocused.dataset.pointerFocus; pointerFocused = undefined }
  function focus(event: FocusEvent) {
    if (event.target !== pointerFocused) keyboardInUse()
    const id = owner(event.target)
    if (id && event.target !== elements.get(id) && !focusStop(event.target)) { elements.get(id)!.focus(); return }
    if (state.focused !== id) { state.focused = id; cancelPreview(); cancelPress(); rescope() }
    scan()
  }
  function updateHover(target: EventTarget | null) {
    const id = owner(target)
    if (state.hovered !== id) {
      state.hovered = id
      if (press && press.capsule !== id) cancelPress()
      rescope()
      scan()
    }
    return id
  }
  function hover(event: PointerEvent) {
    const leaving = event.type === 'pointerout' || event.type === 'pointerleave'
    updateHover(leaving ? event.relatedTarget : event.target)
    if (leaving && event.relatedTarget === null) cancelPress()
  }
  function keydown(event: KeyboardEvent) {
    keyboardInUse()
    if (!withinApp(event.target) || event.defaultPrevented || event.isComposing) return
    const name = key(event)
    if (!name) return
    // Ticket 2618: Escape while a held preview shows ends it, so letting go of the held keys then raises nothing.
    if (preview && name === 'escape') { event.preventDefault(); consumed.add(event.code || name); cancelPreview(); return }
    // A held key raises its binding once, and its repeats stay held back from the browser. Only an unbound Tab
    // repeats, to keep moving focus.
    const physical = event.code || name
    if (event.repeat && consumed.has(physical)) { event.preventDefault(); return }
    if (event.repeat && name !== 'tab') return
    const now = Date.now(), token = chordKey({ key: name, modifiers: mods(event) })
    // The keys pressed within the last second: a sequence's steps are pressed within a second (keymap.schema.json).
    history = [...history.filter(step => now - step.time <= 1000), { key: token, time: now }]
    const complete: { use: Use; span: number }[] = [], pending: { use: Use; spans: Set<number> }[] = []
    for (const use of active()) {
      const trigger = use.binding.trigger
      if (trigger.kind !== 'chord' && trigger.kind !== 'sequence') continue
      const steps = trigger.kind === 'chord' ? [chordKey(trigger.chord)] : trigger.steps.map(chordKey)
      // Every prefix this key extends stays viable (g, g, g keeps both starts of g → g → r). A later step only
      // continues a prefix the binding had, while active, before this key.
      const spans = new Set<number>()
      for (let n = Math.min(history.length, steps.length); n > 0; n--)
        if ((n === 1 || progress.get(identity(use))?.has(n - 1)) && history.slice(-n).every((step, i) => step.key === steps[i]))
          spans.add(n)
      if (spans.has(steps.length)) complete.push({ use, span: steps.length })
      spans.delete(steps.length)
      if (spans.size) pending.push({ use, spans })
    }
    const ambiguous = pending.filter(p => complete.some(c => p.spans.has(c.span)))
    if (complete.length) {
      event.preventDefault(); consumed.add(physical); history = []; progress.clear()
      fire([...complete, ...ambiguous].map(match => match.use)); return
    }
    if (pending.length) {
      event.preventDefault(); consumed.add(physical)
      progress = new Map(pending.map(match => [identity(match.use), match.spans])); return
    }
    history = []; progress.clear()
    if (name === 'tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const ordered = drawn(true), index = ordered.indexOf(doc.activeElement as HTMLElement)
      if (ordered.length) {
        event.preventDefault()
        ordered[(index < 0 ? (event.shiftKey ? ordered.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + ordered.length) % ordered.length)].focus()
      }
    }
  }
  function keyup(event: KeyboardEvent) {
    consumed.delete(event.code || key(event) || '')
    if (!preview || preview.use.binding.trigger.kind !== 'hold_wheel') return
    if (preview.use.binding.trigger.hold.every(m => event[`${m}Key` as 'altKey'])) return
    const pending = preview; cancelPreview()
    if (pending.steps && elements.get(pending.use.capsule)?.isConnected)
      dispatch(pending.use, { direction: pending.steps > 0 ? 'forward' : 'back', steps: Math.abs(pending.steps) })
  }
  function wheel(event: WheelEvent) {
    updateHover(event.target)
    // Some browsers turn Shift + wheel into a sideways scroll, so either axis counts as the notch.
    const delta = event.deltaY || event.deltaX
    if (!withinApp(event.target) || event.defaultPrevented || !delta) return
    const uses = active().filter(use => use.binding.trigger.kind === 'hold_wheel' && held(use.binding.trigger.hold, event))
    if (!uses.length) return
    event.preventDefault()
    if (uses.length > 1) { cancelPreview(); clash(uses); return }
    const use = uses[0], step = Math.sign(delta), trigger = use.binding.trigger
    if (trigger.kind === 'hold_wheel' && trigger.preview) {
      if (preview && (identity(preview.use) !== identity(use) || preview.use.capsule !== use.capsule)) cancelPreview()
      preview = { use, steps: (preview?.steps ?? 0) + step }
      state.preview = record(use, { direction: preview.steps >= 0 ? 'forward' : 'back', steps: Math.abs(preview.steps) })
      showPreview()
    } else fire(uses, { direction: step > 0 ? 'forward' : 'back', steps: 1 })
  }
  function pointerdown(event: PointerEvent) {
    const id = updateHover(event.target)
    cancelPress(); suppressClick = false
    if (!id || event.button !== 0) return
    // The pointer is on the capsule already, so taking focus never scrolls: a scroll here would move the control under the
    // pointer between press and release, and the click would miss it (goal 7's rollback rows in a long History list).
    // Focus taken for a click says where keys go, not that the keyboard is in use, yet browsers count a script's focus
    // as keyboard focus; data-pointer-focus keeps the focus ring (style.css) off until a key is pressed or focus leaves.
    keyboardInUse()
    // A press inside the focus stop that has focus (a field being typed in) leaves it there: taking focus to the capsule
    // would end the typing, saving what was typed so far as a change of its own (issue 905).
    const typing = doc.activeElement
    if (!(focusStop(typing) && typing !== elements.get(id) && (typing as HTMLElement).contains(event.target as Node))) {
      pointerFocused = elements.get(id)!
      pointerFocused.dataset.pointerFocus = ''
      pointerFocused.focus({ preventScroll: true })
    }
    const uses = active().filter(use => use.binding.trigger.kind === 'long_press')
    if (uses.length > 1) { clash(uses); return }
    const use = uses[0]
    if (use?.binding.trigger.kind === 'long_press') {
      const pointer = { x: event.pageX, y: event.pageY }
      press = { pointer: event.pointerId, capsule: id, timer: setTimeout(() => {
        press = undefined
        if (active().some(current => current.keymap === use.keymap && current.index === use.index && current.capsule === use.capsule)) {
          suppressClick = true; fire([use], { pointer })
        }
      }, use.binding.trigger.ms) }
    }
  }
  function pointermove(event: PointerEvent) {
    const id = updateHover(event.target)
    // The browser's own pan threshold ends a touch press with pointercancel; leaving the capsule ends any press.
    if (press && (event.pointerId !== press.pointer || id !== press.capsule)) cancelPress()
  }
  function pointerup(event: PointerEvent) {
    updateHover(event.target)
    cancelPress()
  }
  function click(event: MouseEvent) {
    updateHover(event.target)
    if (!withinApp(event.target) || event.defaultPrevented) return
    if (suppressClick) { event.preventDefault(); suppressClick = false; return }
    const button = ['left', 'middle', 'right'][event.button]
    const uses = active().filter(use => use.binding.trigger.kind === 'hold_click' && use.binding.trigger.button === button && held(use.binding.trigger.hold, event))
    if (uses.length) { event.preventDefault(); fire(uses, { pointer: { x: event.pageX, y: event.pageY } }) }
  }
  function contextmenu(event: MouseEvent) {
    updateHover(event.target)
    if (!withinApp(event.target)) return
    if (suppressClick || active().some(use => use.binding.trigger.kind === 'hold_click' && use.binding.trigger.button === 'right' && held(use.binding.trigger.hold, event))) event.preventDefault()
  }
  function reset() {
    history = []; progress.clear(); consumed.clear(); cancelPreview(); cancelPress()
    state.focused = undefined; state.hovered = undefined; suppressClick = false
  }
  function refocus() { state.focused = owner(doc.activeElement); scan() }
  function focusout(event: FocusEvent) {
    if (owner(event.relatedTarget) || !state.focused) return
    // Ticket 2618: a redraw (a named layout's preview) removes the focused capsule's element, and the browser raises
    // focusout while it is still in the document; the app then gives focus back to the capsule drawn anew. That isn't the
    // person moving focus, so the decision waits until the removal is done, and a held preview carries on.
    const left = event.target, id = state.focused
    queueMicrotask(() => {
      if ((left instanceof Node && !left.isConnected) || state.focused !== id) return
      state.focused = undefined; cancelPreview(); cancelPress(); rescope()
    })
  }
  const listeners: [string, EventListener][] = [
    ['focusin', focus as EventListener], ['focusout', focusout as EventListener], ['pointerover', hover as EventListener], ['pointerout', hover as EventListener],
    ['pointerleave', hover as EventListener],
    ['keydown', keydown as EventListener], ['keyup', keyup as EventListener], ['wheel', wheel as EventListener],
    ['pointerdown', pointerdown as EventListener], ['pointermove', pointermove as EventListener],
    ['pointerup', pointerup as EventListener], ['pointercancel', cancelPress], ['lostpointercapture', cancelPress],
    ['click', click as EventListener], ['auxclick', click as EventListener], ['contextmenu', contextmenu as EventListener],
  ]
  for (const [name, listener] of listeners) doc.addEventListener(name, listener, { capture: true, passive: false })
  window.addEventListener('blur', reset)
  window.addEventListener('focus', refocus)
  const snapshot = () => structuredClone(state)
  window.capsuleInput = snapshot
  state.focused = owner(doc.activeElement); scan()
  return () => {
    reset()
    for (const [name, listener] of listeners) doc.removeEventListener(name, listener, true)
    window.removeEventListener('blur', reset)
    window.removeEventListener('focus', refocus)
    if (window.capsuleInput === snapshot) delete window.capsuleInput
  }
}

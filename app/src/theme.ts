// trace: REQ-0030 IMP-0017
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0033 REQ-0036 ARC-0012 IMP-0012 IMP-0019
import { useEffect, useLayoutEffect, useMemo, useState, type CSSProperties } from 'react'
import { hostsFor, numberSetting, object, resolvedSetting, setting, type AppImage, type Capsule, type Layer } from './image'

export type TokenKind = 'colour' | 'px' | 'font' | 'font_size' | 'shadow' | 'animation' | 'wallpaper' | 'density' | 'shape'
export interface Theme {
  schema: 'capsuleer/theme@1'; id: string; version: number; label_key: string; colour_scheme: 'dark' | 'light'
  // FAIL-0015: the held theme that gives this one each token it doesn't declare; the compiler fills them into the image.
  based_on?: string
  tokens: Record<string, { kind: TokenKind; value: string | number }>
}

// The named values a theme or a Design value may take are closed lists (theme.schema.json, design.schema.json).
// What each one draws is the engine's.
const fonts: Record<string, string> = { inter: 'Inter, system-ui, sans-serif', system: 'system-ui, sans-serif',
  serif: 'Georgia, "Times New Roman", serif', mono: 'ui-monospace, Consolas, monospace' }
const shadows: Record<string, string> = { none: 'none', standard: '0 1px 3px rgb(0 0 0 / 0.45)',
  deep: '0 8px 24px rgb(0 0 0 / 0.55)', glow: '0 0 12px currentColor' }
const animations: Record<string, string> = { none: 'none', pulse: 'capsule-pulse 1.6s ease-in-out infinite',
  glow: 'capsule-glow 1.6s ease-in-out infinite', shimmer: 'capsule-shimmer 1.6s ease-in-out infinite',
  fade_in: 'capsule-fade-in 200ms ease-out both', slide_in: 'capsule-slide-in 200ms ease-out both' }
// Goal 22: a wallpaper is drawn from the theme's own colours behind the app and its pages, fixed so the pattern lines
// up across them; it never loads anything. A density scales the pad token. A shape is the frame's (style.css).
const wallpapers: Record<string, string> = { none: 'none',
  dots: 'radial-gradient(circle, var(--theme-line_2) 1px, transparent 1.5px) 0 0 / 16px 16px fixed',
  grid: 'linear-gradient(var(--theme-line_2) 1px, transparent 1px) 0 0 / 24px 24px fixed, linear-gradient(90deg, var(--theme-line_2) 1px, transparent 1px) 0 0 / 24px 24px fixed',
  wash: 'linear-gradient(160deg, var(--theme-surface_2), var(--theme-surface)) fixed',
  // Issue #659: Ledger's ruled paper, a faint line every 28px and a margin rule in the loss colour.
  ruled: 'linear-gradient(90deg, transparent 63px, color-mix(in srgb, var(--theme-loss) 12%, transparent) 63px 64px, transparent 64px) 0 0 / 100% 100% fixed, linear-gradient(transparent 27px, color-mix(in srgb, var(--theme-line_2) 28%, transparent) 27px) 0 0 / 100% 28px fixed' }
const densities: Record<string, string> = { compact: '0.75', comfortable: '1', spacious: '1.5' }
export const SHAPES = ['rounded', 'square', 'squircle', 'bevel', 'notch', 'scoop'] as const
const named = (list: Record<string, string>, value: unknown) =>
  typeof value === 'string' && Object.hasOwn(list, value) ? list[value] : undefined
const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max

// A value of each kind as CSS, or undefined when it isn't one. A Design literal has the same range as its token.
const kinds: Record<TokenKind, (value: unknown) => string | undefined> = {
  colour: value => typeof value === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(value) ? value : undefined,
  px: value => whole(value, 0, 400) ? `${value}px` : undefined,
  font: value => named(fonts, value),
  font_size: value => whole(value, 8, 160) ? `${value}px` : undefined,
  shadow: value => named(shadows, value),
  animation: value => named(animations, value),
  wallpaper: value => named(wallpapers, value),
  density: value => named(densities, value),
  shape: value => typeof value === 'string' && (SHAPES as readonly string[]).includes(value) ? value : undefined,
}
// The kinds a theme may carry or leave out, each read under its own name (capc refuses one named otherwise). A theme
// without one draws no wallpaper, at comfortable density, in the rounded shape.
const optionalKinds: Readonly<Record<string, TokenKind>> = { wallpaper: 'wallpaper', density: 'density', shape: 'shape' }

export function readTheme(value: unknown): Theme {
  if (!object(value) || value.schema !== 'capsuleer/theme@1' || typeof value.id !== 'string' ||
      !whole(value.version, 1, Number.MAX_SAFE_INTEGER) || typeof value.label_key !== 'string')
    throw Error('The image has no valid theme. Recompile the image.')
  if (value.colour_scheme !== 'dark' && value.colour_scheme !== 'light') throw Error('The image theme has no colour scheme.')
  if (value.based_on !== undefined && typeof value.based_on !== 'string') throw Error("The image theme's base is not a theme id.")
  if (!object(value.tokens) || !Object.keys(value.tokens).length) throw Error('The image theme has no tokens.')
  for (const [name, token] of Object.entries(value.tokens)) {
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(name) || !object(token)) throw Error(`The image theme's token ${name} is invalid.`)
    if (typeof token.kind !== 'string' || !Object.hasOwn(kinds, token.kind))
      throw Error(`The image theme's token ${name} has an unknown kind.`)
    if (kinds[token.kind as TokenKind](token.value) === undefined) throw Error(`The image theme's token ${name} has an invalid value.`)
    if (Object.values(optionalKinds).includes(token.kind as TokenKind) && name !== token.kind)
      throw Error(`The image theme's ${token.kind} token must be named ${token.kind}, not ${name}.`)
  }
  return value as unknown as Theme
}

export const tokenProperty = (name: string) => `--theme-${name}`
// The tokens the engine's own stylesheet (style.css) draws every capsule with.
export const frameTokens: Readonly<Record<string, TokenKind>> = {
  surface: 'colour', surface_2: 'colour', text: 'colour', text_2: 'colour', line_2: 'colour', accent: 'colour',
  loss: 'colour', pad: 'px', radius: 'px', body_font: 'font', title_size: 'font_size', panel_shadow: 'shadow',
}

// The app root's style: color-scheme and one custom property per token.
export function themeStyle(theme: Theme): CSSProperties {
  for (const [name, kind] of Object.entries(frameTokens))
    if (!Object.hasOwn(theme.tokens, name) || theme.tokens[name].kind !== kind) throw Error(`The theme ${theme.id} has no ${kind} token ${name}.`)
  const style: Record<string, string> = { colorScheme: theme.colour_scheme }
  for (const [name, token] of Object.entries(theme.tokens)) style[tokenProperty(name)] = kinds[token.kind](token.value)!
  // Set even when the theme leaves it out, so a switch from a theme with a wallpaper clears it.
  style[tokenProperty('wallpaper')] = wallpapers[optionalToken(theme, 'wallpaper') ?? 'none']
  const density = optionalToken(theme, 'density')
  if (density) style[tokenProperty('pad')] = `${Math.round(Number(theme.tokens.pad.value) * Number(densities[density]))}px`
  return style as CSSProperties
}
function optionalToken(theme: Theme, name: string): string | undefined {
  if (!Object.hasOwn(theme.tokens, name)) return undefined
  if (theme.tokens[name].kind !== optionalKinds[name]) throw Error(`The theme ${theme.id}'s token ${name} must be a ${optionalKinds[name]}.`)
  return theme.tokens[name].value as string
}
// The frame's shape for every capsule that sets none of its own (goal 22): the theme's shape token, else rounded.
export const themeShape = (theme: Theme): string => optionalToken(theme, 'shape') ?? 'rounded'
// The shapes style.css draws by clipping the capsule, which cuts everything inside it and starts a stacking context.
const CLIPPED: readonly string[] = ['bevel', 'notch', 'scoop']
// A capsule's shape: its own appearance.shape when set above the catalogue default (a type default, its own value, a
// shared or personal one), else the theme's. Undefined for rounded, the stylesheet's own. The app and its pages fill
// the window, so they keep their plain corners. A clipped shape frames only a capsule that hosts no others, drawn in
// full and not floating; any other draws rounded, so no hosted or floating capsule, icon badge, marker or grip is cut
// away or trapped beneath its parent.
export function capsuleShape(image: AppImage, id: string, theme: string, drawn: { form: string; floats: boolean }): string | undefined {
  const capsule = image.capsules[id]
  const own = resolvedSetting(image, capsule, 'appearance.shape')
  const shape = own && own.layer !== 'catalogue_default' ? own.value : theme
  if (typeof shape !== 'string' || !(SHAPES as readonly string[]).includes(shape)) throw Error(`${id}'s shape ${String(shape)} is not one the frame draws. Recompile the image.`)
  if (shape === 'rounded' || capsule.renderer === 'app' || capsule.renderer === 'page') return undefined
  if (CLIPPED.includes(shape) && (hostsFor(capsule).length > 0 || drawn.form !== 'full' || drawn.floats)) return undefined
  return shape
}

// Each Design property: its CSS property, and either the token kind it takes or its literal reader. A rule's
// declarations follow this table's order, whatever order the Design value lists them in, so a shorthand always comes
// before the longhands that refine it (animation before animation-duration). Keep any new pair in that order.
type Read = { kind: TokenKind; box?: boolean } | { literal: (value: unknown) => string | undefined }
const properties: Record<string, [string, Read]> = {
  background: ['background', { kind: 'colour' }],
  text_colour: ['color', { kind: 'colour' }],
  border_width: ['border-width', { kind: 'px', box: true }],
  border_style: ['border-style', { literal: value => ['none', 'solid', 'dashed', 'dotted', 'double'].includes(value as string) ? value as string : undefined }],
  border_colour: ['border-color', { kind: 'colour' }],
  radius: ['border-radius', { kind: 'px', box: true }],
  shadow: ['box-shadow', { kind: 'shadow' }],
  font_family: ['font-family', { kind: 'font' }],
  font_size: ['font-size', { kind: 'font_size' }],
  font_weight: ['font-weight', { literal: value => [300, 400, 500, 600, 700, 800].includes(value as number) ? String(value) : undefined }],
  letter_spacing: ['letter-spacing', { literal: value => whole(value, -5, 20) ? `${value}px` : undefined }],
  text_transform: ['text-transform', { literal: value => named({ none: 'none', upper: 'uppercase', lower: 'lowercase', capitalise: 'capitalize' }, value) }],
  padding: ['padding', { kind: 'px', box: true }],
  opacity: ['opacity', { literal: value => whole(value, 0, 100) ? String(value / 100) : undefined }],
  blur: ['backdrop-filter', { literal: value => whole(value, 0, 40) ? `blur(${value}px)` : undefined }],
  animation: ['animation', { kind: 'animation' }],
  animation_ms: ['animation-duration', { literal: value => whole(value, 100, 10000) ? `${value}ms` : undefined }],
}

// A literal is used as given; {"token": name} becomes the token's custom property. A token the theme lacks, or one
// of another kind, is an error, never a fallback.
function resolve(theme: Theme, kind: TokenKind, value: unknown, where: string): string {
  if (object(value)) {
    const name = value.token
    if (Object.keys(value).length !== 1 || typeof name !== 'string') throw Error(`${where} must be a literal or a token.`)
    if (!Object.hasOwn(theme.tokens, name)) throw Error(`${where} names token ${name}, which the theme ${theme.id} lacks.`)
    if (theme.tokens[name].kind !== kind) throw Error(`${where} names token ${name}, a ${theme.tokens[name].kind}, not a ${kind}.`)
    return `var(${tokenProperty(name)})`
  }
  const css = kinds[kind](value)
  if (css === undefined) throw Error(`${where} is not a valid ${kind}.`)
  return css
}

// A part's state is its own pointer state, or its capsule's focus or selection.
const states: Record<string, [string, 'part' | 'capsule']> = { base: ['', 'part'], hover: [':hover', 'part'],
  active: [':active', 'part'], disabled: ['[aria-disabled="true"]', 'part'], focus: [':focus', 'capsule'],
  selected: ['[data-selected="true"]', 'capsule'] }
const quote = (text: string) => `"${text.replace(/["\\]/g, '\\$&')}"`

export const capsuleOpacity = (capsule: Capsule) => numberSetting(capsule, 'appearance.opacity', 100) / 100
export const framelessStyle = (capsule: Capsule): CSSProperties => setting(capsule, 'appearance.frameless') === true
  ? { background: 'none', border: '0px solid transparent', boxShadow: 'none', backdropFilter: 'none' } : {}
// Whether the app animates: the drawn app capsule's state.reduced_motion read against the device's own answer
// (ticket 2317). on and off win over prefers-reduced-motion; follow_device, the catalogue default a capsule's entry
// is left out for, is the device's answer. A root the image doesn't draw carries no setting, so the device decides.
export function reducedMotion(image: AppImage, root: string, device: boolean): boolean {
  const capsule = Object.hasOwn(image.capsules, root) ? image.capsules[root] : undefined
  const value = capsule ? setting(capsule, 'state.reduced_motion') : undefined
  return value === 'on' ? true : value === 'off' ? false : device
}
// What the theme can follow besides the settings (goal 22): the device's light or dark setting, the page shown, and the
// local time of day in ms after midnight.
export interface ThemeContext { device?: 'dark' | 'light'; page?: string; now?: number }
export interface ThemeRule { theme: string; page?: string; from?: number; to?: number }
const DAY = 86_400_000
const timeOfDay = (value: unknown): value is number => whole(value, 0, DAY - 1)
// The drawn app capsule's appearance.theme_rules, or a refusal: the compiler checks the value, so a malformed rule here
// means the image is wrong, never something to guess around.
export function themeRules(capsule: Capsule): ThemeRule[] {
  const value = setting(capsule, 'appearance.theme_rules')
  if (value === undefined) return []
  if (!Array.isArray(value)) throw Error('The app\'s theme rules are not a list. Recompile the image.')
  return value.map((rule, i) => {
    if (!object(rule) || typeof rule.theme !== 'string' || (rule.page !== undefined && typeof rule.page !== 'string') ||
        (rule.from !== undefined && !timeOfDay(rule.from)) || (rule.to !== undefined && !timeOfDay(rule.to)) ||
        Object.keys(rule).some(key => !['theme', 'page', 'from', 'to'].includes(key)))
      throw Error(`The app's theme rule ${i + 1} is invalid. Recompile the image.`)
    return rule as unknown as ThemeRule
  })
}
// Whether now falls in a rule's window: from inclusive, to exclusive; a window whose from is after its to wraps midnight;
// a rule without from or to is open at that end.
export function inWindow(rule: ThemeRule, now: number): boolean {
  const { from, to } = rule
  if (from === undefined) return to === undefined || now < to
  if (to === undefined) return now >= from
  return from <= to ? now >= from && now < to : now >= from || now < to
}
const own = (layer: Layer | undefined) => layer === 'personal' || layer === 'global_override'
// The app's theme (ticket 2679, goal 22, decision theme_follow_rules_and_shapes), so a stored value, a live update, a
// device flip or a rule's window restyles every capsule through the root's custom properties with no reload:
// - a value the person set (the personal layer, or an override above it) wins: Follow device on, else their theme;
// - otherwise the first of appearance.theme_rules whose page is the one shown (or that names none) and whose window
//   holds the time now (or that has none);
// - otherwise Follow device and appearance.theme as set for everyone, else the image's default.
// Following the device takes, among the themes whose colour scheme matches it, the one appearance.theme names, else the
// image's default, else the first by id; with none matching, or no device answer, it keeps appearance.theme's.
// The image's theme is its default and stands for its own id. A theme the image lacks is an error, never a fallback; a
// root the image doesn't draw, or whose type turns the setting off, draws the default theme.
export function activeTheme(image: AppImage, root: string, context: ThemeContext = {}): Theme {
  const capsule = Object.hasOwn(image.capsules, root) ? image.capsules[root] : undefined
  if (!capsule) return image.theme
  const themes = { ...image.themes, [image.theme.id]: image.theme }
  const named = (id: unknown) => {
    if (id === undefined) return image.theme
    if (typeof id !== 'string' || !Object.hasOwn(themes, id)) throw Error(`The image has no theme ${String(id)}. Recompile the image.`)
    return themes[id]
  }
  const picked = resolvedSetting(image, capsule, 'appearance.theme'), follow = resolvedSetting(image, capsule, 'appearance.theme_follow_device')
  if (follow !== undefined && typeof follow.value !== 'boolean') throw Error(`Follow device on ${root} is ${JSON.stringify(follow.value)}, not on or off. Recompile the image.`)
  const device = () => {
    const base = named(picked?.value)
    if (!context.device || base.colour_scheme === context.device) return base
    if (image.theme.colour_scheme === context.device) return image.theme
    const match = Object.keys(themes).sort().find(id => themes[id].colour_scheme === context.device)
    return match ? themes[match] : base
  }
  if (own(follow?.layer) && follow?.value === true) return device()
  if (own(picked?.layer)) return named(picked?.value)
  const now = context.now
  const rule = themeRules(capsule).find(rule => (rule.page === undefined || rule.page === context.page) &&
    (rule.from === undefined && rule.to === undefined || (now !== undefined && inWindow(rule, now))))
  if (rule) return named(rule.theme)
  return follow?.value === true ? device() : named(picked?.value)
}

// The device's light or dark setting, live; undefined on a host without matchMedia (jsdom), which follows nothing.
const darkQuery = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-color-scheme: dark)') : undefined
export function useColourScheme(): 'dark' | 'light' | undefined {
  const [scheme, setScheme] = useState(() => { const query = darkQuery(); return query ? query.matches ? 'dark' as const : 'light' as const : undefined })
  useEffect(() => {
    const query = darkQuery()
    if (!query) return
    setScheme(query.matches ? 'dark' : 'light')
    const changed = (event: MediaQueryListEvent) => setScheme(event.matches ? 'dark' : 'light')
    query.addEventListener('change', changed)
    return () => query.removeEventListener('change', changed)
  }, [])
  return scheme
}
const localTime = (at = new Date()) => ((at.getHours() * 60 + at.getMinutes()) * 60 + at.getSeconds()) * 1000 + at.getMilliseconds()
// The time of day the app's theme rules see, while any rule has a window: the latest window edge (midnight counts as one)
// at or before the local time now. Rules only change at their edges, so this holds still between them and the theme isn't
// worked out again on every render; a timer at the next edge moves it on, and one firing a little early sets itself
// again. The timer aims at the edge's wall-clock time (so a clock change moves it with the clock), and the clock is read
// again when the page shows or takes focus, since a sleeping device fires timers late. Undefined while no rule has a
// window, which sets no timer.
export function useThemeClock(edges: number[]): number | undefined {
  const [ticks, tick] = useState(0)
  const key = edges.length ? [...new Set([0, ...edges])].sort((a, b) => a - b).join(',') : ''
  const at = key ? key.split(',').map(Number) : []
  const current = localTime()
  const now = key ? at.filter(edge => edge <= current).at(-1) : undefined
  useEffect(() => {
    if (!key) return
    const now = new Date()
    const next = (edge: number) => {
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, edge)
      if (at <= now) at.setDate(at.getDate() + 1)
      return at.getTime()
    }
    const wait = Math.min(...key.split(',').map(Number).map(next)) - Date.now()
    const again = () => { if (document.visibilityState !== 'hidden') tick(n => n + 1) }
    const timer = setTimeout(again, Math.max(wait, 0))
    document.addEventListener('visibilitychange', again)
    window.addEventListener('focus', again)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', again); window.removeEventListener('focus', again) }
  }, [key, ticks])
  return now
}
// The edges of the drawn app capsule's rule windows, for useThemeClock; none when its rules can't be read (the theme's
// own error says so).
export function ruleEdges(image: AppImage, root: string): number[] {
  const capsule = Object.hasOwn(image.capsules, root) ? image.capsules[root] : undefined
  try { return capsule ? themeRules(capsule).flatMap(rule => [rule.from, rule.to].filter(timeOfDay)) : [] } catch { return [] }
}
const reduceQuery = '(prefers-reduced-motion: reduce)'
// jsdom has no matchMedia; a host without it answers no preference, as the stylesheet's media rule does.
const motionQuery = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia(reduceQuery) : undefined
// The app's motion answer, published on the document root where style.css's motion rules read it, so it reaches every
// capsule, panel and pseudo-element without passing a prop down. The device's answer stays live, as the media rule was,
// and a new image (a stored value or a live update) redraws with the value it resolves.
export function useReducedMotion(image: AppImage, root: string): boolean {
  const [device, setDevice] = useState(() => motionQuery()?.matches ?? false)
  useEffect(() => {
    const query = motionQuery()
    if (!query) return
    setDevice(query.matches)
    const changed = (event: MediaQueryListEvent) => setDevice(event.matches)
    query.addEventListener('change', changed)
    return () => query.removeEventListener('change', changed)
  }, [])
  const reduced = useMemo(() => reducedMotion(image, root, device), [image, root, device])
  useLayoutEffect(() => {
    const element = document.documentElement
    element.dataset.reducedMotion = reduced ? 'on' : 'off'
    return () => { delete element.dataset.reducedMotion }
  }, [reduced])
  return reduced
}
// Menu views use their outer part instead of a placement tag, so they leave the placed capsule map and key routing alone.
const surface = (id: string, part?: string) => part === undefined ? `[data-capsule-id=${quote(id)}]` :
  `[data-part-of=${quote(id)}][data-part=${quote(part)}]`
// A stylesheet keeps Design's outer-part state rules free to compose with capsule opacity.
export function opacitySheet(id: string, opacity: number, part?: string): string {
  return opacity === 1 ? '' : `${surface(id, part)} { opacity: ${opacity}; }`
}

// The capsule's design.parts as rules on the parts it draws (data-part, data-part-of; renderers.tsx). Every value is
// checked here, so a bad one is the capsule's own error even when its renderer doesn't draw that part yet.
const WINS = ':is(#_, html) '
export function designSheet(id: string, parts: unknown, theme: Theme, outer?: { part: string; opacity: number; overlay?: boolean }): string {
  if (parts === undefined) return ''
  if (!object(parts)) throw Error('design.parts must map parts to styles.')
  const rules: string[] = []
  for (const [part, style] of Object.entries(parts)) {
    if (!object(style)) throw Error(`Design part ${part} must map states to properties.`)
    for (const [state, values] of Object.entries(style)) {
      if (!Object.hasOwn(states, state)) throw Error(`Design part ${part} has an unknown state ${state}.`)
      if (!object(values)) throw Error(`Design ${part}.${state} must map properties to values.`)
      for (const property of Object.keys(values))
        if (!Object.hasOwn(properties, property)) throw Error(`Design ${part}.${state}.${property} is not a Design property.`)
      const declarations = Object.keys(properties).filter(property => Object.hasOwn(values, property)).map(property => {
        const where = `Design ${part}.${state}.${property}`, value = values[property]
        const [css, read] = properties[property]
        if ('literal' in read) {
          const literal = read.literal(value)
          if (literal === undefined) throw Error(`${where} is not a valid value.`)
          return `${css}: ${property === 'opacity' && part === outer?.part ? Number(literal) * outer.opacity : literal};`
        }
        const sides = read.box && Array.isArray(value) ? value : [value]
        if (sides.length !== 1 && sides.length !== 4) throw Error(`${where} takes one value or four.`)
        return `${css}: ${sides.map(side => resolve(theme, read.kind, side, where)).join(' ')};`
      })
      const element = `[data-part-of=${quote(id)}][data-part=${quote(part)}]`, [suffix, holder] = states[state]
      // A capsule state matches the part on the capsule's own element or inside it.
      const capsule = `${surface(id, outer?.overlay ? outer.part : undefined)}${suffix}`
      // A capsule's own design wins over the app's stylesheets (style.css, workbench.css), whatever their selectors: each
      // rule is raised to an id's weight by :is(#_, html), which matches every element inside the page (issue #659).
      const selector = holder === 'part' ? `${WINS}${element}${suffix}` : `${WINS}${capsule}${element}, ${WINS}${capsule} ${element}`
      if (declarations.length) rules.push(`${selector} { ${declarations.join(' ')} }`)
    }
  }
  return rules.join('\n')
}

// WCAG 2 contrast ratio between two colour tokens' values (#rrggbb).
export function contrast(foreground: string, background: string): number {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}

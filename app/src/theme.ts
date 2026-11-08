// trace: REQ-0030 IMP-0017
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0033 REQ-0036 ARC-0012 IMP-0012 IMP-0019
import { useEffect, useLayoutEffect, useMemo, useState, type CSSProperties } from 'react'
import { object, setting, type AppImage, type Capsule } from './image'

export type TokenKind = 'colour' | 'px' | 'font' | 'font_size' | 'shadow' | 'animation'
export interface Theme {
  schema: 'capsuleer/theme@1'; id: string; version: number; label_key: string; colour_scheme: 'dark' | 'light'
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
const named = (list: Record<string, string>, value: unknown) =>
  typeof value === 'string' && Object.hasOwn(list, value) ? list[value] : undefined
const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max

// A value of each kind as CSS, or undefined when it isn't one. A Design literal has the same range as its token.
const kinds: Record<TokenKind, (value: unknown) => string | undefined> = {
  colour: value => typeof value === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(value) ? value : undefined,
  px: value => whole(value, 0, 400) ? `${value}px` : undefined,
  font: value => named(fonts, value),
  font_size: value => whole(value, 8, 72) ? `${value}px` : undefined,
  shadow: value => named(shadows, value),
  animation: value => named(animations, value),
}

export function readTheme(value: unknown): Theme {
  if (!object(value) || value.schema !== 'capsuleer/theme@1' || typeof value.id !== 'string' ||
      !whole(value.version, 1, Number.MAX_SAFE_INTEGER) || typeof value.label_key !== 'string')
    throw Error('The image has no valid theme. Recompile the image.')
  if (value.colour_scheme !== 'dark' && value.colour_scheme !== 'light') throw Error('The image theme has no colour scheme.')
  if (!object(value.tokens) || !Object.keys(value.tokens).length) throw Error('The image theme has no tokens.')
  for (const [name, token] of Object.entries(value.tokens)) {
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(name) || !object(token)) throw Error(`The image theme's token ${name} is invalid.`)
    if (typeof token.kind !== 'string' || !Object.hasOwn(kinds, token.kind))
      throw Error(`The image theme's token ${name} has an unknown kind.`)
    if (kinds[token.kind as TokenKind](token.value) === undefined) throw Error(`The image theme's token ${name} has an invalid value.`)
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
  return style as CSSProperties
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

export const capsuleOpacity = (capsule: Capsule) => Number(setting(capsule, 'appearance.opacity') ?? 100) / 100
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
// The theme the drawn app capsule's appearance.theme picks from the image's themes (ticket 2679), so a stored value
// (a pick in Settings, or a live update) restyles every capsule through the root's custom properties with no reload.
// The image's theme is its default and stands for its own id, so a reader of theme alone draws what this draws; an image
// without a theme list carries only that one. A pick the image lacks is an error, never a fallback; a root the image
// doesn't draw, or whose type turns the setting off, draws the default theme.
export function activeTheme(image: AppImage, root: string): Theme {
  const capsule = Object.hasOwn(image.capsules, root) ? image.capsules[root] : undefined
  const picked = capsule ? setting(capsule, THEME_SETTING) : undefined
  if (picked === undefined) return image.theme
  return imageTheme(image, picked)
}
// The setting whose values are theme ids.
export const THEME_SETTING = 'appearance.theme'
// The image's theme with this id: the image's default theme stands for its own id. One the image lacks is an error.
export function imageTheme(image: AppImage, id: unknown): Theme {
  const themes = { ...image.themes, [image.theme.id]: image.theme }
  if (typeof id !== 'string' || !Object.hasOwn(themes, id)) throw Error(`The image has no theme ${String(id)}. Recompile the image.`)
  return themes[id]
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
      const selector = holder === 'part' ? element + suffix : `${capsule}${element}, ${capsule} ${element}`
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

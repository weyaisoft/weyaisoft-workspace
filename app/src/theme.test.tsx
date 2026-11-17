// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0033 REQ-0036 ARC-0012 IMP-0012 IMP-0019
// trace: TST-0017
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import { catalogueRenderers, readImage, settingEntry, type AppImage } from './image'
import { outerParts } from './renderers'
import { activeTheme, capsuleShape, contrast, designSheet, inWindow, readTheme, themeStyle, type Theme } from './theme'
import { frameImage } from './fixtures/frame'
import { settingMisfit } from './store'
import cas from './fixtures/cas-unlocked'
import core from '../../capsuleer-schemas/catalogue/core.json'

// jsdom has Crypto but no SubtleCrypto. Use the host's real SHA-256 implementation.
beforeEach(async () => vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const dark = readTheme(cas.theme)
const withTokens = (tokens: Record<string, unknown>) => ({ ...dark, tokens: { ...dark.tokens, ...tokens } }) as Theme
const quietErrors = () => vi.spyOn(console, 'error').mockImplementation(() => {})

test('every theme token becomes one custom property by its kind, and the colour scheme sets color-scheme', () => {
  const style = themeStyle(withTokens({ c: { kind: 'colour', value: '#102030' }, p: { kind: 'px', value: 7 },
    f: { kind: 'font', value: 'mono' }, s: { kind: 'font_size', value: 9 }, h: { kind: 'shadow', value: 'deep' },
    a: { kind: 'animation', value: 'fade_in' } })) as Record<string, string>
  expect(style.colorScheme).toBe('dark')
  expect([style['--theme-c'], style['--theme-p'], style['--theme-f'], style['--theme-s'], style['--theme-h'], style['--theme-a']])
    .toEqual(['#102030', '7px', 'ui-monospace, Consolas, monospace', '9px', '0 8px 24px rgb(0 0 0 / 0.55)', 'capsule-fade-in 200ms ease-out both'])
  expect(Object.keys(style).filter(key => key.startsWith('--theme-')).sort())
    // wallpaper is set even for a theme without one, so a switch from a theme with one clears it (goal 22).
    .toEqual(Object.keys(dark.tokens).concat('c', 'p', 'f', 's', 'h', 'a', 'wallpaper').map(name => `--theme-${name}`).sort())
})

test('the drawn app root carries the image theme', async () => {
  const image = await readImage(structuredClone(cas))
  const { container } = render(<ImageView image={image} appId="cas.app" />)
  const root = container.querySelector<HTMLElement>('[data-capsule-id="cas.app"]')!
  for (const [name, token] of Object.entries(dark.tokens).filter(([, token]) => token.kind === 'colour'))
    expect(root.style.getPropertyValue(`--theme-${name}`)).toBe(token.value)
  expect(root.style.getPropertyValue('--theme-pad')).toBe('12px')
  expect(container.querySelectorAll('[style*="--theme-"]')).toHaveLength(1)
})

test('the reader refuses a missing theme, an unknown token kind and a bad token value', async () => {
  const { theme: _, ...bare } = structuredClone(cas)
  await expect(readImage(bare)).rejects.toThrow('The image has no valid theme. Recompile the image.')
  expect(() => readTheme({ ...cas.theme, colour_scheme: undefined })).toThrow('no colour scheme')
  expect(() => readTheme({ ...cas.theme, tokens: { glare: { kind: 'gradient', value: 'x' } } })).toThrow('token glare has an unknown kind')
  expect(() => readTheme({ ...cas.theme, tokens: { surface: { kind: 'colour', value: 'red' } } })).toThrow('token surface has an invalid value')
})

test('a theme without a token the frame draws with is an error, not a fallback', () => {
  quietErrors()
  const { line_2: _, ...tokens } = dark.tokens
  render(<ImageView image={{ ...frameImage(), theme: { ...dark, tokens } }} />)
  expect(screen.getByRole('alert').textContent).toBe('The theme dark has no colour token line_2.')
})

test('Design values resolve tokens to their custom properties and use literals as given, per part and state', () => {
  const sheet = designSheet('rooms.main', {
    head: { base: { background: { token: 'surface_2' }, font_weight: 600 } },
    row: { base: { padding: [6, { token: 'pad' }, 6, 12] }, hover: { background: '#101010' } },
    title: { selected: { font_size: { token: 'title_size' }, text_transform: 'upper' } },
  }, dark)
  expect(sheet.split('\n')).toEqual([
    // Issue #659: each rule is raised by :is(#_, html) so the capsule's design wins over the app's stylesheets.
    ':is(#_, html) [data-part-of="rooms.main"][data-part="head"] { background: var(--theme-surface_2); font-weight: 600; }',
    ':is(#_, html) [data-part-of="rooms.main"][data-part="row"] { padding: 6px var(--theme-pad) 6px 12px; }',
    ':is(#_, html) [data-part-of="rooms.main"][data-part="row"]:hover { background: #101010; }',
    ':is(#_, html) [data-capsule-id="rooms.main"][data-selected="true"][data-part-of="rooms.main"][data-part="title"], ' +
      ':is(#_, html) [data-capsule-id="rooms.main"][data-selected="true"] [data-part-of="rooms.main"][data-part="title"] { font-size: var(--theme-title_size); text-transform: uppercase; }',
  ])
  expect(designSheet('x', undefined, dark)).toBe('')
  expect(() => designSheet('x', { head: { base: { background: { token: 'pad' } } } }, dark))
    .toThrow('Design head.base.background names token pad, a px, not a colour.')
  expect(() => designSheet('x', { head: { base: { background: 'red' } } }, dark)).toThrow('Design head.base.background is not a valid colour.')
  expect(() => designSheet('x', { head: { base: { css: 'color: red' } } }, dark)).toThrow('Design head.base.css is not a Design property.')
  expect(() => designSheet('x', { head: { glowing: {} } }, dark)).toThrow('Design part head has an unknown state glowing.')
})

test('a shorthand comes before the longhands that refine it, whatever order the Design value lists them in', () => {
  const sheet = (values: Record<string, unknown>) => designSheet('x', { node: { base: values } }, dark)
  const pulse = ':is(#_, html) [data-part-of="x"][data-part="node"] { animation: capsule-pulse 1.6s ease-in-out infinite; animation-duration: 2500ms; }'
  expect(sheet({ animation_ms: 2500, animation: 'pulse' })).toBe(pulse)
  expect(sheet({ animation: 'pulse', animation_ms: 2500 })).toBe(pulse)
  // Every Design property at once, listed in reverse: no emitted shorthand follows a longhand of its own.
  const every: [string, unknown][] = [['background', '#000000'], ['text_colour', '#000000'], ['border_width', 1],
    ['border_style', 'solid'], ['border_colour', '#000000'], ['radius', 1], ['shadow', 'none'], ['font_family', 'mono'],
    ['font_size', 12], ['font_weight', 400], ['letter_spacing', 1], ['text_transform', 'none'], ['padding', 1],
    ['opacity', 50], ['blur', 1], ['animation', { token: 'attention' }], ['animation_ms', 2500]]
  const names = [...sheet(Object.fromEntries(every.reverse())).matchAll(/([a-z-]+): /g)].map(match => match[1])
  expect(names).toHaveLength(every.length)
  for (const [at, name] of names.entries())
    for (const later of names.slice(at + 1)) expect(name.startsWith(`${later}-`), `${later} after ${name}`).toBe(false)
})

test('a drawn capsule styles the parts it names; a token the theme lacks is that capsule\'s own error', () => {
  quietErrors()
  const { container } = render(<ImageView image={frameImage({
    'cas.pages.home.text': { 'design.parts': { title: { base: { text_colour: { token: 'accent' } } }, frame: { base: { radius: 0 } } } },
    'cas.dock.notes': { 'design.parts': { head: { base: { background: { token: 'sunset' } } } } },
  })} />)
  const text = container.querySelector<HTMLElement>('[data-capsule-id="cas.pages.home.text"]')!
  expect(text.dataset.part).toBe('frame')
  expect(text.querySelector('[data-part="title"]')!.getAttribute('data-part-of')).toBe('cas.pages.home.text')
  expect(text.querySelector('style')!.textContent).toBe([
    ':is(#_, html) [data-part-of="cas.pages.home.text"][data-part="title"] { color: var(--theme-accent); }',
    ':is(#_, html) [data-part-of="cas.pages.home.text"][data-part="frame"] { border-radius: 0px; }'].join('\n'))
  const notes = container.querySelector<HTMLElement>('[data-capsule-id="cas.dock.notes"]')!
  expect(within(notes).getByRole('alert').textContent).toBe('Design head.base.background names token sunset, which the theme dark lacks.')
  expect(screen.getAllByRole('alert')).toHaveLength(1)
})

test('a bar closed to a rail or a strip is drawn as that Design part, and its style reaches it', () => {
  const { container } = render(<ImageView image={frameImage({
    'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.closed': 'rail',
      'design.parts': { rail: { base: { background: '#102030' } }, bar: { base: { background: '#405060' } } } },
    'cas.bar.top': { 'behaviour.show': 'slide', 'behaviour.closed': 'strip', 'design.parts': { strip: { base: { background: '#203040' } } } },
  })} />)
  const rail = container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.left"]')!
  const strip = container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.top"]')!
  expect([rail.dataset.form, rail.dataset.part, strip.dataset.form, strip.dataset.part]).toEqual(['rail', 'rail', 'strip', 'strip'])
  expect(getComputedStyle(rail).backgroundColor).toBe('rgb(16, 32, 48)')
  expect(getComputedStyle(strip).backgroundColor).toBe('rgb(32, 48, 64)')
  expect(container.querySelector<HTMLElement>('[data-capsule-id="cas.header"]')!.dataset.part).toBe('bar')
})

test('every renderer names the Design part its outer element is', () => {
  expect(Object.keys(outerParts).sort()).toEqual(catalogueRenderers.map(renderer => renderer.id).sort())
})

for (const form of ['full', 'rail', 'strip']) test(`capsule opacity composes with the outer ${form} bar part`, () => {
  const part = form === 'full' ? 'bar' : form
  const { container } = render(<ImageView image={frameImage({
    'cas.bar.left': { 'appearance.opacity': 50, 'behaviour.show': form === 'full' ? 'always' : 'slide',
      'behaviour.closed': form === 'full' ? 'rail' : form,
      'design.parts': { [part]: { base: { opacity: 25 } } } },
  })} />)
  const bar = container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.left"]')!
  expect(bar.dataset.part).toBe(part)
  expect(getComputedStyle(bar).opacity).toBe('0.125')
})

test('in every theme the image carries, every colour pair the frame draws (core frame_pairs) meets WCAG AA: text 4.5:1, non-text 3:1', () => {
  expect(Object.keys(cas.themes), 'the loop below covers every theme the image carries, light and dark included').toEqual(expect.arrayContaining(['dark', 'light']))
  expect(core.frame_pairs.length).toBeGreaterThan(0)
  for (const theme of Object.values(cas.themes).map(readTheme)) {
    const colour = (name: string) => theme.tokens[name].value as string
    for (const { foreground, background, use } of core.frame_pairs)
      expect(contrast(colour(foreground), colour(background)), `${theme.id}: ${foreground} on ${background}`)
        .toBeGreaterThanOrEqual(use === 'text' ? 4.5 : 3)
  }
  expect(contrast('#ffffff', '#000000')).toBeCloseTo(21)
})

// Ticket 2679: the image carries every shipped theme and the app capsule's appearance.theme picks the one drawn.
test('the light theme has the dark theme\'s token names and kinds, and the light colour scheme', () => {
  const light = readTheme(cas.themes.light)
  expect(light.colour_scheme).toBe('light')
  const kinds = (theme: Theme) => Object.fromEntries(Object.entries(theme.tokens).map(([name, token]) => [name, token.kind]))
  expect(kinds(light)).toEqual(kinds(dark))
  expect(cas.theme).toEqual(cas.themes.dark)
})

test('the app capsule\'s appearance.theme picks the theme; an image with no theme list draws its one theme', () => {
  const picked = (value: unknown) => {
    const image = structuredClone(cas) as unknown as AppImage
    const entry = settingEntry(image, image.capsules['cas.app'], 'appearance.theme')!
    entry.layers!.personal = { store: 'personal', value } as never
    image.capsules['cas.app'].settings['appearance.theme'] = entry
    return image
  }
  const image = structuredClone(cas) as unknown as AppImage
  expect(activeTheme(image, 'cas.app').id).toBe('dark')
  expect(activeTheme(picked('light'), 'cas.app')).toEqual(cas.themes.light)
  expect(activeTheme(picked('dark'), 'cas.app')).toEqual(cas.themes.dark)
  // The image's theme is its default and stands for its own id, as a reader of theme alone draws it.
  const edited = picked('dark')
  edited.theme = { ...edited.theme, tokens: { ...edited.theme.tokens, surface: { kind: 'colour', value: '#223344' } } }
  expect(activeTheme(edited, 'cas.app')).toBe(edited.theme)
  // A root the image doesn't draw carries no setting, so the default theme is drawn.
  expect(activeTheme(picked('light'), 'nowhere').id).toBe('dark')
  // A pick the image doesn't carry is an error, never a fallback.
  expect(() => activeTheme(picked('sepia'), 'cas.app')).toThrow('The image has no theme sepia. Recompile the image.')
  const { themes: _, ...older } = picked('dark')
  expect(activeTheme(older as AppImage, 'cas.app').id).toBe('dark')
  const { themes: __, ...olderLight } = picked('light')
  expect(() => activeTheme(olderLight as AppImage, 'cas.app')).toThrow('The image has no theme light.')
})

test('picking light restyles the drawn app root from the light tokens', async () => {
  const image = await readImage(structuredClone(cas))
  const light = structuredClone(image)
  const entry = settingEntry(light, light.capsules['cas.app'], 'appearance.theme')!
  entry.layers!.personal = { store: 'personal', value: 'light' } as never
  light.capsules['cas.app'].settings['appearance.theme'] = entry
  const { container, rerender } = render(<ImageView image={image} appId="cas.app" />)
  const root = container.querySelector<HTMLElement>('[data-capsule-id="cas.app"]')!
  expect(root.style.getPropertyValue('--theme-surface')).toBe(dark.tokens.surface.value)
  rerender(<ImageView image={light} appId="cas.app" />)
  const redrawn = container.querySelector<HTMLElement>('[data-capsule-id="cas.app"]')!
  for (const [name, token] of Object.entries(cas.themes.light.tokens).filter(([, token]) => token.kind === 'colour'))
    expect(redrawn.style.getPropertyValue(`--theme-${name}`)).toBe(token.value)
  expect(redrawn.style.colorScheme).toBe('light')
})

// Goal 22 (decision theme_follow_rules_and_shapes): the app's theme follows the device or the app's ordered rules, and a
// value the person set wins. layered puts each value in the layer given on the app capsule.
type Layered = [setting: string, layer: 'shared' | 'personal', value: unknown]
function layered(...values: Layered[]): AppImage {
  const image = structuredClone(cas) as unknown as AppImage
  for (const [id, layer, value] of values) {
    const capsule = image.capsules['cas.app']
    const entry = capsule.settings[id] ?? settingEntry(image, capsule, id)!
    entry.layers![layer] = { store: layer, value } as never
    capsule.settings[id] = entry
  }
  return image
}
const HOUR = 3_600_000
const themeOf = (image: AppImage, context: Parameters<typeof activeTheme>[2] = {}) => activeTheme(image, 'cas.app', context).id

test('Follow device takes the theme whose colour scheme matches the device, and keeps the pick without a device answer', () => {
  const follow = layered(['appearance.theme_follow_device', 'shared', true])
  expect(themeOf(follow, { device: 'light' })).toBe('light')
  expect(themeOf(follow, { device: 'dark' })).toBe('dark')
  expect(themeOf(follow)).toBe('dark')
  // A pick that matches the device is kept; one that doesn't gives way to the default, then the first by id.
  const mint = (image: AppImage) => { image.themes!.mint = { ...image.themes!.light, id: 'mint' }; return image }
  expect(themeOf(mint(layered(['appearance.theme_follow_device', 'shared', true], ['appearance.theme', 'shared', 'mint'])), { device: 'light' })).toBe('mint')
  expect(themeOf(mint(layered(['appearance.theme_follow_device', 'shared', true], ['appearance.theme', 'shared', 'mint'])), { device: 'dark' })).toBe('dark')
  expect(themeOf(mint(layered(['appearance.theme_follow_device', 'shared', true])), { device: 'light' })).toBe('light')
  // Off, the device is ignored.
  expect(themeOf(layered(), { device: 'light' })).toBe('dark')
})

test('theme rules apply in order by page and time of day, a window may wrap midnight, and the first match wins', () => {
  const rules = [{ theme: 'light', page: 'cas.pages.settings' }, { theme: 'dark', page: 'cas.pages.settings' },
    { theme: 'light', from: 9 * HOUR, to: 17 * HOUR }]
  const image = layered(['appearance.theme_rules', 'shared', rules])
  expect(themeOf(image, { page: 'cas.pages.settings', now: 20 * HOUR })).toBe('light')
  expect(themeOf(image, { page: 'cas.pages.home', now: 10 * HOUR })).toBe('light')
  expect(themeOf(image, { page: 'cas.pages.home', now: 17 * HOUR })).toBe('dark')
  expect(themeOf(image, { page: 'cas.pages.home', now: 9 * HOUR - 1 })).toBe('dark')
  // Without a clock a timed rule never matches.
  expect(themeOf(image, { page: 'cas.pages.home' })).toBe('dark')
  const night = { theme: 'light', from: 22 * HOUR, to: 6 * HOUR }
  expect([23 * HOUR, 0, 6 * HOUR - 1, 6 * HOUR, 12 * HOUR].map(now => inWindow(night, now))).toEqual([true, true, true, false, false])
  expect(inWindow({ theme: 'light', from: 18 * HOUR }, 23 * HOUR)).toBe(true)
  expect(inWindow({ theme: 'light', to: 8 * HOUR }, 9 * HOUR)).toBe(false)
  // A rule naming a theme the image lacks is an error, never a fallback, as is a malformed rule.
  expect(() => themeOf(layered(['appearance.theme_rules', 'shared', [{ theme: 'sepia' }]]))).toThrow('The image has no theme sepia.')
  expect(() => themeOf(layered(['appearance.theme_rules', 'shared', [{ theme: 'light', from: 86_400_000 }]]))).toThrow('theme rule 1 is invalid')
  expect(() => themeOf(layered(['appearance.theme_rules', 'shared', { theme: 'light' }]))).toThrow('not a list')
})

test('the person\'s own pick wins over the rules, and their own Follow device over both; Follow device for everyone yields to a rule', () => {
  const rule: Layered = ['appearance.theme_rules', 'shared', [{ theme: 'light' }]]
  expect(themeOf(layered(rule))).toBe('light')
  expect(themeOf(layered(rule, ['appearance.theme', 'personal', 'dark']))).toBe('dark')
  expect(themeOf(layered(rule, ['appearance.theme', 'shared', 'dark']))).toBe('light')
  expect(themeOf(layered(['appearance.theme_rules', 'shared', [{ theme: 'dark' }]], ['appearance.theme_follow_device', 'personal', true]),
    { device: 'light' })).toBe('light')
  expect(themeOf(layered(rule, ['appearance.theme_follow_device', 'shared', true]), { device: 'dark' })).toBe('light')
  // Turning Follow device off for yourself is no pick of a theme: the rules still apply.
  expect(themeOf(layered(rule, ['appearance.theme_follow_device', 'personal', false]))).toBe('light')
})

// A matchMedia whose dark answer the test flips, as Windows switching between light and dark does.
function fakeScheme(dark: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  const query = { get matches() { return dark }, media: '(prefers-color-scheme: dark)',
    addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener) }
  vi.stubGlobal('matchMedia', (media: string) => media === query.media ? query
    : { matches: false, media, addEventListener() {}, removeEventListener() {} })
  return { flip(next: boolean) { dark = next; act(() => { for (const listener of listeners) listener({ matches: next } as MediaQueryListEvent) }) } }
}

test('with Follow device on, the drawn app restyles live when the device flips between light and dark', async () => {
  const device = fakeScheme(true)
  const image = await readImage(layered(['appearance.theme_follow_device', 'personal', true]))
  const { container } = render(<ImageView image={image} appId="cas.app" />)
  const surface = () => container.querySelector<HTMLElement>('[data-capsule-id="cas.app"]')!.style.getPropertyValue('--theme-surface')
  expect(surface()).toBe(cas.themes.dark.tokens.surface.value)
  device.flip(false)
  expect(surface()).toBe(cas.themes.light.tokens.surface.value)
  device.flip(true)
  expect(surface()).toBe(cas.themes.dark.tokens.surface.value)
})

test('a timed theme rule restyles the drawn app at its window\'s edge with no reload', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    vi.setSystemTime(new Date(2026, 10, 10, 16, 59, 59, 500))
    const image = await readImage(layered(['appearance.theme_rules', 'shared', [{ theme: 'light', from: 9 * HOUR, to: 17 * HOUR }]]))
    const { container } = render(<ImageView image={image} appId="cas.app" />)
    const surface = () => container.querySelector<HTMLElement>('[data-capsule-id="cas.app"]')!.style.getPropertyValue('--theme-surface')
    expect(surface()).toBe(cas.themes.light.tokens.surface.value)
    act(() => { vi.advanceTimersByTime(500) })
    expect(surface()).toBe(cas.themes.dark.tokens.surface.value)
  } finally { vi.useRealTimers() }
})

// A sleeping device fires its timers late: the clock is read again when the page shows, so the theme is right at once.
test('after the device sleeps past a rule\'s edge, showing the page again restyles the app', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    vi.setSystemTime(new Date(2026, 10, 10, 16, 0, 0, 0))
    const image = await readImage(layered(['appearance.theme_rules', 'shared', [{ theme: 'light', from: 9 * HOUR, to: 17 * HOUR }]]))
    const { container } = render(<ImageView image={image} appId="cas.app" />)
    const surface = () => container.querySelector<HTMLElement>('[data-capsule-id="cas.app"]')!.style.getPropertyValue('--theme-surface')
    expect(surface()).toBe(cas.themes.light.tokens.surface.value)
    // The wall clock moves on to 18:00 while no timer runs, as on a laptop with its lid shut.
    vi.setSystemTime(new Date(2026, 10, 10, 18, 0, 0, 0))
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(surface()).toBe(cas.themes.dark.tokens.surface.value)
  } finally { vi.useRealTimers() }
})

test('a theme rule for one page restyles the drawn app when that page opens and when it closes', async () => {
  const image = await readImage(layered(['appearance.theme_rules', 'shared', [{ theme: 'light', page: 'cas.pages.settings' }]]))
  const view = render(<ImageView image={image} appId="cas.app" pageId="cas.pages.home" />)
  const surface = () => view.container.querySelector<HTMLElement>('[data-capsule-id="cas.app"]')!.style.getPropertyValue('--theme-surface')
  expect(surface()).toBe(cas.themes.dark.tokens.surface.value)
  view.rerender(<ImageView image={image} appId="cas.app" pageId="cas.pages.settings" />)
  expect(surface()).toBe(cas.themes.light.tokens.surface.value)
  view.rerender(<ImageView image={image} appId="cas.app" pageId="cas.pages.home" />)
  expect(surface()).toBe(cas.themes.dark.tokens.surface.value)
})

test('a Follow device value that is not on or off is an error, never read as on', () => {
  expect(() => themeOf(layered(['appearance.theme_follow_device', 'shared', 'yes']), { device: 'light' }))
    .toThrow('Follow device on cas.app is "yes", not on or off. Recompile the image.')
})

// Goal 22b (decision theme_follow_rules_and_shapes): a theme may carry a wallpaper, a density and a shape, each under its
// own name; a capsule's own appearance.shape wins over the theme's shape.
const extras = { wallpaper: { kind: 'wallpaper', value: 'grid' }, density: { kind: 'density', value: 'compact' }, shape: { kind: 'shape', value: 'bevel' } }
const blueprintSource = (tokens: Record<string, unknown> = extras) =>
  ({ ...structuredClone(cas.themes.dark), id: 'blueprint', label_key: 'theme.blueprint', tokens: { ...cas.themes.dark.tokens, ...tokens } })
// A setting's value at a layer on any capsule of a raw image, as layered() does for the app capsule.
function setAt(image: AppImage, id: string, setting: string, layer: 'shared' | 'personal', value: unknown) {
  const capsule = image.capsules[id]
  const entry = capsule.settings[setting] ?? settingEntry(image, capsule, setting)!
  entry.layers![layer] = { store: layer, value } as never
  capsule.settings[setting] = entry
}

test('a theme\'s wallpaper draws from its own colours, its density scales the pad, and a theme without them draws neither', () => {
  const style = themeStyle(readTheme(blueprintSource())) as Record<string, string>
  expect(style['--theme-wallpaper']).toContain('linear-gradient(var(--theme-line_2) 1px, transparent 1px) 0 0 / 24px 24px fixed')
  expect(style['--theme-wallpaper']).not.toMatch(/url\(/)
  expect(style['--theme-pad']).toBe('9px')
  const spacious = themeStyle(readTheme(blueprintSource({ density: { kind: 'density', value: 'spacious' } }))) as Record<string, string>
  expect(spacious['--theme-pad']).toBe('18px')
  const plain = themeStyle(dark) as Record<string, string>
  expect([plain['--theme-wallpaper'], plain['--theme-pad']]).toEqual(['none', '12px'])
})

test('the reader refuses a wallpaper, density or shape token under another name, and a wallpaper that is not a named one', () => {
  expect(() => readTheme(blueprintSource({ corner: { kind: 'shape', value: 'bevel' } })))
    .toThrow('The image theme\'s shape token must be named shape, not corner.')
  expect(() => readTheme(blueprintSource({ wallpaper: { kind: 'wallpaper', value: 'url(https://example.com/a.png)' } })))
    .toThrow('The image theme\'s token wallpaper has an invalid value.')
  expect(() => readTheme(blueprintSource({ density: { kind: 'density', value: 'huge' } })))
    .toThrow('The image theme\'s token density has an invalid value.')
})

const blueprintImage = async (own: [string, 'shared' | 'personal', string][] = []) => {
  const raw = layered(['appearance.theme', 'personal', 'blueprint'])
  raw.themes!.blueprint = blueprintSource() as never
  raw.text['en-GB']['theme.blueprint'] = { text: 'Blueprint' }
  for (const [id, layer, shape] of own) setAt(raw, id, 'appearance.shape', layer, shape)
  return readImage(raw)
}

test('the picked theme\'s shape frames each capsule that sets none of its own, and a capsule\'s own shape wins', async () => {
  // Rounded set by the person is their own shape too: it wins over the theme's bevel. A host takes a shape that
  // doesn't clip (square) but never a clipped one, its own or the theme's.
  // Issue #659: Home draws its launcher and the shell's side bar, not the old text and header.
  const image = await blueprintImage([['cas.pages.home.apps', 'shared', 'notch'], ['cas.sidebar', 'personal', 'rounded'],
    ['cas.navigation', 'shared', 'square']])
  const { container } = render(<ImageView image={image} appId="cas.app" pageId="cas.pages.home" />)
  const surface = (id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
  expect(surface('cas.pages.home.apps').dataset.shape).toBe('notch')
  expect(surface('cas.sidebar').dataset.shape).toBeUndefined()
  expect(surface('cas.navigation').dataset.shape).toBe('square')
  expect(surface('cas.app').style.getPropertyValue('--theme-wallpaper')).toContain('linear-gradient')
  expect(surface('cas.app').style.getPropertyValue('--theme-pad')).toBe('9px')
})

test('the app and its pages keep plain corners, and a clipped shape frames only a leaf drawn in full and not floating', async () => {
  const image = await blueprintImage([['cas.pages.home', 'shared', 'square']])
  const full = { form: 'full', floats: false }
  expect([capsuleShape(image, 'cas.app', 'bevel', full), capsuleShape(image, 'cas.pages.home', 'bevel', full)]).toEqual([undefined, undefined])
  expect(capsuleShape(image, 'cas.pages.home.text', 'bevel', full)).toBe('bevel')
  // A clipped shape would cut away what a host holds, an icon's badge or marker, or a floating capsule's grips.
  for (const shape of ['bevel', 'notch', 'scoop']) {
    expect(capsuleShape(image, 'cas.navigation', shape, full), `a host in ${shape}`).toBeUndefined()
    expect(capsuleShape(image, 'cas.pages.home.text', shape, { form: 'icon', floats: false }), `an icon in ${shape}`).toBeUndefined()
    expect(capsuleShape(image, 'cas.pages.home.text', shape, { form: 'full', floats: true }), `floating in ${shape}`).toBeUndefined()
  }
  expect([capsuleShape(image, 'cas.navigation', 'squircle', full), capsuleShape(image, 'cas.pages.home.text', 'square', { form: 'icon', floats: true })])
    .toEqual(['squircle', 'square'])
})

test('switching from Blueprint to a shipped theme clears every shape, the wallpaper and the density with no reload', async () => {
  const { container, rerender } = render(<ImageView image={await blueprintImage()} appId="cas.app" pageId="cas.pages.home" />)
  const app = () => container.querySelector<HTMLElement>('[data-capsule-id="cas.app"]')!
  expect(container.querySelector('[data-capsule-id="cas.pages.home.apps"]')!.getAttribute('data-shape')).toBe('bevel')
  rerender(<ImageView image={await readImage(layered(['appearance.theme', 'personal', 'dark']))} appId="cas.app" pageId="cas.pages.home" />)
  expect(container.querySelectorAll('[data-shape]')).toHaveLength(0)
  expect([app().style.getPropertyValue('--theme-wallpaper'), app().style.getPropertyValue('--theme-pad')]).toEqual(['none', '12px'])
})

test('with the shipped themes no capsule takes a shape of its own, so nothing changes shape', async () => {
  const { container } = render(<ImageView image={await readImage(structuredClone(cas))} appId="cas.app" pageId="cas.pages.home" />)
  expect(container.querySelectorAll('[data-shape]')).toHaveLength(0)
  expect(container.querySelector<HTMLElement>('[data-capsule-id="cas.app"]')!.style.getPropertyValue('--theme-wallpaper')).toBe('none')
})

test('a clipped shape cuts only its corners and keeps the focus ring inside its edge', async () => {
  const css = (await vi.importActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs')).readFileSync('src/style.css', 'utf8')
  expect(css).toContain('[data-capsule-id]:focus-visible:not([data-pointer-focus]) { outline: 3px solid var(--theme-accent); outline-offset: -3px; }')
  for (const shape of ['bevel', 'notch', 'scoop']) {
    const rule = css.match(new RegExp(`\\[data-shape="${shape}"\\] \\{[^}]*\\}`))?.[0]
    expect(rule, shape).toMatch(/clip-path|mask/)
    expect(rule, shape).not.toMatch(/outline/)
  }
})

test('Settings shows a Follow device switch beside the Theme field', async () => {
  const image = await readImage(structuredClone(cas))
  const { container } = render(<ImageView image={image} pageId="cas.pages.settings" />)
  const field = container.querySelector<HTMLElement>('[data-capsule-id="cas.pages.settings.theme-follow-device"]')!
  expect(field.textContent).toContain('Follow device')
  expect(within(field).getByRole('switch', { name: 'Follow device' })).toHaveProperty('checked', false)
})

// The names the Theme field offers: each theme the image carries by id, with the text of its label_key, in id order.
const themeNames = (image: AppImage) => Object.entries(image.themes!)
  .map(([id, theme]) => [id, image.text['en-GB'][theme.label_key].text])
  .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)

// Triage 2679: the Theme field offers each theme by its name, the text of the theme document's label_key, and saves its id.
test('the Theme field offers each theme by its name and keeps its id as the value', async () => {
  const image = await readImage(structuredClone(cas))
  // Deliberately unlike the id: the name must come from the theme's label_key text.
  image.text['en-GB'][image.themes!.light.label_key] = { text: 'Daylight' }
  const { container } = render(<ImageView image={image} pageId="cas.pages.settings" />)
  const field = container.querySelector<HTMLElement>('[data-capsule-id="cas.pages.settings.theme"]')!
  const options = within(field).getAllByRole('option') as HTMLOptionElement[]
  expect(options.map(option => [option.value, option.textContent])).toEqual(themeNames(image))
  expect(themeNames(image).find(([id]) => id === 'light'), 'the name is the label_key text, not the id').toEqual(['light', 'Daylight'])
  expect(within(field).getByRole('combobox')).toHaveProperty('value', 'dark')
})

// Goal 1: appearance.theme refers to a theme the world holds, so the field offers every theme the image carries, a saved
// one included, and a value naming a theme the image lacks doesn't fit, naming it.
test('the Theme field offers every theme the image carries, and a theme it lacks does not fit', async () => {
  const image = await readImage(structuredClone(cas))
  image.themes!.mint = { ...image.themes!.light, id: 'mint', label_key: 'theme.mint' }
  image.text['en-GB']['theme.mint'] = { text: 'Mint' }
  const { container } = render(<ImageView image={image} pageId="cas.pages.settings" />)
  const field = container.querySelector<HTMLElement>('[data-capsule-id="cas.pages.settings.theme"]')!
  const options = within(field).getAllByRole('option') as HTMLOptionElement[]
  expect(options.map(option => [option.value, option.textContent])).toEqual(themeNames(image))
  expect(themeNames(image).map(([id]) => id), 'the saved theme is offered beside the shipped ones').toContain('mint')
  expect(settingMisfit(image, 'appearance.theme', { kind: 'ref', to: 'theme' }, 'mint')).toBeUndefined()
  expect(settingMisfit(image, 'appearance.theme', { kind: 'ref', to: 'theme' }, 'sepia')).toBe('value: theme "sepia" is not in the image')
})

test('the reader refuses a theme list without the default theme or with a theme filed under another id', async () => {
  const { themes: _, ...older } = structuredClone(cas)
  await expect(readImage(older)).resolves.toBeTruthy()
  const missing = structuredClone(cas) as Record<string, unknown>
  missing.themes = { light: cas.themes.light }
  await expect(readImage(missing)).rejects.toThrow('The image has no valid theme list. Recompile the image.')
  const misfiled = structuredClone(cas) as Record<string, unknown>
  misfiled.themes = { dark: cas.themes.dark, sepia: cas.themes.light }
  await expect(readImage(misfiled)).rejects.toThrow('The image theme sepia is filed under another id. Recompile the image.')
  const broken = structuredClone(cas)
  broken.themes.light.tokens.surface.value = 'white'
  await expect(readImage(broken)).rejects.toThrow('token surface has an invalid value')
})

// A stand-in for the device's prefers-reduced-motion answer, which jsdom has no matchMedia for.
function fakeDevice(matches: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  const query = { matches, addEventListener: (_: 'change', listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeEventListener: (_: 'change', listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener) }
  vi.stubGlobal('matchMedia', () => query)
  return (next: boolean) => { query.matches = next; act(() => { for (const listener of listeners) listener({ matches: next } as MediaQueryListEvent) }) }
}

test('the drawn app capsule publishes its state.reduced_motion answer on the document root, for style.css to read', () => {
  const ask = fakeDevice(false)
  const view = render(<ImageView image={frameImage()} />)
  // follow_device is the catalogue default: the device's own answer, live as the media rule always was.
  expect(document.documentElement.dataset.reducedMotion).toBe('off')
  ask(true)
  expect(document.documentElement.dataset.reducedMotion).toBe('on')
  // on wins over a device that doesn't ask, off wins over one that does.
  view.rerender(<ImageView image={frameImage({ 'cas.app': { 'state.reduced_motion': 'on' } })} />)
  expect(document.documentElement.dataset.reducedMotion).toBe('on')
  view.rerender(<ImageView image={frameImage({ 'cas.app': { 'state.reduced_motion': 'off' } })} />)
  expect(document.documentElement.dataset.reducedMotion).toBe('off')
  // A redraw with a new image (a stored value arriving live) republishes the answer; unmounting removes it, so the
  // device's own media rule decides again.
  view.rerender(<ImageView image={frameImage({ 'cas.app': { 'state.reduced_motion': 'on' } })} />)
  expect(document.documentElement.dataset.reducedMotion).toBe('on')
  view.unmount()
  expect(document.documentElement.dataset.reducedMotion).toBeUndefined()
})

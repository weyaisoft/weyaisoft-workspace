// trace: BRN-0015 BRN-0024 REQ-0028 REQ-0030
// Goal 28f (issue #629): a store holds several apps, each an app capsule with no home and every capsule it is made of
// under it. The address names the one drawn (?app=); a launcher capsule lists them all, and a tab bound to another app's
// root opens that app. Opening an app loads the page anew at its address, so a reload stays in it and nothing the last
// app ran (a session, its scripts' timers) carries over.
// Which apps are listed: those that say what they are for (text.purpose_key), so the schema examples the store holds
// beside them stay out of the way. The one the launcher sits in comes first, marked as open; the rest follow by name.
// Each tile's mark is the app's appearance.icon drawn in that app's own theme, so the launcher shows each app's look.
import { Fragment, useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { glyphFor } from './forms'
import { appOf, setting, text, type AppImage } from './image'

export { appOf }
import type { RendererView } from './renderers'
import { activeTheme, themeStyle, type Theme } from './theme'

export interface AppTile {
  id: string; name: string; purpose: string; icon: string; current: boolean; href: string
  look: { surface: string; accent: string; line: string; loss: string; font: string }
  // Whether the app holds a launcher drawn in full, so the switcher's All apps leads to it (issue #659).
  launcher: boolean
  // Issue #659: the tile's band in the app's own theme (its surfaces, text colour, wallpaper and the theme's name), and
  // the titles of the app's pages in their order.
  band: { surface: string; raised: string; text: string; wallpaper: string; theme: string }
  pages: string[]
}

const has = (image: AppImage, id: string) => Object.hasOwn(image.capsules, id)
const purposeKey = (image: AppImage, id: string) => (image.capsules[id].text as { purpose_key?: unknown }).purpose_key
const word = (image: AppImage, locale: string, key: unknown) => {
  if (typeof key !== 'string') return undefined
  try { return text(image, locale, key) } catch { return undefined }
}
// The apps a launcher lists, of the roots the frame can draw: each that names its purpose in the locale's text.
export function listedApps(image: AppImage, locale: string, roots: readonly string[]): string[] {
  return roots.filter(id => has(image, id) && word(image, locale, purposeKey(image, id)) !== undefined)
}

// The app an address that names none opens: the first listed app (by id) that holds a launcher, so the store opens on its
// launcher; else the first listed app; else the first app.
export function openingApp(image: AppImage, locale: string, roots: readonly string[]): string {
  const listed = listedApps(image, locale, roots)
  const holders = new Set(Object.entries(image.capsules).filter(([, capsule]) => capsule.renderer === 'launcher')
    .map(([id]) => appOf(image, id)))
  return listed.find(id => holders.has(id)) ?? listed[0] ?? roots[0]
}

// The address of an app: this one's, naming the app and no page, so its own first page shows.
// Issue #659: with a page, that page of the app (a shell's tab bound to one app's page, opened from another).
export function appHref(id: string, from = typeof window === 'undefined' ? 'http://localhost/' : window.location.href, page?: string): string {
  const url = new URL(from)
  url.searchParams.set('app', id)
  if (page === undefined) url.searchParams.delete('page'); else url.searchParams.set('page', page)
  return `${url.pathname}${url.search}`
}
export function openApp(id: string, page?: string) { window.location.assign(appHref(id, undefined, page)) }

const colour = (theme: Theme, token: string, fallback: string) => {
  const value = theme.tokens[token]?.value
  return typeof value === 'string' ? value : fallback
}
const fonts: Record<string, string> = { inter: 'Inter, system-ui, sans-serif', system: 'system-ui, sans-serif',
  serif: 'Georgia, "Times New Roman", serif', mono: 'ui-monospace, Consolas, monospace' }

// The names of an app's shown pages as its own tabs give them, in the order its navigation lists them (each capsule's
// own, by placement.order, with one put elsewhere by placement.target last), then any page without a tab by its title.
function pagesOf(image: AppImage, locale: string, app: string): string[] {
  const shown = (id: string) => setting(image.capsules[id], 'placement.shown') !== false
  const order = (id: string) => { const value = setting(image.capsules[id], 'placement.order'); return typeof value === 'number' ? value : 0 }
  const away = (id: string) => { const target = setting(image.capsules[id], 'placement.target'); return typeof target === 'string' && target.includes('/') ? 1 : 0 }
  const title = (id: string) => word(image, locale, image.capsules[id].text.title_key) ?? id
  const pages = Object.keys(image.capsules).filter(id => image.capsules[id].renderer === 'page' && image.capsules[id].home?.capsule === app && shown(id))
  const children = new Map<string, string[]>()
  for (const [id, capsule] of Object.entries(image.capsules)) if (capsule.home && shown(id))
    children.set(capsule.home.capsule, [...children.get(capsule.home.capsule) ?? [], id])
  const named = new Map<string, string>()
  const walk = (id: string, seen: Set<string>) => {
    if (seen.has(id)) return
    seen.add(id)
    const capsule = image.capsules[id], key = capsule.family?.binding?.kind === 'record' ? capsule.family.binding.key : undefined
    if (capsule.renderer === 'tab' && key !== undefined && pages.includes(key) && !named.has(key)) named.set(key, title(id))
    for (const child of [...children.get(id) ?? []].sort((a, b) => away(a) - away(b) || order(a) - order(b) || a.localeCompare(b, 'en'))) walk(child, seen)
  }
  walk(app, new Set())
  return [...named.values(), ...pages.filter(page => !named.has(page)).sort((a, b) => a.localeCompare(b, 'en')).map(title)]
}

// The launcher's tiles. An app whose theme or icon can't be read still gets a tile, in the image's default theme and the
// capsule mark, so one broken app never hides the others.
export function appTiles(image: AppImage, locale: string, here: string | undefined, roots: readonly string[]): AppTile[] {
  const collator = new Intl.Collator(locale)
  const holders = new Set(Object.entries(image.capsules).filter(([, capsule]) => capsule.renderer === 'launcher'
    && setting(capsule, 'placement.display') !== 'compact').map(([id]) => appOf(image, id)))
  return listedApps(image, locale, roots).map(id => {
    const capsule = image.capsules[id]
    let theme: Theme
    try { theme = activeTheme(image, id) } catch { theme = image.theme }
    const icon = setting(capsule, 'appearance.icon')
    return { id, name: word(image, locale, capsule.text.title_key) ?? id, purpose: word(image, locale, purposeKey(image, id))!,
      icon: typeof icon === 'string' ? icon : 'capsule', current: id === here, href: appHref(id), launcher: holders.has(id),
      band: { surface: colour(theme, 'surface', '#14171c'), raised: colour(theme, 'surface_2', '#1b1f26'), text: colour(theme, 'text', '#e6e9ef'),
        wallpaper: typeof theme.tokens.wallpaper?.value === 'string' ? theme.tokens.wallpaper.value : 'none',
        theme: word(image, locale, theme.label_key) ?? theme.id },
      pages: pagesOf(image, locale, id),
      look: { surface: colour(theme, 'surface_2', '#1b1f26'), accent: colour(theme, 'accent', '#4f8cff'),
        line: colour(theme, 'line_2', '#2a303a'), loss: colour(theme, 'loss', '#e85243'), font: fonts[String(theme.tokens.body_font?.value)] ?? fonts.inter } }
  }).sort((a, b) => Number(b.current) - Number(a.current) || collator.compare(a.name, b.name) || (a.id < b.id ? -1 : 1))
}

// The words it says (packages/cas/frame/text.en-GB.json), and the English an image without them shows.
const WORDS = { here: ['cas.launcher.here', 'Open now'], none: ['cas.launcher.none', 'No apps say what they are for yet.'],
  missing: ['cas.launcher.missing.title', "This app isn't in this store"],
  asked: ['cas.launcher.missing.asked', 'The address asks for {app}.'],
  hint: ['cas.launcher.missing.hint', 'No app here has that name: it may have been removed, or the link may be mistyped. All apps lists every app this store holds.'],
  all: ['cas.launcher.missing.all', 'All apps'], store: ['cas.launcher.store', 'Capsuleer store'], look: ['cas.launcher.look', '{theme} look'],
  switch: ['cas.launcher.switch', 'Switch app'] } as const
const say = (view: RendererView, [key, english]: readonly [string, string]) => { try { return view.word(key) } catch { return english } }

// Issue #648: an address naming an app the store doesn't hold (removed since, mistyped, or not an app at all) says so,
// naming what it asked for, and links to the app that holds the launcher, drawn in that app's theme.
export function AppMissing({ image, locale, asked, home }: { image: AppImage; locale: string; asked: string; home: string }) {
  const word = ([key, english]: readonly [string, string]) => { try { return text(image, locale, key) } catch { return english } }
  let style: CSSProperties | undefined
  try { style = themeStyle(activeTheme(image, home)) } catch { style = undefined }
  const [before, ...after] = word(WORDS.asked).split('{app}')
  return <main className="app-missing" style={style} data-app-missing={asked}>
    <section className="app-missing-card" aria-labelledby="app-missing-title">
      <span className="app-missing-mark" aria-hidden="true"><svg viewBox="0 0 16 16">{glyphFor('apps')}</svg></span>
      <h1 id="app-missing-title" className="app-missing-title">{word(WORDS.missing)}</h1>
      <p className="app-missing-asked">{before}<code data-filled="">{asked}</code>{after.join('{app}')}</p>
      <p className="app-missing-hint">{word(WORDS.hint)}</p>
      <a className="app-missing-all" href={appHref(home)}>{word(WORDS.all)}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg></a>
    </section>
  </main>
}

export function Launcher({ view }: { view: RendererView }) {
  const tiles = view.apps ?? []
  if (!tiles.length) return <p className="launcher-none">{say(view, WORDS.none)}</p>
  return <ul className="launcher" role="list">
    {tiles.map(tile => {
      const look = { '--app-surface': tile.look.surface, '--app-accent': tile.look.accent, '--app-line': tile.look.line } as CSSProperties
      // Issue #659: a band in the app's own theme (its surface, wallpaper and text colour) holds its mark and name, with the
      // look's name; the purpose and pages follow below it.
      const band = { '--band-surface': tile.band.surface, '--band-raised': tile.band.raised, '--band-text': tile.band.text,
        '--band-accent': tile.look.accent, '--band-line': tile.look.line, '--band-loss': tile.look.loss } as CSSProperties
      const body = <>
        <span className="launcher-band" data-wallpaper={tile.band.wallpaper} style={band}>
          {tile.current && <span className="launcher-here"><svg viewBox="0 0 16 16" aria-hidden="true">{glyphFor('check')}</svg>{say(view, WORDS.here)}</span>}
          <span className="launcher-look">{say(view, WORDS.look).replace('{theme}', tile.band.theme)}</span>
          <span className="launcher-mark" style={look} {...view.part('icon')}>
            <svg viewBox="0 0 16 16" aria-hidden="true">{glyphFor(tile.icon)}</svg></span>
          <span className="launcher-name" style={{ fontFamily: tile.look.font }} {...view.part('label')}>{tile.name}</span>
        </span>
        <span className="launcher-words">
          <span className="launcher-purpose" {...view.part('body')}>{tile.purpose}</span>
          {tile.pages.length > 0 && <span className="launcher-pages">{tile.pages.map((name, n) => <Fragment key={n}>{n > 0 && ', '}<span>{name}</span></Fragment>)}</span>}
        </span>
        <svg className="launcher-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg>
      </>
      return <li key={tile.id}>{tile.current
        ? <span className="launcher-tile" aria-current="page" data-app={tile.id} data-selected="true" {...view.part('item')}>{body}</span>
        // A Tab stop of its own (data-focus-stop, which keys.ts honours), so the keyboard reaches each app and Enter opens it.
        : <a className="launcher-tile" href={tile.href} data-app={tile.id} data-focus-stop="" {...view.part('item')}>{body}</a>}</li>
    })}
  </ul>
}

// Issue #659: the launcher drawn compact is the app switcher. Its button names the app that is open, in that app's mark
// and type, with the store's name under it; pressing it opens a menu of the store's apps, the open one ticked, and All
// apps, which leads to the app that holds a launcher in full. Escape, a press outside it or choosing an app closes it.
export function Switcher({ view }: { view: RendererView }) {
  const tiles = view.apps ?? []
  const here = tiles.find(tile => tile.current) ?? tiles[0]
  const [open, setOpen] = useState(false)
  const menuId = useId(), box = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null)
  // The menu is fixed under the button, so a side bar that scrolls its contents never clips it.
  const [at, setAt] = useState<CSSProperties>()
  const toggle = () => {
    const rect = button.current?.getBoundingClientRect()
    if (rect) setAt({ top: rect.bottom + 4, left: rect.left })
    setOpen(!open)
  }
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])
  const all = tiles.find(tile => tile.launcher)
  const mark = (tile: AppTile) => <span className="launcher-mark switcher-mark" aria-hidden="true"
    style={{ '--app-surface': tile.look.surface, '--app-accent': tile.look.accent, '--app-line': tile.look.line } as CSSProperties}>
    <svg viewBox="0 0 16 16">{glyphFor(tile.icon)}</svg></span>
  if (!here) return <p className="launcher-none">{say(view, WORDS.none)}</p>
  return <div className="switcher" ref={box} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); button.current?.focus() }
  }}>
    <button ref={button} type="button" className="switcher-button" data-focus-stop="" aria-haspopup="menu" aria-expanded={open}
      aria-controls={open ? menuId : undefined} onClick={toggle} {...view.part('item')}>
      {mark(here)}
      <span className="switcher-words">
        <span className="switcher-name" style={{ fontFamily: here.look.font }} {...view.part('label')}>{here.name}</span>
        <span className="switcher-store">{say(view, WORDS.store)}</span>
      </span>
      <svg className="switcher-chevrons" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 6l3-3 3 3M5 10l3 3 3-3" /></svg>
    </button>
    {open && <div id={menuId} className="switcher-menu" role="menu" aria-label={say(view, WORDS.switch)} style={at}>
      <p className="switcher-heading" aria-hidden="true">{say(view, WORDS.switch)}</p>
      {tiles.map(tile => <a key={tile.id} role="menuitem" className="switcher-item" href={tile.href} data-app={tile.id}
        data-focus-stop="" aria-current={tile.current ? 'page' : undefined} {...view.part('item')}
        onClick={event => { if (tile.current) { event.preventDefault(); setOpen(false); button.current?.focus() } }}>
        {mark(tile)}
        <span className="switcher-words">
          <span className="switcher-name" style={{ fontFamily: tile.look.font }}>{tile.name}</span>
          <span className="switcher-purpose" {...view.part('body')}>{tile.purpose}</span>
        </span>
        {tile.current && <svg className="switcher-check" viewBox="0 0 16 16" aria-hidden="true">{glyphFor('check')}</svg>}
      </a>)}
      {all && <a role="menuitem" className="switcher-all" href={all.href} data-focus-stop="">
        <svg viewBox="0 0 16 16" aria-hidden="true">{glyphFor('apps')}</svg>{say(view, WORDS.all)}</a>}
    </div>}
  </div>
}

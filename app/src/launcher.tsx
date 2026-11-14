// trace: BRN-0015 BRN-0024 REQ-0028 REQ-0030
// Goal 28f (issue #629): a store holds several apps, each an app capsule with no home and every capsule it is made of
// under it. The address names the one drawn (?app=); a launcher capsule lists them all, and a tab bound to another app's
// root opens that app. Opening an app loads the page anew at its address, so a reload stays in it and nothing the last
// app ran (a session, its scripts' timers) carries over.
// Which apps are listed: those that say what they are for (text.purpose_key), so the schema examples the store holds
// beside them stay out of the way. The one the launcher sits in comes first, marked as open; the rest follow by name.
// Each tile's mark is the app's appearance.icon drawn in that app's own theme, so the launcher shows each app's look.
import type { CSSProperties } from 'react'
import { glyphFor } from './forms'
import { appOf, setting, text, type AppImage } from './image'

export { appOf }
import type { RendererView } from './renderers'
import { activeTheme, themeStyle, type Theme } from './theme'

export interface AppTile {
  id: string; name: string; purpose: string; icon: string; current: boolean; href: string
  look: { surface: string; accent: string; line: string; font: string }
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
export function appHref(id: string, from = typeof window === 'undefined' ? 'http://localhost/' : window.location.href): string {
  const url = new URL(from)
  url.searchParams.set('app', id)
  url.searchParams.delete('page')
  return `${url.pathname}${url.search}`
}
export function openApp(id: string) { window.location.assign(appHref(id)) }

const colour = (theme: Theme, token: string, fallback: string) => {
  const value = theme.tokens[token]?.value
  return typeof value === 'string' ? value : fallback
}
const fonts: Record<string, string> = { inter: 'Inter, system-ui, sans-serif', system: 'system-ui, sans-serif',
  serif: 'Georgia, "Times New Roman", serif', mono: 'ui-monospace, Consolas, monospace' }

// The launcher's tiles. An app whose theme or icon can't be read still gets a tile, in the image's default theme and the
// capsule mark, so one broken app never hides the others.
export function appTiles(image: AppImage, locale: string, here: string | undefined, roots: readonly string[]): AppTile[] {
  const collator = new Intl.Collator(locale)
  return listedApps(image, locale, roots).map(id => {
    const capsule = image.capsules[id]
    let theme: Theme
    try { theme = activeTheme(image, id) } catch { theme = image.theme }
    const icon = setting(capsule, 'appearance.icon')
    return { id, name: word(image, locale, capsule.text.title_key) ?? id, purpose: word(image, locale, purposeKey(image, id))!,
      icon: typeof icon === 'string' ? icon : 'capsule', current: id === here, href: appHref(id),
      look: { surface: colour(theme, 'surface_2', '#1b1f26'), accent: colour(theme, 'accent', '#4f8cff'),
        line: colour(theme, 'line_2', '#2a303a'), font: fonts[String(theme.tokens.body_font?.value)] ?? fonts.inter } }
  }).sort((a, b) => Number(b.current) - Number(a.current) || collator.compare(a.name, b.name) || (a.id < b.id ? -1 : 1))
}

// The words it says (capsuleer-schemas/catalogue/text.en-GB.json), and the English an image without them shows.
const WORDS = { here: ['cas.launcher.here', 'Open now'], none: ['cas.launcher.none', 'No apps say what they are for yet.'],
  missing: ['cas.launcher.missing.title', "This app isn't in this store"],
  asked: ['cas.launcher.missing.asked', 'The address asks for {app}.'],
  hint: ['cas.launcher.missing.hint', 'No app here has that name: it may have been removed, or the link may be mistyped. All apps lists every app this store holds.'],
  all: ['cas.launcher.missing.all', 'All apps'] } as const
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
      const body = <>
        <span className="launcher-mark" style={look} {...view.part('icon')}>
          <svg viewBox="0 0 16 16" aria-hidden="true">{glyphFor(tile.icon)}</svg></span>
        <span className="launcher-words">
          <span className="launcher-title">
            <span className="launcher-name" style={{ fontFamily: tile.look.font }} {...view.part('label')}>{tile.name}</span>
            {tile.current && <span className="launcher-here">{say(view, WORDS.here)}</span>}
          </span>
          <span className="launcher-purpose" {...view.part('body')}>{tile.purpose}</span>
        </span>
      </>
      return <li key={tile.id}>{tile.current
        ? <span className="launcher-tile" aria-current="page" data-app={tile.id} data-selected="true" {...view.part('item')}>{body}</span>
        // A Tab stop of its own (data-focus-stop, which keys.ts honours), so the keyboard reaches each app and Enter opens it.
        : <a className="launcher-tile" href={tile.href} data-app={tile.id} data-focus-stop="" {...view.part('item')}>{body}</a>}</li>
    })}
  </ul>
}

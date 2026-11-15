// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 ARC-0012 IMP-0012 IMP-0015
// trace: REQ-0030 ARC-0015 IMP-0017
import core from '../../capsuleer-schemas/catalogue/core.json'
import type { ReactNode } from 'react'
import { setting, type Capsule } from './image'
import { failure } from './words'

// The display forms placement.display chooses from (capsule-type.schema.json describes each one).
export const displays = ['full', 'compact', 'icon', 'plain', 'inline', 'control', 'line', 'toolbar'] as const
export type Display = typeof displays[number]
// The forms that draw a capsule's body (its hosts and its renderer's content); the rest draw only a heading or an icon.
// rail is a closed bar's form (src/frame.tsx).
const bodies = new Set(['full', 'rail', 'plain', 'toolbar'])
export const drawsBody = (form: string) => bodies.has(form)

// Only a value the capsule's type or the capsule itself sets has to be a form the type allows. The catalogue's
// default, full, also covers types without a full form (tab, control and cell set no default of their own), which
// keep drawing as their renderer draws full.
function chosen(capsule: Capsule): boolean {
  const layers = capsule.settings?.['placement.display']?.layers
  return ['type_default', 'own'].some(layer => layers?.[layer] && Object.hasOwn(layers[layer], 'value'))
}

// The forms the capsule's type allows. A package type's forms are not in the image; its renderer's forms bound them.
const formsOf = (capsule: Capsule): string[] => core.types.find(t => t.id === capsule.declaration.type.id)?.forms ??
  core.renderers.find(r => r.id === capsule.renderer)?.forms ?? []

// The capsule's resolved placement.display. Nothing about its id or key enters into it.
export function displayForm(capsule: Capsule): Display {
  const value = setting(capsule, 'placement.display')
  if (value === undefined) return 'full'
  if (!displays.includes(value as Display)) throw failure('cas.render.display', { values: displays.join(', ') })
  const type = capsule.declaration.type.id
  if (chosen(capsule) && !formsOf(capsule).includes(value as string)) throw failure('cas.render.form', { type, form: value as string })
  return value as Display
}

// Ticket 2427: when a one-row host runs out of room, its children give way to their icon form. Only a capsule whose
// type has an icon form, and that isn't already drawn as one, can give way.
export function givesWay(capsule: Capsule): boolean {
  if (!formsOf(capsule).includes('icon')) return false
  try { return displayForm(capsule) !== 'icon' } catch { return false }
}
// The order the children that can give way do so: the lowest resolved layout.collapse_order first (the catalogue's 50
// when nothing sets it), ties broken by the later capsule id first. They come back in the reverse order.
export function collapseSequence(capsules: Record<string, Capsule>, ids: readonly string[]): string[] {
  const order = (id: string) => {
    const value = setting(capsules[id], 'layout.collapse_order')
    return typeof value === 'number' && Number.isInteger(value) ? value : 50
  }
  return ids.filter(id => givesWay(capsules[id])).sort((a, b) => order(a) - order(b) || (a < b ? 1 : a > b ? -1 : 0))
}

// The form a capsule is drawn in: the frame's where it decides one (a dock's tab, a rail's children, a closed bar),
// otherwise the capsule's own display.
export function drawnForm<F extends string>(capsule: Capsule, frame: F): F | Display {
  return frame === 'full' ? displayForm(capsule) : frame
}

// Version 1 has no icon library (capsuleer-schemas/README.md), so the engine draws a small set of named glyphs, each
// in the text colour. capsule is appearance.icon's default.
const glyphs: Record<string, ReactNode> = {
  capsule: <rect x="1.5" y="4.5" width="13" height="7" rx="3.5" />,
  home: <path d="M2 7.5 8 2.5l6 5M3.5 6.5v7h3.5v-4h2v4h3.5v-7" />,
  settings: <><circle cx="8" cy="8" r="2.5" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></>,
  help: <><circle cx="8" cy="8" r="6.5" /><path d="M6 6.2a2 2 0 1 1 2.8 1.8c-.5.3-.8.7-.8 1.3v.4M8 11.5v.5" /></>,
  notes: <path d="M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3M5.5 8h5M5.5 10.5h5M5.5 13h3" />,
  activity: <path d="M1 8.5h3l2-5 4 9 2-4h3" />,
  reference: <path d="M3 3.5a2 2 0 0 1 2-2h7.5v10H5a2 2 0 0 0-2 2zM3 13.5a2 2 0 0 0 2 2h7.5v-4" />,
  // Goal 28f: marks for the apps a store holds (src/launcher.tsx).
  cup: <path d="M2.5 6h9v3.5a4 4 0 0 1-4 4h-1a4 4 0 0 1-4-4zM11.5 7h1a1.75 1.75 0 0 1 0 3.5h-1.2M5.5 1.5v2.5M8 1.5v2.5" />,
  basket: <path d="M1.5 6.5h13l-1.5 7h-10zM5 6.5l2-5M11 6.5l-2-5M5.5 9v2.5M8 9v2.5M10.5 9v2.5" />,
  apps: <><rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" /><rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" /></>,
}
export const iconNames = Object.keys(glyphs)
// The glyph for a name in the set, or the capsule glyph for any other: for a launcher's tile, where one app's bad icon
// shouldn't stop the others being listed.
export const glyphFor = (name: string): ReactNode => Object.hasOwn(glyphs, name) ? glyphs[name] : glyphs.capsule

// The glyph the resolved appearance.icon names, named by the capsule's title and marked as its icon Design part.
// A name outside the set is the capsule's own error, never another glyph.
export function Icon({ name, title, part }: { name: unknown; title: string; part: Record<string, string> }) {
  const icon = name ?? 'capsule'
  if (typeof icon !== 'string' || !Object.hasOwn(glyphs, icon))
    throw failure('cas.render.icon', { values: iconNames.join(', ') })
  return <span className="capsule-icon" role="img" aria-label={title} data-icon={icon} {...part}>
    <svg viewBox="0 0 16 16" aria-hidden="true">{glyphs[icon]}</svg></span>
}

// Children in the inline form flow in their host's text: each run of them is one block of text, so the host's grid
// lays out the run, not each capsule as a row of its own.
export function flowed<E extends { id: string; form: string }>(capsules: Record<string, Capsule>, entries: E[],
  draw: (entry: E) => ReactNode, floating = (id: string) => setting(capsules[id], 'placement.target') === 'float'): ReactNode[] {
  // A child whose form is bad draws in full, and so outside any run.
  const inline = (entry: E) => {
    if (floating(entry.id)) return true
    try { return drawnForm(capsules[entry.id], entry.form) === 'inline' } catch { return false }
  }
  const out: ReactNode[] = []
  let run: E[] = []
  const close = () => {
    if (run.length) {
      if (run.some(entry => !floating(entry.id))) out.push(<div key={`flow:${run[0].id}`} className="capsule-flow">{run.map(draw)}</div>)
      else out.push(...run.map(draw))
    }
    run = []
  }
  for (const entry of entries) {
    if (inline(entry)) run.push(entry)
    else { close(); out.push(draw(entry)) }
  }
  close()
  return out
}

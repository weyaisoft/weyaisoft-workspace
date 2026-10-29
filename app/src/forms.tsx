// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 ARC-0012 IMP-0012 IMP-0015
import core from '../../capsuleer-schemas/catalogue/core.json'
import { setting, type Capsule } from './image'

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

// The capsule's resolved placement.display. Nothing about its id or key enters into it.
export function displayForm(capsule: Capsule): Display {
  const value = setting(capsule, 'placement.display')
  if (value === undefined) return 'full'
  if (!displays.includes(value as Display)) throw Error(`placement.display must be one of ${displays.join(', ')}.`)
  // A package type's forms are not in the image; its renderer's forms bound them.
  const type = capsule.declaration.type.id
  const forms: string[] = core.types.find(t => t.id === type)?.forms ?? core.renderers.find(r => r.id === capsule.renderer)?.forms ?? []
  if (chosen(capsule) && !forms.includes(value as string)) throw Error(`A ${type} capsule can't be drawn ${value as string}.`)
  return value as Display
}

// The form a capsule is drawn in: the frame's where it decides one (a dock's tab, a rail's children, a closed bar),
// otherwise the capsule's own display.
export function drawnForm<F extends string>(capsule: Capsule, frame: F): F | Display {
  return frame === 'full' ? displayForm(capsule) : frame
}

// No icon set exists yet: every icon name draws the same capsule glyph, and the name is kept in data-icon.
export function Icon({ name, title }: { name: unknown; title: string }) {
  const icon = name ?? 'capsule'
  if (typeof icon !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(icon)) throw Error('appearance.icon must be an icon name.')
  return <span className="capsule-icon" role="img" aria-label={title} data-icon={icon}>
    <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="4.5" width="13" height="7" rx="3.5" /></svg></span>
}

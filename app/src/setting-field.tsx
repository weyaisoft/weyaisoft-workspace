// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016
// A setting_field capsule draws one setting of another capsule, read-only (ticket 1877): its family binding names it as
// <capsule id>/<setting id>. The label comes from the setting's definition, the value from the bound capsule's layers
// through resolvedSetting(), which also resolves an entry the compiler left out (with a store, the stored values
// withStoredValues put there, so a live update redraws it), the
// provenance tag names the layer that value came from, and a stored value refused for it shows in its refusal part.
// A binding that names no setting kind, no capsule, no known setting, or a setting the bound capsule's type turns off
// throws, so the capsule's boundary shows that one error and nothing else is drawn. Saving and reset come later.
import { useId } from 'react'
import { resolvedSetting, text, type AppImage, type Capsule, type Fields, type Layer } from './image'
import { settingDefinition, type StoredValueError } from './store'
import type { RendererView } from './renderers'

export interface BoundSetting { label: string; type: Fields; value: unknown; layer: Layer; refusals: string[] }

// The layers' names, in English until the text tables carry them (as the pop-out marker's label does).
const layerNames: Record<Layer, string> = { catalogue_default: 'Catalogue default', type_default: 'Type default',
  own: 'Own value', shared: 'Shared', personal: 'Personal', global_override: 'Global override' }
const units: Record<string, string> = { px: 'px', percent: '%' }

export function boundSetting(image: AppImage, capsule: Capsule, locale: string, errors: StoredValueError[]): BoundSetting {
  const binding = capsule.family?.binding
  if (!binding) throw Error('This setting field has no setting binding.')
  if (binding.kind !== 'setting') throw Error(`A setting field binds a setting, not a ${binding.kind}.`)
  const key = /^([^/]+)\/([^/]+)$/.exec(binding.key)
  if (!key) throw Error(`The binding ${binding.key} is not <capsule id>/<setting id>.`)
  const [, target, id] = key
  const bound = Object.hasOwn(image.capsules, target) ? image.capsules[target] : undefined
  if (!bound) throw Error(`The bound capsule ${target} does not exist.`)
  const definition = settingDefinition(image, id) as (Fields & { value_type: Fields }) | undefined
  if (!definition) throw Error(`The bound setting ${id} does not exist.`)
  const resolved = resolvedSetting(image, bound, id)
  if (!resolved) throw Error(`${target}'s type turns ${id} off.`)
  if (typeof definition.label_key !== 'string') throw Error(`The setting ${id} has no label.`)
  return { label: text(image, locale, definition.label_key), type: definition.value_type, ...resolved,
    refusals: errors.filter(error => error.capsule === target && error.setting === id).map(error => error.message) }
}

// Read-only until saving arrives: React needs a change handler for a controlled value, and this one does nothing.
const unchanged = () => {}
function Control({ field, id, described }: { field: BoundSetting; id: string; described: string }) {
  const common = { id, disabled: true, 'aria-describedby': described, onChange: unchanged }
  const { type, value } = field
  if (type.kind === 'bool') return <input type="checkbox" role="switch" checked={value === true} readOnly {...common} />
  if (type.kind === 'int') {
    const unit = typeof type.unit === 'string' ? units[type.unit] ?? type.unit : undefined
    return <><input type="number" step={1} min={typeof type.min === 'number' ? type.min : undefined}
      max={typeof type.max === 'number' ? type.max : undefined} value={typeof value === 'number' ? value : ''} readOnly {...common} />
      {unit && <span className="setting-unit">{unit}</span>}</>
  }
  if (type.kind === 'choice' && Array.isArray(type.values))
    return <select value={String(value)} {...common}>{type.values.map(option =>
      <option key={String(option)} value={String(option)}>{String(option)}</option>)}</select>
  return <input type="text" value={typeof value === 'string' ? value : JSON.stringify(value) ?? ''} readOnly {...common} />
}

// The field's parts, below its title heading (src/renderers.tsx), which appearance.show_title hides as on any capsule.
export function SettingField(v: RendererView) {
  const id = useId()
  // The engine resolves the binding before drawing and reports a bad one itself, so this is only a renderer drawn alone.
  const field = v.setting
  if (!field) return null
  const control = `${id}control`, provenance = `${id}provenance`, refusal = `${id}refusal`
  const described = field.refusals.length ? `${provenance} ${refusal}` : provenance
  return <div className="setting-field">
    <label htmlFor={control} {...v.part('label')}>{field.label}</label>
    <span className="setting-value" {...v.part('value')}><Control field={field} id={control} described={described} /></span>
    <span id={provenance} className="provenance-tag" {...v.part('provenance_tag')}>{layerNames[field.layer]}</span>
    <button type="button" className="reset-link" disabled {...v.part('reset_link')}>Reset</button>
    {field.refusals.length > 0 && <p id={refusal} className="setting-refusal" {...v.part('refusal')}>{field.refusals.join(' ')}</p>}
  </div>
}

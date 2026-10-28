// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
/// <reference types="vite/client" />
import index from '../../capsuleer-schemas/schemas/index.json'
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'
import { object, type AppImage, type Fields } from './image'

// Ship the reader's own indexed schema set; the image never supplies its compatibility rules.
const documents = import.meta.glob<Fields>('../../capsuleer-schemas/schemas/*.json', { eager: true, import: 'default' })
const schemaFile = (file: string) => documents[`../../capsuleer-schemas/schemas/${file}`]
export const installedSchemas = new Map(index.schemas.map(entry => {
  const schema = schemaFile(entry.file)
  if (schema?.$id !== entry.$id) throw Error(`Schema index does not match ${entry.file}.`)
  return [entry.$id, schema] as const
}))
export const kindSchemas: Record<string, string> = Object.fromEntries(
  Object.entries({ keymap: 'keymap.schema.json', menu: 'menu.schema.json', style: 'design.schema.json' })
    .map(([kind, file]) => [kind, schemaFile(file).$id as string]))
const settingTypes = new Map(catalogue.settings.map(entry => [entry.id, entry.value_type]))

// Mirrors app-image.schema.json: only declared typed values add kind dependencies. In particular,
// metadata inside ordinary record data is not another declaration, and absent optional values add nothing.
export function imageKinds(image: Pick<AppImage, 'capsules'>): Set<string> {
  const kinds = new Set<string>()
  const settingType = (id: string) => {
    const type = settingTypes.get(id)
    if (!type) throw Error(`Unknown setting in compiled image: ${id}.`)
    return type
  }
  const walk = (type: unknown, value: unknown): void => {
    if (value === undefined || value === null || !object(type)) return
    if (typeof type.kind === 'string') kinds.add(type.kind)
    switch (type.kind) {
      case 'optional': walk(type.of, value); break
      case 'list': if (Array.isArray(value)) value.forEach(item => walk(type.item, item)); break
      case 'map': if (object(value)) Object.values(value).forEach(item => walk(type.value, item)); break
      case 'object': if (object(value) && object(type.fields))
        for (const [key, item] of Object.entries(value)) walk(type.fields[key], item)
        break
      case 'union': if (object(value) && object(type.cases) && typeof value.case === 'string') walk(type.cases[value.case], value.value); break
      case 'interval': if (object(value)) for (const key of ['lo', 'hi', 'best']) walk(type.of, value[key]); break
      case 'keymap': if (object(value) && Array.isArray(value.bindings)) for (const binding of value.bindings) {
        if (object(binding) && object(binding.target) && binding.target.kind === 'setting' && Object.hasOwn(binding.target, 'value')) {
          if (typeof binding.target.setting !== 'string') throw Error('Invalid setting target in compiled keymap.')
          walk(settingType(binding.target.setting), binding.target.value)
        }
      }
    }
  }
  for (const entry of Object.values(image.capsules)) {
    const declaration: Fields = entry.declaration
    if (object(declaration.values)) for (const [id, value] of Object.entries(declaration.values)) walk(settingType(id), value)
    if (object(declaration.state_fields)) for (const field of Object.values(declaration.state_fields))
      if (object(field)) walk(field.value_type, field.default)
    if (object(declaration.logic) && object(declaration.logic.op)) walk(declaration.logic.op.value_type, declaration.logic.op.value)
    for (const [id, setting] of Object.entries(entry.settings ?? {})) for (const layer of Object.values(setting.layers ?? {}))
      if (Object.hasOwn(layer, 'value')) walk(settingType(id), layer.value)
  }
  return kinds
}

export function schemaIds(kinds: Set<string>, schemas = installedSchemas, valueSchemas = kindSchemas): string[] {
  const reached = new Set<string>(), pending = [schemaFile('app-image.schema.json').$id as string]
  for (const kind of kinds) if (valueSchemas[kind]) pending.push(valueSchemas[kind])
  const refs = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(refs)
    else if (object(value)) {
      if (typeof value.$ref === 'string' && value.$ref.split('#')[0]) pending.push(value.$ref.split('#')[0])
      Object.values(value).forEach(refs)
    }
  }
  while (pending.length) {
    const id = pending.pop()!
    if (reached.has(id)) continue
    const schema = schemas.get(id)
    if (!schema) throw Error(`The image depends on an unindexed schema: ${id}.`)
    reached.add(id)
    refs(schema)
  }
  return [...reached].sort()
}

export async function schemaDigest(image: Pick<AppImage, 'capsules'>): Promise<string> {
  // A sorted string array already has canonical JSON spelling with JSON.stringify.
  const bytes = new TextEncoder().encode(JSON.stringify(schemaIds(imageKinds(image))))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

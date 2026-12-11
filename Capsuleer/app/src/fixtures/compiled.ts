// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0040 TST-0025
// Rendering fixtures also reach the runtime now. Keep their edited settings in the compiled image's shape.
import { setting, type Capsule } from '../image'
import { repin } from '../live-store'

export function setFixed(capsule: Capsule, key: string, value: unknown, layer: 'own' | 'type_default' = 'own') {
  const source = { catalogue: 'settings', path: `/settings/${key}/scopes` }
  const entry = capsule.settings[key] ?? { policy: 'on', source, layers: {
    catalogue_default: { value: setting(capsule, key), source: { catalogue: 'settings', path: `/settings/${key}/default` } },
    type_default: { empty: true }, own: { empty: true }, shared: { store: 'shared', source },
    personal: { store: 'personal', source }, global_override: { store: 'override', source },
  } }
  const fixed = { value, source: layer === 'own'
    ? { capsule: capsule.declaration.id, path: `/values/${key}` }
    : { type: capsule.declaration.type.id, path: `/defaults/${key}` } }
  capsule.settings[key] = { ...entry, layers: { ...entry.layers, [layer]: fixed } }
}

// A type revision as the store and capc make one: every capsule of the type is re-put at its next revision, pinned to the
// new version, and every pin in the image names those revisions (src/live-store.ts repin does the same for kept entries).
export function revisedType<T extends { capsules: Record<string, { declaration: { revision: number; type: { id: string; version: number } } }> }>(
  image: T, type: string, version: number): T {
  for (const entry of Object.values(image.capsules)) if (entry.declaration.type.id === type) {
    entry.declaration.type = { ...entry.declaration.type, version }
    entry.declaration.revision += 1
  }
  repin(image as never)
  return image
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
import type { Plugin } from 'vite'
import { catalogueRenderers, rendererContracts } from './image'
import { renderers, type Renderer } from './renderers'

export function assertRegistry(registry: Record<string, Renderer>) {
  const expected = new Set(catalogueRenderers.map(r => r.id))
  for (const { id, version } of catalogueRenderers) {
    if (!Object.hasOwn(registry, id) || typeof registry[id] !== 'function') throw Error(`Renderer ${id}: missing React component.`)
    if (rendererContracts[id]?.version !== version) throw Error(`Renderer ${id}: missing or mismatched contract.`)
  }
  for (const id of [...Object.keys(registry), ...Object.keys(rendererContracts)])
    if (!expected.has(id)) throw Error(`Renderer ${id}: no catalogue entry.`)
  if (new Set(Object.values(registry)).size !== expected.size) throw Error('Each renderer needs its own React component.')
}
export function registryCheck(registry = renderers): Plugin {
  return { name: 'capsule-renderer-registry', buildStart() { assertRegistry(registry) } }
}

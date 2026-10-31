// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0025 BRN-0027 BRN-0030 BRN-0038
// trace: REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0037 ARC-0009 IMP-0007
// capc's intended_alternative (schema.rs): identify a branch without changing validation or fallback diagnostics.
export function intendedAlternative(branches, value, base, resolve, same) {
  function collect(schema, base, path, visiting, fields) {
    if (!schema || typeof schema !== 'object' || Array.isArray(schema) || visiting.has(schema)) return
    visiting.add(schema)
    if (path.length) {
      const constants = []
      if (Object.hasOwn(schema, 'const')) constants.push(schema.const)
      if (Array.isArray(schema.enum) && schema.enum.length === 1) constants.push(schema.enum[0])
      if (constants.length) {
        const key = JSON.stringify(path)
        if (!fields.has(key)) fields.set(key, { path, constants: [] })
        fields.get(key).constants.push(...constants)
      }
    }
    if (typeof schema.$ref === 'string') {
      let target
      // Like capc, unresolved refs supply no discriminator; validation owns their refusal.
      try { target = resolve(schema.$ref, base) } catch { target = undefined }
      if (target) collect(target.node, target.base, path, visiting, fields)
    }
    for (const [name, sub] of Object.entries(schema.properties ?? {})) collect(sub, base, [...path, name], visiting, fields)
    for (const sub of schema.allOf ?? []) collect(sub, base, path, visiting, fields)
    visiting.delete(schema)
  }
  const fields = branches.map(branch => {
    const fields = new Map()
    collect(branch, base, [], new Set(), fields)
    return fields
  })
  const paths = new Map(fields.flatMap(fields => [...fields].map(([key, field]) => [key, field.path])))
  const equal = (a, b) => a === undefined || b === undefined ? a === b
    : a.constants.length === b.constants.length && a.constants.every((constant, i) => same(constant, b.constants[i]))
  const distinct = [...paths].filter(([key]) => fields.length === 1 || !fields.every(field => equal(fields[0].get(key), field.get(key))))
  const depth = distinct.reduce((depth, [, path]) => Math.min(depth, path.length), Infinity)
  const shallow = distinct.filter(([, path]) => path.length === depth)
  let intended
  for (const [index, field] of fields.entries()) {
    let matched = false, mismatch = false
    for (const [key, path] of shallow) {
      const constants = field.get(key)?.constants
      const at = path.reduce((at, name) => at !== null && typeof at === 'object' && !Array.isArray(at) && Object.hasOwn(at, name) ? at[name] : undefined, value)
      if (!constants || at === undefined) continue
      if (constants.some(constant => !same(constant, at))) { mismatch = true; break }
      matched = true
    }
    if (matched && !mismatch) {
      if (intended !== undefined) return undefined
      intended = index
    }
  }
  return intended
}

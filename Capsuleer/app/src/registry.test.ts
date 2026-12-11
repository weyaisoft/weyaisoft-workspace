// @vitest-environment node
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012 TST-0011 TST-0020
import { expect, test } from 'vitest'
import { build } from 'vite'
import { assertRegistry, registryCheck } from './registry-check'
import { renderers } from './renderers'

test('the real registry covers the catalogue and contracts exactly', () => {
  expect(() => assertRegistry(renderers)).not.toThrow()
})
test('a production build fails with the missing renderer id', async () => {
  const missing = { ...renderers }; delete missing.chart
  await expect(build({ configFile: false, logLevel: 'silent', plugins: [registryCheck(missing)], build: { write: false } })).rejects.toThrow('Renderer chart: missing React component')
})
test('a production build fails with the component that has no catalogue entry', async () => {
  const extra = { ...renderers, invented: () => null }
  await expect(build({ configFile: false, logLevel: 'silent', plugins: [registryCheck(extra)], build: { write: false } })).rejects.toThrow('Renderer invented: no catalogue entry')
})

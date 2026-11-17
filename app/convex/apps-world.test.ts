// trace: REQ-0009 REQ-0006 BRN-0124
// The owner's ten apps (scripts/cas.py --world <name>): each an app an agent built through the agent tool from the blank
// world and exported into packages/apps/<name>. Loaded as scripts/dev_store.py loads it, the store accepts the seed and
// emits an image of the app with pages, one navigation standing for them, and a theme of its own, so the checkout opens
// it as built.
/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import schema from './schema'
import { apps, baseline, seed } from '../seed-world'

const modules = import.meta.glob('./**/*.*s')
const KEY = 'a'.repeat(64)
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 10, 17, 9)); vi.stubEnv('CAS_STORE_KEY', KEY) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

const built = apps()
test.runIf(built.length === 0)('no app is built into packages/apps yet', () => { expect(built).toEqual([]) })

test.each(built)('%s loads from packages/apps as the agent built it: pages, one navigation and a theme of its own', async name => {
  const t = convexTest(schema, modules)
  await t.mutation(api.store.load_world_batch, { key: KEY, batch: JSON.stringify({ sequence: 0, total: 1, documents: baseline() }), finish: true })
  await t.mutation(api.store.apply_change_set, { key: KEY, name: `packages/apps/${name}/seed`, change_set: JSON.stringify(seed(`packages/apps/${name}`)) })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  const row = await t.query(api.store.app_image, { key: KEY }) as { revision: number; image: string }
  expect(row.revision).toBe(1)
  const image = JSON.parse(row.image) as { capsules: Record<string, { renderer?: string; family?: { binding?: { key: string } }; declaration?: Record<string, any> }> }
  const drawn = (renderer: string) => Object.keys(image.capsules).filter(id => image.capsules[id].renderer === renderer).sort()
  const pages = drawn('page')
  expect(pages.length).toBeGreaterThan(1)
  // One navigation: a tab standing for each page.
  expect(drawn('tab').map(id => image.capsules[id].family?.binding?.key).sort()).toEqual(pages)
  // Its own look: the app root names a theme the seed brings, not one CAS ships.
  const theme = image.capsules['blank.app'].declaration?.values?.['appearance.theme']
  expect(seed(`packages/apps/${name}`).themes.map(t => t.id)).toContain(theme)
})

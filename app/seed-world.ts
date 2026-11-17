/// <reference types="vite/client" />
// The documents scripts/dev_store.py puts into a seed world's store, for the store tests of the worlds an agent built and
// exported (the demo, packages/demo, and the apps, packages/apps/<name>): the store's embedded baseline in
// dev_store.world_documents' order, then the seed folder as the one change set dev_store.seed_change makes of it.
import build from '../crates/capsule-store/build.rs?raw'

const FILES = Object.fromEntries(Object.entries(import.meta.glob(['../capsuleer-schemas/catalogue/**/*.json', '../capsuleer-schemas/themes/*.json',
  '../packages/demo/*.json', '../packages/apps/*/*.json'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
  .map(([path, text]) => [path.replace(/^\.\.\//, ''), text]))

/** The baseline: the catalogue files build.rs names, the migrations by number, then its folders' files sorted by name. */
export function baseline(): [string, string][] {
  const catalogue = [...build.matchAll(/"(catalogue\/[^"]+\.json)"/g)].map(m => m[1])
  const folders = [...build.matchAll(/paths\.extend\(files\(&schemas\.join\("([^"]+)"\)\)\)/g)].map(m => m[1])
  const json = (folder: string) => Object.keys(FILES).filter(p => p.startsWith(`${folder}/`) && !p.slice(folder.length + 1).includes('/')).sort()
  const migrations = Object.keys(FILES).map(p => /^capsuleer-schemas\/catalogue\/setting-migration-(\d+)\.json$/.exec(p))
    .filter(m => m !== null).sort((a, b) => Number(a![1]) - Number(b![1])).map(m => m![0])
  const paths = [...catalogue.map(n => `capsuleer-schemas/${n}`), ...migrations, ...folders.flatMap(f => json(`capsuleer-schemas/${f}`))]
  const missing = paths.filter(p => !(p in FILES))
  if (missing.length) throw Error(`the baseline lists files this helper didn't read: ${missing}`)
  return paths.map(p => [p, FILES[p]])
}

/** A seed folder (such as packages/demo) as dev_store.seed_change puts it in: each capsule new, each text entry and
 * theme added, by dev-store. */
export function seed(folder: string) {
  const docs = Object.keys(FILES).filter(p => p.startsWith(`${folder}/`) && !p.slice(folder.length + 1).includes('/')).sort()
    .map(p => JSON.parse(FILES[p]))
  const text: Record<string, Record<string, string>> = {}
  for (const doc of docs.filter(d => d.schema === 'capsuleer/text@1')) Object.assign(text[doc.locale] ??= {}, doc.entries)
  return { schema: 'capsuleer/change-set@1', id: 'world.seed', made_by: { kind: 'system', id: 'dev-store' }, intent: `Seed the world with ${folder}`,
    base_world_revision: 0, check_only: false, put: docs.filter(d => d.schema === 'capsuleer/capsule@1').map(capsule => ({ capsule, replaces_revision: null })),
    delete: [], text, themes: docs.filter(d => d.schema === 'capsuleer/theme@1') }
}

/** The apps built into packages/apps/, by folder name. */
export const apps = () => [...new Set(Object.keys(FILES).map(p => /^packages\/apps\/([^/]+)\//.exec(p)?.[1]).filter((n): n is string => !!n))].sort()

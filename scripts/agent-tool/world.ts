// trace: REQ-0004 ARC-0003 IMP-0003
// Which running store the agent tool changes (issue 681). The world is named, never guessed from what started last:
// CAS_WORLD is blank (the default), demo, cas or one of the apps, so an agent changes CAS's own world only when it is told to. A store counts
// only when its record (dev-store.json) says it holds that world; with none running, or two, the tool refuses and
// says why. No Node code here, so app/convex/agent-tool.test.ts runs it as the server does.
import type { Store } from './tools.ts'

/** Where scripts/cas.py and scripts/dev_store.py keep each world's store, from the repository root. */
export const WORLD_DIRS: Record<string, string[]> = { blank: ['temp/cas-blank', 'temp/dev-store-blank'], cas: ['temp/cas', 'temp/dev-store'],
  demo: ['temp/cas-demo', 'temp/dev-store-demo'] }
// REQ-0009: the ten apps scripts/dev_store.py APPS names, each opened with scripts/cas.py --world <name> once exported into
// packages/apps/<name>, so CAS_WORLD=<name> changes that app's store as README's Apps section says.
for (const app of ['tempo', 'housemates', 'shelf', 'streaks', 'mise', 'lifts', 'desk', 'voyage', 'recall', 'billable'])
  WORLD_DIRS[app] = [`temp/cas-${app}`, `temp/dev-store-${app}`]
/** The option scripts/cas.py starts a world with. */
export const worldFlag = (world: string) => world === 'cas' ? '' : world === 'blank' ? ' --blank' : ` --world ${world}`

/** A store answering on its port: its data folder, its record (dev-store.json) and its access key. */
export interface Answering { dir: string; record: Record_; key: string }
interface Record_ { backend: { port: number; db: string }; databases?: Record<string, { world?: string }> }
export interface Chosen { server: string; db: string; world: string; key: string; dir: string }

// The world a store holds, as scripts/dev_store.py records it when it loads one; a store recorded before worlds were
// named holds CAS's, as dev_store.py reads it too.
const worldOf = ({ backend, databases }: Record_) => databases?.[backend.db]?.world ?? 'cas'

/** The one answering store that holds `world`, or why there isn't one, in words for the agent. */
export function chooseStore(world: string, answering: Answering[]): Chosen {
  if (!Object.hasOwn(WORLD_DIRS, world)) throw new Error(`CAS_WORLD is ${JSON.stringify(world)}; it must be one of ${Object.keys(WORLD_DIRS).join(', ')}.`)
  const holding = answering.filter(a => worldOf(a.record) === world)
  const name = world === 'blank' ? 'The blank world' : world === 'cas' ? "CAS's world" : `The ${world} world`
  if (!holding.length) {
    const others = answering.map(a => `${worldOf(a.record)} (${a.record.backend.db})`)
    throw new Error(`${name} isn't running, so nothing was changed. Start it with scripts/cas.py${worldFlag(world)}` +
      `${others.length ? `; running now: ${others.join(', ')}, which this tool leaves alone unless CAS_WORLD names it` : ''}.`)
  }
  if (holding.length > 1) throw new Error(`${name} is running from ${holding.length} data folders (${holding.map(a => a.dir).join(', ')}), so nothing was changed; set CAS_DATA_DIR to the one to change.`)
  const [{ record: { backend }, key, dir }] = holding
  return { server: `http://127.0.0.1:${backend.port}`, db: backend.db, world, key, dir }
}

/** Whether the store answering on a record's port is the one that record's folder holds: it gives the record's store
 * name, and then the folder's key opens it. A store stopped without --stop (killed, or the PC restarted) leaves its
 * record naming a port another store, CAS's perhaps, may answer on now; the record's world then counts as not running.
 * The name is asked first, with no key, so a store of another name is never sent this one's key. */
export async function opens(server: string, db: string, store: Store, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    if (await (await fetcher(`${server}/instance_name`)).text() !== db) return false
    await store.query('read_store_audit', {})
    return true
  } catch { return false }
}

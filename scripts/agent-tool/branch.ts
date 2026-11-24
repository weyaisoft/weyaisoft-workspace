// trace: REQ-0015 REQ-0011 BRN-0118
// REQ-0015: an agent working on a branch of the world. branchStore puts a store in front of the store's own functions so
// the agent's operations (tools.ts, logic.ts, sight.ts) and its harness (harness.ts) work on its branch with no change of
// their own: the world's reads are made of the world as the branch has it (the store's branch_read), each change set is
// saved on the branch (branch_apply) and an undo undoes a change on it (branch_undo). The shared world is never written:
// any other write to the world is refused, and promote is a person's (the app's History). The writes that aren't the
// world's (an outside call's request and its settling, a live-state record) go to the store as they are. The branch is the maker's newest open one,
// opened at its first change when it has none; until then the agent reads the shared world, which the branch is then.
// The in-world agent always works this way (src/agent-effects.ts); the MCP server only when CAS_AGENT_BRANCH is set.
// No Node code here, so app/convex tests run it against a real store as the app does.
import { StoreError, type Maker, type Store } from './tools.ts'

/** The reads a branch answers, each as the shared world's read of the same name (lib.rs BRANCH_READS). */
export const BRANCH_READS = ['app_image', 'setting_values', 'client_world', 'history', 'person_state', 'lasting'] as const
const NOT_THE_WORLD = ['request_effects', 'settle_request', 'record_live_state']
export interface BranchSummary { id: number; made_by: Maker; base: number; made_ms: number; changes: number; edited_ms: number }

/** The newest open branch `maker` made, if any. */
export async function ownBranch(store: Store, maker: Maker): Promise<BranchSummary | undefined> {
  const open = await store.query('branches', {}) as BranchSummary[]
  return open.filter(b => b.made_by.kind === maker.kind && b.made_by.id === maker.id).sort((a, b) => b.id - a.id)[0]
}

export interface BranchStore extends Store {
  /** The branch the agent works on now, if it has one (none until its first change). */
  branch(): Promise<number | undefined>
}
export function branchStore(store: Store, maker: Maker): BranchStore {
  const makerArgs = { profile: maker.id, ...maker.kind === 'agent' ? { maker: 'agent' } : {} }
  // The branch found or opened, asked again each time, since a person may promote or discard it at any moment.
  const find = async (open: boolean) => {
    const held = await ownBranch(store, maker)
    if (held || !open) return held?.id
    return await store.mutation('branch_open', makerArgs) as number
  }
  return {
    branch: () => find(false),
    async query(name, args) {
      if (!(BRANCH_READS as readonly string[]).includes(name)) return store.query(name, args)
      const branch = await find(false)
      return branch === undefined ? store.query(name, args) : store.query('branch_read', { branch, op: name, args })
    },
    async mutation(name, args) {
      if (NOT_THE_WORLD.includes(name)) return store.mutation(name, args)
      if (name === 'apply_change_set') {
        const branch = await find(true)
        return store.mutation('branch_apply', { branch, name: args.name, change_set: args.change_set })
      }
      if (name === 'undo_change_set') {
        const branch = await find(false)
        if (branch === undefined) throw new StoreError(`${maker.id} works on a branch of the world and has made no change on one to undo.`)
        return store.mutation('branch_undo', { branch, revision: args.revision, ...makerArgs })
      }
      throw new StoreError(`${maker.id} works on a branch of the world, where ${name} isn't made; a person promotes the branch into the shared world.`)
    },
  }
}

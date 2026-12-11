// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010
// trace: BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0022 BRN-0026 BRN-0028 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022
// trace: REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// The capsule store's tables, one per table the Fork module kept (crates/capsule-store/src/lib.rs describes each row), with
// the same fields. A singleton is a table holding at most one row. Text that can outgrow a Convex document (1 MiB, a
// constant of the backend: MAX_USER_SIZE in crates/common/src/document.rs) is kept whole when it fits and otherwise in
// `chunk` rows (`big`); the functions read it back whole (tables.ts).
import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

// Inline text, or the count of the chunk rows holding it.
export const big = v.union(v.string(), v.object({ chunks: v.number() }))
const optionalText = v.union(v.string(), v.null())

export default defineSchema({
  world: defineTable({
    singleton: v.number(), revision: v.number(), next_document: v.number(), ready: v.boolean(), catalogues: v.string(), documents: v.number(),
    checkpoint_pending: v.boolean(), image_pending: v.boolean(), trials: v.array(v.number()), load_next: v.number(), load_total: v.number(),
  }),
  document: defineTable({ ordinal: v.number(), name: v.string(), template: big, active: v.boolean() })
    .index('by_ordinal', ['ordinal']).index('by_name', ['name']),
  capsule: defineTable({ id: v.string(), document: v.number(), slot: v.number(), standalone: v.boolean(), body: v.string() })
    .index('by_key', ['id']),
  text_entry: defineTable({ id: v.string(), document: v.number(), locale: v.string(), key: v.string(), value: v.string() })
    .index('by_key', ['id']),
  setting_value: defineTable({
    id: v.string(), document: v.number(), capsule: v.string(), setting: v.string(), scope: v.string(),
    person: optionalText, locale: optionalText, revision: v.number(), body: big,
  }).index('by_key', ['id']),
  stored_person_state: defineTable({ id: v.string(), profile: v.string(), capsule: v.string(), field: v.string(), revision: v.number(), value: big })
    .index('by_key', ['id']).index('by_profile', ['profile']),
  stored_lasting: defineTable({ id: v.string(), profile: v.string(), variable: v.string(), instance: v.string(), revision: v.number(), value: big })
    .index('by_key', ['id']).index('by_profile', ['profile']),
  change_set_log: defineTable({ revision: v.number(), name: v.string(), made_by: v.string(), saved_ms: v.number(), change_set: big })
    .index('by_revision', ['revision']),
  latest_app_image: defineTable({ singleton: v.number(), revision: v.number(), image: big }),
  // The one table any reader subscribes to (store.ts read_world_revision): revision numbers, never a payload.
  // image_changed (#1118): the revision whose emit last changed the image's text; absent before the first emit.
  world_revision: defineTable({ singleton: v.number(), world_revision: v.number(), image_revision: v.union(v.number(), v.null()),
    image_changed: v.optional(v.number()) }),
  checked_state: defineTable({ singleton: v.number(), store_lock: big, bytes: big }),
  live_history: defineTable({
    seq: v.number(), profile: v.string(), capsule: v.string(), time_ms: v.number(), state: v.string(), bounds: v.string(),
    signals: v.string(), held_ms: v.number(), span_ms: v.number(),
  }).index('by_seq', ['seq']).index('by_profile', ['profile', 'seq']),
  effect_request: defineTable({
    id: v.number(), profile: v.string(), revision: v.number(), effect: v.string(), ports: v.string(), state: v.string(),
    made_ms: v.number(), expires_ms: v.number(), ended_ms: v.number(), reason: v.string(),
  }).index('by_key', ['id']).index('by_profile', ['profile', 'id']),
  store_audit: defineTable({
    singleton: v.number(), revision: v.number(), status: v.string(), batch: v.number(), batches: v.number(), refusals: big,
    started_ms: v.number(), finished_ms: v.number(),
  }),
  audit_state: defineTable({ singleton: v.number(), catalogues: v.string(), bytes: big }),
  // The last live-state seq, effect-request id and branch id given, as the Fork's auto_inc columns kept them.
  counters: defineTable({ live_seq: v.number(), request_seq: v.number(), branch_seq: v.optional(v.number()) }),
  // REQ-0015: an open branch of the world, its change sets held apart from the shared world until a person promotes it
  // (crates/capsule-store/src/branch.rs). Only the store's functions read it, with the access key.
  branch: defineTable({ id: v.number(), made_by: v.string(), base: v.number(), made_ms: v.number(), changes: big }).index('by_key', ['id']),
  // An outstanding scheduled job (checkpoint, image or audit): one at a time per kind coalesces the revisions it covers.
  job: defineTable({ kind: v.string() }).index('by_kind', ['kind']),
  // Pieces of a `big` text, in order, by the row and field that owns them.
  chunk: defineTable({ owner: v.string(), seq: v.number(), text: v.string() }).index('by_owner', ['owner', 'seq']),
  // Goal 28e: a file's content, kept once in Convex file storage by the SHA-256 of its bytes (store.ts put_file). Only the
  // store's functions read it, and only with the access key: no storage URL is ever handed out.
  file: defineTable({ hash: v.string(), size: v.number(), storage: v.id('_storage') }).index('by_hash', ['hash']),
})

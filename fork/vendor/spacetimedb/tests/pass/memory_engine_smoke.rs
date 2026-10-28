//! Positive trybuild UI test for `#[table(memory_engine(...))]` (MEM-001).
//!
//! This file lives in `tests/pass/` and is wired as `t.pass(...)` in `ui.rs`.
//! It verifies that:
//!
//! 1. The `memory_engine(dims = N)` sub-attribute parses and expands without
//!    a compiler error on the native host target.
//! 2. The generated sidecar tables (`{Name}MemVec`, `{Name}MemVersion`,
//!    `{Name}MemSummary`) and the `{Name}MemoryExt` trait compile.
//! 3. The macro-generated `RecallBridge<MeSmoke>` and `WriteBridge<MeSmoke>`
//!    impls on `me_smoke__TableHandle` compile (requires `MeSmoke: MemoryCell`).
//!
//! **wasm32 note:** this test runs on the native host and therefore does NOT
//! catch the class of wasm32-only compile errors where a trait method is
//! unreachable because `use Trait as _` is missing. For that class, the
//! dedicated `modules/memory-macro-smoke` binary (compiled for
//! `wasm32-unknown-unknown`) is the authoritative gate. This file is the
//! host-side companion.
//!
//! `spacetimedb_memory` is a dev-dependency of the `spacetimedb` bindings crate
//! (added as part of AUD-MEM-002 fix: the macro now emits RecallBridge/WriteBridge
//! impls that reference spacetimedb_memory types, so the trybuild context needs it).

use spacetimedb::EmbeddingValue;
use spacetimedb::Identity;
use spacetimedb_memory::types::MemoryCell;

/// A minimal memory-engine table with no user-defined columns beyond the
/// macro-injected provenance fields.
#[spacetimedb::table(
    accessor = me_smoke,
    public,
    memory_engine(dims = 4, versions = false, summaries = false, multi_vector = false)
)]
#[derive(Clone)]
pub struct MeSmoke {
    pub content: String,
}

/// MemoryCell impl required by the macro-generated RecallBridge / WriteBridge impls.
impl MemoryCell for MeSmoke {
    fn memory_id(&self) -> u64 { self.memory_id }
    fn content_text(&self) -> &str { &self.content }
    fn set_content_text(&mut self, t: &str) { self.content = t.to_string(); }
    fn embedding(&self) -> &EmbeddingValue { &self.embedding }
    fn set_embedding(&mut self, e: EmbeddingValue) { self.embedding = e; }
    fn status(&self) -> u8 { self.status }
    fn set_status(&mut self, s: u8) { self.status = s; }
    fn role(&self) -> u8 { self.role }
    fn set_role(&mut self, r: u8) { self.role = r; }
    fn owner(&self) -> Identity { self.owner }
    fn set_owner(&mut self, o: Identity) { self.owner = o; }
    fn created_at(&self) -> u64 { self.created_at }
    fn set_created_at(&mut self, ts: u64) { self.created_at = ts; }
    fn updated_at(&self) -> u64 { self.updated_at }
    fn set_updated_at(&mut self, ts: u64) { self.updated_at = ts; }
    fn deleted_at(&self) -> Option<u64> { self.deleted_at }
    fn set_deleted_at(&mut self, ts: Option<u64>) { self.deleted_at = ts; }
    fn provenance(&self) -> &str { &self.provenance }
    fn set_provenance(&mut self, p: String) { self.provenance = p; }
}

fn main() {}

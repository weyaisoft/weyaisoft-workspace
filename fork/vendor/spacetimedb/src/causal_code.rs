//! Guest-side bindings for native causal-memory (CMT) and code-intelligence
//! (CINT) query operators.
//!
//! These mirror the vector/multi-vector/graph ABI: a reducer encodes a query as
//! a compact little-endian parameter buffer, the host runs the existing native
//! query operator (`datastore::causal_memory` / `datastore::code_intelligence`),
//! and returns the result rows as a single BSATN product value.
//!
//! Result enum kinds (event/edge/subject/occurrence-role/code-edge) are surfaced
//! as their BSATN sum tag (`u8`, declaration order) to keep the wire format
//! compact without mirroring every system enum across the crate boundary.
//!
//! Causal queries return recorded relationships within the requested scope,
//! not proof of statistical causation. Supported depths are 0..=32; larger
//! requests and exhausted row budgets return an error. A successful query does
//! not certify that the database contains every historical event.

use crate::sys;
use crate::table::TableIter;
use crate::TableId;
use spacetimedb_bindings_macro::Deserialize;
use spacetimedb_primitives::IndexId;

// --- Causal-memory (CMT) result types ---

/// A causal event row returned by a CMT query.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CausalEvent {
    pub event_id: u64,
    /// BSATN tag of the event kind (`StCausalEventKind`).
    pub event_kind: u8,
    /// BSATN tag of the subject kind (`StCausalSubjectKind`).
    pub subject_kind: u8,
    pub subject_table_id: Option<u64>,
    pub subject_row_ptr: Option<u64>,
    pub tx_offset: Option<u64>,
}

/// A causal edge row returned by a CMT query.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CausalEdge {
    pub edge_id: u64,
    /// BSATN tag of the edge kind (`StCausalEdgeKind`).
    pub edge_kind: u8,
    pub source_event_id: u64,
    pub target_event_id: u64,
    /// Recorded confidence, not a calibrated probability of causation.
    pub confidence_bps: u32,
}

impl CausalEdge {
    /// Interpret the recorded relationship without inferring causation from it.
    /// Unknown tags remain available in `edge_kind` and return `None` here.
    pub fn relationship_kind(&self) -> Option<CausalEdgeKind> {
        Some(match self.edge_kind {
            0 => CausalEdgeKind::CausedBy,
            1 => CausalEdgeKind::Produced,
            2 => CausalEdgeKind::Deleted,
            3 => CausalEdgeKind::Updated,
            4 => CausalEdgeKind::Read,
            5 => CausalEdgeKind::Wrote,
            6 => CausalEdgeKind::DerivedFrom,
            7 => CausalEdgeKind::EvidenceFor,
            8 => CausalEdgeKind::Blocks,
            9 => CausalEdgeKind::Enables,
            10 => CausalEdgeKind::Supersedes,
            11 => CausalEdgeKind::Conflicts,
            12 => CausalEdgeKind::ReplayedAs,
            13 => CausalEdgeKind::CandidateChanged,
            14 => CausalEdgeKind::BlastRadius,
            _ => return None,
        })
    }
}

/// A blast-radius row returned by a code-change blast-radius query.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CausalBlastRadius {
    pub subject_table_id: Option<u64>,
    pub subject_row_ptr: Option<u64>,
    pub causal_event_id: Option<u64>,
    pub distance: u64,
    pub confidence_bps: u32,
}

/// A code diagnostic row surfaced by a causal-memory query
/// (FIX-BLAST-WIRE: pushed by `code_change_blast_radius` for the impacted set).
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CausalCodeDiagnostic {
    pub diagnostic_id: u64,
    pub snapshot_id: u64,
    pub file_id: u64,
    /// BSATN tag of the severity (`StCodeDiagnosticSeverity`).
    pub severity: u8,
    pub message: String,
    pub source: Option<String>,
    pub code: Option<String>,
    pub start_byte: u64,
    pub end_byte: u64,
    pub start_line: u32,
    pub start_character: u32,
    pub related_symbol_id: Option<u64>,
}

/// A code action-plan row surfaced by a causal-memory query
/// (FIX-BLAST-WIRE). `metadata_bsatn` is intentionally NOT projected across
/// the boundary (size); read the system table if you need it.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CausalCodeActionPlan {
    pub action_plan_id: u64,
    pub snapshot_id: u64,
    /// BSATN tag of the action kind (`StCodeActionKind`).
    pub kind: u8,
    pub title: String,
    pub diagnostic_id: Option<u64>,
    pub symbol_id: Option<u64>,
    pub file_id: Option<u64>,
    pub primary_start_byte: Option<u64>,
    pub primary_end_byte: Option<u64>,
    pub analysis_run_id: Option<u64>,
    pub created_at_micros: i64,
}

/// A replay-capsule row surfaced by the counterfactual queries
/// (FIX-BLAST-WIRE). The capsule's addressable identity only — raw reducer
/// args, caller identity, hashes, and metadata stay host-side (size +
/// privacy); read the system table for those.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CausalReplayCapsule {
    pub replay_capsule_id: u64,
    pub reducer_name: String,
    pub base_tx_offset: u64,
    /// BSATN tag of the subject kind (`StCausalSubjectKind`), when scoped.
    pub subject_kind: Option<u8>,
    pub subject_table_id: Option<u64>,
    pub subject_row_ptr: Option<u64>,
    pub reducer_timestamp_micros: i64,
}

/// A counterfactual-run row surfaced by the counterfactual queries
/// (FIX-BLAST-WIRE).
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CausalCounterfactualRun {
    pub counterfactual_run_id: u64,
    pub replay_capsule_id: u64,
    /// BSATN tag of the run status (`StCounterfactualRunStatus`).
    pub status: u8,
    pub base_tx_offset: Option<u64>,
    pub changed_subject_count: u64,
    pub divergence_reason: Option<String>,
    pub started_at_micros: i64,
    pub completed_at_micros: Option<i64>,
}

/// Aggregate result of a native causal-memory query.
///
/// FIX-BLAST-WIRE (2026-07-10): the wire now carries EVERY row kind the host
/// aggregate computes. The first three fields are the legacy prefix (old
/// modules that decode only those keep working — they read a prefix of the
/// product); the five appended fields were previously computed host-side and
/// silently dropped at this boundary, so e.g. `code_change_blast_radius`
/// returned an empty-looking result even when the blast set was non-empty.
/// Field ORDER is the wire contract with the host's
/// `causal_query_rows_to_product_value` — never reorder.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct CausalQueryResult {
    pub events: Vec<CausalEvent>,
    pub edges: Vec<CausalEdge>,
    pub blast_radius: Vec<CausalBlastRadius>,
    /// Impacted-set code edges (populated by `code_change_blast_radius`).
    pub code_graph_edges: Vec<CodeGraphEdge>,
    /// Diagnostics attached to the impacted set (`code_change_blast_radius`).
    pub code_diagnostics: Vec<CausalCodeDiagnostic>,
    /// Action plans attached to the impacted set (`code_change_blast_radius`).
    pub code_action_plans: Vec<CausalCodeActionPlan>,
    /// Replay capsules (populated by the counterfactual queries).
    pub replay_capsules: Vec<CausalReplayCapsule>,
    /// Counterfactual runs (populated by the counterfactual queries).
    pub counterfactual_runs: Vec<CausalCounterfactualRun>,
}

impl CausalQueryResult {
    /// Event IDs referenced by returned edges but absent from this result.
    ///
    /// IDs are sorted and deduplicated. This exposes unresolved evidence in the
    /// returned scope; it does not establish that those events are absent from
    /// the database. In particular, a transaction delta is only that commit's
    /// fragment. An empty list does not certify a complete historical record.
    pub fn unresolved_event_ids(&self) -> Vec<u64> {
        use std::collections::BTreeSet;
        let present: BTreeSet<_> = self.events.iter().map(|event| event.event_id).collect();
        self.edges
            .iter()
            .flat_map(|edge| [edge.source_event_id, edge.target_event_id])
            .filter(|id| !present.contains(id))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }
}

// --- Code-intelligence (CINT) result types ---

/// A code occurrence row returned by a CINT query.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeOccurrence {
    pub occurrence_id: u64,
    pub file_id: u64,
    pub symbol_id: Option<u64>,
    /// BSATN tag of the occurrence role (`StCodeOccurrenceRole`).
    pub role: u8,
    pub start_line: u64,
    pub start_byte: u64,
    pub end_byte: u64,
}

/// A code graph edge row returned by a CINT query.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeGraphEdge {
    /// BSATN tag of the edge kind (`StCodeGraphEdgeKind`).
    pub edge_kind: u8,
    pub source_symbol_id: Option<u64>,
    pub target_symbol_id: Option<u64>,
    pub confidence_bps: u32,
}

/// Symbol detail for a returned symbol id — for fine-grained citations.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeSymbol {
    pub symbol_id: u64,
    /// BSATN tag of the symbol kind (`StCodeSymbolKind`): 0=Module, 3=Class,
    /// 4=Struct, 5=Enum, 6=Interface, 7=Trait, 8=Function, 9=Method, 12=Constant,
    /// 13=TypeAlias, 14=Macro, 16=Unknown, …
    pub kind: u8,
    pub canonical_name: String,
    /// The file the symbol is defined in (the container at file granularity).
    pub definition_file_id: Option<u64>,
    pub definition_start_byte: Option<u64>,
    pub definition_end_byte: Option<u64>,
}

/// Aggregate result of a native code-intelligence query.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct CodeQueryResult {
    pub symbols: Vec<u64>,
    pub occurrences: Vec<CodeOccurrence>,
    pub graph_edges: Vec<CodeGraphEdge>,
    /// Full detail for each id in `symbols` (kind, canonical name, defining file,
    /// definition byte span) — for citations. Same order as `symbols`. Use the
    /// matching Definition occurrence (`code_definition`) for line/column.
    pub symbol_infos: Vec<CodeSymbol>,
}

/// One file submitted to the ABI 10.13 bounded native CINT microbatch.
#[derive(Debug, Clone, Copy)]
pub struct CodeBatchItem<'a> {
    pub correlation_id: &'a str,
    pub repo_uri: &'a str,
    pub revision: &'a str,
    pub path: &'a str,
    pub language_id: &'a str,
    pub source: &'a [u8],
    pub supersedes_snapshot_id: Option<u64>,
}

/// Exact symbol information returned with an accepted CINT batch item.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeBatchSymbol {
    pub symbol_id: u64,
    pub kind: u8,
    pub canonical_name: String,
    pub start_byte: u64,
    pub end_byte: u64,
}

/// Ordered per-file result from [`code_index_batch`].
///
/// Status tags are stable: 0 Inserted, 1 Replaced, 2 Unchanged, 3 Rejected.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeBatchResult {
    pub correlation_id: String,
    pub status: u8,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub repo_id: Option<u64>,
    pub snapshot_id: Option<u64>,
    pub file_id: Option<u64>,
    pub content_digest: String,
    pub byte_len: u64,
    pub language_id: String,
    pub symbol_count: u64,
    pub occurrence_count: u64,
    pub edge_count: u64,
    pub symbols: Vec<CodeBatchSymbol>,
}

pub const CODE_BATCH_MAX_FILES: usize = 64;
pub const CODE_BATCH_MAX_SOURCE_BYTES: usize = 16 * 1024 * 1024;
pub const CODE_BATCH_MAX_CORRELATION_BYTES: usize = 4 * 1024;
pub const CODE_BATCH_MAX_TEXT_BYTES: usize = 64 * 1024;

// --- Parameter encoding helpers ---

fn push_u32(buf: &mut Vec<u8>, value: u32) {
    buf.extend_from_slice(&value.to_le_bytes());
}

fn push_u16(buf: &mut Vec<u8>, value: u16) {
    buf.extend_from_slice(&value.to_le_bytes());
}

fn push_u64(buf: &mut Vec<u8>, value: u64) {
    buf.extend_from_slice(&value.to_le_bytes());
}

fn push_u32_slice(buf: &mut Vec<u8>, values: &[u64]) {
    push_u32(buf, values.len() as u32);
    for &value in values {
        push_u32(buf, value as u32);
    }
}

fn push_bytes(buf: &mut Vec<u8>, value: &[u8]) {
    push_u32(buf, value.len() as u32);
    buf.extend_from_slice(value);
}

fn try_run_causal_query(params: &[u8]) -> Result<CausalQueryResult, sys::Errno> {
    let iter = sys::datastore_causal_query_bsatn(params)?;
    Ok(TableIter::<CausalQueryResult>::new(iter).next().unwrap_or_default())
}

fn run_causal_query(params: &[u8]) -> CausalQueryResult {
    try_run_causal_query(params).unwrap_or_else(|e| panic!("unexpected error from `datastore_causal_query_bsatn`: {e}"))
}

fn try_run_code_query(params: &[u8]) -> Result<CodeQueryResult, sys::Errno> {
    let iter = sys::datastore_code_query_bsatn(params)?;
    Ok(TableIter::<CodeQueryResult>::new(iter).next().unwrap_or_default())
}

fn run_code_query(params: &[u8]) -> CodeQueryResult {
    try_run_code_query(params).unwrap_or_else(|e| panic!("unexpected error from `datastore_code_query_bsatn`: {e}"))
}

// --- Causal-memory (CMT) query API ---

/// Trace the causal predecessors (causes) of an event, up to `max_depth`.
pub fn causal_why(event_id: u64, max_depth: u8) -> CausalQueryResult {
    let mut params = vec![0u8];
    push_u32(&mut params, event_id as u32);
    params.push(max_depth);
    run_causal_query(&params)
}

/// Like [`causal_why`] but returns the host errno instead of panicking on error.
pub fn try_causal_why(event_id: u64, max_depth: u8) -> Result<CausalQueryResult, sys::Errno> {
    let mut params = vec![0u8];
    push_u32(&mut params, event_id as u32);
    params.push(max_depth);
    try_run_causal_query(&params)
}

/// Alias of [`causal_why`]: incoming causal edges of an event up to `max_depth`.
pub fn causal_causes(event_id: u64, max_depth: u8) -> CausalQueryResult {
    let mut params = vec![1u8];
    push_u32(&mut params, event_id as u32);
    params.push(max_depth);
    run_causal_query(&params)
}

/// Like [`causal_causes`] but returns the host errno instead of panicking on error.
pub fn try_causal_causes(event_id: u64, max_depth: u8) -> Result<CausalQueryResult, sys::Errno> {
    let mut params = vec![1u8];
    push_u32(&mut params, event_id as u32);
    params.push(max_depth);
    try_run_causal_query(&params)
}

/// Trace the causal successors (effects) of an event, up to `max_depth`.
pub fn causal_effects(event_id: u64, max_depth: u8) -> CausalQueryResult {
    let mut params = vec![2u8];
    push_u32(&mut params, event_id as u32);
    params.push(max_depth);
    run_causal_query(&params)
}

/// Like [`causal_effects`] but returns the host errno instead of panicking on error.
pub fn try_causal_effects(event_id: u64, max_depth: u8) -> Result<CausalQueryResult, sys::Errno> {
    let mut params = vec![2u8];
    push_u32(&mut params, event_id as u32);
    params.push(max_depth);
    try_run_causal_query(&params)
}

/// Outgoing causal frontier from a specific table row, up to `max_depth`.
pub fn causal_impact_slice(subject_table_id: TableId, subject_row_ptr: u64, max_depth: u8) -> CausalQueryResult {
    let mut params = vec![3u8];
    push_u32(&mut params, subject_table_id.0);
    push_u64(&mut params, subject_row_ptr);
    params.push(max_depth);
    run_causal_query(&params)
}

/// Like [`causal_impact_slice`] but returns the host errno instead of panicking on error.
pub fn try_causal_impact_slice(
    subject_table_id: TableId,
    subject_row_ptr: u64,
    max_depth: u8,
) -> Result<CausalQueryResult, sys::Errno> {
    let mut params = vec![3u8];
    push_u32(&mut params, subject_table_id.0);
    push_u64(&mut params, subject_row_ptr);
    params.push(max_depth);
    try_run_causal_query(&params)
}

/// Outgoing causal frontier for a row identified by a **unique-index key**
/// (`index_id` + BSATN-encoded key), up to `max_depth`.
///
/// The host resolves the key to the row's pointer via the unique index, so
/// reducers never handle raw (unstable) row pointers — the seeding companion to
/// [`causal_impact_slice`]. Returns an empty result if the key matches no row.
pub fn causal_impact_slice_by_unique_key(index_id: IndexId, key: &[u8], max_depth: u8) -> CausalQueryResult {
    let mut params = vec![7u8];
    push_u32(&mut params, index_id.0);
    push_bytes(&mut params, key);
    params.push(max_depth);
    run_causal_query(&params)
}

/// Like [`causal_impact_slice_by_unique_key`] but returns the host errno instead of panicking on error.
pub fn try_causal_impact_slice_by_unique_key(
    index_id: IndexId,
    key: &[u8],
    max_depth: u8,
) -> Result<CausalQueryResult, sys::Errno> {
    let mut params = vec![7u8];
    push_u32(&mut params, index_id.0);
    push_bytes(&mut params, key);
    params.push(max_depth);
    try_run_causal_query(&params)
}

/// Causal events whose subject is the row identified by `index_id` + `key`
/// (depth 0 = the row's own events). Read `result.events` for the event ids to
/// feed [`causal_why`] / [`causal_causes`] / [`causal_effects`].
pub fn causal_events_for_unique_key(index_id: IndexId, key: &[u8]) -> CausalQueryResult {
    causal_impact_slice_by_unique_key(index_id, key, 0)
}

/// Like [`causal_events_for_unique_key`] but returns the host errno instead of panicking on error.
pub fn try_causal_events_for_unique_key(index_id: IndexId, key: &[u8]) -> Result<CausalQueryResult, sys::Errno> {
    try_causal_impact_slice_by_unique_key(index_id, key, 0)
}

/// Find a causal path between two events, up to `max_depth`.
pub fn causal_trace_path(source_event_id: u64, target_event_id: u64, max_depth: u8) -> CausalQueryResult {
    let mut params = vec![4u8];
    push_u32(&mut params, source_event_id as u32);
    push_u32(&mut params, target_event_id as u32);
    params.push(max_depth);
    run_causal_query(&params)
}

/// Like [`causal_trace_path`] but returns the host errno instead of panicking on error.
pub fn try_causal_trace_path(
    source_event_id: u64,
    target_event_id: u64,
    max_depth: u8,
) -> Result<CausalQueryResult, sys::Errno> {
    let mut params = vec![4u8];
    push_u32(&mut params, source_event_id as u32);
    push_u32(&mut params, target_event_id as u32);
    params.push(max_depth);
    try_run_causal_query(&params)
}

/// Retrieve the state diff rows of a counterfactual run.
pub fn causal_replay_diff(counterfactual_run_id: u64) -> CausalQueryResult {
    let mut params = vec![5u8];
    push_u32(&mut params, counterfactual_run_id as u32);
    run_causal_query(&params)
}

/// Like [`causal_replay_diff`] but returns the host errno instead of panicking on error.
pub fn try_causal_replay_diff(counterfactual_run_id: u64) -> Result<CausalQueryResult, sys::Errno> {
    let mut params = vec![5u8];
    push_u32(&mut params, counterfactual_run_id as u32);
    try_run_causal_query(&params)
}

/// Compute the causal blast radius of code changes seeded by `seed_symbols`.
///
/// The impacted-symbol set arrives as [`CausalQueryResult::code_graph_edges`]
/// (plus any attached [`CausalQueryResult::code_diagnostics`] /
/// [`CausalQueryResult::code_action_plans`]); the causal neighborhood of
/// matching events arrives in `events`/`edges` as usual. Before
/// FIX-BLAST-WIRE (2026-07-10) the code rows were computed host-side but
/// dropped at this boundary, so this query looked empty even when the blast
/// set was not.
pub fn code_change_blast_radius(snapshot_id: u64, seed_symbols: &[u64], max_depth: u8) -> CausalQueryResult {
    let mut params = vec![6u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32_slice(&mut params, seed_symbols);
    params.push(max_depth);
    run_causal_query(&params)
}

/// Like [`code_change_blast_radius`] but returns the host errno instead of panicking on error.
pub fn try_code_change_blast_radius(
    snapshot_id: u64,
    seed_symbols: &[u64],
    max_depth: u8,
) -> Result<CausalQueryResult, sys::Errno> {
    let mut params = vec![6u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32_slice(&mut params, seed_symbols);
    params.push(max_depth);
    try_run_causal_query(&params)
}

// --- Counterfactual run creation ---

/// Begin a counterfactual state-diff run.
///
/// `base` is the set of rows (identified by `(IndexId, unique-key-bytes)` pairs)
/// that form the baseline world. `change` is the proposed changed set.
///
/// The host resolves each pair to a row, computes the symmetric-difference
/// between the two bags, persists a `counterfactual_run` + blast-radius rows
/// inside the current reducer transaction, and returns the new
/// `counterfactual_run_id`. Pass that id to `causal_replay_diff` to read back
/// the results.
///
/// This compares rows visible in the current transaction; it does not execute
/// a reducer or reconstruct a historical world. Missing or ambiguous keys fail
/// before comparison evidence is written. New results identify their capsule
/// as `fork:row-set-comparison/v1`; its zero base offset is unset, and the run's
/// optional base offset is `None`. Older unlabelled capsules make no replay claim.
pub fn causal_begin_counterfactual(base: &[(IndexId, &[u8])], change: &[(IndexId, &[u8])]) -> u64 {
    try_causal_begin_counterfactual(base, change)
        .unwrap_or_else(|e| panic!("causal_begin_counterfactual: unexpected error: {e}"))
}

/// Like [`causal_begin_counterfactual`] but returns the host errno instead of panicking on error.
pub fn try_causal_begin_counterfactual(
    base: &[(IndexId, &[u8])],
    change: &[(IndexId, &[u8])],
) -> Result<u64, sys::Errno> {
    let mut p = Vec::new();
    push_u32(&mut p, base.len() as u32);
    for (idx, key) in base {
        push_u32(&mut p, idx.0);
        push_bytes(&mut p, key);
    }
    push_u32(&mut p, change.len() as u32);
    for (idx, key) in change {
        push_u32(&mut p, idx.0);
        push_bytes(&mut p, key);
    }
    sys::datastore_causal_begin_counterfactual_bsatn(&p)
}

/// Record a causal event for the row identified by `index_id` + BSATN `key`,
/// optionally caused by a prior event id (writes a `CausedBy` edge). Returns the
/// new event id (0 if the key matches no row). `event_kind` is the BSATN tag of
/// `StCausalEventKind` (0=ReducerCommit, 3=RowInsert, 10=ActionExecution,
/// 11=EvaluationRun, 13=Counterfactual, ...). Record events on already-committed
/// rows so the resolved pointer is stable for later `causal_events_for` lookups.
pub fn causal_record_event_by_unique_key(
    index_id: IndexId,
    key: &[u8],
    event_kind: u8,
    cause_event_id: Option<u64>,
) -> u64 {
    try_causal_record_event_by_unique_key(index_id, key, event_kind, cause_event_id)
        .unwrap_or_else(|e| panic!("causal_record_event: unexpected error: {e}"))
}

/// Stable guest representation of the native CMT edge-kind tags.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum CausalEdgeKind {
    CausedBy = 0,
    Produced = 1,
    Deleted = 2,
    Updated = 3,
    Read = 4,
    Wrote = 5,
    DerivedFrom = 6,
    EvidenceFor = 7,
    Blocks = 8,
    Enables = 9,
    Supersedes = 10,
    Conflicts = 11,
    ReplayedAs = 12,
    CandidateChanged = 13,
    BlastRadius = 14,
}

/// Record a causal event with an explicit semantic relation from `source_event_id`.
pub fn causal_record_event_with_relation_by_unique_key(
    index_id: IndexId,
    key: &[u8],
    event_kind: u8,
    source_event_id: Option<u64>,
    relation: CausalEdgeKind,
) -> u64 {
    try_causal_record_event_with_relation_by_unique_key(index_id, key, event_kind, source_event_id, relation)
        .unwrap_or_else(|e| panic!("causal_record_event_with_relation: unexpected error: {e}"))
}

/// Record a causal event where the new event is the source of `relation` and
/// `target_event_id` is its target. This is required for directional relations
/// such as `DerivedFrom`.
pub fn causal_record_event_with_inverse_relation_by_unique_key(
    index_id: IndexId,
    key: &[u8],
    event_kind: u8,
    target_event_id: Option<u64>,
    relation: CausalEdgeKind,
) -> u64 {
    try_causal_record_event_with_inverse_relation_by_unique_key(index_id, key, event_kind, target_event_id, relation)
        .unwrap_or_else(|e| panic!("causal_record_event_with_inverse_relation: unexpected error: {e}"))
}

/// Fallible form of [`causal_record_event_with_relation_by_unique_key`].
pub fn try_causal_record_event_with_relation_by_unique_key(
    index_id: IndexId,
    key: &[u8],
    event_kind: u8,
    source_event_id: Option<u64>,
    relation: CausalEdgeKind,
) -> Result<u64, sys::Errno> {
    try_causal_record_event_with_relation_direction_by_unique_key(
        index_id,
        key,
        event_kind,
        source_event_id,
        relation,
        false,
    )
}

/// Fallible form of [`causal_record_event_with_inverse_relation_by_unique_key`].
pub fn try_causal_record_event_with_inverse_relation_by_unique_key(
    index_id: IndexId,
    key: &[u8],
    event_kind: u8,
    target_event_id: Option<u64>,
    relation: CausalEdgeKind,
) -> Result<u64, sys::Errno> {
    try_causal_record_event_with_relation_direction_by_unique_key(
        index_id,
        key,
        event_kind,
        target_event_id,
        relation,
        true,
    )
}

fn try_causal_record_event_with_relation_direction_by_unique_key(
    index_id: IndexId,
    key: &[u8],
    event_kind: u8,
    related_event_id: Option<u64>,
    relation: CausalEdgeKind,
    new_event_is_source: bool,
) -> Result<u64, sys::Errno> {
    let mut p = Vec::new();
    push_u32(&mut p, index_id.0);
    push_bytes(&mut p, key);
    p.push(event_kind);
    match related_event_id {
        Some(id) => {
            p.push(1u8);
            push_u32(&mut p, id as u32);
        }
        None => p.push(0u8),
    }
    p.push(relation as u8);
    p.push(u8::from(new_event_is_source));
    sys::datastore_causal_record_event_bsatn(&p)
}

/// Like [`causal_record_event_by_unique_key`] but returns the host errno instead of panicking on error.
pub fn try_causal_record_event_by_unique_key(
    index_id: IndexId,
    key: &[u8],
    event_kind: u8,
    cause_event_id: Option<u64>,
) -> Result<u64, sys::Errno> {
    let mut p = Vec::new();
    push_u32(&mut p, index_id.0);
    push_bytes(&mut p, key);
    p.push(event_kind);
    match cause_event_id {
        Some(id) => {
            p.push(1u8);
            push_u32(&mut p, id as u32);
        }
        None => p.push(0u8),
    }
    sys::datastore_causal_record_event_bsatn(&p)
}

// --- Code-intelligence (CINT) query API ---

/// Find the definition occurrence(s) of a symbol.
pub fn code_definition(snapshot_id: u64, symbol_id: u64) -> CodeQueryResult {
    let mut params = vec![0u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32(&mut params, symbol_id as u32);
    run_code_query(&params)
}

/// Like [`code_definition`] but returns the host errno instead of panicking on error.
pub fn try_code_definition(snapshot_id: u64, symbol_id: u64) -> Result<CodeQueryResult, sys::Errno> {
    let mut params = vec![0u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32(&mut params, symbol_id as u32);
    try_run_code_query(&params)
}

/// Find all reference occurrences of a symbol.
pub fn code_references(snapshot_id: u64, symbol_id: u64) -> CodeQueryResult {
    let mut params = vec![1u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32(&mut params, symbol_id as u32);
    run_code_query(&params)
}

/// Like [`code_references`] but returns the host errno instead of panicking on error.
pub fn try_code_references(snapshot_id: u64, symbol_id: u64) -> Result<CodeQueryResult, sys::Errno> {
    let mut params = vec![1u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32(&mut params, symbol_id as u32);
    try_run_code_query(&params)
}

/// Find symbols that call a given symbol.
pub fn code_callers(snapshot_id: u64, symbol_id: u64) -> CodeQueryResult {
    let mut params = vec![2u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32(&mut params, symbol_id as u32);
    run_code_query(&params)
}

/// Like [`code_callers`] but returns the host errno instead of panicking on error.
pub fn try_code_callers(snapshot_id: u64, symbol_id: u64) -> Result<CodeQueryResult, sys::Errno> {
    let mut params = vec![2u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32(&mut params, symbol_id as u32);
    try_run_code_query(&params)
}

/// Find symbols called by a given symbol.
pub fn code_callees(snapshot_id: u64, symbol_id: u64) -> CodeQueryResult {
    let mut params = vec![3u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32(&mut params, symbol_id as u32);
    run_code_query(&params)
}

/// Like [`code_callees`] but returns the host errno instead of panicking on error.
pub fn try_code_callees(snapshot_id: u64, symbol_id: u64) -> Result<CodeQueryResult, sys::Errno> {
    let mut params = vec![3u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32(&mut params, symbol_id as u32);
    try_run_code_query(&params)
}

/// Compute the symbol impact frontier seeded by `seed_symbols`, up to `max_depth`.
pub fn code_impact_slice(snapshot_id: u64, seed_symbols: &[u64], max_depth: u8) -> CodeQueryResult {
    let mut params = vec![4u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32_slice(&mut params, seed_symbols);
    params.push(max_depth);
    run_code_query(&params)
}

/// Like [`code_impact_slice`] but returns the host errno instead of panicking on error.
pub fn try_code_impact_slice(
    snapshot_id: u64,
    seed_symbols: &[u64],
    max_depth: u8,
) -> Result<CodeQueryResult, sys::Errno> {
    let mut params = vec![4u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32_slice(&mut params, seed_symbols);
    params.push(max_depth);
    try_run_code_query(&params)
}

/// Index one source file into the code-intelligence tables (FORK-SEED). Parses
/// `source` as `language_id` ("rust"/"python") and returns the snapshot_id the
/// rows were written under. Must be called from a reducer (it writes tables).
pub fn code_index(repo_uri: &str, revision: &str, path: &str, language_id: &str, source: &[u8]) -> u64 {
    try_code_index(repo_uri, revision, path, language_id, source)
        .unwrap_or_else(|e| panic!("code_index: unexpected error: {e}"))
}

/// Compiler and input identity bound to an immutable semantic snapshot.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeSemanticProvenance {
    pub format: String,
    pub repo_uri: String,
    pub revision: String,
    pub compiler: String,
    pub compiler_version: String,
    pub options_sha256: String,
    pub bundle_sha256: String,
}

/// Returns None for a missing or syntax-only snapshot. A returned compiler name
/// identifies the trusted producer, not an independently verified attestation.
pub fn try_code_semantic_provenance(snapshot_id: u64) -> Result<Option<CodeSemanticProvenance>, sys::Errno> {
    let id = u32::try_from(snapshot_id).map_err(|_| sys::Errno::BSATN_DECODE_ERROR)?;
    let iter = sys::datastore_code_semantic_provenance_bsatn(id)?;
    Ok(TableIter::<CodeSemanticProvenance>::new(iter).next())
}

/// Import a complete TypeScript compiler bundle into the native code graph.
///
/// The expected identity must match the bundle. Snapshots are immutable:
/// an exact retry is idempotent; changed source requires a new revision.
/// Authorize callers in the containing reducer, as for other native writes.
/// The producer is trusted semantic evidence, not a compiler attestation.
pub fn try_code_import_semantic(repo_uri: &str, revision: &str, bundle_json: &[u8]) -> Result<u64, sys::Errno> {
    if repo_uri.len() > 4096 || revision.len() > 256 || bundle_json.len() > 8 * 1024 * 1024 {
        return Err(sys::Errno::BUFFER_TOO_SMALL);
    }
    let mut params = Vec::with_capacity(repo_uri.len() + revision.len() + bundle_json.len() + 12);
    push_bytes(&mut params, repo_uri.as_bytes());
    push_bytes(&mut params, revision.as_bytes());
    push_bytes(&mut params, bundle_json);
    sys::datastore_code_import_semantic_bsatn(&params)
}

/// Like [`code_index`] but returns the host errno instead of panicking on error.
pub fn try_code_index(
    repo_uri: &str,
    revision: &str,
    path: &str,
    language_id: &str,
    source: &[u8],
) -> Result<u64, sys::Errno> {
    let mut p = Vec::new();
    push_bytes(&mut p, repo_uri.as_bytes());
    push_bytes(&mut p, revision.as_bytes());
    push_bytes(&mut p, path.as_bytes());
    push_bytes(&mut p, language_id.as_bytes());
    push_bytes(&mut p, source);
    sys::datastore_code_index_bsatn(&p)
}

/// Ingest an ordered microbatch through the native ABI and return one ordered
/// result per input file. Expected per-file failures have status Rejected;
/// malformed batches and unexpected host/datastore failures return an errno.
pub fn code_index_batch(items: &[CodeBatchItem<'_>]) -> Vec<CodeBatchResult> {
    try_code_index_batch(items).unwrap_or_else(|error| panic!("code_index_batch: unexpected error: {error}"))
}

pub fn try_code_index_batch(items: &[CodeBatchItem<'_>]) -> Result<Vec<CodeBatchResult>, sys::Errno> {
    if items.len() > CODE_BATCH_MAX_FILES {
        return Err(sys::Errno::BUFFER_TOO_SMALL);
    }
    let mut aggregate_source_bytes = 0_usize;
    for item in items {
        aggregate_source_bytes = aggregate_source_bytes
            .checked_add(item.source.len())
            .ok_or(sys::Errno::BUFFER_TOO_SMALL)?;
        if item.correlation_id.len() > CODE_BATCH_MAX_CORRELATION_BYTES
            || item.repo_uri.len() > CODE_BATCH_MAX_TEXT_BYTES
            || item.revision.len() > CODE_BATCH_MAX_TEXT_BYTES
            || item.path.len() > CODE_BATCH_MAX_TEXT_BYTES
            || item.language_id.len() > CODE_BATCH_MAX_TEXT_BYTES
            || item.source.len() > CODE_BATCH_MAX_SOURCE_BYTES
            || aggregate_source_bytes > CODE_BATCH_MAX_SOURCE_BYTES
        {
            return Err(sys::Errno::BUFFER_TOO_SMALL);
        }
        if item
            .supersedes_snapshot_id
            .is_some_and(|snapshot_id| snapshot_id > u32::MAX as u64)
        {
            return Err(sys::Errno::BSATN_DECODE_ERROR);
        }
    }
    let mut params = Vec::new();
    push_u16(&mut params, 1);
    push_u32(&mut params, items.len() as u32);
    for item in items {
        push_bytes(&mut params, item.correlation_id.as_bytes());
        push_bytes(&mut params, item.repo_uri.as_bytes());
        push_bytes(&mut params, item.revision.as_bytes());
        push_bytes(&mut params, item.path.as_bytes());
        push_bytes(&mut params, item.language_id.as_bytes());
        push_bytes(&mut params, item.source);
        match item.supersedes_snapshot_id {
            Some(snapshot_id) => {
                params.push(1);
                push_u32(&mut params, snapshot_id as u32);
            }
            None => params.push(0),
        }
    }
    let iter = sys::datastore_code_index_batch_bsatn(&params)?;
    Ok(TableIter::<CodeBatchResult>::new(iter).collect())
}

/// Re-index one file in place (FORK-REQ-repo-indexing #2): supersede that path's
/// existing code-intelligence rows then ingest the new parse, atomically. Same
/// args as `code_index`; returns the snapshot id.
pub fn code_reindex_file(repo_uri: &str, revision: &str, path: &str, language_id: &str, source: &[u8]) -> u64 {
    try_code_reindex_file(repo_uri, revision, path, language_id, source)
        .unwrap_or_else(|e| panic!("code_reindex_file: unexpected error: {e}"))
}

/// Like [`code_reindex_file`] but returns the host errno instead of panicking on error.
pub fn try_code_reindex_file(
    repo_uri: &str,
    revision: &str,
    path: &str,
    language_id: &str,
    source: &[u8],
) -> Result<u64, sys::Errno> {
    let mut p = Vec::new();
    push_bytes(&mut p, repo_uri.as_bytes());
    push_bytes(&mut p, revision.as_bytes());
    push_bytes(&mut p, path.as_bytes());
    push_bytes(&mut p, language_id.as_bytes());
    push_bytes(&mut p, source);
    sys::datastore_code_reindex_file_bsatn(&p)
}

/// Remove one file's code-intelligence rows from a snapshot. Returns the total
/// number of rows removed (symbols + occurrences + edges). `snapshot_id` is the id
/// returned by `code_index`/`code_reindex_file`.
pub fn code_remove_file(snapshot_id: u64, path: &str) -> u64 {
    try_code_remove_file(snapshot_id, path).unwrap_or_else(|e| panic!("code_remove_file: unexpected error: {e}"))
}

/// Like [`code_remove_file`] but returns the host errno instead of panicking on error.
pub fn try_code_remove_file(snapshot_id: u64, path: &str) -> Result<u64, sys::Errno> {
    let mut p = Vec::new();
    push_u32(&mut p, snapshot_id as u32);
    push_bytes(&mut p, path.as_bytes());
    sys::datastore_code_remove_file_bsatn(&p)
}

/// Resolve code symbol id(s) by canonical name within a snapshot. Read
/// `result.symbols` for the ids to feed into `code_definition`/`code_references`/
/// `code_callers`/`code_callees`.
pub fn code_resolve_symbol(snapshot_id: u64, canonical_name: &str) -> CodeQueryResult {
    let mut params = vec![6u8];
    push_u32(&mut params, snapshot_id as u32);
    push_bytes(&mut params, canonical_name.as_bytes());
    run_code_query(&params)
}

/// Like [`code_resolve_symbol`] but returns the host errno instead of panicking on error.
pub fn try_code_resolve_symbol(snapshot_id: u64, canonical_name: &str) -> Result<CodeQueryResult, sys::Errno> {
    let mut params = vec![6u8];
    push_u32(&mut params, snapshot_id as u32);
    push_bytes(&mut params, canonical_name.as_bytes());
    try_run_code_query(&params)
}

/// Expand the semantic neighborhood of a symbol along the given code-graph edge
/// kinds (BSATN tags of `StCodeGraphEdgeKind`), up to `max_depth`.
pub fn code_semantic_neighborhood(
    snapshot_id: u64,
    seed_symbol: u64,
    edge_kinds: &[u8],
    max_depth: u8,
) -> CodeQueryResult {
    let mut params = vec![5u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32(&mut params, seed_symbol as u32);
    push_u32(&mut params, edge_kinds.len() as u32);
    params.extend_from_slice(edge_kinds);
    params.push(max_depth);
    run_code_query(&params)
}

/// Like [`code_semantic_neighborhood`] but returns the host errno instead of panicking on error.
pub fn try_code_semantic_neighborhood(
    snapshot_id: u64,
    seed_symbol: u64,
    edge_kinds: &[u8],
    max_depth: u8,
) -> Result<CodeQueryResult, sys::Errno> {
    let mut params = vec![5u8];
    push_u32(&mut params, snapshot_id as u32);
    push_u32(&mut params, seed_symbol as u32);
    push_u32(&mut params, edge_kinds.len() as u32);
    params.extend_from_slice(edge_kinds);
    params.push(max_depth);
    try_run_code_query(&params)
}

// --- Row-pointer → PK resolution (EVAL-045) ---

/// Resolve `(table_id, row_ptr)` to the BSATN-encoded primary-key bytes of the row.
///
/// This wraps the `spacetime_10.8` host syscall `datastore_pk_from_row_ptr_bsatn`.
/// It is read-tx-aware: when called inside a `with_read_tx` closure or a reducer,
/// the host resolves the pointer through the active transaction snapshot.
///
/// Returns `Some(pk_bytes)` on success, or `None` when the pointer is stale or
/// the row is absent (`NO_SUCH_ROW`).
///
/// Uses the BUFFER_TOO_SMALL two-call sizing pattern internally (see bindings-sys).
///
/// # Panics
///
/// Panics on `NOT_IN_TRANSACTION` or any unexpected host errno — the syscall must
/// only be called when a tx is active (i.e., inside a reducer or `with_read_tx`).
pub fn datastore_pk_from_row_ptr_bsatn(table_id: TableId, row_ptr: u64) -> Option<Vec<u8>> {
    match sys::datastore_pk_from_row_ptr_bsatn(table_id, row_ptr) {
        Ok(opt) => opt,
        Err(e) => panic!("unexpected error from `datastore_pk_from_row_ptr_bsatn`: {e}"),
    }
}

/// Like [`datastore_pk_from_row_ptr_bsatn`] but returns the host errno instead of panicking on error.
///
/// Returns `Ok(Some(pk_bytes))` on success, `Ok(None)` when the pointer is stale or
/// the row is absent (`NO_SUCH_ROW`), or `Err(errno)` for any other host error.
pub fn try_datastore_pk_from_row_ptr_bsatn(table_id: TableId, row_ptr: u64) -> Result<Option<Vec<u8>>, sys::Errno> {
    sys::datastore_pk_from_row_ptr_bsatn(table_id, row_ptr)
}

// --- Code-intelligence v2 (ABI 10.17): status, fact states, diagnostics,
// precise imports and live overlays ---

/// Fact freshness tags in v2 results.
pub const CODE_FACT_FRESH: u8 = 0;
pub const CODE_FACT_STALE: u8 = 1;
pub const CODE_FACT_SUPERSEDED: u8 = 2;
pub const CODE_FACT_CONFLICTING: u8 = 3;

/// Snapshot kind tags in [`CodeSnapshotStatus::kind`].
pub const CODE_SNAPSHOT_SYNTAX: u8 = 0;
pub const CODE_SNAPSHOT_SEMANTIC: u8 = 1;
pub const CODE_SNAPSHOT_PRECISE: u8 = 2;
pub const CODE_SNAPSHOT_OVERLAY: u8 = 3;

/// The snapshot a v2 result came from.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeSnapshotStatus {
    pub snapshot_id: u32,
    /// One of the `CODE_SNAPSHOT_*` tags.
    pub kind: u8,
    /// `false` while a precise import is unfinished or was interrupted.
    pub complete: bool,
    /// The base of an overlay.
    pub base_snapshot_id: Option<u32>,
    pub producer: Option<String>,
    pub producer_version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeSymbolV2 {
    pub symbol_id: u32,
    /// BSATN tag of `StCodeSymbolKind` (255 when the symbol row is gone).
    pub kind: u8,
    pub canonical_name: String,
    pub display_name: Option<String>,
    pub definition_file_id: Option<u32>,
    pub definition_start_byte: Option<u64>,
    pub definition_end_byte: Option<u64>,
    /// One of the `CODE_FACT_*` tags.
    pub freshness: u8,
    /// Extracted into an overlay (syntax-level) rather than from the base.
    pub overlay: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeOccurrenceV2 {
    pub occurrence_id: u32,
    pub file_id: u32,
    pub symbol_id: Option<u32>,
    /// BSATN tag of `StCodeOccurrenceRole`.
    pub role: u8,
    pub start_byte: u64,
    pub end_byte: u64,
    pub start_line: u32,
    pub start_character: u32,
    pub end_line: u32,
    pub end_character: u32,
    /// 0 UTF-8 columns (syntax facts), 1 UTF-16 columns (precise facts).
    pub position_encoding: u8,
    pub freshness: u8,
    pub overlay: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeGraphEdgeV2 {
    pub edge_id: u32,
    /// BSATN tag of `StCodeGraphEdgeKind`.
    pub edge_kind: u8,
    pub source_symbol_id: Option<u32>,
    pub target_symbol_id: Option<u32>,
    /// The occurrence (a call site, reference or import) that produced the edge.
    pub site_occurrence_id: Option<u32>,
    pub confidence_bps: u16,
    pub freshness: u8,
    pub overlay: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeDiagnostic {
    pub diagnostic_id: u32,
    pub file_id: u32,
    /// 0 error, 1 warning, 2 information, 3 hint.
    pub severity: u8,
    pub message: String,
    pub code: Option<String>,
    pub source: Option<String>,
    pub related_symbol_id: Option<u32>,
    pub start_byte: u64,
    pub end_byte: u64,
    pub start_line: u32,
    pub start_character: u32,
    pub end_line: u32,
    pub end_character: u32,
    pub freshness: u8,
    pub overlay: bool,
}

/// A file returned by a [CodeQuery::Files] query.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeFileV2 {
    pub file_id: u32,
    pub path: String,
    pub language_id: String,
    /// `None` for an overlay tombstone (a deleted file).
    pub content_digest: Option<String>,
    pub byte_len: Option<u64>,
    pub freshness: u8,
    pub overlay: bool,
}

/// The path of a file a returned fact points at.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeFilePath {
    pub file_id: u32,
    pub path: String,
}

/// The v2 result: every fact carries its freshness and origin.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeQueryResultV2 {
    pub status: CodeSnapshotStatus,
    pub symbols: Vec<CodeSymbolV2>,
    pub occurrences: Vec<CodeOccurrenceV2>,
    pub graph_edges: Vec<CodeGraphEdgeV2>,
    pub diagnostics: Vec<CodeDiagnostic>,
    pub files: Vec<CodeFileV2>,
    /// Paths of every file the facts point at.
    pub paths: Vec<CodeFilePath>,
}

/// A v2 code query. Run it on a snapshot or on an overlay's merged view.
#[derive(Debug, Clone, PartialEq)]
pub enum CodeQuery {
    Definition { snapshot_id: u32, symbol_id: u32 },
    References { snapshot_id: u32, symbol_id: u32 },
    Callers { snapshot_id: u32, symbol_id: u32 },
    Callees { snapshot_id: u32, symbol_id: u32 },
    ImpactSlice { snapshot_id: u32, seed_symbol_ids: Vec<u32>, max_depth: u8 },
    /// `edge_kinds` are `StCodeGraphEdgeKind` BSATN tags.
    Neighborhood { snapshot_id: u32, seed_symbol_id: u32, edge_kinds: Vec<u8>, max_depth: u8 },
    SymbolByName { snapshot_id: u32, canonical_name: String },
    /// Diagnostics scoped by file, related symbol and severity (0-3).
    Diagnostics {
        snapshot_id: u32,
        file_id: Option<u32>,
        symbol_id: Option<u32>,
        severity: Option<u8>,
    },
    /// Occurrences at a zero-based position, smallest span first.
    /// `character_utf16` matches precise facts, `character_utf8` syntax facts.
    OccurrencesAt {
        snapshot_id: u32,
        path: String,
        line: u32,
        character_utf16: u32,
        character_utf8: u32,
    },
    /// Symbols defined in one file, in source order.
    FileSymbols { snapshot_id: u32, path: String },
    /// Symbols whose display name contains `query` (ASCII case-insensitive).
    WorkspaceSymbols { snapshot_id: u32, query: String, limit: u32 },
    /// The snapshot's files.
    Files { snapshot_id: u32 },
    /// Every occurrence in one file, in source order.
    FileOccurrences { snapshot_id: u32, path: String },
}

impl CodeQuery {
    /// The host parameter encoding (tags 0-12).
    pub fn encode(&self) -> Vec<u8> {
        let mut p = Vec::new();
        let pair = |p: &mut Vec<u8>, tag: u8, a: u32, b: u32| {
            p.push(tag);
            push_u32(p, a);
            push_u32(p, b);
        };
        match self {
            Self::Definition { snapshot_id, symbol_id } => pair(&mut p, 0, *snapshot_id, *symbol_id),
            Self::References { snapshot_id, symbol_id } => pair(&mut p, 1, *snapshot_id, *symbol_id),
            Self::Callers { snapshot_id, symbol_id } => pair(&mut p, 2, *snapshot_id, *symbol_id),
            Self::Callees { snapshot_id, symbol_id } => pair(&mut p, 3, *snapshot_id, *symbol_id),
            Self::ImpactSlice {
                snapshot_id,
                seed_symbol_ids,
                max_depth,
            } => {
                p.push(4);
                push_u32(&mut p, *snapshot_id);
                let seeds: Vec<u64> = seed_symbol_ids.iter().map(|s| *s as u64).collect();
                push_u32_slice(&mut p, &seeds);
                p.push(*max_depth);
            }
            Self::Neighborhood {
                snapshot_id,
                seed_symbol_id,
                edge_kinds,
                max_depth,
            } => {
                p.push(5);
                push_u32(&mut p, *snapshot_id);
                push_u32(&mut p, *seed_symbol_id);
                push_u32(&mut p, edge_kinds.len() as u32);
                p.extend_from_slice(edge_kinds);
                p.push(*max_depth);
            }
            Self::SymbolByName {
                snapshot_id,
                canonical_name,
            } => {
                p.push(6);
                push_u32(&mut p, *snapshot_id);
                push_bytes(&mut p, canonical_name.as_bytes());
            }
            Self::Diagnostics {
                snapshot_id,
                file_id,
                symbol_id,
                severity,
            } => {
                p.push(7);
                push_u32(&mut p, *snapshot_id);
                for id in [file_id, symbol_id] {
                    match id {
                        Some(id) => {
                            p.push(1);
                            push_u32(&mut p, *id);
                        }
                        None => p.push(0),
                    }
                }
                p.push(severity.unwrap_or(255));
            }
            Self::OccurrencesAt {
                snapshot_id,
                path,
                line,
                character_utf16,
                character_utf8,
            } => {
                p.push(8);
                push_u32(&mut p, *snapshot_id);
                push_bytes(&mut p, path.as_bytes());
                push_u32(&mut p, *line);
                push_u32(&mut p, *character_utf16);
                push_u32(&mut p, *character_utf8);
            }
            Self::FileSymbols { snapshot_id, path } => {
                p.push(9);
                push_u32(&mut p, *snapshot_id);
                push_bytes(&mut p, path.as_bytes());
            }
            Self::WorkspaceSymbols {
                snapshot_id,
                query,
                limit,
            } => {
                p.push(10);
                push_u32(&mut p, *snapshot_id);
                push_bytes(&mut p, query.as_bytes());
                push_u32(&mut p, *limit);
            }
            Self::Files { snapshot_id } => {
                p.push(11);
                push_u32(&mut p, *snapshot_id);
            }
            Self::FileOccurrences { snapshot_id, path } => {
                p.push(12);
                push_u32(&mut p, *snapshot_id);
                push_bytes(&mut p, path.as_bytes());
            }
        }
        p
    }
}

/// Runs a v2 code query: facts carry freshness and origin, and diagnostics
/// are available.
pub fn try_code_query_v2(query: &CodeQuery) -> Result<CodeQueryResultV2, sys::Errno> {
    let iter = sys::datastore_code_query_v2_bsatn(&query.encode())?;
    TableIter::<CodeQueryResultV2>::new(iter)
        .next()
        .ok_or(sys::Errno::BSATN_DECODE_ERROR)
}

/// Largest precise bundle a module may import in one transaction.
pub const CODE_PRECISE_MAX_BUNDLE_BYTES: usize = 32 * 1024 * 1024;

/// Imports one precise (SCIP) bundle in the current transaction and returns
/// the snapshot id. Complete precise snapshots are immutable: an exact retry
/// is idempotent, different facts for the same revision are rejected.
/// Authorize callers in the containing reducer. The producer named by the
/// bundle is checked for consistency, not independently attested.
pub fn try_code_import_precise(bundle: &[u8]) -> Result<u64, sys::Errno> {
    if bundle.len() > CODE_PRECISE_MAX_BUNDLE_BYTES {
        return Err(sys::Errno::BUFFER_TOO_SMALL);
    }
    let mut p = Vec::with_capacity(bundle.len() + 4);
    push_bytes(&mut p, bundle);
    sys::datastore_code_import_precise_bsatn(&p)
}

/// Creates (or returns) the live overlay `name` over a complete snapshot.
pub fn try_code_overlay(base_snapshot_id: u32, name: &str) -> Result<u64, sys::Errno> {
    let mut p = Vec::new();
    push_u32(&mut p, base_snapshot_id);
    push_bytes(&mut p, name.as_bytes());
    sys::datastore_code_overlay_bsatn(&p)
}

/// What an overlay change did.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CodeOverlayApplied {
    pub file_id: Option<u32>,
    pub symbols: u64,
    pub occurrences: u64,
    pub edges: u64,
    pub linked_to_base: u64,
    pub inbound_edges_dropped: u64,
    pub stale_base_symbols: u64,
}

fn try_code_overlay_change(
    overlay_id: u32,
    path: &str,
    op: u8,
    language: &str,
    source: &[u8],
) -> Result<CodeOverlayApplied, sys::Errno> {
    let mut p = Vec::with_capacity(path.len() + language.len() + source.len() + 20);
    push_u32(&mut p, overlay_id);
    push_bytes(&mut p, path.as_bytes());
    p.push(op);
    push_bytes(&mut p, language.as_bytes());
    push_bytes(&mut p, source);
    let iter = sys::datastore_code_overlay_apply_bsatn(&p)?;
    TableIter::<CodeOverlayApplied>::new(iter)
        .next()
        .ok_or(sys::Errno::BSATN_DECODE_ERROR)
}

/// Edits (or adds) one file in an overlay; the host extracts it with the
/// syntax indexer.
pub fn try_code_overlay_edit(
    overlay_id: u32,
    path: &str,
    language: &str,
    source: &[u8],
) -> Result<CodeOverlayApplied, sys::Errno> {
    try_code_overlay_change(overlay_id, path, 0, language, source)
}

/// Deletes one file in an overlay. Base facts that depend on it stay
/// visible, marked stale.
pub fn try_code_overlay_delete(overlay_id: u32, path: &str) -> Result<CodeOverlayApplied, sys::Errno> {
    try_code_overlay_change(overlay_id, path, 1, "", &[])
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
struct CodeOverlayRebased {
    changed: Vec<String>,
}

/// Moves an overlay onto a newer complete snapshot; returns the paths that
/// remain changed.
pub fn try_code_overlay_rebase(overlay_id: u32, new_base_snapshot_id: u32) -> Result<Vec<String>, sys::Errno> {
    let mut p = Vec::new();
    push_u32(&mut p, overlay_id);
    push_u32(&mut p, new_base_snapshot_id);
    let iter = sys::datastore_code_overlay_rebase_bsatn(&p)?;
    TableIter::<CodeOverlayRebased>::new(iter)
        .next()
        .map(|r| r.changed)
        .ok_or(sys::Errno::BSATN_DECODE_ERROR)
}

#[cfg(test)]
mod code_v2_tests {
    use super::*;

    #[test]
    fn v2_queries_encode_the_host_layout() {
        assert_eq!(
            CodeQuery::Callers {
                snapshot_id: 3,
                symbol_id: 0x0102_0304
            }
            .encode(),
            vec![2, 3, 0, 0, 0, 4, 3, 2, 1]
        );
        assert_eq!(
            CodeQuery::Diagnostics {
                snapshot_id: 1,
                file_id: Some(7),
                symbol_id: None,
                severity: None
            }
            .encode(),
            vec![7, 1, 0, 0, 0, 1, 7, 0, 0, 0, 0, 255]
        );
        assert_eq!(
            CodeQuery::Neighborhood {
                snapshot_id: 1,
                seed_symbol_id: 2,
                edge_kinds: vec![3, 5],
                max_depth: 2
            }
            .encode(),
            vec![5, 1, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 3, 5, 2]
        );
        assert_eq!(
            CodeQuery::OccurrencesAt {
                snapshot_id: 1,
                path: "a.rs".into(),
                line: 2,
                character_utf16: 3,
                character_utf8: 4
            }
            .encode(),
            vec![8, 1, 0, 0, 0, 4, 0, 0, 0, b'a', b'.', b'r', b's', 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0]
        );
        assert_eq!(CodeQuery::Files { snapshot_id: 9 }.encode(), vec![11, 9, 0, 0, 0]);
    }
}
#[cfg(test)]
mod causal_evidence_tests {
    use super::*;

    #[test]
    fn unresolved_references_are_sorted_unique_and_scope_local() {
        let mut result = CausalQueryResult::default();
        result.events.push(CausalEvent {
            event_id: 4,
            event_kind: 0,
            subject_kind: 0,
            subject_table_id: None,
            subject_row_ptr: None,
            tx_offset: None,
        });
        for (source, target) in [(9, 4), (4, 2), (2, 9)] {
            result.edges.push(CausalEdge {
                edge_id: source,
                edge_kind: 7,
                source_event_id: source,
                target_event_id: target,
                confidence_bps: 5000,
            });
        }
        assert_eq!(result.unresolved_event_ids(), vec![2, 9]);
        assert_eq!(result.edges[0].relationship_kind(), Some(CausalEdgeKind::EvidenceFor));
        result.edges[0].edge_kind = 255;
        assert_eq!(result.edges[0].relationship_kind(), None);
        assert_eq!(result.edges[0].edge_kind, 255, "unknown evidence must be retained");
        assert_eq!(result.edges[0].confidence_bps, 5000);
    }

    #[test]
    fn relationship_tags_round_trip_without_reclassifying_evidence() {
        for tag in 0..=255 {
            let edge = CausalEdge {
                edge_id: 1,
                edge_kind: tag,
                source_event_id: 1,
                target_event_id: 2,
                confidence_bps: 0,
            };
            assert_eq!(
                edge.relationship_kind().map(|kind| kind as u8),
                (tag <= 14).then_some(tag)
            );
        }
    }
}

#[cfg(test)]
mod cint_batch_tests {
    use super::*;

    fn item(source: &'static [u8]) -> CodeBatchItem<'static> {
        CodeBatchItem {
            correlation_id: "c",
            repo_uri: "repo://test",
            revision: "r1",
            path: "src/lib.rs",
            language_id: "rust",
            source,
            supersedes_snapshot_id: None,
        }
    }

    #[test]
    fn guest_rejects_batch_above_hard_file_cap_before_syscall() {
        let items = vec![item(b"fn x() {}"); CODE_BATCH_MAX_FILES + 1];
        assert_eq!(try_code_index_batch(&items), Err(sys::Errno::BUFFER_TOO_SMALL));
    }

    #[test]
    fn guest_rejects_aggregate_source_above_hard_cap_before_syscall() {
        let source = vec![b'a'; CODE_BATCH_MAX_SOURCE_BYTES + 1];
        let oversized = CodeBatchItem {
            source: &source,
            ..item(b"")
        };
        assert_eq!(try_code_index_batch(&[oversized]), Err(sys::Errno::BUFFER_TOO_SMALL));
    }
}

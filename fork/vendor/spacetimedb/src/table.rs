use crate::{bsatn, rt::ExplicitNames, sys, Deserialize, DeserializeOwned, IterBuf, Serialize, SpacetimeType, TableId};
use core::borrow::Borrow;
use core::convert::Infallible;
use core::fmt;
use core::marker::PhantomData;
pub use spacetimedb_lib::db::raw_def::v9::TableAccess;
use spacetimedb_lib::{
    buffer::{BufReader, Cursor, DecodeError},
    AlgebraicType, AlgebraicValue, F32,
};
use spacetimedb_lib::{FilterableValue, IndexScanRangeBoundsTerminator};
pub use spacetimedb_primitives::{ColId, IndexId};

/// Invalid input, an unsupported filter, or a host query failure.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FilteredVectorSearchError(pub String);

impl fmt::Display for FilteredVectorSearchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for FilteredVectorSearchError {}

/// Public embedding vector representation used by the Rust SDK.
///
/// The wire payload is the same BSATN sequence of `F32` values used by `Vec<F32>`,
/// but the schema type is `AlgebraicType::Embedding` so native vector indexes can
/// validate and build against it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct EmbeddingValue(pub Vec<F32>);

impl EmbeddingValue {
    pub fn new(values: impl Into<Vec<F32>>) -> Self {
        Self(values.into())
    }

    pub fn as_slice(&self) -> &[F32] {
        &self.0
    }

    pub fn into_inner(self) -> Vec<F32> {
        self.0
    }
}

impl From<Vec<F32>> for EmbeddingValue {
    fn from(value: Vec<F32>) -> Self {
        Self(value)
    }
}

impl From<EmbeddingValue> for Vec<F32> {
    fn from(value: EmbeddingValue) -> Self {
        value.0
    }
}

impl FromIterator<F32> for EmbeddingValue {
    fn from_iter<T: IntoIterator<Item = F32>>(iter: T) -> Self {
        Self(iter.into_iter().collect())
    }
}

impl AsRef<[F32]> for EmbeddingValue {
    fn as_ref(&self) -> &[F32] {
        self.as_slice()
    }
}

impl SpacetimeType for EmbeddingValue {
    fn make_type<S: spacetimedb_lib::sats::typespace::TypespaceBuilder>(_typespace: &mut S) -> AlgebraicType {
        AlgebraicType::Embedding
    }
}

impl Serialize for EmbeddingValue {
    fn serialize<S: spacetimedb_lib::ser::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for EmbeddingValue {
    fn deserialize<D: spacetimedb_lib::de::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Vec::<F32>::deserialize(deserializer).map(Self)
    }

    fn validate<D: spacetimedb_lib::de::Deserializer<'de>>(deserializer: D) -> Result<(), D::Error> {
        Vec::<F32>::validate(deserializer)
    }
}

/// Parameters controlling vector index search from module code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SearchParams {
    /// Maximum number of rows returned.
    pub k: usize,
    /// Backend-specific exploration factor used during approximate search.
    pub ef_search: usize,
}

/// Names that identify a parent table in a native multi-vector memory model.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MultiVectorParentDesc<'a> {
    /// Parent table accessor/name.
    pub table: &'a str,
    /// Stable parent key column referenced by member rows.
    pub key_col: &'a str,
    /// Optional source-reference column on the parent row.
    pub source_ref_col: Option<&'a str>,
}

impl<'a> MultiVectorParentDesc<'a> {
    /// Construct a parent descriptor.
    pub const fn new(table: &'a str, key_col: &'a str) -> Self {
        Self {
            table,
            key_col,
            source_ref_col: None,
        }
    }

    /// Attach an optional source-reference column.
    pub const fn with_source_ref_col(mut self, source_ref_col: &'a str) -> Self {
        self.source_ref_col = Some(source_ref_col);
        self
    }
}

/// Names that identify a member-vector table in a native multi-vector memory model.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MultiVectorMemberDesc<'a> {
    /// Member table accessor/name.
    pub table: &'a str,
    /// Stable member key column used in matched-member evidence.
    pub key_col: &'a str,
    /// Column referencing [`MultiVectorParentDesc::key_col`].
    pub parent_ref_col: &'a str,
    /// Embedding column indexed by native vector support.
    pub embedding_col: &'a str,
    /// Column identifying the semantic role of the vector member.
    pub role_col: &'a str,
    /// Column containing the member's aggregation weight.
    pub weight_col: &'a str,
    /// Optional source span start column.
    pub span_start_col: Option<&'a str>,
    /// Optional source span end column.
    pub span_end_col: Option<&'a str>,
    /// Optional durable source-reference column.
    pub source_ref_col: Option<&'a str>,
}

impl<'a> MultiVectorMemberDesc<'a> {
    /// Construct a member descriptor with required parent, embedding, role, and weight columns.
    pub const fn new(
        table: &'a str,
        key_col: &'a str,
        parent_ref_col: &'a str,
        embedding_col: &'a str,
        role_col: &'a str,
        weight_col: &'a str,
    ) -> Self {
        Self {
            table,
            key_col,
            parent_ref_col,
            embedding_col,
            role_col,
            weight_col,
            span_start_col: None,
            span_end_col: None,
            source_ref_col: None,
        }
    }

    /// Attach optional source span columns.
    pub const fn with_span_cols(mut self, span_start_col: &'a str, span_end_col: &'a str) -> Self {
        self.span_start_col = Some(span_start_col);
        self.span_end_col = Some(span_end_col);
        self
    }

    /// Attach an optional source-reference column.
    pub const fn with_source_ref_col(mut self, source_ref_col: &'a str) -> Self {
        self.source_ref_col = Some(source_ref_col);
        self
    }
}

/// Names that identify a native parent/member multi-vector relationship.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MultiVectorDesc<'a> {
    /// Parent memory row descriptor.
    pub parent: MultiVectorParentDesc<'a>,
    /// Member vector row descriptor.
    pub member: MultiVectorMemberDesc<'a>,
}

impl<'a> MultiVectorDesc<'a> {
    /// Construct a native multi-vector parent/member descriptor.
    pub const fn new(parent: MultiVectorParentDesc<'a>, member: MultiVectorMemberDesc<'a>) -> Self {
        Self { parent, member }
    }
}

impl SearchParams {
    /// Construct search parameters with the same exploration factor as `k`.
    pub const fn new(k: usize) -> Self {
        Self { k, ef_search: k }
    }
}

impl Default for SearchParams {
    fn default() -> Self {
        Self { k: 10, ef_search: 64 }
    }
}

/// Parent-level scoring mode for native multi-vector search.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MultiVectorScoring {
    AnyMax,
    TopNSum { n: usize },
    WeightedRoles,
}

/// Low-level column/index binding for native multi-vector search.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MultiVectorSearchParams {
    pub parent_id_col: ColId,
    pub member_table_id: TableId,
    pub member_index_id: IndexId,
    pub member_id_col: ColId,
    pub member_parent_col: ColId,
    pub member_role_col: ColId,
    pub member_weight_col: Option<ColId>,
    pub k_parents: usize,
    pub k_members_per_parent: usize,
    pub scoring: MultiVectorScoring,
    pub search: SearchParams,
}

/// Evidence for one matched vector-member row.
#[derive(Debug, Clone, PartialEq)]
pub struct MatchedVectorMember {
    pub member_ptr: u64,
    pub member_id: u64,
    pub role: String,
    pub distance: f32,
    pub score: f32,
    pub weight: f32,
}

/// Parent-level multi-vector result returned by the host.
#[derive(Debug, Clone, PartialEq)]
pub struct MultiVectorResult {
    pub parent_ptr: u64,
    pub parent_id: u64,
    pub score: f32,
    pub matched_members: Vec<MatchedVectorMember>,
}

/// Native graph edge status returned in graph path evidence.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GraphEdgeStatus {
    Active,
    Inactive,
    Blocked,
    Deprecated,
    Unknown(u8),
}

impl From<u8> for GraphEdgeStatus {
    fn from(value: u8) -> Self {
        match value {
            0 => Self::Active,
            1 => Self::Inactive,
            2 => Self::Blocked,
            3 => Self::Deprecated,
            other => Self::Unknown(other),
        }
    }
}

/// Native graph reasoning query modes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GraphReasoningQueryKind {
    EvidenceFor,
    ContradictionsOf,
    WhyBlocked,
    PromotionPath,
    ActiveMemoryFor,
    EligibleActions,
    StaleKnowledge,
    Provenance,
}

impl GraphReasoningQueryKind {
    fn as_abi(self) -> u8 {
        match self {
            Self::EvidenceFor => 0,
            Self::ContradictionsOf => 1,
            Self::WhyBlocked => 2,
            Self::PromotionPath => 3,
            Self::ActiveMemoryFor => 4,
            Self::EligibleActions => 5,
            Self::StaleKnowledge => 6,
            Self::Provenance => 7,
        }
    }
}

/// One edge step in a native graph path traversal result.
#[derive(Debug, Clone, PartialEq)]
pub struct GraphPathStep {
    pub source: u64,
    pub target: u64,
    pub label: String,
    pub depth: u64,
    pub timestamp: u64,
    pub cost: u64,
    pub connector_type_id: Option<u64>,
    pub source_port: Option<String>,
    pub target_port: Option<String>,
    pub status: GraphEdgeStatus,
    pub confidence: Option<f32>,
    pub strength: Option<f32>,
    pub cause_ref: Option<u64>,
    pub evidence_ref: Option<u64>,
    pub provenance_ref: Option<u64>,
    pub gate_ref: Option<u64>,
    pub logic_ref: Option<u64>,
    pub action_ref: Option<u64>,
    pub evaluation_run_ref: Option<u64>,
    pub valid_from: Option<u64>,
    pub valid_to: Option<u64>,
    pub tx_from: Option<u64>,
    pub tx_to: Option<u64>,
    pub superseded_at_tx: Option<u64>,
}

/// Native graph traversal result with typed path evidence.
#[derive(Debug, Clone, PartialEq)]
pub struct GraphPath {
    pub start: u64,
    pub reached: u64,
    pub depth: u64,
    pub cost: u64,
    pub score: f32,
    pub nodes: Vec<u64>,
    pub steps: Vec<GraphPathStep>,
    pub cause_refs: Vec<u64>,
    pub evidence_refs: Vec<u64>,
    pub provenance_refs: Vec<u64>,
    pub gate_refs: Vec<u64>,
    pub logic_refs: Vec<u64>,
    pub action_refs: Vec<u64>,
    pub evaluation_run_refs: Vec<u64>,
}

#[cfg(test)]
mod vector_search_tests {
    use super::{
        encode_multi_vector_params, MultiVectorDesc, MultiVectorMemberDesc, MultiVectorParentDesc, MultiVectorScoring,
        MultiVectorSearchParams, SearchParams,
    };
    use crate::TableId;
    use spacetimedb_primitives::{ColId, IndexId};

    #[test]
    fn search_params_new_uses_k_for_ef_search() {
        assert_eq!(SearchParams::new(7), SearchParams { k: 7, ef_search: 7 });
    }

    #[test]
    fn multi_vector_desc_records_parent_member_column_names() {
        let parent = MultiVectorParentDesc::new("memory_parent", "id").with_source_ref_col("source_ref");
        let member =
            MultiVectorMemberDesc::new("memory_vector_member", "id", "parent_id", "embedding", "role", "weight")
                .with_span_cols("span_start", "span_end")
                .with_source_ref_col("source_ref");

        let desc = MultiVectorDesc::new(parent, member);

        assert_eq!(desc.parent.table, "memory_parent");
        assert_eq!(desc.parent.key_col, "id");
        assert_eq!(desc.parent.source_ref_col, Some("source_ref"));
        assert_eq!(desc.member.table, "memory_vector_member");
        assert_eq!(desc.member.parent_ref_col, "parent_id");
        assert_eq!(desc.member.embedding_col, "embedding");
        assert_eq!(desc.member.role_col, "role");
        assert_eq!(desc.member.weight_col, "weight");
        assert_eq!(desc.member.span_start_col, Some("span_start"));
        assert_eq!(desc.member.span_end_col, Some("span_end"));
        assert_eq!(desc.member.source_ref_col, Some("source_ref"));
    }

    #[test]
    fn multi_vector_params_encode_stable_little_endian_payload() {
        let params = MultiVectorSearchParams {
            parent_id_col: ColId(1),
            member_table_id: TableId(2),
            member_index_id: IndexId(3),
            member_id_col: ColId(4),
            member_parent_col: ColId(5),
            member_role_col: ColId(6),
            member_weight_col: Some(ColId(7)),
            k_parents: 8,
            k_members_per_parent: 9,
            scoring: MultiVectorScoring::TopNSum { n: 2 },
            search: SearchParams { k: 10, ef_search: 11 },
        };

        let bytes = encode_multi_vector_params(TableId(1), &params, 1, 2, 8, 9, 11);

        // Wire format (40 bytes, all little-endian):
        //   [0..4]   parent_table_id  u32
        //   [4..6]   parent_id_col    u16
        //   [6..10]  member_table_id  u32
        //   [10..14] member_index_id  u32
        //   [14..16] member_id_col    u16
        //   [16..18] member_parent_col u16
        //   [18..20] member_role_col  u16
        //   [20..22] member_weight_col u16
        //   [22]     has_weight       u8
        //   [23]     scoring          u8
        //   [24..28] top_n            u32
        //   [28..32] k_parents        u32
        //   [32..36] k_members_per_parent u32
        //   [36..40] ef               u32  ← added after the original 34-byte version
        //
        // The test previously asserted len==34 and sliced [32..34] (first 2 bytes of
        // k_members_per_parent only) because the `ef` field did not yet exist.  The field
        // was legitimately added so the host receives the HNSW exploration-factor; the live
        // multi-vector search path depends on it.  The encoder is correct at 40 bytes; this
        // test was stale.
        assert_eq!(bytes.len(), 40);
        assert_eq!(&bytes[0..4], &1u32.to_le_bytes());
        assert_eq!(&bytes[4..6], &1u16.to_le_bytes());
        assert_eq!(&bytes[6..10], &2u32.to_le_bytes());
        assert_eq!(&bytes[10..14], &3u32.to_le_bytes());
        assert_eq!(&bytes[14..16], &4u16.to_le_bytes());
        assert_eq!(&bytes[16..18], &5u16.to_le_bytes());
        assert_eq!(&bytes[18..20], &6u16.to_le_bytes());
        assert_eq!(&bytes[20..22], &7u16.to_le_bytes());
        assert_eq!(bytes[22], 1);
        assert_eq!(bytes[23], 1);
        assert_eq!(&bytes[24..28], &2u32.to_le_bytes());
        assert_eq!(&bytes[28..32], &8u32.to_le_bytes());
        assert_eq!(&bytes[32..36], &9u32.to_le_bytes());
        assert_eq!(&bytes[36..40], &11u32.to_le_bytes());
    }
}

/// Implemented for every `TableHandle` struct generated by the [`table`](macro@crate::table) macro.
/// Contains methods that are present for every table, regardless of what unique constraints
/// and indexes are present.
///
/// To get a `TableHandle`
// TODO: should we rename this `TableHandle`? Documenting this, I think that's much clearer.
pub trait Table: TableInternal + ExplicitNames {
    /// The type of rows stored in this table.
    type Row: SpacetimeType + Serialize + DeserializeOwned + Sized + 'static;

    /// Returns the number of rows in this table.
    ///
    /// This reads datastore metadata, so it runs in constant time.
    /// It also takes into account modifications by the current transaction.
    fn count(&self) -> u64 {
        count::<Self>()
    }

    /// Iterate over all rows of the table.
    ///
    /// For large tables, this can be a slow operation!
    /// Prefer [filtering](RangedIndex::filter) a [`RangedIndex`] or [finding](UniqueColumn::find) a [`UniqueColumn`] if
    /// possible.
    ///
    /// (This keeps track of changes made to the table since the start of this reducer invocation. For example, if rows have been deleted since the start of this reducer invocation, those rows will not be returned by `iter`. Similarly, inserted rows WILL be returned.)
    #[inline]
    fn iter(&self) -> impl Iterator<Item = Self::Row> {
        let table_id = Self::table_id();
        let iter = sys::datastore_table_scan_bsatn(table_id).expect("datastore_table_scan_bsatn() call failed");
        TableIter::new(iter)
    }

    /// Inserts `row` into the table.
    ///
    /// The return value is the inserted row, with any auto-incrementing columns replaced with computed values.
    /// The `insert` method always returns the inserted row,
    /// even when the table contains no auto-incrementing columns.
    ///
    /// (The returned row is a copy of the row in the database.
    /// Modifying this copy does not directly modify the database.
    /// See [`UniqueColumn::update`] if you want to update the row.)
    ///
    /// May panic if inserting the row violates any constraints.
    /// Callers which intend to handle constraint violation errors should instead use [`Self::try_insert`].
    ///
    /// Inserting an exact duplicate of a row already present in the table is a no-op,
    /// as SpacetimeDB is a set-semantic database.
    /// This is true even for tables with unique constraints;
    /// inserting an exact duplicate of an already-present row will not panic.
    #[track_caller]
    fn insert(&self, row: Self::Row) -> Self::Row {
        self.try_insert(row).unwrap_or_else(|e| panic!("{e}"))
    }

    /// The error type for this table for unique constraint violations. Will either be
    /// [`UniqueConstraintViolation`] if the table has any unique constraints, or [`Infallible`]
    /// otherwise.
    type UniqueConstraintViolation: MaybeError<UniqueConstraintViolation>;

    /// The error type for this table for auto-increment overflows. Will either be
    /// [`AutoIncOverflow`] if the table has any auto-incrementing columns, or [`Infallible`]
    /// otherwise.
    type AutoIncOverflow: MaybeError<AutoIncOverflow>;

    /// Counterpart to [`Self::insert`] which allows handling failed insertions.
    ///
    /// For tables with constraints, this method returns an `Err` when the insertion fails rather than panicking.
    /// For tables without any constraints, [`Self::UniqueConstraintViolation`] and [`Self::AutoIncOverflow`]
    /// will be [`std::convert::Infallible`], and this will be a more-verbose [`Self::insert`].
    ///
    /// Inserting an exact duplicate of a row already present in the table is a no-op and returns `Ok`,
    /// as SpacetimeDB is a set-semantic database.
    /// This is true even for tables with unique constraints;
    /// inserting an exact duplicate of an already-present row will return `Ok`.
    #[track_caller]
    fn try_insert(&self, row: Self::Row) -> Result<Self::Row, TryInsertError<Self>> {
        insert::<Self>(row, IterBuf::take())
    }

    /// Deletes a row equal to `row` from the table.
    ///
    /// Returns `true` if the row was present and has been deleted,
    /// or `false` if the row was not present and therefore the tables have not changed.
    ///
    /// Unlike [`Self::insert`], there is no need to return the deleted row,
    /// as it must necessarily have been exactly equal to the `row` argument.
    /// No analogue to auto-increment placeholders exists for deletions.
    ///
    /// May panic if deleting the row violates any constraints.
    fn delete(&self, row: Self::Row) -> bool {
        // Note that as of writing deletion is infallible, but future work may define new constraints,
        // e.g. foreign keys, which cause deletion to fail in some cases.
        // If and when these new constraints are added,
        // we should define `Self::ForeignKeyViolation`,
        // analogous to [`Self::UniqueConstraintViolation`].

        let relation = std::slice::from_ref(&row);
        let buf = IterBuf::serialize(relation).unwrap();
        let count = sys::datastore_delete_all_by_eq_bsatn(Self::table_id(), &buf).unwrap();
        count > 0
    }

    /// Clears the table of all rows.
    ///
    /// Returns the number of rows that were deleted,
    /// i.e., the value of [`self.count()`](Table::count) before this call.
    fn clear(&self) -> u64 {
        sys::datastore_clear(Self::table_id()).expect("datastore_clear() call failed")
    }

    /// Search a vector index for approximate nearest neighbors.
    ///
    /// `index_id` must identify a vector index on this table. `query` is encoded
    /// as an embedding value and `k` is the maximum number of rows returned.
    fn vector_search<Q>(&self, index_id: IndexId, query: Q, k: usize) -> impl Iterator<Item = Self::Row>
    where
        Q: VectorSearchQuery,
    {
        vector_search::<Self, Q>(index_id, query, SearchParams::new(k))
    }

    /// Search a vector index using explicit approximate-search parameters.
    ///
    /// `index_id` must identify a vector index on this table. `query` is encoded
    /// as an embedding value. `params.k` is the maximum number of rows returned,
    /// and `params.ef_search` is passed to the host as the backend-specific
    /// exploration factor.
    fn vector_search_with_params<Q>(
        &self,
        index_id: IndexId,
        query: Q,
        params: SearchParams,
    ) -> impl Iterator<Item = Self::Row>
    where
        Q: VectorSearchQuery,
    {
        vector_search::<Self, Q>(index_id, query, params)
    }

    /// Return exact nearest rows matching a scalar index's equality key.
    ///
    /// Both indexes must belong to this table. The scalar index must have one
    /// integer, boolean or string column. The host checks the serialized key's
    /// type, transaction visibility and query limits. Unsupported requests and
    /// exceeded limits return an error without partial rows. This predicate
    /// supplements the application's authorization checks.
    fn vector_search_filtered<Q, K>(
        &self,
        vector_index: IndexId,
        query: Q,
        scalar_index: IndexId,
        key: &K,
        k: usize,
    ) -> Result<impl Iterator<Item = Self::Row> + use<Self, Q, K>, FilteredVectorSearchError>
    where
        Q: VectorSearchQuery,
        K: Serialize + ?Sized,
    {
        vector_search_filtered::<Self, Q, K>(vector_index, query, scalar_index, key, k)
    }

    /// Search a vector-member table and return parent-level multi-vector matches.
    fn multi_vector_search<Q>(&self, query: Q, params: MultiVectorSearchParams) -> MultiVectorResultIter
    where
        Q: VectorSearchQuery,
    {
        multi_vector_search::<Q>(Self::table_id(), query, params)
    }

    /// Traverse graph edges from a starting row pointer.
    ///
    /// `start_ptr` is the host row pointer for the starting row, `label` is the
    /// edge label to traverse, and `depth` is the maximum traversal depth.
    fn graph_traverse(&self, start_ptr: u64, label: &str, depth: usize) -> impl Iterator<Item = Self::Row> {
        graph_traverse::<Self>(start_ptr, label, depth)
    }

    /// Traverse graph edges from a starting row pointer and return typed path evidence.
    fn graph_traverse_paths(&self, start_ptr: u64, label: &str, depth: usize) -> GraphPathIter {
        graph_traverse_paths::<Self>(start_ptr, label, depth)
    }

    /// Run a native graph reasoning query and return typed path evidence.
    fn graph_reasoning_query(
        &self,
        start_ptr: u64,
        kind: GraphReasoningQueryKind,
        label: &str,
        depth: usize,
    ) -> GraphPathIter {
        graph_reasoning_query::<Self>(start_ptr, kind, label, depth)
    }

    /// Return graph paths carrying evidence for a row or graph subject.
    fn evidence_for(&self, start_ptr: u64, label: &str, depth: usize) -> GraphPathIter {
        graph_reasoning_query::<Self>(start_ptr, GraphReasoningQueryKind::EvidenceFor, label, depth)
    }

    /// Return graph paths that express contradictions.
    fn contradictions_of(&self, start_ptr: u64, label: &str, depth: usize) -> GraphPathIter {
        graph_reasoning_query::<Self>(start_ptr, GraphReasoningQueryKind::ContradictionsOf, label, depth)
    }

    /// Return graph paths explaining blocked gate or state decisions.
    fn why_blocked(&self, start_ptr: u64, label: &str, depth: usize) -> GraphPathIter {
        graph_reasoning_query::<Self>(start_ptr, GraphReasoningQueryKind::WhyBlocked, label, depth)
    }

    /// Return graph paths used for knowledge promotion.
    fn promotion_path(&self, start_ptr: u64, label: &str, depth: usize) -> GraphPathIter {
        graph_reasoning_query::<Self>(start_ptr, GraphReasoningQueryKind::PromotionPath, label, depth)
    }

    /// Return active graph paths for a memory subject.
    fn active_memory_for(&self, start_ptr: u64, label: &str, depth: usize) -> GraphPathIter {
        graph_reasoning_query::<Self>(start_ptr, GraphReasoningQueryKind::ActiveMemoryFor, label, depth)
    }

    /// Return graph paths pointing at eligible action evidence.
    fn eligible_actions(&self, start_ptr: u64, label: &str, depth: usize) -> GraphPathIter {
        graph_reasoning_query::<Self>(start_ptr, GraphReasoningQueryKind::EligibleActions, label, depth)
    }

    /// Return graph paths that are stale, inactive, or superseded.
    fn stale_knowledge(&self, start_ptr: u64, label: &str, depth: usize) -> GraphPathIter {
        graph_reasoning_query::<Self>(start_ptr, GraphReasoningQueryKind::StaleKnowledge, label, depth)
    }

    /// Return graph paths carrying provenance trace references.
    fn provenance(&self, start_ptr: u64, label: &str, depth: usize) -> GraphPathIter {
        graph_reasoning_query::<Self>(start_ptr, GraphReasoningQueryKind::Provenance, label, depth)
    }

    // Re-integrates the BSATN of the `generated_cols` into `row`.
    #[doc(hidden)]
    fn integrate_generated_columns(row: &mut Self::Row, generated_cols: &[u8]);
}

/// A value that can be encoded as a vector-search embedding query.
pub trait VectorSearchQuery {
    /// Runs `run` with the BSATN-serialized embedding query.
    #[doc(hidden)]
    fn with_vector_query<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R;
}

impl VectorSearchQuery for AlgebraicValue {
    fn with_vector_query<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
        run(&IterBuf::serialize(self).unwrap())
    }
}

impl VectorSearchQuery for Vec<F32> {
    fn with_vector_query<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
        run(&IterBuf::serialize(self).unwrap())
    }
}

impl VectorSearchQuery for EmbeddingValue {
    fn with_vector_query<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
        self.0.with_vector_query(run)
    }
}

impl VectorSearchQuery for [F32] {
    fn with_vector_query<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
        run(&IterBuf::serialize(&self.to_vec()).unwrap())
    }
}

impl VectorSearchQuery for Vec<f32> {
    fn with_vector_query<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
        self.as_slice().with_vector_query(run)
    }
}

impl VectorSearchQuery for [f32] {
    fn with_vector_query<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
        let query: Vec<F32> = self.iter().copied().map(F32::from).collect();
        run(&IterBuf::serialize(&query).unwrap())
    }
}

impl<T: VectorSearchQuery + ?Sized> VectorSearchQuery for &T {
    fn with_vector_query<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
        (**self).with_vector_query(run)
    }
}

#[doc(hidden)]
#[inline]
pub fn count<Tbl: Table>() -> u64 {
    sys::datastore_table_row_count(Tbl::table_id()).expect("datastore_table_row_count() call failed")
}

#[doc(hidden)]
pub trait TableInternal: Sized {
    const TABLE_NAME: &'static str;
    const TABLE_ACCESS: TableAccess = TableAccess::Private;
    const UNIQUE_COLUMNS: &'static [u16];
    const INDEXES: &'static [IndexDesc<'static>];
    const PRIMARY_KEY: Option<u16> = None;
    const SEQUENCES: &'static [u16];
    const SCHEDULE: Option<ScheduleDesc<'static>> = None;
    const MEMORY_BACKEND: Option<MemoryBackendDesc<'static>> = None;
    const IS_EVENT: bool = false;
    const IS_APPEND_ONLY: bool = false;

    /// Returns the ID of this table.
    fn table_id() -> TableId;

    fn get_default_col_values() -> Vec<ColumnDefault>;
}

/// Describe a named index with an index type over a set of columns identified by their IDs.
#[derive(Clone, Copy)]
pub struct IndexDesc<'a> {
    pub source_name: &'a str,
    pub accessor_name: &'a str,
    pub algo: IndexAlgo<'a>,
}

#[derive(Clone, Copy)]
pub enum IndexAlgo<'a> {
    BTree { columns: &'a [u16] },
    Hash { columns: &'a [u16] },
    Direct { column: u16 },
    Vector { column: u16, metric: VectorMetric },
}

/// Distance metric for a vector index (TR-12); re-exported so macro-generated
/// descriptors can name it as `spacetimedb::table::VectorMetric::…`.
pub use spacetimedb_lib::db::raw_def::v9::RawVectorMetric as VectorMetric;

/// Describe table-owned memory backend metadata.
#[derive(Clone, Copy)]
pub enum MemoryBackendDesc<'a> {
    Hippocampus(HippocampusMemoryBackendDesc),
    MemoriesDB(MemoriesDBMemoryBackendDesc),
    Mmp(MmpMemoryBackendDesc<'a>),
}

#[derive(Clone, Copy)]
pub struct HippocampusMemoryBackendDesc {
    pub signature_dims: u32,
    pub token_stream_col: u16,
}

#[derive(Clone, Copy)]
pub struct MemoriesDBMemoryBackendDesc {
    pub temporal_col: u16,
    pub embedding_low_col: u16,
    pub embedding_high_col: u16,
}

#[derive(Clone, Copy)]
pub struct MmpMemoryBackendDesc<'a> {
    pub protocol_version: &'a str,
}

pub struct ScheduleDesc<'a> {
    pub reducer_or_procedure_name: &'a str,
    pub scheduled_at_column: u16,
}

#[derive(Debug, Clone)]
pub struct ColumnDefault {
    pub col_id: u16,
    pub value: AlgebraicValue,
}

/// A row operation was attempted that would violate a unique constraint.
// TODO: add column name for better error message
#[derive(Debug)]
#[non_exhaustive]
pub struct UniqueConstraintViolation;

impl fmt::Display for UniqueConstraintViolation {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "duplicate unique column")
    }
}

impl std::error::Error for UniqueConstraintViolation {}

/// An auto-inc column overflowed its data type.
#[derive(Debug)]
#[non_exhaustive]
// TODO: add column name for better error message
pub struct AutoIncOverflow;

impl fmt::Display for AutoIncOverflow {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "auto-inc sequence overflowed its column type")
    }
}

impl std::error::Error for AutoIncOverflow {}

/// The error type returned from [`Table::try_insert()`], signalling a constraint violation.
pub enum TryInsertError<Tbl: Table> {
    /// A [`UniqueConstraintViolation`].
    ///
    /// Returned from [`Table::try_insert`] if an attempted insertion
    /// has the same value in a unique column as an already-present row.
    ///
    /// This variant is only possible if the table has at least one unique column,
    /// and is otherwise [`std::convert::Infallible`].
    UniqueConstraintViolation(Tbl::UniqueConstraintViolation),

    /// An [`AutoIncOverflow`].
    ///
    /// Returned from [`Table::try_insert`] if an attempted insertion
    /// advances an auto-inc sequence past the bounds of the column type.
    ///
    /// This variant is only possible if the table has at least one auto-inc column,
    /// and is otherwise [`std::convert::Infallible`].
    AutoIncOverflow(Tbl::AutoIncOverflow),
}

impl<Tbl: Table> fmt::Debug for TryInsertError<Tbl> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "TryInsertError::<{}>::", Tbl::TABLE_NAME)?;
        match self {
            Self::UniqueConstraintViolation(e) => fmt::Debug::fmt(e, f),
            Self::AutoIncOverflow(e) => fmt::Debug::fmt(e, f),
        }
    }
}

impl<Tbl: Table> fmt::Display for TryInsertError<Tbl> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "insertion error on table `{}`:", Tbl::TABLE_NAME)?;
        match self {
            Self::UniqueConstraintViolation(e) => fmt::Display::fmt(e, f),
            Self::AutoIncOverflow(e) => fmt::Display::fmt(e, f),
        }
    }
}

impl<Tbl: Table> std::error::Error for TryInsertError<Tbl> {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(match self {
            Self::UniqueConstraintViolation(e) => e,
            Self::AutoIncOverflow(e) => e,
        })
    }
}

impl<Tbl: Table> From<TryInsertError<Tbl>> for String {
    fn from(err: TryInsertError<Tbl>) -> Self {
        err.to_string()
    }
}

#[doc(hidden)]
pub trait MaybeError<E = Self>: std::error::Error + Send + Sync + Sized + 'static {
    fn get() -> Option<Self>;
}

impl<E> MaybeError<E> for Infallible {
    fn get() -> Option<Self> {
        None
    }
}

impl MaybeError for UniqueConstraintViolation {
    fn get() -> Option<Self> {
        Some(UniqueConstraintViolation)
    }
}

impl MaybeError for AutoIncOverflow {
    fn get() -> Option<AutoIncOverflow> {
        Some(AutoIncOverflow)
    }
}

pub trait Column {
    type Table: Table;
    type ColType: SpacetimeType + Serialize + DeserializeOwned;
    const COLUMN_NAME: &'static str;
    fn get_field(row: &<Self::Table as Table>::Row) -> &Self::ColType;
}

/// A marker trait for columns that are the primary key of their table.
///
/// This is used to restrict [`UniqueColumn::update`] to only work on primary key columns.
pub trait PrimaryKey {}

/// A handle to a unique index on a column.
/// Available for `#[unique]` and `#[primary_key]` columns.
///
/// For a table *table* with a column *column*, use `ctx.db.{table}().{column}()`
/// to get a `UniqueColumn` from a [`ReducerContext`](crate::ReducerContext).
///
/// Example:
///
/// ```no_run
/// # #[cfg(target_arch = "wasm32")] mod demo {
/// use spacetimedb::{table, UniqueColumn, ReducerContext, DbContext};
///
/// #[table(accessor = user)]
/// struct User {
///     #[primary_key]
///     id: u32,
///     #[unique]
///     username: String,
///     dog_count: u64
/// }
///
/// fn demo(ctx: &ReducerContext) {
///     let user = ctx.db().user();
///
///     let by_id: UniqueColumn<_, u32, _> = user.id();
///
///     let mut example_user: User = by_id.find(357).unwrap();
///     example_user.dog_count += 5;
///     by_id.update(example_user);
///
///     let by_username: UniqueColumn<_, String, _> = user.username();
///     by_username.delete(&"Evil Bob".to_string());
/// }
/// # }
/// ```
///
/// <!-- TODO: do we need integer type suffixes on literal arguments, like for RangedIndex? -->
pub struct UniqueColumn<Tbl, ColType, Col> {
    _marker: PhantomData<(Tbl, ColType, Col)>,
}

impl<Tbl: Table, Col: Index + Column<Table = Tbl>> UniqueColumn<Tbl, Col::ColType, Col> {
    #[doc(hidden)]
    pub const __NEW: Self = Self { _marker: PhantomData };

    /// Finds and returns the row where the value in the unique column matches the supplied `col_val`,
    /// or `None` if no such row is present in the database state.
    //
    // TODO: consider whether we should accept the sought value by ref or by value.
    // Should be consistent with the implementors of `IndexScanRangeBounds` (see below).
    // By-value makes passing `Copy` fields more convenient,
    // whereas by-ref makes passing `!Copy` fields more performant.
    // Can we do something smart with `std::borrow::Borrow`?
    #[inline]
    pub fn find(&self, col_val: impl Borrow<Col::ColType>) -> Option<Tbl::Row>
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        find::<Tbl, Col>(col_val.borrow())
    }

    /// Inserts a directed native graph edge between rows resolved by this unique column.
    ///
    /// This avoids exposing raw row pointers as stable reducer-facing identities.
    /// Both endpoints are looked up by the same unique index inside the host.
    #[inline]
    pub fn graph_insert_edge(
        &self,
        source_key: impl Borrow<Col::ColType>,
        target_key: impl Borrow<Col::ColType>,
        label: &str,
        timestamp: u64,
    ) -> u64
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        graph_insert_edge_by_unique_keys::<Tbl, Col>(source_key.borrow(), target_key.borrow(), label, timestamp)
    }

    /// Native CMT causal impact slice for the row addressed by this unique column,
    /// up to `max_depth`. The host resolves the key to the row's pointer, so raw
    /// (unstable) row pointers are never exposed to reducers — the seeding
    /// companion to [`crate::causal_impact_slice`].
    #[inline]
    pub fn causal_impact_slice(
        &self,
        col_val: impl Borrow<Col::ColType>,
        max_depth: u8,
    ) -> crate::causal_code::CausalQueryResult
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        let point = IterBuf::serialize(col_val.borrow()).unwrap();
        crate::causal_code::causal_impact_slice_by_unique_key(Col::index_id(), &point, max_depth)
    }

    /// Native CMT causal events whose subject is the row addressed by this unique
    /// column (the row's own events). Read `result.events` for ids to feed
    /// [`crate::causal_why`] / [`crate::causal_causes`] / [`crate::causal_effects`].
    #[inline]
    pub fn causal_events_for(&self, col_val: impl Borrow<Col::ColType>) -> crate::causal_code::CausalQueryResult
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        self.causal_impact_slice(col_val, 0)
    }

    /// Record a causal event for the row with this unique column value (FORK-SEED).
    /// Returns the new event id. See `causal_record_event_by_unique_key`.
    #[inline]
    pub fn causal_record_event(
        &self,
        col_val: impl Borrow<Col::ColType>,
        event_kind: u8,
        cause_event_id: Option<u64>,
    ) -> u64
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        let point = IterBuf::serialize(col_val.borrow()).unwrap();
        crate::causal_code::causal_record_event_by_unique_key(Col::index_id(), &point, event_kind, cause_event_id)
    }

    /// Record a CMT event with an explicit semantic relation from a source event.
    #[inline]
    pub fn causal_record_event_with_relation(
        &self,
        col_val: impl Borrow<Col::ColType>,
        event_kind: u8,
        source_event_id: Option<u64>,
        relation: crate::causal_code::CausalEdgeKind,
    ) -> u64
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        let point = IterBuf::serialize(col_val.borrow()).unwrap();
        crate::causal_code::causal_record_event_with_relation_by_unique_key(
            Col::index_id(),
            &point,
            event_kind,
            source_event_id,
            relation,
        )
    }

    /// Record an event whose semantic edge points from the new event to the
    /// supplied target event. Use this for directional relations such as
    /// `DerivedFrom`; the ordinary relation method points from the supplied
    /// source event to the new event.
    #[inline]
    pub fn causal_record_event_with_inverse_relation(
        &self,
        col_val: impl Borrow<Col::ColType>,
        event_kind: u8,
        target_event_id: Option<u64>,
        relation: crate::causal_code::CausalEdgeKind,
    ) -> u64
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        let point = IterBuf::serialize(col_val.borrow()).unwrap();
        crate::causal_code::causal_record_event_with_inverse_relation_by_unique_key(
            Col::index_id(),
            &point,
            event_kind,
            target_event_id,
            relation,
        )
    }

    /// Native graph neighbors of the row addressed by this unique column: rows
    /// reachable via `label` edges up to `depth`. The host resolves the key to the
    /// row's pointer — the trust/capability-axis traversal companion to
    /// [`UniqueColumn::graph_insert_edge`], with no raw row pointers exposed.
    #[inline]
    pub fn graph_neighbors(
        &self,
        col_val: impl Borrow<Col::ColType>,
        label: &str,
        depth: usize,
    ) -> impl Iterator<Item = Tbl::Row>
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        let point = IterBuf::serialize(col_val.borrow()).unwrap();
        graph_traverse_by_index_key::<Tbl>(Col::index_id(), &point, label, depth)
    }

    /// Rows holding a `label` edge **into** the row addressed by this unique
    /// column: the reverse of [`Self::graph_neighbors`] at depth 1, over committed
    /// edges and edges written earlier in this transaction. The host returns every
    /// visible source or an error, never a truncated set; past the host's
    /// traversal limits (4,096 sources) this panics. Use
    /// [`Self::try_graph_incoming`] to handle that case. Requires host ABI 10.16.
    pub fn graph_incoming(&self, col_val: impl Borrow<Col::ColType>, label: &str) -> ::std::vec::Vec<Tbl::Row>
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        self.try_graph_incoming(col_val, label)
            .unwrap_or_else(|e| panic!("unexpected error from `datastore_graph_incoming_by_index_key_bsatn`: {e}"))
    }

    /// Fallible [`Self::graph_incoming`]: errno 11 (`BUFFER_TOO_SMALL`, reused for
    /// resource exhaustion) when the sources exceed the host traversal limits.
    pub fn try_graph_incoming(
        &self,
        col_val: impl Borrow<Col::ColType>,
        label: &str,
    ) -> Result<::std::vec::Vec<Tbl::Row>, sys::Errno>
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        let point = IterBuf::serialize(col_val.borrow()).unwrap();
        let iter = sys::datastore_graph_incoming_by_index_key_bsatn(Col::index_id(), &point, label)?;
        Ok(TableIter::<Tbl::Row>::new(iter).collect())
    }

    /// Weighted [`Self::graph_neighbors`] (TR-17): edges whose cognition
    /// confidence is below `min_confidence` are skipped. Edges with NO
    /// recorded confidence count as full confidence (1.0), so unweighted
    /// graphs behave identically for thresholds ≤ 1.0. `min_confidence` is
    /// clamped to `0.0..=1.0`.
    pub fn graph_neighbors_weighted(
        &self,
        col_val: impl Borrow<Col::ColType>,
        label: &str,
        depth: usize,
        min_confidence: f32,
    ) -> impl Iterator<Item = Tbl::Row>
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        let point = IterBuf::serialize(col_val.borrow()).unwrap();
        let bps = (min_confidence.clamp(0.0, 1.0) * 10_000.0).round() as u32;
        graph_traverse_by_index_key_weighted::<Tbl>(Col::index_id(), &point, label, depth, bps)
    }

    /// Native CMT counterfactual preview keyed by this unique column: diff the
    /// `base` subject set against the `change` (candidate) subject set, persist a
    /// run, and return its `run_id`. Feed the id to [`crate::causal_replay_diff`]
    /// to read the divergence/blast-radius. Host resolves keys → row pointers; no
    /// raw pointers exposed. (Single-column form; cross-table subjects can use the
    /// `causal_begin_counterfactual` free fn directly.)
    #[inline]
    pub fn causal_begin_counterfactual(
        &self,
        base: impl IntoIterator<Item = impl Borrow<Col::ColType>>,
        change: impl IntoIterator<Item = impl Borrow<Col::ColType>>,
    ) -> u64
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        let idx = Col::index_id();
        let base_keys: Vec<Vec<u8>> = base
            .into_iter()
            .map(|k| IterBuf::serialize(k.borrow()).unwrap().to_vec())
            .collect();
        let change_keys: Vec<Vec<u8>> = change
            .into_iter()
            .map(|k| IterBuf::serialize(k.borrow()).unwrap().to_vec())
            .collect();
        let base_subj: Vec<(IndexId, &[u8])> = base_keys.iter().map(|k| (idx, k.as_slice())).collect();
        let change_subj: Vec<(IndexId, &[u8])> = change_keys.iter().map(|k| (idx, k.as_slice())).collect();
        crate::causal_code::causal_begin_counterfactual(&base_subj, &change_subj)
    }

    /// Deletes the row where the value in the unique column matches the supplied `col_val`,
    /// if any such row is present in the database state.
    ///
    /// Returns `true` if a row with the specified `col_val` was previously present and has been deleted,
    /// or `false` if no such row was present.
    #[inline]
    pub fn delete(&self, col_val: impl Borrow<Col::ColType>) -> bool {
        self._delete(col_val.borrow()).0
    }

    fn _delete(&self, col_val: &Col::ColType) -> (bool, IterBuf) {
        let index_id = Col::index_id();
        let point = IterBuf::serialize(col_val).unwrap();
        let n_del = sys::datastore_delete_by_index_scan_point_bsatn(index_id, &point).unwrap_or_else(|e| {
            panic!("unique: unexpected error from datastore_delete_by_index_scan_point_bsatn: {e}")
        });

        (n_del > 0, point)
    }

    /// Deletes the row where the value in the unique column matches that in the corresponding field of `new_row`, and
    /// then inserts the `new_row`.
    ///
    /// Returns the new row as actually inserted, with computed values substituted for any auto-inc placeholders.
    ///
    /// This method can only be called on primary key columns, not any unique column.
    /// This prevents confusion regarding what constitutes a row update vs. a delete+insert.
    /// To perform this operation for a non-primary unique column, call
    /// `.delete(key)` followed by `.insert(row)`.
    ///
    /// # Panics
    /// Panics if no row was previously present with the matching value in the unique column,
    /// or if either the delete or the insertion would violate a constraint.
    #[track_caller]
    pub fn update(&self, new_row: Tbl::Row) -> Tbl::Row
    where
        Col: PrimaryKey,
    {
        let buf = IterBuf::take();
        update::<Tbl>(Col::index_id(), new_row, buf)
    }

    /// Inserts `new_row` into the table, first checking for an existing
    /// row with a matching value in the unique column and deleting it if present.
    ///
    /// Be careful: in case of a constraint violation, this method will return Err,
    /// but the previous row will be deleted. If you propagate the error, SpacetimeDB will
    /// rollback the transaction and the old row will be restored. If you ignore the error,
    /// the old row will be lost.
    #[track_caller]
    #[doc(alias = "try_upsert")]
    #[cfg(feature = "unstable")]
    pub fn try_insert_or_update(&self, new_row: Tbl::Row) -> Result<Tbl::Row, TryInsertError<Tbl>> {
        let col_val = Col::get_field(&new_row);
        // If the row doesn't exist, delete will return false, which we ignore.
        let _ = self.delete(col_val);

        // Then, insert the new row.
        let buf = IterBuf::take();
        insert::<Tbl>(new_row, buf)
    }

    /// Inserts `new_row` into the table, first checking for an existing
    /// row with a matching value in the unique column and deleting it if present.
    ///
    /// # Panics
    /// Panics if either the delete or the insertion would violate a constraint.
    #[track_caller]
    #[doc(alias = "upsert")]
    #[cfg(feature = "unstable")]
    pub fn insert_or_update(&self, new_row: Tbl::Row) -> Tbl::Row {
        self.try_insert_or_update(new_row).unwrap_or_else(|e| panic!("{e}"))
    }
}

#[inline]
fn find<Tbl: Table, Col: Index + Column<Table = Tbl>>(col_val: &Col::ColType) -> Option<Tbl::Row> {
    // Find the row with a match.
    let index_id = Col::index_id();
    let point = IterBuf::serialize(col_val).unwrap();

    let iter = datastore_index_scan_point_bsatn(index_id, &point);
    let mut iter = TableIter::new_with_buf(iter, point);

    // We will always find either 0 or 1 rows here due to the unique constraint.
    let row = iter.next();
    assert!(
        iter.is_exhausted(),
        "`datastore_index_scan_point_bsatn` on unique field cannot return >1 rows"
    );
    row
}

/// See `sys::datastore_index_scan_point_bsatn`.
/// Panics when the aforementioned errors.
fn datastore_index_scan_point_bsatn(index_id: IndexId, point: &[u8]) -> sys::RowIter {
    sys::datastore_index_scan_point_bsatn(index_id, point)
        .unwrap_or_else(|e| panic!("unexpected error from `datastore_index_scan_point_bsatn`: {e}"))
}

#[inline]
fn vector_search<Tbl, Q>(index_id: IndexId, query: Q, params: SearchParams) -> impl Iterator<Item = Tbl::Row>
where
    Tbl: Table,
    Q: VectorSearchQuery,
{
    let k = u32::try_from(params.k).expect("vector search k exceeds u32::MAX");
    let ef = u32::try_from(params.ef_search).expect("vector search ef_search exceeds u32::MAX");
    let iter = query.with_vector_query(|query| {
        sys::datastore_vector_scan_bsatn(index_id, query, k, ef)
            .unwrap_or_else(|e| panic!("unexpected error from `datastore_vector_scan_bsatn`: {e}"))
    });
    TableIter::new(iter)
}

/// Shared implementation for generated writable and read-only table handles.
#[doc(hidden)]
pub fn vector_search_filtered<Tbl, Q, K>(
    vector_index: IndexId,
    query: Q,
    scalar_index: IndexId,
    key: &K,
    k: usize,
) -> Result<impl Iterator<Item = Tbl::Row> + use<Tbl, Q, K>, FilteredVectorSearchError>
where
    Tbl: Table,
    Q: VectorSearchQuery,
    K: Serialize + ?Sized,
{
    use spacetimedb_lib::vector_filter::{validate_query_frame, IndexedVectorFilter, MAX_K, MAX_KEY_BYTES};
    if k > MAX_K || bsatn::to_len(key).map_err(|error| FilteredVectorSearchError(error.to_string()))? > MAX_KEY_BYTES {
        return Err(FilteredVectorSearchError(
            "filtered vector k or key exceeds its limit".into(),
        ));
    }
    let key = bsatn::to_vec(key).map_err(|error| FilteredVectorSearchError(error.to_string()))?;
    let filter = IndexedVectorFilter {
        table_id: Tbl::table_id(),
        index_id: scalar_index,
        key: &key,
    }
    .encode()
    .map_err(|error| FilteredVectorSearchError(error.to_string()))?;
    let iter = query.with_vector_query(|query| {
        validate_query_frame(query, k).map_err(|error| FilteredVectorSearchError(error.to_string()))?;
        sys::datastore_vector_scan_filtered_bsatn(vector_index, query, &filter, k as u32, 0)
            .map_err(|error| FilteredVectorSearchError(error.to_string()))
    })?;
    Ok(TableIter::<Tbl::Row>::new(iter))
}

#[inline]
fn multi_vector_search<Q>(parent_table_id: TableId, query: Q, params: MultiVectorSearchParams) -> MultiVectorResultIter
where
    Q: VectorSearchQuery,
{
    let k_parents = u32::try_from(params.k_parents).expect("multi-vector k_parents exceeds u32::MAX");
    let k_members_per_parent =
        u32::try_from(params.k_members_per_parent).expect("multi-vector k_members_per_parent exceeds u32::MAX");
    let ef = u32::try_from(params.search.ef_search).expect("multi-vector ef_search exceeds u32::MAX");
    let (scoring, top_n) = match params.scoring {
        MultiVectorScoring::AnyMax => (0, 1),
        MultiVectorScoring::TopNSum { n } => (1, u32::try_from(n).expect("multi-vector top_n exceeds u32::MAX")),
        MultiVectorScoring::WeightedRoles => (2, 1),
    };
    let params_buf = encode_multi_vector_params(
        parent_table_id,
        &params,
        scoring,
        top_n,
        k_parents,
        k_members_per_parent,
        ef,
    );
    let iter = query.with_vector_query(|query| {
        sys::datastore_multi_vector_scan_bsatn(&params_buf, query)
            .unwrap_or_else(|e| panic!("unexpected error from `datastore_multi_vector_scan_bsatn`: {e}"))
    });
    MultiVectorResultIter {
        inner: TableIter::new(iter),
    }
}

fn encode_multi_vector_params(
    parent_table_id: TableId,
    params: &MultiVectorSearchParams,
    scoring: u32,
    top_n: u32,
    k_parents: u32,
    k_members_per_parent: u32,
    ef: u32,
) -> Vec<u8> {
    let (member_weight_col, has_member_weight_col) = match params.member_weight_col {
        Some(col) => (col, 1u8),
        None => (ColId(0), 0u8),
    };
    let mut out = Vec::with_capacity(40);
    out.extend_from_slice(&parent_table_id.0.to_le_bytes());
    out.extend_from_slice(&params.parent_id_col.0.to_le_bytes());
    out.extend_from_slice(&params.member_table_id.0.to_le_bytes());
    out.extend_from_slice(&params.member_index_id.0.to_le_bytes());
    out.extend_from_slice(&params.member_id_col.0.to_le_bytes());
    out.extend_from_slice(&params.member_parent_col.0.to_le_bytes());
    out.extend_from_slice(&params.member_role_col.0.to_le_bytes());
    out.extend_from_slice(&member_weight_col.0.to_le_bytes());
    out.push(has_member_weight_col);
    out.push(u8::try_from(scoring).expect("multi-vector scoring discriminant exceeds u8::MAX"));
    out.extend_from_slice(&top_n.to_le_bytes());
    out.extend_from_slice(&k_parents.to_le_bytes());
    out.extend_from_slice(&k_members_per_parent.to_le_bytes());
    out.extend_from_slice(&ef.to_le_bytes());
    out
}

#[inline]
fn graph_traverse<Tbl: Table>(start_ptr: u64, label: &str, depth: usize) -> impl Iterator<Item = Tbl::Row> {
    let depth = u32::try_from(depth).expect("graph traversal depth exceeds u32::MAX");
    let iter = sys::datastore_graph_traverse_bsatn(Tbl::table_id(), start_ptr, label, depth)
        .unwrap_or_else(|e| panic!("unexpected error from `datastore_graph_traverse_bsatn`: {e}"));
    TableIter::new(iter)
}

#[inline]
fn graph_traverse_by_index_key<Tbl: Table>(
    index_id: IndexId,
    key: &[u8],
    label: &str,
    depth: usize,
) -> impl Iterator<Item = Tbl::Row> + use<Tbl> {
    let depth = u32::try_from(depth).expect("graph traversal depth exceeds u32::MAX");
    let iter = sys::datastore_graph_traverse_by_index_key_bsatn(index_id, key, label, depth)
        .unwrap_or_else(|e| panic!("unexpected error from `datastore_graph_traverse_by_index_key_bsatn`: {e}"));
    TableIter::new(iter)
}

fn graph_traverse_by_index_key_weighted<Tbl: Table>(
    index_id: IndexId,
    key: &[u8],
    label: &str,
    depth: usize,
    min_weight_bps: u32,
) -> impl Iterator<Item = Tbl::Row> + use<Tbl> {
    let depth = u32::try_from(depth).expect("graph traversal depth exceeds u32::MAX");
    let iter = sys::datastore_graph_traverse_by_index_key_weighted_bsatn(index_id, key, label, depth, min_weight_bps)
        .unwrap_or_else(|e| {
            panic!("unexpected error from `datastore_graph_traverse_by_index_key_weighted_bsatn`: {e}")
        });
    TableIter::new(iter)
}

#[inline]
fn graph_traverse_paths<Tbl: Table>(start_ptr: u64, label: &str, depth: usize) -> GraphPathIter {
    let depth = u32::try_from(depth).expect("graph traversal depth exceeds u32::MAX");
    let iter = sys::datastore_graph_traverse_paths_bsatn(Tbl::table_id(), start_ptr, label, depth)
        .unwrap_or_else(|e| panic!("unexpected error from `datastore_graph_traverse_paths_bsatn`: {e}"));
    GraphPathIter {
        inner: TableIter::new(iter),
    }
}

#[inline]
fn graph_reasoning_query<Tbl: Table>(
    start_ptr: u64,
    kind: GraphReasoningQueryKind,
    label: &str,
    depth: usize,
) -> GraphPathIter {
    let depth = u32::try_from(depth).expect("graph reasoning query depth exceeds u32::MAX");
    let iter = sys::datastore_graph_reasoning_query_bsatn(Tbl::table_id(), start_ptr, kind.as_abi(), label, depth)
        .unwrap_or_else(|e| panic!("unexpected error from `datastore_graph_reasoning_query_bsatn`: {e}"));
    GraphPathIter {
        inner: TableIter::new(iter),
    }
}

#[inline]
fn graph_insert_edge_by_unique_keys<Tbl, Col>(
    source_key: &Col::ColType,
    target_key: &Col::ColType,
    label: &str,
    timestamp: u64,
) -> u64
where
    Tbl: Table,
    Col: Index + Column<Table = Tbl>,
    for<'a> &'a Col::ColType: FilterableValue,
{
    let source = IterBuf::serialize(source_key).unwrap();
    let target = IterBuf::serialize(target_key).unwrap();
    sys::datastore_graph_insert_edge_by_index_keys_bsatn(
        Tbl::table_id(),
        Col::index_id(),
        &source,
        Col::index_id(),
        &target,
        label,
        timestamp,
    )
    .unwrap_or_else(|e| panic!("unexpected error from `datastore_graph_insert_edge_by_index_keys_bsatn`: {e}"))
}

/// A read-only handle to a unique (single-column) index.
///
/// This is the read-only version of [`UniqueColumn`].
/// It mirrors [`UniqueColumn`] but only exposes read APIs.
/// It cannot insert or delete rows.
/// It is used by `{table}__ViewHandle` to keep view code read-only at compile time.
///
/// Note, the `Tbl` generic is the read-write table handle `{table}__TableHandle`.
/// This is because read-only indexes still need [`Table`] metadata.
/// The view handle itself deliberately does not implement `Table`.
pub struct UniqueColumnReadOnly<Tbl, ColType, Col> {
    _marker: PhantomData<(Tbl, ColType, Col)>,
}

impl<Tbl: Table, Col: Index + Column<Table = Tbl>> UniqueColumnReadOnly<Tbl, Col::ColType, Col> {
    #[doc(hidden)]
    pub const __NEW: Self = Self { _marker: PhantomData };

    #[inline]
    pub fn find(&self, col_val: impl Borrow<Col::ColType>) -> Option<Tbl::Row>
    where
        for<'a> &'a Col::ColType: FilterableValue,
    {
        find::<Tbl, Col>(col_val.borrow())
    }
}

/// Information about the `index_id` of an index
/// and the number of columns the index indexes.
pub trait Index {
    /// The number of columns the index indexes.
    ///
    /// Used to determine whether a scan for e.g., `(a, b)`,
    /// is actually a point scan or whether there's a suffix, e.g., `(c, d)`.
    const NUM_COLS_INDEXED: usize;

    /// Determine the `IndexId` of this index.
    ///
    /// For generated implementations,
    /// this results in a *memoized* syscall to determine the index,
    /// based on the hard coded name of the index.
    fn index_id() -> IndexId;
}

/// Marks an index as only having point query capabilities.
///
/// This applies to Hash indices but not BTree and Direct indices.
pub trait IndexIsPointed: Index {}

/// A handle to a Hash index on a table.
///
/// To get one of these from a `ReducerContext`, use:
/// ```text
/// ctx.db.{table}().{index}()
/// ```
/// for a table *table* and an index *index*.
///
/// Example:
///
/// ```no_run
/// # #[cfg(target_arch = "wasm32")] mod demo {
/// use spacetimedb::{table, DbContext, PointIndex, ReducerContext};
///
/// #[table(accessor = user,
///     index(accessor = dogs_and_name, hash(columns = [dogs, name])))]
/// struct User {
///     id: u32,
///     name: String,
///     /// Number of dogs owned by the user.
///     dogs: u64
/// }
///
/// fn demo(ctx: &ReducerContext) {
///     let by_dogs_and_name: PointIndex<_, (u64, String), _> = ctx.db.user().dogs_and_name();
/// }
/// # }
/// ```
///
/// For single-column indexes, use the name of the column:
///
/// ```no_run
/// # #[cfg(target_arch = "wasm32")] mod demo {
/// use spacetimedb::{table, DbContext, RangedIndex, ReducerContext};
///
/// #[table(accessor = user)]
/// struct User {
///     id: u32,
///     username: String,
///     #[index(btree)]
///     dogs: u64
/// }
///
/// fn demo(ctx: &ReducerContext) {
///     let by_dogs: RangedIndex<_, (u64,), _> = ctx.db().user().dogs();
/// }
/// # }
/// ```
///
pub struct PointIndex<Tbl: Table, IndexType, Idx: Index> {
    _marker: PhantomData<(Tbl, IndexType, Idx)>,
}

impl<Tbl: Table, IndexType, Idx: IndexIsPointed> PointIndex<Tbl, IndexType, Idx> {
    #[doc(hidden)]
    pub const __NEW: Self = Self { _marker: PhantomData };

    /// Returns an iterator over all rows in the database state
    /// where the indexed column(s) equal `point`.
    ///
    /// Unlike for ranged indices,
    /// this method only accepts a `point` and not any prefix or range.
    ///
    /// For example:
    ///
    /// ```no_run
    /// # #[cfg(target_arch = "wasm32")] mod demo {
    /// use spacetimedb::{table, ReducerContext, PointIndex};
    ///
    /// #[table(accessor = user,
    ///     index(accessor = dogs_and_name, hash(columns = [dogs, name])))]
    /// struct User {
    ///     id: u32,
    ///     name: String,
    ///     dogs: u64
    /// }
    ///
    /// fn demo(ctx: &ReducerContext) {
    ///     let by_dogs_and_name: PointIndex<_, (u64, String), _> = ctx.db.user().dogs_and_name();
    ///
    ///     // Find user with exactly 25 dogs and exactly the name "Joseph".
    ///     for user in by_dogs_and_name.filter((25u64, "Joseph")) {
    ///         /* ... */
    ///     }
    ///
    ///     // You can also pass arguments by reference if desired.
    ///     for user in by_dogs_and_name.filter((&25u64, &"Joseph".to_string())) {
    ///         /* ... */
    ///     }
    /// }
    /// # }
    /// ```
    pub fn filter<P, K>(&self, point: P) -> impl Iterator<Item = Tbl::Row> + use<P, K, Tbl, IndexType, Idx>
    where
        P: WithPointArg<K>,
    {
        filter_point::<Tbl, Idx, K>(point)
    }

    /// Deletes all rows in the database state
    /// where the indexed column(s) equal `point`.
    ///
    /// Unlike for ranged indices,
    /// this method only accepts a `point` and not any prefix or range.
    ///
    /// For example:
    ///
    /// ```no_run
    /// # #[cfg(target_arch = "wasm32")] mod demo {
    /// use spacetimedb::{table, ReducerContext, PointIndex};
    ///
    /// #[table(accessor = user,
    ///     index(accessor = dogs_and_name, hash(columns = [dogs, name])))]
    /// struct User {
    ///     id: u32,
    ///     name: String,
    ///     dogs: u64
    /// }
    ///
    /// fn demo(ctx: &ReducerContext) {
    ///     let by_dogs_and_name: PointIndex<_, (u64, String), _> = ctx.db.user().dogs_and_name();
    ///
    ///     // Delete users with exactly 25 dogs, and exactly the name "Joseph".
    ///     by_dogs_and_name.delete((25u64, "Joseph"));
    ///
    ///     // You can also pass arguments by reference if desired.
    ///     by_dogs_and_name.delete((&25u64, &"Joseph".to_string()));
    /// }
    /// # }
    /// ```
    ///
    /// May panic if deleting any one of the rows would violate a constraint,
    /// though at present no such constraints exist.
    pub fn delete<P, K>(&self, point: P) -> u64
    where
        P: WithPointArg<K>,
    {
        let index_id = Idx::index_id();
        point.with_point_arg(|point| {
            sys::datastore_delete_by_index_scan_point_bsatn(index_id, point)
                .unwrap_or_else(|e| panic!("unexpected error from `datastore_delete_by_index_scan_point_bsatn`: {e}"))
                .into()
        })
    }
}

/// Scans `Tbl` for `point` using the index `Idx`.
///
/// The type parameter `K` is either `()` or [`SingleBound`]
/// and is used to workaround the orphan rule.
fn filter_point<Tbl, Idx, K>(point: impl WithPointArg<K>) -> impl Iterator<Item = Tbl::Row>
where
    Tbl: Table,
    Idx: IndexIsPointed,
{
    let index_id = Idx::index_id();
    let iter = point.with_point_arg(|point| datastore_index_scan_point_bsatn(index_id, point));
    TableIter::new(iter)
}

/// A read-only handle to a Hash index.
///
/// This is the read-only version of [`PointIndex`].
/// It mirrors [`PointIndex`] but exposes only `.filter(..)`, not `.delete(..)`.
/// It is used by `{table}__ViewHandle` to keep view code read-only at compile time.
///
/// Note, the `Tbl` generic is the read-write table handle `{table}__TableHandle`.
/// This is because read-only indexes still need [`Table`] metadata.
/// The view handle itself deliberately does not implement `Table`.
pub struct PointIndexReadOnly<Tbl: Table, IndexType, Idx: Index> {
    _marker: PhantomData<(Tbl, IndexType, Idx)>,
}

impl<Tbl: Table, IndexType, Idx: IndexIsPointed> PointIndexReadOnly<Tbl, IndexType, Idx> {
    #[doc(hidden)]
    pub const __NEW: Self = Self { _marker: PhantomData };

    pub fn filter<P, K>(&self, point: P) -> impl Iterator<Item = Tbl::Row> + use<P, K, Tbl, IndexType, Idx>
    where
        P: WithPointArg<K>,
    {
        filter_point::<Tbl, Idx, K>(point)
    }
}

/// Trait used for running point index scans.
///
/// The type parameter `K` is either `()` or [`SingleBound`]
/// and is used to workaround the orphan rule.
pub trait WithPointArg<K = ()> {
    /// Runs `run` with the BSATN-serialized point to pass to the index scan.
    // TODO(perf, centril): once we have stable specialization,
    // just use `to_le_bytes` internally instead.
    #[doc(hidden)]
    fn with_point_arg<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R;
}

impl<Arg: FilterableValue> WithPointArg<SingleBound> for Arg {
    fn with_point_arg<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
        run(&IterBuf::serialize(self).unwrap())
    }
}

macro_rules! impl_with_point_arg {
    ($($arg:ident),+) => {
        impl<$($arg: FilterableValue),+> WithPointArg for ($($arg,)+) {
            fn with_point_arg<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
                // We can assume here that we have a point bound.
                let mut data = IterBuf::take();

                // Destructure the argument tuple into variables with the same names as their types.
                #[allow(non_snake_case)]
                let ($($arg,)+) = self;

                // For each part in the tuple queried, serialize it into the `data` buffer.
                Ok(())
                    $(.and_then(|()| data.serialize_into($arg)))+
                    .unwrap();

                run(&*data)
            }
        }
    };
}

impl_with_point_arg!(A);
impl_with_point_arg!(A, B);
impl_with_point_arg!(A, B, C);
impl_with_point_arg!(A, B, C, D);
impl_with_point_arg!(A, B, C, D, E);
impl_with_point_arg!(A, B, C, D, E, F);

/// Marks an index as having range query capabilities.
///
/// This applies to BTree and Direct indices but not Hash indices.
pub trait IndexIsRanged: Index {}

/// A handle to a B-Tree or Direct index on a table.
///
/// To get one of these from a `ReducerContext`, use:
/// ```text
/// ctx.db.{table}().{index}()
/// ```
/// for a table *table* and an index *index*.
///
/// Example:
///
/// ```no_run
/// # #[cfg(target_arch = "wasm32")] mod demo {
/// use spacetimedb::{table, RangedIndex, ReducerContext, DbContext};
///
/// #[table(accessor = user,
///     index(accessor = dogs_and_name, btree(columns = [dogs, name])))]
/// struct User {
///     id: u32,
///     name: String,
///     /// Number of dogs owned by the user.
///     dogs: u64
/// }
///
/// fn demo(ctx: &ReducerContext) {
///     let by_dogs_and_name: RangedIndex<_, (u64, String), _> = ctx.db.user().dogs_and_name();
/// }
/// # }
/// ```
///
/// For single-column indexes, use the name of the column:
///
/// ```no_run
/// # #[cfg(target_arch = "wasm32")] mod demo {
/// use spacetimedb::{table, RangedIndex, ReducerContext, DbContext};
///
/// #[table(accessor = user)]
/// struct User {
///     id: u32,
///     username: String,
///     #[index(btree)]
///     dogs: u64
/// }
///
/// fn demo(ctx: &ReducerContext) {
///     let by_dogs: RangedIndex<_, (u64,), _> = ctx.db().user().dogs();
/// }
/// # }
/// ```
///
pub struct RangedIndex<Tbl: Table, IndexType, Idx: IndexIsRanged> {
    _marker: PhantomData<(Tbl, IndexType, Idx)>,
}

impl<Tbl: Table, IndexType, Idx: IndexIsRanged> RangedIndex<Tbl, IndexType, Idx> {
    #[doc(hidden)]
    pub const __NEW: Self = Self { _marker: PhantomData };

    /// Native identity for APIs that combine this scalar index with a vector index.
    pub fn index_id(&self) -> IndexId {
        Idx::index_id()
    }

    /// Returns an iterator over all rows in the database state where the indexed column(s) match the bounds `b`.
    ///
    /// This method accepts a variable numbers of arguments using the [`IndexScanRangeBounds`] trait.
    /// This depends on the type of the B-Tree index. `b` may be:
    /// - A value for the first indexed column.
    /// - A range of values for the first indexed column.
    /// - A tuple of values for any prefix of the indexed columns, optionally terminated by a range for the next.
    ///
    /// For example:
    ///
    /// ```no_run
    /// # #[cfg(target_arch = "wasm32")] mod demo {
    /// use spacetimedb::{table, ReducerContext, RangedIndex};
    ///
    /// #[table(accessor = user,
    ///     index(accessor = dogs_and_name, btree(columns = [dogs, name])))]
    /// struct User {
    ///     id: u32,
    ///     name: String,
    ///     dogs: u64
    /// }
    ///
    /// fn demo(ctx: &ReducerContext) {
    ///     let by_dogs_and_name: RangedIndex<_, (u64, String), _> = ctx.db.user().dogs_and_name();
    ///
    ///     // Find user with exactly 25 dogs.
    ///     for user in by_dogs_and_name.filter(25u64) { // The `u64` is required, see below.
    ///         /* ... */
    ///     }
    ///
    ///     // Find user with at least 25 dogs.
    ///     for user in by_dogs_and_name.filter(25u64..) {
    ///         /* ... */
    ///     }
    ///
    ///     // Find user with exactly 25 dogs, and a name beginning with "J".
    ///     for user in by_dogs_and_name.filter((25u64, "J".."K")) {
    ///         /* ... */
    ///     }
    ///
    ///     // Find user with exactly 25 dogs, and exactly the name "Joseph".
    ///     for user in by_dogs_and_name.filter((25u64, "Joseph")) {
    ///         /* ... */
    ///     }
    ///
    ///     // You can also pass arguments by reference if desired.
    ///     for user in by_dogs_and_name.filter((&25u64, &"Joseph".to_string())) {
    ///         /* ... */
    ///     }
    /// }
    /// # }
    /// ```
    ///
    /// **NOTE:** An unfortunate interaction between Rust's trait solver and integer literal defaulting rules means that you must specify the types of integer literals passed to `filter` and `find` methods via the suffix syntax, like `21u32`.
    ///
    /// If you don't, you'll see a compiler error like:
    /// > ```text
    /// > error[E0271]: type mismatch resolving `<i32 as FilterableValue>::Column == u32`
    /// >    --> modules/rust-wasm-test/src/lib.rs:356:48
    /// >     |
    /// > 356 |     for person in ctx.db.person().age().filter(21) {
    /// >     |                                         ------ ^^ expected `u32`, found `i32`
    /// >     |                                         |
    /// >     |                                         required by a bound introduced by this call
    /// >     |
    /// >     = note: required for `i32` to implement `IndexScanRangeBounds<(u32,), SingleBound>`
    /// > note: required by a bound in `RangedIndex::<Tbl, IndexType, Idx>::filter`
    /// >     |
    /// > 410 |     pub fn filter<B, K>(&self, b: B) -> impl Iterator<Item = Tbl::Row>
    /// >     |            ------ required by a bound in this associated function
    /// > 411 |     where
    /// > 412 |         B: IndexScanRangeBounds<IndexType, K>,
    /// >     |            ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ required by this bound in `RangedIndex::<Tbl, IndexType, Idx>::filter`
    /// > ```
    /// <!-- TODO: check if that error is up to date! -->
    pub fn filter<B, K>(&self, b: B) -> impl Iterator<Item = Tbl::Row> + use<B, K, Tbl, IndexType, Idx>
    where
        B: IndexScanRangeBounds<IndexType, K>,
    {
        filter::<Tbl, Idx, IndexType, B, K>(b)
    }

    /// Deletes all rows in the database state where the indexed column(s) match the bounds `b`.
    ///
    /// This method accepts a variable numbers of arguments using the [`IndexScanRangeBounds`] trait.
    /// This depends on the type of the B-Tree index. `b` may be:
    /// - A value for the first indexed column.
    /// - A range of values for the first indexed column.
    /// - A tuple of values for any prefix of the indexed columns, optionally terminated by a range for the next.
    ///
    /// For example:
    ///
    /// ```no_run
    /// # #[cfg(target_arch = "wasm32")] mod demo {
    /// use spacetimedb::{table, ReducerContext, RangedIndex};
    ///
    /// #[table(accessor = user,
    ///     index(accessor = dogs_and_name, btree(columns = [dogs, name])))]
    /// struct User {
    ///     id: u32,
    ///     name: String,
    ///     dogs: u64
    /// }
    ///
    /// fn demo(ctx: &ReducerContext) {
    ///     let by_dogs_and_name: RangedIndex<_, (u64, String), _> = ctx.db.user().dogs_and_name();
    ///
    ///     // Delete users with exactly 25 dogs.
    ///     by_dogs_and_name.delete(25u64); // The `u64` is required, see below.
    ///
    ///     // Delete users with at least 25 dogs.
    ///     by_dogs_and_name.delete(25u64..);
    ///
    ///     // Delete users with exactly 25 dogs, and a name beginning with "J".
    ///     by_dogs_and_name.delete((25u64, "J".."K"));
    ///
    ///     // Delete users with exactly 25 dogs, and exactly the name "Joseph".
    ///     by_dogs_and_name.delete((25u64, "Joseph"));
    ///
    ///     // You can also pass arguments by reference if desired.
    ///     by_dogs_and_name.delete((&25u64, &"Joseph".to_string()));
    /// }
    /// # }
    /// ```
    ///
    /// **NOTE:** An unfortunate interaction between Rust's trait solver and integer literal defaulting rules means that you must specify the types of integer literals passed to `filter` and `find` methods via the suffix syntax, like `21u32`.
    ///
    /// If you don't, you'll see a compiler error like:
    /// > ```text
    /// > error[E0271]: type mismatch resolving `<i32 as FilterableValue>::Column == u32`
    /// >    --> modules/rust-wasm-test/src/lib.rs:356:48
    /// >     |
    /// > 356 |     for person in ctx.db.person().age().filter(21) {
    /// >     |                                         ------ ^^ expected `u32`, found `i32`
    /// >     |                                         |
    /// >     |                                         required by a bound introduced by this call
    /// >     |
    /// >     = note: required for `i32` to implement `IndexScanRangeBounds<(u32,), SingleBound>`
    /// > note: required by a bound in `RangedIndex::<Tbl, IndexType, Idx>::filter`
    /// >     |
    /// > 410 |     pub fn filter<B, K>(&self, b: B) -> impl Iterator<Item = Tbl::Row>
    /// >     |            ------ required by a bound in this associated function
    /// > 411 |     where
    /// > 412 |         B: IndexScanRangeBounds<IndexType, K>,
    /// >     |            ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ required by this bound in `RangedIndex::<Tbl, IndexType, Idx>::filter`
    /// > ```
    ///
    /// May panic if deleting any one of the rows would violate a constraint,
    /// though at present no such constraints exist.
    pub fn delete<B, K>(&self, b: B) -> u64
    where
        B: IndexScanRangeBounds<IndexType, K>,
    {
        let index_id = Idx::index_id();
        if const { is_point_scan::<Idx, B, _, _>() } {
            b.with_point_arg(|point| {
                sys::datastore_delete_by_index_scan_point_bsatn(index_id, point)
                    .unwrap_or_else(|e| {
                        panic!("unexpected error from `datastore_delete_by_index_scan_point_bsatn`: {e}")
                    })
                    .into()
            })
        } else {
            let args = b.get_range_args();
            let (prefix, prefix_elems, rstart, rend) = args.args_for_syscall();
            sys::datastore_delete_by_index_scan_range_bsatn(index_id, prefix, prefix_elems, rstart, rend)
                .unwrap_or_else(|e| panic!("unexpected error from `datastore_delete_by_index_scan_range_bsatn`: {e}"))
                .into()
        }
    }
}

/// Performs a ranged scan using the range arguments `B` in `Tbl` using `Idx`.
///
/// The type parameter `K` is either `()` or [`SingleBound`]
/// and is used to workaround the orphan rule.
fn filter<Tbl, Idx, IndexType, B, K>(b: B) -> impl Iterator<Item = Tbl::Row>
where
    Tbl: Table,
    Idx: Index,
    B: IndexScanRangeBounds<IndexType, K>,
{
    let index_id = Idx::index_id();

    let iter = if const { is_point_scan::<Idx, B, _, _>() } {
        b.with_point_arg(|point| datastore_index_scan_point_bsatn(index_id, point))
    } else {
        let args = b.get_range_args();
        let (prefix, prefix_elems, rstart, rend) = args.args_for_syscall();
        sys::datastore_index_scan_range_bsatn(index_id, prefix, prefix_elems, rstart, rend)
            .unwrap_or_else(|e| panic!("unexpected error from `datastore_index_scan_range_bsatn`: {e}"))
    };

    TableIter::new(iter)
}

/// A read-only handle to a B-tree or Direct index.
///
/// This is the read-only version of [`RangedIndex`].
/// It mirrors [`RangedIndex`] but exposes only `.filter(..)`, not `.delete(..)`.
/// It is used by `{table}__ViewHandle` to keep view code read-only at compile time.
///
/// Note, the `Tbl` generic is the read-write table handle `{table}__TableHandle`.
/// This is because read-only indexes still need [`Table`] metadata.
/// The view handle itself deliberately does not implement `Table`.
pub struct RangedIndexReadOnly<Tbl: Table, IndexType, Idx: Index> {
    _marker: PhantomData<(Tbl, IndexType, Idx)>,
}

impl<Tbl: Table, IndexType, Idx: Index> RangedIndexReadOnly<Tbl, IndexType, Idx> {
    #[doc(hidden)]
    pub const __NEW: Self = Self { _marker: PhantomData };

    /// Native identity for read APIs combining scalar and vector indexes.
    pub fn index_id(&self) -> IndexId {
        Idx::index_id()
    }

    pub fn filter<B, K>(&self, b: B) -> impl Iterator<Item = Tbl::Row> + use<B, K, Tbl, IndexType, Idx>
    where
        B: IndexScanRangeBounds<IndexType, K>,
    {
        filter::<Tbl, Idx, IndexType, B, K>(b)
    }
}

/// Returns whether `B` is a point scan on `I`.
///
/// The type parameter `K` is either `()` or [`SingleBound`]
/// and is used to workaround the orphan rule.
const fn is_point_scan<I: Index, B: IndexScanRangeBounds<T, K>, T, K>() -> bool {
    B::POINT && B::COLS_PROVIDED == I::NUM_COLS_INDEXED
}

/// Trait used for overloading methods on [`RangedIndex`].
/// See [`RangedIndex`] for more information.
///
/// The type parameter `K` is either `()` or [`SingleBound`]
/// and is used to workaround the orphan rule.
pub trait IndexScanRangeBounds<T, K = ()> {
    /// True if no range occurs in this range bounds.
    #[doc(hidden)]
    const POINT: bool;

    /// The number of columns mentioned in this range bounds.
    /// For `(42, 12..24)` it's `2`.
    #[doc(hidden)]
    const COLS_PROVIDED: usize;

    // TODO(perf, centril): once we have stable specialization,
    // just use `to_le_bytes` internally instead.
    #[doc(hidden)]
    fn with_point_arg<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R;

    #[doc(hidden)]
    fn get_range_args(&self) -> IndexScanRangeArgs;
}

#[doc(hidden)]
/// Arguments to one of the ranged-index-scan-related host-/sys-calls.
///
/// All pointers passed into the syscall are packed into a single buffer, `data`,
/// with slices taken at the appropriate offsets, to save allocatons in WASM.
pub struct IndexScanRangeArgs {
    data: IterBuf,
    prefix_elems: usize,
    rstart_idx: usize,
    // None if rstart and rend are the same
    rend_idx: Option<usize>,
}

impl IndexScanRangeArgs {
    /// Get slices into `self.data` for the prefix, range start and range end.
    pub(crate) fn args_for_syscall(&self) -> (&[u8], ColId, &[u8], &[u8]) {
        let prefix = &self.data[..self.rstart_idx];
        let (rstart, rend) = if let Some(rend_idx) = self.rend_idx {
            (&self.data[self.rstart_idx..rend_idx], &self.data[rend_idx..])
        } else {
            let elem = &self.data[self.rstart_idx..];
            (elem, elem)
        };
        (prefix, ColId::from(self.prefix_elems), rstart, rend)
    }
}

// Implement `IndexScanRangeBounds` for all the different index column types
// and filter argument types we support.
macro_rules! impl_index_scan_range_bounds {
    // In the first pattern, we accept two Prolog-style lists of type variables,
    // the first of which we use for the column types in the index,
    // and the second for the arguments supplied to the filter function.
    // We do our "outer recursion" to visit the sublists of these two lists,
    // at each step implementing the trait for indexes of that many columns.
    //
    // There's also an "inner recursion" later on, which, given a fixed number of columns,
    // implements the trait with the arguments being all the prefixes of that list.
    (($ColTerminator:ident $(, $ColPrefix:ident)*), ($ArgTerminator:ident $(, $ArgPrefix:ident)*)) => {
        // Implement the trait for all arguments N-column indexes.
        // The "inner recursion" described above happens in here.
        impl_index_scan_range_bounds!(@inner_recursion (), ($ColTerminator $(, $ColPrefix)*), ($ArgTerminator $(, $ArgPrefix)*));

        // Recurse on the suffix of the two lists, to implement the trait for all arguments to (N - 1)-column indexes.
        impl_index_scan_range_bounds!(($($ColPrefix),*), ($($ArgPrefix),*));
    };
    // Base case for the previous "outer recursion."
    ((), ()) => {};

    // The recursive case for the inner loop.
    //
    // When we start this recursion, `$ColUnused` will be empty,
    // so we'll implement N-element queries on N-column indexes.
    // The next call will move one type name from `($ColTerminator, $ColPrefix)` into `$ColUnused`,
    // so we'll implement (N - 1)-element queries on N-column indexes.
    // And so on.
    (@inner_recursion ($($ColUnused:ident),*), ($ColTerminator:ident $(, $ColPrefix:ident)+), ($ArgTerminator:ident $(, $ArgPrefix:ident)+)) => {
        // Emit the actual `impl IndexScanRangeBounds` form for M-element queries on N-column indexes.
        impl_index_scan_range_bounds!(@emit_impl ($($ColUnused),*), ($ColTerminator $(,$ColPrefix)*), ($ArgTerminator $(, $ArgPrefix)*));
        // Recurse, to implement for (M - 1)-element queries on N-column indexes.
        impl_index_scan_range_bounds!(@inner_recursion ($($ColUnused,)* $ColTerminator), ($($ColPrefix),*), ($($ArgPrefix),*));
    };
    // Base case for the inner recursive loop, when there is only one column remaining.
    // Implement the trait for both single-element tuples of arguments,
    // and for an argument passed outside of a tuple.
    //
    // As in the following `@emit_impl` case:
    // - `$ColUnused` are the types of the ignored suffix of the indexed columns.
    // - `$ColTerminator` is the type of the queried indexed column,
    //   which may have a range supplied as its argument.
    // - `$ArgTerminator` is the type of the argument provided for the queried column.
    //   More precisely it is the "inner" type, like `i32` or `&str`,
    //   which may be wrapped in a range like `std::ops::Range<$ArgTerminator>`.
    // - `Term` (not a meta-variable) is the type of the range wrapped around the `$ArgTerminator`.
    (@inner_recursion ($($ColUnused:ident),*), ($ColTerminator:ident), ($ArgTerminator:ident)) => {
        // Implementation for one-element tuples: defer to the implementation for bare values.
        impl<
            $($ColUnused,)*
            $ColTerminator,
            Term: IndexScanRangeBoundsTerminator<Arg = $ArgTerminator>,
            $ArgTerminator: FilterableValue<Column = $ColTerminator>,
        > IndexScanRangeBounds<($ColTerminator, $($ColUnused,)*)> for (Term,) {
            const POINT: bool = Term::POINT;
            const COLS_PROVIDED: usize = 1;

            fn with_point_arg<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
                IndexScanRangeBounds::<($ColTerminator, $($ColUnused,)*), SingleBound>::with_point_arg(&self.0, run)
            }

            fn get_range_args(&self) -> IndexScanRangeArgs {
                IndexScanRangeBounds::<($ColTerminator, $($ColUnused,)*), SingleBound>::get_range_args(&self.0)
            }
        }
        // Implementation for bare values: serialize the value as the terminating bounds.
        impl<
            $($ColUnused,)*
            $ColTerminator,
            Term: IndexScanRangeBoundsTerminator<Arg = $ArgTerminator>,
            $ArgTerminator: FilterableValue<Column = $ColTerminator>,
        > IndexScanRangeBounds<($ColTerminator, $($ColUnused,)*), SingleBound> for Term {
            const POINT: bool = Term::POINT;
            const COLS_PROVIDED: usize = 1;

            fn with_point_arg<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
                // We can assume here that we have a point bound.
                run(&IterBuf::serialize(self.point()).unwrap())
            }

            fn get_range_args(&self) -> IndexScanRangeArgs {
                let mut data = IterBuf::take();
                let rend_idx = self.bounds().serialize_into(&mut data);
                IndexScanRangeArgs { data, prefix_elems: 0, rstart_idx: 0, rend_idx }
            }
        }
    };

    // - `$ColUnused` are the types of the ignored suffix of the indexed columns.
    // - `$ColTerminator` is the type of the last queried indexed column,
    //   which may have a range supplied as its argument.
    // - `$ColPrefix` are the types of the queried prefix of the indexed columns,
    //   which must have single values supplied as their arguments.
    // - `$ArgTerminator` is the type of the argument provided for the last queried column.
    //   More precisely it is the "inner" type, like `i32` or `&str`,
    //   which may be wrapped in a range like `std::ops::Range<$ArgTerminator>`.
    // - `Term` (not a meta-variable) is the type of the range wrapped around the `$ArgTerminator`.
    // - `$ArgPrefix` are the types of the arguments provided for the queried prefix columns.
    (@emit_impl ($($ColUnused:ident),*), ($ColTerminator:ident $(, $ColPrefix:ident)+), ($ArgTerminator:ident $(, $ArgPrefix:ident)+)) => {
        impl<
            $($ColUnused,)*
            $ColTerminator,
            $($ColPrefix,)*
            Term: IndexScanRangeBoundsTerminator<Arg = $ArgTerminator>,
            $ArgTerminator: FilterableValue<Column = $ColTerminator>,
            $($ArgPrefix: FilterableValue<Column = $ColPrefix>,)+
        > IndexScanRangeBounds<
            ($($ColPrefix,)+
             $ColTerminator,
             $($ColUnused,)*)
          > for ($($ArgPrefix,)+ Term,) {
            const POINT: bool = Term::POINT;
            const COLS_PROVIDED: usize = 1 + impl_index_scan_range_bounds!(@count $($ColPrefix)+);

            fn with_point_arg<R>(&self, run: impl FnOnce(&[u8]) -> R) -> R {
                // We can assume here that we have a point bound.
                let mut data = IterBuf::take();

                // Destructure the argument tuple into variables with the same names as their types.
                #[allow(non_snake_case)]
                let ($($ArgPrefix,)+ term,) = self;

                // For each part in the tuple queried, serialize it into the `data` buffer.
                Ok(())
                    $(.and_then(|()| data.serialize_into($ArgPrefix)))+
                    .and_then(|()| data.serialize_into(term.point()))
                    .unwrap();

                run(&*data)
            }

            fn get_range_args(&self) -> IndexScanRangeArgs {
                let mut data = IterBuf::take();

                // Get the number of prefix elements.
                let prefix_elems = impl_index_scan_range_bounds!(@count $($ColPrefix)+);

                // Destructure the argument tuple into variables with the same names as their types.
                #[allow(non_snake_case)]
                let ($($ArgPrefix,)+ term,) = self;

                // For each prefix queried, serialize it into the `data` buffer.
                Ok(())
                    $(.and_then(|()| data.serialize_into($ArgPrefix)))+
                    .unwrap();

                // Remember the separator between the prefix and the terminator,
                // so that we can slice them separately and pass them to the appropriate filter host call.
                let rstart_idx = data.len();

                // Serialize the terminating range,
                // and get the info required to separately slice the lower and upper bounds of that range
                // since the host call takes those as separate slices.
                let rend_idx = term.bounds().serialize_into(&mut data);
                IndexScanRangeArgs { data, prefix_elems, rstart_idx, rend_idx }
            }
        }
    };

    // Counts the number of elements in the tuple.
    (@count $($T:ident)*) => {
        0 $(+ impl_index_scan_range_bounds!(@drop $T 1))*
    };
    (@drop $a:tt $b:tt) => { $b };
}

pub struct SingleBound;

impl_index_scan_range_bounds!(
    (ColA, ColB, ColC, ColD, ColE, ColF),
    (ArgA, ArgB, ArgC, ArgD, ArgE, ArgF)
);

// Single-column indexes
// impl<T> IndexScanRangeBounds<(T,)> for Range<T> {}
// impl<T> IndexScanRangeBounds<(T,)> for T {}

// // Two-column indexes
// impl<T, U> IndexScanRangeBounds<(T, U)> for Range<T> {}
// impl<T, U> IndexScanRangeBounds<(T, U)> for T {}
// impl<T, U> IndexScanRangeBounds<(T, U)> for (T, Range<U>) {}
// impl<T, U> IndexScanRangeBounds<(T, U)> for (T, U) {}

// // Three-column indexes
// impl<T, U, V> IndexScanRangeBounds<(T, U, V)> for Range<T> {}
// impl<T, U, V> IndexScanRangeBounds<(T, U, V)> for T {}
// impl<T, U, V> IndexScanRangeBounds<(T, U, V)> for (T, Range<U>) {}
// impl<T, U, V> IndexScanRangeBounds<(T, U, V)> for (T, U) {}
// impl<T, U, V> IndexScanRangeBounds<(T, U, V)> for (T, U, Range<V>) {}
// impl<T, U, V> IndexScanRangeBounds<(T, U, V)> for (T, U, V) {}

/// A trait for types that can have a sequence based on them.
/// This is used for auto-inc columns to determine if an insertion of a row
/// will require the column to be updated in the row.
pub trait SequenceTrigger: Sized {
    /// Is this value one that will trigger a sequence, if any,
    /// when used as a column value.
    /// For numeric types, this is `0`.
    fn is_sequence_trigger(&self) -> bool;
    /// Should invoke `BufReader::get_{Self}`, for example `BufReader::get_u32`.
    fn decode(reader: &mut &[u8]) -> Result<Self, DecodeError>;
    /// Read a generated column from the slice, if this row was a sequence trigger.
    #[inline(always)]
    fn maybe_decode_into(&mut self, gen_cols: &mut &[u8]) {
        if self.is_sequence_trigger() {
            *self = Self::decode(gen_cols).unwrap_or_else(|_| sequence_decode_error())
        }
    }
}

#[cold]
#[inline(never)]
fn sequence_decode_error() -> ! {
    unreachable!("a row was a sequence trigger but there was no generated column for it.")
}

macro_rules! impl_seq_trigger {
    ($($get:ident($t:ty),)*) => {
        $(
            impl SequenceTrigger for $t {
                #[inline(always)]
                fn is_sequence_trigger(&self) -> bool { *self == 0 }
                #[inline(always)]
                fn decode(reader: &mut &[u8]) -> Result<Self, DecodeError> {
                    reader.$get()
                }
            }
        )*
    };
}

impl_seq_trigger!(
    get_u8(u8),
    get_i8(i8),
    get_u16(u16),
    get_i16(i16),
    get_u32(u32),
    get_i32(i32),
    get_u64(u64),
    get_i64(i64),
    get_u128(u128),
    get_i128(i128),
);

impl SequenceTrigger for crate::sats::i256 {
    #[inline(always)]
    fn is_sequence_trigger(&self) -> bool {
        *self == Self::ZERO
    }
    #[inline(always)]
    fn decode(reader: &mut &[u8]) -> Result<Self, DecodeError> {
        reader.get_i256()
    }
}

impl SequenceTrigger for crate::sats::u256 {
    #[inline(always)]
    fn is_sequence_trigger(&self) -> bool {
        *self == Self::ZERO
    }
    #[inline(always)]
    fn decode(reader: &mut &[u8]) -> Result<Self, DecodeError> {
        reader.get_u256()
    }
}

/// Insert a row of type `T` into the table identified by `table_id`.
#[track_caller]
fn insert<T: Table>(mut row: T::Row, mut buf: IterBuf) -> Result<T::Row, TryInsertError<T>> {
    let table_id = T::table_id();
    // Encode the row as bsatn into the buffer `buf`.
    buf.clear();
    buf.serialize_into(&row).unwrap();

    // Insert row into table.
    // When table has an auto-incrementing column, we must re-decode the changed `buf`.
    let res = sys::datastore_insert_bsatn(table_id, &mut buf).map(|gen_cols| {
        // Let the caller handle any generated columns written back by `sys::datastore_insert_bsatn` to `buf`.
        T::integrate_generated_columns(&mut row, gen_cols);
        row
    });
    res.map_err(|e| {
        let err = match e {
            sys::Errno::UNIQUE_ALREADY_EXISTS => {
                T::UniqueConstraintViolation::get().map(TryInsertError::UniqueConstraintViolation)
            }
            sys::Errno::AUTO_INC_OVERFLOW => T::AutoIncOverflow::get().map(TryInsertError::AutoIncOverflow),
            _ => None,
        };
        err.unwrap_or_else(|| panic!("unexpected insertion error: {e}"))
    })
}

/// Update a row of type `T` to `row` using the index identified by `index_id`.
#[track_caller]
fn update<T: Table>(index_id: IndexId, mut row: T::Row, mut buf: IterBuf) -> T::Row {
    let table_id = T::table_id();
    // Encode the row as bsatn into the buffer `buf`.
    buf.clear();
    buf.serialize_into(&row).unwrap();

    // Insert row into table.
    // When table has an auto-incrementing column, we must re-decode the changed `buf`.
    let res = sys::datastore_update_bsatn(table_id, index_id, &mut buf).map(|gen_cols| {
        // Let the caller handle any generated columns written back by `sys::datastore_update_bsatn` to `buf`.
        T::integrate_generated_columns(&mut row, gen_cols);
        row
    });

    // TODO(centril): introduce a `TryUpdateError`.
    res.unwrap_or_else(|e| panic!("unexpected update error: {e}"))
}

/// Iterator over native multi-vector parent results.
pub struct MultiVectorResultIter {
    inner: TableIter<MultiVectorResultWire>,
}

impl Iterator for MultiVectorResultIter {
    type Item = MultiVectorResult;

    fn next(&mut self) -> Option<Self::Item> {
        self.inner.next().map(MultiVectorResult::from)
    }
}

#[derive(spacetimedb_bindings_macro::Deserialize)]
struct MultiVectorResultWire {
    parent_ptr: u64,
    parent_id: u64,
    score: f32,
    matched_members: Vec<MatchedVectorMemberWire>,
}

impl From<MultiVectorResultWire> for MultiVectorResult {
    fn from(value: MultiVectorResultWire) -> Self {
        Self {
            parent_ptr: value.parent_ptr,
            parent_id: value.parent_id,
            score: value.score,
            matched_members: value
                .matched_members
                .into_iter()
                .map(MatchedVectorMember::from)
                .collect(),
        }
    }
}

#[derive(spacetimedb_bindings_macro::Deserialize)]
struct MatchedVectorMemberWire {
    member_ptr: u64,
    member_id: u64,
    role: String,
    distance: f32,
    score: f32,
    weight: f32,
}

impl From<MatchedVectorMemberWire> for MatchedVectorMember {
    fn from(value: MatchedVectorMemberWire) -> Self {
        Self {
            member_ptr: value.member_ptr,
            member_id: value.member_id,
            role: value.role,
            distance: value.distance,
            score: value.score,
            weight: value.weight,
        }
    }
}

/// Iterator over native graph path traversal results.
pub struct GraphPathIter {
    inner: TableIter<GraphPathWire>,
}

impl Iterator for GraphPathIter {
    type Item = GraphPath;

    fn next(&mut self) -> Option<Self::Item> {
        self.inner.next().map(GraphPath::from)
    }
}

#[derive(spacetimedb_bindings_macro::Deserialize)]
struct GraphPathWire {
    start: u64,
    reached: u64,
    depth: u64,
    cost: u64,
    score: f32,
    nodes: Vec<u64>,
    steps: Vec<GraphPathStepWire>,
    cause_refs: Vec<u64>,
    evidence_refs: Vec<u64>,
    provenance_refs: Vec<u64>,
    gate_refs: Vec<u64>,
    logic_refs: Vec<u64>,
    action_refs: Vec<u64>,
    evaluation_run_refs: Vec<u64>,
}

impl From<GraphPathWire> for GraphPath {
    fn from(value: GraphPathWire) -> Self {
        Self {
            start: value.start,
            reached: value.reached,
            depth: value.depth,
            cost: value.cost,
            score: value.score,
            nodes: value.nodes,
            steps: value.steps.into_iter().map(GraphPathStep::from).collect(),
            cause_refs: value.cause_refs,
            evidence_refs: value.evidence_refs,
            provenance_refs: value.provenance_refs,
            gate_refs: value.gate_refs,
            logic_refs: value.logic_refs,
            action_refs: value.action_refs,
            evaluation_run_refs: value.evaluation_run_refs,
        }
    }
}

#[derive(spacetimedb_bindings_macro::Deserialize)]
struct GraphPathStepWire {
    source: u64,
    target: u64,
    label: String,
    depth: u64,
    timestamp: u64,
    cost: u64,
    connector_type_id: Option<u64>,
    source_port: Option<String>,
    target_port: Option<String>,
    status: u8,
    confidence: Option<f32>,
    strength: Option<f32>,
    cause_ref: Option<u64>,
    evidence_ref: Option<u64>,
    provenance_ref: Option<u64>,
    gate_ref: Option<u64>,
    logic_ref: Option<u64>,
    action_ref: Option<u64>,
    evaluation_run_ref: Option<u64>,
    valid_from: Option<u64>,
    valid_to: Option<u64>,
    tx_from: Option<u64>,
    tx_to: Option<u64>,
    superseded_at_tx: Option<u64>,
}

impl From<GraphPathStepWire> for GraphPathStep {
    fn from(value: GraphPathStepWire) -> Self {
        Self {
            source: value.source,
            target: value.target,
            label: value.label,
            depth: value.depth,
            timestamp: value.timestamp,
            cost: value.cost,
            connector_type_id: value.connector_type_id,
            source_port: value.source_port,
            target_port: value.target_port,
            status: GraphEdgeStatus::from(value.status),
            confidence: value.confidence,
            strength: value.strength,
            cause_ref: value.cause_ref,
            evidence_ref: value.evidence_ref,
            provenance_ref: value.provenance_ref,
            gate_ref: value.gate_ref,
            logic_ref: value.logic_ref,
            action_ref: value.action_ref,
            evaluation_run_ref: value.evaluation_run_ref,
            valid_from: value.valid_from,
            valid_to: value.valid_to,
            tx_from: value.tx_from,
            tx_to: value.tx_to,
            superseded_at_tx: value.superseded_at_tx,
        }
    }
}

/// A table iterator which yields values of the `TableType` corresponding to the table.
pub(crate) struct TableIter<T: DeserializeOwned> {
    /// The underlying source of our `Buffer`s.
    inner: sys::RowIter,

    /// The current position in the buffer, from which `deserializer` can read.
    reader: Cursor<IterBuf>,

    _marker: PhantomData<T>,
}

impl<T: DeserializeOwned> TableIter<T> {
    #[inline]
    pub(crate) fn new(iter: sys::RowIter) -> Self {
        TableIter::new_with_buf(iter, IterBuf::take())
    }

    #[inline]
    fn new_with_buf(iter: sys::RowIter, mut buf: IterBuf) -> Self {
        buf.clear();
        TableIter {
            inner: iter,
            reader: Cursor::new(buf),
            _marker: PhantomData,
        }
    }

    fn is_exhausted(&self) -> bool {
        (&self.reader).remaining() == 0 && self.inner.is_exhausted()
    }
}

impl<T: DeserializeOwned> Iterator for TableIter<T> {
    type Item = T;

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            // If we currently have some bytes in the buffer to still decode, do that.
            if (&self.reader).remaining() > 0 {
                let row = bsatn::from_reader(&mut &self.reader).expect("Failed to decode row!");
                return Some(row);
            }

            // Don't fetch the next chunk if there is none.
            if self.inner.is_exhausted() {
                return None;
            }

            // Otherwise, try to fetch the next chunk while reusing the buffer.
            self.reader.buf.clear();
            self.reader.pos.set(0);
            self.inner.read(&mut self.reader.buf);
        }
    }
}

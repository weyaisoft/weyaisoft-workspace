//! Provides identifiers such as `TableId`.

use core::fmt;

use enum_as_inner::EnumAsInner;

macro_rules! system_id {
    ($(#[$($doc_comment:tt)*])* pub struct $name:ident(pub $backing_ty:ty);) => {

        $(#[$($doc_comment)*])*
        #[derive(Debug, Default, Copy, Clone, Hash, Eq, PartialEq, Ord, PartialOrd)]
        #[repr(transparent)]
        pub struct $name(pub $backing_ty);

        impl From<$backing_ty> for $name {
            fn from(value: $backing_ty) -> Self {
                Self(value)
            }
        }
        impl From<$name> for $backing_ty {
            fn from(value: $name) -> Self {
                value.0
            }
        }

        impl $name {
            /// Convert `self` to a `usize` suitable for indexing into an array.
            pub fn idx(self) -> usize {
                self.0 as usize
            }

        }

        impl nohash_hasher::IsEnabled for $name {}

        impl From<usize> for $name {
            fn from(value: usize) -> Self {
                Self(value as _)
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(f, "{}", self.0)
            }
        }

        // Defined so that e.g., `0.into()` is possible.
        impl From<i32> for $name {
            fn from(value: i32) -> Self {
                Self(value as _)
            }
        }

        #[cfg(feature = "memory-usage")]
        impl spacetimedb_memory_usage::MemoryUsage for $name {}
    };
}
// TODO(1.0): convert this into a proper trait.
macro_rules! auto_inc_system_id {
    ($name:ident) => {
        impl $name {
            /// The sentinel value for this type.
            /// This will be initialized to a valid ID upon insertion into a system table as a primary key.
            pub const SENTINEL: Self = Self(0);

            /// Check if this ID is the sentinel value.
            pub fn is_sentinel(self) -> bool {
                self == Self::SENTINEL
            }
        }
    };
}

system_id! {
    /// An identifier for a table, unique within a database.
    pub struct TableId(pub u32);
}
auto_inc_system_id!(TableId);

system_id! {
    /// An identifier for a view, unique within a database.
    /// It is stored in the db as the primary key column of `st_view`.
    pub struct ViewId(pub u32);
}
auto_inc_system_id!(ViewId);

system_id! {
    /// An identifier for a list of arguments passed to a view.
    pub struct ArgId(pub u64);
}
auto_inc_system_id!(ArgId);

system_id! {
    /// An identifier for a sequence, unique within a database.
    pub struct SequenceId(pub u32);
}
auto_inc_system_id!(SequenceId);

system_id! {
    /// An identifier for an index, unique within a database.
    pub struct IndexId(pub u32);
}
auto_inc_system_id!(IndexId);

system_id! {
    /// An identifier for a constraint, unique within a database.
    pub struct ConstraintId(pub u32);
}
auto_inc_system_id!(ConstraintId);

system_id! {
    /// An identifier for a schedule, unique within a database.
    pub struct ScheduleId(pub u32);
}
auto_inc_system_id!(ScheduleId);

system_id! {
    /// The position of a column within a table.
    ///
    /// A `ColId` does NOT uniquely identify a column within a database!
    /// A pair `(TableId, ColId)` is required for this.
    /// Each table will have columns with `ColId` values ranging from `0` to `n-1`, where `n` is the number of columns in the table.
    /// A table may have at most `u16::MAX` columns.
    pub struct ColId(pub u16);
}
// ColId works differently from other system IDs and is not auto-incremented.

system_id! {
    /// The index of a reducer as defined in a module's reducers list.
    // This is never stored in a system table, but is useful to have defined here.
    pub struct ReducerId(pub u32);
}

system_id! {
    /// The index of a procedure as defined in a module's procedure list.
    // This is never stored in a system table, but is useful to have defined here.
    pub struct ProcedureId(pub u32);
}

system_id! {
    /// The index of an HTTP handler as defined in a module's HTTP handler list.
    // This is never stored in a system table, but is useful to have defined here.
    pub struct HttpHandlerId(pub u32);
}

system_id! {
    /// An identifier for a code repository tracked by native code-intelligence tables.
    pub struct CodeRepoId(pub u32);
}
auto_inc_system_id!(CodeRepoId);

system_id! {
    /// An identifier for an immutable code snapshot such as a commit, branch view, or workspace epoch.
    pub struct CodeSnapshotId(pub u32);
}
auto_inc_system_id!(CodeSnapshotId);

system_id! {
    /// An identifier for a source file within a code repository.
    pub struct CodeFileId(pub u32);
}
auto_inc_system_id!(CodeFileId);

system_id! {
    /// An identifier for a canonical symbol produced by code-intelligence analysis.
    pub struct CodeSymbolId(pub u32);
}
auto_inc_system_id!(CodeSymbolId);

system_id! {
    /// An identifier for one symbol occurrence or source fact in a code snapshot.
    pub struct CodeOccurrenceId(pub u32);
}
auto_inc_system_id!(CodeOccurrenceId);

system_id! {
    /// An identifier for one analyzer run that produced code-intelligence facts.
    pub struct CodeAnalysisRunId(pub u32);
}
auto_inc_system_id!(CodeAnalysisRunId);

system_id! {
    /// An identifier for a compiler, LSP, SCIP, or policy diagnostic over source code.
    pub struct CodeDiagnosticId(pub u32);
}
auto_inc_system_id!(CodeDiagnosticId);

system_id! {
    /// An identifier for a planned code action such as a rename, fix, or refactor preview.
    pub struct CodeActionPlanId(pub u32);
}
auto_inc_system_id!(CodeActionPlanId);

system_id! {
    /// An identifier for a semantic code graph edge between native code-intelligence facts.
    pub struct CodeGraphEdgeId(pub u32);
}
auto_inc_system_id!(CodeGraphEdgeId);

system_id! {
    /// An identifier for a provenance link from a native code-intelligence fact to graph trace evidence.
    pub struct CodeProvenanceLinkId(pub u32);
}
auto_inc_system_id!(CodeProvenanceLinkId);

system_id! {
    /// An identifier for one native causal event in the causal memory twin.
    pub struct CausalEventId(pub u32);
}
auto_inc_system_id!(CausalEventId);

system_id! {
    /// An identifier for one directed causal edge between causal events.
    pub struct CausalEdgeId(pub u32);
}
auto_inc_system_id!(CausalEdgeId);

system_id! {
    /// An identifier for one captured reducer or state replay capsule.
    pub struct ReplayCapsuleId(pub u32);
}
auto_inc_system_id!(ReplayCapsuleId);

system_id! {
    /// An identifier for one counterfactual replay or state-diff run.
    pub struct CounterfactualRunId(pub u32);
}
auto_inc_system_id!(CounterfactualRunId);

system_id! {
    /// An identifier for one persisted blast-radius finding.
    pub struct BlastRadiusId(pub u32);
}
auto_inc_system_id!(BlastRadiusId);

// ---------------------------------------------------------------------------
// FABRIC-ENGINE (FAB-001 / FAB-002): id types for the Payload Fabric.
//
// Added per SPEC §10.8. Pattern: identical to CausalEventId / BlastRadiusId
// above. These are used by generated fabric_payload macro code and by
// crates/fabric when referencing payload rows in system table accessors.
// ---------------------------------------------------------------------------

system_id! {
    /// The auto-inc primary key of a fabric payload row (`st_fabric_payload`,
    /// TableId 73). Stored as a `u64` in the payload envelope column injected
    /// by `#[table(fabric_payload(...))]` (SPEC §2.1 / §10.2).
    ///
    /// Using `u64` backing type (not `u32`) because the payload table uses
    /// `u64` for its PK column (`payload_id: u64`), matching the BSATN schema.
    pub struct PayloadId(pub u64);
}
auto_inc_system_id!(PayloadId);

system_id! {
    /// The auto-inc primary key of a fabric primitive row (`st_fabric_primitive`,
    /// TableId 75). Used in `from_primitive_id` and policy foreign-key columns
    /// in the fabric system tables (SPEC §10.4 / §10.8).
    ///
    /// Using `u64` backing type to match the `primitive_id: u64` column (§10.4).
    pub struct PrimitiveRegistryId(pub u64);
}
auto_inc_system_id!(PrimitiveRegistryId);

system_id! {
    /// The index of a view as defined in a module's view lists.
    ///
    /// Unlike reducers and procedures, the module maintains two lists for views.
    /// One for `ViewContext` and the other for `AnonymousViewContext`.
    /// As such, this index does not uniquely identify a view on its own.
    /// You must know which list this index refers to.
    ///
    // This is never stored in a system table, but is useful to have defined here.
    pub struct ViewFnPtr(pub u32);
}

/// An id for a function exported from a module, which may be a reducer or a procedure.
// This is never stored in a system table,
// but is useful to have defined here to provide a shared language for downstream crates.
#[derive(Clone, Copy, Debug, EnumAsInner)]
pub enum FunctionId {
    Reducer(ReducerId),
    Procedure(ProcedureId),
}

#[cfg(test)]
mod tests {
    use super::{
        BlastRadiusId, CausalEdgeId, CausalEventId, CodeActionPlanId, CodeAnalysisRunId, CodeDiagnosticId, CodeFileId,
        CodeGraphEdgeId, CodeOccurrenceId, CodeProvenanceLinkId, CodeRepoId, CodeSnapshotId, CodeSymbolId,
        CounterfactualRunId, ReplayCapsuleId,
    };

    #[test]
    fn code_intelligence_ids_are_standard_system_ids() {
        let repo = CodeRepoId::from(7_u32);
        let snapshot = CodeSnapshotId::from(8_u32);
        let file = CodeFileId::from(9_u32);
        let symbol = CodeSymbolId::from(10_u32);
        let occurrence = CodeOccurrenceId::from(11_u32);
        let analysis_run = CodeAnalysisRunId::from(12_u32);
        let diagnostic = CodeDiagnosticId::from(13_u32);
        let action_plan = CodeActionPlanId::from(14_u32);
        let graph_edge = CodeGraphEdgeId::from(15_u32);
        let provenance_link = CodeProvenanceLinkId::from(16_u32);

        assert_eq!(repo.idx(), 7);
        assert_eq!(snapshot.idx(), 8);
        assert_eq!(file.idx(), 9);
        assert_eq!(symbol.idx(), 10);
        assert_eq!(occurrence.idx(), 11);
        assert_eq!(analysis_run.idx(), 12);
        assert_eq!(diagnostic.idx(), 13);
        assert_eq!(action_plan.idx(), 14);
        assert_eq!(graph_edge.idx(), 15);
        assert_eq!(provenance_link.idx(), 16);

        assert!(CodeRepoId::SENTINEL.is_sentinel());
        assert!(CodeSnapshotId::SENTINEL.is_sentinel());
        assert!(CodeFileId::SENTINEL.is_sentinel());
        assert!(CodeSymbolId::SENTINEL.is_sentinel());
        assert!(CodeOccurrenceId::SENTINEL.is_sentinel());
        assert!(CodeAnalysisRunId::SENTINEL.is_sentinel());
        assert!(CodeDiagnosticId::SENTINEL.is_sentinel());
        assert!(CodeActionPlanId::SENTINEL.is_sentinel());
        assert!(CodeGraphEdgeId::SENTINEL.is_sentinel());
        assert!(CodeProvenanceLinkId::SENTINEL.is_sentinel());
    }

    #[test]
    fn causal_memory_ids_are_standard_system_ids() {
        let event = CausalEventId::from(17_u32);
        let edge = CausalEdgeId::from(18_u32);
        let capsule = ReplayCapsuleId::from(19_u32);
        let run = CounterfactualRunId::from(20_u32);
        let blast = BlastRadiusId::from(21_u32);

        assert_eq!(event.idx(), 17);
        assert_eq!(edge.idx(), 18);
        assert_eq!(capsule.idx(), 19);
        assert_eq!(run.idx(), 20);
        assert_eq!(blast.idx(), 21);

        assert!(CausalEventId::SENTINEL.is_sentinel());
        assert!(CausalEdgeId::SENTINEL.is_sentinel());
        assert!(ReplayCapsuleId::SENTINEL.is_sentinel());
        assert!(CounterfactualRunId::SENTINEL.is_sentinel());
        assert!(BlastRadiusId::SENTINEL.is_sentinel());
    }
}

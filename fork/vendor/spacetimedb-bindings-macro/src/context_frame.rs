//! EVAL-035 / Context Engine Phase B: `context_frame(...)` sub-attribute
//! for `#[table]`.
//!
//! This module implements the three-phase expansion that
//! `#[table(context_frame(...))]` triggers (SPEC §4):
//!
//! **Phase 1 — struct augmentation** (`expand`):
//!   Parses `context_frame(dims = N, ...)` and appends the 22 envelope
//!   columns listed in SPEC §1 (`st_context_frame`) to the user struct so they
//!   tail the BSATN schema after all user-declared fields. The
//!   `query_embedding` field carries an inline vector index attribute.
//!
//! **Phase 2 — sidecar emission** (also in `expand`):
//!   - `{Name}ContextItem`      — working-set item rows (Hot/Warm/Cold).
//!   - `{Name}ContextTransition` — append-only transition audit table.
//!
//!   Both sidecars are private by default; opt in with `public_sidecars`.
//!
//! **Phase 3 — ext-trait emission** (also in `expand`):
//!   - `impl ::spacetimedb_context::types::FrameCell for {Name}` — concrete
//!     accessor bridge generated inside `const _: () = { ... }`.
//!   - `{Name}ContextExt` trait + `impl` for `{accessor}__TableHandle` inside
//!     a `const _: () = { ... }` hygiene block.
//!   - Provides: `assemble()`, `expand_budget()`, `contract_budget()`,
//!     `compact()`, `mark_stale()`, `refresh()`, `fork()`, `archive()`,
//!     `replay()` / `recover()` lifecycle verbs, each following the FAB-004
//!     causal-chain protocol:
//!     1. Read `__row.last_causal_event_id` as the `cause` argument.
//!     2. Call `causal_record_event(frame_id, tag, cause)` → `event_id`.
//!     3. Store `event_id` back into `__row.last_causal_event_id`.
//!     4. Call `self.frame_id().update(__row.clone())` to persist.
//!     5. Write the `{Name}ContextTransition` row with `causal_event_id`.
//!
//! ## Tag layout (SPEC §2, default base = 35)
//!
//! ```text
//! CONTEXT_ASSEMBLED_EVENT  = base+0
//! CONTEXT_BUILT_EVENT      = base+1
//! CONTEXT_EXPANDED_EVENT   = base+2
//! CONTEXT_CONTRACTED_EVENT = base+3
//! CONTEXT_COMPACTED_EVENT  = base+4
//! CONTEXT_STALE_EVENT      = base+5
//! CONTEXT_REFRESHED_EVENT  = base+6
//! CONTEXT_FORKED_EVENT     = base+7
//! CONTEXT_ARCHIVED_EVENT   = base+8
//! CONTEXT_RECOVERED_EVENT  = base+9
//! ```
//!
//! ## Codegen conventions (matching fabric_payload.rs)
//!
//! * All generated idents use `__`-prefixed locals.
//! * All context crate paths use `::spacetimedb_context::` absolute prefix.
//! * Ext-trait impl lives inside `const _: () = { ... }`.
//! * Sidecar tables synthesised as `syn::DeriveInput` → `table::table_impl`.
//! * `use spacetimedb::Table as _;` inside every method body (BUG-001 wasm32 fix).

use proc_macro2::TokenStream;
use quote::{format_ident, quote};
use syn::spanned::Spanned as _;
use syn::Ident;

use crate::sym;
use crate::table::TableArgs;
use crate::sidecar::{synth_sidecar_table, SidecarSpec};
use crate::table_verb_codegen::{cmt_chain_step, CmtCause, CmtChainStep};
use crate::util::{check_duplicate, check_duplicate_msg, match_meta};

// ---------------------------------------------------------------------------
// ContextFrameArg — parsed representation of context_frame(...)
// ---------------------------------------------------------------------------

/// Parsed `context_frame(...)` sub-attribute (SPEC §4).
pub(crate) struct ContextFrameArg {
    /// Embedding dimensionality (required; must be > 0).
    pub dims: syn::LitInt,
    /// Base CMT event tag. Default `35` (`CONTEXT_ASSEMBLED_EVENT`).
    pub causal_event_base: u8,
    /// Maximum Hot working-set items. Default `64`.
    pub max_items: u32,
    /// Maximum Hot working-set bytes. Default `65536`.
    pub max_bytes: u64,
    /// Estimated token ceiling (informational). Default `8000`.
    pub max_tokens_est: u32,
    /// Bytes→tokens divisor ×10 fixed-point (e.g. 40 = 4.0 prose). Default `40`.
    pub token_divisor: u16,
    /// If `true`, sidecar tables are emitted with `public` access. Default `false`.
    pub public_sidecars: bool,
}

impl ContextFrameArg {
    /// Parse `context_frame(dims = N [, causal_event_base = N] [, max_items = N]
    /// [, max_bytes = N] [, max_tokens_est = N] [, token_divisor = N] [, public_sidecars])`.
    pub(crate) fn parse_meta(meta: syn::meta::ParseNestedMeta) -> syn::Result<Self> {
        let span = meta.path.span();
        let mut dims: Option<syn::LitInt> = None;
        let mut causal_event_base_opt: Option<u8> = None;
        let mut max_items_opt: Option<u32> = None;
        let mut max_bytes_opt: Option<u64> = None;
        let mut max_tokens_est_opt: Option<u32> = None;
        let mut token_divisor_opt: Option<u16> = None;
        let mut public_sidecars = false;

        meta.parse_nested_meta(|meta| {
            match_meta!(match meta {
                sym::dims => {
                    check_duplicate(&dims, &meta)?;
                    dims = Some(meta.value()?.parse()?);
                }
                sym::causal_event_base => {
                    check_duplicate_msg(
                        &causal_event_base_opt,
                        &meta,
                        "`causal_event_base` specified twice",
                    )?;
                    let lit: syn::LitInt = meta.value()?.parse()?;
                    let base: u8 = lit.base10_parse::<u8>()?;
                    // Guard: base + 9 must fit in u8.
                    // Highest tag is base+9 (CONTEXT_RECOVERED_EVENT).
                    if base > 246 {
                        return Err(meta.error(
                            "`causal_event_base` must be <= 246 so that \
                             `causal_event_base + 9` fits in a u8",
                        ));
                    }
                    causal_event_base_opt = Some(base);
                }
                sym::max_items => {
                    check_duplicate(&max_items_opt, &meta)?;
                    let lit: syn::LitInt = meta.value()?.parse()?;
                    max_items_opt = Some(lit.base10_parse::<u32>()?);
                }
                sym::max_bytes => {
                    check_duplicate(&max_bytes_opt, &meta)?;
                    let lit: syn::LitInt = meta.value()?.parse()?;
                    max_bytes_opt = Some(lit.base10_parse::<u64>()?);
                }
                sym::max_tokens_est => {
                    check_duplicate(&max_tokens_est_opt, &meta)?;
                    let lit: syn::LitInt = meta.value()?.parse()?;
                    max_tokens_est_opt = Some(lit.base10_parse::<u32>()?);
                }
                sym::token_divisor => {
                    check_duplicate(&token_divisor_opt, &meta)?;
                    let lit: syn::LitInt = meta.value()?.parse()?;
                    token_divisor_opt = Some(lit.base10_parse::<u16>()?);
                }
                sym::public_sidecars => {
                    // Flag attribute: `public_sidecars` (no value).
                    public_sidecars = true;
                }
            });
            Ok(())
        })?;

        let dims = dims.ok_or_else(|| {
            syn::Error::new(
                span,
                "missing required `dims` in `context_frame(...)`; \
                 e.g. `context_frame(dims = 1536)`",
            )
        })?;

        let dims_value: u32 = dims.base10_parse()?;
        if dims_value == 0 {
            return Err(syn::Error::new(dims.span(), "`dims` must be greater than zero"));
        }

        Ok(ContextFrameArg {
            dims,
            causal_event_base: causal_event_base_opt.unwrap_or(35),
            max_items: max_items_opt.unwrap_or(64),
            max_bytes: max_bytes_opt.unwrap_or(65536),
            max_tokens_est: max_tokens_est_opt.unwrap_or(8000),
            token_divisor: token_divisor_opt.unwrap_or(40),
            public_sidecars,
        })
    }
}

// ---------------------------------------------------------------------------
// expand — main entry point called from lib.rs's `#[table]` macro
// ---------------------------------------------------------------------------

/// Expand `context_frame(...)` on a `#[table]` struct.
///
/// Called by `lib.rs` after `TableArgs::parse` with `cf_arg.take()`'d from args.
///
/// Responsibilities:
/// 1. Inject 22 envelope fields into `derive_input` (SPEC §1 `st_context_frame`).
///    BTree indexes for root_id, correlation_id, scope, owner, status are injected
///    as inline `#[index(btree(columns = [col]))]` field attributes, matching the
///    same inline-attribute path used by fabric_payload.rs.
/// 2. Return extra tokens: two sidecar table impls + FrameCell impl + ext-trait.
pub(crate) fn expand(
    cf: &ContextFrameArg,
    derive_input: &mut syn::DeriveInput,
    args: &mut TableArgs,
) -> syn::Result<TokenStream> {
    // --- Phase 1: inject envelope fields ---
    inject_fields(cf, derive_input)?;

    // --- Phase 2 + 3: generate sidecar tables and ext-trait ---
    let struct_name = &derive_input.ident.clone();
    let accessor_name = &args.accessor.clone();

    let mut extra = TokenStream::new();

    extra.extend(gen_context_item_sidecar(struct_name, accessor_name, cf.public_sidecars)?);
    extra.extend(gen_context_transition_sidecar(struct_name, accessor_name, cf.public_sidecars)?);
    extra.extend(gen_frame_cell_impl(struct_name));
    extra.extend(gen_context_ext_trait(cf, struct_name, accessor_name));

    Ok(extra)
}

// ---------------------------------------------------------------------------
// Phase 1: Field injection
// ---------------------------------------------------------------------------

/// Append the 22 macro-injected context frame envelope fields to the user
/// struct (SPEC §1 `st_context_frame`, "Phase 1 — struct augmentation").
///
/// Fields are appended AFTER all user-declared fields so they tail the BSATN
/// schema. The `query_embedding` field carries the inline vector index attribute.
/// The `frame_id` field carries `#[primary_key]` + `#[auto_inc]`.
fn inject_fields(cf: &ContextFrameArg, input: &mut syn::DeriveInput) -> syn::Result<()> {
    let syn::Data::Struct(ref mut data_struct) = input.data else {
        return Err(syn::Error::new_spanned(
            &input.ident,
            "`context_frame` can only be used on structs",
        ));
    };
    let syn::Fields::Named(ref mut fields_named) = data_struct.fields else {
        return Err(syn::Error::new_spanned(
            &input.ident,
            "`context_frame` requires a struct with named fields",
        ));
    };

    let dims = &cf.dims;
    let default_max_items = cf.max_items;
    let default_max_bytes = cf.max_bytes;
    let default_max_tokens_est = cf.max_tokens_est;
    let default_token_divisor = cf.token_divisor;

    macro_rules! push_field {
        ($ts:expr) => {
            fields_named
                .named
                .push(syn::parse::Parser::parse2(syn::Field::parse_named, $ts)?)
        };
    }

    // --- Frame identity fields (SPEC §1) ---

    // frame_id — PK auto-inc; provides the UniqueColumn<_, u64, _> accessor
    // for CMT calls (analogous to payload_id in fabric_payload.rs).
    push_field!(quote! {
        #[primary_key]
        #[auto_inc]
        pub frame_id: u64
    });

    // root_id — frame-lineage root; root frame has root_id == frame_id; BTree index.
    push_field!(quote! {
        #[index(btree)]
        pub root_id: u64
    });

    // parent_id — lineage parent (a fork's source or refresh's predecessor); None = root.
    push_field!(quote! {
        pub parent_id: Option<u64>
    });

    // correlation_id — groups frames of one reasoning session; BTree index.
    push_field!(quote! {
        #[index(btree)]
        pub correlation_id: u64
    });

    // --- Routing fields (SPEC §1) ---

    // scope — Scope discriminant (u8: 0=Agent, 1=Federated, 2=Hive); BTree index.
    push_field!(quote! {
        #[index(btree)]
        pub scope: u8
    });

    // owner — Identity of the frame owner; BTree index.
    push_field!(quote! {
        #[index(btree)]
        pub owner: spacetimedb::Identity
    });

    // --- Lifecycle field (SPEC §1) ---

    // status — ContextStatus discriminant (u8; 0=Assembling); BTree index.
    push_field!(quote! {
        #[index(btree)]
        pub status: u8
    });

    // --- Embedding seam (SPEC §1) ---
    // query_embedding — the assembly query vector; inline vector index.
    push_field!(quote! {
        #[index(vector(column = query_embedding, dims = #dims))]
        pub query_embedding: spacetimedb::EmbeddingValue
    });

    // --- Budget fields (SPEC §1) ---

    // budget_max_items — attention ceiling (items).
    push_field!(quote! {
        pub budget_max_items: u32
    });

    // budget_max_bytes — attention ceiling (bytes) — load-bearing, deterministic.
    push_field!(quote! {
        pub budget_max_bytes: u64
    });

    // budget_max_tokens_est — derived ceiling (Phase-1 estimate).
    push_field!(quote! {
        pub budget_max_tokens_est: u32
    });

    // token_divisor — bytes→tokens divisor (×10 fixed-point, e.g. 40 = 4.0 prose).
    push_field!(quote! {
        pub token_divisor: u16
    });

    // --- Budget ledger (SPEC §1) ---

    // consumed_items — items currently in the Hot working set.
    push_field!(quote! {
        pub consumed_items: u32
    });

    // consumed_bytes — bytes currently in the Hot working set.
    push_field!(quote! {
        pub consumed_bytes: u64
    });

    // --- Content freshness (SPEC §1) ---

    // content_hash — FNV-1a of the ordered selected ref-set (freshness short-circuit).
    push_field!(quote! {
        pub content_hash: u128
    });

    // --- CMT chain (SPEC §1, FAB-004 pattern) ---

    // last_causal_event_id — CMT chain head; None before first transition.
    push_field!(quote! {
        pub last_causal_event_id: Option<u64>
    });

    // --- Policy / versioning (SPEC §1) ---

    // merge_policy_id — federated/hive merge policy (reuse Fabric policy table).
    push_field!(quote! {
        pub merge_policy_id: Option<u64>
    });

    // version — bumped on each compact/refresh.
    push_field!(quote! {
        pub version: u32
    });

    // --- Timestamps (SPEC §1) ---

    // created_at — microseconds since epoch, set at assemble time.
    push_field!(quote! {
        pub created_at: u64
    });

    // updated_at — last transition timestamp.
    push_field!(quote! {
        pub updated_at: u64
    });

    // expires_at — TTL (aging-archive, optional).
    push_field!(quote! {
        pub expires_at: Option<u64>
    });

    // Suppress "unused" warnings for the const defaults embedded via the macro args;
    // the caller may not use all defaults if they supply explicit values.
    let _ = default_max_items;
    let _ = default_max_bytes;
    let _ = default_max_tokens_est;
    let _ = default_token_divisor;

    Ok(())
}

// ---------------------------------------------------------------------------
// Phase 2: Sidecar table generation
// ---------------------------------------------------------------------------

/// `{Name}ContextItem` — working-set item rows (Hot/Warm/Cold) sidecar
/// (SPEC §1 `st_context_item`).
///
/// One row per item in the frame's working set. The `tier` column is updated
/// during compaction to reflect Hot→Warm or Hot→Cold demotion. The `ref_id`
/// is never deleted.
///
/// **Visibility:** private by default; opt in with `public_sidecars`.
fn gen_context_item_sidecar(
    name: &Ident,
    accessor: &Ident,
    public_sidecars: bool,
) -> syn::Result<TokenStream> {
    synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "ContextItem",
        table_suffix: "context_item",
        accessor_suffix: "context_item",
        public: public_sidecars,
        extra_derives: quote! { , Clone },
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub item_id: u64,
            /// FK to the context frame row.
            #[index(btree)]
            pub frame_id: u64,
            /// RefKind discriminant: 0=Memory, 1=Vector, 2=Graph, 3=Causal, 4=Code, 5=Payload.
            pub ref_kind: u8,
            /// Stable key of the referenced row — by reference, never inlined.
            pub ref_id: u64,
            /// Tier discriminant: 0=Hot, 1=Warm, 2=Cold.
            #[index(btree)]
            pub tier: u8,
            /// Warm tier: the Memory Summary memory_id from summarize().
            pub summary_ref_id: Option<u64>,
            /// Integer assembly score in basis points (Phase-1).
            pub score_bps: u32,
            /// Provenance axis: which signal surfaced this item.
            pub axis: u8,
            /// Byte size of this item (budget accounting).
            pub bytes: u32,
            /// Provenance-feedback: times present in a frame.
            pub surfaced_count: u32,
            /// Provenance-feedback: times present when a good outcome landed.
            pub contributed_count: u32,
            /// Deterministic position within the frame (0-based, ascending).
            pub position: u32,
            /// Why included or why evicted.
            pub reason: String,
        },
        extra_args: quote! {},
    })
}

/// `{Name}ContextTransition` — append-only transition audit table
/// (SPEC §1 `st_context_transition`, analogous to FAB-003 transition sidecar).
///
/// One row is written inside every lifecycle verb after the row mutation and
/// CMT event stamp.
///
/// **Visibility:** private by default; opt in with `public_sidecars`.
fn gen_context_transition_sidecar(
    name: &Ident,
    accessor: &Ident,
    public_sidecars: bool,
) -> syn::Result<TokenStream> {
    synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "ContextTransition",
        table_suffix: "context_transition",
        accessor_suffix: "context_transition",
        public: public_sidecars,
        extra_derives: quote! {},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub transition_id: u64,
            /// FK to the context frame row that transitioned.
            #[index(btree)]
            pub frame_id: u64,
            /// ContextStatus discriminant before the transition.
            pub from_status: u8,
            /// ContextStatus discriminant after the transition.
            pub to_status: u8,
            /// FK to ST_CAUSAL_EVENT_ID row stamped for this transition (FAB-004 link).
            pub causal_event_id: u64,
            /// Net items added or evicted by this transition (signed).
            pub items_delta: i32,
            /// Net bytes added or evicted by this transition (signed).
            pub bytes_delta: i64,
            /// Timestamp at which the transition occurred (microseconds since epoch).
            pub at: u64,
            /// Human-readable reason tag for this arc.
            pub reason: String,
            // --- per-item tier columns (KEYSTONE: unified transition log, EVAL-035 fix) ---
            /// None = frame-level status row; Some(item_id) = per-item tier row.
            pub item_id: Option<u64>,
            /// Tier discriminant this item moved FROM (0=Hot,1=Warm,2=Cold). 0 when item_id=None.
            pub from_tier: u8,
            /// Tier discriminant this item moved TO. 0 when item_id=None.
            pub to_tier: u8,
        },
        extra_args: quote! {},
    })
}

// ---------------------------------------------------------------------------
// Phase 3: FrameCell impl
// ---------------------------------------------------------------------------

/// Generate `impl ::spacetimedb_context::types::FrameCell for {Name}` inside
/// a `const _: () = { ... }` hygiene block.
///
/// This is the concrete accessor bridge analogous to `PayloadCell` in
/// `crates/fabric`. It was omitted in the types.rs doc ("macro generates
/// impl FrameCell for {Name}") and this closes that gap.
///
/// All methods are trivially delegating field reads/writes; they contain no IO
/// and are wasm32-safe.
fn gen_frame_cell_impl(name: &Ident) -> TokenStream {
    quote! {
        // FrameCell concrete impl — generated by context_frame macro.
        const _: () = {
            impl ::spacetimedb_context::types::FrameCell for #name {
                // --- Identity ---
                #[inline] fn frame_id(&self) -> u64 { self.frame_id }
                #[inline] fn root_id(&self) -> u64 { self.root_id }
                #[inline] fn parent_id(&self) -> Option<u64> { self.parent_id }
                #[inline] fn correlation_id(&self) -> u64 { self.correlation_id }

                // --- Routing ---
                #[inline] fn scope(&self) -> u8 { self.scope }

                // --- Lifecycle ---
                #[inline] fn status(&self) -> u8 { self.status }
                #[inline] fn set_status(&mut self, status: u8) { self.status = status; }

                // --- Budget ledger ---
                #[inline] fn consumed_items(&self) -> u32 { self.consumed_items }
                #[inline] fn set_consumed_items(&mut self, n: u32) { self.consumed_items = n; }
                #[inline] fn consumed_bytes(&self) -> u64 { self.consumed_bytes }
                #[inline] fn set_consumed_bytes(&mut self, n: u64) { self.consumed_bytes = n; }

                // --- Versioning ---
                #[inline] fn version(&self) -> u32 { self.version }
                #[inline] fn set_version(&mut self, v: u32) { self.version = v; }

                // --- CMT chain ---
                #[inline] fn last_causal_event_id(&self) -> Option<u64> { self.last_causal_event_id }
                #[inline] fn set_last_causal_event_id(&mut self, event_id: Option<u64>) {
                    self.last_causal_event_id = event_id;
                }

                // --- Timestamps ---
                #[inline] fn created_at(&self) -> u64 { self.created_at }
                #[inline] fn updated_at(&self) -> u64 { self.updated_at }
                #[inline] fn set_updated_at(&mut self, micros: u64) { self.updated_at = micros; }
                #[inline] fn expires_at(&self) -> Option<u64> { self.expires_at }
            }
        };
    }
}

// ---------------------------------------------------------------------------
// Phase 3: Ext-trait emission
// ---------------------------------------------------------------------------

/// Emit the `{Name}ContextExt` trait definition and its impl on
/// `{accessor}__TableHandle` inside a `const _: () = { ... }` hygiene block.
///
/// ## Verb → tag mapping (SPEC §2, base+N)
///
/// | Verb          | Arc                        | Tags         |
/// |---------------|----------------------------|--------------|
/// | `assemble`    | Assembling→Built           | base+0, +1   |
/// | `expand_budget` | (no status change)       | base+2       |
/// | `contract_budget` | (no status change)     | base+3       |
/// | `compact`     | Built|Active→Compacting→Built | base+4    |
/// | `mark_stale`  | Built|Active→Stale         | base+5       |
/// | `refresh`     | Stale→Refreshing→Built     | base+6       |
/// | `fork`        | Built|Active→Forked (parent) | base+7     |
/// | `archive`     | any→Archived               | base+8       |
/// | `recover`     | re-promote Cold/Warm→Hot   | base+9       |
/// | `replay`      | pure read, no CMT stamp     | (none)       |
///
/// ## FAB-004 protocol per verb
///
/// 1. Reads `__row.last_causal_event_id` as the `cause` argument.
/// 2. Calls `self.frame_id().causal_record_event(frame_id, tag, cause)` → event_id.
/// 3. Stores `event_id` back into `__row.last_causal_event_id`.
/// 4. Calls `self.frame_id().update(__row.clone())` to persist.
/// 5. Writes the `{Name}ContextTransition` row with `causal_event_id`.
fn gen_context_ext_trait(cf: &ContextFrameArg, name: &Ident, accessor: &Ident) -> TokenStream {
    let trait_name = format_ident!("{}ContextExt", name);
    let tablehandle_ident = format_ident!("{}__TableHandle", accessor);
    let item_struct = format_ident!("{}ContextItem", name);
    let transition_struct = format_ident!("{}ContextTransition", name);

    let base = cf.causal_event_base;
    let assembled_event: u8 = base;       // CONTEXT_ASSEMBLED_EVENT  (base+0)
    let built_event: u8 = base + 1;       // CONTEXT_BUILT_EVENT      (base+1)
    let expanded_event: u8 = base + 2;    // CONTEXT_EXPANDED_EVENT   (base+2)
    let contracted_event: u8 = base + 3;  // CONTEXT_CONTRACTED_EVENT (base+3)
    let compacted_event: u8 = base + 4;   // CONTEXT_COMPACTED_EVENT  (base+4)
    let stale_event: u8 = base + 5;       // CONTEXT_STALE_EVENT      (base+5)
    let refreshed_event: u8 = base + 6;   // CONTEXT_REFRESHED_EVENT  (base+6)
    let forked_event: u8 = base + 7;      // CONTEXT_FORKED_EVENT     (base+7)
    let archived_event: u8 = base + 8;    // CONTEXT_ARCHIVED_EVENT   (base+8)
    let recovered_event: u8 = base + 9;   // CONTEXT_RECOVERED_EVENT  (base+9)

    let default_max_items = cf.max_items;
    let default_max_bytes = cf.max_bytes;
    let default_max_tokens_est = cf.max_tokens_est;
    let default_token_divisor = cf.token_divisor;

    // TR-15: concrete sidecar-handle bundle (one arg, no vtable).
    let sidecars_struct = format_ident!("{}ContextSidecars", name);
    let item_handle = format_ident!("{}_context_item__TableHandle", accessor);
    let transition_handle = format_ident!("{}_context_transition__TableHandle", accessor);

    // TR-14: precompute the CMT chain-step fragments once (shared builder in
    // `table_verb_codegen`); each verb interpolates its fragment below.
    let step = |tag: u8, row: TokenStream, event_var: TokenStream, cause: CmtCause| {
        cmt_chain_step(&CmtChainStep {
            id_accessor: quote!(self.frame_id()),
            subject_id: quote!(__frame_id),
            event_tag: quote!(#tag),
            row,
            event_var,
            cause,
        })
    };
    let assemble_cmt = step(
        assembled_event,
        quote!(__inserted),
        quote!(__assembled_event_id),
        CmtCause::Genesis,
    );
    let built_cmt = step(
        built_event,
        quote!(__inserted),
        quote!(__built_event_id),
        CmtCause::ChainedFromRow,
    );
    let expand_cmt = step(expanded_event, quote!(__row), quote!(__event_id), CmtCause::ChainedFromRow);
    let contract_cmt = step(contracted_event, quote!(__row), quote!(__event_id), CmtCause::ChainedFromRow);
    let compact_cmt = step(compacted_event, quote!(__row), quote!(__event_id), CmtCause::ChainedFromRow);
    let stale_cmt = step(stale_event, quote!(__row), quote!(__event_id), CmtCause::ChainedFromRow);
    let refresh_cmt = step(refreshed_event, quote!(__row), quote!(__event_id), CmtCause::ChainedFromRow);
    let fork_cmt = step(forked_event, quote!(__row), quote!(__event_id), CmtCause::ChainedFromRow);
    let archive_cmt = step(archived_event, quote!(__row), quote!(__event_id), CmtCause::ChainedFromRow);
    let recover_cmt = step(recovered_event, quote!(__frame), quote!(__event_id), CmtCause::ChainedFromRow);
    // Fork-child genesis: first event on the CHILD's own chain (AUD2-004),
    // subject = the child's frame id, not this verb's `__frame_id`.
    let fork_child_cmt = cmt_chain_step(&CmtChainStep {
        id_accessor: quote!(self.frame_id()),
        subject_id: quote!(__child_frame_id),
        event_tag: quote!(#assembled_event),
        row: quote!(__child_final),
        event_var: quote!(__child_genesis_event_id),
        cause: CmtCause::Genesis,
    });

    quote! {
        // -------------------------------------------------------------------
        // Trait definition (outside const block — user code `use`s this trait).
        // -------------------------------------------------------------------

        /// Extension trait generated by `#[table(context_frame(...))]`.
        ///
        /// Provides the core Context Engine lifecycle verbs on the table's
        /// `{accessor}__TableHandle`. Import this trait in your module to
        /// call the methods:
        ///
        /// ```ignore
        /// use your_module::{NameContextExt as _};
        /// ```
        ///
        /// Each method validates the transition via
        /// `::spacetimedb_context::lifecycle::transition`, mutates the row,
        /// writes a `{Name}ContextTransition` audit row, and stamps a CMT
        /// causal event chained through `last_causal_event_id` (FAB-004).
        pub trait #trait_name {
            /// Insert a new ContextFrame row with `status = Assembling`, run the
            /// budget walk over `candidates`, insert selected items as Hot
            /// `{Name}ContextItem` rows, set `content_hash` (FNV-1a over the
            /// ordered ref-set) and budget ledger fields, then transition to Built.
            ///
            /// Stamps `CONTEXT_ASSEMBLED_EVENT` (base+0) and `CONTEXT_BUILT_EVENT`
            /// (base+1) on two consecutive FAB-004 CMT records; the transition row
            /// records the final Built status.
            ///
            /// The caller must populate all user-defined fields on `row` before
            /// calling. Budget ceiling fields (`budget_max_items`, `budget_max_bytes`,
            /// `budget_max_tokens_est`, `token_divisor`) default to the values
            /// specified in the macro attribute if left as `0`.
            fn assemble(
                &self,
                row: #name,
                candidates: Vec<::spacetimedb_context::types::Candidate>,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_context::error::ContextError>;

            /// Adjust budget ceilings upward and re-run the budget walk.
            ///
            /// Promotes items in-place (AUD3-001): existing rows whose ref_id is
            /// re-selected have their tier/score/position updated in place
            /// so the item_id is preserved for replay continuity. Hot rows whose
            /// ref_id falls out of the new budget are deleted. Warm/Cold rows that are
            /// not re-selected are left untouched (still recoverable). New refs in the
            /// selected set (no existing row) get a fresh Hot insert.
            ///
            /// Stamps `CONTEXT_EXPANDED_EVENT` (base+2) via FAB-004.
            fn expand_budget(
                &self,
                frame_id: u64,
                new_max_items: u32,
                new_max_bytes: u64,
                candidates: Vec<::spacetimedb_context::types::Candidate>,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_context::error::ContextError>;

            /// Adjust budget ceilings downward and re-run the budget walk.
            ///
            /// Promotes items in-place (AUD3-001): same promote-in-place semantics as
            /// `expand_budget`. Existing rows whose ref_id is re-selected are updated
            /// in-place (item_id preserved). Hot rows that fall out of the tighter
            /// budget are deleted. Warm/Cold rows not re-selected are left untouched.
            ///
            /// Stamps `CONTEXT_CONTRACTED_EVENT` (base+3) via FAB-004.
            fn contract_budget(
                &self,
                frame_id: u64,
                new_max_items: u32,
                new_max_bytes: u64,
                candidates: Vec<::spacetimedb_context::types::Candidate>,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_context::error::ContextError>;

            /// Built|Active→Compacting→Built compaction pass, version++.
            ///
            /// Reads the frame's current Hot items, calls
            /// `plan_compaction(&items, &budget)`, applies tier moves (Hot→Warm
            /// and Hot→Cold), updates `summary_ref_id` on Warm items from the
            /// supplied `warm_summary_refs` slice, updates ledger + content_hash,
            /// and bumps `version`.
            ///
            /// Stamps `CONTEXT_COMPACTED_EVENT` (base+4) via FAB-004 and writes
            /// a transition row with `items_delta` and `bytes_delta`.
            ///
            /// `warm_summary_refs` must be in the same order as
            /// `CompactionPlan::summarize_refs` (Phase-1 supplies the Memory
            /// `summarize()` results).
            fn compact(
                &self,
                frame_id: u64,
                warm_summary_refs: Vec<u64>,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_context::error::ContextError>;

            /// Built|Active→Stale transition.
            ///
            /// Called when the watched substrate changes. Does not initiate refresh.
            /// Stamps `CONTEXT_STALE_EVENT` (base+5) via FAB-004.
            fn mark_stale(
                &self,
                frame_id: u64,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_context::error::ContextError>;

            /// Stale→Refreshing→Built refresh.
            ///
            /// If the recomputed `content_hash` (FNV-1a over the re-ordered
            /// candidate ref-set) matches the stored hash, short-circuits straight
            /// back to Built with no item churn. Otherwise runs a full budget walk
            /// and updates items + ledger.
            ///
            /// Stamps `CONTEXT_REFRESHED_EVENT` (base+6) via FAB-004.
            fn refresh(
                &self,
                frame_id: u64,
                candidates: Vec<::spacetimedb_context::types::Candidate>,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_context::error::ContextError>;

            /// Built|Active→Forked transition (parent frame).
            ///
            /// Inserts a new child frame row that inherits the parent's items
            /// and budget. Parent's status becomes `Forked`; child's status is
            /// `Built`. Child frame's `parent_id` is set to `frame_id`.
            ///
            /// Copies all parent item rows to the child (same fields but
            /// `item_id = 0` for auto-inc and `frame_id = child.frame_id`).
            /// All tiers (Hot/Warm/Cold) are preserved as-is.
            ///
            /// Stamps `CONTEXT_FORKED_EVENT` (base+7) on the parent via FAB-004.
            /// Returns `(parent_row, child_row)`.
            fn fork(
                &self,
                frame_id: u64,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<(#name, #name), ::spacetimedb_context::error::ContextError>;

            /// any→Archived terminal transition.
            ///
            /// Legal from Built, Active, Stale, Forked. After archiving, no
            /// further transitions are valid.
            ///
            /// Stamps `CONTEXT_ARCHIVED_EVENT` (base+8) via FAB-004.
            fn archive(
                &self,
                frame_id: u64,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_context::error::ContextError>;

            /// Pure read: reconstruct the working set at `at_event_id` (replay).
            ///
            /// Walks the per-item tier transition log to reproduce which items were
            /// Hot/Warm/Cold at `at_event_id`. Does NOT mutate the frame row, does
            /// NOT stamp a CMT event, and does NOT write a transition row.
            ///
            /// Returns a Vec of `(item_id, tier_u8)` pairs for every item that EXISTED
            /// at `at_event_id`, each at the tier it held then. An item with no transition
            /// row at or before `at_event_id` was born later and is EXCLUDED from the result.
            ///
            /// The transition sidecar supplies ALL transition rows for the frame;
            /// only rows where `item_id.is_some()` are passed to
            /// `reconstruct_tiers_at`.
            fn replay(
                &self,
                frame_id: u64,
                at_event_id: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<Vec<(u64, u8)>, ::spacetimedb_context::error::ContextError>;

            /// Mutating read-repair: re-promote a Cold or Warm item back to Hot (recover).
            ///
            /// Asserts that `item.frame_id == frame_id` (HIGH-2: prevents cross-frame
            /// ledger corruption). Sets `tier = Hot`, increments `consumed_items` and
            /// `consumed_bytes` on the frame, recomputes `content_hash` over the new
            /// Hot set (MEDIUM-4), and stamps `CONTEXT_RECOVERED_EVENT` (base+9) via
            /// FAB-004. Writes both a frame-level status transition row (item_id=None)
            /// and a per-item tier row (item_id=Some) so replay can reconstruct the
            /// re-promotion (KEYSTONE).
            fn recover(
                &self,
                frame_id: u64,
                item_id: u64,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_context::error::ContextError>;
        }

        // -------------------------------------------------------------------
        // TR-15: concrete sidecar-handle bundle.
        // -------------------------------------------------------------------

        /// Concrete sidecar-table handle bundle for the `#trait_name` verbs
        /// (TR-15): one argument with concrete types replacing the former
        /// per-verb closure lists — no vtable, identical writes.
        pub struct #sidecars_struct {
            /// Handle to the `#item_struct` sidecar table.
            pub items: #item_handle,
            /// Handle to the `#transition_struct` sidecar table.
            pub transitions: #transition_handle,
        }

        impl #sidecars_struct {
            /// Construct the bundle (table handles are zero-sized).
            pub fn new() -> Self {
                Self {
                    items: #item_handle {},
                    transitions: #transition_handle {},
                }
            }

            /// Insert an item row; returns the auto-inc `item_id`.
            pub fn insert_item(&self, row: #item_struct) -> u64 {
                spacetimedb::Table::insert(&self.items, row).item_id
            }

            /// All item rows for `frame_id` (BTree index scan).
            pub fn items_for_frame(&self, frame_id: u64) -> Vec<#item_struct> {
                self.items.frame_id().filter(frame_id).collect()
            }

            /// Find one item row by `item_id`.
            pub fn find_item(&self, item_id: u64) -> Option<#item_struct> {
                self.items.item_id().find(item_id)
            }

            /// Update an item row in place (PK `item_id`).
            pub fn update_item(&self, row: #item_struct) {
                self.items.item_id().update(row);
            }

            /// Delete an item row by `item_id`.
            pub fn delete_item(&self, item_id: u64) {
                self.items.item_id().delete(item_id);
            }

            /// Append a transition audit row.
            pub fn record_transition(&self, row: #transition_struct) {
                spacetimedb::Table::insert(&self.transitions, row);
            }

            /// All transition rows for `frame_id` (BTree index scan).
            pub fn transitions_for_frame(&self, frame_id: u64) -> Vec<#transition_struct> {
                self.transitions.frame_id().filter(frame_id).collect()
            }
        }

        impl ::core::default::Default for #sidecars_struct {
            fn default() -> Self {
                Self::new()
            }
        }

        // -------------------------------------------------------------------
        // Impl (inside const hygiene block).
        //
        // FAB-004 CMT-chain protocol per transition verb:
        //   1. Read __row.last_causal_event_id as the cause argument.
        //   2. Call self.frame_id().causal_record_event(frame_id, tag, cause).
        //   3. Store the returned event_id into __row.last_causal_event_id.
        //   4. Call self.frame_id().update(__row.clone()) to persist.
        //   5. Write the {Name}ContextTransition row using causal_event_id.
        //
        // BUG-001 wasm32 fix: `use spacetimedb::Table as _;` inside each body.
        // -------------------------------------------------------------------
        const _: () = {
            /// FNV-1a 128-bit hash of the ordered ref-set (frame content fingerprint).
            ///
            /// Same inputs → same hash. Used for refresh short-circuit: if the
            /// re-assembled candidate ref-set produces the same hash as the stored
            /// `content_hash`, no item churn is needed.
            #[inline]
            fn __fnv1a_content_hash(refs: &[(u64, u8)]) -> u128 {
                const FNV_OFFSET: u128 = 144_066_263_297_769_815_596_495_104_897_856_069_120u128;
                const FNV_PRIME: u128 = 309_485_009_821_345_068_724_781_371u128;
                let mut h = FNV_OFFSET;
                for &(ref_id, ref_kind) in refs {
                    for byte in ref_id.to_le_bytes() {
                        h ^= byte as u128;
                        h = h.wrapping_mul(FNV_PRIME);
                    }
                    h ^= ref_kind as u128;
                    h = h.wrapping_mul(FNV_PRIME);
                }
                h
            }

            impl #trait_name for #tablehandle_ident {

                fn assemble(
                    &self,
                    mut __row: #name,
                    __candidates: Vec<::spacetimedb_context::types::Candidate>,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_context::error::ContextError> {
                    use spacetimedb::Table as _;

                    // MEDIUM-3: guard empty candidates BEFORE inserting any row
                    // to avoid an orphaned frame stuck in Assembling.
                    if __candidates.is_empty() {
                        return Err(::spacetimedb_context::error::ContextError::NoCandidates);
                    }

                    // Force lifecycle invariants.
                    __row.status = ::spacetimedb_context::types::ContextStatus::Assembling as u8;
                    __row.last_causal_event_id = None;
                    __row.consumed_items = 0;
                    __row.consumed_bytes = 0;
                    __row.version = 0;

                    // Apply default budget fields if zero.
                    if __row.budget_max_items == 0 {
                        __row.budget_max_items = #default_max_items;
                    }
                    if __row.budget_max_bytes == 0 {
                        __row.budget_max_bytes = #default_max_bytes;
                    }
                    if __row.budget_max_tokens_est == 0 {
                        __row.budget_max_tokens_est = #default_max_tokens_est;
                    }
                    if __row.token_divisor == 0 {
                        __row.token_divisor = #default_token_divisor;
                    }

                    // Insert row (auto-inc fills frame_id).
                    let mut __inserted = <#tablehandle_ident as spacetimedb::Table>::insert(self, __row);
                    let __frame_id = __inserted.frame_id;

                    // HIGH-4: set root_id = frame_id for root frames right after insert.
                    __inserted.root_id = __frame_id;
                    self.frame_id().update(__inserted.clone());

                    // Phase 2: run the deterministic budget walk.
                    let __budget = ::spacetimedb_context::types::BudgetSpec {
                        max_items: __inserted.budget_max_items,
                        max_bytes: __inserted.budget_max_bytes,
                        max_tokens_est: __inserted.budget_max_tokens_est,
                        token_divisor: __inserted.token_divisor,
                    };
                    let (__selected, _) = ::spacetimedb_context::budget::budget_walk(
                        &__candidates,
                        &__budget,
                    )?;

                    // Compute content_hash (FNV-1a over sorted ref-set for reproducibility).
                    // Sort by (ref_id ASC, ref_kind ASC) so hash is stable across DB scan orders.
                    let mut __ref_set: Vec<(u64, u8)> = __selected
                        .iter()
                        .map(|it| (it.ref_id, it.ref_kind))
                        .collect();
                    __ref_set.sort_unstable();
                    let __hash = __fnv1a_content_hash(&__ref_set);
                    let mut __consumed_items: u32 = 0;
                    let mut __consumed_bytes: u64 = 0;

                    // Insert Hot item rows and collect auto-inc item_ids for birth transitions.
                    // EVAL-035: birth transition rows are written after the event_id is known,
                    // so we collect item_ids here and write the rows after stamping ASSEMBLED.
                    let mut __born_item_ids: Vec<u64> = Vec::with_capacity(__selected.len());
                    for __item in &__selected {
                        __consumed_items += 1;
                        __consumed_bytes = __consumed_bytes.saturating_add(__item.bytes as u64);
                        let __iid = __sidecars.insert_item(#item_struct {
                            item_id: 0, // auto-inc
                            frame_id: __frame_id,
                            ref_kind: __item.ref_kind,
                            ref_id: __item.ref_id,
                            tier: ::spacetimedb_context::types::Tier::Hot as u8,
                            summary_ref_id: None,
                            score_bps: __item.score_bps,
                            axis: __item.axis,
                            bytes: __item.bytes,
                            surfaced_count: 1,
                            contributed_count: 0,
                            position: __item.position,
                            reason: String::from("assembled"),
                        });
                        __born_item_ids.push(__iid);
                    }

                    // M-02: validate Assembling→Built arc BEFORE stamping any CMT event,
                    // so no event is emitted if the transition is illegal.
                    let __from_status = __inserted.status;
                    let __from = ::spacetimedb_context::types::ContextStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_context::error::ContextError::InvalidStatus(__from_status))?;
                    ::spacetimedb_context::lifecycle::transition(
                        __from,
                        ::spacetimedb_context::types::ContextStatus::Built,
                    )?;

                    __inserted.status = ::spacetimedb_context::types::ContextStatus::Built as u8;
                    __inserted.consumed_items = __consumed_items;
                    __inserted.consumed_bytes = __consumed_bytes;
                    __inserted.content_hash = __hash;
                    // HIGH-4: use now_micros from created_at (caller sets it; use the real stamp).
                    __inserted.updated_at = __inserted.created_at;

                    // FAB-004: stamp CONTEXT_ASSEMBLED_EVENT now that the arc is validated;
                    // cause = None (first event on this frame's chain).
                    #assemble_cmt

                    // EVAL-035: write birth transition rows for every assembled item.
                    // Each item gets a per-item transition row (from_tier=Hot, to_tier=Hot,
                    // reason="born") at the ASSEMBLED event. This is the birth record that
                    // reconstruct_tiers_at uses to decide whether an item existed at replay time.
                    for __born_iid in &__born_item_ids {
                        __sidecars.record_transition(#transition_struct {
                            transition_id: 0,
                            frame_id: __frame_id,
                            from_status: ::spacetimedb_context::types::ContextStatus::Assembling as u8,
                            to_status: ::spacetimedb_context::types::ContextStatus::Built as u8,
                            causal_event_id: __assembled_event_id,
                            items_delta: 1,
                            bytes_delta: 0,
                            at: __inserted.updated_at,
                            reason: String::from("born"),
                            item_id: Some(*__born_iid),
                            from_tier: ::spacetimedb_context::types::Tier::Hot as u8,
                            to_tier: ::spacetimedb_context::types::Tier::Hot as u8,
                        });
                    }

                    // FAB-004: stamp CONTEXT_BUILT_EVENT chained to assembled event.
                    #built_cmt

                    // Transition row: records Built status + zero deltas (initial assembly).
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0, // auto-inc
                        frame_id: __frame_id,
                        from_status: ::spacetimedb_context::types::ContextStatus::Assembling as u8,
                        to_status: ::spacetimedb_context::types::ContextStatus::Built as u8,
                        causal_event_id: __built_event_id,
                        items_delta: __consumed_items as i32,
                        bytes_delta: __consumed_bytes as i64,
                        at: __inserted.updated_at,
                        reason: String::from("assembled"),
                        item_id: None,
                        from_tier: 0,
                        to_tier: 0,
                    });
                    Ok(__inserted)
                }

                fn expand_budget(
                    &self,
                    __frame_id: u64,
                    __new_max_items: u32,
                    __new_max_bytes: u64,
                    __candidates: Vec<::spacetimedb_context::types::Candidate>,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_context::error::ContextError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.frame_id().find(__frame_id) else {
                        return Err(::spacetimedb_context::error::ContextError::NotFound(__frame_id));
                    };

                    // Guard: frame must be in Built or Active status.
                    let __cur_status = ::spacetimedb_context::types::ContextStatus::from_u8(__row.status)
                        .ok_or(::spacetimedb_context::error::ContextError::InvalidStatus(__row.status))?;
                    if !matches!(__cur_status,
                        ::spacetimedb_context::types::ContextStatus::Built |
                        ::spacetimedb_context::types::ContextStatus::Active
                    ) {
                        return Err(::spacetimedb_context::error::ContextError::IllegalTransition {
                            from: __row.status,
                            to: __row.status,
                        });
                    }

                    // Read old items. The delta is computed vs the old Hot count/bytes.
                    let __old = __sidecars.items_for_frame(__frame_id);
                    let __old_hot_count: i32 = __old.iter()
                        .filter(|it| it.tier == ::spacetimedb_context::types::Tier::Hot as u8)
                        .count() as i32;
                    let __old_hot_bytes: i64 = __old.iter()
                        .filter(|it| it.tier == ::spacetimedb_context::types::Tier::Hot as u8)
                        .map(|it| it.bytes as i64)
                        .sum();

                    // Update budget ceilings.
                    __row.budget_max_items = __new_max_items;
                    __row.budget_max_bytes = __new_max_bytes;
                    __row.updated_at = __now_micros;

                    // Re-walk the budget with the new ceilings.
                    let __budget = ::spacetimedb_context::types::BudgetSpec {
                        max_items: __row.budget_max_items,
                        max_bytes: __row.budget_max_bytes,
                        max_tokens_est: __row.budget_max_tokens_est,
                        token_divisor: __row.token_divisor,
                    };
                    let (__selected, _) = ::spacetimedb_context::budget::budget_walk(
                        &__candidates,
                        &__budget,
                    )?;

                    // AUD3-001: PROMOTE-IN-PLACE. Build a sorted lookup of selected candidates
                    // by ref_id (wasm-safe; no HashMap). This preserves item_ids for existing
                    // rows so `replay` at a pre-expand event_id sees the same item_id.
                    //
                    // Rules per existing item:
                    //   - ref_id in selected AND tier==Hot: update score/position/bytes in-place.
                    //   - ref_id in selected AND tier!=Hot: promote to Hot in-place (item_id kept).
                    //   - ref_id NOT in selected AND tier==Hot: delete (fell out of budget).
                    //   - ref_id NOT in selected AND tier!=Hot: leave untouched (still recoverable).
                    // For each selected ref_id with NO existing row: insert a fresh Hot row.
                    let mut __ref_set: Vec<(u64, u8)> = __selected.iter().map(|it| (it.ref_id, it.ref_kind)).collect();
                    __ref_set.sort_unstable(); // for content_hash determinism
                    let __new_hash = __fnv1a_content_hash(&__ref_set);

                    // Build a sorted index of (ref_id -> &SelectedItem) for O(log N) lookup.
                    // `__selected` is Vec<SelectedItem> (budget_walk output), not Vec<Candidate>.
                    let mut __sel_sorted: Vec<&::spacetimedb_context::types::SelectedItem> = __selected.iter().collect();
                    __sel_sorted.sort_by_key(|s| s.ref_id);

                    // Track which ref_ids were handled by updating an existing row.
                    // We'll need to insert fresh rows for the rest.
                    let mut __handled_ref_ids: Vec<u64> = Vec::new();

                    for __it in __old.iter() {
                        // Binary search for this item's ref_id in the selected set.
                        let __sel_match = __sel_sorted.binary_search_by_key(&__it.ref_id, |s| s.ref_id)
                            .ok()
                            .map(|i| __sel_sorted[i]);

                        if let Some(__sel) = __sel_match {
                            // This ref is re-selected: promote/update in-place to preserve item_id.
                            let mut __updated = __it.clone();
                            __updated.tier = ::spacetimedb_context::types::Tier::Hot as u8;
                            __updated.summary_ref_id = None;
                            __updated.score_bps = __sel.score_bps;
                            __updated.axis = __sel.axis;
                            __updated.bytes = __sel.bytes;
                            __updated.position = __sel.position;
                            __updated.reason = String::from("expanded");
                            __sidecars.update_item(__updated);
                            __handled_ref_ids.push(__it.ref_id);
                        } else if __it.tier == ::spacetimedb_context::types::Tier::Hot as u8 {
                            // Was Hot, not re-selected: fell out of budget — delete.
                            __sidecars.delete_item(__it.item_id);
                        }
                        // else: Warm/Cold, not re-selected — leave untouched (recoverable).
                    }

                    // Insert fresh Hot rows for selected refs that had no existing row.
                    // Collect item_ids for birth transitions (EVAL-035).
                    let mut __new_count: i32 = 0;
                    let mut __new_bytes: i64 = 0;
                    let mut __new_item_ids: Vec<u64> = Vec::new();
                    for __item in &__selected {
                        __new_count += 1;
                        __new_bytes += __item.bytes as i64;
                        if !__handled_ref_ids.contains(&__item.ref_id) {
                            let __iid = __sidecars.insert_item(#item_struct {
                                item_id: 0,
                                frame_id: __frame_id,
                                ref_kind: __item.ref_kind,
                                ref_id: __item.ref_id,
                                tier: ::spacetimedb_context::types::Tier::Hot as u8,
                                summary_ref_id: None,
                                score_bps: __item.score_bps,
                                axis: __item.axis,
                                bytes: __item.bytes,
                                surfaced_count: 1,
                                contributed_count: 0,
                                position: __item.position,
                                reason: String::from("expanded"),
                            });
                            __new_item_ids.push(__iid);
                        }
                    }

                    let __items_delta = __new_count - __old_hot_count;
                    let __bytes_delta = __new_bytes - __old_hot_bytes;
                    let __consumed_items = __new_count as u32;
                    let __consumed_bytes = __new_bytes.max(0) as u64;

                    __row.consumed_items = __consumed_items;
                    __row.consumed_bytes = __consumed_bytes;
                    __row.content_hash = __new_hash;
                    __row.updated_at = __now_micros;

                    #expand_cmt

                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        frame_id: __frame_id,
                        from_status: __row.status,
                        to_status: __row.status,
                        causal_event_id: __event_id,
                        items_delta: __items_delta,
                        bytes_delta: __bytes_delta,
                        at: __now_micros,
                        reason: String::from("expanded"),
                        item_id: None,
                        from_tier: 0,
                        to_tier: 0,
                    });

                    // EVAL-035: write birth transition rows for genuinely-new items inserted
                    // during expand (not promote-in-place). Only new inserts need birth rows;
                    // existing rows that were promoted in-place already have their birth from assemble.
                    for __born_iid in &__new_item_ids {
                        __sidecars.record_transition(#transition_struct {
                            transition_id: 0,
                            frame_id: __frame_id,
                            from_status: __row.status,
                            to_status: __row.status,
                            causal_event_id: __event_id,
                            items_delta: 1,
                            bytes_delta: 0,
                            at: __now_micros,
                            reason: String::from("born"),
                            item_id: Some(*__born_iid),
                            from_tier: ::spacetimedb_context::types::Tier::Hot as u8,
                            to_tier: ::spacetimedb_context::types::Tier::Hot as u8,
                        });
                    }

                    Ok(__row)
                }

                fn contract_budget(
                    &self,
                    __frame_id: u64,
                    __new_max_items: u32,
                    __new_max_bytes: u64,
                    __candidates: Vec<::spacetimedb_context::types::Candidate>,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_context::error::ContextError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.frame_id().find(__frame_id) else {
                        return Err(::spacetimedb_context::error::ContextError::NotFound(__frame_id));
                    };

                    // Guard: frame must be in Built or Active status.
                    let __cur_status = ::spacetimedb_context::types::ContextStatus::from_u8(__row.status)
                        .ok_or(::spacetimedb_context::error::ContextError::InvalidStatus(__row.status))?;
                    if !matches!(__cur_status,
                        ::spacetimedb_context::types::ContextStatus::Built |
                        ::spacetimedb_context::types::ContextStatus::Active
                    ) {
                        return Err(::spacetimedb_context::error::ContextError::IllegalTransition {
                            from: __row.status,
                            to: __row.status,
                        });
                    }

                    // Read old items. The delta is computed vs the old Hot count/bytes.
                    let __old = __sidecars.items_for_frame(__frame_id);
                    let __old_hot_count: i32 = __old.iter()
                        .filter(|it| it.tier == ::spacetimedb_context::types::Tier::Hot as u8)
                        .count() as i32;
                    let __old_hot_bytes: i64 = __old.iter()
                        .filter(|it| it.tier == ::spacetimedb_context::types::Tier::Hot as u8)
                        .map(|it| it.bytes as i64)
                        .sum();

                    __row.budget_max_items = __new_max_items;
                    __row.budget_max_bytes = __new_max_bytes;
                    __row.updated_at = __now_micros;

                    let __budget = ::spacetimedb_context::types::BudgetSpec {
                        max_items: __row.budget_max_items,
                        max_bytes: __row.budget_max_bytes,
                        max_tokens_est: __row.budget_max_tokens_est,
                        token_divisor: __row.token_divisor,
                    };
                    let (__selected, _) = ::spacetimedb_context::budget::budget_walk(
                        &__candidates,
                        &__budget,
                    )?;

                    // AUD3-001: PROMOTE-IN-PLACE (same semantics as expand_budget).
                    // Selected refs that already have a row are updated in-place (item_id kept).
                    // Hot refs not re-selected are deleted (contracted out of budget).
                    // Warm/Cold refs not re-selected are left untouched (recoverable).
                    let mut __ref_set: Vec<(u64, u8)> = __selected.iter().map(|it| (it.ref_id, it.ref_kind)).collect();
                    __ref_set.sort_unstable(); // for content_hash determinism
                    let __new_hash = __fnv1a_content_hash(&__ref_set);

                    // Build a sorted index of (ref_id -> &SelectedItem) for O(log N) lookup.
                    // `__selected` is Vec<SelectedItem> (budget_walk output), not Vec<Candidate>.
                    let mut __sel_sorted: Vec<&::spacetimedb_context::types::SelectedItem> = __selected.iter().collect();
                    __sel_sorted.sort_by_key(|s| s.ref_id);

                    let mut __handled_ref_ids: Vec<u64> = Vec::new();

                    for __it in __old.iter() {
                        let __sel_match = __sel_sorted.binary_search_by_key(&__it.ref_id, |s| s.ref_id)
                            .ok()
                            .map(|i| __sel_sorted[i]);

                        if let Some(__sel) = __sel_match {
                            let mut __updated = __it.clone();
                            __updated.tier = ::spacetimedb_context::types::Tier::Hot as u8;
                            __updated.summary_ref_id = None;
                            __updated.score_bps = __sel.score_bps;
                            __updated.axis = __sel.axis;
                            __updated.bytes = __sel.bytes;
                            __updated.position = __sel.position;
                            __updated.reason = String::from("contracted");
                            __sidecars.update_item(__updated);
                            __handled_ref_ids.push(__it.ref_id);
                        } else if __it.tier == ::spacetimedb_context::types::Tier::Hot as u8 {
                            // Hot ref no longer fits the tighter budget — delete.
                            __sidecars.delete_item(__it.item_id);
                        }
                        // else: Warm/Cold, not re-selected — leave untouched (recoverable).
                    }

                    // Insert fresh Hot rows for selected refs that had no existing row.
                    // Collect item_ids for birth transitions (EVAL-035).
                    let mut __new_count: i32 = 0;
                    let mut __new_bytes: i64 = 0;
                    let mut __new_item_ids: Vec<u64> = Vec::new();
                    for __item in &__selected {
                        __new_count += 1;
                        __new_bytes += __item.bytes as i64;
                        if !__handled_ref_ids.contains(&__item.ref_id) {
                            let __iid = __sidecars.insert_item(#item_struct {
                                item_id: 0,
                                frame_id: __frame_id,
                                ref_kind: __item.ref_kind,
                                ref_id: __item.ref_id,
                                tier: ::spacetimedb_context::types::Tier::Hot as u8,
                                summary_ref_id: None,
                                score_bps: __item.score_bps,
                                axis: __item.axis,
                                bytes: __item.bytes,
                                surfaced_count: 1,
                                contributed_count: 0,
                                position: __item.position,
                                reason: String::from("contracted"),
                            });
                            __new_item_ids.push(__iid);
                        }
                    }

                    let __items_delta = __new_count - __old_hot_count;
                    let __bytes_delta = __new_bytes - __old_hot_bytes;
                    let __consumed_items = __new_count as u32;
                    let __consumed_bytes = __new_bytes.max(0) as u64;

                    __row.consumed_items = __consumed_items;
                    __row.consumed_bytes = __consumed_bytes;
                    __row.content_hash = __new_hash;
                    __row.updated_at = __now_micros;

                    #contract_cmt

                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        frame_id: __frame_id,
                        from_status: __row.status,
                        to_status: __row.status,
                        causal_event_id: __event_id,
                        items_delta: __items_delta,
                        bytes_delta: __bytes_delta,
                        at: __now_micros,
                        reason: String::from("contracted"),
                        item_id: None,
                        from_tier: 0,
                        to_tier: 0,
                    });

                    // EVAL-035: birth transitions for genuinely-new items inserted during contract.
                    for __born_iid in &__new_item_ids {
                        __sidecars.record_transition(#transition_struct {
                            transition_id: 0,
                            frame_id: __frame_id,
                            from_status: __row.status,
                            to_status: __row.status,
                            causal_event_id: __event_id,
                            items_delta: 1,
                            bytes_delta: 0,
                            at: __now_micros,
                            reason: String::from("born"),
                            item_id: Some(*__born_iid),
                            from_tier: ::spacetimedb_context::types::Tier::Hot as u8,
                            to_tier: ::spacetimedb_context::types::Tier::Hot as u8,
                        });
                    }

                    Ok(__row)
                }

                fn compact(
                    &self,
                    __frame_id: u64,
                    __warm_summary_refs: Vec<u64>,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_context::error::ContextError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.frame_id().find(__frame_id) else {
                        return Err(::spacetimedb_context::error::ContextError::NotFound(__frame_id));
                    };
                    let __from_status = __row.status;
                    let __from = ::spacetimedb_context::types::ContextStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_context::error::ContextError::InvalidStatus(__from_status))?;

                    // Arc 1: Built|Active → Compacting
                    ::spacetimedb_context::lifecycle::transition(
                        __from,
                        ::spacetimedb_context::types::ContextStatus::Compacting,
                    )?;
                    __row.status = ::spacetimedb_context::types::ContextStatus::Compacting as u8;
                    __row.updated_at = __now_micros;
                    self.frame_id().update(__row.clone());

                    // Read current items and run plan_compaction.
                    let __items_raw = __sidecars.items_for_frame(__frame_id);
                    // Convert to SelectedItem for the pure logic fn.
                    let __items_si: Vec<::spacetimedb_context::types::SelectedItem> = __items_raw
                        .iter()
                        .map(|it| ::spacetimedb_context::types::SelectedItem {
                            ref_kind: it.ref_kind,
                            ref_id: it.ref_id,
                            score_bps: it.score_bps,
                            axis: it.axis,
                            bytes: it.bytes,
                            tier: it.tier,
                            position: it.position,
                        })
                        .collect();
                    let __budget = ::spacetimedb_context::types::BudgetSpec {
                        max_items: __row.budget_max_items,
                        max_bytes: __row.budget_max_bytes,
                        max_tokens_est: __row.budget_max_tokens_est,
                        token_divisor: __row.token_divisor,
                    };
                    let __plan = ::spacetimedb_context::compaction::plan_compaction(
                        &__items_si,
                        &__budget,
                    );

                    // Apply tier moves on real item rows.
                    // KEYSTONE: write a per-item transition row for each demotion
                    // so reconstruct_tiers_at can replay the compaction.
                    // Collect per-item rows to write after we know the event_id.
                    let mut __per_item_rows: Vec<(u64, u8, u8, u32)> = Vec::new(); // (item_id, from_tier, to_tier, bytes)

                    for (__warm_pos, &idx) in __plan.to_warm.iter().enumerate() {
                        let mut __item = __items_raw[idx].clone();
                        let __from_tier = __item.tier;
                        __item.tier = ::spacetimedb_context::types::Tier::Warm as u8;
                        // Apply summary_ref_id if supplied (warm_summary_refs is
                        // parallel to plan.to_warm in position order).
                        if let Some(&__sref) = __warm_summary_refs.get(__warm_pos) {
                            __item.summary_ref_id = Some(__sref);
                        }
                        __item.reason = String::from("compacted-warm");
                        __per_item_rows.push((__item.item_id, __from_tier, ::spacetimedb_context::types::Tier::Warm as u8, __items_raw[idx].bytes));
                        __sidecars.update_item(__item);
                    }
                    for &idx in &__plan.to_cold {
                        let mut __item = __items_raw[idx].clone();
                        let __from_tier = __item.tier;
                        __item.tier = ::spacetimedb_context::types::Tier::Cold as u8;
                        __item.reason = String::from("compacted-cold");
                        __per_item_rows.push((__item.item_id, __from_tier, ::spacetimedb_context::types::Tier::Cold as u8, __items_raw[idx].bytes));
                        __sidecars.update_item(__item);
                    }

                    // Recompute ledger: only Hot items remain.
                    let mut __new_consumed_items: u32 = 0;
                    let mut __new_consumed_bytes: u64 = 0;
                    for &idx in &__plan.keep_hot {
                        __new_consumed_items += 1;
                        __new_consumed_bytes = __new_consumed_bytes.saturating_add(__items_raw[idx].bytes as u64);
                    }

                    // Recompute content_hash over remaining Hot set.
                    // Sort by (ref_id ASC, ref_kind ASC) for a stable hash across scan orders.
                    let mut __hot_refs: Vec<(u64, u8)> = __plan.keep_hot
                        .iter()
                        .map(|&i| (__items_raw[i].ref_id, __items_raw[i].ref_kind))
                        .collect();
                    __hot_refs.sort_unstable();
                    let __new_hash = __fnv1a_content_hash(&__hot_refs);

                    // Arc 2: Compacting → Built
                    ::spacetimedb_context::lifecycle::transition(
                        ::spacetimedb_context::types::ContextStatus::Compacting,
                        ::spacetimedb_context::types::ContextStatus::Built,
                    )?;

                    __row.status = ::spacetimedb_context::types::ContextStatus::Built as u8;
                    __row.consumed_items = __new_consumed_items;
                    __row.consumed_bytes = __new_consumed_bytes;
                    __row.content_hash = __new_hash;
                    __row.version = __row.version.saturating_add(1);
                    __row.updated_at = __now_micros;

                    #compact_cmt

                    // Frame-level status transition row.
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        frame_id: __frame_id,
                        from_status: __from_status,
                        to_status: ::spacetimedb_context::types::ContextStatus::Built as u8,
                        causal_event_id: __event_id,
                        items_delta: __plan.items_delta,
                        bytes_delta: __plan.bytes_delta,
                        at: __now_micros,
                        reason: String::from("compacted"),
                        item_id: None,
                        from_tier: 0,
                        to_tier: 0,
                    });
                    // KEYSTONE: per-item tier transition rows (one per demoted item).
                    // bytes_delta carries the actual byte impact of each demotion.
                    for (__iid, __ft, __tt, __item_bytes) in __per_item_rows {
                        __sidecars.record_transition(#transition_struct {
                            transition_id: 0,
                            frame_id: __frame_id,
                            from_status: __from_status,
                            to_status: ::spacetimedb_context::types::ContextStatus::Built as u8,
                            causal_event_id: __event_id,
                            items_delta: -1,
                            bytes_delta: -(__item_bytes as i64),
                            at: __now_micros,
                            reason: String::from("compacted-item"),
                            item_id: Some(__iid),
                            from_tier: __ft,
                            to_tier: __tt,
                        });
                    }
                    Ok(__row)
                }

                fn mark_stale(
                    &self,
                    __frame_id: u64,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_context::error::ContextError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.frame_id().find(__frame_id) else {
                        return Err(::spacetimedb_context::error::ContextError::NotFound(__frame_id));
                    };
                    let __from_status = __row.status;
                    let __from = ::spacetimedb_context::types::ContextStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_context::error::ContextError::InvalidStatus(__from_status))?;
                    ::spacetimedb_context::lifecycle::transition(
                        __from,
                        ::spacetimedb_context::types::ContextStatus::Stale,
                    )?;
                    __row.status = ::spacetimedb_context::types::ContextStatus::Stale as u8;
                    __row.updated_at = __now_micros;
                    #stale_cmt
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        frame_id: __frame_id,
                        from_status: __from_status,
                        to_status: ::spacetimedb_context::types::ContextStatus::Stale as u8,
                        causal_event_id: __event_id,
                        items_delta: 0,
                        bytes_delta: 0,
                        at: __now_micros,
                        reason: String::from("stale"),
                        item_id: None,
                        from_tier: 0,
                        to_tier: 0,
                    });
                    Ok(__row)
                }

                fn refresh(
                    &self,
                    __frame_id: u64,
                    __candidates: Vec<::spacetimedb_context::types::Candidate>,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_context::error::ContextError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.frame_id().find(__frame_id) else {
                        return Err(::spacetimedb_context::error::ContextError::NotFound(__frame_id));
                    };
                    let __from_status = __row.status;
                    let __from = ::spacetimedb_context::types::ContextStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_context::error::ContextError::InvalidStatus(__from_status))?;

                    // Arc 1: Stale → Refreshing
                    ::spacetimedb_context::lifecycle::transition(
                        __from,
                        ::spacetimedb_context::types::ContextStatus::Refreshing,
                    )?;
                    __row.status = ::spacetimedb_context::types::ContextStatus::Refreshing as u8;
                    __row.updated_at = __now_micros;
                    self.frame_id().update(__row.clone());

                    // Compute candidate ref-set hash.
                    let __budget = ::spacetimedb_context::types::BudgetSpec {
                        max_items: __row.budget_max_items,
                        max_bytes: __row.budget_max_bytes,
                        max_tokens_est: __row.budget_max_tokens_est,
                        token_divisor: __row.token_divisor,
                    };
                    let (__selected, _) = ::spacetimedb_context::budget::budget_walk(
                        &__candidates,
                        &__budget,
                    )?;
                    let mut __candidate_refs: Vec<(u64, u8)> = __selected.iter().map(|it| (it.ref_id, it.ref_kind)).collect();
                    __candidate_refs.sort_unstable();
                    let __new_hash = __fnv1a_content_hash(&__candidate_refs);

                    let __items_delta: i32;
                    let __bytes_delta: i64;
                    // EVAL-035: collect item_ids for birth transitions (only if full refresh runs).
                    let mut __refresh_item_ids: Vec<u64> = Vec::new();

                    if __new_hash == __row.content_hash {
                        // Content-hash short-circuit: no item churn needed.
                        __items_delta = 0;
                        __bytes_delta = 0;
                    } else {
                        // Full refresh: delete old Hot items and insert new ones.
                        let __old_items = __sidecars.items_for_frame(__frame_id);
                        let __old_hot_bytes: u64 = __old_items.iter()
                            .filter(|it| it.tier == ::spacetimedb_context::types::Tier::Hot as u8)
                            .map(|it| it.bytes as u64)
                            .sum();
                        let __old_hot_count: i32 = __old_items.iter()
                            .filter(|it| it.tier == ::spacetimedb_context::types::Tier::Hot as u8)
                            .count() as i32;

                        // Delete old Hot items (evict by item_id).
                        for __item in __old_items.iter().filter(|it| it.tier == ::spacetimedb_context::types::Tier::Hot as u8) {
                            __sidecars.delete_item(__item.item_id);
                        }

                        let mut __new_bytes: u64 = 0;
                        let mut __new_count: i32 = 0;
                        for __item in &__selected {
                            __new_bytes = __new_bytes.saturating_add(__item.bytes as u64);
                            __new_count += 1;
                            let __iid = __sidecars.insert_item(#item_struct {
                                item_id: 0,
                                frame_id: __frame_id,
                                ref_kind: __item.ref_kind,
                                ref_id: __item.ref_id,
                                tier: ::spacetimedb_context::types::Tier::Hot as u8,
                                summary_ref_id: None,
                                score_bps: __item.score_bps,
                                axis: __item.axis,
                                bytes: __item.bytes,
                                surfaced_count: 1,
                                contributed_count: 0,
                                position: __item.position,
                                reason: String::from("refreshed"),
                            });
                            __refresh_item_ids.push(__iid);
                        }

                        __items_delta = __new_count - __old_hot_count;
                        __bytes_delta = __new_bytes as i64 - __old_hot_bytes as i64;

                        __row.consumed_items = __new_count as u32;
                        __row.consumed_bytes = __new_bytes;
                        __row.content_hash = __new_hash;
                    }

                    // Arc 2: Refreshing → Built
                    ::spacetimedb_context::lifecycle::transition(
                        ::spacetimedb_context::types::ContextStatus::Refreshing,
                        ::spacetimedb_context::types::ContextStatus::Built,
                    )?;
                    __row.status = ::spacetimedb_context::types::ContextStatus::Built as u8;
                    __row.version = __row.version.saturating_add(1);
                    __row.updated_at = __now_micros;

                    #refresh_cmt

                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        frame_id: __frame_id,
                        from_status: __from_status,
                        to_status: ::spacetimedb_context::types::ContextStatus::Built as u8,
                        causal_event_id: __event_id,
                        items_delta: __items_delta,
                        bytes_delta: __bytes_delta,
                        at: __now_micros,
                        reason: String::from("refreshed"),
                        item_id: None,
                        from_tier: 0,
                        to_tier: 0,
                    });

                    // EVAL-035: birth transitions for items inserted during a full refresh.
                    // Short-circuit path writes no items so __refresh_item_ids is empty.
                    for __born_iid in &__refresh_item_ids {
                        __sidecars.record_transition(#transition_struct {
                            transition_id: 0,
                            frame_id: __frame_id,
                            from_status: __from_status,
                            to_status: ::spacetimedb_context::types::ContextStatus::Built as u8,
                            causal_event_id: __event_id,
                            items_delta: 1,
                            bytes_delta: 0,
                            at: __now_micros,
                            reason: String::from("born"),
                            item_id: Some(*__born_iid),
                            from_tier: ::spacetimedb_context::types::Tier::Hot as u8,
                            to_tier: ::spacetimedb_context::types::Tier::Hot as u8,
                        });
                    }

                    Ok(__row)
                }

                fn fork(
                    &self,
                    __frame_id: u64,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<(#name, #name), ::spacetimedb_context::error::ContextError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.frame_id().find(__frame_id) else {
                        return Err(::spacetimedb_context::error::ContextError::NotFound(__frame_id));
                    };
                    let __from_status = __row.status;
                    let __from = ::spacetimedb_context::types::ContextStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_context::error::ContextError::InvalidStatus(__from_status))?;
                    ::spacetimedb_context::lifecycle::transition(
                        __from,
                        ::spacetimedb_context::types::ContextStatus::Forked,
                    )?;

                    // Transition parent to Forked.
                    __row.status = ::spacetimedb_context::types::ContextStatus::Forked as u8;
                    __row.updated_at = __now_micros;
                    #fork_cmt

                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        frame_id: __frame_id,
                        from_status: __from_status,
                        to_status: ::spacetimedb_context::types::ContextStatus::Forked as u8,
                        causal_event_id: __event_id,
                        items_delta: 0,
                        bytes_delta: 0,
                        at: __now_micros,
                        reason: String::from("forked-parent"),
                        item_id: None,
                        from_tier: 0,
                        to_tier: 0,
                    });

                    // Insert child frame with Built status, parent_id = frame_id,
                    // root_id = parent's root_id.
                    let mut __child = __row.clone();
                    __child.frame_id = 0; // auto-inc
                    __child.parent_id = Some(__frame_id);
                    __child.root_id = __row.root_id;
                    __child.status = ::spacetimedb_context::types::ContextStatus::Built as u8;
                    __child.last_causal_event_id = None;
                    __child.created_at = __now_micros;
                    __child.updated_at = __now_micros;
                    __child.version = 0;

                    let __child_inserted = <#tablehandle_ident as spacetimedb::Table>::insert(self, __child);

                    // Copy all parent item rows to the child (SPEC §4: child inherits parent items).
                    // Each clone gets item_id=0 (auto-inc) and frame_id=child's real frame_id.
                    // All tiers (Hot/Warm/Cold) are preserved as-is.
                    // EVAL-035: collect new child item_ids for birth transitions.
                    let __parent_items = __sidecars.items_for_frame(__frame_id);
                    let mut __child_item_ids: Vec<u64> = Vec::with_capacity(__parent_items.len());
                    for __parent_item in &__parent_items {
                        let mut __child_item = __parent_item.clone();
                        __child_item.item_id = 0; // auto-inc
                        __child_item.frame_id = __child_inserted.frame_id;
                        let __ciid = __sidecars.insert_item(__child_item);
                        __child_item_ids.push(__ciid);
                    }

                    // AUD2-004: stamp CONTEXT_ASSEMBLED_EVENT (base+0) on the CHILD's own chain
                    // so it has a proper causal genesis (not an empty chain). cause = None
                    // because this is the first event on the child's independent chain.
                    let __child_frame_id = __child_inserted.frame_id;
                    let mut __child_final = __child_inserted.clone();
                    #fork_child_cmt

                    // Write a genesis transition row on the child's chain:
                    // from_status=Assembling→to_status=Built mirrors how assemble() records itself.
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        frame_id: __child_frame_id,
                        from_status: ::spacetimedb_context::types::ContextStatus::Assembling as u8,
                        to_status: ::spacetimedb_context::types::ContextStatus::Built as u8,
                        causal_event_id: __child_genesis_event_id,
                        items_delta: __parent_items.len() as i32,
                        bytes_delta: __parent_items.iter().map(|it| it.bytes as i64).sum(),
                        at: __now_micros,
                        reason: String::from("forked-child-genesis"),
                        item_id: None,
                        from_tier: 0,
                        to_tier: 0,
                    });

                    // EVAL-035: write birth transition rows for each child item at the child's
                    // genesis event. This makes the child frame independently replayable
                    // without relying on the parent's history.
                    //
                    // AUD5-001: the birth row must record the item's ACTUAL inherited tier — a
                    // Warm/Cold parent item is born Warm/Cold in the child, NOT Hot — otherwise
                    // `replay(child, genesis)` would reconstruct its tier as Hot while the item row
                    // says Warm/Cold. `__child_item_ids` is 1:1 with `__parent_items` (same insertion
                    // order), so zip pairs each new child id to the parent item it was copied from.
                    for (__ciid, __pitem) in __child_item_ids.iter().zip(__parent_items.iter()) {
                        __sidecars.record_transition(#transition_struct {
                            transition_id: 0,
                            frame_id: __child_frame_id,
                            from_status: ::spacetimedb_context::types::ContextStatus::Assembling as u8,
                            to_status: ::spacetimedb_context::types::ContextStatus::Built as u8,
                            causal_event_id: __child_genesis_event_id,
                            items_delta: 1,
                            bytes_delta: __pitem.bytes as i64,
                            at: __now_micros,
                            reason: String::from("born"),
                            item_id: Some(*__ciid),
                            from_tier: __pitem.tier,
                            to_tier: __pitem.tier,
                        });
                    }

                    Ok((__row, __child_final))
                }

                fn archive(
                    &self,
                    __frame_id: u64,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_context::error::ContextError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.frame_id().find(__frame_id) else {
                        return Err(::spacetimedb_context::error::ContextError::NotFound(__frame_id));
                    };
                    let __from_status = __row.status;
                    let __from = ::spacetimedb_context::types::ContextStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_context::error::ContextError::InvalidStatus(__from_status))?;
                    ::spacetimedb_context::lifecycle::transition(
                        __from,
                        ::spacetimedb_context::types::ContextStatus::Archived,
                    )?;
                    __row.status = ::spacetimedb_context::types::ContextStatus::Archived as u8;
                    __row.updated_at = __now_micros;
                    #archive_cmt
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        frame_id: __frame_id,
                        from_status: __from_status,
                        to_status: ::spacetimedb_context::types::ContextStatus::Archived as u8,
                        causal_event_id: __event_id,
                        items_delta: 0,
                        bytes_delta: 0,
                        at: __now_micros,
                        reason: String::from("archived"),
                        item_id: None,
                        from_tier: 0,
                        to_tier: 0,
                    });
                    Ok(__row)
                }

                fn replay(
                    &self,
                    __frame_id: u64,
                    __at_event_id: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<Vec<(u64, u8)>, ::spacetimedb_context::error::ContextError> {
                    use spacetimedb::Table as _;

                    // CRITICAL-1 fix: replay is a PURE READ. No CMT stamp, no row mutation,
                    // no last_causal_event_id update (fixes MEDIUM-1 read-repair must not
                    // extend the causal chain).

                    // Verify the frame exists.
                    let _ = self.frame_id().find(__frame_id)
                        .ok_or(::spacetimedb_context::error::ContextError::NotFound(__frame_id))?;

                    // Read all items for the frame to get the full item_id set.
                    let __all_items = __sidecars.items_for_frame(__frame_id);
                    let __all_item_ids: Vec<u64> = __all_items.iter().map(|it| it.item_id).collect();

                    // Read all transition rows for the frame; filter to per-item rows only
                    // (item_id.is_some()) and map to TransitionRow for the pure logic fn.
                    let __tr_raw = __sidecars.transitions_for_frame(__frame_id);
                    let __tier_rows: Vec<::spacetimedb_context::replay::TransitionRow> = __tr_raw
                        .iter()
                        .filter_map(|tr| {
                            tr.item_id.map(|iid| ::spacetimedb_context::replay::TransitionRow {
                                transition_id: tr.transition_id,
                                frame_id: tr.frame_id,
                                item_id: iid,
                                from_tier: tr.from_tier,
                                to_tier: tr.to_tier,
                                causal_event_id: tr.causal_event_id,
                                at: tr.at,
                            })
                        })
                        .collect();

                    // Reconstruct tiers at the given event (items born after the event are excluded).
                    let __tiers = ::spacetimedb_context::replay::reconstruct_tiers_at(
                        &__tier_rows,
                        &__all_item_ids,
                        __at_event_id,
                    );

                    // Return only items that were Hot at the given event (the historical working set).
                    let __hot_tier = ::spacetimedb_context::types::Tier::Hot as u8;
                    let __hot_at_event: Vec<(u64, u8)> = __tiers
                        .into_iter()
                        .filter(|(_, tier)| *tier == __hot_tier)
                        .collect();

                    Ok(__hot_at_event)
                }

                fn recover(
                    &self,
                    __frame_id: u64,
                    __item_id: u64,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_context::error::ContextError> {
                    use spacetimedb::Table as _;
                    let Some(mut __frame) = self.frame_id().find(__frame_id) else {
                        return Err(::spacetimedb_context::error::ContextError::NotFound(__frame_id));
                    };

                    // Find the Cold/Warm item to recover.
                    let Some(mut __item) = __sidecars.find_item(__item_id) else {
                        return Err(::spacetimedb_context::error::ContextError::NotFound(__item_id));
                    };

                    // HIGH-2: assert frame ownership — prevents cross-frame ledger corruption.
                    if __item.frame_id != __frame_id {
                        return Err(::spacetimedb_context::error::ContextError::NotFound(__item_id));
                    }

                    let __old_tier = __item.tier;

                    // Re-promote to Hot.
                    __item.tier = ::spacetimedb_context::types::Tier::Hot as u8;
                    __item.reason = String::from("recovered");
                    __sidecars.update_item(__item.clone());

                    // Update frame ledger.
                    __frame.consumed_items = __frame.consumed_items.saturating_add(1);
                    __frame.consumed_bytes = __frame.consumed_bytes.saturating_add(__item.bytes as u64);
                    __frame.updated_at = __now_micros;

                    // MEDIUM-4: recompute content_hash over all current Hot items
                    // (including the just-recovered item).
                    // Sort by (ref_id ASC, ref_kind ASC) for a stable, reproducible hash.
                    let __all_items = __sidecars.items_for_frame(__frame_id);
                    let mut __hot_refs: Vec<(u64, u8)> = __all_items
                        .iter()
                        .filter(|it| it.item_id == __item_id || it.tier == ::spacetimedb_context::types::Tier::Hot as u8)
                        .map(|it| (it.ref_id, it.ref_kind))
                        .collect();
                    __hot_refs.sort_unstable();
                    __frame.content_hash = __fnv1a_content_hash(&__hot_refs);

                    // Stamp CONTEXT_RECOVERED_EVENT (base+9) via FAB-004.
                    #recover_cmt

                    // Frame-level transition row (item_id = None).
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        frame_id: __frame_id,
                        from_status: __frame.status,
                        to_status: __frame.status,
                        causal_event_id: __event_id,
                        items_delta: 1,
                        bytes_delta: __item.bytes as i64,
                        at: __now_micros,
                        reason: String::from("recovered"),
                        item_id: None,
                        from_tier: 0,
                        to_tier: 0,
                    });
                    // KEYSTONE: per-item tier transition row (item_id = Some).
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        frame_id: __frame_id,
                        from_status: __frame.status,
                        to_status: __frame.status,
                        causal_event_id: __event_id,
                        items_delta: 1,
                        bytes_delta: __item.bytes as i64,
                        at: __now_micros,
                        reason: String::from("recovered-item"),
                        item_id: Some(__item_id),
                        from_tier: __old_tier,
                        to_tier: ::spacetimedb_context::types::Tier::Hot as u8,
                    });
                    Ok(__frame)
                }
            }
        };
    }
}

//! FAB-002 / FAB-003 / FAB-004 / FAB-005: `fabric_payload(...)` sub-attribute
//! for `#[table]`.
//!
//! This module implements the three-phase expansion that
//! `#[table(fabric_payload(...))]` triggers (SPEC §2.2):
//!
//! **Phase 1 — struct augmentation** (`expand`):
//!   Parses `fabric_payload(dims = N, ...)` and appends the 23 baseline envelope
//!   columns listed in SPEC §2.1 / §10.2 to the user struct so they tail
//!   the BSATN schema after all user-declared fields.
//!
//!   In addition to the 21 originally-specified columns, two more are injected
//!   (FAB-003/004/005 Phase-C additions):
//!   - `base_priority: u32` — immutable submitted priority; aging reads this
//!     to compute the delta (SPEC §4.3 `payload.base_priority`).  The
//!     effective (aged) priority stays in `priority: u32`.
//!   - `last_causal_event_id: Option<u64>` — FK to the most-recent
//!     `ST_CAUSAL_EVENT_ID` row stamped for this payload.  Each transition
//!     verb passes this as the `cause` argument to `causal_record_event`, then
//!     writes the returned `event_id` back, building a causal chain
//!     (`CREATED → CLAIMED → RUNNING → DONE`, SPEC §3.4 / FAB-004).
//!
//! **Phase 2 — sidecar emission** (also in `expand`):
//!   - `{Name}FabricContextRequest` — context-by-reference request row.
//!   - `{Name}FabricContextPack`    — per-chunk context pack rows.
//!
//! **Phase 3 — ext-trait emission** (also in `expand`):
//!   - `impl ::spacetimedb_fabric::types::PayloadCell for {Name}` — generated
//!     concrete bridge so aging/planner/generic code can call PayloadCell
//!     methods without knowing the concrete struct type.  Emitted inside
//!     `const _: () = { ... }` (FAB-003 reconciliation with types.rs doc).
//!   - `{Name}FabricExt` trait + `impl` for `{accessor}__TableHandle` inside a
//!     `const _: () = { ... }` hygiene block (SPEC §2.2 / BUG-001 lesson).
//!   - Provides `submit()`, `claim()`, `settle()`, `fail()`, `dead_letter()`,
//!     `cancel()` guarded lifecycle verbs that call
//!     `::spacetimedb_fabric::lifecycle::transition` for guard, write a
//!     `st_fabric_payload_transition` row (FAB-003 audit/replay trail), then
//!     stamp a CMT causal event via `causal_record_event` (UniqueColumn
//!     method), chained through `last_causal_event_id` (FAB-004), per
//!     SPEC §3.4.
//!
//! ## FAB-004 causal-chain protocol
//!
//! Every lifecycle verb that calls `causal_record_event`:
//! 1. Reads `__row.last_causal_event_id` as the `cause` argument (None on
//!    first transition, i.e. submit).
//! 2. Passes `cause` to `causal_record_event(payload_id, tag, cause)`.
//! 3. Stores the returned `event_id` back into `__row.last_causal_event_id`.
//! 4. Calls `self.payload_id().update(__row.clone())` a second time to
//!    persist the updated `last_causal_event_id`.
//! 5. Writes the `st_fabric_payload_transition` row using `causal_event_id =
//!    returned_event_id` (FAB-003).
//!
//! ## FAB-003 transition audit row
//!
//! Every lifecycle verb writes one row to the generated
//! `{Name}FabricPayloadTransition` sidecar table (analogous to the system-
//! table `st_fabric_payload_transition`, TableId 74) with columns:
//!   transition_id (auto-inc), payload_id, from_status (u8), to_status (u8),
//!   causal_event_id (u64), at (u64 timestamp).
//!
//! ## AUD-FAB-001 F2 fail() two-arc fix
//!
//! The old implementation skipped the intermediate `Failed` state in the audit
//! log, recording state-machine-illegal Claimed→Pending / Claimed→DeadLetter
//! rows instead of Claimed→Failed + Failed→Pending/DeadLetter.
//!
//! The fix (AUD-FAB-001 F2, extended by Group D EVAL-035):
//! - Arc 1 always: Claimed/Running→Failed, stamped with the new
//!   `PAYLOAD_FAILED_EVENT` (tag `causal_event_base + 5`, default 30).
//!   Two FAB-003 rows are written per `fail()` call.
//! - Arc 2a: Failed→Pending (retry budget not exhausted), stamped with
//!   `PAYLOAD_RETRY_EVENT` (tag `causal_event_base + 7`, default 32),
//!   chained to the Failed event.
//! - Arc 2b: Failed→DeadLetter (budget exhausted), stamped with
//!   `PAYLOAD_DEAD_LETTER_EVENT` (tag `causal_event_base + 4`, default 29).
//!
//! `PAYLOAD_PLAN_BUILT_EVENT` was moved from tag 30 → 31 to make room for
//! `PAYLOAD_FAILED_EVENT`.  The reserved fabric CMT block is now 25–31.
//!
//! ## BUG-001 fix — claim_token #[unique] removed (THIS FILE)
//!
//! The original implementation injected `#[unique] pub claim_token: Option<String>`.
//! SpacetimeDB unique indexes treat ALL `None` BSATN values as equal, so the
//! second `Pending` payload insert (claim_token = None) panicked with errno 12
//! ("value already exists"), capping the bus at one Pending payload.
//!
//! **Fix:** `claim_token` is now a plain column with no unique index.
//!
//! No-double-claim is ALREADY guaranteed by the atomic guarded Pending→Claimed
//! transition (`lifecycle::transition` + serializable reducer tx + guarded update).
//! A unique constraint on an `Option` column is unusable because all `None` values
//! collide at the BSATN level; the guard is both sufficient and the correct layer.
//!
//! ## BUG-001 wasm32 lesson (memory_engine precedent, separate issue)
//!
//! Generated ext-trait method bodies MUST have `use spacetimedb::Table as _;`
//! in scope on wasm32. On native the trait import may be inferred from the
//! surrounding const-block context, but wasm32 resolves trait methods strictly.
//!
//! ## Codegen conventions (matching memory_engine.rs)
//!
//! * All generated idents and paths use `__`-prefixed locals.
//! * All fabric crate paths use `::spacetimedb_fabric::` absolute prefix.
//! * The ext-trait impl lives inside `const _: () = { ... }`.
//! * Sidecar tables are synthesised as `syn::DeriveInput` and passed to
//!   `table::table_impl` (same pattern as `gen_mem_vec_sidecar` etc.).

use proc_macro2::TokenStream;
use quote::{format_ident, quote};
use syn::spanned::Spanned as _;
use syn::Ident;

use crate::sidecar::{synth_sidecar_table, SidecarSpec};
use crate::sym;
use crate::table::TableArgs;
use crate::table_verb_codegen::{cmt_chain_step, CmtCause, CmtChainStep};
use crate::util::{check_duplicate, check_duplicate_msg, match_meta};

// ---------------------------------------------------------------------------
// FabricPayloadArg — parsed representation of fabric_payload(...)
// ---------------------------------------------------------------------------

/// Parsed `fabric_payload(...)` sub-attribute (SPEC §2.2).
pub(crate) struct FabricPayloadArg {
    /// Embedding dimensionality (required; must be > 0).
    pub dims: syn::LitInt,
    /// Base CMT event tag. Default `25` (`PAYLOAD_CREATED_EVENT`).
    pub causal_event_base: u8,
    /// Per-payload retry budget. Default `3`.
    pub max_retries: u8,
    /// Aging tick in milliseconds. Default `60_000`.
    pub aging_tick_ms: u64,
    /// If `true`, macro-generated sidecar tables (`ctx_req`, `ctx_pack`,
    /// `payload_transition`) are emitted with `public` table access.
    ///
    /// **Default: `false` (private).**
    ///
    /// Sidecars contain sensitive data: `ctx_pack` carries `memory_key`
    /// (recalled memory key bytes) and per-primitive context; the transition
    /// sidecar is the full lifecycle audit log.  By default they are NOT
    /// public so that a connected client without an explicit subscription
    /// filter cannot read every agent's context packs or audit log.
    ///
    /// Opt in only if your module enforces subscriber-side RLS or the data is
    /// explicitly non-sensitive:
    ///
    /// ```ignore
    /// #[table(name = my_payload, fabric_payload(dims = 1536, public_sidecars))]
    /// ```
    ///
    /// (AUD-FAB-001 F5 fix — formerly all three sidecars were unconditionally
    /// `public`, leaking recalled memory keys and audit logs to all clients.)
    pub public_sidecars: bool,
    /// Emit the durable predictive-speculation substrate. Runtime state still
    /// defaults off; this flag only opts the module schema into the capability.
    pub speculation: bool,
    /// Emit private durable sidecars for generic resource reservations, work
    /// graphs, chunked artifacts, and federation receipts.
    pub orchestration: bool,
}

impl FabricPayloadArg {
    /// Parse `fabric_payload(dims = N [, causal_event_base = N] [, max_retries = N]
    /// [, aging_tick_ms = N] [, public_sidecars])`.
    pub(crate) fn parse_meta(meta: syn::meta::ParseNestedMeta) -> syn::Result<Self> {
        let span = meta.path.span();
        let mut dims: Option<syn::LitInt> = None;
        let mut causal_event_base_opt: Option<u8> = None;
        let mut max_retries_opt: Option<u8> = None;
        let mut aging_tick_ms_opt: Option<u64> = None;
        let mut public_sidecars = false;
        let mut speculation = false;
        let mut orchestration = false;

        meta.parse_nested_meta(|meta| {
            match_meta!(match meta {
                sym::dims => {
                    check_duplicate(&dims, &meta)?;
                    dims = Some(meta.value()?.parse()?);
                }
                sym::causal_event_base => {
                    check_duplicate_msg(&causal_event_base_opt, &meta, "`causal_event_base` specified twice")?;
                    let lit: syn::LitInt = meta.value()?.parse()?;
                    let base: u8 = lit.base10_parse::<u8>()?;
                    // Guard: base + 9 must fit in u8 (fabric lifecycle uses tags up to
                    // base+9; the highest macro-used offset is base+9 = cancelled).
                    // Mapping: base+0=created, base+1=claimed, base+2=running,
                    // base+3=done, base+4=dead_letter, base+5=failed, base+6=reserved,
                    // base+7=retry (macro-emitted), base+8=reclaim (demo-emitted, not a
                    // macro ident), base+9=cancelled (macro-emitted).
                    // PAYLOAD_PLAN_BUILT is a fixed constant, not driven by `base`.
                    if base > 246 {
                        return Err(meta.error(
                            "`causal_event_base` must be <= 246 so that \
                             `causal_event_base + 9` fits in a u8",
                        ));
                    }
                    causal_event_base_opt = Some(base);
                }
                sym::max_retries => {
                    check_duplicate(&max_retries_opt, &meta)?;
                    let lit: syn::LitInt = meta.value()?.parse()?;
                    max_retries_opt = Some(lit.base10_parse::<u8>()?);
                }
                sym::aging_tick_ms => {
                    check_duplicate(&aging_tick_ms_opt, &meta)?;
                    let lit: syn::LitInt = meta.value()?.parse()?;
                    let millis = lit.base10_parse::<u64>()?;
                    if millis == 0 || millis > (i64::MAX as u64) / 1_000 {
                        return Err(syn::Error::new(
                            lit.span(),
                            "`aging_tick_ms` must be between 1 and 9223372036854775 milliseconds",
                        ));
                    }
                    aging_tick_ms_opt = Some(millis);
                }
                sym::public_sidecars => {
                    // Flag attribute: `public_sidecars` (no value).
                    // Setting this opts in to making ctx_req, ctx_pack, and
                    // payload_transition sidecars publicly visible to all clients.
                    // Default is private (AUD-FAB-001 F5 fix).
                    public_sidecars = true;
                }
                sym::speculation => {
                    speculation = true;
                }
                sym::orchestration => {
                    orchestration = true;
                }
            });
            Ok(())
        })?;

        let dims = dims.ok_or_else(|| {
            syn::Error::new(
                span,
                "missing required `dims` in `fabric_payload(...)`; \
                 e.g. `fabric_payload(dims = 1536)`",
            )
        })?;

        let dims_value: u32 = dims.base10_parse()?;
        if dims_value == 0 {
            return Err(syn::Error::new(dims.span(), "`dims` must be greater than zero"));
        }

        Ok(FabricPayloadArg {
            dims,
            causal_event_base: causal_event_base_opt.unwrap_or(25),
            max_retries: max_retries_opt.unwrap_or(3),
            aging_tick_ms: aging_tick_ms_opt.unwrap_or(60_000),
            public_sidecars,
            speculation,
            orchestration,
        })
    }
}

// ---------------------------------------------------------------------------
// expand — main entry point called from lib.rs's `#[table]` macro
// ---------------------------------------------------------------------------

/// Expand `fabric_payload(...)` on a `#[table]` struct.
///
/// Called by `lib.rs` after `TableArgs::parse` with `fp_arg.take()`'d from args.
///
/// Responsibilities:
/// 1. Inject 23 baseline envelope fields into `derive_input` (SPEC §2.1 / §10.2 + FAB-C
///    additions: `base_priority` and `last_causal_event_id`).
///    BTree indexes for root_id, correlation_id, payload_type, status, priority
///    are injected as inline `#[index(btree(columns = [col]))]` field attributes,
///    matching the same inline-attribute path used by memory_engine.rs for the
///    vector index (table_impl's `parse_index_attr` handles them).
/// 2. Return extra tokens: three sidecar table impls + PayloadCell impl + ext-trait.
pub(crate) fn expand(
    fp: &FabricPayloadArg,
    derive_input: &mut syn::DeriveInput,
    args: &mut TableArgs,
) -> syn::Result<TokenStream> {
    // --- Phase 1: inject envelope fields (includes inline btree attrs) ---
    inject_fields(fp, derive_input)?;

    // --- Phase 2 + 3: generate sidecar tables and ext-trait ---
    let struct_name = &derive_input.ident.clone();
    let accessor_name = &args.accessor.clone();
    let dims_lit = &fp.dims;

    let mut extra = TokenStream::new();

    extra.extend(gen_context_request_sidecar(
        struct_name,
        accessor_name,
        fp.public_sidecars,
    )?);
    extra.extend(gen_context_pack_sidecar(
        struct_name,
        accessor_name,
        dims_lit,
        fp.public_sidecars,
    )?);
    extra.extend(gen_payload_transition_sidecar(
        struct_name,
        accessor_name,
        fp.public_sidecars,
    )?);
    if fp.speculation {
        extra.extend(gen_speculation_sidecars(struct_name, accessor_name)?);
    }
    if fp.orchestration {
        extra.extend(gen_orchestration_sidecars(struct_name, accessor_name)?);
    }
    extra.extend(gen_payload_cell_impl(fp, struct_name));
    extra.extend(gen_fabric_ext_trait(fp, struct_name, accessor_name));

    Ok(extra)
}

// ---------------------------------------------------------------------------
// Phase 1: Field injection
// ---------------------------------------------------------------------------

/// Append the 23 baseline macro-injected Fabric payload envelope fields and,
/// for `speculation` opt-ins, three scheduling/signature fields to the user
/// struct (SPEC §2.1 / §10.2, "Phase 1 — struct augmentation").
///
/// Fields are appended AFTER all user-declared fields so they tail the BSATN
/// schema. The `body_embedding` field carries the inline vector index attribute.
/// The `payload_id` field carries `#[primary_key]` + `#[auto_inc]`.
/// The `claim_token` field is a plain `Option<String>` column — NOT `#[unique]`.
///
/// ## Why claim_token has no #[unique] index (BUG-001)
///
/// SpacetimeDB unique indexes treat ALL `None` BSATN values as equal, so a
/// second `Pending` payload row (claim_token = None) would panic with errno 12
/// ("value already exists"), capping the bus at exactly one Pending payload.
///
/// No-double-claim is ALREADY guaranteed by the atomic guarded Pending→Claimed
/// transition:
///   - `lifecycle::transition` enforces valid arc at the code level.
///   - The update runs inside a serializable reducer transaction, so two
///     concurrent claims on the same payload_id are host-serialized: only the
///     first sees status = Pending and commits; the second gets NotFound or
///     IllegalTransition from the guard check.
///   - The guarded update (status check then update) is atomic within the tx.
///
/// A `#[unique]` constraint on an `Option` column is therefore both redundant
/// AND broken for this use-case, and has been removed.
///
/// `claim_token` remains a plain column so it can still identify the claim
/// instance for stale-claim reclaim; lookups use a btree scan on payload_id
/// (the primary key) rather than a unique-key accessor.
///
/// Btree indexes on root_id, correlation_id, payload_type, status, priority
/// are injected as inline `#[index(btree(columns = [col]))]` field attributes,
/// processed by table_impl's `parse_index_attr` path.
///
/// FAB-003/004/005 additions (Phase C):
/// - `base_priority: u32` — original submitted priority; aging reads this to
///   compute the aged delta (SPEC §4.3 `payload.base_priority`).
/// - `last_causal_event_id: Option<u64>` — FK to the most-recent
///   ST_CAUSAL_EVENT_ID row; threaded through transitions for FAB-004 chaining.
fn inject_fields(fp: &FabricPayloadArg, input: &mut syn::DeriveInput) -> syn::Result<()> {
    let syn::Data::Struct(ref mut data_struct) = input.data else {
        return Err(syn::Error::new_spanned(
            &input.ident,
            "`fabric_payload` can only be used on structs",
        ));
    };
    let syn::Fields::Named(ref mut fields_named) = data_struct.fields else {
        return Err(syn::Error::new_spanned(
            &input.ident,
            "`fabric_payload` requires a struct with named fields",
        ));
    };

    let dims = &fp.dims;

    macro_rules! push_field {
        ($ts:expr) => {
            fields_named
                .named
                .push(syn::parse::Parser::parse2(syn::Field::parse_named, $ts)?)
        };
    }

    // --- DAG identity fields (SPEC §2.1) ---

    // payload_id — PK auto-inc; the unique constraint provides the
    // UniqueColumn<_, u64, _> accessor for CMT calls (SPEC §10.2).
    push_field!(quote! {
        #[primary_key]
        #[auto_inc]
        pub payload_id: u64
    });

    // root_id — task-tree root; BTree index (SPEC §10.2 IndexId(295)).
    // The inline #[index(btree)] attribute is processed by table_impl's
    // `parse_index_attr`, which uses the field name as the column automatically.
    push_field!(quote! {
        #[index(btree)]
        pub root_id: u64
    });

    // parent_id — DAG parent edge; None = root payload.
    push_field!(quote! {
        pub parent_id: Option<u64>
    });

    // correlation_id — conversation / request grouping; BTree index (§10.2).
    push_field!(quote! {
        #[index(btree)]
        pub correlation_id: u64
    });

    // reply_to — requester payload_id for request-reply patterns.
    push_field!(quote! {
        pub reply_to: Option<u64>
    });

    // --- By-reference context pointers (SPEC §2.1) ---

    // context_id — FK to FabricContextRequest row.
    push_field!(quote! {
        pub context_id: Option<u64>
    });

    // memory_id — FK to Memory Engine recall capsule.
    push_field!(quote! {
        pub memory_id: Option<u64>
    });

    // policy_id — FK to st_fabric_policy.
    push_field!(quote! {
        pub policy_id: Option<u64>
    });

    // replay_capsule_id — FK to st_replay_capsule for counterfactual preview.
    push_field!(quote! {
        pub replay_capsule_id: Option<u64>
    });

    // body_ref — BSATN-encoded reference to content-addressed body row.
    push_field!(quote! {
        pub body_ref: Vec<u8>
    });

    // --- Routing fields (SPEC §2.1) ---

    // payload_type — discriminator for primitive matching; BTree index (§10.2).
    push_field!(quote! {
        #[index(btree)]
        pub payload_type: String
    });

    // from_primitive_id — originating primitive, if any.
    push_field!(quote! {
        pub from_primitive_id: Option<u64>
    });

    // schema_version — schema evolution discriminant.
    push_field!(quote! {
        pub schema_version: u16
    });

    // --- Lifecycle accounting fields (SPEC §2.1 / §10.2) ---

    // status — LifecycleStatus discriminant (u8); 0 = Pending; BTree index (§10.2).
    push_field!(quote! {
        #[index(btree)]
        pub status: u8
    });

    // priority — effective aging-adjusted priority; BTree index (§10.2).
    // Updated on every aging tick by the aging reducer.
    push_field!(quote! {
        #[index(btree)]
        pub priority: u32
    });

    // base_priority — the original submitted priority (FAB-003/005, SPEC §4.3).
    // The aging reducer reads base_priority to compute the delta:
    //   new_priority = base_priority.saturating_add(aging_boost)
    // This field is immutable after submit; the aging reducer MUST NOT write it.
    // PayloadCell::base_priority() exposes this field to generic aging/planner code.
    push_field!(quote! {
        pub base_priority: u32
    });

    // last_causal_event_id — FK to the most-recent ST_CAUSAL_EVENT_ID row
    // stamped for this payload (FAB-004 CMT chaining, SPEC §3.4).
    // Each lifecycle verb reads this as the `cause` argument to
    // causal_record_event and writes the returned event_id back so the
    // payload's transitions form a replayable causal chain.
    push_field!(quote! {
        pub last_causal_event_id: Option<u64>
    });

    // claim_token — identifies the claim instance for stale-claim reclaim (SPEC §3.3).
    //
    // BUG-001 FIX: this is a PLAIN column — no #[unique] constraint.
    //
    // Why no #[unique]: SpacetimeDB unique indexes treat ALL None BSATN values as
    // equal. A second Pending payload row (claim_token = None) would panic at
    // insert with errno 12 ("value already exists"), capping the bus at one
    // Pending payload at a time.
    //
    // No-double-claim is ALREADY guaranteed by the atomic guarded Pending→Claimed
    // transition: `lifecycle::transition` enforces the valid arc; the update runs
    // inside a serializable reducer transaction (host-serialized per-instance);
    // the status check + update is atomic within the tx. A unique index on an
    // Option column is redundant for this guarantee AND broken in practice.
    //
    // Lookups for stale-claim reclaim use the payload_id primary key, not a
    // unique-key accessor on claim_token.
    push_field!(quote! {
        pub claim_token: Option<String>
    });

    // attempt_count — incremented on each failure.
    push_field!(quote! {
        pub attempt_count: u8
    });

    // max_attempts — per-payload retry budget.
    push_field!(quote! {
        pub max_attempts: u8
    });

    // created_at — microseconds since epoch, set at submit time.
    push_field!(quote! {
        pub created_at: u64
    });

    // updated_at — last transition timestamp.
    push_field!(quote! {
        pub updated_at: u64
    });

    // expires_at — TTL expiry; aging reducer enforces.
    push_field!(quote! {
        pub expires_at: Option<u64>
    });

    // --- Embed seam column (SPEC §2.1) ---
    // body_embedding — pre-computed embedding populated by ingest procedure.
    // Inline #[index(vector(...))] causes table_impl to create the vector index.
    push_field!(quote! {
        #[index(vector(column = body_embedding, dims = #dims))]
        pub body_embedding: spacetimedb::EmbeddingValue
    });

    // --- Conditional (opt-in) columns MUST come last ---------------------
    //
    // Every field above is unconditional, so its column position is the same
    // for every payload table in existence. Optional feature columns are
    // appended AFTER them, and each carries a `#[default(...)]`.
    //
    // Both halves of that are load-bearing, and getting either wrong makes
    // enabling the flag an unpublishable change for any existing database:
    //
    //  * POSITION — these were previously injected mid-struct (right after
    //    `schema_version`). Turning `speculation` on therefore renumbered
    //    every column after that point, and the auto-migrator rejects a
    //    changed `col_id` with "Reordering table ... requires a manual
    //    migration" — one error per shifted column. A default value does NOT
    //    fix that; only appending does.
    //  * DEFAULT — `ponder_auto_migrate` refuses to add a column to a table
    //    with resident rows unless it can fill the existing rows, so a new
    //    column without `#[default]` fails with "requires a default value
    //    annotation".
    //
    // The defaults are not filler; they are the correct reading of a row that
    // predates speculation. Such a row was, by definition, demanded work that
    // no speculative decision admitted and no predictor signed.
    //
    // INVARIANT for anyone adding a future opt-in flag: append here, below the
    // existing conditional columns, and give every field a default. Never
    // insert into the unconditional block above.
    if fp.speculation {
        // execution_class — 0 = demanded, 1 = speculative. Claim selection
        // always orders demanded work ahead of speculative work, regardless of
        // numeric priority. submit() normalizes externally-created rows to
        // demanded, which is exactly what the default encodes for rows that
        // existed before the column did.
        push_field!(quote! {
            #[index(btree)]
            #[default(0u8)]
            pub execution_class: u8
        });

        // speculation_decision_id — links speculative work to the durable
        // decision that admitted it. Demanded submissions never carry this
        // identity, so a pre-existing row correctly has none.
        push_field!(quote! {
            #[default(Option::<u64>::None)]
            pub speculation_decision_id: Option<u64>
        });

        // prediction_signature — set by the predictor that proposed the work.
        // Nothing predicted a row that predates the feature.
        push_field!(quote! {
            #[default(Option::<Vec<u8>>::None)]
            pub prediction_signature: Option<Vec<u8>>
        });
    }

    Ok(())
}

// ---------------------------------------------------------------------------
// Phase 2: Sidecar table generation
// ---------------------------------------------------------------------------

/// `{Name}FabricContextRequest` — context-by-reference request row sidecar
/// (SPEC §2.2, §8).
///
/// Mirrors `ContextRequest` from `context_pack.rs:30–68` in AI-Collab.
/// Written during the claim reducer's context-build phase; FK'd from
/// `payload.context_id`.
///
/// **Visibility (AUD-FAB-001 F5 fix):** private by default; opt in with
/// `fabric_payload(dims = N, public_sidecars)` when subscriber-side RLS is in
/// place.
fn gen_context_request_sidecar(name: &Ident, accessor: &Ident, public_sidecars: bool) -> syn::Result<TokenStream> {
    synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricContextRequest",
        table_suffix: "fabric_ctx_req",
        accessor_suffix: "fabric_ctx_req",
        // AUD-FAB-001 F5: default private; `public_sidecars` opts in.
        public: public_sidecars,
        extra_derives: quote! {},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub request_id: u64,
            /// FK to the payload row that triggered this context build.
            pub payload_id: u64,
            /// Status: 0 = Pending, 1 = Building, 2 = Built, 3 = Failed.
            pub status: u8,
            /// Scope: root_id of the task tree (for multi-agent context federation).
            pub scope_id: u64,
            /// Timestamp at which context was built (microseconds since epoch).
            pub built_at: u64,
        },
        extra_args: quote! {
            index(accessor = payload_id_idx, btree(columns = [payload_id])),
        },
    })
}

/// `{Name}FabricContextPack` — per-chunk ranked context rows sidecar
/// (SPEC §2.2, §8).
///
/// Written by the Memory Engine recall output path during claim.
/// Each row is one ranked recall result.
///
/// **Visibility (AUD-FAB-001 F5 fix):** private by default; contains
/// `memory_key` (recalled memory key bytes) — a sensitive field that must not
/// be broadcast to all clients.  Opt in with `public_sidecars`.
fn gen_context_pack_sidecar(
    name: &Ident,
    accessor: &Ident,
    dims: &syn::LitInt,
    public_sidecars: bool,
) -> syn::Result<TokenStream> {
    synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricContextPack",
        table_suffix: "fabric_ctx_pack",
        accessor_suffix: "fabric_ctx_pack",
        // AUD-FAB-001 F5: default private; `public_sidecars` opts in.
        public: public_sidecars,
        extra_derives: quote! {},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub pack_id: u64,
            /// FK to the context request row.
            pub request_id: u64,
            /// Rank of this result (0 = best).
            pub rank: u32,
            /// Recall score from the fused 4-signal ranking.
            pub score_bps: u32,
            /// BSATN-encoded stable key of the recalled memory row.
            pub memory_key: Vec<u8>,
            /// Pre-computed embedding of the recalled memory (for re-ranking).
            #[index(vector(column = pack_embedding, dims = #dims))]
            pub pack_embedding: spacetimedb::EmbeddingValue,
            /// Primitive that built this context pack (for access-control filtering).
            pub primitive_id: u64,
        },
        extra_args: quote! {
            index(accessor = request_id_idx, btree(columns = [request_id])),
            index(accessor = primitive_id_idx, btree(columns = [primitive_id])),
        },
    })
}

// ---------------------------------------------------------------------------
// Phase 2 (continued): Transition audit sidecar
// ---------------------------------------------------------------------------

/// `{Name}FabricPayloadTransition` — append-only transition audit table
/// (FAB-003, SPEC §10.3 `st_fabric_payload_transition` pattern).
///
/// One row is written inside every lifecycle verb (submit, claim, start,
/// settle, fail, cancel, dead_letter) after the row mutation and CMT event
/// stamp. This gives plain SQL observability independent of CMT traversal.
///
/// Columns reconciled with SPEC §10.3 (8 columns — L-01 fix):
///   transition_id (PK auto-inc), payload_id (BTree), from_status (u8),
///   to_status (u8), primitive_id (Option<u64>), causal_event_id (u64),
///   at (u64 microseconds), reason (String).
///
/// **Visibility (AUD-FAB-001 F5 fix):** private by default; contains the full
/// lifecycle audit log.  Opt in with `public_sidecars`.
fn gen_payload_transition_sidecar(name: &Ident, accessor: &Ident, public_sidecars: bool) -> syn::Result<TokenStream> {
    synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricPayloadTransition",
        table_suffix: "fabric_payload_transition",
        accessor_suffix: "fabric_payload_transition",
        // AUD-FAB-001 F5: default private; `public_sidecars` opts in.
        public: public_sidecars,
        extra_derives: quote! {},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub transition_id: u64,
            /// FK to the payload row that transitioned.
            #[index(btree)]
            pub payload_id: u64,
            /// LifecycleStatus discriminant before the transition.
            pub from_status: u8,
            /// LifecycleStatus discriminant after the transition.
            pub to_status: u8,
            /// FK to the primitive that performed the transition, if applicable
            /// (e.g. `from_primitive_id` on claim; None for submit/start/settle).
            /// Reconciles SPEC §10.3 col 5 (L-01 fix).
            pub primitive_id: Option<u64>,
            /// FK to ST_CAUSAL_EVENT_ID (TableId 61) row stamped for this
            /// transition (FAB-004 CMT-chain link).  0 when no CMT event was
            /// stamped for this arc (retry→Pending); prefer checking the
            /// `reason` field to distinguish arcs.
            pub causal_event_id: u64,
            /// Timestamp at which the transition occurred (microseconds since
            /// epoch, equal to updated_at on the payload row at the time of
            /// the transition).
            pub at: u64,
            /// Human-readable reason tag for this arc, e.g. `"submitted"`,
            /// `"claimed"`, `"started"`, `"settled"`, `"failed"`, `"retry"`,
            /// `"dead_letter"`, `"cancelled"`.
            /// Reconciles SPEC §10.3 col 8 (L-01 fix).
            pub reason: String,
        },
        extra_args: quote! {},
    })
}

/// Emit the complete opt-in, private predictive-speculation schema. The
/// generated rows are deliberately data-oriented: reducer transactions own
/// mutation ordering while `spacetimedb-fabric` owns pure validation.
fn gen_speculation_sidecars(name: &Ident, accessor: &Ident) -> syn::Result<TokenStream> {
    let mut output = TokenStream::new();
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricSpeculationConfig",
        table_suffix: "fabric_speculation_config",
        accessor_suffix: "fabric_speculation_config",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub config_id: u64,
            #[index(btree)]
            pub revision: u64,
            pub active: bool,
            /// SpeculationMode discriminant: off, shadow, or active.
            pub mode: u8,
            pub emergency_stop: bool,
            pub automatic_trip: bool,
            pub cleanup_policy: u8,
            pub max_inflight: u32,
            pub max_staged_bytes: u64,
            pub max_compute_units: u64,
            pub max_per_root: u32,
            pub max_per_scope: u32,
            pub max_fan_out: u16,
            pub max_branch_depth: u8,
            pub max_ttl_micros: u64,
            pub min_confidence_bps: u16,
            pub min_expected_value_micros: i64,
            pub max_demanded_pending: u32,
            pub max_demanded_latency_regression_bps: u32,
            pub auto_trip_minimum_samples: u64,
            pub config_digest: Vec<u8>,
            pub created_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricSpeculationRule",
        table_suffix: "fabric_speculation_rule",
        accessor_suffix: "fabric_speculation_rule",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub rule_id: u64,
            #[index(btree)]
            pub config_revision: u64,
            /// 0 scope, 1 payload type, 2 primitive.
            pub level: u8,
            pub scope_id: Option<u64>,
            pub payload_type: Option<String>,
            pub primitive_id: Option<u64>,
            /// RuleEffect discriminant; deny always wins.
            pub effect: u8,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricPredictionTemplate",
        table_suffix: "fabric_prediction_template",
        accessor_suffix: "fabric_prediction_template",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            pub template_id: u64,
            #[index(btree)]
            pub payload_type: String,
            pub primitive_id: u64,
            pub enabled: bool,
            pub deterministic: bool,
            pub replayable: bool,
            pub idempotent: bool,
            pub side_effect_free: bool,
            pub schema_version: u16,
            pub canonical_template: Vec<u8>,
            pub template_digest: Vec<u8>,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricPredictorState",
        table_suffix: "fabric_predictor_state",
        accessor_suffix: "fabric_predictor_state",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub predictor_state_id: u64,
            #[index(btree)]
            pub template_id: u64,
            #[index(btree)]
            pub scope_id: u64,
            pub predictor_version: u64,
            pub success_weight: u64,
            pub failure_weight: u64,
            pub invalidation_count: u64,
            pub preemption_count: u64,
            pub cumulative_latency_saved_micros: u64,
            pub cumulative_cost_micros: u64,
            pub update_count: u64,
            pub last_resolution_id: u64,
            pub state_digest: Vec<u8>,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricPredictionDecision",
        table_suffix: "fabric_prediction_decision",
        accessor_suffix: "fabric_prediction_decision",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub decision_id: u64,
            #[index(btree)]
            pub root_id: u64,
            #[index(btree)]
            pub scope_id: u64,
            pub authoritative_parent_payload_id: Option<u64>,
            pub predecessor_event_id: u64,
            pub template_id: u64,
            pub signature: Vec<u8>,
            pub predictor_version: u64,
            pub config_revision: u64,
            pub pre_state_digest: Vec<u8>,
            pub feature_digest: Vec<u8>,
            /// Canonical encoded candidates and score components for replay.
            pub candidate_evidence: Vec<u8>,
            pub confidence_bps: u16,
            pub expected_value_micros: i64,
            pub minimum_expected_value_micros: i64,
            pub estimated_bytes: u64,
            pub estimated_compute_units: u64,
            pub admitted: bool,
            pub denial_reason: u8,
            pub shadow_only: bool,
            pub causal_event_id: u64,
            pub created_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricSpeculativeArtifact",
        table_suffix: "fabric_speculative_artifact",
        accessor_suffix: "fabric_speculative_artifact",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub artifact_id: u64,
            #[index(btree)]
            pub decision_id: u64,
            pub signature: Vec<u8>,
            pub status: u8,
            pub staged_body_id: Option<u64>,
            pub artifact_digest: Vec<u8>,
            pub speculative_payload_id: Option<u64>,
            pub promoted_payload_id: Option<u64>,
            pub expires_at: u64,
            pub causal_event_id: u64,
            pub created_at: u64,
            pub updated_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricPredictionResolution",
        table_suffix: "fabric_prediction_resolution",
        accessor_suffix: "fabric_prediction_resolution",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub resolution_id: u64,
            #[index(btree)]
            pub decision_id: u64,
            pub artifact_id: u64,
            pub authoritative_payload_id: Option<u64>,
            pub resolution_kind: u8,
            pub authoritative_signature: Vec<u8>,
            pub resolution_digest: Vec<u8>,
            pub state_delta: Vec<u8>,
            pub post_state_digest: Vec<u8>,
            pub latency_saved_micros: u64,
            pub realized_cost_micros: u64,
            pub causal_event_id: u64,
            pub resolved_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricStagedBody",
        table_suffix: "fabric_staged_body",
        accessor_suffix: "fabric_staged_body",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub staged_body_id: u64,
            pub content_digest: Vec<u8>,
            #[index(btree)]
            pub content_key: String,
            pub source_decision_id: Option<u64>,
            pub media_type: String,
            pub bytes: Vec<u8>,
            pub byte_len: u64,
            pub ref_count: u32,
            pub expires_at: u64,
            pub accepted_event_id: u64,
            pub created_at: u64,
            pub last_referenced_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricVectorReceipt",
        table_suffix: "fabric_vector_receipt",
        accessor_suffix: "fabric_vector_receipt",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub receipt_id: u64,
            #[unique]
            pub logical_key: String,
            pub staged_body_id: u64,
            pub scope_id: u64,
            pub repository_revision: Vec<u8>,
            pub model_profile: String,
            pub dimensions: u32,
            pub batch_digest: Vec<u8>,
            pub item_count: u32,
            pub speculation_decision_id: Option<u64>,
            pub causal_event_id: u64,
            pub committed_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricSpeculationMetric",
        table_suffix: "fabric_speculation_metric",
        accessor_suffix: "fabric_speculation_metric",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub metric_id: u64,
            #[index(btree)]
            pub scope_id: u64,
            pub primitive_id: Option<u64>,
            pub decision_id: Option<u64>,
            /// Stable metric-kind discriminant.
            pub metric_kind: u8,
            pub count: u64,
            pub sum_value: i64,
            pub max_value: i64,
            pub observed_at: u64,
        },
        extra_args: quote! {},
    })?);
    Ok(output)
}

/// Emit the opt-in private orchestration schema. These tables deliberately
/// contain no application policy or execution code: reducers combine their
/// transactionally consistent rows with `spacetimedb-fabric::orchestration`
/// validation and decisions.
fn gen_orchestration_sidecars(name: &Ident, accessor: &Ident) -> syn::Result<TokenStream> {
    let mut output = TokenStream::new();
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricOrchestrationConfig",
        table_suffix: "fabric_orchestration_config",
        accessor_suffix: "fabric_orchestration_config",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub config_id: u64,
            #[index(btree)]
            pub revision: u64,
            pub active: bool,
            pub emergency_stop: bool,
            pub resource_reservations_enabled: bool,
            pub work_graphs_enabled: bool,
            pub scheduling_enabled: bool,
            pub chunked_artifacts_enabled: bool,
            pub federation_enabled: bool,
            pub max_active_reservations: u32,
            pub max_reserved_units: u64,
            pub max_reservation_lease_micros: u64,
            pub max_graph_nodes: u32,
            pub max_graph_edges: u32,
            pub max_graph_depth: u16,
            pub max_scheduling_candidates: u32,
            pub max_artifact_bytes: u64,
            pub max_chunk_bytes: u32,
            pub max_artifact_chunks: u32,
            pub max_federation_hops: u8,
            pub max_federation_body_bytes: u64,
            pub config_digest: Vec<u8>,
            pub created_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricResourcePool",
        table_suffix: "fabric_resource_pool",
        accessor_suffix: "fabric_resource_pool",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            pub pool_id: u64,
            #[unique]
            pub pool_key: String,
            pub capacity_units: u64,
            pub per_scope_limit_units: Option<u64>,
            pub generation: u64,
            pub enabled: bool,
            pub capability_digest: Vec<u8>,
            pub updated_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricResourceReservation",
        table_suffix: "fabric_resource_reservation",
        accessor_suffix: "fabric_resource_reservation",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub reservation_id: u64,
            #[unique]
            pub idempotency_key: String,
            pub request_digest: Vec<u8>,
            #[index(btree)]
            pub pool_id: u64,
            #[index(btree)]
            pub scope_id: u64,
            pub owner_id: u64,
            pub units: u64,
            pub capability_digest: Vec<u8>,
            pub constraints_digest: Vec<u8>,
            pub lease_token: Vec<u8>,
            pub status: u8,
            pub created_at: u64,
            pub updated_at: u64,
            pub expires_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricWorkGraph",
        table_suffix: "fabric_work_graph",
        accessor_suffix: "fabric_work_graph",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub graph_id: u64,
            #[index(btree)]
            pub root_id: u64,
            pub version: u16,
            pub graph_digest: Vec<u8>,
            pub policy_digest: Vec<u8>,
            pub implementation_digest: Vec<u8>,
            pub status: u8,
            pub node_count: u32,
            pub edge_count: u32,
            pub max_depth: u16,
            pub created_at: u64,
            pub updated_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricWorkNode",
        table_suffix: "fabric_work_node",
        accessor_suffix: "fabric_work_node",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub work_node_row_id: u64,
            #[index(btree)]
            pub graph_id: u64,
            pub node_id: u64,
            #[index(btree)]
            pub payload_type: String,
            pub request_digest: Vec<u8>,
            pub input_digest: Vec<u8>,
            pub policy_digest: Vec<u8>,
            pub implementation_digest: Vec<u8>,
            pub resource_profile_digest: Vec<u8>,
            pub status: u8,
            pub attempt_count: u8,
            pub max_attempts: u8,
            pub lease_owner_id: Option<u64>,
            pub lease_expires_at: Option<u64>,
            pub created_at: u64,
            pub updated_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricWorkEdge",
        table_suffix: "fabric_work_edge",
        accessor_suffix: "fabric_work_edge",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub edge_id: u64,
            #[index(btree)]
            pub graph_id: u64,
            pub from_node_id: u64,
            pub to_node_id: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricWorkReceipt",
        table_suffix: "fabric_work_receipt",
        accessor_suffix: "fabric_work_receipt",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub receipt_id: u64,
            #[index(btree)]
            pub graph_id: u64,
            pub node_id: u64,
            pub request_digest: Vec<u8>,
            pub result_digest: Vec<u8>,
            pub status: u8,
            pub sequence: u64,
            pub completed_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricWorker",
        table_suffix: "fabric_worker",
        accessor_suffix: "fabric_worker",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            pub worker_id: u64,
            pub capability_digest: Vec<u8>,
            pub resource_profile_digest: Vec<u8>,
            pub available: bool,
            pub estimated_start_micros: u64,
            pub estimated_completion_micros: u64,
            pub quality_bps: u16,
            pub cost_units: u64,
            pub locality_bps: u16,
            pub queue_depth: u32,
            pub generation: u64,
            pub updated_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricSchedulingDecision",
        table_suffix: "fabric_scheduling_decision",
        accessor_suffix: "fabric_scheduling_decision",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub decision_id: u64,
            #[unique]
            pub decision_key: String,
            pub request_digest: Vec<u8>,
            pub graph_id: Option<u64>,
            pub node_id: Option<u64>,
            pub scheduling_mode: u8,
            pub worker_id: u64,
            pub estimated_completion_micros: u64,
            pub quality_bps: u16,
            pub cost_units: u64,
            pub locality_bps: u16,
            /// Canonical little-endian u128 deterministic scheduler score.
            pub deterministic_score: Vec<u8>,
            pub created_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricArtifactManifest",
        table_suffix: "fabric_artifact_manifest",
        accessor_suffix: "fabric_artifact_manifest",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub artifact_id: u64,
            #[unique]
            pub artifact_key: String,
            pub version: u16,
            pub media_type: String,
            pub manifest_digest: Vec<u8>,
            pub body_digest: Vec<u8>,
            pub total_len: u64,
            pub chunk_size: u32,
            pub chunk_count: u32,
            pub status: u8,
            pub expires_at: u64,
            pub created_at: u64,
            pub sealed_at: Option<u64>,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricArtifactChunk",
        table_suffix: "fabric_artifact_chunk",
        accessor_suffix: "fabric_artifact_chunk",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub chunk_id: u64,
            #[index(btree)]
            pub artifact_id: u64,
            pub chunk_index: u32,
            pub chunk_digest: Vec<u8>,
            pub bytes: Vec<u8>,
            pub created_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricFederationNode",
        table_suffix: "fabric_federation_node",
        accessor_suffix: "fabric_federation_node",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            pub singleton: bool,
            #[unique]
            pub node_key: String,
            pub node_identity: Vec<u8>,
            pub database_name: String,
            pub enabled: bool,
            pub updated_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricFederationPeer",
        table_suffix: "fabric_federation_peer",
        accessor_suffix: "fabric_federation_peer",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub peer_rule_id: u64,
            #[index(btree)]
            pub node_key: String,
            pub node_identity: Vec<u8>,
            pub allowed_origin_database: String,
            pub allowed_destination_database: String,
            pub allowed_payload_type: String,
            pub policy_digest: Vec<u8>,
            pub max_body_bytes: u64,
            pub max_hops: u8,
            pub enabled: bool,
            pub updated_at: u64,
        },
        extra_args: quote! {},
    })?);
    output.extend(synth_sidecar_table(SidecarSpec {
        name,
        accessor,
        struct_suffix: "FabricFederationReceipt",
        table_suffix: "fabric_federation_receipt",
        accessor_suffix: "fabric_federation_receipt",
        public: false,
        extra_derives: quote! {, Clone},
        fields: quote! {
            #[primary_key]
            #[auto_inc]
            pub receipt_id: u64,
            #[unique]
            pub transfer_key: String,
            pub transfer_id: Vec<u8>,
            pub envelope_digest: Vec<u8>,
            pub origin_node: Vec<u8>,
            pub origin_database: String,
            pub destination_database: String,
            pub payload_type: String,
            pub status: u8,
            pub local_payload_id: Option<u64>,
            pub recorded_at: u64,
        },
        extra_args: quote! {},
    })?);
    Ok(output)
}

// ---------------------------------------------------------------------------
// Phase 3: PayloadCell impl
// ---------------------------------------------------------------------------

/// Generate `impl ::spacetimedb_fabric::types::PayloadCell for {Name}` inside
/// a `const _: () = { ... }` hygiene block.
///
/// This is the concrete accessor bridge that allows generic crate code (aging
/// reducer, claim-selection, planner) to operate on ANY macro-generated payload
/// table type without knowing its concrete struct.  It was omitted in FAB-002
/// (the types.rs doc already claimed this impl exists — this closes that gap).
///
/// Accessors delegate field reads/writes; the schedule method returns validated
/// configuration. All methods contain no IO or host calls and are wasm32-safe.
fn gen_payload_cell_impl(fp: &FabricPayloadArg, name: &Ident) -> TokenStream {
    let aging_tick_micros = (fp.aging_tick_ms * 1_000) as i64;
    let speculation_accessors = fp.speculation.then(|| quote! {
        #[inline] fn execution_class(&self) -> u8 { self.execution_class }
        #[inline] fn set_execution_class(&mut self, class: u8) { self.execution_class = class; }
        #[inline] fn speculation_decision_id(&self) -> Option<u64> { self.speculation_decision_id }
        #[inline] fn set_speculation_decision_id(&mut self, decision_id: Option<u64>) { self.speculation_decision_id = decision_id; }
        #[inline] fn prediction_signature(&self) -> Option<&[u8]> { self.prediction_signature.as_deref() }
        #[inline] fn set_prediction_signature(&mut self, signature: Option<Vec<u8>>) { self.prediction_signature = signature; }
    });
    quote! {
        // PayloadCell concrete impl — generated by fabric_payload macro.
        // Reconciles the gap noted in types.rs ("macro generates impl PayloadCell
        // for {Name}") that was missing in FAB-002.
        const _: () = {
            impl ::spacetimedb_fabric::types::PayloadCell for #name {
                fn aging_tick_micros() -> i64 { #aging_tick_micros }
                // --- DAG identity ---
                #[inline] fn payload_id(&self) -> u64 { self.payload_id }
                #[inline] fn root_id(&self) -> u64 { self.root_id }
                #[inline] fn parent_id(&self) -> Option<u64> { self.parent_id }
                #[inline] fn correlation_id(&self) -> u64 { self.correlation_id }
                #[inline] fn reply_to(&self) -> Option<u64> { self.reply_to }

                // --- Routing ---
                #[inline] fn payload_type(&self) -> &str { &self.payload_type }
                #[inline] fn from_primitive_id(&self) -> Option<u64> { self.from_primitive_id }
                #[inline] fn schema_version(&self) -> u16 { self.schema_version }
                #speculation_accessors

                // --- By-reference context pointers ---
                #[inline] fn context_id(&self) -> Option<u64> { self.context_id }
                #[inline] fn memory_id(&self) -> Option<u64> { self.memory_id }
                #[inline] fn policy_id(&self) -> Option<u64> { self.policy_id }
                #[inline] fn replay_capsule_id(&self) -> Option<u64> { self.replay_capsule_id }
                #[inline] fn body_ref(&self) -> &[u8] { &self.body_ref }

                // --- Lifecycle accounting ---
                #[inline] fn status(&self) -> u8 { self.status }
                #[inline] fn set_status(&mut self, status: u8) { self.status = status; }
                #[inline] fn priority(&self) -> u32 { self.priority }
                #[inline] fn set_priority(&mut self, priority: u32) { self.priority = priority; }

                // base_priority: immutable submitted priority (SPEC §4.3).
                // The aging formula: new_priority = base_priority.saturating_add(boost).
                // This is the FAB-003/005 addition — base_priority is a distinct
                // field injected by the macro (not the same as priority).
                #[inline] fn base_priority(&self) -> u32 { self.base_priority }

                #[inline] fn attempt_count(&self) -> u8 { self.attempt_count }
                #[inline] fn set_attempt_count(&mut self, count: u8) { self.attempt_count = count; }
                #[inline] fn max_attempts(&self) -> u8 { self.max_attempts }
                #[inline] fn created_at(&self) -> u64 { self.created_at }
                #[inline] fn updated_at(&self) -> u64 { self.updated_at }
                #[inline] fn set_updated_at(&mut self, micros: u64) { self.updated_at = micros; }
                #[inline] fn expires_at(&self) -> Option<u64> { self.expires_at }
            }
        };
    }
}

#[cfg(test)]
mod aging_configuration_tests {
    use super::FabricPayloadArg;
    use syn::parse::Parser;

    fn parse(arguments: &str) -> syn::Result<FabricPayloadArg> {
        let mut parsed = None;
        syn::meta::parser(|meta| {
            parsed = Some(FabricPayloadArg::parse_meta(meta)?);
            Ok(())
        })
        .parse_str(&format!("fabric_payload({arguments})"))?;
        Ok(parsed.expect("outer fabric_payload attribute was parsed"))
    }

    #[test]
    fn aging_interval_preserves_default_and_custom_values() {
        assert_eq!(parse("dims = 8").unwrap().aging_tick_ms, 60_000);
        for millis in [1, 25, 60_000, 9_223_372_036_854_775] {
            let args = parse(&format!("dims = 8, aging_tick_ms = {millis}")).unwrap();
            assert_eq!(args.aging_tick_ms, millis);
        }
    }

    #[test]
    fn aging_interval_rejects_zero_overflow_and_duplicate_values() {
        for value in ["0", "9223372036854776", "18446744073709551615"] {
            let error = parse(&format!("dims = 8, aging_tick_ms = {value}"))
                .err()
                .expect("unrepresentable schedule must be rejected");
            assert!(error.to_string().contains("`aging_tick_ms` must be between"));
        }
        assert!(parse("dims = 8, aging_tick_ms = -1").is_err());
        assert!(parse("dims = 8, aging_tick_ms = 1, aging_tick_ms = 2").is_err());
    }
}

// ---------------------------------------------------------------------------
// Phase 3: Ext-trait emission
// ---------------------------------------------------------------------------

/// Emit the `{Name}FabricExt` trait definition and its impl on
/// `{accessor}__TableHandle` inside a `const _: () = { ... }` hygiene block
/// (SPEC §2.2 / BUG-001 lesson).
///
/// Methods provided:
/// * `submit(row) -> row` — insert + CMT PAYLOAD_CREATED_EVENT (FAB-004:
///   returned event_id stored into last_causal_event_id).
/// * `claim(payload_id, primitive_id, claim_token, now_micros) -> Result<{Name}, FabricError>` —
///   guarded Pending→Claimed transition + CMT PAYLOAD_CLAIMED_EVENT (chained
///   via last_causal_event_id) + FAB-003 transition row.
/// * `start(payload_id, now_micros) -> Result<{Name}, FabricError>` —
///   Claimed→Running + CMT PAYLOAD_RUNNING_EVENT + FAB-003 transition row.
/// * `settle(payload_id, now_micros) -> Result<{Name}, FabricError>` —
///   Claimed|Running→Done + CMT PAYLOAD_DONE_EVENT + FAB-003 transition row.
/// * `fail(payload_id, now_micros) -> Result<{Name}, FabricError>` —
///   Two-arc path: Claimed/Running→Failed (arc 1, stamped with
///   PAYLOAD_FAILED_EVENT at base+5), then Failed→Pending (retry arc, no
///   additional CMT event) or Failed→DeadLetter (exhausted arc, stamped
///   with PAYLOAD_DEAD_LETTER_EVENT). Two FAB-003 transition rows are
///   emitted per call, recording the real Claimed→Failed→Pending/DeadLetter
///   history (AUD-FAB-001 F2 fix).
/// * `cancel(payload_id, now_micros) -> Result<{Name}, FabricError>` —
///   Claimed|Running→Cancelled + CMT PAYLOAD_CANCELLED_EVENT (tag `causal_event_base + 9`)
///   + FAB-003 transition row.
/// * `dead_letter(payload_id, now_micros) -> Result<{Name}, FabricError>` —
///   any→DeadLetter + CMT PAYLOAD_DEAD_LETTER_EVENT + FAB-003 transition row.
fn gen_fabric_ext_trait(fp: &FabricPayloadArg, name: &Ident, accessor: &Ident) -> TokenStream {
    let trait_name = format_ident!("{}FabricExt", name);
    let tablehandle_ident = format_ident!("{}__TableHandle", accessor);
    let transition_struct = format_ident!("{}FabricPayloadTransition", name);

    let base = fp.causal_event_base;
    let created_event: u8 = base; // PAYLOAD_CREATED_EVENT     (tag base+0)
    let claimed_event: u8 = base + 1; // PAYLOAD_CLAIMED_EVENT     (tag base+1)
    let running_event: u8 = base + 2; // PAYLOAD_RUNNING_EVENT     (tag base+2)
    let done_event: u8 = base + 3; // PAYLOAD_DONE_EVENT        (tag base+3)
    let dead_letter_event: u8 = base + 4; // PAYLOAD_DEAD_LETTER_EVENT (tag base+4)
                                          // AUD-FAB-001 F2: new PAYLOAD_FAILED_EVENT at base+5 (default 30).
                                          // Gives the Claimed/Running→Failed arc its own CMT tag, replacing the
                                          // former causal_event_id=0 sentinel. PAYLOAD_PLAN_BUILT_EVENT moved to 31
                                          // (fixed constant, not macro-driven).
    let failed_event: u8 = base + 5; // PAYLOAD_FAILED_EVENT      (tag base+5)
                                     // Group D (EVAL-035): causal-replay fidelity — distinct tags for retry and cancel.
                                     // Highest macro-used offset is base+9 (cancelled); the guard enforces base <= 246.
                                     // base+6 = reserved gap (not emitted by macro or demo).
                                     // base+7 = retry (macro-emitted by fail() Arc 2a).
                                     // base+8 = reclaim (demo-emitted by aging reducer reclaim arc; not a macro ident).
                                     // base+9 = cancelled (macro-emitted by cancel()).
    let retry_event: u8 = base + 7; // PAYLOAD_RETRY_EVENT       (tag base+7)
    let cancelled_event: u8 = base + 9; // PAYLOAD_CANCELLED_EVENT   (tag base+9)

    let default_max_retries = fp.max_retries;
    // TR-15: concrete sidecar-handle bundle (one arg, no vtable).
    let sidecars_struct = format_ident!("{}FabricSidecars", name);
    let transition_handle = format_ident!("{}_fabric_payload_transition__TableHandle", accessor);
    let speculative_submit_decl = fp.speculation.then(|| {
        quote! {
            /// Insert an admitted speculative payload. Unlike `submit`, this
            /// preserves the durable decision link and stamps a `Produced` edge
            /// from the prediction decision event.
            fn submit_speculative(
                &self,
                row: #name,
                decision_id: u64,
                decision_event_id: u64,
                sidecars: &#sidecars_struct,
            ) -> #name;
        }
    });
    let speculative_submit_impl = fp.speculation.then(|| {
        quote! {
            fn submit_speculative(
                &self,
                mut __row: #name,
                __decision_id: u64,
                __decision_event_id: u64,
                __sidecars: &#sidecars_struct,
            ) -> #name {
                use spacetimedb::Table as _;
                __row.status = ::spacetimedb_fabric::types::LifecycleStatus::Pending as u8;
                __row.execution_class = ::spacetimedb_fabric::speculation::ExecutionClass::Speculative as u8;
                __row.speculation_decision_id = Some(__decision_id);
                __row.attempt_count = 0;
                __row.last_causal_event_id = None;
                if __row.max_attempts == 0 {
                    __row.max_attempts = #default_max_retries;
                }
                let mut __inserted = <#tablehandle_ident as spacetimedb::Table>::insert(self, __row);
                let __payload_id = __inserted.payload_id;
                let __event_id = self.payload_id().causal_record_event_with_relation(
                    __payload_id,
                    #created_event,
                    Some(__decision_event_id),
                    spacetimedb::CausalEdgeKind::Produced,
                );
                __inserted.last_causal_event_id = Some(__event_id);
                self.payload_id().update(__inserted.clone());
                __sidecars.record_transition(#transition_struct {
                    transition_id: 0,
                    payload_id: __payload_id,
                    from_status: 0xFF,
                    to_status: ::spacetimedb_fabric::types::LifecycleStatus::Pending as u8,
                    primitive_id: None,
                    causal_event_id: __event_id,
                    at: __inserted.created_at,
                    reason: String::from("speculative_submitted"),
                });
                __inserted
            }
        }
    });
    let demanded_speculation_normalization = fp.speculation.then(|| {
        quote! {
            __row.execution_class = ::spacetimedb_fabric::speculation::ExecutionClass::Demanded as u8;
            __row.speculation_decision_id = None;
            __row.prediction_signature = None;
        }
    });

    // TR-14: precompute the CMT chain-step fragments once (shared builder in
    // `table_verb_codegen`); each verb interpolates its fragment below.
    let step = |tag: u8, row: TokenStream, event_var: TokenStream, cause: CmtCause| {
        cmt_chain_step(&CmtChainStep {
            id_accessor: quote!(self.payload_id()),
            subject_id: quote!(__payload_id),
            event_tag: quote!(#tag),
            row,
            event_var,
            cause,
        })
    };
    let submit_cmt = step(created_event, quote!(__inserted), quote!(__event_id), CmtCause::Genesis);
    let claim_cmt = step(
        claimed_event,
        quote!(__row),
        quote!(__event_id),
        CmtCause::ChainedFromRow,
    );
    let start_cmt = step(
        running_event,
        quote!(__row),
        quote!(__event_id),
        CmtCause::ChainedFromRow,
    );
    let settle_cmt = step(done_event, quote!(__row), quote!(__event_id), CmtCause::ChainedFromRow);
    let fail_cmt = step(
        failed_event,
        quote!(__row),
        quote!(__failed_event_id),
        CmtCause::ChainedFromRow,
    );
    // The retry / dead-letter arcs chain to the FAILED event, not the row's prior.
    let retry_cmt = step(
        retry_event,
        quote!(__row),
        quote!(__retry_event_id),
        CmtCause::Explicit(quote!(Some(__failed_event_id))),
    );
    let fail_dl_cmt = step(
        dead_letter_event,
        quote!(__row),
        quote!(__dl_event_id),
        CmtCause::Explicit(quote!(Some(__failed_event_id))),
    );
    let cancel_cmt = step(
        cancelled_event,
        quote!(__row),
        quote!(__event_id),
        CmtCause::ChainedFromRow,
    );
    let dead_letter_cmt = step(
        dead_letter_event,
        quote!(__row),
        quote!(__event_id),
        CmtCause::ChainedFromRow,
    );

    quote! {
        // -------------------------------------------------------------------
        // Trait definition (outside const block — user code `use`s this trait).
        // -------------------------------------------------------------------

        /// Extension trait generated by `#[table(fabric_payload(...))]`.
        ///
        /// Provides the core Fabric Engine lifecycle verbs on the table's
        /// `{accessor}__TableHandle`.  Import this trait in your module to
        /// call the methods:
        ///
        /// ```ignore
        /// use your_module::{NameFabricExt as _};
        /// ```
        ///
        /// Each method validates the transition via
        /// `::spacetimedb_fabric::lifecycle::transition`, mutates the row,
        /// writes a `{Name}FabricPayloadTransition` audit row (FAB-003), and
        /// stamps a CMT causal event chained through `last_causal_event_id`
        /// (FAB-004, SPEC §3.4).
        pub trait #trait_name {
            /// Insert a new Payload row with `status = Pending` and stamp
            /// `PAYLOAD_CREATED_EVENT` (tag `causal_event_base`).
            ///
            /// The caller must populate all user-defined fields before calling.
            /// The macro-injected envelope fields (payload_id, root_id, …) must
            /// also be set by the caller except for `payload_id` (auto-inc),
            /// `status` (forced to Pending = 0), `attempt_count` (forced to 0),
            /// and `last_causal_event_id` (forced to None; will be set by this
            /// call after the CMT event is stamped).
            ///
            /// `created_at` and `updated_at` must be set to the current timestamp
            /// in microseconds since epoch (pass `ctx.timestamp.to_micros_since_unix_epoch() as u64`).
            ///
            /// Returns the inserted row with `payload_id` filled in by auto-inc
            /// and `last_causal_event_id` set to the PAYLOAD_CREATED_EVENT id.
            fn submit(&self, row: #name, sidecars: &#sidecars_struct) -> #name;
            #speculative_submit_decl

            /// Atomic Pending→Claimed transition (no-double-claim guard).
            ///
            /// Sets `status = Claimed`, `claim_token = Some(token)`,
            /// `updated_at = now_micros`, stamps `PAYLOAD_CLAIMED_EVENT`
            /// (tag `causal_event_base + 1`) chained to the previous event via
            /// `last_causal_event_id`, writes a FAB-003 transition row.
            ///
            /// Returns `Err(FabricError::IllegalTransition)` if the payload is
            /// not in `Pending` status.
            ///
            /// No-double-claim is guaranteed by the atomic guarded Pending→Claimed
            /// transition enforced here: `lifecycle::transition` checks the arc,
            /// and the update runs inside a serializable reducer transaction.
            /// There is NO `#[unique]` constraint on `claim_token` — a unique
            /// index on `Option<String>` would treat all `None` values as equal,
            /// causing a storage panic on the second Pending row insertion (BUG-001).
            fn claim(
                &self,
                payload_id: u64,
                from_primitive_id: u64,
                claim_token: String,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_fabric::error::FabricError>;

            /// Optional Claimed→Running transition.
            ///
            /// Sets `status = Running`, `updated_at = now_micros`, stamps
            /// `PAYLOAD_RUNNING_EVENT` (tag `causal_event_base + 2`) chained via
            /// `last_causal_event_id`, writes a FAB-003 transition row.
            fn start(
                &self,
                payload_id: u64,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_fabric::error::FabricError>;

            /// Claimed|Running→Done transition.
            ///
            /// Sets `status = Done`, `updated_at = now_micros`, stamps
            /// `PAYLOAD_DONE_EVENT` (tag `causal_event_base + 3`) chained via
            /// `last_causal_event_id`, writes a FAB-003 transition row.
            fn settle(
                &self,
                payload_id: u64,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_fabric::error::FabricError>;

            /// Claimed|Running→Failed→Pending|DeadLetter two-arc transition
            /// (AUD-FAB-001 F2 fix).
            ///
            /// Arc 1 (always): Claimed/Running→Failed
            ///   - Validates the arc via `lifecycle::transition`.
            ///   - Increments `attempt_count`.
            ///   - Persists `status=Failed`.
            ///   - Stamps `PAYLOAD_FAILED_EVENT` (tag `causal_event_base + 5`)
            ///     via CMT, chained to the prior event.
            ///   - Writes a FAB-003 transition row with `reason="failed"`.
            ///
            /// Arc 2a (retry budget not exhausted): Failed→Pending
            ///   - Validates via `lifecycle::transition`.
            ///   - Persists `status=Pending`, clears `claim_token`.
            ///   - Stamps `PAYLOAD_RETRY_EVENT` (tag `causal_event_base + 7`)
            ///     via CMT, chained to the Failed event (Group D, EVAL-035).
            ///   - Writes a FAB-003 transition row with `reason="retry"` and
            ///     `causal_event_id` set to the Retry event id for linkage.
            ///
            /// Arc 2b (budget exhausted): Failed→DeadLetter
            ///   - Validates via `lifecycle::transition`.
            ///   - Persists `status=DeadLetter`.
            ///   - Stamps `PAYLOAD_DEAD_LETTER_EVENT` (tag `causal_event_base + 4`)
            ///     chained to the Failed event.
            ///   - Writes a FAB-003 transition row with `reason="dead_letter"`.
            ///
            /// Two FAB-003 rows are written per call, recording the real
            /// Claimed→Failed→Pending/DeadLetter history.  Replay can
            /// reconstruct the full audit chain from these rows.
            ///
            /// `effective_max_attempts` is the retry budget that decides retry vs
            /// dead-letter (Arc 2). The caller resolves it via
            /// `policy::resolve_max_attempts` so a policy `max_retries` override
            /// (SPEC §6.3) is honored; pass the payload's own `max_attempts` when
            /// no policy governs.
            fn fail(
                &self,
                payload_id: u64,
                effective_max_attempts: u8,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_fabric::error::FabricError>;

            /// Claimed|Running→Cancelled transition.
            ///
            /// Sets `status = Cancelled`, `updated_at = now_micros`, stamps
            /// `PAYLOAD_CANCELLED_EVENT` (tag `causal_event_base + 9`) — a distinct
            /// terminal tag so replay can distinguish cancelled from settled (Group D,
            /// EVAL-035).
            /// Writes a FAB-003 transition row.
            fn cancel(
                &self,
                payload_id: u64,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_fabric::error::FabricError>;

            /// Direct→DeadLetter transition (used by aging reducer for TTL expiry).
            ///
            /// Sets `status = DeadLetter`, `updated_at = now_micros`, stamps
            /// `PAYLOAD_DEAD_LETTER_EVENT` (tag `causal_event_base + 4`) chained
            /// via `last_causal_event_id`, writes a FAB-003 transition row.
            ///
            /// Legal from: Pending (TTL expiry) and Failed (budget exhausted).
            fn dead_letter(
                &self,
                payload_id: u64,
                now_micros: u64,
                sidecars: &#sidecars_struct,
            ) -> Result<#name, ::spacetimedb_fabric::error::FabricError>;
        }

        // -------------------------------------------------------------------
        // TR-15: concrete sidecar-handle bundle.
        // -------------------------------------------------------------------

        /// Concrete sidecar-table handle bundle for the `#trait_name` verbs
        /// (TR-15): one argument with a concrete type replacing the former
        /// per-verb transition closure — no vtable, identical writes.
        pub struct #sidecars_struct {
            /// Handle to the `#transition_struct` audit sidecar table.
            pub transitions: #transition_handle,
        }

        impl #sidecars_struct {
            /// Construct the bundle (table handles are zero-sized).
            pub fn new() -> Self {
                Self {
                    transitions: #transition_handle {},
                }
            }

            /// Append a transition audit row (FAB-003).
            pub fn record_transition(&self, row: #transition_struct) {
                spacetimedb::Table::insert(&self.transitions, row);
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
        // Evidence: crates/bindings-macro/src/table.rs:1699-1741 (pattern).
        // BUG-001 lesson: `use spacetimedb::Table as _;` MUST be inside the
        // method body for wasm32 correctness (memory_engine.rs:896).
        //
        // FAB-004 CMT-chain protocol per transition verb:
        //   1. Read __row.last_causal_event_id as the cause argument.
        //   2. Call causal_record_event(payload_id, tag, cause) → returns u64.
        //   3. Store the returned event_id back into __row.last_causal_event_id.
        //   4. Call self.payload_id().update(__row.clone()) to persist.
        //   5. Write the {Name}FabricPayloadTransition row using
        //      causal_event_id = returned_event_id (FAB-003).
        // -------------------------------------------------------------------
        const _: () = {
            impl #trait_name for #tablehandle_ident {

                fn submit(
                    &self,
                    mut __row: #name,
                    __sidecars: &#sidecars_struct,
                ) -> #name {
                    // BUG-001 wasm32 fix: Table trait must be in scope.
                    use spacetimedb::Table as _;
                    // Force lifecycle invariants.
                    __row.status = ::spacetimedb_fabric::types::LifecycleStatus::Pending as u8;
                    #demanded_speculation_normalization
                    __row.attempt_count = 0;
                    __row.last_causal_event_id = None;
                    if __row.max_attempts == 0 {
                        __row.max_attempts = #default_max_retries;
                    }
                    // Insert row (auto-inc fills payload_id).
                    let mut __inserted = <#tablehandle_ident as spacetimedb::Table>::insert(self, __row);
                    let __payload_id = __inserted.payload_id;
                    // FAB-004: stamp CMT PAYLOAD_CREATED_EVENT; cause = None (first event).
                    #submit_cmt
                    // FAB-003: write transition audit row (L-01: now includes
                    // primitive_id and reason per SPEC §10.3).
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0, // auto-inc
                        payload_id: __payload_id,
                        from_status: 0xFF, // sentinel: no prior state (initial insert)
                        to_status: ::spacetimedb_fabric::types::LifecycleStatus::Pending as u8,
                        primitive_id: None,
                        causal_event_id: __event_id,
                        at: __inserted.created_at,
                        reason: String::from("submitted"),
                    });
                    __inserted
                }

                #speculative_submit_impl

                fn claim(
                    &self,
                    __payload_id: u64,
                    __from_primitive_id: u64,
                    __claim_token: String,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_fabric::error::FabricError> {
                    use spacetimedb::Table as _;
                    // Locate the row.
                    let Some(mut __row) = self.payload_id().find(__payload_id) else {
                        return Err(::spacetimedb_fabric::error::FabricError::NotFound(__payload_id));
                    };
                    let __from_status = __row.status;
                    let __from = ::spacetimedb_fabric::types::LifecycleStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_fabric::error::FabricError::IllegalTransition {
                            from: __from_status,
                            to: ::spacetimedb_fabric::types::LifecycleStatus::Claimed as u8,
                        })?;
                    let __to = ::spacetimedb_fabric::types::LifecycleStatus::Claimed;
                    // Guard: validate arc.
                    ::spacetimedb_fabric::lifecycle::transition(__from, __to)?;
                    // Mutate.
                    __row.status = __to as u8;
                    __row.from_primitive_id = Some(__from_primitive_id);
                    __row.claim_token = Some(__claim_token);
                    __row.updated_at = __now_micros;
                    // FAB-004: stamp CMT PAYLOAD_CLAIMED_EVENT, chained to prior.
                    #claim_cmt
                    // FAB-003: write transition audit row (L-01: includes
                    // primitive_id = the claiming primitive, and reason).
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        payload_id: __payload_id,
                        from_status: __from_status,
                        to_status: __to as u8,
                        primitive_id: Some(__from_primitive_id),
                        causal_event_id: __event_id,
                        at: __now_micros,
                        reason: String::from("claimed"),
                    });
                    Ok(__row)
                }

                fn start(
                    &self,
                    __payload_id: u64,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_fabric::error::FabricError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.payload_id().find(__payload_id) else {
                        return Err(::spacetimedb_fabric::error::FabricError::NotFound(__payload_id));
                    };
                    let __from_status = __row.status;
                    let __from = ::spacetimedb_fabric::types::LifecycleStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_fabric::error::FabricError::IllegalTransition {
                            from: __from_status,
                            to: ::spacetimedb_fabric::types::LifecycleStatus::Running as u8,
                        })?;
                    let __to = ::spacetimedb_fabric::types::LifecycleStatus::Running;
                    ::spacetimedb_fabric::lifecycle::transition(__from, __to)?;
                    __row.status = __to as u8;
                    __row.updated_at = __now_micros;
                    #start_cmt
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        payload_id: __payload_id,
                        from_status: __from_status,
                        to_status: __to as u8,
                        primitive_id: None,
                        causal_event_id: __event_id,
                        at: __now_micros,
                        reason: String::from("started"),
                    });
                    Ok(__row)
                }

                fn settle(
                    &self,
                    __payload_id: u64,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_fabric::error::FabricError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.payload_id().find(__payload_id) else {
                        return Err(::spacetimedb_fabric::error::FabricError::NotFound(__payload_id));
                    };
                    let __from_status = __row.status;
                    let __from = ::spacetimedb_fabric::types::LifecycleStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_fabric::error::FabricError::IllegalTransition {
                            from: __from_status,
                            to: ::spacetimedb_fabric::types::LifecycleStatus::Done as u8,
                        })?;
                    let __to = ::spacetimedb_fabric::types::LifecycleStatus::Done;
                    ::spacetimedb_fabric::lifecycle::transition(__from, __to)?;
                    __row.status = __to as u8;
                    __row.updated_at = __now_micros;
                    #settle_cmt
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        payload_id: __payload_id,
                        from_status: __from_status,
                        to_status: __to as u8,
                        primitive_id: None,
                        causal_event_id: __event_id,
                        at: __now_micros,
                        reason: String::from("settled"),
                    });
                    Ok(__row)
                }

                fn fail(
                    &self,
                    __payload_id: u64,
                    __effective_max_attempts: u8,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_fabric::error::FabricError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.payload_id().find(__payload_id) else {
                        return Err(::spacetimedb_fabric::error::FabricError::NotFound(__payload_id));
                    };
                    let __from_status = __row.status;
                    let __from = ::spacetimedb_fabric::types::LifecycleStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_fabric::error::FabricError::IllegalTransition {
                            from: __from_status,
                            to: ::spacetimedb_fabric::types::LifecycleStatus::Failed as u8,
                        })?;

                    // -------------------------------------------------------
                    // AUD-FAB-001 F2: two-arc path through the intermediate
                    // Failed state.
                    //
                    // Arc 1: Claimed/Running → Failed
                    //   - Validate via lifecycle::transition.
                    //   - Persist status=Failed.
                    //   - Stamp PAYLOAD_FAILED_EVENT (base+5) to CMT.
                    //   - Write the first transition row (from=original, to=Failed).
                    //
                    // Arc 2 (depends on retry budget):
                    //   a) Failed → Pending (retry budget not exhausted)
                    //      - Validate via lifecycle::transition.
                    //      - Persist status=Pending, clear claim_token.
                    //      - No additional CMT event.
                    //      - Write second transition row (from=Failed, to=Pending,
                    //        reason="retry").
                    //   b) Failed → DeadLetter (budget exhausted)
                    //      - Validate via lifecycle::transition.
                    //      - Persist status=DeadLetter.
                    //      - Stamp PAYLOAD_DEAD_LETTER_EVENT chained to prior.
                    //      - Write second transition row (from=Failed, to=DeadLetter,
                    //        reason="dead_letter").
                    //
                    // This ensures the audit log and CMT chain contain the real
                    // Claimed→Failed→Pending/DeadLetter path.  Replay can
                    // reconstruct the full history from the two-row sequence.
                    // -------------------------------------------------------

                    // --- Arc 1: Claimed/Running → Failed ---

                    // Validate the arc (Claimed/Running → Failed must be legal).
                    ::spacetimedb_fabric::lifecycle::transition(
                        __from,
                        ::spacetimedb_fabric::types::LifecycleStatus::Failed,
                    )?;
                    // Increment attempt counter before persisting Failed.
                    __row.attempt_count = __row.attempt_count.saturating_add(1);
                    // Set status to Failed and persist.
                    __row.status = ::spacetimedb_fabric::types::LifecycleStatus::Failed as u8;
                    __row.updated_at = __now_micros;
                    // FAB-004: stamp CMT PAYLOAD_FAILED_EVENT (base+5) for the
                    // Claimed/Running→Failed arc; this is the arc's own CMT tag
                    // (AUD-FAB-001 F2 fix — formerly causal_event_id=0 sentinel).
                    #fail_cmt
                    // FAB-003: first transition row — Claimed/Running → Failed.
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        payload_id: __payload_id,
                        from_status: __from_status,
                        to_status: ::spacetimedb_fabric::types::LifecycleStatus::Failed as u8,
                        primitive_id: None,
                        causal_event_id: __failed_event_id,
                        at: __now_micros,
                        reason: String::from("failed"),
                    });

                    // --- Arc 2: Failed → Pending (retry) or Failed → DeadLetter ---

                    // B4 (SPEC §6.3): retry vs dead-letter uses the policy-resolved
                    // effective budget, not the payload's raw max_attempts.
                    if __row.attempt_count < __effective_max_attempts {
                        // Retry arc: Failed → Pending.
                        // Validate the second arc (Failed → Pending must be legal).
                        ::spacetimedb_fabric::lifecycle::transition(
                            ::spacetimedb_fabric::types::LifecycleStatus::Failed,
                            ::spacetimedb_fabric::types::LifecycleStatus::Pending,
                        )?;
                        // Set status to Pending and clear claim_token for re-claim.
                        __row.status = ::spacetimedb_fabric::types::LifecycleStatus::Pending as u8;
                        __row.claim_token = None;
                        // Two-update pattern (intentional, now inside the shared fragment):
                        // persist status=Pending + cleared claim_token before the CMT host
                        // call; the second update persists last_causal_event_id after it.
                        // Group D (EVAL-035): stamp a distinct PAYLOAD_RETRY_EVENT (base+7)
                        // chained to the Failed event. This gives the retry re-queue its own
                        // CMT tag so replay can distinguish it from the Failed arc itself.
                        #retry_cmt
                        __sidecars.record_transition(#transition_struct {
                            transition_id: 0,
                            payload_id: __payload_id,
                            from_status: ::spacetimedb_fabric::types::LifecycleStatus::Failed as u8,
                            to_status: ::spacetimedb_fabric::types::LifecycleStatus::Pending as u8,
                            primitive_id: None,
                            causal_event_id: __retry_event_id,
                            at: __now_micros,
                            reason: String::from("retry"),
                        });
                    } else {
                        // Budget exhausted: Failed → DeadLetter.
                        // Validate the second arc (Failed → DeadLetter must be legal).
                        ::spacetimedb_fabric::lifecycle::transition(
                            ::spacetimedb_fabric::types::LifecycleStatus::Failed,
                            ::spacetimedb_fabric::types::LifecycleStatus::DeadLetter,
                        )?;
                        __row.status = ::spacetimedb_fabric::types::LifecycleStatus::DeadLetter as u8;
                        // FAB-004: stamp PAYLOAD_DEAD_LETTER_EVENT, chained to
                        // the Failed event (not the prior Claimed/Running event).
                        #fail_dl_cmt
                        // FAB-003: second transition row — Failed → DeadLetter.
                        __sidecars.record_transition(#transition_struct {
                            transition_id: 0,
                            payload_id: __payload_id,
                            from_status: ::spacetimedb_fabric::types::LifecycleStatus::Failed as u8,
                            to_status: ::spacetimedb_fabric::types::LifecycleStatus::DeadLetter as u8,
                            primitive_id: None,
                            causal_event_id: __dl_event_id,
                            at: __now_micros,
                            reason: String::from("dead_letter"),
                        });
                    }
                    Ok(__row)
                }

                fn cancel(
                    &self,
                    __payload_id: u64,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_fabric::error::FabricError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.payload_id().find(__payload_id) else {
                        return Err(::spacetimedb_fabric::error::FabricError::NotFound(__payload_id));
                    };
                    let __from_status = __row.status;
                    let __from = ::spacetimedb_fabric::types::LifecycleStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_fabric::error::FabricError::IllegalTransition {
                            from: __from_status,
                            to: ::spacetimedb_fabric::types::LifecycleStatus::Cancelled as u8,
                        })?;
                    let __to = ::spacetimedb_fabric::types::LifecycleStatus::Cancelled;
                    ::spacetimedb_fabric::lifecycle::transition(__from, __to)?;
                    __row.status = __to as u8;
                    __row.updated_at = __now_micros;
                    // Group D (EVAL-035): stamp distinct PAYLOAD_CANCELLED_EVENT (base+9)
                    // so replay can distinguish cancelled from a successful settle (DONE).
                    #cancel_cmt
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        payload_id: __payload_id,
                        from_status: __from_status,
                        to_status: __to as u8,
                        primitive_id: None,
                        causal_event_id: __event_id,
                        at: __now_micros,
                        reason: String::from("cancelled"),
                    });
                    Ok(__row)
                }

                fn dead_letter(
                    &self,
                    __payload_id: u64,
                    __now_micros: u64,
                    __sidecars: &#sidecars_struct,
                ) -> Result<#name, ::spacetimedb_fabric::error::FabricError> {
                    use spacetimedb::Table as _;
                    let Some(mut __row) = self.payload_id().find(__payload_id) else {
                        return Err(::spacetimedb_fabric::error::FabricError::NotFound(__payload_id));
                    };
                    let __from_status = __row.status;
                    let __from = ::spacetimedb_fabric::types::LifecycleStatus::from_u8(__from_status)
                        .ok_or(::spacetimedb_fabric::error::FabricError::IllegalTransition {
                            from: __from_status,
                            to: ::spacetimedb_fabric::types::LifecycleStatus::DeadLetter as u8,
                        })?;
                    let __to = ::spacetimedb_fabric::types::LifecycleStatus::DeadLetter;
                    ::spacetimedb_fabric::lifecycle::transition(__from, __to)?;
                    __row.status = __to as u8;
                    __row.updated_at = __now_micros;
                    #dead_letter_cmt
                    __sidecars.record_transition(#transition_struct {
                        transition_id: 0,
                        payload_id: __payload_id,
                        from_status: __from_status,
                        to_status: __to as u8,
                        primitive_id: None,
                        causal_event_id: __event_id,
                        at: __now_micros,
                        reason: String::from("dead_letter"),
                    });
                    Ok(__row)
                }
            }
        };
    }
}

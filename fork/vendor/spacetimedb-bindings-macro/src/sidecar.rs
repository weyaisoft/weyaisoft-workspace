//! TR-14: shared sidecar-table synthesis for the three engine macros.
//!
//! Every engine macro (`fabric_payload`, `context_frame`, `memory_engine`)
//! synthesizes companion "sidecar" tables next to the user's table: audit
//! logs, vector members, version logs, context items. Before TR-14 each of
//! the eight generator functions hand-copied the same ~15-line tail
//! (synthesize `DeriveInput` → build table args → `TableArgs::parse` →
//! `table::table_impl` → splice). This module owns that tail once.
//!
//! Factoring altitude (per the tech review): **`quote!` fragments, not a
//! unified runtime engine trait** — the engines genuinely diverge in their
//! runtime semantics; only the *table synthesis mechanics* are shared.

use heck::ToSnakeCase;
use proc_macro2::{Span, TokenStream};
use quote::{format_ident, quote};
use syn::parse_quote;
use syn::Ident;

use crate::table::{self, TableArgs};

/// Everything that varies between the eight sidecar tables.
pub(crate) struct SidecarSpec<'a> {
    /// The user's table struct name (e.g. `Memories`); the sidecar struct is
    /// `{name}{struct_suffix}`.
    pub name: &'a Ident,
    /// The user's accessor ident (e.g. `memory`); the sidecar table name is
    /// `{snake(accessor)}_{table_suffix}` and its accessor is
    /// `{accessor}_{accessor_suffix}`.
    pub accessor: &'a Ident,
    /// Suffix for the generated struct ident (e.g. `"FabricContextRequest"`).
    pub struct_suffix: &'a str,
    /// Suffix for the table name string (e.g. `"fabric_ctx_req"`).
    pub table_suffix: &'a str,
    /// Suffix for the accessor ident (e.g. `"fabric_ctx_req"`, `"vec"`).
    /// Often equals `table_suffix`, but not always (memory uses short forms).
    pub accessor_suffix: &'a str,
    /// Emit `public,` in the table args. Engine policy differs: fabric and
    /// context sidecars are private unless the user opts in with
    /// `public_sidecars` (AUD-FAB-001 F5); the memory vec sidecar is always
    /// public (subscription-driven recall); version/summary are private.
    pub public: bool,
    /// Extra derives appended after `spacetimedb::__TableHelper`, including
    /// the leading comma (e.g. `quote!(, Clone)`); empty for none.
    pub extra_derives: TokenStream,
    /// The struct body: fields with their attributes and doc comments.
    pub fields: TokenStream,
    /// Trailing table args after `name`/`accessor`/visibility — typically
    /// `index(...)` declarations, with trailing comma; empty for none.
    pub extra_args: TokenStream,
}

/// Synthesize one sidecar table: the struct definition plus the full
/// `#[table]` emission (`table::table_impl`) for it.
pub(crate) fn synth_sidecar_table(spec: SidecarSpec<'_>) -> syn::Result<TokenStream> {
    let sidecar_struct = format_ident!("{}{}", spec.name, spec.struct_suffix);
    let table_name_str = format!("{}_{}", spec.accessor.to_string().to_snake_case(), spec.table_suffix);
    let sidecar_accessor = format_ident!("{}_{}", spec.accessor, spec.accessor_suffix);

    let fields = &spec.fields;
    let extra_derives = &spec.extra_derives;
    let sidecar_input: syn::DeriveInput = parse_quote! {
        #[derive(spacetimedb::__TableHelper #extra_derives)]
        pub struct #sidecar_struct {
            #fields
        }
    };

    let table_name_lit = syn::LitStr::new(&table_name_str, Span::call_site());
    let visibility_ts = if spec.public { quote! { public, } } else { quote! {} };
    let extra_args = &spec.extra_args;
    let sidecar_args_ts = quote! {
        name = #table_name_lit,
        accessor = #sidecar_accessor,
        #visibility_ts
        #extra_args
    };
    let sidecar_args = TableArgs::parse(sidecar_args_ts, &sidecar_struct)?;
    let sidecar_emission = table::table_impl(sidecar_args, &sidecar_input)?;

    Ok(quote! {
        #sidecar_input
        #sidecar_emission
    })
}

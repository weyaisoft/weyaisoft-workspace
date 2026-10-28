// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 ARC-0014 IMP-0010 REQ-0025
//! Placeholder module so the vendored dependencies build; spike S4's ticket replaces it with the store.
use spacetimedb::{reducer, table, ReducerContext, Table};

#[table(accessor = capsule)]
pub struct Capsule {
    #[primary_key]
    id: String,
    body: String,
}

#[reducer]
pub fn put(ctx: &ReducerContext, id: String, body: String) {
    ctx.db.capsule().insert(Capsule { id, body });
}

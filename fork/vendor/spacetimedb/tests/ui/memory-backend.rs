#[spacetimedb::table(
    accessor = memory_item,
    memory(memoriesdb(
        temporal_col = created_at,
        embedding_low_col = embedding_low,
        embedding_high_col = embedding_high
    ))
)]
pub struct MemoryItem {
    created_at: u64,
    embedding_low: Vec<f32>,
    embedding_high: Vec<f32>,
}

#[spacetimedb::table(
    accessor = bad_memory_missing_column,
    memory(hippocampus(signature_dims = 128, token_stream_col = missing_tokens))
)]
pub struct BadMemoryMissingColumn {
    tokens: String,
}

#[spacetimedb::table(accessor = bad_memory_missing_key, memory(mmp()))]
pub struct BadMemoryMissingKey {
    id: u64,
}

#[spacetimedb::reducer]
fn memory_backend_descriptor_type(_ctx: &spacetimedb::ReducerContext) {
    let _: () = <memory_item__TableHandle as spacetimedb::table::TableInternal>::MEMORY_BACKEND;
}

fn main() {}

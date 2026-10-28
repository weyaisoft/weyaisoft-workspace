#[spacetimedb::table(accessor = item)]
pub struct Item {
    id: u64,
    #[index(vector, dims = 3)]
    embedding: Vec<f32>,
}

#[spacetimedb::table(
    accessor = item_with_named_vector,
    index(accessor = by_embedding, vector(column = embedding, dims = 3))
)]
pub struct ItemWithNamedVector {
    id: u64,
    embedding: Vec<f32>,
}

#[spacetimedb::reducer]
fn vector_index_accessor_type(ctx: &spacetimedb::ReducerContext) {
    let _: () = ctx.db.item().embedding();
    let _: () = ctx.db.item_with_named_vector().by_embedding();
}

fn main() {}

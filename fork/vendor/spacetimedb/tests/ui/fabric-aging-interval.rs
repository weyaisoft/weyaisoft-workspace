use spacetimedb::table;

#[table(accessor = zero, fabric_payload(dims = 8, aging_tick_ms = 0))]
pub struct Zero {}

#[table(accessor = overflow, fabric_payload(dims = 8, aging_tick_ms = 9_223_372_036_854_776))]
pub struct Overflow {}

fn main() {}

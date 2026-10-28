#![deny(warnings)]

#[spacetimedb::worldline_operation]
fn typed_worldline_access() -> [u8; 16] {
    worldline.worldline
}

fn main() {
    let _ = typed_worldline_access as fn() -> [u8; 16];
}

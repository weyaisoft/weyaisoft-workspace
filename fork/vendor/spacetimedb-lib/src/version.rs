const CLI_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const GIT_HASH: &str = env!("GIT_HASH");

/// Monotonic fork build number (from `FORK-VERSION` at the workspace root), baked
/// by this crate's `build.rs`. Ordered on top of the upstream base version so a
/// fork build can be compared as "newer" and drift detected — the git commit
/// alone cannot. `dev` when built without the file. This is the single source; the
/// CLI and standalone host both read it from here rather than re-baking their own.
pub const FORK_VERSION: &str = env!("FORK_VERSION");

pub fn spacetimedb_lib_version() -> &'static str {
    CLI_VERSION
}

/// The fork build number as a string (`"1"`, `"2"`, … or `"dev"`). See [`FORK_VERSION`].
pub fn fork_build_version() -> &'static str {
    FORK_VERSION
}

use std::process::Command;

// https://stackoverflow.com/questions/43753491/include-git-commit-hash-as-string-into-rust-program
#[allow(clippy::disallowed_macros)]
fn main() {
    emit_git_rerun_triggers();
    let git_hash = find_git_hash();
    println!("cargo:rustc-env=GIT_HASH={git_hash}");

    let fork_version = read_fork_version();
    println!("cargo:rustc-env=FORK_VERSION={fork_version}");
    println!("cargo:rerun-if-changed=../../FORK-VERSION");
}

/// The fork's monotonic build number, read from `FORK-VERSION` at the cargo
/// workspace root. Baked here in `spacetimedb-lib` (the single source) so every
/// crate that depends on lib — the CLI (`--version`), the standalone host
/// (`/status`), and guest modules — reports the same number without duplicating
/// the read. Surfaced on top of the upstream base version so downstream can order
/// fork builds and detect drift (a git commit hash cannot be compared for
/// "newer"; a monotonic integer can). Never reset across upstream rebases. Falls
/// back to `dev` when the file is absent (e.g. a partial checkout).
fn read_fork_version() -> String {
    let manifest = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR is set by Cargo");
    let path = std::path::Path::new(&manifest)
        .join("..")
        .join("..")
        .join("FORK-VERSION");
    match std::fs::read_to_string(&path) {
        Ok(contents) => {
            let trimmed = contents.trim();
            if trimmed.is_empty() {
                "dev".to_string()
            } else {
                trimmed.to_string()
            }
        }
        Err(_) => "dev".to_string(),
    }
}

/// Re-run (re-bake `GIT_HASH`) when the checked-out commit changes; otherwise the
/// embedded hash goes stale across `checkout`/`merge`. No-op under Nix.
///
/// In a linked worktree `HEAD` lives in the worktree's own git dir, but branch refs and
/// `packed-refs` live in the common git dir. Watching a path that doesn't exist makes Cargo
/// rerun this script on every build, so each trigger names the file Git actually updates.
#[allow(clippy::disallowed_macros)]
fn emit_git_rerun_triggers() {
    if nix_injected_commit_hash().is_some() {
        return;
    }
    let git_path = |arg: &str| {
        let out = Command::new("git").args(["rev-parse", arg]).output().ok()?;
        let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
        (out.status.success() && !path.is_empty()).then(|| std::path::PathBuf::from(path))
    };
    let Some(git_dir) = git_path("--absolute-git-dir") else {
        return;
    };
    // `--git-common-dir` may be relative to the current directory; resolve it.
    let common_dir = git_path("--git-common-dir")
        .map(|p| if p.is_absolute() { p } else { std::env::current_dir().map(|d| d.join(&p)).unwrap_or(p) })
        .unwrap_or_else(|| git_dir.clone());
    println!("cargo:rerun-if-changed={}", git_dir.join("HEAD").display());
    if let Ok(sym) = Command::new("git").args(["symbolic-ref", "-q", "HEAD"]).output()
        && sym.status.success()
    {
        let refname = String::from_utf8_lossy(&sym.stdout).trim().to_string();
        if !refname.is_empty() {
            let loose = common_dir.join(&refname);
            // A packed branch has no loose ref file; `packed-refs` below covers it.
            if loose.exists() {
                println!("cargo:rerun-if-changed={}", loose.display());
            }
        }
    }
    let packed = common_dir.join("packed-refs");
    if packed.exists() {
        println!("cargo:rerun-if-changed={}", packed.display());
    }
}

fn nix_injected_commit_hash() -> Option<String> {
    use std::env::VarError;
    // Our flake.nix sets this environment variable to be our git commit hash during the build.
    // This is important because git metadata is otherwise not available within the nix build sandbox,
    // and we don't install the git command-line tool in our build.
    match std::env::var("SPACETIMEDB_NIX_BUILD_GIT_COMMIT") {
        Ok(commit_sha) => {
            // Var is set, we're building under Nix.
            Some(commit_sha)
        }

        Err(VarError::NotPresent) => {
            // Var is not set, we're not in Nix.
            None
        }
        Err(VarError::NotUnicode(gross)) => {
            // Var is set but is invalid unicode, something is very wrong.
            panic!("Injected commit hash is not valid unicode: {gross:?}")
        }
    }
}

#[allow(clippy::disallowed_macros)]
fn find_git_hash() -> String {
    nix_injected_commit_hash().unwrap_or_else(|| {
        // When we're *not* building in Nix, we can assume that git metadata is still present in the filesystem,
        // and that the git command-line tool is installed.
        let output = Command::new("git").args(["rev-parse", "HEAD"]).output().unwrap();
        let hash = String::from_utf8(output.stdout).unwrap().trim().to_string();
        let valid = output.status.success() && hash.len() == 40 && hash.bytes().all(|b| b.is_ascii_hexdigit());
        if !valid {
            // Never let an empty or garbled commit be cached into the binary's version stamp: warn, and
            // watch a path that never exists so the next build asks Git again.
            println!(
                "cargo:warning=GIT_HASH unavailable (git rev-parse HEAD failed: {}); the build will retry",
                String::from_utf8_lossy(&output.stderr).trim()
            );
            println!("cargo:rerun-if-changed=.git-hash-unavailable-retry");
        }
        hash
    })
}

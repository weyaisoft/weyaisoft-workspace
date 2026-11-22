// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010
//! Embed the installed schema set; the module never reads a filesystem at run time.
use std::{env, fs, path::{Path, PathBuf}};
fn files(dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "json")).collect();
    files.sort(); files
}
fn migrations(dir: &Path) -> Vec<PathBuf> {
    let mut found: Vec<(u64, PathBuf)> = files(dir).into_iter().filter_map(|p| {
        let version = p.file_name()?.to_str()?.strip_prefix("setting-migration-")?.strip_suffix(".json")?.parse().ok()?;
        Some((version, p))
    }).collect();
    found.sort();
    found.into_iter().map(|(_, p)| p).collect()
}
fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let root = manifest.parent().unwrap().parent().unwrap();
    let schemas = root.join("capsuleer-schemas");
    let compiler_root = root.join("crates").join("capsule-compiler").join("../../capsuleer-schemas");
    let mut out = String::from("pub const SCHEMAS: &[(&str, &str)] = &[\n");
    for file in files(&schemas.join("schemas")) {
        if file.file_name().unwrap() == "index.json" { continue; }
        out.push_str(&format!("({:?}, include_str!({:?})),\n", file.file_name().unwrap().to_str().unwrap(), file));
    }
    out.push_str(&format!("];\npub const INDEX: &str = include_str!({:?});\n", schemas.join("schemas/index.json")));
    out.push_str("pub const BASELINE: &[(&str, &str)] = &[\n");
    let mut paths: Vec<_> = ["catalogue/settings.json", "catalogue/setting-ledger.json", "catalogue/text.en-GB.json", "catalogue/core.json"]
        .iter().map(|p| schemas.join(p)).collect();
    // What every world holds: the catalogues, every shipped setting-catalogue migration in version order (as
    // capsule_compiler::setting_migrations loads them), the text, the themes and the platform's own capsules (the About
    // and Help dialogs, BRN-0124). scripts/dev_store.py's world_documents reads this baseline in the same order.
    paths.extend(migrations(&schemas.join("catalogue")));
    paths.extend(files(&schemas.join("themes")));
    paths.extend(files(&schemas.join("platform")));
    let entry = |file: &Path| {
        let name = compiler_root.join(file.strip_prefix(&schemas).unwrap()).display().to_string();
        format!("({name:?}, include_str!({file:?})),\n")
    };
    for file in &paths { out.push_str(&entry(file)); }
    out.push_str("];\n");
    // The schema examples, apart from the baseline: CAS's world loads them beside its frame (scripts/dev_store.py WORLDS)
    // and the store's tests use them; a blank world holds none.
    out.push_str("pub const EXAMPLES: &[(&str, &str)] = &[\n");
    for file in files(&schemas.join("examples/valid")) { out.push_str(&entry(&file)); }
    out.push_str("];\n");
    out.push_str("/// The baseline, then the schema examples, in the order CAS's world loads them: the world the store's tests use.\n");
    out.push_str("pub static WITH_EXAMPLES: std::sync::LazyLock<Vec<(&str, &str)>> =\n");
    out.push_str("    std::sync::LazyLock::new(|| BASELINE.iter().chain(EXAMPLES).copied().collect());\n");
    // Every setting catalogue this build released before the one it ships, kept apart from the baseline (a world holds one
    // catalogue): a catalogue step saves only what was released for its version.
    out.push_str("pub const RELEASES: &[(&str, &str)] = &[\n");
    for file in files(&schemas.join("catalogue").join("releases")) {
        out.push_str(&format!("({:?}, include_str!({file:?})),\n", file.file_name().unwrap().to_str().unwrap()));
    }
    out.push_str("];\n");
    // packages/platform, the world's Platform settings capsule and its text (REQ-0010 step 4): the core adoption puts it
    // in a world that lacks it when it moves stored system limit values into it.
    out.push_str("pub const PLATFORM_PACKAGE: &[(&str, &str)] = &[\n");
    let platform = root.join("packages").join("platform");
    for file in files(&platform) {
        out.push_str(&format!("({:?}, include_str!({file:?})),\n", format!("packages/platform/{}", file.file_name().unwrap().to_str().unwrap())));
    }
    out.push_str("];\n");
    println!("cargo:rerun-if-changed={}", platform.display());
    println!("cargo:rerun-if-changed={}", schemas.display());
    fs::write(PathBuf::from(env::var("OUT_DIR").unwrap()).join("embedded.rs"), out).unwrap();
}

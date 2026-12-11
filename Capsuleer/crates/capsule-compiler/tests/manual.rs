// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0034 ARC-0015 IMP-0020 TST-0018
use std::{fs, path::{Path, PathBuf}, process::{Command, Output}};

fn inputs(dir: &Path) -> Vec<PathBuf> {
    let mut paths: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "json") && p.file_name().unwrap() != "text.en-GB.json").collect();
    paths.sort(); paths
}
// Inputs in one folder are given by name, run from that folder: CAS's documents as absolute paths pass Windows'
// command-line limit.
fn capc(output: &Path, paths: &[PathBuf], check: bool) -> Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_capc"));
    cmd.arg("manual").arg("--output").arg(output);
    if check { cmd.arg("--check"); }
    match paths.first().and_then(|p| p.parent()).filter(|dir| paths.iter().all(|p| p.parent() == Some(*dir))) {
        Some(dir) => { cmd.current_dir(dir).args(paths.iter().map(|p| p.file_name().unwrap())); }
        None => { cmd.args(paths); }
    }
    #[cfg(windows)] { use std::os::windows::process::CommandExt; cmd.creation_flags(0x08000000); }
    cmd.output().unwrap()
}

#[test]
fn manual_covers_catalogue_capsules_and_family_and_checks_bytes() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let paths = inputs(&root.join("packages/cas/frame"));
    let out = root.join("target").join(format!("manual-{}.md", std::process::id()));
    let run = capc(&out, &paths, false);
    assert!(run.status.success(), "{} {}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
    let manual = fs::read_to_string(&out).unwrap();
    let core: serde_json::Value = serde_json::from_slice(&fs::read(root.join("capsuleer-schemas/catalogue/core.json")).unwrap()).unwrap();
    for ty in core["types"].as_array().unwrap() { assert!(manual.contains(&format!("### {}\n", ty["id"].as_str().unwrap()))); }
    let member = manual.split("### cas.header.home\n").nth(1).unwrap().split("\n### ").next().unwrap();
    assert!(member.contains("Brand, title and page tabs for CAS."));
    assert!(member.contains("The top bar holds the app title and one tab for each page."));
    assert!(capc(&out, &paths, true).status.success());
    assert!(capc(&out, &paths, false).status.success());
    assert_eq!(fs::read_to_string(&out).unwrap(), manual);
    assert!(manual.ends_with('\n') && !manual.ends_with("\n\n"));
    fs::write(&out, "stale\n").unwrap();
    let stale = capc(&out, &paths, true);
    assert_eq!(stale.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&stale.stderr).contains("manual differs:"));
    fs::remove_file(out).unwrap();
}

#[test]
fn committed_manual_is_current() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let manual = root.join("packages/cas/manual.md");
    let run = capc(&manual, &inputs(&root.join("packages/cas/frame")), true);
    assert!(run.status.success(), "{} {}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
}

#[test]
fn unknown_title_is_refused_without_writing_output() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let dir = root.join("target").join(format!("manual-missing-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    for path in fs::read_dir(root.join("packages/cas/frame")).unwrap() {
        let path = path.unwrap().path(); fs::copy(&path, dir.join(path.file_name().unwrap())).unwrap();
    }
    let app = dir.join("app.json");
    let text = fs::read_to_string(&app).unwrap().replace("cas.app.title", "cas.no_such_title");
    fs::write(&app, text).unwrap();
    let out = dir.join("manual.md");
    let run = capc(&out, &inputs(&dir), false);
    assert_eq!(run.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&run.stdout).contains("cas.no_such_title"));
    assert!(!out.exists());
    fs::remove_dir_all(dir).unwrap();
}

// Ticket 2484: the manual lists every capsule type its checked world declares or uses, package types included, and follows
// a catalogue change. Each test works in a copy of the schemas root and the CAS frame under target/, so the real files are
// never touched.
fn copy_dir(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap(); let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() { copy_dir(&entry.path(), &target); } else { fs::copy(entry.path(), target).unwrap(); }
    }
}
/// A scratch folder holding a copy of the schemas root and of the CAS frame: (folder, schemas, frame).
fn scratch(name: &str) -> (PathBuf, PathBuf, PathBuf) {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let dir = root.join("target").join(format!("manual-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    copy_dir(&root.join("capsuleer-schemas"), &dir.join("schemas"));
    copy_dir(&root.join("packages/cas/frame"), &dir.join("frame"));
    (dir.clone(), dir.join("schemas"), dir.join("frame"))
}
fn capc_in(schemas: &Path, output: &Path, paths: &[PathBuf], check: bool) -> Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_capc"));
    cmd.arg("manual").arg("--schemas").arg(schemas).arg("--output").arg(output);
    if check { cmd.arg("--check"); }
    // Each input relative to the scratch folder, run from there: CAS's documents as absolute paths pass Windows'
    // 32,767-character command line.
    let base = schemas.parent().unwrap();
    cmd.current_dir(base).args(paths.iter().map(|path| path.strip_prefix(base).unwrap_or(path)));
    #[cfg(windows)] { use std::os::windows::process::CommandExt; cmd.creation_flags(0x08000000); }
    cmd.output().unwrap()
}
fn succeeds(run: &Output) {
    assert!(run.status.success(), "{} {}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
}
fn replace_once(file: &Path, from: &str, to: &str) {
    let text = fs::read_to_string(file).unwrap();
    assert_eq!(text.matches(from).count(), 1, "{from} should occur once in {}", file.display());
    fs::write(file, text.replace(from, to)).unwrap();
}
/// The "## Capsule types" part of a manual.
fn types_part(manual: &str) -> &str {
    manual.split("## Capsule types\n\n").nth(1).unwrap().split("\n## Capsules\n").next().unwrap()
}
/// The block under "### <id>" in the types part, up to the next heading.
fn type_block<'a>(manual: &'a str, id: &str) -> &'a str {
    types_part(manual).split(&format!("### {id}\n\n")).nth(1).unwrap_or_else(|| panic!("no heading for {id}")).split("\n### ").next().unwrap()
}

#[test]
fn manual_lists_package_types_with_version_label_and_purpose() {
    let (dir, schemas, frame) = scratch("package-types");
    let out = dir.join("manual.md");
    succeeds(&capc_in(&schemas, &out, &inputs(&frame), false));
    let manual = fs::read_to_string(&out).unwrap();
    // The four package types the CAS image uses, with the label each resolves to and the purpose its package declares.
    for (id, label, purpose) in [
        ("acme.heatmap", "Heatmap", "A heatmap of light levels across rooms."),
        ("reviewchecks.script_type", "Script", "A script that explicitly hosts"),
        ("statusline.panel", "Panel", "A panel whose own program publishes its status text."),
        ("typed.rule", "Package comparison", "Compares two supplied percenta"),
    ] {
        let block = type_block(&manual, id);
        assert!(block.contains("- Version: 1\n"), "{id}: {block}");
        assert!(block.contains(&format!("- Label: {label}\n")), "{id}: {block}");
        assert!(block.contains(&format!("- Purpose: {purpose}")), "{id}: {block}");
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn manual_types_are_sorted_by_id_and_core_blocks_keep_their_form() {
    let (dir, schemas, frame) = scratch("type-order");
    let out = dir.join("manual.md");
    succeeds(&capc_in(&schemas, &out, &inputs(&frame), false));
    let manual = fs::read_to_string(&out).unwrap();
    let ids: Vec<&str> = types_part(&manual).lines().filter_map(|l| l.strip_prefix("### ")).collect();
    let mut sorted = ids.clone(); sorted.sort(); sorted.dedup();
    assert_eq!(ids, sorted, "one heading per type, sorted by id");
    assert!(ids.contains(&"acme.heatmap") && !ids.contains(&"acme.heatmap.main"), "a type gets a heading, its capsules don't: {ids:?}");
    let core: serde_json::Value = serde_json::from_slice(&fs::read(schemas.join("catalogue/core.json")).unwrap()).unwrap();
    let text: serde_json::Value = serde_json::from_slice(&fs::read(schemas.join("catalogue/text.en-GB.json")).unwrap()).unwrap();
    for ty in core["types"].as_array().unwrap() {
        let (id, key) = (ty["id"].as_str().unwrap(), ty["label_key"].as_str().unwrap());
        let block = format!("### {id}\n\n- Version: {}\n- Label: {}\n- Purpose: {}\n\n", ty["version"], text["entries"][key].as_str().unwrap(), ty["purpose"].as_str().unwrap());
        assert!(manual.contains(&block), "core type {id} keeps its current form");
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn manual_follows_a_core_catalogue_change() {
    let (dir, schemas, frame) = scratch("core-change");
    let (out, paths) = (dir.join("manual.md"), inputs(&frame));
    succeeds(&capc_in(&schemas, &out, &paths, false));
    let earlier = fs::read_to_string(&out).unwrap();
    let old = "A page: the main area a navigation entry opens.";
    let new = "A page, reworded by the 2484 catalogue test.";
    assert!(earlier.contains(old) && !earlier.contains(new));
    replace_once(&schemas.join("catalogue/core.json"), old, new);
    // The earlier manual is now out of date, and --check says so without touching it.
    let stale = capc_in(&schemas, &out, &paths, true);
    assert_eq!(stale.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&stale.stderr).contains("manual differs:"));
    assert_eq!(fs::read_to_string(&out).unwrap(), earlier);
    succeeds(&capc_in(&schemas, &out, &paths, false));
    let later = fs::read_to_string(&out).unwrap();
    assert!(later.contains(new) && !later.contains(old));
    succeeds(&capc_in(&schemas, &out, &paths, true));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn manual_follows_a_package_type_change() {
    let (dir, schemas, frame) = scratch("package-change");
    let (out, paths) = (dir.join("manual.md"), inputs(&frame));
    succeeds(&capc_in(&schemas, &out, &paths, false));
    let earlier = fs::read_to_string(&out).unwrap();
    let (old, new) = ("A heatmap of light levels across rooms.", "A heatmap, reworded by the 2484 package test.");
    assert!(earlier.contains(old), "the package type's purpose is in the manual before the change");
    replace_once(&schemas.join("examples/valid/package-acme.json"), old, new);
    let stale = capc_in(&schemas, &out, &paths, true);
    assert_eq!(stale.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&stale.stderr).contains("manual differs:"));
    succeeds(&capc_in(&schemas, &out, &paths, false));
    let later = fs::read_to_string(&out).unwrap();
    assert!(type_block(&later, "acme.heatmap").contains(&format!("- Purpose: {new}")));
    assert!(!later.contains(old));
    succeeds(&capc_in(&schemas, &out, &paths, true));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_package_type_whose_label_key_does_not_resolve_is_refused_without_writing_output() {
    let (dir, schemas, frame) = scratch("package-label");
    replace_once(&schemas.join("examples/valid/package-acme.json"), "\"label_key\": \"acme.heatmap\"", "\"label_key\": \"acme.no_such_label\"");
    let out = dir.join("manual.md");
    let run = capc_in(&schemas, &out, &inputs(&frame), false);
    assert_eq!(run.status.code(), Some(1));
    let stdout = String::from_utf8_lossy(&run.stdout);
    // Today the world check refuses it first (TXT_MISSING_KEY); the manual's own T_MANUAL refusal would do as well.
    assert!(stdout.contains("acme.no_such_label"), "refused with the key named: {stdout}");
    assert!(!out.exists());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_manual_input_that_is_not_a_capsule_file_is_refused_without_writing_output() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let out = root.join("target").join(format!("manual-not-capsule-{}.md", std::process::id()));
    let change_set = root.join("capsuleer-schemas/examples/invalid/codes-binding-twice.json");
    let run = capc(&out, &[change_set], false);
    assert_eq!(run.status.code(), Some(1));
    let stdout = String::from_utf8_lossy(&run.stdout);
    assert!(stdout.contains("T_MANUAL") && stdout.contains("manual inputs must be capsule files"), "{stdout}");
    assert!(!out.exists());
}

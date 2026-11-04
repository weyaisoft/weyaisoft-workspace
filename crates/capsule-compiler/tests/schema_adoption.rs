// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0008
//! Ticket 2665: a change set adopting the next installed version of a schema. The toolchain ships only version 1 of
//! each schema, so the corpus can show only refusals. Each test here copies capsuleer-schemas to a temporary folder,
//! installs a next version there (a copy of version 1 with the next $id, listed in that copy's index.json, then edited
//! as the test says), and runs both checkers against the copy: validate.mjs from the copy, capc with the copy as its root.
mod support;
use capsule_compiler::{Options, Session};
use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}, process::Command};

/// A copy of capsuleer-schemas with `name`'s next version installed, removed when dropped.
struct Installed(PathBuf);
impl Drop for Installed {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn copy_dir(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        if entry.file_type().unwrap().is_dir() { copy_dir(&entry.path(), &to.join(entry.file_name())); }
        else { fs::copy(entry.path(), to.join(entry.file_name())).unwrap(); }
    }
}
fn install(test: &str, name: &str, listed: bool, edit: impl Fn(&mut Value)) -> Installed {
    let root = std::env::temp_dir().join(format!("capsuleer-adoption-{}-{test}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    copy_dir(&support::root(), &root);
    let copy = Installed(root);
    let mut next = support::read(format!("schemas/{name}.schema.json"));
    next["$id"] = json!(format!("urn:capsuleer:{name}:2"));
    edit(&mut next);
    let file = format!("{name}-2.schema.json");
    fs::write(copy.0.join("schemas").join(&file), serde_json::to_string_pretty(&next).unwrap()).unwrap();
    if listed {
        let mut index = support::read("schemas/index.json");
        index["schemas"].as_array_mut().unwrap().push(json!({"file": file, "$id": format!("urn:capsuleer:{name}:2"),
            "purpose": format!("The next version of the {name} schema, installed by this test.")}));
        fs::write(copy.0.join("schemas/index.json"), serde_json::to_string_pretty(&index).unwrap()).unwrap();
    }
    copy
}
/// Section 2.4's adoption of the next version, with these puts.
fn adoption(name: &str, put: Value) -> Value {
    json!({"schema": "capsuleer/change-set@1", "id": format!("schemas.{name}-2"), "made_by": {"kind": "system", "id": "release"},
        "intent": format!("Move the world to {name} schema 2."), "base_world_revision": 0, "check_only": true,
        "schemas": [{"adopt": format!("urn:capsuleer:{name}:2"), "replaces": format!("urn:capsuleer:{name}:1")}],
        "put": put, "delete": [], "text": {}})
}
/// The stored keymaps.tables capsule at its next revision, its first binding switched off: valid under keymap 1.
fn keymap_put() -> Value {
    let mut capsule = support::read("examples/valid/keymap-tables.json");
    capsule["revision"] = json!(2);
    capsule["values"]["content.keymap.bindings"]["bindings"][0]["enabled"] = json!(false);
    json!([{"replaces_revision": 1, "capsule": capsule}])
}
/// Both checkers' verdicts on one change set against the copy, with their output.
fn verdicts(copy: &Installed, change: &Value) -> ((bool, String), (bool, String)) {
    let file = copy.0.join("adoption.json");
    fs::write(&file, serde_json::to_string_pretty(change).unwrap()).unwrap();
    let run = |command: &mut Command| {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let out = command.output().expect("the checker runs");
        (out.status.success(), format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)))
    };
    let reference = run(Command::new("node").arg(copy.0.join("validate.mjs")).arg(&file));
    let native = run(Command::new(env!("CARGO_BIN_EXE_capc")).arg("check").arg("--schemas").arg(&copy.0).arg(&file));
    (reference, native)
}

#[test]
fn an_installed_next_version_is_adopted_by_both_checkers() {
    let copy = install("plain", "keymap", true, |_| {});
    for (case, change) in [("alone", adoption("keymap", json!([]))), ("with a put", adoption("keymap", keymap_put()))] {
        let ((reference, js), (native, rust)) = verdicts(&copy, &change);
        assert!(reference, "validate.mjs, {case}: {js}");
        assert!(native, "capc, {case}: {rust}");
    }
    // The checked session checks the adoption in full and gets the full check's report; saving it is refused until
    // the store records adopted schemas, and the refusal leaves the held world as it was.
    let mut session = Session::with_world(&Options { root: copy.0.clone(), ..Options::default() });
    assert!(session.check_documents(&[], 0).accepted());
    let text = adoption("keymap", keymap_put()).to_string();
    let before = session.shortcuts();
    let incremental = session.check_documents(&[("adoption", &text)], 0);
    let after = session.shortcuts();
    let full = session.check_full_documents(&[("adoption", &text)], 0);
    assert!(incremental.accepted(), "{:?}", support::reasons(&incremental));
    assert_eq!(support::reasons(&incremental), support::reasons(&full));
    let taken: Vec<&str> = after.iter().filter(|(k, n)| before.get(*k) != Some(n)).map(|(k, _)| k.as_str()).collect();
    assert_eq!(taken, ["full"]);
    let mut saving = adoption("keymap", json!([]));
    saving["check_only"] = json!(false);
    let (checked, token) = session.check_change_set("adoption-save", &saving.to_string(), 0);
    assert!(checked.accepted(), "{:?}", support::reasons(&checked));
    let refused = session.advance(token.unwrap()).unwrap_err();
    assert!(refused.contains("saving a change set's schemas isn't supported yet"), "{refused}");
    assert!(session.check_documents(&[], 0).accepted(), "a refused save leaves the held world as it was");
}

#[test]
fn puts_in_the_set_are_checked_against_the_adopted_version() {
    // Keymap 2 allows only enabled bindings: no stored binding names enabled, but the put switches one off.
    let copy = install("puts", "keymap", true, |next| next["$defs"]["Binding"]["properties"]["enabled"] = json!({"const": true}));
    let ((reference, js), (native, rust)) = verdicts(&copy, &adoption("keymap", json!([])));
    assert!(reference && native, "the stored keymaps pass keymap 2: {js} {rust}");
    let ((reference, js), (native, rust)) = verdicts(&copy, &adoption("keymap", keymap_put()));
    assert!(!reference && js.contains("content.keymap.bindings") && js.contains("enabled"), "validate.mjs: {js}");
    assert!(!native && rust.contains("content.keymap.bindings") && rust.contains("enabled"), "capc: {rust}");
}

#[test]
fn a_stored_value_the_adopted_version_refuses_is_refused_by_both() {
    let copy = install("values", "keymap", true, |next| next["$defs"]["Keymap"]["properties"]["bindings"]["maxItems"] = json!(0));
    let ((reference, js), (native, rust)) = verdicts(&copy, &adoption("keymap", json!([])));
    assert!(!reference && js.contains("keymaps.tables") && js.contains("content.keymap.bindings"), "validate.mjs: {js}");
    assert!(!native && rust.contains("keymaps.tables") && rust.contains("content.keymap.bindings"), "capc: {rust}");
}

#[test]
fn a_stored_document_the_adopted_version_refuses_is_refused_by_both() {
    // Text 2 takes a bare language, so the stored en-GB text documents fail it.
    let copy = install("documents", "text", true, |next| next["properties"]["locale"]["pattern"] = json!("^[a-z]{2,3}$"));
    let ((reference, js), (native, rust)) = verdicts(&copy, &adoption("text", json!([])));
    let reason = "fails urn:capsuleer:text:2";
    assert!(!reference && js.contains("stored document text.en-GB.json") && js.contains(reason), "validate.mjs: {js}");
    assert!(!native && rust.contains("stored document ") && rust.contains("text.en-GB.json") && rust.contains(reason), "capc: {rust}");
    // An unedited copy of text 1 passes every stored document.
    let plain = install("documents-plain", "text", true, |_| {});
    let ((reference, js), (native, rust)) = verdicts(&plain, &adoption("text", json!([])));
    assert!(reference && native, "{js} {rust}");
}

#[test]
fn a_next_version_the_index_does_not_list_is_refused_by_both() {
    let copy = install("unlisted", "keymap", false, |_| {});
    let ((reference, js), (native, rust)) = verdicts(&copy, &adoption("keymap", json!([])));
    assert!(!reference && js.contains("missing schema keymap-2.schema.json"), "validate.mjs: {js}");
    assert!(!native && rust.contains("missing schema keymap-2.schema.json"), "capc: {rust}");
}

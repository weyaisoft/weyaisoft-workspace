// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039
// trace: REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 REQ-0026 ARC-0009 IMP-0007 IMP-0008 TST-0008 TST-0009
//! Ticket 2685: capc corpus, the check CI runs in place of node validate.mjs (retired by ticket 2717). The valid
//! examples pass together, and each examples/invalid file is refused with the refusal
//! capsuleer-schemas/examples/expect-capc.json pins for it: its code, path and message, in capc's own words. A pin that
//! no longer matches, or one for a file that doesn't exist, is refused by name.
use std::{fs, path::{Path, PathBuf}, process::Command};

fn capc(args: &[&str]) -> std::process::Output {
    let mut command = Command::new(env!("CARGO_BIN_EXE_capc"));
    command.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    command.output().unwrap()
}
fn copy_dir(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        if entry.file_type().unwrap().is_dir() { copy_dir(&entry.path(), &to.join(entry.file_name())); }
        else { fs::copy(entry.path(), to.join(entry.file_name())).unwrap(); }
    }
}
/// A copy of capsuleer-schemas under target/, removed when dropped.
struct Copy(PathBuf);
impl Drop for Copy {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// FAIL-0020: a cache's two ports sharing a type variable with different value types are refused once, at the port,
/// not once per pass over the cache (the log saw nine copies).
#[test]
fn a_shared_type_mismatch_is_refused_once_per_port() {
    let invalid = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas/examples/invalid");
    for name in ["cache-type-mismatch.json", "value-types-canonical-differs.json"] {
        let run = capc(&["check", invalid.join(name).to_str().unwrap()]);
        let stdout = String::from_utf8_lossy(&run.stdout);
        let refusals: Vec<&str> = stdout.lines().filter(|l| l.starts_with('{')).collect();
        assert!(!run.status.success(), "{name} is refused: {stdout}");
        assert_eq!(refusals.len(), 1, "{name}: {stdout}");
        assert!(refusals[0].contains("\"code\":\"T_SHARED_TYPE\"") && refusals[0].contains(".ports[1].value_type\""),
            "{name}: {stdout}");
    }
}

/// FAIL-0017: a script's trace ends at its first secret-decided step, as the runtime ends it. A step recorded after it,
/// or a loop still open around it, would show which way the secret went; the same trace without them is accepted.
#[test]
fn a_script_trace_ends_at_its_first_secret_decision() {
    let invalid = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas/examples/invalid");
    let refusals = |file: &Path| {
        let run = capc(&["check", file.to_str().unwrap()]);
        let lines: Vec<serde_json::Value> = String::from_utf8_lossy(&run.stdout).lines()
            .filter(|l| l.starts_with('{')).map(|l| serde_json::from_str(l).unwrap()).collect();
        lines.iter().map(|r| format!("{} {}", r["path"].as_str().unwrap().rsplit(".json").next().unwrap(), r["message"].as_str().unwrap())).collect::<Vec<_>>()
    };
    assert_eq!(refusals(&invalid.join("trace-step-after-secret-decision.json")),
        [".steps[2].capsule trace must not record observability.branch_script.start, after observability.branch_script.branch's redacted outcome"]);
    let open = invalid.join("trace-loop-open-at-secret-decision.json");
    assert_eq!(refusals(&open),
        [".steps[3].capsule trace must not record alerts.on_alert.each, still open at alerts.on_alert.tell's redacted outcome"]);
    let mut trace: serde_json::Value = serde_json::from_str(&fs::read_to_string(&open).unwrap()).unwrap();
    let dir = Copy(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target").join(format!("trace-end-{}", std::process::id())));
    fs::create_dir_all(&dir.0).unwrap();
    let file = dir.0.join("trace-end.json");
    // An earlier, finished visit of the loop (as an inner loop's under an outer one) ran before any secret decision and
    // is recorded; only the visit still open at the end is refused.
    let finished = trace["steps"][3].clone();
    trace["steps"].as_array_mut().unwrap().insert(1, finished);
    fs::write(&file, trace.to_string()).unwrap();
    assert_eq!(refusals(&file),
        [".steps[4].capsule trace must not record alerts.on_alert.each, still open at alerts.on_alert.tell's redacted outcome"]);
    trace["steps"].as_array_mut().unwrap().remove(4);
    trace["steps"].as_array_mut().unwrap().remove(1);
    fs::write(&file, trace.to_string()).unwrap();
    assert_eq!(refusals(&file), Vec::<String>::new());
}

#[test]
fn every_example_passes_or_gives_its_pinned_refusal() {
    let run = capc(&["corpus"]);
    let (stdout, stderr) = (String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
    assert!(run.status.success(), "{stdout}{stderr}");
    assert!(stdout.starts_with("PASS corpus: "), "{stdout}");
}

#[test]
fn a_pin_that_no_longer_matches_or_names_no_file_is_refused_by_name() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let copy = Copy(root.join("target").join(format!("corpus-check-{}", std::process::id())));
    let _ = fs::remove_dir_all(&copy.0);
    copy_dir(&root.join("capsuleer-schemas"), &copy.0);
    let pins_path = copy.0.join("examples/expect-capc.json");
    let mut pins: serde_json::Value = serde_json::from_str(&fs::read_to_string(&pins_path).unwrap()).unwrap();
    pins["app-with-home.json"]["message"] = "a reason capc doesn't give".into();
    pins["absent.json"] = serde_json::json!({"code": "S_FIELD", "path": "", "message": "unknown field x"});
    fs::write(&pins_path, serde_json::to_string_pretty(&pins).unwrap()).unwrap();
    let run = capc(&["corpus", "--schemas", copy.0.to_str().unwrap()]);
    let stderr = String::from_utf8_lossy(&run.stderr);
    assert_eq!(run.status.code(), Some(1), "{stderr}");
    assert!(stderr.contains("FAIL app-with-home.json: expected \"R_HOME_ROOT\" \".capsules[0].home\": \"a reason capc doesn't give\", got R_HOME_ROOT .capsules[0].home: an app is the root of its capsules and has no home"), "{stderr}");
    assert!(stderr.contains("FAIL examples/expect-capc.json names missing file absent.json"), "{stderr}");
}

#[test]
fn corpus_takes_no_inputs() {
    let run = capc(&["corpus", "capsuleer-schemas/examples/valid/rule-gate.json"]);
    assert_eq!(run.status.code(), Some(2));
}

/// A trace of a run from an earlier world must name each secret at a revision that world held it at. The checked corpus
/// can't hold such a trace (a change set can't store an older one), so this checks one at world revision 2.
#[test]
fn an_older_trace_naming_a_secret_revision_it_never_had_is_refused() {
    let schemas = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
    let mut trace: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(schemas.join("examples/valid/secret-trace.json")).unwrap()).unwrap();
    trace["run_id"] = "vault.report.later_revision".into();
    let post = trace["steps"].as_array_mut().unwrap().iter_mut().find(|s| s["capsule"] == "vault.report.post").unwrap();
    let input = post["inputs"].as_object_mut().unwrap().values_mut().find(|r| r.get("handle").is_some()).unwrap();
    input["handle"]["revision"] = 999.into();
    let dir = Copy(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target").join(format!("older-trace-{}", std::process::id())));
    fs::create_dir_all(&dir.0).unwrap();
    let file = dir.0.join("older-trace.json");
    fs::write(&file, serde_json::to_string_pretty(&trace).unwrap()).unwrap();
    let run = capc(&["check", "--schemas", schemas.to_str().unwrap(), "--world-revision", "2", file.to_str().unwrap()]);
    let stdout = String::from_utf8_lossy(&run.stdout);
    let first: serde_json::Value = serde_json::from_str(stdout.lines().next().unwrap_or("{}")).unwrap();
    assert_eq!(first["code"], "C_SECRET_RECORD", "{stdout}");
    assert_eq!(first["message"], "trace names a revision of secret vault.report.token it isn't at");
}

/// The same trace checked in a later world is an older trace: its record near a secret whose provenance no longer
/// resolves can't be trusted at all, so it is refused as unresolved rather than as a wrong record.
#[test]
fn an_older_trace_whose_secret_provenance_no_longer_resolves_is_refused() {
    let schemas = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
    let file = schemas.join("examples/invalid/trace-old-unresolved-secret.json");
    let run = capc(&["check", "--schemas", schemas.to_str().unwrap(), "--world-revision", "1", file.to_str().unwrap()]);
    let stdout = String::from_utf8_lossy(&run.stdout);
    let first: serde_json::Value = serde_json::from_str(stdout.lines().next().unwrap_or("{}")).unwrap();
    assert_eq!(first["code"], "T_SECRET_UNRESOLVED", "{stdout}");
    assert!(first["path"].as_str().unwrap().ends_with(".steps[1].inputs.token"), "{stdout}");
}

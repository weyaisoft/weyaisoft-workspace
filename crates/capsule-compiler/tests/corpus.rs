// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039
// trace: REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 REQ-0026 ARC-0009 IMP-0007 IMP-0008 TST-0008 TST-0009
//! Ticket 2685: capc corpus, the check CI runs in place of node validate.mjs. The valid examples pass together, and
//! each examples/invalid file is refused with the refusal capsuleer-schemas/examples/expect-capc.json pins for it: its
//! code, path and message, in capc's own words (expect.json keeps validate.mjs's for the differential). A pin that no
//! longer matches, or one for a file that doesn't exist, is refused by name.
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

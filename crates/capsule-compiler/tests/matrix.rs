// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0050 ARC-0023 IMP-0028 TST-0035
//! capc matrix against the committed capability matrix: the files it generates are byte for byte the committed ones,
//! and a committed file that differs is refused by name.
use std::{fs, path::Path, process::Command};

fn capc(args: &[&str]) -> std::process::Output {
    let mut command = Command::new(env!("CARGO_BIN_EXE_capc"));
    command.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command.output().unwrap()
}

#[test]
fn the_committed_matrix_is_current() {
    let run = capc(&["matrix", "--check"]);
    assert!(run.status.success(), "{}", String::from_utf8_lossy(&run.stderr));
    assert!(String::from_utf8(run.stdout).unwrap().starts_with("PASS matrix current"));
}

#[test]
fn a_changed_committed_file_is_refused_by_name() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let committed = root.join("capsuleer-schemas/matrix");
    let dir = root.join("target").join(format!("matrix-check-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    for name in ["types.json", "contains.json", "drives.json", "report.json"] {
        fs::copy(committed.join(name), dir.join(name)).unwrap();
    }
    let changed = fs::read_to_string(dir.join("drives.json")).unwrap().replacen("\"notify\"", "\"notified\"", 1);
    fs::write(dir.join("drives.json"), changed).unwrap();
    let run = capc(&["matrix", "--check", "--output", dir.to_str().unwrap()]);
    fs::remove_dir_all(&dir).unwrap();
    assert_eq!(run.status.code(), Some(1));
    let stderr = String::from_utf8(run.stderr).unwrap();
    assert_eq!(stderr, "matrix differs: drives.json; run capc matrix\n");
}

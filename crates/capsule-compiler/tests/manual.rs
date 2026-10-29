// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0034 ARC-0015 IMP-0020 TST-0018
use std::{fs, path::{Path, PathBuf}, process::{Command, Output}};

fn inputs(dir: &Path) -> Vec<PathBuf> {
    let mut paths: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "json") && p.file_name().unwrap() != "text.en-GB.json").collect();
    paths.sort(); paths
}
fn capc(output: &Path, paths: &[PathBuf], check: bool) -> Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_capc"));
    cmd.arg("manual").arg("--output").arg(output);
    if check { cmd.arg("--check"); }
    cmd.args(paths);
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

// trace: BRN-0025 REQ-0024 ARC-0011 IMP-0009 TST-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0023
use std::{fs, path::Path, process::Command};
#[test]
fn refused_emission_preserves_output() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let dir = root
        .join("target")
        .join(format!("emit-cli-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let output = dir.join("image.json");
    let bad = dir.join("bad.json");
    fs::write(&bad, "{").unwrap();
    let run = |extra: Option<&Path>| {
        let mut command = Command::new(env!("CARGO_BIN_EXE_capc"));
        command
            .arg("emit")
            .arg("--schemas")
            .arg(root.join("capsuleer-schemas"))
            .arg("--output")
            .arg(&output);
        if let Some(p) = extra {
            command.arg(p);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        command.output().unwrap()
    };
    let report = run(Some(&bad));
    assert_eq!(report.status.code(), Some(1));
    assert!(!output.exists());
    assert!(String::from_utf8(report.stdout).unwrap().contains("P_JSON"));
    fs::write(&output, b"existing image\n").unwrap();
    let report = run(Some(&bad));
    assert_eq!(report.status.code(), Some(1));
    assert_eq!(fs::read(&output).unwrap(), b"existing image\n");
    // On this base confidentiality still stops the valid corpus before emit. Keep the test valid after it lands.
    let report = run(None);
    if report.status.code() == Some(1) {
        assert!(String::from_utf8(report.stdout)
            .unwrap()
            .contains("C_REMAINING_CHECKS_UNIMPLEMENTED"));
        assert_eq!(fs::read(&output).unwrap(), b"existing image\n");
    } else {
        assert!(
            report.status.success(),
            "{}",
            String::from_utf8_lossy(&report.stderr)
        );
        let bytes = fs::read(&output).unwrap();
        assert!(bytes.ends_with(b"\n"));
        let image: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(image["schema"], "capsuleer/app-image@1");
    }
    fs::remove_file(output).unwrap();
    fs::remove_file(bad).unwrap();
    fs::remove_dir(dir).unwrap();
}

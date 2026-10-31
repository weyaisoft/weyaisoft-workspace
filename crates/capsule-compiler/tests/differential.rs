// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
use std::{path::Path, process::Command};

#[test]
fn nearest_name_suggestions() {
    let crate_root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut command = Command::new("node");
    command.arg(crate_root.join("tests/nearest_names.mjs"))
        .arg(env!("CARGO_BIN_EXE_capc"))
        .arg(crate_root.join("../../capsuleer-schemas"));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    assert!(command.status().expect("Node is required for nearest-name parity").success());
}

#[test]
fn differential_corpus() {
    let crate_root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut command = Command::new("node");
    command
        .arg(crate_root.join("tests/differential.mjs"))
        .arg(env!("CARGO_BIN_EXE_capc"))
        .arg(crate_root.join("../../capsuleer-schemas"));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let result = command
        .status()
        .expect("Node is required for the reference checker");
    assert!(
        result.success(),
        "parse/schema/resolve/types/logic/text/family/catalogue/policy/acceptance/confidentiality differential failed; see the phase report above"
    );
}

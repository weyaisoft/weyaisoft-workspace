// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007
//! TST-0007: regenerating the Rust and TypeScript types from the schemas gives the committed output. One generator
//! (generate.mjs) writes both from one model of the schemas; this runs its check, which compares what the schemas
//! produce with src/generated.rs and ts/capsuleer-types.ts without writing either.
use std::{path::PathBuf, process::Command};

#[test]
fn regenerating_the_types_from_the_schemas_gives_the_committed_output() {
    let generator = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("generate.mjs");
    let mut command = Command::new("node");
    command.arg(&generator).arg("--check");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command.output().expect("node runs the type generator");
    let said = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
    assert!(output.status.success(), "the generated types differ from what the schemas produce:\n{said}");
    assert!(said.contains("PASS generated types current"), "{said}");
}

// trace: BRN-0007 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007 REQ-0007 REQ-0011 REQ-0012 REQ-0014
// trace: BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039
use std::{path::Path, process::Command};

#[test]
fn schema_index_input_has_exactly_one_profile_record() {
    let schemas = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
    let run = |extra_index: bool| {
        let mut command = Command::new(env!("CARGO_BIN_EXE_capc"));
        command.arg("check").arg("--schemas").arg(&schemas).env("CAPC_PROFILE", "1");
        // Keep custom-input mode in both runs: adding any input also disables
        // baseline change-set trials, whose capsule shape checks emit timers.
        command.arg(schemas.join("schemas/index.json"));
        if extra_index {
            command.arg(schemas.join("schemas/index.json"));
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let output = command.output().unwrap();
        assert!(output.status.success(), "{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        String::from_utf8(output.stderr).unwrap().lines()
            .filter(|line| line.starts_with("capc-profile\tschema\t")).count()
    };
    let baseline = run(false);
    assert!(baseline > 0, "the baseline must emit schema profile records");
    assert_eq!(run(true), baseline + 1, "one additional schema-index document must add exactly one schema timer, including dispatch through structure");
}

// trace: BRN-0025 REQ-0024 ARC-0011 IMP-0009 TST-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0023
// trace: BRN-0023 ARC-0012 REQ-0026 TST-0009
use std::{fs, path::Path, process::Command};

#[test]
fn package_setting_defaults_are_carried_without_type_or_own_values() {
    let image: serde_json::Value = serde_json::from_slice(
        &capsule_compiler::emit(&capsule_compiler::Options::default()).unwrap()).unwrap();
    let path = "/settings/content.observability.confidential";
    let setting = image.pointer(path).unwrap_or_else(|| panic!("emitted image is missing {path}"));
    assert_eq!(setting["definition"]["value_type"], serde_json::json!({"kind":"bool"}));
    assert_eq!(setting["layers"]["catalogue_default"]["value"], false);
    assert_eq!(setting["layers"]["catalogue_default"]["source"], serde_json::json!({
        "package":"observability", "path":"/settings/content.observability.confidential/default"}));
    assert_eq!(setting["layers"]["type_default"]["empty"], true);
    assert_eq!(setting["layers"]["own"]["empty"], true);
    assert_eq!(setting["layers"]["shared"]["store"], "shared");
    assert_eq!(setting["layers"]["personal"]["closed"], "scope");
    // Package settings use the same sparse capsule table as core settings.
    assert!(image["capsules"]["observability.program.setting"]["settings"].get("content.observability.confidential").is_none());
    assert!(image["capsules"]["observability.program.setting"]["settings"].get("appearance.show_title").is_none());

    let package = serde_json::json!({"schema":"capsuleer/package@1","name":"emitprobe","version":"1.0.0",
        "publisher":"Emission regression","requires":{"schema_versions":{},"renderers":[]},
        "settings":[{"id":"content.emitprobe.enabled","group":"content","value_type":{"kind":"bool"},
            "default":true,"scopes":["personal"],"since":1,
            "label_key":"setting.observability.confidential.label","help_key":"setting.observability.confidential.help"}]}).to_string();
    let mut session = capsule_compiler::Session::new(&capsule_compiler::Options::default());
    let added: serde_json::Value = serde_json::from_slice(&session.emit_documents(&[("another-package",&package)],0).unwrap()).unwrap();
    let setting = &added["settings"]["content.emitprobe.enabled"];
    assert_eq!(setting["layers"]["catalogue_default"], serde_json::json!({"value":true,
        "source":{"package":"emitprobe","path":"/settings/content.emitprobe.enabled/default"}}));
    assert_eq!(setting["layers"]["personal"]["store"], "personal");
    assert_eq!(image["capsules"],added["capsules"],"adding a package setting must not grow per-capsule settings");
    let mut without_table = added.clone();
    without_table.as_object_mut().unwrap().remove("settings");
    let mut baseline = image.clone(); baseline.as_object_mut().unwrap().remove("settings");
    assert_eq!(without_table,baseline,"only the image-level table grows");
    assert_eq!(serde_json::to_vec(&added).unwrap().len()-serde_json::to_vec(&image).unwrap().len(),
        serde_json::to_vec(&added["settings"]).unwrap().len()-serde_json::to_vec(&image["settings"]).unwrap().len(),
        "the demo world's byte growth is exactly the shared setting table's growth");
}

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
    // Every check passes on the valid corpus since ticket 353, so a refusal now comes from emission itself: the image
    // schema has no port `secret` flag for observability's confidential ports (E_EMIT_SCHEMA). Either way a refused
    // emission leaves the existing output unchanged; a successful one writes a canonical image.
    let report = run(None);
    if report.status.code() == Some(1) {
        let stdout = String::from_utf8(report.stdout).unwrap();
        assert!(stdout.lines().all(|line| line.contains(r#""phase":"emit""#)), "{stdout}");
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

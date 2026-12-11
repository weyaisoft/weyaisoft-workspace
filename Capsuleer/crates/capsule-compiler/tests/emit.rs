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

#[test]
fn the_image_carries_every_package_unit_it_names_and_no_other() {
    use serde_json::json;
    // A package whose units are named only by a state field, only by a nested element type, or by nothing at all. A
    // record value shaped like a descriptor, the label's default, is data: it names no unit.
    let unit = |id: &str, scale: &str| json!({"id": id, "dimension": "illuminance", "scale": scale});
    let session = |s: &str| json!({"lifetime": "session", "audience": "local", "default": s});
    let mut stored = session("1");
    stored["value_type"] = json!({"kind": "decimal", "unit": "probe-stored"});
    let mut readings = session("x");
    readings["default"] = json!([]);
    readings["value_type"] = json!({"kind": "list", "max_items": 4, "item": {"kind": "object", "fields": {"lux": {"kind": "decimal", "unit": "probe-nested"}}}});
    let mut label = session("x");
    label["default"] = json!({"kind": "decimal", "unit": "probe-unused"});
    let token = json!({"kind": "text", "max_bytes": 32, "format": "token"});
    label["value_type"] = json!({"kind": "object", "fields": {"kind": token, "unit": token}});
    let probe = json!({
        "schema": "capsuleer/package@1", "name": "probe", "version": "1.0.0", "publisher": "Probe Ltd",
        "requires": {"schema_versions": {"capsule": 1, "capsule-type": 1}, "renderers": ["logic_graph"]},
        "units": [unit("probe-stored", "10"), unit("probe-nested", "100"), unit("probe-unused", "1000")],
        "text": {"capsule.probe.meter.title": "Meter"},
        "capsules": [{
            "schema": "capsuleer/capsule@1", "id": "probe.meter", "type": {"id": "rule", "version": 1}, "revision": 1,
            "owner": {"kind": "package", "id": "probe"},
            "origin": {"made_by": {"kind": "package", "id": "probe"}, "package": "probe@1.0.0", "created_ms": 1_793_059_200_000i64},
            "text": {"title_key": "capsule.probe.meter.title", "intent": "Keeps the last light levels it saw.",
                "description": "A not rule that also keeps a light level in probe-stored and recent readings in probe-nested."},
            "logic": {"op": {"name": "not"}},
            "bindings": [{"port": "in", "source": {"kind": "context", "ref": "probe.on"}}],
            "ports": [{"name": "in", "direction": "in", "value_type": {"kind": "bool"}}, {"name": "out", "direction": "out", "value_type": {"kind": "bool"}}],
            "state_fields": {"stored": stored, "readings": readings, "label": label}
        }]
    });
    let mut session = capsule_compiler::Session::new(&capsule_compiler::Options::default());
    let bytes = match session.emit_documents(&[("probe-units.json", &probe.to_string())], 0) {
        Ok(bytes) => bytes,
        Err(report) => panic!("{:?}", report.refusals.iter().map(|d| d.json()).collect::<Vec<_>>()),
    };
    let image: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    // acme's convert rule in the baseline names acme-lux and acme-kilolux; probe-unused stays out, label's default too.
    assert_eq!(image["capsules"]["probe.meter"]["declaration"]["state_fields"]["label"]["default"], json!({"kind": "decimal", "unit": "probe-unused"}));
    let units: Vec<&String> = image["units"].as_object().unwrap().keys().collect();
    assert_eq!(units, ["acme-kilolux", "acme-lux", "probe-nested", "probe-stored"]);
    assert_eq!(image["units"]["probe-nested"], json!({"dimension": "illuminance", "scale": "100", "source": {"package": "probe", "path": "/units/probe-nested"}}));
}

/// Ticket 2559: the image pins the rules of exactly the zones its documents name, keyed by the name as written, from
/// the tzdata table; UTC and the fixed Etc/GMT offsets need none, and an image naming no other zone has no zone_rules.
#[test]
fn the_image_pins_the_rules_of_every_zone_it_names_and_no_other() {
    use serde_json::json;
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let table: serde_json::Value = serde_json::from_slice(&fs::read(root.join("capsuleer-schemas/tzdata/zones.json")).unwrap()).unwrap();
    // The baseline names Europe/London, Etc/GMT+5 and UTC.
    let image: serde_json::Value = serde_json::from_slice(&capsule_compiler::emit(&capsule_compiler::Options::default()).unwrap()).unwrap();
    assert_eq!(image["zone_rules"], json!({"tzdata": "2026f", "zones": {"Europe/London": table["zones"]["Europe/London"]}}));
    // A link is pinned under its own name with its target's rules; a zone-shaped text value names no zone.
    let session = |s: &str| json!({"lifetime": "session", "audience": "local", "default": s});
    let mut office = session("US/Eastern");
    office["value_type"] = json!({"kind": "zone"});
    let mut fixed = session("Etc/GMT-3");
    fixed["value_type"] = json!({"kind": "zone"});
    let mut note = session("Asia/Tokyo");
    note["value_type"] = json!({"kind": "text", "max_bytes": 32, "format": "plain"});
    let probe = json!({
        "schema": "capsuleer/package@1", "name": "probe", "version": "1.0.0", "publisher": "Probe Ltd",
        "requires": {"schema_versions": {"capsule": 1, "capsule-type": 1}, "renderers": ["logic_graph"]},
        "text": {"capsule.probe.clock.title": "Clock"},
        "capsules": [{
            "schema": "capsuleer/capsule@1", "id": "probe.clock", "type": {"id": "rule", "version": 1}, "revision": 1,
            "owner": {"kind": "package", "id": "probe"},
            "origin": {"made_by": {"kind": "package", "id": "probe"}, "package": "probe@1.0.0", "created_ms": 1_793_059_200_000i64},
            "text": {"title_key": "capsule.probe.clock.title", "intent": "Keeps the zones a clock shows.",
                "description": "A not rule that also keeps the office zone, a fixed zone and a note naming another zone."},
            "logic": {"op": {"name": "not"}},
            "bindings": [{"port": "in", "source": {"kind": "context", "ref": "probe.on"}}],
            "ports": [{"name": "in", "direction": "in", "value_type": {"kind": "bool"}}, {"name": "out", "direction": "out", "value_type": {"kind": "bool"}}],
            "state_fields": {"office": office, "fixed": fixed, "note": note}
        }]
    });
    let mut session = capsule_compiler::Session::new(&capsule_compiler::Options::default());
    let bytes = match session.emit_documents(&[("probe-zones.json", &probe.to_string())], 0) {
        Ok(bytes) => bytes,
        Err(report) => panic!("{:?}", report.refusals.iter().map(|d| d.json()).collect::<Vec<_>>()),
    };
    let image: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let zones: Vec<&String> = image["zone_rules"]["zones"].as_object().unwrap().keys().collect();
    assert_eq!(zones, ["Europe/London", "US/Eastern"]);
    assert_eq!(table["links"]["US/Eastern"], "America/New_York");
    assert_eq!(image["zone_rules"]["zones"]["US/Eastern"], table["zones"]["America/New_York"]);
}

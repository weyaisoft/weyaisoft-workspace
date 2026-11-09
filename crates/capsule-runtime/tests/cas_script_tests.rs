// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0041 TST-0026
//! Goal 13 (REQ-0041): every CAS script has a test capsule that passes. Every script and program in the CAS package
//! (packages/cas/frame) is named by at least one test capsule in the CAS image, and each of those tests passes when
//! the runtime runs it (Session::run_test: fixed inputs, stubbed effects). A script added without a test, or one
//! whose test stops passing, fails here by name. The image also carries the schema library's example packages (the
//! compiler's baseline); those are the examples' own fixtures, not CAS scripts, so this guard leaves them out.
use capsule_runtime::{Image, Session};
use serde_json::Value as Json;
use std::path::Path;

const IMAGE: &[u8] = include_bytes!("../../../app/cas-image.json");

/// The ids of the CAS package's scripts and programs, read from its source files.
fn cas_scripts() -> Vec<String> {
    let frame = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/cas/frame");
    let mut ids = vec![];
    for entry in std::fs::read_dir(&frame).expect("the CAS package's frame folder") {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|e| e != "json") { continue; }
        let doc: Json = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        if matches!(doc["type"]["id"].as_str(), Some("script" | "program")) {
            ids.push(doc["id"].as_str().unwrap().to_string());
        }
    }
    ids.sort();
    ids
}

#[test]
fn every_cas_script_has_a_passing_test_capsule() {
    let json: Json = serde_json::from_slice(IMAGE).unwrap();
    let image = Image::load(IMAGE).expect("the CAS image loads");
    let capsules = json["capsules"].as_object().unwrap();
    let scripts = cas_scripts();
    assert!(!scripts.is_empty(), "the CAS package has scripts or programs to test");
    let mut untested = vec![];
    let mut failing = vec![];
    for script in &scripts {
        assert!(capsules.contains_key(script), "{script} is in the CAS package but not the CAS image: rebuild it with node packages/cas/emit.mjs");
        let tests: Vec<&String> = capsules
            .iter()
            .filter(|(_, c)| c["declaration"]["type"]["id"] == "test" && c["declaration"]["test"]["target"]["capsule"] == script.as_str())
            .map(|(id, _)| id)
            .collect();
        if tests.is_empty() { untested.push(script.clone()); }
        for id in tests {
            let report = Session::new(&image, "en-GB").run_test(id);
            if report["status"] != "pass" { failing.push(format!("{id}: {report}")); }
        }
    }
    assert!(untested.is_empty(), "CAS scripts with no test capsule: {untested:?}");
    assert!(failing.is_empty(), "CAS test capsules that don't pass:\n{}", failing.join("\n"));
}

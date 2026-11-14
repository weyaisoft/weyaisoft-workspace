// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 IMP-0017 TST-0014
//! Ticket 2250 spec: real capc accepts weight values and refuses bad values for their type/range, not as unknown.
//! Ticket 2685: layout-weight.test.mjs's catalogue and CAS cases moved here too.
mod support;
use serde_json::{json, Value};
use support::*;

#[test]
fn d1_catalogue_has_the_whole_number_weight_contract_ledger_entry_label_and_help() {
    let definition = read("catalogue/settings.json")["settings"].as_array().unwrap().iter()
        .find(|s| s["id"] == "layout.weight").cloned().expect("layout.weight is declared");
    assert_eq!(definition["group"], "layout");
    assert_eq!(definition["value_type"]["kind"], "int");
    assert_eq!(definition["value_type"]["min"], 0);
    assert_eq!(definition["value_type"]["max"], 100);
    assert_eq!(definition["default"], 1);
    let mut scopes: Vec<&str> = definition["scopes"].as_array().unwrap().iter().map(|s| s.as_str().unwrap()).collect();
    scopes.sort();
    assert_eq!(scopes, ["personal", "shared"]);
    assert_eq!(read("catalogue/setting-ledger.json")["settings"].as_array().unwrap().iter().filter(|s| *s == "layout.weight").count(), 1);
    let words = read("catalogue/text.en-GB.json")["entries"].clone();
    assert!(words[definition["label_key"].as_str().unwrap()].as_str().unwrap().to_lowercase().contains("weight"));
    assert!(words[definition["help_key"].as_str().unwrap()].as_str().is_some_and(|w| !w.trim().is_empty()));
}

/// Every JSON file under a folder, recursively.
fn json_files(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() { json_files(&path, out) } else if path.extension().is_some_and(|e| e == "json") { out.push(path) }
    }
}

// Ticket 2250's D4 kept CAS on default weights so shipping layout.weight changed none of its drawing. Issue #659's
// designed look gives some CAS capsules their own weight (Wholesale's chart beside its summary, Tea's columns), so this
// now checks only that the defaults under those values stay 1.
#[test]
fn d4_cas_keeps_the_default_weights() {
    let image: Value = serde_json::from_str(&std::fs::read_to_string(root().join("../app/cas-image.json")).unwrap()).unwrap();
    // The emitted image also holds the valid-example world, including the deliberate weight-three fixture.
    let mut files = vec![];
    json_files(&root().join("../packages/cas"), &mut files);
    let capsules: Vec<Value> = files.iter().map(|p| serde_json::from_str::<Value>(&std::fs::read_to_string(p).unwrap()).unwrap())
        .filter(|d| d["schema"] == "capsuleer/capsule@1").collect();
    assert!(!capsules.is_empty(), "CAS capsule documents are present");
    for doc in capsules {
        let id = doc["id"].as_str().unwrap();
        let capsule = &image["capsules"][id];
        assert!(capsule.is_object(), "CAS image contains {id}");
        assert_eq!(doc["values"].get("layout.weight"), capsule["declaration"]["values"].get("layout.weight"), "{id}");
        let layers = &capsule["settings"]["layout.weight"]["layers"];
        if layers.is_object() {
            assert_eq!(layers["own"]["value"], doc["values"].get("layout.weight").cloned().unwrap_or(Value::Null), "{id}");
            assert!(layers["type_default"]["value"].is_null() || layers["type_default"]["value"] == 1, "{id}");
            assert_eq!(layers["catalogue_default"]["value"], 1, "{id}");
        }
    }
}

fn baseline() -> Vec<(String, serde_json::Value)> {
    corpus().into_iter().filter(|(name, _)| !name.ends_with("/layout-weight.json")).collect()
}

#[test]
fn d1_valid_own_weight_example() {
    let path = "examples/valid/layout-weight.json";
    let report = check(&baseline(), &[(path.into(), read(path))]);
    assert!(report.refusals.is_empty(), "{:?}", reasons(&report));
}

macro_rules! accepted {
    ($test:ident, $scope:literal, $spelling:literal) => {
        #[test]
        fn $test() {
            let scope = $scope;
            let mut value = read("examples/invalid/layout-weight-high.json");
            value["scope"] = json!(scope);
            if scope == "personal" { value["person"] = json!("ann"); }
            value["value"] = serde_json::from_str($spelling).unwrap();
            let report = check(&baseline(), &[("weight-probe.json".into(), value)]);
            assert!(report.refusals.is_empty(), "{scope} {}: {:?}", $spelling, reasons(&report));
        }
    };
}
accepted!(d1_shared_zero, "shared", "0");
accepted!(d1_shared_one, "shared", "1");
accepted!(d1_shared_hundred, "shared", "100");
accepted!(d1_shared_decimal_spelling, "shared", "1.0");
accepted!(d1_shared_exponent_spelling, "shared", "1e0");
accepted!(d1_personal_zero, "personal", "0");
accepted!(d1_personal_one, "personal", "1");
accepted!(d1_personal_hundred, "personal", "100");
accepted!(d1_personal_decimal_spelling, "personal", "1.0");
accepted!(d1_personal_exponent_spelling, "personal", "1e0");

macro_rules! refusal {
    ($test:ident, $file:literal, $reason:literal) => {
        #[test]
        fn $test() {
            let path = concat!("examples/invalid/layout-weight-", $file, ".json");
            let report = check(&baseline(), &[(path.into(), read(path))]);
            let errors = reasons(&report);
            assert_eq!(errors.len(), 1, "{errors:?}");
            assert!(errors[0].contains("layout.weight") && errors[0].contains($reason), "{errors:?}");
            assert!(!errors[0].contains("unknown setting"), "{errors:?}");
        }
    };
}
refusal!(d1_high_is_a_range_refusal, "high", "outside 0..100");
refusal!(d1_low_is_a_range_refusal, "low", "outside 0..100");
refusal!(d1_fraction_is_a_type_refusal, "fraction", "whole number");
refusal!(d1_string_is_a_type_refusal, "string", "whole number");

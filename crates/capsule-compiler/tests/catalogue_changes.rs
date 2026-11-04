// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0008
//! Ticket 2625: setting catalogue revisions that need a world without the corpus's held migration from 1 to 2, so they
//! can't be corpus examples: a missing migration, a carried one, and a value the step's migration maps or retires. The
//! same shared cases are checked by validate.mjs's catalogue-changes.test.mjs.
mod support;
use serde_json::{json, Value};

/// The corpus without its held migration, and without the corpus change set that relies on it.
fn world() -> Vec<(String, Value)> {
    let held = ["migration-catalogue-2", "change-set-catalogue-revision"];
    let names = support::json_in("examples/valid");
    let names: Vec<&str> = names.iter().map(|n| n.trim_end_matches(".json")).filter(|n| !held.contains(n)).collect();
    support::world(&names)
}

#[test]
fn shared_catalogue_change_cases() {
    let shared: Value = serde_json::from_str(include_str!("catalogue-change-cases.json")).unwrap();
    let docs = world();
    assert!(!docs.iter().any(|(_, d)| d["schema"] == "capsuleer/migration@1" && d["layer"] == "setting-catalogue"));
    let baseline = support::check(&docs, &[]);
    assert!(baseline.accepted(), "baseline: {:?}", support::reasons(&baseline));
    let setting = |name: &Value| shared["settings"][name.as_str().unwrap()].clone();
    for case in shared["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let mut catalogues = case["catalogues"].clone();
        for entry in catalogues.as_array_mut().unwrap() {
            for field in ["add", "revise"] {
                entry[field] = Value::Array(entry[field].as_array().unwrap().iter().map(setting).collect());
            }
        }
        let change = json!({"schema":"capsuleer/change-set@1", "id":"spec.catalogue", "made_by":{"kind":"system","id":"release"},
            "intent":"Check a setting catalogue revision.", "base_world_revision":0, "check_only":true, "catalogues":catalogues,
            "put":[], "delete":[], "text":shared["text"]});
        let report = support::check(&docs, &[("spec.catalogue.json".into(), change)]);
        match case["reason"].as_str() {
            None => assert!(report.accepted(), "{name}: {:?}", support::reasons(&report)),
            Some(reason) => assert!(report.refusals.iter().any(|d| d.message.contains(reason)), "{name}: {:?}", support::reasons(&report)),
        }
    }
}

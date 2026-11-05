// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0008
//! Ticket 2625: setting catalogue revisions that need a world without the corpus's held migration from 1 to 2, so they
//! can't be corpus examples: a missing migration, a carried one, a value the step's migration maps or retires, and a put
//! in the same set, whose own values the migration leaves as written. Ticket 2685: the only run of these shared cases
//! since catalogue-changes.test.mjs moved here; one session checks them all, and a check changes nothing it holds.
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
    let mut session = support::session(&docs);
    let baseline = session.check_documents(&[], 0);
    assert!(baseline.accepted(), "baseline: {:?}", support::reasons(&baseline));
    let held = session.save_state(0).unwrap();
    let setting = |name: &Value| shared["settings"][name.as_str().unwrap()].clone();
    for case in shared["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let mut catalogues = case["catalogues"].clone();
        for entry in catalogues.as_array_mut().unwrap() {
            for field in ["add", "revise"] {
                entry[field] = Value::Array(entry[field].as_array().unwrap().iter().map(setting).collect());
            }
        }
        // A put is the held capsule's next revision with the given own values merged in.
        let put: Vec<Value> = case["put"].as_array().into_iter().flatten().map(|p| {
            let mut held = docs.iter().map(|(_, d)| d).find(|d| d["schema"] == "capsuleer/capsule@1" && d["id"] == p["capsule"]).unwrap().clone();
            let revision = held["revision"].as_u64().unwrap();
            held["revision"] = json!(revision + 1);
            for (key, value) in p["values"].as_object().unwrap() { held["values"][key] = value.clone(); }
            json!({"replaces_revision": revision, "capsule": held})
        }).collect();
        let change = json!({"schema":"capsuleer/change-set@1", "id":"spec.catalogue", "made_by":{"kind":"system","id":"release"},
            "intent":"Check a setting catalogue revision.", "base_world_revision":0, "check_only":true, "catalogues":catalogues,
            "put":put, "delete":[], "text":shared["text"]});
        let report = session.check_documents(&[("spec.catalogue.json", &change.to_string())], 0);
        assert!(session.save_state(0).unwrap() == held, "{name}: checking changes nothing");
        if case["reason"].is_null() {
            assert!(report.accepted(), "{name}: {:?}", support::reasons(&report));
            continue;
        }
        let reasons: Vec<&str> = match case["reason"].as_array() {
            Some(all) => all.iter().map(|r| r.as_str().unwrap()).collect(),
            None => vec![case["reason"].as_str().unwrap()],
        };
        let path = case["path"].as_str().unwrap_or("");
        assert!(report.refusals.iter().any(|d| reasons.iter().any(|r| d.message.contains(r)) && d.path.contains(path)),
            "{name}: {:?}", support::reasons(&report));
    }
}

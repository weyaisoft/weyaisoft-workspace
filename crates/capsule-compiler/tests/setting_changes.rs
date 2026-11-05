// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0008
//! Ticket 1211: the shared setting change cases, as change sets and (ticket 2685, from setting-changes.test.mjs) as
//! stored values on their own.
mod support;
use serde_json::{json, Value};

fn case(name: &str) -> Value {
    serde_json::from_str::<Value>(include_str!("setting-change-cases.json")).unwrap()
        .as_array().unwrap().iter().find(|v| v["name"] == name).unwrap().clone()
}

/// The corpus, its catalogue's layout.width also allowed at scope locale.
fn world() -> Vec<(String, Value)> {
    let mut docs = support::corpus();
    // No shipped setting currently lists locale. This test-only catalogue exercises that legal scope.
    let catalogue = docs.iter_mut().find(|(n, _)| n == "catalogue/settings.json").unwrap();
    let setting = catalogue.1["settings"].as_array_mut().unwrap().iter_mut()
        .find(|v| v["id"] == "layout.width").unwrap();
    setting["scopes"].as_array_mut().unwrap().push(json!("locale"));
    // A test-only catalogue is no shipped version, so the ledger records no hash for it (ticket 2697).
    docs.iter_mut().find(|(n, _)| n == "catalogue/setting-ledger.json").unwrap().1.as_object_mut().unwrap().remove("versions");
    docs
}

fn check_case(name: &str) {
    let case = case(name);
    let docs = world();
    let baseline = support::check(&docs, &[]);
    assert!(baseline.accepted(), "baseline: {:?}", support::reasons(&baseline));
    let change = json!({"schema":"capsuleer/change-set@1", "id":"spec.settings",
        "made_by":{"kind":"agent","id":"builder"}, "intent":"Check a setting change.",
        "base_world_revision":0, "check_only":true, "put":[], "delete":[], "text":{},
        "set":case["set"], "reset":case["reset"]});
    let report = support::check(&docs, &[("spec.settings.json".into(), change)]);
    if case["reason"].is_null() {
        assert!(report.accepted(), "{name}: {:?}", support::reasons(&report));
    } else {
        let path = case["path"].as_str().unwrap();
        let reasons: Vec<&str> = match case["reason"].as_array() {
            Some(values) => values.iter().map(|v| v.as_str().unwrap()).collect(),
            None => vec![case["reason"].as_str().unwrap()],
        };
        assert_eq!(report.refusals.len(), 1, "{name}: {:?}", support::reasons(&report));
        let refusal = &report.refusals[0];
        assert!(refusal.path.contains(path), "{name}: {:?}", support::reasons(&report));
        assert!(reasons.iter().any(|reason| refusal.message.to_lowercase().contains(&reason.to_lowercase())),
                "{name}: {:?}", support::reasons(&report));
    }
}

macro_rules! cases { ($($name:ident => $case:literal),* $(,)?) => {$ (#[test] fn $name() { check_case($case); })*}; }
cases! {
    system_replacement => "system-replacement", shared_new => "shared-new", personal_new => "personal-new",
    locale_new => "locale-new", override_disabled => "override-disabled", reset_existing => "reset-existing",
    wrong_type => "wrong-type", out_of_range => "out-of-range", locked_setting => "locked-setting",
    personal_missing_person => "personal-missing-person", locale_missing_locale => "locale-missing-locale",
    enabled_non_override => "enabled-non-override", stale_replacement => "stale-replacement",
    new_revision_not_one => "new-revision-not-one", reset_missing => "reset-missing", reset_stale => "reset-stale",
    unknown_capsule => "unknown-capsule", unknown_setting => "unknown-setting",
    replacement_revision_not_next => "replacement-revision-not-next", reset_missing_person => "reset-missing-person",
    reset_missing_locale => "reset-missing-locale",
}

fn same_address(a: &Value, b: &Value) -> bool {
    ["capsule", "setting", "scope", "person", "locale"].iter().all(|k| a[k] == b[k])
}
/// The corpus's stored value at this value's address, if it holds one.
fn stored<'a>(docs: &'a [(String, Value)], value: &Value) -> Option<&'a Value> {
    docs.iter().map(|(_, d)| d).find(|d| d["schema"] == "capsuleer/setting-value@1" && same_address(d, value))
}

#[test]
fn valid_cases_have_valid_standalone_values_and_the_stated_base_revisions() {
    let docs = world();
    for name in ["system-replacement", "shared-new", "personal-new", "locale-new", "override-disabled"] {
        let entry = &case(name)["set"][0];
        let value = &entry["value"];
        assert_eq!(stored(&docs, value).map_or(Value::Null, |d| d["revision"].clone()), entry["replaces_revision"], "{name}");
        assert_eq!(value["revision"], json!(entry["replaces_revision"].as_u64().unwrap_or(0) + 1), "{name}");
        // The value as a stored document in place of the one at its address. The corpus's change sets go: they propose
        // edits against the values it holds, and this trial holds another.
        let mut trial: Vec<_> = docs.iter().filter(|(_, d)| d["schema"] != "capsuleer/change-set@1"
            && !(d["schema"] == "capsuleer/setting-value@1" && same_address(d, value))).cloned().collect();
        trial.push((format!("{name}.json"), value.clone()));
        let report = support::check(&trial, &[]);
        assert!(report.accepted(), "{name}: {:?}", support::reasons(&report));
    }
    let reset = &case("reset-existing")["reset"][0];
    assert_eq!(stored(&docs, reset).map(|d| &d["revision"]), Some(&reset["revision"]));
}

#[test]
fn standalone_invalid_values_isolate_their_intended_refusal() {
    let docs = world();
    for name in ["wrong-type", "out-of-range", "locked-setting", "personal-missing-person",
        "locale-missing-locale", "enabled-non-override", "unknown-capsule", "unknown-setting"] {
        let case = case(name);
        let report = support::check(&docs, &[(format!("{name}.json"), case["set"][0]["value"].clone())]);
        let found = support::reasons(&report);
        assert_eq!(found.len(), 1, "{name}: {found:?}");
        assert!(found[0].to_lowercase().contains(&case["reason"].as_str().unwrap().to_lowercase()), "{name}: {}", found[0]);
    }
}

#[test]
fn a_setting_for_a_failed_put_is_named_unchecked() {
    let docs = support::corpus();
    let mut capsule = support::read("examples/valid/contrast-edges.json");
    capsule["id"] = json!("spec.dependent");
    capsule.as_object_mut().unwrap().remove("owner");
    let mut value = case("personal-new")["set"][0]["value"].clone();
    value["capsule"] = json!("spec.dependent");
    let change = json!({"schema":"capsuleer/change-set@1", "id":"spec.dependencies",
        "made_by":{"kind":"agent","id":"builder"}, "intent":"Check an unchecked dependency.",
        "base_world_revision":0, "check_only":true, "put":[{"capsule":capsule,"replaces_revision":null}],
        "delete":[], "text":{}, "set":[{"value":value,"replaces_revision":null}], "reset":[]});
    let report = support::check(&docs, &[("spec.dependencies.json".into(), change)]);
    let all = format!("{:?} {:?}", support::reasons(&report), report.skipped);
    assert!(all.contains("put[0]"), "{all}");
    assert!(all.contains("set[0]") && all.to_lowercase().contains("unchecked"), "{all}");
}

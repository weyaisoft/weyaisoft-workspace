// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
//! #2248 spec: same scopes and values as layout-lock.test.mjs. Expected red:
//! booleans name an unknown setting; refused cases must reach the bool check.
mod support;
use serde_json::{json, Value};

fn check(value: Value, scope: &str) -> capsule_compiler::Report {
    let mut setting = json!({"schema":"capsuleer/setting-value@1", "capsule":"rooms.main",
        "setting":"layout.locked", "scope":scope, "value":value, "revision":1,
        "changed_ms":1793059200000u64, "changed_by":"ann"});
    if scope == "personal" { setting["person"] = json!("ann"); }
    let change = json!({"schema":"capsuleer/change-set@1", "id":"spec.layout_lock",
        "made_by":{"kind":"person","id":"ann"}, "intent":"Set the workspace layout lock.",
        "base_world_revision":0, "check_only":true, "put":[], "delete":[], "text":{},
        "reset":[], "set":[{"value":setting,"replaces_revision":null}]});
    support::check(&support::corpus(), &[("layout-lock.json".into(), change)])
}

macro_rules! accepted {
    ($($name:ident: $scope:literal, $value:literal);* $(;)?) => { $(
        #[test] fn $name() {
            let report = check(json!($value), $scope);
            assert!(report.accepted(), "{:?}", support::reasons(&report));
        }
    )* };
}
accepted! {
    shared_false: "shared", false; shared_true: "shared", true;
    personal_false: "personal", false; personal_true: "personal", true;
}

#[test]
fn non_booleans_are_refused_for_their_type_with_actionable_diagnostics() {
    for value in [json!(0), json!(1), json!("true"), json!("false"), Value::Null, json!([]), json!({})] {
        let report = check(value.clone(), "personal");
        assert_eq!(report.refusals.len(), 1, "{value}: {:?}", support::reasons(&report));
        let refusal = &report.refusals[0];
        assert!(refusal.message.contains("bool") || refusal.message.contains("true/false"),
            "{value}: {:?}", support::reasons(&report));
        assert!(!refusal.message.contains("unknown setting"));
        assert!(refusal.path.contains("set[0]"), "{}", refusal.path);
        assert!(!refusal.fix.trim().is_empty(), "a refusal gives a fix");
    }
}

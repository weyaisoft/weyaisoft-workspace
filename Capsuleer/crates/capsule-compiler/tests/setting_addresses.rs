// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0008
//! Ticket 1211 review: a person or locale outside its scope doesn't make a stored value another one. It can't skip the
//! stored revision, dodge a reset or repeat an address. The retired validate.mjs's self-checks held the reference to
//! the same cases.
mod support;
use serde_json::{json, Value};

fn check(set: Value, reset: Value) -> Vec<String> {
    let change = json!({"schema":"capsuleer/change-set@1", "id":"spec.addresses",
        "made_by":{"kind":"agent","id":"builder"}, "intent":"Check setting addresses.",
        "base_world_revision":0, "check_only":true, "put":[], "delete":[], "text":{}, "set":set, "reset":reset});
    let report = support::check(&support::corpus(), &[("spec.addresses.json".into(), change)]);
    report.refusals.iter().map(|d| format!("{}: {}", d.path, d.message)).collect()
}

fn limit(extra: Value, revision: u64) -> Value {
    let mut value = json!({"schema":"capsuleer/setting-value@1", "capsule":"*", "setting":"logic.queue_policy",
        "scope":"system", "value":"drop_newest", "revision":revision, "changed_ms":0, "changed_by":"probe"});
    value.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    value
}

#[test]
fn a_person_on_a_system_value_cannot_skip_its_stored_revision() {
    let refusals = check(json!([{"value":limit(json!({"person":"review"}), 1), "replaces_revision":null}]), json!([]));
    assert_eq!(refusals.len(), 1, "{refusals:?}");
    assert!(refusals[0].contains("set[0]") && refusals[0].contains("replaces revision null, current revision 1"), "{refusals:?}");
}

#[test]
fn a_person_on_a_system_reset_still_names_the_stored_value() {
    let reset = json!([{"capsule":"*", "setting":"logic.queue_policy", "scope":"system", "person":"review", "revision":1}]);
    assert_eq!(check(json!([]), reset), Vec::<String>::new());
}

#[test]
fn a_locale_on_a_system_value_is_still_the_same_address() {
    let set = json!([{"value":limit(json!({}), 2), "replaces_revision":1},
        {"value":limit(json!({"locale":"en-GB"}), 2), "replaces_revision":1}]);
    let refusals = check(set, json!([]));
    assert_eq!(refusals.len(), 1, "{refusals:?}");
    assert!(refusals[0].contains("set[1]") && refusals[0].contains("occurs more than once in set/reset"), "{refusals:?}");
}

// trace: REQ-0010 ARC-0007 BRN-0161
//! REQ-0010 step 4 (ARC-0007 points 1, 5, 6 and 7): platform.settings holds the world's value of each platform limit,
//! and a change to it is judged by the compiler like any change. Point 7's two refusals come first: a world value
//! outside its range is refused with the range, and lowering a limit under what a capsule declares is refused naming
//! that capsule. The change is checked through a held session, as the store checks a change set, so the capsules that
//! read a limit are checked again (they depend on platform.settings). Each refusal has a case beside it that passes.
mod support;
use capsule_compiler::Report;
use serde_json::{json, Value};
use support::*;

fn capsule(id: &str, kind: &str, home: Option<&str>, revision: u64, values: Value) -> Value {
    let mut c = json!({"schema":"capsuleer/capsule@1","id":id,"type":{"id":kind,"version":1},"revision":revision,
        "owner":{"kind":"system","id":"capsuleer"},
        "text":{"title_key":"capsule.tx.note.title","intent":"Example: a capsule in the platform settings tests.",
            "description":"Part of the platform settings tests: a capsule that holds or declares a platform limit."},
        "origin":{"made_by":{"kind":"system","id":"capsuleer"},"created_ms":1793059200000_i64},
        "values":values});
    if let Some(home) = home {
        c["home"] = json!({"capsule":home,"host":"main"});
    }
    c
}
/// platform.settings at a revision, kept off every page, with these limit values.
fn platform(revision: u64, values: Value) -> Value {
    let mut all = json!({"placement.shown": false});
    all.as_object_mut().unwrap().extend(values.as_object().unwrap().clone());
    capsule("platform.settings", "group", None, revision, all)
}
/// A text capsule on the tx page whose state field is a list of at most `max` items.
fn declaring(max: Value) -> Value {
    let mut c = capsule("tx.idea", "text", Some("tx.page"), 1, json!({}));
    c["state_fields"] = json!({"picks":{"value_type":{"kind":"optional","of":{"kind":"list","item":{"kind":"bool"},"max_items":max}},
        "default":null,"lifetime":"session","audience":"shared"}});
    c
}
fn change(put: Vec<(Value, Option<u64>)>, set: Vec<Value>) -> (String, Value) {
    ("platform-change.json".into(), json!({"schema":"capsuleer/change-set@1","id":"tx.platform","made_by":{"kind":"agent","id":"claude"},
        "intent":"Change a platform limit.","base_world_revision":0,"check_only":true,
        "put":put.into_iter().map(|(c, replaces)| json!({"capsule":c,"replaces_revision":replaces})).collect::<Vec<_>>(),
        "delete":[],"text":{},"set":set.into_iter().map(|v| json!({"value":v,"replaces_revision":null})).collect::<Vec<_>>()}))
}
/// The tx world with platform.settings (revision 1, these values) and the given capsules as documents of their own.
fn held(values: Value, more: Vec<Value>) -> Vec<(String, Value)> {
    let mut docs = world(&["text-note", "text.en-GB"]);
    docs.push(("platform.settings.json".into(), platform(1, values)));
    for c in more {
        docs.push((format!("{}.json", c["id"].as_str().unwrap()), c));
    }
    docs
}
/// The verdict on a change set against a held session, checked first at its own revision as the store holds it, so the
/// change set's trial takes the incremental path where it can.
fn judged(docs: &[(String, Value)], change: (String, Value)) -> Report {
    let mut session = session(docs);
    assert!(session.check_documents(&[], 0).accepted(), "the held world passes");
    let text = change.1.to_string();
    session.check_documents(&[(change.0.as_str(), text.as_str())], 0)
}
fn refused_at<'a>(report: &'a Report, code: &str, capsule: &str, path_end: &str) -> &'a capsule_compiler::Diagnostic {
    assert!(!report.accepted(), "expected a refusal");
    report.refusals.iter().find(|d| d.code == code && d.capsule == capsule && d.path.ends_with(path_end))
        .unwrap_or_else(|| panic!("no {code} on {capsule} at …{path_end}: {:?}", reasons(report)))
}

#[test]
fn a_world_value_outside_its_range_is_refused_with_the_range() {
    let docs = held(json!({}), vec![]);
    // Passes: inside data.list_items' range, at either end.
    for n in [1, 249999] {
        let report = judged(&docs, change(vec![(platform(2, json!({"data.list_items": n})), Some(1))], vec![]));
        assert!(report.accepted(), "{n}: {:?}", reasons(&report));
    }
    // Refused: one past either end, with the range.
    for n in [0, 250000] {
        let report = judged(&docs, change(vec![(platform(2, json!({"data.list_items": n})), Some(1))], vec![]));
        let refusal = refused_at(&report, "T_VALUE", "platform.settings", ".values.data.list_items");
        assert!(refusal.message.contains(&format!("{n} is outside 1..249999")), "{}", refusal.message);
    }
    // A run budget alike: logic.step_budget's range is 1..1000000.
    let report = judged(&docs, change(vec![(platform(2, json!({"logic.step_budget": 1000001})), Some(1))], vec![]));
    let refusal = refused_at(&report, "T_VALUE", "platform.settings", ".values.logic.step_budget");
    assert!(refusal.message.contains("1000001 is outside 1..1000000"), "{}", refusal.message);
}

#[test]
fn lowering_data_list_items_under_a_declared_list_is_refused_naming_the_capsule() {
    // tx.idea declares a list of at most 2,000 items, under the default 2,499.
    let docs = held(json!({}), vec![declaring(json!(2000))]);
    // Passes: lowered to exactly what tx.idea declares.
    let report = judged(&docs, change(vec![(platform(2, json!({"data.list_items": 2000})), Some(1))], vec![]));
    assert!(report.accepted(), "{:?}", reasons(&report));
    // Refused: lowered under it, naming tx.idea, the limit and its new value. platform.settings itself is not at fault.
    let report = judged(&docs, change(vec![(platform(2, json!({"data.list_items": 1999})), Some(1))], vec![]));
    let refusal = refused_at(&report, "T_LIMIT", "tx.idea", ".state_fields.picks.max_items");
    assert!(refusal.message.contains("data.list_items, which is 1999"), "{}", refusal.message);
    assert!(report.refusals.iter().all(|d| d.capsule != "platform.settings"), "{:?}", reasons(&report));
    // The held value is what a later change is checked against: a world holding 1,999 refuses tx.idea's 2,000.
    let report = check(&held(json!({"data.list_items": 1999}), vec![]), &[("idea.json".into(), declaring(json!(2000)))]);
    refused_at(&report, "T_LIMIT", "tx.idea", ".state_fields.picks.max_items");
}

#[test]
fn lowering_a_run_budget_under_a_programs_size_is_refused_naming_the_program() {
    let mut docs = held(json!({}), vec![]);
    docs.push(("examples/valid/run-rules.json".into(), read("examples/valid/run-rules.json")));
    // Passes at the default.
    let report = judged(&docs, change(vec![(platform(2, json!({"logic.max_nodes": 5000})), Some(1))], vec![]));
    assert!(report.accepted(), "{:?}", reasons(&report));
    // Refused: a world allowing one node a program, naming the program and the budget.
    let report = judged(&docs, change(vec![(platform(2, json!({"logic.max_nodes": 1})), Some(1))], vec![]));
    let refusal = refused_at(&report, "L_NODE_LIMIT", "runrules.p", "");
    assert!(refusal.message.contains("over logic.max_nodes 1"), "{}", refusal.message);
}

#[test]
fn the_worlds_value_of_a_limit_is_platform_settings_own_value() {
    // Sparse: a limit platform.settings doesn't hold is its catalogue default (2,499 items).
    assert!(check(&held(json!({}), vec![]), &[("idea.json".into(), declaring(json!(2499)))]).accepted());
    let report = check(&held(json!({}), vec![]), &[("idea.json".into(), declaring(json!(2500)))]);
    assert!(refused_at(&report, "T_LIMIT", "tx.idea", ".max_items").message.contains("which is 2499"));
    // Held: its own value. A named limit takes it too, so a default of 101 items is refused under 100.
    let world = held(json!({"data.list_items": 100}), vec![]);
    assert!(check(&world, &[("idea.json".into(), declaring(json!(100)))]).accepted());
    let mut named = declaring(json!({"limit":"data.list_items"}));
    named["state_fields"]["picks"]["default"] = json!(vec![true; 101]);
    refused_at(&check(&world, &[("idea.json".into(), named)]), "T_VALUE", "tx.idea", ".state_fields.picks.default");
    // A program's own lower budget still combines with it by the smaller value: a world of 5,000 nodes and a program
    // declaring 1 is refused at 1 (REQ-0010 point 3).
    let mut docs = held(json!({"logic.max_nodes": 5000}), vec![]);
    let mut rules = read("examples/valid/run-rules.json");
    for c in rules["capsules"].as_array_mut().unwrap().iter_mut().filter(|c| c["id"] == "runrules.p") {
        c["values"]["logic.max_nodes"] = json!(1);
    }
    docs.push(("examples/valid/run-rules.json".into(), rules));
    assert!(refused_at(&check(&docs, &[]), "L_NODE_LIMIT", "runrules.p", "").message.contains("over logic.max_nodes 1"));
}

#[test]
fn a_stored_system_value_for_a_limit_is_refused() {
    // ARC-0007 points 1 and 6: once each "*" row is moved into platform.settings, A_LIMIT_PLACE refuses such rows, the
    // world-wide one and one for a single capsule alike, so each limit has one place.
    let docs = held(json!({}), vec![]);
    for target in ["*", "tx.note"] {
        let row = json!({"schema":"capsuleer/setting-value@1","capsule":target,"setting":"data.list_items","scope":"system",
            "value":100,"revision":1,"changed_ms":1793010000000_i64,"changed_by":"claude"});
        let report = judged(&docs, change(vec![], vec![row]));
        let refusal = report.refusals.iter().find(|d| d.code == "A_LIMIT_PLACE")
            .unwrap_or_else(|| panic!("{target}: {:?}", reasons(&report)));
        assert!(refusal.message.contains("platform.settings"), "{}", refusal.message);
    }
    // A stored system value of a setting that is no limit passes as before.
    let row = json!({"schema":"capsuleer/setting-value@1","capsule":"*","setting":"logic.queue_policy","scope":"system",
        "value":"drop_oldest","revision":1,"changed_ms":1793010000000_i64,"changed_by":"claude"});
    let report = judged(&docs, change(vec![], vec![row]));
    assert!(report.refusals.iter().all(|d| d.code != "A_LIMIT_PLACE"), "{:?}", reasons(&report));
}

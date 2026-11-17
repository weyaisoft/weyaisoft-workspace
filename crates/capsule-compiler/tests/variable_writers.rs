// trace: BRN-0108
//! BRN-0108: a shared variable has one writer. capc refuses a world, or a change set on top of one, in which two
//! scripts hold a `set` step for the same variable, and the refusal names the variable and both scripts. A variable
//! has only a value output and a rule is a pure op, so no wire or rule can write one: the `set` step is the only way.
mod support;
use serde_json::{json, Value};
use support::*;

const VARIABLE: &str = "alerts.count";
const FIRST: &str = "alerts.on_alert";
const SECOND: &str = "vw.a";
const WRONG: &str = "L_VARIABLE_WRITERS";

/// The refused example's capsules as a change set's puts: a second script, vw.a, setting alerts.count.
fn second_writer() -> Value {
    let package = read("examples/invalid/variable-two-writers.json");
    json!({
        "schema": "capsuleer/change-set@1", "id": "vw.second_writer",
        "made_by": {"kind": "package", "id": "vw"}, "intent": "Add a second script that sets alerts.count.",
        "base_world_revision": 0, "check_only": true, "delete": [], "text": {},
        "put": package["capsules"].as_array().unwrap().iter()
            .map(|c| json!({"capsule": c, "replaces_revision": null})).collect::<Vec<_>>(),
    })
}

#[test]
fn a_world_with_one_writer_is_accepted() {
    let report = check(&corpus(), &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn two_scripts_setting_one_variable_are_refused_naming_the_variable_and_both_scripts() {
    let report = check(&corpus(), &[("vw".into(), read("examples/invalid/variable-two-writers.json"))]);
    let want = format!("{VARIABLE} is set by more than one script, {FIRST} and {SECOND}; one script writes a variable");
    assert!(report.refusals.iter().any(|d| d.code == WRONG && d.capsule == VARIABLE && d.message == want), "{:?}", reasons(&report));
}

#[test]
fn a_change_set_adding_a_second_writer_is_refused_as_a_full_check_refuses_it() {
    let mut session = session(&corpus());
    assert!(session.check_documents(&[], 0).accepted());
    let text = second_writer().to_string();
    let incremental = session.check_documents(&[("change", &text)], 0);
    assert_eq!(reasons(&incremental), reasons(&session.check_full_documents(&[("change", &text)], 0)), "the same report as a full check");
    assert!(incremental.refusals.iter().any(|d| d.code == WRONG && d.capsule == VARIABLE && d.message.contains(FIRST) && d.message.contains(SECOND)),
        "{:?}", reasons(&incremental));
}

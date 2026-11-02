// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0023 REQ-0025 REQ-0026 REQ-0037 IMP-0022 TST-0022
//! Ticket 2507 spec: capc checks every capsule's content.props against the contract its renderer declares in
//! schemas/renderer-contracts.json, as validate.mjs does (capsuleer-schemas/renderer-props-checkers.test.mjs). In version 1
//! no renderer takes props, so a prop on a chart or a setting field is refused as "unknown prop <name>", the reason naming
//! the capsule, the prop and the renderer; a capsule with no props or props {} is accepted as before.
//! Expected red on the base commit: capc accepts the props.
mod support;
use serde_json::{json, Value};
use support::*;

/// A probe capsule of this type, borrowing the valid setting field example's text and binding, carrying these props.
fn capsule(id: &str, ty: &str, props: Option<Value>) -> Value {
    let mut c = probe_capsule(&corpus(), ty, id, None, Some(json!({"capsule": "rooms", "host": "main"})));
    c["text"]["intent"] = json!("Shows readings so the renderer has a capsule.");
    c["text"]["description"] = json!("A capsule written to check what its renderer reads from content.props.");
    if ty == "setting_field" {
        c["family"] = json!({"of": "fields", "binding": {"kind": "setting", "key": "rooms.main/layout.width"}});
    }
    if let Some(props) = props {
        c["content"] = json!({ "props": props });
    }
    c
}
fn verdict(id: &str, ty: &str, props: Option<Value>) -> Vec<String> {
    let report = check(&corpus(), &[(format!("{id}.json"), capsule(id, ty, props))]);
    reasons(&report).into_iter().filter(|r| r.contains(id)).collect()
}

#[test]
fn a_setting_field_that_names_its_setting_as_a_prop_is_refused_naming_the_capsule_prop_and_contract() {
    let all = verdict("fields.props-setting", "setting_field", Some(json!({"setting": "layout.width"})));
    assert!(all.iter().any(|r| r.contains("unknown prop setting") && r.contains("setting_field")), "{all:?}");
}

#[test]
fn a_chart_that_gives_a_series_prop_is_refused_naming_the_capsule_prop_and_contract() {
    let all = verdict("fields.props-chart", "chart", Some(json!({"series": [{"field": "readings.humidity"}]})));
    assert!(all.iter().any(|r| r.contains("unknown prop series") && r.contains("chart")), "{all:?}");
}

#[test]
fn control_a_capsule_with_no_props_or_empty_props_is_accepted_as_before() {
    for ty in ["setting_field", "chart"] {
        for props in [None, Some(json!({}))] {
            assert_eq!(verdict("fields.props-none", ty, props), Vec::<String>::new(), "{ty}");
        }
    }
}

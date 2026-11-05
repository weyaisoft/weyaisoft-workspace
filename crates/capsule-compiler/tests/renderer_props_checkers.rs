// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0023 REQ-0025 REQ-0026 REQ-0037 IMP-0022 TST-0022
// trace: BRN-0008 BRN-0009 BRN-0020 BRN-0039 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051
//! Ticket 2507 spec: capc checks every capsule's content.props against the contract its renderer declares in
//! schemas/renderer-contracts.json, as the retired validate.mjs did
//! (capsuleer-schemas/renderer-props-checkers.test.mjs). In version 1 no renderer takes props, so a prop on a chart or
//! a setting field is refused as "unknown prop <name>", the reason naming the capsule, the prop and the renderer; a
//! capsule with no props or props {} is accepted as before. Expected red on the base commit: capc accepts the props.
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

/// Ticket 2507 implement: the renderer props examples through capc's own check (Session::renderer_props), against the
/// catalogue's contracts or the synthetic table they name: valid ones pass, each refused one gives the reason pinned in
/// examples/renderer-props/invalid/expect.json, which the retired validate.mjs checked too.
#[test]
fn the_renderer_props_examples_pass_or_give_their_pinned_reason_through_capc() {
    let session = session(&base());
    let catalogue = read("schemas/renderer-contracts.json")["const"]["renderers"].clone();
    let contract = |spec: &Value| match spec["table"].as_str() {
        Some(table) => read(format!("examples/renderer-props/{table}"))["renderers"][spec["renderer"].as_str().unwrap()].clone(),
        None => catalogue[spec["renderer"].as_str().unwrap()].clone(),
    };
    let messages = |spec: &Value| -> Vec<String> {
        session.renderer_props(spec["renderer"].as_str().unwrap(), &contract(spec), &spec["props"]).into_iter().map(|d| d.message).collect()
    };
    for name in json_in("examples/renderer-props/valid") {
        let spec = read(format!("examples/renderer-props/valid/{name}"));
        assert_eq!(messages(&spec), Vec::<String>::new(), "{name} passes");
    }
    let pinned = read("examples/renderer-props/invalid/expect.json");
    let names: Vec<String> = json_in("examples/renderer-props/invalid").into_iter().filter(|n| n != "expect.json").collect();
    for name in &names {
        let spec = read(format!("examples/renderer-props/invalid/{name}"));
        let want = pinned[name.as_str()].as_str().unwrap_or_else(|| panic!("{name} is pinned in expect.json"));
        let got = messages(&spec);
        assert!(got.iter().any(|m| m.contains(want)), "{name} is refused with {want:?}; got {got:?}");
    }
    for key in pinned.as_object().unwrap().keys() {
        assert!(names.contains(key), "expect.json names missing file {key}");
    }
}

#[test]
fn the_three_refused_renderer_props_examples_are_pinned_in_an_expect_json_beside_them() {
    let pinned = read("examples/renderer-props/invalid/expect.json");
    for name in ["chart-series-prop.json", "missing-required-prop.json", "setting-field-setting-prop.json"] {
        assert!(pinned[name].as_str().is_some_and(|r| !r.trim().is_empty()), "{name} is pinned with a reason");
    }
}

#[test]
fn control_a_capsule_with_no_props_or_empty_props_is_accepted_as_before() {
    for ty in ["setting_field", "chart"] {
        for props in [None, Some(json!({}))] {
            assert_eq!(verdict("fields.props-none", ty, props), Vec::<String>::new(), "{ty}");
        }
    }
}

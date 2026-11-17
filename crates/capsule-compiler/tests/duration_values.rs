// trace: REQ-0009 REQ-0006
//! FAIL-0112: a focus timer's lengths and its focus time by day are durations. capc refused a value control bound to a
//! duration (T_PORT_SHAPE, then T_CONTROL: "a value field's value is a whole number or a decimal") and a chart whose
//! series is a duration field (its y names fields of int or decimal only), so neither could be built. Both are accepted
//! now, and a value control bound to a list is still refused.
mod support;
use serde_json::{json, Value};
use support::*;

/// controls-and-inputs with a duration variable and a value control bound to it, and a list of days with a duration of
/// focus each and a bar chart of it, all homed where tally.count and tally.count_field are.
fn with_durations(control_type: Value) -> Vec<(String, Value)> {
    let mut docs = world(&["controls-and-inputs"]);
    let (_, doc) = docs.iter_mut().find(|(n, _)| n.ends_with("controls-and-inputs.json")).unwrap();
    let capsules = doc["capsules"].as_array_mut().unwrap();
    let field = capsules.iter().find(|c| c["id"] == "tally.count_field").unwrap().clone();
    let count = capsules.iter().find(|c| c["id"] == "tally.count").unwrap().clone();
    let length = json!({"kind": "duration", "min_ms": 60000, "max_ms": 7200000});
    let days = json!({"kind": "list", "item": {"kind": "object", "fields": {"day": {"kind": "date"}, "focus": {"kind": "duration", "min_ms": 0, "max_ms": 86400000}},
        "required": ["day", "focus"]}, "max_items": 30});
    let variable = |id: &str, vt: &Value, value: Value| {
        let mut v = count.clone();
        v["id"] = json!(id);
        v["logic"]["op"]["value_type"] = vt.clone();
        v["logic"]["op"]["value"] = value;
        v["ports"] = json!([{"name": "value", "direction": "out", "value_type": vt}]);
        v
    };
    capsules.push(variable("tally.focus_length", &length, json!(1500000)));
    capsules.push(variable("tally.focus_days", &days, json!([{"day": "2026-11-16", "focus": 7500000}])));
    let mut control = field.clone();
    control["id"] = json!("tally.focus_field");
    control["ports"] = json!([{"name": "value", "direction": "in", "value_type": control_type}]);
    control["bindings"] = json!([{"port": "value", "source": {"kind": "variable", "ref": "tally.focus_length"}}]);
    capsules.push(control);
    let mut chart = field;
    chart["id"] = json!("tally.focus_chart");
    chart["type"] = json!({"id": "chart", "version": 1});
    chart["content"] = json!({"props": {"kind": "bar", "x": "day", "y": ["focus"]}});
    chart["ports"] = json!([{"name": "rows", "direction": "in", "value_type": days}]);
    chart["bindings"] = json!([{"port": "rows", "source": {"kind": "variable", "ref": "tally.focus_days"}}]);
    capsules.push(chart);
    docs
}
fn refusals_of(docs: &[(String, Value)], id: &str) -> Vec<String> {
    check(docs, &[]).refusals.iter().filter(|d| d.capsule == id).map(|d| format!("{}: {}", d.code, d.message)).collect()
}

#[test]
fn a_value_control_and_a_chart_take_a_duration() {
    let docs = with_durations(json!({"kind": "duration", "min_ms": 60000, "max_ms": 7200000}));
    assert_eq!(refusals_of(&docs, "tally.focus_field"), Vec::<String>::new());
    assert_eq!(refusals_of(&docs, "tally.focus_chart"), Vec::<String>::new());
}

#[test]
fn a_value_control_bound_to_a_list_is_still_refused() {
    let docs = with_durations(json!({"kind": "list", "item": {"kind": "duration", "min_ms": 0, "max_ms": 1}, "max_items": 2}));
    assert!(refusals_of(&docs, "tally.focus_field").iter().any(|r| r.starts_with("T_PORT_SHAPE")), "{:?}", refusals_of(&docs, "tally.focus_field"));
}

// trace: REQ-0008 ARC-0005 IMP-0009 IMP-0017
//! Setting catalogue 14's map settings (IMP-0009): a box's position on the Map page's canvas (placement.map_position)
//! and a link, a text capsule naming the two capsules it joins (structure.link_from, structure.link_to) and how they
//! relate (structure.link_relation). The world is the tx example set: a page holding the text capsule tx.note.
mod support;
use capsule_compiler::Report;
use serde_json::{json, Value};
use support::*;

fn text_capsule(id: &str, values: Value) -> Value {
    json!({"schema":"capsuleer/capsule@1","id":id,"type":{"id":"text","version":1},"revision":1,
        "owner":{"kind":"package","id":"tx"},
        "text":{"title_key":"capsule.tx.note.title","intent":"Example: a text capsule on the tx page's map.",
            "description":"Part of the map settings tests: a text capsule on the tx page's canvas."},
        "home":{"capsule":"tx.page","host":"main"},
        "origin":{"made_by":{"kind":"system","id":"capsuleer"},"created_ms":1793059200000_i64},
        "values":values})
}
fn link(to: &str) -> Value {
    text_capsule("tx.link", json!({"structure.link_from":"tx.note","structure.link_to":to,"structure.link_relation":"part_of"}))
}
fn change(put: Vec<Value>, delete: Vec<Value>) -> (String, Value) {
    ("map-change.json".into(), json!({"schema":"capsuleer/change-set@1","id":"tx.map","made_by":{"kind":"package","id":"tx"},
        "intent":"Lay out and link capsules on the tx page's map.","base_world_revision":0,"check_only":true,
        "put":put.into_iter().map(|c| json!({"capsule":c,"replaces_revision":null})).collect::<Vec<_>>(),
        "delete":delete,"text":{}}))
}
/// The tx world with an idea box at a position and a link from tx.note to it already held.
fn linked_world() -> Vec<(String, Value)> {
    let mut docs = world(&["text-note", "text.en-GB"]);
    docs.push(("map-world.json".into(), json!({"schema":"capsuleer/package@1","name":"tx","version":"1.0.1","publisher":"capsuleer",
        "requires":{"schema_versions":{},"renderers":[]},
        "capsules":[text_capsule("tx.idea", json!({"placement.map_position":{"x":120,"y":80}})), link("tx.idea")]})));
    docs
}
fn refused_at<'a>(report: &'a Report, code: &str, capsule: &str, path_end: &str) -> &'a capsule_compiler::Diagnostic {
    assert!(!report.accepted(), "expected a refusal");
    report.refusals.iter().find(|d| d.code == code && d.capsule == capsule && d.path.ends_with(path_end))
        .unwrap_or_else(|| panic!("no {code} on {capsule} at …{path_end}: {:?}", reasons(report)))
}

#[test]
fn a_link_with_both_ends_and_a_box_with_a_position_are_accepted() {
    let docs = world(&["text-note", "text.en-GB"]);
    let report = check(&docs, &[change(vec![
        text_capsule("tx.idea", json!({"placement.map_position":{"x":0,"y":10000}})),
        link("tx.idea"),
    ], vec![])]);
    assert!(report.accepted(), "{:?}", reasons(&report));
    // The same capsules held in the world, rather than put by a change set, compile too.
    let report = check(&linked_world(), &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn a_link_to_a_capsule_the_world_does_not_hold_is_refused() {
    let report = check(&world(&["text-note", "text.en-GB"]), &[change(vec![link("tx.missing")], vec![])]);
    let refusal = refused_at(&report, "R_UNKNOWN_NAME", "tx.link", ".values.structure.link_to");
    assert!(refusal.message.contains("tx.missing"), "{}", refusal.message);
}

#[test]
fn deleting_a_capsule_a_link_names_is_refused_unless_the_link_goes_too() {
    let docs = linked_world();
    let idea = json!({"id":"tx.idea","revision":1});
    let report = check(&docs, &[change(vec![], vec![idea.clone()])]);
    let refusal = refused_at(&report, "R_UNKNOWN_NAME", "tx.link", ".values.structure.link_to");
    assert!(refusal.message.contains("tx.idea"), "{}", refusal.message);
    let report = check(&docs, &[change(vec![], vec![idea, json!({"id":"tx.link","revision":1})])]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn a_map_position_past_10000_is_refused() {
    let docs = world(&["text-note", "text.en-GB"]);
    for (position, axis) in [(json!({"x":10001,"y":0}), "x"), (json!({"x":0,"y":10001}), "y")] {
        let report = check(&docs, &[change(vec![text_capsule("tx.idea", json!({"placement.map_position":position}))], vec![])]);
        let refusal = refused_at(&report, "T_VALUE", "tx.idea", &format!(".values.placement.map_position.{axis}"));
        assert!(refusal.message.contains("10001 is outside 0..10000"), "{}", refusal.message);
    }
}

#[test]
fn malformed_map_values_are_refused_and_empty_ones_accepted() {
    let docs = world(&["text-note", "text.en-GB"]);
    for values in [json!({"placement.map_position":{"x":-1,"y":0}}), json!({"placement.map_position":{"x":1.5,"y":0}}),
        json!({"placement.map_position":{"x":0}}), json!({"placement.map_position":{"x":0,"y":0,"z":0}}),
        json!({"structure.link_from":"tx.missing","structure.link_to":"tx.note"}), json!({"structure.link_relation":"blocks"})] {
        let report = check(&docs, &[change(vec![text_capsule("tx.idea", values.clone())], vec![])]);
        assert!(!report.accepted(), "{values} was accepted");
    }
    let empty = json!({"placement.map_position":null,"structure.link_from":null,"structure.link_to":null});
    let report = check(&docs, &[change(vec![text_capsule("tx.idea", empty)], vec![])]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

/// The several-apps world's Jot app and its home page, read from the example and given these values, as one change set
/// putting new revisions of both.
fn jot_change(app_values: Value, page_values: Value) -> (String, Value) {
    let example = read("examples/valid/several-apps.json");
    let capsule = |id: &str, values: Value| {
        let mut c = example["capsules"].as_array().unwrap().iter().find(|c| c["id"] == id).unwrap().clone();
        c["revision"] = json!(2);
        c["values"] = values;
        json!({"capsule":c,"replaces_revision":1})
    };
    ("jot-map-change.json".into(), json!({"schema":"capsuleer/change-set@1","id":"pair.map","made_by":{"kind":"package","id":"pair"},
        "intent":"Lay out Jot and its home page on the Map page's canvas.","base_world_revision":0,"check_only":true,
        "put":[capsule("pair.jot.app", app_values), capsule("pair.jot.home", page_values)],"delete":[],"text":{}}))
}

#[test]
fn an_app_and_a_page_keep_a_map_position_and_the_rest_of_their_placement_stays_locked() {
    // Core 31 (IMP-0017, FAIL-0109): the app and page types lock the placement group but turn placement.map_position on.
    let docs = world(&["several-apps"]);
    let report = check(&docs, &[jot_change(json!({"appearance.icon":"notes","placement.map_position":{"x":680,"y":34}}),
        json!({"placement.map_position":{"x":320,"y":60}}))]);
    assert!(report.accepted(), "{:?}", reasons(&report));
    let report = check(&docs, &[jot_change(json!({"appearance.icon":"notes","placement.order":1}), json!({}))]);
    let refusal = refused_at(&report, "A_SETTING_POLICY", "pair.jot.app", ".values.placement.order");
    assert!(refusal.message.contains("placement.order is locked for type app"), "{}", refusal.message);
    let report = check(&docs, &[jot_change(json!({"appearance.icon":"notes"}), json!({"placement.shown":false}))]);
    let refusal = refused_at(&report, "A_SETTING_POLICY", "pair.jot.home", ".values.placement.shown");
    assert!(refusal.message.contains("placement.shown is locked for type page"), "{}", refusal.message);
}

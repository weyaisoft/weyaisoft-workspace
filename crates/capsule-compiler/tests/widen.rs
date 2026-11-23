// trace: REQ-0010 ARC-0007 BRN-0161
//! Issue 985 (ARC-0007 point 11): core 36 names the limit on output ports that copied a number, and widen_documents
//! raises each document joined to one from the compiler's own join check. Run on the three schema examples as main
//! shipped them (core 35's numbers, kept in crates/capsule-store/tests/fixtures/before-36/), it gives exactly the
//! examples this build ships, so the shipped edits and a store's adoption come from one rule; and a join no raise can
//! answer (another kind) is left refused.
mod support;
use capsule_compiler::{widen_documents, Session};
use serde_json::{json, Value};
use support::*;

const MAIN: &[(&str, &str)] = &[
    ("content-display", include_str!("../../capsule-store/tests/fixtures/before-36/content-display.json")),
    ("files", include_str!("../../capsule-store/tests/fixtures/before-36/files.json")),
    ("spatial-layout-box", include_str!("../../capsule-store/tests/fixtures/before-36/spatial-layout-box.json")),
];

fn widened(docs: Vec<(String, Value)>) -> capsule_compiler::Widening {
    let (set, index) = schemas();
    let set: Vec<(&str, &str)> = set.iter().map(|(n, t)| (n.as_str(), t.as_str())).collect();
    widen_documents(docs, 0, |d| Session::from_documents(&set, &index, d))
}

#[test]
fn mains_examples_widen_to_the_shipped_ones() {
    let names: Vec<&str> = MAIN.iter().map(|(n, _)| *n).collect();
    let mut docs = world(&names);
    for (name, text) in MAIN {
        let at = docs.iter().position(|(n, _)| n.ends_with(&format!("examples/valid/{name}.json"))).unwrap();
        docs[at].1 = serde_json::from_str(text).unwrap();
    }
    assert!(!check(&docs, &[]).accepted(), "main's examples are refused under core 36");
    let widening = widened(docs);
    assert_eq!(reasons(&widening.report), Vec::<String>::new());
    assert!(widening.checks <= 3, "the raises are worked out in memory, not one check per join: {} checks", widening.checks);
    let shipped = world(&names);
    for (name, _) in MAIN {
        let path = format!("examples/valid/{name}.json");
        let got = &widening.documents.iter().find(|(n, _)| n.ends_with(&path)).unwrap().1;
        let want = &shipped.iter().find(|(n, _)| n.ends_with(&path)).unwrap().1;
        assert_eq!(got, want, "{name} widens to the shipped example");
    }
    let ids: Vec<&str> = widening.widened.iter().map(|(id, _)| id.as_str()).collect();
    assert!(ids.contains(&"spatialbox.s.start"), "{ids:?}");
}

#[test]
fn a_shipped_world_needs_no_widening() {
    let widening = widened(corpus());
    assert_eq!((widening.widened.len(), widening.checks), (0, 1));
    assert!(widening.report.accepted());
}

#[test]
fn a_join_no_raise_can_answer_is_left_refused() {
    // The variable sales.on_select keeps table.row_selected's key in is made a bool: a raise moves bounds, never a kind,
    // so the text wired into it stays refused and the variable is not widened.
    let mut docs = world(&["content-display"]);
    let at = docs.iter().position(|(n, _)| n.ends_with("examples/valid/content-display.json")).unwrap();
    let doc = &mut docs[at].1;
    let kept = doc["capsules"].as_array().unwrap().iter().position(|c| c["id"] == "sales.selected").unwrap();
    doc["capsules"][kept]["logic"]["op"]["value_type"] = json!({"kind": "bool"});
    doc["capsules"][kept]["logic"]["op"]["value"] = json!(false);
    let widening = widened(docs);
    assert!(!widening.report.accepted(), "a text into a bool stays refused");
    assert!(widening.widened.iter().all(|(id, _)| id != "sales.selected"), "{:?}", widening.widened.iter().map(|(id, _)| id).collect::<Vec<_>>());
}

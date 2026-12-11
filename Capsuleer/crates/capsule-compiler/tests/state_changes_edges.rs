// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
//! Ticket 1624: held state survives full audits; a mixed refusal respects the compiler's phase boundary.
mod support;
use capsule_compiler::{Phase, Session};
use serde_json::{json, Value};

fn session() -> Session {
    let mut docs = support::base();
    let fixture: Value = serde_json::from_str(include_str!("state-change-cases.json")).unwrap();
    docs.push(("stateprobe.panel.json".into(), fixture["capsule"].clone()));
    let mut session = support::session(&docs);
    assert!(session.check_documents(&[], 0).accepted());
    session
}
fn entry(field: &str, value: Value, replaces: Value) -> Value {
    json!({"capsule":"stateprobe.panel","field":field,"profile":"ann","value":value,"replaces_revision":replaces})
}
fn change(state: Value, revision: u64) -> String {
    json!({"schema":"capsuleer/change-set@1","id":"cs.state_edges","made_by":{"kind":"agent","id":"builder"},
        "intent":"Check held person state.","base_world_revision":revision,"check_only":false,
        "put":[],"delete":[],"text":{},"state":state}).to_string()
}

#[test]
fn full_audit_preserves_held_state_and_its_revision() {
    let mut session = session();
    let (report, token) = session.check_change_set("write.json", &change(json!([entry("folded", json!(true), Value::Null)]), 0), 0);
    assert!(report.accepted(), "{:?}", support::reasons(&report));
    session.advance(token.unwrap()).unwrap();
    assert!(session.check_full_documents(&[], 1).accepted());
    let stale = change(json!([entry("folded", json!(false), Value::Null)]), 1);
    let full = session.check_full_documents(&[("stale.json", &stale)], 1);
    let (incremental, token) = session.check_change_set("stale.json", &stale, 1);
    assert_eq!(support::reasons(&full), support::reasons(&incremental));
    assert!(token.is_none());
    assert!(support::reasons(&full).iter().any(|s| s.contains("replaces revision null, current revision 1")));
}

#[test]
fn resolve_refusals_precede_value_types_and_leave_state_unwritten() {
    let mut session = session();
    let before = session.save_state(0).unwrap();
    let bad = change(json!([entry("folded", json!("bad"), Value::Null), entry("absent", json!(true), Value::Null)]), 0);
    let (report, token) = session.check_change_set("mixed.json", &bad, 0);
    assert!(!report.accepted() && token.is_none());
    assert!(report.refusals.iter().all(|e| e.phase == Phase::Resolve));
    assert!(report.refusals.iter().any(|e| e.path.contains("state[1]") && e.message.contains("undeclared state field")));
    assert_eq!(session.save_state(0).unwrap(), before);
    let (report, token) = session.check_change_set("good.json", &change(json!([entry("folded", json!(true), Value::Null)]), 0), 0);
    assert!(report.accepted(), "{:?}", support::reasons(&report));
    session.advance(token.unwrap()).unwrap();
}

fn fixture() -> Value { serde_json::from_str::<Value>(include_str!("state-change-cases.json")).unwrap()["capsule"].clone() }
fn seeded() -> Session {
    let mut session = session();
    let (report, token) = session.check_change_set("seed.json", &change(json!([entry("folded", json!(true), Value::Null)]), 0), 0);
    assert!(report.accepted());
    session.advance(token.unwrap()).unwrap();
    Session::restore_state(&session.save_state(1).unwrap(), &session.state_binding(1)).unwrap()
}
fn redeclare(kind: &str, reset: bool) -> Value {
    let mut doc: Value = serde_json::from_str(&change(json!([]), 1)).unwrap();
    let mut capsule = fixture(); capsule["revision"] = json!(2);
    match kind {
        "delete" => doc["delete"] = json!([{"id":"stateprobe.panel","revision":1}]),
        "field" => { capsule["state_fields"].as_object_mut().unwrap().remove("folded"); },
        "lifetime" => capsule["state_fields"]["folded"]["lifetime"] = json!("device"),
        "type" => { capsule["state_fields"]["folded"]["value_type"] = json!({"kind":"int","min":0,"max":9});
            capsule["state_fields"]["folded"]["default"] = json!(0); },
        _ => panic!("unknown mutation"),
    }
    if kind != "delete" { doc["put"] = json!([{"capsule":capsule,"replaces_revision":1}]); }
    if reset { doc["state_reset"] = json!([{"capsule":"stateprobe.panel","field":"folded","profile":"ann","revision":1}]); }
    doc
}
fn held_row_change(kind: &str, reset: bool) {
    let mut session = seeded(); let before = session.save_state(1).unwrap();
    let mut doc = redeclare(kind, reset); doc["check_only"] = json!(true);
    let full = session.check_full_documents(&[("edit.json", &doc.to_string())], 1);
    let (report, token) = session.check_change_set("edit.json", &doc.to_string(), 1);
    assert_eq!(support::reasons(&full), support::reasons(&report));
    assert_eq!(session.save_state(1).unwrap(), before);
    assert!(token.is_none());
    assert_eq!(report.accepted(), reset, "{kind}, reset={reset}: {:?}", support::reasons(&report));
    if !reset {
        assert!(report.refusals.iter().any(|e| e.message.contains("stateprobe.panel/folded/ann")), "{:?}", support::reasons(&report));
    } else {
        doc["check_only"] = json!(false);
        let (report, token) = session.check_change_set("edit.json", &doc.to_string(), 1);
        assert!(report.accepted(), "{:?}", support::reasons(&report)); session.advance(token.unwrap()).unwrap();
        // Recreate the original declaration and write again: the reset must have removed the old row.
        let mut capsule = fixture(); capsule["revision"] = json!(if kind == "delete" { 1 } else { 3 });
        let mut next: Value = serde_json::from_str(&change(json!([entry("folded", json!(false), Value::Null)]), 2)).unwrap();
        next["put"] = json!([{"capsule":capsule,"replaces_revision":if kind == "delete" { Value::Null } else { json!(2) }}]);
        let (report, token) = session.check_change_set("again.json", &next.to_string(), 2);
        assert!(report.accepted(), "{:?}", support::reasons(&report)); session.advance(token.unwrap()).unwrap();
    }
}
macro_rules! held_cases { ($($name:ident => ($kind:literal,$reset:literal)),* $(,)?) => {$ (#[test] fn $name() { held_row_change($kind,$reset); })*}; }
held_cases! {
    held_delete_refused => ("delete",false), held_delete_with_reset => ("delete",true),
    held_field_removal_refused => ("field",false), held_field_removal_with_reset => ("field",true),
    held_lifetime_change_refused => ("lifetime",false), held_lifetime_change_with_reset => ("lifetime",true),
    held_retype_refused => ("type",false), held_retype_with_reset => ("type",true),
}

#[test]
fn held_delete_requires_every_profile_and_field_reset_at_the_right_revision() {
    let mut session = seeded();
    let mut ben = entry("folded", json!(false), Value::Null); ben["profile"] = json!("ben");
    let (report, token) = session.check_change_set("ben.json", &change(json!([ben,entry("count",json!(5),Value::Null)]),1),1);
    assert!(report.accepted()); session.advance(token.unwrap()).unwrap();
    let mut doc = redeclare("delete",true); doc["base_world_revision"]=json!(2);
    let (report, token) = session.check_change_set("partial.json",&doc.to_string(),2);
    assert!(token.is_none());
    for name in ["stateprobe.panel/folded/ben","stateprobe.panel/count/ann"] {
        assert!(report.refusals.iter().any(|e| e.message.contains(name)), "{:?}",support::reasons(&report));
    }
    doc["state_reset"]=json!([
        {"capsule":"stateprobe.panel","field":"folded","profile":"ann","revision":2},
        {"capsule":"stateprobe.panel","field":"folded","profile":"ben","revision":1},
        {"capsule":"stateprobe.panel","field":"count","profile":"ann","revision":1}]);
    let (report,token)=session.check_change_set("stale.json",&doc.to_string(),2);
    assert!(token.is_none() && report.refusals.iter().any(|e| e.message.contains("resets revision 2, current revision 1")));
    doc["state_reset"][0]["revision"]=json!(1);
    let (report,token)=session.check_change_set("all.json",&doc.to_string(),2);
    assert!(report.accepted(),"{:?}",support::reasons(&report));session.advance(token.unwrap()).unwrap();
}

#[test]
fn only_held_rows_for_changed_capsules_are_checked() {
    // state-changes-held.test.mjs (ticket 2685): rows on another capsule aren't the change's; a compatible put leaves
    // them alone, and an incompatible one names only its own capsule's rows.
    let mut docs = support::base();
    let mut other = fixture(); other["id"] = json!("stateprobe.other");
    docs.push(("stateprobe.panel.json".into(), fixture()));
    docs.push(("stateprobe.other.json".into(), other));
    let mut session = support::session(&docs);
    assert!(session.check_documents(&[], 0).accepted());
    let row = entry("folded", json!(true), Value::Null);
    let mut other_row = row.clone(); other_row["capsule"] = json!("stateprobe.other");
    let (report, token) = session.check_change_set("seed.json", &change(json!([row, other_row]), 0), 0);
    assert!(report.accepted(), "{:?}", support::reasons(&report));
    session.advance(token.unwrap()).unwrap();
    let mut compatible = redeclare("type", false);
    compatible["put"][0]["capsule"]["state_fields"]["folded"] = fixture()["state_fields"]["folded"].clone();
    let (report, _) = session.check_change_set("compatible.json", &compatible.to_string(), 1);
    assert!(report.accepted(), "{:?}", support::reasons(&report));
    let (report, _) = session.check_change_set("type.json", &redeclare("type", false).to_string(), 1);
    assert!(report.refusals.iter().any(|e| e.message.contains("stateprobe.panel/folded/ann")), "{:?}", support::reasons(&report));
    assert!(!report.refusals.iter().any(|e| e.message.contains("stateprobe.other")), "{:?}", support::reasons(&report));
}

// state-changes-held.test.mjs's "one-sided integer bounds name the existing limit" probed the value helper with a type
// the capsule schema refuses (an int with only min or only max), so no world can hold it; the compiler's own probe of
// that helper is types.rs's integer_spellings_preserve_all_value_limits, which asserts "below"/"above" and no null.

#[test]
fn compatible_put_preserves_state_but_replacement_cannot_hide_an_incompatible_held_row() {
    let mut session=seeded();
    let mut compatible=redeclare("type",false);
    compatible["put"][0]["capsule"]["state_fields"]["folded"]=fixture()["state_fields"]["folded"].clone();
    assert!(session.check_change_set("compatible.json",&compatible.to_string(),1).0.accepted());
    let mut incompatible=redeclare("type",false);incompatible["state"]=json!([entry("folded",json!(7),json!(1))]);
    let (report,token)=session.check_change_set("replacement.json",&incompatible.to_string(),1);
    assert!(!report.accepted() && token.is_none());
}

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

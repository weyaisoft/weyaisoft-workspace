// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
//! Ticket 1643: Session::seed_person_state holds a host's stored person-state rows in a session rebuilt from documents,
//! checking each as a held row is checked when its capsule changes; any refusal holds nothing.
mod support;
use capsule_compiler::Session;
use serde_json::{json, Value};

fn session() -> Session {
    let mut docs = support::base();
    let fixture: Value = serde_json::from_str(include_str!("state-change-cases.json")).unwrap();
    docs.push(("stateprobe.panel.json".into(), fixture["capsule"].clone()));
    let mut session = support::session(&docs);
    assert!(session.check_documents(&[], 0).accepted());
    session
}
fn row(field: &str, profile: &str, value: Value, revision: Value) -> Value {
    json!({"capsule":"stateprobe.panel","field":field,"profile":profile,"value":value,"revision":revision})
}
fn change(state: Value, state_reset: Value, revision: u64) -> String {
    json!({"schema":"capsuleer/change-set@1","id":"cs.seeded","made_by":{"kind":"agent","id":"builder"},
        "intent":"Check against seeded person state.","base_world_revision":revision,"check_only":false,
        "put":[],"delete":[],"text":{},"state":state,"state_reset":state_reset}).to_string()
}
fn write(field: &str, value: Value, replaces: Value) -> Value {
    json!({"capsule":"stateprobe.panel","field":field,"profile":"ann","value":value,"replaces_revision":replaces})
}
fn reasons(report: &capsule_compiler::Report) -> Vec<String> { support::reasons(report) }

#[test]
fn a_valid_seed_then_a_stale_write_is_refused() {
    let mut session = session();
    let seeded = session.seed_person_state(&[row("folded", "ann", json!(true), json!(2)), row("count", "ben", json!(4), json!(1))], 0);
    assert!(seeded.accepted(), "{:?}", reasons(&seeded));
    for stale in [Value::Null, json!(1), json!(3)] {
        let (report, token) = session.check_change_set("stale.json", &change(json!([write("folded", json!(false), stale.clone())]), json!([]), 0), 0);
        assert!(token.is_none() && reasons(&report).iter().any(|r| r.contains("current revision 2")), "{stale}: {:?}", reasons(&report));
    }
    let (report, _) = session.check_change_set("missing.json", &change(json!([]), json!([{"capsule":"stateprobe.panel","field":"count","profile":"ann","revision":1}]), 0), 0);
    assert!(reasons(&report).iter().any(|r| r.contains("has no stored value to reset")), "{:?}", reasons(&report));
    let (report, token) = session.check_change_set("next.json", &change(json!([write("folded", json!(false), json!(2))]),
        json!([{"capsule":"stateprobe.panel","field":"count","profile":"ben","revision":1}]), 0), 0);
    assert!(report.accepted(), "{:?}", reasons(&report));
    session.advance(token.unwrap()).unwrap();
    // The seeded rows are part of the saved state, so a restored session still checks against them.
    let mut restored = Session::restore_state(&session.save_state(1).unwrap(), &session.state_binding(1)).unwrap();
    let (report, _) = restored.check_change_set("old.json", &change(json!([write("folded", json!(true), json!(2))]), json!([]), 1), 1);
    assert!(reasons(&report).iter().any(|r| r.contains("current revision 3")), "{:?}", reasons(&report));
}

#[test]
fn a_seed_with_an_undeclared_field_is_refused_and_holds_nothing() {
    let mut session = session();
    let before = session.save_state(0).unwrap();
    let seeded = session.seed_person_state(&[row("folded", "ann", json!(true), json!(1)), row("absent", "ann", json!(true), json!(1))], 0);
    assert!(!seeded.accepted());
    assert!(reasons(&seeded).iter().any(|r| r.contains("person_state[1]") && r.contains("undeclared state field absent")), "{:?}", reasons(&seeded));
    assert_eq!(session.save_state(0).unwrap(), before, "a refused seed holds nothing");
    // The valid row in the refused seed wasn't held either: a first write is accepted.
    let (report, _) = session.check_change_set("first.json", &change(json!([write("folded", json!(false), Value::Null)]), json!([]), 0), 0);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn each_kind_of_bad_row_refuses_the_seed() {
    let other = |capsule: &str| { let mut r = row("folded", "ann", json!(true), json!(1)); r["capsule"] = json!(capsule); r };
    let mut extra = row("folded", "ann", json!(true), json!(1)); extra["note"] = json!("x");
    let cases = [
        (vec![other("stateprobe.missing")], "unknown capsule"),
        (vec![row("run", "ann", json!(true), json!(1))], "only person-lifetime state"),
        (vec![row("count", "ann", json!(10), json!(1))], "outside 0..9"),
        (vec![row("folded", "ann", json!(true), json!(1)), row("folded", "ann", json!(false), json!(2))], "occurs more than once"),
        (vec![row("folded", "ann", json!(true), json!(0))], "revision of at least 1"),
        (vec![row("folded", "ann", json!(true), json!(1.5))], "revision of at least 1"),
        (vec![row("folded", "", json!(true), json!(1))], "revision of at least 1"),
        (vec![extra], "revision of at least 1"),
    ];
    for (rows, reason) in cases {
        let mut session = session();
        let before = session.save_state(0).unwrap();
        let seeded = session.seed_person_state(&rows, 0);
        assert!(reasons(&seeded).iter().any(|r| r.contains(reason)), "{reason}: {:?}", reasons(&seeded));
        assert_eq!(session.save_state(0).unwrap(), before, "{reason}");
    }
}

#[test]
fn a_seed_at_another_revision_or_a_second_seed_is_refused() {
    let mut session = session();
    assert!(reasons(&session.seed_person_state(&[row("folded", "ann", json!(true), json!(1))], 1)).iter().any(|r| r.contains("another world revision")));
    assert!(session.seed_person_state(&[row("folded", "ann", json!(true), json!(1))], 0).accepted());
    let again = session.seed_person_state(&[row("count", "ann", json!(1), json!(1))], 0);
    assert!(reasons(&again).iter().any(|r| r.contains("already holds person state")), "{:?}", reasons(&again));
    // An empty seed is accepted and holds nothing.
    assert!(self::session().seed_person_state(&[], 0).accepted());
}

#[test]
fn a_seeded_row_strands_a_delete_unless_it_is_reset() {
    let mut session = session();
    assert!(session.seed_person_state(&[row("folded", "ann", json!(true), json!(1))], 0).accepted());
    let mut delete: Value = serde_json::from_str(&change(json!([]), json!([]), 0)).unwrap();
    delete["delete"] = json!([{"id":"stateprobe.panel","revision":1}]);
    delete["check_only"] = json!(true);
    let (report, _) = session.check_change_set("delete.json", &delete.to_string(), 0);
    assert!(reasons(&report).iter().any(|r| r.contains("stateprobe.panel/folded/ann")), "{:?}", reasons(&report));
    delete["state_reset"] = json!([{"capsule":"stateprobe.panel","field":"folded","profile":"ann","revision":1}]);
    assert!(session.check_change_set("delete.json", &delete.to_string(), 0).0.accepted());
}

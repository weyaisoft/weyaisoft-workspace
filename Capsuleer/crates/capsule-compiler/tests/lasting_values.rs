// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 IMP-0011 TST-0025
//! Decision variable_lifetimes (goal 12, 12d): change sets write person and world variable values through lasting and
//! lasting_reset entries, which capc checks as it checks person state, and a session rebuilt from documents is seeded
//! with the store's rows.
mod support;
use capsule_compiler::Session;
use serde_json::{json, Value};

fn session() -> Session {
    let mut session = support::session(&support::world(&["state-and-time"]));
    assert!(session.check_documents(&[], 0).accepted());
    session
}
fn change(lasting: Value, reset: Value, put: Value, revision: u64) -> String {
    json!({"schema":"capsuleer/change-set@1","id":"cs.lasting","made_by":{"kind":"agent","id":"builder"},
        "intent":"Store lasting variable values.","base_world_revision":revision,"check_only":false,
        "put":put,"delete":[],"text":{},"lasting":lasting,"lasting_reset":reset}).to_string()
}
fn codes(report: &capsule_compiler::Report) -> Vec<String> { report.refusals.iter().map(|d| d.code.to_string()).collect() }
fn reasons(report: &capsule_compiler::Report) -> Vec<String> { support::reasons(report) }
fn check(session: &mut Session, lasting: Value, reset: Value, revision: u64) -> (capsule_compiler::Report, Option<capsule_compiler::AcceptedChange>) {
    session.check_change_set("lasting.json", &change(lasting, reset, json!([]), revision), revision)
}

#[test]
fn person_world_and_instance_values_are_stored_and_outlast_a_restore() {
    let mut session = session();
    let values = json!([
        {"variable":"lifetimes.person","profile":"ann","value":true,"replaces_revision":null},
        {"variable":"lifetimes.person","profile":"ben","value":false,"replaces_revision":null},
        {"variable":"lifetimes.run.world","value":true,"replaces_revision":null},
        {"variable":"lifetimes.run.person","instance":"cas.bar.right","profile":"ann","value":true,"replaces_revision":null}]);
    let (report, token) = check(&mut session, values, json!([]), 0);
    assert!(report.accepted(), "{:?}", reasons(&report));
    session.advance(token.unwrap()).unwrap();
    // The held values are part of the saved state: a restored session checks revisions against them.
    let mut restored = Session::restore_state(&session.save_state(1).unwrap(), &session.state_binding(1)).unwrap();
    let (report, _) = check(&mut restored, json!([{"variable":"lifetimes.run.world","value":false,"replaces_revision":null}]), json!([]), 1);
    assert!(reasons(&report).iter().any(|r| r.contains("current revision 1")), "{:?}", reasons(&report));
    // Ann's and Ben's values are separate addresses; the instance value is apart from a value with none.
    let (report, token) = check(&mut restored, json!([
        {"variable":"lifetimes.person","profile":"ann","value":false,"replaces_revision":1},
        {"variable":"lifetimes.run.person","profile":"ann","value":false,"replaces_revision":null}]),
        json!([{"variable":"lifetimes.person","profile":"ben","revision":1},
               {"variable":"lifetimes.run.person","instance":"cas.bar.right","profile":"ann","revision":1}]), 1);
    assert!(report.accepted(), "{:?}", reasons(&report));
    restored.advance(token.unwrap()).unwrap();
    let (report, _) = check(&mut restored, json!([]), json!([{"variable":"lifetimes.person","profile":"ann","revision":1}]), 2);
    assert!(reasons(&report).iter().any(|r| r.contains("resets revision 1, current revision 2")), "{:?}", reasons(&report));
}

#[test]
fn values_the_variable_does_not_allow_are_refused() {
    let mut session = session();
    for (entry, code, words) in [
        (json!({"variable":"lifetimes.absent","profile":"ann","value":true,"replaces_revision":null}), "R_LASTING_VARIABLE", "is not a variable"),
        (json!({"variable":"lifetimes.run","profile":"ann","value":true,"replaces_revision":null}), "R_LASTING_VARIABLE", "is not a variable"),
        (json!({"variable":"lifetimes.run.device","value":true,"replaces_revision":null}), "R_LASTING_LIFETIME", "lifetime is device"),
        (json!({"variable":"lifetimes.run.session","value":true,"replaces_revision":null}), "R_LASTING_LIFETIME", "lifetime is session"),
        (json!({"variable":"lifetimes.run.run","value":true,"replaces_revision":null}), "R_LASTING_LIFETIME", "lifetime is run"),
        (json!({"variable":"lifetimes.person","value":true,"replaces_revision":null}), "R_LASTING_PROFILE", "names the profile"),
        (json!({"variable":"lifetimes.run.world","profile":"ann","value":true,"replaces_revision":null}), "R_LASTING_PROFILE", "names no profile"),
        (json!({"variable":"lifetimes.person","instance":"cas.bar.right","profile":"ann","value":true,"replaces_revision":null}), "R_LASTING_INSTANCE", "no machine instance"),
    ] {
        let (report, token) = check(&mut session, json!([entry]), json!([]), 0);
        assert!(token.is_none() && codes(&report) == [code] && reasons(&report).iter().any(|r| r.contains(words)),
            "{entry}: {:?}", reasons(&report));
    }
    let (report, token) = check(&mut session, json!([{"variable":"lifetimes.person","profile":"ann","value":3,"replaces_revision":null}]), json!([]), 0);
    assert!(token.is_none() && !report.accepted(), "a value of the wrong type: {:?}", reasons(&report));
    let (report, _) = check(&mut session, json!([{"variable":"lifetimes.person","profile":"ann","value":true,"replaces_revision":null}]),
        json!([{"variable":"lifetimes.person","profile":"ann","revision":1}]), 0);
    assert!(codes(&report).contains(&"R_DUPLICATE_STATE".to_string()), "{:?}", reasons(&report));
    let (report, _) = check(&mut session, json!([]), json!([{"variable":"lifetimes.run.world","revision":1}]), 0);
    assert_eq!(codes(&report), ["R_RESET_MISSING"], "{:?}", reasons(&report));
    // The schema refuses an entry with a key it doesn't name.
    let (report, _) = check(&mut session, json!([{"variable":"lifetimes.run.world","field":"x","value":true,"replaces_revision":null}]), json!([]), 0);
    assert!(!report.accepted(), "an unknown key is refused");
}

#[test]
fn a_held_value_is_rechecked_when_its_variable_changes() {
    let mut session = session();
    let seeded = session.seed_lasting(&[json!({"variable":"lifetimes.person","profile":"ann","value":true,"revision":1})], 0);
    assert!(seeded.accepted(), "{:?}", reasons(&seeded));
    let package = support::read("examples/valid/state-and-time.json");
    let mut capsule = package["capsules"].as_array().unwrap().iter().find(|c| c["id"] == "lifetimes.person").unwrap().clone();
    let revision = capsule["revision"].as_u64().unwrap();
    capsule["revision"] = json!(revision + 1);
    capsule["logic"]["op"]["lifetime"] = json!("session");
    let put = json!([{"capsule":capsule,"replaces_revision":revision}]);
    let (report, _) = session.check_change_set("session.json", &change(json!([]), json!([]), put.clone(), 0), 0);
    assert!(codes(&report).contains(&"R_LASTING_LIFETIME".to_string()), "{:?}", reasons(&report));
    // Resetting the held value in the same change set lets the variable change.
    let (report, _) = session.check_change_set("session.json",
        &change(json!([]), json!([{"variable":"lifetimes.person","profile":"ann","revision":1}]), put, 0), 0);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn a_seed_is_checked_once_and_a_refused_seed_holds_nothing() {
    let mut session = session();
    let before = session.save_state(0).unwrap();
    for (rows, words) in [
        (json!([{"variable":"lifetimes.person","profile":"ann","value":true}]), "a revision of at least 1"),
        (json!([{"variable":"lifetimes.person","profile":"","value":true,"revision":1}]), "a revision of at least 1"),
        (json!([{"variable":"lifetimes.person","profile":"ann","field":"x","value":true,"revision":1}]), "a revision of at least 1"),
        (json!([{"variable":"lifetimes.run.world","value":true,"revision":1},{"variable":"lifetimes.run.device","value":true,"revision":1}]), "lasting[1]"),
        (json!([{"variable":"lifetimes.run.world","value":true,"revision":1},{"variable":"lifetimes.run.world","value":false,"revision":2}]), "more than once in the seed"),
    ] {
        let seeded = session.seed_lasting(rows.as_array().unwrap(), 0);
        assert!(!seeded.accepted() && reasons(&seeded).iter().any(|r| r.contains(words)), "{rows}: {:?}", reasons(&seeded));
        assert_eq!(session.save_state(0).unwrap(), before, "a refused seed holds nothing");
    }
    let rows = [json!({"variable":"lifetimes.run.world","value":true,"revision":3})];
    assert!(session.seed_lasting(&rows, 0).accepted());
    assert!(!session.seed_lasting(&rows, 0).accepted(), "a second seed is refused");
    let (report, _) = check(&mut session, json!([{"variable":"lifetimes.run.world","value":false,"replaces_revision":1}]), json!([]), 0);
    assert!(reasons(&report).iter().any(|r| r.contains("current revision 3")), "{:?}", reasons(&report));
}

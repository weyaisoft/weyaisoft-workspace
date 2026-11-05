// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
//! Ticket 1624 spec, with state-changes.test.mjs's cases since ticket 2685. The base refuses
//! state/state_reset as unknown properties, rather than accepting writes or naming each semantic refusal.
//! Persisted revisions are seeded only through the existing check_change_set/advance boundary; no new loading API
//! or standalone state document is prescribed. These tests concern the compiler session, not database writes.
mod support;
use capsule_compiler::Session;
use serde_json::{json, Value};

const ID: &str = "stateprobe.panel";
const LABEL: &str = "spec.state.json";
fn fixture() -> Value { serde_json::from_str(include_str!("state-change-cases.json")).unwrap() }
fn docs() -> Vec<(String, Value)> {
    let mut docs = support::base();
    docs.push(("stateprobe.panel.json".into(), fixture()["capsule"].clone()));
    docs
}
fn session() -> Session {
    let mut session = support::session(&docs());
    let report = session.check_documents(&[], 0);
    assert!(report.accepted(), "invalid test world: {:?}", support::reasons(&report));
    session
}
fn write(field: &str, profile: &str, value: Value, replaces: Value) -> Value {
    json!({"capsule":ID,"field":field,"profile":profile,"value":value,"replaces_revision":replaces})
}
fn reset(field: &str, profile: &str, revision: u64) -> Value {
    json!({"capsule":ID,"field":field,"profile":profile,"revision":revision})
}
fn change(state: Value, state_reset: Value, revision: u64, check_only: bool) -> Value {
    json!({"schema":"capsuleer/change-set@1","id":"spec.state","made_by":{"kind":"agent","id":"builder"},
        "intent":"Check one local profile's state changes.","base_world_revision":revision,"check_only":check_only,
        "put":[],"delete":[],"text":{},"state":state,"state_reset":state_reset})
}
fn commit(session: &mut Session, doc: Value, revision: u64) {
    let before = session.save_state(revision).unwrap();
    let (report, accepted) = session.check_change_set(LABEL, &doc.to_string(), revision);
    assert!(report.accepted(), "{:?}", support::reasons(&report));
    assert!(session.save_state(revision).unwrap() == before, "checking without advance writes nothing");
    assert_eq!(session.advance(accepted.expect("a non-dry-run accepted change has an advance token")).unwrap(), revision + 1);
}
fn refused(session: &mut Session, doc: Value, revision: u64, path: &str, message: &str) {
    let before = session.save_state(revision).unwrap();
    let (report, accepted) = session.check_change_set(LABEL, &doc.to_string(), revision);
    assert!(!report.accepted() && accepted.is_none(), "a refused state change has no advance token");
    assert!(report.refusals.iter().any(|d| d.path.contains(path) && d.message.contains(message)),
        "wanted {path}: {message}; got {:?}", support::reasons(&report));
    assert!(session.save_state(revision).unwrap() == before, "a refused change leaves the session intact");
}
fn case(name: &str) {
    let data = fixture();
    let c = data["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap();
    let mut docs = docs();
    let mut doc = change(c["state"].clone(), c["state_reset"].clone(), 0, true);
    let mut capsule = data["capsule"].clone();
    match c["prepare"].as_str() {
        Some("create") | Some("failed-put") => {
            docs.retain(|(name, _)| name != "stateprobe.panel.json");
            if c["prepare"] == "failed-put" { capsule.as_object_mut().unwrap().remove("owner"); }
            doc["put"] = json!([{"capsule":capsule,"replaces_revision":null}]);
        }
        Some("replace-field") => {
            capsule["revision"] = json!(2);
            capsule["state_fields"]["folded"] = capsule["state_fields"]["count"].clone();
            doc["put"] = json!([{"capsule":capsule,"replaces_revision":1}]);
        }
        Some("delete") => doc["delete"] = json!([{"id":ID,"revision":1}]),
        Some("second-capsule") => {
            capsule["id"] = json!("stateprobe.other");
            docs.push(("stateprobe.other.json".into(), capsule));
        }
        None => {},
        other => panic!("unknown test preparation {other:?}"),
    }
    let mut session = support::session(&docs);
    let baseline = session.check_documents(&[], 0);
    assert!(baseline.accepted(), "{name} baseline: {:?}", support::reasons(&baseline));
    let text = doc.to_string();
    let full = session.check_full_documents(&[(LABEL, &text)], 0);
    let before = session.save_state(0).unwrap();
    let (incremental, token) = session.check_change_set(LABEL, &text, 0);
    assert_eq!(support::reasons(&full), support::reasons(&incremental), "{name}: full/incremental diagnostic parity");
    assert_eq!(full.accepted(), incremental.accepted(), "{name}: verdict parity");
    assert!(token.is_none(), "check_only has no token");
    assert!(session.save_state(0).unwrap() == before, "{name}: a check writes nothing");
    if c["reason"].is_null() {
        assert!(full.accepted(), "{name}: {:?}", support::reasons(&full));
    } else {
        let path = c["path"].as_str().unwrap();
        let found = full.refusals.iter().any(|d| {
            let message = d.message.to_lowercase();
            d.path.contains(path) && c["reason"].as_array().unwrap().iter().all(|choices|
                choices.as_array().unwrap().iter().any(|s| message.contains(&s.as_str().unwrap().to_lowercase())))
        });
        // A failed put's dependent item may be in the report's explicit unchecked list, as for setting changes.
        let unchecked = c["prepare"] == "failed-put" && format!("{:?} {:?}", support::reasons(&full), full.skipped)
            .contains(path) && format!("{:?} {:?}", support::reasons(&full), full.skipped).to_lowercase().contains("unchecked");
        assert!(found || unchecked, "{name}: expected {path} with {}; got {:?}", c["reason"], support::reasons(&full));
        assert!(!support::reasons(&full).iter().any(|r| r.contains("unknown field state")), "{name}: an envelope refusal is not the specified state refusal");
    }
}

#[test]
fn change_set_descriptions_and_readme_explain_state_state_reset_and_local_profiles() {
    let schema = support::read("schemas/change-set.schema.json");
    for key in ["state", "state_reset"] {
        assert_eq!(schema["properties"][key]["type"], "array", "{key}");
        assert!(!schema["required"].as_array().unwrap().contains(&json!(key)), "{key} is optional");
        let description = schema["properties"][key]["description"].as_str().unwrap_or("").to_lowercase();
        assert!(description.contains("state") || description.contains("profile"), "{key} has a useful description");
    }
    let readme = std::fs::read_to_string(support::root().join("README.md")).unwrap();
    for word in ["state_reset", "replaces_revision", "profile"] {
        assert!(readme.contains(word), "README explains {word}");
    }
}

#[test]
fn the_example_corpus_covers_state_writes_resets_and_each_semantic_refusal_with_expect_json_reasons() {
    let examples = |kind: &str| -> Vec<(String, Value)> {
        support::json_in(format!("examples/{kind}")).into_iter().filter(|n| n != "expect.json")
            .filter_map(|n| { let text = std::fs::read_to_string(support::root().join(format!("examples/{kind}/{n}"))).unwrap(); serde_json::from_str(&text).ok().map(|d| (n, d)) })
            .filter(|(_, d): &(String, Value)| d["schema"] == "capsuleer/change-set@1").collect()
    };
    let has = |d: &Value, key: &str| d[key].as_array().is_some_and(|a| !a.is_empty());
    let valid = examples("valid");
    assert!(valid.iter().any(|(_, d)| has(d, "state")), "a valid state write example");
    assert!(valid.iter().any(|(_, d)| has(d, "state_reset")), "a valid state reset example");
    let expected = support::read("examples/expect-capc.json");
    let refused: Vec<String> = examples("invalid").into_iter().filter(|(_, d)| has(d, "state") || has(d, "state_reset"))
        .map(|(n, _)| expected[n.as_str()]["message"].as_str().unwrap_or("").to_lowercase()).collect();
    for reason in [&["unknown capsule", "does not exist"][..], &["undeclared", "unknown state field", "not declared", "does not declare"],
        &["person"], &["expected", "outside", "out of range"], &["duplicate", "occurs more than once"]] {
        assert!(refused.iter().any(|r| reason.iter().any(|w| r.contains(w))), "a refused example and specific expect-capc.json reason for {reason:?}");
    }
}
macro_rules! cases { ($($name:ident => $case:literal),* $(,)?) => {$ (#[test] fn $name() { case($case); })*}; }
cases! {
    state_only => "state-only", distinct_profiles_and_fields => "profiles-and-fields-are-distinct",
    distinct_capsules => "capsules-are-distinct",
    nullable_value => "nullable-value-is-present", integer_boundaries_and_spellings => "integer-boundaries-and-spellings",
    utf8_boundary => "utf8-byte-boundary", descriptor_shaped_data => "descriptor-shaped-ordinary-data",
    newly_put_capsule => "capsule-created-in-same-change", replaced_field => "field-replaced-in-same-change",
    missing_capsule_write => "unknown-capsule-write", missing_field_write => "unknown-field-write",
    run_write => "non-person-run-write", session_write => "non-person-session-write", device_write => "non-person-device-write",
    world_write => "non-person-world-write", deleted_capsule_write => "deleted-capsule-write",
    missing_capsule_reset => "unknown-capsule-reset", missing_field_reset => "unknown-field-reset",
    run_reset => "non-person-run-reset", session_reset => "non-person-session-reset", device_reset => "non-person-device-reset",
    world_reset => "non-person-world-reset", deleted_capsule_reset => "deleted-capsule-reset",
    wrong_boolean => "wrong-boolean", out_of_range => "out-of-range", nested_record_type => "nested-record-type",
    utf8_overflow => "utf8-byte-overflow", duplicate_writes => "duplicate-writes", duplicate_write_reset => "duplicate-write-reset",
    duplicate_resets => "duplicate-resets", failed_put_is_unchecked => "failed-put-is-unchecked",
}

#[test]
fn declared_fixture_and_legacy_change_are_valid() {
    let mut session = session();
    let mut legacy = change(json!([]), json!([]), 0, true);
    legacy.as_object_mut().unwrap().remove("state"); legacy.as_object_mut().unwrap().remove("state_reset");
    assert!(session.check_documents(&[(LABEL, &legacy.to_string())], 0).accepted());
}

#[test]
fn schema_requires_profile_tokens_values_and_positive_revisions() {
    let schemas = support::schema_set();
    let good = change(json!([write("folded", "ann", json!(true), Value::Null)]), json!([reset("folded", "ben", 1)]), 0, true);
    assert!(support::schema_errors(&schemas, "urn:capsuleer:change-set:1", "", &good, LABEL).is_empty());
    for (key, fields) in [("state", vec!["capsule","field","profile","value","replaces_revision"]),
        ("state_reset", vec!["capsule","field","profile","revision"])] {
        for field in fields {
            let mut bad = good.clone(); bad[key][0].as_object_mut().unwrap().remove(field);
            let errors = support::schema_errors(&schemas, "urn:capsuleer:change-set:1", "", &bad, LABEL);
            assert!(errors.iter().any(|s| s.contains(&format!("{key}[0]")) && s.contains(field)), "{errors:?}");
        }
        for profile in [json!(""),json!("Ann"),json!("person.one"),json!("two people"),json!("a".repeat(65)),json!(7),Value::Null] {
            let mut bad = good.clone(); bad[key][0]["profile"] = profile;
            let errors = support::schema_errors(&schemas, "urn:capsuleer:change-set:1", "", &bad, LABEL);
            assert!(errors.iter().any(|s| s.contains(&format!("{key}[0].profile"))), "{errors:?}");
        }
        let field = if key == "state" { "replaces_revision" } else { "revision" };
        for revision in [json!(0),json!(-1),json!(1.5),json!("1")] {
            let mut bad = good.clone(); bad[key][0][field] = revision;
            let errors = support::schema_errors(&schemas, "urn:capsuleer:change-set:1", "", &bad, LABEL);
            assert!(errors.iter().any(|s| s.contains(&format!("{key}[0].{field}"))), "{errors:?}");
        }
        let mut bad = good.clone(); bad[key][0]["other"] = json!(true);
        let errors = support::schema_errors(&schemas, "urn:capsuleer:change-set:1", "", &bad, LABEL);
        assert!(errors.iter().any(|s| s.contains(&format!("{key}[0]")) && s.contains("other")), "unknown entry fields are refused: {errors:?}");
    }
}

#[test]
fn accepted_writes_replacements_and_resets_check_the_stored_revision() {
    let mut session = session();
    commit(&mut session, change(json!([write("folded","ann",json!(true),Value::Null)]), json!([]), 0, false), 0);
    refused(&mut session, change(json!([write("folded","ann",json!(false),Value::Null)]), json!([]), 1, false), 1,
        "state[0]", "replaces revision null, current revision 1");
    commit(&mut session, change(json!([write("folded","ann",json!(false),json!(1))]), json!([]), 1, false), 1);
    refused(&mut session, change(json!([write("folded","ann",json!(true),json!(1))]), json!([]), 2, false), 2,
        "state[0]", "replaces revision 1, current revision 2");
    refused(&mut session, change(json!([]), json!([reset("folded","ann",1)]), 2, false), 2,
        "state_reset[0]", "resets revision 1, current revision 2");
    commit(&mut session, change(json!([]), json!([reset("folded","ann",2)]), 2, false), 2);
    refused(&mut session, change(json!([]), json!([reset("folded","ann",2)]), 3, false), 3,
        "state_reset[0]", "no stored");
    commit(&mut session, change(json!([write("folded","ann",json!(true),Value::Null)]), json!([]), 3, false), 3);
}

#[test]
fn profiles_keep_independent_revision_streams_and_resets() {
    let mut session = session();
    commit(&mut session, change(json!([write("folded","ann",json!(true),Value::Null),
        write("folded","ben",json!(false),Value::Null)]), json!([]), 0, false), 0);
    commit(&mut session, change(json!([write("folded","ann",json!(false),json!(1))]), json!([]), 1, false), 1);
    // Ann is now revision 2, while Ben is still revision 1.
    refused(&mut session, change(json!([]), json!([reset("folded","ben",2)]), 2, false), 2,
        "state_reset[0]", "resets revision 2, current revision 1");
    commit(&mut session, change(json!([]), json!([reset("folded","ann",2)]), 2, false), 2);
    commit(&mut session, change(json!([]), json!([reset("folded","ben",1)]), 3, false), 3);
}

#[test]
fn check_only_writes_and_resets_have_no_token_and_change_nothing() {
    let mut session = session();
    let write = write("folded","ann",json!(true),Value::Null);
    let before = session.save_state(0).unwrap();
    let (report, token) = session.check_change_set(LABEL, &change(json!([write.clone()]),json!([]),0,true).to_string(), 0);
    assert!(report.accepted(), "{:?}", support::reasons(&report)); assert!(token.is_none());
    assert!(session.save_state(0).unwrap() == before);
    commit(&mut session, change(json!([write]), json!([]), 0, false), 0);
    let before = session.save_state(1).unwrap();
    let (report, token) = session.check_change_set(LABEL, &change(json!([]),json!([reset("folded","ann",1)]),1,true).to_string(), 1);
    assert!(report.accepted(), "{:?}", support::reasons(&report)); assert!(token.is_none());
    assert!(session.save_state(1).unwrap() == before);
    commit(&mut session, change(json!([]),json!([reset("folded","ann",1)]),1,false), 1);
}

#[test]
fn a_refused_batch_does_not_partly_write_good_state() {
    let mut session = session();
    refused(&mut session, change(json!([write("folded","ann",json!(true),Value::Null),
        write("count","ann",json!("bad"),Value::Null)]),json!([]),0,false),0,"state[1]","expected a whole number");
    commit(&mut session, change(json!([write("folded","ann",json!(true),Value::Null)]),json!([]),0,false),0);
}

#[test]
fn saved_and_restored_sessions_keep_person_state_revisions() {
    let mut session = session();
    commit(&mut session, change(json!([write("folded","ann",json!(true),Value::Null)]),json!([]),0,false),0);
    let bytes = session.save_state(1).unwrap();
    let mut restored = Session::restore_state(&bytes, &session.state_binding(1)).unwrap();
    refused(&mut restored, change(json!([write("folded","ann",json!(false),Value::Null)]),json!([]),1,false),1,
        "state[0]","replaces revision null, current revision 1");
    commit(&mut restored, change(json!([]),json!([reset("folded","ann",1)]),1,false),1);
}

#[test]
fn nonexistent_state_cannot_be_replaced_or_reset() {
    let mut session = session();
    refused(&mut session, change(json!([write("folded","ann",json!(true),json!(3))]),json!([]),0,false),0,
        "state[0]","replaces revision 3, current revision null");
    refused(&mut session, change(json!([]),json!([reset("folded","ann",1)]),0,false),0,"state_reset[0]","no stored");
}

#[test]
fn capsule_and_field_are_part_of_the_stored_state_address() {
    let mut docs = docs();
    let mut other = fixture()["capsule"].clone(); other["id"] = json!("stateprobe.other");
    docs.push(("stateprobe.other.json".into(), other));
    let mut session = support::session(&docs);
    assert!(session.check_documents(&[],0).accepted());
    let mut other_write = write("folded","ann",json!(false),Value::Null); other_write["capsule"] = json!("stateprobe.other");
    commit(&mut session, change(json!([write("folded","ann",json!(true),Value::Null),
        write("count","ann",json!(5),Value::Null),other_write]),json!([]),0,false),0);
    commit(&mut session, change(json!([write("folded","ann",json!(false),json!(1))]),json!([]),1,false),1);
    let mut other_reset = reset("folded","ann",1); other_reset["capsule"] = json!("stateprobe.other");
    // The first field is revision 2; the other field and the other capsule still have revision 1.
    commit(&mut session, change(json!([]),json!([reset("count","ann",1),other_reset]),2,false),2);
}

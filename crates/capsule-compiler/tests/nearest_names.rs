// trace: BRN-0007 BRN-0025 REQ-0024 ARC-0011 TST-0007 REQ-0007 REQ-0011 REQ-0012 REQ-0014
// trace: IMP-0008 REQ-0025 REQ-0026
// trace: BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0027 BRN-0028 BRN-0030 BRN-0038
// Ticket 1748: the lead's no-cut-off policy keeps hints even for distant names, as ops already do.
mod support;
use serde_json::{json, Value};
use support::*;

fn cases() -> Vec<Value> {
    serde_json::from_str(include_str!("nearest-name-cases.json")).unwrap()
}
fn docs() -> Vec<(String, Value)> {
    let mut docs = corpus();
    docs.push(("nearest-name-catalogue.json".into(), serde_json::from_str(include_str!("nearest-name-catalogue.json")).unwrap()));
    docs
}
fn capsule(docs: &[(String, Value)], id: &str) -> Value {
    docs.iter().flat_map(|(_, doc)| std::iter::once(doc).chain(doc["capsules"].as_array().into_iter().flatten()))
        .find(|c| c["id"] == id).unwrap_or_else(|| panic!("missing witness {id}")).clone()
}
fn trial(c: &Value) -> Value {
    let mut c = c.clone();
    let revision = c["revision"].as_u64().unwrap();
    c["revision"] = json!(revision + 1);
    json!({"schema":"capsuleer/change-set@1","id":"nearestnames.change","made_by":{"kind":"package","id":"nearestnames"},
        "intent":"Check nearest catalogue names without accepting an unknown name.","base_world_revision":0,"check_only":true,
        "put":[{"capsule":c,"replaces_revision":revision}],"delete":[],"text":{}})
}
fn refusal(case: &Value, wrong: &str) -> capsule_compiler::Diagnostic {
    let docs = docs();
    let mut c = capsule(&docs, case["capsule"].as_str().unwrap());
    *c.pointer_mut(case["pointer"].as_str().unwrap()).unwrap() = json!(wrong);
    let report = check(&docs, &[("nearest-name-change.json".into(), trial(&c))]);
    assert!(!report.accepted(), "an unknown name is still refused");
    let path = format!("nearest-name-change.json.put[0].capsule{}", case["path"].as_str().unwrap());
    let diagnostic = report.refusals.iter().find(|d| d.capsule == c["id"].as_str().unwrap() && d.path == path)
        .unwrap_or_else(|| panic!("{}: expected diagnostic at {path}: {:?}", case["name"], reasons(&report)));
    assert_eq!(diagnostic.phase, capsule_compiler::Phase::Resolve);
    assert_eq!(diagnostic.code, "R_UNKNOWN_NAME");
    assert!(diagnostic.message.starts_with(&format!("unknown {} {wrong}", case["kind"].as_str().unwrap())), "{}", diagnostic.message);
    assert!(!diagnostic.fix.is_empty());
    diagnostic.clone()
}

#[test]
fn catalogue_witnesses_are_accepted_before_any_name_is_misspelt() {
    let docs = docs();
    let report = check(&docs, &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn invalid_examples_isolate_one_unknown_name_and_accept_its_correction() {
    let docs = corpus();
    for (kind, pointer, correct) in [
        ("event", "/put/0/capsule/logic/op/event", "lifetimes.input"),
        ("effect", "/put/0/capsule/logic/op/action", "open_capsule"),
        ("type", "/type/id", "panel"),
    ] {
        let path = format!("examples/invalid/nearest-{kind}.json");
        let mut input = read(&path);
        let refused = check(&docs, &[(path.clone(), input.clone())]);
        assert_eq!(refused.refusals.len(), 1, "{kind}: {:?}", reasons(&refused));
        assert_eq!(refused.refusals[0].code, "R_UNKNOWN_NAME");
        assert_eq!(refused.refusals[0].nearest.first().map(String::as_str), Some(correct));
        *input.pointer_mut(pointer).unwrap() = json!(correct);
        let repaired = check(&docs, &[(path, input)]);
        assert!(repaired.accepted(), "{kind}: {:?}", reasons(&repaired));
    }
}

macro_rules! close {
    ($name:ident) => {
        #[test]
        fn $name() {
            let case = cases().into_iter().find(|c| c["name"] == stringify!($name)).unwrap();
            let d = refusal(&case, case["wrong"].as_str().unwrap());
            if let Some(expected) = case["nearest"].as_array() {
                let expected: Vec<_> = expected.iter().map(|v| v.as_str().unwrap()).collect();
                // z is distance one; aa, ab, ac tie at distance two. Reverse declaration order must not win.
                assert_eq!(d.nearest, expected);
            } else {
                assert_eq!(d.nearest.first().map(String::as_str), case["first"].as_str());
                assert!(d.nearest.len() <= 3);
            }
        }
    };
}
close!(transition);
close!(trigger);
close!(emit);
close!(wait);
close!(debounce);
close!(throttle);
close!(effect);
close!(effect_script);
close!(package_type);
close!(core_type);
close!(emit_renderer_event);

macro_rules! distant {
    ($name:ident, $case:literal) => {
        #[test]
        fn $name() {
            let case = cases().into_iter().find(|c| c["name"] == $case).unwrap();
            let d = refusal(&case, "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz");
            let expected = match case["kind"].as_str().unwrap() {
                "event" => ["gesture.resize", "nearestnames.eventz", "alerts.alert"],
                "effect" => ["nearestnames.effectz", "nearestnames.effectaa", "nearestnames.effectab"],
                "type" => ["nearestnames.typez", "acme.heatmap", "app"],
                kind => panic!("unexpected name kind {kind}"),
            };
            assert_eq!(d.nearest, expected, "distant names use the same ranking without a cut-off");
        }
    };
}
distant!(distant_transition_keeps_ranked_hints, "transition");
distant!(distant_trigger_keeps_ranked_hints, "trigger");
distant!(distant_emit_keeps_ranked_hints, "emit");
distant!(distant_wait_keeps_ranked_hints, "wait");
distant!(distant_debounce_keeps_ranked_hints, "debounce");
distant!(distant_throttle_keeps_ranked_hints, "throttle");
distant!(distant_effect_keeps_ranked_hints, "effect");
distant!(distant_type_keeps_ranked_hints, "package_type");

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
    if let Some(flags) = case["flags"].as_object() {
        for (key, value) in flags { c["logic"]["op"][key] = value.clone(); }
    }
    *c.pointer_mut(case["pointer"].as_str().unwrap()).unwrap() = json!(wrong);
    if case["inherited"] == true {
        c["type"]["id"] = json!("nearestnames.typez");
        c.as_object_mut().unwrap().remove("logic");
    }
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
close!(emit_approval_event);
close!(effect_approval);
close!(secret_effect);
close!(emit_approval_allowed);
close!(effect_money_requires_flag);
close!(effect_money_allowed);
close!(emit_inherited);

#[test]
fn data_shaped_like_an_emit_is_still_data() {
    let mut docs = docs();
    for (_, doc) in &mut docs {
        for c in doc.get_mut("capsules").and_then(Value::as_array_mut).into_iter().flatten() {
            if c["id"] == "lifetimes.panel" {
                c["state_fields"]["cache"]["value_type"] = json!({"kind":"object","fields":{
                    "name":{"kind":"text","max_bytes":64,"format":"plain"},"event":{"kind":"text","max_bytes":64,"format":"plain"}},"required":["name","event"]});
                c["state_fields"]["cache"]["default"] = json!({"name":"emit","event":"gesture.pres"});
            }
        }
    }
    let report = check(&docs, &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn emit_suggestions_are_logic_raisable_without_raising_approval() {
    let case = cases().into_iter().find(|c| c["name"] == "emit").unwrap();
    let docs = docs();
    for wrong in ["gesture.pres", "state.change", "observability.change"] {
        let d = refusal(&case, wrong);
        assert!(!d.nearest.is_empty());
        for name in d.nearest {
            let event = docs.iter().flat_map(|(_, doc)| doc["events"].as_array().into_iter().flatten())
                .find(|e| e["id"] == name).unwrap();
            assert!(event["raised_by"].as_array().unwrap().iter().any(|r| r == "logic"), "emit suggested {name}");
            assert_ne!(event["needs_approval"], true, "emit cannot lower {name}'s approval requirement");
        }
    }
}

macro_rules! distant {
    ($name:ident, $case:literal) => {
        #[test]
        fn $name() {
            let case = cases().into_iter().find(|c| c["name"] == $case).unwrap();
            let d = refusal(&case, "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz");
            let expected = match case["kind"].as_str().unwrap() {
                "event" if $case.starts_with("emit") => ["nearestnames.eventz", "alerts.alert", "lifetimes.finished"],
                // Core 38's agent.continued (REQ-0014) comes before alerts.alert at the same distance, by lexical order.
                "event" => ["gesture.resize", "nearestnames.eventz", "agent.continued"],
                "effect" if $case == "secret_effect" => ["relayuse.post_a", "relayuse.post_b", "vault.post_status"],
                // Core 22's list_folder joined the effect names; core 29's change effects (BRN-0152) did too, and
                // core 32's add_input, and core 37's add_call (REQ-0013); add_call and add_input come first of every
                // name at the same distance, by lexical order.
                "effect" => ["nearestnames.effectz", "add_call", "add_input"],
                "type" => ["nearestnames.typez", "acme.heatmap", "app"],
                kind => panic!("unexpected name kind {kind}"),
            };
            assert_eq!(d.nearest, expected, "distant names use the same ranking without a cut-off");
            // An emit never suggests an event logic can't raise, nor one needing approval it doesn't ask for.
            if $case.starts_with("emit") {
                let docs = docs();
                for name in &d.nearest {
                    let event = docs.iter().flat_map(|(_, doc)| doc["events"].as_array().into_iter().flatten()).find(|e| e["id"] == *name).unwrap();
                    assert!(event["raised_by"].as_array().unwrap().iter().any(|r| r == "logic"), "emit suggested {name}");
                    assert!(event["needs_approval"] != true || case["flags"]["needs_approval"] == true, "emit cannot lower {name}'s approval requirement");
                }
            }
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
// Ticket 2685: the rest of the distant probes nearest_names.mjs ran on both checkers.
distant!(distant_effect_script_keeps_ranked_hints, "effect_script");
distant!(distant_core_type_keeps_ranked_hints, "core_type");
distant!(distant_emit_renderer_event_keeps_ranked_hints, "emit_renderer_event");
distant!(distant_emit_approval_event_keeps_ranked_hints, "emit_approval_event");
distant!(distant_effect_approval_keeps_ranked_hints, "effect_approval");
distant!(distant_secret_effect_keeps_ranked_hints, "secret_effect");
distant!(distant_emit_approval_allowed_keeps_ranked_hints, "emit_approval_allowed");
distant!(distant_effect_money_requires_flag_keeps_ranked_hints, "effect_money_requires_flag");
distant!(distant_effect_money_allowed_keeps_ranked_hints, "effect_money_allowed");

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0031 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0012 ARC-0013 ARC-0015 IMP-0011 IMP-0016 TST-0015 TST-0025
//! Ticket 1546 acceptance tests: a capsule names the state machine that opens its bar (behaviour.show_machine) or pops
//! it out (behaviour.pop_out_machine), as it names its menu and keymap. On main neither setting exists, so every test
//! fails: the catalogue and core lack them, and capc refuses each value as an unknown setting rather than for the
//! contract reason.
//!
//! The reasons are pinned once, in examples/expect-capc.json (ticket 2717: before that in validate.mjs's
//! examples/invalid/expect.json, retired with that checker): `<setting> names <capsule>, which does not exist`,
//! `<setting> names <capsule>, a <type>, not a state_machine`, and `<setting> names <capsule>, whose states <sorted
//! names> are not exactly <contract>`.
mod support;
use serde_json::{json, Value};
use support::*;

const SHOW: &str = "behaviour.show_machine";
const POP: &str = "behaviour.pop_out_machine";
const DRAG: &str = "behaviour.drag_machine";
const LAYOUT: &str = "behaviour.layout_machine";
// Each setting, its catalogue default and the states its contract names, in sorted order.
const CONTRACTS: [(&str, &str, [&str; 2]); 4] = [
    (SHOW, "machines.bar_show", ["hidden", "visible"]),
    (POP, "machines.pop_out", ["docked", "floating"]),
    (DRAG, "machines.drag", ["dragging", "resting"]),
    (LAYOUT, "machines.layout_switch", ["choosing", "settled"]),
];
// The refused examples and the setting each one sets on its capsule.
const REFUSED: [(&str, &str, &str); 6] = [
    ("show-machine-missing.json", "smx.lost", SHOW),
    ("show-machine-not-machine.json", "smx.menu", SHOW),
    ("show-machine-wrong-states.json", "smx.popout", SHOW),
    ("pop-out-machine-missing.json", "pmx.lost", POP),
    ("pop-out-machine-not-machine.json", "pmx.keymap", POP),
    ("pop-out-machine-wrong-states.json", "pmx.bar", POP),
];

fn list(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}
/// The capsules a document holds: itself, or a package's or core's capsules.
fn capsules_of(doc: &Value) -> Vec<Value> {
    if doc["schema"] == "capsuleer/capsule@1" { vec![doc.clone()] } else { list(&doc["capsules"]) }
}
fn capsule_in(doc: &Value, id: &str) -> Option<Value> {
    capsules_of(doc).into_iter().find(|c| c["id"] == id)
}
/// What a machine does, apart from the ids of its own children: its state names in order, its initial state, and
/// each transition's states, event, priority and whether it has a guard.
fn behaviour(c: &Value) -> Value {
    let m = &c["machine"];
    let mut transitions: Vec<Value> = list(&m["transitions"]).iter().map(|t| json!({"from": t["from"], "to": t["to"],
        "event": t["event"], "priority": t["priority"], "guarded": t["guard"].is_object()})).collect();
    transitions.sort_by_key(|t| t.to_string());
    json!({"states": list(&m["states"]).iter().map(|s| s["name"].clone()).collect::<Vec<_>>(), "initial": m["initial"],
        "transitions": transitions})
}
/// A copy of a refused example's capsule with another id and its one machine setting pointed elsewhere.
fn probe(file: &str, id: &str, setting: &str, machine: &str) -> (String, Value) {
    let mut c = read(format!("examples/invalid/{file}"));
    c["id"] = json!(id);
    let mut values = serde_json::Map::new();
    values.insert(setting.to_string(), json!(machine));
    c["values"] = Value::Object(values);
    (format!("examples/probe/{id}.json"), c)
}

#[test]
fn the_catalogue_declares_both_settings_and_states_their_machine_contracts() {
    let settings = list(&read("catalogue/settings.json")["settings"]);
    let text = read("catalogue/text.en-GB.json");
    for (id, default, states) in CONTRACTS {
        let entry = settings.iter().find(|s| s["id"] == id).unwrap_or_else(|| panic!("catalogue/settings.json has no {id}"));
        assert_eq!(entry["group"], "behaviour", "{id}");
        assert_eq!(entry["value_type"], json!({"kind": "ref", "to": "capsule"}), "{id}");
        assert_eq!(entry["default"], default, "{id}");
        assert_eq!(entry["scopes"], json!(["shared", "personal"]), "{id}");
        for field in ["label_key", "help_key"] {
            let key = entry[field].as_str().unwrap_or_else(|| panic!("{id} has no {field}"));
            let words = text["entries"][key].as_str().unwrap_or_else(|| panic!("{id}'s {field} {key} isn't in the catalogue text"));
            assert!(!words.trim().is_empty(), "{id}: {key}");
        }
        // The contract: the exact state names the engine reads, said where a person reads the setting.
        let help = text["entries"][entry["help_key"].as_str().unwrap()].as_str().unwrap();
        for state in states { assert!(help.contains(state), "{id}'s help text names state {state}: {help}"); }
    }
}

#[test]
fn core_ships_each_default_machine_and_the_first_two_behave_as_the_example_machines() {
    let core = read("catalogue/core.json");
    let examples = read("examples/valid/state-machines.json");
    // Show and pop-out each have an example machine to match; drag and layout (goal 12) have none.
    let matches = [Some("casmachines.bar"), Some("casmachines.popout"), None, None];
    for ((_, default, states), example) in CONTRACTS.iter().zip(matches) {
        let machine = capsule_in(&core, default).unwrap_or_else(|| panic!("catalogue/core.json has no {default}"));
        assert_eq!(machine["type"]["id"], "state_machine", "{default}");
        assert_eq!(machine["owner"], json!({"kind": "system", "id": "capsuleer"}), "{default}");
        if let Some(example) = example {
            let example = capsule_in(&examples, example).unwrap();
            assert_eq!(behaviour(&machine), behaviour(&example), "{default} behaves as {}", example["id"]);
        }
        let mut names: Vec<String> = list(&machine["machine"]["states"]).iter().map(|s| s["name"].as_str().unwrap().to_string()).collect();
        names.sort();
        assert_eq!(names, states.to_vec(), "{default} meets its own setting's contract");
    }
}

#[test]
fn capc_refuses_each_bad_machine_setting_with_its_pinned_reason() {
    let docs = corpus();
    assert!(check(&docs, &[]).accepted(), "the valid corpus is accepted");
    let expect = read("examples/expect-capc.json");
    for (file, capsule, setting) in REFUSED {
        let path = format!("examples/invalid/{file}");
        let report = check(&docs, &[(path.clone(), read(&path))]);
        let want = expect[file]["message"].as_str().unwrap_or_else(|| panic!("expect-capc.json has no reason for {file}"));
        // The reason names the setting and the capsule it names; the diagnostic names the capsule that uses it.
        assert!(want.starts_with(setting), "{file}: {want}");
        let hits: Vec<_> = report.refusals.iter().filter(|d| d.message.contains(want)).collect();
        assert_eq!(hits.len(), 1, "{file}: one refusal containing {want:?}, got {:?}", reasons(&report));
        assert_eq!(hits[0].capsule, capsule, "{file}");
        assert!(hits[0].path.contains(&format!("values.{setting}")), "{file}: {}", hits[0].path);
    }
}

#[test]
fn capc_accepts_machines_that_meet_the_contracts_and_capsules_left_on_the_defaults() {
    let docs = corpus();
    // The examples' machines have exactly the contracts' states, so either can drive a capsule.
    let report = check(&docs, &[probe("show-machine-missing.json", "smx.ok", SHOW, "casmachines.bar"),
        probe("pop-out-machine-missing.json", "pmx.ok", POP, "casmachines.popout")]);
    assert!(report.accepted(), "{:?}", reasons(&report));
    // A capsule that sets neither takes machines.bar_show and machines.pop_out from core.
    let plain = probe("show-machine-missing.json", "smx.plain", SHOW, "casmachines.bar");
    let mut unset = plain.1.clone();
    unset["values"] = json!({});
    let report = check(&docs, &[(plain.0, unset)]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn a_machine_with_the_contract_states_and_one_more_is_refused() {
    // "Exactly": casmachines.bar with a reachable third state no longer meets the show contract.
    let mut docs = corpus();
    let bar = capsule_mut(&mut docs, "casmachines.bar");
    bar["machine"]["states"].as_array_mut().unwrap().push(json!({"name": "peeking", "entry": [], "exit": []}));
    bar["machine"]["transitions"].as_array_mut().unwrap().extend([
        json!({"from": "hidden", "to": "peeking", "event": "gesture.long_press", "priority": 10}),
        json!({"from": "peeking", "to": "hidden", "event": "gesture.press", "priority": 10,
            "guard": {"capsule": "casmachines.bar.allowed", "port": "out"}})]);
    assert!(check(&docs, &[]).accepted(), "the edited machine is itself valid: {:?}", reasons(&check(&docs, &[])));
    let report = check(&docs, &[probe("show-machine-missing.json", "smx.extra", SHOW, "casmachines.bar")]);
    let want = "behaviour.show_machine names casmachines.bar, whose states hidden, peeking, visible are not exactly hidden, visible";
    assert!(report.refusals.iter().any(|d| d.message.contains(want) && d.capsule == "smx.extra"), "{:?}", reasons(&report));
}

#[test]
fn capc_checks_the_drag_and_layout_settings_as_it_checks_show_and_pop_out() {
    // Goal 12 (decision drag_and_layout_machines): the same three refusals, with each setting's own contract, and
    // core's default machines meet them.
    let docs = corpus();
    for (setting, default, states) in &CONTRACTS[2..] {
        let id = |end: &str| format!("dlx.{}.{end}", setting.trim_start_matches("behaviour."));
        let other = if *setting == DRAG { "machines.layout_switch" } else { "machines.drag" };
        let other_states = if *setting == DRAG { "choosing, settled" } else { "dragging, resting" };
        for (end, machine, want) in [
            ("lost", "machines.nowhere".to_string(), format!("{setting} names machines.nowhere, which does not exist")),
            ("menu", "menus.default".to_string(), format!("{setting} names menus.default, a menu, not a state_machine")),
            ("wrong", other.to_string(), format!("{setting} names {other}, whose states {other_states} are not exactly {}", states.join(", "))),
        ] {
            let report = check(&docs, &[probe("show-machine-missing.json", &id(end), setting, &machine)]);
            assert!(report.refusals.iter().any(|d| d.message.contains(&want) && d.capsule == id(end)
                && d.path.contains(&format!("values.{setting}"))), "{want}: {:?}", reasons(&report));
        }
        let report = check(&docs, &[probe("show-machine-missing.json", &id("ok"), setting, default)]);
        assert!(report.accepted(), "{default} meets {setting}: {:?}", reasons(&report));
    }
}

#[test]
fn the_valid_corpus_has_a_capsule_driven_by_its_own_show_machine() {
    let found = json_in("examples/valid").into_iter().any(|name| {
        let doc = read(format!("examples/valid/{name}"));
        capsules_of(&doc).iter().any(|c| c["values"][SHOW].as_str().and_then(|m| capsule_in(&doc, m))
            .is_some_and(|m| m["type"]["id"] == "state_machine" && !m["id"].as_str().unwrap().starts_with("casmachines.")))
    });
    assert!(found, "an examples/valid document has a capsule whose {SHOW} names a state_machine of its own");
}

#[test]
fn both_app_images_carry_the_default_machines() {
    for image in ["cas-image.json", "demo-image.json"] {
        let image = read(format!("../app/{image}"));
        for (_, default, _) in CONTRACTS {
            assert!(image["machines"].get(default).is_some(), "app image machines has {default}");
        }
    }
}

#[test]
fn the_readme_documents_each_setting_and_lists_the_refused_examples() {
    let readme = std::fs::read_to_string(root().join("README.md")).unwrap();
    for (id, default, states) in CONTRACTS {
        for word in [id, default, states[0], states[1]] { assert!(readme.contains(word), "README.md names {word}"); }
    }
    assert!(readme.contains("one instance"), "README.md says the engine runs one instance of the named machine per capsule");
    for (file, _, _) in REFUSED { assert!(readme.contains(file), "README.md's example table lists {file}"); }
}

#[test]
fn stored_machine_values_are_checked_and_inherited_machine_ops_work() {
    let mut docs = corpus();
    for machine in ["casmachines.bar", "casmachines.popout"] {
        capsule_mut(&mut docs, machine).as_object_mut().unwrap().remove("logic");
    }
    let report = check(&docs, &[probe("show-machine-missing.json", "smx.inherited", SHOW, "casmachines.bar")]);
    assert!(report.accepted(), "inherited machine op: {:?}", reasons(&report));
    for (setting, value, scope, expected) in [
        (SHOW, "machines.nowhere", "shared", "which does not exist"),
        (SHOW, "menus.default", "personal", "not a state_machine"),
        (POP, "casmachines.bar", "shared", "not exactly docked, floating"),
        (DRAG, "machines.nowhere", "shared", "which does not exist"),
        (LAYOUT, "casmachines.bar", "personal", "not exactly choosing, settled"),
    ] {
        let mut record = json!({"schema":"capsuleer/setting-value@1", "capsule":"customshow.bar", "setting":setting,
            "scope":scope, "value":value, "revision":1, "changed_ms":1793059200000_i64, "changed_by":"builder"});
        if scope == "personal" { record["person"] = json!("builder"); }
        let report = check(&docs, &[("stored-machine.json".into(), record)]);
        assert!(report.refusals.iter().any(|d| d.message.contains(expected) && d.message.contains(setting)), "{:?}", reasons(&report));
    }
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0015 IMP-0022 REQ-0025 REQ-0026 REQ-0027 REQ-0029 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 TST-0013
//! Ticket 2229 spec, with status-ports.test.mjs's cases since ticket 2685: the valid and refused status examples.
//! T_STATUS_PORT covers all four status-interface errors; capc must also locate the owner and supply a fix.
mod support;
use capsule_compiler::Report;
use serde_json::{json, Value};
use support::*;

fn docs() -> Vec<(String, Value)> { world(&["status-line"]) }
fn prepared(kind: &str, inherited: bool) -> (Vec<(String, Value)>, Value) {
    let mut docs = docs();
    let mut c = read(format!("examples/invalid/status-port-{kind}.json"));
    if inherited {
        let mut ty = docs.iter().flat_map(|(_, d)| d["types"].as_array().into_iter().flatten())
            .find(|t| t["id"] == c["type"]["id"]).unwrap().clone();
        ty["id"] = json!(format!("statusline.inherited_{}", kind.replace('-', "_")));
        ty["ports"] = c["ports"].take();
        c.as_object_mut().unwrap().remove("ports");
        c["type"]["id"] = ty["id"].clone();
        docs.push(("status-type.json".into(), ty));
    }
    (docs, c)
}
fn refusal(report: &Report, id: &str, kind: &str) {
    assert!(!report.accepted(), "{id} must be refused");
    let found = report.refusals.iter().find(|d| d.code == "T_STATUS_PORT" && d.capsule == id)
        .unwrap_or_else(|| panic!("expected T_STATUS_PORT for {id}, got {:?}", reasons(report)));
    assert!(found.path.contains("ports") || found.path.contains("type"), "a specific interface field path: {}", found.path);
    assert!(!found.fix.trim().is_empty(), "a refusal needs a fix");
    let message = found.message.to_lowercase();
    let words: &[&str] = match kind {
        "input" => &["output", "out port"], "type" => &["text"],
        "duplicate" => &["one", "twice", "repeat", "duplicate"], "no-part" => &["status_line"], _ => unreachable!(),
    };
    assert!(words.iter().any(|word| message.contains(word)), "{kind}: {}", found.message);
}
fn direct(kind: &str, inherited: bool) {
    let (docs, c) = prepared(kind, inherited);
    let label = format!("status-port-{kind}.json");
    let report = check(&docs, &[(label.clone(), c.clone())]);
    refusal(&report, c["id"].as_str().unwrap(), kind);
    if !inherited { assert!(report.refusals.iter().any(|d| d.code == "T_STATUS_PORT" && d.path.starts_with(&label))); }
}
fn put(kind: &str, replacing: bool) {
    let (mut docs, mut c) = prepared(kind, false);
    if replacing {
        let mut baseline = c.clone();
        match kind {
            "input" => baseline["ports"][0]["direction"] = json!("out"),
            "type" => baseline["ports"][0]["value_type"] = json!({"kind":"text","max_bytes":128,"format":"plain"}),
            "duplicate" => { baseline["ports"].as_array_mut().unwrap().pop(); },
            "no-part" => { baseline.as_object_mut().unwrap().remove("ports"); },
            _ => unreachable!(),
        }
        docs.push(("status-before.json".into(), baseline));
        c["revision"] = json!(2);
    }
    let mut session = session(&docs);
    let baseline = session.check_documents(&[], 0);
    assert!(baseline.accepted(), "{:?}", reasons(&baseline));
    let before = session.save_state(0).unwrap();
    let change = json!({"schema":"capsuleer/change-set@1","id":"statusline.change","made_by":{"kind":"system","id":"capsuleer"},
        "intent":"Check the reserved status interface in a proposed edit.","base_world_revision":0,"check_only":false,
        "put":[{"capsule":c,"replaces_revision":if replacing { json!(1) } else { Value::Null }}],"delete":[],"text":{}}).to_string();
    let full = session.check_full_documents(&[("status-change.json", &change)], 0);
    let (incremental, token) = session.check_change_set("status-change.json", &change, 0);
    refusal(&full, c["id"].as_str().unwrap(), kind);
    refusal(&incremental, c["id"].as_str().unwrap(), kind);
    assert_eq!(reasons(&full), reasons(&incremental), "full/incremental diagnostic parity");
    assert!(token.is_none(), "a refused put has no advance token");
    assert_eq!(session.save_state(0).unwrap(), before, "a refused put writes nothing");
}
macro_rules! cases { ($($name:ident => ($kind:literal, $inherited:literal)),* $(,)?) => {$(
    #[test] fn $name() { direct($kind, $inherited); }
)*}; }
cases! {
    status_input => ("input", false), status_non_text => ("type", false),
    status_duplicate => ("duplicate", false), status_without_part => ("no-part", false),
    inherited_status_input => ("input", true), inherited_status_non_text => ("type", true),
    inherited_status_duplicate => ("duplicate", true), inherited_status_without_part => ("no-part", true),
}
#[test] fn put_status_input() { put("input", false); }
#[test] fn put_status_non_text() { put("type", false); }
#[test] fn put_status_duplicate() { put("duplicate", false); }
#[test] fn put_status_without_part() { put("no-part", false); }
#[test] fn replace_status_input() { put("input", true); }
#[test] fn replace_status_non_text() { put("type", true); }
#[test] fn replace_status_duplicate() { put("duplicate", true); }
#[test] fn replace_status_without_part() { put("no-part", true); }

#[test]
fn status_split_across_type_and_capsule_is_still_duplicate() {
    let (mut docs, mut c) = prepared("duplicate", true);
    c["ports"] = json!([docs.last_mut().unwrap().1["ports"].as_array_mut().unwrap().pop().unwrap()]);
    let report = check(&docs, &[("status.json".into(), c.clone())]);
    refusal(&report, c["id"].as_str().unwrap(), "duplicate");
}

#[test]
fn status_requires_a_declared_part_even_on_a_frame_with_display_switched_off() {
    let (mut docs, mut c) = prepared("input", false);
    c["ports"][0]["direction"] = json!("out");
    let mut ty = docs.iter().flat_map(|(_, d)| d["types"].as_array().into_iter().flatten())
        .find(|t| t["id"] == "panel").unwrap().clone();
    ty["id"] = json!("statusline.no_part_frame");
    ty["parts"].as_array_mut().unwrap().retain(|p| p["name"] != "status_line");
    c["type"]["id"] = ty["id"].clone();
    c["values"] = json!({"appearance.show_status_line":false});
    docs.push(("status-type.json".into(), ty));
    let report = check(&docs, &[("status.json".into(), c.clone())]);
    refusal(&report, c["id"].as_str().unwrap(), "no-part");
}

#[test]
fn wired_panel_without_logic_override_and_optional_status_are_valid() {
    let docs = docs();
    let report = check(&docs, &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
    let package = &docs.last().unwrap().1;
    assert_eq!(package["capsules"][0]["ports"][0]["name"], "status");
    assert_eq!(package["types"][0]["renderer"], "frame");
    assert_eq!(package["capsules"][1]["type"]["id"], "rule");
    assert_eq!(package["capsules"][1]["logic"]["op"]["value_type"]["kind"], "text");
    assert_eq!(package["capsules"][0]["wires"], json!([{
        "from":{"capsule":package["capsules"][1]["id"],"port":"out"},
        "to":{"capsule":package["capsules"][0]["id"],"port":"status"}
    }]));
    assert!(package["capsules"][0].get("logic").is_none(), "the panel inherits its program op");
    assert!(package["capsules"][2].get("ports").is_none(), "status is optional");
    assert_eq!(package["capsules"][0]["ports"][0]["direction"], "out");
    assert_eq!(package["capsules"][0]["ports"][0]["value_type"]["kind"], "text");
}

/// Whether text has each word: `(word, case-insensitive)`, or any of `|`-separated alternatives.
fn has_words(text: &str, words: &[(&str, bool)]) {
    for (word, folded) in words {
        let (text, word) = if *folded { (text.to_lowercase(), word.to_lowercase()) } else { (text.to_string(), word.to_string()) };
        assert!(word.split('|').any(|w| text.contains(w)), "{word:?} in {text:?}");
    }
}

#[test]
fn the_ports_description_publishes_the_status_output_contract() {
    let description = support::read("schemas/capsule.schema.json")["properties"]["ports"]["description"].as_str().unwrap().to_string();
    has_words(&description, &[("status", false), ("output", true), ("text", true), ("at most one|once|single", true), ("status_line", false)]);
}

#[test]
fn the_status_line_section_explains_when_the_declared_text_is_shown() {
    // The section under a "## Status line" heading (any depth from two), to the next heading of depth one or two.
    let readme = std::fs::read_to_string(support::root().join("README.md")).unwrap();
    let mut lines = readme.lines().skip_while(|l| !(l.starts_with("##") && l.trim_start_matches('#').trim() == "Status line")).skip(1);
    let section: Vec<&str> = lines.by_ref().take_while(|l| !(l.starts_with("# ") || l.starts_with("## "))).collect();
    let section = section.join("\n");
    has_words(&section, &[("status", false), ("output", true), ("text", true), ("appearance.show_status_line", false), ("empty", true), ("status_line", false)]);
}

#[test]
fn shipped_examples_and_the_expectation_manifest_cover_each_refusal_without_adding_cas_status_ports() {
    let expected = support::read("examples/invalid/expect.json");
    for kind in ["input", "type", "duplicate", "no-part"] {
        assert!(expected[format!("status-port-{kind}.json")].as_str().unwrap_or("").contains("T_STATUS_PORT"), "{kind}");
    }
    let frame = support::root().join("../packages/cas/frame");
    for entry in std::fs::read_dir(&frame).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|e| e != "json") { continue }
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let capsules = if doc["schema"] == "capsuleer/capsule@1" { vec![doc.clone()] } else { doc["capsules"].as_array().cloned().unwrap_or_default() };
        for c in capsules {
            assert!(!c["ports"].as_array().is_some_and(|p| p.iter().any(|p| p["name"] == "status")), "{}: CAS is outside this ticket", c["id"]);
        }
    }
}

#[test]
fn status_is_unique_per_capsule_not_globally_and_may_have_no_value_yet() {
    let mut docs = docs();
    docs.last_mut().unwrap().1["capsules"][2]["ports"] = json!([
        {"name":"status","direction":"out","value_type":{"kind":"text","max_bytes":128,"format":"plain"}}
    ]);
    let report = check(&docs, &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn inherited_empty_hidden_status_and_similarly_named_ports_remain_valid() {
    let mut docs = docs();
    let package = &mut docs.last_mut().unwrap().1;
    package["types"][0]["ports"] = package["capsules"][0]["ports"].take();
    package["capsules"][0].as_object_mut().unwrap().remove("ports");
    package["capsules"][0]["values"] = json!({"appearance.show_status_line":false});
    package["capsules"][1]["logic"]["op"]["value"] = json!("");
    package["capsules"][2]["ports"] = json!([{"name":"status_detail","direction":"in","value_type":{"kind":"bool"}}]);
    let report = check(&docs, &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn text_containers_are_not_text_status_outputs() {
    for vt in [json!({"kind":"list","item":{"kind":"text","max_bytes":128,"format":"plain"},"max_items":2}),
        json!({"kind":"object","fields":{"status":{"kind":"text","max_bytes":128,"format":"plain"}},"required":["status"]})] {
        let (docs, mut c) = prepared("type", false);
        c["ports"][0]["value_type"] = vt;
        let report = check(&docs, &[("status.json".into(), c.clone())]);
        refusal(&report, c["id"].as_str().unwrap(), "type");
        c["ports"][0]["name"] = json!("result");
        let report = check(&docs, &[("status.json".into(), c)]);
        assert!(report.accepted(), "ordinary status-like data is legal: {:?}", reasons(&report));
    }
}

fn signature_status(kind: &str, explicit: bool) {
    let mut docs = docs();
    let mut c = docs.last().unwrap().1["capsules"][1].clone();
    c["id"] = json!("statusline.operation");
    c.as_object_mut().unwrap().remove("home");
    c["type"]["id"] = json!(if kind == "use" { "use" } else { "rule" });
    c["logic"]["op"] = if kind == "use" {
        json!({"name":"use","component":"statusline.panel.main","revision":1})
    } else {
        json!({"name":"record_make","value_type":{"kind":"object","fields":{"status":{"kind":"bool"}},"required":[]}})
    };
    if explicit {
        c["ports"] = if kind == "use" {
            json!([{"name":"status","direction":"out","value_type":{"kind":"text","max_bytes":128,"format":"plain"}}])
        } else { json!([{"name":"status","direction":"in","value_type":{"kind":"bool"}}]) };
    }
    let report = check(&docs, &[("operation.json".into(), c.clone())]);
    assert!(report.accepted(), "an op port has no status-line meaning: {:?}", reasons(&report));
    if explicit {
        let mut ty = docs.iter().flat_map(|(_, d)| d["types"].as_array().into_iter().flatten())
            .find(|t| t["id"] == c["type"]["id"]).unwrap().clone();
        ty["id"] = json!(format!("statusline.{kind}_type"));
        ty["logic"] = json!({"op":kind});
        ty["ports"] = c["ports"].take();
        c["type"]["id"] = ty["id"].clone();
        c.as_object_mut().unwrap().remove("ports");
        docs.push(("operation-type.json".into(), ty));
        let report = check(&docs, &[("operation.json".into(), c)]);
        assert!(report.accepted(), "inherited ports: {:?}", reasons(&report));
    }
}
#[test] fn record_status_implicit() { signature_status("record_make", false); }
#[test] fn record_status_explicit() { signature_status("record_make", true); }
#[test] fn use_status_implicit() { signature_status("use", false); }
#[test] fn use_status_explicit() { signature_status("use", true); }

#[test]
fn fixed_signature_status_with_inherited_op() {
    let mut docs = docs();
    let core = docs.iter_mut().find(|(_, d)| d["ops"].is_array()).unwrap();
    let ty = core.1["types"].as_array().unwrap().iter().find(|t| t["id"] == "rule").unwrap().clone();
    let op = core.1["ops"].as_array_mut().unwrap().iter_mut().find(|o| o["name"] == "not").unwrap();
    op["ports"].as_array_mut().unwrap().iter_mut().find(|p| p["direction"] == "in").unwrap()["name"] = json!("status");
    let mut ty = ty;
    ty["id"] = json!("statusline.not_type");
    ty["logic"] = json!({"op":"not"});
    ty["ports"] = json!([{"name":"status","direction":"in","value_type":{"kind":"bool"}}]);
    let mut c = read("examples/invalid/status-port-input.json");
    c["type"]["id"] = ty["id"].clone();
    c.as_object_mut().unwrap().remove("ports");
    c["bindings"] = json!([{"port":"status","source":{"kind":"context","ref":"example.status"}}]);
    docs.push(("not-type.json".into(), ty));
    let report = check(&docs, &[("not.json".into(), c)]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn program_and_script_own_status_interfaces_still_refuse_all_four_cases() {
    for op in ["program", "script"] {
        for kind in ["input", "type", "duplicate", "no-part"] {
            let (docs, mut c) = prepared(kind, false);
            c["logic"] = json!({"op":{"name":op,"max_effects":0}});
            refusal(&check(&docs, &[("interface.json".into(), c.clone())]), c["id"].as_str().unwrap(), kind);
        }
    }
}

#[test]
fn return_step_status_explicit_and_implicit_are_op_inputs() {
    for explicit in [false, true] {
        let mut docs = world(&["text.en-GB", "logic-script"]);
        let text = json!({"kind":"text","max_bytes":128,"format":"plain"});
        for c in docs.last_mut().unwrap().1["capsules"].as_array_mut().unwrap() {
            match c["id"].as_str().unwrap() {
                "alerts.log" => {
                    c["ports"] = json!([{"name":"status","direction":"out","value_type":text}]);
                    c["wires"][0]["to"]["port"] = json!("status");
                },
                "alerts.log.yes" => {
                    c["logic"]["op"]["value_type"] = text.clone();
                    c["logic"]["op"]["value"] = json!("Ready");
                    c["ports"][0]["value_type"] = text.clone();
                },
                "alerts.log.end" => {
                    if explicit { c["ports"] = json!([{"name":"status","direction":"in","value_type":text}]); }
                    else { c.as_object_mut().unwrap().remove("ports"); }
                },
                _ => {},
            }
        }
        let report = check(&docs, &[]);
        assert!(report.accepted(), "{:?}", reasons(&report));
    }
}

#[test]
fn event_and_action_status_explicit_and_implicit_are_op_ports() {
    for event in [false, true] {
        for explicit in [false, true] {
            let mut docs = world(&["text.en-GB", "logic-script"]);
            if event { docs.last_mut().unwrap().1["events"][0]["payload"][0]["name"] = json!("status"); }
            else {
                let core = docs.iter_mut().find(|(_, d)| d["effects"].is_array()).unwrap();
                core.1["effects"].as_array_mut().unwrap().iter_mut().find(|e| e["id"] == "notify").unwrap()["ports"][0]["name"] = json!("status");
            }
            let id = if event { "alerts.on_alert.start" } else { "alerts.on_alert.tell" };
            for c in docs.last_mut().unwrap().1["capsules"].as_array_mut().unwrap() {
                if c["id"] == id {
                    if explicit { c["ports"][0]["name"] = json!("status"); }
                    else { c.as_object_mut().unwrap().remove("ports"); }
                }
                if let Some(wires) = c.get_mut("wires").and_then(Value::as_array_mut) {
                    for wire in wires {
                        if event && wire["from"]["capsule"] == id && wire["from"]["port"] == "who" { wire["from"]["port"] = json!("status"); }
                        if !event && wire["to"]["capsule"] == id && wire["to"]["port"] == "to" { wire["to"]["port"] = json!("status"); }
                    }
                }
            }
            let report = check(&docs, &[]);
            assert!(report.accepted(), "{:?}", reasons(&report));
        }
    }
}

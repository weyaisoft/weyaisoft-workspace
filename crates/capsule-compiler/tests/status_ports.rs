// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0015 IMP-0022 REQ-0025 REQ-0026 REQ-0027 REQ-0029 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 TST-0013
//! Ticket 2229 spec: the same valid/refused examples run in status-ports.test.mjs and the differential corpus.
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

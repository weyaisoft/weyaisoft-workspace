// trace: REQ-0010 ARC-0007
//! The join rule (the ARC-0007 point 4 ruling, REQ-0010): a wire or binding joins two ports when every value its source
//! can carry fits its target. The types have the same shape, and each bound of the source lies inside the target's: a
//! narrower text, list or int goes into a wider port, never the other way. A named limit compares by its world value. A
//! control's value reads its variable and writes it back, so both ways must hold there.
mod support;
use capsule_compiler::Report;
use serde_json::{json, Value};
use support::*;

fn refused_with<'a>(report: &'a Report, code: &str, capsule: &str) -> &'a capsule_compiler::Diagnostic {
    assert!(!report.accepted(), "expected {code} on {capsule}");
    report.refusals.iter().find(|d| d.code == code && d.capsule == capsule)
        .unwrap_or_else(|| panic!("no {code} on {capsule}: {:?}", reasons(report)))
}
/// platform.settings holding `text_bytes` as the world's data.text_bytes.
fn platform(text_bytes: u64) -> (String, Value) {
    ("platform.settings.json".into(), json!({"schema":"capsuleer/capsule@1","id":"platform.settings","type":{"id":"group","version":1},"revision":1,
        "owner":{"kind":"system","id":"capsuleer"},"text":{"title_key":"capsule.rooms.main.title","intent":"The world's platform limits in this test.",
            "description":"platform.settings holds the world's value of each platform limit; this test lowers one."},
        "origin":{"made_by":{"kind":"system","id":"capsuleer"},"created_ms":1793059200000_i64},"values":{"placement.shown":false,"data.text_bytes":text_bytes}}))
}
/// The sales example with its selected-order variable (the source) and the summary text's selected input (the target)
/// at these text bounds, in a world whose data.text_bytes is `text_bytes` when given: the variable feeds the input, one
/// way. sales.on_select writes table.row_selected's key, which names data.text_bytes (core 36), into the variable, so the
/// variable is never narrower than the world's data.text_bytes.
fn sales(variable: Value, input: Value, text_bytes: Option<u64>) -> Report {
    let mut world = world(&["logic-variables-select", "content-display", "text.en-GB"]);
    let (_, doc) = world.iter_mut().find(|(n, _)| n.ends_with("content-display.json")).unwrap();
    for c in doc["capsules"].as_array_mut().unwrap() {
        if c["id"] == "sales.selected" {
            c["logic"]["op"]["value_type"]["max_bytes"] = variable.clone();
        }
        if c["id"] == "sales.summary" {
            c["ports"][0]["value_type"]["max_bytes"] = input.clone();
        }
    }
    world.extend(text_bytes.map(platform));
    check(&world, &[])
}

#[test]
fn a_wider_source_into_a_narrower_target_is_refused_and_one_that_fits_joins() {
    // As shipped: the key, data.text_bytes, into the variable naming it, into the summary's input naming it.
    let named = json!({"limit": "data.text_bytes"});
    let report = sales(named.clone(), named.clone(), None);
    assert!(report.accepted(), "{:?}", reasons(&report));
    // The key into a variable of 1,000 bytes is wider, refused on the wire with today's code.
    refused_with(&sales(json!(1000), named.clone(), None), "L_WIRE_TYPE", "sales.on_select");
    // In a world whose data.text_bytes is 256, 256 bytes into 256 passes; into a 200-byte input it is refused.
    let report = sales(json!(256), json!(256), Some(256));
    assert!(report.accepted(), "{:?}", reasons(&report));
    let report = sales(json!(256), json!(200), Some(256));
    let refusal = refused_with(&report, "T_BINDING_TYPE", "sales.summary");
    assert!(refusal.message.contains("variable binding type differs from port"), "{}", refusal.message);
}

#[test]
fn a_named_limit_joins_by_its_world_value_on_either_side() {
    // Target named: 2,497,103 bytes into data.text_bytes (2,497,103 in this world) passes.
    let report = sales(json!(2497103), json!({"limit": "data.text_bytes"}), None);
    assert!(report.accepted(), "{:?}", reasons(&report));
    // Source named: data.text_bytes into 256 is wider, so refused; into 2,497,103 or the same name it passes.
    refused_with(&sales(json!({"limit": "data.text_bytes"}), json!(256), None), "T_BINDING_TYPE", "sales.summary");
    for input in [json!(2497103), json!({"limit": "data.text_bytes"})] {
        let report = sales(json!({"limit": "data.text_bytes"}), input.clone(), None);
        assert!(report.accepted(), "into {input}: {:?}", reasons(&report));
    }
    // A world that lowers data.text_bytes to 256 makes the same named source fit 256, refused above.
    let report = sales(json!({"limit": "data.text_bytes"}), json!(256), Some(256));
    assert!(report.accepted(), "{:?}", reasons(&report));
}

/// The tally example's count field: a control whose value shows tally.count and writes it back when changed. Both
/// sides are ints here, at these ranges.
fn tally(variable: (i64, i64), field: (i64, i64)) -> Report {
    let mut world = world(&["controls-and-inputs", "text.en-GB"]);
    let (_, doc) = world.iter_mut().find(|(n, _)| n.ends_with("controls-and-inputs.json")).unwrap();
    let int = |(min, max): (i64, i64)| json!({"kind": "int", "min": min, "max": max, "unit": "count"});
    for c in doc["capsules"].as_array_mut().unwrap() {
        match c["id"].as_str().unwrap() {
            "tally.count" => {
                c["logic"]["op"]["value_type"] = int(variable);
                c["logic"]["op"]["value"] = json!(variable.0);
                c["ports"][0]["value_type"] = int(variable);
            }
            "tally.count_field" | "tally.count_chip" => c["ports"][0]["value_type"] = int(field),
            _ => {}
        }
    }
    check(&world, &[])
}

#[test]
fn a_control_that_writes_its_variable_back_joins_only_when_both_ways_fit() {
    // Passes: the same range both ways.
    let report = tally((0, 100), (0, 100));
    assert!(report.accepted(), "{:?}", reasons(&report));
    // Refused: a narrower variable reads into the wider field, but the field would write 100 back into 0..50.
    refused_with(&tally((0, 50), (0, 100)), "T_BINDING_TYPE", "tally.count_field");
    // Refused: the wider variable doesn't fit the narrower field it is shown in.
    refused_with(&tally((0, 100), (0, 50)), "T_BINDING_TYPE", "tally.count_field");
}

/// packages/agent, every capsule and its words, as a world's documents.
fn agent() -> Vec<(String, Value)> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/agent");
    let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
    names.sort();
    names.into_iter().map(|p| (format!("packages/agent/{}", p.file_name().unwrap().to_string_lossy()),
        serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap())).collect()
}

#[test]
fn a_wire_from_a_narrower_script_input_into_a_wider_effect_input_joins() {
    // change_variable's effect takes a value up to logic.value_bytes (core 35). The tool script as main shipped it, whose
    // own value input is 16,384 bytes (what a store holding the agent package keeps), still wires into it.
    let mut world = corpus();
    let mut docs = agent();
    let (_, script) = docs.iter_mut().find(|(n, _)| n.ends_with("agent.claude.tools.change_variable.json")).unwrap();
    assert_eq!(script["ports"][1]["value_type"]["of"]["max_bytes"], json!({"limit": "logic.value_bytes"}), "the shipped script names the limit");
    script["ports"][1]["value_type"]["of"]["max_bytes"] = json!(16384);
    world.extend(docs);
    let report = check(&world, &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

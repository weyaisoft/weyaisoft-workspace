// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0024
//! Decision money_loop_batch_approval, for a use with each (found by the 2026-11-08 IMP-0022 re-audit): a use with each
//! runs its script once per list item, outside any loop, so a use each of a script that can move money is a batch of
//! money-moving runs. It is refused with L_LOOP_MONEY unless it sets batch_approval or every path to it runs inside a
//! batched loop's body. batch_approval on a use without each is refused with L_USE_EACH. A use each in an unbatched loop
//! keeps the loop's one refusal.
mod support;
use serde_json::{json, Value};
use support::*;

fn refusals(doc: &Value) -> Vec<String> {
    reasons(&check(&base(), &[("probe.json".into(), doc.clone())]))
}
fn example(path: &str) -> Value {
    read(format!("examples/{path}.json"))
}
fn capsule<'a>(doc: &'a mut Value, id: &str) -> &'a mut Value {
    doc["capsules"].as_array_mut().unwrap().iter_mut().find(|c| c["id"] == id).unwrap()
}
const UNBATCHED: &str = "batcheachfree.script.call uses batcheachfree.helper, which can move money, once per item (each), and neither it nor a loop around it sets batch_approval";

#[test]
fn a_use_each_of_a_money_moving_script_with_its_own_batch_approval_is_accepted() {
    assert_eq!(refusals(&example("valid/use-each-batch-approval")), Vec::<String>::new());
}

#[test]
fn a_use_each_inside_a_batched_loop_is_accepted() {
    assert_eq!(refusals(&example("valid/use-each-batch-loop")), Vec::<String>::new());
}

#[test]
fn a_use_each_of_a_money_moving_script_with_neither_is_refused() {
    assert_eq!(
        refusals(&example("invalid/use-each-money-unbatched")),
        vec![format!("L_LOOP_MONEY batcheachfree.script probe.json.capsules[3].flow: {UNBATCHED}")]
    );
}

#[test]
fn batch_approval_on_a_use_without_each_is_refused() {
    assert_eq!(
        refusals(&example("invalid/use-batch-approval-without-each")),
        vec!["L_USE_EACH batchplain.script.call probe.json.capsules[5].logic.op: use batch_approval needs each".to_string()]
    );
}

#[test]
fn a_plain_use_of_a_money_moving_script_outside_loops_stays_accepted() {
    let mut doc = example("invalid/use-each-money-unbatched");
    let call = capsule(&mut doc, "batcheachfree.script.call");
    call["logic"]["op"] = json!({"name": "use", "component": "batcheachfree.helper", "revision": 1});
    call["bindings"] = json!([]);
    capsule(&mut doc, "batcheachfree.helper")["ports"] = json!([]);
    assert_eq!(refusals(&doc), Vec::<String>::new());
}

#[test]
fn a_path_around_the_batched_loop_still_needs_the_use_each_to_set_it() {
    // A second trigger reaches the use each without entering the batched loop's body.
    let mut doc = example("valid/use-each-batch-loop");
    let mut start = capsule(&mut doc, "batcheachloop.script.go").clone();
    start["id"] = "batcheachloop.script.direct".into();
    start["text"]["title_key"] = "capsule.batcheachloop.script.direct.title".into();
    start["logic"]["op"] = json!({"name": "trigger", "on": "button", "ref": "batcheachloop.script"});
    doc["capsules"].as_array_mut().unwrap().push(start);
    doc["text"]["capsule.batcheachloop.script.direct.title"] = "script direct".into();
    capsule(&mut doc, "batcheachloop.script")["flow"].as_array_mut().unwrap()
        .push(json!({"from": "batcheachloop.script.direct", "exit": "next", "to": "batcheachloop.script.call"}));
    let refused = refusals(&doc);
    assert_eq!(refused.len(), 1, "{refused:?}");
    assert!(refused[0].starts_with("L_LOOP_MONEY batcheachloop.script ") && refused[0].contains("once per item (each)"), "{refused:?}");
    capsule(&mut doc, "batcheachloop.script.call")["logic"]["op"]["batch_approval"] = true.into();
    assert_eq!(refusals(&doc), Vec::<String>::new());
}

#[test]
fn a_use_each_in_an_unbatched_loop_gets_the_loop_refusal_once_even_with_its_own_approval() {
    let mut doc = example("valid/use-each-batch-loop");
    capsule(&mut doc, "batcheachloop.script.each")["logic"]["op"]["batch_approval"] = false.into();
    let loop_refusal = vec!["L_LOOP_MONEY batcheachloop.script probe.json.capsules[3].flow: batcheachloop.script.call uses batcheachloop.helper, which can move money, in loop batcheachloop.script.each, and no loop around it sets batch_approval".to_string()];
    assert_eq!(refusals(&doc), loop_refusal);
    capsule(&mut doc, "batcheachloop.script.call")["logic"]["op"]["batch_approval"] = true.into();
    assert_eq!(refusals(&doc), loop_refusal);
}

/// A copy of capsule `from` as `id`, with its own title, appended to the package.
fn add_copy(doc: &mut Value, from: &str, id: &str) {
    let mut c = capsule(doc, from).clone();
    c["id"] = id.into();
    c["text"]["title_key"] = format!("capsule.{id}.title").into();
    doc["text"][format!("capsule.{id}.title")] = id.into();
    doc["capsules"].as_array_mut().unwrap().push(c);
}

#[test]
fn a_use_each_of_a_script_whose_own_use_each_sets_batch_approval_is_still_refused() {
    // batcheach.script's use each of the paying helper sets batch_approval; an outer script calls it once per item.
    let mut doc = example("valid/use-each-batch-approval");
    add_copy(&mut doc, "batcheach.script", "batcheach.outer");
    add_copy(&mut doc, "batcheach.script.go", "batcheach.outer.go");
    add_copy(&mut doc, "batcheach.script.call", "batcheach.outer.call");
    capsule(&mut doc, "batcheach.outer")["flow"] = json!([{"from": "batcheach.outer.go", "exit": "next", "to": "batcheach.outer.call"}]);
    capsule(&mut doc, "batcheach.outer")["logic"]["op"]["max_effects"] = 8.into();
    for id in ["batcheach.outer.go", "batcheach.outer.call"] {
        capsule(&mut doc, id)["home"]["capsule"] = "batcheach.outer".into();
    }
    let call = capsule(&mut doc, "batcheach.outer.call");
    call["logic"]["op"] = json!({"name": "use", "component": "batcheach.script", "revision": 1, "each": true, "max_items": 2});
    call["bindings"] = json!([]);
    assert_eq!(refusals(&doc), vec!["L_LOOP_MONEY batcheach.outer probe.json.capsules[7].flow: batcheach.outer.call uses batcheach.script, which can move money, once per item (each), and neither it nor a loop around it sets batch_approval".to_string()]);
    // Called plainly, once, the inner use each's own approval covers its batch.
    capsule(&mut doc, "batcheach.outer.call")["logic"]["op"] = json!({"name": "use", "component": "batcheach.script", "revision": 1});
    capsule(&mut doc, "batcheach.outer")["logic"]["op"]["max_effects"] = 4.into();
    assert_eq!(refusals(&doc), Vec::<String>::new());
}

#[test]
fn a_use_each_of_a_script_that_moves_money_only_through_a_compensation_is_refused() {
    // The helper's pay moves no money, but its compensation, refund, does.
    let mut doc = example("invalid/use-each-money-unbatched");
    add_copy(&mut doc, "batcheachfree.helper.pay", "batcheachfree.helper.refund");
    capsule(&mut doc, "batcheachfree.helper.pay")["logic"]["op"] = json!({"name": "effect", "action": "notify",
        "moves_money": false, "needs_approval": false, "compensate": "batcheachfree.helper.refund"});
    capsule(&mut doc, "batcheachfree.helper")["logic"]["op"]["max_effects"] = 2.into();
    capsule(&mut doc, "batcheachfree.script")["logic"]["op"]["max_effects"] = 7.into();
    assert_eq!(refusals(&doc), vec![format!("L_LOOP_MONEY batcheachfree.script probe.json.capsules[3].flow: {UNBATCHED}")]);
}

#[test]
fn a_use_each_in_a_batched_loop_inside_an_unbatched_loop_is_accepted() {
    let mut doc = example("valid/use-each-batch-loop");
    add_copy(&mut doc, "batcheachloop.script.each", "batcheachloop.script.outer");
    capsule(&mut doc, "batcheachloop.script.outer")["logic"]["op"] = json!({"name": "loop", "kind": "repeat_until", "max_iterations": 2});
    capsule(&mut doc, "batcheachloop.script")["flow"] = json!([
        {"from": "batcheachloop.script.go", "exit": "next", "to": "batcheachloop.script.outer"},
        {"from": "batcheachloop.script.outer", "exit": "body", "to": "batcheachloop.script.each"},
        {"from": "batcheachloop.script.each", "exit": "body", "to": "batcheachloop.script.call"},
        {"from": "batcheachloop.script.each", "exit": "done", "to": "batcheachloop.script.tell"}]);
    capsule(&mut doc, "batcheachloop.script")["logic"]["op"]["max_effects"] = 16.into();
    assert_eq!(refusals(&doc), Vec::<String>::new());
    // The inner loop's approval is what covers it: without it the outer loop's refusal is the one refusal.
    capsule(&mut doc, "batcheachloop.script.each")["logic"]["op"]["batch_approval"] = false.into();
    let refused = refusals(&doc);
    assert_eq!(refused.len(), 1, "{refused:?}");
    assert!(refused[0].contains("in loop batcheachloop.script."), "{refused:?}");
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 IMP-0011 TST-0022
//! Ticket 1152 acceptance tests against ticket 1148's merged arrival interface. Production code is unchanged.
//! The catalogue's chain_budget code is a ScriptRun failure, not a queue_full overflow or host-input refusal.
//! The root counts as one run; synchronous callees contribute steps to that run. Equality with a limit is allowed.
//! A length-rejected request reports a failed run with no executed steps; a step overrun stops before that step.
//! Remaining requests in that chain are discarded, while independent host arrivals keep their own budgets.
//!
//! Preserve 1148's input inheritance: emitted requests copy the active inputs (ports, state and stores), replace
//! their trigger payload, set at to the emission's recorded time, and clear the old per-step clock readings.
//! Neither the catalogue nor README prescribes a different snapshot. No new scheduling API is required here.
//!
//! Expected red on main: finite emit cases never report chain_budget; writes never schedule their change trigger;
//! malformed chain settings are ignored; the two looping probes hit their watchdog; the note still defers chains.
//! Positive under-budget, inheritance and eviction cases also lower one limit to prove enforcement is present.
use capsule_runtime::{Image, Inputs, Resolved, Runtime, ScriptRun, Session, Value};
use serde_json::{json, Value as Json};
use std::{process::{Command, Stdio}, thread, time::{Duration, Instant}};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_793_059_200_000;
const ROOT: &str = "qa.signals";
const GO: &str = "qa.signals.go";
const PASS: &str = "qa.signals.pass";
const CALL: &str = "qa.signals.call";
const END: &str = "qa.signals.end";
const CHILD: &str = "qa.signal_child";
const CHILD_GO: &str = "qa.signal_child.go";
const CHILD_END: &str = "qa.signal_child.end";
const RAISE: &str = "qa.signal_child.raise";
const CHANGE: &str = "qa.signals.changed";
const VARIABLE: &str = "qa.chain_value";
// capsuleer-schemas/catalogue/core.json, errors: "The causal chain exhausted its shared step or run-count budget."
const CODE: &str = "chain_budget";

fn probe(docs: &[(String, Json)], ty: &str, id: &str, op: Json, owner: Option<&str>) -> Json {
    compiler_support::probe_capsule(docs,ty,id,Some(op),owner.map(|id| json!({"capsule":id,"host":"steps"})))
}
fn edge(from: &str, exit: &str, to: &str) -> Json { json!({"from":from,"exit":exit,"to":to}) }
fn wire(from: &str, output: &str, to: &str, input: &str) -> Json {
    json!({"from":{"capsule":from,"port":output},"to":{"capsule":to,"port":input}})
}
fn binding(port: &str) -> Json { json!({"port":port,"source":{"kind":"context","ref":format!("qa.{port}")}}) }
/// The fixture's image. Its root triggers itself, which capc refuses (REQ-0040); the chain budget is the runtime's
/// backstop for an image that holds such a loop anyway.
fn emitted(docs: &[(String, Json)]) -> Json {
    let bytes = compiler_support::emit_looping(docs).unwrap_or_else(|r| panic!("invalid chain fixture: {:?}",compiler_support::reasons(&r)));
    serde_json::from_slice(&bytes).unwrap()
}
fn compiled(docs: &[(String, Json)]) -> Image {
    Image::load(&serde_json::to_vec(&emitted(docs)).unwrap()).unwrap()
}

/// Adapted from 1148's emitting_script review probe. Without fanout, every run has exactly five flow steps,
/// including its two callee steps. A false emitted payload ends the chain after two runs; true repeats forever
/// unless the runtime enforces a chain budget. Each run is individually within its step and time budgets.
fn declarations(fanout: Option<usize>) -> Vec<(String, Json)> {
    let mut docs = compiler_support::world(&["state-and-time"]);
    let mut root = probe(&docs,"script",ROOT,json!({"name":"script","max_effects":1}),None);
    root["values"] = json!({"logic.queue_length":128,"logic.step_budget":50});
    if fanout.is_some_and(|n| n > 28) { root["values"]["logic.max_fan_in"] = json!(128); }
    root["flow"] = json!([edge(GO,"next",CALL),edge(CALL,"next",END),edge(PASS,"next",END)]);
    root["ports"] = json!([
        {"name":"at","direction":"out","value_type":{"kind":"timestamp"}},
        {"name":"marker","direction":"out","value_type":{"kind":"text","max_bytes":64,"format":"plain"}}]);
    root["wires"] = json!([wire("qa.signals.clock","out",END,"at"),wire("qa.signals.marker","out",END,"marker")]);
    if fanout.is_none() { root["wires"].as_array_mut().unwrap().push(wire(GO,"value",CALL,"fire")); }
    let mut child = probe(&docs,"script",CHILD,json!({"name":"script","max_effects":1}),None);
    child["ports"] = json!([{"name":"fire","direction":"in","value_type":{"kind":"bool"}}]);
    child["flow"] = json!([edge(CHILD_GO,"next",CHILD_END)]);
    let mut raise = probe(&docs,"rule",RAISE,json!({"name":"emit","event":"lifetimes.finished","needs_approval":false}),Some(CHILD));
    raise["bindings"] = json!([{"port":"when","source":{"kind":"context","ref":"fire"}},binding("value")]);
    let mut call = probe(&docs,"use",CALL,json!({"name":"use","component":CHILD,"revision":1}),Some(ROOT));
    if fanout.is_some() { call["bindings"] = json!([binding("fire")]); }
    let trigger = if fanout.is_some() { json!({"name":"trigger","on":"call"}) }
        else { json!({"name":"trigger","on":"event","ref":"lifetimes.finished"}) };
    let mut capsules = vec![child,raise,call,
        probe(&docs,"step",GO,trigger,Some(ROOT)),
        probe(&docs,"step",PASS,json!({"name":"trigger","on":"call"}),Some(ROOT)),
        probe(&docs,"step",END,json!({"name":"return"}),Some(ROOT)),
        probe(&docs,"step",CHILD_GO,json!({"name":"trigger","on":"call"}),Some(CHILD)),
        probe(&docs,"step",CHILD_END,json!({"name":"return"}),Some(CHILD)),
        probe(&docs,"rule","qa.signals.clock",json!({"name":"clock"}),Some(ROOT)),
        probe(&docs,"rule","qa.signals.marker",json!({"name":"input","value_type":{"kind":"text","max_bytes":64,"format":"plain"}}),Some(ROOT))];
    for i in 0..fanout.unwrap_or(0) {
        let id = format!("qa.signals.listener{i:03}");
        root["flow"].as_array_mut().unwrap().push(edge(&id,"next",END));
        capsules.push(probe(&docs,"step",&id,json!({"name":"trigger","on":"event","ref":"lifetimes.finished"}),Some(ROOT)));
    }
    capsules.push(root);
    docs.extend(capsules.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
    docs
}
fn input(length: Option<u64>, steps: Option<u64>, repeats: bool) -> Inputs {
    let mut input = Inputs::new().at(AT).clock([AT+10,AT+20,AT+30,AT+40,AT+50])
        .json(GO,"value",json!(true)).json(RAISE,"value",json!(repeats)).json(CALL,"fire",json!(true))
        .json("qa.signals.marker","out",json!("snapshot-marker"));
    if let Some(n) = length { input = input.stored("override",ROOT,"logic.chain_length",json!(n)); }
    if let Some(n) = steps { input = input.stored("override",ROOT,"logic.chain_steps",json!(n)); }
    input
}
fn batch(image: &Image, input: &Inputs) -> (Vec<(usize, ScriptRun)>, Vec<(usize, Runtime)>) {
    Session::new(image,"en-GB").run_with_arrivals(ROOT,GO,input,1,&[]).unwrap()
}
fn resolved(image: &Image, input: &Inputs, setting: &str, expected: u64) {
    assert!(matches!(image.setting(ROOT,setting,input).unwrap(),Resolved::Value { value,.. } if value == expected));
}
fn control(image: &Image, input: &Inputs) {
    let run = Session::new(image,"en-GB").run(ROOT,GO,input).unwrap();
    assert_eq!(run.failure,None);
    assert_eq!(run.steps,vec![GO,CALL,CHILD_GO,CHILD_END,END]);
    assert_eq!(run.emits.len(),1);
}
fn stopped(runs: &[(usize, ScriptRun)], successes: usize) {
    assert_eq!(runs.len(),successes+1,"one failed report ends this chain; no later causal requests start");
    assert!(runs[..successes].iter().all(|(_,run)| run.failure.is_none()));
    let last = &runs.last().unwrap().1;
    assert!(matches!(&last.failure,Some(Runtime::Error { code,reason }) if code == CODE && !reason.is_empty()),"expected {CODE}, got {:?}",last.failure);
    assert!(last.outputs.is_empty(),"a run stopped by the chain budget publishes no return outputs");
}

#[test]
fn a_chain_under_both_limits_succeeds_and_equality_is_allowed() {
    let image = compiled(&declarations(None));
    let good = input(Some(2),Some(10),false);
    control(&image,&good);
    let (runs,errors) = batch(&image,&good);
    assert!(errors.is_empty());
    assert_eq!(runs.len(),2);
    assert!(runs.iter().all(|(_,run)| run.failure.is_none()));
    assert_eq!(runs.iter().map(|(_,run)| run.steps.len()).sum::<usize>(),10);
    // Enforcement guard: a permissive scheduler alone must not make this acceptance test green on main.
    stopped(&batch(&image,&input(Some(1),Some(10),false)).0,1);
}

#[test]
fn a_run_a_secret_decided_hides_the_runs_it_started() {
    let labelled = |secret: bool| {
        let mut json: Json = emitted(&declarations(None));
        for c in json["capsules"].as_object_mut().unwrap().values_mut() { c.as_object_mut().unwrap().remove("confidential"); }
        if secret { json["capsules"][RAISE]["confidential"] = json!({"outcome": true}); }
        Image::load(&serde_json::to_vec(&json).unwrap()).unwrap()
    };
    let runs = |image: &Image| batch(image,&input(Some(2),Some(10),false).traced()).0.iter().map(|(_,run)| {
        let trace = run.trace(image,"qa.trace.chain").unwrap();
        (run.reached_secret(),trace["steps"].as_array().unwrap().iter().map(|s| s["capsule"].as_str().unwrap().to_string()).collect::<Vec<_>>())
    }).collect::<Vec<_>>();
    let open = runs(&labelled(false));
    assert_eq!(open.len(),2);
    assert!(open.iter().all(|(crossed,steps)| !crossed && steps.iter().any(|s| s == END)),"{open:?}");
    // Whether the child raised the event that started the second run is the secret: the second run shows no step.
    let hidden = runs(&labelled(true));
    assert_eq!(hidden,vec![(true,vec![GO.to_string(),CHILD_GO.to_string()]),(true,vec![])]);
    // Neither keeps a recording, the second, which started marked, included.
    let kept = |image: &Image| batch(image,&input(Some(2),Some(10),false).traced()).0.iter().map(|(_,run)| run.recording().is_ok()).collect::<Vec<_>>();
    assert_eq!(kept(&labelled(false)),[true,true]);
    assert_eq!(kept(&labelled(true)),[false,false]);
}

#[test]
fn chain_length_counts_the_root_but_not_synchronous_callee_frames_as_extra_runs() {
    let image = compiled(&declarations(None));
    let input = input(Some(1),Some(1000),false);
    resolved(&image,&input,"logic.chain_length",1);
    control(&image,&input);
    let (runs,errors) = batch(&image,&input);
    assert!(errors.is_empty(),"chain exhaustion is not queue_full");
    stopped(&runs,1);
    assert!(runs[1].1.steps.is_empty(),"the disallowed second run must execute no steps");
}

#[test]
fn chain_steps_include_callee_steps_and_stop_before_the_step_that_would_pass_the_limit() {
    let image = compiled(&declarations(None));
    for limit in [5,6,9] {
        let input = input(Some(10),Some(limit),false);
        control(&image,&input);
        let (runs,errors) = batch(&image,&input);
        assert!(errors.is_empty());
        stopped(&runs,1);
        assert_eq!(runs.iter().map(|(_,run)| run.steps.len()).sum::<usize>(),limit as usize);
        assert!(!runs[1].1.steps.iter().any(|s| s == END));
    }
}

#[test]
fn the_minimum_chain_step_limit_stops_even_the_root_before_its_second_step() {
    let image = compiled(&declarations(None));
    let (runs,errors) = batch(&image,&input(Some(10),Some(1),false));
    assert!(errors.is_empty());
    stopped(&runs,0);
    assert_eq!(runs[0].1.steps,vec![GO]);
    assert!(runs[0].1.emits.is_empty());
}

#[test]
fn exhaustion_in_the_root_discards_an_emit_that_was_already_queued() {
    let image = compiled(&declarations(None));
    let (runs,errors) = batch(&image,&input(Some(10),Some(4),false));
    assert!(errors.is_empty());
    stopped(&runs,0);
    assert_eq!(runs[0].1.steps.len(),4);
    assert_eq!(runs[0].1.emits.len(),1,"the queued event was raised before exhaustion");
}

#[test]
fn length_exhaustion_discards_the_remaining_causal_siblings() {
    let image = compiled(&declarations(Some(4)));
    let (runs,errors) = batch(&image,&input(Some(2),Some(1000),false));
    assert!(errors.is_empty());
    stopped(&runs,2);
    assert!(runs[2].1.steps.is_empty());
}

#[test]
fn step_exhaustion_discards_the_remaining_causal_siblings() {
    let image = compiled(&declarations(Some(4)));
    let (runs,errors) = batch(&image,&input(Some(100),Some(7),false));
    assert!(errors.is_empty());
    stopped(&runs,2);
    assert_eq!(runs.iter().map(|(_,run)| run.steps.len()).sum::<usize>(),7);
}

#[test]
fn an_independent_waiting_trigger_starts_fresh_after_an_exhausted_chain() {
    let image = compiled(&declarations(None));
    let root = input(Some(1),Some(5),false);
    let independent = input(Some(1),Some(5),false).at(AT+2000).clock([AT+2000,AT+2001]);
    // The child emits at step 3. At step 4 the host arrival goes behind that causal request in the FIFO.
    let (runs,errors) = Session::new(&image,"en-GB").run_with_arrivals(ROOT,GO,&root,4,&[(PASS,independent)]).unwrap();
    assert!(errors.is_empty());
    assert_eq!(runs.iter().map(|(id,_)| *id).collect::<Vec<_>>(),vec![0,2,1]);
    assert_eq!(runs[2].1.failure,None,"exhausting one chain must not cancel an independent trigger");
    assert_eq!(runs[2].1.steps,vec![PASS,END]);
    stopped(&runs[..2],1);
}

#[test]
fn a_later_independent_batch_in_the_same_session_gets_new_budgets() {
    let image = compiled(&declarations(None));
    let mut session = Session::new(&image,"en-GB");
    let input = input(Some(1),Some(5),false);
    let first = session.run_with_arrivals(ROOT,GO,&input,1,&[]).unwrap();
    stopped(&first.0,1);
    let next = session.run_with_arrivals(ROOT,PASS,&input,1,&[]).unwrap();
    assert!(next.1.is_empty());
    assert_eq!(next.0.len(),1);
    assert_eq!(next.0[0].1.failure,None);
    assert_eq!(next.0[0].1.steps,vec![PASS,END]);
}

#[test]
fn a_queued_run_replayed_alone_stops_at_the_same_chain_budget() {
    // capc marks the fixture's unresolved context bindings secret, and a run that reaches a secret keeps no
    // recording: take the labels off, as for a world with no secret in it.
    let mut json: Json = emitted(&declarations(None));
    for c in json["capsules"].as_object_mut().unwrap().values_mut() { c.as_object_mut().unwrap().remove("confidential"); }
    let image = Image::load(&serde_json::to_vec(&json).unwrap()).unwrap();
    let (runs, _) = batch(&image,&input(Some(10),Some(9),false).traced());
    stopped(&runs,1);
    let last = &runs.last().unwrap().1;
    // Replayed in a fresh session, the run starts with the chain's budget as far as it was spent.
    assert_eq!(&Session::replay(&image,last.recording().unwrap()).unwrap(),last);
}

#[test]
fn replay_repeats_the_same_budget_failure_steps_payloads_and_recorded_times() {
    let image = compiled(&declarations(None));
    let input = input(Some(10),Some(9),false);
    let mut session = Session::new(&image,"en-GB");
    let first = session.run_with_arrivals(ROOT,GO,&input,1,&[]).unwrap();
    stopped(&first.0,1);
    assert_eq!(session.run_with_arrivals(ROOT,GO,&input.clone(),1,&[]).unwrap(),first);
    assert_eq!(batch(&image,&input),first);
}

#[test]
fn own_chain_length_settings_are_used() {
    let mut docs = declarations(None);
    compiler_support::capsule_mut(&mut docs,ROOT)["values"]["logic.chain_length"] = json!(1);
    let image = compiled(&docs);
    let input = input(None,Some(1000),false);
    resolved(&image,&input,"logic.chain_length",1);
    stopped(&batch(&image,&input).0,1);
}

#[test]
fn stored_system_chain_steps_are_used() {
    let image = compiled(&declarations(None));
    let input = input(Some(10),None,false).stored("system",ROOT,"logic.chain_steps",json!(6));
    resolved(&image,&input,"logic.chain_steps",6);
    let (runs,_) = batch(&image,&input);
    stopped(&runs,1);
    assert_eq!(runs.iter().map(|(_,run)| run.steps.len()).sum::<usize>(),6);
}

#[test]
fn type_chain_length_defaults_are_used() {
    let mut docs = declarations(None);
    let script_type = docs.iter_mut().flat_map(|(_,doc)| doc.get_mut("types").and_then(Json::as_array_mut).into_iter().flatten())
        .find(|ty| ty["id"] == "script").unwrap();
    script_type["defaults"]["logic.chain_length"] = json!(1);
    let image = compiled(&docs);
    let input = input(None,Some(1000),false);
    resolved(&image,&input,"logic.chain_length",1);
    stopped(&batch(&image,&input).0,1);
}

#[test]
fn the_catalogue_chain_defaults_stop_a_self_retriggering_loop() {
    // Catalogue 16 (REQ-0010 step 6): 6,618 runs and 19,856 steps by default. One event's fan-out can't reach either
    // (logic.queue_length's ceiling is 2,940), so an otherwise endless self-retriggering chain shows them stopping one.
    let image = compiled(&declarations(None));
    let input = input(None,None,true).stored("override",ROOT,"logic.queue_length",json!(1))
        .stored("override",ROOT,"logic.queue_policy",json!("refuse"));
    resolved(&image,&input,"logic.chain_length",6618);
    resolved(&image,&input,"logic.chain_steps",19856);
    let (runs,errors) = batch(&image,&input);
    assert!(errors.is_empty());
    let steps: usize = runs.iter().map(|(_,r)| r.steps.len()).sum();
    // Five steps a run: the step default stops it first, exactly at its 19,856th step, under 6,618 runs.
    stopped(&runs,runs.len()-1);
    assert_eq!((steps,runs.len() < 6618),(19856,true),"{} runs",runs.len());
}

#[test]
fn queue_evictions_do_not_spend_chain_run_or_step_budgets() {
    let image = compiled(&declarations(Some(4)));
    let input = input(Some(2),Some(7),false).stored("override",ROOT,"logic.queue_length",json!(1))
        .stored("override",ROOT,"logic.queue_policy",json!("drop_oldest"));
    let (runs,errors) = batch(&image,&input);
    assert_eq!(errors.len(),3);
    assert!(errors.iter().all(|(_,e)| matches!(e,Runtime::Error { code,.. } if code == "queue_full")));
    assert_eq!(runs.len(),2);
    assert!(runs.iter().all(|(_,r)| r.failure.is_none()));
    assert_eq!(runs.iter().map(|(_,r)| r.steps.len()).sum::<usize>(),7);
    stopped(&batch(&image,&input.stored("override",ROOT,"logic.chain_length",json!(1))).0,1);
}

#[test]
fn malformed_chain_settings_are_refused_before_any_run() {
    let image = compiled(&declarations(None));
    for (setting,values) in [("logic.chain_length",vec![json!(0),json!(1.5),json!(66190),json!("bad")]),
                            ("logic.chain_steps",vec![json!(0),json!(1.5),json!(198569),json!("bad")])] {
        for value in values {
            let result = Session::new(&image,"en-GB").run_with_arrivals(ROOT,GO,
                &input(None,None,false).stored("override",ROOT,setting,value),1,&[]);
            assert_eq!(result.unwrap_err().code,"R_SETTING");
        }
    }
}

#[test]
fn emitted_runs_keep_input_snapshots_but_receive_the_emitted_payload_and_time() {
    let image = compiled(&declarations(None));
    let input = input(Some(2),Some(10),false);
    let (runs,errors) = batch(&image,&input);
    assert!(errors.is_empty());
    assert_eq!(runs.len(),2,"the inherited false emission payload must terminate this chain");
    assert!(runs[1].1.emits.is_empty());
    for (_,run) in &runs { assert_eq!(run.outputs["marker"],Runtime::Known(Value::Text("snapshot-marker".into()))); }
    assert_eq!(runs[0].1.outputs["at"],Runtime::Known(Value::Timestamp(AT)));
    assert_eq!(runs[1].1.outputs["at"],Runtime::Known(Value::Timestamp(AT+30)));
    stopped(&batch(&image,&input.stored("override",ROOT,"logic.chain_length",json!(1))).0,1);
}

/// With a source, the root hears the write through a state.changed event trigger naming that capsule (from); without
/// one, through a change trigger on the variable.
fn write_fixture(generic_event: Option<&str>) -> Image {
    let mut docs = declarations(Some(0));
    let variable = probe(&docs,"variable",VARIABLE,json!({"name":"variable","value_type":{"kind":"int","min":0,"max":10,"unit":"count"},
        "value":0,"audience":"shared","lifetime":"session"}),None);
    let mut set = probe(&docs,"step",RAISE,json!({"name":"set","variable":VARIABLE}),Some(CHILD));
    set["bindings"] = json!([binding("value")]);
    *compiler_support::capsule_mut(&mut docs,RAISE) = set;
    compiler_support::capsule_mut(&mut docs,CHILD)["flow"] = json!([edge(CHILD_GO,"next",RAISE),edge(RAISE,"next",CHILD_END)]);
    let on = if let Some(source) = generic_event { json!({"name":"trigger","on":"event","ref":"state.changed","from":[source]}) }
        else { json!({"name":"trigger","on":"change","source":"variable","ref":VARIABLE}) };
    let trigger = probe(&docs,"step",CHANGE,on,Some(ROOT));
    docs.extend([(VARIABLE.into(),variable),(CHANGE.into(),trigger)]);
    compiler_support::capsule_mut(&mut docs,ROOT)["flow"].as_array_mut().unwrap().push(edge(CHANGE,"next",END));
    compiled(&docs)
}

#[test]
fn a_committed_write_starts_a_change_run_in_the_same_chain_under_budget() {
    let image = write_fixture(None);
    let input = input(Some(2),Some(8),false).json(RAISE,"value",json!(1));
    let mut session = Session::new(&image,"en-GB");
    let (runs,errors) = session.run_with_arrivals(ROOT,GO,&input,1,&[]).unwrap();
    assert_eq!(session.shared(VARIABLE),Some(&Runtime::Known(Value::Int { value:1,unit:Some("count".into()) })));
    assert!(errors.is_empty());
    assert_eq!(runs.len(),2,"committing the callee's write must enqueue the caller's change trigger");
    assert!(runs.iter().all(|(_,r)| r.failure.is_none()));
    assert_eq!(runs[1].1.trigger,CHANGE);
    assert_eq!(runs[1].1.value(CHANGE,"capsule"),Some(&Runtime::Known(Value::Ref(VARIABLE.into()))));
    assert_eq!(runs[1].1.value(CHANGE,"field"),Some(&Runtime::Known(Value::Text("value".into()))));
}

#[test]
fn a_write_started_change_run_cannot_reset_its_parents_chain_budget() {
    let image = write_fixture(None);
    let (runs,errors) = batch(&image,&input(Some(1),Some(1000),false).json(RAISE,"value",json!(1)));
    assert!(errors.is_empty());
    stopped(&runs,1);
    assert_eq!(runs[1].1.trigger,CHANGE);
    assert!(runs[1].1.steps.is_empty());
}

#[test]
fn a_chain_step_overrun_rolls_back_a_pending_write_and_starts_no_change_run() {
    let image = write_fixture(None);
    let input = input(Some(10),Some(4),false).json(RAISE,"value",json!(1));
    let mut session = Session::new(&image,"en-GB");
    let (runs,errors) = session.run_with_arrivals(ROOT,GO,&input,1,&[]).unwrap();
    assert!(errors.is_empty());
    stopped(&runs,0);
    assert_eq!(runs[0].1.steps.len(),4,"the fourth step set the pending value before exhaustion");
    assert_eq!(session.shared(VARIABLE),None,"an unsuccessful run cannot commit its write or raise a change");
}

#[test]
fn a_generic_state_changed_listener_also_shares_the_writing_runs_chain() {
    let image = write_fixture(Some(VARIABLE));
    let (runs,errors) = batch(&image,&input(Some(1),Some(1000),false).json(RAISE,"value",json!(1)));
    assert!(errors.is_empty());
    stopped(&runs,1);
    assert_eq!(runs[1].1.trigger,CHANGE);
}

/// Issue 584: a state.changed listener hears only the capsules it names, so a write to another variable starts nothing.
#[test]
fn a_state_changed_listener_naming_another_capsule_does_not_hear_the_write() {
    let image = write_fixture(Some("lifetimes.run.session"));
    let (runs,errors) = batch(&image,&input(Some(1),Some(1000),false).json(RAISE,"value",json!(1)));
    assert!(errors.is_empty());
    assert_eq!(runs.len(),1,"only the root's own run: {:?}",runs.iter().map(|(_,r)| &r.trigger).collect::<Vec<_>>());
    assert_eq!(runs[0].1.failure,None);
}

/// Run only the looping probes in hidden child test processes. A broken runtime cannot hang or leave a worker
/// running after the watchdog fails. The ten-second bound includes fixture emission and image loading.
fn bounded_loop(test: &str, kind: &str) {
    const KEY: &str = "CAPSULEER_CHAIN_PROBE";
    if std::env::var(KEY).ok().as_deref() == Some(kind) {
        let image = compiled(&declarations(None));
        let input = match kind { "length" => input(Some(3),Some(1000),true), _ => input(Some(100),Some(7),true) }
            .stored("override",ROOT,"logic.queue_length",json!(1)).stored("override",ROOT,"logic.queue_policy",json!("refuse"));
        control(&image,&input);
        let (runs,errors) = batch(&image,&input);
        assert!(errors.is_empty());
        if kind == "length" { stopped(&runs,3); assert!(runs[3].1.steps.is_empty()); }
        else { stopped(&runs,1); assert_eq!(runs.iter().map(|(_,r)| r.steps.len()).sum::<usize>(),7); }
        return;
    }
    let mut command = Command::new(std::env::current_exe().unwrap());
    command.args(["--exact",test,"--nocapture","--test-threads=1"]).env(KEY,kind)
        .stdout(Stdio::null()).stderr(Stdio::piped());
    #[cfg(windows)] {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().expect("start hidden chain probe");
    let deadline = Instant::now()+Duration::from_secs(10);
    loop {
        if child.try_wait().unwrap().is_some() {
            let output = child.wait_with_output().unwrap();
            assert!(output.status.success(),"chain probe failed: {}",String::from_utf8_lossy(&output.stderr));
            break;
        }
        if Instant::now() >= deadline {
            child.kill().expect("stop looping chain probe");
            child.wait().expect("reap looping chain probe");
            panic!("{test}: chain_budget did not stop the self-triggering loop within ten seconds");
        }
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn self_retriggering_loop_stops_at_chain_length() {
    bounded_loop("self_retriggering_loop_stops_at_chain_length","length");
}
#[test]
fn self_retriggering_loop_stops_at_chain_steps() {
    bounded_loop("self_retriggering_loop_stops_at_chain_steps","steps");
}

#[test]
fn the_later_stage_note_no_longer_defers_causal_chains() {
    let source = include_str!("../src/lib.rs");
    let later = source.split("Left for later stages:").nth(1).unwrap().split("mod digest;").next().unwrap();
    assert!(!later.contains("causal chains"),"implemented chain budgets must leave the later-stage note");
}

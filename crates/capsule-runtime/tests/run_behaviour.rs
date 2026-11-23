// trace: BRN-0130 REQ-0037 ARC-0013
//! BRN-0130's run behaviour, from the research list (archive/planning/PRD/research/scripting-needs.md): a script's
//! on_retrigger (T5), waits, debounce and wait-for-a-duration that a live run waits at until the host records more
//! (T3, T4), cancelling a run (P3), and the program meter (D1, D2). src/live.rs says how a live run works.
use capsule_runtime::{Image, Inputs, LiveReport, LiveState, Runtime, Session, Value};
use serde_json::{json, Value as Json};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_793_059_200_000;
const SCRIPT: &str = "qa.live";
const GO: &str = "qa.live.go";
const TELL: &str = "qa.live.tell";
const UNDO: &str = "qa.live.undo";
const HOLD: &str = "qa.live.hold";
const KEEP: &str = "qa.live.keep";
const END: &str = "qa.live.end";
const SEEN: &str = "qa.live.seen";
const DONE: &str = "qa.live.done";

fn edge(from: &str, exit: &str, to: &str) -> Json {
    json!({"from":from,"exit":exit,"to":to})
}
fn probe(docs: &[(String, Json)], ty: &str, id: &str, op: Json, host: &str, home: &str) -> Json {
    compiler_support::probe_capsule(docs, ty, id, Some(op), Some(json!({"capsule":home,"host":host})))
}
fn notify(docs: &[(String, Json)], id: &str, undo: Option<&str>) -> Json {
    let mut op = json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false});
    if let Some(undo) = undo { op["compensate"] = json!(undo); }
    let mut c = probe(docs, "step", id, op, "steps", SCRIPT);
    c["bindings"] = json!([{"port":"to","source":{"kind":"context","ref":"qa.to"}},{"port":"message","source":{"kind":"context","ref":"qa.message"}}]);
    c
}
/// go, tell (a notice whose undo is another), hold (the wait under test, whose catch-all exit ends the run), then,
/// for a script that writes, keep (sets done to what seen held), then end. `op` is the script op.
fn image(op: Json, hold: Json, writes: bool) -> Image {
    image_timed(op, hold, writes, 10_000)
}
/// The same, with the script's logic.time_budget_ms at `time_budget`.
fn image_timed(op: Json, hold: Json, writes: bool, time_budget: u64) -> Image {
    let mut docs = compiler_support::base();
    let mut script = compiler_support::probe_capsule(&docs, "script", SCRIPT, Some(op), None);
    script["values"] = json!({"logic.time_budget_ms":time_budget});
    let mut flow = vec![edge(GO, "next", TELL), edge(TELL, "next", HOLD), edge(HOLD, "catch", END)];
    let mut caps = vec![
        probe(&docs, "step", GO, json!({"name":"trigger","on":"call"}), "steps", SCRIPT),
        notify(&docs, TELL, Some(UNDO)), notify(&docs, UNDO, None),
        probe(&docs, "step", HOLD, hold, "steps", SCRIPT),
        probe(&docs, "step", END, json!({"name":"return"}), "steps", SCRIPT),
    ];
    if writes {
        flow.extend([edge(HOLD, "next", KEEP), edge(KEEP, "next", END)]);
        let text = json!({"kind":"text","max_bytes":16,"format":"plain"});
        caps.extend([
            probe(&docs, "step", KEEP, json!({"name":"set","variable":DONE}), "steps", SCRIPT),
            probe(&docs, "variable", SEEN, json!({"name":"variable","value_type":text,"value":"one","lifetime":"session","audience":"shared"}), "steps", SCRIPT),
            probe(&docs, "variable", DONE, json!({"name":"variable","value_type":text,"value":"","lifetime":"session","audience":"shared"}), "steps", SCRIPT),
        ]);
        script["wires"] = json!([{"from":{"capsule":SEEN,"port":"value"},"to":{"capsule":KEEP,"port":"value"}}]);
    } else {
        flow.push(edge(HOLD, "next", END));
    }
    script["flow"] = json!(flow);
    caps.push(script);
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(), c)));
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("invalid fixture: {:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}
fn script(on_retrigger: Option<&str>, max_parallel: Option<u64>) -> Json {
    let mut op = json!({"name":"script","max_effects":4});
    if let Some(on) = on_retrigger { op["on_retrigger"] = json!(on); }
    if let Some(n) = max_parallel { op["max_parallel"] = json!(n); }
    op
}
fn pause(ms: u64) -> Json {
    json!({"name":"wait","duration_ms":ms})
}
fn trigger(at: i64) -> Inputs {
    Inputs::new().at(at).json(TELL, "to", json!("owner")).json(TELL, "message", json!("capsule.menus.default.title"))
        .json(UNDO, "to", json!("owner")).json(UNDO, "message", json!("capsule.menus.default.title"))
}
fn start(session: &mut Session, at: i64) -> Vec<LiveReport> {
    session.live_run(SCRIPT, GO, &trigger(at), "qa.button", None, false).unwrap()
}
fn states(reports: &[LiveReport]) -> Vec<(u64, LiveState)> {
    reports.iter().map(|r| (r.id, r.state.clone())).collect()
}
fn code(failure: &Option<Runtime>) -> Option<&str> {
    match failure { Some(Runtime::Error { code, .. }) => Some(code.as_str()), _ => None }
}
fn shared<'s>(session: &'s Session, variable: &str) -> Option<&'s str> {
    match session.shared(variable) { Some(Runtime::Known(Value::Text(t))) => Some(t.as_str()), _ => None }
}

#[test]
fn a_live_duration_wait_waits_until_the_host_clock_reaches_it_and_hands_its_effect_over_once() {
    let image = self::image(script(None, None), pause(1000), true);
    let mut session = Session::new(&image, "en-GB");
    let first = start(&mut session, AT);
    assert_eq!(states(&first), [(1, LiveState::Waiting)]);
    assert_eq!(first[0].waiting, Some((HOLD.to_string(), AT + 1000)));
    // The notice before the wait reaches the host now, and nothing is committed while the run waits.
    assert_eq!(first[0].effects.iter().map(|e| e.step.as_str()).collect::<Vec<_>>(), [TELL]);
    assert_eq!(shared(&session, DONE), None);
    assert!(session.live_time(AT + 999).unwrap().is_empty(), "not due yet");
    let done = session.live_time(AT + 1000).unwrap();
    assert_eq!(states(&done), [(1, LiveState::Finished)]);
    let run = done[0].run.as_ref().unwrap();
    assert_eq!(run.failure, None, "{run:?}");
    assert_eq!(run.steps, [GO, TELL, HOLD, KEEP, END].map(String::from));
    assert!(run.effects.is_empty(), "the notice was handed over when the run began to wait: {run:?}");
    assert_eq!(shared(&session, DONE), Some("one"));
    assert!(session.live_runs().is_empty());
}

/// The owner's ruling of 23 Nov 2026 (REQ-0010): logic.time_budget_ms counts a run's working time. The recorded clock's
/// advance while a run waits (here a 5 s wait) doesn't count; logic.wait_timeout_ms bounds the wait.
#[test]
fn a_time_budget_counts_a_runs_working_time_not_its_waits() {
    let image = image_timed(script(None, None), pause(5000), true, 100);
    let mut session = Session::new(&image, "en-GB");
    // A run with a 100 ms budget that waits 5 s and works for none of it finishes, recorded ...
    let run = session.run(SCRIPT, GO, &trigger(AT).recorded_until(AT + 5000)).unwrap();
    assert_eq!(run.failure, None, "{run:?}");
    assert_eq!(run.steps, [GO, TELL, HOLD, KEEP, END].map(String::from));
    // ... and live, woken when the host's clock reaches the wait's end.
    let mut live = Session::new(&image, "en-GB");
    start(&mut live, AT);
    let done = live.live_time(AT + 5000).unwrap();
    assert_eq!(states(&done), [(1, LiveState::Finished)]);
    assert_eq!(done[0].run.as_ref().unwrap().failure, None);
    // Work still counts: the step after the wait reads 100 ms of working time and goes on; at 101 ms the run ends with
    // time_budget there, before that step.
    let at = |worked: i64| trigger(AT).clock([AT, AT, AT, AT + 5000 + worked]);
    assert_eq!(session.run(SCRIPT, GO, &at(100)).unwrap().failure, None);
    let over = session.run(SCRIPT, GO, &at(101)).unwrap();
    assert_eq!(code(&over.failure), Some("time_budget"));
    assert_eq!(over.steps, [GO, TELL, HOLD].map(String::from));
}

#[test]
fn a_resumed_run_reads_the_values_it_read_at_its_start() {
    let image = self::image(script(None, None), pause(1000), true);
    let mut session = Session::new(&image, "en-GB");
    start(&mut session, AT);
    // The host changes what the run will copy while it waits: the run still copies what it found (research D4).
    session.keep(SEEN, None, &json!("two")).unwrap();
    let done = session.live_time(AT + 1000).unwrap();
    assert_eq!(done[0].run.as_ref().unwrap().failure, None);
    assert_eq!(shared(&session, DONE), Some("one"));
    assert_eq!(shared(&session, SEEN), Some("two"), "the session's own value stays");
}

#[test]
fn a_live_wait_and_debounce_go_on_from_the_events_the_host_records() {
    let image = self::image(script(None, None), json!({"name":"wait","event":"gesture.press","timeout_ms":5000}), false);
    let mut session = Session::new(&image, "en-GB");
    assert_eq!(start(&mut session, AT)[0].waiting, Some((HOLD.to_string(), AT + 5001)), "it times out after 5000 ms");
    let done = session.live_event("gesture.press", AT + 300, &json!({"capsule":"qa.other"})).unwrap();
    let run = done[0].run.as_ref().unwrap();
    assert_eq!((run.failure.clone(), run.steps.clone()), (None, [GO, TELL, HOLD, END].map(String::from).to_vec()));
    assert_eq!(run.value(HOLD, "capsule"), Some(&Runtime::Known(Value::Ref("qa.other".into()))));

    let image = self::image(script(None, None), json!({"name":"debounce","event":"gesture.press","duration_ms":50,"timeout_ms":5000}), false);
    let mut session = Session::new(&image, "en-GB");
    start(&mut session, AT);
    for (t, capsule) in [(10, "qa.a"), (30, "qa.b")] {
        let waiting = session.live_event("gesture.press", AT + t, &json!({"capsule":capsule})).unwrap();
        assert_eq!(waiting[0].waiting, Some((HOLD.to_string(), AT + t + 50)), "each event restarts the quiet period");
    }
    let done = session.live_time(AT + 80).unwrap();
    let run = done[0].run.as_ref().unwrap();
    assert_eq!(run.failure, None, "{run:?}");
    assert_eq!(run.value(HOLD, "capsule"), Some(&Runtime::Known(Value::Ref("qa.b".into()))));
    // A wait the host's clock passes without its event times out, as a recorded one does.
    let image = self::image(script(None, None), json!({"name":"wait","event":"gesture.press","timeout_ms":100}), false);
    let mut session = Session::new(&image, "en-GB");
    start(&mut session, AT);
    let run = session.live_time(AT + 101).unwrap().remove(0).run.unwrap();
    assert_eq!(run.value(HOLD, "error_code"), Some(&Runtime::Known(Value::Text("timeout".into()))), "its catch exit took it");
}

/// A waiting run is taken again from its start at each event, so the notice it handed over before its wait was counted
/// against notify's rate_limit (core 25: 5 in any 10 s) once per event: the sixth event failed the run rate_limited at a
/// notice it had already handed over once. Its rate window is put back like its throttle windows.
#[test]
fn a_resumed_run_counts_its_handed_notice_once_against_the_rate_limit() {
    let image = self::image(script(None, None), json!({"name":"debounce","event":"gesture.press","duration_ms":50,"timeout_ms":5000}), false);
    let mut session = Session::new(&image, "en-GB");
    start(&mut session, AT);
    for t in 1..=6 {
        let waiting = session.live_event("gesture.press", AT + t * 10, &json!({"capsule":"qa.a"})).unwrap();
        assert_eq!(states(&waiting), [(1, LiveState::Waiting)], "event {t}: {:?}", waiting[0].run);
    }
    let run = session.live_time(AT + 110).unwrap().remove(0).run.unwrap();
    assert_eq!(run.failure, None, "{run:?}");
}

#[test]
fn on_retrigger_queues_drops_restarts_or_runs_in_parallel() {
    // queue (the default): the second trigger waits for the first run, and starts on its own clock when it ends.
    let image = self::image(script(None, None), pause(1000), false);
    let mut session = Session::new(&image, "en-GB");
    start(&mut session, AT);
    assert_eq!(states(&start(&mut session, AT + 10)), [(2, LiveState::Queued)]);
    let next = session.live_time(AT + 1000).unwrap();
    assert_eq!(states(&next), [(1, LiveState::Finished), (2, LiveState::Waiting)]);
    assert_eq!(next[1].waiting, Some((HOLD.to_string(), AT + 2000)));

    // drop: the second trigger is dropped.
    let image = self::image(script(Some("drop"), None), pause(1000), false);
    let mut session = Session::new(&image, "en-GB");
    start(&mut session, AT);
    let dropped = start(&mut session, AT + 10);
    assert_eq!((states(&dropped), code(&dropped[0].reason)), (vec![(2, LiveState::Dropped)], Some("queue_full")));

    // restart: the first run is cancelled, its notice undone, and the second starts.
    let image = self::image(script(Some("restart"), None), pause(1000), true);
    let mut session = Session::new(&image, "en-GB");
    start(&mut session, AT);
    let restarted = start(&mut session, AT + 10);
    assert_eq!(states(&restarted), [(1, LiveState::Cancelled), (2, LiveState::Waiting)]);
    let cancelled = restarted[0].run.as_ref().unwrap();
    assert_eq!(code(&cancelled.failure), Some("cancelled"));
    assert_eq!(cancelled.effects.iter().map(|e| (e.step.as_str(), e.compensation_of())).collect::<Vec<_>>(), [(UNDO, Some(TELL))]);

    // parallel: up to max_parallel at once, then the queue.
    let image = self::image(script(Some("parallel"), Some(2)), pause(1000), false);
    let mut session = Session::new(&image, "en-GB");
    start(&mut session, AT);
    assert_eq!(states(&start(&mut session, AT + 10)), [(2, LiveState::Waiting)]);
    assert_eq!(states(&start(&mut session, AT + 20)), [(3, LiveState::Queued)]);
    assert_eq!(states(&session.live_time(AT + 1000).unwrap()), [(1, LiveState::Finished), (3, LiveState::Waiting)]);
}

#[test]
fn a_recorded_batch_honours_drop_and_restart() {
    let recorded = trigger(AT).recorded_until(AT + 5000);
    let image = self::image(script(Some("drop"), None), pause(1000), false);
    let (done, overflow) = Session::new(&image, "en-GB").run_with_arrivals(SCRIPT, GO, &recorded, 1, &[(GO, recorded.clone())]).unwrap();
    assert_eq!((done.len(), overflow.len(), code(&Some(overflow[0].1.clone()))), (1, 1, Some("queue_full")));

    // restart: the arrival after go cancels the run before its next step; nothing was asked, so nothing is undone.
    let image = self::image(script(Some("restart"), None), pause(1000), false);
    let (done, overflow) = Session::new(&image, "en-GB").run_with_arrivals(SCRIPT, GO, &recorded, 1, &[(GO, recorded.clone())]).unwrap();
    assert!(overflow.is_empty());
    assert_eq!((code(&done[0].1.failure), done[0].1.steps.clone(), done[0].1.effects.len()), (Some("cancelled"), vec![GO.to_string()], 0));
    assert_eq!(done[1].1.failure, None, "{:?}", done[1].1);
}

#[test]
fn cancelling_a_waiting_run_ends_it_cancelled_past_its_catch_with_its_undos_and_no_writes() {
    let image = self::image(script(None, None), pause(1000), true);
    let mut session = Session::new(&image, "en-GB");
    start(&mut session, AT);
    start(&mut session, AT + 10);
    let cancelled = session.live_cancel(1, AT + 20).unwrap();
    // The queued run then starts, at the time of the cancel.
    assert_eq!(states(&cancelled), [(1, LiveState::Cancelled), (2, LiveState::Waiting)]);
    assert_eq!(cancelled[1].waiting, Some((HOLD.to_string(), AT + 1020)));
    let run = cancelled[0].run.as_ref().unwrap();
    assert_eq!(code(&run.failure), Some("cancelled"));
    assert_eq!(run.steps, [GO, TELL, HOLD, UNDO].map(String::from), "the wait's catch-all exit to end is not taken");
    assert_eq!(run.effects.iter().map(|e| e.step.as_str()).collect::<Vec<_>>(), [UNDO], "the notice was handed over before; only its undo now");
    assert_eq!(shared(&session, DONE), None);
    // A queued run is cancelled before it starts; an ended run can't be.
    start(&mut session, AT + 30);
    let unqueued = session.live_cancel(3, AT + 40).unwrap();
    assert_eq!((states(&unqueued), unqueued[0].run.is_none(), code(&unqueued[0].reason)), (vec![(3, LiveState::Cancelled)], true, Some("cancelled")));
    assert_eq!(session.live_cancel(1, AT + 50).unwrap_err().code, "R_LIVE");
}

/// A program of `nodes` constants, each wired to an output, under `values`.
fn program(nodes: usize, values: Json) -> Image {
    let mut docs = compiler_support::base();
    let mut program = compiler_support::probe_capsule(&docs, "program", "qa.meter", Some(json!({"name":"program"})), None);
    let int = json!({"kind":"int","min":0,"max":9,"unit":"count"});
    let mut ports = vec![];
    let mut wires = vec![];
    for i in 0..nodes {
        let id = format!("qa.meter.n{i}");
        let mut c = probe(&docs, "rule", &id, json!({"name":"const","value_type":int,"value":i}), "nodes", "qa.meter");
        c["ports"] = json!([{"name":"out","direction":"out","value_type":int}]);
        docs.push((id.clone(), c));
        ports.push(json!({"name":format!("o{i}"),"direction":"out","value_type":int}));
        wires.push(json!({"from":{"capsule":id,"port":"out"},"to":{"capsule":"qa.meter","port":format!("o{i}")}}));
    }
    program["ports"] = json!(ports);
    program["wires"] = json!(wires);
    program["values"] = values;
    docs.push(("qa.meter".into(), program));
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("invalid fixture: {:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}

#[test]
fn a_program_is_metered_by_its_step_and_time_budgets() {
    let image = program(3, json!({"logic.step_budget":3}));
    assert_eq!(Session::new(&image, "en-GB").evaluate("qa.meter", &Inputs::new()).unwrap().failure, None);
    let image = program(3, json!({"logic.step_budget":2}));
    assert_eq!(code(&Session::new(&image, "en-GB").evaluate("qa.meter", &Inputs::new()).unwrap().failure), Some("step_budget"));
    // One clock reading per node: the third node is read 20 ms on, past a 10 ms budget.
    let image = program(3, json!({"logic.time_budget_ms":10}));
    let late = Inputs::new().at(AT).clock([AT, AT + 5, AT + 20]);
    let evaluation = Session::new(&image, "en-GB").evaluate("qa.meter", &late).unwrap();
    assert_eq!((code(&evaluation.failure), evaluation.nodes), (Some("time_budget"), 2));
}

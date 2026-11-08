// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0025
//! Ticket 1515 acceptance tests: a script's debounce and throttle steps pass gesture.press events as
//! capsuleer-schemas/README.md (the state and time ops) declares them, on the run's recorded clock. Each fixture is
//! go, then the step under test, then a return; the step's start is the run's second clock reading. Events are told
//! apart by their payload's capsule ref, so each test reads which event the step passed.
//!
//! Expected red on main: script.rs refuses both steps ("a debounce step runs in a later stage"), so every run that
//! reaches one fails with refused, not with the payload or timeout asserted here.
use capsule_runtime::{Image, Inputs, Runtime, ScriptRun, Session, Value};
use serde_json::{json, Value as Json};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_793_059_200_000;
const SCRIPT: &str = "qa.burst";
const GO: &str = "qa.burst.go";
const WORK: &str = "qa.burst.work";
const END: &str = "qa.burst.end";
/// The step under test starts here: the run's second clock reading.
const S: i64 = AT + 100;

fn edge(from: &str, to: &str) -> Json {
    json!({"from":from,"exit":"next","to":to})
}
/// go, then a debounce or throttle step with `op`, then a return. The step's outputs come from gesture.press's
/// payload (its capsule ref).
fn image(op: Json) -> Image {
    let mut docs = compiler_support::base();
    let home = || Some(json!({"capsule":SCRIPT,"host":"steps"}));
    let mut script = compiler_support::probe_capsule(&docs, "script", SCRIPT, Some(json!({"name":"script","max_effects":0})), None);
    script["values"] = json!({"logic.time_budget_ms":60000});
    script["flow"] = json!([edge(GO,WORK), edge(WORK,END)]);
    let caps = vec![script,
        compiler_support::probe_capsule(&docs, "step", GO, Some(json!({"name":"trigger","on":"call"})), home()),
        compiler_support::probe_capsule(&docs, "step", WORK, Some(op), home()),
        compiler_support::probe_capsule(&docs, "step", END, Some(json!({"name":"return"})), home())];
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(), c)));
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("invalid fixture: {:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}
fn debounce(duration_ms: u64, timeout_ms: Option<u64>) -> Image {
    let mut op = json!({"name":"debounce","event":"gesture.press","duration_ms":duration_ms});
    if let Some(t) = timeout_ms { op["timeout_ms"] = json!(t); }
    image(op)
}
fn throttle(duration_ms: u64, edge: &str, timeout_ms: u64) -> Image {
    image(json!({"name":"throttle","event":"gesture.press","duration_ms":duration_ms,"edge":edge,"timeout_ms":timeout_ms}))
}

/// A debounce run starting at AT, whose step starts at S and whose recording reaches `horizon`, with these
/// recorded (time, event, capsule ref) arrivals.
fn inputs(at: i64, horizon: i64, events: &[(i64, &str, &str)]) -> Inputs {
    timed(at, at + 100, horizon, events)
}
/// A run starting at `at` whose step starts at `start`, with clock readings that never go backwards.
fn timed(at: i64, start: i64, horizon: i64, events: &[(i64, &str, &str)]) -> Inputs {
    let mut inputs = Inputs::new().at(at).clock(vec![at, start, horizon]);
    for (t, event, capsule) in events {
        inputs = inputs.recorded_event(event, *t, json!({"capsule":capsule}));
    }
    inputs
}
fn press(t: i64, capsule: &'static str) -> (i64, &'static str, &'static str) {
    (t, "gesture.press", capsule)
}
fn run(session: &mut Session, inputs: &Inputs) -> ScriptRun {
    session.run(SCRIPT, GO, inputs).unwrap()
}
/// The capsule ref of the event the step passed; the run took next and returned.
fn passed(run: &ScriptRun) -> &str {
    assert_eq!(run.failure, None, "{run:?}");
    assert_eq!(run.steps, [GO, WORK, END].map(String::from), "{run:?}");
    match run.value(WORK, "capsule") {
        Some(Runtime::Known(Value::Ref(id))) => id,
        other => panic!("the step must keep the event's payload type (a capsule ref), got {other:?}"),
    }
}
fn timed_out(run: &ScriptRun) {
    assert!(matches!(&run.failure, Some(Runtime::Error { code, .. }) if code == "timeout"), "{run:?}");
    assert!(!run.steps.iter().any(|s| s == END), "a timeout must not take next: {run:?}");
}

/// Control, passing on main: the same fixture and recordings with a wait step pass the burst's first event, so the
/// other tests' failures come from the step under test, not the fixture.
#[test]
fn a_wait_on_the_same_fixture_passes_the_first_event() {
    let image = image(json!({"name":"wait","event":"gesture.press","timeout_ms":1000}));
    let input = inputs(AT, S + 200, &[press(S + 10, GO), press(S + 20, WORK), press(S + 30, END)]);
    assert_eq!(passed(&run(&mut Session::new(&image, "en-GB"), &input)), GO);
    timed_out(&run(&mut Session::new(&image, "en-GB"), &timed(AT, S, S + 1001, &[])));
}

#[test]
fn a_burst_of_three_events_debounces_to_the_last() {
    let image = debounce(50, Some(1000));
    let input = inputs(AT, S + 200, &[press(S + 10, GO), press(S + 20, WORK), press(S + 30, END)]);
    assert_eq!(passed(&run(&mut Session::new(&image, "en-GB"), &input)), END);
}

#[test]
fn a_quiet_gap_shorter_than_duration_restarts_the_debounce() {
    let image = debounce(50, Some(1000));
    // 45 ms of quiet is short of 50: the second event restarts the period and is the one passed.
    let input = inputs(AT, S + 200, &[press(S + 10, GO), press(S + 55, END)]);
    assert_eq!(passed(&run(&mut Session::new(&image, "en-GB"), &input)), END);
    // 55 ms of quiet completes the period at S + 60, before the second event: the first is passed.
    let input = inputs(AT, S + 200, &[press(S + 10, GO), press(S + 65, END)]);
    assert_eq!(passed(&run(&mut Session::new(&image, "en-GB"), &input)), GO);
}

#[test]
fn debounce_matches_events_as_a_wait_does() {
    // As wait: an event recorded before the step starts, or of another kind, doesn't count.
    let image = debounce(50, Some(1000));
    let input = inputs(AT, S + 200, &[press(S - 1, WORK), press(S + 10, GO), (S + 20, "gesture.long_press", END)]);
    assert_eq!(passed(&run(&mut Session::new(&image, "en-GB"), &input)), GO);
}

#[test]
fn a_debounce_with_no_event_times_out() {
    let image = debounce(50, Some(100));
    timed_out(&run(&mut Session::new(&image, "en-GB"), &inputs(AT, S + 101, &[])));
    // Without timeout_ms the step uses logic.wait_timeout_ms's catalogue default (10000), as a wait does.
    let image = debounce(50, None);
    timed_out(&run(&mut Session::new(&image, "en-GB"), &inputs(AT, S + 10001, &[])));
}

#[test]
fn a_debounce_whose_quiet_period_ends_after_its_timeout_times_out() {
    // The timeout bounds the whole wait: events keep arriving, so the quiet period would end at S + 140, past S + 100.
    let image = debounce(50, Some(100));
    let input = inputs(AT, S + 200, &[press(S + 10, GO), press(S + 50, WORK), press(S + 90, END)]);
    timed_out(&run(&mut Session::new(&image, "en-GB"), &input));
}

/// Leading throttle, 100 ms windows, three runs of one Session, each starting after the last one ended.
fn leading_runs(session: &mut Session) -> Vec<ScriptRun> {
    [
        timed(AT, AT, AT + 1000, &[press(AT + 110, GO), press(AT + 120, WORK)]),
        timed(AT + 120, AT + 130, AT + 1000, &[press(AT + 140, END), press(AT + 250, WORK)]),
        timed(AT + 250, AT + 260, AT + 1000, &[press(AT + 300, GO), press(AT + 400, END)]),
    ].iter().map(|input| run(session, input)).collect()
}

#[test]
fn a_leading_throttle_passes_the_first_event_per_window_across_runs() {
    let image = throttle(100, "leading", 1000);
    let runs = leading_runs(&mut Session::new(&image, "en-GB"));
    // Run 1 passes the first event (+110), opening a window to +210. Run 2's +140 is in that window and is
    // dropped; +250 passes and opens a window to +350. Run 3's +300 is dropped; +400 passes.
    assert_eq!(runs.iter().map(passed).collect::<Vec<_>>(), [GO, WORK, END]);
    // The window lives with the step in its Session: the same second run in a fresh Session passes +140.
    let alone = timed(AT + 120, AT + 130, AT + 1000, &[press(AT + 140, END), press(AT + 250, WORK)]);
    assert_eq!(passed(&run(&mut Session::new(&image, "en-GB"), &alone)), END);
}

#[test]
fn a_replayed_run_reads_the_throttle_window_it_started_in() {
    let image = throttle(100, "leading", 1000);
    let mut session = Session::new(&image, "en-GB");
    run(&mut session, &timed(AT, AT, AT + 1000, &[press(AT + 110, GO), press(AT + 120, WORK)]));
    let second = run(&mut session, &timed(AT + 120, AT + 130, AT + 1000, &[press(AT + 140, END), press(AT + 250, WORK)]).traced());
    assert_eq!(passed(&second), WORK);
    assert_eq!(Session::replay(&image, second.recording().unwrap()).unwrap(), second);
}

/// Trailing throttle, 100 ms windows, two runs of one Session; the second starts after the first window ended.
fn trailing_runs(session: &mut Session) -> Vec<ScriptRun> {
    [
        timed(AT, AT, AT + 1000, &[press(AT + 110, GO), press(AT + 150, WORK), press(AT + 190, END), press(AT + 250, GO)]),
        timed(AT + 210, AT + 215, AT + 1000, &[press(AT + 220, WORK), press(AT + 240, GO)]),
    ].iter().map(|input| run(session, input)).collect()
}

#[test]
fn a_trailing_throttle_passes_the_latest_event_at_each_window_end_across_runs() {
    let image = throttle(100, "trailing", 1000);
    let runs = trailing_runs(&mut Session::new(&image, "en-GB"));
    // Run 1's window opens at +110 and ends at +210: the latest event in it is +190; +250 is after the window.
    // Run 2's window opens at +220 and ends at +320: the latest is +240.
    assert_eq!(runs.iter().map(passed).collect::<Vec<_>>(), [END, GO]);
}

#[test]
fn a_throttle_with_no_event_times_out() {
    for edge in ["leading", "trailing"] {
        let image = throttle(100, edge, 100);
        timed_out(&run(&mut Session::new(&image, "en-GB"), &inputs(AT, S + 101, &[])));
    }
}

#[test]
fn a_replay_from_the_same_recorded_inputs_repeats_each_result() {
    let image = debounce(50, Some(1000));
    let input = inputs(AT, S + 200, &[press(S + 10, GO), press(S + 20, WORK), press(S + 30, END)]);
    let once = run(&mut Session::new(&image, "en-GB"), &input);
    let again = run(&mut Session::new(&image, "en-GB"), &input);
    assert_eq!(passed(&once), END);
    assert_eq!(format!("{once:?}"), format!("{again:?}"));
    for (image, runs) in [(throttle(100, "leading", 1000), leading_runs as fn(&mut Session) -> Vec<ScriptRun>),
        (throttle(100, "trailing", 1000), trailing_runs)] {
        let once = runs(&mut Session::new(&image, "en-GB"));
        let again = runs(&mut Session::new(&image, "en-GB"));
        assert!(once.iter().all(|r| r.failure.is_none()), "{once:?}");
        assert_eq!(format!("{once:?}"), format!("{again:?}"));
    }
}

#[test]
fn an_event_at_the_window_end_starts_the_next_window() {
    let image = debounce(50, Some(1000));
    let input = inputs(AT, S + 200, &[press(S + 10, GO), press(S + 60, END)]);
    assert_eq!(passed(&run(&mut Session::new(&image, "en-GB"), &input)), GO);
    let image = throttle(100, "trailing", 1000);
    let input = inputs(AT, S + 300, &[press(S + 10, GO), press(S + 110, END)]);
    assert_eq!(passed(&run(&mut Session::new(&image, "en-GB"), &input)), GO);
}

#[test]
fn an_unfinished_quiet_period_is_unknown_not_a_pass() {
    let image = debounce(50, Some(1000));
    let input = inputs(AT, S + 20, &[press(S + 10, GO)]);
    let result = run(&mut Session::new(&image, "en-GB"), &input);
    assert!(result.failure.is_some(), "{result:?}");
    assert!(!result.steps.iter().any(|s| s == END), "{result:?}");
}

/// The same callee step reached through different caller, use-site and lifted-item paths.
fn instanced_throttle(edge_name: &str, each: bool) -> Image {
    let mut docs = compiler_support::base();
    let home = |owner: &str| Some(json!({"capsule":owner,"host":"steps"}));
    let reference = json!({"kind":"ref","to":"capsule"});
    let mut callee = compiler_support::probe_capsule(&docs,"script",SCRIPT,
        Some(json!({"name":"script","max_effects":0})),None);
    callee["ports"] = json!([{"name":"item","direction":"in","value_type":{"kind":"bool"}},
        {"name":"captured","direction":"out","value_type":reference}]);
    callee["flow"] = json!([edge(GO,WORK),edge(WORK,END)]);
    callee["wires"] = json!([{"from":{"capsule":WORK,"port":"capsule"},
        "to":{"capsule":END,"port":"captured"}}]);
    let mut caps = vec![callee,
        compiler_support::probe_capsule(&docs,"step",GO,Some(json!({"name":"trigger","on":"call"})),home(SCRIPT)),
        compiler_support::probe_capsule(&docs,"step",WORK,Some(json!({"name":"throttle","event":"gesture.press",
            "duration_ms":100,"edge":edge_name,"timeout_ms":1000})),home(SCRIPT)),
        compiler_support::probe_capsule(&docs,"step",END,Some(json!({"name":"return"})),home(SCRIPT))];
    for (owner, calls) in [("qa.first",vec!["call"]),("qa.second",vec!["call"]),("qa.pair",vec!["left","right"])] {
        let trigger = format!("{owner}.go");
        let end = format!("{owner}.end");
        let mut script = compiler_support::probe_capsule(&docs,"script",owner,
            Some(json!({"name":"script","max_effects":0})),None);
        let mut flow = vec![];
        let mut from = trigger.clone();
        for suffix in calls {
            let id = format!("{owner}.{suffix}");
            flow.push(edge(&from,&id));
            from = id.clone();
            let mut call = compiler_support::probe_capsule(&docs,"use",&id,
                Some(json!({"name":"use","component":SCRIPT,"revision":1})),home(owner));
            if each { call["logic"]["op"]["each"] = json!(true); call["logic"]["op"]["max_items"] = json!(2); }
            call["bindings"] = json!([{"port":"item","source":{"kind":"context","ref":"example.input"}}]);
            caps.push(call);
        }
        flow.push(edge(&from,&end));
        script["flow"] = json!(flow);
        caps.extend([script,
            compiler_support::probe_capsule(&docs,"step",&trigger,Some(json!({"name":"trigger","on":"call"})),home(owner)),
            compiler_support::probe_capsule(&docs,"step",&end,Some(json!({"name":"return"})),home(owner))]);
    }
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("invalid instance fixture: {:?}",compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}

fn instance_inputs(at: i64, events: &[(i64,&str,&str)]) -> Inputs {
    let mut inputs = Inputs::new().at(at).clock([at;20]);
    for (time,event,capsule) in events { inputs = inputs.recorded_event(event,*time,json!({"capsule":capsule})); }
    // Proves a full timeout if a matching event is suppressed, without advancing successful steps' readings.
    inputs.recorded_event("gesture.long_press",at+5000,json!({"capsule":GO}))
}
fn call_capture<'a>(run: &'a ScriptRun, call: &str) -> &'a Runtime {
    assert_eq!(run.failure,None,"{run:?}");
    run.value(call,"captured").unwrap()
}
fn known_ref(id: &str) -> Json { json!({"state":"known","value":id}) }
fn call_run(session: &mut Session, owner: &str, inputs: &Inputs) -> ScriptRun {
    session.run(owner,&format!("{owner}.go"),inputs).unwrap()
}

#[test]
fn separate_callers_keep_their_own_throttle_windows() {
    let image = instanced_throttle("leading",false);
    let mut session = Session::new(&image,"en-GB");
    let first = instance_inputs(AT,&[press(AT+10,GO)]).json("qa.first.call","item",json!(true));
    assert_eq!(call_capture(&call_run(&mut session,"qa.first",&first),"qa.first.call").to_json(),known_ref(GO));
    let second = instance_inputs(AT+20,&[press(AT+30,END)]).json("qa.second.call","item",json!(true));
    let fresh = call_run(&mut Session::new(&image,"en-GB"),"qa.second",&second);
    assert_eq!(call_capture(&fresh,"qa.second.call").to_json(),known_ref(END));
    assert_eq!(call_capture(&call_run(&mut session,"qa.second",&second),"qa.second.call").to_json(),known_ref(END));
    let later = instance_inputs(AT+40,&[press(AT+50,GO),press(AT+120,WORK)]).json("qa.first.call","item",json!(true));
    assert_eq!(call_capture(&call_run(&mut session,"qa.first",&later),"qa.first.call").to_json(),known_ref(WORK));
    assert_eq!(call_capture(&call_run(&mut Session::new(&image,"en-GB"),"qa.first",&later),"qa.first.call").to_json(),known_ref(GO));
}

#[test]
fn separate_use_sites_keep_their_own_throttle_windows() {
    for edge in ["leading","trailing"] {
        let image = instanced_throttle(edge,false);
        let mut session = Session::new(&image,"en-GB");
        let second_at = if edge == "leading" { AT+20 } else { AT+120 };
        let input = instance_inputs(AT,&[press(AT+10,GO),press(second_at,END)])
            .json("qa.pair.left","item",json!(true)).json("qa.pair.right","item",json!(true));
        let result = call_run(&mut session,"qa.pair",&input);
        assert_eq!(call_capture(&result,"qa.pair.left").to_json(),known_ref(GO));
        assert_eq!(call_capture(&result,"qa.pair.right").to_json(),known_ref(END));
        let replay = call_run(&mut Session::new(&image,"en-GB"),"qa.pair",&input);
        assert_eq!(result,replay);
    }
}

#[test]
fn lifted_each_items_keep_their_own_throttle_windows_across_runs() {
    for edge in ["leading","trailing"] {
        let image = instanced_throttle(edge,true);
        let mut session = Session::new(&image,"en-GB");
        let second_at = if edge == "leading" { AT+20 } else { AT+120 };
        let input = instance_inputs(AT,&[press(AT+10,GO),press(second_at,END)])
            .json("qa.first.call","item",json!([true,false]));
        let result = call_run(&mut session,"qa.first",&input);
        assert_eq!(call_capture(&result,"qa.first.call").to_json(),json!({"state":"known","value":[GO,END]}));
        let mut replay = Session::new(&image,"en-GB");
        assert_eq!(result,call_run(&mut replay,"qa.first",&input));
        if edge == "leading" {
            let later = instance_inputs(AT+30,&[press(AT+40,GO),press(AT+50,GO),press(AT+115,WORK),
                press(AT+116,GO),press(AT+130,END)]).json("qa.first.call","item",json!([true,false]));
            let result = call_run(&mut session,"qa.first",&later);
            assert_eq!(call_capture(&result,"qa.first.call").to_json(),json!({"state":"known","value":[WORK,END]}));
            assert_eq!(result,call_run(&mut replay,"qa.first",&later));
            let fresh = call_run(&mut Session::new(&image,"en-GB"),"qa.first",&later);
            assert_eq!(call_capture(&fresh,"qa.first.call").to_json(),json!({"state":"known","value":[GO,GO]}));
        }
    }
}

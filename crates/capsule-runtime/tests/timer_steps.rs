// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0025
//! Ticket 1276 acceptance tests: a script's timer_start and timer_cancel steps drive its own timer rule through the
//! timer's start and stop inputs (capsuleer-schemas/README.md, the state and time ops). The timer's due output is
//! read by the script's return, so each run reports whether the timer is due at that run's recorded time; the
//! timer's state lasts across runs of one Session, as a stateful rule's does. Waking a script when a timer comes due
//! is the run queue's job and out of scope: these tests look at due on runs the host starts.
//!
//! Expected red on main: script.rs refuses both steps ("a timer_start step runs in a later stage"), so every run
//! that takes one fails with refused before the timer is touched.
use capsule_runtime::{Image, Inputs, Runtime, ScriptRun, Session, Value};
use serde_json::{json, Value as Json};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_793_059_200_000;
const SCRIPT: &str = "qa.tick";
const GO: &str = "qa.tick.go";
const PICK: &str = "qa.tick.pick";
const START: &str = "qa.tick.start";
const AGAIN: &str = "qa.tick.again";
const CANCEL: &str = "qa.tick.cancel";
const END: &str = "qa.tick.end";
const RECOVER: &str = "qa.tick.recover";
const TIMER: &str = "qa.tick.timer";

fn probe(docs: &[(String, Json)], ty: &str, id: &str, op: Json) -> Json {
    compiler_support::probe_capsule(docs, ty, id, Some(op), (ty != "script").then(|| json!({"capsule":SCRIPT,"host":"steps"})))
}
fn edge(from: &str, exit: &str, to: &str) -> Json {
    json!({"from":from,"exit":exit,"to":to})
}
fn binding(port: &str) -> Json {
    json!({"port":port,"source":{"kind":"context","ref":format!("qa.{port}")}})
}
fn compiled(docs: &[(String, Json)]) -> Image {
    let bytes = compiler_support::emit(docs).unwrap_or_else(|r| panic!("{:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}

/// go, then a branch: then starts the timer, then a second branch cancels it or not; else starts nothing. Every
/// path ends on the return, which reads the timer's due as the script's output.
fn ticking(duration_ms: u64, repeat: bool) -> Image {
    let mut docs = compiler_support::base();
    let mut script = probe(&docs, "script", SCRIPT, json!({"name":"script","max_effects":0}));
    script["ports"] = json!([{"name":"due","direction":"out","value_type":{"kind":"signal"}}]);
    script["flow"] = json!([edge(GO,"next",PICK), edge(PICK,"then",START), edge(PICK,"else",END), edge(START,"next",AGAIN),
        edge(AGAIN,"then",CANCEL), edge(AGAIN,"else",END), edge(CANCEL,"next",END)]);
    script["wires"] = json!([{"from":{"capsule":START,"port":"started"},"to":{"capsule":TIMER,"port":"start"}},
        {"from":{"capsule":TIMER,"port":"due"},"to":{"capsule":END,"port":"due"}}]);
    let mut pick = probe(&docs, "step", PICK, json!({"name":"branch"}));
    pick["bindings"] = json!([binding("when")]);
    let mut again = probe(&docs, "step", AGAIN, json!({"name":"branch"}));
    again["bindings"] = json!([binding("when")]);
    let caps = vec![script, pick, again,
        probe(&docs, "step", GO, json!({"name":"trigger","on":"call"})),
        probe(&docs, "step", START, json!({"name":"timer_start","timer":TIMER})),
        probe(&docs, "step", CANCEL, json!({"name":"timer_cancel","timer":TIMER})),
        probe(&docs, "step", END, json!({"name":"return"})),
        probe(&docs, "rule", TIMER, json!({"name":"timer","duration_ms":duration_ms,"repeat":repeat}))];
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(), c)));
    compiled(&docs)
}

/// What a run does at `at` after `offset` ms: start the timer or not, then cancel it or not.
#[derive(Clone, Copy)]
enum Act { Look, Start, StartCancel }

fn act(session: &mut Session, offset: i64, act: Act) -> ScriptRun {
    let (start, cancel) = match act { Act::Look => (false, false), Act::Start => (true, false), Act::StartCancel => (true, true) };
    let inputs = Inputs::new().at(AT + offset).json(PICK, "when", json!(start)).json(AGAIN, "when", json!(cancel));
    let run = session.run(SCRIPT, GO, &inputs).unwrap();
    assert_eq!(run.failure, None, "at +{offset}: {:?}", run.steps);
    let path: &[&str] = match act { Act::Look => &[GO, PICK, END], Act::Start => &[GO, PICK, START, AGAIN, END],
        Act::StartCancel => &[GO, PICK, START, AGAIN, CANCEL, END] };
    assert_eq!(run.steps, path.iter().map(|s| s.to_string()).collect::<Vec<_>>(), "at +{offset}");
    run
}
fn due(run: &ScriptRun) -> bool {
    matches!(run.outputs.get("due"), Some(Runtime::Known(Value::Signal)))
}
/// Runs each (offset, act) in order on one Session and gives whether the timer was due on each.
fn timeline(image: &Image, acts: &[(i64, Act)]) -> Vec<bool> {
    let mut session = Session::new(image, "en-GB");
    acts.iter().map(|(offset, a)| due(&act(&mut session, *offset, *a))).collect()
}

#[test]
fn a_started_timer_is_due_one_duration_later_on_the_recorded_clock() {
    let image = ticking(100, false);
    // Started at +0: not due at its start or a millisecond early, due at +100, and a one-shot isn't due again.
    let seen = timeline(&image, &[(0, Act::Start), (99, Act::Look), (100, Act::Look), (200, Act::Look), (300, Act::Look)]);
    assert_eq!(seen, [false, false, true, false, false]);
    // Without a start the timer never runs.
    assert_eq!(timeline(&image, &[(0, Act::Look), (100, Act::Look), (1000, Act::Look)]), [false, false, false]);
}

#[test]
fn a_cancelled_timer_never_comes_due() {
    let image = ticking(100, false);
    let seen = timeline(&image, &[(0, Act::StartCancel), (100, Act::Look), (250, Act::Look), (10_000, Act::Look)]);
    assert_eq!(seen, [false, false, false, false]);
    // A cancelled repeating timer doesn't come due either.
    let image = ticking(100, true);
    let seen = timeline(&image, &[(0, Act::Start), (100, Act::Look), (150, Act::StartCancel), (200, Act::Look), (300, Act::Look)]);
    assert_eq!(seen, [false, true, false, false, false]);
}

#[test]
fn a_timer_started_again_after_a_cancel_is_due_one_duration_after_the_restart() {
    let image = ticking(100, false);
    // Cancelled at +0, started again at +50: not due at +100 (the cancelled start), due at +150.
    let seen = timeline(&image, &[(0, Act::StartCancel), (50, Act::Start), (100, Act::Look), (149, Act::Look), (150, Act::Look)]);
    assert_eq!(seen, [false, false, false, false, true]);
}

#[test]
fn a_second_start_on_a_running_repeating_timer_acts_as_a_start_signal_does() {
    // A start signal runs only a stopped timer (ops.rs, the timer op); reset, not start, restarts a running count.
    // So a second timer_start at +130 keeps the period from the first start: due at +200 and +300, not +230.
    let image = ticking(100, true);
    let seen = timeline(&image, &[(0, Act::Start), (100, Act::Look), (130, Act::Start), (199, Act::Look), (200, Act::Look),
        (230, Act::Look), (300, Act::Look)]);
    assert_eq!(seen, [false, true, false, false, true, false, true]);
    // After a cancel, a start runs it again on a new period: cancelled at +150, started at +170, due at +270 and +370.
    // Each start or cancel run falls where nothing is due, so only the looks report due.
    let seen = timeline(&image, &[(0, Act::Start), (100, Act::Look), (150, Act::StartCancel), (170, Act::Start),
        (200, Act::Look), (269, Act::Look), (270, Act::Look), (370, Act::Look)]);
    assert_eq!(seen, [false, true, false, false, false, false, true, true]);
}

/// go then the start, whose catch leads to RECOVER when `caught`; the timer's due time is past the timestamp range.
fn overflowing(caught: bool) -> Image {
    let mut docs = compiler_support::base();
    let mut script = probe(&docs, "script", SCRIPT, json!({"name":"script","max_effects":0}));
    let mut flow = vec![edge(GO,"next",START), edge(START,"next",END)];
    let mut caps = vec![probe(&docs, "step", GO, json!({"name":"trigger","on":"call"})),
        probe(&docs, "step", START, json!({"name":"timer_start","timer":TIMER})),
        probe(&docs, "step", END, json!({"name":"return"})),
        probe(&docs, "rule", TIMER, json!({"name":"timer","duration_ms":9_007_199_254_740_991u64,"repeat":false}))];
    if caught {
        flow.push(json!({"from":START,"exit":"catch","codes":["overflow"],"to":RECOVER}));
        caps.push(probe(&docs, "step", RECOVER, json!({"name":"return"})));
    }
    script["flow"] = json!(flow);
    script["wires"] = json!([{"from":{"capsule":START,"port":"started"},"to":{"capsule":TIMER,"port":"start"}}]);
    caps.push(script);
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(), c)));
    compiled(&docs)
}

#[test]
fn an_error_the_timer_reports_takes_the_start_steps_catch_or_fails_the_run() {
    let inputs = Inputs::new().at(AT);
    // No catch: the timer's overflow ends the run with its code at the start step.
    let run = Session::new(&overflowing(false), "en-GB").run(SCRIPT, GO, &inputs).unwrap();
    assert!(matches!(&run.failure, Some(Runtime::Error { code, .. }) if code == "overflow"), "{:?}", run.failure);
    assert_eq!(run.steps, [GO, START].map(String::from));
    // A catch for it: the run recovers there, with the timer's code on the step's error_code.
    let run = Session::new(&overflowing(true), "en-GB").run(SCRIPT, GO, &inputs).unwrap();
    assert_eq!(run.failure, None, "{:?}", run.steps);
    assert_eq!(run.steps, [GO, START, RECOVER].map(String::from));
    assert_eq!(run.value(START, "error_code"), Some(&Runtime::Known(Value::Text("overflow".into()))));
}

/// script-tests.json's review_4 starts lifetimes.run (state-and-time.json), whose second step is a timer_start.
#[test]
fn the_corpus_lifetimes_run_script_runs_past_its_timer_start() {
    let bytes = capsule_compiler::emit(&capsule_compiler::Options::default()).expect("the valid corpus emits");
    let image = Image::load(&bytes).unwrap();
    let inputs = Inputs::new().at(AT);
    let run = Session::new(&image, "en-GB").run("lifetimes.run", "lifetimes.run.start", &inputs).unwrap();
    // The steps after the wait belong to other tickets; this one needs the run to leave the timer_start by next.
    assert_eq!(run.steps.get(..3), Some(&["lifetimes.run.start", "lifetimes.run.timer_start", "lifetimes.run.wait"].map(String::from)[..]),
        "{:?} {:?}", run.steps, run.failure);
    assert!(!matches!(&run.failure, Some(Runtime::Error { reason, .. }) if reason.contains("timer_start")), "{:?}", run.failure);
}

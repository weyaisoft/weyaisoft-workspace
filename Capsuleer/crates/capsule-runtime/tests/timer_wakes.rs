// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0040 IMP-0011
//! Goal 28d: a timer trigger wakes its script when the script's timer comes due. The run takes the timer's due, so it is
//! refused before the due time, after the timer has stopped, or without a recorded time; a repeating timer stays on the
//! period it started on however late the wake. The script's timer is a lasting value the host keeps (lifetime device),
//! so a new Session given it wakes on the same due time. Beside them, time_between gives the time left from one
//! timestamp until another, zero once it has passed.
use capsule_runtime::{Image, Inputs, Runtime, ScriptRun, Session, Value};
use serde_json::{json, Value as Json};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_793_059_200_000;
const SCRIPT: &str = "qa.brew";
const GO: &str = "qa.brew.go";
const WOKE: &str = "qa.brew.woke";
const TIMER: &str = "qa.brew.timer";
const CUPS: &str = "qa.brew.cups";
const STEEP: i64 = 60_000;

fn probe(docs: &[(String, Json)], ty: &str, id: &str, op: Json) -> Json {
    compiler_support::probe_capsule(docs, ty, id, Some(op), (ty != "script").then(|| json!({"capsule":SCRIPT,"host":"steps"})))
}
fn port(name: &str, direction: &str, value_type: Json) -> Json {
    json!({"name":name,"direction":direction,"value_type":value_type})
}
fn wire(from: &str, output: &str, to: &str, input: &str) -> Json {
    json!({"from":{"capsule":from,"port":output},"to":{"capsule":to,"port":input}})
}
fn edge(from: &str, to: &str) -> Json {
    json!({"from":from,"exit":"next","to":to})
}

/// go starts the timer; woke, the timer trigger, adds one to the shared cups. Either way the return gives left: the
/// time from the run's clock to AT + STEEP, by time_between.
fn brewing(repeat: bool) -> Image {
    let mut docs = compiler_support::base();
    let count = json!({"kind":"decimal","unit":"count"});
    let (stamp, duration) = (json!({"kind":"timestamp"}), json!({"kind":"duration","min_ms":0,"max_ms":86_400_000}));
    let mut script = probe(&docs, "script", SCRIPT, json!({"name":"script","max_effects":0}));
    script["ports"] = json!([port("left", "out", duration.clone())]);
    script["flow"] = json!([edge(GO, "qa.brew.start"), edge("qa.brew.start", "qa.brew.end"), edge(WOKE, "qa.brew.pour"),
        edge("qa.brew.pour", "qa.brew.end")]);
    script["wires"] = json!([wire("qa.brew.start", "started", TIMER, "start"),
        wire(CUPS, "value", "qa.brew.plus", "a"), wire("qa.brew.one", "out", "qa.brew.plus", "b"), wire("qa.brew.plus", "out", "qa.brew.pour", "value"),
        wire("qa.brew.now", "out", "qa.brew.left", "from"), wire("qa.brew.ready", "out", "qa.brew.left", "to"), wire("qa.brew.left", "out", "qa.brew.end", "left")]);
    let mut cups = probe(&docs, "variable", CUPS, json!({"name":"variable","value_type":count,"value":"0","audience":"shared","lifetime":"session"}));
    cups["ports"] = json!([port("value", "out", count.clone())]);
    let mut plus = probe(&docs, "rule", "qa.brew.plus", json!({"name":"math","fn":"add"}));
    plus["ports"] = json!([port("a", "in", count.clone()), port("b", "in", count.clone()), port("out", "out", count.clone())]);
    let mut one = probe(&docs, "rule", "qa.brew.one", json!({"name":"const","value_type":count,"value":"1"}));
    one["ports"] = json!([port("out", "out", count.clone())]);
    let mut now = probe(&docs, "rule", "qa.brew.now", json!({"name":"clock"}));
    now["ports"] = json!([port("out", "out", stamp.clone())]);
    let mut ready = probe(&docs, "rule", "qa.brew.ready", json!({"name":"const","value_type":stamp,"value":AT + STEEP}));
    ready["ports"] = json!([port("out", "out", stamp.clone())]);
    let mut left = probe(&docs, "rule", "qa.brew.left", json!({"name":"time_between"}));
    left["ports"] = json!([port("from", "in", stamp.clone()), port("to", "in", stamp), port("out", "out", duration)]);
    let caps = vec![script, cups, plus, one, now, ready, left,
        probe(&docs, "step", GO, json!({"name":"trigger","on":"call"})),
        probe(&docs, "step", WOKE, json!({"name":"trigger","on":"timer","ref":TIMER})),
        probe(&docs, "step", "qa.brew.start", json!({"name":"timer_start","timer":TIMER})),
        probe(&docs, "step", "qa.brew.pour", json!({"name":"set","variable":CUPS})),
        probe(&docs, "step", "qa.brew.end", json!({"name":"return"})),
        probe(&docs, "rule", TIMER, json!({"name":"timer","duration_ms":STEEP,"repeat":repeat}))];
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(), c)));
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("{:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}

fn start(session: &mut Session, at: i64) -> ScriptRun {
    let run = session.run(SCRIPT, GO, &Inputs::new().at(at)).unwrap();
    assert_eq!(run.failure, None, "{:?}", run.steps);
    run
}
/// A wake at `at`: the run's steps, or the refusal's code and message.
fn wake(session: &mut Session, at: i64) -> Result<Vec<String>, (String, String)> {
    session.run(SCRIPT, WOKE, &Inputs::new().at(at)).map(|run| { assert_eq!(run.failure, None, "{:?}", run.steps); run.steps })
        .map_err(|r| (r.code.to_string(), r.message))
}
fn cups(session: &Session) -> Option<Json> {
    session.shared(CUPS).map(Runtime::to_json)
}
/// The timer's lasting entry, as the host reads it: (lifetime, value).
fn kept_timer(session: &Session) -> Option<(String, Json)> {
    session.lasting().into_iter().find(|l| l.variable == TIMER).map(|l| { assert_eq!(l.instance, None); (l.lifetime.to_string(), l.value.to_json()) })
}
fn refused_because(result: Result<Vec<String>, (String, String)>, reason: &str) {
    let (code, message) = result.expect_err("the wake is refused");
    assert_eq!(code, "R_TIMER");
    assert!(message.contains(reason), "{message}");
}

#[test]
fn a_timer_trigger_runs_its_script_once_its_timer_comes_due() {
    let image = brewing(false);
    let mut session = Session::new(&image, "en-GB");
    refused_because(wake(&mut session, AT), "it isn't running");
    start(&mut session, AT);
    // A millisecond early, or with no recorded time, nothing runs and the timer stays as it was.
    refused_because(wake(&mut session, AT + STEEP - 1), &format!("it isn't due until {}", AT + STEEP));
    refused_because(session.run(SCRIPT, WOKE, &Inputs::new()).map(|r| r.steps).map_err(|r| (r.code.to_string(), r.message)), "no recorded time");
    assert_eq!(cups(&session), None);
    assert_eq!(wake(&mut session, AT + STEEP).unwrap(), [WOKE, "qa.brew.pour", "qa.brew.end"]);
    assert_eq!(cups(&session), Some(json!({"state":"known","value":"1"})));
    // The run took the one-shot timer's due, so it has stopped and wakes nothing again.
    refused_because(wake(&mut session, AT + STEEP + 1), "it isn't running");
    assert_eq!(kept_timer(&session), Some(("device".into(), Json::Null)));
}

#[test]
fn a_late_wake_takes_one_due_and_a_repeating_timer_keeps_its_period() {
    let image = brewing(true);
    let mut session = Session::new(&image, "en-GB");
    start(&mut session, AT);
    // Woken half a second late, it is next due one period after the due time it passed, not after the wake.
    wake(&mut session, AT + STEEP + 500).unwrap();
    assert_eq!(kept_timer(&session), Some(("device".into(), json!(AT + 2 * STEEP))));
    refused_because(wake(&mut session, AT + 2 * STEEP - 1), "it isn't due");
    wake(&mut session, AT + 2 * STEEP).unwrap();
    assert_eq!(cups(&session), Some(json!({"state":"known","value":"2"})));
    // Woken after several periods, it fires once and moves to the next point on its period.
    wake(&mut session, AT + 5 * STEEP + 10).unwrap();
    assert_eq!(kept_timer(&session), Some(("device".into(), json!(AT + 6 * STEEP))));
    assert_eq!(cups(&session), Some(json!({"state":"known","value":"3"})));
}

#[test]
fn a_kept_timer_wakes_on_its_due_time_in_a_new_session() {
    let image = brewing(false);
    let mut first = Session::new(&image, "en-GB");
    assert_eq!(kept_timer(&first), None, "a timer no run has started isn't kept");
    start(&mut first, AT);
    assert_eq!(kept_timer(&first), Some(("device".into(), json!(AT + STEEP))));
    // A new Session (a store refresh, Hide or Restore, a reload) given what the host kept keeps the same phase.
    let mut second = Session::new(&image, "en-GB");
    second.keep(TIMER, None, &json!(AT + STEEP)).unwrap();
    refused_because(wake(&mut second, AT + STEEP - 1), "it isn't due");
    wake(&mut second, AT + STEEP).unwrap();
    assert_eq!(kept_timer(&second), Some(("device".into(), Json::Null)));
    // One kept as stopped wakes nothing; neither does one the host forgot, which is no longer kept at all.
    let mut third = Session::new(&image, "en-GB");
    third.keep(TIMER, None, &Json::Null).unwrap();
    refused_because(wake(&mut third, AT + STEEP), "it isn't running");
    third.keep(TIMER, None, &json!(AT + STEEP)).unwrap();
    third.forget_lasting(TIMER, None);
    refused_because(wake(&mut third, AT + STEEP), "it isn't running");
    assert_eq!(kept_timer(&third), None);
    // A kept value that isn't a due time, or that names an instance, is refused.
    assert_eq!(third.keep(TIMER, None, &json!("soon")).unwrap_err().code, "R_KEPT");
    assert_eq!(third.keep(TIMER, Some("a"), &json!(AT)).unwrap_err().code, "R_KEPT");
}

#[test]
fn time_between_gives_the_time_left_until_a_timestamp_and_zero_once_it_has_passed() {
    let image = brewing(false);
    let mut session = Session::new(&image, "en-GB");
    assert_eq!(start(&mut session, AT).outputs["left"], Runtime::Known(Value::Duration(STEEP)));
    let late = session.run(SCRIPT, WOKE, &Inputs::new().at(AT + STEEP + 500)).unwrap();
    assert_eq!(late.outputs["left"], Runtime::Known(Value::Duration(0)), "zero once the clock is past it");
}

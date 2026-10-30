// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0026
//! Ticket 1278 acceptance tests: the test-capsule runner (ticket 1264, Session::run_test) passes a test's recording
//! into the run's inputs, as a host's recording reaches Session::run (crates/capsule-runtime/src/lib.rs, Inputs).
//!
//! The spec pins this declaration layout, mirroring Inputs (the implementation may rename fields only with the
//! lead's agreement, keeping these behaviours):
//! - `test.recording`: `{ "at": start ms, "clock": [ms per step, optional], "events": [{ "event", "at", "payload" }] }`;
//! - `test.effects.responses[i].at`: the time that stub's completion arrives, through the recorded-completion path.
//!
//! Expected red on main: test.schema.json has no `recording` and no stub `at`, so the fixtures below are refused by
//! the compiler (additionalProperties), and the fixture helper panics with "invalid acceptance fixture". The control
//! without a recording passes on main: it is the behaviour the recording replaces.
use capsule_runtime::{Image, Session};
use serde_json::{json, Value as Json};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const START: i64 = 1_793_059_200_000;
const SCRIPT: &str = "qa.rec";
const TEST: &str = "qa.rec_test";
const GO: &str = "qa.rec.go";
const WAIT: &str = "qa.rec.wait";
const SEND: &str = "qa.rec.send";
const END: &str = "qa.rec.end";

fn capsule(docs: &[(String, Json)], ty: &str, id: &str, op: Option<Json>, home: Option<&str>) -> Json {
    compiler_support::probe_capsule(docs, ty, id, op, home.map(|c| json!({"capsule":c,"host":"steps"})))
}
fn edge(from: &str, to: &str) -> Json { json!({"from":from,"exit":"next","to":to}) }
fn binding(port: &str) -> Json { json!({"port":port,"source":{"kind":"context","ref":format!("example.{port}")}}) }

/// go, then a wait for gesture.press (deadline 100 ms), then a notify effect (deadline 50 ms), then return. The test
/// expects every step to succeed; `recording` and the stub's completion time (`completed`) are what each case varies.
fn image(recording: Option<Json>, completed: Option<i64>) -> Image {
    image_times(recording, completed.map(|at| json!(at)), false)
}
/// With `spelled`, the image keeps the test's declaration as written: emission canonicalises whole floats to
/// integers, so only the whole-number spelling test needs the source form.
fn image_times(recording: Option<Json>, completed: Option<Json>, spelled: bool) -> Image {
    let mut docs = compiler_support::base();
    let mut script = capsule(&docs, "script", SCRIPT, Some(json!({"name":"script","max_effects":1})), None);
    script["flow"] = json!([edge(GO,WAIT), edge(WAIT,SEND), edge(SEND,END)]);
    let mut send = capsule(&docs, "step", SEND, Some(json!({"name":"effect","action":"notify","moves_money":false,
        "needs_approval":false,"timeout_ms":50})), Some(SCRIPT));
    send["bindings"] = json!([binding("to"), binding("message")]);
    let mut response = json!({"capsule":SEND,"outputs":{},"exit":"next","error_code":null});
    if let Some(at) = completed { response["at"] = json!(at); }
    let mut test = capsule(&docs, "test", TEST, None, None);
    test["test"] = json!({"target":{"capsule":SCRIPT,"revision":1},"mode":"isolated","inputs":{},
        "bindings":[{"capsule":SEND,"port":"to","value":"ann"},{"capsule":SEND,"port":"message","value":"type.trace"}],
        "triggers":[{"capsule":GO,"payload":{}}],
        "expect":{"exits":[{"capsule":GO,"exit":"next"},{"capsule":WAIT,"exit":"next"},{"capsule":SEND,"exit":"next"},
            {"capsule":END,"exit":null}]},
        "effects":{"mode":"stub","responses":[response]}});
    if let Some(recording) = recording { test["test"]["recording"] = recording; }
    let declaration = test["test"].clone();
    let caps = vec![script, send, test,
        capsule(&docs, "step", GO, Some(json!({"name":"trigger","on":"call"})), Some(SCRIPT)),
        capsule(&docs, "step", WAIT, Some(json!({"name":"wait","event":"gesture.press","timeout_ms":100})), Some(SCRIPT)),
        capsule(&docs, "step", END, Some(json!({"name":"return"})), Some(SCRIPT))];
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(), c)));
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("invalid acceptance fixture: {:?}", compiler_support::reasons(&r)));
    if !spelled { return Image::load(&bytes).expect("acceptance image loads"); }
    let mut image: Json = serde_json::from_slice(&bytes).unwrap();
    image["capsules"][TEST]["declaration"]["test"] = declaration;
    Image::load(&serde_json::to_vec(&image).unwrap()).expect("acceptance image loads")
}
fn press(at: i64) -> Json {
    json!({"event":"gesture.press","at":at,"payload":{"capsule":SCRIPT}})
}
fn run(image: &Image) -> Json { Session::new(image, "en-GB").run_test(TEST) }
fn no_dispatch(r: &Json) {
    assert_eq!(r["effects"], json!([]), "{r}");
    assert_eq!(r["emits"], json!([]), "{r}");
}
fn mismatch(r: &Json, kind: &str, subject: &str, expected: Json, actual: Json) {
    assert_eq!(r["status"], "fail", "{r}");
    no_dispatch(r);
    assert!(r["mismatches"].as_array().unwrap().iter()
        .any(|m| m["kind"] == kind && m["subject"] == subject && m["expected"] == expected && m["actual"] == actual),
        "missing {kind} mismatch for {subject}: {r}");
}

#[test]
fn without_a_recording_the_wait_is_refused_as_today() {
    // The control: a test capsule that carries no recording still can't run a wait (ticket 1264's refusal).
    let r = run(&image(None, None));
    assert_eq!(r["status"], "refused", "{r}");
    assert_eq!(r["refusal"]["step"], WAIT, "{r}");
    no_dispatch(&r);
}

#[test]
fn a_recorded_event_and_stub_completion_time_let_the_run_pass() {
    let r = run(&image(Some(json!({"at":START,"events":[press(START + 10)]})), Some(START + 20)));
    assert_eq!(r["status"], "pass", "{r}");
    assert_eq!(r["mismatches"], json!([]), "{r}");
    assert_eq!(r["runs"][0]["steps"], json!([GO, WAIT, SEND, END]), "{r}");
    assert_eq!(r["stubbed"], json!([SEND]), "{r}");
    no_dispatch(&r);
}

#[test]
fn a_recorded_event_after_the_waits_deadline_times_the_wait_out() {
    // The wait's deadline is start + 100 ms; the press arrives at start + 150.
    let r = run(&image(Some(json!({"at":START,"events":[press(START + 150)]})), Some(START + 160)));
    mismatch(&r, "error_code", WAIT, Json::Null, json!("timeout"));
}

#[test]
fn a_stub_completing_after_the_effects_deadline_times_the_effect_out() {
    // The press arrives at start + 10, so the effect's deadline is start + 60; its stub completes at start + 100. The
    // stub's time goes through the recorded-completion path, with its deadline, not straight to success.
    let r = run(&image(Some(json!({"at":START,"events":[press(START + 10)]})), Some(START + 100)));
    mismatch(&r, "error_code", SEND, Json::Null, json!("timeout"));
}

#[test]
fn recorded_clock_readings_reach_the_run() {
    // No event: the go and wait steps read the start, and the recording's last clock reading (start + 500) is past the
    // wait's deadline, so the wait times out instead of the recording ending unanswered.
    let r = run(&image(Some(json!({"at":START,"clock":[START, START, START + 500],"events":[]})), None));
    mismatch(&r, "error_code", WAIT, Json::Null, json!("timeout"));
}

#[test]
fn whole_number_spellings_reach_every_recorded_time() {
    let recording = json!({"at": START as f64, "clock": [START as f64, START as f64],
        "events": [{"event":"gesture.press", "at":(START + 10) as f64, "payload":{"capsule":SCRIPT}}]});
    let r = run(&image_times(Some(recording), Some(json!((START + 20) as f64)), true));
    assert_eq!(r["status"], "pass", "{r}");
    no_dispatch(&r);
}

#[test]
fn a_completion_at_the_effect_deadline_succeeds() {
    let r = run(&image(Some(json!({"at":START,"events":[press(START + 10)]})), Some(START + 60)));
    assert_eq!(r["status"], "pass", "{r}");
    no_dispatch(&r);
}

#[test]
fn a_completion_before_effect_entry_cannot_complete_it() {
    let r = run(&image(Some(json!({"at":START,"events":[press(START + 10)]})), Some(START + 5)));
    assert_eq!(r["status"], "refused", "a past completion cannot answer this request: {r}");
    no_dispatch(&r);
}

#[test]
fn a_later_stub_completion_can_prove_a_wait_timed_out() {
    let r = run(&image(Some(json!({"at":START,"events":[]})), Some(START + 150)));
    mismatch(&r, "error_code", WAIT, Json::Null, json!("timeout"));
}

/// Review finding task-1463-finding-1: only an effect's completion is recorded, so the runner refuses a completion
/// time on an emit stub instead of ignoring it, with the reason both checkers give. Both checkers refuse this
/// declaration, so the corpus image's emit test is edited after emission to reach the runner.
#[test]
fn an_emit_stub_with_a_completion_time_is_refused_not_ignored() {
    const EMIT_TEST: &str = "observability.emit_test";
    const RAISE: &str = "observability.emitter.raise";
    let bytes = capsule_compiler::emit(&capsule_compiler::Options::default()).unwrap();
    let corpus = |recording: Option<Json>, at: Option<Json>| {
        let mut image: Json = serde_json::from_slice(&bytes).unwrap();
        let test = &mut image["capsules"][EMIT_TEST]["declaration"]["test"];
        if let Some(recording) = recording { test["recording"] = recording; }
        if let Some(at) = at { test["effects"]["responses"][0]["at"] = at; }
        Image::load(&serde_json::to_vec(&image).unwrap()).expect("edited corpus image loads")
    };
    let control = Session::new(&corpus(None, None), "en-GB").run_test(EMIT_TEST);
    assert_eq!(control["status"], "pass", "{control}");
    for recording in [Some(json!({"at":START,"events":[]})), None] {
        let r = Session::new(&corpus(recording.clone(), Some(json!(START + 1))), "en-GB").run_test(EMIT_TEST);
        assert_eq!(r["status"], "refused", "{recording:?}: {r}");
        assert_eq!(r["refusal"], json!({"step":RAISE,
            "reason":"an emit stub cannot declare a completion time (at); only an effect stub may"}), "{r}");
        no_dispatch(&r);
    }
}

#[test]
fn recorded_events_are_replayed_in_time_order() {
    let r = run(&image(Some(json!({"at":START,"events":[press(START + 30),press(START + 10)]})), Some(START + 20)));
    assert_eq!(r["status"], "pass", "{r}");
    no_dispatch(&r);
}

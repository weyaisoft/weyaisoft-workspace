// trace: REQ-0013 BRN-0135 BRN-0130
//! REQ-0013: an outside call (core 37's call_web) gives its answer back to the step that took it. A live run waits at
//! that step until the host records the step's completion (Session::live_complete): the answer, which the step's
//! outputs give, or the failure the host met (not_approved when the person refused it, call_failed when it couldn't be
//! made), which the step's catch exit takes. Past the effect's deadline the step fails with timeout.
use capsule_runtime::{Image, Inputs, LiveReport, LiveState, Runtime, Session, Value};
use serde_json::{json, Value as Json};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_793_059_200_000;
const SCRIPT: &str = "qa.ask";
const GO: &str = "qa.ask.go";
const CALL: &str = "qa.ask.call";
const KEEP: &str = "qa.ask.keep";
const OOPS: &str = "qa.ask.oops";
const END: &str = "qa.ask.end";
const ANSWER: &str = "qa.ask.answer";
const ERROR: &str = "qa.ask.error";

fn edge(from: &str, exit: &str, to: &str) -> Json {
    json!({"from":from,"exit":exit,"to":to})
}
fn probe(docs: &[(String, Json)], ty: &str, id: &str, op: Json) -> Json {
    compiler_support::probe_capsule(docs, ty, id, Some(op), Some(json!({"capsule":SCRIPT,"host":"steps"})))
}
/// go, call (call_web, its inputs from the host, timing out after 5 s), keep (answer takes the reply's body), end; the
/// call's catch exit goes to oops (error takes the error code), then end.
fn image() -> Image {
    let mut docs = compiler_support::base();
    let mut script = compiler_support::probe_capsule(&docs, "script", SCRIPT, Some(json!({"name":"script","max_effects":1})), None);
    let text = json!({"kind":"text","max_bytes":{"limit":"data.text_bytes"},"format":"plain"});
    let token = json!({"kind":"text","max_bytes":64,"format":"token"});
    let mut call = probe(&docs, "step", CALL, json!({"name":"effect","action":"call_web","moves_money":false,"needs_approval":true,"timeout_ms":5000}));
    call["bindings"] = json!(["method", "address", "headers", "body"].map(|p| json!({"port":p,"source":{"kind":"context","ref":format!("qa.{p}")}})));
    let caps = vec![
        probe(&docs, "step", GO, json!({"name":"trigger","on":"call"})),
        call,
        probe(&docs, "step", KEEP, json!({"name":"set","variable":ANSWER})),
        probe(&docs, "step", OOPS, json!({"name":"set","variable":ERROR})),
        probe(&docs, "step", END, json!({"name":"return"})),
        probe(&docs, "variable", ANSWER, json!({"name":"variable","value_type":text,"value":"","lifetime":"session","audience":"shared"})),
        probe(&docs, "variable", ERROR, json!({"name":"variable","value_type":token,"value":"none","lifetime":"session","audience":"shared"})),
    ];
    script["flow"] = json!([edge(GO, "next", CALL), edge(CALL, "next", KEEP), edge(KEEP, "next", END), edge(CALL, "catch", OOPS), edge(OOPS, "next", END)]);
    script["wires"] = json!([
        {"from":{"capsule":CALL,"port":"reply_body"},"to":{"capsule":KEEP,"port":"value"}},
        {"from":{"capsule":CALL,"port":"error_code"},"to":{"capsule":OOPS,"port":"value"}},
    ]);
    docs.extend(caps.into_iter().chain([script]).map(|c| (c["id"].as_str().unwrap().into(), c)));
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("invalid fixture: {:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}
fn start(session: &mut Session) -> Vec<LiveReport> {
    let inputs = Inputs::new().at(AT).json(CALL, "method", json!("get")).json(CALL, "address", json!("http://127.0.0.1:9/weather"))
        .json(CALL, "headers", json!(null)).json(CALL, "body", json!(null));
    session.live_run(SCRIPT, GO, &inputs, "qa.button", None, false).unwrap()
}
fn shared<'s>(session: &'s Session, variable: &str) -> Option<&'s str> {
    match session.shared(variable) { Some(Runtime::Known(Value::Text(t))) => Some(t.as_str()), _ => None }
}
fn answer() -> Json {
    json!({"status":200,"reply_headers":[{"name":"content-type","value":"text/plain"}],"reply_body":"sunny"})
}

#[test]
fn a_live_run_waits_at_an_outside_call_and_goes_on_with_its_answer() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    let first = start(&mut session);
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].state, LiveState::Waiting);
    assert_eq!(first[0].waiting, Some((CALL.to_string(), AT + 5001)), "it waits at the call until its deadline");
    // The call is handed to the host once, with what it sends.
    assert_eq!(first[0].effects.iter().map(|e| (e.step.as_str(), e.action.as_str(), e.needs_approval)).collect::<Vec<_>>(), [(CALL, "call_web", true)]);
    let id = first[0].id;
    // Nothing else hands it over again, and nothing is set while it waits.
    assert!(session.live_time(AT + 1000).unwrap().is_empty());
    assert_eq!(shared(&session, ANSWER), None);
    let done = session.live_complete(id, CALL, AT + 2000, &answer()).unwrap();
    assert_eq!(done.len(), 1);
    assert_eq!(done[0].state, LiveState::Finished);
    let run = done[0].run.as_ref().unwrap();
    assert_eq!(run.failure, None, "{run:?}");
    assert!(run.effects.is_empty(), "the call was handed over when the run began to wait");
    assert_eq!(run.steps, [GO, CALL, KEEP, END].map(String::from));
    assert_eq!(shared(&session, ANSWER), Some("sunny"));
    // The recording the host keeps makes the same run again.
    let (at, _, completions, _) = done[0].recorded.clone().unwrap();
    assert_eq!(at, AT);
    assert_eq!(completions, vec![(CALL.to_string(), AT + 2000, answer())]);
}

#[test]
fn a_refused_or_failed_call_comes_back_as_an_error_its_catch_exit_takes() {
    let image = image();
    for (code, reason) in [("not_approved", "The person refused the call."), ("call_failed", "connection refused")] {
        let mut session = Session::new(&image, "en-GB");
        let id = start(&mut session)[0].id;
        let done = session.live_complete(id, CALL, AT + 10, &json!({"error_code":code,"error_reason":reason})).unwrap();
        let run = done[0].run.as_ref().unwrap_or_else(|| panic!("{:?}", done[0]));
        assert_eq!(run.failure, None, "the catch exit took it: {run:?}");
        assert_eq!(run.steps, [GO, CALL, OOPS, END].map(String::from));
        assert_eq!(shared(&session, ERROR), Some(code));
        assert_eq!(shared(&session, ANSWER), None);
    }
}

#[test]
fn an_unanswered_call_times_out_at_its_deadline() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    start(&mut session);
    let done = session.live_time(AT + 5001).unwrap();
    assert_eq!(done[0].state, LiveState::Finished);
    assert_eq!(shared(&session, ERROR), Some("timeout"));
}

#[test]
fn a_completion_must_name_the_step_a_run_waits_at_and_a_catalogue_error() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    let id = start(&mut session)[0].id;
    let refused = |r: Result<Vec<LiveReport>, capsule_runtime::Refusal>| r.unwrap_err().code;
    assert_eq!(refused(session.live_complete(id, KEEP, AT + 1, &answer())), "R_LIVE");
    assert_eq!(refused(session.live_complete(id + 1, CALL, AT + 1, &answer())), "R_LIVE");
    assert_eq!(refused(session.live_complete(id, CALL, AT + 1, &json!({"error_code":"made_up","error_reason":"no"}))), "R_RECORDING");
    assert_eq!(refused(session.live_complete(id, CALL, AT + 1, &json!({"error_code":"not_approved","status":200}))), "R_RECORDING");
    assert_eq!(refused(session.live_complete(id, CALL, AT + 1, &json!({"error_reason":"no"}))), "R_RECORDING");
    // A refused completion leaves the run waiting, and a good one still ends it.
    assert_eq!(session.live_runs().len(), 1);
    let done = session.live_complete(id, CALL, AT + 2, &answer()).unwrap();
    assert_eq!(done[0].state, LiveState::Finished);
    // An answer that isn't exactly the call's answer ports, each of its type, is refused and leaves the run waiting.
    let mut session = Session::new(&image, "en-GB");
    let id = start(&mut session)[0].id;
    assert_eq!(refused(session.live_complete(id, CALL, AT + 1, &json!({"status":42,"reply_headers":[],"reply_body":"x"}))), "R_RECORDING");
    assert_eq!(refused(session.live_complete(id, CALL, AT + 1, &json!({"status":200,"reply_headers":[]}))), "R_RECORDING");
    assert_eq!(session.live_runs().len(), 1);
}

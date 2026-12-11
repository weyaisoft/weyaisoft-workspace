// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0044 REQ-0045 REQ-0046 ARC-0013 ARC-0021 IMP-0011 IMP-0025 TST-0025
//! Ticket 1513 red spec. No implementation or Cargo manifest is supplied by this spec stage.
//! Run after implementation: cargo test --offline -p capsule-runtime-wasm --test abi.
//! The rlib exports the SAME capr_alloc/free/call/free_result entry points as the wasm module.
//! Buffer ownership and framing match capc: [u32 LE length][u8 status][UTF-8 JSON], length includes status.
//! Status 0 is a result (including a run's failure); 1 is a Refusal {code,reason}; 2 is a malformed request
//! {code,reason}. Every response payload is one JSON object, including malformed/empty/invalid UTF-8 requests.
//!
//! capr_call requests: {op:"open",image:<app-image object>,locale:<string>} -> {session:<positive safe integer>};
//! subsequent requests carry that session and op start_machine(machine), machine_event(machine,event),
//! run(script,trigger), evaluate(program), or inspect(). Runs accept optional inputs, default {}.
//! Run results have their Rust result's field names, Runtime::to_json values and "capsule#port" value keys;
//! evaluate returns Evaluation::to_json with the lasting values, as a run does. inspect returns {shared:{id:Runtime},machines:{id:{state,variables}},lasting:[...]}.
//! inputs mirrors Inputs: at, clock; events [{event,at,payload}]; completions [{step,at,outputs}];
//! ports [[capsule,port,JSON]] -> Inputs::json; values [[capsule,port,Runtime JSON]] -> Inputs::value;
//! state [[capsule,field,JSON]]; stored [[store,capsule,setting,JSON]]. JSON data isn't auto-unwrapped.
//! No test relies on union/ranges branches. Invalid pointers/double frees violate the inherited C ABI contract
//! and are intentionally not passed to Rust; all malformed requests here use allocated, readable buffers.
use capsule_runtime::{Effect, Emit, Image, Inputs, MachineRun, Runtime, ScriptRun, Session};
use capsule_runtime_wasm::{capr_alloc, capr_call, capr_free, capr_free_result};
use serde_json::{json, Value as Json};
use std::{collections::BTreeMap, sync::{Mutex, MutexGuard, OnceLock}};

const AT: i64 = 1_793_059_200_000;
const BAR: &str = "casmachines.bar";
static SERIAL: Mutex<()> = Mutex::new(());
fn serial() -> MutexGuard<'static, ()> { SERIAL.lock().unwrap_or_else(|p| p.into_inner()) }
fn image_json() -> &'static Json {
    static JSON: OnceLock<Json> = OnceLock::new();
    JSON.get_or_init(|| serde_json::from_slice(include_bytes!("../../../app/cas-image.json")).unwrap())
}
fn image() -> Image { Image::load(&serde_json::to_vec(image_json()).unwrap()).unwrap() }
unsafe fn pending(bytes: &[u8]) -> *mut u8 {
    let request = capr_alloc(bytes.len());
    assert!(!request.is_null());
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), request, bytes.len());
    let result = capr_call(request, bytes.len());
    capr_free(request, bytes.len()); // the output must own its bytes independently
    assert!(!result.is_null());
    result
}
unsafe fn read(result: *mut u8) -> (u8, Json) {
    let length = u32::from_le_bytes(std::slice::from_raw_parts(result, 4).try_into().unwrap()) as usize;
    assert!(length >= 1, "length includes the status byte, as capc's does");
    let payload = std::slice::from_raw_parts(result.add(5), length - 1);
    let json: Json = serde_json::from_slice(payload).expect("every result payload is UTF-8 JSON");
    assert!(json.is_object(), "every result is one object: {json}");
    (*result.add(4), json)
}
fn bytes(bytes: &[u8]) -> (u8, Json) {
    unsafe { let result = pending(bytes); let answer = read(result); capr_free_result(result); answer }
}
fn call(request: Json) -> (u8, Json) { bytes(&serde_json::to_vec(&request).unwrap()) }
fn ok(request: Json) -> Json {
    let (status, result) = call(request);
    assert_eq!(status, 0, "{result}");
    result
}
fn error(status: u8, result: &(u8, Json)) {
    assert_eq!(result.0, status, "{result:?}");
    assert!(!result.1["code"].as_str().unwrap().is_empty());
    assert!(!result.1["reason"].as_str().unwrap().is_empty());
}
fn open(locale: &str) -> u64 {
    let result = ok(json!({"op":"open","image":image_json(),"locale":locale}));
    let id = result["session"].as_u64().unwrap();
    assert!((1..=9_007_199_254_740_991).contains(&id));
    id
}
fn outs(map: &BTreeMap<String, Runtime>) -> Json {
    Json::Object(map.iter().map(|(k,v)| (k.clone(),v.to_json())).collect())
}
fn effects(effects: &[Effect]) -> Json {
    json!(effects.iter().map(|e| json!({"step":e.step,"action":e.action,"handler":e.handler,
        "ports":outs(&e.ports),"moves_money":e.moves_money,"needs_approval":e.needs_approval,"compensation_of":e.compensation_of})).collect::<Vec<_>>())
}
fn emits(emits: &[Emit]) -> Json {
    json!(emits.iter().map(|e| json!({"capsule":e.capsule,"event":e.event,"payload":outs(&e.payload)})).collect::<Vec<_>>())
}
fn machine(run: &MachineRun) -> Json {
    json!({"machine":run.machine,"event":run.event,"state":run.state,"transitions":run.transitions,
        "actions":run.actions,"effects":effects(&run.effects),"emits":emits(&run.emits),
        "failure":run.failure.as_ref().map(Runtime::to_json),"variables":outs(&run.variables),"due":run.due})
}
fn script(run: &ScriptRun) -> Json {
    let values: serde_json::Map<String, Json> = run.values.iter().map(|((c,p),v)| (format!("{c}#{p}"),v.to_json())).collect();
    json!({"script":run.script,"trigger":run.trigger,"steps":run.steps,"values":values,
        "outputs":outs(&run.outputs),"effects":effects(&run.effects),"emits":emits(&run.emits),
        "failure":run.failure.as_ref().map(Runtime::to_json),
        "compensation_failures":run.compensation_failures.iter().map(|(id,v)| json!([id,v.to_json()])).collect::<Vec<_>>(),
        "files":&run.files})
}
/// A script run's reply with the chain the run gave back (decision host_raised_chains), as the boundary adds it.
fn chained(mut reply: Json, chain: &Option<capsule_runtime::Chain>) -> Json {
    reply["chain"] = chain.as_ref().map_or(Json::Null, |c| c.to_json());
    reply
}
/// A run's reply with what the native Session then holds for variables that outlast a run, as the boundary adds it.
fn held(mut reply: Json, native: &Session) -> Json {
    reply["lasting"] = json!(native.lasting().iter().map(|l| json!({"variable":l.variable,"instance":l.instance,
        "lifetime":l.lifetime,"value":l.value.to_json()})).collect::<Vec<_>>());
    reply
}
fn snapshot(id: u64) -> Json { ok(json!({"op":"inspect","session":id})) }
fn alert() -> (Json, Inputs) {
    (json!({"at":AT,"ports":[["alerts.on_alert.start","who",["ann"]],
        ["alerts.on_alert.tell","message","notice.alert"],["alerts.count","value","10"]]}),
     Inputs::new().at(AT).json("alerts.on_alert.start","who",json!(["ann"]))
        .json("alerts.on_alert.tell","message",json!("notice.alert")).json("alerts.count","value",json!("10")))
}

/// Done 1-3: real CAS image, initial entry, two presses, guard/no-transition behavior and inspection.
#[test]
fn cas_bar_toggles_and_inspection_keeps_its_state_and_locals() {
    let _serial = serial();
    let id = open("en-GB"); let image = image(); let mut native = Session::new(&image,"en-GB");
    assert_eq!(ok(json!({"op":"start_machine","session":id,"machine":BAR,"inputs":{"at":AT}})),
        held(machine(&native.start_machine(BAR,&Inputs::new().at(AT)).unwrap()),&native));
    for (allowed, state) in [(true,"visible"),(false,"visible"),(true,"hidden")] {
        let result = ok(json!({"op":"machine_event","session":id,"machine":BAR,"event":"gesture.press",
            "inputs":{"at":AT,"ports":[["casmachines.bar.allowed","out",allowed]]}}));
        let expected = native.machine_event(BAR,"gesture.press",&Inputs::new().at(AT).json("casmachines.bar.allowed","out",json!(allowed))).unwrap();
        assert_eq!(result,held(machine(&expected),&native)); assert_eq!(result["state"],state);
        let saved = snapshot(id);
        assert_eq!(saved["machines"][BAR]["state"],state);
        assert_eq!(saved["machines"][BAR]["variables"],outs(&expected.variables));
        assert!(saved["shared"].get("casmachines.bar.value").is_none(), "locals must not leak into shared");
    }
}

/// Goal 13: a machine run the host asks to trace replies with its trace, which ends at the step that failed; the run's
/// failure holds the reason. A run not asked for has no trace, and a trace that can't be written leaves the run reported.
#[test]
fn a_traced_machine_run_replies_with_its_trace_and_the_failure_reason() {
    let _serial = serial(); let id = open("en-GB"); let image = image(); let mut native = Session::new(&image,"en-GB");
    let m = "casmachines.popout";
    let traced = Inputs::new().at(AT).traced();
    let start = native.start_machine(m,&traced).unwrap();
    let mut expected = held(machine(&start),&native);
    expected["trace"] = start.trace(&image,"qa.trace.start").unwrap();
    expected["secret"] = json!(false);
    assert_eq!(ok(json!({"op":"start_machine","session":id,"machine":m,"inputs":{"at":AT},"trace":"qa.trace.start"})),expected);
    // Pop out without the capsule it needs fails at the open step.
    let failed = native.machine_event(m,"menu.pop_out",&traced).unwrap();
    let mut expected = held(machine(&failed),&native);
    expected["trace"] = failed.trace(&image,"qa.trace.popout").unwrap();
    expected["secret"] = json!(false);
    let reply = ok(json!({"op":"machine_event","session":id,"machine":m,"event":"menu.pop_out","inputs":{"at":AT},"trace":"qa.trace.popout"}));
    assert_eq!(reply,expected);
    let last = reply["trace"]["steps"].as_array().unwrap().last().unwrap().clone();
    assert_eq!((last["capsule"].as_str(),last["error_code"].as_str()),(Some("casmachines.popout.open"),Some("unknown_input")),"{reply:#}");
    assert_eq!(reply["failure"]["code"],"unknown_input");
    assert!(!reply["failure"]["reason"].as_str().unwrap().is_empty(),"{reply:#}");
    // Untraced: no trace key. A malformed run id: the run is still reported, with why there is no trace.
    let plain = ok(json!({"op":"machine_event","session":id,"machine":m,"event":"menu.pop_out","inputs":{"at":AT}}));
    assert!(plain.get("trace").is_none() && plain.get("trace_refused").is_none() && plain.get("secret").is_none(),"{plain:#}");
    let refused = ok(json!({"op":"machine_event","session":id,"machine":m,"event":"menu.pop_out","inputs":{"at":AT},"trace":"Not a run id"}));
    assert_eq!(refused["trace_refused"]["code"],"R_TRACE","{refused:#}");
    assert_eq!((refused["failure"]["code"].as_str(),refused["secret"].as_bool()),(Some("unknown_input"),Some(false)));
    // A run a secret decided says so, beside its redacted trace: the drag machine's next step reads the drag's
    // distance, which gesture.press doesn't declare.
    let drag = "casmachines.drag";
    native.start_machine(drag,&traced).unwrap();
    ok(json!({"op":"start_machine","session":id,"machine":drag,"inputs":{"at":AT},"trace":"qa.trace.drag"}));
    let moved = native.machine_event(drag,"gesture.drag",&traced).unwrap();
    assert!(moved.reached_secret());
    let reply = ok(json!({"op":"machine_event","session":id,"machine":drag,"event":"gesture.drag","inputs":{"at":AT},"trace":"qa.trace.drag"}));
    assert_eq!(reply["secret"],true,"{reply:#}");
    error(2,&call(json!({"op":"machine_event","session":id,"machine":m,"event":"menu.pop_out","trace":7})));
}

/// Done 2: script outputs, effects, shared writes and repeated calls match the existing runner.
#[test]
fn script_results_and_shared_writes_match_native() {
    let _serial = serial(); let id = open("en-GB"); let image = image(); let mut native = Session::new(&image,"en-GB");
    let (inputs, rust) = alert();
    for _ in 0..2 {
        let (expected, chain) = native.run_in_chain("alerts.on_alert","alerts.on_alert.start",&rust,None, false).unwrap();
        assert!(expected.failure.is_none()); assert!(!expected.effects.is_empty(), "fixture must reach notify");
        assert_eq!(ok(json!({"op":"run","session":id,"script":"alerts.on_alert","trigger":"alerts.on_alert.start","inputs":inputs})),chained(held(script(&expected),&native),&chain));
        assert_eq!(snapshot(id)["shared"]["alerts.count"],native.shared("alerts.count").unwrap().to_json());
    }
}

/// Done 2: known, unknown and error Runtime forms retain native evaluation and locale behavior.
#[test]
fn program_results_match_native_without_unwrapping_ordinary_json_data() {
    let _serial = serial(); let id = open("en-GB"); let image = image(); let mut native = Session::new(&image,"en-GB");
    for value in [Runtime::Known(capsule_runtime::Value::Bool(true)),Runtime::unknown("not supplied"),Runtime::error("cancelled","host cancelled")] {
        let expected = native.evaluate("climate.guard",&Inputs::new().at(AT).value("climate.guard.pick","when",value.clone())).unwrap();
        assert_eq!(ok(json!({"op":"evaluate","session":id,"program":"climate.guard",
            "inputs":{"at":AT,"values":[["climate.guard.pick","when",value.to_json()]]}})),held(expected.to_json(),&native));
    }
    let ordinary = json!({"state":"known","value":true});
    let expected = native.evaluate("climate.guard",&Inputs::new().at(AT).json("climate.guard.pick","when",ordinary.clone())).unwrap();
    assert_eq!(ok(json!({"op":"evaluate","session":id,"program":"climate.guard",
        "inputs":{"at":AT,"ports":[["climate.guard.pick","when",ordinary]]}})),held(expected.to_json(),&native));
}

/// Done 2: recorded events unblock waits; completions and stored budgets produce a coded rollback, not a trap.
#[test]
fn recorded_inputs_reach_waits_effect_completions_and_run_budgets() {
    let _serial = serial(); let id = open("en-GB"); let image = image(); let mut native = Session::new(&image,"en-GB");
    let payload = json!({"capsule":"errorcases.uncaught"});
    let rust = Inputs::new().at(AT).clock([AT,AT+1]).recorded_event("gesture.press",AT+10,payload.clone());
    let (expected, chain) = native.run_in_chain("errorcases.uncaught","errorcases.uncaught.go",&rust,None, false).unwrap();
    assert!(expected.steps.iter().any(|s| s == "errorcases.uncaught.fail"), "fixture must get past wait");
    assert_eq!(ok(json!({"op":"run","session":id,"script":"errorcases.uncaught","trigger":"errorcases.uncaught.go",
        "inputs":{"at":AT,"clock":[AT,AT+1],"events":[{"event":"gesture.press","at":AT+10,"payload":payload}]}})),chained(held(script(&expected),&native),&chain));
    let (mut inputs, rust) = alert();
    inputs["stored"] = json!([["override","alerts.on_alert","logic.time_budget_ms",1]]);
    inputs["completions"] = json!([{"step":"alerts.on_alert.tell","at":AT+5,"outputs":{}}]);
    // The time budget counts working time (REQ-0010, 23 Nov 2026): waiting 5 ms for tell's completion doesn't count, the
    // 2 ms the step after it reads does.
    inputs["clock"] = json!([AT,AT,AT,AT,AT,AT+7]);
    let rust = rust.stored("override","alerts.on_alert","logic.time_budget_ms",json!(1))
        .effect_completed("alerts.on_alert.tell",AT+5,json!({})).clock([AT,AT,AT,AT,AT,AT+7]);
    let before = snapshot(id)["shared"].clone();
    let (expected, chain) = native.run_in_chain("alerts.on_alert","alerts.on_alert.start",&rust,None, false).unwrap();
    assert!(matches!(&expected.failure,Some(Runtime::Error {code,..}) if code == "time_budget"));
    let result = ok(json!({"op":"run","session":id,"script":"alerts.on_alert","trigger":"alerts.on_alert.start","inputs":inputs}));
    assert_eq!(result,chained(held(script(&expected),&native),&chain)); assert_eq!(snapshot(id)["shared"],before);
}

/// Done 2/edge: refusals preserve the live session, and a failed image load does not replace it.
#[test]
fn refusals_are_data_and_do_not_destroy_existing_sessions() {
    let _serial = serial(); let id = open("en-GB"); let image = image(); let mut native = Session::new(&image,"en-GB");
    let expected = native.evaluate("missing.program",&Inputs::new()).unwrap_err();
    let refused = call(json!({"op":"evaluate","session":id,"program":"missing.program"}));
    error(1,&refused); assert_eq!(refused.1["code"],expected.code); assert_eq!(refused.1["reason"],expected.message);
    for request in [json!({"op":"open","image":{},"locale":"en-GB"}),
        json!({"op":"machine_event","session":id,"machine":BAR,"event":"gesture.press"}),
        json!({"op":"inspect","session":9_007_199_254_740_991u64})] { error(1,&call(request)); }
    assert_eq!(snapshot(id),json!({"shared":{},"machines":{},"lasting":[]}));
    assert!(ok(json!({"op":"run","session":id,"script":"alerts.log","trigger":"alerts.log.start"}))["failure"].is_null());
}

/// Goal 14 (decision host_raised_chains): a chain handed to the run op continues as the native run_in_chain continues it;
/// a malformed one is refused with R_CHAIN before the session is touched.
#[test]
fn a_chain_handed_across_the_boundary_continues_and_a_malformed_one_is_refused() {
    let _serial = serial(); let id = open("en-GB"); let image = image(); let mut native = Session::new(&image,"en-GB");
    let (inputs, rust) = alert();
    let run = |chain: Json| ok(json!({"op":"run","session":id,"script":"alerts.on_alert","trigger":"alerts.on_alert.start","inputs":inputs,"chain":chain}));
    let (_, first) = native.run_in_chain("alerts.on_alert","alerts.on_alert.start",&rust,None, false).unwrap();
    let given = first.unwrap();
    assert_eq!(run(Json::Null)["chain"], given.to_json(), "a run given no chain starts one from its settings");
    let (expected, next) = native.run_in_chain("alerts.on_alert","alerts.on_alert.start",&rust,Some(given.clone()), false).unwrap();
    assert_eq!(run(given.to_json()), chained(held(script(&expected),&native),&next));
    assert_eq!(next.unwrap().to_json()["runs"], 2);
    let before = snapshot(id);
    // One run past the chain's own limit (logic.chain_length's value, not a fixed number: catalogue 16 moved its default).
    let mut bad = given.to_json(); bad["runs"] = json!(bad["max_runs"].as_u64().unwrap() + 1);
    let refused = call(json!({"op":"run","session":id,"script":"alerts.on_alert","trigger":"alerts.on_alert.start","inputs":inputs,"chain":bad}));
    error(1,&refused); assert_eq!(refused.1["code"],"R_CHAIN");
    let refused = call(json!({"op":"run","session":id,"script":"alerts.on_alert","trigger":"alerts.on_alert.start","inputs":inputs,"chain":"64"}));
    error(1,&refused); assert_eq!(refused.1["code"],"R_CHAIN");
    assert_eq!(snapshot(id), before, "a refused chain leaves the session as it was");
    // Goal 15 (decision capsule_signals): a run that changed nothing gives back its chain when the host says it shows
    // the script's last failure, since the success clears it; failed_before must be a boolean.
    let log = |failed: Json| call(json!({"op":"run","session":id,"script":"alerts.log","trigger":"alerts.log.start","failed_before":failed}));
    let quiet = log(json!(false)); assert!(quiet.1["failure"].is_null()); assert!(quiet.1["chain"].is_null(), "{}", quiet.1);
    assert_eq!(log(json!(true)).1["chain"]["runs"], 1);
    let refused = log(json!("yes")); error(2,&refused); assert_eq!(refused.1["reason"],"failed_before must be true or false");
}

/// Edge: sessions keep independent machine/shared state; opening one cannot reset another.
#[test]
fn sessions_are_isolated() {
    let _serial = serial(); let first = open("en-GB"); let second = open("en-GB"); assert_ne!(first,second);
    ok(json!({"op":"start_machine","session":first,"machine":BAR}));
    ok(json!({"op":"machine_event","session":first,"machine":BAR,"event":"gesture.press"}));
    assert_eq!(snapshot(first)["machines"][BAR]["state"],"visible");
    assert_eq!(snapshot(second),json!({"shared":{},"machines":{},"lasting":[]}));
    let (inputs, _) = alert(); ok(json!({"op":"run","session":first,"script":"alerts.on_alert","trigger":"alerts.on_alert.start","inputs":inputs}));
    assert!(snapshot(first)["shared"].get("alerts.count").is_some());
    assert_eq!(snapshot(second)["shared"],json!({}));
}

/// Edge: malformed JSON/UTF-8/fields never trap, including a zero-length request; later calls still work.
#[test]
fn malformed_requests_return_json_errors_and_leave_the_session_usable() {
    let _serial = serial(); let id = open("en-GB");
    for raw in [&b""[..],b"{",b"[]",b"null",&[0xff,0xfe]] { error(2,&bytes(raw)); }
    for request in [json!({}),json!({"op":"unknown"}),json!({"op":"open","image":image_json(),"locale":5}),
        json!({"op":"inspect","session":-1}),json!({"op":"inspect","session":1.5}),
        json!({"op":"evaluate","session":id,"program":"climate.guard","inputs":{"clock":"bad"}}),
        json!({"op":"evaluate","session":id,"program":"climate.guard","inputs":{"ports":[["x"]]}})] { error(2,&call(request)); }
    let refused = call(json!({"op":"evaluate","session":id,"program":"climate.guard","inputs":{"at":AT,"clock":[AT-1]}}));
    assert_eq!(refused.1["code"],"R_TIME"); error(1,&refused);
    assert!(ok(json!({"op":"evaluate","session":id,"program":"climate.guard"})).get("values").is_some());
}

/// Done 1/edge: independently owned result buffers survive another call and an older result's free.
#[test]
fn buffers_follow_capc_ownership_and_freeing_does_not_reset_the_session() {
    let _serial = serial(); let id = open("en-GB");
    unsafe {
        let first = pending(&serde_json::to_vec(&json!({"op":"inspect","session":id})).unwrap());
        let saved = read(first);
        let second = pending(b"{}"); assert_ne!(first,second,"live results cannot alias");
        assert_eq!(read(first),saved); let bad = read(second); error(2,&bad);
        capr_free_result(first); assert_eq!(read(second),bad); capr_free_result(second);
    }
    assert_eq!(snapshot(id),json!({"shared":{},"machines":{},"lasting":[]}));
}

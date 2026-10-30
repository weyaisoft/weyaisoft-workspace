// trace: ARC-0011
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0022
//! Script runs (runtime stage two) on the valid corpus's image, emitted as tests/corpus.rs emits it: logic-script.json's
//! alerts.on_alert (a shared count, a branch, a loop of notify effects and a call of alerts.log), loop-exits-effects.json's
//! loopboth.script (a repeat_until loop whose body and done exits reach one effect) and logic-variables-select.json's
//! climate.guard program.
use capsule_runtime::{Decimal, Image, Inputs, Runtime, Session, Value};
use serde_json::{json, Value as Json};
use std::sync::OnceLock;
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_793_059_200_000;

fn emitted() -> &'static [u8] {
    static BYTES: OnceLock<Vec<u8>> = OnceLock::new();
    BYTES.get_or_init(|| capsule_compiler::emit(&capsule_compiler::Options::default()).expect("the valid corpus emits"))
}
fn image() -> &'static Image {
    static IMAGE: OnceLock<Image> = OnceLock::new();
    IMAGE.get_or_init(|| Image::load(emitted()).unwrap())
}
/// The corpus image with one change to its JSON, loaded through the same checks.
fn changed(change: impl FnOnce(&mut Json)) -> Image {
    let mut json: Json = serde_json::from_slice(emitted()).unwrap();
    change(&mut json);
    for (id, c) in json["capsules"].as_object_mut().unwrap() {
        if c["declaration"]["logic"]["op"].is_object() {
            c["execution"] = json!({"op": c["declaration"]["logic"]["op"], "source": {"capsule": id, "path": "/logic/op"}});
        }
    }
    Image::load(&serde_json::to_vec(&json).unwrap()).unwrap()
}

/// An alerts.alert event for these people, with the notice text the tell step's message is bound to.
fn alert(who: &[&str]) -> Inputs {
    Inputs::new().at(AT).json("alerts.on_alert.start", "who", json!(who)).json("alerts.on_alert.tell", "message", json!("notice.alert"))
}
fn count(n: &str) -> Runtime {
    Runtime::Known(Value::Decimal { value: Decimal::parse(n).unwrap(), unit: "count".into() })
}
fn text(t: &str) -> Runtime {
    Runtime::Known(Value::Text(t.into()))
}
fn steps(names: &[&str]) -> Vec<String> {
    names.iter().map(|n| n.to_string()).collect()
}
const ON_ALERT: &str = "alerts.on_alert";
const START: &str = "alerts.on_alert.start";

fn inherited_script(limit: u64, own: Option<u64>) -> Vec<u8> {
    let mut docs = compiler_support::corpus();
    let core = &docs.iter().find(|(_, d)| d["schema"] == "capsuleer/core@1").unwrap().1;
    let mut ty = core["types"].as_array().unwrap().iter().find(|t| t["id"] == "script").unwrap().clone();
    ty["id"] = json!("alerts.script_type");
    ty["logic"]["max_effects"] = json!(limit);
    let alerts = &mut docs.iter_mut().find(|(_, d)| d["schema"] == "capsuleer/package@1" && d["name"] == "alerts").unwrap().1;
    alerts["types"] = json!([ty]);
    alerts["requires"]["renderers"] = json!(["logic_graph"]);
    let script = alerts["capsules"].as_array_mut().unwrap().iter_mut().find(|c| c["id"] == ON_ALERT).unwrap();
    script["type"]["id"] = json!("alerts.script_type");
    if let Some(limit) = own {
        script["logic"]["op"]["max_effects"] = json!(limit);
    } else {
        script.as_object_mut().unwrap().remove("logic");
    }
    compiler_support::emit(&docs).unwrap_or_else(|r| panic!("{:?}", compiler_support::reasons(&r)))
}

#[test]
fn compiler_emitted_package_script_keeps_its_inherited_budget_and_runs_effects() {
    let first = inherited_script(16, None);
    let second = inherited_script(32, None);
    assert_ne!(first, second);
    let a: Json = serde_json::from_slice(&first).unwrap();
    let b: Json = serde_json::from_slice(&second).unwrap();
    assert_eq!(a["capsules"][ON_ALERT]["declaration"], b["capsules"][ON_ALERT]["declaration"]);
    assert!(a["capsules"][ON_ALERT]["declaration"].get("logic").is_none());
    assert_eq!(a["capsules"][ON_ALERT]["execution"], json!({"op":{"name":"script", "max_effects":16},
        "source":{"package":"alerts", "path":"/types/alerts.script_type/logic"}}));
    assert_eq!(b["capsules"][ON_ALERT]["execution"]["op"]["max_effects"], json!(32));
    for bytes in [&first, &second] {
        let image = Image::load(bytes).unwrap();
        let inputs = alert(&["ann", "bob", "cy"]).json("alerts.count", "value", json!("10"));
        let run = Session::new(&image, "en-GB").run(ON_ALERT, START, &inputs).unwrap();
        assert_eq!(run.failure, None);
        assert_eq!(run.effects.iter().map(|e| e.ports["to"].clone()).collect::<Vec<_>>(), vec![text("ann"), text("bob"), text("cy")]);
    }
}

#[test]
fn compiler_emitted_explicit_script_budget_overrides_its_type() {
    let bytes = inherited_script(32, Some(16));
    let json: Json = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(json["capsules"][ON_ALERT]["execution"], json!({"op":{"name":"script", "max_effects":16},
        "source":{"capsule":ON_ALERT, "path":"/logic/op"}}));
    let image = Image::load(&bytes).unwrap();
    assert_eq!(Session::new(&image, "en-GB").run(ON_ALERT, START, &alert(&["ann"]).json("alerts.count", "value", json!("10"))).unwrap().failure, None);
    let mut mismatched = json;
    mismatched["capsules"][ON_ALERT]["execution"]["op"]["max_effects"] = json!(32);
    assert_eq!(Image::load(&serde_json::to_vec(&mismatched).unwrap()).err().unwrap().code, "R_OP");
}

#[test]
fn missing_or_invalid_compiled_execution_metadata_is_refused() {
    let original: Json = serde_json::from_slice(&inherited_script(16, None)).unwrap();
    for case in ["execution", "budget", "negative", "source", "null"] {
        let mut image = original.clone();
        let c = &mut image["capsules"][ON_ALERT];
        match case {
            "execution" => { c.as_object_mut().unwrap().remove("execution"); }
            "budget" => { c["execution"]["op"].as_object_mut().unwrap().remove("max_effects"); }
            "negative" => c["execution"]["op"]["max_effects"] = json!(-1),
            "source" => { c["execution"].as_object_mut().unwrap().remove("source"); }
            _ => c["execution"] = Json::Null,
        }
        assert!(Image::load(&serde_json::to_vec(&image).unwrap()).is_err(), "{case}");
    }
}

#[test]
fn a_count_of_ten_or_less_takes_else_and_calls_alerts_log_through_its_use() {
    let mut session = Session::new(image(), "en-GB");
    let run = session.run(ON_ALERT, START, &alert(&["ann"])).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(run.steps, steps(&[START, "alerts.on_alert.bump", "alerts.on_alert.big", "alerts.on_alert.log", "alerts.log.start", "alerts.log.end", "alerts.on_alert.end"]));
    // The called script's return gives its output to the use step.
    assert_eq!(run.value("alerts.on_alert.log", "logged"), Some(&Runtime::Known(Value::Bool(true))));
    assert_eq!(run.value("alerts.on_alert.over", "out"), Some(&Runtime::Known(Value::Bool(false))));
    assert!(run.effects.is_empty());
}

#[test]
fn a_shared_variable_keeps_its_value_in_the_session_between_runs() {
    let mut session = Session::new(image(), "en-GB");
    assert_eq!(session.shared("alerts.count"), None);
    session.run(ON_ALERT, START, &alert(&["ann"])).unwrap();
    assert_eq!(session.shared("alerts.count"), Some(&count("1")));
    let second = session.run(ON_ALERT, START, &alert(&["ann"])).unwrap();
    // The branch reads add again after set: the new count plus one.
    assert_eq!(second.value("alerts.on_alert.add", "out"), Some(&count("3")));
    assert_eq!(session.shared("alerts.count"), Some(&count("2")));
    // A new Session starts from the starting value again.
    let fresh = Session::new(image(), "en-GB").run(ON_ALERT, START, &alert(&["ann"])).unwrap();
    assert_eq!(fresh.value("alerts.on_alert.add", "out"), Some(&count("2")));
}

/// Put the corpus's increment and branch inside a three-pass loop. The branch reads count + 1 > 2,
/// so its first pass calls log and its next two passes notify bob and cy.
fn increment_loop(json: &mut Json, audience: &str, wired: bool) {
    json["capsules"]["alerts.count"]["declaration"]["logic"]["op"]["audience"] = json!(audience);
    json["capsules"]["alerts.count"]["declaration"]["logic"]["op"]["lifetime"] = json!(if audience == "local" { "run" } else { "session" });
    json["capsules"]["alerts.on_alert.ten"]["declaration"]["logic"]["op"]["value"] = json!("2");
    json["capsules"]["alerts.on_alert.each"]["declaration"]["logic"]["op"]["max_iterations"] = json!(3);
    let sc = &mut json["scripts"][ON_ALERT];
    sc["edges"] = json!([
        {"from":{"capsule":START}, "exit":"next", "to":{"capsule":"alerts.on_alert.each"}},
        {"from":{"capsule":"alerts.on_alert.each"}, "exit":"body", "to":{"capsule":"alerts.on_alert.bump"}},
        {"from":{"capsule":"alerts.on_alert.bump"}, "exit":"next", "to":{"capsule":"alerts.on_alert.big"}},
        {"from":{"capsule":"alerts.on_alert.big"}, "exit":"then", "to":{"capsule":"alerts.on_alert.tell"}},
        {"from":{"capsule":"alerts.on_alert.big"}, "exit":"else", "to":{"capsule":"alerts.on_alert.log"}},
        {"from":{"capsule":"alerts.on_alert.each"}, "exit":"done", "to":{"capsule":"alerts.on_alert.end"}}
    ]);
    for (i, edge) in sc["edges"].as_array_mut().unwrap().iter_mut().enumerate() {
        edge["from"]["revision"] = json!(1);
        edge["to"]["revision"] = json!(1);
        edge["source"] = json!({"capsule":ON_ALERT, "path":format!("/flow/{i}")});
    }
    if wired {
        sc["steps"].as_array_mut().unwrap().push(json!({"capsule":"alerts.count", "revision":1, "source":{"capsule":"alerts.count", "path":""}}));
        sc["wires"].as_array_mut().unwrap().push(json!({
            "from":{"capsule":"alerts.count", "port":"value", "revision":1},
            "to":{"capsule":"alerts.on_alert.add", "port":"a", "revision":1},
            "source":{"capsule":ON_ALERT, "path":"/wires/7"}
        }));
        json["capsules"]["alerts.on_alert.add"]["declaration"]["bindings"] = json!([]);
    }
}

#[test]
fn set_refreshes_variable_bindings_and_a_loop_branch_changes_exit() {
    let image = changed(|json| increment_loop(json, "shared", false));
    let mut session = Session::new(&image, "en-GB");
    let run = session.run(ON_ALERT, START, &alert(&["ann", "bob", "cy", "dan"])).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(session.shared("alerts.count"), Some(&count("3")));
    assert_eq!(run.value("alerts.on_alert.add", "out"), Some(&count("4")));
    assert_eq!(run.steps.iter().filter(|id| *id == "alerts.on_alert.bump").count(), 3);
    assert_eq!(run.steps.iter().filter(|id| *id == "alerts.on_alert.log").count(), 1);
    assert_eq!(run.effects.iter().map(|e| e.ports["to"].clone()).collect::<Vec<_>>(), vec![text("bob"), text("cy")]);
}

#[test]
fn set_refreshes_a_variable_and_rules_two_wires_away() {
    let image = changed(|json| increment_loop(json, "shared", true));
    let mut session = Session::new(&image, "en-GB");
    let run = session.run(ON_ALERT, START, &alert(&["ann", "bob", "cy"])).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(session.shared("alerts.count"), Some(&count("3")));
    assert_eq!(run.value("alerts.count", "value"), Some(&count("3")));
    assert_eq!(run.value("alerts.on_alert.add", "out"), Some(&count("4")));
    assert_eq!(run.value("alerts.on_alert.over", "out"), Some(&Runtime::Known(Value::Bool(true))));
    assert_eq!(run.effects.iter().map(|e| e.ports["to"].clone()).collect::<Vec<_>>(), vec![text("bob"), text("cy")]);
}

#[test]
fn set_refreshes_local_variable_readers_and_each_run_starts_over() {
    let image = changed(|json| increment_loop(json, "local", true));
    let mut session = Session::new(&image, "en-GB");
    for _ in 0..2 {
        let run = session.run(ON_ALERT, START, &alert(&["ann", "bob", "cy"])).unwrap();
        assert_eq!(run.failure, None);
        assert_eq!(run.value("alerts.count", "value"), Some(&count("3")));
        assert_eq!(run.value("alerts.on_alert.add", "out"), Some(&count("4")));
        assert_eq!(run.effects.iter().map(|e| e.ports["to"].clone()).collect::<Vec<_>>(), vec![text("bob"), text("cy")]);
        assert_eq!(session.shared("alerts.count"), None);
    }
}

#[test]
fn a_called_script_set_refreshes_the_callers_variable_readers() {
    let image = changed(|json| {
        // Read add in the branch, call a script that writes count, then read add again for bump.
        for edge in json["scripts"][ON_ALERT]["edges"].as_array_mut().unwrap() {
            match edge["from"]["capsule"].as_str().unwrap() {
                START => edge["to"]["capsule"] = json!("alerts.on_alert.big"),
                "alerts.on_alert.log" => edge["to"]["capsule"] = json!("alerts.on_alert.bump"),
                "alerts.on_alert.bump" => edge["to"]["capsule"] = json!("alerts.on_alert.end"),
                _ => (),
            }
        }
        let mut bump = json["capsules"]["alerts.on_alert.bump"].clone();
        bump["declaration"]["id"] = json!("alerts.log.bump");
        bump["declaration"]["home"]["capsule"] = json!("alerts.log");
        json["capsules"]["alerts.log.bump"] = bump;
        let sc = &mut json["scripts"]["alerts.log"];
        sc["steps"].as_array_mut().unwrap().push(json!({
            "capsule":"alerts.log.bump", "revision":1, "source":{"capsule":"alerts.log.bump", "path":"/home"}
        }));
        let mut next = sc["edges"][0].clone();
        sc["edges"][0]["to"]["capsule"] = json!("alerts.log.bump");
        next["from"]["capsule"] = json!("alerts.log.bump");
        next["source"]["path"] = json!("/flow/1");
        sc["edges"].as_array_mut().unwrap().push(next);
    });
    let inputs = alert(&["ann"]).json("alerts.log.bump", "value", json!("10"));
    let mut session = Session::new(&image, "en-GB");
    let run = session.run(ON_ALERT, START, &inputs).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(session.shared("alerts.count"), Some(&count("11")));
    assert_eq!(run.value("alerts.on_alert.add", "out"), Some(&count("11")));
    assert_eq!(run.value("alerts.on_alert.log", "logged"), Some(&Runtime::Known(Value::Bool(true))));
}

#[test]
fn a_count_over_ten_takes_then_and_the_loop_returns_one_effect_per_person_in_order() {
    let mut session = Session::new(image(), "en-GB");
    // The host's value for the shared count, until a run of this Session sets one.
    let inputs = alert(&["ann", "bob", "cy"]).json("alerts.count", "value", json!("10"));
    let run = session.run(ON_ALERT, START, &inputs).unwrap();
    assert_eq!(run.failure, None);
    let tell = "alerts.on_alert.tell";
    assert_eq!(run.steps, steps(&[START, "alerts.on_alert.bump", "alerts.on_alert.big", "alerts.on_alert.each", tell, tell, tell, "alerts.on_alert.end"]));
    let effects: Vec<_> = run.effects.iter().map(|e| (e.step.as_str(), e.action.as_str(), e.handler.as_str(), e.needs_approval, e.ports["to"].clone(), e.ports["message"].clone())).collect();
    assert_eq!(effects, ["ann", "bob", "cy"].map(|who| (tell, "notify", "notice", false, text(who), text("notice.alert"))));
    assert_eq!(session.shared("alerts.count"), Some(&count("11")));
}

fn loopboth(until: bool) -> Inputs {
    Inputs::new().at(AT).json("loopboth.script.each", "until", json!(until)).json("loopboth.script.tell", "to", json!("ann")).json("loopboth.script.tell", "message", json!("notice.loop"))
}

#[test]
fn a_loop_stops_at_max_iterations_and_until_ends_it_sooner() {
    let (go, each, tell) = ("loopboth.script.go", "loopboth.script.each", "loopboth.script.tell");
    let mut session = Session::new(image(), "en-GB");
    // until stays false: three passes (max_iterations) through the body, then done reaches the same effect once more.
    let run = session.run("loopboth.script", go, &loopboth(false)).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(run.steps, steps(&[go, each, tell, tell, tell, tell]));
    assert_eq!(run.effects.len(), 4);
    assert_eq!(run.value(each, "index"), Some(&Runtime::Known(Value::Int { value: 2, unit: Some("count".into()) })));
    // until is a known true after the first pass.
    let run = session.run("loopboth.script", go, &loopboth(true)).unwrap();
    assert_eq!(run.steps, steps(&[go, each, tell, tell]));
}

#[test]
fn more_effects_than_max_effects_end_the_run_with_a_coded_error() {
    let image = changed(|json| json["capsules"]["loopboth.script"]["declaration"]["logic"]["op"]["max_effects"] = json!(2));
    let run = Session::new(&image, "en-GB").run("loopboth.script", "loopboth.script.go", &loopboth(false)).unwrap();
    match run.failure {
        Some(Runtime::Error { code, reason }) => {
            assert_eq!(code, "refused");
            assert!(reason.contains("max_effects of 2"), "{reason}");
        }
        other => panic!("expected a coded error, got {other:?}"),
    }
    // The two it took before the third are still the host's to take or undo.
    assert_eq!(run.effects.len(), 2);
}

fn error_code(run: &capsule_runtime::ScriptRun) -> &str {
    match &run.failure {
        Some(Runtime::Error { code, .. }) => code,
        other => panic!("expected a coded error, got {other:?}"),
    }
}

#[test]
fn a_run_over_its_step_budget_ends_with_step_budget_and_writes_no_shared_variable() {
    let mut session = Session::new(image(), "en-GB");
    let inputs = alert(&["ann"]).stored("override", ON_ALERT, "logic.step_budget", json!(3));
    let run = session.run(ON_ALERT, START, &inputs).unwrap();
    assert_eq!(error_code(&run), "step_budget");
    // The set step ran, but its shared write is dropped with the run.
    assert_eq!(run.steps, steps(&[START, "alerts.on_alert.bump", "alerts.on_alert.big"]));
    assert_eq!(session.shared("alerts.count"), None);
}

#[test]
fn a_run_past_its_time_budget_on_its_recorded_clock_ends_with_time_budget_and_writes_no_shared_variable() {
    let mut session = Session::new(image(), "en-GB");
    // The default time budget is 1000 ms; the third step reads 1001 ms after the start.
    let run = session.run(ON_ALERT, START, &alert(&["ann"]).clock([AT, AT + 400, AT + 1001])).unwrap();
    assert_eq!(error_code(&run), "time_budget");
    assert_eq!(run.steps, steps(&[START, "alerts.on_alert.bump"]));
    assert_eq!(session.shared("alerts.count"), None);
    // At exactly the budget the run goes on.
    let run = session.run(ON_ALERT, START, &alert(&["ann"]).clock([AT, AT + 1000])).unwrap();
    assert_eq!(run.failure, None);
    // A recorded clock doesn't go back.
    assert_eq!(session.run(ON_ALERT, START, &alert(&["ann"]).clock([AT - 1])).unwrap_err().code, "R_TIME");
}

#[test]
fn an_undeclared_trigger_or_a_payload_not_of_its_event_type_is_refused() {
    let mut session = Session::new(image(), "en-GB");
    let refused = |r: Result<capsule_runtime::ScriptRun, capsule_runtime::Refusal>| r.unwrap_err().code;
    // alerts.log.start is a trigger, but of another script.
    assert_eq!(refused(session.run(ON_ALERT, "alerts.log.start", &alert(&["ann"]))), "R_TRIGGER");
    assert_eq!(refused(session.run(ON_ALERT, "alerts.on_alert.bump", &alert(&["ann"]))), "R_TRIGGER");
    assert_eq!(refused(session.run(ON_ALERT, START, &Inputs::new().at(AT).json(START, "who", json!(5)))), "R_TRIGGER");
    assert_eq!(refused(session.run(ON_ALERT, START, &Inputs::new().at(AT))), "R_TRIGGER");
    // A program isn't a script.
    assert_eq!(refused(session.run("climate.guard", "climate.guard.default", &Inputs::new())), "R_SCRIPT");
    assert_eq!(session.shared("alerts.count"), None);
}

#[test]
fn programs_evaluate_as_before_beside_script_runs() {
    let inputs = Inputs::new().at(AT).json("climate.guard.pick", "when", json!(true)).json("climate.guard.check", "a", json!("60"));
    let fresh = Session::new(image(), "en-GB").evaluate("climate.guard", &inputs).unwrap();
    let mut session = Session::new(image(), "en-GB");
    session.run(ON_ALERT, START, &alert(&["ann"])).unwrap();
    let after = session.evaluate("climate.guard", &inputs).unwrap();
    assert_eq!(after.verdict, fresh.verdict);
    // climate.max_humidity is shared but no script sets it: it reads its starting value, 50.
    assert_eq!(after.value("climate.guard.limit", "out"), Some(&Runtime::Known(Value::Decimal { value: Decimal::parse("50").unwrap(), unit: "percent".into() })));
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
fn binding(port: &str) -> Json {
    json!({"port":port,"source":{"kind":"context","ref":format!("qa.{port}")}})
}
fn probe(docs: &[(String, Json)], ty: &str, id: &str, op: Json, home: Option<&str>) -> Json {
    compiler_support::probe_capsule(docs, ty, id, Some(op), home.map(|h| json!({"capsule":h,"host":if h == "qa.program" {"nodes"} else {"steps"}})))
}
fn compiled(docs: &[(String, Json)]) -> Image {
    let bytes = compiler_support::emit(docs).unwrap_or_else(|r| panic!("{:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}

/// An emitted flow with a pending shared write, a scalar/each call, then a notify step.
fn flow_call_case(script: bool, each: bool, fails: bool) -> Image {
    let mut docs = compiler_support::base();
    let token = json!({"kind":"text","max_bytes":64,"format":"token"});
    let count = json!({"kind":"decimal","unit":"count"});
    let result_type = if each { json!({"kind":"list","item":token,"max_items":3}) } else { token.clone() };
    let mut outer = probe(&docs, "script", "qa.outer", json!({"name":"script","max_effects":4}), None);
    outer["ports"] = json!([port("out", "out", result_type)]);
    outer["flow"] = json!([edge("qa.outer.go","qa.outer.set"), edge("qa.outer.set","qa.outer.call"),
        edge("qa.outer.call","qa.outer.after"), edge("qa.outer.after","qa.outer.end")]);
    outer["wires"] = json!([wire("qa.outer.call","out","qa.outer.end","out")]);
    let mut variable = probe(&docs, "variable", "qa.count", json!({"name":"variable","value_type":count,"value":"0","audience":"shared","lifetime":"session"}), None);
    variable["ports"] = json!([]);
    let trigger = probe(&docs, "step", "qa.outer.go", json!({"name":"trigger","on":"call"}), Some("qa.outer"));
    let mut set = probe(&docs, "step", "qa.outer.set", json!({"name":"set","variable":"qa.count"}), Some("qa.outer"));
    set["bindings"] = json!([binding("value")]);
    let mut call = probe(&docs, "use", "qa.outer.call", json!({"name":"use","component":"qa.callee","revision":1}), Some("qa.outer"));
    if each { call["logic"]["op"]["each"] = json!(true); call["logic"]["op"]["max_items"] = json!(3.0); }
    call["bindings"] = json!([binding("item"),binding("tag")]);
    let mut after = probe(&docs, "step", "qa.outer.after", json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false}), Some("qa.outer"));
    after["bindings"] = json!([binding("to"),binding("message")]);
    let end = probe(&docs, "step", "qa.outer.end", json!({"name":"return"}), Some("qa.outer"));
    let mut callee = probe(&docs, "script", "qa.callee", json!({"name":"script","max_effects":1}), None);
    callee["ports"] = json!([port("item","in",token.clone()),port("tag","in",token.clone()),port("out","out",token.clone())]);
    let mut capsules = vec![outer,variable,trigger,set,call,after,end];
    if script {
        callee["flow"] = json!([edge("qa.callee.go","qa.callee.tell"),edge("qa.callee.tell","qa.callee.end")]);
        callee["wires"] = json!([wire("qa.callee","item","qa.callee.tell","to"),wire("qa.callee","item","qa.callee.end","out")]);
        for (id, op) in [("qa.callee.go", json!({"name":"trigger","on":"call"})),
                         ("qa.callee.tell", json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false})),
                         ("qa.callee.end", json!({"name":"return"}))] {
            let mut step = probe(&docs,"step",id,op,None);
            step["home"] = json!({"capsule":"qa.callee","host":"steps"});
            if id.ends_with("tell") { step["bindings"] = json!([binding("message")]); }
            capsules.push(step);
        }
    } else {
        callee["flow"] = json!([edge("qa.callee.go","qa.callee.end")]);
        callee["wires"] = json!([wire("qa.callee","item","qa.callee.invoke","item"),wire("qa.callee.invoke","out","qa.callee.end","out")]);
        capsules.push(probe(&docs,"step","qa.callee.go",json!({"name":"trigger","on":"call"}),Some("qa.callee")));
        capsules.push(probe(&docs,"step","qa.callee.end",json!({"name":"return"}),Some("qa.callee")));
        capsules.push(probe(&docs,"use","qa.callee.invoke",json!({"name":"use","component":"qa.program","revision":1}),Some("qa.callee")));
        let mut program = probe(&docs,"program","qa.program",json!({"name":"program","max_effects":0}),None);
        program["ports"] = json!([port("item","in",token.clone()),port("out","out",token)]);
        program["wires"] = json!([wire("qa.program","item","qa.program","out")]);
        capsules.push(program);
        if fails {
            capsules.push(probe(&docs,"rule","qa.program.fail",json!({"name":"fail","code":"refused","reason_key":"capsule.menus.default.title"}),Some("qa.program")));
        }
        let mut reader = probe(&docs,"program","qa.reader",json!({"name":"program","max_effects":0}),None);
        reader["ports"] = json!([port("item","in",json!({"kind":"text","max_bytes":64,"format":"token"})),
            port("out","out",json!({"kind":"text","max_bytes":64,"format":"token"}))]);
        reader["wires"] = json!([wire("qa.reader","item","qa.reader.use","item"),wire("qa.reader.use","out","qa.reader","out")]);
        let mut read_use = probe(&docs,"use","qa.reader.use",json!({"name":"use","component":"qa.program","revision":1}),None);
        read_use["home"] = json!({"capsule":"qa.reader","host":"nodes"});
        capsules.extend([reader,read_use]);
    }
    capsules.push(callee);
    docs.extend(capsules.into_iter().map(|c| (c["id"].as_str().unwrap().to_string(),c)));
    compiled(&docs)
}
fn call_inputs(items: Json) -> Inputs {
    Inputs::new().at(AT).json("qa.outer.set","value",json!("1")).json("qa.outer.call","tag",items.clone()).json("qa.outer.call","item",items)
        .json("qa.outer.after","to",json!("after")).json("qa.outer.after","message",json!("notice"))
        .json("qa.callee.tell","message",json!("notice"))
}

#[test]
fn a_failed_program_flow_call_stops_scalar_and_each_runs_without_shared_writes_or_later_effects() {
    for each in [false,true] {
        let image = flow_call_case(false,each,true);
        let mut session = Session::new(&image,"en-GB");
        let run = session.run("qa.outer","qa.outer.go",&call_inputs(if each {json!(["ann","bob"])} else {json!("ann")})).unwrap();
        assert_eq!(error_code(&run),"refused");
        assert_eq!(session.shared("qa.count"),None);
        assert!(run.effects.is_empty());
        assert!(!run.steps.iter().any(|id| id == "qa.outer.after"));
        let e = Session::new(&image,"en-GB").evaluate("qa.reader",&Inputs::new().at(AT).json("qa.reader","item",json!("ann"))).unwrap();
        assert_eq!(e.failure,None,"a program use retains its value/error-port API");
        assert_eq!(e.value("qa.reader.use","error_code"),Some(&text("refused")));
        assert!(matches!(e.outputs["out"],Runtime::Error { .. }));
    }
}

#[test]
fn each_script_calls_collect_lists_and_keep_effect_order_and_budgets() {
    let image = flow_call_case(true,true,false);
    let mut session = Session::new(&image,"en-GB");
    let inputs = call_inputs(json!(["ann","bob","cy"]));
    let run = session.run("qa.outer","qa.outer.go",&inputs).unwrap();
    assert_eq!(run.failure,None);
    assert_eq!(run.outputs["out"],Runtime::Known(Value::List(vec![Value::Text("ann".into()),Value::Text("bob".into()),Value::Text("cy".into())])));
    assert_eq!(run.effects.iter().map(|e| e.ports["to"].clone()).collect::<Vec<_>>(),vec![text("ann"),text("bob"),text("cy"),text("after")]);
    let mut fresh = Session::new(&image,"en-GB");
    let run = fresh.run("qa.outer","qa.outer.go",&inputs.clone().stored("override","qa.outer","logic.step_budget",json!(8))).unwrap();
    assert_eq!(error_code(&run),"step_budget");
    assert_eq!(fresh.shared("qa.count"),None);
    assert!(!run.steps.iter().any(|id| id == "qa.outer.after"));
    let run = session.run("qa.outer","qa.outer.go",&call_inputs(json!(["ann","bob","cy","dan"]))).unwrap();
    assert!(run.failure.is_some());
    assert!(run.effects.is_empty());
    for inputs in [call_inputs(json!(["ann","bob"])).json("qa.outer.call","tag",json!(["ann"])),
                   call_inputs(json!(["ann",true]))] {
        let run = Session::new(&image,"en-GB").run("qa.outer","qa.outer.go",&inputs).unwrap();
        assert!(run.failure.is_some());
        assert!(run.effects.is_empty());
    }
}

#[test]
fn successful_program_calls_keep_scalar_and_each_outputs() {
    for each in [false,true] {
        let image = flow_call_case(false,each,false);
        let run = Session::new(&image,"en-GB").run("qa.outer","qa.outer.go",&call_inputs(if each {json!(["ann","bob"])} else {json!("ann")})).unwrap();
        assert_eq!(run.failure,None);
        assert_eq!(run.outputs["out"],if each {Runtime::Known(Value::List(vec![Value::Text("ann".into()),Value::Text("bob".into())]))} else {text("ann")});
        assert_eq!(run.effects.len(),1);
    }
}

fn feedback_case(stateful: bool) -> Vec<(String, Json)> {
    let mut docs = compiler_support::base();
    let count = json!({"kind":"decimal","unit":"count"});
    let mut script = probe(&docs,"script","qa.feedback",json!({"name":"script","max_effects":0}),None);
    script["ports"] = json!([port("out","out",count.clone())]);
    script["flow"] = json!([edge("qa.feedback.go","qa.feedback.end")]);
    script["wires"] = json!([wire("qa.feedback.cache","out","qa.feedback.pick","value"),
        wire("qa.feedback.zero","out","qa.feedback.pick","otherwise"),wire("qa.feedback.pick","out","qa.feedback.add","a"),
        wire("qa.feedback.one","out","qa.feedback.add","b"),wire("qa.feedback.add","out","qa.feedback.cache","value"),
        wire("qa.feedback.pick","out","qa.feedback.end","out")]);
    if !stateful { script["wires"].as_array_mut().unwrap().push(wire("qa.feedback.zero","out","qa.feedback.cache","otherwise")); }
    let mut caps = vec![script];
    for (ty,id,op) in [("step","go",json!({"name":"trigger","on":"call"})),("step","end",json!({"name":"return"})),
        ("rule","zero",json!({"name":"const","value_type":count,"value":"0"})),
        ("rule","one",json!({"name":"const","value_type":count,"value":"1"})),
        ("rule","pick",json!({"name":"fallback"})),("rule","add",json!({"name":"math","fn":"add"})),
        ("rule","cache",if stateful {json!({"name":"cache","max_age_ms":1000})} else {json!({"name":"fallback"})})] {
        let mut c = probe(&docs,ty,&format!("qa.feedback.{id}"),op,Some("qa.feedback"));
        if id == "pick" || id == "cache" {
            let mut ports = vec![port("value","in",count.clone()),port("out","out",count.clone())];
            if id == "pick" || !stateful { ports.push(port("otherwise","in",count.clone())); }
            c["ports"] = json!(ports);
        } else if id == "add" { c["ports"] = json!([port("a","in",count.clone()),port("b","in",count.clone()),port("out","out",count.clone())]); }
        caps.push(c);
    }
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().to_string(),c)));
    docs
}

#[test]
fn script_feedback_reads_previous_values_and_retains_them_between_runs() {
    let image = compiled(&feedback_case(true));
    let mut session = Session::new(&image,"en-GB");
    for expected in ["0","1","2"] {
        let run = session.run("qa.feedback","qa.feedback.go",&Inputs::new().at(AT)).unwrap();
        assert_eq!(run.failure,None);
        assert_eq!(run.outputs["out"],count(expected));
    }
    let refused = compiler_support::emit(&feedback_case(false)).err().expect("a cycle without state is refused");
    assert!(compiler_support::reasons(&refused).iter().any(|r| r.starts_with("L_WIRE_CYCLE ")),"{:?}",compiler_support::reasons(&refused));
}

#[test]
fn a_feedback_value_through_a_stateful_op_reads_alike_twice_in_a_run_and_moves_on_in_the_next() {
    // The feedback script's pick, read by a set step and, after the set drops every worked-out value, by return.
    let mut docs = feedback_case(true);
    let ty = json!({"kind":"decimal","unit":"count"});
    let script = compiler_support::capsule_mut(&mut docs, "qa.feedback");
    script["flow"] = json!([edge("qa.feedback.go","qa.feedback.keep"),edge("qa.feedback.keep","qa.feedback.end")]);
    script["wires"].as_array_mut().unwrap().push(wire("qa.feedback.pick","out","qa.feedback.keep","value"));
    let mut seen = probe(&docs,"variable","qa.seen",json!({"name":"variable","value_type":ty,"value":"0","audience":"shared","lifetime":"session"}),None);
    seen["ports"] = json!([]);
    let keep = probe(&docs,"step","qa.feedback.keep",json!({"name":"set","variable":"qa.seen"}),Some("qa.feedback"));
    docs.extend([seen,keep].into_iter().map(|c| (c["id"].as_str().unwrap().to_string(),c)));
    let image = compiled(&docs);
    let mut session = Session::new(&image,"en-GB");
    for expected in ["0","1","2"] {
        let run = session.run("qa.feedback","qa.feedback.go",&Inputs::new().at(AT)).unwrap();
        assert_eq!(run.failure,None);
        assert_eq!(run.steps,steps(&["qa.feedback.go","qa.feedback.keep","qa.feedback.end"]));
        assert_eq!(session.shared("qa.seen"),Some(&count(expected)));
        assert_eq!(run.outputs["out"],count(expected));
    }
}

/// An emitted script whose repeat_until loop asks for a notify effect on each of its three passes, beside an emit rule
/// raising state-and-time.json's lifetimes.finished, its when and value given by the host. The compiler counts the emit
/// against max_effects too: four.
fn emitter() -> Image {
    let mut docs = compiler_support::world(&["state-and-time"]);
    let mut script = probe(&docs,"script","qa.emitter",json!({"name":"script","max_effects":4}),None);
    script["flow"] = json!([edge("qa.emitter.go","qa.emitter.each"),{"from":"qa.emitter.each","exit":"body","to":"qa.emitter.tell"}]);
    let mut caps = vec![script];
    for (ty,id,op,bound) in [("step","go",json!({"name":"trigger","on":"call"}),vec![]),
        ("step","each",json!({"name":"loop","kind":"repeat_until","max_iterations":3}),vec!["until"]),
        ("step","tell",json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false}),vec!["to","message"]),
        ("rule","raise",json!({"name":"emit","event":"lifetimes.finished","needs_approval":false}),vec!["when","value"])] {
        let mut c = probe(&docs,ty,&format!("qa.emitter.{id}"),op,Some("qa.emitter"));
        if !bound.is_empty() { c["bindings"] = json!(bound.into_iter().map(binding).collect::<Vec<_>>()); }
        caps.push(c);
    }
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().to_string(),c)));
    compiled(&docs)
}

#[test]
fn an_emit_in_a_script_raises_its_event_once_beside_its_effects_and_only_on_a_known_true() {
    let image = emitter();
    let inputs = |when: Option<bool>| {
        let inputs = Inputs::new().at(AT).json("qa.emitter.each","until",json!(false)).json("qa.emitter.tell","to",json!("ann"))
            .json("qa.emitter.tell","message",json!("notice")).json("qa.emitter.raise","value",json!(true));
        match when { Some(when) => inputs.json("qa.emitter.raise","when",json!(when)), None => inputs }
    };
    let run = Session::new(&image,"en-GB").run("qa.emitter","qa.emitter.go",&inputs(Some(true))).unwrap();
    assert_eq!(run.failure,None);
    assert_eq!(run.effects.len(),3);
    // Once for the run, though the loop passes three times.
    let emits: Vec<_> = run.emits.iter().map(|e| (e.capsule.as_str(),e.event.as_str(),e.payload["value"].clone())).collect();
    assert_eq!(emits,vec![("qa.emitter.raise","lifetimes.finished",Runtime::Known(Value::Bool(true)))]);
    // A false or an unknown when raises nothing; the effects are the same.
    for when in [Some(false),None] {
        let run = Session::new(&image,"en-GB").run("qa.emitter","qa.emitter.go",&inputs(when)).unwrap();
        assert_eq!(run.failure,None);
        assert_eq!(run.effects.len(),3);
        assert!(run.emits.is_empty(),"{when:?}");
    }
}

#[test]
fn whole_number_limits_written_3_0_read_as_3_and_3_5_is_refused() {
    // Budgets from a setting layer.
    for (budget, time) in [(json!(3),json!(1000)),(json!(3.0),json!(1000.0))] {
        let mut session = Session::new(image(),"en-GB");
        let run = session.run(ON_ALERT,START,&alert(&["ann"]).stored("override",ON_ALERT,"logic.step_budget",budget)).unwrap();
        assert_eq!(error_code(&run),"step_budget");
        assert_eq!(run.steps,steps(&[START,"alerts.on_alert.bump","alerts.on_alert.big"]));
        let run = session.run(ON_ALERT,START,&alert(&["ann"]).clock([AT,AT + 400,AT + 1001]).stored("override",ON_ALERT,"logic.time_budget_ms",time)).unwrap();
        assert_eq!(error_code(&run),"time_budget");
    }
    for setting in ["logic.step_budget","logic.time_budget_ms"] {
        let refused = Session::new(image(),"en-GB").run(ON_ALERT,START,&alert(&["ann"]).stored("override",ON_ALERT,setting,json!(3.5))).unwrap_err();
        assert_eq!(refused.code,"R_SETTING","{setting}");
    }
    // Limits in the compiled op: max_iterations and max_effects.
    for (passes, effects) in [(json!(2),json!(3)),(json!(2.0),json!(3.0))] {
        let image = changed(|json| {
            json["capsules"]["loopboth.script.each"]["declaration"]["logic"]["op"]["max_iterations"] = passes;
            json["capsules"]["loopboth.script"]["declaration"]["logic"]["op"]["max_effects"] = effects;
        });
        let run = Session::new(&image,"en-GB").run("loopboth.script","loopboth.script.go",&loopboth(false)).unwrap();
        assert_eq!(run.failure,None);
        assert_eq!(run.steps,steps(&["loopboth.script.go","loopboth.script.each","loopboth.script.tell","loopboth.script.tell","loopboth.script.tell"]));
    }
    let mut json: Json = serde_json::from_slice(emitted()).unwrap();
    for (capsule, limit) in [("loopboth.script.each","max_iterations"),("loopboth.script","max_effects")] {
        let mut bad = json.clone();
        bad["capsules"][capsule]["declaration"]["logic"]["op"][limit] = json!(3.5);
        bad["capsules"][capsule]["execution"]["op"][limit] = json!(3.5);
        assert!(Image::load(&serde_json::to_vec(&bad).unwrap()).is_err(),"{limit}");
    }
    json["capsules"]["loopboth.script"]["execution"]["op"]["max_effects"] = json!(4.0);
    json["capsules"]["loopboth.script"]["declaration"]["logic"]["op"]["max_effects"] = json!(4.0);
    assert!(Image::load(&serde_json::to_vec(&json).unwrap()).is_ok());
}

// trace: IMP-0011 REQ-0037 TST-0022
mod byte_budget_acceptance {
    use super::*;

    const SCRIPT: &str = "qa.bytes";
    const GO: &str = "qa.bytes.go";
    const CALL: &str = "qa.bytes.call";
    const END: &str = "qa.bytes.end";

    // The catalogue says "encoded size" without specifying an encoding. These tests use the ticket's
    // fallback: compact canonical JSON in UTF-8, without a Runtime wrapper or allocator overhead.
    // Strings and lists of strings avoid number spelling and object key order affecting this oracle.
    fn encoded(value: &Json) -> u64 {
        serde_json::to_vec(value).unwrap().len() as u64
    }

    fn world(values: &[Json]) -> Vec<(String, Json)> {
        let mut docs = compiler_support::base();
        let mut script = probe(&docs, "script", SCRIPT, json!({"name":"script","max_effects":8}), None);
        script["flow"] = json!([edge(GO, CALL),
            {"from":CALL,"exit":"then","to":END}, {"from":CALL,"exit":"else","to":END}]);
        script["wires"] = json!([wire("qa.bytes.all", "out", CALL, "when")]);
        let mut capsules = vec![script,
            probe(&docs, "step", GO, json!({"name":"trigger","on":"call"}), Some(SCRIPT)),
            probe(&docs, "step", CALL, json!({"name":"branch"}), Some(SCRIPT)),
            probe(&docs, "step", END, json!({"name":"return"}), Some(SCRIPT)),
            probe(&docs, "rule", "qa.bytes.all", json!({"name":"all"}), Some(SCRIPT))];
        let mut wires = vec![wire("qa.bytes.all", "out", CALL, "when")];
        for (i, value) in values.iter().enumerate() {
            let id = format!("qa.bytes.value{i}");
            let compare = format!("qa.bytes.compare{i}");
            let text = json!({"kind":"text","max_bytes":4096,"format":"plain"});
            let vt = if value.is_array() { json!({"kind":"list","item":text,"max_items":16}) } else { text };
            capsules.push(probe(&docs, "rule", &id,
                json!({"name":"const","value_type":vt,"value":value}), Some(SCRIPT)));
            let mut cmp = probe(&docs, "rule", &compare, json!({"name":"compare","cmp":"eq"}), Some(SCRIPT));
            cmp["ports"] = json!([port("a", "in", vt.clone()), port("b", "in", vt), port("out", "out", json!({"kind":"bool"}))]);
            capsules.push(cmp);
            wires.extend([wire(&id, "out", &compare, "a"), wire(&id, "out", &compare, "b"),
                wire(&compare, "out", "qa.bytes.all", "in")]);
        }
        capsules[0]["wires"] = json!(wires);
        // No input payload, script outputs or effects. Retained values are the constants, one known true
        // per comparison and one known true from all. Wiring aliases do not produce additional values.
        docs.extend(capsules.into_iter().map(|c| (c["id"].as_str().unwrap().to_string(), c)));
        docs
    }

    fn run(image: &Image, inputs: &Inputs) -> capsule_runtime::ScriptRun {
        Session::new(image, "en-GB").run(SCRIPT, GO, inputs).unwrap()
    }

    fn limit(setting: &str, bytes: u64) -> Inputs {
        Inputs::new().at(AT).stored("override", SCRIPT, setting, json!(bytes))
    }

    #[test]
    fn value_bytes_counts_json_quotes_utf8_and_escapes_at_the_boundary() {
        for value in [json!("abcdef"), json!("é🦀"), json!("a\n\"\\")] {
            let size = encoded(&value);
            let image = compiled(&world(&[value]));
            for budget in [size + 1, size] {
                assert_eq!(run(&image, &limit("logic.value_bytes", budget)).failure, None);
            }
            let over = run(&image, &limit("logic.value_bytes", size - 1));
            // Main returns success: it never reads logic.value_bytes.
            assert_eq!(error_code(&over), "value_size");
            assert!(!over.steps.iter().any(|step| step == END));
        }
    }

    #[test]
    fn value_bytes_counts_the_whole_list_including_json_structure() {
        let value = json!(["ab", "é", "\n"]);
        let size = encoded(&value);
        let image = compiled(&world(&[value]));
        assert_eq!(run(&image, &limit("logic.value_bytes", size)).failure, None);
        // Every element fits; the complete list is one byte past its budget. Main succeeds.
        assert_eq!(error_code(&run(&image, &limit("logic.value_bytes", size - 1))), "value_size");
    }

    #[test]
    fn memory_bytes_sums_simultaneously_live_values_and_allows_exactly_the_limit() {
        let values = [json!("abcdef"), json!("1234567")];
        let total: u64 = values.iter().map(encoded).sum::<u64>() + 3 * encoded(&json!(true));
        assert_eq!(total, 29);
        let image = compiled(&world(&values));
        let inputs = |budget| limit("logic.memory_bytes", budget)
            .stored("override", SCRIPT, "logic.value_bytes", json!(9));
        for budget in [total + 1, total] {
            assert_eq!(run(&image, &inputs(budget)).failure, None);
        }
        // Every value fits nine bytes; the two texts and three true values exceed twenty-eight.
        // Main succeeds because it never reads logic.memory_bytes.
        let over = run(&image, &inputs(total - 1));
        assert_eq!(error_code(&over), "memory_budget");
        assert!(!over.steps.iter().any(|step| step == END));
    }

    fn setting_layers(setting: &str, code: &str) {
        let values = [json!("abcdef"), json!("1234567")];
        let size = if setting == "logic.value_bytes" { 9 } else { 29 };
        let mut docs = world(&values);
        compiler_support::capsule_mut(&mut docs, SCRIPT)["values"] = json!({setting:size - 1});
        let image = compiled(&docs);
        // Override wins over a lower system value and the capsule's own value; integral floats work too.
        for budget in [json!(size), json!(size as f64)] {
            let inputs = Inputs::new().at(AT).stored("system", SCRIPT, setting, json!(size - 1))
                .stored("override", SCRIPT, setting, budget);
            assert_eq!(run(&image, &inputs).failure, None);
        }
        // A later system layer can also raise the capsule's own limit.
        assert_eq!(run(&image, &Inputs::new().at(AT).stored("system", SCRIPT, setting, json!(size))).failure, None);
        // The own value is one byte too small. Main ignores it and succeeds.
        assert_eq!(error_code(&run(&image, &Inputs::new().at(AT))), code);
        // Stored limits must be enforced, rather than just the compiled own value.
        let image = compiled(&world(&values));
        for store in ["system", "override"] {
            let inputs = Inputs::new().at(AT).stored(store, SCRIPT, setting, json!(size - 1));
            assert_eq!(error_code(&run(&image, &inputs)), code, "{store}");
        }
    }

    #[test]
    fn value_bytes_resolves_own_system_and_override_layers() {
        setting_layers("logic.value_bytes", "value_size");
    }

    #[test]
    fn memory_bytes_resolves_own_system_and_override_layers() {
        setting_layers("logic.memory_bytes", "memory_budget");
    }

    #[test]
    fn memory_bytes_starts_fresh_for_independent_runs() {
        let image = compiled(&world(&[json!("abcdef"), json!("1234567")]));
        let mut session = Session::new(&image, "en-GB");
        for _ in 0..2 {
            let result = session.run(SCRIPT, GO, &limit("logic.memory_bytes", 29)).unwrap();
            assert_eq!(result.failure, None);
            assert!(result.steps.iter().any(|step| step == END));
        }
        // Previous runs must not accumulate charges; this run rejects a genuinely oversized live set.
        // Main succeeds here.
        let over = session.run(SCRIPT, GO, &limit("logic.memory_bytes", 28)).unwrap();
        assert_eq!(error_code(&over), "memory_budget");
    }

    #[test]
    fn byte_limits_reject_fractional_or_out_of_range_setting_values() {
        let image = compiled(&world(&[json!("abcdef")]));
        for setting in ["logic.value_bytes", "logic.memory_bytes"] {
            for value in [json!(3.5), json!(0), json!("64")] {
                let inputs = Inputs::new().at(AT).stored("override", SCRIPT, setting, value);
                // Main does not resolve these settings, so it accepts even malformed limits.
                let refused = Session::new(&image, "en-GB").run(SCRIPT, GO, &inputs).unwrap_err();
                assert_eq!(refused.code, "R_SETTING");
            }
        }
    }

    fn notification(docs: &[(String, Json)], id: &str) -> Json {
        let mut effect = probe(docs, "step", id,
            json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false}), Some(SCRIPT));
        effect["bindings"] = json!([binding("to"), binding("message")]);
        effect
    }

    fn notice_inputs(setting: &str) -> Inputs {
        let mut inputs = limit(setting, 64);
        for id in ["qa.bytes.recovered", "qa.bytes.before", "qa.bytes.cleanup", "qa.bytes.undo"] {
            inputs = inputs.json(id, "to", json!("ann")).json(id, "message", json!("notice"));
        }
        inputs
    }

    #[test]
    fn caught_value_size_takes_its_catch_exit_without_failing_the_run() {
        let mut docs = world(&[json!("x".repeat(128))]);
        let recovered = "qa.bytes.recovered";
        compiler_support::capsule_mut(&mut docs, SCRIPT)["flow"] = json!([
            edge(GO, CALL), {"from":CALL,"exit":"then","to":END}, {"from":CALL,"exit":"else","to":END},
            {"from":CALL,"exit":"catch","codes":["value_size"],"to":recovered}, edge(recovered, END)]);
        let effect = notification(&docs, recovered);
        docs.push((recovered.into(), effect));
        let image = compiled(&docs);
        let result = run(&image, &notice_inputs("logic.value_bytes"));
        assert_eq!(result.failure, None);
        // Main succeeds via the normal edge, so the required recovery effect is absent.
        assert_eq!(result.effects.iter().map(|e| e.step.as_str()).collect::<Vec<_>>(), vec![recovered]);
        let own_steps: Vec<_> = result.steps.iter().filter(|step| step.starts_with("qa.bytes.")).cloned().collect();
        assert_eq!(own_steps, steps(&[GO, CALL, recovered, END]));
    }

    #[test]
    fn byte_budget_errors_run_finally_then_compensate_the_completed_effect() {
        for (setting, code) in [("logic.value_bytes", "value_size"), ("logic.memory_bytes", "memory_budget")] {
            let mut docs = world(&[json!("x".repeat(128))]);
            let (before, cleanup, undo) = ("qa.bytes.before", "qa.bytes.cleanup", "qa.bytes.undo");
            let mut prior = notification(&docs, before);
            prior["logic"]["op"]["compensate"] = json!(undo);
            let effects = [prior, notification(&docs, cleanup), notification(&docs, undo)];
            docs.extend(effects.into_iter().map(|c| (c["id"].as_str().unwrap().to_string(), c)));
            let script = compiler_support::capsule_mut(&mut docs, SCRIPT);
            script["finally"] = json!(cleanup);
            // The compensation step is reachable only through the completed effect's compensation link.
            script["flow"] = json!([edge(GO, before), edge(before, CALL),
                {"from":CALL,"exit":"then","to":END}, {"from":CALL,"exit":"else","to":END},
                {"from":GO,"exit":"finally","to":cleanup},
                {"from":before,"exit":"finally","to":cleanup},
                {"from":CALL,"exit":"finally","to":cleanup},
                {"from":END,"exit":"finally","to":cleanup}]);
            let image = compiled(&docs);
            let result = run(&image, &notice_inputs(setting));
            // Main returns success and leaves only the forward effect.
            assert_eq!(error_code(&result), code);
            assert_eq!(result.effects.iter().map(|e| e.step.as_str()).collect::<Vec<_>>(), vec![before, cleanup, undo]);
            assert!(!result.steps.iter().any(|step| step == END));
        }
    }
}

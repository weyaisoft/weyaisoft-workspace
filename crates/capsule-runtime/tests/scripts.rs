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

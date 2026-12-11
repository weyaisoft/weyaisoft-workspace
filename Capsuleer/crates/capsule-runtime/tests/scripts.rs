// trace: ARC-0011
// trace: REQ-0051 TST-0025 TST-0036
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0022 TST-0023 TST-0034 REQ-0007
//! Script runs (runtime stage two) on the valid corpus's image, emitted as tests/corpus.rs emits it: logic-script.json's
//! alerts.on_alert (a shared count, a branch, a loop of notify effects and a call of alerts.log), loop-exits-effects.json's
//! loopboth.script (a repeat_until loop whose body and done exits reach one effect), logic-variables-select.json's
//! climate.guard program and error-handling.json's errorcases.s (catch exits by code and a finally entry).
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

/// Ticket 1148 acceptance contract. All arrivals enter after the specified executed step/node of request 0,
/// while it is still running; array position + 1 identifies each arriving request. Completion records are in
/// execution order. Overflow records identify the dropped/refused request and carry queue_full naming its trigger.
/// Each request supplies its own execution clock and stored setting layers. These are arrivals, not causal events.
mod queue_acceptance {
    use super::*;
    use capsule_runtime::{Evaluation, Refusal, Resolved, ScriptRun};

    type ScriptBatch = Result<(Vec<(usize, ScriptRun)>, Vec<(usize, Runtime)>), Refusal>;
    type ProgramBatch = Result<(Vec<(usize, Evaluation)>, Vec<(usize, Runtime)>), Refusal>;

    // Red-spec bridge only: main has no arrival API. An inherent Session method takes precedence over these
    // methods once implemented. There is no queue implementation or expected-result construction in this bridge.
    // Keeping the bridge lets each case compile and fail independently instead of one missing-method compiler error.
    trait MissingQueueApi {
        fn run_with_arrivals(&mut self, _script: &str, _trigger: &str, _inputs: &Inputs,
            _after_step: usize, _arrivals: &[(&str, Inputs)]) -> ScriptBatch {
            panic!("ticket 1148: Session::run_with_arrivals queue API is missing")
        }
        fn evaluate_with_arrivals(&mut self, _program: &str, _inputs: &Inputs,
            _after_node: usize, _arrivals: &[Inputs]) -> ProgramBatch {
            panic!("ticket 1148: Session::evaluate_with_arrivals queue API is missing")
        }
    }
    impl MissingQueueApi for Session<'_> {}

    fn script_input(policy: &str, capacity: usize, request: usize) -> Inputs {
        let person = ["active", "first", "second", "arriving"][request];
        alert(&[person]).at(AT + request as i64 * 2000)
            .json("alerts.count", "value", json!("10"))
            .stored("override", ON_ALERT, "logic.queue_policy", json!(policy))
            .stored("override", ON_ALERT, "logic.queue_length", json!(capacity))
    }
    fn assert_settings(capsule: &str, inputs: &Inputs, policy: &str, capacity: usize) {
        for (setting, expected) in [("logic.queue_policy", json!(policy)), ("logic.queue_length", json!(capacity))] {
            match image().setting(capsule, setting, inputs).unwrap() {
                Resolved::Value { value, .. } => assert_eq!(value, expected),
                other => panic!("queue fixture did not resolve {setting}: {other:?}"),
            }
        }
    }
    fn assert_overflows(actual: &[(usize, Runtime)], expected: &[usize], trigger: &str) {
        assert_eq!(actual.iter().map(|(request, _)| *request).collect::<Vec<_>>(), expected);
        for (_, failure) in actual {
            match failure {
                Runtime::Error { code, reason } => {
                    assert_eq!(code, "queue_full");
                    assert!(reason.contains(trigger), "overflow must name {trigger}: {reason}");
                }
                other => panic!("queue overflow must be a coded error: {other:?}"),
            }
        }
    }
    fn script_case(policy: &str, capacity: usize, survivors: &[usize], dropped: &[usize]) {
        let inputs: Vec<_> = (0..4).map(|request| script_input(policy, capacity, request)).collect();
        assert_settings(ON_ALERT, &inputs[0], policy, capacity);
        let mut control = Session::new(image(), "en-GB");
        let expected: Vec<_> = survivors.iter().map(|&request|
            (request, control.run(ON_ALERT, START, &inputs[request]).unwrap())).collect();
        assert!(expected.iter().all(|(_, run)| run.failure.is_none() && !run.effects.is_empty()));
        let arrivals: Vec<_> = inputs[1..].iter().cloned().map(|input| (START, input)).collect();
        let mut session = Session::new(image(), "en-GB");
        // After bump: the active run has a pending shared write, but has not reached its branch/effects/end.
        let (runs, overflows) = session.run_with_arrivals(ON_ALERT, START, &inputs[0], 2, &arrivals).unwrap();
        assert_eq!(runs, expected, "queued inputs, side effects and shared writes must match serial execution");
        assert_eq!(session.shared("alerts.count"), control.shared("alerts.count"));
        assert_overflows(&overflows, dropped, START);
    }

    /// Done 1/4: capacity counts waiting requests, not request 0. All three waiting requests fit and run FIFO.
    /// Expected on main: missing run_with_arrivals API, before any queue assertions can pass.
    #[test]
    fn waiting_triggers_run_after_the_active_run_in_arrival_order() {
        script_case("refuse", 3, &[0, 1, 2, 3], &[]);
    }
    /// Done 2/4: full [1,2] evicts 1, admits 3, preserves the active run and reports 1 with queue_full.
    #[test]
    fn full_drop_oldest_evicts_the_oldest_waiting_trigger() {
        script_case("drop_oldest", 2, &[0, 2, 3], &[1]);
    }
    /// Done 2/4: full [1,2] evicts 2, not incoming 3; surviving queue is [1,3], with queue_full for 2.
    #[test]
    fn full_drop_newest_evicts_the_newest_waiting_trigger_not_the_arrival() {
        script_case("drop_newest", 2, &[0, 1, 3], &[2]);
    }
    /// Done 2/4: full [1,2] refuses incoming 3 and leaves the waiting queue and active run unchanged.
    #[test]
    fn full_refuse_preserves_waiters_and_refuses_the_arrival() {
        script_case("refuse", 2, &[0, 1, 2], &[3]);
    }
    /// Done 2/4: no waiting trigger can be evicted at zero capacity; drop the arrival and report it.
    #[test]
    fn zero_capacity_drop_oldest_drops_each_arrival() {
        script_case("drop_oldest", 0, &[0], &[1, 2, 3]);
    }
    #[test]
    fn zero_capacity_drop_newest_drops_each_arrival() {
        script_case("drop_newest", 0, &[0], &[1, 2, 3]);
    }
    #[test]
    fn zero_capacity_refuse_refuses_each_arrival() {
        script_case("refuse", 0, &[0], &[1, 2, 3]);
    }

    fn named_overflow_case(policy: &str, survivors: &[usize], dropped: usize) {
        let script = "alerts.log";
        let triggers = ["alerts.log.start", "alerts.log.first", "alerts.log.second", "alerts.log.arriving"];
        let image = changed(|json| {
            let original = json["capsules"][triggers[0]].clone();
            let entry = json["scripts"][script]["steps"].as_array().unwrap().iter()
                .find(|step| step["capsule"] == triggers[0]).unwrap().clone();
            let edge = json["scripts"][script]["edges"].as_array().unwrap().iter()
                .find(|edge| edge["from"]["capsule"] == triggers[0]).unwrap().clone();
            for trigger in &triggers[1..] {
                let mut capsule = original.clone(); capsule["declaration"]["id"] = json!(trigger);
                json["capsules"][*trigger] = capsule;
                let mut step = entry.clone(); step["capsule"] = json!(trigger);
                json["scripts"][script]["steps"].as_array_mut().unwrap().push(step);
                let mut arrival_edge = edge.clone(); arrival_edge["from"]["capsule"] = json!(trigger);
                json["scripts"][script]["edges"].as_array_mut().unwrap().push(arrival_edge);
            }
        });
        let inputs: Vec<_> = (0..4).map(|request| Inputs::new().at(AT + request as i64 * 2000)
            .stored("override", script, "logic.queue_policy", json!(policy))
            .stored("override", script, "logic.queue_length", json!(2))).collect();
        let mut control = Session::new(&image, "en-GB");
        let expected: Vec<_> = survivors.iter().map(|&request|
            (request, control.run(script, triggers[request], &inputs[request]).unwrap())).collect();
        assert!(expected.iter().all(|(_, run)| run.failure.is_none()));
        let arrivals: Vec<_> = (1..4).map(|request| (triggers[request], inputs[request].clone())).collect();
        let (runs, overflows) = Session::new(&image, "en-GB")
            .run_with_arrivals(script, triggers[0], &inputs[0], 1, &arrivals).unwrap();
        assert_eq!(runs, expected);
        assert_overflows(&overflows, &[dropped], triggers[dropped]);
    }
    /// The request index and error reason must identify the actual evicted/refused trigger, not a generic trigger.
    #[test]
    fn drop_oldest_overflow_names_the_evicted_trigger() {
        named_overflow_case("drop_oldest", &[0, 2, 3], 1);
    }
    #[test]
    fn drop_newest_overflow_names_the_evicted_trigger() {
        named_overflow_case("drop_newest", &[0, 1, 3], 2);
    }
    #[test]
    fn refuse_overflow_names_the_refused_arrival() {
        named_overflow_case("refuse", &[0, 1, 2], 3);
    }

    /// Done 3/4: queued request 1 overruns its own recorded clock; request 2 still runs, with no failed shared write.
    /// Replaying the same recorded inputs must reproduce every step, value, effect and coded failure in order.
    #[test]
    fn queued_runs_replay_their_recorded_clocks_and_continue_after_a_failure() {
        let initial = script_input("refuse", 2, 0);
        let at = AT + 2000;
        let timed = script_input("refuse", 2, 1).clock([at, at + 400, at + 1001]);
        let following = script_input("refuse", 2, 2);
        let arrivals = vec![(START, timed.clone()), (START, following.clone())];
        let mut control = Session::new(image(), "en-GB");
        let expected = vec![(0, control.run(ON_ALERT, START, &initial).unwrap()),
            (1, control.run(ON_ALERT, START, &timed).unwrap()),
            (2, control.run(ON_ALERT, START, &following).unwrap())];
        assert_eq!(error_code(&expected[1].1), "time_budget");
        assert!(expected[2].1.failure.is_none());
        let replay = || {
            let mut session = Session::new(image(), "en-GB");
            let result = session.run_with_arrivals(ON_ALERT, START, &initial, 2, &arrivals).unwrap();
            assert_eq!(session.shared("alerts.count"), control.shared("alerts.count"));
            result
        };
        let first = replay();
        assert_eq!(first.0, expected);
        assert_overflows(&first.1, &[], START);
        assert_eq!(first, replay());
    }

    fn program_case(policy: &str, capacity: usize, survivors: &[usize], dropped: &[usize]) {
        let program = "climate.guard";
        let inputs: Vec<_> = (0..4).map(|request| Inputs::new().at(AT + request as i64 * 2000)
            .json("climate.guard.pick", "when", json!(true))
            .json("climate.guard.check", "a", json!((request * 20 + 10).to_string()))
            .stored("override", program, "logic.queue_policy", json!(policy))
            .stored("override", program, "logic.queue_length", json!(capacity))).collect();
        assert_settings(program, &inputs[0], policy, capacity);
        let mut control = Session::new(image(), "en-GB");
        let expected: Vec<_> = survivors.iter().map(|&request|
            (request, control.evaluate(program, &inputs[request]).unwrap())).collect();
        assert!(expected.iter().all(|(_, run)| run.nodes > 1 && run.failure.is_none()));
        let replay = || Session::new(image(), "en-GB")
            .evaluate_with_arrivals(program, &inputs[0], 1, &inputs[1..]).unwrap();
        let first = replay();
        assert_eq!(first.0, expected, "programs must obey their own resolved queue settings too");
        assert_overflows(&first.1, dropped, program);
        assert_eq!(first, replay());
    }
    /// Done 1-4: program arrival after node 1, full queue, resolved policy, preserved inputs and deterministic replay.
    /// Expected on main for all program cases: missing evaluate_with_arrivals queue API.
    #[test]
    fn program_queue_drop_oldest_keeps_the_surviving_fifo_order() {
        program_case("drop_oldest", 2, &[0, 2, 3], &[1]);
    }
    #[test]
    fn program_queue_drop_newest_replaces_the_last_waiter() {
        program_case("drop_newest", 2, &[0, 1, 3], &[2]);
    }
    #[test]
    fn program_queue_refuse_preserves_waiters() {
        program_case("refuse", 2, &[0, 1, 2], &[3]);
    }
    #[test]
    fn program_zero_capacity_drop_oldest_drops_each_arrival() {
        program_case("drop_oldest", 0, &[0], &[1, 2, 3]);
    }
    #[test]
    fn program_zero_capacity_drop_newest_drops_each_arrival() {
        program_case("drop_newest", 0, &[0], &[1, 2, 3]);
    }
    #[test]
    fn program_zero_capacity_refuse_refuses_each_arrival() {
        program_case("refuse", 0, &[0], &[1, 2, 3]);
    }
}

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
    // The capsule is left out on its own (goal 6), and its script with it.
    let left = Image::load(&serde_json::to_vec(&mismatched).unwrap()).unwrap();
    assert_eq!(left.left_out()[ON_ALERT].code, "R_OP");
    assert_eq!(Session::new(&left, "en-GB").run(ON_ALERT, START, &alert(&["ann"])).unwrap_err().code, "R_OP");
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
        // The capsule is refused on its own and left out with its script (goal 6); the rest of the image loads. A null
        // execution is a capsule's shape (one with no op), so it is the script entry naming it that is left out.
        let loaded = Image::load(&serde_json::to_vec(&image).unwrap()).unwrap_or_else(|r| panic!("{case}: {r}"));
        if case == "null" {
            assert_eq!(loaded.left_out()[ON_ALERT], capsule_runtime::Refusal { code: "R_SCRIPT",
                message: format!("script {ON_ALERT}: its capsule has no compiled op, not script"), value_code: None });
        }
        assert!(loaded.left_out().contains_key(ON_ALERT), "{case}");
        assert!(Session::new(&loaded, "en-GB").run(ON_ALERT, START, &alert(&["ann"])).is_err(), "{case}");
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
    // The run reads the count it started with (REQ-0037): the branch after set still sees the first run's 1, plus one.
    assert_eq!(second.value("alerts.on_alert.add", "out"), Some(&count("2")));
    assert_eq!(session.shared("alerts.count"), Some(&count("2")));
    // A new Session starts from the starting value again.
    let fresh = Session::new(image(), "en-GB").run(ON_ALERT, START, &alert(&["ann"])).unwrap();
    assert_eq!(fresh.value("alerts.on_alert.add", "out"), Some(&count("1")));
}

/// Put the corpus's increment and branch inside a three-pass loop. The branch reads count + 1 > 2,
/// so with a local count its first pass calls log and its next two passes notify bob and cy; a shared count reads
/// the run's start value on every pass, so all three call log.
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
fn a_shared_variable_reads_the_runs_start_snapshot_on_every_loop_pass() {
    // REQ-0037: each pass's set waits for the run's end, so every pass reads the count the run started with (0), the
    // branch never goes over 2, and the run commits its last write once.
    let image = changed(|json| increment_loop(json, "shared", false));
    let mut session = Session::new(&image, "en-GB");
    let run = session.run(ON_ALERT, START, &alert(&["ann", "bob", "cy", "dan"])).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(session.shared("alerts.count"), Some(&count("1")));
    assert_eq!(run.value("alerts.on_alert.add", "out"), Some(&count("1")));
    assert_eq!(run.steps.iter().filter(|id| *id == "alerts.on_alert.bump").count(), 3);
    assert_eq!(run.steps.iter().filter(|id| *id == "alerts.on_alert.log").count(), 3);
    assert!(run.effects.is_empty());
    // The next run starts from the committed 1.
    let next = session.run(ON_ALERT, START, &alert(&["ann", "bob", "cy", "dan"])).unwrap();
    assert_eq!(next.value("alerts.on_alert.add", "out"), Some(&count("2")));
    assert_eq!(session.shared("alerts.count"), Some(&count("2")));
}

#[test]
fn a_wired_shared_variable_and_rules_two_wires_away_read_the_start_snapshot() {
    let image = changed(|json| increment_loop(json, "shared", true));
    let mut session = Session::new(&image, "en-GB");
    let run = session.run(ON_ALERT, START, &alert(&["ann", "bob", "cy"])).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(session.shared("alerts.count"), Some(&count("1")));
    assert_eq!(run.value("alerts.count", "value"), Some(&count("0")));
    assert_eq!(run.value("alerts.on_alert.add", "out"), Some(&count("1")));
    assert_eq!(run.value("alerts.on_alert.over", "out"), Some(&Runtime::Known(Value::Bool(false))));
    assert!(run.effects.is_empty());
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
fn a_called_scripts_set_waits_for_the_runs_end_as_the_callers_own_does() {
    // caller_writes: after the call the caller reads add again for its own bump, which still sees the count the run
    // started with (REQ-0037), and its write is the one the run commits. Without it the called script's write is the
    // run's only one, and it commits when the run ends.
    for caller_writes in [true, false] {
    let image = changed(|json| {
        // Read add in the branch, then call a script that writes count.
        for edge in json["scripts"][ON_ALERT]["edges"].as_array_mut().unwrap() {
            match edge["from"]["capsule"].as_str().unwrap() {
                START => edge["to"]["capsule"] = json!("alerts.on_alert.big"),
                "alerts.on_alert.log" => edge["to"]["capsule"] = json!(if caller_writes { "alerts.on_alert.bump" } else { "alerts.on_alert.end" }),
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
    assert_eq!(run.value("alerts.on_alert.add", "out"), Some(&count("1")));
    assert_eq!(session.shared("alerts.count"), Some(&count(if caller_writes { "1" } else { "10" })), "caller writes {caller_writes}");
    assert_eq!(run.value("alerts.on_alert.log", "logged"), Some(&Runtime::Known(Value::Bool(true))));
    }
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

#[test]
fn a_shared_variable_one_script_writes_is_read_by_a_program_beside_it() {
    // REQ-0008 (TST-0034): a variable written once is read everywhere. The guard's limit reads alerts.count in place of
    // its own humidity limit, so the reader is a program, not the script that writes the count. Its value port takes a
    // count, so the count is admitted rather than falling back to the default.
    let image = changed(|json| {
        let limit = &mut json["capsules"]["climate.guard.limit"];
        limit["declaration"]["bindings"] = json!([{"port": "value", "source": {"kind": "variable", "ref": "alerts.count"}}]);
        for port in limit["ports"].as_array_mut().unwrap() {
            if port["name"] != "otherwise" { port["value_type"] = json!({"kind": "decimal", "unit": "count"}); }
        }
    });
    let inputs = Inputs::new().at(AT).json("climate.guard.pick", "when", json!(true)).json("climate.guard.check", "a", json!("60"));
    let mut session = Session::new(&image, "en-GB");
    // Before any run the program reads the count's starting value.
    assert_eq!(session.evaluate("climate.guard", &inputs).unwrap().value("climate.guard.limit", "out"), Some(&count("0")));
    session.run(ON_ALERT, START, &alert(&["ann"])).unwrap();
    session.run(ON_ALERT, START, &alert(&["ann"])).unwrap();
    assert_eq!(session.shared("alerts.count"), Some(&count("2")));
    // The program reads what the script committed, as the script's own next run would.
    assert_eq!(session.evaluate("climate.guard", &inputs).unwrap().value("climate.guard.limit", "out"), Some(&count("2")));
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
/// A fixture's image; one whose script triggers itself, which capc refuses (REQ-0040), still loads, for the runtime
/// budgets that stop such a loop.
fn compiled(docs: &[(String, Json)]) -> Image {
    let bytes = compiler_support::emit_looping(docs).unwrap_or_else(|r| panic!("{:?}", compiler_support::reasons(&r)));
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
    compiled(&emitter_docs())
}
fn emitter_docs() -> Vec<(String, Json)> {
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
    docs
}

#[test]
fn a_secret_emit_rule_ends_the_trace_where_it_is_worked_out() {
    // The emitter with no labels but, when asked, a secret way for its emit rule, which has no output.
    let labelled = |secret: bool| {
        let mut json: Json = serde_json::from_slice(&compiler_support::emit(&emitter_docs()).unwrap()).unwrap();
        for c in json["capsules"].as_object_mut().unwrap().values_mut() { c.as_object_mut().unwrap().remove("confidential"); }
        if secret { json["capsules"]["qa.emitter.raise"]["confidential"] = json!({"outcome": true}); }
        Image::load(&serde_json::to_vec(&json).unwrap()).unwrap()
    };
    let inputs = Inputs::new().at(AT).json("qa.emitter.each","until",json!(false)).json("qa.emitter.tell","to",json!("ann"))
        .json("qa.emitter.tell","message",json!("notice")).json("qa.emitter.raise","value",json!(true))
        .json("qa.emitter.raise","when",json!(true)).traced();
    let traced = |image: &Image| {
        let run = Session::new(image,"en-GB").run("qa.emitter","qa.emitter.go",&inputs).unwrap();
        assert_eq!((run.failure.clone(),run.effects.len(),run.emits.len()),(None,3,1));
        let trace = run.trace(image,"qa.trace.emit").unwrap();
        trace["steps"].as_array().unwrap().iter().map(|s| s["capsule"].as_str().unwrap().to_string()).collect::<Vec<_>>()
    };
    let open = traced(&labelled(false));
    assert!(open.iter().any(|s| s == "qa.emitter.tell"),"{open:?}");
    // The rule is due once go is taken, as it reads no step: the trace ends there, and the run itself is the same.
    assert_eq!(traced(&labelled(true)),vec!["qa.emitter.go".to_string()]);
}

/// A script whose call triggers each leave or read something a run keeps in the Session. go: b decides whether keep
/// sets qa.mark and count and note work out the cache seen and the plain rule plain. go2: r1 reads qa.mark. go3: s1
/// reads seen's state. go4: s2 reads the cache prior, which reads plain's earlier value. go5: like go, but the run fails
/// after keep2's set. go6: keep3 sets qa.mark with no branch before it. go7: b3 decides whether the run uses qa.marker,
/// which sets qa.mark2. go8: r2 reads qa.mark2. go9: th throttles gesture.press, opening a window.
fn taint_docs() -> Vec<(String, Json)> {
    let mut docs = compiler_support::base();
    let count = json!({"kind":"decimal","unit":"count"});
    let mut script = probe(&docs,"script","qa.taint",json!({"name":"script","max_effects":0}),None);
    let t = |id: &str| format!("qa.taint.{id}");
    let exit = |from: &str, exit: &str, to: &str| json!({"from":t(from),"exit":exit,"to":t(to)});
    script["flow"] = json!([exit("go","next","b"),exit("b","then","keep"),exit("b","else","end"),exit("keep","next","count"),
        exit("count","next","note"),exit("note","next","end"),exit("go2","next","r1"),exit("r1","then","end"),exit("r1","else","end"),
        exit("go3","next","s1"),exit("s1","next","end"),exit("go4","next","s2"),exit("s2","next","end"),
        exit("go5","next","b2"),exit("b2","then","keep2"),exit("b2","else","end"),exit("keep2","next","boom"),
        exit("go6","next","keep3"),exit("keep3","next","end"),
        exit("go7","next","b3"),exit("b3","then","mark"),exit("b3","else","end"),exit("mark","next","end"),
        exit("go8","next","r2"),exit("r2","then","end"),exit("r2","else","end"),
        exit("go9","next","th"),exit("th","next","end")]);
    script["wires"] = json!([wire(&t("seen"),"out",&t("count"),"value"),wire(&t("plain"),"out",&t("note"),"value"),
        wire(&t("seen"),"out",&t("s1"),"value"),wire(&t("plain"),"out",&t("prior"),"value"),wire(&t("prior"),"out",&t("s2"),"value")]);
    let mut caps = vec![script];
    for go in ["go","go2","go3","go4","go5","go6","go7","go8","go9"] {
        caps.push(probe(&docs,"step",&t(go),json!({"name":"trigger","on":"call"}),Some("qa.taint")));
    }
    for (id,op,bound) in [("b",json!({"name":"branch"}),Some("when")),("b2",json!({"name":"branch"}),Some("when")),
        ("b3",json!({"name":"branch"}),Some("when")),
        ("keep",json!({"name":"set","variable":"qa.mark"}),Some("value")),("keep2",json!({"name":"set","variable":"qa.mark"}),Some("value")),
        ("keep3",json!({"name":"set","variable":"qa.mark"}),Some("value")),("count",json!({"name":"set","variable":"qa.n1"}),None),
        ("note",json!({"name":"set","variable":"qa.n2"}),None),("r1",json!({"name":"branch"}),None),
        ("r2",json!({"name":"branch"}),None),
        ("th",json!({"name":"throttle","event":"gesture.press","duration_ms":100,"edge":"leading","timeout_ms":1000}),None),
        ("s1",json!({"name":"set","variable":"qa.n3"}),None),("s2",json!({"name":"set","variable":"qa.n4"}),None),
        ("boom",json!({"name":"fail","code":"refused","reason_key":"capsule.menus.default.title"}),None),
        ("end",json!({"name":"return"}),None)] {
        let mut c = probe(&docs,"step",&t(id),op,Some("qa.taint"));
        if let Some(port) = bound { c["bindings"] = json!([binding(port)]); }
        if id == "r1" { c["bindings"] = json!([{"port":"when","source":{"kind":"variable","ref":"qa.mark"}}]); }
        if id == "r2" { c["bindings"] = json!([{"port":"when","source":{"kind":"variable","ref":"qa.mark2"}}]); }
        caps.push(c);
    }
    for (id,op) in [("seen",json!({"name":"cache","max_age_ms":1000})),("prior",json!({"name":"cache","max_age_ms":1000})),
        ("plain",json!({"name":"const","value_type":count,"value":"1"}))] {
        let mut c = probe(&docs,"rule",&t(id),op,Some("qa.taint"));
        if id != "plain" { c["ports"] = json!([port("value","in",count.clone()),port("out","out",count.clone())]); }
        if id == "seen" { c["bindings"] = json!([binding("value")]); }
        caps.push(c);
    }
    caps.push(probe(&docs,"use",&t("mark"),json!({"name":"use","component":"qa.marker","revision":1}),Some("qa.taint")));
    let mut marker = probe(&docs,"script","qa.marker",json!({"name":"script","max_effects":0}),None);
    marker["flow"] = json!([edge("qa.marker.go","qa.marker.set"),edge("qa.marker.set","qa.marker.end")]);
    caps.push(marker);
    caps.push(probe(&docs,"step","qa.marker.go",json!({"name":"trigger","on":"call"}),Some("qa.marker")));
    let mut set = probe(&docs,"step","qa.marker.set",json!({"name":"set","variable":"qa.mark2"}),Some("qa.marker"));
    set["bindings"] = json!([binding("value")]);
    caps.push(set);
    caps.push(probe(&docs,"step","qa.marker.end",json!({"name":"return"}),Some("qa.marker")));
    let mut variable = |id: &str, ty: Json, value: Json| {
        let mut v = probe(&docs,"variable",id,json!({"name":"variable","value_type":ty,"value":value,"audience":"shared","lifetime":"session"}),None);
        v["ports"] = json!([]);
        v
    };
    caps.push(variable("qa.mark",json!({"kind":"bool"}),json!(false)));
    caps.push(variable("qa.mark2",json!({"kind":"bool"}),json!(false)));
    for n in ["qa.n1","qa.n2","qa.n3","qa.n4"] { caps.push(variable(n,count.clone(),json!("0"))); }
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().to_string(),c)));
    docs
}
/// The taint script with no labels, but a secret way for the steps named.
fn taint_image(secret: &[&str]) -> Image {
    let mut json: Json = serde_json::from_slice(&compiler_support::emit(&taint_docs()).unwrap()).unwrap();
    for c in json["capsules"].as_object_mut().unwrap().values_mut() { c.as_object_mut().unwrap().remove("confidential"); }
    for id in secret { json["capsules"][format!("qa.taint.{id}")]["confidential"] = json!({"outcome": true}); }
    Image::load(&serde_json::to_vec(&json).unwrap()).unwrap()
}
fn taint_inputs() -> Inputs { taint_inputs_when(true) }
/// The taint script's inputs, with the branches b and b2 going `when`'s way.
fn taint_inputs_when(when: bool) -> Inputs {
    let mut inputs = Inputs::new().at(AT).value("qa.taint.seen","value",count("1"));
    for id in ["b","b2","b3"] { inputs = inputs.json(&format!("qa.taint.{id}"),"when",json!(when)); }
    for id in ["keep","keep2","keep3"] { inputs = inputs.json(&format!("qa.taint.{id}"),"value",json!(true)); }
    inputs.json("qa.marker.set","value",json!(true)).traced()
}
/// Each step of a run's trace, with its exit.
fn traced_exits(image: &Image, run: &capsule_runtime::ScriptRun) -> Vec<(String, Json)> {
    let trace = run.trace(image,"qa.trace.taint").unwrap();
    trace["steps"].as_array().unwrap().iter().map(|s| (s["capsule"].as_str().unwrap().to_string(),s["exit"].clone())).collect()
}
/// Runs the writers' triggers in a fresh session, then the reader's: whether a secret decided each writer, and the
/// reader's trace.
fn after(image: &Image, writers: &[&str], reader: &str) -> (Vec<bool>, Vec<(String, Json)>) {
    let (crossed, exits, failure) = after_when(image, writers, reader, true);
    assert_eq!(failure,None);
    (crossed,exits)
}
/// `after`, with the writers' branches going `when`'s way (what a secret sent a run not to write is its secret too),
/// and the reader's failure.
fn after_when(image: &Image, writers: &[&str], reader: &str, when: bool) -> (Vec<bool>, Vec<(String, Json)>, Option<Runtime>) {
    let mut session = Session::new(image,"en-GB");
    let crossed = writers.iter().map(|go| session.run("qa.taint",&format!("qa.taint.{go}"),&taint_inputs_when(when)).unwrap().reached_secret()).collect();
    let run = session.run("qa.taint",&format!("qa.taint.{reader}"),&taint_inputs()).unwrap();
    let failure = run.failure.clone();
    (crossed,traced_exits(image,&run),failure)
}
fn step_exit(id: &str, exit: Json) -> (String, Json) {
    (format!("qa.taint.{id}"),exit)
}

#[test]
fn a_shared_variable_a_secret_decided_hides_the_step_that_reads_it_in_a_later_run() {
    let open = taint_image(&[]);
    assert_eq!(after(&open,&["go"],"go2"),(vec![false],vec![step_exit("go2",json!("next")),step_exit("r1",json!("then")),step_exit("end",Json::Null)]));
    let labelled = taint_image(&["b","b2"]);
    let hidden = vec![step_exit("go2",json!("next")),step_exit("r1",json!({"secret":true}))];
    // Whether keep set qa.mark is b's secret: r1, which reads it, goes the secret's way.
    assert_eq!(after(&labelled,&["go"],"go2"),(vec![true],hidden.clone()));
    // When b sends the run past keep, that qa.mark kept its value is b's secret just the same.
    assert_eq!(after_when(&labelled,&["go"],"go2",false),(vec![true],hidden.clone(),None));
    assert_eq!(after_when(&open,&["go"],"go2",false).0,vec![false]);
    // A run that fails never writes qa.mark, but that it didn't is b2's secret too.
    assert_eq!(after(&labelled,&["go5"],"go2"),(vec![true],hidden));
    // So it is when b3 sends the run past the script it uses, which would have set qa.mark2.
    let used = taint_image(&["b3"]);
    let hidden = vec![step_exit("go8",json!("next")),step_exit("r2",json!({"secret":true}))];
    assert_eq!(after_when(&used,&["go7"],"go8",false),(vec![true],hidden.clone(),None));
    assert_eq!(after_when(&used,&["go7"],"go8",true),(vec![true],hidden,None));
    assert_eq!(after_when(&open,&["go7"],"go8",false),(vec![false],vec![step_exit("go8",json!("next")),step_exit("r2",json!("else")),step_exit("end",Json::Null)],None));
    // A later run that sets qa.mark on public values alone makes it public again.
    assert_eq!(after(&labelled,&["go","go6"],"go2"),(vec![true,false],vec![step_exit("go2",json!("next")),step_exit("r1",json!("then")),step_exit("end",Json::Null)]));
}

#[test]
fn a_stateful_rule_a_secret_decided_to_work_out_hides_the_step_that_reads_it_in_a_later_run() {
    let next = vec![step_exit("go3",json!("next")),step_exit("s1",json!("next")),step_exit("end",Json::Null)];
    assert_eq!(after(&taint_image(&[]),&["go"],"go3").1,next);
    assert_eq!(after(&taint_image(&["b"]),&["go"],"go3").1,vec![step_exit("go3",json!("next")),step_exit("s1",json!({"secret":true}))]);
    // When b sends the run past count, that the cache was never worked out is b's secret too.
    assert_eq!(after_when(&taint_image(&[]),&["go"],"go3",false).1,next);
    assert_eq!(after_when(&taint_image(&["b"]),&["go"],"go3",false).1,vec![step_exit("go3",json!("next")),step_exit("s1",json!({"secret":true}))]);
    // With no earlier run the cache holds nothing anyone left.
    assert_eq!(after(&taint_image(&["b"]),&[],"go3").1,next);
}

#[test]
fn a_plain_rules_earlier_value_a_secret_decided_hides_the_stateful_reader_in_a_later_run() {
    assert_eq!(after(&taint_image(&[]),&["go"],"go4").1,vec![step_exit("go4",json!("next")),step_exit("s2",json!("next")),step_exit("end",Json::Null)]);
    assert_eq!(after(&taint_image(&["b"]),&["go"],"go4").1,vec![step_exit("go4",json!("next")),step_exit("s2",json!({"secret":true}))]);
    // When b sends the run past note, that plain left no earlier value is b's secret too: openly the reader fails at
    // s2 for want of one, and with b secret that failure's step is hidden.
    let open = after_when(&taint_image(&[]),&["go"],"go4",false);
    assert!(matches!(&open.2, Some(Runtime::Error { code, .. }) if code == "unknown_input"),"{:?}",open.2);
    assert_ne!(open.1[1],step_exit("s2",json!({"secret":true})));
    assert_eq!(after_when(&taint_image(&["b"]),&["go"],"go4",false).1,vec![step_exit("go4",json!("next")),step_exit("s2",json!({"secret":true}))]);
}

#[test]
fn a_recording_leaves_out_what_a_secret_decided_run_left_behind() {
    // go9 opens th's throttle window; go writes qa.mark, the cache seen and plain's earlier value, and marks the
    // window as one it could have written; go6 then sets qa.mark without reading any of them.
    let window = taint_inputs().clock(vec![AT,AT+100,AT+1000]).recorded_event("gesture.press",AT+110,json!({"capsule":"qa.taint.end"}));
    let recorded = |image: &Image| {
        let mut session = Session::new(image,"en-GB");
        assert_eq!(session.run("qa.taint","qa.taint.go9",&window).unwrap().failure,None);
        let first = session.run("qa.taint","qa.taint.go",&taint_inputs()).unwrap();
        let second = session.run("qa.taint","qa.taint.go6",&taint_inputs()).unwrap();
        assert!(!second.reached_secret());
        let recording = second.recording().unwrap().clone();
        assert_eq!(Session::replay(image,&recording).unwrap(),second);
        // What the session held, after the host inputs (which name seen too).
        let held = format!("{recording:?}").split_once("trace: true }, ").unwrap().1.to_string();
        (first.reached_secret(),held)
    };
    let (open_crossed,open) = recorded(&taint_image(&[]));
    let (crossed,hidden) = recorded(&taint_image(&["b"]));
    assert!(!open_crossed && crossed);
    // Openly the recording holds what go left; once b decided go, none of it.
    for left in ["\"qa.mark\"","qa.taint.seen","qa.taint.plain","qa.taint.th"] {
        assert!(open.contains(left),"{left} missing from {open}");
        assert!(!hidden.contains(left),"{left} kept in {hidden}");
    }
    // A run that read what go left keeps no recording.
    let labelled = taint_image(&["b"]);
    let mut session = Session::new(&labelled,"en-GB");
    session.run("qa.taint","qa.taint.go",&taint_inputs()).unwrap();
    let reader = session.run("qa.taint","qa.taint.go3",&taint_inputs()).unwrap();
    assert!(reader.reached_secret());
    assert_eq!(reader.recording().unwrap_err().code,"R_REPLAY");
}

#[test]
fn a_recording_keeps_only_its_own_scripts_state() {
    // go leaves the cache seen's state and plain's earlier value under qa.taint/; qa.marker reads neither.
    let image = taint_image(&[]);
    let mut session = Session::new(&image,"en-GB");
    session.run("qa.taint","qa.taint.go",&taint_inputs()).unwrap();
    let marker = session.run("qa.marker","qa.marker.go",&taint_inputs()).unwrap();
    let recording = marker.recording().unwrap();
    let held = format!("{recording:?}").split_once("trace: true }, ").unwrap().1.to_string();
    for left in ["qa.taint.seen","qa.taint.plain"] { assert!(!held.contains(left),"{left} kept in {held}"); }
    // qa.mark is a shared variable, which any run may read.
    assert!(held.contains("\"qa.mark\""),"{held}");
    assert_eq!(Session::replay(&image,recording).unwrap(),marker);
    // A later qa.taint run keeps them.
    let again = session.run("qa.taint","qa.taint.go6",&taint_inputs()).unwrap();
    let held = format!("{:?}",again.recording().unwrap()).split_once("trace: true }, ").unwrap().1.to_string();
    for left in ["qa.taint.seen","qa.taint.plain"] { assert!(held.contains(left),"{left} missing from {held}"); }
}

#[test]
fn a_replay_runs_in_the_recorded_locale() {
    // boom fails with a reason text in the session's locale; a locale the image has no text for shows the key.
    let image = taint_image(&[]);
    let reason = |run: &capsule_runtime::ScriptRun| format!("{:?}",run.failure);
    let english = Session::new(&image,"en-GB").run("qa.taint","qa.taint.go5",&taint_inputs()).unwrap();
    let other = Session::new(&image,"xx-XX").run("qa.taint","qa.taint.go5",&taint_inputs()).unwrap();
    assert_ne!(reason(&english),reason(&other));
    assert_eq!(Session::replay(&image,other.recording().unwrap()).unwrap(),other);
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

/// J5 (BRN-0130): an emit counts against its script's max_effects at run time, as capc counts it, not only effect steps.
/// The emitter raises one event (its rule reads no step, so before the loop) and takes three notify effects, within its
/// four; an image changed to allow three (which capc would refuse) is refused at the third effect, the emit having
/// taken its share.
#[test]
fn an_emit_counts_against_its_scripts_max_effects_at_run_time() {
    let over = |most: i64| {
        let mut json: Json = serde_json::from_slice(&compiler_support::emit(&emitter_docs()).unwrap()).unwrap();
        for at in ["declaration", "execution"] {
            let op = if at == "declaration" { &mut json["capsules"]["qa.emitter"][at]["logic"]["op"] } else { &mut json["capsules"]["qa.emitter"][at]["op"] };
            op["max_effects"] = json!(most);
        }
        Image::load(&serde_json::to_vec(&json).unwrap()).unwrap()
    };
    let inputs = Inputs::new().at(AT).json("qa.emitter.each","until",json!(false)).json("qa.emitter.tell","to",json!("ann"))
        .json("qa.emitter.tell","message",json!("notice")).json("qa.emitter.raise","value",json!(true)).json("qa.emitter.raise","when",json!(true));
    let within = Session::new(&over(4),"en-GB").run("qa.emitter","qa.emitter.go",&inputs).unwrap();
    assert_eq!((within.failure.clone(),within.effects.len(),within.emits.len()),(None,3,1));
    let image = over(3);
    let run = Session::new(&image,"en-GB").run("qa.emitter","qa.emitter.go",&inputs).unwrap();
    assert_eq!(run.failure,Some(Runtime::error("refused","qa.emitter took more than its max_effects of 3")));
    assert_eq!((run.emits.len(),run.effects.len()),(1,2));
    // Allowed none, the emit itself is refused and never raised.
    let none = Session::new(&over(0),"en-GB").run("qa.emitter","qa.emitter.go",&inputs).unwrap();
    assert_eq!(none.failure,Some(Runtime::error("refused","qa.emitter took more than its max_effects of 0")));
    assert_eq!((none.emits.len(),none.effects.len()),(0,0));
}

/// J5 (BRN-0130): notify's rate_limit (core 25: 5 in any 10 s of recorded time) holds across a session's runs. The
/// emitter notifies three times a run: a second run at the same time is refused at its third notify (the sixth), which
/// isn't handed on; a run 10 s later finds the window clear; and a run with no recorded time fails closed.
#[test]
fn an_action_over_its_rate_limit_is_refused_across_the_sessions_runs() {
    let image = emitter();
    let at = |at: Option<i64>| {
        let inputs = Inputs::new().json("qa.emitter.each","until",json!(false)).json("qa.emitter.tell","to",json!("ann"))
            .json("qa.emitter.tell","message",json!("notice")).json("qa.emitter.raise","value",json!(true)).json("qa.emitter.raise","when",json!(false));
        match at { Some(at) => inputs.at(at), None => inputs }
    };
    let mut session = Session::new(&image,"en-GB");
    let first = session.run("qa.emitter","qa.emitter.go",&at(Some(AT))).unwrap();
    assert_eq!((first.failure.clone(),first.effects.len()),(None,3));
    let second = session.run("qa.emitter","qa.emitter.go",&at(Some(AT + 9_999))).unwrap();
    assert_eq!(second.failure,Some(Runtime::error("rate_limited","notify was taken 5 times in the last 10000 ms, its rate_limit")));
    assert_eq!(second.effects.len(),2,"the sixth notify is never handed on");
    // The first run's three left the window 10 s after they were taken; the second's two are still in it.
    let later = session.run("qa.emitter","qa.emitter.go",&at(Some(AT + 10_000))).unwrap();
    assert_eq!((later.failure.clone(),later.effects.len()),(None,3));
    let untimed = Session::new(&image,"en-GB").run("qa.emitter","qa.emitter.go",&at(None)).unwrap();
    assert_eq!(error_code(&untimed),"rate_limited");
    assert!(untimed.effects.is_empty());
}

/// O2 (BRN-0130): a log step goes on to its next step and writes only to the trace, which records its level and
/// message key, and capc accepts that trace. Each traced step carries the recorded time it was taken at (D5). It used to end the run refused as "a later stage".
#[test]
fn a_log_step_goes_on_and_writes_its_message_to_the_trace() {
    let docs = compiler_support::world(&["observability","table-rooms","text.en-GB","keymap-tables","menu-tables","page-rooms","menu-layout","menu-place"]);
    let image = compiled(&docs);
    let inputs = Inputs::new().at(AT).json("observability.script","ready",json!(true))
        .json("observability.script.open","capsule",json!("observability.script")).json("observability.script.end","done",json!(true)).traced();
    let run = Session::new(&image,"en-GB").run("observability.script","observability.script.start",&inputs).unwrap();
    assert_eq!(run.failure,None);
    assert_eq!(run.steps,steps(&["observability.script.start","observability.script.log","observability.script.open","observability.script.end"]));
    let trace = run.trace(&image,"qa.trace.logged").unwrap();
    let log = trace["steps"].as_array().unwrap().iter().find(|s| s["capsule"] == "observability.script.log").unwrap();
    assert_eq!((&log["exit"],&log["log"]),(&json!("next"),&json!({"level":"info","message_key":"observability.message"})));
    // D5: each step records the recorded time it was taken at.
    assert!(trace["steps"].as_array().unwrap().iter().all(|s| s["at"] == json!(AT)),"{trace}");
    let verdict = compiler_support::check(&docs,&[("logged.json".into(),trace)]);
    assert_eq!(compiler_support::reasons(&verdict),Vec::<String>::new());
}

/// O1 (BRN-0130): a program evaluation the host asks to trace gives a capsuleer/trace@1 document of its own nodes in
/// evaluation order, each with the values wired into it and out of it and the recorded time, redacted by the labels,
/// naming the program's access set, and capc accepts it. Untraced, it is refused.
#[test]
fn a_traced_program_evaluation_gives_a_trace_capc_accepts() {
    let docs = compiler_support::world(&["observability","table-rooms","text.en-GB","keymap-tables","menu-tables","page-rooms","menu-layout","menu-place"]);
    let image = compiled(&docs);
    let inputs = Inputs::new().at(AT).json("observability.program","value",json!(true));
    let plain = Session::new(&image,"en-GB").evaluate("observability.program",&inputs).unwrap();
    assert_eq!(plain.trace(&image,"qa.trace.program").unwrap_err().code,"R_TRACE");
    let e = Session::new(&image,"en-GB").evaluate("observability.program",&inputs.traced()).unwrap();
    let trace = e.trace(&image,"qa.trace.program").unwrap();
    assert_eq!(trace["target"]["capsule"],"observability.program");
    let invert = trace["steps"].as_array().unwrap().iter().find(|s| s["capsule"] == "observability.program.invert").unwrap();
    assert_eq!(invert["op"],"not");
    assert_eq!(invert["at"],json!(AT));
    assert_eq!(invert["inputs"]["in"]["value"],json!(true),"{trace}");
    assert_eq!(invert["outputs"]["out"]["value"],json!(false),"{trace}");
    assert!(trace["access"].as_array().unwrap().iter().any(|a| a == "observability.program.invert"));
    let verdict = compiler_support::check(&docs,&[("program-trace.json".into(),trace)]);
    assert_eq!(compiler_support::reasons(&verdict),Vec::<String>::new());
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
        // Refused on its own, and the script that uses it with it (goal 6).
        let loaded = Image::load(&serde_json::to_vec(&bad).unwrap()).unwrap();
        assert!(loaded.left_out().contains_key(capsule) && loaded.left_out().contains_key("loopboth.script"),"{limit}");
    }
    json["capsules"]["loopboth.script"]["execution"]["op"]["max_effects"] = json!(4.0);
    json["capsules"]["loopboth.script"]["declaration"]["logic"]["op"]["max_effects"] = json!(4.0);
    assert!(Image::load(&serde_json::to_vec(&json).unwrap()).is_ok());
}

// trace: BRN-0017 BRN-0026 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0038 IMP-0011 TST-0023
// Ticket 1150: recorded timeouts, not wall-clock sleeps. These are acceptance tests, intentionally red before implementation.
// Expected failures on the base: waits return refused; calls/effects have no failure; timed host inputs hit the
// recording-API guards; recovery cannot handle the missing timeout; the later-stage note still includes waits.
mod timeouts {
    use super::*;
    use capsule_runtime::ScriptRun;

    const SCRIPT: &str = "qa.timeout";
    const GO: &str = "qa.timeout.go";
    const WORK: &str = "qa.timeout.work";
    const END: &str = "qa.timeout.end";
    const CHILD_GO: &str = "qa.timeout_child.go";
    const CHILD_END: &str = "qa.timeout_child.end";
    const RECOVER: &str = "qa.timeout.recover";
    const CLEANUP: &str = "qa.timeout.cleanup";

    // Host recording contract: absolute timestamps share Inputs::at's clock. An event carries its catalogued
    // payload; an effect completion carries the action's output ports (notify has none). Entries are ordered.
    // The runtime must supply inherent methods with these signatures. Rust prefers those over this test-only
    // fallback, which makes the spec compile on main and fail explicitly for the missing recording API.
    #[allow(dead_code)]
    trait RecordedTimeoutInputs {
        fn recorded_event(self, event: &str, at: i64, payload: Json) -> Self;
        fn effect_completed(self, step: &str, at: i64, outputs: Json) -> Self;
    }
    impl RecordedTimeoutInputs for Inputs {
        fn recorded_event(self, _event: &str, _at: i64, _payload: Json) -> Self {
            panic!("ticket 1150: Inputs::recorded_event must record timed event payloads")
        }
        fn effect_completed(self, _step: &str, _at: i64, _outputs: Json) -> Self {
            panic!("ticket 1150: Inputs::effect_completed must record host completion times")
        }
    }

    #[derive(Clone, Copy, Debug)]
    enum Kind { Wait, Call, Effect }
    impl Kind {
        fn setting(self) -> &'static str {
            match self {
                Self::Wait => "logic.wait_timeout_ms",
                Self::Call => "logic.call_timeout_ms",
                Self::Effect => "logic.effect_timeout_ms",
            }
        }
    }

    // All fixtures go through the real compiler and image loader. The world's value of a timeout is platform.settings's
    // own (REQ-0010 step 4, ARC-0007 point 1), which the image carries, so the host supplies no stored system records.
    fn declarations(kind: Kind, explicit: Option<u64>, own: Option<u64>, world: Option<u64>, catch: Option<&str>, finally: bool) -> Vec<(String, Json)> {
        let mut docs = compiler_support::base();
        let mut script = probe(&docs, "script", SCRIPT, json!({"name":"script","max_effects":1}), None);
        script["values"] = json!({"logic.time_budget_ms":10000});
        let mut op = match kind {
            Kind::Wait => json!({"name":"wait","event":"gesture.press"}),
            Kind::Call => json!({"name":"use","component":"qa.timeout_child","revision":1}),
            Kind::Effect => json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false}),
        };
        if let Some(n) = explicit { op["timeout_ms"] = json!(n); }
        let mut work = probe(&docs, if matches!(kind, Kind::Call) { "use" } else { "step" }, WORK, op, Some(SCRIPT));
        if let Some(n) = own { work["values"][kind.setting()] = json!(n); }
        if matches!(kind, Kind::Effect) { work["bindings"] = json!([binding("to"),binding("message")]); }
        let mut edges = vec![edge(GO, WORK), edge(WORK, END)];
        let mut capsules = vec![
            probe(&docs,"step",GO,json!({"name":"trigger","on":"call"}),Some(SCRIPT)),
            work,
            probe(&docs,"step",END,json!({"name":"return"}),Some(SCRIPT)),
        ];
        if let Some(code) = catch {
            let mut caught = json!({"from":WORK,"exit":"catch","to":RECOVER});
            if code != "*" { caught["codes"] = json!([code]); }
            edges.push(caught);
            capsules.push(probe(&docs,"step",RECOVER,json!({"name":"return"}),Some(SCRIPT)));
        }
        if finally {
            script["finally"] = json!(CLEANUP);
            for step in [GO,WORK,END].into_iter().chain(catch.map(|_| RECOVER)) {
                edges.push(json!({"from":step,"exit":"finally","to":CLEANUP}));
            }
            capsules.push(probe(&docs,"step",CLEANUP,json!({"name":"return"}),Some(SCRIPT)));
        }
        script["flow"] = json!(edges);
        capsules.push(script);
        if matches!(kind, Kind::Call) {
            let mut child = probe(&docs,"script","qa.timeout_child",json!({"name":"script","max_effects":0}),None);
            child["flow"] = json!([edge(CHILD_GO,CHILD_END)]);
            capsules.extend([child,
                probe(&docs,"step",CHILD_GO,json!({"name":"trigger","on":"call"}),Some("qa.timeout_child")),
                probe(&docs,"step",CHILD_END,json!({"name":"return"}),Some("qa.timeout_child"))]);
        }
        docs.extend(capsules.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        if let Some(n) = world { docs.push(platform(kind, json!(n))); }
        docs
    }
    /// platform.settings holding the world's value of kind's timeout.
    fn platform(kind: Kind, value: Json) -> (String, Json) {
        let mut platform = compiler_support::probe_capsule(&compiler_support::base(), "group", "platform.settings", None, None);
        platform["values"] = json!({"placement.shown": false, kind.setting(): value});
        ("platform.settings".into(), platform)
    }
    /// A stored system value of kind's timeout on target, as a store held before REQ-0010 step 4 moved them.
    fn stored_system(kind: Kind, target: &str, n: u64) -> (String, Json) {
        ("timeout-system-value".into(), json!({"schema":"capsuleer/setting-value@1","capsule":target,"setting":kind.setting(),
            "scope":"system","value":n,"revision":1,"changed_ms":AT,"changed_by":"builder"}))
    }
    fn fixture(kind: Kind, explicit: Option<u64>, own: Option<u64>, world: Option<u64>, catch: Option<&str>, finally: bool) -> Image {
        compiled(&declarations(kind,explicit,own,world,catch,finally))
    }

    fn inputs(kind: Kind, elapsed: i64) -> Inputs {
        // The timed operation starts 100 ms into the run. Call duration includes its child steps; a wait/effect
        // has a recorded horizon after its deadline even when no host event/completion was supplied.
        let readings = match kind {
            Kind::Call => vec![AT, AT+100, AT+100, AT+100+elapsed, AT+100+elapsed],
            _ => vec![AT, AT+100, AT+100+elapsed],
        };
        Inputs::new().at(AT).clock(readings).json(WORK,"to",json!("ann")).json(WORK,"message",json!("notice"))
    }
    fn run(image: &Image, inputs: &Inputs) -> ScriptRun {
        Session::new(image,"en-GB").run(SCRIPT,GO,inputs).unwrap()
    }
    fn timeout(result: &ScriptRun) {
        assert_eq!(error_code(result),"timeout","{result:?}");
        assert!(!result.steps.iter().any(|s| s == END),"timeout must not take next");
        assert!(result.outputs.is_empty(),"a timed-out call must not publish outputs");
    }

    #[test]
    fn wait_past_explicit_deadline_is_timeout_not_refused() {
        timeout(&run(&fixture(Kind::Wait,Some(10),None,None,None,false),&inputs(Kind::Wait,11)));
    }

    #[test]
    fn call_deadline_includes_callee_and_starts_at_call_entry() {
        let image = fixture(Kind::Call,Some(10),None,None,None,false);
        timeout(&run(&image,&inputs(Kind::Call,11)));
        // Equal is not past the timeout; the 100 ms before entering the call must not count against it.
        for elapsed in [9,10] { assert_eq!(run(&image,&inputs(Kind::Call,elapsed)).failure,None); }
    }

    #[test]
    fn an_effect_without_completion_cannot_succeed_past_its_deadline() {
        timeout(&run(&fixture(Kind::Effect,Some(10),None,None,None,false),&inputs(Kind::Effect,11)));
    }

    #[test]
    fn timeout_defaults_come_from_the_steps_setting_for_all_three_kinds() {
        for (kind,image) in [Kind::Wait,Kind::Call,Kind::Effect]
            .map(|kind| (kind,fixture(kind,None,Some(10),None,None,false))) {
            // 11 is well below the catalogue defaults, and proves the own setting was used.
            timeout(&run(&image,&inputs(kind,11)));
        }
    }

    #[test]
    fn explicit_timeout_wins_over_a_larger_setting_default() {
        for (kind,image) in [Kind::Wait,Kind::Call,Kind::Effect]
            .map(|kind| (kind,fixture(kind,Some(10),Some(100),None,None,false))) {
            timeout(&run(&image,&inputs(kind,11)));
        }
    }

    #[test]
    fn parent_script_timeout_settings_are_inherited_as_the_compiler_resolves_them() {
        let cases = [Kind::Wait,Kind::Call,Kind::Effect].map(|kind| {
            let mut docs = declarations(kind,None,None,None,None,false);
            compiler_support::capsule_mut(&mut docs,SCRIPT)["values"][kind.setting()] = json!(10);
            (kind,compiled(&docs))
        });
        for (kind,image) in cases {
            timeout(&run(&image,&inputs(kind,11)));
        }
    }

    #[test]
    fn a_wait_without_an_override_uses_the_catalogue_default() {
        timeout(&run(&fixture(Kind::Wait,None,None,None,None,false),&inputs(Kind::Wait,10001)));
    }

    #[test]
    fn a_call_without_an_override_uses_the_catalogue_default() {
        timeout(&run(&fixture(Kind::Call,None,None,None,None,false),&inputs(Kind::Call,30001)));
    }

    #[test]
    fn an_effect_without_an_override_uses_the_catalogue_default() {
        timeout(&run(&fixture(Kind::Effect,None,None,None,None,false),&inputs(Kind::Effect,30001)));
    }

    #[test]
    fn a_tighter_world_limit_wins_for_wait_call_and_effect() {
        // REQ-0010 step 4: the world's value on platform.settings and the step's own combine by minimum.
        // Emit every case before executing any, so a missing runtime feature cannot hide an invalid fixture.
        let cases: Vec<_> = [Kind::Wait,Kind::Call,Kind::Effect].into_iter()
            .map(|kind| (kind,fixture(kind,None,Some(100),Some(10),None,false))).collect();
        for (kind,image) in cases { timeout(&run(&image,&inputs(kind,11))); }
    }

    #[test]
    fn a_larger_world_limit_does_not_relax_a_tighter_step_timeout() {
        for (kind,image) in [Kind::Wait,Kind::Call,Kind::Effect]
            .map(|kind| (kind,fixture(kind,Some(10),None,Some(100),None,false))) {
            timeout(&run(&image,&inputs(kind,11)));
        }
    }

    #[test]
    fn the_first_matching_event_just_inside_the_deadline_resumes_the_wait_with_its_payload() {
        let image = fixture(Kind::Wait,Some(10),None,None,None,false);
        // The horizon passes the deadline, but the matching event won first. An unrelated event must not wake it.
        let input = inputs(Kind::Wait,11)
            .recorded_event("gesture.long_press",AT+101,json!({"capsule":END}))
            .recorded_event("gesture.press",AT+109,json!({"capsule":GO}));
        let result = run(&image,&input);
        assert_eq!(result.failure,None);
        assert_eq!(result.steps,steps(&[GO,WORK,END]));
        assert_eq!(result.value(WORK,"capsule"),Some(&Runtime::Known(Value::Ref(GO.into()))));
    }

    #[test]
    fn an_event_at_the_deadline_wins_but_a_later_event_does_not() {
        let image = fixture(Kind::Wait,Some(10),None,None,None,false);
        timeout(&run(&image,&inputs(Kind::Wait,11).recorded_event("gesture.press",AT+111,json!({"capsule":GO}))));
        let input = inputs(Kind::Wait,11).recorded_event("gesture.press",AT+110,json!({"capsule":GO}));
        assert_eq!(run(&image,&input).failure,None);
    }

    #[test]
    fn an_event_before_wait_entry_or_of_another_kind_does_not_satisfy_the_wait() {
        let image = fixture(Kind::Wait,Some(10),None,None,None,false);
        let input = inputs(Kind::Wait,11)
            .recorded_event("gesture.press",AT+99,json!({"capsule":GO}))
            .recorded_event("gesture.long_press",AT+109,json!({"capsule":GO}));
        timeout(&run(&image,&input));
    }

    #[test]
    fn effect_completion_after_the_deadline_fails_and_at_or_before_it_succeeds() {
        let image = fixture(Kind::Effect,Some(10),None,None,None,false);
        timeout(&run(&image,&inputs(Kind::Effect,11).effect_completed(WORK,AT+111,json!({}))));
        for elapsed in [9,10] {
            let result = run(&image,&inputs(Kind::Effect,11).effect_completed(WORK,AT+100+elapsed,json!({})));
            assert_eq!(result.failure,None);
            assert_eq!(result.effects.len(),1);
            assert!(result.steps.iter().any(|s| s == END));
        }
    }

    #[test]
    fn timeout_catch_handles_each_kind_and_finally_runs_once_after_recovery() {
        for (kind,image) in [Kind::Wait,Kind::Call,Kind::Effect]
            .map(|kind| (kind,fixture(kind,Some(10),None,None,Some("timeout"),true))) {
            let result = run(&image,&inputs(kind,11));
            assert_eq!(result.failure,None,"{kind:?}: {result:?}");
            assert!(result.steps.iter().any(|s| s == RECOVER));
            assert_eq!(result.steps.iter().filter(|s| *s == CLEANUP).count(),1);
            assert!(!result.steps.iter().any(|s| s == END));
            assert_eq!(result.steps.last().map(String::as_str),Some(CLEANUP));
        }
    }

    #[test]
    fn a_nonmatching_catch_leaves_timeout_uncaught_and_finally_still_runs_once() {
        for (kind,image) in [Kind::Wait,Kind::Call,Kind::Effect]
            .map(|kind| (kind,fixture(kind,Some(10),None,None,Some("refused"),true))) {
            let result = run(&image,&inputs(kind,11));
            timeout(&result);
            assert!(!result.steps.iter().any(|s| s == RECOVER));
            assert_eq!(result.steps.iter().filter(|s| *s == CLEANUP).count(),1);
        }
    }

    #[test]
    fn catch_all_handles_timeout_without_naming_the_code() {
        for (kind,image) in [Kind::Wait,Kind::Call,Kind::Effect]
            .map(|kind| (kind,fixture(kind,Some(10),None,None,Some("*"),false))) {
            let result = run(&image,&inputs(kind,11));
            assert_eq!(result.failure,None,"{kind:?}: {result:?}");
            assert!(result.steps.iter().any(|s| s == RECOVER));
            assert!(!result.steps.iter().any(|s| s == END));
        }
    }

    #[test]
    fn replaying_recorded_inputs_repeats_the_timeout_and_the_run_result() {
        for kind in [Kind::Wait,Kind::Call,Kind::Effect] {
            let image = fixture(kind,Some(10),None,None,None,false);
            let input = inputs(kind,11);
            let mut session = Session::new(&image,"en-GB");
            let first = session.run(SCRIPT,GO,&input).unwrap();
            timeout(&first);
            assert_eq!(session.run(SCRIPT,GO,&input).unwrap(),first);
            assert_eq!(run(&image,&input.clone()),first);
        }
    }

    #[test]
    fn later_stage_note_no_longer_defers_waits() {
        let source = include_str!("../src/lib.rs");
        let later = source.split("Left for later stages:").nth(1).unwrap().split("mod digest;").next().unwrap();
        assert!(!later.contains("waits"),"waits must be documented as implemented");
    }

    #[test]
    fn malformed_recordings_are_refused_before_a_run() {
        let image = fixture(Kind::Wait,Some(10),None,None,None,false);
        for input in [
            inputs(Kind::Wait,11).recorded_event("gesture.press",AT-1,json!({"capsule":GO})),
            inputs(Kind::Wait,11).recorded_event("gesture.press",AT+109,json!({"capsule":GO}))
                .recorded_event("gesture.press",AT+108,json!({"capsule":GO})),
            inputs(Kind::Wait,11).recorded_event("gesture.press",AT+109,json!({"capsule":7})),
            inputs(Kind::Wait,11).recorded_event("gesture.press",AT+109,json!({"capsule":GO,"extra":true})),
            inputs(Kind::Wait,11).recorded_event("missing.event",AT+109,json!({})),
            Inputs::new().recorded_event("gesture.press",AT,json!({"capsule":GO})),
            inputs(Kind::Wait,11).effect_completed(WORK,AT+109,json!({})),
        ] {
            assert!(Session::new(&image,"en-GB").run(SCRIPT,GO,&input).is_err());
        }
        let image = fixture(Kind::Effect,Some(10),None,None,None,false);
        for input in [
            inputs(Kind::Effect,11).effect_completed(WORK,-1,json!({})),
            inputs(Kind::Effect,11).effect_completed(WORK,AT+109,json!({"extra":true})),
            inputs(Kind::Effect,11).effect_completed(WORK,AT+109,json!(null)),
        ] {
            assert!(Session::new(&image,"en-GB").run(SCRIPT,GO,&input).is_err());
        }
    }

    #[test]
    fn an_incomplete_wait_recording_neither_takes_next_nor_claims_timeout() {
        let image = fixture(Kind::Wait,Some(10),None,None,None,false);
        let result = run(&image,&inputs(Kind::Wait,9));
        assert_eq!(error_code(&result),"unknown_input");
        assert!(!result.steps.iter().any(|id| id == END));
    }

    #[test]
    fn a_replayed_wait_times_out_at_the_same_step() {
        let mut docs = declarations(Kind::Wait,Some(10),None,None,None,false);
        repeat_twice(&mut docs);
        // capc marks the fixture's unresolved context bindings secret, and a run that reaches a secret keeps no
        // recording: take the labels off, as for a world with no secret in it.
        let mut json: Json = serde_json::from_slice(&compiler_support::emit(&docs).unwrap()).unwrap();
        for c in json["capsules"].as_object_mut().unwrap().values_mut() { c.as_object_mut().unwrap().remove("confidential"); }
        let image = Image::load(&serde_json::to_vec(&json).unwrap()).unwrap();
        let input = Inputs::new().at(AT).clock([AT,AT+100,AT+100,AT+109,AT+120])
            .json("qa.timeout.loop","until",json!(false))
            .recorded_event("gesture.press",AT+109,json!({"capsule":GO})).traced();
        let result = run(&image,&input);
        assert_eq!(error_code(&result),"timeout");
        assert_eq!(Session::replay(&image,result.recording().unwrap()).unwrap(),result);
    }

    #[test]
    fn a_wait_cannot_consume_the_same_recorded_event_twice() {
        let mut docs = declarations(Kind::Wait,Some(10),None,None,None,false);
        repeat_twice(&mut docs);
        let image = compiled(&docs);
        let input = Inputs::new().at(AT).clock([AT,AT+100,AT+100,AT+109,AT+120])
            .json("qa.timeout.loop","until",json!(false))
            .recorded_event("gesture.press",AT+109,json!({"capsule":GO}));
        let result = run(&image,&input);
        assert_eq!(error_code(&result),"timeout");
        assert_eq!(result.steps,steps(&[GO,"qa.timeout.loop",WORK,WORK]));
    }

    #[test]
    fn effect_completions_are_consumed_once_per_execution() {
        let mut docs = declarations(Kind::Effect,Some(10),None,None,None,false);
        compiler_support::capsule_mut(&mut docs,SCRIPT)["logic"]["op"]["max_effects"] = json!(2);
        repeat_twice(&mut docs);
        let image = compiled(&docs);
        let input = inputs(Kind::Effect,20).clock([AT,AT+100,AT+100,AT+109,AT+120])
            .json("qa.timeout.loop","until",json!(false))
            .effect_completed(WORK,AT+109,json!({}));
        let result = run(&image,&input);
        assert_eq!(error_code(&result),"timeout");
        assert_eq!(result.effects.len(),2);
        assert_eq!(result.steps,steps(&[GO,"qa.timeout.loop",WORK,WORK]));
    }

    fn repeat_twice(docs: &mut Vec<(String, Json)>) {
        let mut loop_step = probe(docs,"step","qa.timeout.loop",json!({"name":"loop","kind":"repeat_until","max_iterations":2}),Some(SCRIPT));
        loop_step["bindings"] = json!([binding("until")]);
        docs.push(("qa.timeout.loop".into(),loop_step));
        compiler_support::capsule_mut(docs,SCRIPT)["flow"] = json!([edge(GO,"qa.timeout.loop"),
            {"from":"qa.timeout.loop","exit":"body","to":WORK}, {"from":"qa.timeout.loop","exit":"done","to":END}]);
    }

    #[test]
    fn an_expired_call_unwinds_the_callee_before_an_overdue_effect_and_can_be_caught_by_its_caller() {
        let mut docs = declarations(Kind::Call,Some(10),None,None,Some("timeout"),true);
        let mut effect = probe(&docs,"step",CHILD_END,json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false}),Some("qa.timeout_child"));
        effect["bindings"] = json!([binding("to"),binding("message")]);
        *compiler_support::capsule_mut(&mut docs,CHILD_END) = effect;
        compiler_support::capsule_mut(&mut docs,"qa.timeout_child")["logic"]["op"]["max_effects"] = json!(1);
        let image = compiled(&docs);
        let input = inputs(Kind::Call,11).json(CHILD_END,"to",json!("ann")).json(CHILD_END,"message",json!("late"));
        let result = run(&image,&input);
        assert_eq!(result.failure,None);
        assert!(!result.steps.iter().any(|id| id == CHILD_END));
        assert!(result.effects.is_empty());
        assert!(result.steps.iter().any(|id| id == RECOVER));
        assert_eq!(result.steps.last().map(String::as_str),Some(CLEANUP));
    }

    #[test]
    fn a_world_limit_without_an_own_value_replaces_the_catalogue_default_like_the_compiler() {
        // Below the catalogue's 30000: a callee's work counts toward the run's time budget, whose catalogue 16 ceiling
        // (10000) a call past 30000 would reach first.
        let image = fixture(Kind::Call,None,None,Some(5000),None,false);
        assert_eq!(run(&image,&inputs(Kind::Call,4001)).failure,None);
        timeout(&run(&image,&inputs(Kind::Call,5001)));
    }

    #[test]
    fn stored_system_timeouts_and_a_malformed_world_value_are_refused_before_any_run() {
        // REQ-0010 step 4 (ARC-0007 points 1 and 2): only platform.settings holds a timeout's world value. A stored
        // system value, for every capsule or one, is refused (A_LIMIT_PLACE), and so is a world value that isn't one.
        for target in ["*",SCRIPT,WORK] {
            let mut docs = declarations(Kind::Wait,None,Some(100),None,None,false);
            docs.push(stored_system(Kind::Wait,target,10));
            let refused = compiler_support::reasons(&compiler_support::emit_looping(&docs).unwrap_err());
            assert!(refused.iter().any(|r| r.starts_with("A_LIMIT_PLACE ")), "{target}: {refused:?}");
        }
        let mut docs = declarations(Kind::Wait,None,Some(100),None,None,false);
        docs.push(platform(Kind::Wait,json!("bad")));
        let refused = compiler_support::reasons(&compiler_support::emit_looping(&docs).unwrap_err());
        assert!(refused.iter().any(|r| r.starts_with("T_VALUE platform.settings ")), "{refused:?}");
    }

    #[test]
    fn an_expired_call_runs_callee_finally_once_without_taking_a_callee_catch() {
        const CHILD_RECOVER: &str = "qa.timeout_child.recover";
        const CHILD_CLEANUP: &str = "qa.timeout_child.cleanup";
        let mut docs = declarations(Kind::Call,Some(10),None,None,Some("timeout"),true);
        for id in [CHILD_RECOVER,CHILD_CLEANUP] {
            let capsule = probe(&docs,"step",id,json!({"name":"return"}),Some("qa.timeout_child"));
            docs.push((id.into(),capsule));
        }
        let child = compiler_support::capsule_mut(&mut docs,"qa.timeout_child");
        child["finally"] = json!(CHILD_CLEANUP);
        child["flow"] = json!([edge(CHILD_GO,CHILD_END),
            {"from":CHILD_END,"exit":"catch","codes":["timeout"],"to":CHILD_RECOVER},
            {"from":CHILD_GO,"exit":"finally","to":CHILD_CLEANUP},
            {"from":CHILD_END,"exit":"finally","to":CHILD_CLEANUP},
            {"from":CHILD_RECOVER,"exit":"finally","to":CHILD_CLEANUP}]);
        let result = run(&compiled(&docs),&inputs(Kind::Call,11));
        assert_eq!(result.failure,None);
        assert_eq!(result.steps,steps(&[GO,WORK,CHILD_GO,CHILD_CLEANUP,RECOVER,CLEANUP]));
    }

    #[test]
    fn timeout_type_defaults_are_read_from_the_emitted_layers() {
        for kind in [Kind::Wait,Kind::Call,Kind::Effect] {
            let mut docs = declarations(kind,None,None,None,None,false);
            let ty = if matches!(kind,Kind::Call) {"use"} else {"step"};
            let definition = docs.iter_mut().flat_map(|(_, doc)| doc.get_mut("types").and_then(Json::as_array_mut).into_iter().flatten())
                .find(|t| t["id"] == ty).unwrap();
            definition["defaults"][kind.setting()] = json!(10);
            timeout(&run(&compiled(&docs),&inputs(kind,11)));
        }
    }

    #[test]
    fn waits_accept_package_events_using_their_compiled_payload_ports() {
        let mut docs = declarations(Kind::Wait,Some(10),None,None,None,false);
        docs.push(("timeoutprobe".into(),json!({"schema":"capsuleer/package@1","name":"timeoutprobe","version":"1.0.0",
            "publisher":"test","requires":{"schema_versions":{},"renderers":[]},"events":[{
                "id":"timeoutprobe.ready","purpose":"Recorded timeout probe.","raised_by":["logic"],
                "payload":[{"name":"ready","value_type":{"kind":"bool"},"purpose":"Ready flag."}]}]})));
        compiler_support::capsule_mut(&mut docs,WORK)["logic"]["op"]["event"] = json!("timeoutprobe.ready");
        let image = compiled(&docs);
        let result = run(&image,&inputs(Kind::Wait,11).recorded_event("timeoutprobe.ready",AT+109,json!({"ready":true})));
        assert_eq!(result.failure,None);
        assert_eq!(result.value(WORK,"ready"),Some(&Runtime::Known(Value::Bool(true))));
    }

    #[test]
    fn another_recorded_event_can_prove_an_uncompleted_effect_is_overdue() {
        let image = fixture(Kind::Effect,Some(10),None,None,None,false);
        let input = inputs(Kind::Effect,0).recorded_event("gesture.press",AT+111,json!({"capsule":GO}));
        timeout(&run(&image,&input));
    }

    #[test]
    fn recorded_package_events_with_only_an_event_trigger_are_accepted() {
        // alerts.alert is a package event listened to by alerts.on_alert.start, with no wait listener.
        let input = alert(&["ann"]);
        let control = Session::new(image(),"en-GB").run(ON_ALERT,START,&input).unwrap();
        assert_eq!(control.failure,None);
        let recorded = input.recorded_event("alerts.alert",AT,json!({"who":["bob"]}));
        let result = Session::new(image(),"en-GB").run(ON_ALERT,START,&recorded).unwrap();
        assert_eq!(result,control,"an unused, valid recording must not change the run");
    }
}

// trace: BRN-0030 REQ-0037 IMP-0011 TST-0022
mod queue_integration {
    use super::*;

    fn emitting_script() -> Image {
        let mut docs = compiler_support::world(&["state-and-time"]);
        let script = "qa.signals";
        let mut root = probe(&docs,"script",script,json!({"name":"script","max_effects":1}),None);
        root["flow"] = json!([edge("qa.signals.go","qa.signals.call"),edge("qa.signals.call","qa.signals.end")]);
        root["ports"] = json!([port("at","out",json!({"kind":"timestamp"}))]);
        root["wires"] = json!([wire("qa.signals.go","value","qa.signals.call","fire"),
            wire("qa.signals.clock","out","qa.signals.end","at")]);
        // The compiler forbids direct self-retriggering. A called script can legitimately emit the event its
        // caller listens to; the queued payload is false, so the second run emits nothing and the chain ends.
        let child = "qa.signal_child";
        let mut callee = probe(&docs,"script",child,json!({"name":"script","max_effects":1}),None);
        callee["ports"] = json!([port("fire","in",json!({"kind":"bool"}))]);
        callee["flow"] = json!([edge("qa.signal_child.go","qa.signal_child.end")]);
        let mut raise = probe(&docs,"rule","qa.signal_child.raise",json!({"name":"emit","event":"lifetimes.finished","needs_approval":false}),Some(child));
        raise["bindings"] = json!([{"port":"when","source":{"kind":"context","ref":"fire"}},binding("value")]);
        let capsules = [root,raise,callee,
            probe(&docs,"use","qa.signals.call",json!({"name":"use","component":child,"revision":1}),Some(script)),
            probe(&docs,"step","qa.signal_child.go",json!({"name":"trigger","on":"call"}),Some(child)),
            probe(&docs,"step","qa.signal_child.end",json!({"name":"return"}),Some(child)),
            probe(&docs,"step","qa.signals.go",json!({"name":"trigger","on":"event","ref":"lifetimes.finished"}),Some(script)),
            probe(&docs,"step","qa.signals.end",json!({"name":"return"}),Some(script)),
            probe(&docs,"rule","qa.signals.clock",json!({"name":"clock"}),Some(script))];
        docs.extend(capsules.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        compiled(&docs)
    }
    fn signal_inputs(capacity: usize, policy: &str) -> Inputs {
        Inputs::new().at(AT).clock([AT+10,AT+20,AT+30,AT+40,AT+50]).json("qa.signals.go","value",json!(true))
            .json("qa.signal_child.raise","value",json!(false))
            .stored("override","qa.signals","logic.queue_length",json!(capacity))
            .stored("override","qa.signals","logic.queue_policy",json!(policy))
    }

    #[test]
    fn a_scripts_own_emit_waits_for_completion_and_keeps_its_recorded_time_on_replay() {
        let image = emitting_script();
        let input = signal_inputs(1,"refuse");
        let replay = || Session::new(&image,"en-GB").run_with_arrivals("qa.signals","qa.signals.go",&input,1,&[]).unwrap();
        let batch = replay();
        assert!(batch.1.is_empty());
        assert_eq!(batch.0.iter().map(|(id,_)| *id).collect::<Vec<_>>(),vec![0,1]);
        for (_,run) in &batch.0 {
            assert_eq!(run.failure,None);
            assert_eq!(run.steps,steps(&["qa.signals.go","qa.signals.call","qa.signal_child.go","qa.signal_child.end","qa.signals.end"]));
        }
        assert_eq!(batch.0[0].1.emits.len(),1);
        assert!(batch.0[1].1.emits.is_empty());
        assert_eq!(batch.0[0].1.outputs["at"],Runtime::Known(Value::Timestamp(AT)));
        assert_eq!(batch.0[1].1.outputs["at"],Runtime::Known(Value::Timestamp(AT+30)));
        assert_eq!(batch,replay());
    }

    #[test]
    fn self_emits_at_zero_capacity_report_queue_full_under_every_policy() {
        let image = emitting_script();
        for policy in ["drop_oldest","drop_newest","refuse"] {
            let (runs,errors) = Session::new(&image,"en-GB")
                .run_with_arrivals("qa.signals","qa.signals.go",&signal_inputs(0,policy),1,&[]).unwrap();
            assert_eq!(runs.len(),1);
            assert_eq!(errors.len(),1);
            assert_eq!(errors[0].0,1);
            assert!(matches!(&errors[0].1,Runtime::Error { code,reason } if code == "queue_full" && reason.contains("qa.signals.go")));
        }
    }

    #[test]
    fn admission_uses_the_active_capsules_resolved_settings() {
        let initial = alert(&["active"]).stored("override",ON_ALERT,"logic.queue_length",json!(0));
        let arrival = alert(&["incoming"]).stored("override",ON_ALERT,"logic.queue_length",json!(64));
        let (runs,errors) = Session::new(image(),"en-GB").run_with_arrivals(ON_ALERT,START,&initial,2,&[(START,arrival)]).unwrap();
        assert_eq!(runs.len(),1);
        assert_eq!(errors.len(),1);
        assert_eq!(errors[0].0,1);
    }

    #[test]
    fn malformed_arrivals_are_rejected_even_if_capacity_is_zero_before_any_shared_write() {
        let initial = alert(&["active"]).stored("override",ON_ALERT,"logic.queue_length",json!(0));
        let cases = [
            (START,alert(&["incoming"]).clock([AT-1]),"R_TIME"),
            (START,alert(&["incoming"]).json(START,"who",json!(42)),"R_TRIGGER"),
            ("alerts.log.start",alert(&["incoming"]),"R_TRIGGER"),
            (START,alert(&["incoming"]).stored("override",ON_ALERT,"logic.queue_policy",json!("unknown")),"R_SETTING"),
            (START,alert(&["incoming"]).stored("override",ON_ALERT,"logic.queue_length",json!(1.5)),"R_SETTING"),
        ];
        for (trigger,input,code) in cases {
            let mut session = Session::new(image(),"en-GB");
            assert_eq!(session.run_with_arrivals(ON_ALERT,START,&initial,2,&[(trigger,input)]).unwrap_err().code,code);
            assert_eq!(session.shared("alerts.count"),None);
        }
    }

    #[test]
    fn an_execution_refusal_releases_the_scheduler_for_the_next_batch() {
        let mut session = Session::new(image(),"en-GB");
        let bad = alert(&["active"]).stored("override",ON_ALERT,"logic.step_budget",json!(1.5));
        assert_eq!(session.run_with_arrivals(ON_ALERT,START,&bad,1,&[]).unwrap_err().code,"R_SETTING");
        let (runs,errors) = session.run_with_arrivals(ON_ALERT,START,&alert(&["active"]),1,&[]).unwrap();
        assert!(runs[0].1.failure.is_none());
        assert!(errors.is_empty());
    }

    #[test]
    fn overflow_reasons_keep_the_whole_trigger_id_when_ids_reach_the_schema_limit() {
        let mut docs = compiler_support::base();
        let owner = format!("qa.{}","x".repeat(157));
        let trigger = format!("qa.{}","y".repeat(157));
        let mut script = probe(&docs,"script",&owner,json!({"name":"script","max_effects":0}),None);
        script["values"] = json!({"logic.queue_length":0});
        script["flow"] = json!([edge("qa.initial","qa.end"),edge(&trigger,"qa.end")]);
        let capsules = [script,
            probe(&docs,"step","qa.initial",json!({"name":"trigger","on":"call"}),Some(&owner)),
            probe(&docs,"step",&trigger,json!({"name":"trigger","on":"call"}),Some(&owner)),
            probe(&docs,"step","qa.end",json!({"name":"return"}),Some(&owner))];
        docs.extend(capsules.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let image = compiled(&docs);
        let input = Inputs::new().at(AT);
        let (_,errors) = Session::new(&image,"en-GB")
            .run_with_arrivals(&owner,"qa.initial",&input,1,&[(&trigger,input.clone())]).unwrap();
        assert_eq!(errors.len(),1);
        assert!(matches!(&errors[0].1,Runtime::Error { code,reason } if code == "queue_full" && reason.contains(&trigger)),"{errors:?}");
    }
}
// error-handling.json's errorcases.s: go, work (an open_capsule effect), call, wait, then a branch to fail (refused,
// caught by a catch exit to recover) or success. Every step has a finally exit to cleanup, its finally entry.
const S: &str = "errorcases.s";
const GO: &str = "errorcases.s.go";
const WORK: &str = "errorcases.s.work";
const BRANCH: &str = "errorcases.s.branch";
const FAIL: &str = "errorcases.s.fail";
const SUCCESS: &str = "errorcases.s.success";
const RECOVER: &str = "errorcases.s.recover";
const CLEANUP: &str = "errorcases.s.cleanup";

fn op<'j>(json: &'j mut Json, id: &str) -> &'j mut Json {
    &mut json["capsules"][id]["declaration"]["logic"]["op"]
}
/// errorcases.s with its go step leading straight to its branch, past the call and wait (their timeouts are another
/// ticket's), then changed further.
fn error_handling(change: impl FnOnce(&mut Json)) -> Image {
    changed(|json| {
        for e in json["scripts"][S]["edges"].as_array_mut().unwrap() {
            if e["from"]["capsule"] == GO && e["exit"] == "next" {
                e["to"]["capsule"] = json!(BRANCH);
            }
        }
        change(json);
    })
}
/// The fail step's catch exit to recover.
fn fail_catch(json: &mut Json) -> &mut Json {
    json["scripts"][S]["edges"].as_array_mut().unwrap().iter_mut().find(|e| e["from"]["capsule"] == FAIL && e["exit"] == "catch").unwrap()
}
/// The branch's when: true takes the fail step, false the success return.
fn branch(fails: bool) -> Inputs {
    Inputs::new().at(AT).json(BRANCH, "when", json!(fails))
}

#[test]
fn a_coded_failure_takes_the_catch_exit_whose_codes_include_it_and_the_run_succeeds() {
    // The example's own refused, and a code that is the second of two a catch exit lists.
    for (code, codes) in [("refused", json!(["refused"])), ("not_approved", json!(["approval_expired", "not_approved"]))] {
        let image = error_handling(|json| {
            op(json, FAIL)["code"] = json!(code);
            fail_catch(json)["codes"] = codes;
        });
        let run = Session::new(&image, "en-GB").run(S, GO, &branch(true)).unwrap();
        assert_eq!(run.failure, None, "{code}");
        assert_eq!(run.steps, steps(&[GO, BRANCH, FAIL, RECOVER, CLEANUP]), "{code}");
    }
}

#[test]
fn a_catch_exit_without_codes_catches_every_error() {
    for code in ["cancelled", "div_by_zero"] {
        let image = error_handling(|json| {
            op(json, FAIL)["code"] = json!(code);
            fail_catch(json).as_object_mut().unwrap().remove("codes");
        });
        let run = Session::new(&image, "en-GB").run(S, GO, &branch(true)).unwrap();
        assert_eq!(run.failure, None, "{code}");
        assert_eq!(run.steps, steps(&[GO, BRANCH, FAIL, RECOVER, CLEANUP]), "{code}");
    }
}

#[test]
fn a_code_no_catch_exit_of_its_step_lists_ends_the_run_with_it_after_finally() {
    // not_approved is caught from work, but not from fail, whose catch exit lists refused only.
    let image = error_handling(|json| op(json, FAIL)["code"] = json!("not_approved"));
    let run = Session::new(&image, "en-GB").run(S, GO, &branch(true)).unwrap();
    assert_eq!(error_code(&run), "not_approved");
    assert_eq!(run.steps, steps(&[GO, BRANCH, FAIL, CLEANUP]));
}

/// The catalogue's error codes, in core.json's order.
fn catalogue_codes() -> Vec<String> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../capsuleer-schemas/catalogue/core.json");
    let core: Json = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    core["errors"].as_array().unwrap().iter().map(|e| e["id"].as_str().unwrap().to_string()).collect()
}

#[test]
fn every_catalogue_error_code_ends_an_uncaught_run_with_it_and_takes_a_catch_exit_that_lists_it() {
    let codes = catalogue_codes();
    assert_eq!(codes.len(), 19, "{codes:?}");
    for code in &codes {
        let other = if code == "refused" { "cancelled" } else { "refused" };
        let uncaught = error_handling(|json| {
            op(json, FAIL)["code"] = json!(code);
            fail_catch(json)["codes"] = json!([other]);
        });
        let run = Session::new(&uncaught, "en-GB").run(S, GO, &branch(true)).unwrap();
        assert_eq!(error_code(&run), code.as_str());
        assert_eq!(run.steps, steps(&[GO, BRANCH, FAIL, CLEANUP]), "{code}");
        let caught = error_handling(|json| {
            op(json, FAIL)["code"] = json!(code);
            fail_catch(json)["codes"] = json!([code]);
        });
        // A fail step's code is caught like any other, chain_budget too: only a chain really out of budget stops
        // whatever catches it lists.
        let run = Session::new(&caught, "en-GB").run(S, GO, &branch(true)).unwrap();
        assert_eq!(run.failure, None, "{code}");
        assert_eq!(run.steps, steps(&[GO, BRANCH, FAIL, RECOVER, CLEANUP]), "{code}");
    }
}

#[test]
fn the_error_handling_example_keeps_a_failure_rule_for_every_catalogue_code() {
    // Every object with an id, by id: the example's capsules.
    fn capsules<'a>(json: &'a Json, out: &mut Vec<(&'a str, &'a Json)>) {
        match json {
            Json::Object(map) => {
                if let Some(Json::String(id)) = map.get("id") { out.push((id, json)); }
                map.values().for_each(|v| capsules(v, out));
            }
            Json::Array(items) => items.iter().for_each(|v| capsules(v, out)),
            _ => {}
        }
    }
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../capsuleer-schemas/examples/valid/error-handling.json");
    let example: Json = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let mut found = vec![];
    capsules(&example, &mut found);
    for code in catalogue_codes() {
        let id = format!("errorcases.failure.{code}");
        let rule = found.iter().find(|(found, _)| *found == id).map(|(_, rule)| *rule);
        let op = &rule.unwrap_or_else(|| panic!("error-handling.json has no failure rule for {code}"))["logic"]["op"];
        assert_eq!((op["name"].as_str(), op["code"].as_str()), (Some("fail"), Some(code.as_str())), "{id}");
    }
}

#[test]
fn finally_runs_when_the_run_completes_and_it_still_succeeds() {
    let run = Session::new(&error_handling(|_| ()), "en-GB").run(S, GO, &branch(false)).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(run.steps, steps(&[GO, BRANCH, SUCCESS, CLEANUP]));
}

#[test]
fn finally_runs_after_an_uncaught_failure_and_the_run_keeps_its_code() {
    // The example as written: work's capsule isn't given, which no catch exit of work lists (they catch the approval
    // codes), so cleanup runs and the run ends with unknown_input, before any effect.
    let run = Session::new(image(), "en-GB").run(S, GO, &Inputs::new().at(AT)).unwrap();
    assert_eq!(error_code(&run), "unknown_input");
    assert_eq!(run.steps, steps(&[GO, WORK, CLEANUP]));
    assert!(run.effects.is_empty());
}

#[test]
fn a_failing_cleanup_ends_the_run_with_its_own_code_once() {
    let failing = |json: &mut Json| *op(json, CLEANUP) = json!({"name":"fail", "code":"cancelled", "reason_key":"errorcases.reason.cancelled"});
    // After success, after a caught failure and in place of an uncaught failure's code; cleanup isn't run again.
    let image = error_handling(failing);
    for (fails, path) in [(false, steps(&[GO, BRANCH, SUCCESS, CLEANUP])), (true, steps(&[GO, BRANCH, FAIL, RECOVER, CLEANUP]))] {
        let run = Session::new(&image, "en-GB").run(S, GO, &branch(fails)).unwrap();
        assert_eq!(error_code(&run), "cancelled", "{fails}");
        assert_eq!(run.steps, path, "{fails}");
    }
    let image = error_handling(|json| {
        failing(json);
        op(json, FAIL)["code"] = json!("not_approved");
    });
    let run = Session::new(&image, "en-GB").run(S, GO, &branch(true)).unwrap();
    assert_eq!(error_code(&run), "cancelled");
    assert_eq!(run.steps, steps(&[GO, BRANCH, FAIL, CLEANUP]));
}

#[test]
fn a_caught_failure_the_script_finishes_counts_as_success_and_keeps_its_shared_writes() {
    // alerts.log fails, so the use of it fails after bump has set the shared count; a catch exit leads on to end.
    let changes = |caught: bool| changed(|json| {
        *op(json, "alerts.log.end") = json!({"name":"fail", "code":"refused", "reason_key":"errorcases.reason.refused"});
        if caught {
            json["scripts"][ON_ALERT]["edges"].as_array_mut().unwrap().push(json!({
                "from":{"capsule":"alerts.on_alert.log", "revision":1}, "exit":"catch", "to":{"capsule":"alerts.on_alert.end", "revision":1},
                "source":{"capsule":ON_ALERT, "path":"/flow/7"}
            }));
        }
    });
    let (uncaught, caught) = (changes(false), changes(true));
    let mut session = Session::new(&uncaught, "en-GB");
    assert_eq!(error_code(&session.run(ON_ALERT, START, &alert(&["ann"])).unwrap()), "refused");
    assert_eq!(session.shared("alerts.count"), None);
    let mut session = Session::new(&caught, "en-GB");
    let run = session.run(ON_ALERT, START, &alert(&["ann"])).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(run.steps, steps(&[START, "alerts.on_alert.bump", "alerts.on_alert.big", "alerts.on_alert.log", "alerts.log.start", "alerts.log.end", "alerts.on_alert.end"]));
    assert_eq!(session.shared("alerts.count"), Some(&count("1")));
}

// trace: IMP-0011 REQ-0037 TST-0022
mod chain_integration {
    use super::*;

    fn nested_program() -> Image {
        let mut docs = compiler_support::base();
        let mut outer = probe(&docs,"program","qa.outer",json!({"name":"program","max_effects":0}),None);
        outer["ports"] = json!([port("out","out",json!({"kind":"bool"}))]);
        outer["wires"] = json!([wire("qa.outer.call","out","qa.outer","out")]);
        let mut call = probe(&docs,"use","qa.outer.call",json!({"name":"use","component":"qa.program","revision":1}),None);
        call["home"] = json!({"capsule":"qa.outer","host":"nodes"});
        let mut inner = probe(&docs,"program","qa.program",json!({"name":"program","max_effects":0}),None);
        inner["ports"] = json!([port("out","out",json!({"kind":"bool"}))]);
        inner["wires"] = json!([wire("qa.program.last","out","qa.program","out")]);
        let first = probe(&docs,"rule","qa.program.first",json!({"name":"input","value_type":{"kind":"bool"}}),Some("qa.program"));
        let last = probe(&docs,"rule","qa.program.last",json!({"name":"input","value_type":{"kind":"bool"}}),Some("qa.program"));
        docs.extend([outer,call,inner,first,last].into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        compiled(&docs)
    }

    #[test]
    fn exhaustion_in_the_last_program_call_reaches_its_caller() {
        let image = nested_program();
        let inputs = Inputs::new().at(AT).json("qa.program.first","out",json!(true)).json("qa.program.last","out",json!(true));
        let control = Session::new(&image,"en-GB").evaluate("qa.outer",&inputs).unwrap();
        assert_eq!(control.failure,None);
        assert_eq!(control.nodes,3);
        let inputs = inputs.stored("override","qa.outer","logic.chain_steps",json!(2));
        let (runs,overflows) = Session::new(&image,"en-GB").evaluate_with_arrivals("qa.outer",&inputs,1,&[]).unwrap();
        assert!(overflows.is_empty());
        assert_eq!(runs.len(),1);
        assert!(matches!(&runs[0].1.failure,Some(Runtime::Error { code,.. }) if code == "chain_budget"),"{:?}",runs[0].1.failure);
        assert_eq!(runs[0].1.nodes,2);
    }

    #[test]
    fn an_independent_program_arrival_keeps_its_own_budget() {
        let image = nested_program();
        let inputs = Inputs::new().at(AT).json("qa.program.first","out",json!(true)).json("qa.program.last","out",json!(true));
        let short = inputs.clone().stored("override","qa.outer","logic.chain_steps",json!(2));
        let exact = inputs.stored("override","qa.outer","logic.chain_steps",json!(3));
        let (runs,overflows) = Session::new(&image,"en-GB").evaluate_with_arrivals("qa.outer",&short,1,&[exact]).unwrap();
        assert!(overflows.is_empty());
        assert_eq!(runs.iter().map(|(id,_)| *id).collect::<Vec<_>>(),vec![0,1]);
        assert!(matches!(&runs[0].1.failure,Some(Runtime::Error { code,.. }) if code == "chain_budget"));
        assert_eq!(runs[0].1.nodes,2);
        assert_eq!(runs[1].1.failure,None);
        assert_eq!(runs[1].1.nodes,3);
    }

    #[test]
    fn exhaustion_cannot_spend_more_steps_on_catch_or_finally() {
        let image = error_handling(|_| ());
        let inputs = branch(true).stored("override",S,"logic.chain_steps",json!(2));
        let (runs,overflows) = Session::new(&image,"en-GB").run_with_arrivals(S,GO,&inputs,1,&[]).unwrap();
        assert!(overflows.is_empty());
        assert_eq!(runs.len(),1);
        assert_eq!(error_code(&runs[0].1),"chain_budget");
        assert_eq!(runs[0].1.steps,steps(&[GO,BRANCH]));
    }

    const CLOCKED: &str = "qa.clocked";
    const CLOCKED_GO: &str = "qa.clocked.go";
    const PUT: &str = "qa.clocked_child.put";
    const RAISE: &str = "qa.clocked_child.raise";
    const VARIABLE: &str = "qa.clocked_value";

    /// The callee sets a shared variable, then its flow ends on a wait for a recorded event. Its emit rule reads the
    /// wait's payload, so it is worked out after that wait, and the write commits after it. Each causal run reports
    /// the time it started at through its clock rule.
    fn clocked_documents() -> Vec<(String, Json)> {
        let mut docs = compiler_support::world(&["state-and-time"]);
        let mut root = probe(&docs,"script",CLOCKED,json!({"name":"script","max_effects":1}),None);
        root["ports"] = json!([port("at","out",json!({"kind":"timestamp"}))]);
        root["wires"] = json!([wire("qa.clocked.clock","out","qa.clocked.end","at")]);
        root["flow"] = json!([edge(CLOCKED_GO,"qa.clocked.call"),edge("qa.clocked.call","qa.clocked.end"),
            edge("qa.clocked.changed","qa.clocked.end"),edge("qa.clocked.heard","qa.clocked.end")]);
        let mut child = probe(&docs,"script","qa.clocked_child",json!({"name":"script","max_effects":1}),None);
        child["flow"] = json!([edge("qa.clocked_child.go",PUT),edge(PUT,"qa.clocked_child.hold")]);
        child["wires"] = json!([wire("qa.clocked_child.hold","value",RAISE,"when")]);
        let mut put = probe(&docs,"step",PUT,json!({"name":"set","variable":VARIABLE}),Some("qa.clocked_child"));
        put["bindings"] = json!([binding("value")]);
        let mut raise = probe(&docs,"rule",RAISE,json!({"name":"emit","event":"lifetimes.finished","needs_approval":false}),Some("qa.clocked_child"));
        raise["bindings"] = json!([binding("value")]);
        let caps = vec![root,child,put,raise,
            probe(&docs,"variable",VARIABLE,json!({"name":"variable","value_type":{"kind":"int","min":0,"max":10,"unit":"count"},
                "value":0,"audience":"shared","lifetime":"session"}),None),
            probe(&docs,"step",CLOCKED_GO,json!({"name":"trigger","on":"call"}),Some(CLOCKED)),
            probe(&docs,"use","qa.clocked.call",json!({"name":"use","component":"qa.clocked_child","revision":1}),Some(CLOCKED)),
            probe(&docs,"step","qa.clocked.end",json!({"name":"return"}),Some(CLOCKED)),
            probe(&docs,"step","qa.clocked.changed",json!({"name":"trigger","on":"change","source":"variable","ref":VARIABLE}),Some(CLOCKED)),
            probe(&docs,"step","qa.clocked.heard",json!({"name":"trigger","on":"event","ref":"lifetimes.finished"}),Some(CLOCKED)),
            probe(&docs,"rule","qa.clocked.clock",json!({"name":"clock"}),Some(CLOCKED)),
            probe(&docs,"step","qa.clocked_child.go",json!({"name":"trigger","on":"call"}),Some("qa.clocked_child")),
            probe(&docs,"step","qa.clocked_child.hold",json!({"name":"wait","event":"lifetimes.finished","timeout_ms":1000}),Some("qa.clocked_child"))];
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        docs
    }
    fn clocked() -> Image {
        compiled(&clocked_documents())
    }
    /// No per-step clock readings: every step reads the root's at, and only the wait moves the run's clock on.
    fn clocked_runs(emits: bool) -> Vec<(usize, capsule_runtime::ScriptRun)> {
        let inputs = Inputs::new().at(AT).json(PUT,"value",json!(1)).json(RAISE,"value",json!(true))
            .recorded_event("lifetimes.finished",AT+500,json!({"value":emits}));
        let (runs,overflows) = Session::new(&clocked(),"en-GB").run_with_arrivals(CLOCKED,CLOCKED_GO,&inputs,1,&[]).unwrap();
        assert!(overflows.is_empty());
        assert!(runs.iter().all(|(_,run)| run.failure.is_none()),"{runs:?}");
        assert_eq!(runs[0].1.outputs["at"],Runtime::Known(Value::Timestamp(AT)));
        runs
    }

    #[test]
    fn review_write_notification_cannot_start_before_the_event_that_unblocked_commit() {
        let runs = clocked_runs(false);
        assert_eq!(runs.iter().map(|(_,run)| run.trigger.as_str()).collect::<Vec<_>>(),vec![CLOCKED_GO,"qa.clocked.changed"]);
        assert_eq!(runs[1].1.outputs["at"],Runtime::Known(Value::Timestamp(AT+500)));
    }

    #[test]
    fn an_emit_after_a_wait_starts_its_run_at_the_waited_event() {
        let runs = clocked_runs(true);
        assert_eq!(runs.iter().map(|(_,run)| run.trigger.as_str()).collect::<Vec<_>>(),vec![CLOCKED_GO,"qa.clocked.heard","qa.clocked.changed"]);
        assert_eq!(runs[1].1.outputs["at"],Runtime::Known(Value::Timestamp(AT+500)));
        assert_eq!(runs[2].1.outputs["at"],Runtime::Known(Value::Timestamp(AT+500)));
    }

    fn write_notification_waits(effect: bool) {
        let hold = "qa.clocked_child.hold";
        let before = "qa.clocked_child.before";
        let changed = "qa.clocked.changed";
        let await_change = "qa.clocked.await_change";
        for generic in [false,true] {
            let mut docs = clocked_documents();
            // Isolate write notifications; the original fixture separately checks emits after a wait.
            docs.retain(|(_,c)| c["id"] != RAISE);
            let mut prior = probe(&docs,"step",before,
                json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false}),Some("qa.clocked_child"));
            prior["bindings"] = json!([binding("to"),binding("message")]);
            if effect {
                let mut completion = prior.clone();
                completion["id"] = json!(hold);
                *compiler_support::capsule_mut(&mut docs,hold) = completion;
            }
            docs.push((before.into(),prior));
            let child = compiler_support::capsule_mut(&mut docs,"qa.clocked_child");
            child["wires"] = json!([]);
            child["flow"] = json!([edge("qa.clocked_child.go",before),edge(before,PUT),edge(PUT,hold)]);
            child["logic"]["op"]["max_effects"] = json!(2);
            compiler_support::capsule_mut(&mut docs,CLOCKED)["logic"]["op"]["max_effects"] = json!(2);
            if generic {
                compiler_support::capsule_mut(&mut docs,changed)["logic"]["op"] =
                    json!({"name":"trigger","on":"event","ref":"state.changed","from":[VARIABLE]});
            }
            let wait = probe(&docs,"step",await_change,
                json!({"name":"wait","event":"state.changed","timeout_ms":1000}),Some(CLOCKED));
            docs.push((await_change.into(),wait));
            compiler_support::capsule_mut(&mut docs,CLOCKED)["flow"] = json!([
                edge(CLOCKED_GO,"qa.clocked.call"),edge("qa.clocked.call","qa.clocked.end"),
                edge(changed,await_change),edge(await_change,"qa.clocked.end"),edge("qa.clocked.heard","qa.clocked.end")]);
            let image = compiled(&docs);
            for event_at in [Some(700),Some(500),None] {
                // No per-step clock. The inherited state.changed record predates the commit-unblocking event.
                let mut inputs = Inputs::new().at(AT).json(PUT,"value",json!(1))
                    .recorded_event("state.changed",AT+100,json!({"capsule":VARIABLE,"field":"before"}))
                    .json(before,"to",json!("ann")).json(before,"message",json!("notice"))
                    .effect_completed(before,AT+50,json!({}));
                inputs = if effect {
                    inputs.json(hold,"to",json!("ann")).json(hold,"message",json!("notice"))
                        .effect_completed(hold,AT+500,json!({}))
                } else { inputs.recorded_event("lifetimes.finished",AT+500,json!({"value":false})) };
                if let Some(offset) = event_at {
                    inputs = inputs.recorded_event("state.changed",AT+offset,json!({"capsule":VARIABLE,"field":"after"}));
                }
                let mut session = Session::new(&image,"en-GB");
                let (runs,overflows) = session.run_with_arrivals(CLOCKED,CLOCKED_GO,&inputs,1,&[]).unwrap();
                assert!(overflows.is_empty());
                assert_eq!(runs.iter().map(|(_,run)| run.trigger.as_str()).collect::<Vec<_>>(),vec![CLOCKED_GO,changed]);
                assert_eq!(runs[0].1.failure,None);
                assert_eq!(session.shared(VARIABLE),Some(&Runtime::Known(Value::Int { value:1,unit:Some("count".into()) })));
                let notification = &runs[1].1;
                assert_eq!(notification.value(changed,"field"),Some(&text("value")));
                if event_at.is_some() {
                    assert_eq!(notification.failure,None);
                    assert_eq!(notification.outputs["at"],Runtime::Known(Value::Timestamp(AT+500)));
                    assert_eq!(notification.value(await_change,"field"),Some(&text("after")));
                } else {
                    // An older event cannot satisfy this wait, and this recording cannot prove a timeout.
                    assert_eq!(error_code(notification),"unknown_input");
                    assert_eq!(notification.steps,steps(&[changed,await_change]));
                    assert!(notification.value(await_change,"field").is_none());
                }
            }
            // Filtering inherited records must not relax the public host-input boundary.
            let mut session = Session::new(&image,"en-GB");
            let invalid = Inputs::new().at(AT+200)
                .recorded_event("state.changed",AT+100,json!({"capsule":VARIABLE,"field":"before"}));
            assert_eq!(session.run_with_arrivals(CLOCKED,CLOCKED_GO,&invalid,1,&[]).unwrap_err().code,"R_TIME");
            assert_eq!(session.shared(VARIABLE),None);
        }
    }

    #[test]
    fn write_notifications_after_event_wait_use_effective_clock() {
        write_notification_waits(false);
    }

    #[test]
    fn write_notifications_after_effect_completion_use_effective_clock() {
        write_notification_waits(true);
    }

    #[test]
    fn emitted_notifications_after_wait_skip_inherited_past_records() {
        let mut docs = clocked_documents();
        let heard = "qa.clocked.heard";
        let await_change = "qa.clocked.await_change";
        let wait = probe(&docs,"step",await_change,
            json!({"name":"wait","event":"state.changed","timeout_ms":1000}),Some(CLOCKED));
        docs.push((await_change.into(),wait));
        compiler_support::capsule_mut(&mut docs,CLOCKED)["flow"] = json!([
            edge(CLOCKED_GO,"qa.clocked.call"),edge("qa.clocked.call","qa.clocked.end"),
            edge("qa.clocked.changed","qa.clocked.end"),edge(heard,await_change),edge(await_change,"qa.clocked.end")]);
        let image = compiled(&docs);
        let inputs = Inputs::new().at(AT).json(PUT,"value",json!(1)).json(RAISE,"value",json!(true))
            .recorded_event("state.changed",AT+100,json!({"capsule":VARIABLE,"field":"before"}))
            .recorded_event("lifetimes.finished",AT+500,json!({"value":true}))
            .recorded_event("state.changed",AT+700,json!({"capsule":VARIABLE,"field":"after"}));
        let (runs,overflows) = Session::new(&image,"en-GB").run_with_arrivals(CLOCKED,CLOCKED_GO,&inputs,1,&[]).unwrap();
        assert!(overflows.is_empty());
        assert!(runs.iter().all(|(_,run)| run.failure.is_none()),"{runs:?}");
        assert_eq!(runs.iter().map(|(_,run)| run.trigger.as_str()).collect::<Vec<_>>(),vec![CLOCKED_GO,heard,"qa.clocked.changed"]);
        assert_eq!(runs[1].1.outputs["at"],Runtime::Known(Value::Timestamp(AT+500)));
        assert_eq!(runs[1].1.value(await_change,"field"),Some(&text("after")));
        assert_eq!(runs[2].1.outputs["at"],Runtime::Known(Value::Timestamp(AT+500)));
    }

    #[test]
    fn a_return_reading_an_exhausted_map_fails_and_rolls_back_shared_writes() {
        let mut docs = compiler_support::base();
        let root = "qa.map_return";
        let variable = "qa.map_value";
        let (go, put, end, map) = ("qa.map_return.go", "qa.map_return.put", "qa.map_return.end", "qa.map_return.map");
        let boolean = json!({"kind":"bool"});
        let items = json!({"kind":"list","item":boolean,"max_items":1});
        let mut script = probe(&docs,"script",root,json!({"name":"script","max_effects":1}),None);
        script["ports"] = json!([port("out","out",items.clone())]);
        script["flow"] = json!([edge(go,put),edge(put,end)]);
        script["wires"] = json!([wire(map,"out",end,"out")]);
        let mut set = probe(&docs,"step",put,json!({"name":"set","variable":variable}),Some(root));
        set["bindings"] = json!([binding("value")]);
        let mut mapping = probe(&docs,"rule",map,json!({"name":"map","value_type":items,"component":"qa.program","revision":1}),Some(root));
        mapping["bindings"] = json!([binding("items")]);
        let mut program = probe(&docs,"program","qa.program",json!({"name":"program","max_effects":0}),None);
        program["ports"] = json!([port("item","in",boolean.clone()),port("out","out",boolean)]);
        program["wires"] = json!([wire("qa.program","item","qa.program.first","in"),
            wire("qa.program.first","out","qa.program.last","in"),wire("qa.program.last","out","qa.program","out")]);
        let caps = vec![script,set,mapping,program,
            probe(&docs,"variable",variable,json!({"name":"variable","value_type":{"kind":"bool"},"value":false,"audience":"shared","lifetime":"session"}),None),
            probe(&docs,"step",go,json!({"name":"trigger","on":"call"}),Some(root)),
            probe(&docs,"step",end,json!({"name":"return"}),Some(root)),
            probe(&docs,"rule","qa.program.first",json!({"name":"not"}),Some("qa.program")),
            probe(&docs,"rule","qa.program.last",json!({"name":"not"}),Some("qa.program"))];
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let image = compiled(&docs);
        let inputs = Inputs::new().at(AT).json(put,"value",json!(true)).json(map,"items",json!([true]));

        // Three flow steps and two component nodes fit exactly; the pending write commits on success.
        let mut session = Session::new(&image,"en-GB");
        let exact = inputs.clone().stored("override",root,"logic.chain_steps",json!(5));
        let (runs,overflows) = session.run_with_arrivals(root,go,&exact,1,&[]).unwrap();
        assert!(overflows.is_empty());
        assert_eq!(runs.len(),1);
        assert_eq!(runs[0].1.failure,None);
        assert_eq!(runs[0].1.outputs["out"],Runtime::Known(Value::List(vec![Value::Bool(true)])));
        assert_eq!(session.shared(variable),Some(&Runtime::Known(Value::Bool(true))));

        // The last component node would exceed four. Its error-valued map output must abort the return and commit.
        let mut session = Session::new(&image,"en-GB");
        let short = inputs.stored("override",root,"logic.chain_steps",json!(4));
        let (runs,overflows) = session.run_with_arrivals(root,go,&short,1,&[]).unwrap();
        assert!(overflows.is_empty());
        assert_eq!(runs.len(),1);
        assert_eq!(error_code(&runs[0].1),"chain_budget");
        assert_eq!(runs[0].1.steps,steps(&[go,put,end]));
        assert!(runs[0].1.outputs.is_empty(),"an exhausted rule must stop the return before publishing outputs");
        assert_eq!(session.shared(variable),None,"the earlier shared write must remain uncommitted");
    }
}

// trace: IMP-0011 REQ-0038 TST-0023
mod compensation {
    use super::*;
    use capsule_runtime::{Effect, ScriptRun};

    const SCRIPT: &str = "qa.comp";
    const GO: &str = "qa.comp.go";
    const A: &str = "qa.comp.a";
    const B: &str = "qa.comp.b";
    const MIDDLE: &str = "qa.comp.middle";
    const UNDO_A: &str = "qa.comp.undo_a";
    const UNDO_B: &str = "qa.comp.undo_b";
    const FINISH: &str = "qa.comp.finish";
    const CLEANUP: &str = "qa.comp.cleanup";
    const RECOVER: &str = "qa.comp.recover";
    const END: &str = "qa.comp.end";

    // Ticket 1154 reporting rule: keep the terminal failure after finally in ScriptRun::failure. Try every
    // eligible undo once, in reverse completion order, even after an undo fails. Report each undo failure as
    // (compensating step id, coded error), in attempt order; never replace the original failure or recurse.
    // Effect::compensation_of identifies the original effect step; ordinary requests return None.
    // ScriptRun::compensation_failures exposes the ordered errors, empty on success/caught failure.
    // Inherent runtime methods take precedence over these test-only bridges. On main the bridges fail explicitly,
    // allowing the positive success/catch guards to become red acceptance tests without changing production code.
    #[allow(dead_code)]
    trait CompensationMarker { fn compensation_of(&self) -> Option<&str>; }
    impl CompensationMarker for Effect {
        fn compensation_of(&self) -> Option<&str> { panic!("ticket 1154: Effect::compensation_of is missing") }
    }
    #[allow(dead_code)]
    trait CompensationErrors { fn compensation_failures(&self) -> &[(String, Runtime)]; }
    impl CompensationErrors for ScriptRun {
        fn compensation_failures(&self) -> &[(String, Runtime)] { panic!("ticket 1154: ScriptRun::compensation_failures is missing") }
    }

    // Real compiler fixtures: compensation-only steps stay out of normal flow, every cleanup route is checked,
    // and compensation inputs are ordinary context bindings, not invented copies of the forward action's ports.
    fn declarations(caught: bool, mixed: bool, finally: bool, ending: &str) -> Vec<(String, Json)> {
        let mut docs = compiler_support::base();
        let mut script = probe(&docs,"script",SCRIPT,json!({"name":"script","max_effects":8}),None);
        let effect = |id: &str, undo: Option<&str>| {
            let mut op = json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false});
            if let Some(undo) = undo { op["compensate"] = json!(undo); }
            let mut c = probe(&docs,"step",id,op,Some(SCRIPT));
            c["bindings"] = json!([binding("to"),binding("message")]);
            c
        };
        let terminal = match ending {
            "success" => json!({"name":"return"}),
            "wait" => json!({"name":"wait","event":"gesture.press","timeout_ms":10}),
            code => json!({"name":"fail","code":code,"reason_key":"capsule.menus.default.title"}),
        };
        let mut capsules = vec![
            probe(&docs,"step",GO,json!({"name":"trigger","on":"call"}),Some(SCRIPT)),
            effect(A,Some(UNDO_A)),effect(B,Some(UNDO_B)),effect(UNDO_A,None),effect(UNDO_B,None),
            probe(&docs,"step",FINISH,terminal,Some(SCRIPT)),
        ];
        let mut flow = vec![edge(GO,A),edge(B,FINISH)];
        let mut normal = vec![GO,A,B,FINISH];
        if mixed {
            capsules.push(effect(MIDDLE,None)); normal.push(MIDDLE);
            flow.extend([edge(A,MIDDLE),edge(MIDDLE,B)]);
        } else { flow.push(edge(A,B)); }
        if ending == "wait" {
            flow.push(edge(FINISH,END)); normal.push(END);
            capsules.push(probe(&docs,"step",END,json!({"name":"return"}),Some(SCRIPT)));
        }
        if caught {
            // A cancelled run ends past a wait's catch exits, so capc refuses one that lists cancelled (L_CATCH_CANCELLED).
            let codes = if ending == "wait" { json!(["refused","timeout"]) } else { json!(["refused","cancelled","timeout"]) };
            flow.push(json!({"from":FINISH,"exit":"catch","codes":codes,"to":RECOVER}));
            normal.push(RECOVER);
            capsules.push(probe(&docs,"step",RECOVER,json!({"name":"return"}),Some(SCRIPT)));
        }
        if finally {
            script["finally"] = json!(CLEANUP);
            for step in normal { flow.push(json!({"from":step,"exit":"finally","to":CLEANUP})); }
            capsules.push(probe(&docs,"step",CLEANUP,json!({"name":"return"}),Some(SCRIPT)));
        }
        script["flow"] = json!(flow);
        capsules.push(script);
        docs.extend(capsules.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        docs
    }
    fn recording(omit: &[(&str,&str)], completions: &[(&str,i64)]) -> Inputs {
        let mut input = Inputs::new().at(AT);
        for (step,to,message) in [(A,"ann","forward-a"),(B,"bob","forward-b"),(MIDDLE,"cy","keep"),
            (UNDO_A,"ann","undo-a"),(UNDO_B,"bob","undo-b")] {
            for (port,value) in [("to",to),("message",message)] {
                if !omit.contains(&(step,port)) { input = input.json(step,port,json!(value)); }
            }
        }
        for (step,offset) in completions { input = input.effect_completed(step,AT+offset,json!({})); }
        input
    }
    fn inputs() -> Inputs { recording(&[],&[(A,1),(B,2),(UNDO_B,3),(UNDO_A,4)]) }
    fn run(docs: &[(String,Json)], inputs: &Inputs) -> ScriptRun {
        Session::new(&compiled(docs),"en-GB").run(SCRIPT,GO,inputs).unwrap()
    }
    fn effects(run: &ScriptRun) -> Vec<&str> { run.effects.iter().map(|e| e.step.as_str()).collect() }
    fn marked(run: &ScriptRun, origins: &[Option<&str>]) {
        assert_eq!(run.effects.iter().map(|e| e.compensation_of()).collect::<Vec<_>>(),origins);
    }
    fn undo_error(run: &ScriptRun, expected: &[(&str,&str)]) {
        let errors = run.compensation_failures();
        assert_eq!(errors.len(),expected.len());
        for ((step,error),(target,code)) in errors.iter().zip(expected) {
            assert_eq!(step,target);
            assert!(matches!(error,Runtime::Error { code: actual,reason } if actual == code && !reason.is_empty()),"{error:?}");
        }
    }

    #[test]
    fn a_compensated_run_is_traced_up_to_its_first_secret_step_and_passes_capc() {
        let docs = declarations(false,false,true,"refused");
        let image = compiled(&docs);
        let run = Session::new(&image,"en-GB").run(SCRIPT,GO,&inputs().traced()).unwrap();
        let trace = run.trace(&image,"qa.trace.compensated").unwrap();
        let verdict = compiler_support::check(&docs,&[("compensated.json".into(),trace.clone())]);
        assert_eq!(compiler_support::reasons(&verdict),Vec::<String>::new());
        let json: Json = serde_json::from_slice(&compiler_support::emit(&docs).unwrap()).unwrap();
        let labels = |id: &str| json["capsules"][id]["confidential"].clone();
        let recorded: Vec<&str> = trace["steps"].as_array().unwrap().iter().map(|s| s["capsule"].as_str().unwrap()).collect();
        // The flat script opens no loop or call, so the trace is every step up to the first a secret decides or
        // reaches, that step included unless a secret reached it.
        let secret = |id: &str| labels(id)["outcome"] == true || labels(id)["reached"] == true;
        let cut = run.steps.iter().position(|id| secret(id)).map_or(run.steps.len(), |i| i + 1);
        let expected: Vec<&str> = run.steps[..cut].iter().map(String::as_str).filter(|id| labels(id)["reached"] != true).collect();
        assert_eq!(recorded,expected);
        // An undo is never more open than the effect it undoes: hidden when that effect's way is.
        for (undo,effect) in [(UNDO_A,A),(UNDO_B,B)] {
            assert!(labels(effect)["outcome"] != true || labels(undo)["reached"] == true,"{undo}: {}",labels(undo));
        }
        assert!(expected.contains(&GO));
    }

    #[test]
    fn a_trace_ends_at_a_secret_failure_before_finally_and_compensation() {
        // The effects made public and the failing step decided by a secret: whether finally and the undos ran, and in
        // what order, would show which way it went.
        let docs = declarations(false,false,true,"refused");
        let mut json: Json = serde_json::from_slice(&compiler_support::emit(&docs).unwrap()).unwrap();
        for id in [GO,A,B,CLEANUP,UNDO_A,UNDO_B] { json["capsules"][id].as_object_mut().unwrap().remove("confidential"); }
        json["capsules"][FINISH]["confidential"] = json!({"outcome": true});
        let image = Image::load(&serde_json::to_vec(&json).unwrap()).unwrap();
        let run = Session::new(&image,"en-GB").run(SCRIPT,GO,&inputs().traced()).unwrap();
        assert_eq!(run.steps,steps(&[GO,A,B,FINISH,CLEANUP,UNDO_B,UNDO_A]));
        let trace = run.trace(&image,"qa.trace.undone").unwrap();
        let recorded: Vec<&str> = trace["steps"].as_array().unwrap().iter().map(|s| s["capsule"].as_str().unwrap()).collect();
        assert_eq!(recorded,[GO,A,B,FINISH]);
        assert_eq!(trace["steps"][3]["error_code"],json!({"secret": true}));
    }

    #[test]
    fn two_completed_effects_are_undone_in_reverse_order_after_finally() {
        let result = run(&declarations(false,false,true,"refused"),&inputs());
        assert_eq!(error_code(&result),"refused");
        assert_eq!(effects(&result),vec![A,B,UNDO_B,UNDO_A],"main keeps only the two forward effects");
        assert_eq!(result.steps,steps(&[GO,A,B,FINISH,CLEANUP,UNDO_B,UNDO_A]));
        marked(&result,&[None,None,Some(B),Some(A)]);
        undo_error(&result,&[]);
        for (undo,to,message) in [(&result.effects[2],"bob","undo-b"),(&result.effects[3],"ann","undo-a")] {
            assert_eq!(undo.action,"notify"); assert_eq!(undo.handler,"notice");
            assert!(!undo.needs_approval);
            assert_eq!(undo.ports["to"],text(to)); assert_eq!(undo.ports["message"],text(message));
        }
    }

    #[test]
    fn an_uncompensated_effect_is_retained_without_an_invented_undo() {
        let input = recording(&[],&[(A,1),(MIDDLE,2),(B,3),(UNDO_B,4),(UNDO_A,5)]);
        let result = run(&declarations(false,true,true,"refused"),&input);
        assert_eq!(effects(&result),vec![A,MIDDLE,B,UNDO_B,UNDO_A]);
        marked(&result,&[None,None,None,Some(B),Some(A)]);
        assert_eq!(result.effects[1].ports["message"],text("keep"));
        undo_error(&result,&[]);
    }

    #[test]
    fn a_successful_run_never_compensates() {
        let result = run(&declarations(false,false,true,"success"),&inputs());
        assert_eq!(result.failure,None);
        assert_eq!(effects(&result),vec![A,B]);
        assert_eq!(result.steps,steps(&[GO,A,B,FINISH,CLEANUP]));
        marked(&result,&[None,None]); // Expected red: ordinary effects lack their marker API on main.
        undo_error(&result,&[]);
    }

    #[test]
    fn a_caught_failure_never_compensates_completed_effects() {
        let result = run(&declarations(true,false,true,"refused"),&inputs());
        assert_eq!(result.failure,None);
        assert_eq!(effects(&result),vec![A,B]);
        assert_eq!(result.steps,steps(&[GO,A,B,FINISH,RECOVER,CLEANUP]));
        marked(&result,&[None,None]); // Expected red at missing marker, after the existing catch guard passes.
        undo_error(&result,&[]);
    }

    #[test]
    fn cancellation_compensates_like_an_uncaught_failure() {
        let result = run(&declarations(false,false,true,"cancelled"),&inputs());
        assert_eq!(error_code(&result),"cancelled");
        assert_eq!(effects(&result),vec![A,B,UNDO_B,UNDO_A]);
        marked(&result,&[None,None,Some(B),Some(A)]);
    }

    #[test]
    fn a_later_wait_timeout_compensates_completed_effects() {
        let input = recording(&[],&[(A,1),(B,2),(UNDO_B,20),(UNDO_A,21)]);
        let result = run(&declarations(false,false,true,"wait"),&input);
        assert_eq!(error_code(&result),"timeout");
        assert_eq!(effects(&result),vec![A,B,UNDO_B,UNDO_A]);
        assert_eq!(result.steps,steps(&[GO,A,B,FINISH,CLEANUP,UNDO_B,UNDO_A]));
    }

    #[test]
    fn a_caught_timeout_does_not_start_compensation() {
        let input = recording(&[],&[(A,1),(B,2),(UNDO_B,20),(UNDO_A,21)]);
        let result = run(&declarations(true,false,true,"wait"),&input);
        assert_eq!(result.failure,None);
        assert_eq!(effects(&result),vec![A,B]);
        assert_eq!(result.steps,steps(&[GO,A,B,FINISH,RECOVER,CLEANUP]));
        marked(&result,&[None,None]);
        undo_error(&result,&[]);
    }

    #[test]
    fn a_timed_out_effect_request_is_not_a_completed_effect_to_undo() {
        let mut docs = declarations(false,false,true,"refused");
        compiler_support::capsule_mut(&mut docs,B)["logic"]["op"]["timeout_ms"] = json!(10);
        let input = recording(&[],&[(A,1),(UNDO_A,30)]);
        let result = run(&docs,&input);
        assert_eq!(error_code(&result),"timeout");
        assert_eq!(effects(&result),vec![A,B,UNDO_A]);
        assert!(!result.steps.iter().any(|id| id == FINISH || id == UNDO_B));
        marked(&result,&[None,None,Some(A)]);
    }

    #[test]
    fn an_effect_rejected_before_dispatch_is_not_compensated() {
        let input = recording(&[(B,"message")],&[(A,1),(UNDO_A,3)]);
        let result = run(&declarations(false,false,true,"refused"),&input);
        assert_eq!(error_code(&result),"unknown_input");
        assert_eq!(effects(&result),vec![A,UNDO_A]);
        marked(&result,&[None,Some(A)]);
    }

    #[test]
    fn failure_in_finally_still_compensates_after_the_cleanup_attempt() {
        let mut docs = declarations(false,false,true,"success");
        compiler_support::capsule_mut(&mut docs,CLEANUP)["logic"]["op"] =
            json!({"name":"fail","code":"cancelled","reason_key":"capsule.menus.default.title"});
        let result = run(&docs,&inputs());
        assert_eq!(error_code(&result),"cancelled");
        assert_eq!(effects(&result),vec![A,B,UNDO_B,UNDO_A]);
        assert_eq!(result.steps,steps(&[GO,A,B,FINISH,CLEANUP,UNDO_B,UNDO_A]));
    }

    #[test]
    fn a_failing_undo_preserves_the_original_failure_and_continues_with_earlier_effects() {
        let docs = declarations(false,false,true,"refused");
        let expected = run(&docs,&inputs()).failure;
        let result = run(&docs,&recording(&[(UNDO_B,"message")],&[(A,1),(B,2),(UNDO_A,4)]));
        assert_eq!(result.failure,expected);
        undo_error(&result,&[(UNDO_B,"unknown_input")]);
        assert_eq!(effects(&result),vec![A,B,UNDO_A]);
        assert_eq!(result.steps,steps(&[GO,A,B,FINISH,CLEANUP,UNDO_B,UNDO_A]));
        marked(&result,&[None,None,Some(A)]);
    }

    #[test]
    fn multiple_compensation_failures_are_reported_in_attempt_order() {
        let input = recording(&[(UNDO_B,"message"),(UNDO_A,"to")],&[(A,1),(B,2)]);
        let result = run(&declarations(false,false,true,"refused"),&input);
        assert_eq!(error_code(&result),"refused");
        undo_error(&result,&[(UNDO_B,"unknown_input"),(UNDO_A,"unknown_input")]);
        assert_eq!(effects(&result),vec![A,B]);
    }

    #[test]
    fn a_compensating_effect_uses_its_own_recorded_timeout_and_is_marked_even_when_it_times_out() {
        let mut docs = declarations(false,false,true,"refused");
        compiler_support::capsule_mut(&mut docs,UNDO_B)["logic"]["op"]["timeout_ms"] = json!(10);
        let input = recording(&[],&[(A,1),(B,2),(UNDO_B,100),(UNDO_A,101)]);
        let result = run(&docs,&input);
        assert_eq!(error_code(&result),"refused");
        undo_error(&result,&[(UNDO_B,"timeout")]);
        assert_eq!(effects(&result),vec![A,B,UNDO_B,UNDO_A]);
        marked(&result,&[None,None,Some(B),Some(A)]);
    }

    #[test]
    fn compensation_also_runs_without_a_finally_path() {
        let result = run(&declarations(false,false,false,"refused"),&inputs());
        assert_eq!(effects(&result),vec![A,B,UNDO_B,UNDO_A]);
        assert_eq!(result.steps,steps(&[GO,A,B,FINISH,UNDO_B,UNDO_A]));
    }

    #[test]
    fn replay_repeats_compensation_order_parameters_and_all_failures() {
        let docs = declarations(false,true,true,"cancelled");
        let input = recording(&[(UNDO_B,"message")],&[(A,1),(MIDDLE,2),(B,3),(UNDO_A,5)]);
        let image = compiled(&docs);
        let first = Session::new(&image,"en-GB").run(SCRIPT,GO,&input).unwrap();
        let second = Session::new(&image,"en-GB").run(SCRIPT,GO,&input).unwrap();
        assert_eq!(first,second);
        assert_eq!(effects(&first),vec![A,MIDDLE,B,UNDO_A]);
        assert_eq!(first.compensation_failures(),second.compensation_failures());
        undo_error(&first,&[(UNDO_B,"unknown_input")]);
    }

    #[test]
    fn repeated_successful_callees_are_undone_with_their_own_arguments_after_the_callers_finally() {
        let mut docs = declarations(false,false,true,"success");
        compiler_support::capsule_mut(&mut docs,SCRIPT)["ports"] =
            json!([port("item","in",json!({"kind":"text","max_bytes":64,"format":"token"}))]);
        for id in [A,B,UNDO_A,UNDO_B] {
            compiler_support::capsule_mut(&mut docs,id)["bindings"] = json!([
                {"port":"to","source":{"kind":"context","ref":"item"}},binding("message")]);
        }
        let owner = "qa.parent";
        let start = "qa.parent.go";
        let call = "qa.parent.call";
        let failed = "qa.parent.fail";
        let cleanup = "qa.parent.cleanup";
        let mut parent = probe(&docs,"script",owner,json!({"name":"script","max_effects":16}),None);
        parent["finally"] = json!(cleanup);
        parent["flow"] = json!([edge(start,call),edge(call,failed),
            {"from":start,"exit":"finally","to":cleanup},
            {"from":call,"exit":"finally","to":cleanup},
            {"from":failed,"exit":"finally","to":cleanup}]);
        let mut use_step = probe(&docs,"use",call,json!({"name":"use","component":SCRIPT,"revision":1,"each":true,"max_items":2}),Some(owner));
        use_step["bindings"] = json!([binding("item")]);
        let capsules = [parent,use_step,
            probe(&docs,"step",start,json!({"name":"trigger","on":"call"}),Some(owner)),
            probe(&docs,"step",failed,json!({"name":"fail","code":"refused","reason_key":"capsule.menus.default.title"}),Some(owner)),
            probe(&docs,"step",cleanup,json!({"name":"return"}),Some(owner))];
        docs.extend(capsules.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let input = recording(&[],&[(A,1),(B,2),(A,3),(B,4),(UNDO_B,5),(UNDO_A,6),(UNDO_B,7),(UNDO_A,8)])
            .json(call,"item",json!(["ann","bob"]));
        let image = compiled(&docs);
        let result = Session::new(&image,"en-GB").run(owner,start,&input).unwrap();
        assert_eq!(error_code(&result),"refused");
        assert_eq!(effects(&result),vec![A,B,A,B,UNDO_B,UNDO_A,UNDO_B,UNDO_A]);
        assert_eq!(result.effects[4..].iter().map(|e| e.ports["to"].clone()).collect::<Vec<_>>(),
            vec![text("bob"),text("bob"),text("ann"),text("ann")]);
        let after_cleanup = result.steps.iter().position(|s| s == cleanup).unwrap();
        assert_eq!(result.steps[after_cleanup+1..],steps(&[UNDO_B,UNDO_A,UNDO_B,UNDO_A]));
        marked(&result,&[None,None,None,None,Some(B),Some(A),Some(B),Some(A)]);
    }

    #[test]
    fn a_callers_catch_suppresses_compensation_of_a_failed_callees_completed_effects() {
        let mut docs = declarations(false,false,true,"refused");
        let owner = "qa.parent";
        let start = "qa.parent.go";
        let call = "qa.parent.call";
        let end = "qa.parent.end";
        let cleanup = "qa.parent.cleanup";
        let mut parent = probe(&docs,"script",owner,json!({"name":"script","max_effects":16}),None);
        parent["finally"] = json!(cleanup);
        parent["flow"] = json!([edge(start,call),edge(call,end),
            {"from":call,"exit":"catch","codes":["refused"],"to":end},
            {"from":start,"exit":"finally","to":cleanup},
            {"from":call,"exit":"finally","to":cleanup},
            {"from":end,"exit":"finally","to":cleanup}]);
        let capsules = [parent,
            probe(&docs,"use",call,json!({"name":"use","component":SCRIPT,"revision":1}),Some(owner)),
            probe(&docs,"step",start,json!({"name":"trigger","on":"call"}),Some(owner)),
            probe(&docs,"step",end,json!({"name":"return"}),Some(owner)),
            probe(&docs,"step",cleanup,json!({"name":"return"}),Some(owner))];
        docs.extend(capsules.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let image = compiled(&docs);
        let result = Session::new(&image,"en-GB").run(owner,start,&inputs()).unwrap();
        assert_eq!(result.failure,None);
        assert_eq!(effects(&result),vec![A,B]);
        assert_eq!(result.steps,steps(&[start,call,GO,A,B,FINISH,CLEANUP,end,cleanup]));
        marked(&result,&[None,None]);
        undo_error(&result,&[]);
    }

    #[test]
    fn the_later_stage_note_no_longer_defers_compensation() {
        let source = include_str!("../src/lib.rs");
        let note = source.split("Left for later stages:").nth(1).unwrap().split("mod digest;").next().unwrap();
        assert!(!note.contains("compensation"),"ticket 1154 must drop compensation from the later-stage note");
    }

    // Developer regressions reuse the acceptance fixtures; the eighteen spec cases above are unchanged.
    mod integration {
        use super::*;

        fn caller(docs: &mut Vec<(String,Json)>, timeout: Option<u64>) {
            let owner = "qa.parent";
            let mut parent = probe(docs,"script",owner,json!({"name":"script","max_effects":16}),None);
            parent["finally"] = json!("qa.parent.cleanup");
            parent["flow"] = json!([edge("qa.parent.go","qa.parent.call"),edge("qa.parent.call","qa.parent.end"),
                {"from":"qa.parent.go","exit":"finally","to":"qa.parent.cleanup"},
                {"from":"qa.parent.call","exit":"finally","to":"qa.parent.cleanup"},
                {"from":"qa.parent.end","exit":"finally","to":"qa.parent.cleanup"}]);
            let mut op = json!({"name":"use","component":SCRIPT,"revision":1});
            if let Some(n) = timeout { op["timeout_ms"] = json!(n); }
            let end = if timeout.is_some() { json!({"name":"return"}) }
                else { json!({"name":"fail","code":"refused","reason_key":"capsule.menus.default.title"}) };
            let capsules = [parent,
                probe(docs,"step","qa.parent.go",json!({"name":"trigger","on":"call"}),Some(owner)),
                probe(docs,"use","qa.parent.call",op,Some(owner)),
                probe(docs,"step","qa.parent.end",end,Some(owner)),
                probe(docs,"step","qa.parent.cleanup",json!({"name":"return"}),Some(owner))];
            docs.extend(capsules.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        }

        // Exercise runtime budgets/ownership below what the compiler would allow, as existing image-admission
        // regressions do: keep the declaration and its compiled execution metadata in agreement.
        fn edited_image(docs: &[(String,Json)], id: &str, field: &str, value: Json) -> Image {
            let mut image: Json = serde_json::from_slice(&compiler_support::emit(docs).unwrap()).unwrap();
            image["capsules"][id]["declaration"]["logic"]["op"][field] = value.clone();
            image["capsules"][id]["execution"]["op"][field] = value;
            Image::load(&serde_json::to_vec(&image).unwrap()).unwrap()
        }

        #[test]
        fn a_completion_that_crosses_the_callers_deadline_still_needs_undo() {
            let mut docs = declarations(false,false,true,"success");
            caller(&mut docs,Some(10));
            let image = compiled(&docs);
            let input = recording(&[],&[(A,5),(B,20),(UNDO_B,21),(UNDO_A,22)]);
            let result = Session::new(&image,"en-GB").run("qa.parent","qa.parent.go",&input).unwrap();
            assert_eq!(error_code(&result),"timeout");
            assert_eq!(effects(&result),vec![A,B,UNDO_B,UNDO_A]);
            let at = result.steps.iter().position(|s| s == "qa.parent.cleanup").unwrap();
            assert_eq!(result.steps[at+1..],steps(&[UNDO_B,UNDO_A]));
            undo_error(&result,&[]);
        }

        #[test]
        fn compensations_share_the_forward_frames_effect_budget() {
            let image = edited_image(&declarations(false,false,true,"refused"),SCRIPT,"max_effects",json!(3));
            let result = Session::new(&image,"en-GB").run(SCRIPT,GO,&inputs()).unwrap();
            assert_eq!(error_code(&result),"refused");
            assert_eq!(effects(&result),vec![A,B,UNDO_B]);
            undo_error(&result,&[(UNDO_A,"refused")]);
            assert!(matches!(&result.compensation_failures()[0].1,Runtime::Error { reason,.. } if reason.contains("max_effects of 3")));
        }

        #[test]
        fn callee_compensations_also_spend_the_callers_effect_budget() {
            let mut docs = declarations(false,false,true,"success");
            caller(&mut docs,None);
            let image = edited_image(&docs,"qa.parent","max_effects",json!(3));
            let result = Session::new(&image,"en-GB").run("qa.parent","qa.parent.go",&inputs()).unwrap();
            assert_eq!(error_code(&result),"refused");
            assert_eq!(effects(&result),vec![A,B,UNDO_B]);
            undo_error(&result,&[(UNDO_A,"refused")]);
            assert!(matches!(&result.compensation_failures()[0].1,Runtime::Error { reason,.. } if reason.contains("qa.parent")));
        }

        #[test]
        fn exhausted_run_step_budget_is_reported_for_each_unattemptable_undo() {
            let input = inputs().stored("override",SCRIPT,"logic.step_budget",json!(5));
            let result = run(&declarations(false,false,true,"refused"),&input);
            assert_eq!(error_code(&result),"refused");
            assert_eq!(result.steps,steps(&[GO,A,B,FINISH,CLEANUP]));
            assert_eq!(effects(&result),vec![A,B]);
            undo_error(&result,&[(UNDO_B,"step_budget"),(UNDO_A,"step_budget")]);
        }

        #[test]
        fn compensation_keeps_its_own_approval_flag() {
            let mut docs = declarations(false,false,true,"refused");
            compiler_support::capsule_mut(&mut docs,UNDO_A)["logic"]["op"]["needs_approval"] = json!(true);
            let result = run(&docs,&inputs());
            assert_eq!(effects(&result),vec![A,B,UNDO_B,UNDO_A]);
            assert!(!result.effects[2].needs_approval);
            assert!(result.effects[3].needs_approval);
            assert_eq!(result.effects[3].compensation_of(),Some(A));
        }

        #[test]
        fn completed_finally_effects_join_the_reverse_completion_order() {
            let mut docs = declarations(false,false,true,"refused");
            compiler_support::capsule_mut(&mut docs,SCRIPT)["logic"]["op"]["max_effects"] = json!(16);
            let cleanup = compiler_support::capsule_mut(&mut docs,CLEANUP);
            cleanup["logic"]["op"] = json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false,"compensate":UNDO_B});
            cleanup["bindings"] = json!([binding("to"),binding("message")]);
            let input = recording(&[],&[(A,1),(B,2),(CLEANUP,3),(UNDO_B,4),(UNDO_B,5),(UNDO_A,6)])
                .json(CLEANUP,"to",json!("cleanup")).json(CLEANUP,"message",json!("finished"));
            let result = run(&docs,&input);
            assert_eq!(error_code(&result),"refused");
            assert_eq!(effects(&result),vec![A,B,CLEANUP,UNDO_B,UNDO_B,UNDO_A]);
            marked(&result,&[None,None,None,Some(CLEANUP),Some(B),Some(A)]);
            undo_error(&result,&[]);
        }

        #[test]
        fn unrecorded_requests_and_later_runs_do_not_inherit_old_undos() {
            let image = compiled(&declarations(false,false,true,"refused"));
            let mut session = Session::new(&image,"en-GB");
            for recorded in [false,true,false] {
                let input = if recorded { inputs() } else { recording(&[],&[]) };
                let result = session.run(SCRIPT,GO,&input).unwrap();
                assert_eq!(error_code(&result),"refused");
                assert_eq!(effects(&result),if recorded { vec![A,B,UNDO_B,UNDO_A] } else { vec![A,B] });
                undo_error(&result,&[]);
            }
        }

        #[test]
        fn compensation_does_not_recursively_compensate_its_own_requests() {
            let mut docs = declarations(false,false,true,"refused");
            compiler_support::capsule_mut(&mut docs,UNDO_A)["logic"]["op"]["compensate"] = json!(UNDO_B);
            let result = run(&docs,&inputs());
            assert_eq!(effects(&result),vec![A,B,UNDO_B,UNDO_A]);
            marked(&result,&[None,None,Some(B),Some(A)]);
            undo_error(&result,&[]);
        }

        #[test]
        fn a_non_effect_compensation_target_fails_closed_without_running_its_flow() {
            let image = edited_image(&declarations(false,false,true,"refused"),A,"compensate",json!(GO));
            let result = Session::new(&image,"en-GB").run(SCRIPT,GO,&inputs()).unwrap();
            assert_eq!(error_code(&result),"refused");
            assert_eq!(effects(&result),vec![A,B,UNDO_B]);
            undo_error(&result,&[(GO,"refused")]);
            assert_eq!(result.steps.iter().filter(|s| *s == GO).count(),1);
        }
    }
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

    fn recovery_world(code: &str) -> Vec<(String, Json)> {
        let mut docs = world(&[json!("x".repeat(128))]);
        let recovered = "qa.bytes.recovered";
        let handler = probe(&docs, "step", recovered, json!({"name":"branch"}), Some(SCRIPT));
        docs.push((recovered.into(), handler));
        let script = compiler_support::capsule_mut(&mut docs, SCRIPT);
        script["flow"] = json!([
            edge(GO, CALL), {"from":CALL,"exit":"then","to":END}, {"from":CALL,"exit":"else","to":END},
            {"from":CALL,"exit":"catch","codes":[code],"to":recovered},
            {"from":recovered,"exit":"then","to":END}, {"from":recovered,"exit":"else","to":END}]);
        script["wires"].as_array_mut().unwrap().push(wire("qa.bytes.compare0", "out", recovered, "when"));
        docs
    }

    fn recovery_rereads_rejected_producer(setting: &str, code: &str) {
        let image = compiled(&recovery_world(code));
        let success = run(&image, &limit(setting, 512));
        assert_eq!(success.failure, None);
        assert_eq!(success.steps, steps(&[GO, CALL, END]));

        // Recovery reads the comparison whose constant was rejected on the first read.
        // Cached error outputs must not turn that second read into a successful else branch.
        let rejected = run(&image, &limit(setting, 64));
        assert_eq!(error_code(&rejected), code);
        assert_eq!(rejected.steps, steps(&[GO, CALL, "qa.bytes.recovered"]));
    }

    #[test]
    fn recovery_retries_a_value_size_rejected_producer() {
        recovery_rereads_rejected_producer("logic.value_bytes", "value_size");
    }

    #[test]
    fn recovery_retries_a_memory_budget_rejected_producer() {
        recovery_rereads_rejected_producer("logic.memory_bytes", "memory_budget");
    }

    #[test]
    fn recovery_preserves_a_rejected_stateful_producers_single_advance() {
        let mut docs = recovery_world("memory_budget");
        let producer = "qa.bytes.value0";
        let mut window = probe(&docs, "rule", producer,
            json!({"name":"count_in_window","window_ms":1000}), Some(SCRIPT));
        window["bindings"] = json!([binding("in")]);
        *compiler_support::capsule_mut(&mut docs, producer) = window;
        let ty = json!({"kind":"decimal","unit":"count"});
        compiler_support::capsule_mut(&mut docs, "qa.bytes.compare0")["ports"] = json!([
            port("a","in",ty.clone()), port("b","in",ty), port("out","out",json!({"kind":"bool"}))]);
        let image = compiled(&docs);
        let mut session = Session::new(&image, "en-GB");
        // The signal fits, but retaining the count beside it exceeds the memory budget.
        let inputs = limit("logic.memory_bytes", encoded(&json!({"signal":true})))
            .value(producer, "in", Runtime::Known(Value::Signal));
        let rejected = session.run(SCRIPT, GO, &inputs).unwrap();
        assert_eq!(error_code(&rejected), "memory_budget");
        assert_eq!(rejected.steps, steps(&[GO, CALL, "qa.bytes.recovered"]));
        // No new signal: rereading during recovery must not have added a second window entry.
        let later = session.run(SCRIPT, GO, &Inputs::new().at(AT + 1)).unwrap();
        assert_eq!(later.failure, None);
        assert_eq!(later.value(producer, "out"), Some(&count("1")));
    }

    #[test]
    fn recovery_preserves_a_failed_program_callees_single_emit() {
        let mut docs = recovery_world("value_size");
        docs.push(("examples/valid/state-and-time.json".into(), compiler_support::read("examples/valid/state-and-time.json")));
        let component = "qa.program";
        let emit = "qa.program.a_emit";
        let large = "qa.program.z_value";
        let ty = json!({"kind":"text","max_bytes":4096,"format":"plain"});
        let mut program = probe(&docs, "program", component, json!({"name":"program","max_effects":1}), None);
        program["ports"] = json!([port("out","out",ty.clone())]);
        program["wires"] = json!([wire(large,"out",component,"out")]);
        let mut raise = probe(&docs, "rule", emit,
            json!({"name":"emit","event":"lifetimes.finished","needs_approval":false}), Some(component));
        raise["bindings"] = json!([binding("when"),binding("value")]);
        let value = probe(&docs, "rule", large,
            json!({"name":"const","value_type":ty,"value":"x".repeat(128)}), Some(component));
        let call = probe(&docs, "use", "qa.bytes.value0",
            json!({"name":"use","component":component,"revision":1}), Some(SCRIPT));
        *compiler_support::capsule_mut(&mut docs, "qa.bytes.value0") = call;
        docs.extend([program,raise,value].into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let image = compiled(&docs);
        let inputs = limit("logic.value_bytes",64).json(emit,"when",json!(true)).json(emit,"value",json!(true));
        let rejected = run(&image, &inputs);
        assert_eq!(error_code(&rejected), "value_size");
        assert_eq!(rejected.steps, steps(&[GO, CALL, "qa.bytes.recovered"]));
        assert_eq!(rejected.emits.iter().map(|e| e.capsule.as_str()).collect::<Vec<_>>(), vec![emit]);
    }

    #[test]
    fn recovery_replays_an_explicit_fail_rules_failure() {
        let mut docs = recovery_world("refused");
        let producer = "qa.bytes.value0";
        let failure = probe(&docs, "rule", producer,
            json!({"name":"fail","code":"refused","reason_key":"capsule.menus.default.title"}), Some(SCRIPT));
        *compiler_support::capsule_mut(&mut docs, producer) = failure;
        let ty = json!({"kind":"text","max_bytes":64,"format":"token"});
        compiler_support::capsule_mut(&mut docs, "qa.bytes.compare0")["ports"] = json!([
            port("a","in",ty.clone()), port("b","in",ty), port("out","out",json!({"kind":"bool"}))]);
        for wire in compiler_support::capsule_mut(&mut docs, SCRIPT)["wires"].as_array_mut().unwrap() {
            if wire["from"]["capsule"] == producer { wire["from"]["port"] = json!("error_code"); }
        }
        let rejected = run(&compiled(&docs), &Inputs::new().at(AT));
        assert_eq!(error_code(&rejected), "refused");
        assert_eq!(rejected.steps, steps(&[GO, CALL, "qa.bytes.recovered"]));
        assert_eq!(rejected.value(producer, "error_code"), Some(&text("refused")));
    }

    #[test]
    fn recovery_invalidates_a_cached_failure_after_a_set() {
        let mut docs = recovery_world("value_size");
        let producer = "qa.bytes.value0";
        let source = "qa.bytes.source";
        let recovered = "qa.bytes.recovered";
        let again = "qa.bytes.again";
        let ty = json!({"kind":"text","max_bytes":4096,"format":"plain"});
        let variable = probe(&docs, "variable", source,
            // Local, so the run reads its own set (a shared one reads the run's start snapshot, REQ-0037); a local
            // variable lives in its script and is wired there.
            json!({"name":"variable","value_type":ty,"value":"x".repeat(128),"audience":"local","lifetime":"run"}), Some(SCRIPT));
        let mut input = probe(&docs, "rule", producer, json!({"name":"fallback"}), Some(SCRIPT));
        input["ports"] = json!([port("value","in",ty.clone()),port("otherwise","in",ty.clone()),port("out","out",ty)]);
        input["bindings"] = json!([]);
        *compiler_support::capsule_mut(&mut docs, producer) = input;
        let mut set = probe(&docs, "step", recovered, json!({"name":"set","variable":source}), Some(SCRIPT));
        set["bindings"] = json!([binding("value")]);
        *compiler_support::capsule_mut(&mut docs, recovered) = set;
        let branch = probe(&docs, "step", again, json!({"name":"branch"}), Some(SCRIPT));
        docs.extend([variable,branch].into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let script = compiler_support::capsule_mut(&mut docs, SCRIPT);
        script["flow"] = json!([edge(GO,CALL), {"from":CALL,"exit":"then","to":END}, {"from":CALL,"exit":"else","to":END},
            {"from":CALL,"exit":"catch","codes":["value_size"],"to":recovered}, edge(recovered,again),
            {"from":again,"exit":"then","to":END}, {"from":again,"exit":"else","to":END}]);
        script["wires"].as_array_mut().unwrap().pop();
        script["wires"].as_array_mut().unwrap().push(wire("qa.bytes.compare0","out",again,"when"));
        script["wires"].as_array_mut().unwrap().extend([wire(source,"value",producer,"value"), wire(source,"value",producer,"otherwise")]);
        let image = compiled(&docs);
        let mut session = Session::new(&image, "en-GB");
        let result = session.run(SCRIPT, GO, &limit("logic.value_bytes",64).json(recovered,"value",json!("ok"))).unwrap();
        assert_eq!(result.failure, None);
        assert_eq!(result.steps, steps(&[GO,CALL,recovered,again,END]));
        assert_eq!(result.value(producer,"out"), Some(&text("ok")));
        assert_eq!(session.shared(source), None);
    }

    #[test]
    fn a_shared_read_after_the_runs_own_set_takes_the_start_values_charge() {
        // The read gives the start value (REQ-0037), so it pays that value's bytes, never the pending write's.
        let producer = "qa.bytes.value0";
        let source = "qa.bytes.source";
        let set = "qa.bytes.set";
        let ty = json!({"kind":"text","max_bytes":4096,"format":"plain"});
        for wired in [false, true] {
            for set_first in [false, true] {
                let mut docs = world(&[json!("x".repeat(128))]);
                let variable = probe(&docs, "variable", source,
                    json!({"name":"variable","value_type":ty,"value":"x".repeat(128),"audience":"shared","lifetime":"session"}),
                    // A wire reaches only a capsule inside its script, so a wired variable lives there.
                    wired.then_some(SCRIPT));
                let mut input = probe(&docs, "rule", producer, json!({"name":"fallback"}), Some(SCRIPT));
                input["ports"] = json!([port("value","in",ty.clone()),port("otherwise","in",ty.clone()),port("out","out",ty.clone())]);
                input["bindings"] = if wired { json!([]) } else {
                    json!([{"port":"value","source":{"kind":"variable","ref":source}},
                        {"port":"otherwise","source":{"kind":"variable","ref":source}}])
                };
                *compiler_support::capsule_mut(&mut docs, producer) = input;
                let mut step = probe(&docs, "step", set, json!({"name":"set","variable":source}), Some(SCRIPT));
                step["bindings"] = json!([binding("value")]);
                docs.push((source.into(), variable));
                let mut flow = vec![edge(GO, CALL), json!({"from":CALL,"exit":"then","to":END}), json!({"from":CALL,"exit":"else","to":END})];
                if set_first {
                    docs.push((set.into(), step));
                    flow.splice(0..1, [edge(GO, set), edge(set, CALL)]);
                }
                let script = compiler_support::capsule_mut(&mut docs, SCRIPT);
                script["flow"] = json!(flow);
                if wired {
                    script["wires"].as_array_mut().unwrap().extend([wire(source,"value",producer,"value"), wire(source,"value",producer,"otherwise")]);
                }
                let image = compiled(&docs);
                // Two reads of the 130-byte start value come to 260 bytes, over the 200 allowed, with or without the set.
                let result = run(&image, &limit("logic.memory_bytes", 200).json(set, "value", json!("ok")));
                assert_eq!(error_code(&result), "memory_budget", "wired {wired}, set first {set_first}");
            }
        }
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
            // Ticket 1154 compensates only effects with recorded successful completions.
            let result = run(&image, &notice_inputs(setting).effect_completed(before, AT, json!({})));
            // Main returns success and leaves only the forward effect.
            assert_eq!(error_code(&result), code);
            assert_eq!(result.effects.iter().map(|e| e.step.as_str()).collect::<Vec<_>>(), vec![before, cleanup, undo]);
            assert!(!result.steps.iter().any(|step| step == END));
        }
    }
}

// trace: IMP-0011 REQ-0037 TST-0022
mod byte_budget_integration {
    use super::*;

    fn programs() -> Image {
        let mut docs = compiler_support::base();
        let text = json!({"kind":"text","max_bytes":64,"format":"plain"});
        let mut root = probe(&docs,"program","qa.program",json!({"name":"program","max_effects":0}),None);
        root["ports"] = json!([port("out","out",text.clone())]);
        root["wires"] = json!([wire("qa.program.call","out","qa.program","out")]);
        let mut child = probe(&docs,"program","qa.byte_child",json!({"name":"program","max_effects":0}),None);
        child["ports"] = root["ports"].clone();
        child["wires"] = json!([wire("qa.byte_child.last","out","qa.byte_child","out")]);
        let mut caps = vec![root,child,probe(&docs,"use","qa.program.call",
            json!({"name":"use","component":"qa.byte_child","revision":1}),Some("qa.program"))];
        for id in ["qa.byte_child.first","qa.byte_child.last"] {
            let mut value = probe(&docs,"rule",id,json!({"name":"const","value_type":text,"value":"abcdef"}),None);
            value["home"] = json!({"capsule":"qa.byte_child","host":"nodes"});
            caps.push(value);
        }
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        compiled(&docs)
    }

    #[test]
    fn a_programs_callee_cannot_reset_memory_or_mask_its_budget_error_with_error_ports() {
        let image = programs();
        let input = Inputs::new().stored("override","qa.program","logic.value_bytes",json!(8));
        let exact = input.clone().stored("override","qa.program","logic.memory_bytes",json!(24));
        let run = Session::new(&image,"en-GB").evaluate("qa.program",&exact).unwrap();
        assert_eq!(run.failure,None);
        assert_eq!(run.outputs["out"],text("abcdef"));
        let short = input.stored("override","qa.program","logic.memory_bytes",json!(15));
        let run = Session::new(&image,"en-GB").evaluate("qa.program",&short).unwrap();
        assert!(matches!(run.failure,Some(Runtime::Error { ref code,.. }) if code == "memory_budget"),"{:?}",run.failure);
    }

    #[test]
    fn standalone_program_budgets_start_fresh_and_allow_the_exact_live_size() {
        let image = programs();
        let mut session = Session::new(&image,"en-GB");
        let exact = Inputs::new().stored("override","qa.byte_child","logic.memory_bytes",json!(16));
        for _ in 0..2 { assert_eq!(session.evaluate("qa.byte_child",&exact).unwrap().failure,None); }
        let short = exact.stored("override","qa.byte_child","logic.memory_bytes",json!(15));
        let run = session.evaluate("qa.byte_child",&short).unwrap();
        assert!(matches!(run.failure,Some(Runtime::Error { ref code,.. }) if code == "memory_budget"));
        let short = Inputs::new().stored("override","qa.byte_child","logic.value_bytes",json!(7));
        let run = session.evaluate("qa.byte_child",&short).unwrap();
        assert!(matches!(run.failure,Some(Runtime::Error { ref code,.. }) if code == "value_size"));
    }

    #[test]
    fn an_oversized_trigger_payload_is_rejected_without_retaining_it() {
        let inputs = alert(&["ann","bob"]).stored("override",ON_ALERT,"logic.value_bytes",json!(8));
        let result = Session::new(image(),"en-GB").run(ON_ALERT,START,&inputs).unwrap();
        assert_eq!(error_code(&result),"value_size");
        assert!(result.value(START,"who").is_none(),"rejected payload must not be retained");
        assert!(result.effects.is_empty());
    }

    #[test]
    fn a_return_from_a_host_binding_is_a_retained_value() {
        let mut docs = compiler_support::base();
        let mut root = probe(&docs,"script","qa.return_bytes",json!({"name":"script","max_effects":0}),None);
        root["ports"] = json!([port("out","out",json!({"kind":"text","max_bytes":64,"format":"plain"}))]);
        root["flow"] = json!([edge("qa.return_bytes.go","qa.return_bytes.end")]);
        let mut end = probe(&docs,"step","qa.return_bytes.end",json!({"name":"return"}),Some("qa.return_bytes"));
        end["bindings"] = json!([binding("out")]);
        let caps = vec![root,end,probe(&docs,"step","qa.return_bytes.go",json!({"name":"trigger","on":"call"}),Some("qa.return_bytes"))];
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let image = compiled(&docs);
        let inputs = Inputs::new().json("qa.return_bytes.end","out",json!("abcdef"));
        for (limit,succeeds) in [(8,true),(7,false)] {
            let inputs = inputs.clone().stored("override","qa.return_bytes","logic.memory_bytes",json!(limit));
            let result = Session::new(&image,"en-GB").run("qa.return_bytes","qa.return_bytes.go",&inputs).unwrap();
            if succeeds { assert_eq!(result.failure,None); assert_eq!(result.outputs["out"],text("abcdef")); }
            else { assert_eq!(error_code(&result),"memory_budget"); assert!(result.outputs.is_empty()); }
        }
    }

    #[test]
    fn effect_parameters_are_checked_before_publication_and_count_toward_memory() {
        let mut docs = compiler_support::base();
        let mut root = probe(&docs,"script","qa.bytes_effect",json!({"name":"script","max_effects":1}),None);
        root["flow"] = json!([edge("qa.bytes_effect.go","qa.bytes_effect.tell"),edge("qa.bytes_effect.tell","qa.bytes_effect.end")]);
        let mut tell = probe(&docs,"step","qa.bytes_effect.tell",json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false}),Some("qa.bytes_effect"));
        tell["bindings"] = json!([binding("to"),binding("message")]);
        let caps = vec![root,tell,
            probe(&docs,"step","qa.bytes_effect.go",json!({"name":"trigger","on":"call"}),Some("qa.bytes_effect")),
            probe(&docs,"step","qa.bytes_effect.end",json!({"name":"return"}),Some("qa.bytes_effect"))];
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let image = compiled(&docs);
        let input = Inputs::new().at(AT).json("qa.bytes_effect.tell","to",json!("ann"))
            .json("qa.bytes_effect.tell","message",json!("notice"));
        let exact = input.clone().stored("override","qa.bytes_effect","logic.memory_bytes",json!(13));
        assert_eq!(Session::new(&image,"en-GB").run("qa.bytes_effect","qa.bytes_effect.go",&exact).unwrap().effects.len(),1);
        for (setting,limit,code) in [("logic.memory_bytes",12,"memory_budget"),("logic.value_bytes",7,"value_size")] {
            let inputs = input.clone().stored("override","qa.bytes_effect",setting,json!(limit));
            let run = Session::new(&image,"en-GB").run("qa.bytes_effect","qa.bytes_effect.go",&inputs).unwrap();
            assert_eq!(error_code(&run),code);
            assert!(run.effects.is_empty());
        }
    }
}

// trace: IMP-0011 REQ-0037 TST-0022
mod byte_budget_review {
    use super::*;
    const PARENT: &str = "qa.byte_parent";
    const CHILD: &str = "qa.byte_child";
    const CALL: &str = "qa.byte_parent.call";

    fn argument_documents(wired: bool) -> Vec<(String,Json)> {
        let mut docs = compiler_support::base();
        let text = json!({"kind":"text","max_bytes":64,"format":"plain"});
        let mut parent = probe(&docs,"script",PARENT,json!({"name":"script","max_effects":0}),None);
        parent["flow"] = json!([edge("qa.byte_parent.go",CALL),edge(CALL,"qa.byte_parent.end")]);
        let mut child = probe(&docs,"script",CHILD,json!({"name":"script","max_effects":0}),None);
        child["ports"] = json!([port("item","in",text.clone())]);
        child["flow"] = json!([edge("qa.byte_child.go","qa.byte_child.end")]);
        let mut call = probe(&docs,"use",CALL,json!({"name":"use","component":CHILD,"revision":1}),Some(PARENT));
        if wired { parent["wires"] = json!([wire("qa.byte_parent.value","out",CALL,"item")]); }
        else { call["bindings"] = json!([binding("item")]); }
        let mut caps = vec![parent,child,call,
            probe(&docs,"step","qa.byte_parent.go",json!({"name":"trigger","on":"call"}),Some(PARENT)),
            probe(&docs,"step","qa.byte_parent.end",json!({"name":"return"}),Some(PARENT)),
            probe(&docs,"step","qa.byte_child.go",json!({"name":"trigger","on":"call"}),Some(CHILD)),
            probe(&docs,"step","qa.byte_child.end",json!({"name":"return"}),Some(CHILD))];
        if wired { caps.push(probe(&docs,"rule","qa.byte_parent.value",json!({"name":"const","value_type":text,"value":"abcdef"}),Some(PARENT))); }
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        docs
    }

    fn arguments(wired: bool) -> Image { compiled(&argument_documents(wired)) }

    #[test]
    fn retained_host_argument_spends_the_same_memory_in_a_callee_as_in_a_root() {
        let image = arguments(false);
        for (limit,succeeds) in [(8,true),(7,false)] {
            let direct = Inputs::new().at(AT).json(CHILD,"item",json!("abcdef"))
                .stored("override",CHILD,"logic.memory_bytes",json!(limit));
            let direct = Session::new(&image,"en-GB").run(CHILD,"qa.byte_child.go",&direct).unwrap();
            let nested = Inputs::new().at(AT).json(CALL,"item",json!("abcdef"))
                .stored("override",PARENT,"logic.memory_bytes",json!(limit));
            let nested = Session::new(&image,"en-GB").run(PARENT,"qa.byte_parent.go",&nested).unwrap();
            if succeeds { assert_eq!(direct.failure,None); assert_eq!(nested.failure,None); }
            else { assert_eq!(error_code(&direct),"memory_budget"); assert_eq!(error_code(&nested),"memory_budget"); }
        }
    }

    #[test]
    fn a_wired_callee_argument_aliases_its_existing_producer_charge() {
        let image = arguments(true);
        let inputs = Inputs::new().at(AT).stored("override",PARENT,"logic.memory_bytes",json!(8));
        let run = Session::new(&image,"en-GB").run(PARENT,"qa.byte_parent.go",&inputs).unwrap();
        assert_eq!(run.failure,None);
        assert!(run.steps.iter().any(|s| s == "qa.byte_child.end"));
    }

    #[test]
    fn forwarding_an_interface_to_another_callee_keeps_one_charge() {
        let mut docs = argument_documents(false);
        compiler_support::capsule_mut(&mut docs,CHILD)["flow"] = json!([
            edge("qa.byte_child.go","qa.byte_child.forward"),edge("qa.byte_child.forward","qa.byte_child.end")]);
        let mut forward = probe(&docs,"use","qa.byte_child.forward",json!({"name":"use","component":"qa.byte_leaf","revision":1}),Some(CHILD));
        forward["bindings"] = json!([{"port":"item","source":{"kind":"context","ref":"item"}}]);
        let mut leaf = probe(&docs,"script","qa.byte_leaf",json!({"name":"script","max_effects":0}),None);
        leaf["ports"] = json!([port("item","in",json!({"kind":"text","max_bytes":64,"format":"plain"}))]);
        leaf["flow"] = json!([edge("qa.byte_leaf.go","qa.byte_leaf.end")]);
        let caps = vec![forward,leaf,
            probe(&docs,"step","qa.byte_leaf.go",json!({"name":"trigger","on":"call"}),Some("qa.byte_leaf")),
            probe(&docs,"step","qa.byte_leaf.end",json!({"name":"return"}),Some("qa.byte_leaf"))];
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let image = compiled(&docs);
        let inputs = Inputs::new().at(AT).json(CALL,"item",json!("abcdef"))
            .stored("override",PARENT,"logic.memory_bytes",json!(8));
        let run = Session::new(&image,"en-GB").run(PARENT,"qa.byte_parent.go",&inputs).unwrap();
        assert_eq!(run.failure,None);
        assert!(run.steps.iter().any(|s| s == "qa.byte_leaf.end"));
    }

    #[test]
    fn a_caught_interface_budget_error_does_not_make_returned_input_data_free() {
        let mut docs = argument_documents(false);
        let child = compiler_support::capsule_mut(&mut docs,CHILD);
        child["ports"].as_array_mut().unwrap().push(port("out","out",json!({"kind":"text","max_bytes":64,"format":"plain"})));
        child["flow"].as_array_mut().unwrap().push(json!({"from":"qa.byte_child.go","exit":"catch","codes":["memory_budget"],"to":"qa.byte_child.end"}));
        child["wires"] = json!([wire(CHILD,"item","qa.byte_child.end","out")]);
        let image = compiled(&docs);
        for (limit,succeeds) in [(8,true),(7,false)] {
            let inputs = Inputs::new().at(AT).json(CHILD,"item",json!("abcdef"))
                .stored("override",CHILD,"logic.memory_bytes",json!(limit));
            let run = Session::new(&image,"en-GB").run(CHILD,"qa.byte_child.go",&inputs).unwrap();
            if succeeds { assert_eq!(run.failure,None); assert_eq!(run.outputs["out"],text("abcdef")); }
            else { assert_eq!(error_code(&run),"memory_budget"); assert!(run.outputs.is_empty()); }
        }
    }

    #[test]
    fn context_bound_returns_retry_admission_after_a_caught_interface_error() {
        let mut docs = argument_documents(false);
        let child = compiler_support::capsule_mut(&mut docs,CHILD);
        child["ports"].as_array_mut().unwrap().push(port("out","out",json!({"kind":"text","max_bytes":64,"format":"plain"})));
        child["flow"].as_array_mut().unwrap().push(json!({"from":"qa.byte_child.go","exit":"catch","codes":["memory_budget","value_size"],"to":"qa.byte_child.end"}));
        compiler_support::capsule_mut(&mut docs,"qa.byte_child.end")["bindings"] = json!([{"port":"out","source":{"kind":"context","ref":"item"}}]);
        let image = compiled(&docs);
        for (setting,code) in [("logic.memory_bytes","memory_budget"),("logic.value_bytes","value_size")] {
            for (limit,succeeds) in [(8,true),(7,false)] {
                let inputs = Inputs::new().at(AT).json(CHILD,"item",json!("abcdef"))
                    .stored("override",CHILD,setting,json!(limit));
                let run = Session::new(&image,"en-GB").run(CHILD,"qa.byte_child.go",&inputs).unwrap();
                if succeeds { assert_eq!(run.failure,None); assert_eq!(run.outputs["out"],text("abcdef")); }
                else { assert_eq!(error_code(&run),code); assert!(run.outputs.is_empty()); }
            }
        }
    }

    fn read_documents(kind: &str, again: bool) -> Vec<(String,Json)> {
        let mut docs = compiler_support::base();
        let owner = "qa.byte_reads";
        let mut root = probe(&docs,"script",owner,json!({"name":"script","max_effects":0}),None);
        let mut edges = vec![edge("qa.byte_reads.go","qa.byte_reads.read"),
            json!({"from":"qa.byte_reads.read","exit":"then","to":"qa.byte_reads.end"}),
            json!({"from":"qa.byte_reads.read","exit":"else","to":"qa.byte_reads.end"})];
        if again {
            edges.extend([json!({"from":"qa.byte_reads.read","exit":"catch","codes":["memory_budget","value_size"],"to":"qa.byte_reads.again"}),
                json!({"from":"qa.byte_reads.again","exit":"then","to":"qa.byte_reads.end"}),
                json!({"from":"qa.byte_reads.again","exit":"else","to":"qa.byte_reads.end"})]);
        }
        root["flow"] = json!(edges);
        let mut caps = vec![root,
            probe(&docs,"step","qa.byte_reads.go",json!({"name":"trigger","on":"call"}),Some(owner)),
            probe(&docs,"step","qa.byte_reads.end",json!({"name":"return"}),Some(owner))];
        for id in ["qa.byte_reads.read","qa.byte_reads.again"].into_iter().take(if again { 2 } else { 1 }) {
            let mut step = probe(&docs,"step",id,json!({"name":"branch"}),Some(owner));
            step["bindings"] = json!([match kind {
                "setting" => json!({"port":"when","source":{"kind":"setting","ref":"behaviour.foldable"}}),
                "variable" => json!({"port":"when","source":{"kind":"variable","ref":"qa.byte_flag"}}),
                _ => binding("when"),
            }]);
            caps.push(step);
        }
        if kind == "variable" {
            caps.push(probe(&docs,"variable","qa.byte_flag",json!({"name":"variable","value_type":{"kind":"bool"},"value":true,"audience":"shared","lifetime":"session"}),None));
        }
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        docs
    }

    #[test]
    fn a_pre_step_guard_never_publishes_an_unread_trigger_payload() {
        let input = alert(&["ann","bob"]).at(AT).clock([AT+2])
            .stored("override",ON_ALERT,"logic.time_budget_ms",json!(1))
            .stored("override",ON_ALERT,"logic.value_bytes",json!(8));
        let result = Session::new(image(),"en-GB").run(ON_ALERT,START,&input).unwrap();
        assert_eq!(error_code(&result),"time_budget");
        assert!(result.value(START,"who").is_none());
    }

    #[test]
    fn direct_host_inputs_are_admitted_before_a_branch_uses_them() {
        let image = compiled(&read_documents("host",false));
        for prebuilt in [false,true] {
            for (limit,succeeds) in [(4,true),(3,false)] {
                let input = Inputs::new().at(AT).stored("override","qa.byte_reads","logic.memory_bytes",json!(limit));
                let input = if prebuilt { input.value("qa.byte_reads.read","when",Runtime::Known(Value::Bool(true))) }
                    else { input.json("qa.byte_reads.read","when",json!(true)) };
                let result = Session::new(&image,"en-GB").run("qa.byte_reads","qa.byte_reads.go",&input).unwrap();
                if succeeds { assert_eq!(result.failure,None); }
                else { assert_eq!(error_code(&result),"memory_budget"); }
            }
        }
    }

    #[test]
    fn stored_settings_and_defaults_are_admitted_when_read() {
        for kind in ["setting","variable"] {
            let image = compiled(&read_documents(kind,false));
            for stored in [false,true] {
                let value = !stored; // true uses four bytes; a stored false uses five.
                let bytes = if value { 4 } else { 5 };
                for (limit,succeeds) in [(bytes,true),(bytes-1,false)] {
                    let mut input = Inputs::new().at(AT).stored("override","qa.byte_reads","logic.memory_bytes",json!(limit));
                    if stored {
                        input = if kind == "setting" { input.stored("override","qa.byte_reads.read","behaviour.foldable",json!(value)) }
                            else { input.json("qa.byte_flag","value",json!(value)) };
                    }
                    let result = Session::new(&image,"en-GB").run("qa.byte_reads","qa.byte_reads.go",&input).unwrap();
                    if succeeds { assert_eq!(result.failure,None,"{kind} {stored}"); }
                    else { assert_eq!(error_code(&result),"memory_budget","{kind} {stored}"); }
                }
            }
        }
    }

    #[test]
    fn a_recovery_read_retries_host_setting_and_variable_admission() {
        for kind in ["host","setting","variable"] {
            let image = compiled(&read_documents(kind,true));
            for (setting,code) in [("logic.memory_bytes","memory_budget"),("logic.value_bytes","value_size")] {
                let input = Inputs::new().at(AT).json("qa.byte_reads.read","when",json!(true))
                    .json("qa.byte_reads.again","when",json!(true)).stored("override","qa.byte_reads",setting,json!(3));
                let result = Session::new(&image,"en-GB").run("qa.byte_reads","qa.byte_reads.go",&input).unwrap();
                assert_eq!(error_code(&result),code,"{kind}");
                assert_eq!(result.steps.last().unwrap(),"qa.byte_reads.again");
            }
        }
    }

    #[test]
    fn program_bindings_use_the_same_admission_boundary() {
        let mut docs = compiler_support::base();
        let mut program = probe(&docs,"program","qa.program",json!({"name":"program","max_effects":0}),None);
        program["ports"] = json!([port("out","out",json!({"kind":"bool"}))]);
        program["wires"] = json!([wire("qa.byte_not","out","qa.program","out")]);
        let mut node = probe(&docs,"rule","qa.byte_not",json!({"name":"not"}),Some("qa.program"));
        node["bindings"] = json!([binding("in")]);
        docs.extend([program,node].into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let image = compiled(&docs);
        for (limit,succeeds) in [(9,true),(8,false)] {
            let input = Inputs::new().json("qa.byte_not","in",json!(true))
                .stored("override","qa.program","logic.memory_bytes",json!(limit));
            let result = Session::new(&image,"en-GB").evaluate("qa.program",&input).unwrap();
            if succeeds { assert_eq!(result.failure,None); assert_eq!(result.outputs["out"],Runtime::Known(Value::Bool(false))); }
            else { assert!(matches!(result.failure,Some(Runtime::Error { code,.. }) if code == "memory_budget")); }
        }
    }

    #[test]
    fn callee_returns_keep_the_admitted_argument_owner() {
        let mut docs = argument_documents(false);
        let out = port("out","out",json!({"kind":"text","max_bytes":64,"format":"plain"}));
        compiler_support::capsule_mut(&mut docs,PARENT)["ports"] = json!([out.clone()]);
        compiler_support::capsule_mut(&mut docs,CHILD)["ports"].as_array_mut().unwrap().push(out);
        compiler_support::capsule_mut(&mut docs,CHILD)["wires"] = json!([wire(CHILD,"item","qa.byte_child.end","out")]);
        compiler_support::capsule_mut(&mut docs,PARENT)["wires"] = json!([wire(CALL,"out","qa.byte_parent.end","out")]);
        let image = compiled(&docs);
        let input = Inputs::new().at(AT).json(CALL,"item",json!("abcdef"))
            .stored("override",PARENT,"logic.memory_bytes",json!(8));
        let result = Session::new(&image,"en-GB").run(PARENT,"qa.byte_parent.go",&input).unwrap();
        assert_eq!(result.failure,None);
        assert_eq!(result.outputs["out"],text("abcdef"));
    }

    #[test]
    fn queued_requests_admit_their_own_inputs_and_ignore_unread_host_records() {
        let image = arguments(false);
        let input = |limit| Inputs::new().at(AT).json(CHILD,"item",json!("abcdef"))
            .json("qa.unread","value",json!("x".repeat(4096)))
            .stored("override",CHILD,"logic.memory_bytes",json!(limit))
            .stored("override",CHILD,"logic.queue_length",json!(2));
        let replay = || Session::new(&image,"en-GB").run_with_arrivals(CHILD,"qa.byte_child.go",&input(8),1,
            &[("qa.byte_child.go",input(7)),("qa.byte_child.go",input(8))]).unwrap();
        let (runs,errors) = replay();
        assert!(errors.is_empty());
        assert_eq!(runs.iter().map(|(id,_)| *id).collect::<Vec<_>>(),vec![0,1,2]);
        assert_eq!(runs[0].1.failure,None);
        assert_eq!(error_code(&runs[1].1),"memory_budget");
        assert_eq!(runs[2].1.failure,None);
        assert_eq!((runs,errors),replay());
    }

    #[test]
    fn recorded_wait_payloads_pass_both_byte_limits_before_retention() {
        let mut docs = compiler_support::base();
        let owner = "qa.byte_wait";
        let mut root = probe(&docs,"script",owner,json!({"name":"script","max_effects":0}),None);
        root["ports"] = json!([port("out","out",json!({"kind":"ref","to":"capsule"}))]);
        root["flow"] = json!([edge("qa.byte_wait.go","qa.byte_wait.wait"),edge("qa.byte_wait.wait","qa.byte_wait.end")]);
        root["wires"] = json!([wire("qa.byte_wait.wait","capsule","qa.byte_wait.end","out")]);
        let caps = [root,
            probe(&docs,"step","qa.byte_wait.go",json!({"name":"trigger","on":"call"}),Some(owner)),
            probe(&docs,"step","qa.byte_wait.wait",json!({"name":"wait","event":"gesture.press"}),Some(owner)),
            probe(&docs,"step","qa.byte_wait.end",json!({"name":"return"}),Some(owner))];
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let image = compiled(&docs);
        let bytes = serde_json::to_vec(&json!(owner)).unwrap().len();
        for (setting,code) in [("logic.memory_bytes","memory_budget"),("logic.value_bytes","value_size")] {
            for (limit,succeeds) in [(bytes,true),(bytes-1,false)] {
                let input = Inputs::new().at(AT).recorded_event("gesture.press",AT+1,json!({"capsule":owner}))
                    .stored("override",owner,setting,json!(limit));
                let result = Session::new(&image,"en-GB").run(owner,"qa.byte_wait.go",&input).unwrap();
                if succeeds { assert_eq!(result.failure,None); assert_eq!(result.outputs["out"],Runtime::Known(Value::Ref(owner.into()))); }
                else { assert_eq!(error_code(&result),code); assert!(result.value("qa.byte_wait.wait","capsule").is_none()); }
            }
        }
    }

    #[test]
    fn emitted_requests_admit_payloads_and_inherited_bindings_in_the_new_run() {
        let mut docs = compiler_support::world(&["state-and-time"]);
        let owner = "qa.byte_signals";
        let child = "qa.byte_emitter";
        let mut root = probe(&docs,"script",owner,json!({"name":"script","max_effects":1}),None);
        root["flow"] = json!([edge("qa.byte_signals.go","qa.byte_signals.choose"),
            {"from":"qa.byte_signals.choose","exit":"then","to":"qa.byte_signals.call"},
            {"from":"qa.byte_signals.choose","exit":"else","to":"qa.byte_signals.read"},
            edge("qa.byte_signals.call","qa.byte_signals.end"),
            {"from":"qa.byte_signals.read","exit":"then","to":"qa.byte_signals.end"},
            {"from":"qa.byte_signals.read","exit":"else","to":"qa.byte_signals.end"}]);
        root["wires"] = json!([wire("qa.byte_signals.go","value","qa.byte_signals.choose","when"),
            wire("qa.byte_signals.go","value","qa.byte_signals.call","fire")]);
        let mut callee = probe(&docs,"script",child,json!({"name":"script","max_effects":1}),None);
        callee["ports"] = json!([port("fire","in",json!({"kind":"bool"}))]);
        callee["flow"] = json!([edge("qa.byte_emitter.go","qa.byte_emitter.end")]);
        let mut emit = probe(&docs,"rule","qa.byte_emitter.raise",json!({"name":"emit","event":"lifetimes.finished","needs_approval":false}),Some(child));
        emit["bindings"] = json!([{"port":"when","source":{"kind":"context","ref":"fire"}},binding("value")]);
        let mut read = probe(&docs,"step","qa.byte_signals.read",json!({"name":"branch"}),Some(owner));
        read["bindings"] = json!([binding("when")]);
        let caps = [root,callee,emit,read,
            probe(&docs,"step","qa.byte_signals.go",json!({"name":"trigger","on":"event","ref":"lifetimes.finished"}),Some(owner)),
            probe(&docs,"step","qa.byte_signals.choose",json!({"name":"branch"}),Some(owner)),
            probe(&docs,"use","qa.byte_signals.call",json!({"name":"use","component":child,"revision":1}),Some(owner)),
            probe(&docs,"step","qa.byte_signals.end",json!({"name":"return"}),Some(owner)),
            probe(&docs,"step","qa.byte_emitter.go",json!({"name":"trigger","on":"call"}),Some(child)),
            probe(&docs,"step","qa.byte_emitter.end",json!({"name":"return"}),Some(child))];
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let image = compiled(&docs);
        for (limit,succeeds) in [(10,true),(9,false)] {
            let input = Inputs::new().at(AT).json("qa.byte_signals.go","value",json!(true))
                .json("qa.byte_emitter.raise","value",json!(false)).json("qa.byte_signals.read","when",json!(false))
                .stored("override",owner,"logic.memory_bytes",json!(limit));
            let replay = || Session::new(&image,"en-GB").run_with_arrivals(owner,"qa.byte_signals.go",&input,1,&[]).unwrap();
            let (runs,errors) = replay();
            assert!(errors.is_empty());
            assert_eq!(runs.len(),2);
            assert_eq!(runs[0].1.failure,None);
            if succeeds { assert_eq!(runs[1].1.failure,None); }
            else { assert_eq!(error_code(&runs[1].1),"memory_budget"); }
            assert_eq!((runs,errors),replay());
        }
    }

    #[test]
    fn effect_completions_cannot_smuggle_undeclared_value_fields() {
        let mut docs = compiler_support::base();
        let owner = "qa.byte_completion";
        let mut root = probe(&docs,"script",owner,json!({"name":"script","max_effects":1}),None);
        root["flow"] = json!([edge("qa.byte_completion.go","qa.byte_completion.tell"),edge("qa.byte_completion.tell","qa.byte_completion.end")]);
        let mut tell = probe(&docs,"step","qa.byte_completion.tell",json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false}),Some(owner));
        tell["bindings"] = json!([binding("to"),binding("message")]);
        let caps = [root,tell,
            probe(&docs,"step","qa.byte_completion.go",json!({"name":"trigger","on":"call"}),Some(owner)),
            probe(&docs,"step","qa.byte_completion.end",json!({"name":"return"}),Some(owner))];
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let image = compiled(&docs);
        let input = Inputs::new().at(AT).json("qa.byte_completion.tell","to",json!("ann"))
            .json("qa.byte_completion.tell","message",json!("notice"))
            .stored("override",owner,"logic.memory_bytes",json!(13));
        let run = Session::new(&image,"en-GB").run(owner,"qa.byte_completion.go",&input.clone().effect_completed("qa.byte_completion.tell",AT,json!({}))).unwrap();
        assert_eq!(run.failure,None);
        let refused = Session::new(&image,"en-GB").run(owner,"qa.byte_completion.go",
            &input.effect_completed("qa.byte_completion.tell",AT,json!({"data":"abcdef"}))).unwrap_err();
        assert_eq!(refused.code,"R_RECORDING");
    }

    fn recovery(mode: &str) -> Image {
        let mut docs = compiler_support::base();
        let script = "qa.byte_recovery";
        let text = json!({"kind":"text","max_bytes":200,"format":"plain"});
        let mut root = probe(&docs,"script",script,json!({"name":"script","max_effects":0}),None);
        root["flow"] = json!([edge("qa.byte_recovery.go","qa.byte_recovery.branch"),
            {"from":"qa.byte_recovery.branch","exit":"then","to":"qa.byte_recovery.end"},
            {"from":"qa.byte_recovery.branch","exit":"else","to":"qa.byte_recovery.end"},
            {"from":"qa.byte_recovery.branch","exit":"catch","codes":["value_size","memory_budget"],"to":"qa.byte_recovery.recover"}]);
        let mut wires = vec![wire("qa.byte_recovery.value","out","qa.byte_recovery.compare","a"),
            wire("qa.byte_recovery.value","out","qa.byte_recovery.compare","b"),
            wire("qa.byte_recovery.compare","out","qa.byte_recovery.branch","when")];
        if mode != "empty" {
            // The script gives back an error reason, which names data.text_bytes (core 36, issue 985).
            root["ports"] = json!([port("out","out",json!({"kind":"text","max_bytes":{"limit":"data.text_bytes"},"format":"plain"}))]);
            if mode == "metadata" {
                wires.pop(); // The failing use has error ports, rather than a branch's when input.
                root["flow"] = json!([edge("qa.byte_recovery.go","qa.byte_recovery.branch"),edge("qa.byte_recovery.branch","qa.byte_recovery.end"),
                    {"from":"qa.byte_recovery.branch","exit":"catch","codes":["value_size"],"to":"qa.byte_recovery.recover"}]);
            }
            wires.push(if mode == "metadata" { wire("qa.byte_recovery.branch","error_reason","qa.byte_recovery.recover","out") }
                else { wire("qa.byte_recovery.large","out","qa.byte_recovery.recover","out") });
        }
        root["wires"] = json!(wires);
        let mut compare = probe(&docs,"rule","qa.byte_recovery.compare",json!({"name":"compare","cmp":"eq"}),Some(script));
        compare["ports"] = json!([port("a","in",text.clone()),port("b","in",text.clone()),port("out","out",json!({"kind":"bool"}))]);
        let mut end = probe(&docs,"step","qa.byte_recovery.end",json!({"name":"return"}),Some(script));
        if mode != "empty" { end["bindings"] = json!([binding("out")]); }
        let branch = if mode == "metadata" {
            probe(&docs,"use","qa.byte_recovery.branch",json!({"name":"use","component":"qa.byte_failure","revision":1}),Some(script))
        } else { probe(&docs,"step","qa.byte_recovery.branch",json!({"name":"branch"}),Some(script)) };
        let mut caps = vec![root,compare,end,branch,
            probe(&docs,"step","qa.byte_recovery.go",json!({"name":"trigger","on":"call"}),Some(script)),
            probe(&docs,"step","qa.byte_recovery.recover",json!({"name":"return"}),Some(script)),
            probe(&docs,"rule","qa.byte_recovery.value",json!({"name":"const","value_type":text,"value":"abcdefghi"}),Some(script))];
        if mode == "large" { caps.push(probe(&docs,"rule","qa.byte_recovery.large",json!({"name":"const","value_type":text,"value":"123456789"}),Some(script))); }
        if mode == "metadata" {
            let mut child = probe(&docs,"script","qa.byte_failure",json!({"name":"script","max_effects":0}),None);
            child["flow"] = json!([edge("qa.byte_failure.go","qa.byte_failure.fail")]);
            caps.extend([child,probe(&docs,"step","qa.byte_failure.go",json!({"name":"trigger","on":"call"}),Some("qa.byte_failure")),
                probe(&docs,"step","qa.byte_failure.fail",json!({"name":"fail","code":"value_size","reason_key":"setting.logic.value_bytes.help"}),Some("qa.byte_failure"))]);
        }
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        compiled(&docs)
    }

    #[test]
    fn small_byte_limits_allow_an_empty_catch_handler_to_recover() {
        let image = recovery("empty");
        for (setting,limit) in [("logic.value_bytes",8),("logic.memory_bytes",7)] {
            let inputs = Inputs::new().at(AT).stored("override","qa.byte_recovery",setting,json!(limit));
            let run = Session::new(&image,"en-GB").run("qa.byte_recovery","qa.byte_recovery.go",&inputs).unwrap();
            assert_eq!(run.failure,None,"{setting}: {:?}",run.failure);
            assert_eq!(run.steps,steps(&["qa.byte_recovery.go","qa.byte_recovery.branch","qa.byte_recovery.recover"]));
        }
    }

    #[test]
    fn recovery_still_checks_handler_values_and_metadata_read_as_data() {
        for mode in ["large","metadata"] {
            let image = recovery(mode);
            for (setting,limit,code) in [("logic.value_bytes",8,"value_size"),("logic.memory_bytes",7,"memory_budget")] {
                let inputs = Inputs::new().at(AT).stored("override","qa.byte_recovery",setting,json!(limit));
                let run = Session::new(&image,"en-GB").run("qa.byte_recovery","qa.byte_recovery.go",&inputs).unwrap();
                assert_eq!(error_code(&run),code,"{mode} {setting}");
                assert_eq!(run.steps.last().unwrap(),"qa.byte_recovery.recover");
                assert!(run.outputs.is_empty());
            }
        }
    }
}

// trace: IMP-0011 REQ-0037 TST-0022
/// Ticket 1266: a for_each pass's item is a share of its items list's charge, as a list op's item is, so a loop costs
/// its list plus what its body adds. The body compares the item (or, with `builds`, an optional made from it) with
/// itself and branches on that, ending the pass; the loop then returns.
mod for_each_bytes {
    use super::*;

    const SCRIPT: &str = "qa.each";
    const GO: &str = "qa.each.go";
    const LOOP: &str = "qa.each.loop";
    const CHECK: &str = "qa.each.check";
    const END: &str = "qa.each.end";
    const ITEMS: [&str; 3] = ["abcdef", "ghijkl", "mnopqr"];

    fn encoded(value: &Json) -> u64 {
        serde_json::to_vec(value).unwrap().len() as u64
    }

    fn image(builds: bool) -> Image {
        image_from(builds,false)
    }

    /// With `interface`, the loop's list is the script's own items input rather than a const step's out.
    fn image_from(builds: bool, interface: bool) -> Image {
        let mut docs = compiler_support::base();
        let text = json!({"kind":"text","max_bytes":64,"format":"plain"});
        let list = json!({"kind":"list","item":text,"max_items":3});
        let compared = if builds { json!({"kind":"optional","of":text}) } else { text.clone() };
        let mut script = probe(&docs,"script",SCRIPT,json!({"name":"script","max_effects":0}),None);
        script["flow"] = json!([edge(GO,LOOP),{"from":LOOP,"exit":"body","to":CHECK},{"from":LOOP,"exit":"done","to":END}]);
        let source = if interface { (SCRIPT,"items") } else { ("qa.each.list","out") };
        let mut wires = vec![wire(source.0,source.1,LOOP,"items"),wire("qa.each.same","out",CHECK,"when")];
        if interface {
            script["ports"] = json!([port("items","in",list.clone())]);
        }
        let mut same = probe(&docs,"rule","qa.each.same",json!({"name":"compare","cmp":"eq"}),Some(SCRIPT));
        same["ports"] = json!([port("a","in",compared.clone()),port("b","in",compared.clone()),port("out","out",json!({"kind":"bool"}))]);
        let mut each = probe(&docs,"step",LOOP,json!({"name":"loop","kind":"for_each","max_iterations":3}),Some(SCRIPT));
        each["ports"] = json!([port("items","in",list.clone()),port("item","out",text.clone()),
            port("index","out",json!({"kind":"int","min":0,"max":99999,"unit":"count"}))]);
        let mut caps = vec![each,same,
            probe(&docs,"step",GO,json!({"name":"trigger","on":"call"}),Some(SCRIPT)),
            probe(&docs,"step",CHECK,json!({"name":"branch"}),Some(SCRIPT)),
            probe(&docs,"step",END,json!({"name":"return"}),Some(SCRIPT))];
        if !interface {
            caps.push(probe(&docs,"rule","qa.each.list",json!({"name":"const","value_type":list,"value":ITEMS}),Some(SCRIPT)));
        }
        if builds {
            caps.push(probe(&docs,"rule","qa.each.wrap",json!({"name":"optional_make","value_type":compared}),Some(SCRIPT)));
            wires.extend([wire(LOOP,"item","qa.each.wrap","value"),wire("qa.each.wrap","out","qa.each.same","a"),
                wire("qa.each.wrap","out","qa.each.same","b")]);
        } else {
            wires.extend([wire(LOOP,"item","qa.each.same","a"),wire(LOOP,"item","qa.each.same","b")]);
        }
        script["wires"] = json!(wires);
        caps.push(script);
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        compiled(&docs)
    }

    fn run(image: &Image, memory: u64) -> capsule_runtime::ScriptRun {
        let inputs = Inputs::new().at(AT).stored("override",SCRIPT,"logic.memory_bytes",json!(memory));
        Session::new(image,"en-GB").run(SCRIPT,GO,&inputs).unwrap()
    }

    /// Live at once: the list, one pass's index (a single digit) and that pass's compare result. A pass's item adds
    /// nothing of its own; each pass's index and result replace the last pass's.
    fn list_and_body() -> u64 {
        encoded(&json!(ITEMS)) + encoded(&json!(0)) + encoded(&json!(true))
    }

    #[test]
    fn a_loop_whose_list_fits_runs_every_pass_without_charging_its_item_again() {
        let image = image(false);
        let budget = list_and_body();
        assert_eq!(budget,33);
        // The list fits, but the list plus a copy of its items (52 bytes) would not.
        assert!(budget < encoded(&json!(ITEMS)) + ITEMS.iter().map(|item| encoded(&json!(item))).sum::<u64>());
        for memory in [budget + 1, budget] {
            let result = run(&image,memory);
            // Main charges each pass's item again on top of the live list: memory_budget at the first pass.
            assert_eq!(result.failure,None,"{memory}: {:?}",result.failure);
            assert_eq!(result.steps,steps(&[GO,LOOP,CHECK,CHECK,CHECK,END]));
        }
        // What the loop really holds is still bounded: one byte less than the list and the body's values fails.
        let over = run(&image,budget - 1);
        assert_eq!(error_code(&over),"memory_budget");
        assert!(!over.steps.iter().any(|step| step == END));
    }

    #[test]
    fn a_body_that_builds_a_new_value_from_the_item_is_still_charged_for_it() {
        let image = image(true);
        // The optional made from each pass's item is a new value of the item's size, live with the list.
        let budget = list_and_body() + encoded(&json!(ITEMS[0]));
        assert_eq!(budget,41);
        for memory in [budget + 1, budget] {
            let result = run(&image,memory);
            // Main also charges the item itself, needing 49: memory_budget at the first pass.
            assert_eq!(result.failure,None,"{memory}: {:?}",result.failure);
            assert_eq!(result.steps,steps(&[GO,LOOP,CHECK,CHECK,CHECK,END]));
        }
        // The new value is charged: at what a reading body needs, or one byte under this body's need, it fails.
        for memory in [list_and_body(), budget - 1] {
            let over = run(&image,memory);
            assert_eq!(error_code(&over),"memory_budget","{memory}");
            assert!(!over.steps.iter().any(|step| step == END));
        }
    }

    #[test]
    fn a_loop_over_the_scripts_own_items_input_shares_that_inputs_charge() {
        // The interface input is read through the frame's interface ownership, not a step's slot.
        let image = image_from(false,true);
        let run = |memory: u64| {
            let inputs = Inputs::new().at(AT).stored("override",SCRIPT,"logic.memory_bytes",json!(memory))
                .json(SCRIPT,"items",json!(ITEMS));
            Session::new(&image,"en-GB").run(SCRIPT,GO,&inputs).unwrap()
        };
        let budget = list_and_body();
        let result = run(budget);
        assert_eq!(result.failure,None,"{:?}",result.failure);
        assert_eq!(result.steps,steps(&[GO,LOOP,CHECK,CHECK,CHECK,END]));
        assert_eq!(error_code(&run(budget - 1)),"memory_budget");
    }
}

// trace: IMP-0011 REQ-0039 ARC-0013 TST-0024
/// Ticket 1271: union and ranges branches take their arm, or default (capsuleer-schemas/README.md, the control-op
/// forms). Main refuses both forms ("runs in a later stage"), so every case that expects an arm fails there.
mod branch_arms {
    use super::*;

    const SCRIPT: &str = "qa.arms";
    const GO: &str = "qa.arms.go";
    const PICK: &str = "qa.arms.pick";
    const RATIO: &str = "qa.arms.ratio";

    fn int() -> Json {
        json!({"kind":"int","min":-100,"max":100,"unit":"count"})
    }
    fn union_type() -> Json {
        // idle is a case of the type that the branch doesn't list: it takes default.
        json!({"kind":"union","cases":{"reading":int(),"ready":{"kind":"bool"},"idle":{"kind":"bool"}}})
    }
    fn union_op() -> Json {
        json!({"name":"branch","kind":"union","value_type":union_type(),
            "cases":[{"case":"reading","exit":"reading"},{"case":"ready","exit":"ready"}]})
    }
    /// [0, 10) then (5, 20], overlapping on (5, 10); `swapped` declares them the other way round.
    fn ranges_op(swapped: bool) -> Json {
        let mut ranges = vec![json!({"exit":"low","interval":{"lo":0,"hi":10,"lo_inclusive":true,"hi_inclusive":false}}),
            json!({"exit":"mid","interval":{"lo":5,"hi":20,"lo_inclusive":false,"hi_inclusive":true}})];
        if swapped { ranges.reverse(); }
        json!({"name":"branch","kind":"ranges","value_type":int(),"ranges":ranges})
    }

    /// A script whose branch PICK has `op`, each exit leading to a return step named after it. Its value (or, for a
    /// boolean branch, its when) comes from a host binding, or with `divide` from RATIO, a division of two bound ints,
    /// so that a zero divisor gives it an error value: a union branch reads it through union_make, a boolean one
    /// through compare.
    fn arms(op: Json, exits: &[&str], divide: bool) -> Image {
        let mut docs = compiler_support::base();
        let kind = op["kind"].as_str().unwrap_or("boolean").to_string();
        let input = if kind == "boolean" { "when" } else { "value" };
        let mut script = probe(&docs,"script",SCRIPT,json!({"name":"script","max_effects":0}),None);
        let mut flow = vec![json!({"from":GO,"exit":"next","to":PICK})];
        let mut caps = vec![probe(&docs,"step",GO,json!({"name":"trigger","on":"call"}),Some(SCRIPT))];
        for exit in exits {
            let to = format!("qa.arms.{exit}");
            flow.push(json!({"from":PICK,"exit":exit,"to":to}));
            caps.push(probe(&docs,"step",&to,json!({"name":"return"}),Some(SCRIPT)));
        }
        script["flow"] = json!(flow);
        let mut pick = probe(&docs,"step",PICK,op,Some(SCRIPT));
        if divide {
            let mut ratio = probe(&docs,"rule",RATIO,json!({"name":"math","fn":"div"}),Some(SCRIPT));
            // A count divided by a unitless whole number stays a count (V8).
            ratio["ports"] = json!([port("a","in",int()),port("b","in",json!({"kind":"int","min":-100,"max":100})),port("out","out",int())]);
            ratio["bindings"] = json!([binding("a"),binding("b")]);
            caps.push(ratio);
            let (via, wires) = match kind.as_str() {
                "union" => ("qa.arms.wrap", vec![wire(RATIO,"out","qa.arms.wrap","value"),wire("qa.arms.wrap","out",PICK,"value")]),
                "boolean" => ("qa.arms.same", vec![wire(RATIO,"out","qa.arms.same","a"),wire(RATIO,"out","qa.arms.same","b"),
                    wire("qa.arms.same","out",PICK,"when")]),
                _ => ("", vec![wire(RATIO,"out",PICK,"value")]),
            };
            match via {
                "qa.arms.wrap" => caps.push(probe(&docs,"rule",via,json!({"name":"union_make","value_type":union_type(),"case":"reading"}),Some(SCRIPT))),
                "qa.arms.same" => {
                    let mut same = probe(&docs,"rule",via,json!({"name":"compare","cmp":"eq"}),Some(SCRIPT));
                    same["ports"] = json!([port("a","in",int()),port("b","in",int()),port("out","out",json!({"kind":"bool"}))]);
                    caps.push(same);
                }
                _ => {}
            }
            script["wires"] = json!(wires);
        } else {
            pick["bindings"] = json!([binding(input)]);
        }
        caps.extend([script,pick]);
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        compiled(&docs)
    }

    /// The exit a run left PICK by: the return step it ended on.
    fn taken(image: &Image, inputs: &Inputs) -> String {
        let run = Session::new(image,"en-GB").run(SCRIPT,GO,inputs).unwrap();
        assert_eq!(run.failure,None,"{:?}",run.steps);
        let last = run.steps.last().unwrap();
        assert_eq!(run.steps,steps(&[GO,PICK,last.as_str()]));
        last.strip_prefix("qa.arms.").unwrap().to_string()
    }
    fn valued(value: Json) -> Inputs {
        Inputs::new().at(AT).json(PICK,"value",value)
    }

    #[test]
    fn a_union_branch_takes_each_listed_case_and_default_for_an_unlisted_case() {
        let image = arms(union_op(),&["reading","ready","default"],false);
        assert_eq!(taken(&image,&valued(json!({"case":"reading","value":-100}))),"reading");
        assert_eq!(taken(&image,&valued(json!({"case":"reading","value":7}))),"reading");
        assert_eq!(taken(&image,&valued(json!({"case":"ready","value":false}))),"ready");
        assert_eq!(taken(&image,&valued(json!({"case":"idle","value":true}))),"default");
    }

    #[test]
    fn a_union_branch_with_an_unknown_value_takes_default() {
        // The control: no binding given, a boolean branch's when is unknown and it takes else.
        let boolean = arms(json!({"name":"branch"}),&["then","else"],false);
        assert_eq!(taken(&boolean,&Inputs::new().at(AT)),"else");
        let image = arms(union_op(),&["reading","ready","default"],false);
        assert_eq!(taken(&image,&Inputs::new().at(AT)),"default");
    }

    #[test]
    fn a_ranges_branch_takes_the_first_declared_range_holding_its_value() {
        let image = arms(ranges_op(false),&["low","mid","default"],false);
        for (value,exit) in [(0,"low"),(5,"low"),(7,"low"),(9,"low"),(10,"mid"),(11,"mid"),(20,"mid")] {
            assert_eq!(taken(&image,&valued(json!(value))),exit,"{value}");
        }
        // Declaration order decides an overlap, not the narrower or the earlier-starting range.
        let swapped = arms(ranges_op(true),&["low","mid","default"],false);
        for (value,exit) in [(5,"low"),(6,"mid"),(7,"mid"),(10,"mid"),(0,"low"),(20,"mid")] {
            assert_eq!(taken(&swapped,&valued(json!(value))),exit,"swapped {value}");
        }
    }

    #[test]
    fn a_ranges_branch_takes_default_outside_every_range_or_for_an_unknown_value() {
        let image = arms(ranges_op(false),&["low","mid","default"],false);
        for value in [-1,21,-100,100] {
            assert_eq!(taken(&image,&valued(json!(value))),"default","{value}");
        }
        assert_eq!(taken(&image,&Inputs::new().at(AT)),"default");
    }

    #[test]
    fn an_error_value_is_handled_as_a_boolean_branch_handles_one_on_when() {
        let divide = |b: i64| Inputs::new().at(AT).json(RATIO,"a",json!(6)).json(RATIO,"b",json!(b));
        let boolean = arms(json!({"name":"branch"}),&["then","else"],true);
        // The control: today a division by zero reaches when as an error value, and the branch takes else.
        assert_eq!(taken(&boolean,&divide(3)),"then");
        assert_eq!(taken(&boolean,&divide(0)),"else");
        let union = arms(union_op(),&["reading","ready","default"],true);
        assert_eq!(taken(&union,&divide(3)),"reading");
        assert_eq!(taken(&union,&divide(0)),"default");
        let ranges = arms(ranges_op(false),&["low","mid","default"],true);
        assert_eq!(taken(&ranges,&divide(3)),"low");
        assert_eq!(taken(&ranges,&divide(0)),"default");
    }

    /// script-tests.json's scriptchecks.case_6 and case_7 bindings, run on the corpus scripts. Their pinned
    /// expect.exits name each script's default step, which the README's rules contradict: reading is a listed case,
    /// and -100 lies in negative's interval (hi 0, exclusive, no lower bound). These assert the README's arm.
    #[test]
    fn the_corpus_typeops_union_and_ranges_scripts_run_to_their_arm() {
        let run = |script: &str, value: Option<Json>| {
            let mut inputs = Inputs::new().at(AT);
            if let Some(value) = value { inputs = inputs.json(&format!("{script}.branch"),"value",value); }
            let result = Session::new(image(),"en-GB").run(script,&format!("{script}.start"),&inputs).unwrap();
            assert_eq!(result.failure,None,"{script} {:?}",result.steps);
            result.steps.last().unwrap().clone()
        };
        assert_eq!(run("typeops.union",Some(json!({"case":"reading","value":"-100"}))),"typeops.union.reading");
        assert_eq!(run("typeops.union",Some(json!({"case":"ready","value":true}))),"typeops.union.ready");
        assert_eq!(run("typeops.union",None),"typeops.union.default");
        assert_eq!(run("typeops.ranges",Some(json!("-100"))),"typeops.ranges.negative");
        // An omitted lo_inclusive is true: 0 belongs to positive, not to negative's open end.
        assert_eq!(run("typeops.ranges",Some(json!("0"))),"typeops.ranges.positive");
        assert_eq!(run("typeops.ranges",Some(json!("-0.01"))),"typeops.ranges.negative");
        assert_eq!(run("typeops.ranges",None),"typeops.ranges.default");
    }
}

/// REQ-0037 and REQ-0041: a run's trace is a capsuleer/trace@1 document capc accepts against the world its image was
/// built from, redacted by the labels emit wrote into the image.
mod trace_acceptance {
    use super::*;

    /// capc's verdict on these traces added to the valid corpus, the world the corpus image was built from.
    fn refusals(traces: &[(String, Json)]) -> Vec<String> {
        compiler_support::reasons(&compiler_support::check(&compiler_support::corpus(), traces))
    }
    fn traced(script: &str, trigger: &str, inputs: &Inputs, run_id: &str) -> (capsule_runtime::ScriptRun, Json) {
        let run = Session::new(image(), "en-GB").run(script, trigger, &inputs.clone().traced()).unwrap();
        let trace = run.trace(image(), run_id).unwrap();
        (run, trace)
    }

    #[test]
    fn traces_of_corpus_runs_pass_capc_as_written() {
        let runs = [
            traced(ON_ALERT, START, &alert(&["ann", "bo"]), "qa.trace.alert"),
            traced("loopboth.script", "loopboth.script.go", &loopboth(false), "qa.trace.loop"),
            traced("loopboth.script", "loopboth.script.go", &loopboth(true), "qa.trace.done"),
            // Over its step budget: the run ends with the code at the step it couldn't take.
            traced(ON_ALERT, START, &alert(&["ann", "bo"]).stored("override", ON_ALERT, "logic.step_budget", json!(3)), "qa.trace.budget"),
        ];
        let docs: Vec<(String, Json)> = runs.iter().map(|(_, t)| (format!("{}.json", t["run_id"].as_str().unwrap()), t.clone())).collect();
        assert_eq!(refusals(&docs), Vec::<String>::new());
        let json: Json = serde_json::from_slice(emitted()).unwrap();
        let labels = |id: &str| json["capsules"][id]["confidential"].clone();
        for (i, (run, trace)) in runs.iter().enumerate() {
            let recorded: Vec<&str> = trace["steps"].as_array().unwrap().iter().map(|s| s["capsule"].as_str().unwrap()).collect();
            // The budget run's refused step was never taken, but is recorded with its code: it is the step the same
            // run without a budget took next.
            let mut taken: Vec<&str> = run.steps.iter().map(String::as_str).collect();
            if i == 3 {
                taken.push(runs[0].0.steps[taken.len()].as_str());
            }
            // Every step up to the first a secret decides or reaches, in order, that step included unless a secret
            // reached it. The corpus scripts open no loop or call around such a step.
            let secret = |id: &str| labels(id)["outcome"] == true || labels(id)["reached"] == true;
            let cut = taken.iter().position(|id| secret(id)).map_or(taken.len(), |i| i + 1);
            let expected: Vec<&str> = taken[..cut].iter().copied().filter(|id| labels(id)["reached"] != true).collect();
            assert_eq!(recorded, expected, "{} {:?}", trace["run_id"], run.steps);
        }
        // The steps of a script a use step calls are recorded with the caller's.
        let alert: Vec<&str> = runs[0].1["steps"].as_array().unwrap().iter().map(|s| s["capsule"].as_str().unwrap()).collect();
        assert!(alert.contains(&"alerts.log.start") && alert.contains(&"alerts.log.end"), "{alert:?}");
        // The loop decides on an unresolved context input, which is confidential: its way is redacted and the steps
        // it reaches are left out.
        assert_eq!(labels("loopboth.script.each")["outcome"], true, "{}", labels("loopboth.script.each"));
        let each = runs[1].1["steps"].as_array().unwrap().iter().find(|s| s["capsule"] == "loopboth.script.each").unwrap();
        assert_eq!(each["exit"], json!({"secret": true}));
        let (budget, trace) = &runs[3];
        let code = budget.failure.as_ref().and_then(|f| match f { Runtime::Error { code, .. } => Some(code.clone()), _ => None });
        assert_eq!(code.as_deref(), Some("step_budget"));
        assert_eq!(trace["steps"].as_array().unwrap().last().unwrap()["error_code"], "step_budget");
        // A step's wired inputs and outputs carry their values and sources.
        let alert = runs[0].1["steps"].as_array().unwrap();
        let at = |id: &str| alert.iter().find(|s| s["capsule"] == id).unwrap();
        assert_eq!(at("alerts.on_alert.big")["inputs"]["when"], json!({"secret": false, "source": {"kind": "port", "capsule": "alerts.on_alert.over", "port": "out"}, "value": false}));
        assert_eq!(at("alerts.on_alert.start")["outputs"]["who"]["value"], json!(["ann", "bo"]));
    }

    #[test]
    fn a_secret_is_traced_as_its_handle_and_the_way_it_decided_is_hidden() {
        // The post hands the package's action to the host once it has read its token, and the run goes on to its end.
        let (run, trace) = traced("vault.report", "vault.report.start", &Inputs::new().at(AT), "qa.trace.vault");
        assert_eq!(run.steps, ["vault.report.start", "vault.report.post", "vault.report.end"]);
        assert_eq!(refusals(&[("vault.json".into(), trace.clone())]), Vec::<String>::new());
        let text = serde_json::to_string(&trace).unwrap();
        assert!(!text.contains("vault.status_token"), "the secret's key-store handle never appears: {text}");
        let steps = trace["steps"].as_array().unwrap();
        let post = steps.iter().find(|s| s["capsule"] == "vault.report.post").expect("the effect step is recorded");
        // How the post ended is the token's business: its exit and error code are redacted together, and what it
        // read and gave is left out, since whether it read or gave anything depends on how it went.
        assert_eq!((&post["exit"], &post["error_code"]), (&json!({"secret": true}), &json!({"secret": true})));
        assert_eq!((&post["inputs"], &post["outputs"]), (&json!({}), &json!({})));
        // A step whose own way is public records the secret it reads as its handle, never its value.
        let open = changed(|json| {
            json["capsules"]["vault.report.post"]["confidential"].as_object_mut().unwrap().remove("outcome");
        });
        let run = Session::new(&open, "en-GB").run("vault.report", "vault.report.start", &Inputs::new().at(AT).traced()).unwrap();
        let trace = run.trace(&open, "qa.trace.vault_open").unwrap();
        let post = trace["steps"].as_array().unwrap().iter().find(|s| s["capsule"] == "vault.report.post").unwrap();
        assert_eq!(post["inputs"]["token"], json!({"secret": true, "handle": {"capsule": "vault.report.token", "revision": 1}, "source": {"kind": "port", "capsule": "vault.report.post", "port": "token"}}));
        assert!(!serde_json::to_string(&trace).unwrap().contains("vault.status_token"));
    }

    #[test]
    fn a_package_effect_goes_to_the_host_with_its_handler_and_an_undeclared_one_is_refused() {
        // Goal 13c: vault.post_status comes from the image's effects table, with the handler its package declares.
        let run = Session::new(image(), "en-GB").run("vault.report", "vault.report.start", &Inputs::new().at(AT)).unwrap();
        assert!(run.failure.is_none(), "{:?}", run.failure);
        let effects: Vec<_> = run.effects.iter().map(|e| (e.step.as_str(), e.action.as_str(), e.handler.as_str(), e.moves_money, e.needs_approval)).collect();
        assert_eq!(effects, [("vault.report.post", "vault.post_status", "request", false, true)]);
        // The action's flags hold whatever the step says: an action that moves money or needs approval stays so,
        // and a request action needs approval even when its table entry says it doesn't.
        let flagged = changed(|json| {
            let post = &mut json["capsules"]["vault.report.post"]["declaration"]["logic"]["op"];
            post["moves_money"] = json!(false);
            post["needs_approval"] = json!(false);
            json["effects"]["vault.post_status"]["moves_money"] = json!(true);
            json["effects"]["vault.post_status"]["needs_approval"] = json!(false);
        });
        let run = Session::new(&flagged, "en-GB").run("vault.report", "vault.report.start", &Inputs::new().at(AT)).unwrap();
        assert_eq!(run.effects.iter().map(|e| (e.moves_money, e.needs_approval)).collect::<Vec<_>>(), [(true, true)]);
        // Without the table the action is in neither catalogue, so the run still ends refused at the post.
        let bare = changed(|json| { json.as_object_mut().unwrap().remove("effects").expect("the image lists its package effects"); });
        let run = Session::new(&bare, "en-GB").run("vault.report", "vault.report.start", &Inputs::new().at(AT)).unwrap();
        let code = run.failure.as_ref().and_then(|f| match f { Runtime::Error { code, .. } => Some(code.clone()), _ => None });
        assert_eq!((code.as_deref(), run.effects.len()), (Some("refused"), 0));
        // Core actions come only with the shipped core: an image that lists one is refused.
        let mut json: Json = serde_json::from_slice(emitted()).unwrap();
        json["effects"]["notify"] = json["effects"]["vault.post_status"].clone();
        assert_eq!(Image::load(&serde_json::to_vec(&json).unwrap()).err().map(|r| r.code), Some("R_CATALOGUE"));
    }

    #[test]
    fn a_trace_ends_at_a_secret_decision_inside_a_public_loop() {
        // The loop's own way made public, its body's step decided by a secret: each pass after the first, and the
        // loop's exit and index, would show where that decision stopped it.
        let (go, each, tell) = ("loopboth.script.go", "loopboth.script.each", "loopboth.script.tell");
        let image = changed(|json| {
            json["capsules"][each].as_object_mut().unwrap().remove("confidential");
            json["capsules"][tell]["confidential"] = json!({"outcome": true});
        });
        let run = Session::new(&image, "en-GB").run("loopboth.script", go, &loopboth(false).traced()).unwrap();
        assert_eq!(run.steps, steps(&[go, each, tell, tell, tell, tell]));
        let trace = run.trace(&image, "qa.trace.loop").unwrap();
        let recorded: Vec<&str> = trace["steps"].as_array().unwrap().iter().map(|s| s["capsule"].as_str().unwrap()).collect();
        // The loop was still open when its body's secret step began, so it is left out with every later step.
        assert_eq!(recorded, [go, tell]);
        let last = &trace["steps"][1];
        assert_eq!((&last["exit"], &last["error_code"], &last["outputs"]), (&json!({"secret": true}), &json!({"secret": true}), &json!({})));
    }

    /// FAIL-0017: trace-loops.json's nestq.on_alert runs an inner loop inside an outer one over [[], ["a"]], whose body's
    /// tell a secret decides (its message binds an unresolved context input), and nestq.caller loops over a use of
    /// nestq.cb, whose tell is decided the same way, so the use step is too. capc accepts the traces the runtime writes, an inner loop's
    /// finished first visit included, and refuses a record of the outer loop's or the caller's loop's one visit, which
    /// was still open at the end.
    #[test]
    fn a_trace_ending_inside_nested_loops_or_a_called_script_passes_capc_as_written() {
        let mut docs = compiler_support::corpus();
        docs.push(("trace-loops.json".into(), serde_json::from_str(include_str!("trace-loops.json")).unwrap()));
        let image = Image::load(&compiler_support::emit(&docs).unwrap_or_else(|r| panic!("{:?}", compiler_support::reasons(&r)))).unwrap();
        let trace = |script: &str, trigger: &str, run_id: &str| {
            let inputs = Inputs::new().at(AT).json(trigger, "who", json!(["ann"])).traced();
            Session::new(&image, "en-GB").run(script, trigger, &inputs).unwrap().trace(&image, run_id).unwrap()
        };
        let recorded = |t: &Json| t["steps"].as_array().unwrap().iter().map(|s| s["capsule"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        let check = |t: &Json| compiler_support::reasons(&compiler_support::check(&docs, &[("trace.json".into(), t.clone())]));
        let nested = trace("nestq.on_alert", "nestq.on_alert.start", "qa.trace.nested");
        let a = |names: &[&str]| names.iter().map(|n| format!("nestq.{n}")).collect::<Vec<_>>();
        assert_eq!(recorded(&nested), a(&["on_alert.start", "on_alert.bump", "on_alert.big", "on_alert.each", "on_alert.tell"]));
        assert_eq!(nested["steps"][3]["exit"], "done", "the inner loop's first visit, over [], finished");
        let called = trace("nestq.caller", "nestq.caller.go", "qa.trace.called");
        // The use step a secret decides inside its script ends the trace there.
        assert_eq!(recorded(&called), a(&["caller.go", "caller.call"]));
        assert_eq!((check(&nested), check(&called)), (vec![], vec![]));
        // A record of a visit the runtime left open, put where it began.
        let forged = |t: &Json, at: usize, capsule: &str| {
            let mut t = t.clone();
            let mut record = t["steps"][0].clone();
            (record["capsule"], record["op"], record["exit"], record["outputs"]) = (json!(capsule), json!("loop"), json!("done"), json!({}));
            t["steps"].as_array_mut().unwrap().insert(at, record);
            check(&t).into_iter().filter(|r| r.contains("still open")).count()
        };
        assert_eq!(forged(&nested, 3, "nestq.on_alert.outer"), 1);
        assert_eq!(forged(&called, 1, "nestq.caller.each"), 1);
        // A loop whose body and done exits both lead to the deciding step: over an empty list it finishes first, the
        // runtime records the finished visit, and capc accepts it as written.
        // on_alert without its outer loop, each over the alert's people, its flow rewired by `rewire`.
        let flat = |rewire: &dyn Fn(&mut Vec<Json>)| {
            let mut package: Json = serde_json::from_str(include_str!("trace-loops.json")).unwrap();
            let gone = |end: &Json| matches!(end.as_str(), Some("nestq.on_alert.groups" | "nestq.on_alert.outer"));
            let capsules = package["capsules"].as_array_mut().unwrap();
            capsules.retain(|c| !gone(&c["id"]));
            let script = capsules.iter_mut().find(|c| c["id"] == "nestq.on_alert").unwrap();
            script["flow"].as_array_mut().unwrap().retain(|f| !gone(&f["from"]) && !gone(&f["to"]));
            script["flow"].as_array_mut().unwrap().push(json!({"from": "nestq.on_alert.big", "exit": "then", "to": "nestq.on_alert.each"}));
            rewire(script["flow"].as_array_mut().unwrap());
            script["wires"].as_array_mut().unwrap().retain(|w| !gone(&w["from"]["capsule"]) && !gone(&w["to"]["capsule"]));
            script["wires"].as_array_mut().unwrap().push(json!({"from": {"capsule": "nestq.on_alert.start", "port": "who"},
                "to": {"capsule": "nestq.on_alert.each", "port": "items"}}));
            let mut docs = compiler_support::corpus();
            docs.push(("trace-loops.json".into(), package));
            let image = Image::load(&compiler_support::emit(&docs).unwrap_or_else(|r| panic!("{:?}", compiler_support::reasons(&r)))).unwrap();
            (docs, image)
        };
        let run = |image: &Image, who: Json| {
            let inputs = Inputs::new().at(AT).json("nestq.on_alert.start", "who", who).traced();
            Session::new(image, "en-GB").run("nestq.on_alert", "nestq.on_alert.start", &inputs).unwrap().trace(image, "qa.trace.flat").unwrap()
        };
        let reasons = |docs: &[(String, Json)], t: &Json| compiler_support::reasons(&compiler_support::check(docs, &[("trace.json".into(), t.clone())]));
        // Each loop's body and done exits both lead to the deciding step: over an empty list it finishes first, the
        // runtime records the finished visit, and capc accepts it as written.
        let (docs, image) = flat(&|flow| flow.push(json!({"from": "nestq.on_alert.each", "exit": "done", "to": "nestq.on_alert.tell"})));
        let finished = run(&image, json!([]));
        assert_eq!(recorded(&finished), a(&["on_alert.start", "on_alert.bump", "on_alert.big", "on_alert.each", "on_alert.tell"]));
        assert_eq!(finished["steps"][3]["exit"], "done");
        assert_eq!(reasons(&docs, &finished), Vec::<String>::new());
        // The deciding step also reached past the loop, never through its done exit: a run through the body leaves the
        // loop's visit open, and a record of it is refused.
        let (docs, image) = flat(&|flow| {
            flow.push(json!({"from": "nestq.on_alert.each", "exit": "done", "to": "nestq.on_alert.end"}));
            flow.iter_mut().filter(|f| f["from"] == "nestq.on_alert.log").for_each(|f| f["to"] = json!("nestq.on_alert.tell"));
        });
        let through = run(&image, json!(["ann"]));
        assert_eq!(recorded(&through), a(&["on_alert.start", "on_alert.bump", "on_alert.big", "on_alert.tell"]));
        assert_eq!(reasons(&docs, &through), Vec::<String>::new());
        let mut forged = through.clone();
        let mut record = forged["steps"][0].clone();
        (record["capsule"], record["op"], record["exit"], record["outputs"]) = (json!("nestq.on_alert.each"), json!("loop"), json!("done"), json!({}));
        forged["steps"].as_array_mut().unwrap().insert(3, record);
        assert_eq!(reasons(&docs, &forged).iter().filter(|r| r.contains("still open")).count(), 1, "{:?}", reasons(&docs, &forged));
    }

    #[test]
    fn without_its_labels_a_secret_is_still_redacted() {
        let unlabelled = changed(|json| {
            for c in json["capsules"].as_object_mut().unwrap().values_mut() {
                c.as_object_mut().unwrap().remove("confidential");
            }
        });
        let run = Session::new(&unlabelled, "en-GB").run("vault.report", "vault.report.start", &Inputs::new().at(AT).traced()).unwrap();
        let trace = run.trace(&unlabelled, "qa.trace.unlabelled").unwrap();
        let post = trace["steps"].as_array().unwrap().iter().find(|s| s["capsule"] == "vault.report.post").unwrap();
        assert_eq!(post["inputs"]["token"]["secret"], true, "{post}");
        assert!(post["inputs"]["token"].get("value").is_none(), "{post}");
        assert!(!serde_json::to_string(&trace).unwrap().contains("vault.status_token"));
    }

    #[test]
    fn a_trace_is_refused_for_an_untraced_run_a_malformed_id_another_image_or_one_without_access_sets() {
        let session = || Session::new(image(), "en-GB");
        let untraced = session().run(ON_ALERT, START, &alert(&["ann"])).unwrap();
        let refusal = untraced.trace(image(), "qa.trace.untraced").unwrap_err();
        assert_eq!(refusal.code, "R_TRACE");
        assert!(refusal.message.contains("traced"), "{}", refusal.message);
        let run = session().run(ON_ALERT, START, &alert(&["ann"]).traced()).unwrap();
        assert_eq!(run.trace(image(), "Not An Id").unwrap_err().code, "R_TRACE");
        // The same image loaded again is another: its labels may differ from those the run's steps were cut by.
        let again = Image::load(emitted()).unwrap();
        let refusal = run.trace(&again, "qa.trace.again").unwrap_err();
        assert_eq!(refusal.code, "R_TRACE");
        assert!(refusal.message.contains("image its run used"), "{}", refusal.message);
        let bare = changed(|json| {
            json["scripts"][ON_ALERT].as_object_mut().unwrap().remove("access");
        });
        let run = Session::new(&bare, "en-GB").run(ON_ALERT, START, &alert(&["ann"]).traced()).unwrap();
        let refusal = run.trace(&bare, "qa.trace.bare").unwrap_err();
        assert_eq!(refusal.code, "R_TRACE");
        assert!(refusal.message.contains("access set"), "{}", refusal.message);
    }

    /// A script whose branch reads behaviour.foldable, with a stored value of that setting (secret or not) among the
    /// documents the image is emitted from, as the store emits its image (crates/capsule-store emit_app_image); the run
    /// is given the same value from the shared store, where the runtime reads it.
    fn stored_flag(secret: bool) -> Image {
        let mut docs = compiler_support::base();
        let owner = "qa.stored_secret";
        let mut root = probe(&docs, "script", owner, json!({"name":"script","max_effects":0}), None);
        root["flow"] = json!([edge("qa.stored_secret.go", "qa.stored_secret.read"),
            json!({"from":"qa.stored_secret.read","exit":"then","to":"qa.stored_secret.end"}),
            json!({"from":"qa.stored_secret.read","exit":"else","to":"qa.stored_secret.end"})]);
        let mut read = probe(&docs, "step", "qa.stored_secret.read", json!({"name":"branch"}), Some(owner));
        read["bindings"] = json!([{"port":"when","source":{"kind":"setting","ref":"behaviour.foldable"}}]);
        let caps = [root, probe(&docs, "step", "qa.stored_secret.go", json!({"name":"trigger","on":"call"}), Some(owner)), read,
            probe(&docs, "step", "qa.stored_secret.end", json!({"name":"return"}), Some(owner))];
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(), c)));
        let mut value = json!({"schema":"capsuleer/setting-value@1","capsule":"qa.stored_secret.read","setting":"behaviour.foldable",
            "scope":"shared","value":false,"revision":1,"changed_ms":AT,"changed_by":"builder"});
        if secret { value["secret"] = json!(true); }
        docs.push(("stored-secret-value".into(), value));
        compiled(&docs)
    }

    #[test]
    fn a_setting_value_stored_as_secret_is_traced_as_secret_and_so_is_the_way_it_decided() {
        let traced = |secret: bool| {
            let image = stored_flag(secret);
            let run = Session::new(&image, "en-GB").run("qa.stored_secret", "qa.stored_secret.go", &Inputs::new().at(AT).traced()
                .stored("shared", "qa.stored_secret.read", "behaviour.foldable", json!(false))).unwrap();
            assert_eq!(run.failure, None);
            run.trace(&image, "qa.trace.stored_secret").unwrap()
        };
        let steps = |trace: &Json| trace["steps"].as_array().unwrap().iter().map(|s| (s["capsule"].as_str().unwrap().to_string(), s["exit"].clone())).collect::<Vec<_>>();
        // Stored openly, the value read (false, over the catalogue default true) decides the branch in plain sight.
        let open = traced(false);
        assert_eq!(steps(&open), [("qa.stored_secret.go".into(), json!("next")), ("qa.stored_secret.read".into(), json!("else")),
            ("qa.stored_secret.end".into(), Json::Null)]);
        // Stored as secret, capc lists the setting as confidential, so the way the read decided is hidden and the trace
        // ends there: the step after it would show which way it went.
        let secret = traced(true);
        assert_eq!(steps(&secret), [("qa.stored_secret.go".into(), json!("next")), ("qa.stored_secret.read".into(), json!({"secret": true}))]);
        assert_eq!(secret["steps"][1]["error_code"], json!({"secret": true}));
        assert_eq!((&secret["steps"][1]["inputs"], &secret["steps"][1]["outputs"]), (&json!({}), &json!({})));
        let text = serde_json::to_string(&secret).unwrap();
        assert!(!text.contains("\"else\"") && !text.contains("\"then\""), "{text}");
    }
}

/// REQ-0037: a traced run keeps what it started from, and replaying that in a fresh session gives the same run and
/// trace, a budget failure included.
mod run_replay {
    use super::*;
    use capsule_runtime::ScriptRun;

    fn same(image: &Image, run: &ScriptRun, run_id: &str) {
        let replayed = Session::replay(image, run.recording().unwrap()).unwrap();
        assert_eq!(&replayed, run);
        assert_eq!(replayed.trace(image, run_id).unwrap(), run.trace(image, run_id).unwrap());
    }

    #[test]
    fn a_replay_starts_from_the_shared_values_the_run_read() {
        let mut session = Session::new(image(), "en-GB");
        session.run(ON_ALERT, START, &alert(&["ann"])).unwrap();
        let second = session.run(ON_ALERT, START, &alert(&["ann"]).traced()).unwrap();
        assert_eq!(second.value("alerts.on_alert.add", "out"), Some(&count("2")));
        same(image(), &second, "qa.replay.second");
    }

    #[test]
    fn a_replay_starts_from_the_op_state_and_kept_values_the_run_read() {
        let image = compiled(&feedback_case(true));
        let mut session = Session::new(&image, "en-GB");
        for _ in 0..2 {
            session.run("qa.feedback", "qa.feedback.go", &Inputs::new().at(AT)).unwrap();
        }
        let third = session.run("qa.feedback", "qa.feedback.go", &Inputs::new().at(AT).traced()).unwrap();
        assert_eq!(third.outputs["out"], count("2"));
        same(&image, &third, "qa.replay.feedback");
    }

    #[test]
    fn a_run_over_its_step_or_time_budget_replays_to_the_same_failure() {
        let over_steps = Session::new(image(), "en-GB")
            .run(ON_ALERT, START, &alert(&["ann"]).stored("override", ON_ALERT, "logic.step_budget", json!(3)).traced()).unwrap();
        assert_eq!(error_code(&over_steps), "step_budget");
        same(image(), &over_steps, "qa.replay.steps");
        let over_time = Session::new(image(), "en-GB").run(ON_ALERT, START, &alert(&["ann"]).clock([AT, AT + 400, AT + 1001]).traced()).unwrap();
        assert_eq!(error_code(&over_time), "time_budget");
        same(image(), &over_time, "qa.replay.time");
    }

    #[test]
    fn a_recording_is_refused_for_an_untraced_run_after_a_secret_or_against_another_image() {
        let untraced = Session::new(image(), "en-GB").run(ON_ALERT, START, &alert(&["ann"])).unwrap();
        assert_eq!(untraced.recording().unwrap_err().code, "R_REPLAY");
        // The vault post's way is secret, so its trace ends there: a replay would show what the trace leaves out.
        let secret = Session::new(image(), "en-GB").run("vault.report", "vault.report.start", &Inputs::new().at(AT).traced()).unwrap();
        assert_eq!(secret.recording().unwrap_err().code, "R_REPLAY");
        let run = Session::new(image(), "en-GB").run(ON_ALERT, START, &alert(&["ann"]).traced()).unwrap();
        let reloaded = Image::load(emitted()).unwrap();
        assert_eq!(Session::replay(&reloaded, run.recording().unwrap()).unwrap_err().code, "R_REPLAY");
    }
}

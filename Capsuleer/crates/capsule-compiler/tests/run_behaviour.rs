// trace: BRN-0130 REQ-0040
//! BRN-0130 (research T3, T5, P3, D1): capc's run-behaviour checks. A script's worst-case step count follows its flow,
//! multiplying a loop's body by its passes and counting a call as the called script's own worst case, and one over its
//! logic.step_budget is refused (L_STEP_BUDGET); on_retrigger parallel is only for a script that writes nothing
//! (L_ON_RETRIGGER); a wait names an event or a duration (L_WAIT_KIND); and a wait's catch can't list cancelled
//! (L_CATCH_CANCELLED). Each refused example in examples/invalid/run-*.json is pinned in expect-capc.json.
mod support;
use serde_json::{json, Value};
use support::*;

fn step(docs: &[(String, Value)], id: &str, home: &str, op: Value) -> Value {
    probe_capsule(docs, "step", id, Some(op), Some(json!({"capsule":home,"host":"steps"})))
}
fn notify(docs: &[(String, Value)], id: &str, home: &str, undo: Option<&str>) -> Value {
    let mut op = json!({"name":"effect","action":"notify","moves_money":false,"needs_approval":false});
    if let Some(undo) = undo { op["compensate"] = json!(undo); }
    let mut c = step(docs, id, home, op);
    c["bindings"] = json!([{"port":"to","source":{"kind":"context","ref":"qa.to"}},{"port":"message","source":{"kind":"context","ref":"qa.message"}}]);
    c
}
fn edge(from: &str, exit: &str, to: &str) -> Value {
    json!({"from":from,"exit":exit,"to":to})
}
/// A loop of `passes` around `body`, between go and end, in `script`.
fn looped(docs: &[(String, Value)], script: &str, passes: u64, body: Value, budget: Option<u64>, effects: u64) -> Vec<Value> {
    let (go, each, end) = (format!("{script}.go"), format!("{script}.each"), format!("{script}.end"));
    let body_id = body["id"].as_str().unwrap().to_string();
    let mut s = probe_capsule(docs, "script", script, Some(json!({"name":"script","max_effects":effects})), None);
    s["flow"] = json!([edge(&go, "next", &each), edge(&each, "body", &body_id), edge(&each, "done", &end)]);
    if let Some(budget) = budget { s["values"] = json!({"logic.step_budget":budget}); }
    let mut each_step = step(docs, &each, script, json!({"name":"loop","kind":"repeat_until","max_iterations":passes}));
    each_step["bindings"] = json!([{"port":"until","source":{"kind":"context","ref":"qa.until"}}]);
    vec![s, step(docs, &go, script, json!({"name":"trigger","on":"call"})), each_step, body, step(docs, &end, script, json!({"name":"return"}))]
}

#[test]
fn the_worst_case_multiplies_nested_loops_and_counts_calls_and_undos() {
    // inner: go, a loop of 4 around a notice with an undo, end: 1 + 1 + 4 * (1 + 1) + 1 = 11 steps.
    // outer: go, a loop of 3 around a call of inner, end: 1 + 1 + 3 * (1 + 11) + 1 = 39 steps.
    let worst = |budget: u64| {
        let mut docs = base();
        let inner_body = notify(&docs, "qa.inner.tell", "qa.inner", Some("qa.inner.undo"));
        let mut caps = looped(&docs, "qa.inner", 4, inner_body, None, 8);
        caps.push(notify(&docs, "qa.inner.undo", "qa.inner", None));
        let call = probe_capsule(&docs, "rule", "qa.outer.call", Some(json!({"name":"use","component":"qa.inner","revision":1})),
            Some(json!({"capsule":"qa.outer","host":"steps"})));
        caps.extend(looped(&docs, "qa.outer", 3, call, Some(budget), 24));
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().to_string(), c)));
        check(&docs, &[])
    };
    assert!(worst(39).accepted(), "{:?}", reasons(&worst(39)));
    let refused = worst(38);
    assert!(refused.refusals.iter().any(|d| d.code == "L_STEP_BUDGET" && d.capsule == "qa.outer"
        && d.message == "may take up to 39 steps, over its logic.step_budget of 38"), "{:?}", reasons(&refused));
}

#[test]
fn each_refused_run_example_gives_its_code() {
    for (valid, invalid, code) in [("run-retrigger", "run-retrigger-parallel-writes", "L_ON_RETRIGGER"), ("run-wait-duration", "run-wait-kind", "L_WAIT_KIND"),
        ("run-cancel", "run-cancel-catch", "L_CATCH_CANCELLED"), ("run-step-worst-case", "run-step-worst-case", "L_STEP_BUDGET")] {
        let docs = world(&[valid]);
        assert!(check(&docs, &[]).accepted(), "{valid}");
        let report = check(&docs, &[(invalid.into(), read(format!("examples/invalid/{invalid}.json")))]);
        assert!(report.refusals.iter().any(|d| d.code == code), "{invalid}: {:?}", reasons(&report));
    }
}

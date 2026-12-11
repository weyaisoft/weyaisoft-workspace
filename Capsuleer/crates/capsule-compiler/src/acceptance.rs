// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Declaration-only test expectations and trace acceptance, without executing effects.
// trace: ARC-0014 IMP-0010 REQ-0025 BRN-0023 BRN-0039
use super::{confidentiality, logic, nearest, types, World};
use crate::{entries, integer, list, s, schema::Schemas, Diagnostic, Phase};
use serde_json::Value;
use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet};

fn issue(
    errors: &mut Vec<Diagnostic>,
    code: &'static str,
    cap: &str,
    path: &str,
    message: impl Into<String>,
) {
    let mut d = Diagnostic::new(Phase::Acceptance, code, cap, path, message);
    d.fix = match code {
        "X_TEST_STUB_MISSING" => "Provide a deterministic stub for every effect and emit in the target's entire call graph.",
        "X_TEST_BINDING_MISSING" => "Provide a fixed value or signal occurrence for every bound port in the target's call graph.",
        "X_TEST_DUPLICATE" => "Declare this fixed binding, trigger or effect response only once.",
        "X_TEST_TRIGGER" => "Name a trigger directly owned by the target script; programs cannot fire script triggers.",
        "X_TEST_SOURCE" => "Give the payload's capsule one of the capsules the event trigger listens to (from).",
        "X_TEST_EXPECTATION" => "Declare at least one output, exit, error or program verdict expectation.",
        "X_TEST_STUB_RESULT" => "Make the expected exit and error match the effect's declared stub response.",
        "X_TEST_RECORDING" => "Record catalogued events with the right payload, and keep every recorded time at or after the run's start and in order.",
        "X_TRACE_OLD_SHAPE" => "Redact the changed port value or both outcome fields, or rewrite the trace against the current snapshot.",
        "X_TRACE_LOG" => "Record the level and message key declared by the step's log operation.",
        "X_TRACE_OP" => "Record the step's effective operation from the loaded snapshot.",
        _ => "Name a valid member, bound port or declared exit of the target component.",
    }.into();
    errors.push(d);
}
#[derive(Default)]
pub(super) struct Cache {
    previous: Option<(u64, Vec<Diagnostic>)>,
}
impl Cache { pub(super) fn accepted(revision: u64) -> Self { Self { previous: Some((revision, vec![])) } } }
pub(super) fn base<'a>(
    w: &'a World,
    schemas: &Schemas,
    ports: &'a types::Ports,
    labels: &OnceCell<confidentiality::Labels<'a>>,
    errors: &mut Vec<Diagnostic>,
    cache: &mut Cache,
    unchanged: bool,
) {
    if let Some((_, e)) = cache
        .previous
        .as_ref()
        .filter(|(r, _)| unchanged && *r == w.revision)
    {
        errors.extend(e.iter().cloned());
        return;
    }
    let mut e = vec![];
    check(w, schemas, ports, labels, &mut e);
    if unchanged {
        cache.previous = Some((w.revision, e.clone()));
    }
    errors.extend(e);
}
fn result(
    w: &World,
    node: &str,
    value: &Value,
    cap: &str,
    path: &str,
    errors: &mut Vec<Diagnostic>,
) {
    let op = w.get("capsule", node).map(|c| w.op(c)).unwrap_or(Value::Null);
    let exits = logic::exits(w, &op);
    if value["exit"].is_null() {
        if value["error_code"].is_null() && exits.iter().any(|e| e != "catch" && e != "finally") {
            issue(
                errors,
                "X_RESULT_TERMINAL",
                cap,
                &format!("{path}.exit"),
                "null exit requires a terminal step or an error",
            );
        }
    } else if !exits.iter().any(|e| e == s(&value["exit"])) {
        issue(
            errors,
            "X_RESULT_EXIT",
            cap,
            &format!("{path}.exit"),
            format!("unknown exit {}", value["exit"]),
        );
        errors.last_mut().unwrap().nearest =
            nearest(s(&value["exit"]), exits.iter().map(String::as_str));
    }
    // Error-code lookup is already performed by resolve on every sound result.
}
pub(super) fn test(
    w: &World,
    ports: &types::Ports,
    c: &Value,
    path: &str,
    errors: &mut Vec<Diagnostic>,
) {
    let id = s(&c["id"]);
    let t = &c["test"];
    let root = s(&t["target"]["capsule"]);
    let Some(target) = w.get("capsule", root) else {
        return;
    };
    let nodes = w.component_nodes(root);
    let mut bindings = BTreeSet::new();
    if let Some(recording) = t.get("recording") {
        let recording_path = format!("{path}.recording");
        let start = integer(&recording["at"]).expect("schema-checked recording start");
        let mut last = start;
        for (i, reading) in list(&recording["clock"]).iter().enumerate() {
            let at = integer(reading).expect("schema-checked clock reading");
            if at < last {
                issue(
                    errors,
                    "X_TEST_RECORDING",
                    id,
                    &format!("{recording_path}.clock[{i}]"),
                    format!("clock readings must not go backwards: {at} is before {last}"),
                );
            }
            last = at;
        }
        for (i, record) in list(&recording["events"]).iter().enumerate() {
            let event_path = format!("{recording_path}.events[{i}]");
            if integer(&record["at"]).is_some_and(|at| at < start) {
                issue(
                    errors,
                    "X_TEST_RECORDING",
                    id,
                    &format!("{event_path}.at"),
                    format!("event time is before the start {}", recording["at"]),
                );
            }
        }
    }
    for (i, b) in list(&t["bindings"]).iter().enumerate() {
        let node = s(&b["capsule"]);
        let port = s(&b["port"]);
        let at = format!("{path}.bindings[{i}]");
        w.note(node);
        let ps = ports.get(node).map(Vec::as_slice).unwrap_or(&[]);
        if !nodes.contains(node)
            || !ps.iter().any(|p| p["name"] == port)
            || !w
                .get("capsule", node)
                .is_some_and(|c| list(&c["bindings"]).iter().any(|b| b["port"] == port))
        {
            issue(
                errors,
                "X_TEST_BINDING",
                id,
                &at,
                "fixed binding must name a bound port in the target call graph",
            );
            errors.last_mut().unwrap().nearest = nearest(port, ps.iter().map(|p| s(&p["name"])));
            continue;
        }
        if !bindings.insert((node, port)) {
            issue(
                errors,
                "X_TEST_DUPLICATE",
                id,
                &at,
                "fixed binding is declared twice",
            );
        }
    }
    for node in &nodes {
        if let Some(c) = w.get("capsule", node) {
            for b in list(&c["bindings"]) {
                if !bindings.contains(&(node.as_str(), s(&b["port"]))) {
                    issue(
                        errors,
                        "X_TEST_BINDING_MISSING",
                        id,
                        &format!("{path}.bindings"),
                        format!("missing fixed binding {node}.{}", s(&b["port"])),
                    );
                }
            }
        }
    }
    let kind = w.op(target);
    let mut triggers = BTreeSet::new();
    // The triggers run in order in one session, so none starts before the one before it.
    let start = t.get("recording").filter(|r| !r.is_null()).and_then(|r| integer(&r["at"]));
    let mut previous = start;
    for (i, input) in list(&t["triggers"]).iter().enumerate() {
        let node = s(&input["capsule"]);
        let at = format!("{path}.triggers[{i}]");
        if !nodes.contains(node)
            || !w.get("capsule", node).is_some_and(|c| {
                w.op(c)["name"] == "trigger"
                    && types::container(w, c).is_some_and(|owner| s(&owner["id"]) == root)
            })
        {
            issue(
                errors,
                "X_TEST_TRIGGER",
                id,
                &at,
                "fixed trigger must belong to the target script",
            );
            continue;
        }
        if !triggers.insert(node) {
            issue(
                errors,
                "X_TEST_DUPLICATE",
                id,
                &at,
                "fixed trigger is declared twice",
            );
        }
        // An event trigger starts its script only on an event from a capsule it names, so a run from any other is refused.
        let op = w.get("capsule", node).map(|c| w.op(c)).unwrap_or(Value::Null);
        if op["on"] == "event" && op["from"].is_array() && !list(&op["from"]).contains(&input["payload"]["capsule"]) {
            issue(
                errors,
                "X_TEST_SOURCE",
                id,
                &format!("{at}.payload.capsule"),
                format!("{node} listens only to {}", list(&op["from"]).iter().map(s).collect::<Vec<_>>().join(", ")),
            );
        }
        let time = input.get("at").filter(|at| !at.is_null());
        if let Some(time) = time {
            match start {
                None => issue(
                    errors,
                    "X_TEST_RECORDING",
                    id,
                    &format!("{at}.at"),
                    "a trigger's time requires the run recording",
                ),
                Some(start) if integer(time).is_some_and(|time| time < start) => issue(
                    errors,
                    "X_TEST_RECORDING",
                    id,
                    &format!("{at}.at"),
                    format!("trigger time {time} is before the start {start}"),
                ),
                Some(_) => {}
            }
        }
        let runs_at = time.and_then(integer).or(start);
        if let (Some(runs_at), Some(earlier)) = (runs_at, previous) {
            if start.is_some_and(|start| runs_at >= start) && runs_at < earlier {
                issue(
                    errors,
                    "X_TEST_RECORDING",
                    id,
                    &if time.is_some() { format!("{at}.at") } else { at.clone() },
                    format!("trigger time {runs_at} is before the time {earlier} of the trigger before it"),
                );
            }
        }
        if let Some(runs_at) = runs_at {
            previous = Some(previous.map_or(runs_at, |p| p.max(runs_at)));
        }
    }
    if (kind["name"] == "script" && triggers.is_empty())
        || (kind["name"] == "program" && !list(&t["triggers"]).is_empty())
    {
        issue(
            errors,
            "X_TEST_TRIGGER",
            id,
            &format!("{path}.triggers"),
            "script tests need a fixed trigger and program tests cannot fire triggers",
        );
    }
    let expect = &t["expect"];
    if expect.get("verdict").is_some()
        && (target.get("verdict").is_none() || kind["name"] != "program")
    {
        issue(
            errors,
            "X_TEST_VERDICT",
            id,
            &format!("{path}.expect.verdict"),
            "expected verdict requires a program verdict",
        );
    }
    for (variable, _) in entries(&expect["writes"]) {
        let set = nodes.iter().any(|node| {
            w.get("capsule", node).is_some_and(|c| {
                let op = w.op(c);
                op["name"] == "set" && op["variable"] == variable.as_str()
            })
        });
        if !set {
            issue(
                errors,
                "X_TEST_WRITE",
                id,
                &format!("{path}.expect.writes.{variable}"),
                format!("expected write names {variable}, which no set step in the target sets"),
            );
        }
    }
    if entries(&expect["outputs"]).next().is_none()
        && entries(&expect["writes"]).next().is_none()
        && list(&expect["exits"]).is_empty()
        && expect["error_code"].is_null()
        && expect.get("verdict").is_none()
    {
        issue(
            errors,
            "X_TEST_EXPECTATION",
            id,
            &format!("{path}.expect"),
            "test requires an output, write, exit or error expectation",
        );
    }
    for (i, r) in list(&expect["exits"]).iter().enumerate() {
        let node = s(&r["capsule"]);
        let at = format!("{path}.expect.exits[{i}]");
        if !nodes.contains(node) {
            issue(
                errors,
                "X_TEST_EXIT_MEMBER",
                id,
                &at,
                "expected exit must belong to the target component",
            );
            continue;
        }
        result(w, node, r, id, &at, errors);
        if let Some(stub) = list(&t["effects"]["responses"])
            .iter()
            .find(|x| x["capsule"] == r["capsule"])
        {
            if stub["exit"] != r["exit"] || stub["error_code"] != r["error_code"] {
                issue(
                    errors,
                    "X_TEST_STUB_RESULT",
                    id,
                    &at,
                    format!("expected exit of {node} differs from its effect stub"),
                );
            }
        }
    }
    let mut responses = BTreeSet::new();
    for (i, stub) in list(&t["effects"]["responses"]).iter().enumerate() {
        let node = s(&stub["capsule"]);
        let at = format!("{path}.effects.responses[{i}]");
        if !nodes.contains(node)
            || !w
                .get("capsule", node)
                .is_some_and(|c| ["effect", "emit"].contains(&s(&w.op(c)["name"])))
        {
            issue(
                errors,
                "X_TEST_STUB_MEMBER",
                id,
                &at,
                "stub must name an effect or emit in the target call graph",
            );
            continue;
        }
        if !responses.insert(node) {
            issue(
                errors,
                "X_TEST_DUPLICATE",
                id,
                &at,
                "effect stub is declared twice",
            );
        }
        if let Some(recorded_at) = stub.get("at").filter(|at| !at.is_null()) {
            let at_path = format!("{at}.at");
            // Only an effect's completion is recorded; an emit is answered at once and has no completion to time.
            if w.get("capsule", node).is_some_and(|c| s(&w.op(c)["name"]) != "effect") {
                issue(
                    errors,
                    "X_TEST_RECORDING",
                    id,
                    &at_path,
                    "an emit stub cannot declare a completion time (at); only an effect stub may",
                );
            } else if t.get("recording").filter(|r| !r.is_null()).is_none() {
                issue(
                    errors,
                    "X_TEST_RECORDING",
                    id,
                    &at_path,
                    "a stub completion time requires the run recording",
                );
            } else if let Some(recording) = t.get("recording").and_then(|r| integer(&r["at"])) {
                if integer(recorded_at).is_some_and(|at| at < recording) {
                    issue(
                        errors,
                        "X_TEST_RECORDING",
                        id,
                        &at_path,
                        format!("stub completion {recorded_at} is before the start {recording}"),
                    );
                }
            }
        }
        result(w, node, stub, id, &at, errors);
    }
    for node in nodes {
        if w.get("capsule", &node)
            .is_some_and(|c| ["effect", "emit"].contains(&s(&w.op(c)["name"])))
            && !responses.contains(node.as_str())
        {
            issue(
                errors,
                "X_TEST_STUB_MISSING",
                id,
                &format!("{path}.effects.responses"),
                format!("missing effect stub for {node}"),
            );
        }
    }
}
pub(super) fn trace(
    w: &World,
    schemas: &Schemas,
    ports: &types::Ports,
    t: &Value,
    cap: &str,
    path: &str,
    errors: &mut Vec<Diagnostic>,
    values: &mut types::ValueCache,
    labels: Option<&confidentiality::Labels>,
) {
    let nodes = w.component_nodes(s(&t["target"]["capsule"]));
    let older = integer(&t["world_revision"]).is_some_and(|r| r < w.revision as f64);
    for (i, step) in list(&t["steps"]).iter().enumerate() {
        let node = s(&step["capsule"]);
        let at = format!("{path}.steps[{i}]");
        let Some(c) = w.get("capsule", node) else {
            continue;
        };
        let op = w.op(c);
        if !nodes.contains(node) || op.is_null() {
            issue(
                errors,
                "X_TRACE_MEMBER",
                cap,
                &format!("{at}.capsule"),
                "trace step must belong to its target component",
            );
            continue;
        }
        if step["op"] != op["name"] {
            issue(
                errors,
                "X_TRACE_OP",
                cap,
                &format!("{at}.op"),
                "trace step op differs from the loaded snapshot",
            );
        }
        // Secret outcome and path checks belong to confidentiality. Opaque outcomes have no exit shape to check.
        if !step["exit"].is_object() && !step["error_code"].is_object() {
            let mut shape = vec![];
            result(w, node, step, cap, &at, &mut shape);
            if older && !shape.is_empty() {
                issue(
                    errors,
                    "X_TRACE_OLD_SHAPE",
                    cap,
                    &format!("{at}.exit"),
                    format!(
                        "trace must redact the outcome of {node}, whose exits have since changed"
                    ),
                );
            } else {
                errors.extend(shape);
            }
        }
        if step["log"].is_object() {
            if op["name"] != "log"
                || step["log"]["level"] != op["level"]
                || step["log"]["message_key"] != op["message_key"]
            {
                issue(
                    errors,
                    "X_TRACE_LOG",
                    cap,
                    &format!("{at}.log"),
                    "trace log differs from its log op",
                );
            }
        } else if op["name"] == "log" {
            issue(
                errors,
                "X_TRACE_LOG",
                cap,
                &format!("{at}.log"),
                "trace log step must record its level and message key",
            );
        }
        if !older {
            continue;
        } // Current port and value shapes are already checked by types.
        for (group, dir) in [("inputs", "in"), ("outputs", "out")] {
            for (name, record) in entries(&step[group]) {
                let source = &record["source"];
                let Some(origin) = w.get("capsule", s(&source["capsule"])) else {
                    continue;
                };
                let p = ports.get(node).and_then(|ps| {
                    ps.iter()
                        .find(|p| s(&p["name"]) == name && p["direction"] == dir)
                });
                let source_type = if source["kind"] == "setting" {
                    w.get("setting", s(&source["setting"]))
                        .map(|d| &d["value_type"])
                } else {
                    ports
                        .get(s(&source["capsule"]))
                        .and_then(|ps| ps.iter().find(|p| p["name"] == source["port"]))
                        .map(|p| &p["value_type"])
                };
                let shape = p
                    .zip(source_type)
                    .is_some_and(|(p, t)| types::same_type(&p["value_type"], t));
                if record["secret"] == true {
                    continue;
                }
                // A record that had to be redacted is confidentiality's to refuse, whatever its value.
                let redact = labels.is_some_and(|l| l.must_redact(origin, node, name, source));
                let mut value_errors = vec![];
                if shape && !redact && origin["secret"] != true && p.unwrap()["value_type"]["kind"] != "secret"
                {
                    types::value(
                        w,
                        schemas,
                        &p.unwrap()["value_type"],
                        &record["value"],
                        cap,
                        &format!("{at}.{group}.{name}.value"),
                        &mut value_errors,
                        values,
                    );
                }
                // Internal pattern errors never become a value mismatch or a request to redact.
                let internal = value_errors.iter().any(|e| e.code == "C_PATTERN_INTERNAL");
                if internal {
                    errors.extend(value_errors.into_iter().map(|mut e| {
                        e.phase = Phase::Acceptance;
                        e
                    }));
                } else if !shape || !value_errors.is_empty() {
                    issue(
                        errors,
                        "X_TRACE_OLD_SHAPE",
                        cap,
                        &format!("{at}.{group}.{name}"),
                        format!("trace must redact {node}.{name}, whose port has since changed"),
                    );
                }
            }
        }
    }
}
pub(super) fn check<'a>(
    w: &'a World,
    schemas: &Schemas,
    ports: &'a types::Ports,
    labels: &OnceCell<confidentiality::Labels<'a>>,
    errors: &mut Vec<Diagnostic>,
) {
    for e in w.table("capsule").values() {
        if e.value["test"].is_object() {
            test(w, ports, &e.value, &format!("{}.test", e.path), errors);
        }
    }
    let mut values = BTreeMap::new();
    // Older traces' open records need the confidentiality labels; today's never reach that check. The labels are
    // built here at most once per world and reused by confidentiality.
    let older = |t: &Value| integer(&t["world_revision"]).is_some_and(|r| r < w.revision as f64);
    let labels = (w.traces.iter().any(|e| older(&e.value))
        || w.table("capsule").values().any(|e| e.value["trace"].is_object() && older(&e.value["trace"])))
    .then(|| labels.get_or_init(|| confidentiality::labels(w, ports)));
    for e in &w.traces {
        trace(
            w,
            schemas,
            ports,
            &e.value,
            "",
            &e.path,
            errors,
            &mut values,
            labels,
        );
    }
    for (id, e) in w.table("capsule") {
        if e.value["trace"].is_object() {
            trace(
                w,
                schemas,
                ports,
                &e.value["trace"],
                id,
                &format!("{}.trace", e.path),
                errors,
                &mut values,
                labels,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn put(w: &mut World, kind: &'static str, key: &str, value: Value) {
        w.tables.get_mut(kind).unwrap().insert(
            key.into(),
            super::super::Entry {
                value,
                path: key.into(),
            },
        );
    }
    fn world() -> (World, types::Ports) {
        let mut w = World::default();
        for kind in ["capsule", "type", "op", "setting"] {
            w.tables.insert(kind, BTreeMap::new());
        }
        for (name, exits) in [
            ("script", json!([])),
            ("effect", json!(["ok", "catch", "finally"])),
            ("log", json!(["done", "catch", "finally"])),
        ] {
            put(&mut w, "op", name, json!({"name":name,"exits":exits}));
            put(&mut w, "type", name, json!({"id":name,"logic":{"op":name}}));
        }
        put(
            &mut w,
            "capsule",
            "root",
            json!({"id":"root","type":{"id":"script"}}),
        );
        put(
            &mut w,
            "capsule",
            "step",
            json!({"id":"step","type":{"id":"effect"},"home":{"capsule":"root"},"bindings":[{"port":"in"}]}),
        );
        put(
            &mut w,
            "capsule",
            "trigger",
            json!({"id":"trigger","home":{"capsule":"root"},"logic":{"op":{"name":"trigger"}}}),
        );
        let ports = BTreeMap::from([(
            "step".into(),
            vec![json!({"name":"in","direction":"in","value_type":{"kind":"bool"}})],
        )]);
        (w, ports)
    }
    fn fixed() -> Value {
        json!({"id":"test","test":{"target":{"capsule":"root"},"inputs":{},"bindings":[{"capsule":"step","port":"in","value":true}],
            "triggers":[{"capsule":"trigger","payload":{}}],"effects":{"responses":[{"capsule":"step","outputs":{},"exit":null,"error_code":"refused"}]},
            "expect":{"exits":[{"capsule":"step","exit":null,"error_code":"refused"}]}}})
    }
    #[test]
    fn fixed_controls_expectations_and_effect_stubs() {
        let (w, ports) = world();
        let c = fixed();
        let mut errors = vec![];
        test(&w, &ports, &c, "test.test", &mut errors);
        assert!(errors.is_empty(), "{errors:?}");
        let mut bad = c.clone();
        bad["test"]["bindings"] = json!([]);
        bad["test"]["triggers"] = json!([]);
        bad["test"]["effects"]["responses"] = json!([]);
        test(&w, &ports, &bad, "test.test", &mut errors);
        for code in [
            "X_TEST_BINDING_MISSING",
            "X_TEST_TRIGGER",
            "X_TEST_STUB_MISSING",
        ] {
            assert!(errors.iter().any(|e| e.code == code), "{code}");
        }
        let mut bad = c.clone();
        bad["test"]["expect"]["exits"][0]["exit"] = json!("ok");
        bad["test"]["expect"]["verdict"] = json!(true);
        bad["test"]["bindings"]
            .as_array_mut()
            .unwrap()
            .push(c["test"]["bindings"][0].clone());
        bad["test"]["triggers"]
            .as_array_mut()
            .unwrap()
            .push(c["test"]["triggers"][0].clone());
        bad["test"]["effects"]["responses"]
            .as_array_mut()
            .unwrap()
            .push(c["test"]["effects"]["responses"][0].clone());
        errors.clear();
        test(&w, &ports, &bad, "test.test", &mut errors);
        for code in ["X_TEST_DUPLICATE", "X_TEST_STUB_RESULT", "X_TEST_VERDICT"] {
            assert!(errors.iter().any(|e| e.code == code), "{code}");
        }
        let mut bad = c.clone();
        bad["test"]["expect"] = json!({});
        errors.clear();
        test(&w, &ports, &bad, "test.test", &mut errors);
        assert!(errors.iter().any(|e| e.code == "X_TEST_EXPECTATION"));
        assert!(errors
            .iter()
            .all(|e| e.capsule == "test" && !e.fix.is_empty() && e.path.starts_with("test.test")));
    }
    #[test]
    fn trace_members_ops_logs_and_older_shapes() {
        let (mut w, ports) = world();
        w.revision = 1;
        let mut doc = json!({"target":{"capsule":"root"},"world_revision":1e0,"steps":[{"capsule":"step","op":"effect","exit":"ok","error_code":null,"inputs":{},"outputs":{}}]});
        let mut e = vec![];
        let schemas = Schemas::default();
        let mut cache = BTreeMap::new();
        trace(
            &w,
            &schemas,
            &ports,
            &doc,
            "trace",
            "trace.trace",
            &mut e,
            &mut cache,
            None,
        );
        assert!(e.is_empty());
        doc["steps"][0]["exit"] = json!("absent");
        trace(
            &w,
            &schemas,
            &ports,
            &doc,
            "trace",
            "trace.trace",
            &mut e,
            &mut cache,
            None,
        );
        assert!(e
            .iter()
            .any(|e| e.code == "X_RESULT_EXIT" && !e.nearest.is_empty()));
        doc["world_revision"] = json!(0.0);
        e.clear();
        trace(
            &w,
            &schemas,
            &ports,
            &doc,
            "trace",
            "trace.trace",
            &mut e,
            &mut cache,
            None,
        );
        assert_eq!(e[0].code, "X_TRACE_OLD_SHAPE");
        doc["steps"][0]["exit"] = json!({"secret":true});
        doc["steps"][0]["error_code"] = json!({"secret":true});
        e.clear();
        trace(
            &w,
            &schemas,
            &ports,
            &doc,
            "trace",
            "trace.trace",
            &mut e,
            &mut cache,
            None,
        );
        assert!(e.is_empty());
        doc["steps"][0]["inputs"] =
            json!({"renamed":{"source":{"kind":"port","capsule":"step","port":"in"},"value":true}});
        trace(
            &w,
            &schemas,
            &ports,
            &doc,
            "trace",
            "trace.trace",
            &mut e,
            &mut cache,
            None,
        );
        assert_eq!(e[0].code, "X_TRACE_OLD_SHAPE");
        doc["steps"][0]["inputs"]["renamed"]["secret"] = json!(true);
        doc["steps"][0]["inputs"]["renamed"]
            .as_object_mut()
            .unwrap()
            .remove("value");
        e.clear();
        trace(
            &w,
            &schemas,
            &ports,
            &doc,
            "trace",
            "trace.trace",
            &mut e,
            &mut cache,
            None,
        );
        assert!(e.is_empty());
        doc["steps"][0]["inputs"] = json!({"in":{"source":{"kind":"port","capsule":"step","port":"in"},"value":"not a bool"}});
        trace(
            &w,
            &schemas,
            &ports,
            &doc,
            "trace",
            "trace.trace",
            &mut e,
            &mut cache,
            None,
        );
        assert_eq!(e[0].code, "X_TRACE_OLD_SHAPE");
        doc["steps"][0]["inputs"] = json!({});
        doc["steps"][0]["op"] = json!("log");
        doc["steps"][0]["log"] = json!({"level":"info","message_key":"x"});
        e.clear();
        trace(
            &w,
            &schemas,
            &ports,
            &doc,
            "trace",
            "trace.trace",
            &mut e,
            &mut cache,
            None,
        );
        assert!(e.iter().any(|e| e.code == "X_TRACE_OP"));
        assert!(e.iter().any(|e| e.code == "X_TRACE_LOG"));
        put(
            &mut w,
            "capsule",
            "foreign",
            json!({"id":"foreign","type":{"id":"effect"}}),
        );
        doc["steps"][0]["capsule"] = json!("foreign");
        e.clear();
        trace(
            &w,
            &schemas,
            &ports,
            &doc,
            "trace",
            "trace.trace",
            &mut e,
            &mut cache,
            None,
        );
        assert_eq!(e[0].code, "X_TRACE_MEMBER");
    }
    #[test]
    fn called_effects_and_baseline_cache_are_independent() {
        let (mut w, ports) = world();
        let mut t = fixed();
        put(&mut w, "capsule", "test", t.clone());
        let schemas = Schemas::default();
        let mut cache = Cache::default();
        let mut first = vec![];
        base(&w, &schemas, &ports, &OnceCell::new(), &mut first, &mut cache, true);
        assert!(first.is_empty());
        let mut trial = w.clone();
        put(
            &mut trial,
            "capsule",
            "call",
            json!({"id":"call","home":{"capsule":"root"},"logic":{"op":{"name":"use","component":"callee"}}}),
        );
        put(
            &mut trial,
            "capsule",
            "callee",
            json!({"id":"callee","type":{"id":"script"}}),
        );
        put(
            &mut trial,
            "capsule",
            "callee.effect",
            json!({"id":"callee.effect","home":{"capsule":"callee"},"type":{"id":"effect"}}),
        );
        let mut errors = vec![];
        check(&trial, &schemas, &ports, &OnceCell::new(), &mut errors);
        assert!(errors
            .iter()
            .any(|e| e.code == "X_TEST_STUB_MISSING" && e.message.contains("callee.effect")));
        t["test"]["effects"]["responses"]
            .as_array_mut()
            .unwrap()
            .push(json!({"capsule":"callee.effect","outputs":{},"exit":"ok","error_code":null}));
        put(&mut trial, "capsule", "test", t);
        errors.clear();
        check(&trial, &schemas, &ports, &OnceCell::new(), &mut errors);
        assert!(errors.is_empty(), "{errors:?}");
        base(&w, &schemas, &ports, &OnceCell::new(), &mut errors, &mut cache, true);
        assert!(errors.is_empty());
    }
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0013 IMP-0011
//! A script run's trace (REQ-0037, REQ-0041): each step it took, with its op, the values wired into it and out of it,
//! the recorded time it was taken at, and how it ended, written as a capsuleer/trace@1 document capc accepts. What a trace must hide comes from the image,
//! where emit wrote the checker's own confidentiality labels (REQ-0051): a value whose port, origin or source is
//! confidential is recorded redacted, with its handle where only one secret can arrive. A value that carries a secret
//! is redacted whatever the labels say, so no secret leaves the runtime through a trace.
//!
//! The trace ends at the first step whose way a secret decides (its outcome label) or that a secret reached. That step
//! is recorded with its exit, error code and outputs hidden, unless a secret reached it; every step still open when it
//! began (a loop or call around it) and every step after it are left out. What happens after a secret decision, which
//! steps run, how often, whether the run fails and what it undoes, would show which way it went, and the labels don't
//! follow a decision into a loop's later passes or a run's compensation, so the runtime stops there. Every step before
//! it ran on public decisions alone, and capc accepts a trace that leaves steps out.
//!
//! A run that a secret decided leaves that in the Session: which stateful rules it worked out and how often, the values
//! it remembered, the shared variables it set or failed to set, its throttle windows, the runs it started. The Session
//! marks all of it, and a later run that reads any of it is decided by the secret too: its trace ends at the step that
//! read it, recorded with its way hidden, and a run such a run started has no steps in its trace at all.
use crate::script::Frame;
use crate::{list, s, Image, PortKey, Refusal, Runtime, Value};
use serde_json::{json, Map, Value as Json};
use std::collections::BTreeMap;

/// One step as the run took it, before redaction: its outcome and the values it read and gave.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Traced {
    capsule: String,
    exit: Option<String>,
    code: Option<String>,
    /// Ended, or still open (a loop or call around later steps).
    done: bool,
    /// Still open when the trace ended at a secret decision inside it: its end depends on that decision.
    open_at_end: bool,
    /// The step the trace ends at.
    last: bool,
    /// Its way is hidden: it read what a run that a secret decided left behind.
    hidden: bool,
    /// Input port, the one wire's source that fed it, and the value.
    inputs: Vec<(String, PortKey, Runtime)>,
    outputs: Vec<(String, Runtime)>,
    /// The run's recorded clock reading when the step was taken (D5), when the run has a clock.
    pub(crate) at: Option<i64>,
}

impl Traced {
    /// A program's node as it was worked out: each input one wire fed with one value, each output it gave, the code it
    /// failed with, and the evaluation's recorded time. A program's nodes don't run one after another, so none ends
    /// the trace; what a secret decides or reaches is hidden by the labels as a step's is.
    pub(crate) fn node(id: &str, program: &crate::Program, read: &BTreeMap<String, Vec<Runtime>>, outs: &crate::ops::Outs, code: Option<&str>, at: Option<i64>) -> Self {
        let mut record = Self::new(id);
        record.done = true;
        record.code = code.map(Into::into);
        record.at = at;
        for (port, values) in read {
            let mut feeding = program.wires.iter().filter(|w| w.to.0 == id && w.to.1 == *port);
            if let (Some(wire), None, [value]) = (feeding.next(), feeding.next(), values.as_slice()) {
                record.inputs.push((port.clone(), wire.from.clone(), value.clone()));
            }
        }
        record.outputs = outs.iter().map(|(port, value)| (port.clone(), value.clone())).collect();
        record
    }
    /// A step as it begins. One stopped before it was taken (over a budget) keeps no inputs or outputs.
    pub(crate) fn new(id: &str) -> Self {
        Self { capsule: id.into(), exit: None, code: None, done: false, open_at_end: false, last: false, hidden: false, inputs: vec![], outputs: vec![], at: None }
    }
    /// The inputs the step read on this visit. An input is recorded only where one wire it reads feeds it and gave
    /// one value, so its source is fixed; a trace's ports need not be complete.
    pub(crate) fn read(&mut self, image: &Image, f: &Frame, id: &str, read: &BTreeMap<String, Vec<Runtime>>) {
        let wires = &image.body(&f.script).wires;
        for port in image.capsules[id].ports.iter().filter(|p| p.input) {
            let mut feeding = wires.iter().filter(|x| x.to.0 == id && x.to.1 == port.name && !crate::script::starts_own_timer(image, &x.from, id));
            if let (Some(wire), None, Some([value])) = (feeding.next(), feeding.next(), read.get(&port.name).map(Vec::as_slice)) {
                self.inputs.push((port.name.clone(), wire.from.clone(), value.clone()));
            }
        }
    }
    /// How the step ended, and the outputs it gave on this visit: those set since `mark`, so a value left from an
    /// earlier visit or pass is never recorded as this one's.
    pub(crate) fn finish(&mut self, image: &Image, f: &Frame, mark: u64, exit: Option<&str>, code: Option<&str>) {
        (self.exit, self.code, self.done) = (exit.map(Into::into), code.map(Into::into), true);
        let id = self.capsule.clone();
        for port in image.capsules[&id].ports.iter().filter(|p| !p.input) {
            if let Some(v) = f.set_since(&(id.clone(), port.name.clone()), mark) {
                self.outputs.push((port.name.clone(), v.clone()));
            }
        }
    }
}

/// A step or rule whose way a secret decides, or that a secret reached.
pub(crate) fn secret(image: &Image, id: &str) -> bool {
    let labels = &image.json["capsules"][id]["confidential"];
    labels["outcome"] == true || labels["reached"] == true
}

pub(crate) fn ended(traced: &[Traced]) -> bool {
    traced.last().is_some_and(|t| t.last)
}

/// Ends the trace at `record`: steps still open are marked so.
fn end(traced: &mut Vec<Traced>, mut record: Traced) {
    for open in traced.iter_mut().filter(|t| !t.done) {
        open.open_at_end = true;
    }
    record.last = true;
    traced.push(record);
}

/// Starts a step's record and gives its place, or None once the trace has ended at a secret decision. The first step
/// whose way a secret decides, or that a secret reached, ends it.
pub(crate) fn begin(traced: &mut Vec<Traced>, image: &Image, id: &str) -> Option<usize> {
    if ended(traced) {
        return None;
    }
    let record = Traced::new(id);
    if secret(image, id) {
        end(traced, record);
    } else {
        traced.push(record);
    }
    Some(traced.len() - 1)
}

/// A rule with no output (an emit, a use with no outputs), worked out after the step that made it due. One whose way a
/// secret decides ends the trace there, with no record of its own: whether it failed shows in what follows (the
/// failure charged to that step, its catch handler).
pub(crate) fn cut(traced: &mut Vec<Traced>, image: &Image, id: &str) {
    if ended(traced) || !secret(image, id) {
        return;
    }
    let mut record = Traced::new(id);
    (record.done, record.open_at_end) = (true, true);
    end(traced, record);
}

/// The run has read what a run that a secret decided left behind. The innermost step still open read it, directly or
/// through the values it read: its way is hidden, the steps around it are left out, and the trace ends there. With no
/// step open (a value worked out between steps, or a run such a run started), it ends before the next step.
pub(crate) fn taint(traced: &mut Vec<Traced>) {
    if ended(traced) {
        return;
    }
    let reader = traced.iter().rposition(|t| !t.done);
    for (i, open) in traced.iter_mut().enumerate().filter(|(_, t)| !t.done) {
        if Some(i) == reader {
            open.hidden = true;
        } else {
            open.open_at_end = true;
        }
    }
    let mut record = Traced::new("");
    (record.done, record.open_at_end, record.last) = (true, true, true);
    traced.push(record);
}

/// Whether a value read from `from` carries a secret, or comes from a capsule or port the labels hide.
pub(crate) fn secret_source(image: &Image, from: &PortKey, value: &Runtime) -> bool {
    let capsule = &image.json["capsules"][from.0.as_str()];
    secret(image, &from.0)
        || capsule["declaration"]["secret"] == true
        || list(&capsule["confidential"]["ports"]).iter().any(|p| p == from.1.as_str())
        || matches!(value, Runtime::Known(v) if has_secret(v))
}

/// A public rule with no output failed after `step` ended, and the failure is charged to it: its record, at `slot`,
/// ends with that code. Nothing changes once the trace has ended, so a secret rule's failure shows nowhere.
pub(crate) fn charge(traced: &mut [Traced], slot: usize, step: &str, code: &str) {
    if ended(traced) {
        return;
    }
    if let Some(record) = traced.get_mut(slot).filter(|r| r.capsule == step) {
        (record.exit, record.code) = (None, Some(code.into()));
    }
}

fn has_secret(v: &Value) -> bool {
    match v {
        Value::Secret { .. } => true,
        Value::List(items) => items.iter().any(has_secret),
        Value::Map(m) | Value::Record(m) => m.values().any(has_secret),
        Value::Optional(inner) => inner.as_deref().is_some_and(has_secret),
        Value::Union { value, .. } => has_secret(value),
        Value::Interval(i) => [&i.lo, &i.hi, &i.best].into_iter().flatten().any(has_secret),
        _ => false,
    }
}

/// The trace document of a run of `script` (a script or a machine), or an evaluation of a program, that took `steps`,
/// named `run_id`.
pub(crate) fn document(image: &Image, script: &str, steps: &[Traced], run_id: &str) -> Result<Json, Refusal> {
    crate::value::owned_text("DottedId", "run id", run_id).map_err(|e| Refusal::new("R_TRACE", e.reason))?;
    let table = if image.machines.contains_key(script) { "machines" } else if image.programs.contains_key(script) { "programs" } else { "scripts" };
    let access = &image.json[table][script]["access"];
    if !access.is_array() {
        return Err(Refusal::new("R_TRACE", format!("the image carries no access set for {script}: emit it again to trace its runs")));
    }
    let capsules = &image.json["capsules"];
    let confidential = |id: &str| &capsules[id]["confidential"];
    let hidden_port = |id: &str, port: &str| list(&confidential(id)["ports"]).iter().any(|p| p == port);
    let hidden_setting = |id: &str| list(&image.json["confidential_settings"]).iter().any(|p| p == id);
    let port_source = |capsule: &str, port: &str| json!({"kind": "port", "capsule": capsule, "port": port});
    // One port's record: redacted when the labels say so or its value carries a secret, else its value. A redacted
    // record is written whether its value is known or not, so its presence shows nothing; a public port without a
    // known value is left out. A secret port's record names its own port as source, and the one secret that can reach
    // it as its handle.
    let record = |node: &str, port: &str, source: Json, value: &Runtime| -> Option<Json> {
        let kind = image.capsules[node].ports.iter().find(|p| p.name == port).map_or("", |p| s(&p.value_type["kind"]));
        let origin = s(&source["capsule"]);
        let redact = kind == "secret"
            || matches!(value, Runtime::Known(v) if has_secret(v))
            || capsules[origin]["declaration"]["secret"] == true
            || hidden_port(node, port)
            || if source["kind"] == "setting" { hidden_setting(s(&source["setting"])) } else { hidden_port(origin, s(&source["port"])) };
        if !redact {
            let Runtime::Known(v) = value else { return None };
            return Some(json!({"secret": false, "source": source, "value": v.to_json()}));
        }
        if kind != "secret" {
            return Some(json!({"secret": true, "source": source}));
        }
        let mut out = json!({"secret": true, "source": port_source(node, port)});
        let handles = list(&confidential(node)["handles"]);
        // A handle capsule left out of the image at load gives no handle.
        let handle = handles.iter().find(|h| h["port"] == port).map(|h| s(&h["capsule"]));
        if let Some((handle, c)) = handle.and_then(|h| image.capsules.get(h).map(|c| (h, c))) {
            out["handle"] = json!({"capsule": handle, "revision": c.revision});
        }
        Some(out)
    };
    let mut out = vec![];
    for step in steps {
        let id = step.capsule.as_str();
        let labels = confidential(id);
        if step.open_at_end || labels["reached"] == true {
            continue;
        }
        let hidden = labels["outcome"] == true || step.hidden;
        let op = &image.capsules[id].op;
        let mut entry = json!({"capsule": id, "op": op["name"], "inputs": {}, "outputs": {}});
        if hidden {
            entry["exit"] = json!({"secret": true});
            entry["error_code"] = json!({"secret": true});
        } else {
            entry["exit"] = json!(step.exit);
            entry["error_code"] = json!(step.code);
        }
        // The recorded time the step was taken at (D5): the clock a run reads is the host's recording, so replay is
        // exact and the trace shows when each step happened.
        if let Some(at) = step.at {
            entry["at"] = json!(at);
        }
        if op["name"] == "log" {
            entry["log"] = json!({"level": op["level"], "message_key": op["message_key"]});
        }
        // A hidden outcome's inputs are left out too: whether they were read at all depends on how reading went.
        let mut inputs = Map::new();
        for (port, (capsule, from), value) in step.inputs.iter().filter(|_| !hidden) {
            if let Some(r) = record(id, port, port_source(capsule, from), value) {
                inputs.insert(port.clone(), r);
            }
        }
        // A hidden outcome's outputs would show it (an effect gives them only when it completes): none are recorded.
        let mut outputs = Map::new();
        for (port, value) in step.outputs.iter().filter(|_| !hidden) {
            if let Some(r) = record(id, port, port_source(id, port), value) {
                outputs.insert(port.clone(), r);
            }
        }
        entry["inputs"] = Json::Object(inputs);
        entry["outputs"] = Json::Object(outputs);
        out.push(entry);
    }
    Ok(json!({
        "schema": "capsuleer/trace@1",
        "run_id": run_id,
        "world_revision": image.json["world_revision"].as_u64().unwrap_or(0),
        "target": {"capsule": script, "revision": image.capsules[script].revision},
        "access": access,
        "steps": out,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    fn corpus() -> Image {
        Image::load(&capsule_compiler::emit(&capsule_compiler::Options::default()).unwrap()).unwrap()
    }
    fn known(b: bool) -> Runtime {
        Runtime::Known(Value::Bool(b))
    }

    #[test]
    fn a_secret_anywhere_inside_a_value_counts() {
        let secret = || Value::Secret { capsule: "k".into(), revision: 1 };
        let plain = || Value::Bool(true);
        assert!(!has_secret(&plain()));
        assert!(has_secret(&secret()));
        assert!(has_secret(&Value::List(vec![plain(), secret()])));
        let inner = Value::Map(BTreeMap::from([("b".to_string(), secret())]));
        assert!(has_secret(&Value::Record(BTreeMap::from([("a".to_string(), inner)]))));
        assert!(has_secret(&Value::Optional(Some(Box::new(secret())))));
        assert!(has_secret(&Value::Union { case: "x".into(), value: Box::new(Value::List(vec![secret()])) }));
        assert!(!has_secret(&Value::Optional(None)));
        assert!(!has_secret(&Value::List(vec![plain(), Value::Record(BTreeMap::new())])));
        assert!(!has_secret(&Value::Union { case: "x".into(), value: Box::new(plain()) }));
    }

    #[test]
    fn a_step_records_only_the_outputs_it_gave_on_this_visit() {
        let image = corpus();
        let mut f = Frame::new(&image, "alerts.on_alert", "alerts.on_alert".into(), BTreeMap::new(), &[]);
        f.stamp();
        let over = ("alerts.on_alert.over".to_string(), "out".to_string());
        f.put([(over.clone(), known(false))]);
        // A later visit that failed before giving anything: the earlier pass's value is not this one's.
        let mark = f.sets;
        let mut failed = Traced::new("alerts.on_alert.over");
        failed.finish(&image, &f, mark, None, Some("refused"));
        assert_eq!(failed.outputs, vec![]);
        f.put([(over, known(true))]);
        let mut given = Traced::new("alerts.on_alert.over");
        given.finish(&image, &f, mark, Some("next"), None);
        assert_eq!(given.outputs, vec![("out".to_string(), known(true))]);
    }

    #[test]
    fn a_hidden_outcome_gives_no_inputs_or_outputs() {
        // vault.report.post's way is the token's business. Had it completed, its outputs would say so.
        let image = corpus();
        assert_eq!(image.json["capsules"]["vault.report.post"]["confidential"]["outcome"], true);
        let mut post = Traced::new("vault.report.post");
        post.inputs = vec![("token".into(), ("vault.report.token".into(), "out".into()), Runtime::unknown("not given"))];
        post.outputs = vec![("error_code".into(), Runtime::Known(Value::Text("refused".into())))];
        (post.exit, post.done, post.last) = (Some("next".into()), true, true);
        let trace = document(&image, "vault.report", &[post], "qa.trace.hidden").unwrap();
        let step = &trace["steps"][0];
        assert_eq!((&step["inputs"], &step["outputs"]), (&json!({}), &json!({})), "{step}");
    }

    #[test]
    fn a_secret_rule_with_no_output_ends_the_trace_and_its_failure_shows_nowhere() {
        // vault.report.post stands in for an emit or use rule whose way the token decides: only its labels count.
        let image = corpus();
        let mut done = Traced::new("alerts.on_alert.start");
        (done.exit, done.done) = (Some("next".into()), true);
        let mut traced = vec![done.clone()];
        cut(&mut traced, &image, "vault.report.post");
        charge(&mut traced, 0, "alerts.on_alert.start", "refused");
        assert_eq!(begin(&mut traced, &image, "alerts.on_alert.over"), None);
        let trace = document(&image, "alerts.on_alert", &traced, "qa.trace.cut").unwrap();
        let recorded: Vec<&Json> = trace["steps"].as_array().unwrap().iter().map(|s| &s["capsule"]).collect();
        assert_eq!(recorded, [&json!("alerts.on_alert.start")]);
        assert_eq!((&trace["steps"][0]["exit"], &trace["steps"][0]["error_code"]), (&json!("next"), &Json::Null));
        // A public rule's failure is the step's, as its catch edge sees it.
        let mut traced = vec![done];
        cut(&mut traced, &image, "alerts.on_alert.over");
        charge(&mut traced, 0, "alerts.on_alert.start", "refused");
        assert_eq!((traced.len(), traced[0].exit.as_deref(), traced[0].code.as_deref()), (1, None, Some("refused")));
    }

    #[test]
    fn a_step_records_the_value_it_read_not_what_its_source_holds_now() {
        let image = corpus();
        let mut f = Frame::new(&image, "alerts.on_alert", "alerts.on_alert".into(), BTreeMap::new(), &[]);
        f.stamp();
        // The source has moved on since (a stateful read takes an earlier run's value), so only the read counts.
        f.put([(("alerts.on_alert.over".to_string(), "out".to_string()), known(true))]);
        let mut big = Traced::new("alerts.on_alert.big");
        big.read(&image, &f, "alerts.on_alert.big", &BTreeMap::from([("when".to_string(), vec![known(false)])]));
        let source = ("alerts.on_alert.over".to_string(), "out".to_string());
        assert_eq!(big.inputs, vec![("when".to_string(), source, known(false))]);
        // Two values read on one port have no single source to name: the port is left out.
        let mut both = Traced::new("alerts.on_alert.big");
        both.read(&image, &f, "alerts.on_alert.big", &BTreeMap::from([("when".to_string(), vec![known(false), known(true)])]));
        assert_eq!(both.inputs, vec![]);
    }
}

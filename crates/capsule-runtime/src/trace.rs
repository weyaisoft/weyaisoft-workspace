// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0037 REQ-0041 REQ-0051 ARC-0013 IMP-0011
//! A script run's trace (REQ-0037, REQ-0041): each step it took, with its op, the values wired into it and out of it,
//! and how it ended, written as a capsuleer/trace@1 document capc accepts. What a trace must hide comes from the image,
//! where emit wrote the checker's own confidentiality labels (REQ-0051): a value whose port, origin or source is
//! confidential is recorded redacted, with its handle where only one secret can arrive; a step whose way was decided by
//! a secret has its outcome redacted and is recorded once; a step reached through such an outcome is left out. A value
//! that carries a secret is redacted whatever the labels say, so no secret leaves the runtime through a trace.
use crate::script::Frame;
use crate::{list, s, Image, PortKey, Refusal, Runtime, Value};
use serde_json::{json, Map, Value as Json};
use std::collections::BTreeSet;

/// One step as the run took it, before redaction: its outcome and the values it read and gave.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Traced {
    capsule: String,
    exit: Option<String>,
    code: Option<String>,
    /// Input port, the one wire's source that fed it, and the value.
    inputs: Vec<(String, PortKey, Runtime)>,
    outputs: Vec<(String, Runtime)>,
}

impl Traced {
    /// A step's record once it has ended. A step stopped before it was taken (over a budget) read and gave nothing. An
    /// input is recorded only where one wire feeds it, so its source is fixed; a trace's ports need not be complete.
    pub(crate) fn of(image: &Image, f: &Frame, id: &str, taken: bool, exit: Option<&str>, code: Option<&str>) -> Self {
        let (mut inputs, mut outputs) = (vec![], vec![]);
        if taken {
            let wires = &image.body(&f.script).wires;
            for port in image.capsules[id].ports.iter() {
                if !port.input {
                    if let Some(v) = f.values.get(&(id.to_string(), port.name.clone())) {
                        outputs.push((port.name.clone(), v.clone()));
                    }
                    continue;
                }
                let mut feeding = wires.iter().filter(|x| x.to.0 == id && x.to.1 == port.name);
                if let (Some(wire), None) = (feeding.next(), feeding.next()) {
                    let value = if wire.from.0 == f.script { f.interface.get(&wire.from.1) } else { f.values.get(&wire.from) };
                    if let Some(v) = value {
                        inputs.push((port.name.clone(), wire.from.clone(), v.clone()));
                    }
                }
            }
        }
        Self { capsule: id.into(), exit: exit.map(Into::into), code: code.map(Into::into), inputs, outputs }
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

/// The trace document of a run of `script` that took `steps`, named `run_id`.
pub(crate) fn document(image: &Image, script: &str, steps: &[Traced], run_id: &str) -> Result<Json, Refusal> {
    crate::value::owned_text("DottedId", "run id", run_id).map_err(|e| Refusal::new("R_TRACE", e.reason))?;
    let access = &image.json["scripts"][script]["access"];
    if !access.is_array() {
        return Err(Refusal::new("R_TRACE", format!("the image carries no access set for {script}: emit it again to trace its runs")));
    }
    let capsules = &image.json["capsules"];
    let confidential = |id: &str| &capsules[id]["confidential"];
    let hidden_port = |id: &str, port: &str| list(&confidential(id)["ports"]).iter().any(|p| p == port);
    let hidden_setting = |id: &str| list(&image.json["confidential_settings"]).iter().any(|p| p == id);
    let port_source = |capsule: &str, port: &str| json!({"kind": "port", "capsule": capsule, "port": port});
    // One port's record: redacted when the labels say so or its value carries a secret, else its value. A secret
    // port's record names its own port as source, and the one secret that can reach it as its handle.
    let record = |node: &str, port: &str, source: Json, value: &Runtime| -> Option<Json> {
        let Runtime::Known(v) = value else { return None };
        let kind = image.capsules[node].ports.iter().find(|p| p.name == port).map_or("", |p| s(&p.value_type["kind"]));
        let origin = s(&source["capsule"]);
        let redact = kind == "secret"
            || has_secret(v)
            || capsules[origin]["declaration"]["secret"] == true
            || hidden_port(node, port)
            || if source["kind"] == "setting" { hidden_setting(s(&source["setting"])) } else { hidden_port(origin, s(&source["port"])) };
        if !redact {
            return Some(json!({"secret": false, "source": source, "value": v.to_json()}));
        }
        if kind != "secret" {
            return Some(json!({"secret": true, "source": source}));
        }
        let mut out = json!({"secret": true, "source": port_source(node, port)});
        let handles = list(&confidential(node)["handles"]);
        if let Some(handle) = handles.iter().find(|h| h["port"] == port).map(|h| s(&h["capsule"])) {
            out["handle"] = json!({"capsule": handle, "revision": image.capsules[handle].revision});
        }
        Some(out)
    };
    let mut decided = BTreeSet::new();
    let mut out = vec![];
    for step in steps {
        let id = step.capsule.as_str();
        let labels = confidential(id);
        if labels["reached"] == true || (labels["outcome"] == true && !decided.insert(id)) {
            continue;
        }
        let op = &image.capsules[id].op;
        let mut entry = json!({"capsule": id, "op": op["name"], "inputs": {}, "outputs": {}});
        if labels["outcome"] == true {
            entry["exit"] = json!({"secret": true});
            entry["error_code"] = json!({"secret": true});
        } else {
            entry["exit"] = json!(step.exit);
            entry["error_code"] = json!(step.code);
        }
        if op["name"] == "log" {
            entry["log"] = json!({"level": op["level"], "message_key": op["message_key"]});
        }
        let mut inputs = Map::new();
        for (port, (capsule, from), value) in &step.inputs {
            if let Some(r) = record(id, port, port_source(capsule, from), value) {
                inputs.insert(port.clone(), r);
            }
        }
        let mut outputs = Map::new();
        for (port, value) in &step.outputs {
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

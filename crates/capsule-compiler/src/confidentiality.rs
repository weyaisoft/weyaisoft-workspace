// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Confidentiality, validate.mjs's last rules: the program-counter label through data and control flow
//! (`confidentiality` and `machineDecision`), secret effect reachability per use from the types phase's `secret_flow`
//! and its per-component summaries, and redaction of trace outcomes, paths and values. Today's trace records' secret
//! metadata stays with types (`secret_record`); older traces' records are judged here by the same helper.
use super::{nearest, types, World, EVENT_WAITS};
use crate::{entries, integer, list, s, Diagnostic, Phase};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// A button trigger is the press gesture on its capsule (validate.mjs's PRESS).
const PRESS: &str = "gesture.press";
/// The event a change trigger hears.
const CHANGED: &str = "state.changed";
/// The components whose outputs retain every member's confidentiality.
const COMPONENTS: &[&str] = &["program", "script", "state_machine"];
fn issue(
    errors: &mut Vec<Diagnostic>,
    code: &'static str,
    cap: &str,
    path: &str,
    message: impl Into<String>,
) {
    let mut d = Diagnostic::new(Phase::Confidentiality, code, cap, path, message);
    d.fix = match code {
        "C_SECRET_EFFECT" => "List the action among the secret's effects, or give the effect a secret that lists it.",
        "C_SECRET_RECORD" => "Name a secret's handle and source only where exactly one secret can arrive; otherwise omit the handle and name the record's own port.",
        "C_TRACE_PATH" => "Drop the steps reached through a redacted outcome, and record a confidential decision only once.",
        "C_TRACE_OUTCOME" => "Redact the step's exit and error_code together.",
        _ => "Redact the record: a secret or secret-derived value is recorded as {\"secret\": true}.",
    }
    .into();
    errors.push(d);
}
#[derive(Default)]
pub(super) struct Cache {
    previous: Option<(u64, Vec<Diagnostic>)>,
}
pub(super) fn base(
    w: &World,
    ports: &types::Ports,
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
    check(w, ports, &mut e);
    if unchanged {
        cache.previous = Some((w.revision, e.clone()));
    }
    errors.extend(e);
}
/// The event an op's payload ports come from: validate.mjs's eventOf.
fn event_of(o: &Value) -> Option<String> {
    let name = s(&o["name"]);
    let event = if name == "emit" || EVENT_WAITS.contains(&name) {
        s(&o["event"])
    } else if o["on"] == "event" {
        s(&o["ref"])
    } else if o["on"] == "button" {
        PRESS
    } else if o["on"] == "change" {
        CHANGED
    } else {
        ""
    };
    (!event.is_empty()).then(|| event.to_string())
}
fn key(parts: &[&str]) -> String {
    parts.join("\u{0}")
}
fn port(id: &str, name: &str) -> String {
    key(&["port", id, name])
}
fn pc(id: &str) -> String {
    key(&["pc", id])
}
fn decision(id: &str) -> String {
    key(&["decision", id])
}
fn term(id: &str) -> String {
    key(&["term", id])
}
fn setting(id: &str) -> String {
    key(&["setting", id])
}
fn state(id: &str, field: &str) -> String {
    key(&["state", id, field])
}
fn capsule(id: &str) -> String {
    key(&["capsule", id])
}
/// Which nodes are confidential: validate.mjs's one monotone dataflow. No operation declassifies its inputs; anything
/// unresolved is secret.
pub(super) struct Labels {
    hidden: HashSet<String>,
}
impl Labels {
    pub(super) fn port(&self, id: &str, name: &str) -> bool {
        self.hidden.contains(&port(id, name))
    }
    pub(super) fn setting(&self, id: &str) -> bool {
        self.hidden.contains(&setting(id))
    }
    pub(super) fn outcome(&self, id: &str) -> bool {
        self.hidden.contains(&decision(id))
    }
    pub(super) fn reached(&self, id: &str) -> bool {
        self.hidden.contains(&pc(id))
    }
    /// Whether a trace record at `node`.`name`, coming from `origin` by `source`, must be redacted: its origin is
    /// secret, or its port or source is confidential. Acceptance asks it too, so an older record that had to be
    /// redacted is refused for that alone, not as a changed port shape.
    pub(super) fn must_redact(&self, origin: &Value, node: &str, name: &str, source: &Value) -> bool {
        origin["secret"] == true
            || self.port(node, name)
            || if source["kind"] == "setting" {
                self.setting(s(&source["setting"]))
            } else {
                self.port(s(&source["capsule"]), s(&source["port"]))
            }
    }
}
pub(super) fn labels(w: &World, ports: &types::Ports) -> Labels {
    let mut edges: HashMap<String, HashSet<String>> = HashMap::new();
    let mut marks: Vec<String> = vec![];
    let mut connect = |from: String, to: String| {
        edges.entry(from).or_default().insert(to);
    };
    let none = vec![];
    let ports_of = |id: &str| ports.get(id).unwrap_or(&none);
    let names = |id: &str, direction: &str| -> Vec<String> {
        ports_of(id)
            .iter()
            .filter(|p| direction.is_empty() || p["direction"] == direction)
            .map(|p| port(id, s(&p["name"])))
            .collect()
    };
    let op_name = |id: &str| w.get("capsule", id).map(|c| w.op(c)["name"].clone()).unwrap_or(Value::Null);
    let source_of = |o: &Value| w.get("op", s(&o["name"])).map(|d| d["ports_from"]["source"].clone()).unwrap_or(Value::Null);
    for (id, e) in w.table("setting") {
        if e.value["secret"] == true {
            marks.push(setting(id));
        }
    }
    for e in &w.values {
        if e.value["secret"] == true {
            marks.push(setting(s(&e.value["setting"])));
        }
    }
    // A context binding reading event.<field> reads it from every receiver (trigger or wait) of its component.
    let mut receivers: BTreeMap<&str, Vec<(&str, Value)>> = BTreeMap::new();
    for (id, e) in w.table("capsule") {
        let o = w.op(&e.value);
        if o["name"] == "trigger" || EVENT_WAITS.contains(&s(&o["name"])) {
            if let Some(owner) = types::container(w, &e.value) {
                receivers.entry(s(&owner["id"])).or_default().push((id, o));
            }
        }
    }
    for (id, e) in w.table("capsule") {
        let c = &e.value;
        let o = w.op(c);
        let owner = types::container(w, c);
        let all = names(id, "");
        let (inputs, outputs) = (names(id, "in"), names(id, "out"));
        if c["secret"] == true {
            marks.push(capsule(id));
        }
        connect(pc(id), capsule(id));
        for p in &all {
            connect(capsule(id), p.clone());
        }
        for from in [capsule(id), term(id)].into_iter().chain(inputs.iter().cloned()) {
            connect(from, decision(id));
        }
        for f in list(&c["flow"]) {
            connect(decision(s(&f["from"])), pc(s(&f["to"])));
        }
        if let Some(fields) = c["state_fields"].as_object() {
            for field in fields.keys() {
                connect(capsule(id), state(id, field));
            }
        }
        let declared = w.get("type", s(&c["type"]["id"])).map(|t| list(&t["ports"])).unwrap_or(&[]);
        for p in declared.iter().chain(list(&c["ports"])) {
            if p["secret"] == true {
                marks.push(port(id, s(&p["name"])));
            }
        }
        for p in ports_of(id) {
            if p["value_type"]["kind"] == "secret" {
                marks.push(port(id, s(&p["name"]))); // Secret by its type.
            }
        }
        for b in list(&c["bindings"]) {
            let to = port(id, s(&b["port"]));
            let (kind, reference) = (s(&b["source"]["kind"]), s(&b["source"]["ref"]));
            let mut sources = vec![];
            if kind == "setting" && w.get("setting", reference).is_some() {
                sources.push(setting(reference));
            } else if kind == "variable" && op_name(reference) == "variable" {
                sources.push(port(reference, "value"));
            } else if kind == "context" {
                if let Some(owner) = owner {
                    let owner_id = s(&owner["id"]);
                    if let Some(field) = reference.strip_prefix("event.") {
                        for (receiver, ro) in receivers.get(owner_id).into_iter().flatten() {
                            let declared = event_of(ro)
                                .and_then(|event| w.get("event", &event))
                                .is_some_and(|event| list(&event["payload"]).iter().any(|p| p["name"] == field));
                            if declared {
                                sources.push(port(receiver, field));
                            } else {
                                marks.push(to.clone()); // Every possible receiving path must declare this value.
                            }
                        }
                    } else if ports_of(owner_id).iter().any(|p| p["direction"] == "in" && p["name"] == reference) {
                        sources = names(owner_id, "in");
                    }
                }
            }
            if sources.is_empty() {
                marks.push(to); // An unrecognised or unresolved source is confidential, never implicitly public.
            } else {
                for from in sources {
                    connect(from, to.clone());
                }
            }
        }
        for wire in list(&c["wires"]) {
            connect(
                port(s(&wire["from"]["capsule"]), s(&wire["from"]["port"])),
                port(s(&wire["to"]["capsule"]), s(&wire["to"]["port"])),
            );
        }
        if !o["name"].is_string() {
            continue;
        }
        let name = s(&o["name"]);
        let from = source_of(&o);
        if let Some(owner) = owner {
            if name != "variable" {
                connect(pc(s(&owner["id"])), pc(id));
                connect(decision(id), term(s(&owner["id"])));
            }
        }
        if c["machine"].is_object() {
            // One decision node per machine: guards and events lead to it, and it leads to every action's pc.
            let node = key(&["machine", id]);
            for t in list(&c["machine"]["transitions"]) {
                if t["guard"].is_object() {
                    connect(port(s(&t["guard"]["capsule"]), s(&t["guard"]["port"])), node.clone());
                }
                connect(key(&["fired", "event", s(&t["event"])]), node.clone());
            }
            for st in list(&c["machine"]["states"]) {
                for action in list(&st["entry"]).iter().chain(list(&st["exit"])) {
                    connect(node.clone(), pc(s(action)));
                }
            }
        }
        let event = event_of(&o);
        if name == "emit" && !s(&o["event"]).is_empty() {
            let fired = key(&["fired", "event", s(&o["event"])]);
            connect(pc(id), fired.clone());
            connect(port(id, "when"), fired);
        } else if let Some(event) = event.as_deref().filter(|_| from == "event") {
            connect(key(&["fired", "event", event]), pc(id));
        }
        if name == "set" {
            connect(pc(id), key(&["fired", "variable", s(&o["variable"])]));
        }
        if name == "state_set" {
            connect(pc(id), key(&["fired", "state", s(&o["capsule"]), s(&o["field"])]));
        }
        let changed = if o["source"] == "variable" {
            key(&["fired", "variable", s(&o["ref"])])
        } else {
            key(&["fired", "state", s(&o["ref"]), s(&o["field"])])
        };
        if name == "trigger" && o["on"] == "change" {
            connect(changed, pc(id));
        }
        // Includes record/list constructors and projections, selectors, transforms and stateful ops.
        for a in &inputs {
            for b in &outputs {
                connect(a.clone(), b.clone());
            }
        }
        if name == "set" {
            connect(port(id, "value"), port(s(&o["variable"]), "value"));
        }
        if name == "state_set" {
            connect(port(id, "value"), state(s(&o["capsule"]), s(&o["field"])));
        }
        if name == "state_get" {
            connect(state(s(&o["capsule"]), s(&o["field"])), port(id, "out"));
        }
        if let Some(owner) = owner {
            let owner_id = s(&owner["id"]);
            if from == "script_outputs" {
                for p in ports_of(id) {
                    connect(port(id, s(&p["name"])), port(owner_id, s(&p["name"])));
                }
            }
            // Components conservatively retain confidentiality from every internal value, including returns.
            if COMPONENTS.contains(&s(&w.op(owner)["name"])) {
                for a in &all {
                    for b in names(owner_id, "out") {
                        connect(a.clone(), b);
                    }
                }
            }
        }
        if let Some(component) = w.get("capsule", s(&o["component"])) {
            let cid = s(&component["id"]);
            for a in &inputs {
                for b in names(cid, "in") {
                    connect(a.clone(), b);
                }
            }
            for a in names(cid, "out") {
                for b in &outputs {
                    connect(a.clone(), b.clone());
                }
            }
            connect(capsule(cid), capsule(id));
            connect(pc(id), pc(cid));
            connect(term(cid), decision(id));
        }
        if let Some(event) = event.as_deref().filter(|_| from == "event") {
            let node = key(&["event", event]);
            if name == "emit" {
                for a in &inputs {
                    connect(a.clone(), node.clone());
                }
            } else {
                for b in &outputs {
                    connect(node.clone(), b.clone());
                }
            }
        }
        if name == "trigger" && o["on"] == "change" {
            let watched = if o["source"] == "variable" {
                port(s(&o["ref"]), "value")
            } else {
                state(s(&o["ref"]), s(&o["field"]))
            };
            for b in &outputs {
                connect(watched.clone(), b.clone());
            }
        }
    }
    let mut hidden = HashSet::new();
    let mut pending = vec![];
    for m in marks {
        if hidden.insert(m.clone()) {
            pending.push(m);
        }
    }
    while let Some(node) = pending.pop() {
        for to in edges.get(&node).into_iter().flatten() {
            if hidden.insert(to.clone()) {
                pending.push(to.clone());
            }
        }
    }
    Labels { hidden }
}
pub(super) fn check(w: &World, ports: &types::Ports, errors: &mut Vec<Diagnostic>) {
    let labels = labels(w, ports);
    // A secret's handle reaches only the effects its secret capsule lists, judged per use (types' secret_flow).
    let flow = types::secret_flow(w, ports);
    let none = vec![];
    let ports_of = |id: &str| ports.get(id).unwrap_or(&none);
    for (id, e) in w.table("capsule") {
        let o = w.op(&e.value);
        if o["name"] != "effect" {
            continue;
        }
        for p in ports_of(id) {
            if p["direction"] != "in" || p["value_type"]["kind"] != "secret" {
                continue;
            }
            for secret in flow.get(&(id.clone(), s(&p["name"]).to_string())).into_iter().flatten() {
                let listed = w.get("capsule", secret).map(|c| w.op(c)["effects"].clone()).unwrap_or(Value::Null);
                if !list(&listed).iter().any(|a| *a == o["action"]) {
                    issue(
                        errors,
                        "C_SECRET_EFFECT",
                        id,
                        &format!("{}.logic.op.action", e.path),
                        format!(
                            "secret {secret} reaches effect action {} ({}), which isn't among the effects it lists",
                            s(&o["action"]),
                            s(&p["name"])
                        ),
                    );
                    errors.last_mut().unwrap().nearest = nearest(s(&o["action"]), list(&listed).iter().map(s));
                }
            }
        }
    }
    let traces = w.traces.iter().map(|e| (&e.value, e.path.clone(), String::new())).chain(
        w.table("capsule")
            .iter()
            .filter(|(_, e)| e.value["trace"].is_object())
            .map(|(id, e)| (&e.value["trace"], format!("{}.trace", e.path), id.clone())),
    );
    for (t, path, cap) in traces {
        trace(w, ports, &labels, &flow, t, &cap, &path, errors);
    }
}
#[allow(clippy::too_many_arguments)]
fn trace(
    w: &World,
    ports: &types::Ports,
    labels: &Labels,
    flow: &BTreeMap<types::PortKey, BTreeSet<String>>,
    t: &Value,
    cap: &str,
    path: &str,
    errors: &mut Vec<Diagnostic>,
) {
    let older = integer(&t["world_revision"]).is_some_and(|r| r < w.revision as f64);
    let nodes = w.component_nodes(s(&t["target"]["capsule"]));
    let access: BTreeSet<&str> = list(&t["access"]).iter().map(s).collect();
    let none = vec![];
    let ports_of = |id: &str| ports.get(id).unwrap_or(&none);
    let mut decided = BTreeSet::new();
    for (i, step) in list(&t["steps"]).iter().enumerate() {
        let node = s(&step["capsule"]);
        let at = format!("{path}.steps[{i}]");
        let Some(c) = w.get("capsule", node) else {
            continue;
        };
        // An older trace's records go through the same secret-metadata rule as today's (types), with its revision
        // relaxation; one whose provenance no longer resolves names no handle and only its own port. Unresolved
        // provenance near a secret was already refused by types.
        if older {
            for (group, dir) in [("inputs", "in"), ("outputs", "out")] {
                for (name, record) in entries(&step[group]) {
                    let p = ports_of(node).iter().find(|p| s(&p["name"]) == name && p["direction"] == dir);
                    let source = &record["source"];
                    let source_type = if source["kind"] == "setting" {
                        w.get("setting", s(&source["setting"])).map(|d| &d["value_type"])
                    } else {
                        ports_of(s(&source["capsule"])).iter().find(|p| p["name"] == source["port"]).map(|p| &p["value_type"])
                    };
                    let resolved = p.zip(source_type).is_some_and(|(p, t)| types::same_type(&p["value_type"], t));
                    let arriving = flow.get(&(node.to_string(), name.to_string())).cloned().unwrap_or_default();
                    for problem in types::secret_record(w, record, p.filter(|_| resolved), node, name, &arriving, true) {
                        issue(errors, "C_SECRET_RECORD", cap, &format!("{at}.{group}.{name}"), problem);
                    }
                }
            }
        }
        let op = w.op(c);
        if !nodes.contains(node) || op.is_null() {
            continue; // Not a member of the target: acceptance refuses it.
        }
        // Which way a step went is as confidential as what decided it: its outcome is recorded redacted, and a step
        // reached through a confidential outcome isn't recorded at all, since its presence would show the way.
        if labels.reached(node) {
            issue(errors, "C_TRACE_PATH", cap, &format!("{at}.capsule"), format!("trace must not record {node}, reached through a redacted outcome"));
        }
        // A step deciding on a confidential value is recorded at most once: another visit is reached through it.
        if labels.outcome(node) && !decided.insert(node) {
            issue(errors, "C_TRACE_PATH", cap, &format!("{at}.capsule"), format!("trace must not record {node} again, reached through its own redacted outcome"));
        }
        if step["exit"].is_object() != step["error_code"].is_object() {
            issue(errors, "C_TRACE_OUTCOME", cap, &format!("{at}.exit"), "trace redacts an outcome whole: its exit and error_code together");
        } else if !step["exit"].is_object() && labels.outcome(node) {
            issue(errors, "C_TRACE_OUTCOME", cap, &format!("{at}.exit"), "trace must redact a secret or derived outcome");
        }
        for (group, dir) in [("inputs", "in"), ("outputs", "out")] {
            for (name, record) in entries(&step[group]) {
                let source = &record["source"];
                let Some(origin) = w.get("capsule", s(&source["capsule"])) else {
                    continue;
                };
                if !access.contains(s(&source["capsule"])) {
                    continue; // Policy refuses a source outside access.
                }
                let p = ports_of(node).iter().find(|p| s(&p["name"]) == name && p["direction"] == dir);
                let source_type = if source["kind"] == "setting" {
                    w.get("setting", s(&source["setting"])).map(|d| &d["value_type"])
                } else {
                    ports_of(s(&source["capsule"])).iter().find(|p| p["name"] == source["port"]).map(|p| &p["value_type"])
                };
                if !p.zip(source_type).is_some_and(|(p, t)| types::same_type(&p["value_type"], t)) {
                    continue; // A shape that doesn't hold is types' or acceptance's.
                }
                if labels.must_redact(origin, node, name, source) && record["secret"] != true {
                    issue(errors, "C_TRACE_VALUE", cap, &format!("{at}.{group}.{name}"), "trace must redact a secret or derived value");
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mirrored_reference_constants() {
        // Each constant equals validate.mjs's in both directions: a text built from the native value must occur in the
        // reference's own code, so an entry added or dropped on either side fails.
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
        let reference = std::fs::read_to_string(root.join("validate.mjs")).unwrap();
        let body = |name: &str| {
            let start = reference.find(&format!("\nfunction {name}(")).unwrap();
            let end = reference[start + 1..].find("\nfunction ").map_or(reference.len(), |e| start + 1 + e);
            reference[start..end].to_string()
        };
        assert!(reference.lines().any(|line| line.trim() == format!("const PRESS = '{PRESS}'")));
        assert!(body("eventOf").contains(&format!("o.on === 'button' ? PRESS : o.on === 'change' ? '{CHANGED}' : null")));
        let kinds = COMPONENTS.iter().map(|k| format!("'{k}'")).collect::<Vec<_>>().join(", ");
        assert!(body("confidentiality").contains(&format!("if (owner && [{kinds}].includes(effectiveOp(world, owner)?.name))")));
        assert_eq!(body("confidentiality").matches("].includes(effectiveOp(world, owner)?.name)").count(), 1);
        // EVENT_WAITS is shared with types and checked both ways there (mirrored_reference_tables).
        assert!(body("confidentiality").contains("EVENT_WAITS.has(effectiveOp(world, x)?.name)"));
    }
}

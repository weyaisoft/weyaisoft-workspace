// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Confidentiality, validate.mjs's last rules: the program-counter label through data and control flow
//! (`confidentiality` and `machineDecision`), secret effect reachability per use from the provenance the types phase
//! computed (`secret_flow` and its per-component summaries), and redaction of trace outcomes, paths and values. Today's
//! trace records' secret metadata stays with types (`secret_record`); older traces' records are judged here by the
//! same helper.
use super::{nearest, types, World, EVENT_WAITS};
use crate::{entries, integer, list, s, Diagnostic, Phase};
use serde_json::Value;
use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// A button trigger is the press gesture on its capsule (validate.mjs's PRESS).
const PRESS: &str = "gesture.press";
/// The event a change trigger hears.
const CHANGED: &str = "state.changed";
/// The components whose outputs retain every member's confidentiality.
const COMPONENTS: &[&str] = &["program", "script", "state_machine"];
static NULL: Value = Value::Null;
static NO_PORTS: Vec<Value> = Vec::new();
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
pub(super) fn base<'a>(
    w: &'a World,
    typed: &'a types::Typed,
    labels: &OnceCell<Labels<'a>>,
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
    check(w, typed, labels, &mut e);
    if unchanged {
        cache.previous = Some((w.revision, e.clone()));
    }
    errors.extend(e);
}
/// A capsule's effective op, borrowed: its own, or the name of one its type gives it (resolve's `op`, without copying).
fn op_of<'a>(w: &'a World, c: &'a Value) -> (&'a str, &'a Value) {
    let own = &c["logic"]["op"];
    if own.is_object() {
        (s(&own["name"]), own)
    } else {
        let inherited = w.get("type", s(&c["type"]["id"])).and_then(|t| t["logic"]["op"].as_str());
        (inherited.unwrap_or(""), &NULL)
    }
}
/// The event an op's payload ports come from: validate.mjs's eventOf.
pub(super) fn event_of<'a>(name: &str, o: &'a Value) -> Option<&'a str> {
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
    (!event.is_empty()).then_some(event)
}
/// A node of the dataflow: its kind and up to two names, borrowed from the world.
type Node<'a> = (&'static str, &'a str, &'a str);
fn port<'a>(id: &'a str, name: &'a str) -> Node<'a> {
    ("port", id, name)
}
fn pc(id: &str) -> Node<'_> {
    ("pc", id, "")
}
fn decision(id: &str) -> Node<'_> {
    ("decision", id, "")
}
fn term(id: &str) -> Node<'_> {
    ("term", id, "")
}
fn setting(id: &str) -> Node<'_> {
    ("setting", id, "")
}
fn capsule(id: &str) -> Node<'_> {
    ("capsule", id, "")
}
fn state<'a>(id: &'a str, field: &'a str) -> Node<'a> {
    ("state", id, field)
}
/// Nodes numbered as they are first named, with their successors: no node or edge copies a name.
#[derive(Default)]
struct Graph<'a> {
    index: HashMap<Node<'a>, u32>,
    edges: Vec<Vec<u32>>,
    marks: Vec<u32>,
}
impl<'a> Graph<'a> {
    fn node(&mut self, n: Node<'a>) -> u32 {
        let Graph { index, edges, .. } = self;
        *index.entry(n).or_insert_with(|| {
            edges.push(vec![]);
            edges.len() as u32 - 1
        })
    }
    fn connect(&mut self, from: Node<'a>, to: Node<'a>) {
        let (a, b) = (self.node(from), self.node(to));
        self.edges[a as usize].push(b);
    }
    fn across(&mut self, from: &[Node<'a>], to: &[Node<'a>]) {
        for a in from {
            for b in to {
                self.connect(*a, *b);
            }
        }
    }
    fn mark(&mut self, n: Node<'a>) {
        let i = self.node(n);
        self.marks.push(i);
    }
}
/// Which nodes are confidential: validate.mjs's one monotone dataflow. No operation declassifies its inputs; anything
/// unresolved is secret. Built once per world and shared by acceptance and confidentiality.
pub(super) struct Labels<'a> {
    index: HashMap<Node<'a>, u32>,
    hidden: Vec<bool>,
}
impl Labels<'_> {
    fn hidden(&self, n: Node<'_>) -> bool {
        let index: &HashMap<Node<'_>, u32> = &self.index;
        index.get(&n).is_some_and(|i| self.hidden[*i as usize])
    }
    pub(super) fn port(&self, id: &str, name: &str) -> bool {
        self.hidden(port(id, name))
    }
    pub(super) fn setting(&self, id: &str) -> bool {
        self.hidden(setting(id))
    }
    pub(super) fn outcome(&self, id: &str) -> bool {
        self.hidden(decision(id))
    }
    pub(super) fn reached(&self, id: &str) -> bool {
        self.hidden(pc(id))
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
pub(super) fn labels<'a>(w: &'a World, ports: &'a types::Ports) -> Labels<'a> {
    let mut g = Graph::default();
    let ports_of = |id: &str| ports.get(id).unwrap_or(&NO_PORTS);
    let names = |id: &'a str, direction: &str| -> Vec<Node<'a>> {
        ports.get(id)
            .unwrap_or(&NO_PORTS)
            .iter()
            .filter(|p| direction.is_empty() || p["direction"] == direction)
            .map(|p| port(id, s(&p["name"])))
            .collect()
    };
    for (id, e) in w.table("setting") {
        if e.value["secret"] == true {
            g.mark(setting(id));
        }
    }
    for e in &w.values {
        if e.value["secret"] == true {
            g.mark(setting(s(&e.value["setting"])));
        }
    }
    // A context binding reading event.<field> reads it from every receiver (trigger or wait) of its component.
    let mut receivers: BTreeMap<&str, Vec<(&str, Option<&str>)>> = BTreeMap::new();
    for (id, e) in w.table("capsule") {
        let (name, o) = op_of(w, &e.value);
        if name == "trigger" || EVENT_WAITS.contains(&name) {
            if let Some(owner) = types::container(w, &e.value) {
                receivers.entry(s(&owner["id"])).or_default().push((id, event_of(name, o)));
            }
        }
    }
    for (id, e) in w.table("capsule") {
        let c = &e.value;
        let (name, o) = op_of(w, c);
        let owner = types::container(w, c);
        let all = names(id, "");
        let (inputs, outputs) = (names(id, "in"), names(id, "out"));
        if c["secret"] == true {
            g.mark(capsule(id));
        }
        g.connect(pc(id), capsule(id));
        g.across(&[capsule(id)], &all);
        g.across(&[capsule(id), term(id)], &[decision(id)]);
        g.across(&inputs, &[decision(id)]);
        for f in list(&c["flow"]) {
            g.connect(decision(s(&f["from"])), pc(s(&f["to"])));
        }
        if let Some(fields) = c["state_fields"].as_object() {
            for field in fields.keys() {
                g.connect(capsule(id), state(id, field));
            }
        }
        let declared = w.get("type", s(&c["type"]["id"])).map(|t| list(&t["ports"])).unwrap_or(&[]);
        for p in declared.iter().chain(list(&c["ports"])) {
            if p["secret"] == true {
                g.mark(port(id, s(&p["name"])));
            }
        }
        for p in ports_of(id) {
            if p["value_type"]["kind"] == "secret" {
                g.mark(port(id, s(&p["name"]))); // Secret by its type.
            }
        }
        for b in list(&c["bindings"]) {
            let to = port(id, s(&b["port"]));
            let (kind, reference) = (s(&b["source"]["kind"]), s(&b["source"]["ref"]));
            let mut sources = vec![];
            if kind == "setting" && w.get("setting", reference).is_some() {
                sources.push(setting(reference));
            } else if kind == "variable" && w.get("capsule", reference).is_some_and(|x| op_of(w, x).0 == "variable") {
                sources.push(port(reference, "value"));
            } else if kind == "context" {
                if let Some(owner) = owner {
                    let owner_id = s(&owner["id"]);
                    if let Some(field) = reference.strip_prefix("event.") {
                        for &(receiver, event) in receivers.get(owner_id).into_iter().flatten() {
                            let declared = event
                                .and_then(|event| w.get("event", event))
                                .is_some_and(|event| list(&event["payload"]).iter().any(|p| p["name"] == field));
                            if declared {
                                sources.push(port(receiver, field));
                            } else {
                                g.mark(to); // Every possible receiving path must declare this value.
                            }
                        }
                    } else if ports_of(owner_id).iter().any(|p| p["direction"] == "in" && p["name"] == reference) {
                        sources = names(owner_id, "in");
                    }
                }
            }
            if sources.is_empty() {
                g.mark(to); // An unrecognised or unresolved source is confidential, never implicitly public.
            } else {
                g.across(&sources, &[to]);
            }
        }
        for wire in list(&c["wires"]) {
            g.connect(
                port(s(&wire["from"]["capsule"]), s(&wire["from"]["port"])),
                port(s(&wire["to"]["capsule"]), s(&wire["to"]["port"])),
            );
        }
        if name.is_empty() {
            continue;
        }
        let from = w.get("op", name).map_or("", |d| s(&d["ports_from"]["source"]));
        if let Some(owner) = owner {
            if name != "variable" {
                g.connect(pc(s(&owner["id"])), pc(id));
                g.connect(decision(id), term(s(&owner["id"])));
            }
        }
        if c["machine"].is_object() {
            // One decision node per machine: guards and events lead to it, and it leads to every action's pc.
            let node = ("machine", id.as_str(), "");
            for t in list(&c["machine"]["transitions"]) {
                if t["guard"].is_object() {
                    g.connect(port(s(&t["guard"]["capsule"]), s(&t["guard"]["port"])), node);
                }
                g.connect(("fired_event", s(&t["event"]), ""), node);
            }
            for st in list(&c["machine"]["states"]) {
                for action in list(&st["entry"]).iter().chain(list(&st["exit"])) {
                    g.connect(node, pc(s(action)));
                }
            }
        }
        let event = event_of(name, o);
        if name == "emit" && !s(&o["event"]).is_empty() {
            let fired = ("fired_event", s(&o["event"]), "");
            g.connect(pc(id), fired);
            g.connect(port(id, "when"), fired);
        } else if let Some(event) = event.filter(|_| from == "event") {
            g.connect(("fired_event", event, ""), pc(id));
        }
        if name == "set" {
            g.connect(pc(id), ("fired_variable", s(&o["variable"]), ""));
        }
        if name == "state_set" {
            g.connect(pc(id), ("fired_state", s(&o["capsule"]), s(&o["field"])));
        }
        if name == "trigger" && o["on"] == "change" {
            let changed = if o["source"] == "variable" {
                ("fired_variable", s(&o["ref"]), "")
            } else {
                ("fired_state", s(&o["ref"]), s(&o["field"]))
            };
            g.connect(changed, pc(id));
        }
        // Includes record/list constructors and projections, selectors, transforms and stateful ops.
        g.across(&inputs, &outputs);
        if name == "set" {
            g.connect(port(id, "value"), port(s(&o["variable"]), "value"));
        }
        if name == "state_set" {
            g.connect(port(id, "value"), state(s(&o["capsule"]), s(&o["field"])));
        }
        if name == "state_get" {
            g.connect(state(s(&o["capsule"]), s(&o["field"])), port(id, "out"));
        }
        if let Some(owner) = owner {
            let owner_id = s(&owner["id"]);
            if from == "script_outputs" {
                for p in ports_of(id) {
                    g.connect(port(id, s(&p["name"])), port(owner_id, s(&p["name"])));
                }
            }
            // Components conservatively retain confidentiality from every internal value, including returns.
            if COMPONENTS.contains(&op_of(w, owner).0) {
                g.across(&all, &names(owner_id, "out"));
            }
        }
        if let Some(component) = w.get("capsule", s(&o["component"])) {
            let cid = s(&component["id"]);
            g.across(&inputs, &names(cid, "in"));
            g.across(&names(cid, "out"), &outputs);
            g.connect(capsule(cid), capsule(id));
            g.connect(pc(id), pc(cid));
            g.connect(term(cid), decision(id));
        }
        if let Some(event) = event.filter(|_| from == "event") {
            let node = ("event", event, "");
            if name == "emit" {
                g.across(&inputs, &[node]);
            } else {
                g.across(&[node], &outputs);
            }
        }
        if name == "trigger" && o["on"] == "change" {
            let watched = if o["source"] == "variable" {
                port(s(&o["ref"]), "value")
            } else {
                state(s(&o["ref"]), s(&o["field"]))
            };
            g.across(&[watched], &outputs);
        }
    }
    let mut hidden = vec![false; g.edges.len()];
    let mut pending = vec![];
    for m in g.marks {
        if !hidden[m as usize] {
            hidden[m as usize] = true;
            pending.push(m);
        }
    }
    while let Some(node) = pending.pop() {
        for &to in &g.edges[node as usize] {
            if !hidden[to as usize] {
                hidden[to as usize] = true;
                pending.push(to);
            }
        }
    }
    Labels { index: g.index, hidden }
}
pub(super) fn check<'a>(
    w: &'a World,
    typed: &'a types::Typed,
    labels: &OnceCell<Labels<'a>>,
    errors: &mut Vec<Diagnostic>,
) {
    let (ports, flow) = (&typed.ports, &typed.flow);
    let labels = labels.get_or_init(|| self::labels(w, ports));
    // A secret's handle reaches only the effects its secret capsule lists, judged per use: the types phase's
    // provenance, computed once from its per-component summaries.
    for (id, e) in w.table("capsule") {
        let (name, o) = op_of(w, &e.value);
        if name != "effect" {
            continue;
        }
        for p in ports.get(id).unwrap_or(&NO_PORTS) {
            if p["direction"] != "in" || p["value_type"]["kind"] != "secret" {
                continue;
            }
            for secret in flow.get(&(id.clone(), s(&p["name"]).to_string())).into_iter().flatten() {
                let listed = w.get("capsule", secret).map_or(&NULL, |c| &op_of(w, c).1["effects"]);
                if !list(listed).iter().any(|a| *a == o["action"]) {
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
                    errors.last_mut().unwrap().nearest = nearest(s(&o["action"]), list(listed).iter().map(s));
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
        trace(w, ports, labels, flow, t, &cap, &path, errors);
    }
}
#[allow(clippy::too_many_arguments)]
fn trace(
    w: &World,
    ports: &types::Ports,
    labels: &Labels<'_>,
    flow: &types::Provenance,
    t: &Value,
    cap: &str,
    path: &str,
    errors: &mut Vec<Diagnostic>,
) {
    let older = integer(&t["world_revision"]).is_some_and(|r| r < w.revision as f64);
    let nodes = w.component_nodes(s(&t["target"]["capsule"]));
    let access: BTreeSet<&str> = list(&t["access"]).iter().map(s).collect();
    let ports_of = |id: &str| ports.get(id).unwrap_or(&NO_PORTS);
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
        if !nodes.contains(node) || op_of(w, c).0.is_empty() {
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

// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Confidentiality, the retired validate.mjs's last rules: the program-counter label through data and control flow
//! (`confidentiality` and `machineDecision`), secret effect reachability per use from the provenance the types phase
//! computed (`secret_flow` and its per-component summaries), and redaction of trace outcomes, paths and values. Today's
//! trace records' secret metadata stays with types (`secret_record`); older traces' records are judged here by the
//! same helper.
// trace: ARC-0014 IMP-0010 REQ-0025 BRN-0023 BRN-0039
use super::{nearest, types, World, EVENT_WAITS};
use crate::checkpoint::{Codec, Reader};
use crate::{entries, integer, list, s, Diagnostic, Phase};
use serde_json::Value;
use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// A button trigger is the press gesture on its capsule (the retired validate.mjs's PRESS).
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
        "C_TRACE_PATH" => "Drop the steps reached through a redacted outcome, every step after it and every loop still open around it, and record a confidential decision only once.",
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
impl Cache { pub(super) fn accepted(revision: u64) -> Self { Self { previous: Some((revision, vec![])) } } }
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
/// The event an op's payload ports come from: the retired validate.mjs's eventOf.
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
/// Where a capsule's label contributions go: one world's graph, or the numbered nodes a session's summary keeps.
trait Sink<'a> {
    fn connect(&mut self, from: Node<'a>, to: Node<'a>);
    fn mark(&mut self, n: Node<'a>);
    fn across(&mut self, from: &[Node<'a>], to: &[Node<'a>]) {
        for a in from {
            for b in to {
                self.connect(*a, *b);
            }
        }
    }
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
}
impl<'a> Sink<'a> for Graph<'a> {
    fn connect(&mut self, from: Node<'a>, to: Node<'a>) {
        let (a, b) = (self.node(from), self.node(to));
        self.edges[a as usize].push(b);
    }
    fn mark(&mut self, n: Node<'a>) {
        let i = self.node(n);
        self.marks.push(i);
    }
}
/// A node by its own names, as a session's summary keeps it beyond any one world.
pub(super) type Key = (&'static str, String, String);
fn key(n: Node<'_>) -> Key {
    (n.0, n.1.to_string(), n.2.to_string())
}
/// A node as a check that asked about it records it, beside the capsule ids it read.
fn token(n: &Key) -> String {
    format!("\u{1}{}\u{1}{}\u{1}{}", n.0, n.1, n.2)
}
/// Which nodes are confidential: the retired validate.mjs's one monotone dataflow. No operation declassifies its
/// inputs; anything unresolved is secret. Built once per world and shared by acceptance and confidentiality.
pub(super) struct Labels<'a> {
    index: HashMap<Node<'a>, u32>,
    hidden: Vec<bool>,
    /// For labels a session keeps: its summary's numbered nodes, and the nodes a trial adds.
    owned: Option<(&'a HashMap<Key, u32>, HashMap<Key, u32>)>,
    /// The nodes asked about, while a session's summary records what each check reads.
    reads: Option<std::cell::RefCell<BTreeSet<String>>>,
}
impl Labels<'_> {
    fn hidden(&self, n: Node<'_>) -> bool {
        if let Some((base, extra)) = &self.owned {
            let key = key(n);
            if let Some(reads) = &self.reads {
                reads.borrow_mut().insert(token(&key));
            }
            return base.get(&key).or_else(|| extra.get(&key)).is_some_and(|i| self.hidden[*i as usize]);
        }
        let index: &HashMap<Node<'_>, u32> = &self.index;
        index.get(&n).is_some_and(|i| self.hidden[*i as usize])
    }
    /// The label nodes asked about since the last call, while recording.
    pub(super) fn take_reads(&self) -> BTreeSet<String> {
        self.reads.as_ref().map(|r| std::mem::take(&mut *r.borrow_mut())).unwrap_or_default()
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
/// Every node reachable from a mark, over successor lists numbered as the nodes are.
fn reach(nodes: usize, successors: impl Fn(u32, &mut dyn FnMut(u32)), marks: impl IntoIterator<Item = u32>) -> Vec<bool> {
    let mut hidden = vec![false; nodes];
    let mut pending = vec![];
    for m in marks {
        if !hidden[m as usize] {
            hidden[m as usize] = true;
            pending.push(m);
        }
    }
    while let Some(node) = pending.pop() {
        successors(node, &mut |to| {
            if !hidden[to as usize] {
                hidden[to as usize] = true;
                pending.push(to);
            }
        });
    }
    hidden
}
pub(super) fn labels<'a>(w: &'a World, ports: &'a types::Ports) -> Labels<'a> {
    let mut g = Graph::default();
    global_marks(w, &mut g);
    let receivers = receivers(w, w.table("capsule").iter());
    for (id, e) in w.table("capsule") {
        contribute(w, ports, &receivers, id, &e.value, &mut g);
    }
    let hidden = reach(g.edges.len(), |n, visit| g.edges[n as usize].iter().for_each(|&to| visit(to)), g.marks.iter().copied());
    Labels { index: g.index, hidden, owned: None, reads: None }
}
/// The marks no capsule contributes: secret settings and secret stored values.
fn global_marks<'a>(w: &'a World, g: &mut impl Sink<'a>) {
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
}
/// Each component's receivers (triggers, waits and state machines) and the event each hears, among these capsules.
type Receivers<'a> = BTreeMap<&'a str, Vec<(&'a str, Option<&'a str>)>>;
fn receivers<'a>(w: &'a World, capsules: impl Iterator<Item = (&'a String, &'a super::Entry)>) -> Receivers<'a> {
    let mut receivers: Receivers<'a> = BTreeMap::new();
    for (id, e) in capsules {
        let (name, o) = op_of(w, &e.value);
        if name == "trigger" || EVENT_WAITS.contains(&name) {
            if let Some(owner) = types::container(w, &e.value) {
                receivers.entry(s(&owner["id"])).or_default().push((id, event_of(name, o)));
            }
        }
        // A state machine receives the events its transitions name; its capsules read their payload through it.
        for t in list(&e.value["machine"]["transitions"]).iter().filter(|t| t["event"].is_string()) {
            receivers.entry(id.as_str()).or_default().push((id, t["event"].as_str()));
        }
    }
    receivers
}
/// One capsule's edges and marks in the dataflow. It reads the capsule, its type, the ports of itself, its owner and
/// the component it calls, the capsules its bindings and owner chain name, and its owner's receivers; while a session
/// records, each of those capsules is noted.
fn contribute<'a>(w: &'a World, ports: &'a types::Ports, receivers: &Receivers<'a>, id: &'a str, c: &'a Value, g: &mut impl Sink<'a>) {
    let ports_of = |id: &str| {
        w.note(id);
        ports.get(id).unwrap_or(&NO_PORTS)
    };
    let names = |id: &'a str, direction: &str| -> Vec<Node<'a>> {
        w.note(id);
        ports.get(id)
            .unwrap_or(&NO_PORTS)
            .iter()
            .filter(|p| direction.is_empty() || p["direction"] == direction)
            .map(|p| port(id, s(&p["name"])))
            .collect()
    };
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
                    w.note(owner_id);
                    for &(receiver, event) in receivers.get(owner_id).into_iter().flatten() {
                        w.note(receiver);
                        // A machine also reads the values the renderer gives it beside the payload (the event's context);
                        // they are as secret as the machine itself.
                        let machine = receiver == owner_id;
                        let declared = event.and_then(|event| w.get("event", event)).is_some_and(|event| {
                            let named = |key: &str| list(&event[key]).iter().any(|p| p["name"] == field);
                            named("payload") || machine && named("context")
                        });
                        if let Some(event) = event.filter(|_| declared) {
                            // As a trigger's copy does, the machine's carries what an emit put in the event and whether
                            // it fired at all.
                            if machine {
                                g.connect(capsule(receiver), port(receiver, field));
                                g.connect(("event", event, ""), port(receiver, field));
                                g.connect(("fired_event", event, ""), port(receiver, field));
                            }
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
        return;
    }
    let from = w.get("op", name).map_or("", |d| s(&d["ports_from"]["source"]));
    if let Some(owner) = owner {
        if name != "variable" {
            g.connect(pc(s(&owner["id"])), pc(id));
            g.connect(decision(id), term(s(&owner["id"])));
        }
        // FAIL-0018: a confidential value entering a run at a step (a trigger's payload, a wait's, a read of hidden
        // state) counts towards the run's byte budget, so a budget failure at any later step shows part of its size. A
        // secret step's handle is the one its own declaration names, so its size shows nothing; a variable is no step and is never traced.
        if op_of(w, owner).0 == "script" && !matches!(name, "secret" | "variable") {
            g.across(&outputs, &[decision(id)]);
        }
    }
    if c["machine"].is_object() {
        // One decision node per machine: guards and events lead to it, and it leads to every action's pc.
        let node = ("machine", id, "");
        for t in list(&c["machine"]["transitions"]) {
            if t["guard"].is_object() {
                g.connect(port(s(&t["guard"]["capsule"]), s(&t["guard"]["port"])), node);
            }
            // A wait (after_ms) fires on the recorded time, which no secret decides.
            if t["event"].is_string() {
                g.connect(("fired_event", s(&t["event"]), ""), node);
            }
        }
        for st in list(&c["machine"]["states"]) {
            for action in list(&st["entry"]).iter().chain(list(&st["exit"])) {
                g.connect(node, pc(s(action)));
            }
        }
        // The state variable holds the state the machine decides, as a set step's variable holds its value.
        if let Some(variable) = c["machine"]["state_variable"].as_str() {
            g.connect(node, port(variable, "value"));
            g.connect(node, ("fired_variable", variable, ""));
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
    // A compensating step runs only because its effect was reached and completed, wherever it sits in the script: a
    // trace that recorded it would show the effect's hidden way.
    if name == "effect" {
        if let Some(undo) = o["compensate"].as_str() {
            g.connect(decision(id), pc(undo));
        }
    }
    // A timer_start or timer_cancel step drives its timer, and an error the timer reports is the step's: the step's
    // way is as hidden as the timer's.
    if name == "timer_start" || name == "timer_cancel" {
        if let Some(timer) = o["timer"].as_str() {
            g.connect(decision(timer), decision(id));
        }
    }
    // A timer trigger's run starts because its timer came due: whether it runs is as hidden as the timer's way.
    if name == "trigger" && o["on"] == "timer" {
        if let Some(timer) = o["ref"].as_str() {
            g.connect(decision(timer), pc(id));
        }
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
/// Nodes numbered by their own names: a summary's, and then a trial's new ones after them.
struct Interner<'g> {
    base: Option<&'g HashMap<Key, u32>>,
    own: HashMap<Key, u32>,
    keys: Vec<Key>,
    offset: u32,
}
impl Interner<'_> {
    fn node(&mut self, n: Node<'_>) -> u32 {
        let key = key(n);
        if let Some(i) = self.base.and_then(|base| base.get(&key)) {
            return *i;
        }
        if let Some(i) = self.own.get(&key) {
            return *i;
        }
        let i = self.offset + self.keys.len() as u32;
        self.own.insert(key.clone(), i);
        self.keys.push(key);
        i
    }
}
/// One contributor's edges and marks, by node number.
#[derive(Clone, Default, PartialEq)]
struct Contribution {
    edges: Vec<(u32, u32)>,
    marks: Vec<u32>,
    // Encounter order is derived once after restore; it is not checkpoint data.
    nodes: Vec<u32>,
}
impl Codec for Contribution {
    fn encode(&self, out: &mut dyn crate::checkpoint::Sink) { self.edges.encode(out); self.marks.encode(out); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> {
        Ok(Self { edges: Codec::decode(input)?, marks: Codec::decode(input)?, nodes: vec![] })
    }
}
struct Collect<'i, 'g> {
    interner: &'i mut Interner<'g>,
    out: Contribution,
}
impl<'a> Sink<'a> for Collect<'_, '_> {
    fn connect(&mut self, from: Node<'a>, to: Node<'a>) {
        let (a, b) = (self.interner.node(from), self.interner.node(to));
        self.out.nodes.extend([a, b]);
        self.out.edges.push((a, b));
    }
    fn mark(&mut self, n: Node<'a>) {
        let i = self.interner.node(n);
        self.out.nodes.push(i);
        self.out.marks.push(i);
    }
}
/// The labels a session keeps for its held world, checked as a trial: each capsule's own contribution to the dataflow
/// and the capsules (and receivers) it read, so a change set's trial rebuilds only the contributions it can change.
#[derive(Clone)]
pub(super) struct LabelBase {
    index: HashMap<Key, u32>,
    keys: Vec<Key>,
    global: Vec<u32>,
    contributions: BTreeMap<String, Contribution>,
    /// Each capsule id read, with the capsules whose contribution read it.
    readers: BTreeMap<String, Vec<String>>,
    /// Each component's receivers, by id.
    receivers: BTreeMap<String, Vec<String>>,
    successors: Vec<Vec<u32>>,
    hidden: Vec<bool>,
    unit_reads: BTreeMap<String, BTreeSet<String>>,
    receiver_owners: BTreeMap<String, String>,
    marks: BTreeMap<u32, usize>,
    ordered: bool,
    node_uses: Vec<usize>,
    free: Vec<u32>,
}
impl Codec for LabelBase {
    fn encode(&self, out: &mut dyn crate::checkpoint::Sink) {
        // Stable runtime node numbers avoid rebasing the graph on every edit.
        // Only serialization renumbers by the full rebuild's encounter order.
        let mut remap = HashMap::new();
        let mut keys = vec![];
        for &old in self.global.iter().chain(self.contributions.values().flat_map(|c| c.nodes.iter())) {
            remap.entry(old).or_insert_with(|| { let at = keys.len() as u32; keys.push(self.keys[old as usize].clone()); at });
        }
        let index: HashMap<_,_> = keys.iter().enumerate().map(|(i,key)| (key.clone(),i as u32)).collect();
        let global: Vec<_> = self.global.iter().map(|n| remap[n]).collect();
        let contributions: BTreeMap<_,_> = self.contributions.iter().map(|(id,c)| (id.clone(), Contribution {
            edges: c.edges.iter().map(|(a,b)| (remap[a],remap[b])).collect(),
            marks: c.marks.iter().map(|n| remap[n]).collect(), nodes: vec![],
        })).collect();
        let mut successors = vec![vec![]; keys.len()];
        for c in contributions.values() { for &(a,b) in &c.edges { successors[a as usize].push(b); } }
        let mut hidden = vec![false; keys.len()];
        for (old,new) in &remap { hidden[*new as usize] = self.hidden[*old as usize]; }
        index.encode(out); keys.encode(out); global.encode(out); contributions.encode(out);
        self.readers.encode(out); self.receivers.encode(out); successors.encode(out); hidden.encode(out);
    }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> {
        let mut base = Self { index: Codec::decode(input)?, keys: Codec::decode(input)?, global: Codec::decode(input)?,
            contributions: Codec::decode(input)?, readers: Codec::decode(input)?, receivers: Codec::decode(input)?,
            successors: Codec::decode(input)?, hidden: Codec::decode(input)?, unit_reads: BTreeMap::new(),
            receiver_owners: BTreeMap::new(), marks: BTreeMap::new(), ordered: false, node_uses: vec![], free: vec![] };
        base.index_updates(); Ok(base)
    }
}
impl LabelBase {
    fn index_updates(&mut self) {
        self.unit_reads.clear(); self.receiver_owners.clear(); self.marks.clear();
        for (read, units) in &self.readers { for id in units { self.unit_reads.entry(id.clone()).or_default().insert(read.clone()); } }
        for (owner, receivers) in &self.receivers { for id in receivers { self.receiver_owners.insert(id.clone(), owner.clone()); } }
        for &node in self.global.iter().chain(self.contributions.values().flat_map(|c| c.marks.iter())) { *self.marks.entry(node).or_default() += 1; }
        self.node_uses = vec![0; self.keys.len()];
        for &node in self.global.iter().chain(self.contributions.values().flat_map(|c| c.nodes.iter())) { self.node_uses[node as usize] += 1; }
    }
    /// Refused when it holds a capsule the world doesn't: a state saved before deleted capsules left the summary, which
    /// the store then rebuilds from its rows.
    pub(super) fn index_order(&mut self, w: &World, ports: &types::Ports) -> Result<(), String> {
        if self.ordered { return Ok(()); }
        if let Some(gone) = self.contributions.keys().find(|id| w.table("capsule").get(*id).is_none()) {
            return Err(format!("saved label summary holds {gone}, which the saved world doesn't"));
        }
        let all = receivers(w, w.table("capsule").iter());
        let mut interner = Interner { base: Some(&self.index), own: HashMap::new(), keys: vec![], offset: self.keys.len() as u32 };
        for (id, contribution) in &mut self.contributions {
            let mut sink = Collect { interner: &mut interner, out: Contribution::default() };
            contribute(w, ports, &all, id, &w.table("capsule")[id].value, &mut sink);
            contribution.nodes = sink.out.nodes;
        }
        self.ordered = true;
        self.index_updates();
        Ok(())
    }
    pub(super) fn new(w: &World, ports: &types::Ports) -> Self {
        let mut interner = Interner { base: None, own: HashMap::new(), keys: vec![], offset: 0 };
        let mut global = Collect { interner: &mut interner, out: Contribution::default() };
        global_marks(w, &mut global);
        let global = global.out.marks;
        let all = receivers(w, w.table("capsule").iter());
        let mut contributions = BTreeMap::new();
        let mut readers: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for (id, e) in w.table("capsule") {
            w.record();
            let mut sink = Collect { interner: &mut interner, out: Contribution::default() };
            contribute(w, ports, &all, id, &e.value, &mut sink);
            for read in w.recorded() {
                readers.entry(read).or_default().push(id.clone());
            }
            contributions.insert(id.clone(), sink.out);
        }
        let mut successors = vec![vec![]; interner.keys.len()];
        for c in contributions.values() {
            for &(a, b) in &c.edges {
                successors[a as usize].push(b);
            }
        }
        let marks = global.iter().copied().chain(contributions.values().flat_map(|c| c.marks.iter().copied()));
        let hidden = reach(successors.len(), |n, visit| successors[n as usize].iter().for_each(|&to| visit(to)), marks.collect::<Vec<_>>());
        // A machine is listed once per transition it receives; the summary holds each receiver once, as advance keeps it.
        let receivers = all.into_iter().map(|(owner, list)| {
            let mut ids: Vec<String> = list.into_iter().map(|(r, _)| r.to_string()).collect();
            ids.dedup();
            (owner.to_string(), ids)
        }).collect();
        let mut base = LabelBase { index: interner.own, keys: interner.keys, global, contributions, readers, receivers, successors, hidden,
            unit_reads: BTreeMap::new(), receiver_owners: BTreeMap::new(), marks: BTreeMap::new(), ordered: true, node_uses: vec![], free: vec![] };
        base.index_updates(); base
    }
    /// Install only the changed contributions and their readers/receiver memberships.
    pub(super) fn advance(&mut self, w: &World, ports: &types::Ports, changed: &BTreeSet<String>) {
        let mut rebuilt = changed.clone();
        for id in changed { rebuilt.extend(self.readers.get(id).into_iter().flatten().cloned()); }
        let table = w.table("capsule");
        let mut candidates = changed.clone();
        for id in &rebuilt {
            if let Some(owner) = table.get(id).and_then(|e| types::container(w, &e.value)) {
                candidates.extend(self.receivers.get(s(&owner["id"])).into_iter().flatten().cloned());
            }
        }
        let present: Vec<_> = candidates.iter().filter_map(|id| table.get_key_value(id)).collect();
        let all = receivers(w, present.into_iter());
        let mut interner = Interner { base: Some(&self.index), own: HashMap::new(), keys: vec![], offset: self.keys.len() as u32 };
        let mut fresh = BTreeMap::new();
        let mut reads = BTreeMap::new();
        for id in &rebuilt {
            if let Some(entry) = table.get(id) {
                w.record();
                let mut sink = Collect { interner: &mut interner, out: Contribution::default() };
                contribute(w, ports, &all, id, &entry.value, &mut sink);
                reads.insert(id.clone(), w.recorded()); fresh.insert(id.clone(), sink.out);
            }
        }
        let changed_graph = rebuilt.iter().any(|id| match (self.contributions.get(id), fresh.get(id)) {
            (Some(a),Some(b)) => a.edges != b.edges || a.marks != b.marks,
            (None,None) => false, _ => true,
        });
        let Interner { own, keys, .. } = interner;
        let old_len = self.keys.len();
        let mut retired = BTreeSet::new();
        for id in &rebuilt {
            for read in self.unit_reads.remove(id).into_iter().flatten() {
                let units = self.readers.get_mut(&read).unwrap();
                if let Ok(at) = units.binary_search(id) { units.remove(at); }
                if units.is_empty() { self.readers.remove(&read); }
            }
            if let Some(old) = self.contributions.remove(id) {
                for node in old.nodes { self.node_uses[node as usize] -= 1; retired.insert(node); }
                for (a,b) in old.edges { let edges = &mut self.successors[a as usize]; if let Some(at) = edges.iter().position(|n| *n == b) { edges.remove(at); } }
                for node in old.marks { let count = self.marks.get_mut(&node).unwrap(); *count -= 1; if *count == 0 { self.marks.remove(&node); } }
            }
            if let Some(reads) = reads.remove(id) {
                for read in &reads {
                    let units = self.readers.entry(read.clone()).or_default();
                    if let Err(at) = units.binary_search(id) { units.insert(at,id.clone()); }
                }
                self.unit_reads.insert(id.clone(), reads);
            }
        }
        for new in fresh.values() {
            for &node in &new.nodes { if (node as usize) < old_len { self.node_uses[node as usize] += 1; } }
        }
        // Reuse nodes no surviving contribution mentions. Repeated insert/delete
        // chains must not retain all historical capsule names in module memory.
        for node in retired {
            if self.node_uses[node as usize] == 0 {
                self.index.remove(&self.keys[node as usize]);
                self.keys[node as usize] = ("capsule", String::new(), String::new());
                self.free.push(node);
            }
        }
        let mut mapped = HashMap::new();
        for (i,key) in keys.into_iter().enumerate() {
            let node = if let Some(node) = self.free.pop() { self.keys[node as usize] = key.clone(); node }
                else { let node = self.keys.len() as u32; self.keys.push(key.clone()); self.node_uses.push(0); self.successors.push(vec![]); node };
            self.index.insert(key,node); mapped.insert(old_len as u32 + i as u32,node);
        }
        debug_assert_eq!(mapped.len(), own.len());
        for (id, mut new) in fresh {
            for node in &mut new.nodes {
                if let Some(&mapped) = mapped.get(node) { *node = mapped; self.node_uses[*node as usize] += 1; }
            }
            for (a,b) in &mut new.edges { *a = *mapped.get(a).unwrap_or(a); *b = *mapped.get(b).unwrap_or(b); self.successors[*a as usize].push(*b); }
            for node in &mut new.marks { *node = *mapped.get(node).unwrap_or(node); *self.marks.entry(*node).or_default() += 1; }
            self.contributions.insert(id,new);
        }
        for id in changed {
            if let Some(owner) = self.receiver_owners.remove(id) {
                let units = self.receivers.get_mut(&owner).unwrap(); units.retain(|unit| unit != id);
                if units.is_empty() { self.receivers.remove(&owner); }
            }
        }
        for (owner, units) in all {
            for (id,_) in units.into_iter().filter(|(id,_)| changed.contains(*id)) {
                self.receiver_owners.insert(id.into(),owner.into());
                let receivers = self.receivers.entry(owner.into()).or_default();
                if let Err(at) = receivers.binary_search_by(|value| value.as_str().cmp(id)) { receivers.insert(at,id.into()); }
            }
        }
        if changed_graph {
            self.hidden = reach(self.keys.len(), |n, visit| self.successors[n as usize].iter().for_each(|&to| visit(to)), self.marks.keys().copied().collect::<Vec<_>>());
        }
    }
    /// The held world's labels, recording each node asked about.
    pub(super) fn recording(&self) -> Labels<'_> {
        Labels { index: HashMap::new(), hidden: self.hidden.clone(), owned: Some((&self.index, HashMap::new())), reads: Some(Default::default()) }
    }
    /// A trial's labels, where only the capsules in `changed` differ from the held world (in their declarations,
    /// ports and provenance): the contributions of those capsules and of every capsule that read one are rebuilt, and
    /// the rest are the summary's. Returns the labels and the nodes whose label differs from the held world's, as the
    /// tokens checks record.
    pub(super) fn trial<'a>(&'a self, w: &'a World, ports: &'a types::Ports, changed: &BTreeSet<String>) -> (Labels<'a>, BTreeSet<String>) {
        let mut rebuilt: BTreeSet<&str> = changed.iter().map(String::as_str).collect();
        for id in changed {
            rebuilt.extend(self.readers.get(id).into_iter().flatten().map(String::as_str));
        }
        let table = w.table("capsule");
        // Receivers of the rebuilt capsules' owners: the summary's unchanged ones, and changed capsules, recomputed.
        let mut candidates: BTreeSet<&str> = changed.iter().map(String::as_str).collect();
        for id in &rebuilt {
            if let Some(owner) = table.get(id).and_then(|e| types::container(w, &e.value)) {
                candidates.extend(self.receivers.get(s(&owner["id"])).into_iter().flatten().map(String::as_str));
            }
        }
        let present = |ids: &BTreeSet<&str>| ids.iter().filter_map(|id| table.get_key_value(id)).collect::<Vec<_>>();
        let receivers = receivers(w, present(&candidates).into_iter());
        let mut interner = Interner { base: Some(&self.index), own: HashMap::new(), keys: vec![], offset: self.keys.len() as u32 };
        let mut fresh = BTreeMap::new();
        for (id, e) in present(&rebuilt) {
            let mut sink = Collect { interner: &mut interner, out: Contribution::default() };
            contribute(w, ports, &receivers, id, &e.value, &mut sink);
            fresh.insert(id.as_str(), sink.out);
        }
        let same = rebuilt.iter().all(|id| match (self.contributions.get(*id), fresh.get(id)) {
            (Some(old), Some(new)) => old == new,
            (None, None) => true,
            _ => false,
        });
        let nodes = self.keys.len() + interner.keys.len();
        let hidden = if same {
            self.hidden.clone()
        } else {
            // Edges and marks the rebuilt contributions removed, counted, and the ones they add.
            let mut removed: HashMap<u32, Vec<u32>> = HashMap::new();
            let mut unmarked: HashMap<u32, usize> = HashMap::new();
            let mut added: HashMap<u32, Vec<u32>> = HashMap::new();
            for id in &rebuilt {
                if let Some(old) = self.contributions.get(*id) {
                    old.edges.iter().for_each(|&(a, b)| removed.entry(a).or_default().push(b));
                    old.marks.iter().for_each(|&m| *unmarked.entry(m).or_default() += 1);
                }
            }
            for new in fresh.values() {
                new.edges.iter().for_each(|&(a, b)| added.entry(a).or_default().push(b));
            }
            let mut marks: Vec<u32> = self.global.clone();
            for c in self.contributions.values() {
                for &m in &c.marks {
                    match unmarked.get_mut(&m) {
                        Some(n) if *n > 0 => *n -= 1,
                        _ => marks.push(m),
                    }
                }
            }
            marks.extend(fresh.values().flat_map(|c| c.marks.iter().copied()));
            let successors = |n: u32, visit: &mut dyn FnMut(u32)| {
                if let Some(base) = self.successors.get(n as usize) {
                    match removed.get(&n) {
                        None => base.iter().for_each(|&to| visit(to)),
                        Some(gone) => {
                            let mut gone = gone.clone();
                            for &to in base {
                                match gone.iter().position(|&g| g == to) {
                                    Some(i) => {
                                        gone.swap_remove(i);
                                    }
                                    None => visit(to),
                                }
                            }
                        }
                    }
                }
                added.get(&n).into_iter().flatten().for_each(|&to| visit(to));
            };
            reach(nodes, successors, marks)
        };
        let mut differ: BTreeSet<String> = (0..self.keys.len()).filter(|&i| hidden[i] != self.hidden[i]).map(|i| token(&self.keys[i])).collect();
        differ.extend(interner.keys.iter().enumerate().filter(|(i, _)| hidden[self.keys.len() + i]).map(|(_, k)| token(k)));
        (Labels { index: HashMap::new(), hidden, owned: Some((&self.index, interner.own)), reads: None }, differ)
    }
}
pub(super) fn check<'a>(
    w: &'a World,
    typed: &'a types::Typed,
    labels: &OnceCell<Labels<'a>>,
    errors: &mut Vec<Diagnostic>,
) {
    let (ports, flow) = (&typed.ports, &typed.flow);
    let labels = labels.get_or_init(|| self::labels(w, ports));
    for (id, e) in w.table("capsule") {
        effect_unit(w, typed, id, e, errors);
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
/// A secret's handle reaches only the effects its secret capsule lists, judged per use: the types phase's provenance,
/// computed once from its per-component summaries. One effect capsule's check; it reads the effect's own ports and
/// provenance, and each arriving secret capsule.
pub(super) fn effect_unit(w: &World, typed: &types::Typed, id: &str, e: &super::Entry, errors: &mut Vec<Diagnostic>) {
    let (ports, flow) = (&typed.ports, &typed.flow);
    let (name, o) = op_of(w, &e.value);
    if name != "effect" {
        return;
    }
    w.note(id);
    for p in ports.get(id).unwrap_or(&NO_PORTS) {
        if p["direction"] != "in" || p["value_type"]["kind"] != "secret" {
            continue;
        }
        for secret in flow.get(&(id.to_string(), s(&p["name"]).to_string())).into_iter().flatten() {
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
/// The loops a step runs inside, in its own script: those whose body exit leads to it, directly or through steps that do.
fn loops_around<'a>(w: &'a World, step: &str) -> BTreeSet<&'a str> {
    let flow = w.get("capsule", step).and_then(|c| types::container(w, c)).map_or(&[][..], |owner| list(&owner["flow"]));
    let mut around = BTreeSet::new();
    for entry in flow.iter().filter(|f| f["exit"] == "body" && f["from"] != step) {
        let (body_of, mut pending, mut seen) = (s(&entry["from"]), vec![s(&entry["to"])], BTreeSet::new());
        while let Some(at) = pending.pop() {
            if at == step {
                around.insert(body_of);
                break;
            }
            if at != body_of && seen.insert(at) {
                pending.extend(flow.iter().filter(|f| f["from"] == at).map(|f| s(&f["to"])));
            }
        }
    }
    around
}
/// Whether `looped` can finish before `step` runs: a flow from its own done or catch exit leads to the step. A loop only
/// reached past, never through, leaves no record on that route, so this follows the loop's exits, not the script's starts.
fn finishes_before(w: &World, looped: &str, step: &str) -> bool {
    let flow = w.get("capsule", step).and_then(|c| types::container(w, c)).map_or(&[][..], |owner| list(&owner["flow"]));
    let mut pending: Vec<&str> = flow.iter().filter(|f| f["from"] == looped && f["exit"] != "body").map(|f| s(&f["to"])).collect();
    let mut seen = BTreeSet::new();
    while let Some(at) = pending.pop() {
        if at == step {
            return true;
        }
        if seen.insert(at) {
            pending.extend(flow.iter().filter(|f| f["from"] == at).map(|f| s(&f["to"])));
        }
    }
    false
}
/// FAIL-0017: the loops a run of `target` that a trace ends at `end` visits only once, with that visit still open at the
/// end, so a record of one can only claim the visit the runtime leaves out. They are the outermost of the loops open
/// around the end: around it in its own script, or around the one use step that calls its script, up to the target. A
/// loop inside another can have finished a visit on an earlier pass, and a script used from more than one step an
/// earlier call, so a record of either may be one the runtime writes; past such a loop or script none is claimed.
fn open_once<'a>(w: &'a World, nodes: &'a BTreeSet<String>, target: &str, end: &'a str) -> BTreeSet<&'a str> {
    if !w.get("capsule", target).is_some_and(|c| op_of(w, c).0 == "script") {
        return BTreeSet::new(); // A machine's states, and so their loops, can run again.
    }
    let (mut levels, mut at, mut seen) = (vec![], end, BTreeSet::new());
    loop {
        let Some(owner) = w.get("capsule", at).and_then(|c| types::container(w, c)).map(|o| s(&o["id"])) else {
            return BTreeSet::new();
        };
        levels.push(loops_around(w, at).into_iter().filter(|l| !finishes_before(w, l, at)).collect::<BTreeSet<_>>());
        if owner == target {
            break;
        }
        let mut uses = nodes.iter().map(String::as_str).filter(|n| {
            w.get("capsule", n).is_some_and(|c| op_of(w, c).0 == "use" && s(&op_of(w, c).1["component"]) == owner)
        });
        match (uses.next(), uses.next()) {
            (Some(called_at), None) if seen.insert(called_at) => at = called_at,
            _ => return BTreeSet::new(),
        }
    }
    let open = levels.into_iter().rev().find(|around| !around.is_empty()).unwrap_or_default();
    open.into_iter().filter(|l| loops_around(w, l).is_empty()).collect()
}
#[allow(clippy::too_many_arguments)]
pub(super) fn trace(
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
    let ports_of = |id: &str| {
        w.note(id);
        ports.get(id).unwrap_or(&NO_PORTS)
    };
    let (mut decided, mut first) = (BTreeSet::new(), None);
    // A program's members don't run one after another, so only a script's or machine's run ends at a secret decision.
    let ordered = w.get("capsule", s(&t["target"]["capsule"])).is_some_and(|c| op_of(w, c).0 != "program");
    // FAIL-0017: the step such a run's trace ends at. A visit still open around it is left out as the runtime leaves it
    // out: how many passes it took, and so its outcome, is decided inside it. Only a loop visited once (open_once) can
    // be told from a finished visit the runtime records, so a record of one before the end is refused.
    let steps: Vec<&str> = list(&t["steps"]).iter().map(|step| s(&step["capsule"])).collect();
    let end = steps.iter().copied().find(|node| {
        w.get("capsule", node).is_some_and(|c| !op_of(w, c).0.is_empty()) && nodes.contains(*node) && !labels.reached(node) && labels.outcome(node)
    }).filter(|_| ordered);
    let open = end.map(|end| (end, open_once(w, &nodes, s(&t["target"]["capsule"]), end)));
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
        // FAIL-0017: as the runtime does, a trace ends at the first step whose way a secret decides. Whatever ran after
        // it (another visit, a loop's later passes, a call's return, a catch handler, compensation or finally) would show
        // which way it went.
        if labels.reached(node) {
            issue(errors, "C_TRACE_PATH", cap, &format!("{at}.capsule"), format!("trace must not record {node}, reached through a redacted outcome"));
        } else if let Some((end, _)) = open.as_ref().filter(|(_, once)| first.is_none() && once.contains(node)) {
            issue(errors, "C_TRACE_PATH", cap, &format!("{at}.capsule"), format!("trace must not record {node}, still open at {end}'s redacted outcome"));
        } else if let Some(first) = first.filter(|_| ordered) {
            issue(errors, "C_TRACE_PATH", cap, &format!("{at}.capsule"), format!("trace must not record {node}, after {first}'s redacted outcome"));
        } else if labels.outcome(node) {
            // A step deciding on a confidential value is recorded at most once: another visit is reached through it.
            first = first.or(Some(node));
            if !decided.insert(node) {
                issue(errors, "C_TRACE_PATH", cap, &format!("{at}.capsule"), format!("trace must not record {node} again, reached through its own redacted outcome"));
            }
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
    use serde_json::json;
    fn put(w: &mut World, kind: &'static str, value: Value) {
        let id = s(&value[if kind == "op" { "name" } else { "id" }]).to_string();
        w.tables.get_mut(kind).unwrap().insert(id.clone(), super::super::Entry { value, path: id });
    }
    #[test]
    fn rebuilt_labels_match_full_labels_and_report_nodes_changed_from_afar() {
        let mut w = World::default();
        for kind in ["capsule", "type", "op", "setting", "event"] {
            w.tables.insert(kind, BTreeMap::new());
        }
        put(&mut w, "type", json!({"id":"plain"}));
        for name in ["emit", "trigger"] {
            put(&mut w, "op", json!({"name":name,"ports_from":{"source":"event"}}));
        }
        put(&mut w, "op", json!({"name":"script"}));
        put(&mut w, "capsule", json!({"id":"s","type":{"id":"plain"},"logic":{"op":{"name":"script"}}}));
        put(&mut w, "capsule", json!({"id":"t","type":{"id":"plain"},"home":{"capsule":"s"},"logic":{"op":{"name":"trigger","on":"event","ref":"ev"}}}));
        put(&mut w, "capsule", json!({"id":"e","type":{"id":"plain"},"logic":{"op":{"name":"emit","event":"ev"}}}));
        put(&mut w, "capsule", json!({"id":"q","type":{"id":"plain"},"logic":{"op":{"name":"emit","event":"other"}}}));
        let ports: types::Ports = BTreeMap::from([
            ("e".into(), vec![json!({"name":"when","direction":"in","value_type":{"kind":"bool"}})]),
            ("t".into(), vec![json!({"name":"out","direction":"out","value_type":{"kind":"bool"}})]),
        ]);
        let base = LabelBase::new(&w, &ports);
        assert!(!labels(&w, &ports).reached("t"));
        // A capsule that didn't change: the summary's labels, and no node reported.
        let (same, nodes) = base.trial(&w, &ports, &BTreeSet::from(["q".to_string()]));
        assert!(nodes.is_empty() && !same.reached("t"));
        // A secret emitter hides the trigger's pc through its event. The trigger read nothing that changed, so its own
        // contribution isn't rebuilt, but its node is reported, for the checks that asked about it.
        let mut secret = w.clone();
        secret.tables.get_mut("capsule").unwrap().get_mut("e").unwrap().value["secret"] = json!(true);
        assert!(!base.readers.get("e").into_iter().flatten().any(|r| r == "t"));
        let (rebuilt, nodes) = base.trial(&secret, &ports, &BTreeSet::from(["e".to_string()]));
        let full = labels(&secret, &ports);
        assert!(full.reached("t") && rebuilt.reached("t"));
        assert!(nodes.contains(&token(&key(pc("t")))));
        for node in full.index.keys() {
            assert_eq!(rebuilt.hidden(*node), full.hidden(*node), "{node:?}");
        }
        // Removing the mark again un-hides it: removed contributions are taken out, not only new ones added.
        let secret_base = LabelBase::new(&secret, &ports);
        let (cleared, nodes) = secret_base.trial(&w, &ports, &BTreeSet::from(["e".to_string()]));
        assert!(!cleared.reached("t") && nodes.contains(&token(&key(pc("t")))));
        // A new capsule's nodes are numbered after the summary's, and its labels reported like any other.
        let mut added = w.clone();
        put(&mut added, "capsule", json!({"id":"n","type":{"id":"plain"},"secret":true,"logic":{"op":{"name":"emit","event":"ev"}}}));
        let ports_added: types::Ports = ports.clone().into_iter().chain([("n".to_string(), vec![json!({"name":"when","direction":"in","value_type":{"kind":"bool"}})])]).collect();
        let (fresh, nodes) = base.trial(&added, &ports_added, &BTreeSet::from(["n".to_string()]));
        let full = labels(&added, &ports_added);
        for node in full.index.keys() {
            assert_eq!(fresh.hidden(*node), full.hidden(*node), "{node:?}");
        }
        assert!(fresh.reached("t") && nodes.contains(&token(&key(pc("t")))) && nodes.contains(&token(&key(capsule("n")))));
    }
    #[test]
    fn a_compensating_step_is_reached_through_its_effect() {
        let mut w = World::default();
        for kind in ["capsule", "type", "op", "setting", "event"] {
            w.tables.insert(kind, BTreeMap::new());
        }
        put(&mut w, "type", json!({"id":"plain"}));
        for name in ["script", "branch", "effect"] {
            put(&mut w, "op", json!({"name":name}));
        }
        put(&mut w, "capsule", json!({"id":"s","type":{"id":"plain"},"logic":{"op":{"name":"script"}},"flow":[{"from":"b","exit":"then","to":"e"}]}));
        put(&mut w, "capsule", json!({"id":"b","type":{"id":"plain"},"home":{"capsule":"s"},"logic":{"op":{"name":"branch"}}}));
        put(&mut w, "capsule", json!({"id":"e","type":{"id":"plain"},"home":{"capsule":"s"},"logic":{"op":{"name":"effect","compensate":"u"}}}));
        put(&mut w, "capsule", json!({"id":"u","type":{"id":"plain"},"home":{"capsule":"s"},"logic":{"op":{"name":"effect"}}}));
        let ports = types::Ports::new();
        let open = labels(&w, &ports);
        assert!(!open.reached("e") && !open.reached("u"));
        // The effect's own way is secret: whether its undo runs would show whether it completed.
        w.tables.get_mut("capsule").unwrap().get_mut("e").unwrap().value["secret"] = json!(true);
        let completed = labels(&w, &ports);
        assert!(completed.outcome("e") && !completed.reached("e") && completed.reached("u"));
        // The branch decides on a secret: the effect it leads to is hidden, and so is the undo off the flow.
        w.tables.get_mut("capsule").unwrap().get_mut("e").unwrap().value.as_object_mut().unwrap().remove("secret");
        w.tables.get_mut("capsule").unwrap().get_mut("b").unwrap().value["secret"] = json!(true);
        let hidden = labels(&w, &ports);
        assert!(hidden.reached("e") && hidden.reached("u"));
    }
    /// FAIL-0018: a step a confidential value enters a script run at has its outcome hidden, since the value's size
    /// counts towards the run's byte budget; a secret step's handle, fixed by its declaration, doesn't.
    #[test]
    fn a_step_a_confidential_value_enters_at_has_its_outcome_hidden() {
        let mut w = World::default();
        for kind in ["capsule", "type", "op", "setting", "event"] {
            w.tables.insert(kind, BTreeMap::new());
        }
        put(&mut w, "type", json!({"id":"plain"}));
        for name in ["script", "trigger", "secret", "log"] {
            put(&mut w, "op", json!({"name":name}));
        }
        put(&mut w, "capsule", json!({"id":"s","type":{"id":"plain"},"logic":{"op":{"name":"script"}},"flow":[{"from":"t","exit":"next","to":"l"}]}));
        put(&mut w, "capsule", json!({"id":"t","type":{"id":"plain"},"home":{"capsule":"s"},"logic":{"op":{"name":"trigger","on":"manual"}}}));
        put(&mut w, "capsule", json!({"id":"k","type":{"id":"plain"},"home":{"capsule":"s"},"logic":{"op":{"name":"secret"}}}));
        put(&mut w, "capsule", json!({"id":"l","type":{"id":"plain"},"home":{"capsule":"s"},"logic":{"op":{"name":"log"}}}));
        let ports: types::Ports = BTreeMap::from([
            ("t".into(), vec![json!({"name":"text","direction":"out","value_type":{"kind":"text"}})]),
            ("k".into(), vec![json!({"name":"out","direction":"out","value_type":{"kind":"secret"}})]),
        ]);
        let open = labels(&w, &ports);
        assert!(!open.outcome("t") && !open.reached("l"));
        assert!(open.port("k", "out") && !open.outcome("k"));
        w.tables.get_mut("capsule").unwrap().get_mut("t").unwrap().value["ports"] = json!([{"name":"text","secret":true}]);
        let hidden = labels(&w, &ports);
        assert!(hidden.outcome("t") && hidden.reached("l"));
    }
    #[test]
    fn a_timer_step_is_decided_by_its_timer() {
        let mut w = World::default();
        for kind in ["capsule", "type", "op", "setting", "event"] {
            w.tables.insert(kind, BTreeMap::new());
        }
        put(&mut w, "type", json!({"id":"plain"}));
        for name in ["script", "timer", "timer_start", "timer_cancel"] {
            put(&mut w, "op", json!({"name":name}));
        }
        put(&mut w, "capsule", json!({"id":"s","type":{"id":"plain"},"logic":{"op":{"name":"script"}},"flow":[{"from":"go","exit":"next","to":"halt"}]}));
        put(&mut w, "capsule", json!({"id":"t","type":{"id":"plain"},"home":{"capsule":"s"},"logic":{"op":{"name":"timer"}}}));
        put(&mut w, "capsule", json!({"id":"go","type":{"id":"plain"},"home":{"capsule":"s"},"logic":{"op":{"name":"timer_start","timer":"t"}}}));
        put(&mut w, "capsule", json!({"id":"halt","type":{"id":"plain"},"home":{"capsule":"s"},"logic":{"op":{"name":"timer_cancel","timer":"t"}}}));
        let ports = types::Ports::new();
        let open = labels(&w, &ports);
        assert!(!open.outcome("go") && !open.outcome("halt"));
        // The timer's way is secret (a secret feeds its reset, say): whether starting or stopping it failed says so.
        w.tables.get_mut("capsule").unwrap().get_mut("t").unwrap().value["secret"] = json!(true);
        let hidden = labels(&w, &ports);
        assert!(hidden.outcome("t") && hidden.outcome("go") && hidden.outcome("halt"));
    }
    #[test]
    fn mirrored_reference_constants() {
        // Each constant equals the reference checker's, as reference.json holds it (ticket 2685): the press event, the
        // change event and the component kinds, in order, so an entry added or dropped on either side fails.
        let reference = crate::schema::reference();
        assert_eq!(reference["press"], PRESS);
        assert_eq!(reference["changed"], CHANGED);
        assert_eq!(reference["components"], serde_json::json!(COMPONENTS));
        // EVENT_WAITS is shared with types and checked both ways there (mirrored_reference_tables).
    }
    #[test]
    fn a_restored_summary_holding_a_capsule_the_world_lacks_is_refused() {
        let mut w = World::default();
        for kind in ["capsule", "type", "op", "setting", "event"] {
            w.tables.insert(kind, BTreeMap::new());
        }
        put(&mut w, "type", json!({"id":"plain"}));
        put(&mut w, "capsule", json!({"id":"kept","type":{"id":"plain"}}));
        put(&mut w, "capsule", json!({"id":"gone","type":{"id":"plain"}}));
        let ports = types::Ports::new();
        // As restore leaves it: decoded, not yet ordered against the world it was saved with.
        let mut base = LabelBase::new(&w, &ports);
        base.ordered = false;
        assert_eq!(base.clone().index_order(&w, &ports), Ok(()));
        w.tables.get_mut("capsule").unwrap().remove("gone");
        assert_eq!(base.index_order(&w, &ports), Err("saved label summary holds gone, which the saved world doesn't".into()));
    }
}

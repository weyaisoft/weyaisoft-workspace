// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Static graphs and declared run limits. No execution, confidentiality or trace acceptance.
// trace: ARC-0014 IMP-0010 REQ-0025 BRN-0023 BRN-0039
use super::{nearest, policy, types, World, EVENT_WAITS, LIST_CALLS};
use crate::{integer, list, s, schema::Schemas, Diagnostic, Phase};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

type Graph = BTreeMap<String, Vec<String>>;
const RESERVED_BRANCH_EXITS: &[&str] = &[
    "default", "catch", "finally", "next", "then", "else", "body", "done",
];

#[derive(Default)]
pub(super) struct Cache {
    previous: Option<(u64, Vec<Diagnostic>)>,
}
impl Cache { pub(super) fn accepted(revision: u64) -> Self { Self { previous: Some((revision, vec![])) } } }
pub(super) fn base(
    w: &World,
    schemas: &Schemas,
    ports: &types::Ports,
    errors: &mut Vec<Diagnostic>,
    cache: &mut Cache,
    unchanged: bool,
) {
    if let Some((_, previous)) = cache
        .previous
        .as_ref()
        .filter(|(r, _)| unchanged && *r == w.revision)
    {
        errors.extend(previous.iter().cloned());
        return;
    }
    let mut found = vec![];
    check(w, schemas, ports, &mut found);
    if unchanged {
        cache.previous = Some((w.revision, found.clone()));
    }
    errors.extend(found);
}
fn issue(
    errors: &mut Vec<Diagnostic>,
    code: &'static str,
    cap: &str,
    path: &str,
    message: impl Into<String>,
) {
    let mut d = Diagnostic::new(Phase::Logic, code, cap, path, message);
    d.fix = "Correct the named graph declaration or declare a run budget within the catalogue and system limits.".into();
    errors.push(d);
}
/// A word with its indefinite article: "an optional", "a text".
pub(crate) fn article(word: &str) -> String {
    let an = word.starts_with(|c: char| "aeiouAEIOU".contains(c));
    format!("{} {word}", if an { "an" } else { "a" })
}
/// A wire joining unlike types: L_WIRE_TYPE, or L_SECRET_WIRE when a secret is on one side, since that wire would put
/// a secret into text or another readable value (or make a readable value pass for a secret) rather than mismatch a
/// type or unit (REQ-0051).
fn secret_wire(errors: &mut Vec<Diagnostic>, id: &str, at: &str, from: &str, to: &str, a: &Value, b: &Value) {
    let (kind, purpose) = (|t: &Value| article(s(&t["kind"])), |t: &Value| article(s(&t["purpose"])));
    let message = match (a["kind"] == "secret", b["kind"] == "secret") {
        (true, false) => format!("wire {from} -> {to} would put {} secret into {} value", purpose(a), kind(b)),
        (false, true) => format!("wire {from} -> {to} would pass {} value off as {} secret", kind(a), purpose(b)),
        (true, true) => format!("wire {from} -> {to} joins {} secret to {} secret", purpose(a), purpose(b)),
        (false, false) => {
            // Both types said, so a caller (the in-world agent included) fixes the narrower side at once (issue 1084).
            return issue(errors, "L_WIRE_TYPE", id, at, format!("wire {from} -> {to} joins different value types or units: {from} gives {a}, {to} takes {b}"));
        }
    };
    issue(errors, "L_SECRET_WIRE", id, at, message);
    errors.last_mut().unwrap().fix = "Wire a secret only to a secret port of its purpose or to an effect input declared to take it; no wire turns a secret into text, a number or any other value.".into();
}
/// A script that re-triggers itself: L_RETRIGGER on its flow, with a fix that says how to break the loop.
fn retrigger(errors: &mut Vec<Diagnostic>, id: &str, path: &str, message: String) {
    issue(errors, "L_RETRIGGER", id, &format!("{path}.flow"), message);
    errors.last_mut().unwrap().fix =
        "Break the loop: remove the write that fires the trigger, change that trigger, or move the work to a script nothing it writes triggers.".into();
}
fn edge(graph: &mut Graph, from: &str, to: &str) {
    graph.entry(from.into()).or_default().push(to.into());
}
/// Whether a script's write (an emit, set or state_set op) fires a trigger op: an emit of the event it waits for, a
/// write to the variable or state field it watches, or a write to a capsule it listens to (from) when it waits for the
/// engine's state.changed.
fn fires(write: &Value, trigger: &Value) -> bool {
    let event = waits_for(trigger);
    if write["name"] == "emit" {
        return write["event"] == event;
    }
    if !["set", "state_set"].contains(&s(&write["name"])) {
        return false;
    }
    if trigger["on"] == "event" {
        let written = if write["name"] == "set" { &write["variable"] } else { &write["capsule"] };
        return trigger["ref"] == "state.changed"
            && (trigger.get("from").is_none() || list(&trigger["from"]).contains(written));
    }
    trigger["on"] == "change"
        && if trigger["source"] == "variable" {
            write["name"] == "set" && write["variable"] == trigger["ref"]
        } else {
            write["name"] == "state_set"
                && write["capsule"] == trigger["ref"]
                && write["field"] == trigger["field"]
        }
}
/// The event a trigger op waits for: an event trigger's ref, the engine's state.changed for a change trigger, and none
/// for the other kinds.
fn waits_for(trigger: &Value) -> &str {
    if trigger["on"] == "event" {
        s(&trigger["ref"])
    } else if trigger["on"] == "change" {
        "state.changed"
    } else {
        ""
    }
}
/// The events a write op can fire a trigger through, as `fires` matches them: an emit's event, and state.changed for
/// a set or state_set.
fn raises(write: &Value) -> &str {
    if write["name"] == "emit" {
        s(&write["event"])
    } else {
        "state.changed"
    }
}
/// The shortest way from `start` back to itself through at least one other node, as the ids along it, both ends
/// included; none when no such way exists.
fn loop_back(graph: &Graph, start: &str) -> Option<Vec<String>> {
    let mut from: BTreeMap<&str, &str> = BTreeMap::new();
    let mut queue = std::collections::VecDeque::from([start]);
    while let Some(at) = queue.pop_front() {
        for next in graph.get(at).into_iter().flatten() {
            if next == start {
                if at == start {
                    continue;
                }
                let mut path = vec![start, at];
                while *path.last().unwrap() != start {
                    path.push(from[path.last().unwrap()]);
                }
                path.reverse();
                return Some(path.into_iter().map(String::from).collect());
            }
            if !from.contains_key(next.as_str()) {
                from.insert(next, at);
                queue.push_back(next);
            }
        }
    }
    None
}
fn reachable(graph: &Graph, starts: impl IntoIterator<Item = String>) -> BTreeSet<String> {
    let mut found = BTreeSet::new();
    let mut pending: Vec<_> = starts.into_iter().collect();
    while let Some(id) = pending.pop() {
        if found.insert(id.clone()) {
            pending.extend(graph.get(&id).into_iter().flatten().cloned());
        }
    }
    found
}
// Postorder supplies a topological evaluation order for acyclic graphs; stateful edges are removed by the caller.
fn order(
    graph: &Graph,
    starts: impl IntoIterator<Item = String>,
) -> (BTreeSet<String>, Vec<String>, bool) {
    let mut state = BTreeMap::new();
    let mut post = vec![];
    let mut cyclic = false;
    for start in starts {
        let mut pending = vec![(start, false)];
        while let Some((id, leaving)) = pending.pop() {
            if leaving {
                state.insert(id.clone(), 2);
                post.push(id);
                continue;
            }
            match state.get(&id) {
                Some(1) => {
                    cyclic = true;
                    continue;
                }
                Some(2) => continue,
                _ => {}
            }
            state.insert(id.clone(), 1);
            pending.push((id.clone(), true));
            for next in graph.get(&id).into_iter().flatten().rev() {
                pending.push((next.clone(), false));
            }
        }
    }
    (state.into_keys().collect(), post, cyclic)
}

pub(super) fn exits(w: &World, o: &Value) -> Vec<String> {
    let kind = s(&o["name"]);
    if w.get("op", kind).is_some_and(|e| e["exits_from"] == "branch_arms") {
        let mut exits = if o["kind"].is_string() {
            vec!["default", "catch", "finally"]
        } else {
            vec!["then", "else", "catch", "finally"]
        }.into_iter().map(String::from).collect::<Vec<_>>();
        if o["kind"].is_string() {
            exits.extend(list(o.get("cases").unwrap_or(&o["ranges"])).iter()
                .map(|a| s(&a["exit"]).into()));
        }
        exits
    } else {
        w.get("op", kind).map(|e| list(&e["exits"]).iter().map(|v| s(v).into()).collect())
            .unwrap_or_default()
    }
}

/// Whether the capsule raises the catalogued event, so an event trigger may name it in from: a table its row selection,
/// an input the input.* event of its own kind, a capsule that declares the setting switching it on (behaviour.signal_*
/// or behaviour.spatial) its signal.* or layout.box, a variable or a capsule with state fields state.changed, and a
/// drawn capsule any other.
pub(super) fn sends(w: &World, id: &str, event: &str) -> bool {
    let Some(c) = w.get("capsule", id) else { return false };
    let Some(t) = w.get("type", s(&c["type"]["id"])) else { return false };
    let renderer = s(&t["renderer"]);
    // The setting as declared: the capsule's own value, else its type's default, else the catalogue's.
    let switched = |setting: &str| {
        c["values"].get(setting).or_else(|| t["defaults"].get(setting))
            .or_else(|| w.get("setting", setting).and_then(|d| d.get("default"))) == Some(&Value::Bool(true))
    };
    if event == "table.row_selected" {
        renderer == "table"
    } else if let Some(kind) = event.strip_prefix("input.") {
        renderer == "input" && c["content"]["props"]["kind"].as_str().unwrap_or("text") == kind
    } else if event == "layout.box" {
        switched("behaviour.spatial")
    } else if let Some(signal) = event.strip_prefix("signal.") {
        switched(&format!("behaviour.signal_{signal}"))
    } else if event == "state.changed" {
        w.op(c)["name"] == "variable" || c["state_fields"].is_object()
    } else if event == "file.opened" {
        // open_file and read_folder_file name the script that takes it, and only a script declaring files: ["open"] or
        // ["read"] takes it.
        w.op(c)["name"] == "script" && list(&w.op(c)["files"]).iter().any(|f| f == "open" || f == "read")
    } else if event == "folder.listed" {
        // BRN-0141: a granted folder is a group capsule, and folder.listed names it.
        renderer == "group"
    } else {
        !renderer.is_empty()
    }
}
/// Whether an event trigger on the event names the capsules it listens to (from): every event whose payload names the
/// capsule it came from.
pub(super) fn sourced(event: &Value) -> bool {
    list(&event["payload"]).iter().any(|p| p["name"] == "capsule")
}

struct Logic<'a> {
    w: &'a World,
    schemas: &'a Schemas,
    ops: BTreeMap<String, Value>,
    ports: &'a types::Ports,
    owners: BTreeMap<String, String>,
    members: Graph,
    children: Graph,
}
impl<'a> Logic<'a> {
    fn new(w: &'a World, schemas: &'a Schemas, ports: &'a types::Ports) -> Self {
        let mut this = Self {
            w,
            schemas,
            ops: BTreeMap::new(),
            ports,
            owners: BTreeMap::new(),
            members: Graph::new(),
            children: Graph::new(),
        };
        for (id, e) in w.capsules() {
            this.ops.insert(id.clone(), w.op(&e.value));
            if let Some(owner) = types::container(w, &e.value) {
                this.owners.insert(id.clone(), s(&owner["id"]).into());
                edge(&mut this.members, s(&owner["id"]), id);
            }
            if let Some(parent) = e.value["home"]["capsule"].as_str() {
                edge(&mut this.children, parent, id);
            }
        }
        this
    }
    fn cap(&self, id: &str) -> &Value {
        self.w.get("capsule", id).unwrap_or(&Value::Null)
    }
    fn op(&self, id: &str) -> &Value {
        self.ops.get(id).unwrap_or(&Value::Null)
    }
    fn kind(&self, id: &str) -> &str {
        s(&self.op(id)["name"])
    }
    fn owner(&self, id: &str) -> &str {
        self.owners.get(id).map(String::as_str).unwrap_or("")
    }
    fn children_of(&self, id: &str) -> impl Iterator<Item = &String> {
        self.members.get(id).into_iter().flatten()
    }
    fn ps(&self, id: &str) -> &[Value] {
        self.ports.get(id).map(Vec::as_slice).unwrap_or(&[])
    }
    fn members(&self, owner: &str, id: &str) -> bool {
        owner == id || self.owner(id) == owner
    }
    fn step(&self, id: &str) -> bool {
        self.w
            .get("op", self.kind(id))
            .is_some_and(|o| o["step"] == true)
    }
    fn call(&self, id: &str) -> bool {
        self.kind(id) == "use" && self.kind(s(&self.op(id)["component"])) == "script"
    }
    fn within(&self, id: &str, root: &str) -> bool {
        let mut at = id;
        let mut seen = BTreeSet::new();
        while seen.insert(at) {
            if at == root {
                return true;
            }
            let Some(parent) = self.cap(at)["home"]["capsule"].as_str() else {
                break;
            };
            at = parent;
        }
        false
    }
    fn exits(&self, id: &str) -> Vec<String> {
        exits(self.w, self.op(id))
    }
    /// A run budget for one capsule (REQ-0010 point 3, ARC-0007 point 5): the world's value, platform.settings's own,
    /// combined with what the capsule or its owner declares by the smaller value (the larger floor for
    /// logic.min_period_ms); with no world value, the declaration, type default or catalogue default.
    fn limit(&self, c: &Value, setting: &str, parents: &[&Value]) -> f64 {
        let scopes: Vec<_> = std::iter::once(c).chain(parents.iter().copied()).collect();
        let combine = |a: f64, b: f64| {
            if setting == "logic.min_period_ms" {
                a.max(b)
            } else {
                a.min(b)
            }
        };
        let system = super::limits::held(self.w, setting);
        let declaration = scopes.iter().find_map(|c| c["values"].get(setting));
        let default = scopes.iter().find_map(|c| {
            self.w
                .get("type", s(&c["type"]["id"]))
                .and_then(|t| t["defaults"].get(setting))
        });
        let declared = declaration
            .or(default)
            .or_else(|| {
                self.w
                    .get("setting", setting)
                    .and_then(|s| s.get("default"))
            })
            .and_then(integer)
            .unwrap_or(f64::INFINITY);
        match (system, declaration) {
            (Some(system), Some(_)) => combine(system, declared),
            (Some(system), None) => system,
            (None, _) => declared,
        }
    }
    fn budget(&self, id: &str) -> f64 {
        integer(&self.op(id)["max_effects"]).unwrap_or(0.0)
    }
    fn component_effects(&self, id: &str) -> f64 {
        let o = self.op(id);
        let Some(component) = o["component"].as_str() else {
            return 0.0;
        };
        let times = if o["each"] == true {
            integer(&o["max_items"]).unwrap_or(0.0)
        } else if LIST_CALLS.contains(&self.kind(id)) {
            super::limits::bound(self.w, &o["value_type"]["max_items"]).unwrap_or(0.0)
        } else {
            1.0
        };
        times * self.budget(component)
    }
    /// Whether a step can move money: a money-moving effect (its own declaration or its catalogue action's), or a use of
    /// a script one of whose steps can (ticket 2564).
    fn moves_money(&self, id: &str, seen: &mut BTreeSet<String>) -> bool {
        if !seen.insert(id.to_string()) {
            return false;
        }
        let o = self.op(id);
        if self.kind(id) == "effect" {
            return o["moves_money"] == true || self.w.get("effect", s(&o["action"])).is_some_and(|a| a["moves_money"] == true);
        }
        if !self.call(id) {
            return false;
        }
        let callee: Vec<String> = self.children_of(s(&o["component"])).cloned().collect();
        callee.iter().any(|child| self.moves_money(child, seen))
    }
    fn program_effects(&self, id: &str) -> f64 {
        match self.kind(id) {
            "emit" => 1.0,
            "program" => self.budget(id),
            _ if self.kind(s(&self.op(id)["component"])) == "program" => self.component_effects(id),
            _ => 0.0,
        }
    }
    fn compensation(&self, id: &str) -> Vec<String> {
        let mut seen = BTreeSet::from([id.to_string()]);
        let mut at = id;
        let mut chain = vec![];
        while let Some(next) = self.op(at)["compensate"].as_str() {
            if self.w.get("capsule", next).is_none() || !seen.insert(next.into()) {
                break;
            }
            chain.push(next.into());
            at = next;
        }
        chain
    }
    fn port<'b>(
        &'b self,
        owner: &str,
        endpoint: &Value,
        direction: &str,
        path: &str,
        errors: &mut Vec<Diagnostic>,
    ) -> Option<&'b Value> {
        let id = s(&endpoint["capsule"]);
        let name = s(&endpoint["port"]);
        if !self.members(owner, id) {
            issue(
                errors,
                "L_WIRE_MEMBER",
                owner,
                path,
                format!("wire capsule {id} is not inside this component"),
            );
        }
        let Some(p) = self.ps(id).iter().find(|p| p["name"] == name) else {
            issue(
                errors,
                "L_WIRE_PORT",
                owner,
                &format!("{path}.port"),
                format!("{id} has no port {name}"),
            );
            errors.last_mut().unwrap().nearest =
                nearest(name, self.ps(id).iter().map(|p| s(&p["name"])));
            return None;
        };
        let want = if id == owner {
            if direction == "out" {
                "in"
            } else {
                "out"
            }
        } else {
            direction
        };
        if p["direction"] != want {
            issue(
                errors,
                "L_WIRE_DIRECTION",
                owner,
                path,
                format!(
                    "{id}.{name} is an {} port, wired as {direction}",
                    s(&p["direction"])
                ),
            );
        }
        Some(p)
    }
    fn wires(
        &self,
        id: &str,
        c: &Value,
        path: &str,
        supplied: &mut BTreeSet<(String, String)>,
        errors: &mut Vec<Diagnostic>,
    ) {
        let kind = self.kind(id);
        if c.get("flow").is_some() && kind != "script" {
            issue(
                errors,
                "L_FLOW_OWNER",
                id,
                &format!("{path}.flow"),
                "only a script capsule has a flow",
            );
        }
        if c.get("finally").is_some() && kind != "script" {
            issue(
                errors,
                "L_FINALLY_OWNER",
                id,
                &format!("{path}.finally"),
                "only a script capsule declares a finally entry",
            );
        }
        if c.get("verdict").is_some() && kind != "program" {
            issue(
                errors,
                "L_VERDICT_OWNER",
                id,
                &format!("{path}.verdict"),
                "only a program capsule has a verdict",
            );
        }
        if !["wires", "verdict", "flow"]
            .iter()
            .any(|k| c.get(*k).is_some())
        {
            return;
        }
        if !["program", "script", "state_machine"].contains(&kind) {
            issue(
                errors,
                "L_WIRE_OWNER",
                id,
                path,
                "only a program, script or state_machine capsule has wires",
            );
        }
        let mut writers = BTreeMap::new();
        for child in std::iter::once(id).chain(self.children_of(id).map(String::as_str)) {
            for b in list(&self.cap(child)["bindings"]) {
                writers.insert((child.to_string(), s(&b["port"]).to_string()), 1usize);
            }
        }
        let mut graph = Graph::new();
        for (i, wire) in list(&c["wires"]).iter().enumerate() {
            let at = format!("{path}.wires[{i}]");
            let a = self.port(id, &wire["from"], "out", &format!("{at}.from"), errors);
            let b = self.port(id, &wire["to"], "in", &format!("{at}.to"), errors);
            let from = s(&wire["from"]["capsule"]);
            let to = s(&wire["to"]["capsule"]);
            let key = (to.to_string(), s(&wire["to"]["port"]).to_string());
            if let (Some(a), Some(b)) = (a, b) {
                supplied.insert(key.clone());
                // The ARC-0007 point 4 ruling: a wire joins when every value its source carries fits its target.
                if !types::fits(self.w, &a["value_type"], &b["value_type"]) {
                    secret_wire(errors, id, &at, from, to, &a["value_type"], &b["value_type"]);
                }
            }
            let n = writers.entry(key).or_insert(0);
            *n += 1;
            if b.is_some_and(|p| p["many"] != true) && *n > 1 {
                issue(
                    errors,
                    "L_WRITERS",
                    id,
                    &format!("{at}.to"),
                    "input has more than one writer",
                );
            }
            if from != id
                && to != id
                && !self
                    .w
                    .get("op", self.kind(to))
                    .is_some_and(|e| e["stateful"] == true)
            {
                edge(&mut graph, from, to);
            }
        }
        if order(&graph, graph.keys().cloned()).2 {
            issue(
                errors,
                "L_WIRE_CYCLE",
                id,
                &format!("{path}.wires"),
                "wires make a loop with no stateful op on it",
            );
        }
        if c.get("verdict").is_some() {
            if let Some(p) = self.port(id, &c["verdict"], "out", &format!("{path}.verdict"), errors)
            {
                if p["value_type"]["kind"] != "bool" {
                    issue(
                        errors,
                        "L_VERDICT_TYPE",
                        id,
                        &format!("{path}.verdict"),
                        "the verdict must be a true/false output",
                    );
                }
            }
        }
    }
    fn operation(&self, id: &str, c: &Value, path: &str, errors: &mut Vec<Diagnostic>) {
        let o = self.op(id);
        let kind = self.kind(id);
        let at = format!("{path}.logic.op");
        if kind == "script" && o.get("max_effects").is_none() {
            issue(
                errors,
                "L_EFFECT_DECLARATION",
                id,
                &at,
                "script must declare max_effects on itself or its type",
            );
        }
        if c.get("machine").is_some() && kind != "state_machine" {
            issue(
                errors,
                "L_MACHINE_OWNER",
                id,
                &format!("{path}.machine"),
                "only a state_machine capsule declares a machine",
            );
        }
        let mut bindings = BTreeSet::new();
        for (i, b) in list(&c["bindings"]).iter().enumerate() {
            if !bindings.insert(s(&b["port"])) {
                issue(
                    errors,
                    "L_BINDING_DUPLICATE",
                    id,
                    &format!("{path}.bindings[{i}]"),
                    "a port is bound twice",
                );
            }
            if b["source"]["kind"] == "variable"
                && self.op(s(&b["source"]["ref"]))["audience"] != "shared"
            {
                issue(
                    errors,
                    "L_LOCAL_BINDING",
                    id,
                    &format!("{path}.bindings[{i}]"),
                    "a local variable must be wired inside its component",
                );
            }
        }
        if c.get("logic").is_none() {
            return;
        }
        if self
            .w
            .get("type", s(&c["type"]["id"]))
            .is_some_and(|t| policy(t, "logic.bypassed") == "off")
        {
            issue(
                errors,
                "L_LOGIC_POLICY",
                id,
                &at,
                "capsule type has logic switched off",
            );
        }
        let period = match kind {
            "timer" | "debounce" | "throttle" => o.get("duration_ms"),
            "count_in_window" => o.get("window_ms"),
            "trigger" if o["on"] == "clock" => o.get("every_ms"),
            _ => None,
        };
        if let Some(period) = period.and_then(integer) {
            let owner = if self.owner(id).is_empty() {
                c
            } else {
                self.cap(self.owner(id))
            };
            let floor = self.limit(owner, "logic.min_period_ms", &[]);
            if period < floor {
                issue(
                    errors,
                    "L_PERIOD",
                    id,
                    &at,
                    format!("period {period} ms is below logic.min_period_ms {floor}"),
                );
            }
        }
        // Core 26 (BRN-0130): a wait waits for an event, or with none for its duration_ms, which has no timeout.
        if kind == "wait" && (o.get("event").is_some() == o.get("duration_ms").is_some()
            || (o.get("duration_ms").is_some() && o.get("timeout_ms").is_some()))
        {
            issue(
                errors,
                "L_WAIT_KIND",
                id,
                &at,
                "a wait names an event, or a duration_ms with no timeout_ms: one of the two",
            );
        }
        if kind == "branch" && o["kind"].is_string() {
            let arms = list(o.get("cases").unwrap_or(&o["ranges"]));
            let mut exits = BTreeSet::new();
            if arms.iter().any(|a| {
                !exits.insert(s(&a["exit"])) || RESERVED_BRANCH_EXITS.contains(&s(&a["exit"]))
            }) {
                issue(
                    errors,
                    "L_BRANCH_EXITS",
                    id,
                    &at,
                    "branch exits must be unique and not reserved",
                );
            }
            if o["kind"] == "union" {
                let mut cases = BTreeSet::new();
                if arms.iter().any(|a| {
                    !cases.insert(s(&a["case"]))
                        || o["value_type"]["cases"].get(s(&a["case"])).is_none()
                }) {
                    issue(
                        errors,
                        "L_BRANCH_CASES",
                        id,
                        &at,
                        "branch cases must be unique declared union cases",
                    );
                }
            }
        }
        if kind == "variable"
            && o["audience"] == "local"
            && !["program", "script", "state_machine"].contains(&self.kind(self.owner(id)))
        {
            issue(
                errors,
                "L_VARIABLE_OWNER",
                id,
                &at,
                "a local variable lives inside a program, script or state_machine",
            );
        }
        if ["state_get", "state_set"].contains(&kind) {
            let target = s(&o["capsule"]);
            let field = &self.cap(target)["state_fields"][s(&o["field"])];
            if field["audience"] == "local" && !self.within(id, target) {
                issue(
                    errors,
                    "L_LOCAL_STATE",
                    id,
                    &at,
                    "cannot access a local state field from another instance",
                );
            }
            if kind == "state_set" && field["lifetime"] == "world" {
                issue(
                    errors,
                    "L_STATE_WORLD",
                    id,
                    &at,
                    "state_set writes a world-lifetime state field, which the store doesn't keep; keep a world value in a world-lifetime variable",
                );
            }
        }
        if ["timer_start", "timer_cancel"].contains(&kind) {
            let timer = s(&o["timer"]);
            let owner = self.owner(id);
            if self.kind(timer) != "timer"
                || self.kind(owner) != "script"
                || self.owner(timer) != owner
            {
                issue(
                    errors,
                    "L_TIMER_OWNER",
                    id,
                    &at,
                    "timer operation requires a timer owned by the same script",
                );
            } else if kind == "timer_start"
                && !list(&self.cap(owner)["wires"]).iter().any(|w| {
                    w["from"]["capsule"] == id
                        && w["from"]["port"] == "started"
                        && w["to"]["capsule"] == timer
                        && w["to"]["port"] == "start"
                })
            {
                issue(
                    errors,
                    "L_TIMER_START_WIRE",
                    id,
                    &at,
                    "timer_start must wire started to its timer start input",
                );
            }
        }
        let ty = s(&c["type"]["id"]);
        if kind == "fail" {
            if !["rule", "step"].contains(&ty) {
                issue(
                    errors,
                    "L_STEP_TYPE",
                    id,
                    &at,
                    "fail runs on a rule or step capsule",
                );
            }
        } else if self.step(id) != (ty == "step") {
            issue(
                errors,
                "L_STEP_TYPE",
                id,
                &at,
                "step capsule and catalogue script-step kind must agree",
            );
        }
        if self.step(id)
            && ty == "step"
            && self.kind(self.owner(id)) != "script"
            && !(self.kind(self.owner(id)) == "state_machine" && ["set", "effect"].contains(&kind))
        {
            issue(
                errors,
                "L_STEP_OWNER",
                id,
                &at,
                format!("a {kind} step lives inside a script"),
            );
        }
        // FAIL-0016: the runtime calls a script only from inside a script (crates/capsule-runtime/src/script.rs
        // call_step); a program's or machine's use runs a program and refuses a script when the call runs.
        if self.call(id) && self.kind(self.owner(id)) != "script" {
            issue(
                errors,
                "L_SCRIPT_USE_OWNER",
                id,
                &at,
                format!(
                    "a use of script {} lives inside a script; a program or state_machine can use only a program",
                    s(&o["component"])
                ),
            );
        }
        let timeout = if kind == "effect" {
            Some("logic.effect_timeout_ms")
        } else if EVENT_WAITS.contains(&kind) {
            Some("logic.wait_timeout_ms")
        } else if self.call(id) {
            Some("logic.call_timeout_ms")
        } else {
            None
        };
        if let Some(setting) = timeout {
            if self.w.get("setting", setting).is_none() {
                issue(
                    errors,
                    "L_TIMEOUT_SETTING",
                    id,
                    &at,
                    format!("missing timeout setting {setting}"),
                );
            } else {
                let mut declaration = c.clone();
                if let Some(explicit) = o.get("timeout_ms") {
                    declaration["values"][setting] = explicit.clone();
                }
                let parents = if self.owner(id).is_empty() {
                    vec![]
                } else {
                    vec![self.cap(self.owner(id))]
                };
                let effective = self.limit(&declaration, setting, &parents);
                if integer(&o["timeout_ms"]).is_some_and(|n| n > effective) {
                    issue(
                        errors,
                        "L_TIMEOUT_LIMIT",
                        id,
                        &format!("{at}.timeout_ms"),
                        format!("timeout exceeds system limit {effective}"),
                    );
                }
            }
        } else if o.get("timeout_ms").is_some() {
            issue(
                errors,
                "L_TIMEOUT_KIND",
                id,
                &format!("{at}.timeout_ms"),
                "timeout_ms on a use is only for a script call",
            );
        }
        if kind == "trigger" {
            let on = s(&o["on"]);
            // An event that names the capsule it came from (its payload's capsule) is heard only from the capsules the
            // trigger names, so a script never runs on another table's or another app's event.
            let sourced = on == "event" && self.w.get("event", s(&o["ref"])).is_some_and(sourced);
            let message = if ["event", "button"].contains(&on) && o.get("ref").is_none() {
                Some("an event or button trigger names what it listens to (ref)")
            } else if on == "timer" && o.get("ref").is_none() {
                Some("a timer trigger names the timer it wakes on (ref)")
            } else if on == "clock" && integer(&o["every_ms"]).is_none_or(|n| n == 0.0) {
                Some("a clock trigger needs every_ms")
            } else if on != "clock" && o.get("every_ms").is_some() {
                Some("every_ms is only for clock triggers")
            } else if ["call", "clock"].contains(&on) && o.get("ref").is_some() {
                Some("ref is only for event, button or change triggers")
            } else if on != "change" && (o.get("source").is_some() || o.get("field").is_some()) {
                Some("source and field are only for change triggers")
            } else if on == "change" && !["variable", "state"].contains(&s(&o["source"])) {
                Some("a change trigger needs source variable or state")
            } else if on == "change" && o["source"] == "variable" && o.get("field").is_some() {
                Some("variable change triggers cannot declare field")
            } else if sourced && o.get("from").is_none() {
                Some("an event trigger names the capsules it listens to (from)")
            } else if !sourced && o.get("from").is_some() {
                Some("from is only for event triggers on an event that names the capsule it came from")
            } else {
                None
            };
            if let Some(message) = message {
                issue(errors, "L_TRIGGER", id, &at, message);
            } else if sourced {
                let event = s(&o["ref"]);
                for (i, source) in list(&o["from"]).iter().enumerate() {
                    let source = s(source);
                    if !sends(self.w, source, event) {
                        let why = if self.w.get("capsule", source).is_none() { "is no capsule" } else { "doesn't raise it" };
                        issue(errors, "L_TRIGGER_SOURCE", id, &format!("{at}.from[{i}]"), format!("{event} trigger listens to {source}, which {why}"));
                        errors.last_mut().unwrap().fix = "Name in from only capsules that raise the event: a table for table.row_selected, an input of that kind for input.*, a capsule declaring the setting on for signal.* or layout.box, a variable or stateful capsule for state.changed, a drawn capsule for any other.".into();
                    }
                }
            } else if on == "timer" {
                // A timer trigger wakes on one of its own script's timers: the run it starts takes that timer's due.
                let timer = s(&o["ref"]);
                let owner = self.owner(id);
                if self.kind(timer) != "timer" || self.kind(owner) != "script" || self.owner(timer) != owner {
                    issue(errors, "L_TIMER_OWNER", id, &at, "a timer trigger wakes on a timer owned by the same script");
                }
            }
            if on == "change" {
                let target = s(&o["ref"]);
                if o["source"] == "variable"
                    && self.op(target)["audience"] == "local"
                    && self.owner(target) != self.owner(id)
                {
                    issue(
                        errors,
                        "L_TRIGGER_LOCAL",
                        id,
                        &at,
                        "change trigger cannot observe a local variable in another component",
                    );
                }
                if o["source"] == "state"
                    && self.cap(target)["state_fields"][s(&o["field"])]["audience"] == "local"
                    && !self.within(id, target)
                {
                    issue(
                        errors,
                        "L_TRIGGER_LOCAL",
                        id,
                        &at,
                        "change trigger cannot observe local state in another instance",
                    );
                }
            }
        }
        if kind == "emit" {
            if let Some(event) = self.w.get("event", s(&o["event"])) {
                if !list(&event["raised_by"]).iter().any(|v| v == "logic") {
                    issue(
                        errors,
                        "L_EMIT_SOURCE",
                        id,
                        &at,
                        "emit names an event only raised by the renderer or engine",
                    );
                }
                if event["needs_approval"] == true && o["needs_approval"] != true {
                    issue(
                        errors,
                        "L_APPROVAL",
                        id,
                        &at,
                        "emit cannot lower its event approval requirement",
                    );
                }
            }
        }
        // Goal 28e: a script reaches files only through the file effects it declares, and reads content only from a file
        // the person picked for it.
        // BRN-0141: a folder the person granted is reached only through the folder effects a script declares (folder to pick
        // and list it, read to read a file in it, write to save into it).
        let file_use: Option<&[&str]> = match kind {
            "effect" => match s(&o["action"]) {
                "open_file" => Some(&["open"]),
                "save_file" => Some(&["save"]),
                "open_folder" | "list_folder" => Some(&["folder"]),
                "read_folder_file" => Some(&["read"]),
                "save_to_folder" => Some(&["write"]),
                _ => None,
            },
            "csv_read" => Some(&["open", "read"]),
            _ => None,
        };
        if let Some(need) = file_use {
            let owner = self.owner(id);
            let declared = self.kind(owner) == "script" && list(&self.op(owner)["files"]).iter().any(|f| need.iter().any(|n| f == n));
            if !declared {
                let what = if kind == "csv_read" { "reads a file's content".to_string() } else { format!("takes {}", s(&o["action"])) };
                let need = need.iter().map(|n| format!("\"{n}\"")).collect::<Vec<_>>().join("] or [");
                issue(errors, "L_FILE_UNDECLARED", id, &at,
                    format!("{id} {what}, but its script doesn't declare files: [{need}]; a script declares the file effects it takes"));
            }
        }
        // BRN-0141: a granted folder is a group capsule. A folder effect's folder is a constant naming a group capsule, so
        // the folder it reaches is the one the person picked for that capsule and no other.
        if kind == "effect" && matches!(s(&o["action"]), "open_folder" | "list_folder" | "read_folder_file" | "save_to_folder") {
            let owner = self.owner(id);
            let into: Vec<&Value> = list(&self.cap(owner)["wires"]).iter()
                .filter(|w| w["to"]["capsule"] == id && w["to"]["port"] == "folder").collect();
            let group = |w: &&Value| {
                let t = self.op(s(&w["from"]["capsule"]));
                t["name"] == "const" && self.w.get("capsule", s(&t["value"]))
                    .and_then(|c| self.w.get("type", s(&c["type"]["id"])))
                    .is_some_and(|ty| ty["renderer"] == "group")
            };
            if into.is_empty() || !into.iter().all(group) {
                issue(errors, "L_FOLDER_GROUP", id, &at,
                    format!("{id}'s folder is a granted folder's group capsule; wire a constant naming a group capsule to its folder"));
            }
        }
        if kind == "csv_read" {
            let owner = self.owner(id);
            let into: Vec<&Value> = list(&self.cap(owner)["wires"]).iter()
                .filter(|w| w["to"]["capsule"] == id && w["to"]["port"] == "file").collect();
            let picked = |w: &&Value| {
                let from = s(&w["from"]["capsule"]);
                let t = self.op(from);
                w["from"]["port"] == "file" && self.owner(from) == owner && t["name"] == "trigger" && t["on"] == "event" && t["ref"] == "file.opened"
            };
            if into.is_empty() || !into.iter().all(picked) {
                issue(errors, "L_FILE_SOURCE", id, &at,
                    format!("{id} reads a file only straight from its own script's file.opened trigger, the file the person picked; wire that trigger's file to its file"));
            }
        }
        if kind == "effect" {
            if let Some(action) = self.w.get("effect", s(&o["action"])) {
                if action["moves_money"] == true && o["moves_money"] != true {
                    issue(
                        errors,
                        "L_EFFECT_MONEY",
                        id,
                        &at,
                        "effect cannot lower the catalogue's money-moving declaration",
                    );
                }
                if (action["needs_approval"] == true || action["handler"] == "request")
                    && o["needs_approval"] != true
                {
                    issue(
                        errors,
                        "L_APPROVAL",
                        id,
                        &at,
                        "effect cannot drop the catalogue's approval requirement",
                    );
                }
            }
            if o["moves_money"] == true && o["needs_approval"] != true {
                issue(
                    errors,
                    "L_APPROVAL",
                    id,
                    &at,
                    "a money-moving effect must need approval",
                );
            }
            if let Some(undo) = o["compensate"].as_str() {
                if self.kind(undo) != "effect"
                    || self.cap(undo)["type"]["id"] != "step"
                    || self.owner(undo) != self.owner(id)
                {
                    issue(
                        errors,
                        "L_COMPENSATION_OWNER",
                        id,
                        &format!("{at}.compensate"),
                        "compensation must be an effect step in the same script",
                    );
                }
                let mut seen = BTreeSet::from([id]);
                let mut at_id = id;
                while let Some(next) = self.op(at_id)["compensate"].as_str() {
                    if !seen.insert(next) {
                        issue(
                            errors,
                            "L_COMPENSATION_CYCLE",
                            id,
                            &at,
                            "compensation chain is recursive",
                        );
                        break;
                    }
                    at_id = next;
                }
            }
        }
        if kind == "use" && ((o["each"] == true) != o.get("max_items").is_some()) {
            issue(
                errors,
                "L_USE_EACH",
                id,
                &at,
                "use each and max_items must be declared together",
            );
        }
        // Decision money_loop_batch_approval: only a use with each runs a batch, so only it may ask for one approval.
        if kind == "use" && o.get("batch_approval").is_some() && o["each"] != true {
            issue(errors, "L_USE_EACH", id, &at, "use batch_approval needs each");
        }
    }

    fn script(&self, id: &str, c: &Value, path: &str, errors: &mut Vec<Diagnostic>) {
        let all_steps: Vec<_> = self
            .children_of(id)
            .filter(|child| self.cap(child)["type"]["id"] == "step" || self.call(child))
            .cloned()
            .collect();
        let undo: BTreeSet<_> = all_steps
            .iter()
            .flat_map(|s| self.compensation(s))
            .collect();
        let steps: BTreeSet<_> = all_steps
            .into_iter()
            .filter(|s| !undo.contains(s))
            .collect();
        let triggers: Vec<_> = steps
            .iter()
            .filter(|s| self.kind(s) == "trigger")
            .cloned()
            .collect();
        let cleanup = c["finally"].as_str();
        let mut graph = Graph::new();
        let mut used = BTreeSet::new();
        let mut listed = BTreeSet::new();
        let mut caught: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
        if cleanup.is_some_and(|s| !steps.contains(s)) {
            issue(
                errors,
                "L_FINALLY_ENTRY",
                id,
                &format!("{path}.finally"),
                "finally entry must be a normal step of this script",
            );
        }
        for (i, f) in list(&c["flow"]).iter().enumerate() {
            let from = s(&f["from"]);
            let to = s(&f["to"]);
            let exit = s(&f["exit"]);
            let at = format!("{path}.flow[{i}]");
            if !steps.contains(from) || !steps.contains(to) {
                issue(
                    errors,
                    "L_FLOW_MEMBER",
                    id,
                    &at,
                    "flow endpoints must be normal steps of this script",
                );
                continue;
            }
            let exits = self.exits(from);
            if !exits.iter().any(|e| e == exit) {
                issue(
                    errors,
                    "L_FLOW_EXIT",
                    id,
                    &format!("{at}.exit"),
                    format!("{from} has no {exit} exit"),
                );
                errors.last_mut().unwrap().nearest =
                    nearest(exit, exits.iter().map(String::as_str));
            }
            if exit == "catch" {
                let codes: BTreeSet<_> = f
                    .get("codes")
                    .map(|v| list(v).iter().map(s).collect())
                    .unwrap_or(BTreeSet::from(["*"]));
                // Cancelling a waiting run ends it with cancelled past every catch exit (BRN-0130, research P3), and
                // nothing else makes a wait fail with it, so a wait's catch can't take it.
                if codes.contains("cancelled") && EVENT_WAITS.contains(&self.kind(from)) {
                    issue(
                        errors,
                        "L_CATCH_CANCELLED",
                        id,
                        &format!("{at}.codes"),
                        format!("{from} waits, and a cancelled run ends past its catch exits: cancelled is never caught there"),
                    );
                }
                let prior = caught.entry(from).or_default();
                if prior.contains("*")
                    || (codes.contains("*") && !prior.is_empty())
                    || !prior.is_disjoint(&codes)
                {
                    issue(
                        errors,
                        "L_CATCH_OVERLAP",
                        id,
                        &at,
                        "catch exits from a step overlap",
                    );
                }
                prior.extend(codes);
            } else {
                if f.get("codes").is_some() {
                    issue(
                        errors,
                        "L_CATCH_CODES",
                        id,
                        &at,
                        "codes are only allowed on a catch exit",
                    );
                }
                let repeat = !listed.insert((from, exit, to));
                if !used.insert((from.to_string(), exit.to_string())) {
                    issue(
                        errors,
                        "L_FLOW_DUPLICATE",
                        id,
                        &at,
                        if repeat {
                            "the same flow is listed twice"
                        } else {
                            "exit leads to more than one step"
                        },
                    );
                }
            }
            if exit == "finally" && cleanup != Some(to) {
                issue(
                    errors,
                    "L_FINALLY_ROUTE",
                    id,
                    &at,
                    "a finally exit must lead to the script finally entry",
                );
            }
            if self.kind(to) == "trigger" {
                issue(
                    errors,
                    "L_TRIGGER_INCOMING",
                    id,
                    &at,
                    "flow leads into a trigger; a trigger only starts a script",
                );
            }
            edge(&mut graph, from, to);
        }
        let reach_skipping = |skip: &dyn Fn(&Value) -> bool| {
            let mut next = Graph::new();
            for f in list(&c["flow"]) {
                if !skip(f) {
                    edge(&mut next, s(&f["from"]), s(&f["to"]));
                }
            }
            reachable(&next, triggers.clone())
        };
        for step in &steps {
            if self.kind(step) == "loop" {
                let start = |exit: &str| {
                    list(&c["flow"])
                        .iter()
                        .find(|f| f["from"] == step.as_str() && f["exit"] == exit)
                        .map(|f| s(&f["to"]).to_string())
                };
                let body = reachable(&graph, start("body"));
                let done = reachable(&graph, start("done"));
                let bypass = reach_skipping(&|f| f["from"] == step.as_str() && f["exit"] == "body");
                for (i, wire) in list(&c["wires"]).iter().enumerate() {
                    if wire["from"]["capsule"] != step.as_str() || wire["from"]["port"] != "index" {
                        continue;
                    }
                    let mut consumers = BTreeSet::new();
                    let mut seen = BTreeSet::new();
                    let mut pending = vec![s(&wire["to"]["capsule"]).to_string()];
                    while let Some(next) = pending.pop() {
                        if !seen.insert(next.clone()) {
                            continue;
                        }
                        if steps.contains(&next) {
                            consumers.insert(next);
                        } else {
                            pending.extend(
                                list(&c["wires"])
                                    .iter()
                                    .filter(|w| w["from"]["capsule"] == next)
                                    .map(|w| s(&w["to"]["capsule"]).to_string()),
                            );
                        }
                    }
                    if consumers.is_empty()
                        || consumers
                            .iter()
                            .any(|c| !body.contains(c) || done.contains(c) || bypass.contains(c))
                    {
                        issue(
                            errors,
                            "L_LOOP_INDEX",
                            id,
                            &format!("{path}.wires[{i}]"),
                            "loop index is only readable inside its body",
                        );
                    }
                }
            }
            if self.kind(step) == "branch" && self.op(step)["kind"].is_string() {
                for exit in self
                    .exits(step)
                    .into_iter()
                    .filter(|e| !["catch", "finally"].contains(&e.as_str()))
                {
                    if !used.contains(&(step.clone(), exit.clone())) {
                        issue(
                            errors,
                            "L_BRANCH_ROUTE",
                            id,
                            &format!("{path}.flow"),
                            format!("multi-way branch {step} needs its {exit} exit"),
                        );
                    }
                }
            }
            if self.kind(step) == "timer_cancel" {
                let starters: BTreeSet<_> = steps
                    .iter()
                    .filter(|s| {
                        self.kind(s) == "timer_start"
                            && self.op(s)["timer"] == self.op(step)["timer"]
                    })
                    .cloned()
                    .collect();
                let bypass =
                    reach_skipping(&|f| starters.contains(s(&f["from"])) && f["exit"] == "next");
                if starters.is_empty() || bypass.contains(step) {
                    issue(
                        errors,
                        "L_TIMER_DOMINANCE",
                        id,
                        &format!("{path}.flow"),
                        "timer_cancel must follow a successful start of its timer on every path",
                    );
                }
            }
        }
        if triggers.is_empty() {
            issue(
                errors,
                "L_TRIGGER_MISSING",
                id,
                &format!("{path}.flow"),
                "a script needs a trigger",
            );
        }
        let (reached, post, cyclic) = order(&graph, triggers.clone());
        if cyclic {
            issue(
                errors,
                "L_FLOW_CYCLE",
                id,
                &format!("{path}.flow"),
                "the flow loops back on itself; repeat steps with a loop step instead",
            );
        }
        for step in &steps {
            if !reached.contains(step) {
                issue(
                    errors,
                    "L_FLOW_UNREACHABLE",
                    id,
                    &format!("{path}.flow"),
                    format!("step {step} cannot be reached from a trigger"),
                );
            }
        }
        if let Some(cleanup) = cleanup.filter(|s| steps.contains(*s)) {
            let cleanup_nodes = reachable(&graph, [cleanup.to_string()]);
            // A finite acyclic suffix is guaranteed only when every outgoing path reaches cleanup.
            let mut guaranteed = BTreeSet::from([cleanup.to_string()]);
            loop {
                let prior = guaranteed.len();
                for step in &steps {
                    if graph.get(step).is_some_and(|next| {
                        !next.is_empty() && next.iter().all(|n| guaranteed.contains(n))
                    }) {
                        guaranteed.insert(step.clone());
                    }
                }
                if prior == guaranteed.len() {
                    break;
                }
            }
            for step in steps.iter().filter(|s| !cleanup_nodes.contains(*s)) {
                if !used.contains(&(step.clone(), "finally".into())) {
                    issue(
                        errors,
                        "L_FINALLY_COVERAGE",
                        id,
                        &format!("{path}.flow"),
                        format!("finally path can be skipped: {step} has no finally exit"),
                    );
                }
                for exit in self
                    .exits(step)
                    .into_iter()
                    .filter(|e| !["catch", "finally"].contains(&e.as_str()))
                {
                    if !used.contains(&(step.clone(), exit.clone())) {
                        issue(
                            errors,
                            "L_FINALLY_COVERAGE",
                            id,
                            &format!("{path}.flow"),
                            format!("finally path can be skipped: {step} has no {exit} exit"),
                        );
                    }
                }
                if !guaranteed.contains(step) {
                    issue(
                        errors,
                        "L_FINALLY_COVERAGE",
                        id,
                        &format!("{path}.flow"),
                        format!("finally path can be skipped from {step}"),
                    );
                }
            }
        }
        self.retrigger(id, path, errors);
        if !cyclic {
            let worst = self.worst_steps(id, &mut BTreeSet::new());
            let budget = self.limit(c, "logic.step_budget", &[]);
            if worst > budget {
                issue(
                    errors,
                    "L_STEP_BUDGET",
                    id,
                    &format!("{path}.flow"),
                    format!("may take up to {worst} steps, over its logic.step_budget of {budget}"),
                );
            }
        }
        let mut passes: BTreeMap<String, f64> = BTreeMap::new();
        for trigger in &triggers {
            let mut visits = BTreeMap::from([(trigger.clone(), 1.0f64)]);
            for step in post.iter().rev() {
                let k = visits.get(step).copied().unwrap_or(0.0);
                if k == 0.0 {
                    continue;
                }
                let most = passes.entry(step.clone()).or_default();
                *most = most.max(k);
                let times = integer(&self.op(step)["max_iterations"]).unwrap_or(1.0);
                for f in list(&c["flow"])
                    .iter()
                    .filter(|f| f["from"] == step.as_str() && steps.contains(s(&f["to"])))
                {
                    *visits.entry(s(&f["to"]).to_string()).or_default() +=
                        if f["exit"] == "body" { k * times } else { k };
                }
            }
        }
        let mut effects: f64 = self
            .children_of(id)
            .map(|child| self.program_effects(child))
            .sum();
        for (step, k) in passes {
            if self.kind(&step) == "effect" {
                effects += k * (1.0 + self.compensation(&step).len() as f64);
            } else if self.call(&step) {
                effects += k * self.component_effects(&step);
            }
        }
        if effects > self.budget(id) {
            issue(
                errors,
                "L_EFFECT_BUDGET",
                id,
                &format!("{path}.logic.op.max_effects"),
                format!(
                    "may run up to {effects} effects, over its max_effects of {}",
                    self.budget(id)
                ),
            );
        }
        // Ticket 2564 (decision scripting_choices): a money-moving effect runs in a loop only under one approval of the
        // whole batch, as the retired validate.mjs checked. A step a loop's body reaches runs once per pass; a
        // money-moving effect there, or a use of a script that can move money, needs that loop or an enclosing one to
        // set batch_approval.
        // Every path counts (review round 2, task-2587-finding-1): a step is refused when some path from a trigger enters an
        // unbatched loop's body and reaches it without entering a batched loop's body. An effect undone by a money-moving
        // compensation moves money too (task-2587-finding-3).
        let batched: BTreeSet<&String> = steps.iter()
            .filter(|step| self.kind(step) == "loop" && self.op(step)["batch_approval"] == true).collect();
        let unbatched_pass = |f: &Value| batched.iter().any(|b| f["from"] == b.as_str()) && f["exit"] == "body";
        let free = reach_skipping(&unbatched_pass);
        let mut unbatched_flow = Graph::new();
        for f in list(&c["flow"]) {
            if !unbatched_pass(f) {
                edge(&mut unbatched_flow, s(&f["from"]), s(&f["to"]));
            }
        }
        let loops: Vec<(&String, BTreeSet<String>, BTreeSet<String>)> = steps
            .iter()
            .filter(|step| self.kind(step) == "loop")
            .map(|step| {
                let body = list(&c["flow"])
                    .iter()
                    .find(|f| f["from"] == step.as_str() && f["exit"] == "body")
                    .map(|f| s(&f["to"]).to_string());
                let unapproved = if batched.contains(step) || !free.contains(step.as_str()) { BTreeSet::new() }
                    else { reachable(&unbatched_flow, body.clone()) };
                (step, reachable(&graph, body), unapproved)
            })
            .collect();
        // A use with each runs its script once per item, a batch outside any loop (2026-11-08 IMP-0022 re-audit): a use each
        // of a script that can move money needs its own batch_approval unless every path to it enters a batched loop's
        // body. In an unbatched loop it keeps the loop's refusal alone, one per step.
        let own_money = |step: &str| self.kind(step) == "effect" && self.moves_money(step, &mut BTreeSet::new());
        for step in &steps {
            let around: Vec<_> = loops.iter().filter(|(_, _, unapproved)| unapproved.contains(step)).collect();
            if around.is_empty() {
                let o = self.op(step);
                if self.call(step) && o["each"] == true && o["batch_approval"] != true && free.contains(step.as_str())
                    && self.moves_money(step, &mut BTreeSet::new())
                {
                    let message = format!(
                        "{step} uses {}, which can move money, once per item (each), and neither it nor a loop around it sets batch_approval",
                        s(&o["component"])
                    );
                    issue(errors, "L_LOOP_MONEY", id, &format!("{path}.flow"), message);
                }
                continue;
            }
            let undo = if self.kind(step) == "effect" && !own_money(step) { self.compensation(step).into_iter().find(|u| own_money(u)) } else { None };
            if undo.is_none() && !self.moves_money(step, &mut BTreeSet::new()) {
                continue;
            }
            let inner = around.iter().min_by_key(|(_, body, _)| body.len()).map(|(id, ..)| id.as_str()).unwrap_or_default();
            let message = if let Some(undo) = undo {
                format!("effect {step} is undone by money-moving {undo}, in loop {inner}, and no loop around it sets batch_approval")
            } else if self.kind(step) == "effect" {
                format!("money-moving effect {step} runs in loop {inner}, and no loop around it sets batch_approval")
            } else {
                format!(
                    "{step} uses {}, which can move money, in loop {inner}, and no loop around it sets batch_approval",
                    s(&self.op(step)["component"])
                )
            };
            issue(errors, "L_LOOP_MONEY", id, &format!("{path}.flow"), message);
        }
    }
    /// Core 26 (BRN-0130, research T5): max_parallel goes with on_retrigger parallel, and only a script that writes
    /// nothing, in itself or a script it calls, runs in parallel, since runs of a script that writes are serialised (P4).
    fn retrigger(&self, id: &str, path: &str, errors: &mut Vec<Diagnostic>) {
        let o = self.op(id);
        let parallel = o["on_retrigger"] == "parallel";
        let at = format!("{path}.logic.op");
        if parallel != o.get("max_parallel").is_some() {
            let message = if parallel { "a parallel script needs max_parallel" } else { "max_parallel is only for on_retrigger parallel" };
            issue(errors, "L_ON_RETRIGGER", id, &at, message);
        }
        if let Some(writer) = parallel.then(|| self.writer(id, &mut BTreeSet::new())).flatten() {
            issue(
                errors,
                "L_ON_RETRIGGER",
                id,
                &format!("{at}.on_retrigger"),
                format!("{writer} writes, so its script's runs are serialised: only a script that writes nothing runs in parallel"),
            );
        }
    }
    /// A member of the script, or of a script it calls, that writes: a set, state_set or timer step, or a stateful rule.
    fn writer(&self, id: &str, seen: &mut BTreeSet<String>) -> Option<String> {
        if !seen.insert(id.to_string()) {
            return None;
        }
        self.children_of(id).find_map(|m| {
            let kind = self.kind(m);
            if ["set", "state_set", "timer_start", "timer_cancel"].contains(&kind)
                || self.w.get("op", kind).is_some_and(|d| d["stateful"] == true)
            {
                Some(m.clone())
            } else if self.call(m) {
                self.writer(s(&self.op(m)["component"]), seen)
            } else {
                None
            }
        })
    }
    /// The most steps one run of the script can take (BRN-0130, research D1), as the runtime counts them: each step
    /// once per visit, along the costliest exit from each step, a loop's body max_iterations times, a call as the
    /// called script's own worst case (once per item with each), an effect's undo, and the finally path once more.
    fn worst_steps(&self, id: &str, seen: &mut BTreeSet<String>) -> f64 {
        if !seen.insert(id.to_string()) {
            return 0.0;
        }
        let c = self.cap(id);
        let all: Vec<String> = self.children_of(id)
            .filter(|child| self.cap(child)["type"]["id"] == "step" || self.call(child)).cloned().collect();
        let undo: BTreeSet<String> = all.iter().flat_map(|step| self.compensation(step)).collect();
        let steps: BTreeSet<String> = all.into_iter().filter(|step| !undo.contains(step)).collect();
        let triggers: Vec<String> = steps.iter().filter(|step| self.kind(step) == "trigger").cloned().collect();
        let flow: Vec<&Value> = list(&c["flow"]).iter().filter(|f| steps.contains(s(&f["from"])) && steps.contains(s(&f["to"]))).collect();
        let mut graph = Graph::new();
        for f in &flow {
            edge(&mut graph, s(&f["from"]), s(&f["to"]));
        }
        let mut starts = triggers.clone();
        starts.extend(c["finally"].as_str().map(String::from));
        let (_, post, cyclic) = order(&graph, starts);
        let mut cost: BTreeMap<String, f64> = BTreeMap::new();
        if !cyclic {
            for step in &post {
                let o = self.op(step);
                let mut own = 1.0;
                if self.kind(step) == "effect" && !self.compensation(step).is_empty() {
                    own += 1.0;
                } else if self.call(step) {
                    let times = if o["each"] == true { integer(&o["max_items"]).unwrap_or(0.0) } else { 1.0 };
                    own += times * self.worst_steps(s(&o["component"]), seen);
                }
                let (mut next, mut body) = (0.0f64, 0.0);
                for f in flow.iter().filter(|f| f["from"] == step.as_str()) {
                    let after = cost.get(s(&f["to"])).copied().unwrap_or(0.0);
                    if f["exit"] == "body" { body = after; } else { next = next.max(after); }
                }
                let passes = if self.kind(step) == "loop" { integer(&o["max_iterations"]).unwrap_or(0.0) } else { 0.0 };
                cost.insert(step.clone(), own + passes * body + next);
            }
        }
        seen.remove(id);
        let finally = c["finally"].as_str().and_then(|entry| cost.get(entry)).copied().unwrap_or(0.0);
        triggers.iter().filter_map(|t| cost.get(t)).fold(0.0f64, |a, b| a.max(*b)) + finally
    }
    fn machine(&self, id: &str, c: &Value, path: &str, errors: &mut Vec<Diagnostic>) {
        let at = format!("{path}.machine");
        let Some(m) = c.get("machine") else {
            issue(
                errors,
                "L_MACHINE_MISSING",
                id,
                &at,
                "state_machine requires a machine declaration",
            );
            return;
        };
        let mut states = BTreeMap::new();
        let mut actions = BTreeSet::new();
        for (i, state) in list(&m["states"]).iter().enumerate() {
            let name = s(&state["name"]);
            if states.insert(name, state).is_some() {
                issue(
                    errors,
                    "L_MACHINE_STATE_DUPLICATE",
                    id,
                    &format!("{at}.states[{i}]"),
                    "machine state names repeat",
                );
            }
            for phase in ["entry", "exit"] {
                for (j, action) in list(&state[phase]).iter().enumerate() {
                    let action = s(action);
                    actions.insert(action);
                    let action_path = format!("{at}.states[{i}].{phase}[{j}]");
                    if self.owner(action) != id {
                        issue(
                            errors,
                            "L_MACHINE_ACTION_OWNER",
                            id,
                            &action_path,
                            "machine action must name an owned capsule",
                        );
                    }
                    let operation = self.op(action);
                    if self.w.get("op", self.kind(action)).is_none() {
                        issue(
                            errors,
                            "L_MACHINE_ACTION",
                            id,
                            &action_path,
                            "machine action must run a catalogued op or effect",
                        );
                    } else {
                        let schema = &self.schemas.docs["urn:capsuleer:capsule:1"];
                        for e in self.schemas.check(
                            &schema["$defs"]["Op"],
                            operation,
                            &action_path,
                            schema,
                            id,
                        ) {
                            if e.code == "C_PATTERN_INTERNAL" {
                                let mut e = e;
                                e.phase = Phase::Logic;
                                errors.push(e);
                            } else {
                                issue(errors, "L_MACHINE_ACTION", id, &e.path, e.message);
                            }
                        }
                        if ["program", "script", "state_machine"].contains(&self.kind(action))
                            || (self.step(action)
                                && !["set", "effect"].contains(&self.kind(action)))
                        {
                            issue(errors, "L_MACHINE_ACTION", id, &action_path, "machine action cannot run a control op; call a component through use");
                        }
                    }
                }
            }
        }
        // BRN-0130: where each state sits. A parent is a state, never a history one, and the chain up neither loops nor
        // runs deeper than MAX_DEPTH.
        const MAX_DEPTH: usize = 8;
        const MAX_REGIONS: usize = 8;
        let parent_of = |name: &str| states.get(name).and_then(|st| st["parent"].as_str());
        let mut well_nested = true;
        for (i, state) in list(&m["states"]).iter().enumerate() {
            let name = s(&state["name"]);
            let mut chain = vec![name];
            let mut up = parent_of(name);
            while let Some(parent) = up {
                let problem = if !states.contains_key(parent) {
                    Some(("L_MACHINE_PARENT", format!("machine state {name} sits in unknown state {parent}")))
                } else if chain.contains(&parent) {
                    Some(("L_MACHINE_PARENT", format!("machine state {name} sits inside itself through {parent}")))
                } else if states[parent].get("history").is_some() {
                    Some(("L_MACHINE_PARENT", format!("machine state {name} sits in history state {parent}")))
                } else if chain.len() >= MAX_DEPTH {
                    Some(("L_MACHINE_DEPTH", format!("machine state {name} is nested deeper than {MAX_DEPTH} states")))
                } else {
                    None
                };
                if let Some((code, message)) = problem {
                    issue(errors, code, id, &format!("{at}.states[{i}].parent"), message);
                    if !states.contains_key(parent) {
                        errors.last_mut().unwrap().nearest = nearest(parent, states.keys().copied());
                    }
                    well_nested = false;
                    break;
                }
                chain.push(parent);
                up = parent_of(parent);
            }
        }
        let mut children: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
        for (name, state) in &states {
            if let Some(parent) = state["parent"].as_str() {
                children.entry(parent).or_default().push(name);
            }
        }
        let history = |name: &str| states.get(name).is_some_and(|st| st.get("history").is_some());
        let parallel = |name: &str| states.get(name).is_some_and(|st| st["parallel"] == true);
        let kids = |name: &str| -> Vec<&str> {
            children.get(name).map(|k| k.iter().copied().filter(|k| !history(k)).collect()).unwrap_or_default()
        };
        // A broken chain of parents is the one fault to report: children, regions and history follow from it.
        for (i, state) in list(&m["states"]).iter().enumerate().filter(|_| well_nested) {
            let name = s(&state["name"]);
            let sp = format!("{at}.states[{i}]");
            let parent = state["parent"].as_str();
            let own = kids(name);
            let first = state["initial"].as_str();
            if state.get("history").is_some() {
                if parent.is_none_or(|p| !states.contains_key(p) || parallel(p) || kids(p).is_empty()) {
                    issue(errors, "L_MACHINE_HISTORY", id, &sp, format!("machine history state {name} must sit in a compound state"));
                } else if children.contains_key(name)
                    || !list(&state["entry"]).is_empty()
                    || !list(&state["exit"]).is_empty()
                    || first.is_some()
                    || state["parallel"] == true
                {
                    issue(errors, "L_MACHINE_HISTORY", id, &sp, format!("machine history state {name} has no children, actions, initial or regions"));
                }
                continue;
            }
            if parent.is_some_and(parallel) && (own.is_empty() || !first.is_some_and(|f| own.contains(&f))) {
                issue(errors, "L_MACHINE_REGION", id, &sp, format!("machine region {name} of parallel state {} has no initial state", parent.unwrap_or_default()));
                continue;
            }
            if state["parallel"] == true {
                if own.is_empty() || own.len() > MAX_REGIONS {
                    issue(errors, "L_MACHINE_REGION", id, &sp, format!("machine parallel state {name} has {} regions; it needs 1 to {MAX_REGIONS}", own.len()));
                }
                if first.is_some() {
                    issue(errors, "L_MACHINE_INITIAL", id, &format!("{sp}.initial"), format!("machine parallel state {name} enters every region, so it names no initial"));
                }
            } else if own.is_empty() {
                if first.is_some() {
                    issue(errors, "L_MACHINE_INITIAL", id, &format!("{sp}.initial"), format!("machine state {name} has no children to start in"));
                }
            } else if !first.is_some_and(|f| own.contains(&f)) {
                issue(errors, "L_MACHINE_INITIAL", id, &format!("{sp}.initial"), format!("machine compound state {name} must start in one of its children"));
                errors.last_mut().unwrap().nearest = nearest(first.unwrap_or_default(), own.iter().copied());
            }
        }
        let initial = s(&m["initial"]);
        if !states.contains_key(initial) || history(initial) {
            issue(
                errors,
                "L_MACHINE_INITIAL",
                id,
                &format!("{at}.initial"),
                format!("machine initial names unknown state {initial}"),
            );
            errors.last_mut().unwrap().nearest = nearest(initial, states.keys().copied().filter(|n| !history(n)));
        }
        let mut priorities = BTreeSet::new();
        let mut unguarded = Graph::new();
        for (i, t) in list(&m["transitions"]).iter().enumerate() {
            let from = s(&t["from"]);
            let to = s(&t["to"]);
            let tr_path = format!("{at}.transitions[{i}]");
            for (field, name) in [("from", from), ("to", to)] {
                if !states.contains_key(name) {
                    issue(
                        errors,
                        "L_MACHINE_STATE",
                        id,
                        &format!("{tr_path}.{field}"),
                        format!("machine transition {field} names unknown state {name}"),
                    );
                    errors.last_mut().unwrap().nearest = nearest(name, states.keys().copied());
                }
            }
            let after = t.get("after_ms");
            if t.get("event").is_some() == after.is_some() {
                issue(errors, "L_MACHINE_AFTER", id, &tr_path, "machine transition names exactly one of event and after_ms");
            }
            if history(from) {
                issue(errors, "L_MACHINE_HISTORY", id, &format!("{tr_path}.from"), format!("machine history state {from} has no transitions of its own"));
            }
            let trigger = match after.and_then(integer) {
                Some(ms) => format!("after {ms}"),
                None => s(&t["event"]).to_string(),
            };
            let priority = integer(&t["priority"]).unwrap_or(0.0);
            let key = (
                from,
                trigger,
                if priority == 0.0 {
                    0.0f64.to_bits()
                } else {
                    priority.to_bits()
                },
            );
            if !priorities.insert(key) {
                issue(
                    errors,
                    "L_MACHINE_PRIORITY",
                    id,
                    &tr_path,
                    "machine transitions have equal priority for the same state and event",
                );
            }
            if let Some(guard) = t.get("guard") {
                let owner = s(&guard["capsule"]);
                let port = self
                    .ps(owner)
                    .iter()
                    .find(|p| p["name"] == guard["port"] && p["direction"] == "out");
                if self.owner(owner) != id
                    || self.step(owner)
                    || !port.is_some_and(|p| {
                        types::same_type(&p["value_type"], &json!({"kind":"bool"}))
                    })
                {
                    issue(
                        errors,
                        "L_MACHINE_GUARD",
                        id,
                        &format!("{tr_path}.guard"),
                        "machine guard must read an owned boolean output port",
                    );
                }
            }
            // A wait fires once per wake on a later recorded time, so a cycle of waits can't spin within a run.
            if states.contains_key(from) && states.contains_key(to) && t.get("guard").is_none() && after.is_none() {
                edge(&mut unguarded, from, to);
            }
        }
        // Reachable states: the initial state, each state a transition from a reachable one targets, and what entering
        // a state enters with it: its parent, and a compound state's initial child or a parallel state's regions.
        let mut reached: BTreeSet<&str> = BTreeSet::new();
        let mut pending: Vec<&str> = vec![initial];
        while well_nested {
            while let Some(state) = pending.pop() {
                if !states.contains_key(state) || !reached.insert(state) {
                    continue;
                }
                pending.extend(parent_of(state));
                if parallel(state) {
                    pending.extend(kids(state));
                } else if !history(state) {
                    pending.extend(states[state]["initial"].as_str());
                }
            }
            pending = list(&m["transitions"]).iter().filter(|t| reached.contains(s(&t["from"]))).map(|t| s(&t["to"]))
                .filter(|to| states.contains_key(to) && !reached.contains(to)).collect();
            if pending.is_empty() {
                break;
            }
        }
        for state in states.keys().filter(|_| well_nested) {
            if !reached.contains(*state) {
                issue(
                    errors,
                    "L_MACHINE_UNREACHABLE",
                    id,
                    &at,
                    format!("machine state {state} is unreachable from {initial}"),
                );
            }
        }
        if order(&unguarded, states.keys().map(|s| s.to_string())).2 {
            issue(
                errors,
                "L_MACHINE_CYCLE",
                id,
                &at,
                "machine has a cycle of unguarded transitions",
            );
        }
        let count = integer(&m["max_steps_per_event"]).unwrap_or(0.0);
        let ceiling = self
            .w
            .get("setting", "logic.step_budget")
            .and_then(|d| integer(&d["value_type"]["max"]))
            .unwrap_or(f64::INFINITY);
        if count > ceiling {
            issue(
                errors,
                "L_MACHINE_CEILING",
                id,
                &format!("{at}.max_steps_per_event"),
                format!("machine max_steps_per_event exceeds catalogue ceiling {ceiling}"),
            );
        }
        let mut cost = 1usize;
        let mut start = states.get(initial).map(|s| list(&s["entry"]).len()).unwrap_or(0);
        if states.values().any(|st| st.get("parent").is_some()) {
            let all = |phase: &str| states.values().map(|st| list(&st[phase]).len()).sum::<usize>();
            let simple = states.keys().filter(|n| !history(n) && kids(n).is_empty()).count();
            cost = simple + all("exit") + all("entry");
            start = all("entry");
        }
        for t in list(&m["transitions"]).iter().filter(|_| !states.values().any(|st| st.get("parent").is_some())) {
            cost = cost.max(
                1 + states
                    .get(s(&t["from"]))
                    .map(|s| list(&s["exit"]).len())
                    .unwrap_or(0)
                    + states
                        .get(s(&t["to"]))
                        .map(|s| list(&s["entry"]).len())
                        .unwrap_or(0),
            );
        }
        let budget = self.limit(c, "logic.step_budget", &[]);
        if count * cost as f64 + start as f64 > budget
        {
            issue(
                errors,
                "L_MACHINE_BUDGET",
                id,
                &at,
                format!("machine work per event exceeds logic.step_budget {budget}"),
            );
        }
        // BRN-0130: the state variable is a plain text variable the machine owns and alone sets, long enough for every
        // simple state's dotted path joined by ", ".
        if let Some(variable) = m.get("state_variable") {
            let variable = s(variable);
            let path_of = |name: &str| {
                let mut path = vec![name];
                let mut up = parent_of(name);
                while let Some(parent) = up.filter(|_| path.len() <= MAX_DEPTH) {
                    path.push(parent);
                    up = parent_of(parent);
                }
                path.len() - 1 + path.iter().map(|p| p.len()).sum::<usize>()
            };
            let simple: Vec<usize> = states.keys().filter(|n| !history(n) && kids(n).is_empty()).map(|n| path_of(n)).collect();
            let longest = simple.iter().sum::<usize>() + 2 * simple.len().saturating_sub(1);
            let vt = &self.op(variable)["value_type"];
            let message = if self.owner(variable) != id || self.kind(variable) != "variable" {
                Some(format!("machine state_variable {variable} must be a variable the machine owns"))
            } else if vt["kind"] != "text" || vt["format"] != "plain" {
                Some(format!("machine state_variable {variable} must hold plain text"))
            } else if super::limits::bound(self.w, &vt["max_bytes"]).unwrap_or(0.0) < longest as f64 {
                Some(format!("machine state_variable {variable} holds fewer than the {longest} bytes its longest state takes"))
            } else {
                self.children_of(id)
                    .find(|c| self.kind(c) == "set" && s(&self.op(c)["variable"]) == variable)
                    .map(|set| format!("machine state_variable {variable} is set by the machine alone, not by {set}"))
            };
            if let Some(message) = message {
                issue(errors, "L_MACHINE_STATE_VARIABLE", id, &format!("{at}.state_variable"), message);
            }
        }
        for child in self
            .children_of(id)
            .filter(|child| ["effect", "set"].contains(&self.kind(child)))
        {
            if !actions.contains(child.as_str()) {
                issue(
                    errors,
                    "L_MACHINE_ACTION_UNUSED",
                    id,
                    &at,
                    format!("machine action {child} is not named in any entry or exit"),
                );
            }
        }
    }
    fn depth(
        &self,
        id: &str,
        trail: &mut BTreeSet<String>,
        memo: &mut BTreeMap<String, f64>,
    ) -> f64 {
        if trail.contains(id) {
            return f64::INFINITY;
        }
        if let Some(depth) = memo.get(id) {
            return *depth;
        }
        trail.insert(id.to_string());
        let mut depth = 0.0f64;
        for child in self.children.get(id).into_iter().flatten() {
            if self.kind(child) == "use" || LIST_CALLS.contains(&self.kind(child)) {
                depth = depth.max(1.0 + self.depth(s(&self.op(child)["component"]), trail, memo));
            } else if self.children.contains_key(child) {
                depth = depth.max(self.depth(child, trail, memo));
            }
        }
        trail.remove(id);
        memo.insert(id.to_string(), depth);
        depth
    }
    fn bounds(
        &self,
        id: &str,
        c: &Value,
        path: &str,
        memo: &mut BTreeMap<String, f64>,
        errors: &mut Vec<Diagnostic>,
    ) {
        let mut nodes = reachable(
            &self.children,
            self.children.get(id).into_iter().flatten().cloned(),
        );
        nodes.remove(id);
        let count = nodes
            .iter()
            .filter(|child| {
                !self.op(child).is_null()
                    || !self.ps(child).is_empty()
                    || self
                        .w
                        .get("type", s(&self.cap(child)["type"]["id"]))
                        .is_some_and(|t| t["logic"].is_object())
            })
            .count();
        let most = self.limit(c, "logic.max_nodes", &[]);
        if count as f64 > most {
            issue(
                errors,
                "L_NODE_LIMIT",
                id,
                path,
                format!("has {count} nodes, over logic.max_nodes {most}"),
            );
        }
        let depth = self.depth(id, &mut BTreeSet::new(), memo);
        let most = self.limit(c, "logic.max_depth", &[]);
        if depth > most {
            issue(
                errors,
                "L_DEPTH_LIMIT",
                id,
                path,
                format!("use depth {depth} is over logic.max_depth {most}"),
            );
        }
        let mut incoming: BTreeMap<String, usize> = BTreeMap::new();
        let mut outgoing: BTreeMap<String, usize> = BTreeMap::new();
        let mut add = |from: &str, to: &str| {
            *outgoing.entry(from.to_string()).or_default() += 1;
            *incoming.entry(to.to_string()).or_default() += 1;
        };
        let mut binding_inputs = vec![];
        for child in std::iter::once(id).chain(nodes.iter().map(String::as_str)) {
            let cap = self.cap(child);
            for wire in list(&cap["wires"]) {
                add(s(&wire["from"]["capsule"]), s(&wire["to"]["capsule"]));
            }
            for f in list(&cap["flow"]) {
                add(s(&f["from"]), s(&f["to"]));
            }
            for b in list(&cap["bindings"]) {
                if b["source"]["kind"] == "variable" {
                    add(s(&b["source"]["ref"]), child);
                } else {
                    binding_inputs.push(child);
                }
            }
        }
        for child in binding_inputs {
            *incoming.entry(child.to_string()).or_default() += 1;
        }
        for (direction, counts) in [("in", incoming), ("out", outgoing)] {
            let setting = format!("logic.max_fan_{direction}");
            let most = self.limit(c, &setting, &[]);
            for (child, n) in counts {
                if n as f64 > most {
                    issue(
                        errors,
                        if direction == "in" {
                            "L_FAN_IN"
                        } else {
                            "L_FAN_OUT"
                        },
                        id,
                        path,
                        format!("{child} fan {direction} {n} is over {setting} {most}"),
                    );
                }
            }
        }
    }
    /// Scripts that re-trigger themselves (goal 12): a script's writes fire its own trigger, or another script's, and
    /// so on back to it. A script's writes are those homed under it and those of every script it calls with `use`,
    /// since a call runs in the caller's run; its triggers are its trigger steps, leaving out compensation steps. The
    /// graph is built from every capsule in the world, since an incremental check selects only part of it: a loop can
    /// run through scripts, or calls into scripts, it didn't select. Every script on a loop is refused, naming the
    /// shortest way round. An incremental check only runs on a held world with no refusals, so any loop it finds is
    /// new and its report matches a full check's.
    fn script_loops(&self, errors: &mut Vec<Diagnostic>) {
        let w = self.w;
        let table = w.table("capsule");
        // Only scripts, triggers, writes, calls and compensation steps take part, so only their ops are kept, borrowed
        // where the capsule holds its own; only triggers and compensation steps need the script that contains them.
        let mut ops: BTreeMap<&str, std::borrow::Cow<Value>> = BTreeMap::new();
        let mut homes: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
        let mut scripts = vec![];
        let mut found = vec![];
        for (id, e) in table {
            if let Some(parent) = e.value["home"]["capsule"].as_str() {
                homes.entry(parent).or_default().push(id);
            }
            let op = if e.value["logic"]["op"].is_object() {
                std::borrow::Cow::Borrowed(&e.value["logic"]["op"])
            } else {
                std::borrow::Cow::Owned(w.op(&e.value))
            };
            match s(&op["name"]) {
                "script" => scripts.push((id.as_str(), e.path.as_str())),
                "trigger" | "emit" | "set" | "state_set" | "use" | "map" | "filter" | "count" | "find_first" | "reduce" | "group" => {}
                _ if op["compensate"].is_string() => {}
                _ => continue,
            }
            if op["name"] == "trigger" || op["compensate"].is_string() {
                found.push((id.as_str(), &e.value));
            }
            ops.insert(id, op);
        }
        let null = Value::Null;
        let op = |id: &str| ops.get(id).map(|o| o.as_ref()).unwrap_or(&null);
        let calls = |o: &Value| o["name"] == "use" && op(s(&o["component"]))["name"] == "script";
        // The writes a run of `id` makes: those homed under it, and those of the scripts and programs it calls with `use`
        // or a list op (map, filter, reduce, group), followed through, since a call runs in the caller's run.
        let writes = |id: &str| {
            let (mut found, mut seen, mut pending) = (vec![], BTreeSet::from([id]), vec![id]);
            while let Some(at) = pending.pop() {
                for &child in homes.get(at).into_iter().flatten() {
                    if !seen.insert(child) {
                        continue;
                    }
                    let o = op(child);
                    if ["emit", "set", "state_set"].contains(&s(&o["name"])) {
                        found.push(o);
                    }
                    pending.push(child);
                    if o["name"] == "use" || LIST_CALLS.contains(&s(&o["name"])) {
                        pending.push(s(&o["component"]));
                    }
                }
            }
            found
        };
        // The trigger steps `script` checks: trigger steps of the script, leaving out those a step (or call) of the
        // same script names in its compensation chain.
        let step = |c: &Value, o: &Value| c["type"]["id"] == "step" || calls(o);
        let mut triggers = vec![];
        let mut undo: BTreeSet<(String, &str)> = BTreeSet::new();
        for (id, c) in found {
            let Some(owner) = types::container(w, c) else { continue };
            let owner = s(&owner["id"]).to_string();
            let o = op(id);
            if !step(c, o) {
                continue;
            }
            if o["name"] == "trigger" {
                triggers.push((owner.clone(), id));
            }
            let (mut at, mut seen) = (o, BTreeSet::from([id]));
            while let Some(next) = at["compensate"].as_str() {
                if table.get(next).is_none() || !seen.insert(next) {
                    break;
                }
                undo.insert((owner.clone(), next));
                at = op(next);
            }
        }
        let mut waiting: BTreeMap<&str, Vec<(&str, &str, &Value)>> = BTreeMap::new();
        for (owner, trigger) in triggers {
            if undo.contains(&(owner.clone(), trigger)) {
                continue;
            }
            let Some((script, _)) = table.get_key_value(&owner).filter(|(id, _)| op(id)["name"] == "script") else { continue };
            waiting.entry(waits_for(op(trigger))).or_default().push((script.as_str(), trigger, op(trigger)));
        }
        let mut graph = Graph::new();
        let mut direct = BTreeSet::new();
        for &(from, path) in &scripts {
            let own = writes(from);
            let mut fired = BTreeSet::new();
            for write in &own {
                for &(to, trigger, t) in waiting.get(raises(write)).into_iter().flatten() {
                    if fires(write, t) {
                        fired.insert((to, trigger));
                    }
                }
            }
            for (to, trigger) in fired {
                if to == from {
                    direct.insert(from);
                    retrigger(errors, from, path, format!("script directly re-triggers itself through {trigger}"));
                } else if !graph.get(from).is_some_and(|next| next.iter().any(|n| n == to)) {
                    edge(&mut graph, from, to);
                }
            }
        }
        // One refusal per script: a script that fires itself directly is not refused again for a longer loop.
        for &(id, path) in scripts.iter().filter(|(id, _)| !direct.contains(id)) {
            if let Some(way) = loop_back(&graph, id) {
                let rest: Vec<String> = way[2..].iter().map(|id| format!(", which fires {id}")).collect();
                let message = format!("script re-triggers itself through other scripts: {} fires {}{}", way[0], way[1], rest.concat());
                retrigger(errors, id, path, message);
            }
        }
    }
    fn check(&self, errors: &mut Vec<Diagnostic>) {
        self.script_loops(errors);
        let mut supplied = BTreeSet::new();
        let mut setters: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        let mut parts = Graph::new();
        for (id, e) in self.w.capsules() {
            let c = &e.value;
            let path = &e.path;
            for b in list(&c["bindings"]) {
                supplied.insert((id.clone(), s(&b["port"]).to_string()));
            }
            self.operation(id, c, path, errors);
            self.wires(id, c, path, &mut supplied, errors);
            if self.kind(id) == "script" {
                self.script(id, c, path, errors);
            }
            if self.kind(id) == "state_machine" {
                self.machine(id, c, path, errors);
            }
            if self.kind(id) == "program" {
                let effects: f64 = self
                    .children_of(id)
                    .map(|child| match self.kind(child) {
                        "emit" => 1.0,
                        "program" => self.budget(child),
                        _ => self.component_effects(child),
                    })
                    .sum();
                if effects > self.budget(id) {
                    issue(
                        errors,
                        "L_EFFECT_BUDGET",
                        id,
                        &format!("{path}.logic.op.max_effects"),
                        format!(
                            "program may emit {effects} events, over its max_effects of {}",
                            self.budget(id)
                        ),
                    );
                }
            }
            if self.kind(id) == "set" {
                setters
                    .entry(s(&self.op(id)["variable"]).to_string())
                    .or_default()
                    .insert(self.owner(id).to_string());
            }
            if let Some(variable) = e.value["machine"]["state_variable"].as_str() {
                setters.entry(variable.to_string()).or_default().insert(id.to_string());
            }
            let owner = self.owner(id);
            if !owner.is_empty() {
                if self.kind(id) == "use" || LIST_CALLS.contains(&self.kind(id)) {
                    edge(&mut parts, owner, s(&self.op(id)["component"]));
                }
                if ["program", "script"].contains(&self.kind(id)) {
                    edge(&mut parts, owner, id);
                }
            }
        }
        for (id, e) in self.w.capsules() {
            if self.op(id).is_null() || ["program", "script"].contains(&self.kind(id)) {
                continue;
            }
            for (i, p) in self.ps(id).iter().enumerate() {
                if p["direction"] == "in"
                    && p["required"] == true
                    && !supplied.contains(&(id.clone(), s(&p["name"]).to_string()))
                {
                    issue(
                        errors,
                        "L_INPUT_REQUIRED",
                        id,
                        &format!("{}.ports[{i}]", e.path),
                        format!("required input {} needs a wire or binding", s(&p["name"])),
                    );
                }
            }
        }
        for (variable, writers) in setters {
            if writers.len() > 1 {
                let path = self
                    .w
                    .table("capsule")
                    .get(&variable)
                    .map(|e| e.path.as_str())
                    .unwrap_or("$");
                let names: Vec<&str> = writers.iter().map(String::as_str).collect();
                let (last, rest) = names.split_last().expect("more than one writer");
                issue(
                    errors,
                    "L_VARIABLE_WRITERS",
                    &variable,
                    path,
                    format!("{variable} is set by more than one script, {} and {last}; one script writes a variable", rest.join(", ")),
                );
                errors.last_mut().unwrap().fix =
                    "Keep the set steps in one script; have the others send that script an event, or read the variable by binding or wire.".into();
            }
        }
        if order(&parts, parts.keys().cloned()).2 {
            let id = parts
                .keys()
                .find(|id| reachable(&parts, parts.get(*id).unwrap().clone()).contains(*id))
                .map(String::as_str)
                .expect("a cyclic component graph has a member on a cycle");
            let path = self
                .w
                .table("capsule")
                .get(id)
                .map(|e| e.path.as_str())
                .unwrap_or("$");
            issue(
                errors,
                "L_USE_CYCLE",
                id,
                path,
                "component uses itself, directly or through other components",
            );
        }
        let mut memo = BTreeMap::new();
        for (id, e) in self.w.capsules() {
            if ["program", "script", "state_machine"].contains(&self.kind(id)) {
                self.bounds(id, &e.value, &e.path, &mut memo, errors);
            }
        }
        for e in self.w.table("effect").values() {
            let action = &e.value;
            if (action["moves_money"] == true || action["handler"] == "request")
                && action["needs_approval"] != true
            {
                issue(
                    errors,
                    "L_APPROVAL",
                    "",
                    &e.path,
                    "a money-moving effect or request handler must need approval",
                );
            }
        }
    }
}

pub(super) fn check(
    w: &World,
    schemas: &Schemas,
    ports: &types::Ports,
    errors: &mut Vec<Diagnostic>,
) {
    let logic = Logic::new(w, schemas, ports);
    logic.check(errors);
}

#[cfg(test)]
mod tests {
    use super::*;
    fn check(w: &World, schemas: &Schemas, errors: &mut Vec<Diagnostic>) {
        let ports = types::check(w, schemas, &mut vec![]);
        super::check(w, schemas, &ports, errors);
    }
    fn world() -> (World, Schemas) {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
        let mut errors = vec![];
        let schemas = Schemas::load(&root, &mut errors);
        assert!(errors.is_empty(), "{errors:?}");
        let mut w = World::default();
        for kind in [
            "setting",
            "unit",
            "type",
            "op",
            "trigger",
            "event",
            "effect",
            "error",
            "action",
            "capsule",
            "renderer",
            "log level",
        ] {
            w.tables.insert(kind, BTreeMap::new());
        }
        let mut paths = vec![
            root.join("catalogue/settings.json"),
            root.join("catalogue/setting-ledger.json"),
            root.join("catalogue/text.en-GB.json"),
            root.join("catalogue/core.json"),
        ];
        paths.extend(crate::setting_migrations(&root));
        paths.extend(crate::json_files(&root.join("themes")));
        paths.extend(crate::json_files(&root.join("examples/valid")));
        for path in paths {
            w.add(
                &crate::read_json(&path).unwrap(),
                &path.display().to_string(),
                &mut errors,
            );
        }
        assert!(errors.is_empty(), "{errors:?}");
        (w, schemas)
    }
    /// Issue 584: a layout.box trigger may name a capsule whose type switches behaviour.spatial on by default, as the
    /// app draws it spatial; with the setting off at every layer, the same trigger is refused.
    #[test]
    fn a_type_default_switches_on_the_event_a_trigger_names_its_capsule_for() {
        let (mut w, schemas) = world();
        let capsule = &mut w.tables.get_mut("capsule").unwrap().get_mut("spatialbox.s").unwrap().value;
        capsule["values"].as_object_mut().unwrap().remove("behaviour.spatial");
        let mut errors = vec![];
        check(&w, &schemas, &mut errors);
        assert!(errors.iter().any(|e| e.code == "L_TRIGGER_SOURCE" && e.capsule == "spatialbox.s.start"), "{errors:?}");
        w.tables.get_mut("type").unwrap().get_mut("script").unwrap().value["defaults"]["behaviour.spatial"] = json!(true);
        errors.clear();
        check(&w, &schemas, &mut errors);
        assert!(errors.is_empty(), "{errors:?}");
    }
    #[test]
    fn a_loop_back_is_the_shortest_way_round_through_another_node() {
        let graph = Graph::from([
            ("a".into(), vec!["b".into(), "d".into()]),
            ("b".into(), vec!["c".into()]),
            ("c".into(), vec!["a".into()]),
            ("d".into(), vec!["a".into(), "e".into()]),
            ("e".into(), vec!["e".into()]),
        ]);
        assert_eq!(loop_back(&graph, "a").unwrap(), ["a", "d", "a"]);
        assert_eq!(loop_back(&graph, "b").unwrap(), ["b", "c", "a", "b"]);
        // A node that only reaches a loop elsewhere, or only itself, has none of its own through another node.
        assert_eq!(loop_back(&graph, "e"), None);
        assert_eq!(loop_back(&graph, "x"), None);
    }
    #[test]
    fn evaluation_order_and_cycles() {
        let graph = Graph::from([
            ("source".into(), vec!["left".into(), "right".into()]),
            ("left".into(), vec!["join".into()]),
            ("right".into(), vec!["join".into()]),
        ]);
        let (reached, post, cyclic) = order(&graph, ["source".into()]);
        assert!(!cyclic);
        assert_eq!(reached.len(), 4);
        let position = |node: &str| post.iter().position(|s| s == node).unwrap();
        for (from, targets) in &graph {
            for to in targets {
                assert!(position(to) < position(from));
            }
        }
        let mut cycle = graph;
        edge(&mut cycle, "join", "source");
        assert!(order(&cycle, ["source".into()]).2);
    }
    #[test]
    fn inherited_integer_limits_and_joined_loop_effects() {
        let (mut w, schemas) = world();
        let mut errors = vec![];
        check(&w, &schemas, &mut errors);
        assert!(errors.is_empty(), "{errors:?}");
        for spelling in ["1", "1.0", "1e0"] {
            let p = &mut w
                .tables
                .get_mut("capsule")
                .unwrap()
                .get_mut("runrules.p")
                .unwrap()
                .value;
            p.as_object_mut().unwrap().remove("logic");
            p["values"]["logic.max_nodes"] = serde_json::from_str(spelling).unwrap();
            errors.clear();
            check(&w, &schemas, &mut errors);
            assert!(
                errors
                    .iter()
                    .any(|e| e.code == "L_NODE_LIMIT" && e.capsule == "runrules.p"),
                "{spelling}: {errors:?}"
            );
        }
        for (budget, refused) in [("4.0", false), ("3e0", true)] {
            let script = &mut w
                .tables
                .get_mut("capsule")
                .unwrap()
                .get_mut("loopboth.script")
                .unwrap()
                .value;
            script["logic"]["op"]["max_effects"] = serde_json::from_str(budget).unwrap();
            errors.clear();
            check(&w, &schemas, &mut errors);
            assert_eq!(
                errors
                    .iter()
                    .any(|e| e.code == "L_EFFECT_BUDGET" && e.capsule == "loopboth.script"),
                refused
            );
        }
        let t = &mut w
            .tables
            .get_mut("type")
            .unwrap()
            .get_mut("script")
            .unwrap()
            .value;
        t["logic"]["max_effects"] = json!(3.0);
        let script = &mut w
            .tables
            .get_mut("capsule")
            .unwrap()
            .get_mut("loopboth.script")
            .unwrap()
            .value;
        script.as_object_mut().unwrap().remove("logic");
        let script = script.clone();
        assert_eq!(w.op(&script)["max_effects"], json!(3.0));
        errors.clear();
        check(&w, &schemas, &mut errors);
        assert!(errors
            .iter()
            .any(|e| e.code == "L_EFFECT_BUDGET" && e.capsule == "loopboth.script"));
    }
    /// Goal 19: each refusal, made by editing the loaded world directly. Goal 27d pinned a refused example for all but
    /// L_TIMEOUT_SETTING, which none can reach: the catalogue always holds the timeout settings (tests/refusal_codes.rs
    /// NO_EXAMPLE).
    #[test]
    fn refusals_behind_earlier_checks() {
        let codes = |edit: &dyn Fn(&mut World), id: &str| {
            let (mut w, schemas) = world();
            edit(&mut w);
            let mut errors = vec![];
            check(&w, &schemas, &mut errors);
            errors.iter().filter(|e| e.capsule == id).map(|e| e.code).collect::<Vec<_>>()
        };
        fn capsule<'a>(w: &'a mut World, id: &str) -> &'a mut Value {
            &mut w.tables.get_mut("capsule").unwrap().get_mut(id).unwrap().value
        }
        let cases: [(&str, &str, &dyn Fn(&mut World)); 6] = [
            ("L_EFFECT_DECLARATION", "loopboth.script", &|w| {
                capsule(w, "loopboth.script").as_object_mut().unwrap().remove("logic");
                let script = &mut w.tables.get_mut("type").unwrap().get_mut("script").unwrap().value;
                script["logic"].as_object_mut().unwrap().remove("max_effects");
            }),
            ("L_VARIABLE_OWNER", "customshow.machine.value", &|w| {
                capsule(w, "customshow.machine.value")["home"]["capsule"] = json!("datatypes.p.date");
            }),
            ("L_STEP_OWNER", "errorcases.uncaught.wait", &|w| {
                capsule(w, "errorcases.uncaught.wait")["home"]["capsule"] = json!("datatypes.p");
            }),
            ("L_STEP_TYPE", "errorcases.uncaught.wait", &|w| {
                capsule(w, "errorcases.uncaught.wait")["type"]["id"] = json!("rule");
            }),
            ("L_TIMEOUT_SETTING", "errorcases.uncaught.wait", &|w| {
                w.tables.get_mut("setting").unwrap().remove("logic.wait_timeout_ms");
            }),
            ("L_LOGIC_POLICY", "datatypes.p.date", &|w| {
                w.tables.get_mut("type").unwrap().get_mut("rule").unwrap().value["policy"]["logic.bypassed"] =
                    json!("off");
            }),
        ];
        for (code, id, edit) in cases {
            assert!(!codes(&|_| {}, id).contains(&code), "{id} is not refused {code} as shipped");
            let got = codes(edit, id);
            assert!(got.contains(&code), "{id}: wanted {code}, got {got:?}");
        }
    }
    #[test]
    fn a_use_of_a_script_is_refused_outside_a_script() {
        // FAIL-0016: capc accepted a script used inside a program, which the runtime refuses when the call runs.
        let codes = |home: Option<&str>| {
            let (mut w, schemas) = world();
            if let Some(home) = home {
                let value = &mut w.tables.get_mut("capsule").unwrap().get_mut("alerts.on_alert.log").unwrap().value;
                value["home"] = json!({"capsule": home, "host": "nodes"});
            }
            let mut errors = vec![];
            check(&w, &schemas, &mut errors);
            errors.iter().filter(|e| e.capsule == "alerts.on_alert.log").map(|e| e.code).collect::<Vec<_>>()
        };
        assert!(!codes(None).contains(&"L_SCRIPT_USE_OWNER"), "a script step's use of a script is refused");
        let got = codes(Some("lib.check"));
        assert!(got.contains(&"L_SCRIPT_USE_OWNER"), "a program's use of a script: got {got:?}");
    }
    #[test]
    fn the_world_limit_is_platform_settings_and_combines_with_a_declaration() {
        // REQ-0010 step 4: the world's value is platform.settings's own; a stored system row is no longer read.
        let (mut w, schemas) = world();
        w.tables.get_mut("capsule").unwrap().insert("platform.settings".into(), super::super::Entry { path:"platform".into(),
            value:json!({"id":"platform.settings","type":{"id":"group","version":1},"values":{"logic.max_nodes":3}}) });
        w.values.push(super::super::Entry { path:"system".into(),
            value:json!({"capsule":"*","scope":"system","setting":"logic.max_nodes","revision":1,"value":1}) });
        let ports = types::check(&w, &schemas, &mut vec![]);
        let logic = Logic::new(&w, &schemas, &ports);
        let mut c = logic.cap("runrules.p").clone();
        c["values"]["logic.max_nodes"] = json!(100.0);
        assert_eq!(logic.limit(&c, "logic.max_nodes", &[]), 3.0);
        c["values"]["logic.max_nodes"] = json!(2.0);
        assert_eq!(logic.limit(&c, "logic.max_nodes", &[]), 2.0);
        c["values"]
            .as_object_mut()
            .unwrap()
            .remove("logic.max_nodes");
        assert_eq!(logic.limit(&c, "logic.max_nodes", &[]), 3.0);
    }
    #[test]
    fn mirrored_branch_exit_table() {
        // The reserved exits and a branch's exits by form, as the reference checker's table held them when it was
        // retired (ticket 2685): an if-branch's then/else, a union's or ranges' arms after default, both with catch
        // and finally.
        let reference = json!({
            "reserved": ["default", "catch", "finally", "next", "then", "else", "body", "done"],
            "cases": [{"name": "branch"}, {"name": "branch", "kind": "union", "cases": [{"exit": "alpha"}, {"exit": "beta"}]},
                {"name": "branch", "kind": "ranges", "ranges": [{"exit": "positive"}]}],
            "exits": [["then", "else", "catch", "finally"], ["default", "catch", "finally", "alpha", "beta"],
                ["default", "catch", "finally", "positive"]],
        });
        let expected: Vec<&str> = list(&reference["reserved"]).iter().map(s).collect();
        assert_eq!(
            RESERVED_BRANCH_EXITS
                .iter()
                .copied()
                .collect::<BTreeSet<_>>(),
            expected.iter().copied().collect()
        );
        assert_eq!(RESERVED_BRANCH_EXITS.len(), expected.len());
        let (w, schemas) = world();
        let ports = types::check(&w, &schemas, &mut vec![]);
        let mut logic = Logic::new(&w, &schemas, &ports);
        for (o, exits) in list(&reference["cases"])
            .iter()
            .zip(list(&reference["exits"]))
        {
            logic.ops.insert("probe".into(), o.clone());
            assert_eq!(json!(logic.exits("probe")), *exits);
        }
    }
    #[test]
    fn machine_priorities_use_javascript_numeric_equality() {
        let (mut w, schemas) = world();
        let c = &mut w
            .tables
            .get_mut("capsule")
            .unwrap()
            .get_mut("casmachines.drag")
            .unwrap()
            .value;
        let mut tr = c["machine"]["transitions"][0].clone();
        tr["priority"] = json!(0.0);
        c["machine"]["transitions"]
            .as_array_mut()
            .unwrap()
            .push(tr.clone());
        tr["priority"] = json!(-0.0);
        c["machine"]["transitions"].as_array_mut().unwrap().push(tr);
        let mut errors = vec![];
        check(&w, &schemas, &mut errors);
        assert!(errors
            .iter()
            .any(|e| e.code == "L_MACHINE_PRIORITY" && e.capsule == "casmachines.drag"));
    }
}

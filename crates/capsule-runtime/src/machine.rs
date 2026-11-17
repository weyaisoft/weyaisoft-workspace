// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 BRN-0130 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011
//! State machines (lib.rs says what they cover): the image's compiled machines, started and stepped one event at a
//! time by a Session. A machine runs as a script frame whose members are its nodes and whose steps are its set and
//! effect actions, so actions take the script runner's own set, effect and rule paths.
//!
//! BRN-0130: states nest (a state names its `parent`), a `parallel` state keeps every child region active at once, a
//! `history` state returns its parent to the children (shallow) or descendants (deep) it had when it was last left,
//! and an `after_ms` transition fires on a wake once its state has been active that long on the run's recorded time,
//! never the wall clock; leaving the state cancels it. A machine may name a text `state_variable`, which every run
//! that succeeds sets to the machine's current state, so other logic and the renderer can read it.
use crate::script::{Frame, Stop, Walk};
use crate::{entries, list, s, wire_end, Capsule, Effect, Emit, Inputs, PortKey, Refusal, Runtime, Script, Session, Value, Wire, Writes};
use serde_json::Value as Json;
use std::collections::{BTreeMap, BTreeSet};

/// How deep states may nest and how many regions a parallel state may have, as the capsule schema says; capc refuses
/// more, and the runtime refuses an image that has more, so every walk up or across the states is bounded.
pub(crate) const MAX_DEPTH: usize = 8;
pub(crate) const MAX_REGIONS: usize = 8;

/// Whether this capsule's effective op names the event as a listener.
pub(crate) fn names_event(capsule: &Capsule, event: &str) -> bool {
    match s(&capsule.op["name"]) {
        "wait" | "debounce" | "throttle" => capsule.op["event"] == event,
        "trigger" => capsule.op["on"] == "event" && capsule.op["ref"] == event,
        _ => false,
    }
}

/// A loaded machine: its frame body, initial state, its states and its transitions.
pub(crate) struct Machine {
    pub(crate) body: Script,
    initial: String,
    states: BTreeMap<String, State>,
    /// Each state's children, by name; a top-level state's parent is "".
    children: BTreeMap<String, Vec<String>>,
    transitions: Vec<Transition>,
    /// The variable each successful run sets to the current state.
    state_variable: Option<String>,
    /// Whether any transition waits (after_ms), so each run needs a recorded time.
    timed: bool,
}
struct State {
    entry: Vec<String>,
    exit: Vec<String>,
    parent: Option<String>,
    initial: Option<String>,
    parallel: bool,
    /// Some(true) for a deep history state, Some(false) for a shallow one.
    history: Option<bool>,
    /// The names from the top-level state down to this one, joined by dots.
    path: String,
    depth: usize,
}
struct Transition {
    from: String,
    to: String,
    event: Option<String>,
    after: Option<i64>,
    priority: i64,
    guard: Option<PortKey>,
}

/// A started machine's configuration and local variables, as the Session keeps them between runs.
#[derive(Clone)]
pub(crate) struct Current {
    /// Every active state, the compound and parallel ones above the active simple states included.
    active: BTreeSet<String>,
    /// What each history state recorded when its parent was last left.
    history: BTreeMap<String, Vec<String>>,
    /// The recorded time each active state of a timed machine was entered at.
    entered: BTreeMap<String, i64>,
    /// The recorded time of the last wake: a wait due by then has fired or been passed over.
    woke: Option<i64>,
    /// The current state as text: see [`MachineRun::state`].
    state: String,
    pub(crate) locals: BTreeMap<String, Runtime>,
}

/// The result of starting a machine, of one event or of one wake.
#[derive(Clone, Debug, PartialEq)]
pub struct MachineRun {
    pub machine: String,
    /// The event dispatched, or None for the start and a wake.
    pub event: Option<String>,
    /// The state after the run; the state before it when the run failed. A flat machine's is its state's name; a
    /// nested one's is the dotted path of each active simple state (`working.task.review`), sorted and joined by ", ".
    pub state: String,
    /// The transitions taken, (from, to): at most one per active region.
    pub transitions: Vec<(String, String)>,
    /// The entry and exit actions invoked, in order.
    pub actions: Vec<String>,
    /// Host requests, as a script's effect steps make them, including any asked for before a failure.
    pub effects: Vec<Effect>,
    pub emits: Vec<Emit>,
    /// The coded error that ended the run. A failed run keeps the machine's state and variables and sets no shared
    /// variable.
    pub failure: Option<Runtime>,
    /// The machine's local variables after the run; their values before it when the run failed.
    pub variables: BTreeMap<String, Runtime>,
    /// The recorded time the next `after` transition from an active state falls due, for the host to wake the machine
    /// then ([`Session::machine_wake_instance`]); None when nothing waits.
    pub due: Option<i64>,
    /// A secret decided the run: see reached_secret.
    crossed: bool,
    /// Each step its actions took as it ended, for the run's trace, when the host asked for one.
    traced: Option<Vec<crate::trace::Traced>>,
    /// The image the run used ([`crate::Image`]'s load).
    image: u64,
}
impl MachineRun {
    /// The run as a capsuleer/trace@1 document named `run_id`, targeting the machine: the steps its entry, exit and
    /// transition actions took, redacted as for a script run ([`crate::ScriptRun::trace`]). A failed run's trace ends
    /// at the step that failed, with its error code; the reason is the run's failure. Refused for a run the host didn't
    /// ask to trace ([`crate::Inputs::traced`]), a malformed run id, or an image other than the one the run used.
    pub fn trace(&self, image: &crate::Image, run_id: &str) -> Result<serde_json::Value, Refusal> {
        let Some(steps) = &self.traced else {
            return Err(Refusal::new("R_TRACE", "the run wasn't traced: ask for it with Inputs::traced"));
        };
        if image.loaded != self.image {
            return Err(Refusal::new("R_TRACE", "a trace is written against the image its run used, and this is another"));
        }
        crate::trace::document(image, &self.machine, steps, run_id)
    }
    /// Whether a secret decided the run: a guard, step or action a secret decides or reached, or something an earlier
    /// such run left behind (this instance's state, a shared variable). What it did, its effects and emits included,
    /// can show the secret.
    pub fn reached_secret(&self) -> bool {
        self.crossed
    }
}

/// One of the image's machines. Its capsule, node revisions, action and guard owners, states and wires are checked
/// here, as scripts' are when the image loads; a machine that fails is left out on its own.
pub(crate) fn load(capsules: &BTreeMap<String, Capsule>, id: &str, m: &Json) -> Result<Machine, Refusal> {
    let bad = |message: String| Refusal::new("R_MACHINE", format!("machine {id}: {message}"));
    if !capsules.get(id).is_some_and(|c| c.op["name"] == "state_machine") {
        return Err(bad(crate::owner_op(capsules, id, "state_machine")));
    }
    let mut members = vec![];
    for n in list(&m["nodes"]) {
        let node = s(&n["capsule"]);
        if !crate::holds(capsules, node, &n["revision"]) {
            return Err(bad(format!("has {node} at revision {}, which the image doesn't hold", n["revision"])));
        }
        members.push(node.to_string());
    }
    let actions = |list_of: &Json| -> Result<Vec<String>, Refusal> {
        list(list_of).iter().map(|a| {
            let action = s(&a["capsule"]);
            if members.iter().any(|m| m == action) { Ok(action.to_string()) } else { Err(bad(format!("runs {action}, which isn't one of its nodes"))) }
        }).collect()
    };
    let mut states = BTreeMap::new();
    for (name, state) in entries(&m["states"]) {
        let text = |key: &str| state[key].as_str().map(str::to_string);
        let history = match state["history"].as_str() {
            None => None,
            Some("shallow") => Some(false),
            Some("deep") => Some(true),
            Some(other) => return Err(bad(format!("state {name} has history {other}, which is neither shallow nor deep"))),
        };
        states.insert(name.clone(), State { entry: actions(&state["entry"])?, exit: actions(&state["exit"])?, parent: text("parent"),
            initial: text("initial"), parallel: state["parallel"] == true, history, path: String::new(), depth: 0 });
    }
    // Each state's place: its parent is a state, the chain up ends within MAX_DEPTH (so it can't loop), and a history
    // state sits in a compound one.
    let mut children: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let names: Vec<String> = states.keys().cloned().collect();
    for name in &names {
        let mut path = vec![name.clone()];
        let mut at = states[name].parent.clone();
        while let Some(parent) = at {
            let Some(up) = states.get(&parent) else { return Err(bad(format!("state {name} is in {parent}, which isn't one of its states"))) };
            if up.history.is_some() { return Err(bad(format!("state {name} is in {parent}, a history state"))); }
            path.insert(0, parent.clone());
            if path.len() > MAX_DEPTH { return Err(bad(format!("state {name} is nested deeper than {MAX_DEPTH}"))); }
            at = up.parent.clone();
        }
        children.entry(states[name].parent.clone().unwrap_or_default()).or_default().push(name.clone());
        let state = states.get_mut(name).unwrap();
        state.depth = path.len();
        state.path = path.join(".");
    }
    for name in &names {
        let state = &states[name];
        let kids: Vec<&String> = children.get(name).into_iter().flatten().filter(|k| states[*k].history.is_none()).collect();
        if state.history.is_some() {
            let compound = state.parent.as_ref().is_some_and(|p| !states[p].parallel);
            if !compound || children.contains_key(name) { return Err(bad(format!("history state {name} must sit in a compound state and hold none"))); }
        } else if state.parallel {
            if kids.is_empty() || kids.len() > MAX_REGIONS { return Err(bad(format!("parallel state {name} has {} regions, not 1 to {MAX_REGIONS}", kids.len()))); }
        } else if !kids.is_empty() && !state.initial.as_ref().is_some_and(|i| kids.contains(&i)) {
            return Err(bad(format!("compound state {name} starts in no child of its own")));
        }
    }
    let initial = s(&m["initial"]).to_string();
    if !states.get(&initial).is_some_and(|s| s.history.is_none()) {
        return Err(bad(format!("starts in {initial}, which isn't one of its states")));
    }
    let end = |v: &Json, member_input: bool| wire_end(capsules, id, &members, v, member_input, false).map_err(&bad);
    let mut transitions = vec![];
    for t in list(&m["transitions"]) {
        let (from, to) = (s(&t["from"]).to_string(), s(&t["to"]).to_string());
        if let Some(stray) = [&from, &to].into_iter().find(|x| !states.contains_key(*x)) {
            return Err(bad(format!("has a transition through {stray}, which isn't one of its states")));
        }
        let guard = if t["guard"].is_object() { Some(end(&t["guard"], false)?) } else { None };
        let (event, after) = (t["event"].as_str().map(str::to_string), t["after_ms"].as_i64());
        if event.is_some() == after.is_some() || after.is_some_and(|ms| ms < 1) {
            return Err(bad(format!("has a transition from {from} that names neither or both of an event and a wait")));
        }
        transitions.push(Transition { from, to, event, after, priority: t["priority"].as_i64().unwrap_or(0), guard });
    }
    let state_variable = match m["state_variable"]["capsule"].as_str() {
        Some(v) if members.iter().any(|m| m == v) && capsules[v].op["name"] == "variable" => Some(v.to_string()),
        Some(v) => return Err(bad(format!("sets its state on {v}, which isn't one of its variables"))),
        None => None,
    };
    let wires = list(&m["wires"]).iter().map(|w| Ok(Wire { from: end(&w["from"], false)?, to: end(&w["to"], true)? })).collect::<Result<Vec<_>, Refusal>>()?;
    // Set and effect actions are the frame's steps; any other action is a rule, worked out as a script's are.
    let steps: BTreeSet<String> = states.values().flat_map(|s| s.entry.iter().chain(&s.exit))
        .filter(|a| matches!(s(&capsules[*a].op["name"]), "set" | "effect")).cloned().collect();
    let body = Script { members, steps, edges: vec![], finally: None, wires };
    let timed = transitions.iter().any(|t| t.after.is_some());
    Ok(Machine { body, initial, states, children, transitions, state_variable, timed })
}

impl Machine {
    /// The state's ancestors, nearest first; bounded by MAX_DEPTH, which load checked.
    fn ancestors(&self, state: &str) -> Vec<&str> {
        let mut up = vec![];
        let mut at = self.states[state].parent.as_deref();
        while let Some(parent) = at {
            up.push(parent);
            at = self.states[parent].parent.as_deref();
        }
        up
    }
    fn kids(&self, state: &str) -> impl Iterator<Item = &String> {
        self.children.get(state).into_iter().flatten().filter(|k| self.states[*k].history.is_none())
    }
    /// Whether `state` lies strictly inside `domain`; every state lies inside the machine (None).
    fn inside(&self, state: &str, domain: Option<&str>) -> bool {
        domain.is_none_or(|d| self.ancestors(state).contains(&d))
    }
    /// The states a transition leaves and re-enters lie inside its domain: the nearest compound state that holds both
    /// its source and its target, the source itself excluded, so a transition to its own state or a child leaves and
    /// enters the source again. None is the whole machine.
    fn domain(&self, from: &str, to: &str) -> Option<&str> {
        let target = self.ancestors(to);
        self.ancestors(from).into_iter().find(|a| !self.states[*a].parallel && target.contains(a))
    }
    /// The active states inside the domain, deepest first: the order they are left in.
    fn exits(&self, active: &BTreeSet<String>, domain: Option<&str>) -> Vec<String> {
        let mut out: Vec<String> = active.iter().filter(|s| self.inside(s, domain)).cloned().collect();
        out.sort_by(|a, b| (self.states[b].depth, &self.states[b].path).cmp(&(self.states[a].depth, &self.states[a].path)));
        out
    }
    /// The states to enter, outermost first, so that with `active` they form a whole configuration holding the target:
    /// the target and its ancestors inside the domain, then each compound state's initial child and each parallel
    /// state's regions until every active state that has children has an active one. A history target enters what its
    /// parent last had (or, the first time, the parent's initial child). Each pass adds a state, so it ends within the
    /// state count.
    fn entering(&self, active: &BTreeSet<String>, history: &BTreeMap<String, Vec<String>>, target: &str, domain: Option<&str>) -> Vec<String> {
        let mut config = active.clone();
        let mut added = vec![];
        let picked: Vec<String> = match self.states[target].history {
            Some(_) => {
                let parent = self.states[target].parent.clone().expect("a history state has a parent");
                std::iter::once(parent).chain(history.get(target).cloned().unwrap_or_default()).collect()
            }
            None => vec![target.to_string()],
        };
        for state in &picked {
            let chain: Vec<&str> = self.ancestors(state).into_iter().rev().chain(std::iter::once(state.as_str())).collect();
            for s in chain {
                if self.inside(s, domain) && config.insert(s.to_string()) { added.push(s.to_string()); }
            }
        }
        loop {
            let mut grew = false;
            for state in config.clone() {
                let kids: Vec<&String> = self.kids(&state).collect();
                if kids.is_empty() { continue; }
                let more: Vec<String> = if self.states[&state].parallel {
                    kids.into_iter().filter(|k| !config.contains(*k)).cloned().collect()
                } else if kids.iter().any(|k| config.contains(*k)) {
                    vec![]
                } else {
                    self.states[&state].initial.iter().cloned().collect()
                };
                for s in more {
                    grew |= config.insert(s.clone());
                    added.push(s);
                }
            }
            if !grew { break; }
        }
        added.sort_by(|a, b| (self.states[a].depth, &self.states[a].path).cmp(&(self.states[b].depth, &self.states[b].path)));
        added
    }
    /// The active simple states, by path: each has a turn to choose a transition.
    fn simple(&self, active: &BTreeSet<String>) -> Vec<String> {
        let mut out: Vec<&String> = active.iter().filter(|s| self.kids(s).next().is_none()).collect();
        out.sort_by_key(|s| &self.states[*s].path);
        out.into_iter().cloned().collect()
    }
    fn text(&self, active: &BTreeSet<String>) -> String {
        self.simple(active).iter().map(|s| self.states[s].path.as_str()).collect::<Vec<_>>().join(", ")
    }
    /// The recorded time the next wait from an active state falls due, after the last wake.
    fn due(&self, current: &Current) -> Option<i64> {
        self.transitions.iter().filter_map(|t| Some(current.entered.get(&t.from)?.saturating_add(t.after?)))
            .filter(|due| current.woke.is_none_or(|w| *due > w)).min()
    }
}

/// What one run does: start the machine, take an event, or wake it at its recorded time.
#[derive(Clone, Copy)]
enum Cause<'e> { Start, Event(&'e str), Wake }

impl Session<'_> {
    /// Default instances' current states and locals, preserving the original host inspection API.
    pub fn machine_states(&self) -> impl Iterator<Item = (&str, &str, &BTreeMap<String, Runtime>)> {
        self.machine_instances().filter_map(|(id, instance, state, locals)| instance.is_none().then_some((id, state, locals)))
    }

    /// Every started instance's current state and committed locals, for read-only host inspection.
    pub fn machine_instances(&self) -> impl Iterator<Item = (&str, Option<&str>, &str, &BTreeMap<String, Runtime>)> {
        self.machines.iter().map(|((id, instance), current)|
            (id.as_str(), instance.as_deref(), current.state.as_str(), &current.locals))
    }

    /// The state and committed locals of one started instance. None selects the default instance.
    pub fn machine_state(&self, machine: &str, instance: Option<&str>) -> Option<(&str, &BTreeMap<String, Runtime>)> {
        self.machines.get(&(machine.into(), instance.map(str::to_string)))
            .map(|current| (current.state.as_str(), &current.locals))
    }

    /// When one started instance's next `after` transition falls due, on the recorded time; None when nothing waits.
    pub fn machine_due(&self, machine: &str, instance: Option<&str>) -> Option<i64> {
        let current = self.machines.get(&(machine.into(), instance.map(str::to_string)))?;
        self.image.machines.get(machine)?.due(current)
    }

    /// Starts the default instance: enters its initial state and runs entry actions in order.
    /// An already started default instance, or a machine the image doesn't hold, is refused.
    pub fn start_machine(&mut self, machine: &str, inputs: &Inputs) -> Result<MachineRun, Refusal> {
        self.start_machine_instance(machine, None, inputs)
    }

    /// Starts one instance; only a repeated (machine, instance) pair is refused. The initial state is entered with its
    /// ancestors, and with each compound state's initial child and each parallel state's regions below it, outermost
    /// first.
    pub fn start_machine_instance(&mut self, machine: &str, instance: Option<&str>, inputs: &Inputs) -> Result<MachineRun, Refusal> {
        let m = self.image.machines.get(machine).ok_or_else(|| self.image.absent(machine, "R_MACHINE", "machine"))?;
        if self.machines.contains_key(&(machine.into(), instance.map(str::to_string))) {
            return Err(Refusal::new("R_MACHINE", format!("machine {machine} has already started")));
        }
        Self::timed(machine, m, inputs)?;
        self.check_recordings(inputs)?;
        // An instance starts from the host's values for its session, device, person and world locals.
        let locals = self.seeded.iter().filter(|((_, i), _)| i.as_deref() == instance)
            .filter(|((v, _), _)| m.body.members.contains(v)).map(|((v, _), value)| (v.clone(), value.clone())).collect();
        let fresh = Current { active: BTreeSet::new(), history: BTreeMap::new(), entered: BTreeMap::new(), woke: None, state: String::new(), locals };
        self.machine_run(machine, instance, Cause::Start, fresh, inputs)
    }

    /// Dispatches one event to the default instance. Each active simple state, in path order, offers the
    /// highest-priority transition for the event whose guard reads a known true (an omitted guard always qualifies),
    /// from itself or else its nearest ancestor that has one; a transition that would leave a state an earlier one
    /// leaves is passed over. Each taken transition runs the exit actions of the states it leaves, deepest first, then
    /// the entry actions of the states it enters, outermost first. That ends the event: it takes at most one transition
    /// per active region and is not checked again in the new states. No eligible transition leaves the machine as it
    /// was. An uncatalogued event, or a machine not started, is refused.
    pub fn machine_event(&mut self, machine: &str, event: &str, inputs: &Inputs) -> Result<MachineRun, Refusal> {
        self.machine_event_instance(machine, None, event, inputs)
    }

    /// Dispatches an event to one started instance, using the same per-run budgets and session resources.
    pub fn machine_event_instance(&mut self, machine: &str, instance: Option<&str>, event: &str, inputs: &Inputs) -> Result<MachineRun, Refusal> {
        let current = self.running_instance(machine, instance, inputs)?;
        if !self.known_event(event) {
            return Err(Refusal::new("R_EVENT", format!("{event} is not a catalogued event")));
        }
        self.check_recordings(inputs)?;
        self.machine_run(machine, instance, Cause::Event(event), current, inputs)
    }

    /// Wakes the default instance at the run's recorded time ([`Inputs::at`], required).
    pub fn machine_wake(&mut self, machine: &str, inputs: &Inputs) -> Result<MachineRun, Refusal> {
        self.machine_wake_instance(machine, None, inputs)
    }

    /// Wakes one started instance at the run's recorded time: each `after` transition whose state has been active for
    /// its after_ms by then, and that no earlier wake reached, is offered as an event's transitions are, the earliest due
    /// first, then by priority; one whose guard doesn't read true is passed over for good. A wake with nothing due
    /// changes nothing. The host wakes it at [`MachineRun::due`] or later. Without a recorded time it is refused.
    pub fn machine_wake_instance(&mut self, machine: &str, instance: Option<&str>, inputs: &Inputs) -> Result<MachineRun, Refusal> {
        let current = self.running_instance(machine, instance, inputs)?;
        if inputs.at.is_none() {
            return Err(Refusal::new("R_TIME", format!("waking machine {machine} needs the run's recorded time")));
        }
        self.check_recordings(inputs)?;
        self.machine_run(machine, instance, Cause::Wake, current, inputs)
    }

    /// The started instance, for an event or a wake.
    fn running_instance(&self, machine: &str, instance: Option<&str>, inputs: &Inputs) -> Result<Current, Refusal> {
        let m = self.image.machines.get(machine).ok_or_else(|| self.image.absent(machine, "R_MACHINE", "machine"))?;
        let current = self.machines.get(&(machine.into(), instance.map(str::to_string))).cloned()
            .ok_or_else(|| Refusal::new("R_MACHINE", format!("machine {machine} has not started")))?;
        Self::timed(machine, m, inputs)?;
        Ok(current)
    }

    /// A machine that waits keeps the recorded time each state was entered at, so each of its runs needs one.
    fn timed(machine: &str, m: &Machine, inputs: &Inputs) -> Result<(), Refusal> {
        if m.timed && inputs.at.is_none() {
            return Err(Refusal::new("R_TIME", format!("machine {machine} waits on after_ms transitions, so each of its runs needs a recorded time")));
        }
        Ok(())
    }

    /// A core event, or a package event a loaded transition or listener names.
    fn known_event(&self, event: &str) -> bool {
        static CORE_EVENTS: std::sync::OnceLock<BTreeSet<String>> = std::sync::OnceLock::new();
        let core = CORE_EVENTS.get_or_init(|| {
            let core: Json = serde_json::from_str(crate::CORE).expect("shipped core is JSON");
            list(&core["events"]).iter().map(|e| s(&e["id"]).to_string()).collect()
        });
        core.contains(event)
            || self.image.machines.values().any(|m| m.transitions.iter().any(|t| t.event.as_deref() == Some(event)))
            || self.image.capsules.values().any(|c| names_event(c, event))
    }

    /// One run of a machine: its start, one event or one wake, with a script run's budgets. The Session keeps the
    /// outcome only when the run succeeds; a failed start leaves the machine unstarted.
    fn machine_run(&mut self, id: &str, instance: Option<&str>, cause: Cause, before: Current, inputs: &Inputs) -> Result<MachineRun, Refusal> {
        let image = self.image;
        let mut walk = self.walk(id, inputs)?;
        self.start_taint();
        // Which state the instance is in, and whether it has started, is what earlier runs left.
        let key = serde_json::json!([id, instance]).to_string();
        self.peek("machine", &key);
        // Stateful rules and delayed wires use the frame path too. Encode the pair
        // without delimiter collisions, retaining the original default path.
        let path = match instance {
            None => format!("{id}/"),
            Some(instance) => format!("@machine:{}/", serde_json::json!([id, instance])),
        };
        let mut frame = Frame::new(image, id, path.clone(), BTreeMap::new(), &[]);
        self.bytes = Some(crate::ByteBudget::new(image, id, inputs)?);
        self.writes = Some(Writes { locals: vec![before.locals.clone()], ..Writes::default() });
        let (mut now, mut transitions, mut actions) = (before.clone(), vec![], vec![]);
        let m = &image.machines[id];
        let mut result = match cause {
            Cause::Start => {
                let enter = m.entering(&now.active, &now.history, &m.initial, None);
                self.enter_states(id, enter, inputs.at, &mut now, &mut frame, &mut walk, &mut actions)
            }
            Cause::Event(event) => self.dispatch(id, Some(event), inputs.at, &mut frame, &mut walk, &mut now, &mut transitions, &mut actions),
            Cause::Wake => self.dispatch(id, None, inputs.at, &mut frame, &mut walk, &mut now, &mut transitions, &mut actions),
        };
        if let Cause::Wake = cause { now.woke = inputs.at.max(now.woke); }
        now.state = m.text(&now.active);
        // The state variable takes the state the run leaves, as a set step would, so it commits with the run.
        if let (Ok(()), Some(variable)) = (&result, &m.state_variable) {
            result = self.set(&frame.path, id, variable, Value::Text(now.state.clone()), vec![]);
        }
        self.remember(&frame.path, &frame.values);
        let (failure, _) = self.conclude(result.err(), &mut frame, &mut walk);
        let mut writes = self.writes.take().unwrap_or_default();
        // A run-lifetime variable's write ends with its run (REQ-0040); an instance keeps the rest of its locals.
        writes.shared.retain(|variable, _| crate::outlasts_run(image, variable));
        if let Some(locals) = writes.locals.first_mut() {
            locals.retain(|variable, _| crate::outlasts_run(image, variable));
        }
        let shared: Vec<String> = writes.shared.keys().cloned().collect();
        let mut unwritten = vec![];
        // A shared write a failed run didn't commit is among those the machine could set, which settle marks when a
        // secret decided the run.
        let after = if failure.is_none() {
            for variable in &shared {
                self.touch("shared", variable);
            }
            self.shared.extend(writes.shared);
            self.commit_state(writes.state);
            Current { locals: writes.locals.into_iter().next().unwrap_or_default(), ..now }
        } else {
            // A failed wake still passes over the waits it reached, as a false guard does, so the host doesn't wake the
            // machine again at once for the same due time.
            Current { woke: now.woke, ..before }
        };
        self.bytes = None;
        let was_started = !matches!(cause, Cause::Start);
        if failure.is_none() || was_started {
            self.touch("machine", &key);
            self.machines.insert((id.into(), instance.map(str::to_string)), after.clone());
        } else {
            unwritten.push(crate::taint_key("machine", &key));
        }
        let crossed = self.settle(unwritten, &path, id);
        let variables = self.machine_variables(id, &after, inputs);
        let due = m.due(&after);
        let event = match cause { Cause::Event(event) => Some(event.to_string()), _ => None };
        Ok(MachineRun { machine: id.into(), event, state: after.state, transitions, actions,
            effects: walk.effects, emits: walk.emits, failure, variables, due, crossed, traced: walk.traced, image: image.loaded })
    }

    /// Enters the states given, outermost first: each joins the configuration, notes the recorded time it was entered
    /// at, and runs its entry actions in order.
    #[allow(clippy::too_many_arguments)]
    fn enter_states(&mut self, id: &str, states: Vec<String>, at: Option<i64>, now: &mut Current, f: &mut Frame, w: &mut Walk,
        actions: &mut Vec<String>) -> Result<(), Stop> {
        let m = &self.image.machines[id];
        for state in states {
            now.active.insert(state.clone());
            if let Some(at) = at.filter(|_| m.timed) { now.entered.insert(state.clone(), at); }
            for action in &m.states[&state].entry {
                self.act(f, action, w, actions)?;
            }
        }
        Ok(())
    }

    /// Chooses and takes an event's transitions (or, for None, the waits a wake finds due), one per active region.
    #[allow(clippy::too_many_arguments)]
    fn dispatch(&mut self, id: &str, event: Option<&str>, at: Option<i64>, f: &mut Frame, w: &mut Walk, now: &mut Current,
        transitions: &mut Vec<(String, String)>, actions: &mut Vec<String>) -> Result<(), Stop> {
        let image = self.image;
        let m = &image.machines[id];
        self.take(f, &format!("{id}#{}", event.unwrap_or("after")), w)?;
        let mut chosen: Vec<usize> = vec![];
        let mut leaving: BTreeSet<String> = BTreeSet::new();
        for simple in m.simple(&now.active) {
            let mut found = None;
            for source in std::iter::once(simple.as_str()).chain(m.ancestors(&simple)) {
                // An event's transitions from this state, highest priority first; or the waits due by the wake's time
                // that no earlier wake reached, earliest due first.
                let mut candidates: Vec<(i64, i64, usize)> = m.transitions.iter().enumerate().filter(|(_, t)| t.from == source)
                    .filter_map(|(i, t)| match (event, t.after) {
                        (Some(e), None) => (t.event.as_deref() == Some(e)).then_some((0, -t.priority, i)),
                        (None, Some(ms)) => {
                            let due = now.entered.get(source)?.saturating_add(ms);
                            (at.is_some_and(|at| due <= at) && now.woke.is_none_or(|woke| due > woke)).then_some((due, -t.priority, i))
                        }
                        _ => None,
                    }).collect();
                candidates.sort();
                for (_, _, i) in candidates {
                    if self.eligible(f, w, &m.transitions[i])? { found = Some(i); break; }
                }
                if found.is_some() { break; }
            }
            let Some(i) = found else { continue };
            if chosen.contains(&i) { continue; }
            let t = &m.transitions[i];
            let exits = m.exits(&now.active, m.domain(&t.from, &t.to));
            if exits.iter().any(|s| leaving.contains(s)) { continue; }
            leaving.extend(exits);
            chosen.push(i);
        }
        for i in chosen {
            let t = &m.transitions[i];
            let domain = m.domain(&t.from, &t.to);
            let exits = m.exits(&now.active, domain);
            // A history state records its parent's children (shallow) or descendants (deep) as the parent is left.
            for (name, state) in &m.states {
                let (Some(deep), Some(parent)) = (state.history, &state.parent) else { continue };
                if !exits.contains(parent) { continue; }
                let kept = now.active.iter().filter(|s| if deep { m.ancestors(s).contains(&parent.as_str()) } else { m.states[s.as_str()].parent.as_ref() == Some(parent) }).cloned().collect();
                now.history.insert(name.clone(), kept);
            }
            for state in &exits {
                for action in &m.states[state].exit {
                    self.act(f, action, w, actions)?;
                }
                now.active.remove(state);
                now.entered.remove(state);
            }
            transitions.push((t.from.clone(), t.to.clone()));
            let enter = m.entering(&now.active, &now.history, &t.to, domain);
            self.enter_states(id, enter, at, now, f, w, actions)?;
        }
        Ok(())
    }

    /// Whether a transition's guard reads a known true; one with no guard always qualifies.
    fn eligible(&mut self, f: &mut Frame, w: &mut Walk, t: &Transition) -> Result<bool, Stop> {
        let Some(port) = &t.guard else { return Ok(true) };
        let value = self.source(f, port, w)?.0;
        // A guard a secret decides decides which way the machine goes.
        if crate::trace::secret_source(self.image, port, &value) { self.crossed.set(true); }
        Ok(value.is_true())
    }

    /// One action invocation: a set or effect runs as a script's step does; any other op is worked out as a rule is,
    /// afresh on each invocation, taking a step as well.
    fn act(&mut self, f: &mut Frame, action: &str, w: &mut Walk, actions: &mut Vec<String>) -> Result<(), Stop> {
        actions.push(action.into());
        if matches!(s(&self.image.capsules[action].op["name"]), "set" | "effect") {
            return self.step(f, action, w).map(|_| ());
        }
        self.take(f, action, w)?;
        if crate::trace::secret(self.image, action) { self.crossed.set(true); }
        f.worked.remove(action);
        self.work(f, action, w)
    }

    /// A machine's local variables: what its runs have set, else their starting values.
    fn machine_variables(&mut self, id: &str, current: &Current, inputs: &Inputs) -> BTreeMap<String, Runtime> {
        let image = self.image;
        self.writes = Some(Writes { locals: vec![current.locals.clone()], ..Writes::default() });
        let variables = image.machines[id].body.members.iter()
            .filter(|n| image.capsules[*n].op["name"] == "variable" && image.capsules[*n].op["audience"] != "shared")
            .map(|n| (n.clone(), self.variable(n, inputs))).collect();
        self.writes = None;
        variables
    }
}

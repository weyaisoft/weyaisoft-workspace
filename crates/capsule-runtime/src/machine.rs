// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011
//! State machines (lib.rs says what they cover): the image's compiled machines, started and stepped one event at a
//! time by a Session. A machine runs as a script frame whose members are its nodes and whose steps are its set and
//! effect actions, so actions take the script runner's own set, effect and rule paths.
use crate::script::{Frame, Stop, Walk};
use crate::{entries, list, s, wire_end, Capsule, Effect, Emit, Inputs, PortKey, Refusal, Runtime, Script, Session, Wire, Writes};
use serde_json::Value as Json;
use std::collections::{BTreeMap, BTreeSet};

/// Whether this capsule's effective op names the event as a listener.
pub(crate) fn names_event(capsule: &Capsule, event: &str) -> bool {
    match s(&capsule.op["name"]) {
        "wait" | "debounce" | "throttle" => capsule.op["event"] == event,
        "trigger" => capsule.op["on"] == "event" && capsule.op["ref"] == event,
        _ => false,
    }
}

/// A loaded machine: its frame body, initial state, each state's entry and exit actions, and its transitions.
pub(crate) struct Machine {
    pub(crate) body: Script,
    initial: String,
    /// State name to (entry actions, exit actions), each in run order.
    states: BTreeMap<String, (Vec<String>, Vec<String>)>,
    transitions: Vec<Transition>,
}
struct Transition {
    from: String,
    to: String,
    event: String,
    priority: i64,
    guard: Option<PortKey>,
}

/// A started machine's state and local variables, as the Session keeps them between events.
#[derive(Clone)]
pub(crate) struct Current {
    state: String,
    pub(crate) locals: BTreeMap<String, Runtime>,
}

/// The result of starting a machine or of one event.
#[derive(Clone, Debug, PartialEq)]
pub struct MachineRun {
    pub machine: String,
    /// The event dispatched, or None for the start.
    pub event: Option<String>,
    /// The state after the run; the state before it when the run failed.
    pub state: String,
    /// The transition taken, (from, to): at most one per event.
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
        states.insert(name.clone(), (actions(&state["entry"])?, actions(&state["exit"])?));
    }
    let initial = s(&m["initial"]).to_string();
    if !states.contains_key(&initial) {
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
        transitions.push(Transition { from, to, event: s(&t["event"]).into(), priority: t["priority"].as_i64().unwrap_or(0), guard });
    }
    let wires = list(&m["wires"]).iter().map(|w| Ok(Wire { from: end(&w["from"], false)?, to: end(&w["to"], true)? })).collect::<Result<Vec<_>, Refusal>>()?;
    // Set and effect actions are the frame's steps; any other action is a rule, worked out as a script's are.
    let steps: BTreeSet<String> = states.values().flat_map(|(entry, exit)| entry.iter().chain(exit))
        .filter(|a| matches!(s(&capsules[*a].op["name"]), "set" | "effect")).cloned().collect();
    let body = Script { members, steps, edges: vec![], finally: None, wires };
    Ok(Machine { body, initial, states, transitions })
}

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

    /// Starts the default instance: enters its initial state and runs entry actions in order.
    /// An already started default instance, or a machine the image doesn't hold, is refused.
    pub fn start_machine(&mut self, machine: &str, inputs: &Inputs) -> Result<MachineRun, Refusal> {
        self.start_machine_instance(machine, None, inputs)
    }

    /// Starts one instance; only a repeated (machine, instance) pair is refused.
    pub fn start_machine_instance(&mut self, machine: &str, instance: Option<&str>, inputs: &Inputs) -> Result<MachineRun, Refusal> {
        let m = self.image.machines.get(machine).ok_or_else(|| self.image.absent(machine, "R_MACHINE", "machine"))?;
        if self.machines.contains_key(&(machine.into(), instance.map(str::to_string))) {
            return Err(Refusal::new("R_MACHINE", format!("machine {machine} has already started")));
        }
        self.check_recordings(inputs)?;
        // An instance starts from the host's values for its session, device, person and world locals.
        let locals = self.seeded.iter().filter(|((_, i), _)| i.as_deref() == instance)
            .filter(|((v, _), _)| m.body.members.contains(v)).map(|((v, _), value)| (v.clone(), value.clone())).collect();
        self.machine_run(machine, instance, None, Current { state: m.initial.clone(), locals }, inputs)
    }

    /// Dispatches one event to the default instance: the highest-priority transition from its current state for that
    /// event whose guard reads a known true (an omitted guard always qualifies) runs the from-state's exit actions, the
    /// state change, then the to-state's entry actions. That ends the event: it takes at most one transition. No
    /// eligible transition leaves the machine as it was. An uncatalogued event, or a machine not started, is refused.
    pub fn machine_event(&mut self, machine: &str, event: &str, inputs: &Inputs) -> Result<MachineRun, Refusal> {
        self.machine_event_instance(machine, None, event, inputs)
    }

    /// Dispatches an event to one started instance, using the same per-run budgets and session resources.
    pub fn machine_event_instance(&mut self, machine: &str, instance: Option<&str>, event: &str, inputs: &Inputs) -> Result<MachineRun, Refusal> {
        if !self.image.machines.contains_key(machine) {
            return Err(self.image.absent(machine, "R_MACHINE", "machine"));
        }
        let current = self.machines.get(&(machine.into(), instance.map(str::to_string))).cloned()
            .ok_or_else(|| Refusal::new("R_MACHINE", format!("machine {machine} has not started")))?;
        if !self.known_event(event) {
            return Err(Refusal::new("R_EVENT", format!("{event} is not a catalogued event")));
        }
        self.check_recordings(inputs)?;
        self.machine_run(machine, instance, Some(event), current, inputs)
    }

    /// A core event, or a package event a loaded transition or listener names.
    fn known_event(&self, event: &str) -> bool {
        static CORE_EVENTS: std::sync::OnceLock<BTreeSet<String>> = std::sync::OnceLock::new();
        let core = CORE_EVENTS.get_or_init(|| {
            let core: Json = serde_json::from_str(crate::CORE).expect("shipped core is JSON");
            list(&core["events"]).iter().map(|e| s(&e["id"]).to_string()).collect()
        });
        core.contains(event)
            || self.image.machines.values().any(|m| m.transitions.iter().any(|t| t.event == event))
            || self.image.capsules.values().any(|c| names_event(c, event))
    }

    /// One run of a machine: its start or one event, with a script run's budgets. The Session keeps the outcome only
    /// when the run succeeds; a failed start leaves the machine unstarted.
    fn machine_run(&mut self, id: &str, instance: Option<&str>, event: Option<&str>, before: Current, inputs: &Inputs) -> Result<MachineRun, Refusal> {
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
        let (mut state, mut transitions, mut actions) = (before.state.clone(), vec![], vec![]);
        let result = match event {
            None => self.enter_state(id, &state, &mut frame, &mut walk, &mut actions),
            Some(event) => self.dispatch(id, event, &mut frame, &mut walk, &mut state, &mut transitions, &mut actions),
        };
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
            Current { state, locals: writes.locals.into_iter().next().unwrap_or_default() }
        } else {
            before
        };
        self.bytes = None;
        if failure.is_none() || event.is_some() {
            self.touch("machine", &key);
            self.machines.insert((id.into(), instance.map(str::to_string)), after.clone());
        } else {
            unwritten.push(crate::taint_key("machine", &key));
        }
        let crossed = self.settle(unwritten, &path, id);
        let variables = self.machine_variables(id, &after, inputs);
        Ok(MachineRun { machine: id.into(), event: event.map(str::to_string), state: after.state, transitions, actions,
            effects: walk.effects, emits: walk.emits, failure, variables, crossed, traced: walk.traced, image: image.loaded })
    }

    fn enter_state(&mut self, id: &str, state: &str, f: &mut Frame, w: &mut Walk, actions: &mut Vec<String>) -> Result<(), Stop> {
        for action in &self.image.machines[id].states[state].0 {
            self.act(f, action, w, actions)?;
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn dispatch(&mut self, id: &str, event: &str, f: &mut Frame, w: &mut Walk, state: &mut String,
        transitions: &mut Vec<(String, String)>, actions: &mut Vec<String>) -> Result<(), Stop> {
        let image = self.image;
        let m = &image.machines[id];
        self.take(f, &format!("{id}#{event}"), w)?;
        let mut candidates: Vec<&Transition> = m.transitions.iter().filter(|t| t.from == *state && t.event == event).collect();
        candidates.sort_by_key(|t| std::cmp::Reverse(t.priority));
        for t in candidates {
            let eligible = match &t.guard {
                None => true,
                Some(port) => {
                    let value = self.source(f, port, w)?.0;
                    // A guard a secret decides decides which way the machine goes.
                    if crate::trace::secret_source(image, port, &value) { self.crossed.set(true); }
                    value.is_true()
                }
            };
            if !eligible { continue; }
            for action in &m.states[&t.from].1 {
                self.act(f, action, w, actions)?;
            }
            *state = t.to.clone();
            transitions.push((t.from.clone(), t.to.clone()));
            return self.enter_state(id, &t.to, f, w, actions);
        }
        Ok(())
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

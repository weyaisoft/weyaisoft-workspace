// trace: ARC-0011
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 TST-0023
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0022
//! Stage two: a script's run from one of its triggers, step by step along its flow (lib.rs says what it covers).
use crate::{admit, call_arguments, call_outputs, checked_outputs, interface, natural, ops::Outs, recorded_time, s, value::{RATE_LIMITED, REFUSED}, Emit, Image, Ins, Inputs, PortKey, Refusal, Resolved, Runtime, Session, Stats, Value, Writes};
use std::{cell::Cell, collections::{BTreeMap, BTreeSet}, rc::Rc};

/// The run-rules codes a run's budgets end it with, and the code for a value a step needed that was unknown.
const STEP_BUDGET: &str = "step_budget";
const TIME_BUDGET: &str = "time_budget";
const UNKNOWN_INPUT: &str = "unknown_input";

/// An effect a run asks the host to take: an effect step runs no handler.
#[derive(Clone, Debug, PartialEq)]
pub struct Effect {
    /// The effect step that asked for it.
    pub step: String,
    pub action: String,
    pub handler: String,
    /// The step's inputs: the action's parameters.
    pub ports: BTreeMap<String, Runtime>,
    /// Whether the effect moves money, so only the app's owner may approve it.
    pub moves_money: bool,
    pub needs_approval: bool,
    /// The completed effect step being undone, or None for a forward request. Repeated invocations remain in
    /// completion/compensation order in ScriptRun::effects, with their own action parameters.
    pub compensation_of: Option<String>,
}
impl Effect {
    pub fn compensation_of(&self) -> Option<&str> { self.compensation_of.as_deref() }
}

/// The result of one run of a script.
#[derive(Clone, Debug, PartialEq)]
pub struct ScriptRun {
    pub script: String,
    pub trigger: String,
    /// The steps it took, in order, those of the scripts it called included.
    pub steps: Vec<String>,
    /// Every port of the script's own steps and values the run worked out, keyed by (capsule, port), as of the run's
    /// end.
    pub values: BTreeMap<PortKey, Runtime>,
    /// The script's outputs, from the return step it reached.
    pub outputs: BTreeMap<String, Runtime>,
    /// Forward requests, then any compensation requests after finally, in reverse completion order.
    pub effects: Vec<Effect>,
    pub emits: Vec<Emit>,
    /// The coded error that ended the run. A run that ends with one sets no shared variable.
    pub failure: Option<Runtime>,
    /// Failed compensation attempts, in attempt order, identified by compensating step. The terminal failure after
    /// finally stays in failure unchanged; remaining undos are attempted even when an earlier undo fails.
    pub compensation_failures: Vec<(String, Runtime)>,
    /// Each step as it ended, for the run's trace, when the host asked for one.
    pub(crate) traced: Option<Vec<crate::trace::Traced>>,
    /// The image the run used ([`crate::Image`]'s load).
    pub(crate) image: u64,
    /// What the run started from, kept for a traced run whose trace doesn't end at a secret ([`ScriptRun::recording`]).
    pub(crate) recording: Option<Box<Recording>>,
    /// A secret decided the run: see reached_secret.
    pub(crate) crossed: bool,
    /// The run committed a shared variable or a local that outlasts it.
    pub(crate) committed: bool,
    /// The content csv_write made in the run, by its SHA-256, for the host to keep before it carries out a save_file
    /// that names it (goal 28e).
    pub files: BTreeMap<String, String>,
}

/// What a traced run started from - its script, trigger and host inputs (the recorded clock, events and effect
/// completions among them), and the session state it could read: shared variables, locals that outlast a run, and the op states, values kept
/// from earlier runs and throttle windows under its script's path (a run reads no other), and for a queued run its
/// causal chain's budget so far. State that a run a secret decided left behind is left out: a run that read it would
/// have its trace end at a secret and keep no recording. [`Session::replay`] runs it
/// again from this alone and gives the same run, a time-out included (REQ-0037).
#[derive(Clone, Debug, PartialEq)]
pub struct Recording {
    script: String,
    trigger: String,
    locale: String,
    inputs: Inputs,
    state: BTreeMap<String, crate::ops::State>,
    previous: BTreeMap<String, Runtime>,
    shared: BTreeMap<String, Runtime>,
    kept: BTreeMap<String, Runtime>,
    state_held: BTreeMap<String, Runtime>,
    throttle_windows: BTreeMap<String, i64>,
    rate_windows: BTreeMap<String, Vec<i64>>,
    chain: Option<crate::queue::Chain>,
    image: u64,
}
impl ScriptRun {
    pub fn value(&self, capsule: &str, port: &str) -> Option<&Runtime> {
        self.values.get(&(capsule.to_string(), port.to_string()))
    }
    /// Whether a secret decided the run: it took a step or worked out a rule with no output whose way a secret decides
    /// or that a secret reached, read what such a run left behind, or such a run started it. What it did after that,
    /// its effects and emits included, can show the secret.
    pub fn reached_secret(&self) -> bool {
        self.crossed
    }
    /// The run as a capsuleer/trace@1 document named `run_id` (a dotted id), redacted as the image's confidentiality
    /// labels say, which capc accepts against the world the image was built from. Refused for a run the host didn't
    /// ask to trace ([`crate::Inputs::traced`]), a malformed run id, an image other than the one the run used, or an
    /// image emitted without its scripts' access sets.
    pub fn trace(&self, image: &crate::Image, run_id: &str) -> Result<serde_json::Value, crate::Refusal> {
        let Some(steps) = &self.traced else {
            return Err(crate::Refusal::new("R_TRACE", "the run wasn't traced: ask for it with Inputs::traced"));
        };
        if image.loaded != self.image {
            return Err(crate::Refusal::new("R_TRACE", "a trace is written against the image its run used, and this is another"));
        }
        crate::trace::document(image, &self.script, steps, run_id)
    }
    /// What the run started from, for [`Session::replay`]. Refused for a run the host didn't ask to trace, and for one a
    /// secret decided (its trace ends at a secret step, or it read what such a run left): run again, it would show the
    /// steps the trace leaves out.
    pub fn recording(&self) -> Result<&Recording, crate::Refusal> {
        match (&self.traced, &self.recording) {
            (None, _) => Err(crate::Refusal::new("R_REPLAY", "the run wasn't traced: ask for it with Inputs::traced")),
            (Some(_), None) => Err(crate::Refusal::new("R_REPLAY", "a secret decided the run, so it keeps no recording")),
            (Some(_), Some(recording)) => Ok(recording),
        }
    }
    pub fn compensation_failures(&self) -> &[(String, Runtime)] { &self.compensation_failures }
}

/// Why a walk along the flow stopped before running out of edges: a return, or a coded error that ends the run.
#[derive(Clone)]
pub(crate) enum Stop {
    Return,
    Fail(String, String),
    /// A caller's deadline crossed inside a callee: only the caller's catch may handle it.
    Expired(String),
}
pub(crate) fn fail(code: &str, reason: impl Into<String>) -> Stop {
    Stop::Fail(code.into(), reason.into())
}
/// A value a step needs known: an error ends the run with its code, an unknown with unknown_input.
fn needed(id: &str, port: &str, r: Runtime) -> Result<Value, Stop> {
    match r {
        Runtime::Known(v) => Ok(v),
        Runtime::Error { code, reason } => Err(Stop::Fail(code, format!("{id}.{port}: {reason}"))),
        Runtime::Unknown(reason) => Err(fail(UNKNOWN_INPUT, format!("{id}.{port} is unknown: {reason}"))),
    }
}
fn first(ins: &Ins, port: &str) -> Runtime {
    ins.get(port).and_then(|v| v.first()).cloned().unwrap_or_else(|| Runtime::unknown(format!("input {port} has no writer")))
}

/// A timer_start gives its started signal to its own timer when it runs (drive_timer); read again from an earlier
/// run's values, it would start the timer again after it stops, so that wire is never read.
pub(crate) fn starts_own_timer(image: &Image, from: &PortKey, id: &str) -> bool {
    image.capsules.get(&from.0).is_some_and(|c| c.op["name"] == "timer_start" && c.op["timer"] == id)
}

/// One running script: the one the trigger started, or one a use step called.
#[derive(Clone)]
pub(crate) struct Frame {
    pub(crate) script: String,
    /// Where its stateful values keep their state, as a program's nodes do under their path.
    pub(crate) path: String,
    pub(crate) interface: BTreeMap<String, Runtime>,
    /// Input ownership follows the frame (and undo snapshots); wired arguments share their producer's charge.
    interface_bytes: BTreeMap<String, Vec<Rc<crate::ValueBytes>>>,
    pub(crate) values: BTreeMap<PortKey, Runtime>,
    /// Validated host records which have not crossed the run's byte boundary or entered its public values.
    unread: BTreeMap<PortKey, Runtime>,
    /// Cached evaluation results, including failures: rereads must not repeat state changes or emits.
    pub(crate) worked: BTreeMap<String, Result<(), Stop>>,
    /// Values being worked out (a wire back to one of them is an error).
    working: BTreeSet<String>,
    /// Sources of delayed stateful wires still needed for the next evaluation's snapshot.
    delayed: BTreeSet<String>,
    /// Per-invocation counters shared with callees and saved undo contexts, so unwinding cannot reset a budget.
    budgets: Vec<Rc<EffectBudget>>,
    outputs: BTreeMap<String, Runtime>,
    output_bytes: crate::ByteOwners,
    /// The steps taken in this frame, and the rules with no output (an emit) not yet worked out, each with the steps
    /// it reads: no step reads them, so the frame works each out once, when those steps have been taken.
    entered: BTreeSet<String>,
    outputless: Vec<(String, BTreeSet<String>)>,
    /// When each value was last set, counted in sets, so a step's trace records what it gave on this visit only. Kept
    /// only in a traced run, from the frame's first step.
    stamps: Option<BTreeMap<PortKey, u64>>,
    pub(crate) sets: u64,
}
pub(crate) struct EffectBudget { script: String, limit: u64, taken: Cell<u64> }
impl EffectBudget {
    pub(crate) fn new(owner: &str, limit: u64) -> Self { Self { script: owner.into(), limit, taken: Cell::new(0) } }
    /// Takes one effect or emit from every budget, or none when one of them has none left: the reason names it.
    pub(crate) fn charge(budgets: &[Rc<EffectBudget>]) -> Result<(), String> {
        if let Some(full) = budgets.iter().find(|b| b.taken.get() >= b.limit) {
            return Err(format!("{} took more than its max_effects of {}", full.script, full.limit));
        }
        for budget in budgets { budget.taken.set(budget.taken.get() + 1); }
        Ok(())
    }
}
impl Frame {
    pub(crate) fn new(image: &Image, script: &str, path: String, interface: BTreeMap<String, Runtime>, ancestors: &[Rc<EffectBudget>]) -> Self {
        // A machine declares no max_effects: its effects are bounded by its run's step budget, one per action.
        let max_effects = if image.machines.contains_key(script) { u64::MAX }
            else { natural(&image.capsules[script].op["max_effects"]).expect("a loaded script has a compiled effect budget") };
        let mut budgets = ancestors.to_vec();
        budgets.push(Rc::new(EffectBudget::new(script, max_effects)));
        let sc = &image.body(script);
        let outputless = sc.members.iter()
            .filter(|m| !sc.steps.contains(*m) && !image.capsules[*m].op.is_null() && image.capsules[*m].ports.iter().all(|p| p.input))
            .map(|m| (m.clone(), read_steps(image, script, m)))
            .collect();
        Self { script: script.into(), path, interface, interface_bytes: BTreeMap::new(), values: BTreeMap::new(), unread: BTreeMap::new(), worked: BTreeMap::new(), working: BTreeSet::new(), delayed: BTreeSet::new(), budgets, outputs: BTreeMap::new(), output_bytes: BTreeMap::new(), entered: BTreeSet::new(), outputless, stamps: None, sets: 0 }
    }
    /// Sets values, stamping each with the set count.
    pub(crate) fn put(&mut self, values: impl IntoIterator<Item = (PortKey, Runtime)>) {
        for (key, value) in values {
            self.sets += 1;
            if let Some(stamps) = &mut self.stamps {
                stamps.insert(key.clone(), self.sets);
            }
            self.values.insert(key, value);
        }
    }
    /// Starts stamping values, for a traced run.
    pub(crate) fn stamp(&mut self) {
        self.stamps.get_or_insert_with(BTreeMap::new);
    }
    /// A value set since the set count was `mark`, while stamping.
    pub(crate) fn set_since(&self, key: &PortKey, mark: u64) -> Option<&Runtime> {
        self.stamps.as_ref()?.get(key).filter(|at| **at > mark).and_then(|_| self.values.get(key))
    }
    fn effect(&self) -> Result<(), Stop> {
        EffectBudget::charge(&self.budgets).map_err(|reason| fail(REFUSED, reason))
    }
}

/// A definite host completion, with the frame and variables that its compensator's bindings may read. Each
/// occurrence has its own context, including when a loop or each-call executes the same effect step again.
struct Undo {
    original: String,
    target: String,
    frame: Frame,
    locals: BTreeMap<String, Runtime>,
    shared: BTreeMap<String, Runtime>,
    kept: BTreeMap<String, Runtime>,
    state: BTreeMap<String, Runtime>,
    stack: Vec<String>,
    _byte_values: Vec<Rc<crate::ValueBytes>>,
}

/// The steps a value of a script reads, through its wires and the values between them.
fn read_steps(image: &Image, script: &str, id: &str) -> BTreeSet<String> {
    let sc = &image.body(script);
    let (mut seen, mut todo, mut steps) = (BTreeSet::new(), vec![id.to_string()], BTreeSet::new());
    while let Some(to) = todo.pop() {
        for from in sc.wires.iter().filter(|x| x.to.0 == to && x.from.0 != script).map(|x| &x.from.0) {
            if sc.steps.contains(from) {
                steps.insert(from.clone());
            } else if seen.insert(from.clone()) {
                todo.push(from.clone());
            }
        }
    }
    steps
}

/// What the whole run shares, its calls included.
pub(crate) struct Walk<'i> {
    inputs: &'i Inputs,
    pub(crate) taken: Vec<String>,
    /// Each step as it ended, in the order the steps began, when the host asked for a trace.
    pub(crate) traced: Option<Vec<crate::trace::Traced>>,
    step_budget: i64,
    time_budget: i64,
    pub(crate) effects: Vec<crate::Effect>,
    pub(crate) emits: Vec<Emit>,
    stack: Vec<String>,
    stats: Stats,
    now: Option<i64>,
    /// How far the recorded clock moved while the run waited (a wait, debounce or throttle, an effect's completion), which
    /// logic.time_budget_ms doesn't count: the time budget is the run's working time (the owner's ruling of 23 Nov 2026,
    /// REQ-0010); logic.wait_timeout_ms, effect_timeout_ms and call_timeout_ms bound the waiting.
    waited: i64,
    deadlines: Vec<(String, i64)>,
    events_used: BTreeSet<usize>,
    completions_used: BTreeSet<usize>,
    undos: Vec<Undo>,
    compensating: Option<String>,
}

impl Walk<'_> {
    fn reading(&self, index: usize) -> Option<i64> {
        self.inputs.clock.get(index).or(self.inputs.clock.last()).copied().or(self.inputs.at)
    }
    fn advance(&mut self, at: Option<i64>) {
        self.now = self.now.into_iter().chain(at).max();
    }
    /// The recorded clock moves on while the run waits: the advance is waiting, not working, time.
    fn wait_until(&mut self, at: Option<i64>) {
        let before = self.now;
        self.advance(at);
        if let (Some(before), Some(now)) = (before, self.now) { self.waited += now - before; }
    }
    fn horizon(&self) -> Option<i64> {
        self.now.into_iter().chain(self.inputs.clock.last().copied()).chain(self.inputs.until)
            .chain(self.inputs.events.iter().map(|(_, at, _)| *at))
            .chain(self.inputs.completions.iter().map(|(_, at, _)| *at)).max()
    }
    fn expired(&self) -> Result<(), Stop> {
        if let Some((id, _)) = self.deadlines.iter().find(|(_, deadline)| self.now.is_some_and(|now| now > *deadline)) {
            return Err(Stop::Expired(id.clone()));
        }
        Ok(())
    }
}

/// Timed recordings are host data too: object fields must exactly match the event or action's ports.
/// Whether an effect step's action gives something back to it: an output beyond the error ports every step has.
pub(crate) fn answers(c: &crate::Capsule) -> bool {
    c.ports.iter().any(|port| !port.input && !matches!(port.name.as_str(), "error_code" | "error_reason"))
}
/// A host's recorded completion as the step reads it (REQ-0013): its outputs, or, when it holds error_code (a core
/// catalogue error, checked when the host recorded it), the failure it names with error_reason, which the step's catch
/// exit can take.
pub(crate) fn completion(payload: &serde_json::Value) -> Result<&serde_json::Value, (&str, &str)> {
    match payload.get("error_code").and_then(serde_json::Value::as_str) {
        Some(code) => Err((code, payload.get("error_reason").and_then(serde_json::Value::as_str).unwrap_or(""))),
        None => Ok(payload),
    }
}

/// A failed completion's shape (REQ-0013): {error_code, error_reason}, the code a core catalogue error, the reason text.
pub(crate) fn failed_completion(payload: &serde_json::Value) -> Result<(), Refusal> {
    let object = payload.as_object().ok_or_else(|| Refusal::new("R_RECORDING", "a completion is an object of output ports"))?;
    let known = object.get("error_code").and_then(serde_json::Value::as_str).is_some_and(crate::core_error);
    let reason = object.get("error_reason").is_none_or(serde_json::Value::is_string);
    if !known || !reason || object.keys().any(|k| k != "error_code" && k != "error_reason") {
        return Err(Refusal::new("R_RECORDING", "a failed completion is {error_code, error_reason}: a core catalogue error and its reason as text"));
    }
    Ok(())
}

pub(crate) fn recorded_payload<'a>(ports: impl Iterator<Item = (&'a str, &'a serde_json::Value)>, payload: &serde_json::Value) -> Result<Outs, Refusal> {
    let object = payload.as_object().ok_or_else(|| Refusal::new("R_RECORDING", "recorded payload must be an object of ports"))?;
    let mut values = Outs::new();
    for (name, vt) in ports {
        let value = object.get(name).ok_or_else(|| Refusal::new("R_RECORDING", format!("recorded payload has no {name}")))?;
        match admit(vt, &crate::Input::Json(value.clone())) {
            Runtime::Known(value) => { values.insert(name.into(), Runtime::Known(value)); }
            Runtime::Error { code, reason } => return Err(Refusal { value_code: Some(code), ..Refusal::new("R_RECORDING", reason) }),
            Runtime::Unknown(reason) => return Err(Refusal::new("R_RECORDING", reason)),
        }
    }
    if object.len() != values.len() {
        return Err(Refusal::new("R_RECORDING", "recorded payload contains undeclared ports"));
    }
    Ok(values)
}

impl<'a> Session<'a> {
    /// Runs a script from one of its triggers. The trigger's outputs are its event's payload: each is given as its
    /// port's value and must be of its type. An undeclared trigger, a payload field not given or one that isn't of its
    /// type is refused; a call trigger reads the script's interface inputs, as a program's are read.
    pub fn run(&mut self, script: &str, trigger: &str, inputs: &Inputs) -> Result<ScriptRun, Refusal> {
        let image = self.image;
        let sc = image.scripts.get(script).ok_or_else(|| image.absent(script, "R_SCRIPT", "script"))?;
        self.check_recordings(inputs)?;
        if !sc.members.iter().any(|m| m == trigger) || image.capsules[trigger].op["name"] != "trigger" {
            return Err(Refusal::new("R_TRIGGER", format!("script {script} declares no trigger {trigger}")));
        }
        // A timer trigger's run takes its timer's due, so it runs only while that timer is running and due at the run's
        // recorded time: a wake the host asks for early, late after a cancel, or twice is refused before anything runs.
        if image.capsules[trigger].op["on"] == "timer" {
            let timer = s(&image.capsules[trigger].op["ref"]);
            let refuse = |reason: String| Refusal::new("R_TIMER", format!("{trigger} wakes on {timer}: {reason}"));
            let at = inputs.at.ok_or_else(|| refuse("the run has no recorded time to take its due at".into()))?;
            match self.state.get(&format!("{script}/{timer}")) {
                Some(crate::ops::State::Timer(Some(due))) if at >= *due => {}
                Some(crate::ops::State::Timer(Some(due))) => return Err(refuse(format!("it isn't due until {due}, and the run is at {at}"))),
                _ => return Err(refuse("it isn't running".into())),
            }
        }
        let mut payload = BTreeMap::new();
        for port in image.capsules[trigger].ports.iter().filter(|p| !p.input) {
            let given = inputs.port(trigger, &port.name).ok_or_else(|| Refusal::new("R_TRIGGER", format!("{trigger}'s payload has no {}", port.name)))?;
            match admit(&port.value_type, given) {
                Runtime::Error { code, reason } => {
                    return Err(Refusal { value_code: Some(code.clone()), ..Refusal::new("R_TRIGGER", format!("{trigger}'s payload {}: {code}: {reason}", port.name)) })
                }
                r => payload.insert((trigger.to_string(), port.name.clone()), r),
            };
        }
        // An event trigger listens only to the capsules it names: an event from any other doesn't start its script.
        let op = &image.capsules[trigger].op;
        let given: BTreeMap<String, Runtime> = payload.iter().map(|((_, port), r)| (port.clone(), r.clone())).collect();
        if !crate::hears(op, &given) {
            let from = op["from"].as_array().into_iter().flatten().map(s).collect::<Vec<_>>().join(", ");
            let came = match given.get("capsule") { Some(Runtime::Known(Value::Ref(c))) => c.as_str(), _ => "no capsule" };
            return Err(Refusal::new("R_TRIGGER", format!("{trigger} listens only to {from}, and the event came from {came}")));
        }
        let mut walk = self.walk(script, inputs)?;
        self.live.begin_run();
        self.made_files.clear();
        let started = inputs.trace.then(|| self.started(script, trigger, inputs));
        self.start_taint();
        let mut frame = Frame::new(image, script, format!("{script}/"), interface(image, script, inputs), &[]);
        frame.unread = payload;
        self.bytes = Some(crate::ByteBudget::new(image,script,inputs)?);
        self.writes = Some(Writes { locals: vec![BTreeMap::new()], ..Writes::default() });
        let stopped = self.frame(&mut frame, trigger, &mut walk).err();
        // Like program evaluation, completed values remain available even when a later step fails.
        self.remember(&frame.path, &frame.values);
        let (failure, compensation_failures) = self.conclude(stopped, &mut frame, &mut walk);
        self.mark_crossed(&mut walk);
        let mut writes = self.writes.take().unwrap_or_default();
        // A run-lifetime variable's write ends with its run (REQ-0040).
        writes.shared.retain(|variable, _| crate::outlasts_run(image, variable));
        let changed: Vec<String> = writes.shared.keys().cloned().collect();
        let mut committed = false;
        // Shared variables, and locals that outlast a run, change only when the run ends without an error. One a failed
        // run didn't commit is among those the script could set, which settle marks when a secret decided the run.
        if failure.is_none() {
            for variable in &changed {
                self.touch("shared", variable);
            }
            self.shared.extend(writes.shared);
            let mut kept = writes.kept;
            kept.extend(writes.locals.into_iter().next().unwrap_or_default().into_iter().filter(|(v, _)| crate::outlasts_run(image, v)));
            for variable in kept.keys() {
                self.touch("kept", variable);
            }
            let state = self.commit_state(writes.state);
            committed = !changed.is_empty() || !kept.is_empty() || !state.is_empty();
            self.live.committed(&changed, kept.keys(), &state);
            self.kept.extend(kept);
            self.queue_clock(walk.now);
            self.queue_writes(inputs, &changed);
            self.queue_state_writes(inputs, &state);
        }
        let crossed = self.settle(vec![], &format!("{script}/"), script);
        self.bytes = None;
        // A run a secret decided keeps no recording: run again, it would show what its trace hides. Its trace ends
        // where the secret decided it (mark_crossed), so an ended trace covers every such run.
        let recording = started.filter(|_| !walk.traced.as_deref().is_some_and(crate::trace::ended)).map(Box::new);
        Ok(ScriptRun { script: script.into(), trigger: trigger.into(), steps: walk.taken, values: frame.values, outputs: frame.outputs, effects: walk.effects, emits: walk.emits, failure, compensation_failures, traced: walk.traced, image: self.image.loaded, recording, crossed, committed,
            files: std::mem::take(&mut self.made_files) })
    }

    /// The session state a run of `script` starting now could read, but none a run that a secret decided left behind,
    /// with what the run was given. Op state, earlier values and throttle windows live under the path of the run that
    /// keeps them, so the run's own are those under `script/`.
    fn started(&self, script: &str, trigger: &str, inputs: &Inputs) -> Recording {
        fn public<V: Clone>(map: &BTreeMap<String, V>, open: impl Fn(&str) -> bool) -> BTreeMap<String, V> {
            map.iter().filter(|(key, _)| open(key)).map(|(key, v)| (key.clone(), v.clone())).collect()
        }
        let root = format!("{script}/");
        let own = |kind: &'static str| { let root = &root; move |key: &str| key.starts_with(root.as_str()) && !self.marked(kind, key) };
        Recording { script: script.into(), trigger: trigger.into(), locale: self.locale.clone(), inputs: inputs.clone(),
            state: public(&self.state, own("state")),
            previous: public(&self.previous, own("previous")),
            shared: public(&self.shared, |key| !self.marked("shared", key)),
            kept: public(&self.kept, |key| !self.marked("kept", key)),
            state_held: public(&self.state_held, |key| !self.marked("statefield", key)),
            throttle_windows: public(&self.throttle_windows, own("throttle")),
            rate_windows: public(&self.rate_windows, |key| !self.marked("rate", key)),
            chain: self.chain_so_far(), image: self.image.loaded }
    }

    /// Runs a recorded run again in a fresh session that starts from the recorded state, against the image the run
    /// used, and gives the same run: steps, values, effects, emits, failure, trace and recording, a time-out or budget
    /// failure included. Replaying a run against another image is refused.
    pub fn replay(image: &'a Image, recording: &Recording) -> Result<ScriptRun, Refusal> {
        if image.loaded != recording.image {
            return Err(Refusal::new("R_REPLAY", "a run is replayed against the image it used, and this is another"));
        }
        let mut session = Session::new(image, &recording.locale);
        session.state = recording.state.clone();
        session.previous = recording.previous.clone();
        session.shared = recording.shared.clone();
        session.kept = recording.kept.clone();
        session.state_held = recording.state_held.clone();
        session.throttle_windows = recording.throttle_windows.clone();
        session.rate_windows = recording.rate_windows.clone();
        session.queue = recording.chain.clone().map(|chain| crate::queue::Queue::replaying(&recording.script, chain, recording.inputs.at));
        session.run(&recording.script, &recording.trigger, &recording.inputs)
    }

    /// The coded failure a stopped run ends with, and its compensation after every finally path. Only the whole run's
    /// final outcome decides compensation: a caller may have caught a callee's failure.
    pub(crate) fn conclude(&mut self, stopped: Option<Stop>, frame: &mut Frame, walk: &mut Walk) -> (Option<Runtime>, Vec<(String, Runtime)>) {
        let failure = match stopped {
            Some(Stop::Fail(code, reason)) => Some(Runtime::error(&code, reason)),
            Some(Stop::Expired(id)) => Some(Runtime::error("timeout", format!("{id} exceeded its recorded deadline"))),
            _ => None,
        };
        // A run that waits live has not ended: nothing is undone until it does (src/live.rs).
        let compensation_failures = if failure.is_some() && !self.live.suspended() { self.compensate(frame, walk) } else { vec![] };
        (failure, compensation_failures)
    }

    /// A run's shared counters, with the step and time budgets its owner's settings resolve to. A type that turns one
    /// off leaves the catalogue's default.
    pub(crate) fn walk<'i>(&self, owner: &str, inputs: &'i Inputs) -> Result<Walk<'i>, Refusal> {
        let image = self.image;
        let limit = |id: &str| -> Result<i64, Refusal> {
            if !inputs.budgeted() { return Ok(i64::MAX); }
            let value = match image.setting(owner, id, inputs)? {
                Resolved::Value { value, .. } => value,
                Resolved::Off => image.settings[id]["default"].clone(),
            };
            crate::value::integer(&value).ok_or_else(|| Refusal::new("R_SETTING", format!("{owner} {id} is not a whole number")))
        };
        Ok(Walk { inputs, taken: vec![], traced: inputs.trace.then(Vec::new), step_budget: limit("logic.step_budget")?, time_budget: limit("logic.time_budget_ms")?, effects: vec![], emits: vec![], stack: vec![owner.into()], stats: Stats { meter: Some(crate::live::Meter::new(self, owner, inputs, false)?), ..Stats::default() }, now: inputs.at, waited: 0, deadlines: vec![], events_used: BTreeSet::new(), completions_used: BTreeSet::new(), undos: vec![], compensating: None })
    }

    /// Validates the recorded clock and every recording before a run can change session state, even an unused or
    /// late one.
    pub(crate) fn check_recordings(&self, inputs: &Inputs) -> Result<(), Refusal> {
        let image = self.image;
        recorded_time(inputs)?;
        static CORE: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();
        let core = CORE.get_or_init(|| serde_json::from_str(crate::CORE).expect("shipped core is JSON"));
        for (event, _, payload) in &inputs.events {
            if let Some(definition) = crate::list(&core["events"]).iter().find(|e| e["id"] == *event) {
                recorded_payload(crate::list(&definition["payload"]).iter().map(|p| (s(&p["name"]), &p["value_type"])), payload)?;
            } else {
                // Package event definitions aren't a separate image table. A loaded wait or event trigger carries
                // their compiler-resolved payload ports, which provide the same host boundary.
                let listener = image.capsules.values().find(|c| crate::machine::names_event(c, event))
                    .ok_or_else(|| Refusal::new("R_RECORDING", format!("unknown recorded event {event}")))?;
                recorded_payload(listener.ports.iter().filter(|p| !p.input && !matches!(p.name.as_str(), "error_code" | "error_reason")).map(|p| (p.name.as_str(), &p.value_type)), payload)?;
            }
        }
        for (step, _, payload) in &inputs.completions {
            let capsule = image.capsules.get(step).filter(|c| c.op["name"] == "effect")
                .ok_or_else(|| Refusal::new("R_RECORDING", format!("{step} is not an effect step")))?;
            // REQ-0013: a failed completion names a core catalogue error and its reason, and nothing else.
            if payload.get("error_code").is_some() { failed_completion(payload)?; continue; }
            recorded_payload(capsule.ports.iter().filter(|p| !p.input && !matches!(p.name.as_str(), "error_code" | "error_reason")).map(|p| (p.name.as_str(), &p.value_type)), payload)?;
        }
        Ok(())
    }

    /// One nonrecursive pass after every finally path. Normal step/time/effect budgets, signatures, approval flags
    /// and recorded deadlines apply. Failed attempts are separate from the original terminal failure.
    fn compensate(&mut self, root: &mut Frame, w: &mut Walk) -> Vec<(String, Runtime)> {
        self.clear_byte_failure();
        let mut errors = vec![];
        for mut undo in std::mem::take(&mut w.undos).into_iter().rev() {
            w.compensating = Some(undo.original);
            let stack = std::mem::replace(&mut w.stack, undo.stack);
            let writes = self.writes.replace(Writes { locals: vec![undo.locals], shared: undo.shared, kept: undo.kept, state: undo.state });
            let valid = self.image.body(&undo.frame.script).members.contains(&undo.target)
                && self.image.capsules[&undo.target].op["name"] == "effect";
            let result = if valid { self.step(&mut undo.frame, &undo.target, w) }
                else { Err(fail(REFUSED, format!("{} is not an effect step in {}", undo.target, undo.frame.script))) };
            self.queue_checkpoint(true, w.taken.len());
            let values = undo.frame.values.into_iter().filter(|((step, _), _)| step == &undo.target).collect();
            self.remember(&undo.frame.path, &values);
            if undo.frame.path == root.path { root.put(values); }
            self.writes = writes;
            w.stack = stack;
            let error = match result {
                Err(Stop::Fail(code, reason)) => Some(Runtime::error(&code, reason)),
                Err(Stop::Expired(id)) => Some(Runtime::error("timeout", format!("{id} exceeded its recorded deadline"))),
                Err(Stop::Return) => Some(Runtime::error(REFUSED, "a compensation must be an effect")),
                Ok(_) => None,
            };
            if let Some(error) = error { errors.push((undo.target, error)); }
            self.clear_byte_failure();
        }
        w.compensating = None;
        errors
    }

    fn completed_effect(&self, f: &Frame, id: &str, w: &mut Walk) {
        if w.compensating.is_some() { return; }
        if let Some(target) = self.image.capsules[id].op["compensate"].as_str() {
            let writes = self.writes.as_ref().expect("a script run keeps its writes");
            let mut held: Vec<_> = f.values.keys().map(|(id,port)| format!("{}{id}#{port}",f.path)).collect();
            held.extend(f.interface.keys().map(|port| format!("{}@interface#{port}",f.path)));
            let pinned = self.bytes.as_ref().map(|budget| budget.slots.iter()
                .filter(|(key,_)| held.contains(key) || key.starts_with("@write:"))
                .map(|(_,charge)| charge.clone()).collect()).unwrap_or_default();
            w.undos.push(Undo { original: id.into(), target: target.into(), frame: f.clone(),
                locals: writes.locals.last().cloned().unwrap_or_default(), shared: writes.shared.clone(), kept: writes.kept.clone(), state: writes.state.clone(), stack: w.stack.clone(), _byte_values: pinned });
        }
    }

    /// Runs a frame's flow from its trigger. When the flow ends without an error, the rules with no output it hasn't
    /// worked out yet are, so each is worked out once per run of the frame, as a program evaluates each node once.
    fn frame(&mut self, f: &mut Frame, start: &str, w: &mut Walk) -> Result<(), Stop> {
        let outcome = match self.flow(f, start, w) { Err(Stop::Return) => Ok(()), other => other };
        // A run that waits live stops where it waits; its finally path runs when it ends (src/live.rs).
        if self.live.suspended() { return outcome; }
        if self.chain_exhausted() { return Err(fail(crate::queue::CHAIN_BUDGET, crate::queue::CHAIN_REASON)); }
        let cleanup = self.image.body(&f.script).finally.clone();
        if let Some(entry) = cleanup.filter(|entry| !f.entered.contains(entry)) {
            // An expired caller still unwinds every callee's finally path. Suspend only crossed deadlines while
            // unwinding; the original timeout is propagated after cleanup, and new cleanup calls have their own.
            let deadlines = w.deadlines.clone();
            if matches!(outcome, Err(Stop::Expired(_))) {
                w.deadlines.retain(|(_, deadline)| w.now.is_none_or(|now| now <= *deadline));
            }
            let outputs = f.outputs.clone();
            let output_bytes = f.output_bytes.clone();
            let result = self.flow(f, &entry, w);
            w.deadlines = deadlines;
            f.outputs = outputs;
            f.output_bytes = output_bytes;
            if matches!(result, Err(Stop::Fail(..) | Stop::Expired(_))) {
                return result;
            }
        }
        match outcome { Ok(()) => self.outputless(f, w, true), stopped => stopped }
    }

    /// Works out the rules with no output whose steps have all been taken in this frame, or, at its end, every one
    /// left: an emit raises its event there, in order with the steps and the effects they ask for.
    fn outputless(&mut self, f: &mut Frame, w: &mut Walk, end: bool) -> Result<(), Stop> {
        let due: Vec<String> = f.outputless.iter().filter(|(_, reads)| end || reads.is_subset(&f.entered)).map(|(id, _)| id.clone()).collect();
        f.outputless.retain(|(id, _)| !due.contains(id));
        for id in due {
            self.mark_crossed(w);
            if let Some(traced) = &mut w.traced { crate::trace::cut(traced, self.image, &id); }
            if crate::trace::secret(self.image, &id) { self.crossed.set(true); }
            self.work(f, &id, w)?;
        }
        self.delayed(f, w)
    }

    /// Once the run has read what a run that a secret decided left behind, the trace ends where it did (trace::taint).
    pub(crate) fn mark_crossed(&self, w: &mut Walk) {
        if self.crossed.get() {
            if let Some(traced) = &mut w.traced { crate::trace::taint(traced); }
        }
    }

    /// Takes steps from one along the flow, each by the exit it leaves through, until a step has no edge for it.
    fn flow(&mut self, f: &mut Frame, from: &str, w: &mut Walk) -> Result<(), Stop> {
        let image = self.image;
        let mut step = from.to_string();
        loop {
            let slot = w.traced.as_ref().map(Vec::len);
            let mut taken = self.step(f, &step, w);
            self.queue_checkpoint(true, w.taken.len());
            if matches!(taken, Ok(_) | Err(Stop::Return)) {
                if let Err(error) = self.outputless(f, w, false) {
                    // A rule or delayed value that read what a run a secret decided left behind ends the trace
                    // before its failure is charged to the step.
                    self.mark_crossed(w);
                    // The failure is the step's: its catch edge handles it, so its trace record says so.
                    let code = match &error { Stop::Fail(code, _) => Some(code.as_str()), Stop::Expired(_) => Some("timeout"), Stop::Return => None };
                    if let (Some(traced), Some(slot), Some(code)) = (&mut w.traced, slot, code) { crate::trace::charge(traced, slot, &step, code); }
                    taken = Err(error);
                }
            }
            let edge = match taken {
                Ok(exit) => image.body(&f.script).edges.iter().find(|(a, e, _, _)| *a == step && e == exit),
                Err(Stop::Fail(code, reason)) => {
                    if self.chain_exhausted() || self.live.uncaught(&code) { return Err(Stop::Fail(code, reason)); }
                    self.clear_byte_failure();
                    if image.body(&f.script).finally.as_ref().is_some_and(|entry| f.entered.contains(entry)) {
                        return Err(Stop::Fail(code, reason));
                    }
                    let catch = image.body(&f.script).edges.iter().find(|(a, e, _, codes)| *a == step && e == "catch" && codes.as_ref().is_none_or(|codes| codes.contains(&code)));
                    if catch.is_none() { return Err(Stop::Fail(code, reason)); }
                    // The handler is told why in the failed value's own words: the step's input it read it through
                    // (needed's "<step>.<port>: ") is this step's, so it says nothing the handler doesn't know.
                    let reason = reason.strip_prefix(step.as_str()).and_then(|r| r.strip_prefix('.')).and_then(|r| r.split_once(": "))
                        .filter(|(port, _)| !port.is_empty() && port.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'))
                        .map_or(reason.clone(), |(_, why)| why.to_string());
                    let error = Outs::from([("error_code".into(),Runtime::Known(Value::Text(code))),
                        ("error_reason".into(),Runtime::Known(Value::Text(crate::value::reason_on(&image.capsules[&step].ports, reason))))]);
                    // Dispatch is control flow, even when the diagnostic text exceeds the value budget.
                    // source() charges these fields if the handler reads them as data.
                    if let Some(budget) = &mut self.bytes {
                        for port in error.keys() { budget.slots.remove(&format!("{}{step}#{port}",f.path)); }
                    }
                    f.put(error.into_iter().map(|(port,value)| ((step.clone(),port),value)));
                    catch
                }
                Err(Stop::Return) => return Err(Stop::Return),
                Err(Stop::Expired(id)) => return Err(Stop::Expired(id)),
            };
            match edge { Some((_, _, to, _)) => step = to.clone(), None => return Ok(()) }
        }
    }

    /// Takes one step, within the run's budgets, and gives the exit it leaves through.
    pub(crate) fn step(&mut self, f: &mut Frame, id: &str, w: &mut Walk) -> Result<&'a str, Stop> {
        // A value worked out since the last step may have read what a run that a secret decided left behind.
        self.mark_crossed(w);
        // The step's trace record keeps its place before any step a loop or call takes inside it.
        let slot = w.traced.as_mut().and_then(|traced| crate::trace::begin(traced, self.image, id));
        if crate::trace::secret(self.image, id) { self.crossed.set(true); }
        if slot.is_some() { f.stamp(); }
        let mark = f.sets;
        let result = self.step_inner(f,id,slot,w);
        // So may this step, or the values it read: then its way is hidden and the trace ends with it.
        self.mark_crossed(w);
        let (exit,code) = match &result {
            Ok(exit) => (Some(*exit),None),
            Err(Stop::Return) => (None,None),
            Err(Stop::Fail(code,_)) => (None,Some(code.as_str())),
            Err(Stop::Expired(_)) => (None,Some("timeout")),
        };
        self.test_outcome(id,exit,code);
        if let (Some(traced), Some(slot)) = (&mut w.traced, slot) { traced[slot].finish(self.image, f, mark, exit, code); traced[slot].at = w.now; }
        result
    }

    fn step_inner(&mut self, f: &mut Frame, id: &str, slot: Option<usize>, w: &mut Walk) -> Result<&'a str, Stop> {
        let image = self.image;
        self.take(f, id, w)?;
        let op = &image.capsules[id].op;
        let read = self.ins(f, id, w)?;
        if let (Some(traced), Some(slot)) = (&mut w.traced, slot) { traced[slot].read(image, f, id, &read.values); }
        let ins = &read.values;
        self.delayed(f, w)?;
        match s(&op["name"]) {
            "trigger" => {
                // A timer trigger takes its timer's due first: the timer stops, or a repeating one is next due a period on.
                if op["on"] == "timer" {
                    self.drive_timer(f, id, s(&op["ref"]), None, w)?;
                }
                if f.budgets.len() == 1 && f.interface_bytes.is_empty() {
                    f.interface_bytes = self.own_interface(&f.interface,BTreeMap::new())?;
                }
                let payload: Outs = f.unread.iter().filter(|((step,_),_)| step == id)
                    .map(|((_,port),value)| (port.clone(),value.clone())).collect();
                if let Err((code,reason)) = self.byte_values(&f.path,id,&payload) {
                    f.values.retain(|(step,_),_| step != id);
                    return Err(Stop::Fail(code,reason));
                }
                f.put(payload.into_iter().map(|(port,value)| ((id.into(),port),value)));
                f.unread.retain(|(step,_),_| step != id);
                Ok("next")
            }
            // Only a known true takes then.
            "branch" if op["kind"].is_null() || op["kind"] == "boolean" => Ok(if first(&ins, "when").is_true() { "then" } else { "else" }),
            // Only a known value an arm holds takes its exit; the first declared range wins.
            "branch" => {
                let value = first(&ins, "value");
                let arm = match (s(&op["kind"]), value.known()) {
                    ("union", Some(Value::Union { case, .. })) => op["cases"].as_array().into_iter().flatten().find(|c| c["case"] == **case),
                    ("ranges", Some(v)) => {
                        let mut found = None;
                        for r in op["ranges"].as_array().into_iter().flatten() {
                            let held = match Value::parse(&serde_json::json!({"kind":"interval","of":op["value_type"]}), &r["interval"]) {
                                Ok(Value::Interval(i)) => crate::ops::holds(&i, v),
                                Ok(_) => Err("not an interval".into()),
                                Err(reason) => Err(reason),
                            };
                            if held.map_err(|reason| fail(REFUSED, format!("{id}: range {}: {reason}", r["exit"])))? { found = Some(r); break; }
                        }
                        found
                    }
                    ("union" | "ranges", _) => None,
                    (kind, _) => return Err(fail(REFUSED, format!("{id}: unknown branch kind {kind}"))),
                };
                Ok(arm.map_or("default", |a| s(&a["exit"])))
            }
            "set" => {
                let variable = s(&op["variable"]);
                let value = needed(id, "value", first(&ins, "value"))?;
                self.set(&f.path, id, variable, value,read.owners.get("value").cloned().unwrap_or_default())?;
                // Bindings can read variables without wires. Recompute values on their next read after a write.
                f.worked.clear();
                Ok("next")
            }
            "state_set" => {
                let value = needed(id, "value", first(&ins, "value"))?;
                self.state_set(id, s(&op["capsule"]), s(&op["field"]), value, read.owners.get("value").cloned().unwrap_or_default())?;
                // State reads take no wires either: recompute them on their next read after a write.
                f.worked.clear();
                Ok("next")
            }
            "loop" => {
                self.repeat(f, id, &read, w)?;
                Ok("done")
            }
            "effect" => {
                self.effect(f, id, &read, w)?;
                Ok("next")
            }
            "wait" | "debounce" | "throttle" => {
                self.wait(f, id, w)?;
                Ok("next")
            }
            "timer_start" => {
                self.drive_timer(f, id, s(&op["timer"]), Some("start"), w)?;
                let outs = Outs::from([("started".into(), Runtime::Known(Value::Signal))]);
                self.byte_values(&f.path,id,&outs).map_err(|(code,reason)| Stop::Fail(code,reason))?;
                f.put(outs.into_iter().map(|(port,value)| ((id.into(),port),value)));
                Ok("next")
            }
            "timer_cancel" => {
                self.drive_timer(f, id, s(&op["timer"]), Some("stop"), w)?;
                Ok("next")
            }
            "use" => {
                let (outs,owners) = self.call_step(f, id, &read, w)?;
                // A called script can set shared variables the caller's values read.
                if image.scripts.contains_key(s(&op["component"])) {
                    f.worked.clear();
                }
                self.byte_publish(&f.path,id,&outs,owners).map_err(|(code,reason)| Stop::Fail(code,reason))?;
                f.put(outs.into_iter().map(|(port, r)| ((id.to_string(), port), r)));
                Ok("next")
            }
            "return" => {
                // Every input has passed admission, irrespective of how it was supplied. Retain its ownership
                // with the returned data across finally and callee unwinding.
                f.output_bytes = read.arguments();
                for port in image.capsules[&f.script].ports.iter().filter(|p| !p.input) {
                    f.outputs.insert(port.name.clone(), first(&ins, &port.name));
                }
                Err(Stop::Return)
            }
            // O2: a log step writes only to the run's trace (its level, message key and the values wired into it,
            // recorded as any step's are); it changes nothing and goes on.
            "log" => Ok("next"),
            "fail" => {
                let key = s(&op["reason_key"]);
                Err(fail(s(&op["code"]), image.text(&self.locale, key).unwrap_or(key)))
            }
            other => {
                let reason = format!("{id}: a {other} step runs in a later stage");
                self.test_refuse(id,&reason);
                Err(fail(REFUSED,reason))
            },
        }
    }

    /// One unit of a run's work within its step, time and chain budgets: a script step, or a machine's transition
    /// dispatch or action.
    pub(crate) fn take(&mut self, f: &mut Frame, id: &str, w: &mut Walk) -> Result<(), Stop> {
        // A trigger that restarts the script cancels this run before its next step (on_retrigger restart, src/live.rs).
        if let Some(stop) = self.cancel_point() { return Err(stop); }
        w.advance(w.reading(w.taken.len()));
        w.expired()?;
        if w.taken.len() as i64 >= w.step_budget {
            return Err(fail(STEP_BUDGET, format!("the run took more than its step budget of {}", w.step_budget)));
        }
        if let Some(start) = w.inputs.at {
            let worked = w.now.unwrap_or(start) - start - w.waited;
            if worked > w.time_budget {
                return Err(fail(TIME_BUDGET, format!("the run had worked {worked} ms on its recorded clock, waits not counted, past its time budget of {} ms", w.time_budget)));
            }
        }
        self.queue_clock(w.now);
        if !self.chain_step() { return Err(fail(crate::queue::CHAIN_BUDGET, crate::queue::CHAIN_REASON)); }
        w.taken.push(id.to_string());
        f.entered.insert(id.to_string());
        Ok(())
    }

    /// A step's or value's inputs: what its wires bring (from the script's interface, a step's outputs or a value
    /// worked out for it), else its binding, as a program node's are read.
    fn ins(&mut self, f: &mut Frame, id: &str, w: &mut Walk) -> Result<crate::ReadInputs, Stop> {
        self.ins_except(f,id,None,w)
    }

    /// A command supplies the replaced port itself; every other input follows the ordinary snapshot and
    /// admission path, including stateful wires and bindings.
    fn ins_except(&mut self, f: &mut Frame, id: &str, replaced: Option<&str>, w: &mut Walk) -> Result<crate::ReadInputs, Stop> {
        let image = self.image;
        let c = &image.capsules[id];
        let mut read = crate::ReadInputs::default();
        for port in c.ports.iter().filter(|p| p.input && Some(p.name.as_str()) != replaced) {
            let mut values = vec![];
            for wire in image.body(&f.script).wires.iter().filter(|x| x.to.0 == id && x.to.1 == port.name) {
                if starts_own_timer(image, &wire.from, id) {
                    continue;
                }
                w.stats.wires += 1;
                if c.stateful && wire.from.0 != f.script {
                    if !image.body(&f.script).steps.contains(&wire.from.0) {
                        f.delayed.insert(wire.from.0.clone());
                    }
                    let key = format!("{}{}#{}", f.path, wire.from.0, wire.from.1);
                    self.peek("previous", &key);
                    let value = self.previous.get(&key).cloned()
                        .unwrap_or_else(|| Runtime::unknown(format!("{}.{} has no earlier value", wire.from.0, wire.from.1)));
                    let held = self.byte_read(&value,vec![]).map_err(|(code,reason)| Stop::Fail(code,reason))?;
                    read.owners.entry(port.name.clone()).or_default().extend(held);
                    values.push(value);
                } else {
                    let (value,held) = self.source(f, &wire.from, w)?;
                    read.owners.entry(port.name.clone()).or_default().extend(held);
                    values.push(value);
                }
            }
            if values.is_empty() || port.many {
                if let Some((value,held)) = self.read_bound(c,id,port,&f.interface,&mut f.interface_bytes,w.inputs,&f.path)
                    .map_err(|(code,reason)| Stop::Fail(code,reason))? {
                    read.owners.entry(port.name.clone()).or_default().extend(held);
                    values.push(value);
                }
            }
            if !values.is_empty() {
                read.values.insert(port.name.clone(), values);
            }
        }
        Ok(read)
    }

    pub(crate) fn source(&mut self, f: &mut Frame, from: &PortKey, w: &mut Walk) -> Result<(Runtime,Vec<Rc<crate::ValueBytes>>), Stop> {
        if from.0 == f.script {
            return self.read_interface(&f.interface,&mut f.interface_bytes,&from.1).map_err(|(code,reason)| Stop::Fail(code,reason));
        }
        if !self.image.body(&f.script).steps.contains(&from.0) {
            self.work(f, &from.0, w)?;
        }
        let value = f.values.get(from).or_else(|| f.unread.get(from)).cloned()
            .unwrap_or_else(|| Runtime::unknown(format!("{}.{} has no value yet in this run", from.0, from.1)));
        let held = self.byte_read(&value,self.byte_owner(&f.path,&from.0,&from.1)).map_err(|(code,reason)| Stop::Fail(code,reason))?;
        if let (Some(budget),Some(owner)) = (&mut self.bytes,held.first()) {
            budget.slots.insert(format!("{}{}#{}",f.path,from.0,from.1),owner.clone());
        }
        if f.unread.remove(from).is_some() { f.put([(from.clone(),value.clone())]); }
        Ok((value,held))
    }

    /// Works out a rule, cell, variable or use the steps read, as a program's node is worked out, until a set or
    /// script call, or a loop's next pass when it reads a step's outputs. A value a fail rule gives ends the run.
    pub(crate) fn work(&mut self, f: &mut Frame, id: &str, w: &mut Walk) -> Result<(), Stop> {
        if let Some(result) = f.worked.get(id) {
            return result.clone();
        }
        let c = &self.image.capsules[id];
        if !f.working.insert(id.to_string()) {
            for port in c.ports.iter().filter(|p| !p.input) {
                f.put([((id.to_string(), port.name.clone()), Runtime::error(REFUSED, format!("{id}'s inputs lead back to itself")))]);
            }
            return Ok(());
        }
        // An emit this rule raises, through any program it uses too, counts against this frame's max_effects and its callers'.
        let outer = std::mem::replace(&mut self.emit_budgets, f.budgets.clone());
        let result = (|| {
            let read = self.ins(f, id, w)?;
            w.stats.nodes += 1;
            // Rules left for the flow's end can emit after its last wait.
            self.queue_clock(w.now);
            let (outs,failure) = if c.op["name"] == "use" {
                let (outs,owners) = self.call_step(f, id, &read, w)?;
                self.byte_publish(&f.path,id,&outs,owners).map_err(|(code,reason)| Stop::Fail(code,reason))?;
                (outs,None)
            } else {
                self.node(id, &read, &f.interface, &mut f.interface_bytes, w.inputs, &f.path, &mut w.stack, &mut w.stats, &mut w.emits)
            };
            f.put(outs.into_iter().map(|(port, r)| ((id.to_string(), port), r)));
            if self.chain_exhausted() { return Err(fail(crate::queue::CHAIN_BUDGET, crate::queue::CHAIN_REASON)); }
            match failure {
                Some((code, reason)) => Err(Stop::Fail(code, reason)),
                None => Ok(()),
            }
        })();
        self.emit_budgets = outer;
        f.working.remove(id);
        // Record the complete attempt, including input reads and lazy calls. Cached rereads above do not
        // evaluate again; node() leaves outcome capture to its script or program evaluator.
        let code = match &result {
            Err(Stop::Fail(code,_)) => Some(code.as_str()),
            Err(Stop::Expired(_)) => Some("timeout"),
            _ => None,
        };
        self.test_producer_outcome(id,code);
        f.worked.insert(id.to_string(), result.clone());
        result
    }

    /// Finish delayed sources after the reader has a value, without recursing around feedback wires. Keep the old
    /// snapshot for the whole frame; remember replaces it only when that evaluation ends, as program() does.
    fn delayed(&mut self, f: &mut Frame, w: &mut Walk) -> Result<(), Stop> {
        while let Some(id) = f.delayed.pop_first() {
            self.work(f, &id, w)?;
        }
        Ok(())
    }

    /// A timer_start or timer_cancel step, or a timer trigger: the timer rule it names takes one evaluation, by its own op
    /// and state, with a signal on its start or stop input (none for a trigger, which takes the timer's due). Values read
    /// the timer's outputs from that evaluation for the rest of the pass, and an error the timer reports is the step's.
    fn drive_timer(&mut self, f: &mut Frame, id: &str, timer: &str, input: Option<&str>, w: &mut Walk) -> Result<(), Stop> {
        let image = self.image;
        if !image.body(&f.script).members.iter().any(|m| m == timer) || image.capsules[timer].op["name"] != "timer" {
            return Err(fail(REFUSED, format!("{id} names {timer}, which is not a timer rule in {}", f.script)));
        }
        let result = (|| {
            let mut read = self.ins_except(f,timer,input,w)?;
            if let Some(input) = input { read.values.insert(input.into(),vec![Runtime::Known(Value::Signal)]); }
            w.stats.nodes += 1;
            let outer = std::mem::replace(&mut self.emit_budgets, f.budgets.clone());
            let (outs, failure) = self.node(timer, &read, &f.interface, &mut f.interface_bytes, w.inputs, &f.path, &mut w.stack, &mut w.stats, &mut w.emits);
            self.emit_budgets = outer;
            let error = outs.values().find_map(|r| match r { Runtime::Error { code, reason } => Some((code.clone(), reason.clone())), _ => None });
            f.put(outs.into_iter().map(|(port, r)| ((timer.to_string(), port), r)));
            match failure.or(error) {
                Some((code, reason)) => Err(Stop::Fail(code, reason)),
                None => Ok(()),
            }
        })();
        // Invalidate readers even when input admission failed, and preserve that failure for every reread.
        self.forget(f);
        // Record the attempt as work() does: rereads hit the cache below and never record it.
        let code = match &result {
            Err(Stop::Fail(code,_)) => Some(code.as_str()),
            Err(Stop::Expired(_)) => Some("timeout"),
            _ => None,
        };
        self.test_producer_outcome(timer,code);
        f.worked.insert(timer.to_string(), result.clone());
        result
    }

    /// Forgets every worked-out value that reads a step's outputs, directly or through other values, so a loop's next
    /// pass works them out again from that pass's.
    fn forget(&self, f: &mut Frame) {
        let sc = &self.image.body(&f.script);
        let mut stale: BTreeSet<&str> = sc.steps.iter().map(String::as_str).collect();
        let mut grew = true;
        while grew {
            grew = false;
            for x in &sc.wires {
                if stale.contains(x.from.0.as_str()) && stale.insert(&x.to.0) {
                    grew = true;
                }
            }
        }
        for id in stale.into_iter().filter(|id| !sc.steps.contains(*id)) {
            f.worked.remove(id);
        }
    }

    /// A set step: its variable takes the value, for the rest of the run (a local one) or once the run ends without
    /// an error (a shared one).
    pub(crate) fn set(&mut self, path: &str, id: &str, variable: &str, v: Value, owners: Vec<Rc<crate::ValueBytes>>) -> Result<(), Stop> {
        let Some(var) = self.image.capsules.get(variable).filter(|c| c.op["name"] == "variable") else {
            return Err(fail(REFUSED, format!("{id} sets {variable}, which is not a variable in the image")));
        };
        if let Err(fault) = v.held(&var.op["value_type"]) {
            return Err(fail(fault.code, format!("{id}.value doesn't match {variable}'s type: {}", fault.reason)));
        }
        let shared = var.op["audience"] == "shared";
        let scope = if shared { "shared" } else { path };
        self.byte_publish("",&format!("@write:{scope}:{variable}"),&Outs::from([("value".into(),Runtime::Known(v.clone()))]),crate::ByteOwners::from([("value".into(),owners)]))
            .map_err(|(code,reason)| Stop::Fail(code,reason))?;
        self.test_write(variable, &v);
        let writes = self.writes.as_mut().expect("a script run keeps its writes");
        let to = if shared { &mut writes.shared } else { writes.locals.last_mut().expect("a running script has its locals") };
        to.insert(variable.into(), Runtime::Known(v));
        Ok(())
    }

    /// A state_set step: the capsule's field takes the value once the run ends without an error, as a shared variable
    /// does; until then a local field reads it as the run's working state, and a shared one as the run found it.
    fn state_set(&mut self, id: &str, capsule: &str, field: &str, v: Value, owners: Vec<Rc<crate::ValueBytes>>) -> Result<(), Stop> {
        let Some(f) = self.state_declaration(capsule, field) else {
            return Err(fail(REFUSED, format!("{id} writes {capsule}.{field}, which is not a state field in the image")));
        };
        if let Err(fault) = v.held(&f["value_type"]) {
            return Err(fail(fault.code, format!("{id}.value doesn't match {capsule}.{field}'s type: {}", fault.reason)));
        }
        let key = crate::state_key(capsule, field);
        self.byte_publish("",&format!("@state:{key}"),&Outs::from([("value".into(),Runtime::Known(v.clone()))]),crate::ByteOwners::from([("value".into(),owners)]))
            .map_err(|(code,reason)| Stop::Fail(code,reason))?;
        self.writes.as_mut().expect("a script run keeps its writes").state.insert(key, Runtime::Known(v));
        Ok(())
    }

    /// A loop step: its body once per item (for_each) or until until is a known true after a pass (repeat_until),
    /// never more than max_iterations passes.
    fn repeat(&mut self, f: &mut Frame, id: &str, read: &crate::ReadInputs, w: &mut Walk) -> Result<(), Stop> {
        let image = self.image;
        let op = &image.capsules[id].op;
        let max = natural(&op["max_iterations"]).unwrap_or(0);
        let body = image.body(&f.script).edges.iter().find(|(a, e, _, _)| a == id && e == "body").map(|e| e.2.as_str());
        match s(&op["kind"]) {
            "for_each" => {
                let items = match needed(id, "items", first(&read.values, "items"))? {
                    Value::List(items) => items,
                    v => return Err(fail(REFUSED, format!("{id}.items must be a list, not {}", v.kind()))),
                };
                // Each item shares its list's charge, as the list ops' items do.
                let owners = read.arguments().get("items").cloned().unwrap_or_default();
                for (i, item) in (0..max).zip(items) {
                    self.pass(f, id, i, Some((item,owners.clone())), body, w)?;
                }
            }
            "repeat_until" => {
                for i in 0..max {
                    self.pass(f, id, i, None, body, w)?;
                    let condition = self.ins(f, id, w)?;
                    self.delayed(f, w)?;
                    if first(&condition.values, "until").is_true() {
                        break;
                    }
                }
            }
            other => return Err(fail(REFUSED, format!("{id}: a {other} loop isn't one this runtime knows"))),
        }
        Ok(())
    }

    fn pass(&mut self, f: &mut Frame, id: &str, i: u64, item: Option<(Value,Vec<Rc<crate::ValueBytes>>)>, body: Option<&str>, w: &mut Walk) -> Result<(), Stop> {
        let mut outs = Outs::from([("index".into(), Runtime::Known(Value::Int { value: i as i64, unit: Some("count".into()) }))]);
        let mut owners = crate::ByteOwners::new();
        if let Some((item,held)) = item {
            outs.insert("item".into(), Runtime::Known(item));
            owners.insert("item".into(),held);
        }
        self.byte_publish(&f.path,id,&outs,owners).map_err(|(code,reason)| Stop::Fail(code,reason))?;
        f.put(outs.into_iter().map(|(port,value)| ((id.into(),port),value)));
        self.forget(f);
        body.map_or(Ok(()), |b| self.flow(f, b, w))
    }

    /// The compiler's timeout resolution, using the image's declarations and type layers and the world's value,
    /// platform.settings's own (REQ-0010 step 4). Shared or personal preferences cannot relax it.
    fn timeout_limit(&self, f: &Frame, id: &str, setting: &str) -> Result<i64, Stop> {
        let image = self.image;
        let scopes = [id, f.script.as_str()];
        let number = |v: &serde_json::Value| -> Result<i64, Stop> {
            match admit(&image.settings[setting]["value_type"], &crate::Input::Json(v.clone())) {
                Runtime::Known(Value::Int { value, .. }) => Ok(value),
                Runtime::Error { code, reason } => Err(Stop::Fail(code, reason)),
                _ => Err(fail(REFUSED, format!("{id}: invalid {setting}"))),
            }
        };
        // Match the compiler's logic limits: step, then owner declarations, then type and catalogue defaults. The
        // world's value combines with a declaration by the minimum; without an explicit declaration it replaces the
        // default, as it does in the compiler's limit().
        let declared = image.capsules[id].op.get("timeout_ms").or_else(|| scopes.iter()
            .find_map(|scope| image.json["capsules"][*scope]["declaration"]["values"].get(setting)));
        let default = scopes.iter().find_map(|scope| image.json["capsules"][*scope]["settings"][setting]["layers"]["type_default"].get("value"))
            .unwrap_or(&image.settings[setting]["default"]);
        let system = image.json["capsules"][crate::PLATFORM]["settings"][setting]["layers"]["own"].get("value")
            .map(number).transpose()?;
        let value = number(declared.unwrap_or(default))?;
        Ok(match (system, declared) { (Some(cap), Some(_)) => cap.min(value), (Some(cap), None) => cap, _ => value })
    }

    fn wait(&mut self, f: &mut Frame, id: &str, w: &mut Walk) -> Result<(), Stop> {
        let limit = self.timeout_limit(f, id, "logic.wait_timeout_ms")?;
        let start = w.now.ok_or_else(|| {
            self.test_refuse(id,"a wait needs recorded time");
            fail(UNKNOWN_INPUT,"a wait needs recorded time")
        })?;
        let deadline = start + limit;
        let c = &self.image.capsules[id];
        let kind = s(&c.op["name"]);
        // A wait that names no event waits for its duration_ms (BRN-0130, research T3): it ends once the recording
        // reaches that time, and has no timeout of its own.
        if kind == "wait" && c.op["event"].is_null() {
            let duration = crate::value::integer(&c.op["duration_ms"]).filter(|n| *n > 0)
                .ok_or_else(|| fail(REFUSED, format!("{id}: a wait names an event or a duration_ms")))?;
            let until = start.saturating_add(duration);
            if w.horizon().is_some_and(|at| at >= until) {
                w.wait_until(Some(until));
                return w.expired();
            }
            w.wait_until(w.horizon());
            w.expired()?;
            return Err(self.undecided(id, until, format!("{id}: recording ends before its {duration} ms have passed")));
        }
        let duration = if kind == "wait" { 0 } else {
            crate::value::integer(&c.op["duration_ms"]).filter(|n| *n > 0)
                .ok_or_else(|| fail(REFUSED, format!("{id}: invalid duration_ms")))?
        };
        let leading = kind == "throttle" && c.op["edge"] == "leading";
        // As timer state, a window belongs to this use instance (including a lifted item's index).
        let window_key = format!("{}{id}", f.path);
        if kind == "throttle" { self.peek("throttle", &window_key); }
        let mut selected = None;
        let mut end = None;
        for (i, (event, at, _)) in w.inputs.events.iter().enumerate() {
            if w.events_used.contains(&i) || c.op["event"] != *event || *at < start { continue; }
            if *at > deadline || end.is_some_and(|until| *at >= until) { break; }
            if kind == "throttle" && self.throttle_windows.get(&window_key).is_some_and(|until| *at < *until) {
                w.events_used.insert(i);
                continue;
            }
            w.events_used.insert(i);
            selected = Some(i);
            if kind == "wait" || leading { break; }
            if end.is_none() || kind == "debounce" { end = Some(at.saturating_add(duration)); }
        }
        let horizon = w.horizon().unwrap_or(start);
        let ready = selected.filter(|_| end.map_or(true, |until| until <= deadline && horizon >= until));
        if let Some(i) = ready {
            let (_, at, payload) = &w.inputs.events[i];
            let values = recorded_payload(c.ports.iter().filter(|p| !p.input && !matches!(p.name.as_str(), "error_code" | "error_reason")).map(|p| (p.name.as_str(), &p.value_type)), payload)
                .map_err(|e| fail(REFUSED, e.message))?;
            w.wait_until(Some(end.unwrap_or(*at)));
            w.expired()?;
            self.byte_values(&f.path,id,&values).map_err(|(code,reason)| Stop::Fail(code,reason))?;
            f.put(values.into_iter().map(|(port, value)| ((id.into(), port), value)));
            if kind == "throttle" {
                self.throttle_windows.insert(window_key, end.unwrap_or_else(|| at.saturating_add(duration)));
            }
            return Ok(());
        }
        w.wait_until(Some(horizon.min(deadline + 1)));
        w.expired()?;
        if horizon > deadline {
            Err(fail("timeout", format!("{id}: no matching event by its recorded deadline")))
        } else {
            // A finite recording that ends while waiting cannot prove either success or a timeout; a live run waits
            // there until the host has more (src/live.rs). The earliest that could decide it: a quiet period's end, else
            // the deadline's passing.
            let wake = end.filter(|until| *until <= deadline).unwrap_or(deadline + 1);
            Err(self.undecided(id, wake, format!("{id}: recording ends before an event or timeout")))
        }
    }

    /// J5: an action with a rate_limit is handed to the host at most count times in any per_ms of recorded time across
    /// this Session's runs; one more fails with rate_limited and isn't handed on. A run with no recorded time can't be
    /// placed in the window, so it fails closed, except in a test capsule's run, whose stubs answer every effect and
    /// hand nothing on. Compensations are exempt (see effect). The window is session state: a run a secret decided
    /// taints it.
    fn rate(&mut self, action: &str, now: Option<i64>) -> Result<(), Stop> {
        let Some(&(count, per_ms)) = self.image.rate_limits.get(action) else { return Ok(()) };
        if now.is_none() && self.test.is_some() { return Ok(()); }
        let Some(now) = now else {
            return Err(fail(RATE_LIMITED, format!("{action} has a rate_limit, and the run has no recorded time to count it by")));
        };
        self.peek("rate", action);
        let times = self.rate_windows.entry(action.into()).or_default();
        times.retain(|at| *at > now.saturating_sub(per_ms) && *at <= now);
        if times.len() as u64 >= count {
            return Err(fail(RATE_LIMITED, format!("{action} was taken {count} times in the last {per_ms} ms, its rate_limit")));
        }
        times.push(now);
        self.touch("rate", action);
        Ok(())
    }

    /// An effect step asks the host for an action, then reads its recorded completion when provided.
    fn effect(&mut self, f: &mut Frame, id: &str, read: &crate::ReadInputs, w: &mut Walk) -> Result<(), Stop> {
        let ins = &read.values;
        let image = self.image;
        let c = &image.capsules[id];
        let limit = self.timeout_limit(f, id, "logic.effect_timeout_ms")?;
        let action = s(&c.op["action"]);
        let Some((handler, money, approval)) = image.actions.get(action) else {
            let reason = format!("{id} takes {action}, which neither the core catalogue nor the image declares");
            self.test_refuse(id,&reason);
            return Err(fail(REFUSED,reason));
        };
        let mut ports = BTreeMap::new();
        for port in c.ports.iter().filter(|p| p.input) {
            let r = first(ins, &port.name);
            if port.required {
                needed(id, &port.name, r.clone())?;
            }
            ports.insert(port.name.clone(), r);
        }
        let request = format!("@effect{}",w.effects.len());
        self.byte_publish(&f.path,&request,&ports,read.arguments()).map_err(|(code,reason)| Stop::Fail(code,reason))?;
        // An undo isn't held to the rate limit: refusing it would leave half of what the run did in place. Nor is an effect a
        // live run handed over before it waited, which was counted then (src/live.rs).
        let limited = if w.compensating.is_some() || self.live.handed_before(w.effects.len()) { Ok(()) } else { self.rate(action, w.now) };
        if let Err(error) = limited.and_then(|()| f.effect()) {
            if let Some(budget) = &mut self.bytes {
                for port in ports.keys() { budget.slots.remove(&format!("{}{request}#{port}",f.path)); }
            }
            return Err(error);
        }
        for port in c.ports.iter().filter(|p| !p.input) {
            f.put([((id.into(), port.name.clone()), Runtime::unknown("the host takes the effect after the run"))]);
        }
        // The request handler always needs approval; a step can raise its action's need but not lower it.
        let needs_approval = c.op["needs_approval"] == true || *approval || handler == "request";
        // Likewise a step can mark an action as moving money but can't unmark it; the host asks the owner for it.
        let moves_money = c.op["moves_money"] == true || *money;
        if self.test.is_some() {
            let result = match self.test_response(id) {
                Ok(reply) => {
                    if let Some(start) = w.now.filter(|_| reply.at.is_some()) {
                        let completed = w.inputs.completions.iter().enumerate().find(|(i, (step, at, _))|
                            !w.completions_used.contains(i) && step == id && *at >= start);
                        if let Some((i, (_, at, _))) = completed {
                            w.completions_used.insert(i);
                            self.timed_effect(f,id,reply.result(),*at,limit,w)
                        } else if w.horizon().is_some_and(|at| at > start + limit) {
                            w.wait_until(Some(start + limit + 1));
                            w.expired().and_then(|_| Err(fail("timeout", format!("{id}: effect has no completion by its recorded deadline"))))
                        } else {
                            let reason = format!("{id}: recording ends before an eligible effect completion");
                            self.test_refuse(id,&reason);
                            Err(fail(UNKNOWN_INPUT,reason))
                        }
                    } else {
                        self.complete_effect(f,id,reply.result(),w)
                    }
                },
                Err((code,reason)) => Err(fail(&code,reason)),
            };
            if let Some(budget) = &mut self.bytes {
                for port in ports.keys() { budget.slots.remove(&format!("{}{request}#{port}",f.path)); }
            }
            return result;
        }
        w.effects.push(crate::Effect { step: id.into(), action: action.into(), handler: handler.clone(), ports, moves_money, needs_approval,
            compensation_of: w.compensating.clone() });
        if let Some(start) = w.now {
            let deadline = start + limit;
            let completed = w.inputs.completions.iter().enumerate().find(|(i, (step, at, _))|
                !w.completions_used.contains(i) && step == id && *at >= start);
            if let Some((i, (_, at, payload))) = completed {
                w.completions_used.insert(i);
                self.timed_effect(f,id,completion(payload),*at,limit,w)?;
            } else if w.horizon().is_some_and(|at| at > deadline) {
                w.wait_until(Some(deadline + 1));
                w.expired()?;
                return Err(fail("timeout", format!("{id}: effect has no completion by its recorded deadline")));
            } else if self.live.waits() && answers(c) {
                // REQ-0013: a live run waits at an effect whose action gives an answer (an outside call) until the host
                // records its completion, or its deadline passes (src/live.rs live_complete).
                w.wait_until(w.horizon());
                return Err(self.undecided(id, deadline + 1, format!("{id}: waits for its effect's answer")));
            }
        }
        Ok(())
    }

    /// Recorded host completions and timed stubs obey the same effect and caller deadlines.
    fn timed_effect(&mut self, f: &mut Frame, id: &str, reply: Result<&serde_json::Value,(&str,&str)>, at: i64, limit: i64, w: &mut Walk) -> Result<(),Stop> {
        let deadline = w.now.expect("a timed effect has a start") + limit;
        w.wait_until(Some(at.min(deadline + 1)));
        if at <= deadline { self.complete_effect(f,id,reply,w)?; }
        w.expired()?;
        if at > deadline { return Err(fail("timeout", format!("{id}: effect completed after its recorded deadline"))); }
        Ok(())
    }

    /// Host recordings and test stubs complete through one admission and compensation boundary. A failed
    /// response follows ordinary catch/finally flow; only successful completions register an undo.
    fn complete_effect(&mut self, f: &mut Frame, id: &str, reply: Result<&serde_json::Value,(&str,&str)>, w: &mut Walk) -> Result<(),Stop> {
        let payload = reply.map_err(|(code,reason)| fail(code,reason))?;
        let c = &self.image.capsules[id];
        let values = recorded_payload(c.ports.iter().filter(|p| !p.input && !matches!(p.name.as_str(),"error_code"|"error_reason"))
            .map(|p| (p.name.as_str(),&p.value_type)),payload).map_err(|e| fail(REFUSED,e.message))?;
        let produced = self.byte_values(&f.path,id,&values);
        if produced.is_ok() { f.put(values.into_iter().map(|(port,value)| ((id.into(),port),value))); }
        // A completed action still needs undo when a caller's tighter deadline has crossed.
        self.completed_effect(f,id,w);
        produced.map_err(|(code,reason)| Stop::Fail(code,reason))
    }

    /// Charge only arguments with no existing producer, and move their ownership out of the retained-port table.
    fn own_interface(&mut self, interface: &Outs, aliases: crate::ByteOwners) -> Result<crate::ByteOwners,Stop> {
        self.byte_owned(interface,aliases).map_err(|(code,reason)| Stop::Fail(code,reason))
    }

    /// A use step: a script it calls runs from its call trigger with the use's inputs as its interface; a program it
    /// uses runs as evaluate runs one.
    fn call_step(&mut self, f: &mut Frame, id: &str, read: &crate::ReadInputs, w: &mut Walk) -> Result<(Outs,crate::ByteOwners), Stop> {
        let ins = &read.values;
        let image = self.image;
        let c = &image.capsules[id];
        let component = s(&c.op["component"]);
        if w.stack.iter().any(|x| x == component) {
            return Err(fail(REFUSED, format!("{component} would run inside itself")));
        }
        let target = image.capsules.get(component).filter(|_| image.scripts.contains_key(component) || image.programs.contains_key(component))
            .ok_or_else(|| fail(REFUSED, format!("{component} is not a program or script in the image")))?;
        let arguments = call_arguments(c, target, ins).map_err(|r| match r {
            Runtime::Error { code, reason } => Stop::Fail(code, reason),
            Runtime::Unknown(reason) => fail(UNKNOWN_INPUT, reason),
            Runtime::Known(_) => unreachable!("argument expansion returns errors or unknowns"),
        })?;
        let timed = image.scripts.contains_key(component) && w.now.is_some();
        if timed {
            let limit = self.timeout_limit(f, id, "logic.call_timeout_ms")?;
            w.deadlines.push((id.into(), w.now.unwrap() + limit));
        }
        let result = (|| {
            let mut results = vec![];
            let mut held = crate::ByteOwners::new();
            for (i, interface) in arguments.into_iter().enumerate() {
                let path = if c.op["each"] == true { format!("{}{id}#{i}/", f.path) } else { format!("{}{id}/", f.path) };
                let held_inputs = self.own_interface(&interface,read.arguments())?;
                let (outputs,bytes) = self.flow_call_one(f, component, path, (interface,held_inputs), w)?;
                results.push(outputs);
                if c.op["each"] != true { held = bytes; }
                w.expired()?;
            }
            Ok((checked_outputs(c, id, &call_outputs(c, target, results, None)),held))
        })();
        if timed { w.deadlines.pop(); }
        match result {
            Err(Stop::Expired(owner)) if owner == id => Err(fail("timeout", format!("{id}: script call exceeded its recorded deadline"))),
            other => other,
        }
    }

    /// Flow calls propagate a callee's structured failure; value/error ports remain the program evaluator's API.
    fn flow_call_one(&mut self, f: &mut Frame, component: &str, path: String, arguments: (Outs,crate::ByteOwners), w: &mut Walk) -> Result<(Outs,crate::ByteOwners), Stop> {
        let image = self.image;
        let (interface,interface_bytes) = arguments;
        if image.programs.contains_key(component) {
            let outer = std::mem::replace(&mut self.emit_budgets, f.budgets.clone());
            let run = self.enter(component, path, &interface, interface_bytes.clone(), w.inputs, &mut w.stack, &mut w.stats, &mut w.emits);
            self.emit_budgets = outer;
            return match run.failure {
                Some((code, reason)) => Err(Stop::Fail(code, reason)),
                None => Ok((run.outputs,run.output_bytes)),
            };
        }
        let Some(start) = image.triggers(component).into_iter().find(|t| image.capsules[*t].op["on"] == "call") else {
            return Err(fail(REFUSED, format!("{component} has no call trigger")));
        };
        let mut callee = Frame::new(image, component, path, interface, &f.budgets);
        callee.interface_bytes = interface_bytes;
        w.stack.push(component.into());
        self.writes.as_mut().expect("a script run keeps its writes").locals.push(BTreeMap::new());
        let stopped = self.frame(&mut callee, start, w);
        self.remember(&callee.path, &callee.values);
        // A returning call's locals that outlast a run are what its next call, in this run or a later one, starts from.
        let writes = self.writes.as_mut().expect("a script run keeps its writes");
        let locals = writes.locals.pop().unwrap_or_default();
        writes.kept.extend(locals.into_iter().filter(|(v, _)| crate::outlasts_run(image, v)));
        if let Some(budget) = &mut self.bytes {
            let scope = format!("@write:{}:",callee.path);
            budget.slots.retain(|key,_| !key.starts_with(&scope));
        }
        w.stack.pop();
        if matches!(stopped, Err(Stop::Fail(..) | Stop::Expired(_))) {
            return stopped.map(|_| (Outs::new(),crate::ByteOwners::new()));
        }
        Ok((callee.outputs,callee.output_bytes))
    }
}

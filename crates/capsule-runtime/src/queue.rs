// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0011 IMP-0025 TST-0022
//! Recorded arrivals for one capsule. Only the active request executes; waiting requests never enter recursively.
use crate::{admit, natural, recorded_time, s, Emit, Evaluation, Inputs, Refusal, Resolved, Runtime, ScriptRun, Session};
use serde_json::{json, Value as Json};
use std::collections::{BTreeMap, VecDeque};

pub(crate) const CHAIN_BUDGET: &str = "chain_budget";
pub(crate) const CHAIN_REASON: &str = "the causal chain exhausted its shared step or run-count budget";

/// Completion order and overflow order, each identifying its request. Request 0 is the initial run, host arrivals
/// are numbered from 1, and matching emitted events follow those host IDs in emission/trigger order.
pub type QueueBatch<T> = Result<(Vec<(usize, T)>, Vec<(usize, Runtime)>), Refusal>;

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Policy { DropOldest, DropNewest, Refuse }
struct Request {
    id: usize,
    chain: usize,
    trigger: String,
    inputs: Inputs,
}
/// A causal chain's budget as far as it has been spent: its run and step limits, from its independent root's settings,
/// and what its runs have used. A host that starts a run another run caused hands it the chain that run gave back
/// ([`Session::run_in_chain`], decision host_raised_chains).
#[derive(Clone, Debug, PartialEq)]
pub struct Chain {
    max_runs: u64,
    max_steps: u64,
    runs: u64,
    steps: u64,
    exhausted: bool,
    /// A run in the chain was decided by a secret, so every run after it is too.
    tainted: bool,
}
pub(crate) struct Queue {
    owner: String,
    script: bool,
    capacity: usize,
    policy: Policy,
    waiting: VecDeque<Request>,
    arrivals: Option<(usize, Vec<Request>)>,
    overflows: Vec<(usize, Runtime)>,
    next_id: usize,
    now: Option<i64>,
    chains: BTreeMap<usize, Chain>,
    active_chain: usize,
    /// The owner's on_retrigger is restart (BRN-0130): a trigger it admits cancels the active run before its next step.
    restart: bool,
    cancel_active: bool,
}
/// The most runs and steps a chain may allow: logic.chain_length's and logic.chain_steps' ceilings, the tops of their
/// ranges in the shipped setting catalogue (REQ-0010 step 4).
fn chain_ceiling(id: &str) -> u64 {
    crate::ceiling(id).expect("the shipped setting catalogue gives each chain limit a range")
}
impl Chain {
    fn fresh(max_runs: u64, max_steps: u64) -> Self {
        Self { max_runs, max_steps, runs: 0, steps: 0, exhausted: false, tainted: false }
    }
    /// One more run starts in the chain; one past its run limit exhausts it instead, so the run ends before its first step.
    fn start_run(&mut self) {
        if self.runs == self.max_runs { self.exhausted = true; } else { self.runs += 1; }
    }
    pub fn to_json(&self) -> Json {
        json!({"max_runs":self.max_runs,"max_steps":self.max_steps,"runs":self.runs,"steps":self.steps,
            "exhausted":self.exhausted,"tainted":self.tainted})
    }
    /// A chain a host hands back, as to_json wrote it: every field, whole numbers within the language's ceilings and
    /// counts within their limits. Anything else is refused, never guessed.
    pub fn from_json(v: &Json) -> Result<Self, Refusal> {
        let bad = |why: &str| Refusal::new("R_CHAIN", format!("the chain given is malformed: {why}"));
        let fields = v.as_object().ok_or_else(|| bad("it is not an object"))?;
        const KEYS: [&str; 6] = ["max_runs", "max_steps", "runs", "steps", "exhausted", "tainted"];
        if let Some(extra) = fields.keys().find(|k| !KEYS.contains(&k.as_str())) { return Err(bad(&format!("{extra} is not a chain field"))); }
        let count = |k: &str, max: u64| fields.get(k).and_then(Json::as_u64).filter(|n| *n <= max)
            .ok_or_else(|| bad(&format!("{k} must be a whole number from 0 to {max}")));
        let flag = |k: &str| fields.get(k).and_then(Json::as_bool).ok_or_else(|| bad(&format!("{k} must be true or false")));
        let (most_runs, most_steps) = (chain_ceiling("logic.chain_length"), chain_ceiling("logic.chain_steps"));
        let chain = Self { max_runs: count("max_runs", most_runs)?, max_steps: count("max_steps", most_steps)?,
            runs: count("runs", most_runs)?, steps: count("steps", most_steps)?, exhausted: flag("exhausted")?, tainted: flag("tainted")? };
        if chain.max_runs == 0 || chain.max_steps == 0 { return Err(bad("its limits must be at least 1")); }
        if chain.runs > chain.max_runs || chain.steps > chain.max_steps { return Err(bad("it has spent more than its limits")); }
        Ok(chain)
    }
}

impl Queue {
    /// A queue holding only a replayed run's causal chain as it stood when the run started: nothing waits or arrives,
    /// so the run spends the chain's budget as it did the first time.
    pub(crate) fn replaying(owner: &str, chain: Chain, now: Option<i64>) -> Self {
        Self { owner: owner.into(), script: true, capacity: 0, policy: Policy::Refuse, waiting: VecDeque::new(), arrivals: None,
            overflows: vec![], next_id: 1, now, chains: BTreeMap::from([(0, chain)]), active_chain: 0, restart: false, cancel_active: false }
    }
    fn offer(&mut self, request: Request) {
        if self.waiting.len() < self.capacity {
            self.waiting.push_back(request);
            self.cancel_active |= self.restart;
            return;
        }
        let evicted = match self.policy {
            Policy::DropOldest if self.capacity != 0 => self.waiting.pop_front(),
            Policy::DropNewest if self.capacity != 0 => self.waiting.pop_back(),
            _ => None,
        };
        let dropped = match evicted {
            Some(dropped) => { self.waiting.push_back(request); self.cancel_active |= self.restart; dropped }
            None => request,
        };
        let action = match self.policy { Policy::Refuse => "refused", _ => "dropped" };
        // Runtime reasons are clipped to data.text_bytes's ceiling. Put the trigger first so even a long ID is retained
        // in full; the separate request ID remains available if the rest of the reason is clipped.
        self.overflows.push((dropped.id, Runtime::error("queue_full",
            format!("trigger {} was {action} (request {})", dropped.trigger, dropped.id))));
    }
}

impl Session<'_> {
    /// Runs a script from a trigger the host raised, as `run` does, within a causal chain (decision host_raised_chains):
    /// the chain a run it caused gave back, which this run continues - one more run, sharing the step budget, and a
    /// chain already at its run limit ends the run with chain_budget before its first step - or, given none, a fresh
    /// chain from the script's settings. Gives back the chain as spent, or none when the run changed nothing (no shared
    /// or kept write committed, no effect, no emit, no failure), since such a run can't have caused anything. A failure
    /// counts as a change because the host shows it (a capsule's status signal turns error, decision capsule_signals),
    /// and so does a success when failed_before says the host shows this script's last failure, since the success
    /// clears it; so a capsule reacting to its own status still stops at its chain budget.
    pub fn run_in_chain(&mut self, script: &str, trigger: &str, inputs: &Inputs, chain: Option<Chain>, failed_before: bool)
        -> Result<(ScriptRun, Option<Chain>), Refusal> {
        if self.queue.is_some() {
            return Err(Refusal::new("R_QUEUE", "a scheduled run cannot enter another scheduler"));
        }
        if !self.image.scripts.contains_key(script) {
            return Err(self.image.absent(script, "R_SCRIPT", "script"));
        }
        let mut chain = match chain {
            Some(chain) => chain,
            None => { let (runs, steps) = self.chain_settings(script, inputs)?; Chain::fresh(runs, steps) }
        };
        chain.start_run();
        self.queue = Some(Queue::replaying(script, chain, inputs.at));
        let run = self.run(script, trigger, inputs);
        let spent = self.queue.take().map(|queue| queue.chains[&0].clone());
        let run = run?;
        let changed = run.committed || !run.effects.is_empty() || !run.emits.is_empty() || run.failure.is_some() || failed_before;
        Ok((run, spent.filter(|_| changed)))
    }

    /// Executes request 0 and admits all recorded host arrivals just after its `after_step`th executed step
    /// (callee steps count too). While busy, queue settings are resolved from the active request's input snapshot;
    /// each surviving request runs with its own inputs and becomes the next settings snapshot. Matching event
    /// triggers in this script are also queued when it emits. Other scripts' events remain in the emit result.
    /// Causal requests inherit events and effect completions at or after their effective start time;
    /// the originating run's recording remains intact.
    /// `run` remains the single-run primitive; this method is the scheduling entry point.
    pub fn run_with_arrivals(&mut self, script: &str, trigger: &str, inputs: &Inputs,
        after_step: usize, arrivals: &[(&str, Inputs)]) -> QueueBatch<ScriptRun> {
        let arrivals = arrivals.iter().enumerate().map(|(i, (trigger, inputs))|
            Request { id: i + 1, chain: i + 1, trigger: (*trigger).into(), inputs: inputs.clone() }).collect();
        self.queued(script, true, trigger, inputs, after_step, arrivals,
            |session, trigger, inputs| session.run(script, trigger, inputs))
    }

    /// Program counterpart of `run_with_arrivals`: the arrival checkpoint counts evaluated nodes, including
    /// called programs. A program's request/overflow trigger name is its program ID.
    pub fn evaluate_with_arrivals(&mut self, program: &str, inputs: &Inputs,
        after_node: usize, arrivals: &[Inputs]) -> QueueBatch<Evaluation> {
        let arrivals = arrivals.iter().enumerate().map(|(i, inputs)|
            Request { id: i + 1, chain: i + 1, trigger: program.into(), inputs: inputs.clone() }).collect();
        self.queued(program, false, program, inputs, after_node, arrivals,
            |session, _, inputs| session.evaluate(program, inputs))
    }

    /// The owner's queue: its logic.queue_length and logic.queue_policy, as a script's on_retrigger takes them (BRN-0130):
    /// drop keeps no queue, so a trigger during a run is dropped; restart keeps the newest trigger only, and cancels the
    /// run under way for it. queue and parallel keep the settings: a recorded batch runs nothing at once, so a parallel
    /// script's arrivals run one after another, as queue's do (live runs overlap, src/live.rs).
    pub(crate) fn queue_settings(&self, owner: &str, inputs: &Inputs) -> Result<(usize, Policy), Refusal> {
        let (capacity, policy) = self.settled_queue(owner, inputs)?;
        Ok(match self.image.capsules.get(owner).and_then(|c| c.op["on_retrigger"].as_str()) {
            Some("drop") => (0, Policy::DropNewest),
            Some("restart") => (1, Policy::DropOldest),
            _ => (capacity, policy),
        })
    }
    fn settled_queue(&self, owner: &str, inputs: &Inputs) -> Result<(usize, Policy), Refusal> {
        let setting = |id: &str| -> Result<serde_json::Value, Refusal> {
            Ok(match self.image.setting(owner, id, inputs)? {
                Resolved::Value { value, .. } => value,
                Resolved::Off => self.image.settings[id]["default"].clone(),
            })
        };
        // The world's queue length from platform.settings, combined with the owner's own (REQ-0010 step 4), within the
        // catalogue's range.
        let most = crate::ceiling("logic.queue_length").expect("the shipped setting catalogue gives logic.queue_length a range");
        let capacity = natural(&self.image.budget(owner, "logic.queue_length", inputs)?)
            .filter(|n| *n <= most).ok_or_else(|| Refusal::new("R_SETTING", format!("logic.queue_length must be a whole number from 0 to {most}")))?;
        let policy = match setting("logic.queue_policy")?.as_str() {
            Some("drop_oldest") => Policy::DropOldest,
            Some("drop_newest") => Policy::DropNewest,
            Some("refuse") => Policy::Refuse,
            _ => return Err(Refusal::new("R_SETTING", "unknown logic.queue_policy")),
        };
        Ok((capacity as usize, policy))
    }

    /// A chain takes its limits from its independent root's snapshot. Causal requests inherit both the snapshot
    /// and these counters; reading a setting again must not reset or relax the shared budget.
    fn chain_settings(&self, owner: &str, inputs: &Inputs) -> Result<(u64, u64), Refusal> {
        // A measurement build's unbudgeted run (src/measure.rs): its chain's steps aren't bounded either.
        if !inputs.budgeted() {
            return Ok((chain_ceiling("logic.chain_length"), u64::MAX));
        }
        let limit = |id: &str| -> Result<u64, Refusal> {
            let max = chain_ceiling(id);
            natural(&self.image.budget(owner, id, inputs)?).filter(|n| (1..=max).contains(n))
                .ok_or_else(|| Refusal::new("R_SETTING", format!("{id} must be a whole number from 1 to {max}")))
        };
        Ok((limit("logic.chain_length")?, limit("logic.chain_steps")?))
    }

    // Validate even requests a full queue will drop, before any execution mutates the Session. Existing run-time
    // value admission is used here too; malformed recorded time or trigger payloads cannot hide behind eviction.
    pub(crate) fn queue_validate(&self, owner: &str, script: bool, trigger: &str, inputs: &Inputs) -> Result<(), Refusal> {
        recorded_time(inputs)?;
        self.queue_settings(owner, inputs)?;
        self.chain_settings(owner, inputs)?;
        if !script { return Ok(()); }
        if !self.image.triggers(owner).contains(&trigger) {
            return Err(Refusal::new("R_TRIGGER", format!("script {owner} declares no trigger {trigger}")));
        }
        for port in self.image.ports(trigger).iter().filter(|p| !p.input) {
            let input = inputs.port(trigger, &port.name)
                .ok_or_else(|| Refusal::new("R_TRIGGER", format!("{trigger}'s payload has no {}", port.name)))?;
            if let Runtime::Error { code, reason } = admit(&port.value_type, input) {
                return Err(Refusal { value_code: Some(code.clone()),
                    ..Refusal::new("R_TRIGGER", format!("{trigger}'s payload {}: {code}: {reason}", port.name)) });
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn queued<T>(&mut self, owner: &str, script: bool, trigger: &str, inputs: &Inputs, after: usize,
        arrivals: Vec<Request>, execute: impl Fn(&mut Self, &str, &Inputs) -> Result<T, Refusal>) -> QueueBatch<T> {
        if self.queue.is_some() {
            return Err(Refusal::new("R_QUEUE", "a scheduled run cannot enter another scheduler"));
        }
        if !(if script { self.image.scripts.contains_key(owner) } else { self.image.programs.contains_key(owner) }) {
            return Err(self.image.absent(owner, if script { "R_SCRIPT" } else { "R_PROGRAM" }, "scheduled capsule"));
        }
        if after == 0 && !arrivals.is_empty() {
            return Err(Refusal::new("R_QUEUE", "arrivals must follow an executed step or node"));
        }
        self.queue_validate(owner, script, trigger, inputs)?;
        for request in &arrivals { self.queue_validate(owner, script, &request.trigger, &request.inputs)?; }
        let (capacity, policy) = self.queue_settings(owner, inputs)?;
        let next_id = arrivals.len() + 1;
        self.queue = Some(Queue { owner: owner.into(), script, capacity, policy, waiting: VecDeque::new(),
            arrivals: (!arrivals.is_empty()).then_some((after, arrivals)), overflows: vec![], next_id, now: inputs.at,
            chains: BTreeMap::new(), active_chain: 0, restart: script && self.image.capsules[owner].op["on_retrigger"] == "restart", cancel_active: false });
        let result = (|| {
            let mut completed = vec![];
            let mut active = Request { id: 0, chain: 0, trigger: trigger.into(), inputs: inputs.clone() };
            loop {
                let (capacity, policy) = self.queue_settings(owner, &active.inputs)?;
                let (max_runs, max_steps) = self.chain_settings(owner, &active.inputs)?;
                let queue = self.queue.as_mut().unwrap();
                queue.capacity = capacity;
                queue.policy = policy;
                queue.now = active.inputs.at;
                queue.active_chain = active.chain;
                queue.cancel_active = false;
                queue.chains.entry(active.chain).or_insert(Chain::fresh(max_runs, max_steps)).start_run();
                completed.push((active.id, execute(self, &active.trigger, &active.inputs)?));
                let queue = self.queue.as_mut().unwrap();
                if queue.chains[&active.chain].exhausted {
                    queue.waiting.retain(|request| request.chain != active.chain);
                }
                if queue.arrivals.is_some() {
                    return Err(Refusal::new("R_QUEUE", "the active run ended before the recorded arrival checkpoint"));
                }
                match queue.waiting.pop_front() {
                    Some(next) => active = next,
                    None => return Ok(completed),
                }
            }
        })();
        let queue = self.queue.take().unwrap();
        result.map(|completed| (completed, queue.overflows))
    }

    /// Admit one executed script step or program node, including those in synchronous callees. Waiting requests
    /// and value rules evaluated between flow steps do not consume steps. Exactly meeting a limit is allowed.
    pub(crate) fn chain_step(&mut self) -> bool {
        let Some(queue) = self.queue.as_mut() else { return true; };
        let chain = queue.chains.get_mut(&queue.active_chain).expect("the active request has a chain");
        if chain.exhausted || chain.steps == chain.max_steps {
            chain.exhausted = true;
            return false;
        }
        chain.steps += 1;
        true
    }
    /// The active script run's causal chain as far as it has been spent, when the run is queued.
    pub(crate) fn chain_so_far(&self) -> Option<Chain> {
        self.queue.as_ref().filter(|q| q.script).map(|q| q.chains[&q.active_chain].clone())
    }
    /// A restart the queue admitted during the active run, taken once: the run is cancelled before its next step.
    pub(crate) fn restart_due(&mut self) -> bool {
        self.queue.as_mut().is_some_and(|q| std::mem::take(&mut q.cancel_active))
    }
    pub(crate) fn chain_exhausted(&self) -> bool {
        self.queue.as_ref().is_some_and(|q| q.chains[&q.active_chain].exhausted)
    }
    /// Whether a run that a secret decided started the active run, directly or through others.
    pub(crate) fn chain_tainted(&self) -> bool {
        self.queue.as_ref().is_some_and(|q| q.chains.get(&q.active_chain).is_some_and(|c| c.tainted))
    }
    pub(crate) fn taint_chain(&mut self) {
        if let Some(chain) = self.queue.as_mut().and_then(|q| q.chains.get_mut(&q.active_chain)) {
            chain.tainted = true;
        }
    }

    pub(crate) fn queue_time(&mut self, script: bool, inputs: &Inputs, index: usize) {
        if let Some(queue) = self.queue.as_mut().filter(|q| q.script == script) {
            queue.now = inputs.clock.get(index).or(inputs.clock.last()).copied().or(inputs.at);
        }
    }
    /// A script's emits and committed writes start their runs at its effective clock, which waits and effect
    /// completions advance past the step readings; a causal run cannot start before the event that allowed it.
    pub(crate) fn queue_clock(&mut self, now: Option<i64>) {
        if let Some(queue) = self.queue.as_mut().filter(|q| q.script) {
            queue.now = now;
        }
    }
    pub(crate) fn queue_checkpoint(&mut self, script: bool, count: usize) {
        if let Some(queue) = self.queue.as_mut().filter(|q| q.script == script) {
            if queue.arrivals.as_ref().is_some_and(|(after, _)| count >= *after) {
                for request in queue.arrivals.take().unwrap().1 { queue.offer(request); }
            }
        }
    }
    pub(crate) fn queue_emits(&mut self, inputs: &Inputs, emits: &Option<Emit>) {
        if let Some(emit) = emits { self.queue_event(inputs, &emit.event, &emit.payload, None); }
    }

    /// Shared writes become engine events only after the whole script run succeeds and commits. Keys arrive in
    /// BTreeMap order, keeping simultaneous notifications deterministic. Local writes do not escape their frame.
    pub(crate) fn queue_writes(&mut self, inputs: &Inputs, writes: &[String]) {
        for capsule in writes {
            let payload = BTreeMap::from([
                ("capsule".into(), Runtime::Known(crate::Value::Ref(capsule.clone()))),
                ("field".into(), Runtime::Known(crate::Value::Text("value".into()))),
            ]);
            self.queue_event(inputs, "state.changed", &payload, Some(capsule));
        }
    }

    /// State fields a successful run wrote with state_set, by state_key, become state.changed events for change triggers
    /// on that field (`source: state`), as shared writes do for variables.
    pub(crate) fn queue_state_writes(&mut self, inputs: &Inputs, written: &[String]) {
        for key in written {
            let Ok((capsule, field)) = serde_json::from_str::<(String, String)>(key) else { continue };
            let payload = BTreeMap::from([
                ("capsule".into(), Runtime::Known(crate::Value::Ref(capsule.clone()))),
                ("field".into(), Runtime::Known(crate::Value::Text(field.clone()))),
            ]);
            self.queue_triggers(inputs, &payload, |op| op["on"] == "change" && op["source"] == "state"
                && op["ref"].as_str() == Some(capsule.as_str()) && op["field"].as_str() == Some(field.as_str()));
        }
    }

    fn queue_event(&mut self, inputs: &Inputs, event: &str, payload: &BTreeMap<String, Runtime>, variable: Option<&str>) {
        self.queue_triggers(inputs, payload, |op| (op["on"] == "event" && s(&op["ref"]) == event && crate::hears(op, payload))
            || (op["on"] == "change" && op["source"] == "variable" && variable == op["ref"].as_str()));
    }

    /// Offers a run to each of the queue owner's triggers `listens` accepts, with the payload as its outputs.
    fn queue_triggers(&mut self, inputs: &Inputs, payload: &BTreeMap<String, Runtime>, listens: impl Fn(&serde_json::Value) -> bool) {
        let Some(queue) = self.queue.as_mut().filter(|q| q.script) else { return; };
        if !queue.chains[&queue.active_chain].exhausted {
            for trigger in self.image.triggers(&queue.owner) {
                if !listens(&self.image.capsules[trigger].op) { continue; }
                let mut next = inputs.clone();
                next.at = queue.now;
                next.clock.clear();
                // The originating run keeps its full recording. A causal request inherits only records
                // at or after its effective start, as required by the timed-input admission boundary.
                if let Some(start) = next.at {
                    next.events.retain(|(_,at,_)| *at >= start);
                    next.completions.retain(|(_,at,_)| *at >= start);
                }
                for (port, value) in payload {
                    next = next.value(trigger, port, value.clone());
                }
                let request = Request { id: queue.next_id, chain: queue.active_chain, trigger: trigger.into(), inputs: next };
                queue.next_id += 1;
                queue.offer(request);
            }
        }
    }
}

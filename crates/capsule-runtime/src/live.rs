// trace: BRN-0130 REQ-0037 ARC-0013
//! Live runs (BRN-0130; research T3, T4, T5, P3, D1, D2, D4). A host runs a script as things happen, not from a
//! finished recording. A run takes its steps at once until a wait, debounce or throttle that what is recorded so far
//! can't decide; there it waits. The session is put back as it was before the run, and it keeps the run: its trigger,
//! inputs and start time, the shared, kept and state values it read at its start, and the effects it has handed over.
//! The host records the events a waiting run listens for and the time it has reached, and the run is taken again from
//! its start over that longer recording, as Temporal replays a workflow from its history: the runtime reads no clock,
//! so it reaches the same wait the same way, and goes on past it once the recording decides it. No thread runs and no
//! logic starts at run time; the host's clock wakes a run at the time the runtime gives it.
//!
//! REQ-0013: a run also waits at an effect whose action gives an answer (an outside call) until the host records that
//! step's completion (live_complete): the answer, or the failure it met, which the step's catch exit can take. Past the
//! effect's deadline the step fails with timeout, as a recorded run's does.
//!
//! A trigger that arrives while its script has a run under way follows the script's on_retrigger: queue (the default)
//! keeps it, within logic.queue_length and logic.queue_policy, until the run ends; drop drops it; restart cancels the
//! run and starts again; parallel starts it beside the others, up to max_parallel at once, then queues.
//!
//! Cancelling a run (its owner, the host, or restart) takes it to where it waits and ends it there with the code
//! cancelled, which no catch exit takes: its finally path runs, its completed effects are undone in reverse order, and
//! it commits nothing. A queued run is cancelled before it starts.
//!
//! The program meter: a program's evaluation is refused with step_budget past logic.step_budget nodes, its components
//! and list items included, and with time_budget past logic.time_budget_ms on its recorded clock. The time budget is a
//! run's working time (the owner's ruling of 23 Nov 2026, REQ-0010); a program never waits, so all of its recorded time
//! is working time. A script's waits are taken out where it checks the budget (src/script.rs, take).
use crate::queue::{Chain, Policy};
use crate::script::{fail, Stop};
use crate::{natural, Effect, Emit, Image, Inputs, Refusal, Resolved, Runtime, ScriptRun, Session};
use serde_json::Value as Json;
use std::collections::{BTreeMap, BTreeSet};

/// A run that stopped at a wait the recording can't decide yet; it never leaves this module as a run's code.
pub(crate) const SUSPENDED: &str = "suspended";
const CANCELLED: &str = "cancelled";
const UNKNOWN_INPUT: &str = "unknown_input";

#[derive(Clone, Copy, Default, PartialEq)]
enum Mode {
    /// A recorded run: a wait the recording can't decide ends the run with unknown_input.
    #[default]
    Off,
    /// A live run: it waits there.
    Live,
    /// A live run being cancelled: it ends there with cancelled.
    Cancel,
}

/// The shared, kept and state values a live run read when it started (decision D4): every later attempt reads these.
#[derive(Clone)]
struct Snapshot {
    shared: BTreeMap<String, Runtime>,
    kept: BTreeMap<String, Runtime>,
    state_held: BTreeMap<String, Runtime>,
}

struct Pending {
    id: u64,
    script: String,
    trigger: String,
    tag: String,
    inputs: Inputs,
    /// The host time the recording reaches.
    until: i64,
    chain: Option<Chain>,
    failed_before: bool,
    /// Taken at its first attempt; none while it is queued.
    snapshot: Option<Snapshot>,
    /// Effects and emits handed to the host before it waited, which a later attempt asks for again.
    handed: usize,
    emitted: usize,
    /// The step it waits at and when the host should take it again; none while it is queued.
    waiting: Option<(String, i64)>,
}

/// The session's live runs and how the run under way waits or is cancelled.
#[derive(Default)]
pub(crate) struct Live {
    mode: Mode,
    suspended: Option<(String, i64)>,
    unwinding: bool,
    reason: String,
    committed: Option<(Vec<String>, Vec<String>, Vec<String>)>,
    runs: BTreeMap<u64, Pending>,
    next: u64,
    /// How many effects the run under way handed to the host in earlier attempts; each was counted against its action's
    /// rate_limit then, so asking for it again isn't counted again.
    handed: usize,
}
impl Live {
    /// The run under way's effect at `index` was handed to the host in an earlier attempt.
    pub(crate) fn handed_before(&self, index: usize) -> bool {
        self.mode != Mode::Off && index < self.handed
    }
    pub(crate) fn begin_run(&mut self) {
        self.suspended = None;
        self.unwinding = false;
        self.committed = None;
    }
    /// Whether the run under way is a live run (or one being cancelled), which waits where a recording can't decide.
    pub(crate) fn waits(&self) -> bool {
        self.mode != Mode::Off
    }
    /// The run under way stopped at a wait it waits at.
    pub(crate) fn suspended(&self) -> bool {
        self.suspended.is_some()
    }
    /// A failure no catch exit takes: a run that waits, or one being cancelled.
    pub(crate) fn uncaught(&self, code: &str) -> bool {
        self.suspended.is_some() || (self.unwinding && code == CANCELLED)
    }
    /// What a live run committed as it ended, so values it read from its snapshot reach the session's.
    pub(crate) fn committed<'k>(&mut self, shared: &[String], kept: impl Iterator<Item = &'k String>, state: &[String]) {
        if self.mode != Mode::Off {
            self.committed = Some((shared.to_vec(), kept.cloned().collect(), state.to_vec()));
        }
    }
}

/// What the host learns of a live run.
#[derive(Clone, Debug, PartialEq)]
pub enum LiveState {
    /// It ended, with or without a failure.
    Finished,
    /// It waits at a step until the host has more.
    Waiting,
    /// It waits for its script's run under way to end.
    Queued,
    /// Its trigger was dropped, by on_retrigger drop or a full queue.
    Dropped,
    /// It was cancelled: ended with cancelled after its finally path and undos, or removed from the queue.
    Cancelled,
    /// The runtime refused to start it.
    Refused,
}

/// One live run's news from one call.
#[derive(Clone, Debug, PartialEq)]
pub struct LiveReport {
    pub id: u64,
    pub script: String,
    pub trigger: String,
    /// The host's own label for the run, given when it started (the app gives the capsule it runs for).
    pub tag: String,
    pub state: LiveState,
    /// For a waiting run: the step it waits at and the host time to take it again, should nothing come first.
    pub waiting: Option<(String, i64)>,
    /// A finished or cancelled run: what it did, its effects and emits only those not handed over before.
    pub run: Option<ScriptRun>,
    /// A waiting run's effects and emits since it was last handed over.
    pub effects: Vec<Effect>,
    pub emits: Vec<Emit>,
    /// A finished run's chain, as run_in_chain gives it back.
    pub chain: Option<Chain>,
    /// Why a dropped or refused trigger didn't run.
    pub reason: Option<Runtime>,
    /// A finished or cancelled run: when it started (a queued run starts after its trigger came), the events and effect
    /// completions it recorded and the time its recording reached, so the host can make the same run again with
    /// Session::run.
    pub recorded: Option<(i64, Vec<(String, i64, Json)>, Vec<(String, i64, Json)>, i64)>,
}

/// A live run as the host lists it.
#[derive(Clone, Debug, PartialEq)]
pub struct LiveRun {
    pub id: u64,
    pub script: String,
    pub trigger: String,
    pub tag: String,
    /// The step it waits at and when to take it again; none while it is queued.
    pub waiting: Option<(String, i64)>,
}

fn whole(session: &Session, owner: &str, id: &str, inputs: &Inputs) -> Result<i64, Refusal> {
    let image = session.image;
    let value = match image.setting(owner, id, inputs)? {
        Resolved::Value { value, .. } => value,
        Resolved::Off => image.settings[id]["default"].clone(),
    };
    crate::value::integer(&value).ok_or_else(|| Refusal::new("R_SETTING", format!("{owner} {id} is not a whole number")))
}

/// The program meter: the step budget, in nodes worked out, and for a program the host evaluates, its time budget on
/// the recorded clock (one reading per node, as a script has one per step).
pub(crate) struct Meter {
    owner: String,
    steps: i64,
    time: Option<(i64, i64)>,
}
impl Meter {
    pub(crate) fn new(session: &Session, owner: &str, inputs: &Inputs, timed: bool) -> Result<Self, Refusal> {
        if !inputs.budgeted() {
            return Ok(Self { owner: owner.into(), steps: i64::MAX, time: None });
        }
        let steps = whole(session, owner, "logic.step_budget", inputs)?;
        let time = match inputs.at.filter(|_| timed) {
            Some(at) => Some((at, whole(session, owner, "logic.time_budget_ms", inputs)?)),
            None => None,
        };
        Ok(Self { owner: owner.into(), steps, time })
    }
    /// Why the next node may not be worked out, when it may not.
    pub(crate) fn over(&self, nodes: usize, inputs: &Inputs) -> Option<(&'static str, String)> {
        if nodes as i64 >= self.steps {
            return Some(("step_budget", format!("{} worked out more than its step budget of {} nodes", self.owner, self.steps)));
        }
        let (start, budget) = self.time?;
        let now = inputs.clock.get(nodes).or(inputs.clock.last()).copied().unwrap_or(start);
        (now - start > budget).then(|| ("time_budget",
            format!("{} was at {} ms on its recorded clock, past its time budget of {budget} ms", self.owner, now - start)))
    }
}

/// The op state, earlier values and throttle windows under a run's path, and the session's taint, as they were before
/// an attempt: a run that waits leaves the session as it found it.
struct Own {
    state: BTreeMap<String, crate::ops::State>,
    previous: BTreeMap<String, Runtime>,
    throttle: BTreeMap<String, i64>,
    tainted: BTreeSet<String>,
    tainted_under: BTreeSet<String>,
}
fn under<V: Clone>(map: &BTreeMap<String, V>, root: &str) -> BTreeMap<String, V> {
    map.range(root.to_string()..).take_while(|(k, _)| k.starts_with(root)).map(|(k, v)| (k.clone(), v.clone())).collect()
}
fn put_back<V>(map: &mut BTreeMap<String, V>, root: &str, was: BTreeMap<String, V>) {
    map.retain(|k, _| !k.starts_with(root));
    map.extend(was);
}

/// Whether the script, or one it calls, has a wait, debounce or throttle on the event.
fn listens(image: &Image, script: &str, event: &str, seen: &mut BTreeSet<String>) -> bool {
    if !seen.insert(script.into()) || !image.scripts.contains_key(script) {
        return false;
    }
    image.body(script).members.iter().any(|m| {
        let op = &image.capsules[m].op;
        (matches!(crate::s(&op["name"]), "wait" | "debounce" | "throttle") && op["event"] == event)
            || (op["name"] == "use" && listens(image, crate::s(&op["component"]), event, seen))
    })
}

fn report(p: &Pending, state: LiveState) -> LiveReport {
    LiveReport { id: p.id, script: p.script.clone(), trigger: p.trigger.clone(), tag: p.tag.clone(), state, waiting: None, run: None,
        effects: vec![], emits: vec![], chain: None, reason: None, recorded: None }
}

impl Session<'_> {
    /// Where a live run's wait stops when the recording can't decide it: a recorded run ends with unknown_input, a live
    /// run waits until `wake` or an event, and a run being cancelled ends there with cancelled.
    pub(crate) fn undecided(&mut self, id: &str, wake: i64, reason: String) -> Stop {
        match self.live.mode {
            Mode::Off => {
                self.test_refuse(id, &reason);
                fail(UNKNOWN_INPUT, reason)
            }
            Mode::Live if !self.live.unwinding => {
                self.live.suspended = Some((id.into(), wake));
                fail(SUSPENDED, reason)
            }
            _ => {
                self.live.unwinding = true;
                fail(CANCELLED, format!("{id}: {}", self.live.reason))
            }
        }
    }

    /// A restart the queue admitted during this run cancels it before its next step, once.
    pub(crate) fn cancel_point(&mut self) -> Option<Stop> {
        (self.restart_due() && !self.live.unwinding).then(|| {
            self.live.unwinding = true;
            fail(CANCELLED, "a new trigger restarted the script (on_retrigger restart)")
        })
    }

    /// Runs a script from a trigger as it happens (see the module): the run, and any its trigger cancelled, dropped or
    /// started, each reported. `at` is required: it is when the trigger came. `tag` is the host's label for the run.
    pub fn live_run(&mut self, script: &str, trigger: &str, inputs: &Inputs, tag: &str, chain: Option<Chain>, failed_before: bool)
        -> Result<Vec<LiveReport>, Refusal> {
        if self.queue.is_some() {
            return Err(Refusal::new("R_QUEUE", "a scheduled run cannot start a live run"));
        }
        if !self.image.scripts.contains_key(script) {
            return Err(self.image.absent(script, "R_SCRIPT", "script"));
        }
        let at = inputs.at.ok_or_else(|| Refusal::new("R_TIME", "a live run needs the time its trigger came (at)"))?;
        self.queue_validate(script, true, trigger, inputs)?;
        self.check_recordings(inputs)?;
        self.live.next += 1;
        let pending = Pending { id: self.live.next, script: script.into(), trigger: trigger.into(), tag: tag.into(), inputs: inputs.clone(),
            until: inputs.until.unwrap_or(at).max(at), chain, failed_before, snapshot: None, handed: 0, emitted: 0, waiting: None };
        let op = &self.image.capsules[script].op;
        let policy = op["on_retrigger"].as_str().unwrap_or("queue");
        let most = natural(&op["max_parallel"]).unwrap_or(1) as usize;
        let running: Vec<u64> = self.live.runs.values().filter(|p| p.script == script && p.waiting.is_some()).map(|p| p.id).collect();
        let queued = self.live.runs.values().filter(|p| p.script == script && p.waiting.is_none()).count();
        let mut reports = vec![];
        if (running.is_empty() && queued == 0) || (policy == "parallel" && queued == 0 && running.len() < most) {
            self.attempt(pending, false, &mut reports);
        } else {
            match policy {
                "drop" => {
                    let mut dropped = report(&pending, LiveState::Dropped);
                    dropped.reason = Some(Runtime::error("queue_full",
                        format!("trigger {trigger} was dropped: {script} drops a trigger while a run is under way (on_retrigger drop)")));
                    reports.push(dropped);
                }
                "restart" => {
                    for id in running {
                        self.cancel_one(id, "a new trigger restarted the script (on_retrigger restart)", &mut reports)?;
                    }
                    self.attempt(pending, false, &mut reports);
                }
                _ => self.enqueue(pending, queued, &mut reports)?,
            }
        }
        self.start_queued(script, at, &mut reports);
        Ok(reports)
    }

    /// An event the host raised, at its time: each waiting run that listens for it records it and is taken again.
    pub fn live_event(&mut self, event: &str, at: i64, payload: &Json) -> Result<Vec<LiveReport>, Refusal> {
        self.check_recordings(&Inputs::new().at(at).recorded_event(event, at, payload.clone()))?;
        let image = self.image;
        let hearing: Vec<u64> = self.live.runs.values()
            .filter(|p| p.waiting.is_some() && listens(image, &p.script, event, &mut BTreeSet::new())).map(|p| p.id).collect();
        let mut reports = vec![];
        let mut scripts = BTreeSet::new();
        // A waiting run's recorded events are a list, held to the world's data.list_items (REQ-0010 step 4): one past
        // it ends the run, cancelled with the setting named, rather than passing it by unrecorded.
        let most = image.world_limit("data.list_items").map_or(usize::MAX, |n| n as usize);
        for id in hearing {
            let mut p = self.live.runs.remove(&id).expect("listed above");
            p.until = p.until.max(at);
            scripts.insert(p.script.clone());
            if p.inputs.events.len() >= most {
                self.live.reason = format!("it heard more than data.list_items ({most}) events while it waited, the most a waiting run records");
                self.attempt(p, true, &mut reports);
                continue;
            }
            p.inputs.events.push((event.into(), p.until, payload.clone()));
            self.attempt(p, false, &mut reports);
        }
        for script in scripts { self.start_queued(&script, at, &mut reports); }
        Ok(reports)
    }

    /// The host carried out the effect a waiting run waits at (REQ-0013, an outside call), at its time `at`: `outputs`
    /// is the action's answer, an object of its output ports, or the failure the host met, {error_code, error_reason}
    /// with a core catalogue error (not_approved when the person refused it). The run records it as that step's
    /// completion and is taken again: the step gives the answer, or fails with the error, which its catch exit can take.
    /// A run that isn't waiting at that step is refused, as is a failure naming no catalogue error.
    pub fn live_complete(&mut self, id: u64, step: &str, at: i64, outputs: &Json) -> Result<Vec<LiveReport>, Refusal> {
        crate::recorded_time(&Inputs::new().at(at))?;
        let p = self.live.runs.get(&id).ok_or_else(|| Refusal::new("R_LIVE", format!("no live run {id} is waiting or queued")))?;
        if p.waiting.as_ref().is_none_or(|(at_step, _)| at_step != step) {
            return Err(Refusal::new("R_LIVE", format!("live run {id} isn't waiting at {step}")));
        }
        let object = outputs.as_object().ok_or_else(|| Refusal::new("R_RECORDING", "a completion is an object of output ports"))?;
        match object.get("error_code") {
            Some(code) => {
                let known = code.as_str().is_some_and(crate::core_error);
                let reason = object.get("error_reason").is_none_or(Json::is_string);
                if !known || !reason || object.keys().any(|k| k != "error_code" && k != "error_reason") {
                    return Err(Refusal::new("R_RECORDING", "a failed completion is {error_code, error_reason}: a core catalogue error and its reason as text"));
                }
            }
            None if object.contains_key("error_reason") => return Err(Refusal::new("R_RECORDING", "error_reason comes only with error_code")),
            None => {}
        }
        let mut p = self.live.runs.remove(&id).expect("found above");
        p.until = p.until.max(at);
        p.inputs.completions.push((step.into(), p.until, outputs.clone()));
        let script = p.script.clone();
        let mut reports = vec![];
        self.attempt(p, false, &mut reports);
        self.start_queued(&script, at, &mut reports);
        Ok(reports)
    }

    /// The host's clock reached `at`: each waiting run due by then is taken again over the recording up to it.
    pub fn live_time(&mut self, at: i64) -> Result<Vec<LiveReport>, Refusal> {
        crate::recorded_time(&Inputs::new().at(at))?;
        let due: Vec<u64> = self.live.runs.values().filter(|p| p.waiting.as_ref().is_some_and(|(_, wake)| *wake <= at)).map(|p| p.id).collect();
        let mut reports = vec![];
        let mut scripts = BTreeSet::new();
        for id in due {
            let mut p = self.live.runs.remove(&id).expect("listed above");
            p.until = p.until.max(at);
            scripts.insert(p.script.clone());
            self.attempt(p, false, &mut reports);
        }
        for script in scripts { self.start_queued(&script, at, &mut reports); }
        Ok(reports)
    }

    /// Cancels a live run by its owner or the host (P3), at the host's time `at`: see the module. A run that has already
    /// ended is refused. A waiting run ends where it waits, at the time its recording had reached.
    pub fn live_cancel(&mut self, id: u64, at: i64) -> Result<Vec<LiveReport>, Refusal> {
        crate::recorded_time(&Inputs::new().at(at))?;
        let script = self.live.runs.get(&id).map(|p| p.script.clone())
            .ok_or_else(|| Refusal::new("R_LIVE", format!("no live run {id} is waiting or queued")))?;
        let mut reports = vec![];
        self.cancel_one(id, "the run was cancelled by its owner", &mut reports)?;
        self.start_queued(&script, at, &mut reports);
        Ok(reports)
    }

    /// The live runs waiting or queued, oldest first.
    pub fn live_runs(&self) -> Vec<LiveRun> {
        self.live.runs.values().map(|p| LiveRun { id: p.id, script: p.script.clone(), trigger: p.trigger.clone(), tag: p.tag.clone(),
            waiting: p.waiting.clone() }).collect()
    }

    fn cancel_one(&mut self, id: u64, why: &str, reports: &mut Vec<LiveReport>) -> Result<(), Refusal> {
        let p = self.live.runs.remove(&id).ok_or_else(|| Refusal::new("R_LIVE", format!("no live run {id} is waiting or queued")))?;
        if p.waiting.is_none() {
            let mut cancelled = report(&p, LiveState::Cancelled);
            cancelled.reason = Some(Runtime::error(CANCELLED, format!("{why} before it started")));
            reports.push(cancelled);
            return Ok(());
        }
        self.live.reason = why.into();
        self.attempt(p, true, reports);
        Ok(())
    }

    /// Keeps a trigger until its script's runs end, within the queue its settings allow, as a recorded batch's queue does.
    fn enqueue(&mut self, pending: Pending, queued: usize, reports: &mut Vec<LiveReport>) -> Result<(), Refusal> {
        let (capacity, policy) = self.queue_settings(&pending.script, &pending.inputs)?;
        if queued < capacity {
            reports.push(report(&pending, LiveState::Queued));
            self.live.runs.insert(pending.id, pending);
            return Ok(());
        }
        let oldest = self.live.runs.values().find(|p| p.script == pending.script && p.waiting.is_none()).map(|p| p.id);
        let (dropped, action) = match (policy, oldest) {
            (Policy::DropOldest, Some(oldest)) if capacity != 0 => {
                let dropped = self.live.runs.remove(&oldest).expect("found above");
                reports.push(report(&pending, LiveState::Queued));
                self.live.runs.insert(pending.id, pending);
                (dropped, "dropped")
            }
            (Policy::Refuse, _) => (pending, "refused"),
            _ => (pending, "dropped"),
        };
        let mut out = report(&dropped, LiveState::Dropped);
        out.reason = Some(Runtime::error("queue_full", format!("trigger {} was {action} (live run {})", dropped.trigger, dropped.id)));
        reports.push(out);
        Ok(())
    }

    /// Starts the script's queued runs while its on_retrigger lets one more run, each at the host's time `now`: a queued
    /// run's clock starts when it does.
    fn start_queued(&mut self, script: &str, now: i64, reports: &mut Vec<LiveReport>) {
        let op = &self.image.capsules[script].op;
        let most = if op["on_retrigger"] == "parallel" { natural(&op["max_parallel"]).unwrap_or(1) as usize } else { 1 };
        loop {
            let running = self.live.runs.values().filter(|p| p.script == script && p.waiting.is_some()).count();
            let next = self.live.runs.values().find(|p| p.script == script && p.waiting.is_none()).map(|p| p.id);
            match next {
                Some(id) if running < most => {
                    let mut p = self.live.runs.remove(&id).expect("found above");
                    let start = p.inputs.at.unwrap_or(now).max(now);
                    p.inputs.at = Some(start);
                    p.until = p.until.max(start);
                    self.attempt(p, false, reports);
                }
                _ => return,
            }
        }
    }

    /// Takes a live run from its start over what is recorded, and reports it: waiting again, finished or cancelled.
    fn attempt(&mut self, mut p: Pending, cancel: bool, reports: &mut Vec<LiveReport>) {
        let root = format!("{}/", p.script);
        let own = Own { state: under(&self.state, &root), previous: under(&self.previous, &root), throttle: under(&self.throttle_windows, &root),
            tainted: self.tainted.clone(), tainted_under: self.tainted_under.clone() };
        let first = p.snapshot.is_none();
        let snapshot = p.snapshot.take().unwrap_or_else(|| Snapshot { shared: self.shared.clone(), kept: self.kept.clone(), state_held: self.state_held.clone() });
        // A later attempt reads the values the run read at its start; the session's own are put back after it.
        let session_values = (!first).then(|| (std::mem::replace(&mut self.shared, snapshot.shared.clone()),
            std::mem::replace(&mut self.kept, snapshot.kept.clone()), std::mem::replace(&mut self.state_held, snapshot.state_held.clone())));
        let inputs = p.inputs.clone().recorded_until(p.until);
        self.live.mode = if cancel { Mode::Cancel } else { Mode::Live };
        self.live.handed = p.handed;
        let result = self.run_in_chain(&p.script, &p.trigger, &inputs, p.chain.clone(), p.failed_before);
        self.live.mode = Mode::Off;
        self.live.handed = 0;
        self.live.unwinding = false;
        let suspended = self.live.suspended.take();
        let committed = self.live.committed.take();
        let put_own = |session: &mut Self, own: Own| {
            put_back(&mut session.state, &root, own.state);
            put_back(&mut session.previous, &root, own.previous);
            put_back(&mut session.throttle_windows, &root, own.throttle);
            session.tainted = own.tainted;
            session.tainted_under = own.tainted_under;
        };
        let (mut run, chain) = match result {
            Ok(done) => done,
            Err(refusal) => {
                put_own(self, own);
                if let Some((shared, kept, held)) = session_values { (self.shared, self.kept, self.state_held) = (shared, kept, held); }
                let mut refused = report(&p, LiveState::Refused);
                refused.reason = Some(Runtime::error("refused", refusal.to_string()));
                reports.push(refused);
                return;
            }
        };
        if let Some(waiting) = suspended {
            put_own(self, own);
            if let Some((shared, kept, held)) = session_values { (self.shared, self.kept, self.state_held) = (shared, kept, held); }
            let mut out = report(&p, LiveState::Waiting);
            out.effects = run.effects.get(p.handed..).unwrap_or_default().to_vec();
            out.emits = run.emits.get(p.emitted..).unwrap_or_default().to_vec();
            out.waiting = Some(waiting.clone());
            // The host carries out what it is handed when it is handed it: an effect whose action gives nothing back is
            // recorded as completed then, so cancelling the run undoes it (X4). One that gives something back completes
            // when the host records it, as in any run.
            let image = self.image;
            for effect in out.effects.iter().filter(|e| e.compensation_of.is_none()) {
                let gives = image.capsules[&effect.step].ports.iter().any(|port| !port.input && !matches!(port.name.as_str(), "error_code" | "error_reason"));
                if !gives { p.inputs.completions.push((effect.step.clone(), p.until, Json::Object(Default::default()))); }
            }
            p.handed = run.effects.len();
            p.emitted = run.emits.len();
            p.snapshot = Some(snapshot);
            p.waiting = Some(waiting);
            reports.push(out);
            self.live.runs.insert(p.id, p);
            return;
        }
        if let Some((shared, kept, held)) = session_values {
            let ran = (std::mem::replace(&mut self.shared, shared), std::mem::replace(&mut self.kept, kept), std::mem::replace(&mut self.state_held, held));
            if let Some((shared, kept, state)) = committed {
                for key in shared { if let Some(v) = ran.0.get(&key) { self.shared.insert(key, v.clone()); } }
                for key in kept { if let Some(v) = ran.1.get(&key) { self.kept.insert(key, v.clone()); } }
                for key in state { if let Some(v) = ran.2.get(&key) { self.state_held.insert(key, v.clone()); } }
            }
        }
        run.effects.drain(..p.handed.min(run.effects.len()));
        run.emits.drain(..p.emitted.min(run.emits.len()));
        let cancelled = cancel && matches!(&run.failure, Some(Runtime::Error { code, .. }) if code == CANCELLED);
        let mut out = report(&p, if cancelled { LiveState::Cancelled } else { LiveState::Finished });
        out.chain = chain;
        out.recorded = p.inputs.at.map(|at| (at, p.inputs.events.clone(), p.inputs.completions.clone(), p.until));
        out.run = Some(run);
        reports.push(out);
    }
}

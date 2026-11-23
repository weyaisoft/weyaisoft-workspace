// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0023 REQ-0026 REQ-0044 REQ-0045 REQ-0046 ARC-0011 ARC-0012 ARC-0021 IMP-0009 IMP-0025 TST-0009
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 TST-0023
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0022
//! The logic runtime, stages one and two (ARC-0013): reads an app image - its only input - evaluates its programs and
//! runs its scripts.
//!
//! [`Image::load`] refuses an image that isn't the app-image shape, was built against another core or setting
//! catalogue, or whose schema-index digest differs from the one this runtime works out from the schemas it ships.
//! A malformed capsule doesn't refuse the image (goal 6): it is left out on its own, with any program, script or
//! machine that uses it, and [`Image::left_out`] reports each under its id; every other capsule runs. A malformed text
//! or package settings entry is left out on its own too, reported under its path.
//! [`Session::evaluate`] runs one program's nodes in the image's evaluation order, wire by wire. Every value is
//! known, unknown or an error ([`Runtime`]); host data reaches a program through [`Inputs`] - bound ports, the
//! program's interface inputs, stored setting layers, state fields and the run's recorded time - and is checked
//! against the port's declared type. Nothing reads a clock, randomness or a float, so the same image and inputs give
//! the same values everywhere; it runs on the CPU only (decision gpu_use).
//!
//! The time-keeping ops (cache, count_in_window, timer, cycle) read only the run's recorded time: a timer is due on
//! the first evaluation at or after its due time, and a cycle shows the level for the time since its first evaluation.
//!
//! Stage two, [`Session::run`]: a script runs from one of its triggers, step by step along its flow (src/script.rs).
//! A boolean branch takes then only on a known true; a loop makes at most max_iterations passes; set writes a
//! variable; a use of a script calls it through its call trigger; return gives the outputs. timer_start and
//! timer_cancel work out their timer rule there and then with a signal on its start or stop input; the timer never
//! rereads a timer_start's started from an earlier run, and readers of its due see that evaluation. A timer trigger
//! (on timer, ref one of its script's timer rules) starts a run with no payload once that timer comes due: the run is
//! refused unless the timer is running and due at its recorded time, and its trigger step takes the due (a one-shot timer
//! stops; a repeating one is next due a period after the due time it passed). Waking it is the host's: a script's
//! timer is a lasting value the host keeps on the device ([`Session::lasting`]), so it keeps its phase across Sessions
//! and restarts. Uses expand `each`
//! over aligned input lists, collecting list outputs. An uncaught program or script call
//! failure ends the script; program evaluation keeps its value/error-port interface. Stateful wired inputs read
//! previous values, with the snapshot updated when that script frame ends, as in program evaluation.
//! Rules, cells, variables and program uses are worked out as a program's nodes are, when a step first reads them, and again on
//! each loop pass when they read a step's outputs, or after a set or script call. A rule with no output, an emit, is
//! worked out once per run of its script, as soon as the steps it reads have been taken (else when the flow ends
//! without an error), so it raises its event at most once. Every whole-number limit or budget is read by the value
//! boundary's integer rule: 3 and 3.0 alike, never 3.5. A local variable starts at its
//! starting value in every run; a shared one keeps the value a run set in the Session, written when the run ends
//! without an error. An effect step
//! runs no handler: it hands its action back to the host in the run's result, at most max_effects of them, an emit
//! counting as one in its script's budget and its callers' (and in each program's own max_effects as it is evaluated,
//! zero when it declares none); an action with a rate_limit is handed on at most count times in any per_ms of recorded
//! time across the Session's runs, compensations excepted, else the step fails with rate_limited (J5). The run
//! counts its steps against logic.step_budget and reads its recorded clock (the run's start, `Inputs::at`, and one
//! reading per step, `Inputs::clock`) against logic.time_budget_ms, which counts its working time: the clock's advance
//! while it waits (a wait, an awaited event or an effect's completion) is not counted; overrunning either ends it with
//! that code.
//! Waits consume recorded events; effects can consume recorded host completions. Their deadlines and script-call
//! deadlines use the same recorded clock, and fail with timeout through ordinary catch and finally paths.
//! Debounce waits for a quiet period; throttle keeps each step's window across runs in the Session.
//! After an uncaught failure and every finally path, effects with recorded successful completions are compensated
//! in reverse completion order. Undo requests name their original step in Effect::compensation_of. The terminal
//! failure is preserved; ScriptRun::compensation_failures lists failed undos in attempt order, while remaining
//! undos are still attempted within the run's budgets. Caught failures and successful runs do not compensate.
//! [`Session::run_with_arrivals`] and [`Session::evaluate_with_arrivals`] admit recorded arrivals at execution
//! checkpoints and run the surviving queue FIFO. Matching emits of a running script use the same queue;
//! overflow reports queue_full for the trigger dropped or refused, including when nothing may wait.
//! Causally started runs share logic.chain_length and logic.chain_steps. Exhaustion reports chain_budget and
//! discards that chain's waiting requests; independent triggers start fresh chains. Shared writes notify matching
//! change and state.changed triggers after a successful commit. Emitted requests retain the active inputs, with
//! their event payload and recorded emission time replacing the trigger payload and clock readings.
//! Byte budgets use compact canonical JSON's UTF-8 length of each known Value, without a Runtime wrapper or
//! allocator overhead. Unknown/error states and unread catch diagnostics are control metadata; error_code and
//! error_reason take a normal value charge when a handler reads them as data. ByteBudget::admit is the shared
//! boundary for interface, wire and binding reads, call arguments, recorded payloads and produced values. A read
//! carries its proven ownership, or takes a new charge; a refused read retains nothing and recovery retries it.
//! Live values include current inputs, retained producer ports (including the session's new snapshots), pending
//! writes and host requests. Wires, context bindings, call boundaries and diagnostic copies share their source's
//! charge. Input ownership ends with its operation unless a return, stored result or undo snapshot keeps it.
//! Replacing a port releases its old charge unless another owner holds it. The root's resolved logic.value_bytes
//! and logic.memory_bytes apply across all callees, and start fresh for each run.
//! Host Inputs and queued recordings remain host-owned: only values read by an active run enter its budget.
//! Trigger records stay unread until admitted, so a pre-step failure cannot publish unchecked payload values.
//! This includes stored settings/defaults, variable/state values and delayed wires. Recorded event payloads and
//! effect output ports are admitted before retention; an action with no output ports refuses a nonempty
//! completion record. Budget settings, clock readings and scheduler counters are control metadata.
//! Rejected values are never retained. value_size and memory_budget take ordinary catch, finally and undo paths.
//! [`Session::start_machine`] enters an image machine's initial state and runs its entry actions;
//! [`Session::machine_event`] takes at most one transition per event: the highest-priority one from the current
//! state for that event whose guard is a known true (an omitted guard always qualifies), running the from-state's exit
//! actions, the state change, then the to-state's entry actions. Each start or event is one run, with a script's step,
//! time, effect, byte and chain budgets; the dispatch and each action take a step. Actions run as script steps do (set
//! and effect) or as rules are worked out. The Session keeps state and local variables per (machine, instance).
//! [`Session::start_machine_instance`] and [`Session::machine_event_instance`] take an optional instance id;
//! the original methods use the default instance. A failed run keeps its instance's previous state and locals
//! and commits no shared write; recordings, shared variables and run budgets remain in the same Session.
//! A run reads shared variables as they stood when it started: its own shared writes, and a called script's, apply
//! only when it ends without an error (REQ-0037). Its local variables are its working state and read what it set.
//! state_set writes a capsule's state field by the same rule (a local field reads the run's write, a shared one the run's
//! start); a session, device or person field the run committed is held for later runs and the host
//! ([`Session::held_state`], [`Session::keep_state`]). records_find, records_put and records_remove work on a list of
//! records by its key field's value as text, as a table's key is (goal 28c).
//! An effect step takes a core action or a package action the image's effects table lists; either is handed to the
//! host with its fixed handler, and an action in neither ends the run refused.
//! A program evaluation the host asks to trace gives a capsuleer/trace@1 document of its own nodes
//! ([`Evaluation::trace`]). Lasting values (session, device, person, world) are handed to the host to keep
//! ([`Session::lasting`]); the app saves person and world ones in the store. Left for later stages: waking a program
//! (rather than a script's timer trigger) when a timer or cycle comes due,
//! which the host does by evaluating it again. Zones
//! other than UTC and the fixed Etc/GMT offsets follow the rules the image pins (zone_rules).
//!
//! [`Session::run_test`] runs a pinned test capsule in a fresh session, using its inputs and binding snapshots.
//! Effects and emits consume declared stubs before dispatch; effect outputs use the recorded-completion boundary.
//! Its JSON report distinguishes pass, named expected/actual mismatches, and refusals naming unsupported steps.
//!
//! [`Session::command`] reads strict command text against the image into the steps of one change set (src/command.rs).
pub mod command;
mod digest;
mod files;
mod live;
mod machine;
#[cfg(feature = "measure")]
pub mod measure;
mod ops;
mod queue;
mod script;
mod test;
mod time;
mod trace;
pub mod value;

use ops::{Ctx, Effects, Ins, Node, Outs, State};
use serde_json::{json, Value as Json};
use std::collections::{BTreeMap, BTreeSet};
pub use command::{CommandRefusal, Step};
pub use live::{LiveReport, LiveRun, LiveState};
pub use machine::MachineRun;
pub use script::{Effect, Recording, ScriptRun};
pub use queue::{Chain, QueueBatch};
pub use value::{Date, Decimal, Interval, Rounding, Runtime, Value};

/// The catalogues this runtime ships; an image must be built against the same versions.
const CORE: &str = include_str!("../../../capsuleer-schemas/catalogue/core.json");
const SETTINGS: &str = include_str!("../../../capsuleer-schemas/catalogue/settings.json");
/// Whether the shipped core catalogue declares this error code (REQ-0013: a host's failed effect completion names one).
pub(crate) fn core_error(code: &str) -> bool {
    static CODES: std::sync::OnceLock<BTreeSet<String>> = std::sync::OnceLock::new();
    CODES.get_or_init(|| {
        let core: Json = serde_json::from_str(CORE).expect("the shipped core catalogue is JSON");
        list(&core["errors"]).iter().map(|e| s(&e["id"]).to_string()).collect()
    }).contains(code)
}
/// A platform limit's default in the shipped setting catalogue (a setting whose definition has limit, setting
/// catalogue 15), for a size bound that names it (REQ-0010).
pub(crate) fn limit_default(id: &str) -> Option<u64> {
    static LIMITS: std::sync::OnceLock<BTreeMap<String, u64>> = std::sync::OnceLock::new();
    LIMITS.get_or_init(|| {
        let catalogue: Json = serde_json::from_str(SETTINGS).expect("the shipped setting catalogue is JSON");
        list(&catalogue["settings"]).iter().filter(|d| d["limit"].is_object())
            .filter_map(|d| Some((s(&d["id"]).to_string(), d["default"].as_u64()?))).collect()
    }).get(id).copied()
}
/// A platform limit's ceiling, the top of its range in the shipped setting catalogue: no world's value is above it.
pub(crate) fn ceiling(id: &str) -> Option<u64> {
    static CEILINGS: std::sync::OnceLock<BTreeMap<String, u64>> = std::sync::OnceLock::new();
    CEILINGS.get_or_init(|| {
        let catalogue: Json = serde_json::from_str(SETTINGS).expect("the shipped setting catalogue is JSON");
        list(&catalogue["settings"]).iter().filter(|d| d["limit"].is_object())
            .filter_map(|d| Some((s(&d["id"]).to_string(), d["value_type"]["max"].as_u64()?))).collect()
    }).get(id).copied()
}
/// The one capsule that holds the world's value of each platform limit (REQ-0010, ARC-0007 point 1).
pub const PLATFORM: &str = "platform.settings";
/// The value-type fields that may name a limit (value-types.schema.json, core 35).
const BOUNDS: [&str; 4] = ["max_bytes", "max_items", "max_entries", "max"];
/// The world's value of every platform limit: platform.settings's own value in the image, else the shipped catalogue's
/// default (REQ-0010 step 4, ARC-0007 point 5).
fn world_limits(json: &Json, settings: &BTreeMap<String, Json>) -> BTreeMap<String, u64> {
    settings.values().filter(|d| d["limit"].is_object()).filter_map(|d| {
        let id = s(&d["id"]);
        let own = &json["capsules"][PLATFORM]["settings"][id]["layers"]["own"]["value"];
        Some((id.to_string(), natural(own).or_else(|| natural(&d["default"]))?))
    }).collect()
}
/// Every size bound in the image that names a limit, `{"limit": "<setting id>"}`, takes the world's value, so what a
/// declaration names and what its compiled form names read the same number. A name that is no limit stays as written,
/// and the value check refuses it.
fn resolve_limits(v: &mut Json, limits: &BTreeMap<String, u64>) {
    match v {
        Json::Object(o) => {
            for field in BOUNDS {
                if let Some(n) = o.get(field).and_then(|b| b.get("limit")).and_then(Json::as_str).and_then(|id| limits.get(id)) {
                    o.insert(field.into(), json!(n));
                }
            }
            o.values_mut().for_each(|x| resolve_limits(x, limits));
        }
        Json::Array(items) => items.iter_mut().for_each(|x| resolve_limits(x, limits)),
        _ => {}
    }
}
const LAYERS: [&str; 6] = ["catalogue_default", "type_default", "own", "shared", "personal", "global_override"];

/// Why an image, a program or a setting was refused.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refusal {
    pub code: &'static str,
    pub message: String,
    /// When a setting layer's value failed the boundary, the run-time code it failed with (parse_failed or refused),
    /// so a port bound to the setting gives the same code a port given the value directly does.
    pub value_code: Option<String>,
}
impl Refusal {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), value_code: None }
    }
}
impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}
impl std::error::Error for Refusal {}

/// A resolved port of a capsule.
#[derive(Clone, Debug)]
pub struct Port {
    pub name: String,
    pub input: bool,
    pub value_type: Json,
    pub required: bool,
    pub many: bool,
}
struct Capsule {
    revision: i64,
    /// The compiler-resolved operation and limits from the image's execution metadata.
    op: Json,
    ports: Vec<Port>,
    /// Port name to (source kind, ref).
    bindings: BTreeMap<String, (String, String)>,
    /// Its op is stateful in the core catalogue: its wired inputs are read from the previous evaluation.
    stateful: bool,
}
type PortKey = (String, String);
struct Wire {
    from: PortKey,
    to: PortKey,
}
struct Program {
    order: Vec<String>,
    wires: Vec<Wire>,
    verdict: Option<PortKey>,
}
struct Script {
    /// Every capsule in it: its steps and the rules, cells, variables and uses its steps read.
    members: Vec<String>,
    /// The ones in its flow: triggers and every step a flow edge leaves or enters.
    steps: BTreeSet<String>,
    /// Flow edges: from step, exit, to step, and optional catch codes.
    edges: Vec<(String, String, String, Option<Vec<String>>)>,
    finally: Option<String>,
    wires: Vec<Wire>,
}

/// A loaded, checked app image.
pub struct Image {
    json: Json,
    capsules: BTreeMap<String, Capsule>,
    programs: BTreeMap<String, Program>,
    scripts: BTreeMap<String, Script>,
    machines: BTreeMap<String, machine::Machine>,
    /// The effect actions an effect step can take, the core's and the image's: id to (handler, moves_money,
    /// needs_approval).
    actions: BTreeMap<String, (String, bool, bool)>,
    /// The actions that declare a rate_limit (J5): id to (count, per_ms).
    rate_limits: BTreeMap<String, (u64, i64)>,
    /// Core units and the image's package units: id to (dimension, scale).
    pub(crate) units: BTreeMap<String, (String, Decimal)>,
    /// The zone rules the image pins, by zone name.
    pub(crate) zones: BTreeMap<String, time::ZoneRules>,
    /// Shipped setting definitions by id.
    settings: std::sync::Arc<BTreeMap<String, Json>>,
    /// The world's value of each platform limit (world_limits).
    limits: BTreeMap<String, u64>,
    /// What loading left out, by capsule id (or text or settings entry path), and why ([`Image::left_out`]).
    left_out: BTreeMap<String, Refusal>,
    /// Which load this is, so a run's trace is written against the image the run used and no other.
    pub(crate) loaded: u64,
}

/// The image's tables keyed by capsule id, with the app-image schema definition each entry has.
const TABLES: [(&str, &str); 4] = [("capsules", "Capsule"), ("programs", "Program"), ("scripts", "Script"), ("machines", "Machine")];
/// The tables of capsule bodies, with the word a report uses for one.
const BODIES: [(&str, &str); 3] = [("programs", "program"), ("scripts", "script"), ("machines", "machine")];

/// The image against the app-image schema. An entry of the capsule, program, script or machine table that isn't its
/// shape, or under an id that isn't a capsule id, is taken out of the image and reported under its id in `left_out`
/// (a capsule's own report first). So is an entry of the text table (under `$.text.<locale>.<key>`, or a whole locale
/// under `$.text.<locale>` when its name or table isn't one) or of the package settings table (under
/// `$.settings.<id>`): keys no capsule id can take. Anything else the schema refuses (the image's schema, format
/// version, built_against, theme, the tables themselves) refuses the whole image, as it always has. When it takes any
/// entry out, it returns the image as given, which the schema-index digest is worked out from, as the compiler worked
/// it out.
fn shape(json: &mut Json, left_out: &mut BTreeMap<String, Refusal>) -> Result<Option<Json>, Refusal> {
    let check = |pointer: &str, v: &Json| digest::check_image(pointer, v).map_err(|e| Refusal::new("R_SHAPE", e));
    let refuse = |e: &capsule_compiler::Diagnostic| Refusal::new("R_SHAPE", format!("not an app image: {} {}", e.path, e.message));
    let whole = check("", json)?;
    let Some(first) = whole.first() else { return Ok(None) };
    // Each entry taken out: its path in the image, and the key it is reported under.
    let mut taken: Vec<(Vec<String>, String)> = vec![];
    let mut take = |path: Vec<String>, key: String, why: String| {
        left_out.entry(key.clone()).or_insert_with(|| Refusal::new("R_SHAPE", why));
        taken.push((path, key));
    };
    for (table, definition) in TABLES {
        for (id, entry) in entries(&json[table]) {
            let found = match check("/$defs/CapsuleId", &Json::String(id.clone()))?.first() {
                Some(e) => Some(format!("$.{table} has {id:?}, which isn't a capsule id: {}", e.message)),
                None => check(&format!("/$defs/{definition}"), entry)?.first()
                    .map(|e| format!("$.{table}.{id}{} {}", e.path.strip_prefix('$').unwrap_or(&e.path), e.message)),
            };
            if let Some(why) = found {
                take(vec![table.into(), id.clone()], id.clone(), why);
            }
        }
    }
    // A text or package settings entry is checked as the image holds it, under its own name, so a malformed name is
    // found too. The report keeps the path the schema refused inside the entry.
    let report = |key: &str, under: &str, e: &capsule_compiler::Diagnostic| {
        let inside = e.path.strip_prefix(under).filter(|rest| rest.is_empty() || rest.starts_with('.')).unwrap_or("");
        format!("{key}{inside} {}", e.message)
    };
    for (locale, words) in entries(&json["text"]) {
        let key = format!("$.text.{locale}");
        if let Some(e) = check("/properties/text", &json!({ locale.clone(): {} }))?.first() {
            take(vec!["text".into(), locale.clone()], key.clone(), format!("{key}: {}", e.message));
            continue;
        }
        if !words.is_object() {
            take(vec!["text".into(), locale.clone()], key.clone(), format!("{key} expected object"));
            continue;
        }
        for (name, entry) in entries(words) {
            if let Some(e) = check("/properties/text", &json!({ locale.clone(): { name.clone(): entry } }))?.first() {
                let entry_key = format!("{key}.{name}");
                take(vec!["text".into(), locale.clone(), name.clone()], entry_key.clone(), report(&entry_key, &format!("$.{locale}.{name}"), e));
            }
        }
    }
    for (id, entry) in entries(&json["settings"]) {
        if let Some(e) = check("/properties/settings", &json!({ id.clone(): entry }))?.first() {
            let key = format!("$.settings.{id}");
            take(vec!["settings".into(), id.clone()], key.clone(), report(&key, &format!("$.{id}"), e));
        }
    }
    if taken.is_empty() {
        return Err(refuse(first));
    }
    let given = json.clone();
    for (path, _) in taken {
        let (last, parents) = path.split_last().expect("a taken entry has a path");
        let parent = parents.iter().fold(&mut *json, |at, step| &mut at[step.as_str()]);
        if let Some(table) = parent.as_object_mut() {
            table.remove(last);
        }
    }
    match check("", json)?.first() {
        Some(e) => Err(refuse(e)),
        None => Ok(Some(given)),
    }
}

/// Every capsule a program's, script's or machine's body names: its nodes, steps, actions, guards, flow edges and wire
/// ends all name theirs in a field called capsule.
fn named<'a>(v: &'a Json, found: &mut BTreeSet<&'a str>) {
    match v {
        Json::Object(o) => {
            if let Some(Json::String(c)) = o.get("capsule") {
                found.insert(c);
            }
            o.values().for_each(|x| named(x, found))
        }
        Json::Array(a) => a.iter().for_each(|x| named(x, found)),
        _ => {}
    }
}

/// Leaves out, until nothing changes, every program, script or machine whose own capsule was left out, or that uses
/// something left out: a capsule its body names (a node, step, action, guard, flow edge or wire end), the program or
/// script one of those runs (a use or list node's component), or a variable one of them reads (a port bound to it). One
/// that uses something is reported under its own id with R_LEFT_OUT and the cause, and named in the cause's report.
fn leave_out_users(json: &mut Json, capsules: &BTreeMap<String, Capsule>, left_out: &mut BTreeMap<String, Refusal>) {
    loop {
        let mut out = vec![];
        for (table, kind) in BODIES {
            for (id, body) in entries(&json[table]) {
                if left_out.contains_key(id) {
                    out.push((table, kind, id.clone(), None));
                    continue;
                }
                let mut names = BTreeSet::new();
                named(body, &mut names);
                // What its members run (a use or list node's component) and read (a variable a port is bound to).
                let members = names.iter().filter_map(|n| capsules.get(*n));
                let components = members.clone().filter_map(|c| c.op["component"].as_str());
                let variables = members.flat_map(|c| c.bindings.values().filter(|(kind, _)| kind == "variable").map(|(_, target)| target.as_str()));
                let uses = names.iter().copied().chain(components).chain(variables).find(|n| *n != id && left_out.contains_key(*n));
                if let Some(used) = uses {
                    out.push((table, kind, id.clone(), Some(used.to_string())));
                }
            }
        }
        if out.is_empty() {
            return;
        }
        for (table, kind, id, used) in out {
            json[table].as_object_mut().expect("a table with entries is an object").remove(&id);
            let Some(used) = used else { continue };
            let cause = left_out[&used].to_string();
            left_out.get_mut(&used).expect("the cause is reported").message.push_str(&format!("; {kind} {id}, which uses it, is left out too"));
            left_out.insert(id.clone(), Refusal::new("R_LEFT_OUT", format!("{kind} {id} uses {used}, which was left out ({cause})")));
        }
    }
}

fn load_program(capsules: &BTreeMap<String, Capsule>, id: &str, p: &Json) -> Result<Program, Refusal> {
    let bad = |m: String| Refusal::new("R_PROGRAM", format!("program {id}: {m}"));
    if !capsules.get(id).is_some_and(|c| c.op["name"] == "program") {
        return Err(bad(owner_op(capsules, id, "program")));
    }
    let mut order = vec![];
    for n in list(&p["order"]) {
        let node = s(&n["capsule"]);
        if !holds(capsules, node, &n["revision"]) {
            return Err(bad(format!("orders {node} at revision {}, which the image doesn't hold", n["revision"])));
        }
        order.push(node.to_string());
    }
    let end = |v: &Json, node_input: bool, interface_input: bool| wire_end(capsules, id, &order, v, node_input, interface_input).map_err(bad);
    let wires = list(&p["wires"]).iter().map(|w| Ok(Wire { from: end(&w["from"], false, true)?, to: end(&w["to"], true, false)? })).collect::<Result<Vec<_>, Refusal>>()?;
    let verdict = if p["verdict"].is_object() { Some(end(&p["verdict"], false, false)?) } else { None };
    Ok(Program { order, wires, verdict })
}

fn load_script(capsules: &BTreeMap<String, Capsule>, id: &str, sc: &Json) -> Result<Script, Refusal> {
    let bad = |m: String| Refusal::new("R_SCRIPT", format!("script {id}: {m}"));
    if !capsules.get(id).is_some_and(|c| c.op["name"] == "script") {
        return Err(bad(owner_op(capsules, id, "script")));
    }
    let mut members = vec![];
    for st in list(&sc["steps"]) {
        let member = s(&st["capsule"]);
        if !holds(capsules, member, &st["revision"]) {
            return Err(bad(format!("has {member} at revision {}, which the image doesn't hold", st["revision"])));
        }
        members.push(member.to_string());
    }
    let mut steps: BTreeSet<String> = members.iter().filter(|m| capsules[*m].op["name"] == "trigger").cloned().collect();
    let mut edges = vec![];
    for e in list(&sc["edges"]) {
        let (from, to) = (s(&e["from"]["capsule"]).to_string(), s(&e["to"]["capsule"]).to_string());
        if let Some(stray) = [&from, &to].into_iter().find(|x| !members.contains(x)) {
            return Err(bad(format!("its flow leads through {stray}, which isn't one of its steps")));
        }
        steps.extend([from.clone(), to.clone()]);
        let codes = e["codes"].as_array().map(|codes| codes.iter().map(|code| s(code).to_string()).collect());
        edges.push((from, s(&e["exit"]).to_string(), to, codes));
    }
    let finally = sc["finally"]["capsule"].as_str().map(str::to_string);
    if finally.as_ref().is_some_and(|entry| !members.contains(entry)) {
        return Err(bad("its finally entry isn't one of its steps".into()));
    }
    let end = |v: &Json, member_input: bool, interface_input: bool| wire_end(capsules, id, &members, v, member_input, interface_input).map_err(bad);
    let wires = list(&sc["wires"]).iter().map(|w| Ok(Wire { from: end(&w["from"], false, true)?, to: end(&w["to"], true, false)? })).collect::<Result<Vec<_>, Refusal>>()?;
    Ok(Script { members, steps, edges, finally, wires })
}

/// Whether the image holds `id` at the revision a body names for it: the capsule is there and the revision, a whole
/// number it can hold, is its own. A missing capsule never matches a revision that isn't one.
pub(crate) fn holds(capsules: &BTreeMap<String, Capsule>, id: &str, revision: &Json) -> bool {
    matches!((capsules.get(id), revision.as_i64()), (Some(c), Some(r)) if c.revision == r)
}

/// Why a program's, script's or machine's entry has no capsule running its op: none at all, or one with another op.
pub(crate) fn owner_op(capsules: &BTreeMap<String, Capsule>, id: &str, op: &str) -> String {
    match capsules.get(id) {
        None => "has no capsule entry".into(),
        Some(c) if c.op.is_null() => format!("its capsule has no compiled op, not {op}"),
        Some(c) => format!("its capsule's compiled op is {}, not {op}", c.op["name"]),
    }
}

fn s(v: &Json) -> &str {
    v.as_str().unwrap_or("")
}
/// Whether a trigger op hears an event whose payload names this capsule: an event trigger that names the capsules it
/// listens to (from) hears only theirs, so a script never runs on another table's or another app's event.
fn hears(op: &Json, payload: &BTreeMap<String, Runtime>) -> bool {
    let Some(from) = op["from"].as_array().filter(|_| op["on"] == "event") else { return true };
    matches!(payload.get("capsule"), Some(Runtime::Known(Value::Ref(c))) if from.iter().any(|v| v == c.as_str()))
}
/// An op's limit that counts something: a whole number of at least zero. One written as an integer is taken at its
/// size, however large the schema allows; one written as 3.0 is read by the value boundary's integer rule, so 3 and
/// 3.0 are alike and 3.5 is none.
pub(crate) fn natural(v: &Json) -> Option<u64> {
    v.as_u64().or_else(|| value::integer(v).and_then(|n| u64::try_from(n).ok()))
}
fn list(v: &Json) -> &[Json] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn entries(v: &Json) -> impl Iterator<Item = (&String, &Json)> {
    v.as_object().into_iter().flat_map(|m| m.iter())
}
fn pin(v: &Json) -> PortKey {
    (s(&v["capsule"]).into(), s(&v["port"]).into())
}
/// One end of a program's or script's wire: it leaves an output of a member (or an interface input) and enters an
/// input of a member (or an interface output); a verdict is a member's output. Each end must name a port the image
/// resolved.
fn wire_end(capsules: &BTreeMap<String, Capsule>, owner: &str, members: &[String], v: &Json, member_input: bool, interface_input: bool) -> Result<PortKey, String> {
    let key = pin(v);
    let interface = key.0 == owner;
    let c = capsules.get(&key.0).ok_or_else(|| format!("wires {} that isn't in the image", key.0))?;
    let input = if interface { interface_input } else { member_input };
    if !interface && !members.contains(&key.0) {
        return Err(format!("wires {}, which isn't one of its own", key.0));
    }
    if !c.ports.iter().any(|p| p.name == key.1 && p.input == input) {
        return Err(format!("{}.{} isn't a resolved {} port", key.0, key.1, if input { "input" } else { "output" }));
    }
    Ok(key)
}

/// Moves every date and timestamp in a value: a date's day number by `day`, a timestamp by `timestamp`, which keeps
/// its time on the zone's clock. None when one would leave its range.
fn moved(v: Value, day: &dyn Fn(i64) -> Option<i64>, timestamp: &dyn Fn(i64) -> Option<i64>) -> Option<Value> {
    let each = |x: Value| moved(x, day, timestamp);
    Some(match v {
        Value::Date(d) => Value::Date(value::Date::checked(day(d.0)?)?),
        Value::Timestamp(t) => Value::Timestamp(timestamp(t)?),
        Value::List(items) => Value::List(items.into_iter().map(each).collect::<Option<_>>()?),
        Value::Record(m) => Value::Record(m.into_iter().map(|(k, x)| each(x).map(|x| (k, x))).collect::<Option<_>>()?),
        Value::Map(m) => Value::Map(m.into_iter().map(|(k, x)| each(x).map(|x| (k, x))).collect::<Option<_>>()?),
        Value::Optional(Some(x)) => Value::Optional(Some(Box::new(each(*x)?))),
        Value::Union { case, value } => Value::Union { case, value: Box::new(each(*value)?) },
        Value::Interval(i) => {
            let value::Interval { lo, hi, lo_inclusive, hi_inclusive, best } = *i;
            let bound = |b: Option<Value>| b.map(each).map_or(Some(None), |x| x.map(Some));
            Value::Interval(Box::new(value::Interval { lo: bound(lo)?, hi: bound(hi)?, lo_inclusive, hi_inclusive, best: bound(best)? }))
        }
        other => other,
    })
}

impl Image {
    /// A variable's starting value as read at `at` (ms since 1970), or why it has none. With as_of (#742), the day the
    /// value was written for in a zone, every date and timestamp in it moves by the whole days from that day to the
    /// day `at` falls on in that zone, a timestamp keeping its time on the zone's clock; so data seeded on one day
    /// stands in the same place relative to whatever day it is read. Without `at`, or without as_of, it is as written.
    /// With as_of's by month (or year), they move instead by the whole calendar months (or years) from that day's month
    /// (or year) to the one `at` falls in, each keeping its day of the month, or the month's last day when it has fewer
    /// (FAIL-0115): so a series of months written as of a day keeps its months, the last one always the current month.
    pub fn starting(&self, variable: &str, at: Option<i64>) -> Result<Value, String> {
        let op = &self.capsules.get(variable).filter(|c| c.op["name"] == "variable").ok_or_else(|| format!("{variable} is not a variable in the image"))?.op;
        let written = Value::parse(&op["value_type"], &op["value"])?;
        let (Some(at), Some(day)) = (at, op["as_of"]["date"].as_str().and_then(value::Date::parse)) else { return Ok(written) };
        let zone = op["as_of"]["zone"].as_str().unwrap_or_default();
        let rules = self.zones.get(zone);
        let offset = |t: i64| time::fixed_offset(zone).or_else(|| rules.map(|r| r.offset_at(t)));
        let now = offset(at).ok_or_else(|| format!("as_of names zone {zone}, whose rules the image doesn't pin"))?;
        let today = at.checked_add(now).ok_or("as_of: the time read overflows")?.div_euclid(time::DAY_MS);
        let month = |d: i64| { let (y, m, _) = time::civil_from_days(d); y * 12 + m - 1 };
        let by = op["as_of"]["by"].as_str().unwrap_or("day");
        let (days, months) = match by {
            "day" => (today - day.0, 0),
            "month" => (0, month(today) - month(day.0)),
            "year" => (0, (time::civil_from_days(today).0 - time::civil_from_days(day.0).0) * 12),
            other => return Err(format!("as_of moves by day, month or year, not {other}")),
        };
        if days == 0 && months == 0 { return Ok(written); }
        // A day number moved: by days, or by months keeping its day of the month (the month's last when it has fewer).
        let shift = |d: i64| -> Option<i64> {
            if months == 0 { return d.checked_add(days); }
            let (_, _, dd) = time::civil_from_days(d);
            let to = month(d).checked_add(months)?;
            let (y, m) = (to.div_euclid(12), to.rem_euclid(12) + 1);
            Some(time::days_from_civil(y, m, dd.min(time::month_days(y, m))))
        };
        // The same time on the zone's clock on the moved day: one the clocks skip keeps the offset it had; one they
        // repeat takes the earlier instant.
        let timestamp = |t: i64| {
            let was = offset(t)?;
            let here = t.checked_add(was)?;
            let local = shift(here.div_euclid(time::DAY_MS))?.checked_mul(time::DAY_MS)?.checked_add(here.rem_euclid(time::DAY_MS))?;
            Some(match (time::fixed_offset(zone), rules) {
                (Some(o), _) => local - o,
                (None, Some(r)) => r.instants(local).first().copied().unwrap_or(local - was),
                (None, None) => return None,
            })
        };
        let shifted = moved(written, &shift, &timestamp).ok_or("as_of: a date or timestamp moved to today leaves its range")?;
        shifted.conforms(&op["value_type"])?;
        Ok(shifted)
    }

    pub fn load(bytes: &[u8]) -> Result<Self, Refusal> {
        let mut json: Json = serde_json::from_slice(bytes).map_err(|e| Refusal::new("R_JSON", e.to_string()))?;
        // The image is host data too: the whole of it is checked against the app-image schema by the shared checker,
        // so every constraint that schema and those it references state applies before anything reads it. One
        // malformed capsule is left out on its own (goal 6, REQ-0036): the rest of the image still runs.
        let mut left_out = BTreeMap::new();
        let given = shape(&mut json, &mut left_out)?;
        Self::checked(json, given, left_out)
    }
    /// The image after its check against the app-image schema: `given` is the image as given when that check took
    /// entries out (`json` is then what is left), and `left_out` says why each went.
    fn checked(mut json: Json, given: Option<Json>, mut left_out: BTreeMap<String, Refusal>) -> Result<Self, Refusal> {
        static CATALOGUES: std::sync::OnceLock<(Json, Json)> = std::sync::OnceLock::new();
        let (core, catalogue) = CATALOGUES.get_or_init(|| (
            serde_json::from_str(CORE).expect("the shipped core catalogue is JSON"),
            serde_json::from_str(SETTINGS).expect("the shipped setting catalogue is JSON"),
        ));
        let built = &json["built_against"];
        for (part, ours) in [("core", core), ("setting_catalogue", catalogue)] {
            if built[part] != ours["version"] {
                return Err(Refusal::new("R_CATALOGUE", format!("built against {part} version {}, but this runtime ships version {}", built[part], ours["version"])));
            }
        }
        type Definitions = (std::sync::Arc<BTreeMap<String, Json>>, BTreeMap<String, Json>);
        static DEFINITIONS: std::sync::OnceLock<Definitions> = std::sync::OnceLock::new();
        let (settings, types) = DEFINITIONS.get_or_init(|| {
            let settings: BTreeMap<String, Json> = list(&catalogue["settings"]).iter().map(|d| (s(&d["id"]).to_string(), d.clone())).collect();
            let types = settings.iter().map(|(id, d)| (id.clone(), d["value_type"].clone())).collect();
            (std::sync::Arc::new(settings), types)
        });
        let ours = digest::expected(given.as_ref().unwrap_or(&json), types).map_err(|e| Refusal::new("R_DIGEST", e))?;
        if !ours.iter().any(|d| d == s(&built["schema_index"])) {
            return Err(Refusal::new("R_DIGEST", format!("schema index {} differs from this runtime's {}", s(&built["schema_index"]), ours.join(" or "))));
        }
        // REQ-0010 step 4: the world's limits come from platform.settings, and every bound naming one reads its value.
        let limits = world_limits(&json, settings);
        resolve_limits(&mut json, &limits);
        let mut units = BTreeMap::new();
        for u in list(&core["units"]) {
            let scale = Decimal::parse(s(&u["scale"])).ok_or_else(|| Refusal::new("R_CATALOGUE", "a shipped unit has no exact scale"))?;
            units.insert(s(&u["id"]).to_string(), (s(&u["dimension"]).to_string(), scale));
        }
        // The package units the image references, which the schema has checked; core units only come with the core.
        for (id, u) in entries(&json["units"]) {
            if units.contains_key(id) {
                return Err(Refusal::new("R_CATALOGUE", format!("image unit {id} is a core unit, which only the shipped core catalogue defines")));
            }
            let scale = Decimal::parse(s(&u["scale"])).ok_or_else(|| Refusal::new("R_SHAPE", format!("image unit {id} has no exact scale")))?;
            units.insert(id.clone(), (s(&u["dimension"]).to_string(), scale));
        }
        let zones = entries(&json["zone_rules"]["zones"])
            .map(|(name, z)| time::ZoneRules::read(z).map(|rules| (name.clone(), rules)).map_err(|e| Refusal::new("R_SHAPE", format!("zone {name}: {e}"))))
            .collect::<Result<_, _>>()?;
        let op_names: Vec<&str> = list(&core["ops"]).iter().map(|o| s(&o["name"])).collect();
        let stateful_ops: Vec<&str> = list(&core["ops"]).iter().filter(|o| o["stateful"] == true).map(|o| s(&o["name"])).collect();
        let mut capsules = BTreeMap::new();
        for (id, c) in entries(&json["capsules"]) {
            let d = &c["declaration"];
            let op = c["execution"]["op"].clone();
            // A declaration filed under another id is malformed, as the app's image reader finds it; one whose compiled
            // operation can't run is left out too. Each is left out on its own.
            // A held copy is filed under its held id: the capsule it stands for, its component and the revision held.
            let held = &c["held"];
            let key = if held.is_object() {
                format!("{}@{}@{}", s(&d["id"]), s(&held["component"]), held["revision"])
            } else {
                s(&d["id"]).to_string()
            };
            if key != id.as_str() || (held.is_object() && held["capsule"] != d["id"]) {
                left_out.insert(id.clone(), Refusal::new("R_SHAPE", format!("$.capsules.{id}.declaration.id is {}, not its key", d["id"])));
                continue;
            }
            // A held copy and a use running one (decision use_revision_latest) name held copies where the declaration,
            // as written, names the capsules they stand for: the image marks each with held or offer.
            let mut written = op.clone();
            if c.get("held").is_some() || c.get("offer").is_some() {
                for field in ["component", "variable", "capsule", "timer", "ref", "compensate"] {
                    if let Some((capsule, _)) = written[field].as_str().and_then(|v| v.split_once('@')) {
                        written[field] = Json::String(capsule.to_string());
                    }
                }
            }
            let bad_op = if d["logic"]["op"].is_object() && written != d["logic"]["op"] {
                Some(format!("{id}'s compiled operation differs from its explicit declaration"))
            } else if op["name"] == "script" && natural(&op["max_effects"]).is_none() {
                Some(format!("{id}'s compiled script has no representable max_effects"))
            } else if !op.is_null() && !op_names.contains(&s(&op["name"])) {
                Some(format!("{id} runs op {}, which the shipped core catalogue doesn't list", op["name"]))
            } else {
                None
            };
            if let Some(why) = bad_op {
                left_out.insert(id.clone(), Refusal::new("R_OP", why));
                continue;
            }
            let ports = list(&c["ports"])
                .iter()
                .map(|p| Port { name: s(&p["name"]).into(), input: p["direction"] == "in", value_type: p["value_type"].clone(), required: p["required"] == true, many: p["many"] == true })
                .collect();
            let bindings = list(&d["bindings"]).iter().map(|b| (s(&b["port"]).to_string(), (s(&b["source"]["kind"]).to_string(), s(&b["source"]["ref"]).to_string()))).collect();
            let stateful = stateful_ops.contains(&s(&op["name"]));
            capsules.insert(id.clone(), Capsule { revision: d["revision"].as_i64().unwrap_or(0), op, ports, bindings, stateful });
        }
        // The capsules left out so far are out of the image for every reader, settings and state fields included.
        let malformed: Vec<String> = left_out.keys().filter(|id| !capsules.contains_key(*id)).cloned().collect();
        if let Some(table) = json["capsules"].as_object_mut() {
            malformed.iter().for_each(|id| { table.remove(id); });
        }
        // A program, script or machine whose entry doesn't hold together (a member at another revision, a wire to a
        // port its capsule doesn't have, a capsule that doesn't run its op) is left out under its own id with its code
        // and reason, and so is everything that uses one, until nothing changes.
        let (mut programs, mut scripts, mut machines);
        loop {
            leave_out_users(&mut json, &capsules, &mut left_out);
            let mut failed = vec![];
            programs = BTreeMap::new();
            for (id, p) in entries(&json["programs"]) {
                match load_program(&capsules, id, p) { Ok(x) => { programs.insert(id.clone(), x); } Err(r) => failed.push(("programs", id.clone(), r)) }
            }
            scripts = BTreeMap::new();
            for (id, sc) in entries(&json["scripts"]) {
                match load_script(&capsules, id, sc) { Ok(x) => { scripts.insert(id.clone(), x); } Err(r) => failed.push(("scripts", id.clone(), r)) }
            }
            machines = BTreeMap::new();
            for (id, m) in entries(&json["machines"]) {
                match machine::load(&capsules, id, m) { Ok(x) => { machines.insert(id.clone(), x); } Err(r) => failed.push(("machines", id.clone(), r)) }
            }
            if failed.is_empty() {
                break;
            }
            for (table, id, refusal) in failed {
                json[table].as_object_mut().expect("a table with entries is an object").remove(&id);
                left_out.insert(id, refusal);
            }
        }
        let flags = |a: &Json| (s(&a["handler"]).to_string(), a["moves_money"] == true, a["needs_approval"] == true);
        let mut actions: BTreeMap<String, (String, bool, bool)> = list(&core["effects"]).iter()
            .map(|a| (s(&a["id"]).to_string(), flags(a))).collect();
        let rate = |a: &Json| Some((natural(&a["rate_limit"]["count"])?, i64::try_from(natural(&a["rate_limit"]["per_ms"])?).ok()?));
        let mut rate_limits: BTreeMap<String, (u64, i64)> = list(&core["effects"]).iter()
            .filter_map(|a| Some((s(&a["id"]).to_string(), rate(a)?))).collect();
        // The package effect actions the image's steps take, which the schema has checked; core actions only come
        // with the core.
        for (id, a) in entries(&json["effects"]) {
            if actions.contains_key(id) {
                return Err(Refusal::new("R_CATALOGUE", format!("image effect {id} is a core action, which only the shipped core catalogue defines")));
            }
            actions.insert(id.clone(), flags(a));
            if let Some(limit) = rate(a) { rate_limits.insert(id.clone(), limit); }
        }
        static LOADS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let loaded = LOADS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        Ok(Self { json, capsules, programs, scripts, machines, actions, rate_limits, units, zones, settings: settings.clone(), limits, left_out, loaded })
    }

    /// What loading left out, by capsule id, and why: each malformed capsule or program, script or machine entry
    /// (R_SHAPE with the path the schema refused, or R_OP), each program, script or machine whose entry doesn't hold
    /// together (R_PROGRAM, R_SCRIPT or R_MACHINE), and each one that uses something left out (R_LEFT_OUT, with the
    /// cause); and each malformed text or package settings entry under its path (`$.text.<locale>.<key>`,
    /// `$.text.<locale>`, `$.settings.<id>`, R_SHAPE). The rest of the image runs.
    pub fn left_out(&self) -> &BTreeMap<String, Refusal> {
        &self.left_out
    }

    /// Why the image runs no `what` called `id`: the refusal that left it out, or that the image has none.
    pub(crate) fn absent(&self, id: &str, code: &'static str, what: &str) -> Refusal {
        self.left_out.get(id).cloned().unwrap_or_else(|| Refusal::new(code, format!("no {what} {id} in the image")))
    }

    /// The members, steps and wires a frame runs: a script's, or a machine's nodes and wires with its actions as steps.
    fn body(&self, owner: &str) -> &Script {
        self.scripts.get(owner).unwrap_or_else(|| &self.machines[owner].body)
    }

    pub fn programs(&self) -> impl Iterator<Item = &str> {
        self.programs.keys().map(String::as_str)
    }
    pub fn scripts(&self) -> impl Iterator<Item = &str> {
        self.scripts.keys().map(String::as_str)
    }
    /// A script's trigger steps, by id.
    pub fn triggers(&self, script: &str) -> Vec<&str> {
        self.scripts.get(script).map_or(vec![], |sc| sc.members.iter().filter(|m| self.capsules[*m].op["name"] == "trigger").map(String::as_str).collect())
    }
    /// Whether a trigger step is a timer trigger, whose run the host starts when its timer comes due (goal 28d).
    pub fn wakes_on_timer(&self, trigger: &str) -> bool {
        self.capsules.get(trigger).is_some_and(|c| c.op["name"] == "trigger" && c.op["on"] == "timer")
    }
    /// The ports the image resolved for a capsule.
    pub fn ports(&self, capsule: &str) -> &[Port] {
        self.capsules.get(capsule).map_or(&[], |c| c.ports.as_slice())
    }
    pub fn capsules(&self) -> impl Iterator<Item = &str> {
        self.capsules.keys().map(String::as_str)
    }
    /// How many wires a program has.
    pub fn wire_count(&self, program: &str) -> usize {
        self.programs.get(program).map_or(0, |p| p.wires.len())
    }
    /// The settings the image lists for a capsule: those its type turns off, locks or hides, or that have a value.
    pub fn listed_settings(&self, capsule: &str) -> Vec<&str> {
        entries(&self.json["capsules"][capsule]["settings"]).map(|(k, _)| k.as_str()).collect()
    }
    /// A text entry in the image's table for a locale.
    pub fn text(&self, locale: &str, key: &str) -> Option<&str> {
        self.json["text"][locale][key]["text"].as_str()
    }

    /// The world's value of a platform limit: platform.settings's own, else the catalogue default (REQ-0010 step 4).
    pub fn world_limit(&self, id: &str) -> Option<u64> {
        self.limits.get(id).copied()
    }
    /// platform.settings's own value of a limit, when it holds one.
    fn held_limit(&self, id: &str) -> Option<u64> {
        natural(&self.json["capsules"][PLATFORM]["settings"][id]["layers"]["own"]["value"])
    }
    /// A run budget for a capsule, as the compiler's limit() reads it (ARC-0007 point 5): the world's value combined
    /// with the capsule's own by the smaller (the larger floor for logic.min_period_ms); with no world value, the
    /// capsule's resolved value. `Off` when the capsule's type turns the setting off.
    pub(crate) fn budget(&self, capsule: &str, id: &str, stores: &dyn Stores) -> Result<Json, Refusal> {
        let resolved = self.setting(capsule, id, stores)?;
        let (value, layer) = match resolved {
            Resolved::Value { value, layer } => (value, layer),
            Resolved::Off => (self.settings[id]["default"].clone(), "catalogue_default"),
        };
        let Some(world) = self.held_limit(id) else { return Ok(value) };
        let declared = !matches!(layer, "catalogue_default" | "type_default");
        Ok(match natural(&value) {
            Some(own) if declared => json!(if id == "logic.min_period_ms" { own.max(world) } else { own.min(world) }),
            _ => json!(world),
        })
    }

    /// Resolves one setting of one capsule through its ordered layers: catalogue default, type default, own value,
    /// then the shared, personal and override stores as its scopes and policy allow; each later layer holding a value
    /// replaces the one below. An unlisted setting uses the image's package table or the shipped catalogue.
    pub fn setting(&self, capsule: &str, id: &str, stores: &dyn Stores) -> Result<Resolved, Refusal> {
        let c = self.json["capsules"].get(capsule).ok_or_else(|| Refusal::new("R_SETTING", format!("no capsule {capsule} in the image")))?;
        let package = self.json["settings"].get(id);
        let def = package.map(|entry| &entry["definition"]).or_else(|| self.settings.get(id));
        let layers: Vec<(&'static str, Json)> = match c["settings"].get(id) {
            Some(listed) if listed["policy"] == "off" => return Ok(Resolved::Off),
            Some(listed) => LAYERS.iter().map(|l| (*l, listed["layers"][*l].clone())).collect(),
            None if package.is_some() => LAYERS.iter().map(|l| (*l, package.unwrap()["layers"][*l].clone())).collect(),
            None => {
                let def = def.ok_or_else(|| Refusal::new("R_SETTING", format!("{id} is neither listed for {capsule} nor in the shipped setting catalogue")))?;
                let scopes = list(&def["scopes"]);
                let shared = ["system", "shared", "locale"].into_iter().find(|x| scopes.iter().any(|y| y == x));
                vec![
                    ("catalogue_default", json!({"value": def["default"]})),
                    ("shared", shared.map_or(Json::Null, |x| json!({"store": x}))),
                    ("personal", if scopes.iter().any(|y| y == "personal") { json!({"store": "personal"}) } else { Json::Null }),
                    ("global_override", json!({"store": "override"})),
                ]
            }
        };
        let mut resolved = None;
        for (layer, held) in layers {
            let (value, stored) = match (held.get("value"), held["store"].as_str()) {
                (Some(v), _) => (Some(v.clone()), false),
                (None, Some(store)) => (stores.value(store, capsule, id), true),
                _ => (None, false),
            };
            if let Some(v) = value {
                let bad = |why: String| Refusal::new("R_SETTING", format!("{capsule} {id} {layer} value: {why}"));
                match def {
                    // Every layer's value crosses the boundary, a stored one from the host included.
                    Some(d) => match admit(&d["value_type"], &Input::Json(v.clone())) {
                        Runtime::Known(_) => {}
                        Runtime::Error { code, reason } => return Err(Refusal { value_code: Some(code.clone()), ..bad(format!("{code}: {reason}")) }),
                        Runtime::Unknown(reason) => return Err(bad(reason)),
                    },
                    // Legacy images can list a package setting without carrying its definition.
                    None if stored => return Err(bad("its value type isn't in the image, so a stored value can't be checked".into())),
                    None => {}
                }
                resolved = Some(Resolved::Value { value: v, layer });
            }
        }
        resolved.ok_or_else(|| Refusal::new("R_SETTING", format!("{capsule} {id} has no value in any layer")))
    }

    /// A capsule's token (goal 15, decision capsule_signals): the SHA-256 of the canonical JSON of its resolved state.
    /// That is its compiled content (its entry with the settings table aside, and the program, script and machine it
    /// owns) and every setting it has after all layers: those it lists, the image's package settings and the shipped
    /// catalogue's. So a value under a higher layer that holds one leaves the token alone, and a setting that can't be
    /// resolved counts as its refusal. A confidential setting (the image's confidential_settings) counts as hidden,
    /// as a trace records it, so no value of it reaches the token and equal tokens can't tell its values apart
    /// (goal 17, REQ-0051). Nothing is kept: the running app holds the token.
    pub fn token(&self, capsule: &str, stores: &dyn Stores) -> Result<String, Refusal> {
        let entry = self.json["capsules"].get(capsule).ok_or_else(|| self.absent(capsule, "R_CAPSULE", "capsule"))?;
        let mut content = entry.clone();
        if let Some(fields) = content.as_object_mut() {
            fields.remove("settings");
        }
        let mut ids: BTreeSet<&str> = self.settings.keys().map(String::as_str).collect();
        ids.extend(entries(&self.json["settings"]).map(|(k, _)| k.as_str()));
        ids.extend(entries(&entry["settings"]).map(|(k, _)| k.as_str()));
        let hidden = |id: &str| self.json["confidential_settings"].as_array().is_some_and(|ids| ids.iter().any(|h| h == id));
        let settings: serde_json::Map<String, Json> = ids.into_iter().map(|id| {
            if hidden(id) {
                return (id.to_string(), json!({"secret": true}));
            }
            let resolved = match self.setting(capsule, id, stores) {
                Ok(Resolved::Off) => json!({"off": true}),
                Ok(Resolved::Value { value, .. }) => json!({"value": value}),
                Err(refusal) => json!({"refused": refusal.code}),
            };
            (id.to_string(), resolved)
        }).collect();
        let owned = |table: &str| self.json[table].get(capsule).cloned().unwrap_or(Json::Null);
        Ok(capsule_compiler::canonical_digest(&json!({
            "capsule": content, "program": owned("programs"), "script": owned("scripts"), "machine": owned("machines"),
            "settings": settings,
        })))
    }
}

#[cfg(test)]
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod package_setting_world;
#[cfg(test)]
mod package_setting_tests {
    use super::*;
    #[test]
    fn package_only_typed_defaults_keep_the_schema_digest() {
        let mut docs = package_setting_world::world(&["rule-minimum","text.en-GB"]);
        let core = &mut docs.iter_mut().find(|(_,d)| d["schema"] == "capsuleer/core@1").unwrap().1;
        for c in core["capsules"].as_array_mut().unwrap() { c.as_object_mut().unwrap().remove("values"); }
        package_setting_world::capsule_mut(&mut docs,"monitor.damp.minimum").as_object_mut().unwrap().remove("home");
        docs.push(("typed-package".into(),json!({"schema":"capsuleer/package@1","name":"typedprobe","version":"1.0.0",
            "publisher":"test","requires":{"schema_versions":{},"renderers":[]},"settings":[{
                "id":"interaction.typedprobe.keys","group":"interaction","value_type":{"kind":"keymap"},
                "default":{"bindings":[]},"scopes":["personal"],"label_key":"capsule.monitor.damp.minimum.title","since":1}]})));
        let bytes = package_setting_world::emit(&docs).unwrap();
        Image::load(&bytes).unwrap();
    }
    #[test]
    fn emitted_package_setting_defaults_reach_the_bound_input() {
        let bytes = capsule_compiler::emit(&capsule_compiler::Options::default()).unwrap();
        let image = Image::load(&bytes).unwrap();
        let capsule = "observability.program.setting";
        let setting = "content.observability.confidential";
        assert!(!image.listed_settings(capsule).contains(&setting));
        assert_eq!(image.setting(capsule,setting,&Inputs::new()).unwrap(),
            Resolved::Value { value:json!(false),layer:"catalogue_default" });
        let result = Session::new(&image,"en-GB").evaluate("observability.program",&Inputs::new()).unwrap();
        assert_eq!(result.value(capsule,"out").unwrap().to_json(),json!({"state":"known","value":false}));
        let stored = Inputs::new().stored("shared",capsule,setting,json!(true));
        assert_eq!(image.setting(capsule,setting,&stored).unwrap(),Resolved::Value { value:json!(true),layer:"shared" });
        assert!(image.setting(capsule,setting,&Inputs::new().stored("shared",capsule,setting,json!("bad"))).is_err());
        // Personal scope is closed for this package setting.
        assert_eq!(image.setting(capsule,setting,&Inputs::new().stored("personal",capsule,setting,json!(true))).unwrap(),
            Resolved::Value { value:json!(false),layer:"catalogue_default" });
    }
}

/// A resolved setting: off for this capsule, or a value and the layer it came from.
#[derive(Clone, Debug, PartialEq)]
pub enum Resolved {
    Off,
    Value { value: Json, layer: &'static str },
}

/// Where stored setting layers come from: the system, shared or locale store, the personal store and the override.
pub trait Stores {
    fn value(&self, store: &str, capsule: &str, setting: &str) -> Option<Json>;
}

/// A value the host gives: written JSON, read by the port's type, or a run-time value, checked against it.
#[derive(Clone, Debug, PartialEq)]
pub enum Input {
    Json(Json),
    Value(Runtime),
}

/// Everything a host gives one evaluation.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Inputs {
    at: Option<i64>,
    clock: Vec<i64>,
    events: Vec<(String, i64, Json)>,
    completions: Vec<(String, i64, Json)>,
    ports: BTreeMap<PortKey, Input>,
    state: BTreeMap<PortKey, Json>,
    stored: BTreeMap<(String, String, String), Json>,
    /// The content of each file the person picked that the run may read, by the SHA-256 of its bytes (goal 28e).
    files: BTreeMap<String, String>,
    /// How far the host's recording reaches (BRN-0130): a live run's host time, so a wait reads no event before it as
    /// missing and times out only once it has passed.
    until: Option<i64>,
    trace: bool,
    /// Measurement only (src/measure.rs): no step, time, value or memory budget.
    #[cfg(feature = "measure")]
    unbudgeted: bool,
}
impl Inputs {
    /// Whether the run has no step, time, value or memory budget: only a measurement build's harness asks for that.
    pub(crate) fn budgeted(&self) -> bool {
        #[cfg(feature = "measure")]
        return !self.unbudgeted;
        #[cfg(not(feature = "measure"))]
        true
    }
}
impl Inputs {
    pub fn new() -> Self {
        Self::default()
    }
    /// Keep each step the run takes, so its trace can be written ([`ScriptRun::trace`]). Off unless asked, since a
    /// trace copies every value a step reads and gives.
    pub fn traced(mut self) -> Self {
        self.trace = true;
        self
    }
    /// The run's recorded time, in ms since 1970; without one, clock and the time-keeping ops give unknown.
    pub fn at(mut self, ms: i64) -> Self {
        self.at = Some(ms);
        self
    }
    /// A script run's recorded clock after its start (`at`): the time each executed step reads, in order; once they
    /// run out, the last. A host records them as the run goes, and a replay passes the same readings back, so a time
    /// budget overruns in the same place. Without them every step reads the start.
    pub fn clock(mut self, readings: impl IntoIterator<Item = i64>) -> Self {
        self.clock = readings.into_iter().collect();
        self
    }
    /// A recorded event, with its absolute timestamp and an object of catalogued payload ports. Events are
    /// ordered by timestamp; each event can satisfy at most one wait in a run.
    pub fn recorded_event(mut self, event: &str, at: i64, payload: Json) -> Self {
        self.events.push((event.into(), at, payload));
        self
    }
    /// A host effect completion, with its absolute timestamp and an object of action output ports. Repeated
    /// executions of a step consume separate completions, in timestamp order.
    pub fn effect_completed(mut self, step: &str, at: i64, outputs: Json) -> Self {
        self.completions.push((step.into(), at, outputs));
        self
    }
    /// The host's time the recording reaches (BRN-0130): every event and completion up to it is recorded, so a wait
    /// with nothing by then has none, and one whose deadline is before it has timed out.
    pub fn recorded_until(mut self, ms: i64) -> Self {
        self.until = Some(ms);
        self
    }
    /// A value for a bound port, an input op's out, a variable's value or a program's interface input.
    pub fn json(mut self, capsule: &str, port: &str, value: Json) -> Self {
        self.ports.insert((capsule.into(), port.into()), Input::Json(value));
        self
    }
    pub fn value(mut self, capsule: &str, port: &str, value: Runtime) -> Self {
        self.ports.insert((capsule.into(), port.into()), Input::Value(value));
        self
    }
    /// A capsule's current state field, in place of its declared default.
    pub fn state(mut self, capsule: &str, field: &str, value: Json) -> Self {
        self.state.insert((capsule.into(), field.into()), value);
        self
    }
    /// The content of a file the person picked, which csv_read reads through a handle with its hash (goal 28e). The
    /// host gives only the files the person picked; the run records them with its other inputs, so a replay reads the
    /// same bytes.
    pub fn file(mut self, content: &str) -> Self {
        self.files.insert(capsule_compiler::content_hash(content.as_bytes()), content.into());
        self
    }
    /// A stored setting value in one store.
    pub fn stored(mut self, store: &str, capsule: &str, setting: &str, value: Json) -> Self {
        self.stored.insert((store.into(), capsule.into(), setting.into()), value);
        self
    }
    fn port(&self, capsule: &str, port: &str) -> Option<&Input> {
        self.ports.get(&(capsule.to_string(), port.to_string()))
    }
}
impl Stores for Inputs {
    fn value(&self, store: &str, capsule: &str, setting: &str) -> Option<Json> {
        self.stored.get(&(store.into(), capsule.into(), setting.into())).cloned()
    }
}

/// The boundary every value a host gives the runtime crosses: port values (interface inputs, input ops, bound ports,
/// variables), state fields, stored setting layers and the recorded time, as written JSON or as a built run-time
/// value. The whole value is checked against its declared type, with the compiler's schema checker for every shape a
/// schema owns, and a host's unknown or error against value-types' Runtime. JSON that doesn't parse and a malformed
/// value or wrapper are parse_failed; a known value of another kind, unit or range is refused - the mismatches the
/// compiler can't rule out. (The image itself is checked against the app-image schema in Image::load.)
fn admit(vt: &Json, input: &Input) -> Runtime {
    match input {
        Input::Json(j) => Value::parse(vt, j).map_or_else(|e| Runtime::error(value::PARSE_FAILED, e), Runtime::Known),
        Input::Value(Runtime::Known(v)) => match v.check(vt) {
            Ok(()) => Runtime::Known(v.clone()),
            Err(f) => Runtime::error(f.code, format!("doesn't match the declared type: {}", f.reason)),
        },
        // A host's unknown or error is value-types' Runtime: an error's code a Token and its reason not empty. One that
        // isn't is malformed, not passed on. Its reason is held within data.text_bytes's ceiling, as the runtime's own are.
        Input::Value(other) => match value::runtime_shape(other) {
            Ok(()) => match other {
                Runtime::Unknown(reason) => Runtime::unknown(reason.clone()),
                Runtime::Error { code, reason } => Runtime::error(code, reason.clone()),
                known => known.clone(),
            },
            Err(e) => Runtime::error(value::PARSE_FAILED, format!("not a run-time value: {e}")),
        },
    }
}

/// The recorded time crosses the boundary as a timestamp (0 to 2^53 - 1 ms since 1970), so the time-keeping ops'
/// differences between recorded times can't overflow; without a valid one nothing runs. A script run's clock readings
/// are timestamps too, and none is before the start or the reading before it: a recorded clock doesn't go back.
fn recorded_time(inputs: &Inputs) -> Result<(), Refusal> {
    let mut last = inputs.at;
    if last.is_none() && !inputs.clock.is_empty() {
        return Err(Refusal::new("R_TIME", "clock readings need the run's start time (at)"));
    }
    for t in inputs.at.iter().chain(&inputs.clock) {
        if let Runtime::Error { reason, .. } | Runtime::Unknown(reason) = admit(&json!({"kind": "timestamp"}), &Input::Json(json!(t))) {
            return Err(Refusal::new("R_TIME", format!("recorded time {t} is not a timestamp: {reason}")));
        }
        if last.is_some_and(|l| *t < l) {
            return Err(Refusal::new("R_TIME", format!("recorded time {t} is before the one recorded before it")));
        }
        last = Some(*t);
    }
    if let Some(until) = inputs.until {
        if inputs.at.is_none_or(|at| until < at) || !matches!(admit(&json!({"kind":"timestamp"}), &Input::Json(json!(until))), Runtime::Known(_)) {
            return Err(Refusal::new("R_TIME", "the recording's end (until) must be a timestamp at or after the run's start"));
        }
    }
    for records in [&inputs.events, &inputs.completions] {
        let mut last = inputs.at.ok_or_else(|| Refusal::new("R_TIME", "timed host inputs need the run's start time (at)"));
        for (_, at, _) in records {
            let previous = last?;
            if *at < previous || !matches!(admit(&json!({"kind":"timestamp"}), &Input::Json(json!(at))), Runtime::Known(_)) {
                return Err(Refusal::new("R_TIME", "timed host inputs must be ordered timestamps at or after the run's start"));
            }
            last = Ok(*at);
        }
    }
    Ok(())
}

/// A program's or script's interface inputs from the host, each checked against its port; unknown when not given.
fn interface(image: &Image, owner: &str, inputs: &Inputs) -> BTreeMap<String, Runtime> {
    image.capsules[owner]
        .ports
        .iter()
        .filter(|port| port.input)
        .map(|port| (port.name.clone(), inputs.port(owner, &port.name).map_or_else(|| Runtime::unknown(format!("interface input {} not given", port.name)), |i| admit(&port.value_type, i))))
        .collect()
}

/// An event an emit rule raised, with its payload inputs.
#[derive(Clone, Debug, PartialEq)]
pub struct Emit {
    pub capsule: String,
    pub event: String,
    pub payload: BTreeMap<String, Runtime>,
}

/// The result of evaluating one program.
#[derive(Clone, Debug, PartialEq)]
pub struct Evaluation {
    pub program: String,
    /// Every port of every node the program ran, keyed by (capsule, port).
    pub values: BTreeMap<PortKey, Runtime>,
    /// The program's interface outputs.
    pub outputs: BTreeMap<String, Runtime>,
    pub verdict: Option<Runtime>,
    pub emits: Vec<Emit>,
    /// The coded error a fail rule ended the run with.
    pub failure: Option<Runtime>,
    /// Nodes evaluated and wires read, components included.
    pub nodes: usize,
    pub wires: usize,
    /// Each of the program's own nodes as it was worked out, when the host asked for a trace (O1).
    traced: Option<Vec<trace::Traced>>,
}
impl Evaluation {
    /// The evaluation as a capsuleer/trace@1 document named `run_id`, redacted as the image's confidentiality labels
    /// say: the program's own nodes in evaluation order, each with the values wired into it, the values it gave, the
    /// code it failed with and the recorded time. A component's inner nodes are its own; the use that called it is
    /// recorded. Refused when the host didn't ask to trace ([`Inputs::traced`]) or the run id is malformed.
    pub fn trace(&self, image: &Image, run_id: &str) -> Result<Json, Refusal> {
        let Some(steps) = &self.traced else {
            return Err(Refusal::new("R_TRACE", "the evaluation wasn't traced: ask for it with Inputs::traced"));
        };
        trace::document(image, &self.program, steps, run_id)
    }
    /// Whether a secret could decide or reach any of the program's own nodes, by the image's labels: then its failure
    /// may say what its trace withholds, and a host shows neither.
    pub fn reached_secret(&self, image: &Image) -> bool {
        image.programs.get(&self.program).is_some_and(|p| p.order.iter().any(|id| trace::secret(image, id)))
    }
    pub fn value(&self, capsule: &str, port: &str) -> Option<&Runtime> {
        self.values.get(&(capsule.to_string(), port.to_string()))
    }
    pub fn to_json(&self) -> Json {
        let map = |m: &BTreeMap<String, Runtime>| Json::Object(m.iter().map(|(k, v)| (k.clone(), v.to_json())).collect());
        json!({
            "program": self.program,
            "values": Json::Object(self.values.iter().map(|((c, p), v)| (format!("{c}#{p}"), v.to_json())).collect()),
            "outputs": map(&self.outputs),
            "verdict": self.verdict.as_ref().map(Runtime::to_json),
            "emits": self.emits.iter().map(|e| json!({"capsule": e.capsule, "event": e.event, "payload": map(&e.payload)})).collect::<Vec<_>>(),
            "failure": self.failure.as_ref().map(Runtime::to_json),
            "nodes": self.nodes,
            "wires": self.wires,
        })
    }
}

#[derive(Default)]
struct Run {
    output_bytes: ByteOwners,
    ports: BTreeMap<PortKey, Runtime>,
    outputs: BTreeMap<String, Runtime>,
    emits: Vec<Emit>,
    failure: Option<(String, String)>,
}
#[derive(Default)]
struct Stats {
    nodes: usize,
    wires: usize,
    /// The program meter (BRN-0130, src/live.rs): the most nodes, and for a program the host evaluates, the most
    /// recorded time, an evaluation may take.
    meter: Option<live::Meter>,
}

/// The same argument expansion for a value use and a use in a script's flow.
fn call_arguments(c: &Capsule, component: &Capsule, ins: &Ins) -> Result<Vec<BTreeMap<String, Runtime>>, Runtime> {
    let ports: Vec<_> = component.ports.iter().filter(|p| p.input).collect();
    let one = |name: &str| ins.get(name).and_then(|v| v.first()).cloned();
    if c.op["each"] != true {
        return Ok(vec![ports.iter().filter_map(|p| Some((p.name.clone(), one(&p.name)?))).collect()]);
    }
    let mut lists = BTreeMap::new();
    for p in ports {
        match one(&p.name) {
            Some(Runtime::Known(Value::List(items))) => {
                for item in &items {
                    item.held(&p.value_type).map_err(|e| Runtime::error(e.code, format!("{}.{}: {}", s(&c.op["component"]), p.name, e.reason)))?;
                }
                lists.insert(p.name.clone(), items);
            }
            Some(Runtime::Known(v)) => return Err(Runtime::error(value::REFUSED, format!("{} must be a list with each, not {}", p.name, v.kind()))),
            Some(other) => return Err(other),
            None => {}
        }
    }
    let n = lists.values().next().map_or(0, Vec::len);
    if lists.values().any(|l| l.len() != n) {
        return Err(Runtime::error(value::REFUSED, "each's input lists differ in length"));
    }
    if !natural(&c.op["max_items"]).is_some_and(|max| n as u64 <= max) {
        return Err(Runtime::error(value::REFUSED, "each exceeds its declared max_items"));
    }
    Ok((0..n).map(|i| lists.iter().map(|(name, items)| (name.clone(), Runtime::Known(items[i].clone()))).collect()).collect())
}

fn call_outputs(c: &Capsule, component: &Capsule, runs: Vec<Outs>, failure: Option<(String, String)>) -> Outs {
    let mut outs = Outs::new();
    for (port, part) in [("error_code", 0), ("error_reason", 1)] {
        outs.insert(port.into(), failure.as_ref().map_or_else(|| Runtime::unknown("the component didn't fail"),
            |f| Runtime::Known(Value::Text(if part == 0 { f.0.clone() } else { value::reason_on(&c.ports, f.1.clone()) }))));
    }
    for p in component.ports.iter().filter(|p| !p.input) {
        let missing = || Runtime::unknown(format!("{} gave no {}", s(&c.op["component"]), p.name));
        let result = if c.op["each"] == true {
            runs.iter().map(|r| match r.get(&p.name) {
                Some(Runtime::Known(v)) => Ok(v.clone()),
                Some(other) => Err(other.clone()),
                None => Err(missing()),
            }).collect::<Result<Vec<_>, _>>().map_or_else(|r| r, |v| Runtime::Known(Value::List(v)))
        } else {
            runs.first().and_then(|r| r.get(&p.name)).cloned().unwrap_or_else(missing)
        };
        outs.insert(p.name.clone(), result);
    }
    outs
}

fn checked_outputs(c: &Capsule, id: &str, outs: &Outs) -> Outs {
    c.ports.iter().filter(|p| !p.input).map(|port| {
        let r = match outs.get(&port.name) {
            Some(Runtime::Known(v)) => match v.conforms(&port.value_type) {
                Ok(()) => Runtime::Known(v.clone()),
                Err(e) => Runtime::error(value::REFUSED, format!("{id}.{}: {e}", port.name)),
            },
            Some(other) => other.clone(),
            None => Runtime::unknown(format!("{id} gave no value on {}", port.name)),
        };
        (port.name.clone(), r)
    }).collect()
}

/// The variables a script run has set: each running script's locals (the innermost call last), the shared ones, and
/// the locals that outlast a run which calls that already returned set. Shared and outlasting values reach the Session
/// only when the run ends without an error.
#[derive(Default)]
struct Writes {
    locals: Vec<BTreeMap<String, Runtime>>,
    shared: BTreeMap<String, Runtime>,
    kept: BTreeMap<String, Runtime>,
    /// State fields the run wrote with state_set, by state_key; they apply when the run ends without an error.
    state: BTreeMap<String, Runtime>,
}

/// The lifetimes whose values the host keeps outside a Session (decision variable_lifetimes): session values for as long
/// as the app runs, which it carries into the Session that replaces one on the same page, and device, person and world
/// values across an app restart.
pub const LASTING: [&str; 4] = ["session", "device", "person", "world"];

/// Whether `id` is a variable whose value outlasts the run that set it: any lifetime but run (REQ-0040).
pub(crate) fn outlasts_run(image: &Image, id: &str) -> bool {
    image.capsules.get(id).is_some_and(|c| c.op["name"] == "variable" && c.op["lifetime"] != "run")
}

/// A value the Session holds for a session, device, person or world variable, for the host to store where its lifetime says.
/// A script's timer is one too, under the timer's id, with lifetime device: its next due time, or none once it has
/// stopped (a script's timer, see [`Session::lasting`]).
#[derive(Clone, Debug, PartialEq)]
pub struct Lasting<'s> {
    pub variable: &'s str,
    /// The machine instance a machine's local belongs to; None for a default instance and for every other variable.
    pub instance: Option<&'s str>,
    pub lifetime: &'s str,
    pub value: std::borrow::Cow<'s, Value>,
}

/// A script's timer keeps its next due time as a lasting value: a timestamp, or none once it has stopped.
fn timer_due_type() -> Json {
    json!({"kind": "optional", "of": {"kind": "timestamp"}})
}

/// A value the Session holds for a capsule's session, device or person state field, for the host to keep where its
/// lifetime says.
#[derive(Clone, Debug, PartialEq)]
pub struct HeldState {
    pub capsule: String,
    pub field: String,
    pub lifetime: String,
    pub value: Value,
}

/// Logical value ownership, independent of Rust clones and allocator layouts. Undo snapshots share these charges.
struct ValueBytes { size: u64, live: std::rc::Rc<std::cell::Cell<u64>> }
type ByteOwners = BTreeMap<String, Vec<std::rc::Rc<ValueBytes>>>;
#[derive(Default)]
struct ReadInputs { values: Ins, owners: ByteOwners }
impl ReadInputs {
    fn arguments(&self) -> ByteOwners {
        // Calls, returns and host requests take the first value of each port, as the op boundary does.
        self.owners.iter().filter(|(port,_)| self.values.get(*port).and_then(|values| values.first())
                .is_some_and(|value| matches!(value,Runtime::Known(_))))
            .map(|(port,held)| (port.clone(),held.first().cloned().into_iter().collect())).collect()
    }
}
impl Drop for ValueBytes {
    fn drop(&mut self) { self.live.set(self.live.get() - self.size); }
}
struct ByteBudget {
    value: u64,
    memory: u64,
    live: std::rc::Rc<std::cell::Cell<u64>>,
    slots: BTreeMap<String, std::rc::Rc<ValueBytes>>,
    failure: Option<(String, String)>,
}
impl ByteBudget {
    fn new(image: &Image, root: &str, inputs: &Inputs) -> Result<Self, Refusal> {
        let limit = |id: &str| -> Result<u64, Refusal> {
            natural(&image.budget(root,id,inputs)?).filter(|n| *n > 0).ok_or_else(|| Refusal::new("R_SETTING", format!("{root}: invalid {id}")))
        };
        #[cfg(feature = "measure")]
        crate::measure::start();
        if !inputs.budgeted() {
            return Ok(Self { value: u64::MAX, memory: u64::MAX, live: Default::default(), slots: BTreeMap::new(), failure: None });
        }
        Ok(Self { value: limit("logic.value_bytes")?, memory: limit("logic.memory_bytes")?,
            live: Default::default(), slots: BTreeMap::new(), failure: None })
    }
    /// The single admission boundary for reads and produced values. Only proven owners may be shared.
    /// A refused admission retains nothing, so recovery always retries this check.
    fn admit(&mut self, values: &Outs, aliases: ByteOwners, replacing: &[String]) -> Result<ByteOwners, (String,String)> {
        let mut sizes = vec![];
        for (port,r) in values {
            let size = match r { Runtime::Known(v) => value::encoded_len(v), _ => 0 };
            if size > self.value { return self.fail("value_size"); }
            let owner = aliases.get(port).filter(|held| held.len() == 1)
                .and_then(|held| held.first()).filter(|held| std::rc::Rc::ptr_eq(&held.live,&self.live)).cloned();
            sizes.push((port.clone(),size,owner));
        }
        let mut removed = BTreeMap::new();
        for held in replacing.iter().filter_map(|key| self.slots.get(key)) {
            let entry = removed.entry(std::rc::Rc::as_ptr(held) as usize).or_insert((held,0));
            entry.1 += 1;
        }
        let released: u64 = removed.values().filter(|(held,n)| std::rc::Rc::strong_count(held) == *n).map(|(held,_)| held.size).sum();
        let added: u64 = sizes.iter().filter(|(_,_,owner)| owner.is_none()).map(|(_,size,_)| *size).sum();
        #[cfg(feature = "measure")]
        crate::measure::admitted(self.live.get() - released + added, sizes.iter().map(|(_,size,_)| *size).max().unwrap_or(0));
        if self.live.get() - released + added > self.memory { return self.fail("memory_budget"); }
        Ok(sizes.into_iter().map(|(port,size,owner)| {
            let held = if size == 0 { vec![] } else { vec![owner.unwrap_or_else(|| {
                self.live.set(self.live.get() + size);
                std::rc::Rc::new(ValueBytes { size, live: self.live.clone() })
            })] };
            (port,held)
        }).collect())
    }
    fn publish_owned(&mut self, path: &str, id: &str, outs: &Outs, aliases: ByteOwners) -> Result<(), (String,String)> {
        let keys = outs.keys().map(|port| format!("{path}{id}#{port}")).collect::<Vec<_>>();
        let owners = self.admit(outs,aliases,&keys)?;
        for (port,held) in owners {
            let key = format!("{path}{id}#{port}");
            self.slots.remove(&key);
            if let Some(owner) = held.into_iter().next() { self.slots.insert(key,owner); }
        }
        Ok(())
    }
    fn publish(&mut self, path: &str, id: &str, outs: &Outs) -> Result<(), (String,String)> {
        self.publish_owned(path,id,outs,ByteOwners::new())
    }
    /// A component run under `path` has returned: its nodes' values are no longer live (issue 962). Its caller keeps
    /// what it gave back through the run's output owners, and an undo snapshot keeps what it pinned; emit payloads
    /// travel on with the run's emits, so they stay charged.
    fn release(&mut self, path: &str) {
        let ended: Vec<String> = self.slots.range(path.to_string()..).take_while(|(key,_)| key.starts_with(path))
            .filter(|(key,_)| !key.rsplit('/').next().is_some_and(|last| last.starts_with("@emit")))
            .map(|(key,_)| key.clone()).collect();
        for key in ended { self.slots.remove(&key); }
    }
    fn fail<T>(&mut self, code: &str) -> Result<T, (String,String)> {
        let error = (code.into(), format!("{code}: encoded byte limit exceeded"));
        self.failure = Some(error.clone());
        Err(error)
    }
}

// trace: IMP-0011 REQ-0037 TST-0022
#[cfg(test)]
mod byte_budget_tests {
    use super::*;

    #[test]
    fn admission_retries_refusals_and_never_reuses_another_runs_owner() {
        let make = |memory| ByteBudget { value: 32, memory, live: Default::default(), slots: BTreeMap::new(), failure: None };
        let values = Outs::from([("value".into(),Runtime::Known(Value::Text("abcdef".into())))]);
        let mut budget = make(7);
        for _ in 0..2 {
            assert_eq!(budget.admit(&values,ByteOwners::new(),&[]).err().unwrap().0,"memory_budget");
            assert_eq!(budget.live.get(),0);
        }
        budget.memory = 8;
        let owner = budget.admit(&values,ByteOwners::new(),&[]).unwrap();
        let shared = budget.admit(&values,owner.clone(),&[]).unwrap();
        assert_eq!(budget.live.get(),8,"a read shares its existing charge");
        let mut next = make(7);
        assert_eq!(next.admit(&values,shared,&[]).err().unwrap().0,"memory_budget");
        assert_eq!(next.live.get(),0);
        drop(owner);
        assert_eq!(budget.live.get(),0);
    }

    #[test]
    fn canonical_byte_lengths_normalise_numeric_spelling_inside_structured_values() {
        for (number,canonical) in [(0.0,"0"),(-0.0,"0"),(3.0,"3"),(1e-6,"0.000001"),
            (1e-7,"1e-7"),(1e21,"1e+21"),(-1.25e23,"-1.25e+23")] {
            let value = Value::Data { kind: "style".into(), value: json!({"value":[number]}) };
            assert_eq!(value::encoded_len(&value),format!("{{\"value\":[{canonical}]}}").len() as u64,"{number}");
        }
    }

    #[test]
    fn replaced_values_are_released_but_undo_snapshots_keep_old_values_live() {
        let mut budget = ByteBudget { value: 32, memory: 17, live: Default::default(), slots: BTreeMap::new(), failure: None };
        let port = |text: &str| Outs::from([("out".into(),Runtime::Known(Value::Text(text.into())))]);
        budget.publish("run/","source",&port("abcdef")).unwrap(); // eight bytes
        let undo = budget.slots["run/source#out"].clone();
        budget.publish("run/","source",&port("1234567")).unwrap(); // nine bytes, seventeen live
        assert_eq!(budget.live.get(),17);
        assert_eq!(budget.publish("run/","source",&port("12345678")).unwrap_err().0,"memory_budget");
        assert_eq!(budget.live.get(),17,"a rejected replacement adds nothing");
        drop(undo);
        budget.publish("run/","source",&port("12345678")).unwrap();
        assert_eq!(budget.live.get(),10,"the old value is no longer held by an undo snapshot");
    }
}

/// A Session's key for what a run wrote: its kind (state, previous, shared, throttle, machine) and its own key.
pub(crate) fn taint_key(kind: &str, key: &str) -> String {
    format!("{kind}:{key}")
}
/// A state field's address in the Session: its capsule and field, without delimiter collisions.
pub(crate) fn state_key(capsule: &str, field: &str) -> String {
    json!([capsule, field]).to_string()
}

/// Evaluates programs and runs scripts of one image; stateful ops and stateful destinations keep their values between
/// evaluations, and shared variables the values script runs set.
pub struct Session<'a> {
    image: &'a Image,
    locale: String,
    state: BTreeMap<String, State>,
    previous: BTreeMap<String, Runtime>,
    shared: BTreeMap<String, Runtime>,
    /// Script and program locals that outlast a run (machines' instances keep their own): what the last run that set
    /// each one left, else the host's value for a session, device, person or world one.
    kept: BTreeMap<String, Runtime>,
    /// The host's values for machines' session, device, person and world locals, by variable and instance: an instance starts
    /// from them.
    seeded: BTreeMap<(String, Option<String>), Runtime>,
    /// Capsules' state fields that outlast a run, by state_key: what the last run that wrote each one with state_set left,
    /// else the host's value for a session, device or person one.
    pub(crate) state_held: BTreeMap<String, Runtime>,
    writes: Option<Writes>,
    queue: Option<queue::Queue>,
    bytes: Option<ByteBudget>,
    /// Each started (machine, instance) pair's state and locals; None is the default instance.
    machines: BTreeMap<(String, Option<String>), machine::Current>,
    throttle_windows: BTreeMap<String, i64>,
    /// Each rate-limited action's recorded times in this Session, oldest first, within its last per_ms (J5).
    rate_windows: BTreeMap<String, Vec<i64>>,
    test: Option<Box<test::Test>>,
    /// The shared variables and machine instances that script and machine runs a secret decided left behind or could
    /// have written (REQ-0037), by taint_key. A run that reads one is decided by it too. (Op state, earlier values and
    /// throttle windows are marked by path, in tainted_under.)
    tainted: BTreeSet<String>,
    /// Paths under which a run that a secret decided may have written, by taint_key of kind and path: every op state,
    /// earlier value and throttle window below one is tainted for the rest of the Session, since a secret can decide
    /// what a run doesn't write as much as what it does.
    tainted_under: BTreeSet<String>,
    /// What the run in progress has written, by taint_key.
    wrote: BTreeSet<String>,
    /// Whether the run in progress passed a step or rule a secret decides or reached, or read something tainted.
    crossed: std::cell::Cell<bool>,
    /// Content csv_write made in the run under way, by hash (goal 28e); the run hands it on in ScriptRun::files.
    made_files: BTreeMap<String, String>,
    /// The max_effects budgets an emit worked out now counts against: each script frame around it (its own and its
    /// callers') and each program being evaluated, outermost first. An emit over any of them is refused.
    emit_budgets: Vec<std::rc::Rc<script::EffectBudget>>,
    /// The traced program evaluation's nodes so far, while one is under way (O1).
    traced: Option<Vec<trace::Traced>>,
    /// Live runs and how the run under way waits or is cancelled (BRN-0130, src/live.rs).
    live: live::Live,
}
impl<'a> Session<'a> {
    pub fn new(image: &'a Image, locale: &str) -> Self {
        Self { image, locale: locale.into(), state: BTreeMap::new(), previous: BTreeMap::new(), shared: BTreeMap::new(), kept: BTreeMap::new(), seeded: BTreeMap::new(), state_held: BTreeMap::new(), writes: None, queue: None, bytes: None, machines: BTreeMap::new(), throttle_windows: BTreeMap::new(), rate_windows: BTreeMap::new(), test: None,
            tainted: BTreeSet::new(), tainted_under: BTreeSet::new(), wrote: BTreeSet::new(), crossed: std::cell::Cell::new(false), made_files: BTreeMap::new(), emit_budgets: vec![], traced: None, live: live::Live::default() }
    }

    /// The run in progress reads `key` of `kind`: when a run that a secret decided left it, so is this one.
    fn peek(&self, kind: &str, key: &str) {
        if self.marked(kind, key) {
            self.crossed.set(true);
        }
    }
    /// Whether a run that a secret decided left `key` of `kind` behind, or may have written it.
    pub(crate) fn marked(&self, kind: &str, key: &str) -> bool {
        if self.tainted.is_empty() && self.tainted_under.is_empty() { return false; }
        let key = taint_key(kind, key);
        self.tainted.contains(&key) || self.under(&key)
    }
    /// Whether a key lies below a path a run that a secret decided may have written under.
    fn under(&self, key: &str) -> bool {
        self.tainted_under.iter().any(|path| key.starts_with(path.as_str()))
    }
    /// What a run of `owner` could set that a later run reads, by taint_key: the shared variables, and the locals that
    /// outlast a run, of a set step in it or in a script it uses, at any depth.
    fn could_set(&self, owner: &str) -> BTreeSet<String> {
        let (mut found, mut seen, mut next) = (BTreeSet::new(), BTreeSet::new(), vec![owner.to_string()]);
        while let Some(owner) = next.pop() {
            if !seen.insert(owner.clone()) || !(self.image.scripts.contains_key(&owner) || self.image.machines.contains_key(&owner)) { continue; }
            for id in &self.image.body(&owner).members {
                let Some(c) = self.image.capsules.get(id) else { continue };
                match c.op["name"].as_str() {
                    Some("set") => {
                        let variable = c.op["variable"].as_str().unwrap_or_default();
                        if self.image.capsules.get(variable).is_some_and(|v| v.op["audience"] == "shared") { found.insert(taint_key("shared", variable)); }
                        else if outlasts_run(self.image, variable) { found.insert(taint_key("kept", variable)); }
                    }
                    Some("state_set") => { found.insert(taint_key("statefield", &state_key(s(&c.op["capsule"]), s(&c.op["field"])))); }
                    Some("use") => next.push(c.op["component"].as_str().unwrap_or_default().to_string()),
                    _ => {}
                }
            }
        }
        found
    }
    /// The run in progress writes `key` of `kind`: a shared variable or a machine instance. (Op state, earlier values
    /// and throttle windows are marked by the run's path instead: see `settle`.)
    fn touch(&mut self, kind: &str, key: &str) {
        self.wrote.insert(taint_key(kind, key));
    }
    /// A script or machine run starts with nothing written. It is decided by a secret from the start when a run that a
    /// secret decided started it, directly or through others (its causal chain).
    pub(crate) fn start_taint(&mut self) {
        self.wrote.clear();
        self.crossed.set(self.chain_tainted());
    }
    /// A script or machine run of `owner` ends; `root` is its frame path. One that a secret decided taints what it
    /// wrote, what it would have written had it ended another way (`unwritten`: a machine instance it didn't start),
    /// everything it could have written on a way the secret didn't send it (each op state, earlier value and throttle
    /// window below `root`, and each shared variable `owner` could set, which covers a shared write it didn't commit)
    /// and the runs it started. Any other run's writes rest on public values alone, so they are public again. Gives
    /// whether a secret decided the run.
    pub(crate) fn settle(&mut self, unwritten: Vec<String>, root: &str, owner: &str) -> bool {
        let wrote = std::mem::take(&mut self.wrote);
        let crossed = self.crossed.get();
        if crossed {
            self.tainted.extend(wrote);
            self.tainted.extend(unwritten);
            for kind in ["state", "previous", "throttle"] {
                self.tainted_under.insert(taint_key(kind, root));
            }
            let could = self.could_set(owner);
            self.tainted.extend(could);
            self.taint_chain();
        } else {
            for key in &wrote {
                self.tainted.remove(key);
            }
        }
        crossed
    }
    /// A program node reads a source's earlier value when the node is a stateful destination or the source has no
    /// value in this evaluation.
    fn peek_previous(&self, path: &str, program: &str, run: &Run, from: &PortKey, delayed: bool) {
        if from.0 != program && (delayed || !run.ports.contains_key(from)) {
            self.peek("previous", &format!("{path}{}#{}", from.0, from.1));
        }
    }

    fn byte_values(&mut self, path: &str, id: &str, outs: &Outs) -> Result<(), (String,String)> {
        self.bytes.as_mut().map_or(Ok(()), |budget| budget.publish(path,id,outs))
    }
    fn byte_failure(&self) -> Option<(String,String)> { self.bytes.as_ref().and_then(|b| b.failure.clone()) }
    fn byte_owned(&mut self, values: &Outs, owners: ByteOwners) -> Result<ByteOwners,(String,String)> {
        self.bytes.as_mut().map_or(Ok(ByteOwners::new()), |budget| budget.admit(values,owners,&[]))
    }
    fn byte_read(&mut self, value: &Runtime, owners: Vec<std::rc::Rc<ValueBytes>>) -> Result<Vec<std::rc::Rc<ValueBytes>>,(String,String)> {
        let mut owned = self.byte_owned(&Outs::from([("value".into(),value.clone())]),ByteOwners::from([("value".into(),owners)]))?;
        Ok(owned.remove("value").unwrap_or_default())
    }
    fn byte_owner(&self, path: &str, id: &str, port: &str) -> Vec<std::rc::Rc<ValueBytes>> {
        self.bytes.as_ref().and_then(|budget| budget.slots.get(&format!("{path}{id}#{port}"))).cloned().into_iter().collect()
    }
    fn variable_owner(&self, path: &str, id: &str) -> Vec<std::rc::Rc<ValueBytes>> {
        // A shared read is the run's start snapshot, never its pending write (REQ-0037), so it takes a fresh charge
        // as before any set. A variable the image doesn't hold has no write to own: its read has already given refused.
        if self.image.capsules.get(id).is_some_and(|c| c.op["audience"] == "shared") { return vec![]; }
        self.byte_owner("",&format!("@write:{path}:{id}"),"value")
    }
    fn byte_publish(&mut self, path: &str, id: &str, values: &Outs, owners: ByteOwners) -> Result<(),(String,String)> {
        self.bytes.as_mut().map_or(Ok(()),|budget| budget.publish_owned(path,id,values,owners))
    }
    fn read_interface(&mut self, values: &Outs, owners: &mut ByteOwners, port: &str) -> Result<(Runtime,Vec<std::rc::Rc<ValueBytes>>),(String,String)> {
        let value = values.get(port).cloned().unwrap_or_else(|| Runtime::unknown(format!("interface input {port} not given")));
        let held = self.byte_read(&value,owners.get(port).cloned().unwrap_or_default())?;
        owners.insert(port.into(),held.clone());
        Ok((value,held))
    }
    fn read_bound(&mut self, c: &Capsule, id: &str, port: &Port, interface: &Outs, owners: &mut ByteOwners, inputs: &Inputs, path: &str) -> Result<Option<(Runtime,Vec<std::rc::Rc<ValueBytes>>)>,(String,String)> {
        let Some(value) = self.bound(c,id,port,interface,inputs) else { return Ok(None); };
        let binding = c.bindings.get(&port.name);
        let context = binding.filter(|(kind,target)| kind == "context" && interface.contains_key(target)).map(|(_,target)| target);
        let held = if self.test.is_some() { vec![] }
            else if let Some(target) = context { self.read_interface(interface,owners,target)?.1 }
            else if let Some((_,target)) = binding.filter(|(kind,_)| kind == "variable") {
                self.variable_owner(path,target)
            } else { vec![] };
        let held = self.byte_read(&value,held)?;
        Ok(Some((value,held)))
    }
    fn clear_byte_failure(&mut self) { if let Some(budget) = &mut self.bytes { budget.failure = None; } }

    /// A variable's declared lifetime (run, session, device, person or world); None for a capsule that isn't one.
    pub fn lifetime(&self, variable: &str) -> Option<&str> {
        self.image.capsules.get(variable).filter(|c| c.op["name"] == "variable").and_then(|c| c.op["lifetime"].as_str())
    }

    /// Gives a session, device, person or world variable the value the host kept for it, before the runs that read it
    /// (decision variable_lifetimes), or after runs, whose values for it it then replaces. A script's or program's own timer
    /// takes its next due time (a timestamp, or null for one that has stopped). A machine's local takes its instance (None, the default one); no other variable
    /// takes one. A capsule that isn't such a variable, an instance where none belongs, or a value its type refuses is
    /// refused.
    pub fn keep(&mut self, variable: &str, instance: Option<&str>, value: &Json) -> Result<(), Refusal> {
        let refuse = |reason: String| Refusal::new("R_KEPT", format!("kept value for {variable}: {reason}"));
        // A script's or program's timer takes the next due time the host kept for it, or none for one that has stopped.
        if let Some(script) = self.timer_owner(variable) {
            if instance.is_some() { return Err(refuse("only a machine's local belongs to an instance".into())); }
            let due = match Value::parse(&timer_due_type(), value).map_err(refuse)? {
                Value::Optional(Some(due)) => match *due { Value::Timestamp(t) => Some(t), _ => None },
                _ => None,
            };
            self.state.insert(format!("{script}/{variable}"), State::Timer(due));
            return Ok(());
        }
        let c = self.image.capsules.get(variable).filter(|c| c.op["name"] == "variable")
            .ok_or_else(|| refuse("not a variable in the image".into()))?;
        let lifetime = c.op["lifetime"].as_str().unwrap_or_default();
        if !LASTING.contains(&lifetime) {
            return Err(refuse(format!("its lifetime is {lifetime}, and the host keeps only session, device, person and world values")));
        }
        let value = Runtime::Known(Value::parse(&c.op["value_type"], value).map_err(refuse)?);
        let shared = c.op["audience"] == "shared";
        let machine = if shared { None } else {
            self.image.machines.iter().find(|(_, m)| m.body.members.iter().any(|n| n == variable)).map(|(id, _)| id.clone())
        };
        match machine {
            Some(machine) => {
                let instance = instance.map(str::to_string);
                if let Some(current) = self.machines.get_mut(&(machine, instance.clone())) {
                    current.locals.insert(variable.into(), value.clone());
                }
                self.seeded.insert((variable.into(), instance), value);
            }
            None if instance.is_some() => return Err(refuse("only a machine's local belongs to an instance".into())),
            None if shared => { self.shared.insert(variable.into(), value); }
            None => { self.kept.insert(variable.into(), value); }
        }
        Ok(())
    }

    /// Puts a session, device, person or world variable (a machine's local, in that instance) back to its declared value:
    /// the host holds none for it, because a reset removed it or the store refused it.
    pub fn forget_lasting(&mut self, variable: &str, instance: Option<&str>) {
        // A timer the host keeps nothing for has never started.
        if let Some(script) = self.timer_owner(variable) {
            if instance.is_none() { self.state.remove(&format!("{script}/{variable}")); }
            return;
        }
        let instance = instance.map(str::to_string);
        self.seeded.remove(&(variable.to_string(), instance.clone()));
        if instance.is_none() { self.shared.remove(variable); self.kept.remove(variable); }
        for ((_, i), current) in self.machines.iter_mut() { if *i == instance { current.locals.remove(variable); } }
    }

    /// The script or program that owns `timer`, when it is a timer rule one owns: the host keeps the state its runs or
    /// evaluations leave the timer under that owner's path.
    fn timer_owner(&self, timer: &str) -> Option<&str> {
        if self.image.capsules.get(timer).is_none_or(|c| c.op["name"] != "timer") { return None; }
        self.timers().find(|(_, t)| *t == timer).map(|(owner, _)| owner)
    }

    /// Each script's and program's own timer rules, with their owner.
    fn timers(&self) -> impl Iterator<Item = (&str, &str)> {
        let image = self.image;
        let scripts = image.scripts.iter().flat_map(|(id, sc)| sc.members.iter().map(move |m| (id.as_str(), m.as_str())));
        let programs = image.programs.iter().flat_map(|(id, p)| p.order.iter().map(move |m| (id.as_str(), m.as_str())));
        scripts.chain(programs).filter(move |(_, m)| image.capsules.get(*m).is_some_and(|c| c.op["name"] == "timer"))
    }

    /// Every known value this Session holds for a session, device, person or world variable, for the host to keep where its
    /// lifetime says: what runs committed, else what the host kept. Sorted by variable, then instance. With them, each
    /// timer a script's runs (a timer trigger's run included) or a program's evaluations have started, or the host kept,
    /// with lifetime device: its next due time, or none once it has stopped. The host keeps it on the device and wakes a
    /// script's timer triggers at that time, so a timer keeps its phase across Sessions and app restarts. (A timer in a
    /// script or program a use calls keeps its state under its caller, and isn't one.)
    pub fn lasting(&self) -> Vec<Lasting<'_>> {
        let mut found: BTreeMap<(&str, Option<&str>), Lasting> = BTreeMap::new();
        let held = self.seeded.iter().map(|((v, i), value)| (v.as_str(), i.as_deref(), value))
            .chain(self.shared.iter().chain(&self.kept).map(|(v, value)| (v.as_str(), None, value)))
            .chain(self.machines.iter().flat_map(|((_, i), current)| current.locals.iter().map(move |(v, value)| (v.as_str(), i.as_deref(), value))));
        for (variable, instance, value) in held {
            let Runtime::Known(value) = value else { continue };
            if let Some(lifetime) = self.lifetime(variable).filter(|l| LASTING.contains(l)) {
                found.insert((variable, instance), Lasting { variable, instance, lifetime, value: std::borrow::Cow::Borrowed(value) });
            }
        }
        for (owner, timer) in self.timers() {
            if let Some(State::Timer(due)) = self.state.get(&format!("{owner}/{timer}")) {
                let value = Value::Optional(due.map(|t| Box::new(Value::Timestamp(t))));
                found.insert((timer, None), Lasting { variable: timer, instance: None, lifetime: "device", value: std::borrow::Cow::Owned(value) });
            }
        }
        found.into_values().collect()
    }

    /// The value a script run of this Session last set on a shared variable.
    pub fn shared(&self, variable: &str) -> Option<&Runtime> {
        self.shared.get(variable)
    }

    /// Shared values committed by successful runs, for host inspection.
    pub fn shared_values(&self) -> &BTreeMap<String, Runtime> {
        &self.shared
    }

    pub fn evaluate(&mut self, program: &str, inputs: &Inputs) -> Result<Evaluation, Refusal> {
        let image = self.image;
        let p = image.programs.get(program).ok_or_else(|| image.absent(program, "R_PROGRAM", "program"))?;
        recorded_time(inputs)?;
        self.bytes = Some(ByteBudget::new(image,program,inputs)?);
        let interface = interface(image, program, inputs);
        let mut stats = Stats { meter: Some(live::Meter::new(self, program, inputs, true)?), ..Stats::default() };
        let path = format!("{program}/");
        self.traced = inputs.trace.then(Vec::new);
        let run = match self.byte_owned(&interface,ByteOwners::new()) {
            Ok(mut owners) => self.program(program, &path, &interface, &mut owners, inputs, &mut vec![program.to_string()], &mut stats),
            Err(error) => Run { failure: Some(error), ..Run::default() },
        };
        self.bytes = None;
        let failure = run.failure.map(|(code, reason)| Runtime::error(&code, reason));
        let verdict = p.verdict.as_ref().map(|key| {
            failure.clone().or_else(|| run.ports.get(key).or_else(|| (key.0 == program).then(|| run.outputs.get(&key.1)).flatten()).cloned()).unwrap_or_else(|| Runtime::unknown("the verdict port has no value"))
        });
        let traced = self.traced.take();
        Ok(Evaluation { program: program.into(), values: run.ports, outputs: run.outputs, verdict, emits: run.emits, failure, nodes: stats.nodes, wires: stats.wires, traced })
    }

    fn program(&mut self, program: &str, path: &str, interface: &BTreeMap<String, Runtime>, interface_bytes: &mut ByteOwners, inputs: &Inputs, stack: &mut Vec<String>, stats: &mut Stats) -> Run {
        let image = self.image;
        let p = &image.programs[program];
        // A program's own max_effects (none declared is zero) bounds its emits, its components' included.
        self.emit_budgets.push(std::rc::Rc::new(script::EffectBudget::new(program, natural(&image.capsules[program].op["max_effects"]).unwrap_or(0))));
        let run = self.program_nodes(program, p, path, interface, interface_bytes, inputs, stack, stats);
        self.emit_budgets.pop();
        run
    }

    #[allow(clippy::too_many_arguments)]
    fn program_nodes(&mut self, program: &str, p: &Program, path: &str, interface: &BTreeMap<String, Runtime>, interface_bytes: &mut ByteOwners, inputs: &Inputs, stack: &mut Vec<String>, stats: &mut Stats) -> Run {
        let image = self.image;
        let mut run = Run::default();
        if self.chain_exhausted() {
            run.failure = Some((queue::CHAIN_BUDGET.into(), queue::CHAIN_REASON.into()));
            return run;
        }
        // A stateful destination reads every wired source from the previous evaluation, whether or not the source has
        // run yet in this one: the compiler drops those wires from the order and breaks ties by capsule id, so reading
        // this evaluation's value when there is one would make results depend on ids. Its state then changes only with
        // that snapshot, and the snapshot is replaced after the whole run. Any other node's sources ran before it.
        let read = |run: &Run, previous: &BTreeMap<String, Runtime>, from: &PortKey, delayed: bool| -> Runtime {
            if from.0 == program {
                interface.get(&from.1).cloned().unwrap_or_else(|| Runtime::unknown(format!("interface input {} not given", from.1)))
            } else if let Some(v) = run.ports.get(from).filter(|_| !delayed) {
                v.clone()
            } else {
                previous.get(&format!("{path}{}#{}", from.0, from.1)).cloned().unwrap_or_else(|| Runtime::unknown(format!("{}.{} has no earlier value", from.0, from.1)))
            }
        };
        'nodes: for id in &p.order {
            if !self.chain_step() {
                run.failure = Some((queue::CHAIN_BUDGET.into(), queue::CHAIN_REASON.into()));
                self.test_producer_outcome(id,Some(queue::CHAIN_BUDGET));
                break;
            }
            if let Some((code, reason)) = stats.meter.as_ref().and_then(|meter| meter.over(stats.nodes, inputs)) {
                self.test_producer_outcome(id,Some(code));
                run.failure = Some((code.into(), reason));
                break;
            }
            let c = &image.capsules[id];
            let mut admitted = ReadInputs::default();
            for port in c.ports.iter().filter(|p| p.input) {
                let mut values = vec![];
                for w in p.wires.iter().filter(|w| w.to.0 == *id && w.to.1 == port.name) {
                    stats.wires += 1;
                    let value = read(&run, &self.previous, &w.from, c.stateful);
                    self.peek_previous(path, program, &run, &w.from, c.stateful);
                    let held = if w.from.0 == program {
                        self.read_interface(interface,interface_bytes,&w.from.1).map(|(_,held)| held)
                    } else {
                        let owner = if c.stateful { vec![] } else { self.byte_owner(path,&w.from.0,&w.from.1) };
                        self.byte_read(&value,owner)
                    };
                    match held {
                        Ok(held) => admitted.owners.entry(port.name.clone()).or_default().extend(held),
                        Err(error) => { self.test_producer_outcome(id,Some(&error.0)); run.failure = Some(error); break 'nodes; }
                    }
                    values.push(value);
                }
                if values.is_empty() || port.many {
                    match self.read_bound(c,id,port,interface,interface_bytes,inputs,path) {
                        Ok(Some((value,held))) => {
                            admitted.owners.entry(port.name.clone()).or_default().extend(held);
                            values.push(value);
                        }
                        Ok(None) => {}
                        Err(error) => { self.test_producer_outcome(id,Some(&error.0)); run.failure = Some(error); break 'nodes; }
                    }
                }
                if !values.is_empty() {
                    admitted.values.insert(port.name.clone(), values);
                }
            }
            stats.nodes += 1;
            self.queue_time(false, inputs, stats.nodes - 1);
            let (outs, mut failure) = self.node(id, &admitted, interface, interface_bytes, inputs, path, stack, stats, &mut run.emits);
            if self.chain_exhausted() {
                failure = Some((queue::CHAIN_BUDGET.into(), queue::CHAIN_REASON.into()));
            }
            self.test_producer_outcome(id,failure.as_ref().map(|(code,_)| code.as_str()));
            // The traced program's own nodes only: a component's are inside the use that called it.
            if stack.len() == 1 {
                if let Some(traced) = &mut self.traced {
                    traced.push(trace::Traced::node(id, p, &admitted.values, &outs, failure.as_ref().map(|(code,_)| code.as_str()), inputs.at));
                }
            }
            run.ports.extend(outs.into_iter().map(|(port, r)| ((id.clone(), port), r)));
            self.queue_checkpoint(false, stats.nodes);
            if failure.is_some() {
                // A fail rule ends the run; nothing after it is evaluated.
                run.failure = failure;
                break;
            }
        }
        for w in p.wires.iter().filter(|w| w.to.0 == program) {
            stats.wires += 1;
            let mut r = match &run.failure {
                Some((code, reason)) => Runtime::error(code, reason.clone()),
                None => {
                    self.peek_previous(path, program, &run, &w.from, false);
                    read(&run, &self.previous, &w.from, false)
                }
            };
            if run.failure.is_none() {
                let held = if w.from.0 == program {
                    self.read_interface(interface,interface_bytes,&w.from.1).map(|(_,held)| held)
                } else { self.byte_read(&r,self.byte_owner(path,&w.from.0,&w.from.1)) };
                match held {
                    Ok(held) => { run.output_bytes.insert(w.to.1.clone(),held); }
                    Err(error) => { r = Runtime::error(&error.0,error.1.clone()); run.failure = Some(error); }
                }
            }
            run.outputs.insert(w.to.1.clone(), r);
        }
        // Only a stateful destination reads an earlier value (see read above), so only its sources are kept for the
        // next evaluation: keeping every node's ports piled up each per-item run of a list op (issue 962).
        let read_later: BTreeMap<PortKey, Runtime> = p.wires.iter()
            .filter(|w| image.capsules.get(&w.to.0).is_some_and(|c| c.stateful))
            .filter_map(|w| run.ports.get(&w.from).map(|v| (w.from.clone(), v.clone()))).collect();
        self.remember(path, &read_later);
        run
    }

    fn remember(&mut self, path: &str, ports: &BTreeMap<PortKey, Runtime>) {
        for ((c, port), v) in ports {
            let key = format!("{path}{c}#{port}");
            self.previous.insert(key, v.clone());
        }
    }

    /// Works out one node of a program or script from its inputs, by its op (the capsule's own logic.op, else its
    /// type's, as Image::load resolved it): every output checked against its port, and the failure a fail rule raised.
    #[allow(clippy::too_many_arguments)]
    fn node(&mut self, id: &str, read: &ReadInputs, interface: &BTreeMap<String, Runtime>, interface_bytes: &mut ByteOwners, inputs: &Inputs, path: &str, stack: &mut Vec<String>, stats: &mut Stats, emits: &mut Vec<Emit>) -> (Outs, Option<(String, String)>) {
        let ins = &read.values;
        let image = self.image;
        let c = &image.capsules[id];
        let name = s(&c.op["name"]);
        let mut fx = Effects::default();
        let node = Node { id, revision: c.revision, op: &c.op, ports: &c.ports };
        let mut aliases = ByteOwners::new();
        let outs: Outs = match name {
            "" | "input" => c.ports.iter().filter(|p| !p.input).map(|port| {
                let value = match self.read_bound(c,id,port,interface,interface_bytes,inputs,path) {
                    Ok(Some((value,held))) => { aliases.insert(port.name.clone(),held); value }
                    Ok(None) => Runtime::unknown(format!("{id}.{} has no bound value",port.name)),
                    Err((code,reason)) => Runtime::error(&code,reason),
                };
                (port.name.clone(),value)
            }).collect(),
            // An input's output takes its declared setting or variable binding; the host gives it only when it has none.
            "variable" => {
                aliases.insert("value".into(),self.variable_owner(path,id));
                Outs::from([("value".to_string(), self.variable(id, inputs))])
            },
            "state_get" => Outs::from([("out".to_string(), self.state_field(s(&c.op["capsule"]), s(&c.op["field"]), inputs))]),
            "use" => {
                let (outputs,owners) = self.call(c, id, read, inputs, path, stack, stats, emits);
                aliases = owners;
                outputs
            },
            "map" | "filter" | "count" | "find_first" | "reduce" | "group" => self.list_op(c, id, read, inputs, path, stack, stats, emits),
            "program" | "script" | "state_machine" => c.ports.iter().filter(|p| !p.input).map(|port| (port.name.clone(), Runtime::unknown(format!("a {name} runs only through a use")))).collect(),
            _ => {
                let cx = Ctx { image, locale: &self.locale, at: inputs.at, files: &inputs.files };
                let key = format!("{path}{id}");
                self.peek("state", &key);
                let mut state = self.state.remove(&key);
                let outs = ops::apply(&node, ins, &mut state, &cx, &mut fx);
                if let Some(state) = state {
                    self.state.insert(key, state);
                }
                outs
            }
        };
        let outs = checked_outputs(c, id, &outs);
        // A callee's budget failure must survive the use's ordinary error ports and list-op error values.
        let checked = self.byte_failure().map_or_else(|| self.byte_publish(path,id,&outs,aliases),Err);
        let payloads = if checked.is_ok() { fx.emit.iter().enumerate().try_for_each(|(i,emit)|
            self.byte_publish(path,&format!("@emit{id}:{}",emits.len()+i),&emit.payload,read.arguments())) } else { Ok(()) };
        if let Some(error) = self.byte_failure().or_else(|| checked.err()).or_else(|| payloads.err()) {
            if let Some(budget) = &mut self.bytes {
                for port in outs.keys() { budget.slots.remove(&format!("{path}{id}#{port}")); }
                for (i,emit) in fx.emit.iter().enumerate() {
                    for port in emit.payload.keys() { budget.slots.remove(&format!("{path}@emit{id}:{}#{port}",emits.len()+i)); }
                }
            }
            let outs = c.ports.iter().filter(|p| !p.input).map(|p| (p.name.clone(), Runtime::error(&error.0,error.1.clone()))).collect();
            return (outs,Some(error));
        }
        if fx.emit.is_some() {
            if let Err(reason) = script::EffectBudget::charge(&self.emit_budgets) {
                let emit = fx.emit.take().unwrap();
                if let Some(budget) = &mut self.bytes {
                    for port in emit.payload.keys() { budget.slots.remove(&format!("{path}@emit{id}:{}#{port}",emits.len())); }
                }
                return (outs, Some((value::REFUSED.into(), reason)));
            }
        }
        if fx.emit.is_some() && self.test.is_some() {
            let emit = fx.emit.take().unwrap();
            if let Some(budget) = &mut self.bytes {
                for port in emit.payload.keys() { budget.slots.remove(&format!("{path}@emit{id}:{}#{port}",emits.len())); }
            }
            match self.test_response(id) {
                Ok(reply) => if let Err((code,reason)) = reply.result() { fx.failure = Some((code.into(),reason.into())); },
                Err(error) => fx.failure = Some(error),
            }
        }
        self.queue_emits(inputs, &fx.emit);
        emits.extend(fx.emit);
        self.made_files.extend(fx.made);
        (outs, fx.failure)
    }

    /// A port's value from its binding, or from the host when it has none. A context binding naming an input of the
    /// program's or script's interface reads it there, as the compiler connects it; other context comes from the host.
    fn bound(&mut self, c: &Capsule, id: &str, port: &Port, interface: &BTreeMap<String, Runtime>, inputs: &Inputs) -> Option<Runtime> {
        if c.bindings.contains_key(&port.name) {
            if let Some(test) = &mut self.test {
                return Some(test.snapshot(id,&port.name).as_ref().map_or_else(
                    || Runtime::error(value::REFUSED,format!("missing fixed binding snapshot for {id}#{}",port.name)),
                    |input| admit(&port.value_type,input)));
            }
        }
        let Some((kind, target)) = c.bindings.get(&port.name) else {
            return inputs.port(id, &port.name).map(|i| admit(&port.value_type, i));
        };
        Some(match kind.as_str() {
            "context" if interface.contains_key(target) => match &interface[target] {
                Runtime::Known(v) => match v.held(&port.value_type) {
                    Ok(()) => Runtime::Known(v.clone()),
                    Err(f) => Runtime::error(f.code, format!("doesn't match the declared type: {}", f.reason)),
                },
                other => other.clone(),
            },
            "setting" => match self.image.setting(id, target, inputs) {
                Ok(Resolved::Value { value, .. }) => admit(&port.value_type, &Input::Json(value)),
                Ok(Resolved::Off) => Runtime::unknown(format!("setting {target} is off for {id}")),
                Err(e) => Runtime::error(e.value_code.as_deref().unwrap_or(value::REFUSED), e.message),
            },
            "variable" => match self.variable(target, inputs) {
                // The variable's value already crossed the boundary (its lists' repeats checked as written); here it is
                // checked against this port's type.
                Runtime::Known(v) => match v.held(&port.value_type) {
                    Ok(()) => Runtime::Known(v),
                    Err(f) => Runtime::error(f.code, format!("doesn't match the declared type: {}", f.reason)),
                },
                other => other,
            },
            _ => inputs.port(id, &port.name).map_or_else(|| Runtime::unknown(format!("{kind} {target} has no value")), |i| admit(&port.value_type, i)),
        })
    }

    /// A variable's current value. In a script run a local variable holds what the run has set, else its starting value.
    /// A shared one reads the snapshot taken when the run started, never the run's own writes, which apply when it ends
    /// (REQ-0037): what an earlier run of this Session set, else the host's value, else its starting value. A local one
    /// that outlasts a run reads what this run set, else what an earlier run (or the host, for a session, device, person or world
    /// one) left, else its starting value (REQ-0040). Outside a script run a run-lifetime local one is the host's, else
    /// its starting value.
    fn variable(&self, id: &str, inputs: &Inputs) -> Runtime {
        let Some(c) = self.image.capsules.get(id).filter(|c| c.op["name"] == "variable") else {
            return Runtime::error(value::REFUSED, format!("{id} is not a variable in the image"));
        };
        let starting = || self.image.starting(id, inputs.at).map_or_else(|e| Runtime::error(value::PARSE_FAILED, e), Runtime::Known);
        let shared = c.op["audience"] == "shared";
        let outlasts = !shared && outlasts_run(self.image, id);
        let kept = || { self.peek("kept", id); self.kept.get(id).cloned() };
        if let Some(writes) = self.writes.as_ref().filter(|_| !shared) {
            return writes.locals.last().and_then(|l| l.get(id)).cloned()
                .or_else(|| if outlasts { writes.kept.get(id).cloned().or_else(kept) } else { None })
                .unwrap_or_else(starting);
        }
        if let Some(v) = if outlasts { kept() } else { None } {
            return v;
        }
        if shared {
            self.peek("shared", id);
        }
        if let Some(v) = self.shared.get(id).filter(|_| shared) {
            return v.clone();
        }
        match inputs.port(id, "value") {
            Some(i) => admit(&c.op["value_type"], i),
            None => starting(),
        }
    }

    /// A capsule's state field. A run reads a local field as its own working state, so it sees what it wrote with
    /// state_set; a shared one as it stood when the run started, as a shared variable is read (REQ-0037). Otherwise it is
    /// what the last run that wrote it left (one that outlasts a run), else what the host kept for it, else the host's
    /// current value, else its declared default.
    fn state_field(&self, capsule: &str, field: &str, inputs: &Inputs) -> Runtime {
        let Some(f) = self.state_declaration(capsule, field) else {
            return Runtime::error(value::REFUSED, format!("{capsule} declares no state field {field}"));
        };
        let key = state_key(capsule, field);
        if let Some(v) = self.writes.as_ref().filter(|_| f["audience"] == "local").and_then(|w| w.state.get(&key)) {
            return v.clone();
        }
        self.peek("statefield", &key);
        if let Some(v) = self.state_held.get(&key) {
            return v.clone();
        }
        let v = inputs.state.get(&(capsule.to_string(), field.to_string())).unwrap_or(&f["default"]);
        admit(&f["value_type"], &Input::Json(v.clone()))
    }

    /// A state field's declaration, if `capsule` declares `field`.
    pub(crate) fn state_declaration(&self, capsule: &str, field: &str) -> Option<&'a Json> {
        Some(&self.image.json["capsules"][capsule]["declaration"]["state_fields"][field]).filter(|f| f.is_object())
    }

    /// Commits a successful run's state_set writes: each that outlasts a run is held for later runs and the host
    /// ([`Session::held_state`]); a run-lifetime one ends with its run. Gives the fields written, by state_key.
    pub(crate) fn commit_state(&mut self, written: BTreeMap<String, Runtime>) -> Vec<String> {
        let mut changed = vec![];
        for (key, value) in written {
            let Ok((capsule, field)) = serde_json::from_str::<(String, String)>(&key) else { continue };
            if self.state_declaration(&capsule, &field).is_some_and(|f| f["lifetime"] != "run") {
                self.touch("statefield", &key);
                self.state_held.insert(key.clone(), value);
            }
            changed.push(key);
        }
        changed
    }

    /// Gives a capsule's session, device or person state field the value the host kept for it, before the runs that read
    /// it, or after runs, whose value for it it then replaces (decision variable_lifetimes). A field the capsule doesn't
    /// declare, a run or world one (the store keeps person state only, so capc refuses a state_set of a world one), or a
    /// value its type refuses is refused.
    pub fn keep_state(&mut self, capsule: &str, field: &str, value: &Json) -> Result<(), Refusal> {
        let refuse = |reason: String| Refusal::new("R_KEPT", format!("kept value for {capsule}.{field}: {reason}"));
        let f = self.state_declaration(capsule, field).ok_or_else(|| refuse("not a state field in the image".into()))?;
        let lifetime = f["lifetime"].as_str().unwrap_or_default();
        if !["session", "device", "person"].contains(&lifetime) {
            return Err(refuse(format!("its lifetime is {lifetime}, and the host keeps only session, device and person state")));
        }
        let value = Runtime::Known(Value::parse(&f["value_type"], value).map_err(refuse)?);
        self.state_held.insert(state_key(capsule, field), value);
        Ok(())
    }

    /// Puts a state field back to the host's current value or its default: the host holds none for it.
    pub fn forget_state(&mut self, capsule: &str, field: &str) {
        self.state_held.remove(&state_key(capsule, field));
    }

    /// Every known value this Session holds for a session, device or person state field, for the host to keep where its
    /// lifetime says: what runs committed, else what the host kept. Sorted by capsule, then field.
    pub fn held_state(&self) -> Vec<HeldState> {
        self.state_held.iter().filter_map(|(key, value)| {
            let Runtime::Known(value) = value else { return None };
            let (capsule, field) = serde_json::from_str::<(String, String)>(key).ok()?;
            let lifetime = self.state_declaration(&capsule, &field)?["lifetime"].as_str()?.to_string();
            Some(HeldState { capsule, field, lifetime, value: value.clone() })
        }).collect()
    }

    /// The component a use or list op runs, if it is a program that isn't already running.
    fn component(&self, c: &Capsule, stack: &[String]) -> Result<String, Runtime> {
        let component = s(&c.op["component"]);
        if !self.image.programs.contains_key(component) {
            return Err(Runtime::error(value::REFUSED, format!("{component} is not a program in the image; a script is called by a use step in its caller's flow")));
        }
        if stack.iter().any(|x| x == component) {
            return Err(Runtime::error(value::REFUSED, format!("{component} would run inside itself")));
        }
        Ok(component.into())
    }

    #[allow(clippy::too_many_arguments)]
    fn enter(&mut self, component: &str, path: String, interface: &BTreeMap<String, Runtime>, owners: ByteOwners, inputs: &Inputs, stack: &mut Vec<String>, stats: &mut Stats, emits: &mut Vec<Emit>) -> Run {
        stack.push(component.into());
        let mut run = match self.byte_owned(interface,owners) {
            Ok(mut held) => self.program(component, &path, interface, &mut held, inputs, stack, stats),
            Err(error) => Run { failure: Some(error), ..Run::default() },
        };
        if let Some(budget) = &mut self.bytes { budget.release(&path); }
        stack.pop();
        emits.append(&mut run.emits);
        run
    }

    #[allow(clippy::too_many_arguments)]
    fn call(&mut self, c: &Capsule, id: &str, read: &ReadInputs, inputs: &Inputs, path: &str, stack: &mut Vec<String>, stats: &mut Stats, emits: &mut Vec<Emit>) -> (Outs,ByteOwners) {
        let ins = &read.values;
        let every = |r: Runtime| c.ports.iter().filter(|p| !p.input).map(|p| (p.name.clone(), r.clone())).collect::<Outs>();
        let component = match self.component(c, stack) {
            Ok(x) => x,
            Err(r) => return (every(r),ByteOwners::new()),
        };
        let image = self.image;
        let arguments = match call_arguments(c, &image.capsules[&component], ins) {
            Ok(args) => args,
            Err(r) => return (every(r),ByteOwners::new()),
        };
        let mut results = vec![];
        let mut failure = None;
        let mut owners = ByteOwners::new();
        for (i, interface) in arguments.into_iter().enumerate() {
            let path = if c.op["each"] == true { format!("{path}{id}#{i}/") } else { format!("{path}{id}/") };
            let run = self.enter(&component, path, &interface, read.arguments(), inputs, stack, stats, emits);
            failure = failure.or(run.failure);
            if c.op["each"] != true { owners = run.output_bytes; }
            results.push(run.outputs);
            if self.byte_failure().is_some() { break; }
        }
        (call_outputs(c, &image.capsules[&component], results, failure),owners)
    }

    /// map, filter, count, find_first, reduce and group: the component runs once per item, in order, through item (and
    /// accumulator) to out. find_first stops at the first item it keeps.
    #[allow(clippy::too_many_arguments)]
    fn list_op(&mut self, c: &Capsule, id: &str, read: &ReadInputs, inputs: &Inputs, path: &str, stack: &mut Vec<String>, stats: &mut Stats, emits: &mut Vec<Emit>) -> Outs {
        let ins = &read.values;
        let name = s(&c.op["name"]);
        let result = (|| -> Result<Value, Runtime> {
            let component = self.component(c, stack)?;
            let items = match ins.get("items").and_then(|v| v.first()) {
                Some(Runtime::Known(Value::List(items))) => items.clone(),
                Some(Runtime::Known(v)) => return Err(Runtime::error(value::REFUSED, format!("{name} needs a list, not {}", v.kind()))),
                Some(other) => return Err(other.clone()),
                None => return Err(Runtime::unknown("input items has no writer")),
            };
            let mut acc = match (name, ins.get("initial").and_then(|v| v.first())) {
                ("reduce", Some(Runtime::Known(v))) => Some(v.clone()),
                ("reduce", Some(other)) => return Err(other.clone()),
                ("reduce", None) => return Err(Runtime::unknown("input initial has no writer")),
                _ => None,
            };
            let (mut kept, mut groups, mut first) = (vec![], BTreeMap::<String, Vec<Value>>::new(), None);
            let arguments = read.arguments();
            let mut accumulator_bytes = arguments.get("initial").cloned().unwrap_or_default();
            for (i, item) in items.into_iter().enumerate() {
                let mut interface = BTreeMap::from([("item".to_string(), Runtime::Known(item.clone()))]);
                if let Some(a) = &acc {
                    interface.insert("accumulator".into(), Runtime::Known(a.clone()));
                }
                let owners = ByteOwners::from([("item".into(),arguments.get("items").cloned().unwrap_or_default()),
                    ("accumulator".into(),accumulator_bytes)]);
                let run = self.enter(&component, format!("{path}{id}#{i}/"), &interface, owners, inputs, stack, stats, emits);
                accumulator_bytes = run.output_bytes.get("out").cloned().unwrap_or_default();
                if let Some((code, reason)) = run.failure {
                    return Err(Runtime::error(&code, reason));
                }
                let out = match run.outputs.get("out") {
                    Some(Runtime::Known(v)) => v.clone(),
                    Some(other) => return Err(other.clone()),
                    None => return Err(Runtime::unknown(format!("{component} gave no out"))),
                };
                match (name, out) {
                    ("map", v) => kept.push(v),
                    ("filter" | "count", Value::Bool(keep)) => {
                        if keep {
                            kept.push(item)
                        }
                    }
                    ("find_first", Value::Bool(keep)) => {
                        if keep {
                            first = Some(item);
                            break;
                        }
                    }
                    ("reduce", v) => acc = Some(v),
                    ("group", Value::Text(key)) => groups.entry(key).or_default().push(item),
                    (_, v) => return Err(Runtime::error(value::REFUSED, format!("{component} gave {} where {name} needs {}", v.kind(), if matches!(name, "filter" | "count" | "find_first") { "a bool" } else { "a text key" }))),
                }
            }
            Ok(match name {
                "reduce" => acc.expect("reduce starts from initial"),
                "group" => Value::Map(groups.into_iter().map(|(k, v)| (k, Value::List(v))).collect()),
                "count" => Value::Int { value: kept.len() as i64, unit: Some("count".into()) },
                "find_first" => Value::Optional(first.map(Box::new)),
                _ => Value::List(kept),
            })
        })();
        let mut outs = Outs::new();
        if name == "find_first" {
            let found = match &result {
                Ok(Value::Optional(first)) => Runtime::Known(Value::Bool(first.is_some())),
                Ok(_) => Runtime::Known(Value::Bool(false)),
                Err(r) => r.clone(),
            };
            outs.insert("found".to_string(), found);
        }
        outs.insert("out".to_string(), result.map_or_else(|r| r, Runtime::Known));
        outs
    }
}

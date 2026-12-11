// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0044 REQ-0045 REQ-0046 ARC-0013 ARC-0021 IMP-0011 IMP-0025
// trace: BRN-0026 REQ-0047 ARC-0022 IMP-0026
// trace: BRN-0017 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036
// trace: REQ-0048 REQ-0050
//! A JSON host boundary for the runtime, using the compiler WASM crate's allocation and result framing.
//! open replies {"session":N,"left_out":{capsule:{code,reason}}}: the capsules loading left out, and why (goal 6), and
//! any text or package settings entry it left out, under its path ($.text.<locale>.<key>, $.settings.<id>).
//! command (ticket 2785) reads command text against the session's image and the stored values given, as
//! {"op":"command","session":N,"text":"...","stored":[[store,capsule,setting,JSON]]}. Its reply is a result either
//! way: {"steps":[{capsule,action,setting,value?}]}, or {"refused":{at,reason,choices}} for text the grammar or the
//! image refuses. It saves nothing. A command may name the capsule that has focus, "focus":"<id>" (goal 25a): a first
//! step may then be on it unnamed. Either reply adds "on":{capsule,title}, the capsule the text reached last (else the
//! focused one), when there is one.
//! run may name the chain an earlier run's reply gave back, {"op":"run",...,"chain":{...}}, to continue that run's
//! causal chain (decision host_raised_chains); its reply's "chain" is the chain as spent, or null when the run changed
//! nothing. A failed run counts as a change, and so does a success when the run says "failed_before": true (the host
//! shows this script's last failure, which the success clears). A malformed chain is refused (R_CHAIN) before the
//! session is touched.
//! token (goal 15, decision capsule_signals) works out the tokens of the capsules named, against the session's image and
//! the stored values given: {"op":"token","session":N,"capsules":[id],"stored":[[store,capsule,setting,JSON]]} replies
//! {"tokens":{id:hex},"refused":{id:{code,reason}}}. It keeps nothing.
use capsule_runtime::{Chain, Effect, Emit, Image, Inputs, LiveReport, LiveState, MachineRun, Refusal, Runtime, ScriptRun, Session, Value};
use serde_json::{json, Value as Json};
use std::{cell::RefCell, collections::BTreeMap, mem::ManuallyDrop};

pub const ACCEPTED: u8 = 0;
pub const REFUSED: u8 = 1;
pub const BAD_REQUEST: u8 = 2;
const SAFE_INTEGER: u64 = 9_007_199_254_740_991;
type Error = (u8, Json);

fn bad(reason: impl Into<String>) -> Error {
    (BAD_REQUEST, json!({"code":"R_REQUEST","reason":reason.into()}))
}
fn refused(error: Refusal) -> Error {
    (REFUSED, json!({"code":error.code,"reason":error.message}))
}
fn missing_session() -> Error {
    (REFUSED, json!({"code":"R_SESSION","reason":"no open session with that handle"}))
}
fn fields(v: &Json, allowed: &[&str]) -> Result<(), Error> {
    let object = v.as_object().ok_or_else(|| bad("expected a JSON object"))?;
    if let Some(key) = object.keys().find(|k| !allowed.contains(&k.as_str())) {
        return Err(bad(format!("unknown field {key}")));
    }
    Ok(())
}
fn text<'a>(v: &'a Json, key: &str) -> Result<&'a str, Error> {
    v[key].as_str().ok_or_else(|| bad(format!("{key} must be a string")))
}
fn integer(v: &Json) -> Result<i64, Error> {
    v.as_i64().ok_or_else(|| bad("recorded time must be an i64 integer"))
}
fn array<'a>(v: &'a Json, key: &str) -> Result<&'a [Json], Error> {
    match v.get(key) {
        None => Ok(&[]),
        Some(v) => v.as_array().map(Vec::as_slice).ok_or_else(|| bad(format!("{key} must be an array"))),
    }
}

// Hosted owns the allocation behind image. The raw owner keeps the image's address and shared
// borrows valid when Hosted moves. No mutable image reference or extended session borrow escapes;
// Drop destroys the session before reclaiming its image, including on close and thread teardown.
struct Hosted {
    session: ManuallyDrop<Session<'static>>,
    image: *mut Image,
    /// The run id each traced live run's trace is written under, by live run id, until the run ends (BRN-0130 O1).
    traces: BTreeMap<u64, String>,
}
impl Hosted {
    fn new(image: Image, locale: &str) -> Self {
        let image = Box::into_raw(Box::new(image));
        let borrowed = unsafe { &*image };
        Self { session: ManuallyDrop::new(Session::new(borrowed, locale)), image, traces: BTreeMap::new() }
    }
    fn image(&self) -> &Image { unsafe { &*self.image } }
}
impl Drop for Hosted {
    fn drop(&mut self) {
        unsafe {
            ManuallyDrop::drop(&mut self.session);
            drop(Box::from_raw(self.image));
        }
    }
}
#[derive(Default)]
struct Sessions {
    next: u64,
    entries: BTreeMap<u64, Hosted>,
}
thread_local! {
    // Browser WASM calls are synchronous. Native users keep calls for a session on the same thread.
    static SESSIONS: RefCell<Sessions> = RefCell::new(Sessions::default());
}

fn inputs(v: Option<&Json>, image: &Image) -> Result<Inputs, Error> {
    let Some(v) = v else { return Ok(Inputs::new()); };
    fields(v, if cfg!(feature = "measure") { &["at","clock","events","completions","ports","values","state","stored","files","until","unbudgeted"] }
        else { &["at","clock","events","completions","ports","values","state","stored","files","until"] })?;
    let mut inputs = Inputs::new();
    // Measurement builds only (README, Measurement): a run with no step, time, value or memory budget.
    #[cfg(feature = "measure")]
    if v.get("unbudgeted").map(|b| b.as_bool().ok_or_else(|| bad("unbudgeted must be true or false"))).transpose()? == Some(true) {
        inputs = inputs.unbudgeted();
    }
    if let Some(at) = v.get("at") { inputs = inputs.at(integer(at)?); }
    // BRN-0130: the host time a recording reaches, as a live run that waited gives it back to make the run again.
    if let Some(until) = v.get("until") { inputs = inputs.recorded_until(integer(until)?); }
    // Goal 28e: the content of each file the person picked that the run may read, each a string kept by its hash.
    for file in array(v,"files")? {
        let content = file.as_str().ok_or_else(|| bad("each file is its content as text"))?;
        inputs = inputs.file(content);
    }
    inputs = inputs.clock(array(v,"clock")?.iter().map(integer).collect::<Result<Vec<_>,_>>()?);
    for (key, name, data) in [("events","event","payload"),("completions","step","outputs")] {
        for record in array(v,key)? {
            fields(record, &[name,"at",data])?;
            let id = text(record,name)?;
            let at = integer(&record["at"])?;
            let payload = record.get(data).filter(|p| p.is_object()).ok_or_else(|| bad(format!("{data} must be an object")))?;
            inputs = if key == "events" { inputs.recorded_event(id,at,payload.clone()) }
                else { inputs.effect_completed(id,at,payload.clone()) };
        }
    }
    for key in ["ports","values","state","stored"] {
        for row in array(v,key)? {
            let row = row.as_array().ok_or_else(|| bad(format!("{key} entries must be arrays")))?;
            let names = if key == "stored" { 3 } else { 2 };
            if row.len() != names + 1 || row[..names].iter().any(|v| !v.is_string()) {
                return Err(bad(format!("{key} entries need {names} strings and a value")));
            }
            let a = row[0].as_str().unwrap();
            let b = row[1].as_str().unwrap();
            let value = &row[names];
            inputs = match key {
                "ports" => inputs.json(a,b,value.clone()),
                "state" => inputs.state(a,b,value.clone()),
                "stored" => inputs.stored(a,b,row[2].as_str().unwrap(),value.clone()),
                _ => {
                    let runtime = match text(value,"state")? {
                        "known" => {
                            fields(value,&["state","value"])?;
                            let raw = value.get("value").ok_or_else(|| bad("known needs value"))?;
                            let port = image.ports(a).iter().find(|p| p.name == b)
                                .ok_or_else(|| bad(format!("no resolved port {a}#{b}")))?;
                            Value::parse(&port.value_type,raw).map_or_else(|e| Runtime::error("parse_failed",e),Runtime::Known)
                        }
                        "unknown" => {
                            fields(value,&["state","reason"])?;
                            Runtime::Unknown(text(value,"reason")?.into())
                        }
                        "error" => {
                            fields(value,&["state","code","reason"])?;
                            Runtime::Error { code:text(value,"code")?.into(), reason:text(value,"reason")?.into() }
                        }
                        _ => return Err(bad("Runtime state must be known, unknown or error")),
                    };
                    inputs.value(a,b,runtime)
                }
            };
        }
    }
    Ok(inputs)
}

/// The session, device, person and world values a Session holds, for the host to store where each lifetime says (decision
/// variable_lifetimes): `[{variable, instance, lifetime, value}]`, instance null for all but a machine's named instance,
/// then each capsule's session, device and person state field a state_set wrote or the host kept, as
/// `{capsule, field, lifetime, value}`.
fn lasting(session: &Session) -> Json {
    Json::Array(session.lasting().iter().map(|l| json!({"variable":l.variable,"instance":l.instance,"lifetime":l.lifetime,"value":l.value.to_json()}))
        .chain(session.held_state().iter().map(|h| json!({"capsule":h.capsule,"field":h.field,"lifetime":h.lifetime,"value":h.value.to_json()})))
        .collect())
}
fn values(map: &BTreeMap<String, Runtime>) -> Json {
    Json::Object(map.iter().map(|(k,v)| (k.clone(),v.to_json())).collect())
}
fn effects(effects: &[Effect]) -> Vec<Json> {
    effects.iter().map(|e| json!({"step":e.step,"action":e.action,"handler":e.handler,
        "ports":values(&e.ports),"moves_money":e.moves_money,"needs_approval":e.needs_approval,"compensation_of":e.compensation_of})).collect()
}
fn emits(emits: &[Emit]) -> Vec<Json> {
    emits.iter().map(|e| json!({"capsule":e.capsule,"event":e.event,"payload":values(&e.payload)})).collect()
}
fn machine(run: MachineRun) -> Json {
    json!({"machine":run.machine,"event":run.event,"state":run.state,"transitions":run.transitions,
        "actions":run.actions,"effects":effects(&run.effects),"emits":emits(&run.emits),
        "failure":run.failure.as_ref().map(Runtime::to_json),"variables":values(&run.variables),"due":run.due})
}
fn script(run: ScriptRun) -> Json {
    let ports: serde_json::Map<String,Json> = run.values.iter().map(|((c,p),v)| (format!("{c}#{p}"),v.to_json())).collect();
    json!({"script":run.script,"trigger":run.trigger,"steps":run.steps,"values":ports,
        "outputs":values(&run.outputs),"effects":effects(&run.effects),"emits":emits(&run.emits),
        "failure":run.failure.as_ref().map(Runtime::to_json),
        "compensation_failures":run.compensation_failures.iter().map(|(id,v)| json!([id,v.to_json()])).collect::<Vec<_>>(),
        "files":run.files})
}

/// What a kept entry names: a variable (and machine instance), or a capsule's state field.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Held { Variable(String, Option<String>), State(String, String) }
impl Held {
    fn json(&self) -> Json {
        match self {
            Held::Variable(variable, instance) => json!({"variable":variable,"instance":instance}),
            Held::State(capsule, field) => json!({"capsule":capsule,"field":field}),
        }
    }
    /// What a kept or lasting entry names, if it names one thing.
    fn of(entry: &Json) -> Option<Held> {
        match (entry["variable"].as_str(), entry["capsule"].as_str(), entry["field"].as_str()) {
            (Some(variable), None, None) => Some(Held::Variable(variable.into(), entry.get("instance").and_then(Json::as_str).map(str::to_string))),
            (None, Some(capsule), Some(field)) => Some(Held::State(capsule.into(), field.into())),
            _ => None,
        }
    }
}

/// BRN-0130: what one live-run call did, each run's news as `{id, script, trigger, tag, state, waiting, run, effects,
/// emits, chain, reason, recorded}` (src/live.rs says what each holds), the runs still waiting or queued, and the
/// lasting values the session then holds. A run that ends carries its trace when the host asked for one as it started.
fn live(session: &Session, image: &Image, traces: &mut BTreeMap<u64, String>, reports: Vec<LiveReport>) -> Json {
    let waiting = |w: &Option<(String, i64)>| w.as_ref().map_or(Json::Null, |(step, wake)| json!({"step":step,"wake":wake}));
    let timed = |records: &[(String, i64, Json)], name: &str, data: &str| records.iter()
        .map(|(id, at, payload)| json!({name: id, "at": at, data: payload})).collect::<Vec<_>>();
    let reports: Vec<Json> = reports.into_iter().map(|r| {
        let id = if matches!(r.state, LiveState::Waiting | LiveState::Queued) { None } else { traces.remove(&r.id) };
        let run = r.run.map_or(Json::Null, |run| {
            let (document, secret) = (id.map(|id| run.trace(image, &id)), run.reached_secret());
            let mut json = script(run);
            traced(&mut json, document, secret);
            json
        });
        json!({
            "id": r.id, "script": r.script, "trigger": r.trigger, "tag": r.tag,
            "state": match r.state { LiveState::Finished => "finished", LiveState::Waiting => "waiting", LiveState::Queued => "queued",
                LiveState::Dropped => "dropped", LiveState::Cancelled => "cancelled", LiveState::Refused => "refused" },
            "waiting": waiting(&r.waiting),
            "run": run,
            "effects": effects(&r.effects), "emits": emits(&r.emits),
            "chain": r.chain.map_or(Json::Null, |c| c.to_json()),
            "reason": r.reason.as_ref().map_or(Json::Null, Runtime::to_json),
            "recorded": r.recorded.map_or(Json::Null, |(at, events, completions, until)| json!({ "at": at,
                "events": timed(&events, "event", "payload"), "completions": timed(&completions, "step", "outputs"), "until": until })),
        })
    }).collect();
    let runs: Vec<Json> = session.live_runs().into_iter().map(|r| json!({"id":r.id,"script":r.script,"trigger":r.trigger,"tag":r.tag,
        "waiting":waiting(&r.waiting)})).collect();
    json!({"reports":reports,"runs":runs,"lasting":lasting(session)})
}

/// Gives the Session the values the host kept, each `{variable, instance?, value}` or, for a capsule's state field,
/// `{capsule, field, value}`. A malformed or repeated entry is the host's mistake and refuses the request before any is
/// given. One the runtime refuses (the image dropped the variable or field, or changed its type or lifetime) is left out
/// and returned, so the host can forget it.
fn keep(session: &mut Session, v: &Json) -> Result<Vec<Json>, Error> {
    let mut seen = std::collections::BTreeSet::new();
    let mut entries = Vec::new();
    for entry in array(v,"kept")? {
        let held = if entry.get("capsule").is_some() {
            fields(entry,&["capsule","field","value"])?;
            Held::State(text(entry,"capsule")?.into(), text(entry,"field")?.into())
        } else {
            fields(entry,&["variable","instance","value"])?;
            let instance = entry.get("instance").filter(|i| !i.is_null()).map(|_| text(entry,"instance")).transpose()?;
            Held::Variable(text(entry,"variable")?.into(), instance.map(str::to_string))
        };
        let value = entry.get("value").ok_or_else(|| bad("a kept entry needs a value"))?;
        if !seen.insert(held.clone()) { return Err(bad("each variable and instance, and each state field, is kept once")); }
        entries.push((held,value));
    }
    Ok(entries.into_iter().filter_map(|(held,value)| match &held {
        Held::Variable(variable, instance) => session.keep(variable,instance.as_deref(),value),
        Held::State(capsule, field) => session.keep_state(capsule,field,value),
    }.err().map(|r| { let mut e = held.json(); e["code"] = json!(r.code); e["reason"] = json!(r.message); e })).collect())
}

/// Adds the trace the host asked for to a reply, or why it couldn't be written, and whether a secret decided the run.
fn traced(r: &mut Json, document: Option<Result<Json, capsule_runtime::Refusal>>, secret: bool) {
    let asked = document.is_some();
    match document {
        Some(Ok(document)) => r["trace"] = document,
        Some(Err(e)) => r["trace_refused"] = json!({"code":e.code,"reason":e.message}),
        None => {}
    }
    if asked { r["secret"] = json!(secret); }
}

/// Measurement builds only: what the run's byte budget counted, as `measured: {peak_bytes, largest_value}`.
fn measured(_r: &mut Json) {
    #[cfg(feature = "measure")]
    {
        let m = capsule_runtime::measure::last();
        _r["measured"] = json!({"peak_bytes": m.peak_bytes, "largest_value": m.largest_value});
    }
}

fn dispatch(bytes: &[u8]) -> Result<Json, Error> {
    let v: Json = serde_json::from_slice(bytes).map_err(|e| bad(format!("request isn't JSON: {e}")))?;
    let op = text(&v,"op")?;
    let extra: &[&str] = match op {
        "open" if cfg!(feature = "measure") => &["op","image","locale","kept","past_ceilings"],
        "open" => &["op","image","locale","kept"],
        "start_machine" => &["op","session","machine","instance","inputs","trace"],
        "machine_event" => &["op","session","machine","instance","event","inputs","trace"],
        "machine_wake" => &["op","session","machine","instance","inputs","trace"],
        "run" => &["op","session","script","trigger","inputs","chain","failed_before","trace"],
        "live_run" => &["op","session","script","trigger","inputs","chain","failed_before","tag","trace"],
        "live_event" => &["op","session","event","at","payload"],
        "live_time" => &["op","session","at"],
        "live_cancel" => &["op","session","run","at"],
        "live_complete" => &["op","session","run","step","at","outputs"],
        "evaluate" => &["op","session","program","inputs","trace"],
        "command" => &["op","session","text","stored","focus"],
        "token" => &["op","session","capsules","stored"],
        "keep" => &["op","session","kept"],
        "starting" => &["op","session","variables","at"],
        "inspect" | "close" => &["op","session"],
        _ => return Err(bad("unknown op")),
    };
    fields(&v,extra)?;
    if op == "open" {
        let locale = text(&v,"locale")?;
        let raw = v.get("image").filter(|i| i.is_object()).ok_or_else(|| bad("image must be an object"))?;
        let bytes = serde_json::to_vec(raw).expect("JSON serialises");
        // Measurement builds only: an image whose lists may declare more than the schema's 1,024 items.
        #[cfg(feature = "measure")]
        let image = if v["past_ceilings"] == true { Image::load_past_ceilings(&bytes) } else { Image::load(&bytes) }.map_err(refused)?;
        #[cfg(not(feature = "measure"))]
        let image = Image::load(&bytes).map_err(refused)?;
        // What loading left out, each under its capsule id (or a text or settings entry's path) with the refusal's code
        // and reason (goal 6).
        let left_out: serde_json::Map<String,Json> = image.left_out().iter()
            .map(|(id,r)| (id.clone(),json!({"code":r.code,"reason":r.message}))).collect();
        // The session, device, person and world values the host kept, given before any run.
        let mut hosted = Hosted::new(image,locale);
        let kept_refused = keep(&mut hosted.session,&v)?;
        return SESSIONS.with(|sessions| {
            let mut sessions = sessions.borrow_mut();
            let next = sessions.next + 1;
            if next > SAFE_INTEGER { return Err((REFUSED,json!({"code":"R_SESSION","reason":"session handles exhausted"}))); }
            sessions.entries.insert(next,hosted);
            sessions.next = next;
            Ok(json!({"session":next,"left_out":left_out,"kept_refused":kept_refused}))
        });
    }
    let id = v["session"].as_u64().filter(|id| (1..=SAFE_INTEGER).contains(id))
        .ok_or_else(|| bad("session must be a positive safe integer"))?;
    // Validate required operation fields before accessing or changing the session.
    let name = match op {
        "start_machine" | "machine_event" | "machine_wake" => text(&v,"machine")?,
        "run" | "live_run" => text(&v,"script")?,
        "live_event" => text(&v,"event")?,
        "live_complete" => text(&v,"step")?,
        "evaluate" => text(&v,"program")?,
        "command" => text(&v,"text")?,
        _ => "",
    };
    let capsules: Vec<&str> = if op == "token" || op == "starting" {
        let key = if op == "token" { "capsules" } else { "variables" };
        let wrong = || bad(format!("{key} must be an array of capsule ids"));
        v.get(key).and_then(Json::as_array).ok_or_else(wrong)?
            .iter().map(|c| c.as_str().ok_or_else(wrong)).collect::<Result<_,_>>()?
    } else { vec![] };
    // The time a starting value is read at (#742): a variable with as_of moves its dates to that day.
    let at = if op == "starting" { v.get("at").map(integer).transpose()? } else { None };
    // A live call's host time, and the run a cancel names (BRN-0130).
    let now = if ["live_event", "live_time", "live_cancel", "live_complete"].contains(&op) { Some(integer(v.get("at").ok_or_else(|| bad("at is required"))?)?) } else { None };
    let live_run = if op == "live_cancel" || op == "live_complete" { Some(v.get("run").and_then(Json::as_u64).ok_or_else(|| bad("run must be a live run's id"))?) } else { None };
    let tag = if op == "live_run" { v.get("tag").map(|_| text(&v,"tag")).transpose()?.unwrap_or("") } else { "" };
    let payload = if op == "live_event" { Some(v.get("payload").filter(|p| p.is_object()).ok_or_else(|| bad("payload must be an object"))?) }
        else if op == "live_complete" { Some(v.get("outputs").filter(|p| p.is_object()).ok_or_else(|| bad("outputs must be an object"))?) } else { None };
    let argument = match op {
        "machine_event" => text(&v,"event")?,
        "run" | "live_run" => text(&v,"trigger")?,
        _ => "",
    };
    let instance = v.get("instance").map(|_| text(&v,"instance")).transpose()?;
    // A machine or script run, or a program evaluation, the host asks to trace (goal 13, BRN-0130 O1) replies with its
    // trace document under this run id.
    let trace = v.get("trace").map(|_| text(&v,"trace")).transpose()?;
    // A command may name the capsule that has focus (goal 25a).
    let focus = v.get("focus").map(|_| text(&v,"focus")).transpose()?;
    // The causal chain a run continues: the one an earlier run's reply gave back (decision host_raised_chains).
    let chain = match v.get("chain") { None | Some(Json::Null) => None, Some(given) => Some(Chain::from_json(given).map_err(refused)?) };
    // The host shows this script's last failure, so a success that clears it changes what the host shows.
    let failed_before = match v.get("failed_before") { None => false, Some(Json::Bool(b)) => *b, Some(_) => return Err(bad("failed_before must be true or false")) };
    SESSIONS.with(|sessions| {
        let mut sessions = sessions.borrow_mut();
        if op == "close" {
            return sessions.entries.remove(&id).map(|_| json!({"closed":id})).ok_or_else(missing_session);
        }
        let hosted = sessions.entries.get_mut(&id).ok_or_else(missing_session)?;
        // A command or token reads only the stored values it is given: no ports, state or clock.
        let inputs = if op == "command" || op == "token" { inputs(v.get("stored").map(|stored| json!({"stored":stored})).as_ref(),hosted.image())? }
            else { inputs(v.get("inputs"),hosted.image())? };
        let inputs = if trace.is_some() { inputs.traced() } else { inputs };
        let image: &Image = unsafe { &*hosted.image };
        let (session, traces) = (&mut hosted.session, &mut hosted.traces);
        match op {
            // Each run reports the lasting values it leaves, for the host to store, and the trace the host asked for: the
            // steps up to the one that failed, whose reason is the run's failure. The run has happened either way, so a
            // trace that can't be written (a malformed run id, an image without access sets) is reported beside it. A
            // traced run also says whether a secret decided it: the failure beside the trace is in clear, and the host
            // must not show what the trace withheld.
            // BRN-0130: a wake takes the after_ms transitions due by the run's recorded time; each reply's due says when
            // the next one falls due.
            "start_machine" | "machine_event" | "machine_wake" => {
                let run = match op {
                    "start_machine" => session.start_machine_instance(name,instance,&inputs),
                    "machine_wake" => session.machine_wake_instance(name,instance,&inputs),
                    _ => session.machine_event_instance(name,instance,argument,&inputs),
                }.map_err(refused)?;
                let document = trace.map(|id| run.trace(image,id));
                let (asked, secret) = (document.is_some(), run.reached_secret());
                let mut r = machine(run);
                r["lasting"] = lasting(session);
                match document {
                    Some(Ok(document)) => r["trace"] = document,
                    Some(Err(e)) => r["trace_refused"] = json!({"code":e.code,"reason":e.message}),
                    None => {}
                }
                if asked { r["secret"] = json!(secret); }
                Ok(r)
            }
            "run" => session.run_in_chain(name,argument,&inputs,chain,failed_before).map_err(refused)
                .map(|(run,chain)| {
                    let document = trace.map(|id| run.trace(image,id));
                    let secret = run.reached_secret();
                    let mut r = script(run);
                    r["lasting"] = lasting(session);
                    r["chain"] = chain.map_or(Json::Null,|c| c.to_json());
                    traced(&mut r, document, secret);
                    measured(&mut r);
                    r
                }),
            // A live run the host asks to trace is traced once it ends, under the run id given here (BRN-0130 O1).
            "live_run" => session.live_run(name,argument,&inputs,tag,chain,failed_before).map_err(refused).map(|r| {
                if let (Some(id), Some(run)) = (trace, r.iter().filter(|r| r.script == name && r.trigger == argument && r.tag == tag).map(|r| r.id).max()) {
                    if r.iter().all(|other| other.id <= run) { traces.insert(run, id.to_string()); }
                }
                live(session,image,traces,r)
            }),
            "live_event" => session.live_event(name,now.unwrap(),payload.unwrap()).map_err(refused).map(|r| live(session,image,traces,r)),
            "live_time" => session.live_time(now.unwrap()).map_err(refused).map(|r| live(session,image,traces,r)),
            "live_cancel" => session.live_cancel(live_run.unwrap(),now.unwrap()).map_err(refused).map(|r| live(session,image,traces,r)),
            // REQ-0013: the host carried out the effect a waiting run waits at; outputs is its answer or its failure.
            "live_complete" => session.live_complete(live_run.unwrap(),name,now.unwrap(),payload.unwrap()).map_err(refused).map(|r| live(session,image,traces,r)),
            // An evaluation reports the lasting values too: a program's own timer is one (goal 28d).
            "evaluate" => session.evaluate(name,&inputs).map_err(refused).map(|e| {
                let document = trace.map(|id| e.trace(image,id));
                let mut r = e.to_json();
                r["lasting"] = lasting(session);
                traced(&mut r, document, e.reached_secret(image));
                measured(&mut r);
                r
            }),
            "command" => { let (result,on) = session.command_on(name,&inputs,focus); Ok(capsule_runtime::command::reply_on(&result,&on)) }
            "token" => {
                let (mut tokens, mut refusals) = (serde_json::Map::new(), serde_json::Map::new());
                for capsule in capsules {
                    match image.token(capsule,&inputs) {
                        Ok(token) => { tokens.insert(capsule.to_string(),json!(token)); }
                        Err(r) => { refusals.insert(capsule.to_string(),json!({"code":r.code,"reason":r.message})); }
                    }
                }
                Ok(json!({"tokens":tokens,"refused":refusals}))
            }
            // Values given after runs replace what those runs left, and a value the host doesn't give goes back to its
            // declared value: a host that replayed machines to the states they had on screen gives back exactly the values
            // it holds, so the replay's actions don't count twice, and a value the store reset or refused stays reset.
            "keep" => keep(session,&v).map(|refused| {
                let refusals: std::collections::BTreeSet<_> = refused.iter().filter_map(Held::of).collect();
                let given: std::collections::BTreeSet<_> = array(&v,"kept").into_iter().flatten().filter_map(Held::of)
                    .filter(|k| !refusals.contains(k)).collect();
                let others: Vec<Held> = lasting(session).as_array().into_iter().flatten().filter_map(Held::of)
                    .filter(|k| !given.contains(k)).collect();
                for held in &others {
                    match held {
                        Held::Variable(variable, instance) => session.forget_lasting(variable,instance.as_deref()),
                        Held::State(capsule, field) => session.forget_state(capsule,field),
                    }
                }
                json!({"kept_refused":refused,"lasting":lasting(session)})
            }),
            // Each variable's starting value read at `at` (#742), as written JSON, or why it has none.
            "starting" => {
                let (mut values, mut refusals) = (serde_json::Map::new(), serde_json::Map::new());
                for variable in capsules {
                    match image.starting(variable,at) {
                        Ok(value) => { values.insert(variable.to_string(),value.to_json()); }
                        Err(reason) => { refusals.insert(variable.to_string(),json!({"code":"R_STARTING","reason":reason})); }
                    }
                }
                Ok(json!({"values":values,"refused":refusals}))
            }
            "inspect" => {
                let mut machines = serde_json::Map::new();
                for (id,instance,state,locals) in session.machine_instances() {
                    let machine = machines.entry(id.to_string()).or_insert_with(|| json!({}));
                    let snapshot = json!({"state":state,"variables":values(locals),"due":session.machine_due(id,instance)});
                    if let Some(instance) = instance {
                        let instances = machine.as_object_mut().unwrap().entry("instances").or_insert_with(|| json!({}));
                        instances[instance] = snapshot;
                    } else {
                        machine["state"] = snapshot["state"].clone();
                        machine["variables"] = snapshot["variables"].clone();
                        machine["due"] = snapshot["due"].clone();
                    }
                }
                Ok(json!({"shared":values(session.shared_values()),"machines":machines,"lasting":lasting(session)}))
            }
            _ => unreachable!(),
        }
    })
}

/// One JSON request, with status and one JSON response. Refusals and run failures remain data.
pub fn call(bytes: &[u8]) -> (u8, Vec<u8>) {
    let (status,payload) = match dispatch(bytes) { Ok(v) => (ACCEPTED,v), Err(e) => e };
    (status,serde_json::to_vec(&payload).expect("JSON serialises"))
}
fn result((status,payload): (u8,Vec<u8>)) -> *mut u8 {
    let (status,payload) = match u32::try_from(payload.len() + 1) {
        Ok(_) => (status,payload),
        Err(_) => (BAD_REQUEST,serde_json::to_vec(&bad("result exceeds a 32-bit length").1).unwrap()),
    };
    let mut out = Vec::with_capacity(payload.len() + 5);
    out.extend_from_slice(&(payload.len() as u32 + 1).to_le_bytes());
    out.push(status);
    out.extend_from_slice(&payload);
    Box::into_raw(out.into_boxed_slice()) as *mut u8
}
/// Reserves a request buffer, using the compiler boundary's allocation pattern.
#[no_mangle]
pub extern "C" fn capr_alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len);
    let ptr = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    ptr
}
/// Frees a request buffer.
/// # Safety
/// `ptr` and `len` must be exactly a capr_alloc result and length, freed once.
#[no_mangle]
pub unsafe extern "C" fn capr_free(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr,0,len))
}
/// Calls the runtime and returns [u32 LE length][u8 status][UTF-8 JSON].
/// # Safety
/// `ptr` must point to `len` readable bytes (including a valid non-null pointer for zero bytes).
#[no_mangle]
pub unsafe extern "C" fn capr_call(ptr: *const u8, len: usize) -> *mut u8 {
    result(call(std::slice::from_raw_parts(ptr,len)))
}
/// Frees a result independently of its request or session.
/// # Safety
/// `ptr` must be a capr_call result, freed once, with its length header unchanged.
#[no_mangle]
pub unsafe extern "C" fn capr_free_result(ptr: *mut u8) {
    let len = u32::from_le_bytes([*ptr,*ptr.add(1),*ptr.add(2),*ptr.add(3)]) as usize + 4;
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr,len)))
}

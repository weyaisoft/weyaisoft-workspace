// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010
// trace: BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0022 BRN-0026 BRN-0028 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022
// trace: REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
//! One store call over the rows a Convex function read (app/convex/store.ts): the rows come in as JSON, the call runs on
//! them as on the native MemoryStore, and every write it makes goes back out, in order, for the function to apply in its
//! own transaction. A refusal goes back with no writes, so the function throws and Convex keeps nothing.
//!
//! A table the function didn't read is not there: a call that reaches for it panics, which aborts the function, rather
//! than reading it as empty. The function picks each call's tables (app/convex/tables.ts); the tests catch a wrong pick.
use super::*;
use crate::native::MemoryStore;
use serde::de::DeserializeOwned;
use std::collections::BTreeSet;

/// The store a call runs on: the rows given, the tables they came from, and the writes made so far.
pub struct Snapshot {
    pub store: MemoryStore,
    loaded: BTreeSet<&'static str>,
    pub writes: Vec<Value>,
}
const TABLES: [&str; 17] = ["world", "documents", "capsules", "text", "settings", "states", "lasting", "checkpoint", "image",
    "notification", "log", "live", "requests", "audit", "audit_state", "counters", "branches"];

fn field<T: DeserializeOwned>(tables: &Value, name: &str) -> Result<T, String> {
    serde_json::from_value(tables[name].clone()).map_err(|e| format!("table {name}: {e}"))
}

impl Snapshot {
    /// The rows as the function read them: each key present is a table it read (an absent singleton is null), every
    /// other one is not to be touched. `now_ms` is the transaction's time.
    pub fn from_json(tables: &Value, now_ms: u64) -> Result<Self, String> {
        let object = tables.as_object().ok_or("the tables are a JSON object")?;
        let mut loaded = BTreeSet::new();
        for key in object.keys() {
            let name = TABLES.iter().find(|t| *t == key).ok_or_else(|| format!("no store table is called {key}"))?;
            loaded.insert(*name);
        }
        let mut store = MemoryStore { clock_ms: now_ms, ..MemoryStore::default() };
        let has = |name: &str| loaded.contains(name);
        if has("world") { store.metadata = field::<Option<World>>(tables, "world")?.unwrap_or_default(); }
        if has("documents") { store.documents = field::<Vec<Document>>(tables, "documents")?.into_iter().map(|d| (d.ordinal, d)).collect(); }
        if has("capsules") { store.capsules = field::<Vec<Capsule>>(tables, "capsules")?.into_iter().map(|c| (c.id.clone(), c)).collect(); }
        if has("text") { store.text = field::<Vec<TextEntry>>(tables, "text")?.into_iter().map(|t| (t.id.clone(), t)).collect(); }
        if has("settings") { store.settings = field::<Vec<SettingValue>>(tables, "settings")?.into_iter().map(|v| (v.id.clone(), v)).collect(); }
        if has("states") { store.states = field::<Vec<PersonState>>(tables, "states")?.into_iter().map(|r| (r.id.clone(), r)).collect(); }
        if has("lasting") { store.lasting = field::<Vec<LastingValue>>(tables, "lasting")?.into_iter().map(|r| (r.id.clone(), r)).collect(); }
        if has("checkpoint") { store.checked = field(tables, "checkpoint")?; }
        if has("image") { store.image = field(tables, "image")?; }
        if has("notification") { store.notification = field(tables, "notification")?; }
        if has("log") { store.log = field::<Vec<ChangeSetLog>>(tables, "log")?.into_iter().map(|r| (r.revision, r)).collect(); }
        if has("live") { store.live = field::<Vec<LiveRecord>>(tables, "live")?.into_iter().map(|r| (r.seq, r)).collect(); }
        if has("requests") { store.requests = field::<Vec<EffectRequest>>(tables, "requests")?.into_iter().map(|r| (r.id, r)).collect(); }
        if has("audit") { store.audit = field(tables, "audit")?; }
        if has("audit_state") { store.audit_state = field(tables, "audit_state")?; }
        if has("counters") {
            let counters: Value = tables["counters"].clone();
            let count = |name: &str| counters[name].as_u64().ok_or_else(|| format!("table counters: {name} is not a count"));
            store.live_seq = count("live_seq")?;
            store.request_seq = count("request_seq")?;
            // A store from before branches (REQ-0015) has given none.
            store.branch_seq = if counters["branch_seq"].is_null() { 0 } else { count("branch_seq")? };
        }
        if has("branches") { store.branches = field::<Vec<Branch>>(tables, "branches")?.into_iter().map(|b| (b.id, b)).collect(); }
        Ok(Self { store, loaded, writes: vec![] })
    }
    fn need(&self, table: &str) {
        assert!(self.loaded.contains(table), "store call reached table {table}, which its function didn't read");
    }
    /// The rows of every table read, in the form from_json takes, after the call's writes: what reading them back from
    /// the function's tables must give (the tests' round trip).
    pub fn tables_json(&self) -> Value {
        let s = &self.store;
        let mut out = serde_json::Map::new();
        for table in &self.loaded {
            let value = match *table {
                "world" => json!(s.metadata),
                "documents" => json!(s.documents.values().collect::<Vec<_>>()),
                "capsules" => json!(s.capsules.values().collect::<Vec<_>>()),
                "text" => json!(s.text.values().collect::<Vec<_>>()),
                "settings" => json!(s.settings.values().collect::<Vec<_>>()),
                "states" => json!(s.states.values().collect::<Vec<_>>()),
                "lasting" => json!(s.lasting.values().collect::<Vec<_>>()),
                "checkpoint" => json!(s.checked),
                "image" => json!(s.image),
                "notification" => json!(s.notification),
                "log" => json!(s.log.values().collect::<Vec<_>>()),
                "live" => json!(s.live.values().collect::<Vec<_>>()),
                "requests" => json!(s.requests.values().collect::<Vec<_>>()),
                "audit" => json!(s.audit),
                "audit_state" => json!(s.audit_state),
                "counters" => json!({"live_seq": s.live_seq, "request_seq": s.request_seq, "branch_seq": s.branch_seq}),
                "branches" => json!(s.branches.values().collect::<Vec<_>>()),
                _ => unreachable!(),
            };
            out.insert(table.to_string(), value);
        }
        Value::Object(out)
    }
}

impl Backend for Snapshot {
    fn world(&self) -> World { self.need("world"); self.store.world() }
    fn document(&self, ordinal: u64) -> Option<Document> { self.need("documents"); self.store.document(ordinal) }
    fn rows(&self) -> Rows {
        for table in ["documents", "capsules", "text", "settings"] { self.need(table); }
        self.store.rows()
    }
    fn capsule(&self, id: &str) -> Option<Capsule> { self.need("capsules"); self.store.capsule(id) }
    fn text(&self, id: &str) -> Option<TextEntry> { self.need("text"); self.store.text(id) }
    fn setting(&self, id: &str) -> Option<SettingValue> { self.need("settings"); self.store.setting(id) }
    fn settings(&self) -> Vec<SettingValue> { self.need("settings"); self.store.settings() }
    fn person_rows(&self) -> Vec<PersonState> { self.need("states"); self.store.person_rows() }
    fn profile_rows(&self, profile: &str) -> Vec<PersonState> { self.need("states"); self.store.profile_rows(profile) }
    fn lasting_rows(&self) -> Vec<LastingValue> { self.need("lasting"); self.store.lasting_rows() }
    fn profile_lasting(&self, profile: &str) -> Vec<LastingValue> { self.need("lasting"); self.store.profile_lasting(profile) }
    fn document_named(&self, name: &str) -> bool { self.need("documents"); self.store.document_named(name) }
    fn named_document(&self, name: &str) -> Option<Document> { self.need("documents"); self.store.named_document(name) }
    fn checkpoint(&self) -> Option<CheckedState> { self.need("checkpoint"); self.store.checkpoint() }
    fn image(&self) -> Option<AppImage> { self.need("image"); self.store.image() }
    fn notification(&self) -> Option<WorldRevision> { self.need("notification"); self.store.notification() }
    fn log(&self) -> Vec<ChangeSetLog> { self.need("log"); self.store.log() }
    fn now_ms(&self) -> u64 { self.store.now_ms() }
    fn take_cache(&mut self) -> SessionCache { self.store.take_cache() }
    fn put_cache(&mut self, cache: SessionCache) { self.store.put_cache(cache) }
    fn commit(&mut self, patch: Patch) -> Result<(), String> {
        self.need("world");
        // The checks the function's own inserts make as well (app/convex/apply.ts): they fail before anything here.
        let loading = !self.store.metadata.ready;
        let mut write = json!({"commit": &patch, "loading": loading});
        let before = self.store.request_seq;
        if !patch.requests.is_empty() { self.need("counters"); }
        if !patch.rows.documents.is_empty() || !patch.delete_documents.is_empty() { self.need("documents"); }
        if loading && !patch.rows.capsules.is_empty() { self.need("capsules"); }
        if loading && !patch.rows.text.is_empty() { self.need("text"); }
        if loading && !patch.rows.settings.is_empty() { self.need("settings"); }
        self.store.commit(patch)?;
        // MemoryStore numbers each request as the function's counter does; the write carries the numbers given.
        for (index, request) in write["commit"]["requests"].as_array_mut().into_iter().flatten().enumerate() {
            request["id"] = json!(before + 1 + index as u64);
        }
        self.writes.push(write);
        Ok(())
    }
    fn live_rows(&self, profile: &str) -> Vec<LiveRecord> { self.need("live"); self.store.live_rows(profile) }
    fn record_live(&mut self, row: LiveRecord, drop: &[u64]) -> Result<u64, String> {
        self.need("live"); self.need("counters");
        let seq = self.store.record_live(row, drop)?;
        self.writes.push(json!({"record_live": self.store.live[&seq], "drop": drop}));
        Ok(seq)
    }
    fn update_live(&mut self, row: LiveRecord, drop: &[u64]) -> Result<(), String> {
        self.need("live");
        self.store.update_live(row.clone(), drop)?;
        self.writes.push(json!({"update_live": row, "drop": drop}));
        Ok(())
    }
    fn audit(&self) -> Option<StoreAudit> { self.need("audit"); self.store.audit() }
    fn audit_state(&self) -> Option<AuditState> { self.need("audit_state"); self.store.audit_state() }
    fn commit_audit(&mut self, audit: StoreAudit, state: Option<AuditState>, more: bool) -> Result<(), String> {
        self.need("audit"); self.need("audit_state");
        self.writes.push(json!({"commit_audit": audit, "state": state, "more": more}));
        self.store.commit_audit(audit, state, more)
    }
    fn requests(&self, profile: &str) -> Vec<EffectRequest> { self.need("requests"); self.store.requests(profile) }
    fn settle(&mut self, row: EffectRequest) -> Result<(), String> {
        self.need("requests");
        self.store.settle(row.clone())?;
        self.writes.push(json!({"settle": row}));
        Ok(())
    }
    fn branches(&self) -> Vec<Branch> { self.need("branches"); self.store.branches() }
    fn branch_seq(&self) -> u64 { self.need("counters"); self.store.branch_seq() }
    fn put_branch(&mut self, row: Branch) -> Result<(), String> {
        self.need("branches");
        let new = !self.store.branches.contains_key(&row.id);
        if new { self.need("counters"); }
        self.store.put_branch(row.clone())?;
        self.writes.push(json!({"put_branch": row, "new": new}));
        Ok(())
    }
    fn drop_branch(&mut self, id: u64) -> Result<(), String> {
        self.need("branches");
        self.store.drop_branch(id)?;
        self.writes.push(json!({"drop_branch": id}));
        Ok(())
    }
    fn add_requests(&mut self, rows: Vec<EffectRequest>) -> Result<Vec<u64>, String> {
        self.need("counters");
        let ids = self.store.add_requests(rows)?;
        let rows: Vec<&EffectRequest> = ids.iter().map(|id| &self.store.requests[id]).collect();
        self.writes.push(json!({"add_requests": rows}));
        Ok(ids)
    }
}

/// A call's outcome: its result and the writes to make, or its refusal (the store's reason, nothing to write).
pub enum Outcome { Done { result: Value, writes: Vec<Value>, tables: Option<Value> }, Refused(String) }

fn arg<T: DeserializeOwned>(args: &Value, name: &str) -> Result<T, String> {
    serde_json::from_value(args.get(name).cloned().unwrap_or(Value::Null)).map_err(|e| format!("argument {name}: {e}"))
}

/// Runs one store call, as the request names it: `{"op", "args", "tables", "now_ms", "echo"}`. With `echo`, a done call
/// also gives the tables after its writes (Snapshot::tables_json). A malformed request is an Err; a refusal is Refused.
pub fn call(request: &Value) -> Result<Outcome, String> {
    let op = request["op"].as_str().ok_or("the request names its op")?;
    let args = &request["args"];
    let now = request["now_ms"].as_u64().ok_or("the request carries now_ms, the transaction's time")?;
    let mut store = Snapshot::from_json(&request["tables"], now)?;
    let s = &mut store;
    let unit = |r: Result<(), String>| r.map(|_| Value::Null);
    let outcome: Result<Value, String> = match op {
        // Writes: each refusal leaves the function to throw, which keeps nothing.
        // Its outcome (the report, and for a catalogue step what it widened and moved), which the refresh prints.
        "apply_change_set" => apply_change_set(s, &arg::<String>(args, "name")?, &arg::<String>(args, "change_set")?, &mut NoMeter).map(Value::String),
        "apply_command" => apply_command(s, &arg::<String>(args, "name")?, &arg::<String>(args, "change_set")?, &arg::<String>(args, "profile")?,
            &arg::<String>(args, "requests")?, &mut NoMeter).map(|_| Value::Null),
        // The maker undoing: a person by profile, or an agent (maker "agent") by its id in profile.
        "undo_change_set" => undo_change_set(s, arg(args, "revision")?, &Maker { kind: arg::<Option<String>>(args, "maker")?.unwrap_or_else(|| "person".into()),
            id: arg::<String>(args, "profile")? }, &mut NoMeter).map(|_| Value::Null),
        "rollback_capsules" => rollback(s, arg(args, "revision")?, &arg::<Vec<String>>(args, "capsules")?, &arg::<String>(args, "change_set")?, false, &mut NoMeter)
            .map(|_| Value::Null),
        "record_live_state" => record_live_state(s, &arg::<String>(args, "profile")?, &arg::<String>(args, "capsule")?, &arg::<String>(args, "record")?,
            &arg::<String>(args, "retention")?, arg(args, "fresh")?).map(|_| Value::Null),
        "request_effects" => request_effects(s, &arg::<String>(args, "profile")?, &arg::<String>(args, "requests")?).map(|ids| json!(ids)),
        "settle_request" => unit(settle_request(s, arg(args, "id")?, &arg::<String>(args, "profile")?, &arg::<String>(args, "state")?, &arg::<String>(args, "reason")?)),
        "load_world_batch" => unit(load_world_batch(s, &arg::<String>(args, "batch")?, arg(args, "finish")?)),
        "adopt_shipped_core" => adopt_shipped_core(s).map(Value::String),
        // The scheduled jobs.
        "persist_checked_state" => unit(persist_checked_state(s)),
        "emit_app_image" => unit(emit_app_image(s)),
        "audit_store" => audit_store(s, AUDIT_BATCH_CAPSULES).map(Value::Bool),
        // Reads: they write nothing.
        "rollback_plan" => rollback(s, arg(args, "revision")?, &arg::<Vec<String>>(args, "capsules")?, &arg::<String>(args, "change_set")?, true, &mut NoMeter)
            .map(|plan| Value::String(plan.json().to_string())),
        "history" => history(s, arg(args, "limit")?, arg::<Option<String>>(args, "person")?.as_deref()).map(|v| json!(v)),
        "setting_values" => Ok(json!(setting_values(s, arg::<Option<String>>(args, "capsule")?.as_deref(), arg::<Option<String>>(args, "person")?.as_deref()))),
        "setting_values_as_of" => setting_values_as_of(s, arg(args, "revision")?, arg::<Option<String>>(args, "capsule")?.as_deref(),
            arg::<Option<String>>(args, "person")?.as_deref()).map(|v| json!(v)),
        "setting_values_as_of_time" => setting_values_as_of_time(s, arg(args, "time_ms")?, arg::<Option<String>>(args, "capsule")?.as_deref(),
            arg::<Option<String>>(args, "person")?.as_deref()).map(|v| json!(v)),
        "image_as_of" => image_as_of(s, arg(args, "revision")?, arg::<Option<String>>(args, "person")?.as_deref()).map(|v| json!(v)),
        "person_state" => Ok(json!(person_states(s, arg::<Option<String>>(args, "profile")?.as_deref(), arg::<Option<String>>(args, "capsule")?.as_deref()))),
        "lasting" => Ok(json!(lasting_values(s, arg::<Option<String>>(args, "profile")?.as_deref()))),
        "live_history_as_of" => live_history_as_of(s, &arg::<String>(args, "capsule")?, arg(args, "time_ms")?, &arg::<String>(args, "profile")?).map(|v| json!(v)),
        "effect_requests" => Ok(json!(effect_requests(s, &arg::<String>(args, "profile")?, arg(args, "since_ms")?))),
        "effect_request" => Ok(json!(effect_request(s, &arg::<String>(args, "profile")?, arg(args, "id")?))),
        "client_world" => client_world(s, arg::<Option<String>>(args, "profile")?.as_deref()).map(Value::String),
        // REQ-0015: branches of the world. Opening, saving on, undoing on, promoting and discarding one write; the rest read.
        "branch_open" => branch_open(s, &Maker { kind: arg::<Option<String>>(args, "maker")?.unwrap_or_else(|| "person".into()), id: arg::<String>(args, "profile")? })
            .map(|id| json!(id)),
        "branch_apply" => branch_apply(s, arg(args, "branch")?, &arg::<String>(args, "name")?, &arg::<String>(args, "change_set")?, &mut NoMeter).map(Value::String),
        "branch_undo" => branch_undo(s, arg(args, "branch")?, arg(args, "revision")?, &Maker { kind: arg::<Option<String>>(args, "maker")?.unwrap_or_else(|| "person".into()),
            id: arg::<String>(args, "profile")? }, &mut NoMeter).map(Value::String),
        "promote_branch" => promote_branch(s, arg(args, "branch")?, &Maker::person(&arg::<String>(args, "profile")?), arg(args, "changes")?, &mut NoMeter).map(|v| json!(v)),
        "discard_branch" => discard_branch(s, arg(args, "branch")?, &Maker { kind: arg::<Option<String>>(args, "maker")?.unwrap_or_else(|| "person".into()),
            id: arg::<String>(args, "profile")? }).map(|_| Value::Null),
        "branches" => branches(s).map(|v| json!(v)),
        "read_branch_revision" => branch_revision(s, arg(args, "branch")?).map(|v| json!(v)),
        "branch_read" => branch_read(s, arg(args, "branch")?, &arg::<String>(args, "op")?, &args["args"]),
        "branch_diff" => branch_diff(s, arg(args, "branch")?, &arg::<String>(args, "locale")?, arg::<Option<String>>(args, "person")?.as_deref()),
        _ => return Err(format!("no store call is called {op}")),
    };
    Ok(match outcome {
        Ok(result) => {
            let tables = (request["echo"] == true).then(|| store.tables_json());
            Outcome::Done { result, writes: store.writes, tables }
        }
        Err(refusal) => Outcome::Refused(refusal),
    })
}

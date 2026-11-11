// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010
// trace: BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0022 BRN-0026 BRN-0028 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022
// trace: REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
//! Fork adapters: table reads and one reducer transaction, with host-side timers.
use super::*;
use spacetimedb::{procedure, reducer, ProcedureContext, ReducerContext, Table, log, log_stopwatch::LogStopwatch};

#[table(accessor = checkpoint_job, scheduled(persist_checked_state))]
#[derive(Clone)]
pub struct CheckpointJob {
    #[primary_key]
    pub scheduled_id: u64,
    pub scheduled_at: spacetimedb::ScheduleAt,
}

#[table(accessor = image_job, scheduled(emit_app_image))]
#[derive(Clone)]
pub struct ImageJob {
    #[primary_key]
    pub scheduled_id: u64,
    pub scheduled_at: spacetimedb::ScheduleAt,
}

#[table(accessor = audit_job, scheduled(audit_store))]
#[derive(Clone)]
pub struct AuditJob {
    #[primary_key]
    #[auto_inc]
    pub scheduled_id: u64,
    pub scheduled_at: spacetimedb::ScheduleAt,
}

struct Tables<'a>(&'a ReducerContext);
thread_local! { static CACHE: std::cell::RefCell<SessionCache> = std::cell::RefCell::new(SessionCache::default()); }
// The audit job whose run is in progress. The Fork runs a scheduled reducer in the transaction that still holds its job
// row and deletes that row by id only after the reducer returns, so the running job is never an outstanding one.
thread_local! { static RUNNING_AUDIT: std::cell::Cell<Option<u64>> = const { std::cell::Cell::new(None) }; }
impl Backend for Tables<'_> {
    fn world(&self) -> World { self.0.db.world().singleton().find(0).unwrap_or_default() }
    fn document(&self, ordinal: u64) -> Option<Document> { self.0.db.document().ordinal().find(ordinal) }
    fn rows(&self) -> Rows {
        Rows { documents:self.0.db.document().iter().collect(), capsules:self.0.db.capsule().iter().collect(), text:self.0.db.text_entry().iter().collect(), settings:self.settings() }
    }
    fn capsule(&self,id: &str) -> Option<Capsule> { self.0.db.capsule().id().find(id.to_string()) }
    fn text(&self,id: &str) -> Option<TextEntry> { self.0.db.text_entry().id().find(id.to_string()) }
    fn setting(&self,id: &str) -> Option<SettingValue> { self.0.db.setting_value().id().find(id.to_string()) }
    fn settings(&self) -> Vec<SettingValue> { self.0.db.setting_value().iter().collect() }
    fn person_rows(&self) -> Vec<PersonState> { self.0.db.stored_person_state().iter().collect() }
    fn profile_rows(&self, profile: &str) -> Vec<PersonState> { self.0.db.stored_person_state().profile().filter(profile).collect() }
    fn lasting_rows(&self) -> Vec<LastingValue> { self.0.db.stored_lasting().iter().collect() }
    fn profile_lasting(&self, profile: &str) -> Vec<LastingValue> { self.0.db.stored_lasting().profile().filter(profile).collect() }
    fn document_named(&self, name: &str) -> bool { self.0.db.document().name().filter(name).any(|d| d.active) }
    fn named_document(&self, name: &str) -> Option<Document> { self.0.db.document().name().filter(name).find(|d| d.active) }
    fn checkpoint(&self) -> Option<CheckedState> { self.0.db.checked_state().singleton().find(0) }
    fn image(&self) -> Option<AppImage> { self.0.db.latest_app_image().singleton().find(0) }
    fn notification(&self) -> Option<WorldRevision> { self.0.db.world_revision().singleton().find(0) }
    fn log(&self) -> Vec<ChangeSetLog> { self.0.db.change_set_log().iter().collect() }
    fn live_rows(&self, profile: &str) -> Vec<LiveRecord> {
        let mut rows: Vec<LiveRecord> = self.0.db.live_history().profile().filter(profile).collect();
        rows.sort_by_key(|r| r.seq);
        rows
    }
    fn record_live(&mut self, row: LiveRecord, drop: &[u64]) -> Result<u64, String> {
        for seq in drop { self.0.db.live_history().seq().delete(seq); }
        self.0.db.live_history().try_insert(row).map(|r| r.seq).map_err(|e| e.to_string())
    }
    fn update_live(&mut self, row: LiveRecord, drop: &[u64]) -> Result<(), String> {
        for seq in drop { self.0.db.live_history().seq().delete(seq); }
        if self.0.db.live_history().seq().find(row.seq).is_none() { return Err(format!("Live-state record {} is not kept", row.seq)); }
        self.0.db.live_history().seq().update(row);
        Ok(())
    }
    fn audit(&self) -> Option<StoreAudit> { self.0.db.store_audit().singleton().find(0) }
    fn audit_state(&self) -> Option<AuditState> { self.0.db.audit_state().singleton().find(0) }
    fn commit_audit(&mut self, audit: StoreAudit, state: Option<AuditState>, more: bool) -> Result<(), String> {
        if self.0.db.store_audit().singleton().find(0).is_some() { self.0.db.store_audit().singleton().update(audit); }
        else { self.0.db.store_audit().try_insert(audit).map_err(|e| e.to_string())?; }
        self.0.db.audit_state().singleton().delete(0);
        if let Some(state) = state { self.0.db.audit_state().try_insert(state).map_err(|e| e.to_string())?; }
        if more { schedule_audit(self.0)?; }
        Ok(())
    }
    fn requests(&self, profile: &str) -> Vec<EffectRequest> {
        let mut rows: Vec<EffectRequest> = self.0.db.effect_request().profile().filter(profile).collect();
        rows.sort_by_key(|r| r.id);
        rows
    }
    fn settle(&mut self, row: EffectRequest) -> Result<(), String> {
        if self.0.db.effect_request().id().find(row.id).is_none() { return Err(format!("Effect request {} is not kept", row.id)); }
        self.0.db.effect_request().id().update(row);
        Ok(())
    }
    fn now_ms(&self) -> u64 { u64::try_from(self.0.timestamp.to_micros_since_unix_epoch() / 1000).unwrap_or(0) }
    fn take_cache(&mut self) -> SessionCache { CACHE.with(|cache| std::mem::take(&mut *cache.borrow_mut())) }
    fn put_cache(&mut self, value: SessionCache) { CACHE.with(|cache| *cache.borrow_mut() = value); }
    fn commit(&mut self, patch: Patch) -> Result<(),String> {
        let loading = !self.world().ready;
        for id in patch.delete_documents { self.0.db.document().ordinal().delete(id); }
        for id in patch.delete_capsules { self.0.db.capsule().id().delete(id); }
        for id in patch.delete_settings { self.0.db.setting_value().id().delete(id); }
        for row in patch.rows.documents {
            self.0.db.document().try_insert(row).map_err(|e| e.to_string())?;
        }
        for row in patch.rows.capsules {
            if !loading { self.0.db.capsule().id().delete(&row.id); }
            self.0.db.capsule().try_insert(row).map_err(|e| e.to_string())?;
        }
        for row in patch.rows.text {
            if !loading { self.0.db.text_entry().id().delete(&row.id); }
            self.0.db.text_entry().try_insert(row).map_err(|e| e.to_string())?;
        }
        for row in patch.rows.settings {
            if !loading { self.0.db.setting_value().id().delete(&row.id); }
            self.0.db.setting_value().try_insert(row).map_err(|e| e.to_string())?;
        }
        for id in patch.delete_states { self.0.db.stored_person_state().id().delete(id); }
        for row in patch.states {
            self.0.db.stored_person_state().id().delete(&row.id);
            self.0.db.stored_person_state().try_insert(row).map_err(|e| e.to_string())?;
        }
        for id in patch.delete_lasting { self.0.db.stored_lasting().id().delete(id); }
        for row in patch.lasting {
            self.0.db.stored_lasting().id().delete(&row.id);
            self.0.db.stored_lasting().try_insert(row).map_err(|e| e.to_string())?;
        }
        if let Some(state) = patch.checkpoint {
            self.0.db.checked_state().singleton().delete(0);
            self.0.db.checked_state().try_insert(state).map_err(|e| e.to_string())?;
        }
        if let Some(image) = patch.image {
            self.0.db.latest_app_image().singleton().delete(0);
            self.0.db.latest_app_image().try_insert(image).map_err(|e| e.to_string())?;
        }
        // A log entry is only ever inserted: one at a revision already logged fails, and the transaction with it.
        if let Some(row) = patch.log { self.0.db.change_set_log().try_insert(row).map_err(|e| e.to_string())?; }
        for row in patch.requests { self.0.db.effect_request().try_insert(row).map_err(|e| e.to_string())?; }
        // A new revision, or a sealed load, is audited after commit; one outstanding run coalesces them.
        if patch.notification.is_some() { schedule_audit(self.0)?; }
        if let Some(row) = patch.notification {
            if self.0.db.world_revision().singleton().find(0).is_some() {
                self.0.db.world_revision().singleton().update(row);
            } else {
                self.0.db.world_revision().try_insert(row).map_err(|e| e.to_string())?;
            }
        }
        // One outstanding task coalesces accepted revisions; it persists the latest checked world after commit.
        if patch.world.checkpoint_pending && self.0.db.checkpoint_job().scheduled_id().find(0).is_none() {
            self.0.db.checkpoint_job().try_insert(CheckpointJob { scheduled_id:0, scheduled_at:self.0.timestamp.into() })
                .map_err(|e| e.to_string())?;
        }
        if patch.world.image_pending && self.0.db.image_job().scheduled_id().find(0).is_none() {
            self.0.db.image_job().try_insert(ImageJob { scheduled_id:0, scheduled_at:self.0.timestamp.into() })
                .map_err(|e| e.to_string())?;
        }
        if self.0.db.world().singleton().find(0).is_some() {
            self.0.db.world().singleton().update(patch.world);
        } else {
            self.0.db.world().insert(patch.world);
        }
        // The caller propagates every error, so the Fork aborts all earlier writes in this transaction.
        Ok(())
    }
}
#[reducer]
pub fn persist_checked_state(ctx: &ReducerContext, _job: CheckpointJob) -> Result<(),String> {
    if ctx.sender() != ctx.database_identity() { return Err("checkpoint persistence is scheduled by the module".into()); }
    super::persist_checked_state(&mut Tables(ctx))
}
#[reducer]
pub fn emit_app_image(ctx: &ReducerContext, _job: ImageJob) -> Result<(),String> {
    if ctx.sender() != ctx.database_identity() { return Err("image emission is scheduled by the module".into()); }
    let mut store = Tables(ctx);
    let revision = store.world().revision;
    let result = super::emit_app_image(&mut store);
    if let Err(error) = &result {
        log::error!("APP_IMAGE_EMIT_FAILED {}", json!({"revision":revision,"error":error}));
    }
    result
}
fn schedule_audit(ctx: &ReducerContext) -> Result<(), String> {
    let running = RUNNING_AUDIT.with(std::cell::Cell::get);
    if ctx.db.audit_job().iter().any(|job| Some(job.scheduled_id) != running) { return Ok(()); }
    // Ids come from the sequence and are never reused, so the next run's row can't be the one the Fork deletes.
    ctx.db.audit_job().try_insert(AuditJob { scheduled_id:0, scheduled_at:ctx.timestamp.into() }).map(|_| ()).map_err(|e| e.to_string())
}
/// Goal 26: one batch of the store's audit per run, scheduled after commits; a failed audit is logged with its report.
#[reducer]
pub fn audit_store(ctx: &ReducerContext, job: AuditJob) -> Result<(),String> {
    if ctx.sender() != ctx.database_identity() { return Err("the store audit is scheduled by the module".into()); }
    let mut store = Tables(ctx);
    RUNNING_AUDIT.with(|running| running.set(Some(job.scheduled_id)));
    let ran = super::audit_store(&mut store, AUDIT_BATCH_CAPSULES);
    RUNNING_AUDIT.with(|running| running.set(None));
    ran?;
    if let Some(audit) = store.audit().filter(|audit| audit.status == "failed" && audit.finished_ms == store.now_ms()) {
        log::error!("STORE_AUDIT_FAILED {}", json!({"revision":audit.revision,"refusals":audit.refusals}));
    }
    Ok(())
}
/// Clients and scripts read the store audit's report through this procedure (goal 26).
#[procedure]
pub fn read_store_audit(ctx: &mut ProcedureContext) -> Option<StoreAudit> {
    ctx.with_tx(|tx| super::store_audit(&Tables(tx)))
}
fn linear_bytes() -> usize { core::arch::wasm32::memory_size::<0>() * 65536 }
#[derive(Default)]
struct Timers { span: Option<LogStopwatch>, phase: &'static str }
impl Meter for Timers {
    fn start(&mut self, phase: &'static str) {
        self.phase = phase;
        self.span = Some(LogStopwatch::new(&format!("s4/{phase}")));
    }
    fn end(&mut self) {
        drop(self.span.take());
        log::info!("S4_MEMORY {}", json!({"phase":self.phase,"linear_bytes":linear_bytes()}));
    }
}
#[reducer]
pub fn load_world_batch(ctx: &ReducerContext, batch: String, finish: bool) -> Result<(),String> {
    log::info!("S4_LOAD_BEGIN {}",json!({"linear_bytes":linear_bytes()}));
    let total = LogStopwatch::new("s4/load");
    let outcome = super::load_world_batch(&mut Tables(ctx), &batch, finish);
    drop(total);
    log::info!("S4_LOAD_END {}",json!({"accepted":outcome.is_ok(),"linear_bytes":linear_bytes()}));
    outcome
}
/// Clients read stored values through this procedure: the non-personal values and the given person's own personal
/// values, optionally for one capsule. Another person's personal values are never returned.
#[procedure]
pub fn setting_values(ctx: &mut ProcedureContext, capsule: Option<String>, person: Option<String>) -> Vec<SettingValue> {
    ctx.with_tx(|tx| super::setting_values(&Tables(tx), capsule.as_deref(), person.as_deref()))
}
/// Clients read a profile's person state through this procedure: only that profile's rows, optionally for one capsule.
/// With no profile it returns nothing; another profile's rows are never returned (REQ-0022).
#[procedure]
pub fn person_state(ctx: &mut ProcedureContext, profile: Option<String>, capsule: Option<String>) -> Vec<PersonState> {
    ctx.with_tx(|tx| super::person_states(&Tables(tx), profile.as_deref(), capsule.as_deref()))
}
/// Clients read lasting variable values through this procedure (decision variable_lifetimes): the world's, and the given
/// profile's own when one is named. Another profile's values are never returned (REQ-0022).
#[procedure]
pub fn lasting(ctx: &mut ProcedureContext, profile: Option<String>) -> Vec<LastingValue> {
    ctx.with_tx(|tx| super::lasting_values(&Tables(tx), profile.as_deref()))
}
/// Clients read content history through this procedure (ticket 2759, goal 24): at most `limit` saved change sets the given
/// person may see, newest first, each summarised by its revision, name, maker, saved time, intent and the counts of its
/// entries that person may see. A change set holding only another person's or profile's entries is left out, and a
/// change set's text is never returned (REQ-0022, REQ-0045).
#[procedure]
pub fn history(ctx: &mut ProcedureContext, limit: u32, person: Option<String>) -> Result<Vec<HistoryEntry>,String> {
    ctx.with_tx(|tx| super::history(&Tables(tx), limit, person.as_deref()))
}
/// Clients read the stored values as they held right after a saved revision through this procedure (goal 7): what
/// setting_values gave the same reader then, worked out from now by walking the change set log back, with what the log
/// can't say named in `unknown`. A revision outside the log is refused with the range it covers. It never returns a
/// change set's text or another person's personal values (REQ-0022).
#[procedure]
pub fn setting_values_as_of(ctx: &mut ProcedureContext, revision: u64, capsule: Option<String>, person: Option<String>) -> Result<SettingValuesAsOf,String> {
    ctx.with_tx(|tx| super::setting_values_as_of(&Tables(tx), revision, capsule.as_deref(), person.as_deref()))
}
/// The same as of a time (goal 24): the values that held at `time_ms`, milliseconds since 1970, at the last revision
/// history shows the reader saved at or before it. A time before the oldest of those or after now is refused, naming the
/// saved times the reader's history covers.
#[procedure]
pub fn setting_values_as_of_time(ctx: &mut ProcedureContext, time_ms: u64, capsule: Option<String>, person: Option<String>) -> Result<SettingValuesAsOf,String> {
    ctx.with_tx(|tx| super::setting_values_as_of_time(&Tables(tx), time_ms, capsule.as_deref(), person.as_deref()))
}
/// Clients redraw the app as it stood right after a saved revision through this procedure (goal 24d): the image the
/// store would have emitted then, for that reader, with every later change set walked back. What the log can't give
/// refuses the redraw, naming it (REQ-0045). Reading writes nothing.
#[procedure]
pub fn image_as_of(ctx: &mut ProcedureContext, revision: u64, person: Option<String>) -> Result<AppImage,String> {
    ctx.with_tx(|tx| super::image_as_of(&Tables(tx), revision, person.as_deref()))
}
#[procedure]
pub fn app_image(ctx: &mut ProcedureContext) -> Option<AppImage> {
    ctx.with_tx(|tx| super::app_image(&Tables(tx)))
}
#[procedure]
pub fn read_world_revision(ctx: &mut ProcedureContext) -> Option<WorldRevision> {
    ctx.with_tx(|tx| super::world_revision(&Tables(tx)))
}
/// Clients read the world they check their change sets against before sending them through this procedure (goal 26b):
/// the stored documents with only what the given profile may read, as JSON for the compiler's capc_open.
#[procedure]
pub fn client_world(ctx: &mut ProcedureContext, profile: Option<String>) -> Result<String,String> {
    ctx.with_tx(|tx| super::client_world(&Tables(tx), profile.as_deref()))
}
/// A store published from a newer build adopts the core catalogue and the themes that build ships (decision
/// revision_writes_rulings Q2; shipped_theme_repair): one checked revision, or a refusal with nothing written. It takes
/// no content from its caller. scripts/dev_store.py calls it after republishing.
#[reducer]
pub fn adopt_shipped_core(ctx: &ReducerContext) -> Result<(),String> {
    let outcome = super::adopt_shipped_core(&mut Tables(ctx));
    log::info!("CORE_ADOPT {}", json!({"outcome":match &outcome { Ok(o) => o.clone(), Err(e) => e.clone() },"accepted":outcome.is_ok()}));
    outcome.map(|_| ())
}
/// Undo (ticket 2782): the logged change set at `revision`, the profile's own, undone as one new checked change set that
/// puts back what its set and reset entries replaced, or a refusal with the reason and nothing written. The store builds
/// it from the log itself, so no client reads another change set's text.
#[reducer]
pub fn undo_change_set(ctx: &ReducerContext, revision: u64, profile: String) -> Result<(),String> {
    log::info!("UNDO_BEGIN {}", json!({"revision":revision,"linear_bytes":linear_bytes()}));
    let outcome = super::undo_change_set(&mut Tables(ctx), revision, &profile, &mut Timers::default());
    log::info!("UNDO_END {}", json!({"revision":revision,"accepted":outcome.is_ok(),"linear_bytes":linear_bytes()}));
    outcome.map(|_| ())
}
/// Records one capsule's live state for a profile (goal 24e, REQ-0045): `record` is {state, box, signals}, `retention`
/// how long the store keeps that capsule's history ({keep: person}, {keep: count, count} or {keep: span, span_ms}). A
/// secret value, a secret capsule or anything malformed is refused; retention is kept in the same transaction. `fresh` is
/// the first record the app sends for the capsule since it opened, which never stretches an earlier record's coverage.
#[reducer]
pub fn record_live_state(ctx: &ReducerContext, profile: String, capsule: String, record: String, retention: String, fresh: bool) -> Result<(),String> {
    super::record_live_state(&mut Tables(ctx), &profile, &capsule, &record, &retention, fresh).map(|_| ())
}
/// Clients read a capsule's live state at a time through this procedure (goal 24e): only the given profile's records, the
/// last kept by then, or a refusal naming the times its history covers.
#[procedure]
pub fn live_history_as_of(ctx: &mut ProcedureContext, capsule: String, time_ms: u64, profile: String) -> Result<LiveRecord,String> {
    ctx.with_tx(|tx| super::live_history_as_of(&Tables(tx), &capsule, time_ms, &profile))
}
/// Roll back (goal 24c, REQ-0046), checked only: which capsules changed since `revision`, which a rollback of
/// `capsules` adds and why, and the check's report for the whole change set (`change_set` carrying the values chosen,
/// its maker and intent), as JSON. Nothing is saved, and no capsule's definition is returned.
#[procedure]
pub fn rollback_plan(ctx: &mut ProcedureContext, revision: u64, capsules: Vec<String>, change_set: String) -> Result<String,String> {
    ctx.with_tx(|tx| super::rollback(&mut Tables(tx), revision, &capsules, &change_set, true, &mut Timers::default()).map(|plan| plan.json().to_string()))
}
/// Roll back (goal 24c, REQ-0046): `capsules` and the capsules their rollback needs put back as they were right after
/// `revision`, with `change_set`'s values, as one checked change set, or a refusal with the reasons and nothing written.
/// The store builds the definitions from the log itself, so no client reads or sends them.
#[reducer]
pub fn rollback_capsules(ctx: &ReducerContext, revision: u64, capsules: Vec<String>, change_set: String) -> Result<(),String> {
    let outcome = super::rollback(&mut Tables(ctx), revision, &capsules, &change_set, false, &mut Timers::default());
    log::info!("ROLLBACK {}", json!({"revision":revision,"capsules":capsules.len(),"accepted":outcome.is_ok()}));
    outcome.map(|_| ())
}
/// Saves a command (goal 25c, REQ-0048): its change set, and its effects (`requests`, a JSON array of {effect, ports}) as
/// requests awaiting `profile`'s approval, tied to the revision the change set makes, in one transaction.
#[reducer]
pub fn apply_command(ctx: &ReducerContext, name: String, change_set: String, profile: String, requests: String) -> Result<(),String> {
    super::apply_command(&mut Tables(ctx), &name, &change_set, &profile, &requests, &mut Timers::default()).map(|_| ())
}
/// Settles one of `profile`'s awaiting effect requests (goal 25c) as done, failed (with `reason`) or refused.
#[reducer]
pub fn settle_request(ctx: &ReducerContext, id: u64, profile: String, state: String, reason: String) -> Result<(),String> {
    super::settle_request(&mut Tables(ctx), id, &profile, &state, &reason)
}
/// Clients read a profile's effect requests through this procedure (goal 25c): those awaiting, and those that ended at or
/// after `since_ms`; one past its expiry reads as expired.
#[procedure]
pub fn effect_requests(ctx: &mut ProcedureContext, profile: String, since_ms: u64) -> Vec<EffectRequest> {
    ctx.with_tx(|tx| super::effect_requests(&Tables(tx), &profile, since_ms))
}
#[reducer]
pub fn apply_change_set(ctx: &ReducerContext, name: String, change_set: String) -> Result<(),String> {
    log::info!("S4_BEGIN {}", json!({"name":name,"linear_bytes":linear_bytes()}));
    let total = LogStopwatch::new("s4/total");
    let outcome = super::apply_change_set(&mut Tables(ctx), &name, &change_set, &mut Timers::default());
    drop(total);
    log::info!("S4_END {}", json!({"name":name,"accepted":outcome.is_ok(),"linear_bytes":linear_bytes()}));
    outcome.map(|_| ())
}

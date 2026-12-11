// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010
// trace: BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0022 BRN-0026 BRN-0028 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022
// trace: REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
//! Native table model for the same reducer logic, including injected transaction failures.
use super::*;

/// Plan outside the module, preserving source order (and therefore diagnostic
/// order and checkpoint bytes). Closing every forward dependency over a range
/// puts every reference cycle in one batch. A source document is never split.
pub fn plan_load(documents: &[(String,String)], batch_capsules: usize) -> Result<Vec<Vec<(String,String)>>,String> {
    if batch_capsules == 0 { return Err("load batch size must be positive".into()); }
    let mut checked = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(documents));
    let verdict = checked.check_documents(&[],0);
    if !verdict.accepted() { return Err(report(&verdict)); }
    order_load(documents, batch_capsules)
}

#[cfg(test)]
// trace: TST-0008
mod ordering_tests {
    use super::*;
    #[test]
    fn forward_references_and_cycles_close_before_the_next_batch() {
        let doc = |id: &str, reference: &str| (format!("{id}.json"),json!({"schema":"capsuleer/capsule@1","id":id,"reference":reference}).to_string());
        let docs = vec![doc("a","c"),doc("b","a"),doc("c","a"),doc("d","c")];
        let batches = order_load(&docs,1).unwrap();
        assert_eq!(batches, vec![docs[..3].to_vec(),docs[3..].to_vec()]);
        assert_eq!(batches.into_iter().flatten().collect::<Vec<_>>(),docs);
    }

    #[test]
    fn setting_keys_at_every_depth_close_over_their_provider() {
        for keyed in [json!({"values":{"content.later.flag":true}}),
            json!({"types":[{"defaults":{"content.later.flag":true}}]}),
            json!({"types":[{"policy":{"content.later.flag":"on"}}]})] {
            let docs = vec![("setter.json".into(),json!({"schema":"capsuleer/capsule@1","nested":keyed}).to_string()),
                ("middle.json".into(),json!({"schema":"capsuleer/capsule@1"}).to_string()),
                ("package.json".into(),json!({"schema":"capsuleer/package@1","settings":[{"id":"content.later.flag"}]}).to_string())];
            assert_eq!(order_load(&docs,1).unwrap(),vec![docs]);
        }
    }

    /// Ticket 1543: a trial's set or reset closes over the stored value it addresses, though the value declares no id.
    #[test]
    fn set_and_reset_entries_close_over_the_stored_values_they_address() {
        let stored = json!({"schema":"capsuleer/setting-value@1","capsule":"*","setting":"logic.max_nodes","scope":"system","revision":1});
        for (set, reset) in [(json!([{"value":stored,"replaces_revision":1}]), json!([])), (json!([]), json!([stored]))] {
            let docs = vec![("trial.json".into(),json!({"schema":"capsuleer/change-set@1","set":set,"reset":reset}).to_string()),
                ("middle.json".into(),json!({"schema":"capsuleer/capsule@1"}).to_string()),
                ("value.json".into(),stored.to_string())];
            assert_eq!(order_load(&docs,1).unwrap(),vec![docs]);
        }
    }
}
#[derive(Clone, Default, Debug, PartialEq)]
pub struct MemoryStore {
    pub documents: BTreeMap<u64,Document>,
    pub capsules: BTreeMap<String,Capsule>,
    pub text: BTreeMap<String,TextEntry>,
    pub settings: BTreeMap<String,SettingValue>,
    pub states: BTreeMap<String,PersonState>,
    pub lasting: BTreeMap<String,LastingValue>,
    pub metadata: World,
    pub fail_after: Option<usize>,
    pub checked: Option<CheckedState>,
    pub image: Option<AppImage>,
    pub notification: Option<WorldRevision>,
    /// The change set log by revision (ticket 2759).
    pub log: BTreeMap<u64,ChangeSetLog>,
    /// The time a save is stamped with, in ms. The module stamps its transaction's time; this model keeps a fixed clock
    /// that tests set, so two stores given the same calls stay equal.
    pub clock_ms: u64,
    pub cache: SessionCache,
    /// Plays a build that ships another setting catalogue version (ticket 2649); None ships this build's.
    pub ships_catalogue: Option<u64>,
    /// Plays another build's setting catalogue releases by version; a version not here is this build's.
    pub releases: BTreeMap<u64, ReleasedCatalogue>,
    /// Live-state records by seq (goal 24e), and the last seq given, as the module's auto_inc gives them.
    pub live: BTreeMap<u64, LiveRecord>,
    pub live_seq: u64,
    /// The store audit's report and the checked prefix it carries between batches (goal 26).
    pub audit: Option<StoreAudit>,
    pub audit_state: Option<AuditState>,
    /// Whether an audit run is due: the module schedules one after a commit that tells clients of a new revision, and
    /// after a run that leaves batches to check.
    pub audit_due: bool,
    /// Effect requests by id (goal 25c), and the last id given, as the module's auto_inc gives them.
    pub requests: BTreeMap<u64, EffectRequest>,
    pub request_seq: u64,
    /// Open branches by id (REQ-0015), and the last id given.
    pub branches: BTreeMap<u64, Branch>,
    pub branch_seq: u64,
}
impl MemoryStore {
    /// Runs the audit the module would schedule, batch after batch, until none is due; gives how many runs it took.
    pub fn run_audit(&mut self, batch_capsules: usize) -> Result<usize, String> {
        let mut runs = 0;
        while self.audit_due {
            self.audit_due = false;
            audit_store(self, batch_capsules)?;
            runs += 1;
        }
        Ok(runs)
    }
    /// Plays a build that released exactly what `change`'s catalogue steps save from this store's world: each step's
    /// resulting catalogue, and its carried migration.
    pub fn plays_release(&mut self, change: &Value) {
        let documents = materialize(self.rows()).expect("the world materializes");
        let session = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&documents));
        for entry in list(&change["catalogues"]) {
            let revision = session.catalogue_revision(entry).expect("the step names the held catalogue");
            let version = revision.catalogue.1["version"].as_u64().expect("the step names an integer version");
            self.releases.insert(version, ReleasedCatalogue { catalogue: revision.catalogue.1, migration: revision.carried });
        }
    }
}
impl Backend for MemoryStore {
    fn world(&self) -> World { self.metadata.clone() }
    fn document(&self, ordinal: u64) -> Option<Document> { self.documents.get(&ordinal).cloned() }
    fn rows(&self) -> Rows { Rows { documents:self.documents.values().cloned().collect(), capsules:self.capsules.values().cloned().collect(), text:self.text.values().cloned().collect(), settings:self.settings() } }
    fn capsule(&self,id: &str) -> Option<Capsule> { self.capsules.get(id).cloned() }
    fn text(&self,id: &str) -> Option<TextEntry> { self.text.get(id).cloned() }
    fn setting(&self,id: &str) -> Option<SettingValue> { self.settings.get(id).cloned() }
    fn settings(&self) -> Vec<SettingValue> { self.settings.values().cloned().collect() }
    fn person_rows(&self) -> Vec<PersonState> { self.states.values().cloned().collect() }
    fn profile_rows(&self, profile: &str) -> Vec<PersonState> { self.states.values().filter(|r| r.profile == profile).cloned().collect() }
    fn lasting_rows(&self) -> Vec<LastingValue> { self.lasting.values().cloned().collect() }
    fn profile_lasting(&self, profile: &str) -> Vec<LastingValue> { self.lasting.values().filter(|r| r.profile == profile).cloned().collect() }
    fn document_named(&self, name: &str) -> bool { self.documents.values().any(|d| d.active && d.name == name) }
    fn named_document(&self, name: &str) -> Option<Document> { self.documents.values().find(|d| d.active && d.name == name).cloned() }
    fn ships_catalogue_version(&self) -> u64 { self.ships_catalogue.unwrap_or_else(shipped_catalogue_version) }
    fn released_catalogue(&self, version: u64) -> Option<ReleasedCatalogue> { self.releases.get(&version).cloned().or_else(|| released_catalogue(version)) }
    fn checkpoint(&self) -> Option<CheckedState> { self.checked.clone() }
    fn image(&self) -> Option<AppImage> { self.image.clone() }
    fn notification(&self) -> Option<WorldRevision> { self.notification.clone() }
    fn log(&self) -> Vec<ChangeSetLog> { self.log.values().cloned().collect() }
    fn live_rows(&self, profile: &str) -> Vec<LiveRecord> { self.live.values().filter(|r| r.profile == profile).cloned().collect() }
    fn record_live(&mut self, mut row: LiveRecord, drop: &[u64]) -> Result<u64, String> {
        for seq in drop { self.live.remove(seq); }
        self.live_seq += 1;
        row.seq = self.live_seq;
        self.live.insert(row.seq, row);
        Ok(self.live_seq)
    }
    fn update_live(&mut self, row: LiveRecord, drop: &[u64]) -> Result<(), String> {
        for seq in drop { self.live.remove(seq); }
        let kept = self.live.get_mut(&row.seq).ok_or_else(|| format!("Live-state record {} is not kept", row.seq))?;
        *kept = row;
        Ok(())
    }
    fn audit(&self) -> Option<StoreAudit> { self.audit.clone() }
    fn audit_state(&self) -> Option<AuditState> { self.audit_state.clone() }
    fn commit_audit(&mut self, audit: StoreAudit, state: Option<AuditState>, more: bool) -> Result<(), String> {
        self.audit = Some(audit);
        self.audit_state = state;
        self.audit_due = more;
        Ok(())
    }
    fn requests(&self, profile: &str) -> Vec<EffectRequest> { self.requests.values().filter(|r| r.profile == profile).cloned().collect() }
    fn settle(&mut self, row: EffectRequest) -> Result<(), String> {
        let kept = self.requests.get_mut(&row.id).ok_or_else(|| format!("Effect request {} is not kept", row.id))?;
        *kept = row;
        Ok(())
    }
    fn add_requests(&mut self, rows: Vec<EffectRequest>) -> Result<Vec<u64>, String> {
        Ok(rows.into_iter().map(|mut row| {
            self.request_seq += 1;
            row.id = self.request_seq;
            self.requests.insert(row.id, row);
            self.request_seq
        }).collect())
    }
    fn branches(&self) -> Vec<Branch> { self.branches.values().cloned().collect() }
    fn branch_seq(&self) -> u64 { self.branch_seq }
    fn put_branch(&mut self, row: Branch) -> Result<(), String> {
        if !self.branches.contains_key(&row.id) {
            if row.id != self.branch_seq + 1 { return Err(format!("branch {} is neither kept nor the next id", row.id)); }
            self.branch_seq = row.id;
        }
        self.branches.insert(row.id, row);
        Ok(())
    }
    fn drop_branch(&mut self, id: u64) -> Result<(), String> {
        self.branches.remove(&id).map(|_| ()).ok_or_else(|| format!("branch {id} is not kept"))
    }
    fn now_ms(&self) -> u64 { self.clock_ms }
    fn take_cache(&mut self) -> SessionCache { std::mem::take(&mut self.cache) }
    fn put_cache(&mut self, cache: SessionCache) { self.cache = cache; }
    fn commit(&mut self, patch: Patch) -> Result<(),String> {
        if !self.metadata.ready {
            let mut caps = std::collections::BTreeSet::new();
            let mut text = std::collections::BTreeSet::new();
            if patch.rows.capsules.iter().any(|c| self.capsules.contains_key(&c.id) || !caps.insert(&c.id)) {
                return Err("duplicate capsule while loading".into());
            }
            if patch.rows.text.iter().any(|t| self.text.contains_key(&t.id) || !text.insert(&t.id)) {
                return Err("duplicate text while loading".into());
            }
            let mut settings = std::collections::BTreeSet::new();
            if patch.rows.settings.iter().any(|v| self.settings.contains_key(&v.id) || !settings.insert(&v.id)) {
                return Err("duplicate stored setting value while loading".into());
            }
        }
        // The module try_inserts each document row after its deletes, and ordinal is the table's primary key, so a row for an
        // ordinal that is neither new nor deleted in the same patch fails there; it fails here the same way, before any write
        // (review round 1 of ticket 2608: a rewritten type document must be deleted and inserted, not overwritten).
        let mut inserted = std::collections::BTreeSet::new();
        if let Some(d) = patch.rows.documents.iter().find(|d| (self.documents.contains_key(&d.ordinal) && !patch.delete_documents.contains(&d.ordinal))
            || !inserted.insert(d.ordinal)) {
            return Err(format!("document ordinal {} is already stored; delete it in the same patch to replace it", d.ordinal));
        }
        // The module only inserts log entries, so one at a revision already logged fails there, before any write here.
        if let Some(row) = patch.log.as_ref().filter(|row| self.log.contains_key(&row.revision)) {
            return Err(format!("change set log revision {} is already kept; the log is never rewritten", row.revision));
        }
        // Fault injection alone needs a recovery copy; measured calls use ordinary point writes.
        let backup = self.fail_after.map(|_| self.clone());
        let mut count = 0;
        macro_rules! wrote { () => {
            count += 1;
            if self.fail_after == Some(count) {
                *self = backup.unwrap();
                return Err("injected write failure; transaction rolled back".into());
            }
        }; }
        for id in patch.delete_documents { self.documents.remove(&id); wrote!(); }
        for id in patch.delete_capsules { self.capsules.remove(&id); wrote!(); }
        for id in patch.delete_settings { self.settings.remove(&id); wrote!(); }
        for d in patch.rows.documents { self.documents.insert(d.ordinal,d); wrote!(); }
        for c in patch.rows.capsules { self.capsules.insert(c.id.clone(),c); wrote!(); }
        for t in patch.rows.text { self.text.insert(t.id.clone(),t); wrote!(); }
        for v in patch.rows.settings { self.settings.insert(v.id.clone(),v); wrote!(); }
        for id in patch.delete_states { self.states.remove(&id); wrote!(); }
        for r in patch.states { self.states.insert(r.id.clone(),r); wrote!(); }
        for id in patch.delete_lasting { self.lasting.remove(&id); wrote!(); }
        for r in patch.lasting { self.lasting.insert(r.id.clone(),r); wrote!(); }
        if let Some(state) = patch.checkpoint { self.checked = Some(state); wrote!(); }
        if let Some(image) = patch.image { self.image = Some(image); wrote!(); }
        if let Some(row) = patch.log { self.log.insert(row.revision,row); wrote!(); }
        for mut row in patch.requests { self.request_seq += 1; row.id = self.request_seq; self.requests.insert(row.id, row); wrote!(); }
        if let Some(row) = patch.notification { self.notification = Some(row); self.audit_due = true; wrote!(); }
        self.metadata = patch.world;
        wrote!();
        Ok(())
    }
}

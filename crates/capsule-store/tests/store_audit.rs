// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0024 REQ-0025 ARC-0014 IMP-0010 TST-0008
//! Goal 26: the store audits itself after commits, checking the whole materialised world again in batches, and names
//! what a corrupted store holds that the world's rules refuse.
use capsule_store::{*, native::{self, MemoryStore}};
use serde_json::{json, Value};

/// One capsule per batch: the baseline world, its forward references closed, still needs several audit runs.
const BATCH: usize = 1;

fn loaded() -> MemoryStore {
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(*embedded::WITH_EXAMPLES).to_string(), true).unwrap();
    emit_app_image(&mut store).unwrap();
    store
}
fn batches() -> usize {
    let docs: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().filter(|(_, t)| !t.contains("\"capsuleer/change-set@1\""))
        .map(|(n, t)| (n.to_string(), t.to_string())).collect();
    native::plan_load(&docs, BATCH).unwrap().len()
}
fn save(store: &mut MemoryStore, base: u64, title: &str) {
    let change = json!({"schema":"capsuleer/change-set@1","id":"audit.revision",
        "made_by":{"kind":"agent","id":"builder"},"intent":"Rename a title.",
        "base_world_revision":base,"check_only":false,"put":[],"delete":[],
        "text":{"en-GB":{"capsule.rooms.main.title":title}},"set":[],"reset":[]});
    apply_change_set(store, "audit-revision", &change.to_string(), &mut NoMeter).unwrap();
}
fn damage(store: &mut MemoryStore, id: &str) {
    let mut body: Value = serde_json::from_str(&store.capsules[id].body).unwrap();
    body["type"]["id"] = json!("missing.type");
    store.capsules.get_mut(id).unwrap().body = body.to_string();
}

#[test]
fn a_sealed_load_is_audited_batch_by_batch_and_passes() {
    let mut store = loaded();
    assert!(store.audit_due, "sealing the load schedules the audit");
    let expected = batches();
    assert!(expected >= 2, "the baseline needs more than one audit run at {BATCH} capsule per batch");
    store.clock_ms = 5;
    assert_eq!(store.run_audit(BATCH).unwrap(), expected, "one run per batch");
    let audit = store_audit(&store).unwrap();
    assert_eq!(audit, StoreAudit { singleton:0, revision:0, status:"passed".into(), batch:expected as u64, batches:expected as u64,
        refusals:String::new(), started_ms:5, finished_ms:5 });
    assert_eq!(store.audit_state, None, "a finished audit carries no prefix");
    // An audited revision is left alone.
    let before = store.clone();
    assert!(!audit_store(&mut store, BATCH).unwrap());
    assert_eq!(store, before);
}

#[test]
fn a_corrupted_capsule_is_named_by_the_audit_and_nothing_else_is_written() {
    let mut store = loaded();
    damage(&mut store, "rooms.main");
    let tables = (store.capsules.clone(), store.documents.clone(), store.settings.clone(), store.metadata.clone(), store.log.clone());
    store.run_audit(BATCH).unwrap();
    let audit = store_audit(&store).unwrap();
    assert_eq!(audit.status, "failed");
    assert!(audit.refusals.contains("\"refusals\""), "the compiler's report: {}", audit.refusals);
    assert!(audit.refusals.contains("rooms.main"), "the report names the corrupted capsule: {}", audit.refusals);
    assert!(audit.refusals.contains("missing.type"), "and what it refers to: {}", audit.refusals);
    assert_eq!((store.capsules.clone(), store.documents.clone(), store.settings.clone(), store.metadata.clone(), store.log.clone()), tables);
    assert!(!store.audit_due, "a failed audit stops until the next revision");
}

#[test]
fn a_row_that_cannot_be_read_is_named() {
    let mut store = loaded();
    store.capsules.get_mut("rooms.main").unwrap().body = "{not json".into();
    store.run_audit(BATCH).unwrap();
    let audit = store_audit(&store).unwrap();
    assert_eq!(audit.status, "failed");
    assert!(audit.refusals.starts_with("capsule rooms.main: "), "{}", audit.refusals);
}

#[test]
fn corruption_after_an_audit_is_found_at_the_next_revision() {
    let mut store = loaded();
    store.run_audit(BATCH).unwrap();
    assert_eq!(store_audit(&store).unwrap().status, "passed");
    // A row damaged outside the reducers; a later save checks only what it touches, so it is accepted.
    damage(&mut store, "rooms.main");
    save(&mut store, 0, "Another title");
    assert!(store.audit_due, "the save schedules the audit");
    store.run_audit(BATCH).unwrap();
    let audit = store_audit(&store).unwrap();
    assert_eq!((audit.revision, audit.status.as_str()), (1, "failed"));
    assert!(audit.refusals.contains("rooms.main"), "{}", audit.refusals);
}

#[test]
fn a_save_during_an_audit_restarts_it_at_the_new_revision() {
    let mut store = loaded();
    store.audit_due = false;
    assert!(audit_store(&mut store, BATCH).unwrap());
    assert_eq!((store_audit(&store).unwrap().revision, store_audit(&store).unwrap().batch), (0, 1));
    store.clock_ms = 9;
    save(&mut store, 0, "Another title");
    assert_eq!(store.run_audit(BATCH).unwrap(), batches(), "the new revision is checked from its first batch");
    let audit = store_audit(&store).unwrap();
    assert_eq!((audit.revision, audit.status.as_str(), audit.started_ms), (1, "passed", 9));
}

#[test]
fn a_lost_or_foreign_prefix_restarts_the_audit_instead_of_failing_it() {
    let mut store = loaded();
    store.audit_due = false;
    assert!(audit_store(&mut store, BATCH).unwrap());
    store.audit_state.as_mut().unwrap().bytes[10] ^= 0xff;
    assert!(audit_store(&mut store, BATCH).unwrap());
    let audit = store_audit(&store).unwrap();
    assert_eq!((audit.status.as_str(), audit.batch), ("running", 0), "a checksum failure is no finding about the world");
    store.audit_due = true;
    assert_eq!(store.run_audit(BATCH).unwrap(), batches());
    assert_eq!(store_audit(&store).unwrap().status, "passed");
}

#[test]
fn an_unloaded_world_is_not_audited() {
    let mut store = MemoryStore::default();
    assert!(!audit_store(&mut store, BATCH).unwrap());
    assert_eq!(store_audit(&store), None);
}

#[test]
fn a_stored_change_set_is_a_proposal_the_audit_does_not_try_against_the_world() {
    let mut store = loaded();
    // A shipped example change set, rewritten so that trying it would refuse: its put names a type no catalogue declares.
    let (ordinal, mut doc) = store.documents.iter().find_map(|(ordinal, d)| {
        let doc: Value = serde_json::from_str(&d.template).unwrap();
        (doc["schema"] == "capsuleer/change-set@1" && !doc["put"].as_array().unwrap().is_empty()).then(|| (*ordinal, doc))
    }).expect("the baseline keeps an example change set with a put");
    doc["put"][0]["capsule"]["type"]["id"] = json!("missing.type");
    store.documents.get_mut(&ordinal).unwrap().template = doc.to_string();
    store.run_audit(BATCH).unwrap();
    assert_eq!(store_audit(&store).unwrap().status, "passed", "a proposal kept beside the world isn't part of it");
    // Still read: a change set row that isn't JSON is named.
    let mut store = loaded();
    store.documents.get_mut(&ordinal).unwrap().template = "{".into();
    store.run_audit(BATCH).unwrap();
    let audit = store_audit(&store).unwrap();
    assert_eq!(audit.status, "failed");
    assert!(audit.refusals.contains(&format!("source document {ordinal}")), "the report names the row: {}", audit.refusals);
}

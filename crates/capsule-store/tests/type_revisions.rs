// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0010 IMP-0022 TST-0008
//! Ticket 2608: the store saves a change set's `types` with the rest of the set, all or nothing. A package's type is
//! written into its package document's types, a new type as a document of its own named as a new capsule is, and the
//! world record's catalogue identity is recomputed in the same commit, so a restore from the checkpoint is accepted.
//! The compiler decides whether a set is sound (ticket 2583); these tests check what the store keeps.
use capsule_compiler::Session;
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

fn loaded() -> MemoryStore {
    let mut store = MemoryStore::default();
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(n, t)| (n.to_string(), t.to_string())).collect();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store
}
/// One of 2583's valid examples, made to save.
fn example(file: &str) -> Value {
    let (_, text) = embedded::WITH_EXAMPLES.iter().find(|(name, _)| name.replace('\\', "/").ends_with(&format!("examples/valid/{file}"))).unwrap();
    let mut change: Value = serde_json::from_str(text).unwrap();
    change["check_only"] = json!(false);
    change
}
/// The next version of the set's type, with its capsule re-pinned, as a dry run on the saved world: accepted only
/// where the world holds what the first set saved.
fn next(change: &Value) -> String {
    let mut next = change.clone();
    let t = &mut next["types"][0];
    t["replaces_version"] = t["type"]["version"].clone();
    t["type"]["version"] = json!(t["type"]["version"].as_u64().unwrap() + 1);
    let version = t["type"]["version"].clone();
    for put in next["put"].as_array_mut().unwrap() {
        let revision = put["capsule"]["revision"].as_u64().unwrap();
        put["replaces_revision"] = json!(revision);
        put["capsule"]["revision"] = json!(revision + 1);
        put["capsule"]["type"]["version"] = version.clone();
    }
    next["base_world_revision"] = json!(1);
    next["check_only"] = json!(true);
    next.to_string()
}
fn apply(store: &mut MemoryStore, change: &Value) -> Result<String, String> {
    apply_change_set(store, "spec", &change.to_string(), &mut NoMeter)
}
fn documents(store: &MemoryStore) -> Vec<(String, Value)> {
    materialize(store.rows()).unwrap().into_iter().map(|(name, text)| (name, serde_json::from_str(&text).unwrap())).collect()
}
fn active(store: &MemoryStore) -> u64 { store.documents.values().filter(|d| d.active).count() as u64 }
/// The binding a restarted store expects: this binary's schemas and compiler, the world record's catalogue identity.
fn expected(store: &MemoryStore) -> capsule_compiler::StateBinding {
    let mut binding = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &embedded::WITH_EXAMPLES).state_binding(store.metadata.revision);
    binding.catalogues = store.metadata.catalogues.clone();
    binding
}

/// Done 1, 2 and 3: each valid type example saves, reads back where the ticket says, and restarts from the rows, from
/// the checkpoint (restored under the recomputed binding) and from the rows again when the checkpoint is foreign.
#[test]
fn a_saved_type_reads_back_and_survives_a_restart() {
    for (file, id) in [("change-set-type-revision.json", "statusline.panel"), ("change-set-type-new.json", "noticeboard")] {
        let mut store = loaded();
        let identity = store.metadata.catalogues.clone();
        let change = example(file);
        apply(&mut store, &change).unwrap_or_else(|e| panic!("{file}: {e}"));
        assert_eq!(store.metadata.revision, 1, "{file}");
        assert!(store.metadata.checkpoint_pending && store.metadata.image_pending, "{file}");
        assert_eq!(store.metadata.documents, active(&store), "{file}: the document count counts only new documents");
        let t = &change["types"][0]["type"];
        let docs = documents(&store);
        if file == "change-set-type-new.json" {
            let (_, doc) = docs.iter().find(|(name, _)| name == "spec@1.types[0].type").unwrap_or_else(|| panic!("{file}: no type document"));
            assert_eq!(doc, t, "{file}: a new type is a document of its own");
        } else {
            let package = docs.iter().find(|(_, d)| d["schema"] == "capsuleer/package@1" && d["name"] == "statusline").unwrap();
            assert_eq!(package.1["types"].as_array().unwrap().iter().filter(|x| x["id"] == id).collect::<Vec<_>>(), [t],
                "{file}: a package's type replaces its slot in the package's types");
        }
        let capsule = &change["put"][0]["capsule"];
        assert_eq!(serde_json::from_str::<Value>(&store.capsules[capsule["id"].as_str().unwrap()].body).unwrap(), *capsule,
            "{file}: the re-pinned capsule is saved with the type");
        assert!(store.metadata.catalogues != identity, "{file}: the type changes the catalogue identity");
        let rebuilt = Session::from_documents(embedded::SCHEMAS, embedded::INDEX,
            &materialize(store.rows()).unwrap().iter().map(|(n, t)| (n.as_str(), t.as_str())).collect::<Vec<_>>());
        assert_eq!(rebuilt.state_binding(1).catalogues, store.metadata.catalogues, "{file}: the identity is the saved world's");
        let rows = store.clone();
        persist_checked_state(&mut store).unwrap();
        Session::restore_state(&store.checked.as_ref().unwrap().bytes, &expected(&store))
            .unwrap_or_else(|e| panic!("{file}: the checkpoint restores under the recomputed binding: {e}"));
        let mut foreign = store.clone();
        foreign.checked.as_mut().unwrap().store_lock.push('x');
        for (how, mut restarted) in [("rows", rows), ("checkpoint", store.clone()), ("foreign checkpoint", foreign)] {
            apply_change_set(&mut restarted, "again", &next(&change), &mut NoMeter)
                .unwrap_or_else(|e| panic!("{file}, {how}: the saved world holds the saved type: {e}"));
        }
    }
}

/// Done 3: a write failure at any point of the save leaves every row as it was; the call that completes saves once.
#[test]
fn an_interrupted_type_save_leaves_no_partial_row() {
    for file in ["change-set-type-revision.json", "change-set-type-new.json"] {
        let store = loaded();
        let change = example(file);
        let mut writes = 0;
        for after in 1.. {
            let mut failing = store.clone(); failing.fail_after = Some(after);
            let before = failing.clone();
            match apply(&mut failing, &change) {
                Err(error) => { assert!(error.contains("rolled back"), "{file}: {error}"); assert!(failing == before, "{file}: write {after} rolled back"); }
                Ok(_) => { writes = after; break; }
            }
        }
        assert!(writes > 1, "{file}: the save takes several writes");
    }
}

/// Review round 1 (task-2616-finding-1): the module try_inserts document rows after their deletes, keyed by ordinal, so a
/// revised type's document must be deleted and inserted in one patch. The memory store now refuses an insert over a kept
/// ordinal, as the module does, writing nothing; saving a type revision deletes the row it replaces, and its document
/// count stays the same.
#[test]
fn a_revised_type_replaces_its_document_row_as_the_module_requires() {
    let mut store = loaded();
    let row = store.document(0).unwrap();
    let before = store.clone();
    let over = Patch { world: store.world(), rows: Rows { documents: vec![row.clone()], ..Rows::default() }, ..Patch::default() };
    let error = store.commit(over).unwrap_err();
    assert!(error.contains("already stored"), "{error}");
    assert!(store == before, "a refused patch writes nothing");
    let replaced = Patch { world: store.world(), rows: Rows { documents: vec![row], ..Rows::default() }, delete_documents: vec![0], ..Patch::default() };
    store.commit(replaced).unwrap();
    // A revised package type rewrites its package's document in place: the world's count of source documents stays the
    // count of active rows, with the replaced row netted out once.
    for file in ["change-set-type-revision.json", "change-set-type-new.json"] {
        let mut store = loaded();
        apply(&mut store, &example(file)).unwrap_or_else(|e| panic!("{file}: {e}"));
        let active = store.rows().documents.iter().filter(|d| d.active).count() as u64;
        assert_eq!(store.world().documents, active, "{file}: the world counts each source document once");
    }
}

/// Ticket 2649: a type save holds the world as a full check of its documents, which hold only the stored values the
/// world was loaded with; the full check now holds the values sets saved since too, so replacing an override a set saved
/// names its saved revision, warm and after each restart.
#[test]
fn a_type_save_keeps_the_values_an_earlier_set_saved() {
    let mut store = loaded();
    let mut scopes = example("change-set-setting-scopes.json");
    scopes["state"] = json!([]); scopes["state_reset"] = json!([]);
    apply(&mut store, &scopes).unwrap();
    let mut change = example("change-set-type-revision.json");
    change["base_world_revision"] = json!(1);
    apply(&mut store, &change).unwrap();
    let opacity = store.settings.values().find(|v| v.capsule == "header" && v.setting == "appearance.opacity").unwrap().clone();
    let mut next = json!({"schema":"capsuleer/change-set@1","id":"after","made_by":{"kind":"agent","id":"builder"},"intent":"Turn the override on.",
        "base_world_revision":2,"check_only":true,"put":[],"delete":[],"text":{},
        "set":[{"replaces_revision":opacity.revision,"value":serde_json::from_str::<Value>(&opacity.body).unwrap()}]});
    next["set"][0]["value"]["revision"] = json!(opacity.revision + 1); next["set"][0]["value"]["enabled"] = json!(true);
    apply(&mut store, &next).unwrap_or_else(|e| panic!("the warm session holds the saved override: {e}"));
    let rows = store.clone();
    persist_checked_state(&mut store).unwrap();
    for (how, mut restarted) in [("rows", rows), ("checkpoint", store)] {
        apply(&mut restarted, &next).unwrap_or_else(|e| panic!("{how}: {e}"));
    }
}

/// Done 3: a dry run returns its verdict and writes nothing; a refused set (a stale replaces_version) writes nothing.
#[test]
fn a_dry_run_or_a_refused_type_set_writes_nothing() {
    for file in ["change-set-type-revision.json", "change-set-type-new.json"] {
        let mut store = loaded();
        let mut dry = example(file); dry["check_only"] = json!(true);
        let before = store.clone();
        apply(&mut store, &dry).unwrap_or_else(|e| panic!("{file}: {e}"));
        assert!(store == before, "{file}: a dry run writes nothing");
        let mut stale = example(file); stale["types"][0]["replaces_version"] = json!(7);
        let error = apply(&mut store, &stale).unwrap_err();
        assert!(error.contains("R_TYPE_REPLACES_VERSION"), "{file}: {error}");
        assert!(store == before, "{file}: a refused set writes nothing");
        apply(&mut store, &example(file)).unwrap_or_else(|e| panic!("{file}: the store still saves afterwards: {e}"));
    }
}

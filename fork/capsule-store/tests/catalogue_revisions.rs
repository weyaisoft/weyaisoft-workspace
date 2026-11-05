// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0010 IMP-0022 TST-0008
//! Ticket 2649: the store saves a change set's setting catalogue revision with the rest of the set, all or nothing. The
//! catalogue's and the ledger's rows are rewritten, a carried migration is a row of its own, the values the step's
//! migration maps or retires move, and the world record's catalogue identity is recomputed in the same commit, so a
//! restore from the checkpoint is accepted. A store saves only the version its build ships (Q3). Since ticket 2697 the
//! shipped catalogue is at version 2: the held-migration cases play an old store at version 1, which holds the migration
//! from 1 to 2, and a build that ships 2; the carried-migration cases step the shipped world from 2 to 3, as the valid
//! example does, on a build that ships 3. The compiler decides whether a set is sound (ticket 2625).
use capsule_compiler::Session;
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

/// The embedded world, less any source whose name ends with one of `without`, playing a build that ships `ships`.
fn loaded(without: &[&str], ships: Option<u64>) -> MemoryStore {
    let sources: Vec<(String, String)> = embedded::BASELINE.iter()
        .filter(|(n, _)| !without.iter().any(|w| n.replace('\\', "/").ends_with(w)))
        .map(|(n, t)| (n.to_string(), t.to_string())).collect();
    load(sources, ships)
}
fn load(sources: Vec<(String, String)>, ships: Option<u64>) -> MemoryStore {
    let mut store = MemoryStore { ships_catalogue: ships, ..MemoryStore::default() };
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store
}
/// Ticket 2697: the embedded world as a store built at setting catalogue version 1 holds it: the catalogue without the
/// settings since version 2 and the ledger without their ids or any version record, and without the examples that use
/// them. It holds the migration from 1 to 2.
fn old(ships: Option<u64>) -> MemoryStore {
    // The examples that use them, and the corpus change set that steps from version 2.
    const USERS: [&str; 4] = ["examples/valid/layout-lock.json", "examples/valid/collapse-order.json", "examples/valid/layout-weight.json",
        "examples/valid/change-set-catalogue-revision.json"];
    let catalogue: Value = serde_json::from_str(embedded::BASELINE.iter().find(|(n, _)| n.replace('\\', "/").ends_with("catalogue/settings.json")).unwrap().1).unwrap();
    let added: Vec<Value> = catalogue["settings"].as_array().unwrap().iter().filter(|s| s["since"] != 1).map(|s| s["id"].clone()).collect();
    assert!(!added.is_empty(), "the shipped catalogue has settings since version 2");
    let sources = embedded::BASELINE.iter().filter(|(n, _)| !USERS.iter().any(|u| n.replace('\\', "/").ends_with(u))).map(|(n, t)| {
        let mut doc: Value = serde_json::from_str(t).unwrap();
        if doc["schema"] == "capsuleer/setting-catalogue@1" {
            doc["version"] = json!(1);
            doc["settings"].as_array_mut().unwrap().retain(|s| !added.contains(&s["id"]));
        } else if doc["schema"] == "capsuleer/setting-ledger@1" {
            doc["settings"].as_array_mut().unwrap().retain(|id| !added.contains(id));
            doc.as_object_mut().unwrap().remove("versions");
        } else {
            return (n.to_string(), t.to_string());
        }
        (n.to_string(), doc.to_string())
    }).collect();
    load(sources, ships)
}
/// The shipped world at version 2, which holds no migration from 2, without the corpus change set that steps from it.
const UNHELD: [&str; 1] = ["examples/valid/change-set-catalogue-revision.json"];
fn example(file: &str) -> Value {
    let (_, text) = embedded::BASELINE.iter().find(|(name, _)| name.replace('\\', "/").ends_with(&format!("examples/valid/{file}"))).unwrap();
    let mut change: Value = serde_json::from_str(text).unwrap();
    change["check_only"] = json!(false);
    change
}
/// The valid example's step as an old store at version 1 takes it: from 1 to 2, under the migration the world holds.
fn old_example() -> Value {
    let mut change = example("change-set-catalogue-revision.json");
    let entry = &mut change["catalogues"][0];
    entry["replaces_version"] = json!(1); entry["version"] = json!(2);
    for def in entry["add"].as_array_mut().unwrap() { def["since"] = json!(2); }
    entry.as_object_mut().unwrap().remove("migration");
    change
}
/// The valid example, made to save at `base`, revising opacity down to 50 and carrying a migration from 2 to 3 that maps
/// the stored override of 90 to 50 and weight.panel's own weight of 3 to 2, and retires every layout.width value.
fn migrating(base: u64) -> (Value, Value) {
    let migration = json!({"schema":"capsuleer/migration@1","layer":"setting-catalogue","from_version":2,"to_version":3,"steps":[
        {"op":"map_value","setting":"appearance.opacity","map":[{"from":90,"to":50}]},
        {"op":"map_value","setting":"layout.weight","map":[{"from":3,"to":2}]},
        {"op":"retire_values","setting":"layout.width","reason":"Widths are set by the layout now."}]});
    let mut change = example("change-set-catalogue-revision.json");
    change["base_world_revision"] = json!(base);
    change["catalogues"][0]["revise"] = json!([{"id":"appearance.opacity","group":"appearance",
        "value_type":{"kind":"int","min":0,"max":50,"unit":"percent"},"default":50,"scopes":["shared","personal"],
        "label_key":"setting.appearance.opacity.label","since":1,"help_key":"setting.appearance.opacity.help"}]);
    change["catalogues"][0]["migration"] = migration.clone();
    (change, migration)
}
/// Stored values the documents don't hold: a saved override of 90 at revision 4, a shared and a personal width.
fn scopes() -> Value {
    let mut change = example("change-set-setting-scopes.json");
    change["state"] = json!([]); change["state_reset"] = json!([]);
    change
}
fn apply(store: &mut MemoryStore, change: &Value) -> Result<String, String> {
    apply_change_set(store, "spec", &change.to_string(), &mut NoMeter)
}
fn documents(store: &MemoryStore) -> Vec<(String, Value)> {
    materialize(store.rows()).unwrap().into_iter().map(|(name, text)| (name, serde_json::from_str(&text).unwrap())).collect()
}
fn tagged(store: &MemoryStore, tag: &str) -> Vec<Value> {
    documents(store).into_iter().filter(|(_, d)| d["schema"] == tag).map(|(_, d)| d).collect()
}
fn active(store: &MemoryStore) -> u64 { store.documents.values().filter(|d| d.active).count() as u64 }
/// The binding a restarted store expects: this binary's schemas and compiler, the world record's catalogue identity.
fn expected(store: &MemoryStore) -> capsule_compiler::StateBinding {
    let mut binding = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, embedded::BASELINE).state_binding(store.metadata.revision);
    binding.catalogues = store.metadata.catalogues.clone();
    binding
}
/// The world record's identity is the saved world's, the checkpoint restores under it, and a store restarted from the
/// rows, from the checkpoint and from the rows again when the checkpoint is foreign gives `check` the saved world.
fn restarts(mut store: MemoryStore, case: &str, check: impl Fn(&mut MemoryStore) -> Result<String, String>) {
    let rebuilt = Session::from_documents(embedded::SCHEMAS, embedded::INDEX,
        &materialize(store.rows()).unwrap().iter().map(|(n, t)| (n.as_str(), t.as_str())).collect::<Vec<_>>());
    assert_eq!(rebuilt.state_binding(store.metadata.revision).catalogues, store.metadata.catalogues, "{case}: the identity is the saved world's");
    let rows = store.clone();
    persist_checked_state(&mut store).unwrap();
    Session::restore_state(&store.checked.as_ref().unwrap().bytes, &expected(&store))
        .unwrap_or_else(|e| panic!("{case}: the checkpoint restores under the recomputed binding: {e}"));
    let mut foreign = store.clone();
    foreign.checked.as_mut().unwrap().store_lock.push('x');
    for (how, mut restarted) in [("rows", rows), ("checkpoint", store.clone()), ("foreign checkpoint", foreign)] {
        check(&mut restarted).unwrap_or_else(|e| panic!("{case}, {how}: {e}"));
    }
}

/// Done 1 and 4: with a build that ships version 2, the valid example's step saves against an old store at version 1:
/// the catalogue's row holds the new version and the added setting, the ledger's the added id, and no migration row is
/// added (the world holds the step's). Restarts hold version 2: the same revision again is stale.
#[test]
fn the_example_saves_the_catalogue_and_ledger_and_survives_a_restart() {
    let mut store = old(Some(2));
    let identity = store.metadata.catalogues.clone();
    let (migrations, values) = (tagged(&store, "capsuleer/migration@1"), store.settings.clone());
    let change = old_example();
    apply(&mut store, &change).unwrap();
    assert_eq!(store.metadata.revision, 1);
    assert!(store.metadata.checkpoint_pending && store.metadata.image_pending);
    assert_eq!(store.metadata.documents, active(&store), "the document count nets out each rewritten row");
    let catalogue = &tagged(&store, "capsuleer/setting-catalogue@1")[0];
    assert_eq!(catalogue["version"], 2);
    assert_eq!(catalogue["settings"].as_array().unwrap().last().unwrap(), &change["catalogues"][0]["add"][0]);
    let ledger = &tagged(&store, "capsuleer/setting-ledger@1")[0];
    assert_eq!(ledger["settings"].as_array().unwrap().last().unwrap(), "appearance.badge");
    assert_eq!(tagged(&store, "capsuleer/migration@1"), migrations, "the held migration applies; no row is added");
    assert_eq!(store.settings, values, "the held migration maps no stored value of this world");
    assert!(store.metadata.catalogues != identity, "the revision changes the catalogue identity");
    restarts(store, "example", |restarted| {
        let mut again = old_example();
        again["base_world_revision"] = json!(1); again["check_only"] = json!(true);
        match apply(restarted, &again) {
            Err(error) if error.contains("R_CATALOGUE_REPLACES_VERSION") => Ok(String::new()),
            other => Err(format!("the saved world holds version 2, so revising version 1 again is stale: {other:?}")),
        }
    });
}

/// Done 1: the carried migration is a row of its own; it maps the override a set saved to 50, keeping its revision, and
/// weight.panel's own weight to 2, and retires both saved widths with their documents. Restarts hold the saved values:
/// replacing the mapped override names its saved revision.
#[test]
fn a_carried_migration_moves_the_stored_values_it_names() {
    let mut store = loaded(&UNHELD, Some(3));
    apply(&mut store, &scopes()).unwrap();
    let width: Vec<SettingValue> = store.settings.values().filter(|v| v.setting == "layout.width").cloned().collect();
    assert_eq!(width.len(), 2, "the set saved a shared and a personal width");
    let (change, migration) = migrating(1);
    apply(&mut store, &change).unwrap();
    assert_eq!(store.metadata.revision, 2);
    assert_eq!(store.metadata.documents, active(&store), "the document count nets out retired values' documents");
    let docs = documents(&store);
    assert_eq!(docs.iter().find(|(n, _)| n == "spec@2.catalogues[0].migration").map(|(_, d)| d), Some(&migration),
        "a carried migration is a document row of its own");
    let catalogue = &tagged(&store, "capsuleer/setting-catalogue@1")[0];
    assert_eq!(catalogue["settings"].as_array().unwrap().iter().find(|s| s["id"] == "appearance.opacity").unwrap(), &change["catalogues"][0]["revise"][0]);
    let opacity = setting_values(&store, Some("header"), None).into_iter().find(|v| v.setting == "appearance.opacity").unwrap();
    let body: Value = serde_json::from_str(&opacity.body).unwrap();
    assert_eq!((&body["value"], opacity.revision), (&json!(50), 4), "the saved override is mapped, keeping its revision");
    assert!(!store.settings.values().any(|v| v.setting == "layout.width"), "every width is retired");
    assert!(width.iter().all(|v| !store.documents.contains_key(&v.document)), "a retired value leaves with its document");
    let weight: Value = serde_json::from_str(&store.capsules["weight.panel"].body).unwrap();
    assert_eq!(weight["values"]["layout.weight"], 2, "a capsule's own value is mapped");
    let mut next = json!({"schema":"capsuleer/change-set@1","id":"after","made_by":{"kind":"agent","id":"builder"},"intent":"Turn the override on.",
        "base_world_revision":2,"check_only":true,"put":[],"delete":[],"text":{},"set":[{"replaces_revision":4,"value":body}]});
    next["set"][0]["value"]["revision"] = json!(5); next["set"][0]["value"]["enabled"] = json!(true);
    apply(&mut store.clone(), &next).unwrap_or_else(|e| panic!("the warm session holds the saved override: {e}"));
    restarts(store, "migration", |restarted| apply(restarted, &next));
}

/// Done 1: the migration moves held values only. A put in the same set keeps weight.panel's own weight as written, and a
/// set in the same set keeps the override it writes, as the trial checked them.
#[test]
fn the_sets_own_puts_and_sets_stay_as_written() {
    let mut store = loaded(&UNHELD, Some(3));
    apply(&mut store, &scopes()).unwrap();
    let (mut change, _) = migrating(1);
    let mut weight: Value = serde_json::from_str(&store.capsules["weight.panel"].body).unwrap();
    let revision = weight["revision"].as_u64().unwrap();
    weight["revision"] = json!(revision + 1);
    let opacity = store.settings.values().find(|v| v.capsule == "header" && v.setting == "appearance.opacity").unwrap().clone();
    let mut value: Value = serde_json::from_str(&opacity.body).unwrap();
    value["value"] = json!(40); value["revision"] = json!(opacity.revision + 1);
    change["put"] = json!([{"replaces_revision":revision,"capsule":weight}]);
    change["set"] = json!([{"replaces_revision":opacity.revision,"value":value}]);
    apply(&mut store, &change).unwrap();
    let saved: Value = serde_json::from_str(&store.capsules["weight.panel"].body).unwrap();
    assert_eq!(saved, change["put"][0]["capsule"], "a put in the same set is saved as written");
    assert_eq!(saved["values"]["layout.weight"], 3);
    let saved: Value = serde_json::from_str(&store.settings[&opacity.id].body).unwrap();
    assert_eq!(saved, change["set"][0]["value"], "a set in the same set is saved as written");
    restarts(store, "same set", |restarted| {
        let mut next = change.clone();
        next["base_world_revision"] = json!(2); next["check_only"] = json!(true); next["catalogues"] = json!([]);
        next["put"][0]["replaces_revision"] = json!(revision + 1); next["put"][0]["capsule"]["revision"] = json!(revision + 2);
        next["set"][0]["replaces_revision"] = json!(opacity.revision + 1); next["set"][0]["value"]["revision"] = json!(opacity.revision + 2);
        apply(restarted, &next)
    });
}

/// Done 3: a build that ships version 2 (this one, since ticket 2697) refuses the example's version 3, with a clear reason
/// and nothing written, for a save and a dry run alike; the version this build ships is settings.json's.
#[test]
fn a_version_the_build_does_not_ship_is_refused_with_nothing_written() {
    let shipped: Value = serde_json::from_str(include_str!("../../../capsuleer-schemas/catalogue/settings.json")).unwrap();
    assert_eq!(json!(shipped_catalogue_version()), shipped["version"]);
    assert_eq!(MemoryStore::default().ships_catalogue_version(), shipped_catalogue_version());
    for ships in [None, Some(2), Some(4)] {
        let mut store = loaded(&[], ships);
        let before = store.clone();
        for check_only in [false, true] {
            let mut change = example("change-set-catalogue-revision.json");
            change["check_only"] = json!(check_only);
            let error = apply(&mut store, &change).unwrap_err();
            assert!(error.contains("R_CATALOGUE_SHIPPED") && error.contains("spec.catalogues[0].version") && error.contains("R_CATALOGUE"), "{ships:?}: {error}");
            assert!(store == before, "{ships:?}: a refused set writes nothing");
        }
    }
    // The integer spellings the checkers accept are the shipped version too, and the row keeps the integer.
    let mut store = loaded(&[], Some(3));
    let mut change = example("change-set-catalogue-revision.json");
    change["catalogues"][0]["version"] = json!(3.0);
    apply(&mut store, &change).unwrap();
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], json!(3));
}

/// Done 4: a write failure at any point of the save leaves every row as it was; the call that completes saves once.
#[test]
fn an_interrupted_catalogue_save_leaves_no_partial_row() {
    let mut migrated = loaded(&UNHELD, Some(3));
    apply(&mut migrated, &scopes()).unwrap();
    for (case, store, change) in [("example", old(Some(2)), old_example()), ("migration", migrated, migrating(1).0)] {
        let mut writes = 0;
        for after in 1.. {
            let mut failing = store.clone(); failing.fail_after = Some(after);
            let before = failing.clone();
            match apply(&mut failing, &change) {
                Err(error) => { assert!(error.contains("rolled back"), "{case}: {error}"); assert!(failing == before, "{case}: write {after} rolled back"); }
                Ok(_) => { writes = after; break; }
            }
        }
        assert!(writes > 3, "{case}: the save takes several writes");
    }
}

/// Done 4: a dry run returns its verdict and writes nothing; a refused set (a stale replaces_version) writes nothing; the
/// store still saves afterwards.
#[test]
fn a_dry_run_or_a_refused_catalogue_set_writes_nothing() {
    for (case, mut store, change) in [("example", old(Some(2)), old_example()), ("migration", loaded(&UNHELD, Some(3)), migrating(0).0)] {
        let before = store.clone();
        let mut dry = change.clone(); dry["check_only"] = json!(true);
        apply(&mut store, &dry).unwrap_or_else(|e| panic!("{case}: {e}"));
        assert!(store == before, "{case}: a dry run writes nothing");
        let mut stale = change.clone(); stale["catalogues"][0]["replaces_version"] = json!(7);
        let error = apply(&mut store, &stale).unwrap_err();
        assert!(error.contains("R_CATALOGUE_REPLACES_VERSION"), "{case}: {error}");
        assert!(store == before, "{case}: a refused set writes nothing");
        apply(&mut store, &change).unwrap_or_else(|e| panic!("{case}: the store still saves afterwards: {e}"));
    }
}

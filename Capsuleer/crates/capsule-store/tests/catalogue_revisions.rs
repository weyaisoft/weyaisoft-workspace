// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0010 IMP-0022 TST-0008
//! Ticket 2649: the store saves a change set's setting catalogue revision with the rest of the set, all or nothing. The
//! catalogue's and the ledger's rows are rewritten, a carried migration is a row of its own, the values the step's
//! migration maps or retires move, and the world record's catalogue identity is recomputed in the same commit, so a
//! restore from the checkpoint is accepted. A store saves only the version its build ships (Q3). Since goal 14's spatial
//! setting at version 6, and since goal 15's signal switches at version 7: the held-migration cases play an old store at
//! version 1, which holds the migration from 1 to 2, and a build that ships 2; the carried-migration cases step the shipped
//! world from 16 to 17, as the valid example does, on a build that ships 17. The compiler decides whether a set is sound (ticket 2625). Ticket 2697 also
//! saves a change set's themes, so a store built before the light theme can take it with the step and emit again.
use capsule_compiler::Session;
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

/// The embedded world, less any source whose name ends with one of `without`, playing a build that ships `ships`.
fn loaded(without: &[&str], ships: Option<u64>) -> MemoryStore {
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter()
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
fn old(ships: Option<u64>) -> MemoryStore { old_without(ships, &[]) }
/// Issue 638: whether an old store whose catalogue lacks the settings `later` never held the source named `n` with text
/// `t`. That is a valid example naming one of them, found from the shipped catalogue so an example added with a later
/// setting needs no list here, or one of the platform's own capsules (PR 755), which a store gains through a refresh set
/// of their own only once no catalogue step is due, as they may use what it adds (scripts/dev_store.py platform_capsules).
/// An example that bounds a size by a named limit (`{"limit": "logic.value_bytes"}`) was never held either: no setting was a
/// limit before version 15, though a limit such as logic.value_bytes has been a setting since version 1.
fn never_held(later: &[Value]) -> impl Fn(&str, &str) -> bool {
    let quoted: Vec<String> = later.iter().map(|id| format!("\"{}\"", id.as_str().unwrap())).collect();
    let limits: Vec<String> = shipped("catalogue/settings.json")["settings"].as_array().unwrap().iter()
        .filter(|s| s.get("limit").is_some()).map(|s| s["id"].as_str().unwrap().to_string()).collect();
    move |n, t| {
        let n = n.replace('\\', "/");
        n.contains("/platform/") || (n.contains("examples/valid/") && (quoted.iter().any(|id| t.contains(id.as_str()))
            || limits.iter().any(|id| t.contains(&format!("\"limit\": \"{id}\"")) || t.contains(&format!("\"limit\":\"{id}\"")))))
    }
}
/// The themes #629 (goal 28f) and #659 (lined) added after owner's store, which held only dark (ticket 2697).
const LATER_THEMES: [&str; 3] = ["themes/market.json", "themes/steeped.json", "themes/lined.json"];
/// The old store, less any source whose name ends with one of `without`: owner's lacks themes/light.json (ticket 2697).
fn old_without(ships: Option<u64>, without: &[&str]) -> MemoryStore {
    // The corpus change set that steps from version 2, and the example themes owner's store never held (goal 22b).
    const NEVER_HELD: [&str; 3] = ["examples/valid/change-set-catalogue-revision.json", "examples/valid/theme-follow-and-rules.json",
        "examples/valid/theme-blueprint.json"];
    let added: Vec<Value> = since_2().iter().map(|s| s["id"].clone()).collect();
    assert!(!added.is_empty(), "the shipped catalogue has settings since version 2");
    let unheld = never_held(&added);
    let sources = embedded::WITH_EXAMPLES.iter().filter(|(n, t)| {
        !unheld(n, t) && !NEVER_HELD.iter().chain(without).any(|u| n.replace('\\', "/").ends_with(u))
    }).map(|(n, t)| {
        let mut doc: Value = serde_json::from_str(t).unwrap();
        if doc["schema"] == "capsuleer/setting-catalogue@1" {
            doc["version"] = json!(1);
            doc["settings"].as_array_mut().unwrap().retain(|s| !added.contains(&s["id"]));
        } else if doc["schema"] == "capsuleer/setting-ledger@1" {
            doc["settings"].as_array_mut().unwrap().retain(|id| !added.contains(id));
            doc.as_object_mut().unwrap().remove("versions");
        } else if n.replace('\\', "/").ends_with("catalogue/core.json") {
            old_core(&mut doc, &added);
        } else {
            return (n.to_string(), t.to_string());
        }
        (n.to_string(), doc.to_string())
    }).collect();
    load(sources, ships)
}
/// The core an old store held names no setting its catalogue lacks and no platform limit: the compiler refuses a type's
/// policy that names an unknown setting, and a size bound that names a setting which is no limit (none was a limit before
/// version 15). So the policy entries for `ids`, the settings the old catalogue lacks (placement.map_position since 14,
/// the data limits since 15), are not in it, and every bound that names a limit is the fixed number the shipped catalogue
/// gives that setting as its default.
fn old_core(core: &mut Value, ids: &[Value]) {
    fn fixed(value: &mut Value, defaults: &std::collections::BTreeMap<String, Value>) {
        if let Some(limit) = value.as_object().filter(|o| o.len() == 1).and_then(|o| o.get("limit")).and_then(|l| l.as_str()) {
            *value = defaults[limit].clone();
        } else if let Some(object) = value.as_object_mut() {
            object.values_mut().for_each(|v| fixed(v, defaults));
        } else if let Some(array) = value.as_array_mut() {
            array.iter_mut().for_each(|v| fixed(v, defaults));
        }
    }
    let defaults = shipped("catalogue/settings.json")["settings"].as_array().unwrap().iter()
        .map(|s| (s["id"].as_str().unwrap().to_string(), s["default"].clone())).collect();
    for ty in core["types"].as_array_mut().unwrap() {
        if let Some(policy) = ty["policy"].as_object_mut() { policy.retain(|k, _| !ids.contains(&json!(k))); }
    }
    fixed(core, &defaults);
}
fn shipped(file: &str) -> Value {
    serde_json::from_str(embedded::WITH_EXAMPLES.iter().find(|(n, _)| n.replace('\\', "/").ends_with(file)).unwrap().1).unwrap()
}
/// The shipped settings since version 2 or later, which an old store's catalogue lacks.
fn since_2() -> Vec<Value> {
    shipped("catalogue/settings.json")["settings"].as_array().unwrap().iter().filter(|s| s["since"] != 1).cloned().collect()
}
/// The shipped settings a version added, which its catalogue step adds.
fn added_at(version: u64) -> Vec<Value> { since_2().into_iter().filter(|s| s["since"] == version).collect() }
/// The shipped world at version 16, which holds no migration from 16, without the corpus change set that steps from it.
const UNHELD: [&str; 1] = ["examples/valid/change-set-catalogue-revision.json"];
fn example(file: &str) -> Value {
    let (_, text) = embedded::WITH_EXAMPLES.iter().find(|(name, _)| name.replace('\\', "/").ends_with(&format!("examples/valid/{file}"))).unwrap();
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
/// The valid example, made to save at `base`, revising opacity down to 50 and carrying a migration from 16 to 17 that maps
/// the stored override of 90 to 50 and weight.panel's own weight of 3 to 2, and retires every layout.width value.
fn migrating(base: u64) -> (Value, Value) {
    let migration = json!({"schema":"capsuleer/migration@1","layer":"setting-catalogue","from_version":16,"to_version":17,"steps":[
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
    let mut binding = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &embedded::WITH_EXAMPLES).state_binding(store.metadata.revision);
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
    store.plays_release(&change);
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
    let mut store = loaded(&UNHELD, Some(17));
    apply(&mut store, &scopes()).unwrap();
    let width: Vec<SettingValue> = store.settings.values().filter(|v| v.setting == "layout.width").cloned().collect();
    assert_eq!(width.len(), 2, "the set saved a shared and a personal width");
    let (change, migration) = migrating(1);
    store.plays_release(&change);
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
    let mut store = loaded(&UNHELD, Some(17));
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
    store.plays_release(&change);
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

/// Done 3: a build that ships version 15 (this one, since REQ-0010) refuses the example's version 16, with a clear reason
/// and nothing written, for a save and a dry run alike; the version this build ships is settings.json's.
#[test]
fn a_version_the_build_does_not_ship_is_refused_with_nothing_written() {
    let shipped: Value = serde_json::from_str(include_str!("../../../capsuleer-schemas/catalogue/settings.json")).unwrap();
    assert_eq!(json!(shipped_catalogue_version()), shipped["version"]);
    assert_eq!(MemoryStore::default().ships_catalogue_version(), shipped_catalogue_version());
    for ships in [None, Some(16), Some(18)] {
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
    let mut store = loaded(&[], Some(17));
    let mut change = example("change-set-catalogue-revision.json");
    change["catalogues"][0]["version"] = json!(17.0);
    store.plays_release(&change);
    apply(&mut store, &change).unwrap();
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], json!(17));
}

/// Done 4: a write failure at any point of the save leaves every row as it was; the call that completes saves once.
#[test]
fn an_interrupted_catalogue_save_leaves_no_partial_row() {
    let mut migrated = loaded(&UNHELD, Some(17));
    apply(&mut migrated, &scopes()).unwrap();
    for (case, mut store, change) in [("example", old(Some(2)), old_example()), ("migration", migrated, migrating(1).0)] {
        store.plays_release(&change);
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
    for (case, mut store, change) in [("example", old(Some(2)), old_example()), ("migration", loaded(&UNHELD, Some(17)), migrating(0).0)] {
        store.plays_release(&change);
        let before = store.clone();
        let mut dry = change.clone(); dry["check_only"] = json!(true);
        apply(&mut store, &dry).unwrap_or_else(|e| panic!("{case}: {e}"));
        assert!(store == before, "{case}: a dry run writes nothing");
        let mut stale = change.clone(); stale["catalogues"][0]["replaces_version"] = json!(99);
        let error = apply(&mut store, &stale).unwrap_err();
        assert!(error.contains("R_CATALOGUE_REPLACES_VERSION"), "{case}: {error}");
        assert!(store == before, "{case}: a refused set writes nothing");
        apply(&mut store, &change).unwrap_or_else(|e| panic!("{case}: the store still saves afterwards: {e}"));
    }
}

/// Review note on round 1: the store loads its world through the same checker, so a shipped catalogue that gains a
/// setting without a version step is refused at load, naming the version to raise, and nothing is stored.
#[test]
fn a_catalogue_changed_without_a_version_step_is_refused_at_load() {
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(n, t)| {
        let mut doc: Value = serde_json::from_str(t).unwrap();
        let glint = json!({"id":"appearance.glint","group":"appearance","value_type":{"kind":"bool"},"default":false,
            "scopes":["shared","personal"],"label_key":"setting.appearance.opacity.label","since":16});
        if doc["schema"] == "capsuleer/setting-catalogue@1" { doc["settings"].as_array_mut().unwrap().push(glint); }
        else if doc["schema"] == "capsuleer/setting-ledger@1" { doc["settings"].as_array_mut().unwrap().push(json!("appearance.glint")); }
        else { return (n.to_string(), t.to_string()); }
        (n.to_string(), doc.to_string())
    }).collect();
    let mut store = MemoryStore::default();
    let error = load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap_err();
    assert!(error.contains("E_CATALOGUE_UNSTEPPED") && error.contains("raise the version to 17"), "{error}");
    assert!(store == MemoryStore::default(), "a refused load stores nothing");
}

/// Ticket 2697: change-set themes as refresh sends them, with `base` as the base revision.
fn themes_set(base: u64, themes: Value) -> Value {
    json!({"schema":"capsuleer/change-set@1","id":"cas.themes","made_by":{"kind":"agent","id":"dev-store"},"intent":"Bring in the shipped themes.",
        "base_world_revision":base,"check_only":false,"put":[],"delete":[],"text":{},"themes":themes})
}
fn image(store: &MemoryStore) -> Value { serde_json::from_str(&store.image.as_ref().unwrap().image).unwrap() }

/// Ticket 2697 (sign-off B1): a store whose world lacks the light theme emits only the themes it holds (since goal 1,
/// appearance.theme refers to a held theme). The set's theme saves as a row of its own, the next emit carries both
/// themes, and a restarted store holds light.
#[test]
fn a_theme_the_world_lacks_saves_as_a_row_of_its_own_and_the_next_emit_carries_it() {
    let mut store = loaded(&["themes/light.json", LATER_THEMES[0], LATER_THEMES[1], LATER_THEMES[2], "examples/valid/theme-follow-and-rules.json",
        "examples/valid/theme-blueprint.json"], None);
    emit_app_image(&mut store).unwrap();
    assert_eq!(image(&store)["themes"].as_object().unwrap().keys().collect::<Vec<_>>(), ["dark"]);
    let values = store.settings.clone();
    apply(&mut store, &themes_set(0, json!([shipped("themes/light.json")]))).unwrap();
    assert_eq!(store.metadata.documents, active(&store));
    let light = store.documents.values().find(|d| d.name == "spec@1.themes[0].theme").expect("the theme's own row");
    assert_eq!(serde_json::from_str::<Value>(&light.template).unwrap(), shipped("themes/light.json"));
    emit_app_image(&mut store).unwrap();
    assert_eq!(store.image.as_ref().unwrap().revision, 1);
    let image = image(&store);
    assert_eq!(image["themes"]["light"], shipped("themes/light.json"));
    assert_eq!(image["themes"]["dark"], shipped("themes/dark.json"));
    assert_eq!(store.settings, values, "saved values are kept");
    // A restarted store holds light: sending it again at the same version is stale.
    restarts(store, "theme", |s| match apply(s, &themes_set(1, json!([shipped("themes/light.json")]))) {
        Err(error) if error.contains("R_THEME_VERSION") => Ok(String::new()),
        other => Err(format!("expected R_THEME_VERSION, got {other:?}")),
    });
}

/// Ticket 2697: a newer version of a held theme replaces its row in place, as refresh brings the shipped dark theme to a
/// store holding an older one; one failing contrast is refused naming its pair, and writes nothing.
#[test]
fn a_newer_held_theme_replaces_its_row_and_a_refused_theme_writes_nothing() {
    let dark = shipped("themes/dark.json");
    let sources = embedded::WITH_EXAMPLES.iter().map(|(n, t)| {
        if !n.replace('\\', "/").ends_with("themes/dark.json") { return (n.to_string(), t.to_string()); }
        let mut older = dark.clone();
        older["version"] = json!(dark["version"].as_u64().unwrap() - 1);
        older["tokens"]["accent"]["value"] = json!("#5b9bff");
        (n.to_string(), older.to_string())
    }).collect();
    let mut store = load(sources, None);
    let rows = store.documents.len();
    apply(&mut store, &themes_set(0, json!([dark]))).unwrap();
    assert_eq!(store.documents.len(), rows, "the held row is replaced, not added to");
    assert_eq!(tagged(&store, "capsuleer/theme@1").into_iter().filter(|t| t["id"] == "dark").collect::<Vec<_>>(), [dark.clone()]);
    emit_app_image(&mut store).unwrap();
    assert_eq!(image(&store)["themes"]["dark"], dark);
    let mut failing = dark.clone();
    failing["version"] = json!(dark["version"].as_u64().unwrap() + 1);
    failing["tokens"]["text"]["value"] = failing["tokens"]["surface"]["value"].clone();
    let before = store.clone();
    let error = apply(&mut store, &themes_set(1, json!([failing]))).unwrap_err();
    assert!(error.contains("T_CONTRAST") && error.contains("theme dark capsule contrast.edges part cell state base: text_colour token(text) against background token(surface)"), "{error}");
    assert!(store == before, "a refused theme writes nothing");
}

/// Goal 1: a change set's theme failing a colour pair the CAS frame draws (core's frame_pairs) is refused naming the pair,
/// and writes nothing.
#[test]
fn a_change_sets_theme_failing_a_frame_pair_writes_nothing() {
    let mut store = loaded(&[], None);
    let mut failing = shipped("themes/dark.json");
    failing["version"] = json!(failing["version"].as_u64().unwrap() + 1);
    failing["tokens"]["text_2"]["value"] = failing["tokens"]["surface"]["value"].clone();
    let before = store.clone();
    let error = apply(&mut store, &themes_set(0, json!([failing]))).unwrap_err();
    assert!(error.contains("T_CONTRAST") && error.contains("theme dark frame pair text_2 on surface: token(text_2) against token(surface) is 1.00:1; requires 4.5:1"), "{error}");
    assert!(store == before, "a refused theme writes nothing");
}

/// Ticket 2697 (sign-off B1): owner's store, at setting catalogue version 1 with only the dark theme, steps to the
/// version 2 with light in the same set and then emits, keeping every saved value. The step without light was refused
/// at emit on the sign-off's store copy; since goal 1 (appearance.theme refers to a held theme) it emits dark alone.
#[test]
fn an_old_store_without_light_takes_it_with_the_catalogue_step_and_emits() {
    let mut store = old_without(Some(2), &["themes/light.json", LATER_THEMES[0], LATER_THEMES[1], LATER_THEMES[2]]);
    let values = store.settings.clone();
    let mut step = themes_set(0, json!([]));
    step["catalogues"] = json!([{"catalogue":"setting_catalogue","replaces_version":1,"version":2,"add":added_at(2),"revise":[]}]);
    store.plays_release(&step);
    let mut without = store.clone();
    apply(&mut without, &step).unwrap();
    emit_app_image(&mut without).unwrap();
    assert_eq!(image(&without)["themes"].as_object().unwrap().keys().collect::<Vec<_>>(), ["dark"]);
    step["themes"] = json!([shipped("themes/light.json")]);
    apply(&mut store, &step).unwrap();
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 2);
    assert_eq!(tagged(&store, "capsuleer/theme@1").len(), 2);
    emit_app_image(&mut store).unwrap();
    let image = image(&store);
    assert_eq!(image["built_against"]["setting_catalogue"], 2);
    assert_eq!(image["themes"].as_object().unwrap().keys().collect::<Vec<_>>(), ["dark", "light"]);
    assert_eq!(store.settings, values, "saved values are kept");
}

/// store_trust: the refresh's real first step for an old store without light - the released catalogue step with the
/// shipped themes in the same set - passes the release check with no test hook, and the store then emits both themes.
#[test]
fn an_old_stores_first_refresh_step_with_the_shipped_themes_passes_the_release_check() {
    let mut store = old_without(None, &["themes/light.json", LATER_THEMES[0], LATER_THEMES[1], LATER_THEMES[2]]);
    let mut step = refresh_step(&store);
    step["themes"] = json!([shipped("themes/light.json")]);
    apply(&mut store, &step).unwrap_or_else(|e| panic!("the refresh's first step with light: {e}"));
    assert_eq!(held_version(&store), 2);
    while held_version(&store) < shipped_catalogue_version() {
        let step = refresh_step(&store);
        apply(&mut store, &step).unwrap_or_else(|e| panic!("the released step from {}: {e}", held_version(&store)));
    }
    emit_app_image(&mut store).unwrap();
    assert_eq!(image(&store)["themes"].as_object().unwrap().keys().collect::<Vec<_>>(), ["dark", "light"]);
}

/// Goal 2: a store more than one version behind is stepped by the build's refresh through each version this build
/// released (setting-ledger.json's records), one set each. A build that ships 16 saves an old store's step from 1 to 2,
/// then its steps from 2 to 3, 3 to 4, 4 to 5, 5 to 6, 6 to 7, 7 to 8, 8 to 9 and 9 to 10 under the migrations the world holds, each as the refresh builds it from the
/// release (store_trust: a step saves only what was released); a version it never released stays refused.
/// The step to 4 revises appearance.theme from a choice to a theme reference: a stored light survives it, and only
/// after it can a person pick a theme the world adds. Goal 12: the step to 5 adds the drag and layout-switch machine
/// settings, and the stored light survives that too. Goal 14: the step to 6 adds behaviour.spatial, goal 15's step to 7 the
/// five behaviour.signal_* switches, goal 22's step to 8 Follow device and the theme rules, and goal 24's step to 9 the
/// live-state history settings, goal 27's step to 10 adds Layouts to the menu, under its migration alone, goal 29's
/// step to 11 adds layout.place_contents, REQ-0004's step to 12 lets it fill, BRN-0139's step to 13 adds attention.level, IMP-0009's step to 14 adds the map
/// position and link settings, REQ-0010's step to 15 adds the four data limits and marks the run budgets as limits, and
/// its step 6's step to 16 sets every limit's range from its measurement (Rule B).
/// Expected red before the fix: the step to 2 was refused with R_CATALOGUE_SHIPPED on a build that ships 3.
#[test]
fn a_store_behind_steps_through_each_released_version_to_the_shipped_one() {
    assert_eq!(released_catalogue_versions(), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    let mut store = old(None);
    assert_eq!(store.ships_catalogue_version(), 16);
    // The step to 2 brings the settings since 2 as release 2 defined them, as refresh sends it (appearance.theme among
    // them, a choice of dark or light then, which the emit needs).
    let release_2: Value = serde_json::from_str(include_str!("../../../capsuleer-schemas/catalogue/releases/settings-2.json")).unwrap();
    let theme_at = |catalogue: &Value| catalogue["settings"].as_array().unwrap().iter().find(|s| s["id"] == "appearance.theme").unwrap().clone();
    assert_eq!(theme_at(&release_2)["value_type"], json!({"kind": "choice", "values": ["dark", "light"]}));
    let first = refresh_step(&store);
    assert_eq!(first["catalogues"][0]["add"], json!(release_2["settings"].as_array().unwrap().iter().filter(|s| s["since"] != 1).collect::<Vec<_>>()));
    apply(&mut store, &first).unwrap_or_else(|e| panic!("the step to the released version 2: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 2);
    let next = refresh_step(&store);
    apply(&mut store, &next).unwrap_or_else(|e| panic!("the released step to version 3: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 3);
    // Goal 1: a person's stored light, saved while appearance.theme is still a choice; a theme the world adds can't be
    // picked yet, since the choice lists only dark and light.
    let person = |value: &str, replaces: Option<u64>, base: u64| json!({"schema":"capsuleer/change-set@1","id":"pick.theme",
        "made_by":{"kind":"person","id":"owner"},"intent":"Pick a theme.","base_world_revision":base,"check_only":false,
        "put":[],"delete":[],"text":{},"set":[{"replaces_revision":replaces,"value":{"schema":"capsuleer/setting-value@1",
        "capsule":"climate.app","setting":"appearance.theme","scope":"personal","person":"owner","value":value,
        "revision":replaces.unwrap_or(0) + 1,"changed_ms":1793010000000u64,"changed_by":"owner"}}]});
    apply(&mut store, &person("light", None, 2)).unwrap_or_else(|e| panic!("a stored light at version 3: {e}"));
    let mut sea = shipped("themes/light.json");
    sea["id"] = json!("sea"); sea["label_key"] = json!("theme.sea");
    let with_sea = |mut change: Value| { change["themes"] = json!([sea.clone()]); change["text"] = json!({"en-GB": {"theme.sea": "Sea"}}); change };
    let mut early = with_sea(person("sea", Some(1), 3));
    early["check_only"] = json!(true);
    let error = apply(&mut store, &early).unwrap_err();
    assert!(error.contains("T_VALUE") && error.contains("appearance.theme: value is not a declared choice"), "{error}");
    // The step to 4 revises appearance.theme from that choice to a reference to a theme the world holds.
    let fourth = refresh_step(&store);
    assert_eq!(fourth["catalogues"][0]["revise"], json!([theme_at(&shipped("catalogue/settings.json"))]));
    assert_eq!(fourth["catalogues"][0]["revise"][0]["value_type"], json!({"kind": "ref", "to": "theme"}));
    apply(&mut store, &fourth).unwrap_or_else(|e| panic!("the released step to version 4: {e}"));
    let catalogue = &tagged(&store, "capsuleer/setting-catalogue@1")[0];
    assert_eq!(catalogue["version"], 4);
    assert_eq!(theme_at(catalogue)["value_type"], json!({"kind": "ref", "to": "theme"}));
    let held = |store: &MemoryStore| setting_values(store, Some("climate.app"), Some("owner")).into_iter()
        .find(|v| v.setting == "appearance.theme").map(|v| serde_json::from_str::<Value>(&v.body).unwrap()["value"].clone());
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step, under the migration's identity map");
    // Goal 12: the step to 5 adds the drag and layout-switch machine settings, revising nothing.
    let fifth = refresh_step(&store);
    let added: Vec<&Value> = fifth["catalogues"][0]["add"].as_array().unwrap().iter().map(|s| &s["id"]).collect();
    assert_eq!(added, [&json!("behaviour.drag_machine"), &json!("behaviour.layout_machine")]);
    assert_eq!(fifth["catalogues"][0]["revise"], json!([]));
    apply(&mut store, &fifth).unwrap_or_else(|e| panic!("the released step to version 5: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 5);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 5 as well");
    // Goal 14: the step to 6 adds behaviour.spatial, revising nothing.
    let sixth = refresh_step(&store);
    let added: Vec<&Value> = sixth["catalogues"][0]["add"].as_array().unwrap().iter().map(|s| &s["id"]).collect();
    assert_eq!(added, [&json!("behaviour.spatial")]);
    assert_eq!(sixth["catalogues"][0]["revise"], json!([]));
    apply(&mut store, &sixth).unwrap_or_else(|e| panic!("the released step to version 6: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 6);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 6 as well");
    // Goal 15: the step to 7 adds the five signal switches, revising nothing.
    let seventh = refresh_step(&store);
    let added: Vec<&Value> = seventh["catalogues"][0]["add"].as_array().unwrap().iter().map(|s| &s["id"]).collect();
    assert_eq!(added, [&json!("behaviour.signal_changed"), &json!("behaviour.signal_moved"), &json!("behaviour.signal_visible"),
        &json!("behaviour.signal_focused"), &json!("behaviour.signal_status")]);
    assert_eq!(seventh["catalogues"][0]["revise"], json!([]));
    apply(&mut store, &seventh).unwrap_or_else(|e| panic!("the released step to version 7: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 7);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 7 as well");
    // Goal 22: the step to 8 adds Follow device and the theme rules, revising nothing.
    let eighth = refresh_step(&store);
    let added: Vec<&Value> = eighth["catalogues"][0]["add"].as_array().unwrap().iter().map(|s| &s["id"]).collect();
    assert_eq!(added, [&json!("appearance.theme_follow_device"), &json!("appearance.theme_rules")]);
    assert_eq!(eighth["catalogues"][0]["revise"], json!([]));
    apply(&mut store, &eighth).unwrap_or_else(|e| panic!("the released step to version 8: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 8);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 8 as well");
    // Goal 24: the step to 9 adds the live-state history settings, revising nothing.
    let ninth = refresh_step(&store);
    let added: Vec<&Value> = ninth["catalogues"][0]["add"].as_array().unwrap().iter().map(|s| &s["id"]).collect();
    assert_eq!(added, [&json!("state.history"), &json!("state.history_keep"), &json!("state.history_count"), &json!("state.history_span_ms")]);
    assert_eq!(ninth["catalogues"][0]["revise"], json!([]));
    apply(&mut store, &ninth).unwrap_or_else(|e| panic!("the released step to version 9: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 9);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 9 as well");
    // Goal 27: the step to 10 adds and revises no setting; its migration puts Layouts in an edited menu
    // (FAIL-0014), which migration 3's whole-value map missed.
    let move_ = json!({"kind": "action", "action": "move"});
    let help = json!({"kind": "action", "action": "help"});
    let edit = json!({"schema":"capsuleer/change-set@1","id":"edit.menu","made_by":{"kind":"person","id":"owner"},
        "intent":"Keep a shorter menu.","base_world_revision":9,"check_only":false,"put":[],"delete":[],"text":{},
        "set":[{"replaces_revision":null,"value":{"schema":"capsuleer/setting-value@1","capsule":"menus.tables",
        "setting":"content.menu.items","scope":"personal","person":"owner","value":{"items":[move_.clone(), help.clone()]},
        "revision":1,"changed_ms":1793010000000u64,"changed_by":"owner"}}]});
    apply(&mut store, &edit).unwrap_or_else(|e| panic!("an edited menu at version 9: {e}"));
    let menu = |store: &MemoryStore| setting_values(store, Some("menus.tables"), Some("owner")).into_iter()
        .find(|v| v.setting == "content.menu.items").map(|v| serde_json::from_str::<Value>(&v.body).unwrap()["value"].clone());
    let tenth = refresh_step(&store);
    assert_eq!((&tenth["catalogues"][0]["add"], &tenth["catalogues"][0]["revise"]), (&json!([]), &json!([])));
    apply(&mut store, &tenth).unwrap_or_else(|e| panic!("the released step to version 10: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 10);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 10 as well");
    assert_eq!(menu(&store), Some(json!({"items": [move_, {"kind": "layouts"}, help]})), "the edited menu gains Layouts after Move");
    // Goal 29: the step to 11 adds layout.place_contents, revising nothing.
    let eleventh = refresh_step(&store);
    let added: Vec<&Value> = eleventh["catalogues"][0]["add"].as_array().unwrap().iter().map(|s| &s["id"]).collect();
    assert_eq!(added, [&json!("layout.place_contents")]);
    assert_eq!(eleventh["catalogues"][0]["revise"], json!([]));
    apply(&mut store, &eleventh).unwrap_or_else(|e| panic!("the released step to version 11: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 11);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 11 as well");
    // REQ-0004: the step to 12 revises layout.place_contents to offer fill, adding nothing.
    let twelfth = refresh_step(&store);
    let revised: Vec<&Value> = twelfth["catalogues"][0]["revise"].as_array().unwrap().iter().map(|s| &s["value_type"]["values"]).collect();
    assert_eq!(revised, [&json!(["start", "centre", "fill"])]);
    assert_eq!(twelfth["catalogues"][0]["add"], json!([]));
    apply(&mut store, &twelfth).unwrap_or_else(|e| panic!("the released step to version 12: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 12);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 12 as well");
    // BRN-0139: the step to 13 adds attention.level, revising nothing.
    let thirteenth = refresh_step(&store);
    let added: Vec<&Value> = thirteenth["catalogues"][0]["add"].as_array().unwrap().iter().map(|s| &s["id"]).collect();
    assert_eq!(added, [&json!("attention.level")]);
    assert_eq!(thirteenth["catalogues"][0]["revise"], json!([]));
    apply(&mut store, &thirteenth).unwrap_or_else(|e| panic!("the released step to version 13: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 13);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 13 as well");
    // IMP-0009: the step to 14 adds the map position and link settings, revising nothing.
    let fourteenth = refresh_step(&store);
    let added: Vec<&Value> = fourteenth["catalogues"][0]["add"].as_array().unwrap().iter().map(|s| &s["id"]).collect();
    assert_eq!(added, [&json!("placement.map_position"), &json!("structure.link_from"), &json!("structure.link_to"), &json!("structure.link_relation")]);
    assert_eq!(fourteenth["catalogues"][0]["revise"], json!([]));
    apply(&mut store, &fourteenth).unwrap_or_else(|e| panic!("the released step to version 14: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 14);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 14 as well");
    // REQ-0010: the step to 15 adds the four data limits and revises the fifteen run budgets, which gain limit
    // with their ranges and defaults unchanged.
    let last = refresh_step(&store);
    let added: Vec<&Value> = last["catalogues"][0]["add"].as_array().unwrap().iter().map(|s| &s["id"]).collect();
    assert_eq!(added, [&json!("data.list_items"), &json!("data.text_bytes"), &json!("data.file_bytes"), &json!("data.folder_files")]);
    let revised = last["catalogues"][0]["revise"].as_array().unwrap();
    assert_eq!(revised.len(), 15);
    assert!(revised.iter().all(|s| s["id"].as_str().unwrap().starts_with("logic.") && s["limit"].is_object()), "{revised:?}");
    apply(&mut store, &last).unwrap_or_else(|e| panic!("the released step to version 15: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 15);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 15 as well");
    // REQ-0010 step 6: the step to the shipped 16 revises the nineteen limits to their measured ranges (Rule B), adding
    // nothing.
    let sixteenth = refresh_step(&store);
    assert_eq!(sixteenth["catalogues"][0]["add"], json!([]));
    let revised = sixteenth["catalogues"][0]["revise"].as_array().unwrap();
    assert_eq!(revised.len(), 19);
    assert!(revised.iter().all(|s| s["limit"]["evidence"]["kind"] == "measured"), "{revised:?}");
    apply(&mut store, &sixteenth).unwrap_or_else(|e| panic!("the step to the shipped version 16: {e}"));
    assert_eq!(tagged(&store, "capsuleer/setting-catalogue@1")[0]["version"], 16);
    assert_eq!(held(&store), Some(json!("light")), "the stored light survives the step to 16 as well");
    // A person's value naming a theme the same set adds now fits.
    apply(&mut store, &with_sea(person("sea", Some(1), 17))).unwrap_or_else(|e| panic!("an added theme picked at version 16: {e}"));
    assert_eq!(held(&store), Some(json!("sea")));
    emit_app_image(&mut store).unwrap();
    assert_eq!(image(&store)["built_against"]["setting_catalogue"], 16);
    assert!(image(&store)["themes"].get("sea").is_some(), "the image carries the added theme");
    // A build that ships 18 never released 17, so a step to 17 is refused with nothing written.
    let mut later = store.clone(); later.ships_catalogue = Some(18);
    let before = later.clone();
    let mut skip = example("change-set-catalogue-revision.json");
    skip["base_world_revision"] = json!(18);
    let error = apply(&mut later, &skip).unwrap_err();
    assert!(error.contains("R_CATALOGUE_SHIPPED") && error.contains("nor one it released on the way"), "{error}");
    assert!(later == before, "a refused set writes nothing");
}

/// store_trust: a setting catalogue file as the build's refresh reads it (scripts/dev_store.py catalogue_release): the
/// shipped settings.json for the version it ships, else releases/settings-<version>.json; read from the checkout, not
/// the store's embedding.
fn release_file(version: u64) -> Value {
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/../../capsuleer-schemas/catalogue/");
    let read = |file: String| -> Value { serde_json::from_str(&std::fs::read_to_string(format!("{folder}{file}")).unwrap()).unwrap() };
    let shipped = read("settings.json".into());
    if shipped["version"] == version { shipped } else { read(format!("releases/settings-{version}.json")) }
}
fn migration_file(version: u64) -> Value {
    let path = format!("{}/../../capsuleer-schemas/catalogue/setting-migration-{version}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}
fn held_version(store: &MemoryStore) -> u64 { tagged(store, "capsuleer/setting-catalogue@1")[0]["version"].as_u64().unwrap() }
/// The step the build's refresh sends `store` (scripts/dev_store.py catalogue_step): to the next version as released,
/// adding the settings the store lacks and revising those whose definitions differ, keeping each held since, and carrying
/// the shipped migration when the world holds none from the held version.
fn refresh_step(store: &MemoryStore) -> Value {
    let held = tagged(store, "capsuleer/setting-catalogue@1").remove(0);
    let from = held["version"].as_u64().unwrap();
    let release = release_file(from + 1);
    let (mut add, mut revise) = (vec![], vec![]);
    for setting in release["settings"].as_array().unwrap() {
        match held["settings"].as_array().unwrap().iter().find(|s| s["id"] == setting["id"]) {
            None => add.push(setting.clone()),
            Some(old) => {
                let mut kept = setting.clone();
                kept["since"] = old["since"].clone();
                if &kept != old { revise.push(kept); }
            }
        }
    }
    let mut entry = json!({"catalogue":"setting_catalogue","replaces_version":from,"version":from + 1,"add":add,"revise":revise});
    let holds = tagged(store, "capsuleer/migration@1").iter().any(|m| m["layer"] == "setting-catalogue"
        && m["subject"].as_str().unwrap_or("").is_empty() && m["from_version"] == from);
    if !holds { entry["migration"] = migration_file(from + 1); }
    json!({"schema":"capsuleer/change-set@1","id":"cas.catalogue","made_by":{"kind":"agent","id":"dev-store"},
        "intent":format!("Step the setting catalogue from {from} to {} without resetting saved values or person state", from + 1),
        "base_world_revision":store.metadata.revision,"check_only":false,"catalogues":[entry],"put":[],"delete":[],"text":{}})
}
/// Each case refused with R_CATALOGUE_RELEASED at `path`, for a dry run and a save alike, as a report the app reads,
/// writing nothing.
fn refused_unreleased(store: &MemoryStore, cases: Vec<(&str, Value)>, path: &str, version: u64) {
    for (case, change) in cases {
        for check_only in [true, false] {
            let mut store = store.clone();
            let before = store.clone();
            let mut change = change.clone();
            change["check_only"] = json!(check_only);
            let error = apply(&mut store, &change).unwrap_err();
            assert!(error.contains("R_CATALOGUE_RELEASED") && error.contains(path) && error.contains(&format!("released as version {version}")),
                "{case}, check_only {check_only}: {error}");
            let report: Value = serde_json::from_str(&error).unwrap_or_else(|e| panic!("{case}: a report the app reads: {e}: {error}"));
            assert!(report["refusals"][0]["message"].is_string(), "{case}: {error}");
            assert!(store == before, "{case}, check_only {check_only}: a refused step writes nothing");
        }
    }
}

/// store_trust (triage 2026-11-08, catalogue stepping): a catalogue step saves only what this build released for its
/// version: the catalogue, and its migration when the step carries one. A step to a released version with a setting's
/// default changed, a setting the release lacks or one it holds left out, a step to a released or the shipped version with a
/// setting changed, and a carried migration changed, are each refused with nothing written, for a dry run and a save
/// alike, whoever sends them. The release as the refresh sends it is still accepted.
/// Expected red before the fix: every altered step was saved.
#[test]
fn a_catalogue_step_holding_content_this_build_did_not_release_is_refused() {
    let store = old(None);
    let real = refresh_step(&store);
    let mut changed = real.clone();
    changed["catalogues"][0]["add"].as_array_mut().unwrap().iter_mut().find(|s| s["id"] == "layout.locked").unwrap()["default"] = json!(true);
    let mut extra = real.clone();
    extra["catalogues"][0]["add"].as_array_mut().unwrap().push(old_example()["catalogues"][0]["add"][0].clone());
    extra["text"] = old_example()["text"].clone();
    let mut fewer = real.clone();
    fewer["catalogues"][0]["add"].as_array_mut().unwrap().retain(|s| s["id"] != "layout.collapse_order");
    refused_unreleased(&store, vec![("changed default", changed), ("extra setting", extra), ("missing setting", fewer),
        ("made-up step", old_example())], "spec.catalogues[0]", 2);
    // A released step past the first: the step from 3 to 4 revises appearance.theme; a changed default is refused.
    let mut at_3 = store.clone();
    while held_version(&at_3) < 3 { let step = refresh_step(&at_3); apply(&mut at_3, &step).unwrap_or_else(|e| panic!("real step: {e}")); }
    let mut released_changed = refresh_step(&at_3);
    assert_eq!(released_changed["catalogues"][0]["revise"][0]["id"], "appearance.theme");
    released_changed["catalogues"][0]["revise"][0]["default"] = json!("light");
    refused_unreleased(&at_3, vec![("changed revision at a released version", released_changed)], "spec.catalogues[0]", 4);
    // A released step that adds: the step from 4 to 5 adds the machine settings; one under another label is refused.
    let mut at_4 = at_3.clone();
    while held_version(&at_4) < 4 { let step = refresh_step(&at_4); apply(&mut at_4, &step).unwrap_or_else(|e| panic!("real step: {e}")); }
    let mut released_added = refresh_step(&at_4);
    assert_eq!(released_added["catalogues"][0]["add"][0]["id"], "behaviour.drag_machine");
    released_added["catalogues"][0]["add"][0]["label_key"] = json!("setting.appearance.opacity.label");
    refused_unreleased(&at_4, vec![("changed setting at a released version", released_added)], "spec.catalogues[0]", 5);
    // A later released step: the step from 8 to 9 adds the live-state history settings; one with another default is refused.
    let mut at_8 = at_4.clone();
    while held_version(&at_8) < 8 { let step = refresh_step(&at_8); apply(&mut at_8, &step).unwrap_or_else(|e| panic!("real step: {e}")); }
    let mut history_changed = refresh_step(&at_8);
    assert_eq!(history_changed["catalogues"][0]["add"][0]["id"], "state.history");
    history_changed["catalogues"][0]["add"][0]["default"] = json!(true);
    refused_unreleased(&at_8, vec![("changed setting at a released version", history_changed)], "spec.catalogues[0]", 9);
    // At the shipped version: the step from 14 to 15 adds the four data limits alone; one that adds another setting is refused.
    let mut at_15 = at_8.clone();
    while held_version(&at_15) < 15 { let step = refresh_step(&at_15); apply(&mut at_15, &step).unwrap_or_else(|e| panic!("real step: {e}")); }
    let mut shipped_extra = refresh_step(&at_15);
    let mut extra_setting = old_example()["catalogues"][0]["add"][0].clone();
    extra_setting["since"] = json!(16);
    shipped_extra["catalogues"][0]["add"].as_array_mut().unwrap().push(extra_setting);
    shipped_extra["text"] = old_example()["text"].clone();
    refused_unreleased(&at_15, vec![("extra setting at the shipped version", shipped_extra)], "spec.catalogues[0]", 16);
    // A world without the step's migration (the newest, since the chain it holds can have no gap) takes it carried, and
    // only as shipped.
    let mut without = old_without(None, &["catalogue/setting-migration-16.json"]);
    while held_version(&without) < 15 { let step = refresh_step(&without); apply(&mut without, &step).unwrap_or_else(|e| panic!("real step: {e}")); }
    let carried = refresh_step(&without);
    assert_eq!(carried["catalogues"][0]["migration"], migration_file(16));
    let mut moved = carried.clone();
    moved["catalogues"][0]["migration"]["steps"][0]["map"][0]["to"] = json!("light");
    refused_unreleased(&without, vec![("changed migration", moved)], "spec.catalogues[0].migration", 16);
    // The released steps themselves are accepted.
    apply(&mut without.clone(), &carried).unwrap_or_else(|e| panic!("the released step with its migration: {e}"));
    apply(&mut store.clone(), &real).unwrap_or_else(|e| panic!("the released step: {e}"));
}

/// store_trust: the released steps, built as the refresh builds them, are accepted one after another, from a store at
/// version 1 through every released version to the one this build ships, with the world's migrations or carrying the
/// shipped one it lacks, and leave the store holding the shipped catalogue's settings.
#[test]
fn the_refreshs_released_steps_are_accepted_one_after_another() {
    for without in [&[][..], &["catalogue/setting-migration-16.json"][..]] {
        let mut store = old_without(None, without);
        let mut steps = 0;
        while held_version(&store) < shipped_catalogue_version() {
            let step = refresh_step(&store);
            let carried = step["catalogues"][0].get("migration").is_some();
            assert_eq!(carried, !without.is_empty() && held_version(&store) == 15, "{without:?}: only a missing migration is carried");
            apply(&mut store, &step).unwrap_or_else(|e| panic!("{without:?}: the released step from {}: {e}", held_version(&store)));
            steps += 1;
        }
        assert_eq!(steps, 15, "{without:?}: one step per released version");
        let by_id = |catalogue: &Value| catalogue["settings"].as_array().unwrap().iter()
            .map(|s| (s["id"].as_str().unwrap().to_string(), s.clone())).collect::<std::collections::BTreeMap<_, _>>();
        let held = tagged(&store, "capsuleer/setting-catalogue@1").remove(0);
        assert_eq!(by_id(&held), by_id(&release_file(shipped_catalogue_version())), "{without:?}: the shipped catalogue's settings");
        emit_app_image(&mut store).unwrap();
        assert_eq!(image(&store)["built_against"]["setting_catalogue"], json!(shipped_catalogue_version()));
    }
    // A store loaded while version 1 already listed the settings release 2 dates since 2 (commits 7eb80c33 to 5dc839fa)
    // holds them since 1, which no step can change: its step to 2 revises nothing and is still the release. Its ledger
    // names only release 2's settings, since those added later (goal 12's machines at 5, goal 14's spatial at 6, goal 15's signals at 7, goal 22's theme settings at 8) weren't
    // written yet.
    let early_ids: Vec<Value> = release_file(2)["settings"].as_array().unwrap().iter().map(|s| s["id"].clone()).collect();
    // Left out: the corpus change set, and goal 22's example, which uses settings released after 2.
    const LATER: [&str; 2] = [UNHELD[0], "examples/valid/theme-follow-and-rules.json"];
    let after_2: Vec<Value> = shipped("catalogue/settings.json")["settings"].as_array().unwrap().iter()
        .map(|s| s["id"].clone()).filter(|id| !early_ids.contains(id)).collect();
    let unheld = never_held(&after_2);
    let sources = embedded::WITH_EXAMPLES.iter().filter(|(n, t)| !unheld(n, t) && !LATER.iter().any(|u| n.replace('\\', "/").ends_with(u))).map(|(n, t)| {
        let mut doc: Value = serde_json::from_str(t).unwrap();
        if doc["schema"] == "capsuleer/setting-catalogue@1" {
            doc = release_file(2);
            doc["version"] = json!(1);
            for setting in doc["settings"].as_array_mut().unwrap() { setting["since"] = json!(1); }
        } else if doc["schema"] == "capsuleer/setting-ledger@1" {
            doc["settings"].as_array_mut().unwrap().retain(|id| early_ids.contains(id));
            doc.as_object_mut().unwrap().remove("versions");
        } else if n.replace('\\', "/").ends_with("catalogue/core.json") {
            old_core(&mut doc, &after_2);
        } else {
            return (n.to_string(), t.to_string());
        }
        (n.to_string(), doc.to_string())
    }).collect();
    let mut early = load(sources, None);
    let step = refresh_step(&early);
    assert_eq!((&step["catalogues"][0]["add"], &step["catalogues"][0]["revise"]), (&json!([]), &json!([])), "only since differs from release 2");
    apply(&mut early, &step).unwrap_or_else(|e| panic!("the early version 1's step to 2: {e}"));
    while held_version(&early) < shipped_catalogue_version() {
        let step = refresh_step(&early);
        apply(&mut early, &step).unwrap_or_else(|e| panic!("the early store's released step from {}: {e}", held_version(&early)));
    }
}

/// tryTheme's change set (app/src/store.ts): the person's whole theme and its name under its label_key in en-GB.
fn try_theme(base: u64, theme: &Value, check_only: bool) -> Value {
    let id = theme["id"].as_str().unwrap();
    let mut words = serde_json::Map::new();
    words.insert(theme["label_key"].as_str().unwrap().into(), json!(format!("{}{}", id[..1].to_uppercase(), &id[1..])));
    json!({"schema":"capsuleer/change-set@1","id":format!("themes.{id}"),"made_by":{"kind":"person","id":"owner"},
        "intent":format!("Try the theme {id}"),"base_world_revision":base,"check_only":check_only,"put":[],"delete":[],
        "themes":[theme],"text":{"en-GB":words},"state":[]})
}

/// store_trust (triage 2026-11-08, try a theme): a change set can't replace a theme CAS ships, which every person
/// shares: a person's dark at a higher version is refused, naming the theme, for a dry run and a save alike, as a report
/// the app shows, and writes nothing. The app refuses held ids itself; the store doesn't rely on it.
/// Expected red before the fix: the person's dark was saved for the whole world.
#[test]
fn a_change_set_cannot_replace_a_shipped_theme() {
    let mut store = loaded(&[], None);
    let mut dark = shipped("themes/dark.json");
    dark["version"] = json!(dark["version"].as_u64().unwrap() + 1);
    dark["tokens"]["accent"]["value"] = json!("#5b9bff");
    let before = store.clone();
    for change in [try_theme(0, &dark, true), try_theme(0, &dark, false), themes_set(0, json!([dark]))] {
        let error = apply(&mut store, &change).unwrap_err();
        assert!(error.contains("R_THEME_SHIPPED") && error.contains("spec.themes[0].id"), "{error}");
        let report: Value = serde_json::from_str(&error).unwrap_or_else(|e| panic!("a report the app reads: {e}: {error}"));
        let message = report["refusals"][0]["message"].as_str().unwrap();
        assert!(message.contains("dark") && message.contains("ships with CAS"), "{message}");
        assert!(store == before, "a refused theme writes nothing");
    }
}

/// store_trust: a tried theme with an id of its own is still accepted as tryTheme sends it, dry run then save, and the
/// next emit carries it.
#[test]
fn a_tried_theme_with_a_new_id_is_accepted() {
    let mut store = loaded(&[], None);
    let mut sea = shipped("themes/light.json");
    sea["id"] = json!("sea"); sea["label_key"] = json!("theme.sea");
    let before = store.clone();
    apply(&mut store, &try_theme(0, &sea, true)).unwrap_or_else(|e| panic!("the dry run: {e}"));
    assert!(store == before, "a dry run writes nothing");
    apply(&mut store, &try_theme(0, &sea, false)).unwrap_or_else(|e| panic!("the save: {e}"));
    emit_app_image(&mut store).unwrap();
    assert_eq!(image(&store)["themes"]["sea"], sea);
}

/// Triage 2026-11-08 (try a theme): a dry run promises the save. A theme whose label_key has no base-locale text is
/// refused (TXT_MISSING_KEY) by the dry run as by the save, and neither writes anything.
#[test]
fn a_dry_run_refuses_a_theme_whose_name_has_no_base_locale_text_as_the_save_does() {
    let mut store = loaded(&[], None);
    let mut sea = shipped("themes/light.json");
    sea["id"] = json!("sea"); sea["label_key"] = json!("theme.sea");
    let before = store.clone();
    for check_only in [true, false] {
        let mut change = try_theme(0, &sea, check_only);
        change["text"] = json!({});
        let error = apply(&mut store, &change).expect_err(if check_only { "the dry run" } else { "the save" });
        // The change set's own path: both verdicts come from the trial, not the save's full recheck.
        assert!(error.contains("TXT_MISSING_KEY") && error.contains("theme.sea") && error.contains("themes[0].label_key"), "{error}");
        assert!(store == before, "a refused theme writes nothing");
    }
}

/// Triage 2026-11-08 (review of the stored value text keys): a carried migration's map values name text keys too, as a
/// menu item's label_key. One naming a key with no en-GB text is refused (TXT_MISSING_KEY) at the change set's own
/// migration path by the dry run as by the save, and neither writes anything; with its text in the same set it saves.
/// Expected red before the fix: the dry run accepted it and the save's full check refused the set as a whole.
#[test]
fn a_carried_migrations_text_keys_are_checked_by_the_dry_run_as_by_the_save() {
    let mut store = loaded(&UNHELD, Some(17));
    let menu = |key: &str| {
        let (mut change, _) = migrating(0);
        change["catalogues"][0]["migration"]["steps"].as_array_mut().unwrap().push(json!({"op":"map_value","setting":"content.menu.items",
            "map":[{"from":{"items":[{"kind":"separator"}]},"to":{"items":[{"kind":"action","action":"settings","label_key":key}]}}]}));
        change
    };
    store.plays_release(&menu("spec.menu.missing"));
    let before = store.clone();
    for check_only in [true, false] {
        let mut change = menu("spec.menu.missing");
        change["check_only"] = json!(check_only);
        let error = apply(&mut store, &change).expect_err(if check_only { "the dry run" } else { "the save" });
        assert!(error.contains("TXT_MISSING_KEY") && error.contains("spec.menu.missing")
            && error.contains("spec.catalogues[0].migration.steps[3].map[0].to.items[0].label_key"), "{error}");
        // The save is refused by the trial's own text check, not by the saved world's full check falling back.
        assert!(!error.contains("the saved world's full check refused"), "{error}");
        assert!(store == before, "a refused migration writes nothing");
    }
    let mut named = menu("spec.menu.mine");
    named["text"]["en-GB"]["spec.menu.mine"] = json!("Mine");
    store.plays_release(&named);
    apply(&mut store, &named).unwrap_or_else(|e| panic!("a migration whose text comes with it saves: {e}"));
}

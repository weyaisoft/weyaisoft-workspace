// trace: REQ-0010 ARC-0007
//! The orchestrator's ruling of 23 Nov 2026 (ARC-0007 point 11): a system setting catalogue step widens the store's
//! copies joined to a limit-named output whose world value it raises (catalogue 16's Rule B defaults), with
//! capsule_compiler::widen_documents, as a core adoption does: in the step's one system revision, each widened capsule
//! at its own revision, listed in the outcome and the log entry. The values the step's migration maps are listed in the
//! outcome too, so none is cut silently (REQ-0010 point 4).
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

/// Main's sources before catalogue 16 (2974d769): folders.json's fixed-number joins to data.folder_files and
/// data.file_bytes outputs, run budgets at catalogue 15's ceilings in run-rules.json and run-cancel.json, and the
/// catalogue text without 16's (the step carries it, as the refresh's does).
const BEFORE_16: &[(&str, &str)] = &[
    ("capsuleer-schemas/catalogue/text.en-GB.json", include_str!("fixtures/before-16/catalogue-text.en-GB.json")),
    ("capsuleer-schemas/examples/valid/folders.json", include_str!("fixtures/before-16/folders.json")),
    ("capsuleer-schemas/examples/valid/run-rules.json", include_str!("fixtures/before-16/run-rules.json")),
    ("capsuleer-schemas/examples/valid/run-cancel.json", include_str!("fixtures/before-16/run-cancel.json")),
];

/// The schema examples core 36 widened, as main shipped them under core 35 (tests/fixtures/before-36/), which a store at
/// core 35 holds.
const BEFORE_36: &[(&str, &str)] = &[
    ("capsuleer-schemas/examples/valid/content-display.json", include_str!("fixtures/before-36/content-display.json")),
    ("capsuleer-schemas/examples/valid/files.json", include_str!("fixtures/before-36/files.json")),
    ("capsuleer-schemas/examples/valid/spatial-layout-box.json", include_str!("fixtures/before-36/spatial-layout-box.json")),
];
/// The schema example core 37 added an error to (call_failed), as main shipped it under core 35 and 36 (tests/fixtures/
/// before-37/), which a store at core 35 holds.
const BEFORE_37: &[(&str, &str)] = &[
    ("capsuleer-schemas/examples/valid/error-handling.json", include_str!("fixtures/before-37/error-handling.json")),
];
/// What a store at catalogue 15 never held, which core 37's outside calls and core 38's agent harness brought (PRs 1031
/// and 1044): the call dialog's platform capsules, their examples, and the tool capsules added to agent-tools.json, which
/// use effects and events core 35 lacks. Nothing here asserts on them, so they are left out rather than kept as older copies.
const LATER_THAN_15: &[&str] = &["capsuleer-schemas/platform/web_call", "examples/valid/outside-call.json", "examples/valid/harness-loop.json",
    "examples/valid/agent-tools.json"];
/// A CAS store as main left it: setting catalogue 15 (the release, its ledger without 16's record, no migration to 16),
/// the schema examples with main's three above, and `core` in place of the shipped core catalogue when given, with the
/// examples core 36 widened as main shipped them under core 35.
fn at_15(core: Option<&str>) -> MemoryStore {
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().filter(|(n, _)| {
        let n = n.replace('\\', "/");
        // The step's own migration and the corpus set that steps from 16 came with catalogue 16.
        !n.ends_with("catalogue/setting-migration-16.json") && !n.ends_with("examples/valid/change-set-catalogue-revision.json")
            && !LATER_THAN_15.iter().any(|later| n.contains(later))
    }).map(|(n, t)| {
        let path = n.replace('\\', "/");
        let text = if path.ends_with("catalogue/settings.json") {
            released_catalogue(15).unwrap().catalogue.to_string()
        } else if path.ends_with("catalogue/setting-ledger.json") {
            let mut ledger: Value = serde_json::from_str(t).unwrap();
            ledger["versions"].as_array_mut().unwrap().retain(|v| v["version"].as_u64().unwrap() < 16);
            ledger.to_string()
        } else if let (true, Some(core)) = (path.ends_with("catalogue/core.json"), core) {
            core.to_string()
        } else {
            let older = BEFORE_16.iter().chain(if core.is_some() { BEFORE_36 } else { &[] })
                .chain(if core.is_some() { BEFORE_37 } else { &[] }).find(|(b, _)| path.ends_with(b));
            older.map_or_else(|| t.to_string(), |(_, text)| text.to_string())
        };
        (n.to_string(), text)
    }).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store
}
/// The refresh's catalogue step from 15 to 16 (scripts/dev_store.py catalogue_step): the settings 16 revises, its
/// migration and the catalogue text the store lacks or holds with another value, made by the system.
fn step_to_16(store: &MemoryStore) -> String {
    let released = released_catalogue(16).unwrap();
    let held = released_catalogue(15).unwrap().catalogue;
    let old: std::collections::BTreeMap<&str, &Value> = held["settings"].as_array().unwrap().iter().map(|s| (s["id"].as_str().unwrap(), s)).collect();
    let settings = released.catalogue["settings"].as_array().unwrap();
    let add: Vec<&Value> = settings.iter().filter(|s| !old.contains_key(s["id"].as_str().unwrap())).collect();
    let revise: Vec<Value> = settings.iter().filter_map(|s| {
        let held = old.get(s["id"].as_str().unwrap())?;
        let mut s = s.clone();
        s["since"] = held["since"].clone();
        (&s != *held).then_some(s)
    }).collect();
    let shipped = |text: &str| serde_json::from_str::<Value>(text).unwrap()["entries"].as_object().unwrap().clone();
    let now = shipped(embedded::WITH_EXAMPLES.iter().find(|(n, _)| n.replace('\\', "/").ends_with("catalogue/text.en-GB.json")).unwrap().1);
    let then = shipped(BEFORE_16[0].1);
    let text: serde_json::Map<String, Value> = now.into_iter().filter(|(k, v)| then.get(k) != Some(v)).collect();
    assert!(!text.is_empty(), "catalogue 16 brings text");
    json!({"schema":"capsuleer/change-set@1","id":"cas.catalogue","made_by":{"kind":"system","id":"dev-store"},
        "intent":"Step the setting catalogue from 15 to 16 without resetting saved values or person state",
        "base_world_revision":store.metadata.revision,"check_only":false,
        "catalogues":[{"catalogue":"setting_catalogue","replaces_version":15,"version":16,"add":add,"revise":revise,"migration":released.migration.unwrap()}],
        "put":[],"delete":[],"text":{"en-GB":text}}).to_string()
}
fn body(store: &MemoryStore, id: &str) -> Value {
    serde_json::from_str(&store.capsules[id].body).unwrap()
}
fn held_catalogue(store: &MemoryStore) -> u64 {
    store.documents.values().filter(|d| d.active).map(|d| serde_json::from_str::<Value>(&d.template).unwrap())
        .find(|d| d["schema"] == "capsuleer/setting-catalogue@1").unwrap()["version"].as_u64().unwrap()
}
/// The step applied: its outcome, after checking the store took it in one revision at catalogue 16, folders.json's two
/// joined capsules widened at their own revisions to the limits they are joined to and listed in the outcome and the
/// log entry, and the run budgets over catalogue 16's ceilings mapped to them and listed.
fn steps_widening(store: &mut MemoryStore) -> Value {
    let revisions = |store: &MemoryStore| ["binder.files", "binder.folder.write"].map(|id| body(store, id)["revision"].clone());
    let (before, revision) = (revisions(store), store.metadata.revision);
    assert!(!body(store, "binder.files").to_string().contains("data.folder_files"), "main's copy has a fixed number");
    let change = step_to_16(store);
    let outcome: Value = serde_json::from_str(&apply_change_set(store, "step", &change, &mut NoMeter).unwrap()).unwrap();
    assert_eq!((store.metadata.revision, held_catalogue(store)), (revision + 1, 16), "one system revision steps to 16");
    let widened: Vec<&str> = outcome["widened"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    for id in ["binder.files", "binder.folder.write"] {
        assert!(widened.contains(&id), "{id} is widened: {widened:?}");
    }
    assert!(body(store, "binder.files").to_string().contains(r#"{"limit":"data.folder_files"}"#), "{}", body(store, "binder.files"));
    assert!(body(store, "binder.folder.write").to_string().contains(r#"{"limit":"data.folder_files"}"#), "{}", body(store, "binder.folder.write"));
    assert_eq!(revisions(store), before, "a widened capsule keeps its revision");
    let logged: Value = serde_json::from_str(&store.log[&store.metadata.revision].change_set).unwrap();
    let logged: Vec<&Value> = logged["widened"].as_array().unwrap().iter().map(|e| &e["capsule"]["id"]).collect();
    assert!(logged.contains(&&json!("binder.files")) && logged.contains(&&json!("binder.folder.write")), "{logged:?}");
    // Each value the migration maps is listed: capsule, setting, the held value and what it became.
    let migrated = outcome["migrated"].as_array().unwrap();
    for (capsule, setting, from, to) in [("runrules.s2", "logic.time_budget_ms", 60000, 10000), ("runrules.s2", "logic.step_budget", 1000000, 198568),
        ("runrules.s2", "logic.chain_steps", 10000000, 198568), ("runrules.s2", "logic.memory_bytes", 268435456, 79906987),
        ("runrules.s2", "logic.queue_length", 4096, 2940), ("runcancel.job", "logic.time_budget_ms", 30000, 10000)] {
        assert!(migrated.contains(&json!({"capsule":capsule,"setting":setting,"from":from,"to":to})), "{capsule} {setting}: {migrated:?}");
        assert_eq!(body(store, capsule)["values"][setting], json!(to), "{capsule} {setting}");
    }
    outcome
}

#[test]
fn a_catalogue_step_widens_the_stores_joined_copies_and_lists_the_values_it_maps() {
    let mut store = at_15(None);
    let kept = (store.settings.clone(), store.states.clone());
    steps_widening(&mut store);
    assert!((store.settings.clone(), store.states.clone()) == kept, "saved values and person state are kept");
    emit_app_image(&mut store).unwrap();
    let image: Value = serde_json::from_str(&store.image.as_ref().unwrap().image).unwrap();
    assert_eq!(image["built_against"]["setting_catalogue"], json!(16));
}

/// The sibling path: a core adoption and a catalogue step due in the same refresh, whichever goes first (the refresh
/// adopts first, and steps first when the adoption is refused until the catalogue steps). Each widens what it raises.
#[test]
fn a_core_adoption_and_a_catalogue_step_due_together_each_widen() {
    let core_35 = include_str!("fixtures/core-35.json");
    let mut store = at_15(Some(core_35));
    let adopted: Value = serde_json::from_str(&adopt_shipped_core(&mut store).unwrap()).unwrap();
    assert_eq!(adopted["adopted"], json!(true), "{adopted}");
    steps_widening(&mut store);
    emit_app_image(&mut store).unwrap();

    let mut store = at_15(Some(core_35));
    steps_widening(&mut store);
    let adopted: Value = serde_json::from_str(&adopt_shipped_core(&mut store).unwrap()).unwrap();
    assert_eq!(adopted["adopted"], json!(true), "{adopted}");
    emit_app_image(&mut store).unwrap();
    let image: Value = serde_json::from_str(&store.image.as_ref().unwrap().image).unwrap();
    assert_eq!(image["built_against"]["setting_catalogue"], json!(16));
}

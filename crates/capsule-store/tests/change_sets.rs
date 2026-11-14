// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
//! Goal 27d, TST-0008: the experiment's script-and-trigger case (examples/valid/change-set-script.json) saves as one
//! change set in the store, and a change set with several bad items saves nothing and names every one of them.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

fn loaded() -> MemoryStore {
    let mut store = MemoryStore::default();
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(n, t)| (n.to_string(), t.to_string())).collect();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store
}
fn script_change() -> Value {
    let text = embedded::WITH_EXAMPLES.iter().find(|(name, _)| name.replace('\\', "/").ends_with("examples/valid/change-set-script.json")).unwrap().1;
    serde_json::from_str(text).unwrap()
}
fn put_ids(change: &Value) -> Vec<String> {
    change["put"].as_array().unwrap().iter().map(|p| p["capsule"]["id"].as_str().unwrap().to_string()).collect()
}

#[test]
fn the_script_and_trigger_change_set_saves_as_one() {
    let mut store = loaded();
    let change = script_change();
    let ids = put_ids(&change);
    assert!(ids.len() >= 2, "the case holds the script and its trigger: {ids:?}");
    for id in &ids { assert!(store.capsule(id).is_none(), "{id} isn't held before the save"); }
    let revision = store.world().revision;
    let report: Value = serde_json::from_str(&apply_change_set(&mut store, "script", &change.to_string(), &mut NoMeter)
        .unwrap_or_else(|refused| panic!("the script-and-trigger case is refused: {refused}"))).unwrap();
    assert_eq!(report["refusals"], json!([]));
    assert_eq!(store.world().revision, revision + 1, "one save makes one revision");
    for id in &ids {
        let row = store.capsule(id).unwrap_or_else(|| panic!("{id} wasn't saved"));
        let held: Value = serde_json::from_str(&row.body).unwrap();
        let sent = change["put"].as_array().unwrap().iter().find(|p| p["capsule"]["id"] == id.as_str()).unwrap();
        assert_eq!(held, sent["capsule"], "{id} is held as sent");
    }
    let text = store.rows().text;
    for (locale, entries) in change["text"].as_object().into_iter().flatten() {
        for (key, value) in entries.as_object().unwrap() {
            assert!(text.iter().any(|t| t.locale == *locale && t.key == *key && t.value == value.as_str().unwrap()), "{locale} {key} was saved");
        }
    }
}

#[test]
fn a_change_set_with_several_bad_items_saves_nothing_and_names_each() {
    let mut store = loaded();
    let mut change = script_change();
    let ids = put_ids(&change);
    // Each capsule names a type no catalogue declares: two faults, independent of each other.
    for put in change["put"].as_array_mut().unwrap() { put["capsule"]["type"]["id"] = json!("missing.type"); }
    let before = store.clone();
    let refused = apply_change_set(&mut store, "bad", &change.to_string(), &mut NoMeter).unwrap_err();
    assert_eq!(store, before, "a refused change set writes nothing");
    let report: Value = serde_json::from_str(&refused).unwrap_or_else(|_| panic!("the refusal is a report: {refused}"));
    let named: Vec<&str> = report["refusals"].as_array().unwrap().iter().filter_map(|r| r["capsule"].as_str()).collect();
    for id in &ids { assert!(named.contains(&id.as_str()), "the refusal names {id}: {refused}"); }
}

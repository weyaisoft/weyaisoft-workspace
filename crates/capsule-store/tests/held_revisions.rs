// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0008 REQ-0009 REQ-0010 REQ-0015 TST-0034
//! Goal 20 (REQ-0010, decision use_revision_latest): saving a change set that raises a component past an exact use's
//! pin writes the pinned revision as a held-revision document row, which the next image runs for that use; saving one
//! that moves the last pin up removes the row. A store rebuilt from its rows after a restart saves the same way.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

fn loaded() -> MemoryStore {
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(name, text)| (name.to_string(), text.to_string())).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store
}
/// A saving change set putting each of `ids` at its next revision, with `edit` applied to it.
fn put(store: &MemoryStore, ids: &[&str], edit: impl Fn(&mut Value)) -> Value {
    let put: Vec<Value> = ids.iter().map(|id| {
        let mut c: Value = serde_json::from_str(&store.capsule(id).unwrap().body).unwrap();
        let r = c["revision"].as_u64().unwrap();
        c["revision"] = json!(r + 1);
        edit(&mut c);
        json!({"capsule": c, "replaces_revision": r})
    }).collect();
    json!({"schema":"capsuleer/change-set@1","id":"lib.edit","made_by":{"kind":"agent","id":"builder"},"intent":"Edit the min level check.",
        "base_world_revision":store.metadata.revision,"check_only":false,"put":put,"delete":[],"text":{}})
}
fn apply(store: &mut MemoryStore, change: &Value) {
    apply_change_set(store, "lib.edit", &change.to_string(), &mut NoMeter).unwrap_or_else(|e| panic!("{e}"));
}
/// The held-revision document rows, by name.
fn held(store: &MemoryStore) -> Vec<String> {
    store.rows().documents.into_iter().filter(|d| d.active && d.template.contains("capsuleer/held-revision@1")).map(|d| d.name).collect()
}
/// The store as rows and log: what a restart keeps, without the checkpoint or the cached session.
fn kept(store: &MemoryStore) -> MemoryStore { MemoryStore { checked: None, cache: Default::default(), ..store.clone() } }

#[test]
fn saving_holds_the_pinned_revision_and_moving_the_pin_up_drops_it() {
    let mut store = loaded();
    let raise = put(&store, &["lib.min_level", "lib.min_level.floor"], |c| if c["id"] == "lib.min_level.floor" { c["logic"]["op"]["value"] = json!("60") });
    apply(&mut store, &raise);
    assert_eq!(held(&store), ["held/lib.min_level@1"]);
    emit_app_image(&mut store).unwrap();
    let image: Value = serde_json::from_str(&app_image(&store).unwrap().image).unwrap();
    let floor = &image["capsules"]["lib.min_level.floor@lib.min_level@1"];
    assert_eq!((floor["execution"]["op"]["value"].clone(), floor["held"]["revision"].clone()), (json!("40"), json!(1)));
    assert_eq!(image["capsules"]["lib.check.minlevel"]["execution"]["op"]["component"], "lib.min_level@lib.min_level@1");
    assert_eq!(image["capsules"]["lib.min_level.floor"]["execution"]["op"]["value"], "60");

    // Moving the pin up, on the warm store and on one rebuilt from its rows, drops the held revision with its row.
    let mut restarted = kept(&store);
    let up = put(&store, &["lib.check.minlevel"], |c| c["logic"]["op"]["revision"] = json!(2));
    apply(&mut store, &up);
    apply(&mut restarted, &up);
    assert!(held(&store).is_empty());
    assert!(kept(&restarted) == kept(&store), "a rebuilt store saves the same rows");
    emit_app_image(&mut store).unwrap();
    let image: Value = serde_json::from_str(&app_image(&store).unwrap().image).unwrap();
    assert!(image["capsules"].as_object().unwrap().keys().all(|id| !id.contains('@')), "nothing is held any more");
}

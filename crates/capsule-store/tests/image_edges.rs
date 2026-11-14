// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

fn baseline() -> Value { json!(*embedded::WITH_EXAMPLES) }
fn loaded() -> MemoryStore {
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &baseline().to_string(), true).unwrap();
    store
}
fn rename(base: u64) -> String {
    json!({"schema":"capsuleer/change-set@1","id":"edges.image","made_by":{"kind":"agent","id":"builder"},
        "intent":"Rename a title.","base_world_revision":base,"check_only":false,"put":[],"delete":[],
        "text":{"en-GB":{"capsule.rooms.main.title":"An updated title"}},"set":[],"reset":[]}).to_string()
}

#[test]
fn only_sealing_and_saving_request_an_emit_and_checkpoint_work_preserves_it() {
    let mut store = MemoryStore::default();
    assert!(!store.metadata.image_pending);
    load_world_batch(&mut store, &json!({"sequence":0,"total":2,"documents":baseline()}).to_string(), false).unwrap();
    assert!(!store.metadata.image_pending);
    let before = store.clone();
    assert!(load_world_batch(&mut store, &json!({"sequence":1,"total":2,"documents":[]}).to_string(), true).is_err());
    assert_eq!(store, before);
    let extra = json!({"schema":"capsuleer/text@1","locale":"en-GB","entries":{"edges.image.extra":"Extra text"}});
    load_world_batch(&mut store, &json!({"sequence":1,"total":2,"documents":[["extra-text",extra.to_string()]]}).to_string(), true).unwrap();
    assert!(store.metadata.image_pending);
    emit_app_image(&mut store).unwrap();
    assert!(!store.metadata.image_pending);
    assert!(!store.metadata.checkpoint_pending);
    let mut dry: Value = serde_json::from_str(&rename(0)).unwrap();
    dry["check_only"] = json!(true);
    apply_change_set(&mut store,"dry",&dry.to_string(),&mut NoMeter).unwrap();
    assert!(!store.metadata.image_pending);
    assert!(apply_change_set(&mut store,"stale",&rename(99),&mut NoMeter).is_err());
    assert!(!store.metadata.image_pending);
    apply_change_set(&mut store,"save",&rename(0),&mut NoMeter).unwrap();
    assert!(store.metadata.image_pending);
    persist_checked_state(&mut store).unwrap();
    assert!(store.metadata.image_pending, "the independent checkpoint job must retain the image request");
    emit_app_image(&mut store).unwrap();
    assert!(!store.metadata.image_pending);
    // A duplicate scheduled invocation performs no write (the first write would fail).
    store.fail_after = Some(1);
    emit_app_image(&mut store).unwrap();
}

#[test]
fn both_emit_write_boundaries_roll_back_and_the_same_store_can_retry() {
    let mut store = loaded();
    emit_app_image(&mut store).unwrap();
    apply_change_set(&mut store,"save",&rename(0),&mut NoMeter).unwrap();
    for after in [1,2] {
        let mut failing = store.clone();
        failing.fail_after = Some(after);
        let before = failing.clone();
        assert!(emit_app_image(&mut failing).unwrap_err().contains("rolled back"));
        assert_eq!(failing, before);
        failing.fail_after = None;
        emit_app_image(&mut failing).unwrap();
        assert_eq!(app_image(&failing).unwrap().revision, 1);
        assert!(!failing.metadata.image_pending);
        assert!(failing.metadata.checkpoint_pending, "emitting must not discard the independent checkpoint request");
    }
}

#[test]
fn compiler_refusal_preserves_the_image_and_pending_request() {
    let mut store = loaded();
    emit_app_image(&mut store).unwrap();
    apply_change_set(&mut store,"save",&rename(0),&mut NoMeter).unwrap();
    // Simulate a damaged authoritative row, even with a valid warm compiler cache still present.
    let original = store.capsules["rooms.main"].body.clone();
    let mut damaged: Value = serde_json::from_str(&original).unwrap();
    damaged["type"]["id"] = json!("missing.type");
    store.capsules.get_mut("rooms.main").unwrap().body = damaged.to_string();
    let before = store.clone();
    assert!(emit_app_image(&mut store).unwrap_err().contains("\"refusals\""));
    assert_eq!(store, before);
    store.capsules.get_mut("rooms.main").unwrap().body = original;
    emit_app_image(&mut store).unwrap();
    assert_eq!(app_image(&store).unwrap().revision, 1);
}

#[test]
fn an_older_world_never_overwrites_a_newer_image() {
    let mut store = loaded();
    emit_app_image(&mut store).unwrap();
    store.image.as_mut().unwrap().revision = 7;
    let newer = app_image(&store).unwrap();
    store.metadata.image_pending = true;
    emit_app_image(&mut store).unwrap();
    assert_eq!(app_image(&store).unwrap(), newer);
    assert!(!store.metadata.image_pending);
}

#[test]
fn personal_values_advance_revision_without_embedding_the_value_in_the_image() {
    let mut store = loaded();
    emit_app_image(&mut store).unwrap();
    let original = app_image(&store).unwrap().image;
    let value = json!({"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width",
        "scope":"personal","person":"ann","value":1100,"revision":1,"changed_ms":1793010000000u64,"changed_by":"edges"});
    let mut change: Value = serde_json::from_str(&rename(0)).unwrap();
    change["text"] = json!({});
    change["set"] = json!([{"value":value,"replaces_revision":null}]);
    apply_change_set(&mut store,"personal",&change.to_string(),&mut NoMeter).unwrap();
    emit_app_image(&mut store).unwrap();
    let emitted = app_image(&store).unwrap();
    assert_eq!(emitted.revision, 1);
    // Since goal 9 the image names the world revision it was built from (a run's trace cites it); apart from that the
    // personal value leaves the image as it was.
    let mut image: Value = serde_json::from_str(&emitted.image).unwrap();
    assert_eq!(image.as_object_mut().unwrap().remove("world_revision"), Some(json!(1)));
    assert_eq!(image, serde_json::from_str::<Value>(&original).unwrap());
    let stored = setting_values(&store, Some("rooms.main"), Some("ann"));
    assert_eq!(stored.len(), 1);
    assert_eq!(serde_json::from_str::<Value>(&stored[0].body).unwrap()["value"], 1100);
}

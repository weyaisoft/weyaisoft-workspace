// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
//! Ticket 1685: image refusals, images newer than the held world, and databases without a notification yet.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

fn loaded() -> MemoryStore {
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(*embedded::WITH_EXAMPLES).to_string(), true).unwrap();
    emit_app_image(&mut store).unwrap();
    store
}
fn save(store: &mut MemoryStore, base: u64) {
    let change = json!({"schema":"capsuleer/change-set@1","id":"edges.revision",
        "made_by":{"kind":"agent","id":"builder"},"intent":"Rename a title.",
        "base_world_revision":base,"check_only":false,"put":[],"delete":[],
        "text":{"en-GB":{"capsule.rooms.main.title":"An updated title"}},"set":[],"reset":[]});
    apply_change_set(store, "revision-edges", &change.to_string(), &mut NoMeter).unwrap();
}
fn notice(world_revision: u64, image_revision: Option<u64>, image_changed: Option<u64>) -> Option<WorldRevision> {
    Some(WorldRevision { singleton:0, world_revision, image_revision, image_changed })
}

#[test]
fn a_compiler_refused_emit_keeps_the_notification_until_a_successful_retry() {
    let mut store = loaded();
    save(&mut store, 0);
    assert_eq!(world_revision(&store), notice(1, Some(0), Some(0)));
    let original = store.capsules["rooms.main"].body.clone();
    let mut damaged: Value = serde_json::from_str(&original).unwrap();
    damaged["type"]["id"] = json!("missing.type");
    store.capsules.get_mut("rooms.main").unwrap().body = damaged.to_string();
    let before = store.clone();
    assert!(emit_app_image(&mut store).unwrap_err().contains("\"refusals\""));
    assert_eq!(store, before);
    assert_eq!(world_revision(&store), notice(1, Some(0), Some(0)));
    store.capsules.get_mut("rooms.main").unwrap().body = original;
    emit_app_image(&mut store).unwrap();
    assert_eq!(world_revision(&store), notice(1, Some(1), Some(1)));
}

#[test]
fn a_newer_existing_image_is_advertised_and_never_rewound() {
    let mut store = loaded();
    // The same ahead-of-world recovery case as image_edges.rs: advertise the image actually kept.
    store.image.as_mut().unwrap().revision = 7;
    store.metadata.image_pending = true;
    emit_app_image(&mut store).unwrap();
    assert_eq!(world_revision(&store), notice(0, Some(7), Some(0)));
    save(&mut store, 0);
    assert_eq!(world_revision(&store), notice(1, Some(7), Some(0)));
    emit_app_image(&mut store).unwrap();
    assert_eq!(world_revision(&store), notice(1, Some(7), Some(0)));
    assert_eq!(app_image(&store).unwrap().revision, 7);
}

#[test]
fn the_first_save_or_pending_emit_backfills_an_existing_database() {
    let mut store = loaded();
    store.notification = None;
    save(&mut store, 0);
    assert_eq!(world_revision(&store), notice(1, Some(0), None), "retain the previously emitted image revision");
    store.notification = None;
    emit_app_image(&mut store).unwrap();
    assert_eq!(world_revision(&store), notice(1, Some(1), Some(1)));
}

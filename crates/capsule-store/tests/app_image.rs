// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
//! Ticket 1573: after the world's load seals and after each accepted saving change set, a scheduled reducer emits the
//! app image from the store's world with the compiler's own emit, and a read path returns the latest image and the
//! world revision it was built from. Expected red before implementation: `app_image` and `emit_app_image` don't exist,
//! so this file doesn't compile.
//!
//! The contract these tests read, mirroring `persist_checked_state` and `setting_values`:
//! - `emit_app_image(&mut store) -> Result<(), String>` is the scheduled reducer's work; the native harness runs it
//!   where the Fork would run the scheduled job, after the write returns.
//! - `app_image(&store) -> Option<AppImage>` is the read path the module procedure also calls. `AppImage` has public
//!   fields `revision: u64` (the world revision the image was built from) and `image: String` (emit's UTF-8 bytes).
use capsule_compiler::Session;
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

fn baseline() -> Vec<(String, String)> {
    embedded::WITH_EXAMPLES.iter().map(|(name, text)| (name.to_string(), text.to_string())).collect()
}
fn loaded() -> MemoryStore {
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(baseline()).to_string(), true).unwrap();
    store
}
/// The compiler's emit, as capc emit runs it, of these named documents at this world revision.
fn emitted(docs: &[(String, String)], revision: u64) -> String {
    let bytes = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(docs)).emit_documents(&[], revision)
        .unwrap_or_else(|refused| panic!("emit refused: {}", report(&refused)));
    String::from_utf8(bytes).unwrap()
}
/// The emit of exactly what the store holds now.
fn emitted_from(store: &MemoryStore) -> String {
    emitted(&materialize(store.rows()).unwrap(), store.metadata.revision)
}
fn image(store: &MemoryStore) -> (u64, String) {
    let row = app_image(store).expect("the store holds an image");
    (row.revision, row.image)
}
fn ann() -> Value {
    json!({"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width","scope":"personal",
        "person":"ann","value":1100,"revision":1,"changed_ms":1793010000000u64,"changed_by":"spec"})
}
fn change(base: u64, set: Vec<Value>, text: Value) -> Value {
    json!({"schema":"capsuleer/change-set@1","id":"spec.app_image","made_by":{"kind":"agent","id":"builder"},
        "intent":"Change what the app image shows.","base_world_revision":base,"check_only":false,
        "put":[],"delete":[],"text":text,"set":set.into_iter().map(|v| json!({"value":v,"replaces_revision":null})).collect::<Vec<_>>(),"reset":[]})
}
/// A personal value for ann, then (at the next revision) a renamed capsule title, which the image's text table shows.
fn personal(base: u64) -> Value { change(base, vec![ann()], json!({})) }
fn renamed(base: u64) -> Value { change(base, vec![], json!({"en-GB":{"capsule.rooms.main.title":"Rooms, renamed"}})) }
fn apply(store: &mut MemoryStore, change: &Value) -> Result<String, String> {
    apply_change_set(store, "spec", &change.to_string(), &mut NoMeter)
}

/// Done 1, 2 and 5: no image exists until the scheduled emit runs after the load seals; the image it writes is the
/// compiler's emit of the same documents at revision 0, byte for byte, and equals capc's committed output for this
/// corpus (app/demo-image.json, written one entry per line, compared with CRLF normalized for Windows checkouts).
#[test]
fn the_image_after_load_is_capc_emit_of_the_same_documents() {
    let mut store = loaded();
    assert!(app_image(&store).is_none(), "nothing has been emitted before the scheduled reducer runs");
    emit_app_image(&mut store).unwrap();
    let (revision, bytes) = image(&store);
    assert_eq!(revision, 0);
    assert_eq!(bytes, emitted(&baseline(), 0));
    let committed = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../app/demo-image.json")).unwrap();
    // The committed file is the same image one entry per line (capsule_compiler::image_file), so tickets merge.
    let written = String::from_utf8(capsule_compiler::image_file(bytes.as_bytes()).unwrap()).unwrap();
    assert_eq!(written, committed.replace("\r\n", "\n"), "the store's image is capc emit's app/demo-image.json");
}

/// Edge: a store whose load hasn't sealed has no image to emit, and the emit writes none.
#[test]
fn an_unsealed_world_has_no_image() {
    let mut store = MemoryStore::default();
    let _ = emit_app_image(&mut store);
    assert!(app_image(&store).is_none());
    load_world_batch(&mut store, &json!({"sequence":0,"total":2,"documents":baseline()}).to_string(), false).unwrap();
    let _ = emit_app_image(&mut store);
    assert!(app_image(&store).is_none(), "a world still loading isn't emitted");
}

/// Done 2 and 5: an accepted personal setting value is followed by an image at the next revision, the emit of what the
/// store then holds. A change the image shows (a capsule's title) changes its bytes at the revision after.
#[test]
fn an_accepted_change_is_emitted_at_the_next_revision() {
    let mut store = loaded();
    emit_app_image(&mut store).unwrap();
    let (_, first) = image(&store);
    apply(&mut store, &personal(0)).unwrap();
    assert_eq!(image(&store), (0, first.clone()), "the write itself doesn't touch the image; the scheduled emit does");
    emit_app_image(&mut store).unwrap();
    assert_eq!(image(&store), (1, emitted_from(&store)), "the image at revision 1 is the emit of the stored world");
    apply(&mut store, &renamed(1)).unwrap();
    emit_app_image(&mut store).unwrap();
    let (revision, renamed) = image(&store);
    assert_eq!(revision, 2);
    assert_eq!(renamed, emitted_from(&store));
    assert_ne!(renamed, first, "the renamed title reaches the image");
    assert!(renamed.contains("Rooms, renamed"));
}

/// Done 2 and 5: a refused change set and a check_only call write nothing, so a later emit run leaves the image and its
/// revision as they were.
#[test]
fn refused_and_check_only_calls_leave_the_image_and_its_revision() {
    let mut store = loaded();
    emit_app_image(&mut store).unwrap();
    let before = image(&store);
    let mut dry = personal(0);
    dry["check_only"] = json!(true);
    let stale = personal(7);
    for (how, call) in [("check_only", dry), ("refused", stale)] {
        let untouched = store.clone();
        let outcome = apply(&mut store, &call);
        assert_eq!(outcome.is_ok(), how == "check_only", "{how}: {outcome:?}");
        assert!(store == untouched, "{how}: no table, image or pending emit changes");
        let _ = emit_app_image(&mut store);
        assert_eq!(image(&store), before, "{how}");
    }
}

/// Done 3 and 5: two commits before the emit runs give one image, at the newest revision; running it again never moves
/// the image back or rewrites it.
#[test]
fn two_commits_before_the_emit_give_one_image_at_the_newest_revision() {
    let mut store = loaded();
    emit_app_image(&mut store).unwrap();
    apply(&mut store, &personal(0)).unwrap();
    apply(&mut store, &renamed(1)).unwrap();
    emit_app_image(&mut store).unwrap();
    let newest = image(&store);
    assert_eq!(newest.0, 2);
    assert_eq!(newest.1, emitted_from(&store));
    let settled = store.clone();
    let _ = emit_app_image(&mut store);
    assert_eq!(image(&store), newest, "a second run keeps the newest image");
    assert_eq!(store.metadata, settled.metadata);
}

/// Done 2 (edge): an emit whose write fails leaves the previous image and its revision; the next run writes the new one.
#[test]
fn a_failed_emit_write_keeps_the_previous_image() {
    let mut store = loaded();
    emit_app_image(&mut store).unwrap();
    let before = image(&store);
    apply(&mut store, &renamed(0)).unwrap();
    let mut failing = store.clone();
    failing.fail_after = Some(1);
    assert!(emit_app_image(&mut failing).is_err(), "the injected write failure reaches the caller");
    assert_eq!(image(&failing), before);
    emit_app_image(&mut store).unwrap();
    assert_eq!(image(&store).0, 1);
}

/// Edge: after a restart (a copied store starts with an empty memory cache) the emit gives the same image as the warm
/// module, from the checkpoint or from the rows.
#[test]
fn a_restarted_module_emits_the_same_image() {
    let mut warm = loaded();
    apply(&mut warm, &personal(0)).unwrap();
    let mut rows = warm.clone();
    persist_checked_state(&mut warm).unwrap();
    let mut checkpoint = warm.clone();
    emit_app_image(&mut warm).unwrap();
    for (how, restarted) in [("rows", &mut rows), ("checkpoint", &mut checkpoint)] {
        emit_app_image(&mut *restarted).unwrap();
        assert_eq!(image(restarted), image(&warm), "{how}");
    }
}

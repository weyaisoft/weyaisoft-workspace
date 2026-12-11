// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
//! Ticket 1685: a subscriber learns only that a world or its emitted image changed.
//! Proposed read contract, like app_image: world_revision(&impl Backend) -> Option<WorldRevision>.
//! The public world_revision table has a singleton key (zero), world_revision: u64 and
//! image_revision: Option<u64>. None distinguishes no successful emit from image revision zero.
//! The module and native harness must share this Rust read path. No new procedure is required.
//! Expected red: the row type and read function do not exist yet. No store implementation is changed here.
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
fn revision(store: &MemoryStore) -> (u64, Option<u64>) {
    // Exhaustive destructuring deliberately fails to compile if capsule data, profiles, values,
    // text, or any other field is added to the public row. The key is not a world/profile identifier.
    let WorldRevision { singleton, world_revision, image_revision, image_changed: _ } =
        world_revision(store).expect("a sealed world has its singleton notification row");
    assert_eq!(singleton, 0);
    (world_revision, image_revision)
}
fn change(base: u64) -> Value {
    json!({"schema":"capsuleer/change-set@1","id":"spec.world_revision",
        "made_by":{"kind":"agent","id":"builder"},"intent":"Exercise revision notifications.",
        "base_world_revision":base,"check_only":false,"put":[],"delete":[],
        "text":{"en-GB":{"capsule.rooms.main.title":format!("Rooms at {base}")}},"set":[],"reset":[]})
}
fn apply(store: &mut MemoryStore, call: &Value) -> Result<String, String> {
    apply_change_set(store, "revision-spec", &call.to_string(), &mut NoMeter)
}

/// #1118: a save that only stores a value leaves the image's text as it was, so its emit raises image_revision (a reader
/// waiting for the newest revision's image sees it) and keeps image_changed (a reader holding the image needn't read all
/// of it again); a save that changes the image's text moves image_changed to its revision.
#[test]
fn a_value_only_save_keeps_image_changed_and_a_text_save_moves_it() {
    let mut store = loaded();
    emit_app_image(&mut store).unwrap();
    let changed = |store: &MemoryStore| world_revision(store).unwrap().image_changed;
    assert_eq!(changed(&store), Some(0), "the first emit's text is new");
    let value = json!({"schema":"capsuleer/change-set@1","id":"spec.image_changed","made_by":{"kind":"person","id":"owner"},
        "intent":"Store a width.","base_world_revision":0,"check_only":false,"put":[],"delete":[],"text":{},"reset":[],
        "set":[{"replaces_revision":null,"value":{"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width",
            "scope":"shared","value":417,"revision":1,"changed_ms":1793950000000_u64,"changed_by":"owner"}}]});
    apply(&mut store, &value).unwrap();
    emit_app_image(&mut store).unwrap();
    assert_eq!(revision(&store), (1, Some(1)));
    let image: Value = serde_json::from_str(&app_image(&store).unwrap().image).unwrap();
    assert_eq!(image["world_revision"], json!(1), "the image names the revision it was emitted at, which alone differs");
    assert_eq!(changed(&store), Some(0), "the text is the one first emitted at 0");
    apply(&mut store, &change(1)).unwrap();
    assert_eq!(changed(&store), Some(0), "a save keeps it until its image is emitted");
    emit_app_image(&mut store).unwrap();
    assert_eq!(revision(&store), (2, Some(2)));
    assert_eq!(changed(&store), Some(2), "a new title is new text");
}

/// Done 1, 2 and 4: load sealing publishes zero; only a successful emit publishes image zero.
#[test]
fn load_seal_and_first_emit_publish_distinct_revisions() {
    let mut store = loaded();
    assert_eq!(revision(&store), (0, None));
    assert!(app_image(&store).is_none());
    emit_app_image(&mut store).unwrap();
    assert_eq!(revision(&store), (0, Some(0)));
    assert_eq!(app_image(&store).unwrap().revision, 0);
}

/// Done 2 edge: an incomplete or refused load must not advertise a newly sealed world.
#[test]
fn partial_and_refused_loads_do_not_publish_a_completed_load() {
    let mut store = MemoryStore::default();
    let before = world_revision(&store);
    load_world_batch(&mut store, &json!({"sequence":0,"total":2,"documents":baseline()}).to_string(), false).unwrap();
    assert_eq!(world_revision(&store), before);
    let prefix = store.clone();
    assert!(load_world_batch(&mut store, &json!({"sequence":1,"total":2,"documents":[]}).to_string(), true).is_err());
    assert_eq!(store, prefix);
    assert_eq!(world_revision(&store), before);
    let extra = json!({"schema":"capsuleer/text@1","locale":"en-GB","entries":{"revision.extra":"Extra"}});
    load_world_batch(&mut store, &json!({"sequence":1,"total":2,"documents":[["revision-extra",extra.to_string()]]}).to_string(), true).unwrap();
    assert_eq!(revision(&store), (0, None));
}

/// Done 2 atomicity at load seal: a failed final batch cannot leave a public completion row.
#[test]
fn failed_load_sealing_rolls_back_its_notification_and_retries() {
    let mut initial = MemoryStore::default();
    load_world_batch(&mut initial, &json!({"sequence":0,"total":2,"documents":baseline()}).to_string(), false).unwrap();
    let previous = world_revision(&initial);
    let extra = json!({"schema":"capsuleer/text@1","locale":"en-GB","entries":{"revision.extra":"Extra"}});
    let last = json!({"sequence":1,"total":2,"documents":[["revision-extra",extra.to_string()]]}).to_string();
    let mut failures = 0;
    for after in 1.. {
        let mut store = initial.clone();
        store.fail_after = Some(after);
        let before = store.clone();
        match load_world_batch(&mut store, &last, true) {
            Err(error) => {
                assert!(error.contains("injected write failure"), "{error}");
                failures += 1;
                assert_eq!(store, before, "write boundary {after}");
                assert_eq!(world_revision(&store), previous);
                store.fail_after = None;
                load_world_batch(&mut store, &last, true).unwrap();
                assert_eq!(revision(&store), (0, None));
            }
            Ok(()) => { assert_eq!(revision(&store), (0, None)); break; }
        }
    }
    assert!(failures > 0, "the final batch participates in fault injection");
}

/// Done 2: saving advances the world in its transaction; a later emit advances only the image.
/// Coalesced jobs, restarts, checkpoints and a settled job must not invent revisions.
#[test]
fn saving_and_coalesced_emits_keep_the_last_successful_image_revision() {
    let mut store = loaded();
    emit_app_image(&mut store).unwrap();
    apply(&mut store, &change(0)).unwrap();
    assert_eq!(revision(&store), (1, Some(0)));
    apply(&mut store, &change(1)).unwrap();
    assert_eq!(revision(&store), (2, Some(0)));
    let mut restarted = store.clone();
    persist_checked_state(&mut restarted).unwrap();
    assert_eq!(revision(&restarted), (2, Some(0)));
    emit_app_image(&mut restarted).unwrap();
    assert_eq!(revision(&restarted), (2, Some(2)));
    assert_eq!(app_image(&restarted).unwrap().revision, 2);
    restarted.fail_after = Some(1);
    let settled = restarted.clone();
    emit_app_image(&mut restarted).expect("a settled job writes nothing, including the public row");
    assert_eq!(restarted, settled);
}

/// Done 1/2 edge: private-only changes still notify, without leaking either profile or its data.
#[test]
fn private_state_changes_before_and_after_the_first_emit_also_notify() {
    let mut store = loaded();
    for (base, profile) in [(0, "ann"), (1, "ben")] {
        let mut call = change(base);
        call["text"] = json!({});
        call["state"] = json!([{"capsule":"lifetimes.panel","field":"person","profile":profile,
            "value":true,"replaces_revision":null}]);
        apply(&mut store, &call).unwrap();
        assert_eq!(revision(&store), (base + 1, if base == 0 { None } else { Some(1) }));
        let previous = app_image(&store).map(|image| image.image);
        emit_app_image(&mut store).unwrap();
        assert_eq!(revision(&store), (base + 1, Some(base + 1)));
        // Since goal 9 the image names the world revision it was built from; apart from that private state leaves it as it was.
        let mut image: Value = serde_json::from_str(&app_image(&store).unwrap().image).unwrap();
        assert_eq!(image.as_object_mut().unwrap().remove("world_revision"), Some(json!(base + 1)));
        if let Some(bytes) = previous {
            let mut before: Value = serde_json::from_str(&bytes).unwrap();
            before.as_object_mut().unwrap().remove("world_revision");
            assert_eq!(image, before);
        }
    }
}

/// Done 2: refusal and check_only cannot update the notification, even when an image is pending.
#[test]
fn refused_and_check_only_calls_touch_neither_revision_nor_pending_work() {
    let mut store = loaded();
    emit_app_image(&mut store).unwrap();
    apply(&mut store, &change(0)).unwrap();
    store.fail_after = Some(1);
    let before = store.clone();
    let mut dry = change(1);
    dry["check_only"] = json!(true);
    apply(&mut store, &dry).expect("check_only does not attempt even the first write");
    assert_eq!(store, before);
    for call in [change(0), {
        let mut invalid = change(1);
        invalid["state"] = json!([{"capsule":"lifetimes.panel","field":"person","profile":"ann",
            "value":"not a bool","replaces_revision":null}]);
        invalid
    }] {
        let error = apply(&mut store, &call).unwrap_err();
        let report: Value = serde_json::from_str(&error).expect("compiler refusal, not an injected write failure");
        assert!(!report["refusals"].as_array().unwrap().is_empty());
        assert_eq!(store, before);
        assert_eq!(revision(&store), (1, Some(0)));
    }
}

/// Done 2 atomicity: probe every native write boundary, including the notification row, and retry.
#[test]
fn a_failed_saving_transaction_rolls_back_its_notification_too() {
    let mut initial = loaded();
    emit_app_image(&mut initial).unwrap();
    let mut failures = 0;
    for after in 1.. {
        let mut store = initial.clone();
        store.fail_after = Some(after);
        let before = store.clone();
        match apply(&mut store, &change(0)) {
            Err(error) => {
                assert!(error.contains("injected write failure"), "{error}");
                failures += 1;
                assert_eq!(store, before, "write boundary {after}");
                assert_eq!(revision(&store), (0, Some(0)));
                store.fail_after = None;
                apply(&mut store, &change(0)).unwrap();
                assert_eq!(revision(&store), (1, Some(0)));
            }
            Ok(_) => { assert_eq!(revision(&store), (1, Some(0))); break; }
        }
    }
    assert!(failures >= 3, "source rows, metadata and the public row participate in fault injection");
}

/// Done 2 atomicity: an emit cannot publish a revision before the image transaction succeeds.
#[test]
fn a_failed_emit_rolls_back_image_and_notification_and_can_be_retried() {
    let mut initial = loaded();
    emit_app_image(&mut initial).unwrap();
    apply(&mut initial, &change(0)).unwrap();
    let mut failures = 0;
    for after in 1.. {
        let mut store = initial.clone();
        store.fail_after = Some(after);
        let before = store.clone();
        match emit_app_image(&mut store) {
            Err(error) => {
                assert!(error.contains("injected write failure"), "{error}");
                failures += 1;
                assert_eq!(store, before, "write boundary {after}");
                assert_eq!(revision(&store), (1, Some(0)));
                store.fail_after = None;
                emit_app_image(&mut store).unwrap();
                assert_eq!(revision(&store), (1, Some(1)));
            }
            Ok(()) => { assert_eq!(revision(&store), (1, Some(1))); break; }
        }
    }
    assert!(failures >= 3, "image, metadata and the public row participate in fault injection");
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 TST-0030
//! Goal 24d (REQ-0045): the store redraws the app image as the world stood right after a revision - each capsule and
//! text entry a later change set touched as it was then, checked and emitted as the store's own image is - and refuses
//! what the log can't give, naming it, rather than guessing. Reading writes nothing.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

const SAVED_MS: u64 = 1793950000000;

fn loaded() -> MemoryStore {
    let sources: Vec<(String, String)> = embedded::BASELINE.iter().map(|(name, text)| (name.to_string(), text.to_string())).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store.clock_ms = SAVED_MS;
    store
}
fn body(store: &MemoryStore, id: &str) -> Option<Value> { store.capsules.get(id).map(|row| serde_json::from_str(&row.body).unwrap()) }
fn plain(v: &Value) -> bool { ["logic", "ports", "wires", "bindings", "flow", "machine", "verdict"].iter().all(|f| v.get(*f).is_none()) }
/// A baseline capsule homed in another, cloned as spec.room and spec.child homed in it.
fn pair(store: &MemoryStore) -> (Value, Value) {
    let child = store.capsules.values().map(|row| serde_json::from_str::<Value>(&row.body).unwrap())
        .find(|v| plain(v) && v["home"]["capsule"].as_str().is_some_and(|host| body(store, host)
            .is_some_and(|h| plain(&h) && h["home"]["capsule"].is_string() && h["revision"].is_u64())))
        .expect("a baseline capsule homed in a homed capsule");
    let mut room = body(store, child["home"]["capsule"].as_str().unwrap()).unwrap();
    room["id"] = json!("spec.room");
    room["revision"] = json!(1);
    let mut child = child.clone();
    child["id"] = json!("spec.child");
    child["revision"] = json!(1);
    child["home"]["capsule"] = json!("spec.room");
    (room, child)
}
fn save(store: &mut MemoryStore, put: Value, delete: Value, text: Value, set: Value) -> u64 {
    let change = json!({"schema":"capsuleer/change-set@1","id":format!("spec.{}", store.metadata.revision),"made_by":{"kind":"person","id":"mia"},
        "intent":"Spec change for the redraw","base_world_revision":store.metadata.revision,"check_only":false,"put":put,"delete":delete,
        "text":text,"state":[],"set":set,"reset":[]});
    apply_change_set(store, "spec", &change.to_string(), &mut NoMeter).unwrap_or_else(|e| panic!("saved: {e}"));
    store.metadata.revision
}
fn put(store: &mut MemoryStore, capsule: &Value, replaces: Value) -> u64 {
    save(store, json!([{"capsule":capsule,"replaces_revision":replaces}]), json!([]), json!({}), json!([]))
}
/// The image as of `revision`, parsed, checking that reading it wrote nothing.
fn drawn(store: &MemoryStore, revision: u64) -> Value {
    let before = store.clone();
    let image = image_as_of(store, revision, Some("mia")).unwrap_or_else(|e| panic!("redrawn {revision}: {e}"));
    assert!(*store == before, "a redraw writes nothing");
    assert_eq!(image.revision, revision);
    serde_json::from_str(&image.image).unwrap()
}
#[track_caller]
fn refused(store: &MemoryStore, revision: u64, reason: &str) {
    let Err(error) = image_as_of(store, revision, Some("mia")) else { panic!("revision {revision} was redrawn; expected {reason}") };
    assert!(error.contains(reason), "{error}");
}
fn intent(image: &Value, id: &str) -> Option<String> { image["capsules"].get(id).map(|c| c["text"]["intent"].as_str().unwrap().to_string()) }

#[test]
fn each_capsule_is_drawn_as_it_was_right_after_the_revision() {
    let mut store = loaded();
    let start = store.metadata.revision;
    let (room, child) = pair(&store);
    let roomed = put(&mut store, &room, json!(null));
    let both = put(&mut store, &child, json!(null));
    let mut edited = room.clone();
    edited["text"]["intent"] = json!("Edited after both were saved");
    edited["revision"] = json!(2);
    let renamed = put(&mut store, &edited, json!(1));
    let gone = save(&mut store, json!([]), json!([{"id":"spec.child","revision":1}]), json!({}), json!([]));
    let original = room["text"]["intent"].as_str().unwrap().to_string();
    // Before either was saved, neither is drawn; the rest of the world is as it is now (the room alone is left now).
    let first = drawn(&store, start);
    assert_eq!((intent(&first, "spec.room"), intent(&first, "spec.child")), (None, None));
    assert_eq!(first["capsules"].as_object().unwrap().len() + 1, drawn(&store, gone)["capsules"].as_object().unwrap().len());
    assert_eq!(intent(&drawn(&store, roomed), "spec.child"), None);
    // Right after both: the room as first saved and the child homed in it.
    let then = drawn(&store, both);
    assert_eq!((intent(&then, "spec.room"), intent(&then, "spec.child").is_some()), (Some(original), true));
    // After the edit, the edited room; after the delete, no child.
    assert_eq!(intent(&drawn(&store, renamed), "spec.room").as_deref(), Some("Edited after both were saved"));
    assert!(drawn(&store, renamed)["capsules"].get("spec.child").is_some());
    assert!(drawn(&store, gone)["capsules"].get("spec.child").is_none());
}

#[test]
fn text_is_drawn_as_it_was_and_a_key_new_since_is_left_out() {
    let mut store = loaded();
    let start = store.metadata.revision;
    let first = save(&mut store, json!([]), json!([]), json!({"en-GB":{"spec.redraw.word":"First wording"}}), json!([]));
    save(&mut store, json!([]), json!([]), json!({"en-GB":{"spec.redraw.word":"Second wording"}}), json!([]));
    let word = |image: &Value| image["text"]["en-GB"].get("spec.redraw.word").map(|entry| entry["text"].clone());
    assert_eq!(word(&drawn(&store, first)), Some(json!("First wording")));
    assert_eq!(word(&drawn(&store, first + 1)), Some(json!("Second wording")));
    assert_eq!(word(&drawn(&store, start)), None, "new since, so not there then");
    // A key that was loaded before the log began and written since can't be given as of before the write.
    let (key, _) = store.text.values().find(|t| t.locale == "en-GB" && !t.key.starts_with("spec.")).map(|t| (t.key.clone(), t.value.clone())).unwrap();
    let rewritten = save(&mut store, json!([]), json!([]), json!({"en-GB":{key.clone():"Rewritten since the load"}}), json!([]));
    refused(&store, rewritten - 1, &format!("Text {key} (en-GB) was last written before the log began, so its text as of revision {} isn't known", rewritten - 1));
    assert_eq!(drawn(&store, rewritten)["text"]["en-GB"][&key]["text"], json!("Rewritten since the load"));
}

#[test]
fn what_the_log_cannot_give_refuses_the_redraw_naming_it() {
    let mut store = loaded();
    let now = store.metadata.revision;
    refused(&store, now, &format!("History holds no saved changes yet, so it can't redraw revision {now}"));
    let start = now;
    // A baseline capsule edited since: its definition before the edit isn't known.
    let (room, _) = pair(&store);
    let host = room["home"]["capsule"].as_str().unwrap().to_string();
    let mut edited = body(&store, &host).unwrap();
    let stored = edited["revision"].as_u64().unwrap();
    edited["text"]["intent"] = json!("Edited since the load");
    edited["revision"] = json!(stored + 1);
    let saved = put(&mut store, &edited, json!(stored));
    refused(&store, start, &format!("{host} was last written before the log began, so its definition as of revision {start} isn't known"));
    // Outside the log, and a gap in it.
    refused(&store, saved + 1, &format!("Revision {} is outside the log; it can redraw revisions {start} to {saved}", saved + 1));
    let (room2, _) = pair(&store);
    let mut later = room2.clone();
    later["id"] = json!("spec.later");
    let after = put(&mut store, &later, json!(null));
    later["text"]["intent"] = json!("Edited for the gap check");
    later["revision"] = json!(2);
    let last = put(&mut store, &later, json!(1));
    let mut gapped = store.clone();
    gapped.log.retain(|r, _| *r != after);
    refused(&gapped, last, &format!("The log has no entry for revision {after}, so it can't redraw revision {last}"));
    // A later change set that revised a theme can't be walked back yet.
    let mut themed = store.clone();
    let row = themed.log.get_mut(&after).unwrap();
    let mut change: Value = serde_json::from_str(&row.change_set).unwrap();
    change["themes"] = json!([{"theme":{"id":"spec.theme"}}]);
    row.change_set = change.to_string();
    refused(&themed, saved, &format!("Revision {after} revised themes, and a redraw can't put themes back yet, so it can't redraw revision {saved}"));
    assert!(drawn(&store, saved)["capsules"].get("spec.later").is_none());
}

#[test]
fn a_value_the_log_cannot_give_refuses_the_redraw() {
    let mut store = loaded();
    let start = store.metadata.revision;
    // owner's own layout width was stored by the baseline load; changed since, its value before isn't known.
    let stored = store.settings.values().find(|v| v.capsule == "rooms.main" && v.setting == "layout.width" && v.person.as_deref() == Some("owner"))
        .expect("the baseline's width for owner").clone();
    let mut value: Value = serde_json::from_str(&stored.body).unwrap();
    value["value"] = json!(345);
    value["revision"] = json!(stored.revision + 1);
    save(&mut store, json!([]), json!([]), json!({}), json!([{"value":value,"replaces_revision":stored.revision}]));
    let error = image_as_of(&store, start, Some("owner")).unwrap_err();
    assert!(error.starts_with(&format!("Revision {start} can't be redrawn: layout.width on rooms.main (personal): ")), "{error}");
    // Another reader doesn't see owner's value, so it doesn't stand in their way.
    image_as_of(&store, start, Some("mia")).unwrap_or_else(|e| panic!("mia's redraw: {e}"));
}

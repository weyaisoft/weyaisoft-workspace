// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 REQ-0046 TST-0030
//! Ticket 2782: the store undoes one logged change set of a person's own setting saves as a new change set, named
//! undo.<revision>, that puts back what its set and reset entries replaced; it is checked and logged like any other set,
//! with the person as its maker. Anything it can't undo is refused with the reason, and nothing is written.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

const SAVED_MS: u64 = 1793950000000;

fn sources() -> Vec<(String, String)> {
    embedded::WITH_EXAMPLES.iter().map(|(name, text)| (name.to_string(), text.to_string())).collect()
}
fn loaded() -> MemoryStore {
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources()).to_string(), true).unwrap();
    store.clock_ms = SAVED_MS;
    store
}
/// A layout width on rooms.main: `person`'s own, or the shared one with no person. The baseline stores owner's own
/// (revision 1), so most tests save mia's.
fn width(person: Option<&str>, value: u64, revision: u64) -> Value {
    let mut doc = json!({"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width","scope":"shared",
        "value":value,"revision":revision,"changed_ms":SAVED_MS,"changed_by":person.unwrap_or("mia")});
    if let Some(person) = person { doc["scope"] = json!("personal"); doc["person"] = json!(person); }
    doc
}
fn address(person: Option<&str>) -> String { setting_id(&width(person, 0, 1)) }
/// A change set made by `person` with the given set and reset entries, at the store's current revision.
fn change(store: &MemoryStore, person: &str, set: Value, reset: Value) -> Value {
    json!({"schema":"capsuleer/change-set@1","id":format!("settings.{person}"),"made_by":{"kind":"person","id":person},
        "intent":format!("Save {person}'s width"),"base_world_revision":store.metadata.revision,"check_only":false,
        "put":[],"delete":[],"text":{},"state":[],"set":set,"reset":reset})
}
fn save(store: &mut MemoryStore, person: &str, set: Value, reset: Value) {
    let set = change(store, person, set, reset);
    apply_change_set(store, "settings", &set.to_string(), &mut NoMeter).unwrap();
}
/// Sets `person`'s own width to `value`, replacing the stored revision `replaces`.
fn set_width(store: &mut MemoryStore, person: &str, value: u64, replaces: Option<u64>) {
    save(store, person, json!([{"value":width(Some(person), value, replaces.unwrap_or(0) + 1),"replaces_revision":replaces}]), json!([]));
}
fn undo(store: &mut MemoryStore, revision: u64, profile: &str) -> Result<String, String> {
    undo_change_set(store, revision, profile, &mut NoMeter)
}
/// The stored value and revision at an address, if any.
fn held(store: &MemoryStore, at: &str) -> Option<(Value, u64)> {
    store.settings.get(at).map(|row| (serde_json::from_str::<Value>(&row.body).unwrap()["value"].clone(), row.revision))
}
/// A refusal's messages, from the report it is.
fn refusal(error: &str) -> String {
    let report: Value = serde_json::from_str(error).unwrap_or_else(|_| panic!("a refusal is a report: {error}"));
    report["refusals"].as_array().unwrap().iter().map(|d| d["message"].as_str().unwrap().to_string()).collect::<Vec<_>>().join("; ")
}
/// Undoing is refused with `reason`, and the store, its log included, is left exactly as it was.
fn refused(store: &mut MemoryStore, revision: u64, profile: &str, reason: &str) {
    let before = store.clone();
    let error = undo(store, revision, profile).unwrap_err();
    assert!(refusal(&error).contains(reason), "{error}");
    assert!(*store == before, "a refused undo writes nothing");
}

#[test]
fn undoing_a_set_that_replaced_nothing_removes_the_value() {
    let mut store = loaded();
    set_width(&mut store, "mia", 1111, None);
    undo(&mut store, 1, "mia").unwrap();
    assert_eq!(held(&store, &address(Some("mia"))), None);
    assert_eq!(store.metadata.revision, 2, "the undo is a new revision");
    let undone: Value = serde_json::from_str(&store.log[&2].change_set).unwrap();
    assert_eq!(undone["reset"], json!([{"capsule":"rooms.main","setting":"layout.width","scope":"personal","person":"mia","revision":1}]));
    assert_eq!(undone["set"], json!([]));
}

#[test]
fn undoing_a_set_that_replaced_a_value_brings_it_back() {
    let mut store = loaded();
    set_width(&mut store, "mia", 1111, None);
    set_width(&mut store, "mia", 1222, Some(1));
    undo(&mut store, 2, "mia").unwrap();
    assert_eq!(held(&store, &address(Some("mia"))), Some((json!(1111), 3)), "the old value is back, as the next stored revision");
    let row = &store.settings[&address(Some("mia"))];
    let body: Value = serde_json::from_str(&row.body).unwrap();
    assert_eq!((&body["changed_ms"], &body["changed_by"]), (&json!(SAVED_MS), &json!("mia")));
}

#[test]
fn undoing_a_reset_brings_the_value_back() {
    let mut store = loaded();
    set_width(&mut store, "mia", 1111, None);
    save(&mut store, "mia", json!([]), json!([{"capsule":"rooms.main","setting":"layout.width","scope":"personal","person":"mia","revision":1}]));
    assert_eq!(held(&store, &address(Some("mia"))), None);
    undo(&mut store, 2, "mia").unwrap();
    assert_eq!(held(&store, &address(Some("mia"))), Some((json!(1111), 1)));
}

#[test]
fn a_two_value_entry_is_undone_whole_in_one_new_revision() {
    let mut store = loaded();
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1111, 1),"replaces_revision":null},
        {"value":width(None, 1000, 1),"replaces_revision":null}]), json!([]));
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1222, 2),"replaces_revision":1},
        {"value":width(None, 1300, 2),"replaces_revision":1}]), json!([]));
    // owner's own width, which neither save touched, stays as it was.
    let owner = held(&store, &address(Some("owner")));
    assert!(owner.is_some());
    undo(&mut store, 2, "mia").unwrap();
    assert_eq!(store.metadata.revision, 3, "both values come back in one revision");
    assert_eq!(held(&store, &address(Some("mia"))), Some((json!(1111), 3)));
    assert_eq!(held(&store, &address(None)), Some((json!(1000), 3)));
    assert_eq!(held(&store, &address(Some("owner"))), owner);
}

#[test]
fn the_undo_is_in_history_with_its_maker_and_intent() {
    let mut store = loaded();
    set_width(&mut store, "mia", 1111, None);
    store.clock_ms = SAVED_MS + 60_000;
    undo(&mut store, 1, "mia").unwrap();
    let entries = history(&store, 10, Some("mia")).unwrap();
    assert_eq!(entries.iter().map(|e| e.revision).collect::<Vec<_>>(), vec![2, 1], "the undo is at the top; the undone entry stays");
    assert_eq!(entries[0], HistoryEntry { revision:2, name:"undo.1".into(), made_by:Maker { kind:"person".into(), id:"mia".into() },
        saved_ms:SAVED_MS + 60_000, intent:"Undo revision 1".into(), counts:ChangeCounts { reset:1, ..ChangeCounts::default() } });
}

#[test]
fn a_value_changed_since_is_refused_with_the_revision_that_changed_it() {
    let mut store = loaded();
    set_width(&mut store, "mia", 1111, None);
    set_width(&mut store, "ann", 1500, None);
    set_width(&mut store, "mia", 1222, Some(1));
    refused(&mut store, 1, "mia", "rooms.main layout.width changed again at revision 3; undo that first");
    // Removed since counts as changed too, for a set and for a reset alike.
    save(&mut store, "mia", json!([]), json!([{"capsule":"rooms.main","setting":"layout.width","scope":"personal","person":"mia","revision":2}]));
    refused(&mut store, 3, "mia", "rooms.main layout.width changed again at revision 4; undo that first");
    set_width(&mut store, "mia", 1333, None);
    refused(&mut store, 4, "mia", "rooms.main layout.width changed again at revision 5; undo that first");
}

#[test]
fn a_value_from_before_the_log_is_refused() {
    let mut store = loaded();
    // owner's width is in the loaded world at revision 1, which no logged change set wrote.
    assert_eq!(held(&store, &address(Some("owner"))), Some((json!(900), 1)));
    set_width(&mut store, "owner", 950, Some(1));
    refused(&mut store, 1, "owner", "History doesn't reach back to the value before revision 1");
    save(&mut store, "owner", json!([]), json!([{"capsule":"rooms.main","setting":"layout.width","scope":"personal","person":"owner","revision":2}]));
    undo(&mut store, 2, "owner").unwrap();
    assert_eq!(held(&store, &address(Some("owner"))), Some((json!(950), 1)), "the value revision 1 wrote is in the log");
}

#[test]
fn another_profiles_entry_or_the_systems_is_refused() {
    let mut store = loaded();
    set_width(&mut store, "mia", 1111, None);
    refused(&mut store, 1, "ann", "Revision 1 isn't ann's own change");
    refused(&mut store, 9, "mia", "No saved change has revision 9");
    let mut agent = change(&store, "mia", json!([{"value":width(Some("mia"), 1222, 2),"replaces_revision":1}]), json!([]));
    agent["made_by"] = json!({"kind":"agent","id":"mia"});
    apply_change_set(&mut store, "agent", &agent.to_string(), &mut NoMeter).unwrap();
    refused(&mut store, 2, "mia", "Revision 2 isn't mia's own change");
}

#[test]
fn an_entry_with_puts_or_text_is_refused_naming_its_kinds() {
    let mut store = loaded();
    let mut set = change(&store, "mia", json!([{"value":width(Some("mia"), 1111, 1),"replaces_revision":null}]), json!([]));
    set["put"] = json!([{"replaces_revision":null,"capsule":{"schema":"capsuleer/capsule@1","id":"spec.undo.map",
        "type":{"id":"app_map","version":1},"revision":1,"owner":{"kind":"system","id":"capsuleer"},
        "text":{"title_key":"spec.undo.title","intent":"Show the shell as a tree.","description":"A map for the undo test."},
        "origin":{"made_by":{"kind":"agent","id":"spec"},"created_ms":SAVED_MS}}}]);
    set["text"] = json!({"en-GB":{"spec.undo.title":"Undo test"}});
    apply_change_set(&mut store, "mixed", &set.to_string(), &mut NoMeter).unwrap();
    refused(&mut store, 1, "mia", "This change can't be undone yet: it changes capsules put, text");
    // Person state alone is refused too, and a set that changes no values has nothing to undo.
    let mut fold = change(&store, "mia", json!([]), json!([]));
    fold["state"] = json!([{"capsule":"lifetimes.panel","field":"person","profile":"mia","value":true,"replaces_revision":null}]);
    apply_change_set(&mut store, "fold", &fold.to_string(), &mut NoMeter).unwrap();
    refused(&mut store, 2, "mia", "This change can't be undone yet: it changes person state");
    let nothing = change(&store, "mia", json!([]), json!([]));
    apply_change_set(&mut store, "nothing", &nothing.to_string(), &mut NoMeter).unwrap();
    let revision = store.metadata.revision;
    refused(&mut store, revision, "mia", &format!("Revision {revision} changes no values, so there is nothing to undo"));
}

#[test]
fn undoing_an_undo_puts_the_undone_state_back() {
    let mut store = loaded();
    set_width(&mut store, "mia", 1111, None);
    set_width(&mut store, "mia", 1222, Some(1));
    undo(&mut store, 2, "mia").unwrap();
    assert_eq!(held(&store, &address(Some("mia"))), Some((json!(1111), 3)));
    undo(&mut store, 3, "mia").unwrap();
    assert_eq!(held(&store, &address(Some("mia"))), Some((json!(1222), 4)), "the redo returns the undone value");
    assert_eq!(history(&store, 1, Some("mia")).unwrap()[0].intent, "Undo revision 3");
    // An undo that removed a value is undone by putting it back.
    let mut fresh = loaded();
    set_width(&mut fresh, "mia", 1111, None);
    undo(&mut fresh, 1, "mia").unwrap();
    undo(&mut fresh, 2, "mia").unwrap();
    assert_eq!(held(&fresh, &address(Some("mia"))), Some((json!(1111), 1)));
}

#[test]
fn a_failed_undo_commit_writes_nothing_and_a_restarted_store_undoes() {
    let mut store = loaded();
    set_width(&mut store, "mia", 1111, None);
    // The scheduled checkpoint, as the module persists it after a save; each copy below restarts from it.
    persist_checked_state(&mut store).unwrap();
    // A commit that fails at any write leaves the store as it was, the log included.
    let before = store.clone();
    for after in 1..64 {
        let mut failing = store.clone();
        failing.fail_after = Some(after);
        if undo(&mut failing, 1, "mia").is_ok() { break; }
        assert_eq!((&failing.settings, &failing.log), (&before.settings, &before.log), "a failed commit (write {after}) writes nothing");
    }
    // A restarted store undoes the same way.
    let mut restarted = store.clone();
    undo(&mut restarted, 1, "mia").unwrap();
    assert_eq!(held(&restarted, &address(Some("mia"))), None);
}

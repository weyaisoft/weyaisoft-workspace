// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 REQ-0046 TST-0030
//! Ticket 2782 and REQ-0004: the store undoes one logged change set of a person's or an agent's own as a new change
//! set, named undo.<revision>, that puts back the values, capsules and text it changed; it is checked and logged like
//! any other set, with the one undoing as its maker. Anything it can't undo is refused with the reason, and nothing is written.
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
    undo_change_set(store, revision, &Maker::person(profile), &mut NoMeter)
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
    // An agent undoes only its own: not a person's, even one with its id, nor another agent's.
    let before = store.clone();
    let error = undo_change_set(&mut store, 1, &Maker::agent("mia"), &mut NoMeter).unwrap_err();
    assert!(refusal(&error).contains("Revision 1 isn't mia's own change"), "{error}");
    assert!(store == before, "a refused undo writes nothing");
    let mut agent = change(&store, "mia", json!([{"value":width(Some("mia"), 1222, 2),"replaces_revision":1}]), json!([]));
    agent["made_by"] = json!({"kind":"agent","id":"builder"});
    apply_change_set(&mut store, "agent", &agent.to_string(), &mut NoMeter).unwrap();
    let before = store.clone();
    let error = undo_change_set(&mut store, 2, &Maker::agent("other"), &mut NoMeter).unwrap_err();
    assert!(refusal(&error).contains("Revision 2 isn't other's own change"), "{error}");
    assert!(store == before, "a refused undo writes nothing");
    // The system's change is no one's to undo.
    let mut system = change(&store, "mia", json!([{"value":width(Some("mia"), 1333, 3),"replaces_revision":2}]), json!([]));
    system["made_by"] = json!({"kind":"system","id":"capsuleer"});
    apply_change_set(&mut store, "system", &system.to_string(), &mut NoMeter).unwrap();
    refused(&mut store, 3, "mia", "Revision 3 isn't mia's own change");
}

/// A capsule the agent `builder` makes: an app map, titled by `spec.undo.title`, with `values` of its own.
fn map(revision: u64, values: Value) -> Value {
    json!({"schema":"capsuleer/capsule@1","id":"spec.undo.map","type":{"id":"app_map","version":1},"revision":revision,
        "owner":{"kind":"agent","id":"builder"},"values":values,
        "text":{"title_key":"spec.undo.title","intent":"Show the shell as a tree.","description":"A map for the undo test."},
        "origin":{"made_by":{"kind":"agent","id":"builder"},"created_ms":SAVED_MS}})
}
/// A change set the agent `builder` makes, with the given puts, deletes and text, at the store's current revision.
fn agent_change(store: &mut MemoryStore, put: Value, delete: Value, text: Value) {
    let set = json!({"schema":"capsuleer/change-set@1","id":"agent.change","made_by":{"kind":"agent","id":"builder"},
        "intent":"Build the map","base_world_revision":store.metadata.revision,"check_only":false,"put":put,"delete":delete,"text":text});
    apply_change_set(store, "agent", &set.to_string(), &mut NoMeter).unwrap();
}
fn agent_undo(store: &mut MemoryStore, revision: u64) -> Result<String, String> {
    undo_change_set(store, revision, &Maker::agent("builder"), &mut NoMeter)
}
fn body(store: &MemoryStore, id: &str) -> Option<Value> { store.capsules.get(id).map(|row| serde_json::from_str(&row.body).unwrap()) }
fn title(store: &MemoryStore) -> Option<String> { store.text.get(&text_id("en-GB", "spec.undo.title")).map(|row| row.value.clone()) }

#[test]
fn an_agents_capsule_and_text_changes_are_undone_and_redone_by_the_agent() {
    let mut store = loaded();
    agent_change(&mut store, json!([{"capsule":map(1, json!({})),"replaces_revision":null}]), json!([]), json!({"en-GB":{"spec.undo.title":"Map"}}));
    agent_change(&mut store, json!([{"capsule":map(2, json!({"appearance.show_title":false})),"replaces_revision":1}]), json!([]),
        json!({"en-GB":{"spec.undo.title":"Renamed"}}));
    // Another agent can't undo it (a person can: a_person_undoes_an_agents_change_and_it_shows_as_theirs).
    let before = store.clone();
    let error = undo_change_set(&mut store, 2, &Maker::agent("other"), &mut NoMeter).unwrap_err();
    assert!(refusal(&error).contains("Revision 2 isn't other's own change"), "{error}");
    assert!(store == before, "a refused undo writes nothing");
    // Revision 2 undone: the capsule's definition and its title before it, in a new revision made by the agent.
    agent_undo(&mut store, 2).unwrap();
    assert_eq!((body(&store, "spec.undo.map"), title(&store).as_deref()), (Some(map(3, json!({}))), Some("Map")));
    let undone = &history(&store, 1, None).unwrap()[0];
    assert_eq!((undone.revision, undone.name.as_str(), undone.made_by.kind.as_str(), undone.intent.as_str()), (3, "undo.2", "agent", "Undo revision 2"));
    // The undo undone (a redo) puts revision 2's definition and title back.
    agent_undo(&mut store, 3).unwrap();
    assert_eq!((body(&store, "spec.undo.map"), title(&store).as_deref()), (Some(map(4, json!({"appearance.show_title":false}))), Some("Renamed")));
    // Revision 1 is behind the later changes, so it is refused with the revision that changed it.
    let before = store.clone();
    let error = agent_undo(&mut store, 1).unwrap_err();
    assert!(refusal(&error).contains("spec.undo.map changed again at revision 4"), "{error}");
    assert!(store == before, "a refused undo writes nothing");
    // A delete is undone by putting the capsule back.
    agent_change(&mut store, json!([]), json!([{"id":"spec.undo.map","revision":4}]), json!({}));
    agent_undo(&mut store, 5).unwrap();
    assert_eq!(body(&store, "spec.undo.map"), Some(map(4, json!({"appearance.show_title":false}))));
    // Undoing the put that made a capsule removes it; the title it added stays, unused.
    let mut fresh = loaded();
    agent_change(&mut fresh, json!([{"capsule":map(1, json!({})),"replaces_revision":null}]), json!([]), json!({"en-GB":{"spec.undo.title":"Map"}}));
    agent_undo(&mut fresh, 1).unwrap();
    assert_eq!((body(&fresh, "spec.undo.map"), title(&fresh).as_deref()), (None, Some("Map")));
}

/// BRN-0147 (TST-0003 step 4): each agent change can be undone from History, so a person undoes an agent's change set
/// through the same checks as their own: what it changed goes back, in a new revision made by the person, and anything
/// changed since is refused with the revision that changed it.
#[test]
fn a_person_undoes_an_agents_change_and_it_shows_as_theirs() {
    let mut store = loaded();
    agent_change(&mut store, json!([{"capsule":map(1, json!({})),"replaces_revision":null}]), json!([]), json!({"en-GB":{"spec.undo.title":"Map"}}));
    agent_change(&mut store, json!([]), json!([]), json!({"en-GB":{"spec.undo.title":"Renamed"}}));
    // The agent's text change, undone by owner: the title before it is back, and History lists the undo as owner's.
    undo(&mut store, 2, "owner").unwrap();
    assert_eq!(title(&store).as_deref(), Some("Map"));
    let undone = &history(&store, 1, None).unwrap()[0];
    assert_eq!((undone.revision, undone.name.as_str(), undone.made_by.kind.as_str(), undone.made_by.id.as_str(), undone.intent.as_str()),
        (3, "undo.2", "person", "owner", "Undo revision 2"));
    // The undo is owner's own, so owner redoes it; the agent can't undo a person's change.
    let before = store.clone();
    let error = agent_undo(&mut store, 3).unwrap_err();
    assert!(refusal(&error).contains("Revision 3 isn't builder's own change"), "{error}");
    assert!(store == before, "a refused undo writes nothing");
    undo(&mut store, 3, "owner").unwrap();
    assert_eq!(title(&store).as_deref(), Some("Renamed"));
    // Revision 1's title changed again since, so undoing it is refused with that reason and writes nothing.
    refused(&mut store, 1, "owner", "Text spec.undo.title (en-GB) changed again since revision 1; undo that first");
    // The agent's capsule put, undone by a person, removes the capsule it made.
    let mut fresh = loaded();
    agent_change(&mut fresh, json!([{"capsule":map(1, json!({})),"replaces_revision":null}]), json!([]), json!({"en-GB":{"spec.undo.title":"Map"}}));
    undo(&mut fresh, 1, "mia").unwrap();
    assert_eq!(body(&fresh, "spec.undo.map"), None);
}

#[test]
fn what_an_undo_cant_reach_is_refused_naming_why() {
    let mut store = loaded();
    // A capsule loaded with the world, which no logged change set wrote, can't go back to before the agent's change.
    let mut main = serde_json::from_str::<Value>(&store.capsules["rooms.main"].body).unwrap();
    let held = main["revision"].as_u64().unwrap();
    main["revision"] = json!(held + 1);
    agent_change(&mut store, json!([{"capsule":main,"replaces_revision":held}]), json!([]), json!({}));
    let before = store.clone();
    let error = agent_undo(&mut store, 1).unwrap_err();
    assert!(refusal(&error).contains("rooms.main was last written before the log began"), "{error}");
    assert!(store == before, "a refused undo writes nothing");
    // A set of person state alone has nothing an undo puts back, and a set that changes nothing has nothing to undo.
    let mut fold = change(&store, "mia", json!([]), json!([]));
    fold["state"] = json!([{"capsule":"lifetimes.panel","field":"person","profile":"mia","value":true,"replaces_revision":null}]);
    apply_change_set(&mut store, "fold", &fold.to_string(), &mut NoMeter).unwrap();
    refused(&mut store, 2, "mia", "Revision 2 changes only person state, which an undo leaves as it is");
    let nothing = change(&store, "mia", json!([]), json!([]));
    apply_change_set(&mut store, "nothing", &nothing.to_string(), &mut NoMeter).unwrap();
    let revision = store.metadata.revision;
    refused(&mut store, revision, "mia", &format!("Revision {revision} changes nothing, so there is nothing to undo"));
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

/// BRN-0135: a command saves the person's suggestion uses (person state) in its own change set; its undo puts back the
/// values it set and leaves that state as it is, so each command stays undoable however many came after it.
#[test]
fn an_undo_puts_back_the_values_and_leaves_person_state_as_it_is() {
    let mut store = loaded();
    let mut command = change(&store, "mia", json!([{"value":width(Some("mia"), 1111, 1),"replaces_revision":null}]), json!([]));
    command["state"] = json!([{"capsule":"lifetimes.panel","field":"person","profile":"mia","value":true,"replaces_revision":null}]);
    apply_change_set(&mut store, "command", &command.to_string(), &mut NoMeter).unwrap();
    let state = store.states.clone();
    undo(&mut store, 1, "mia").unwrap();
    assert_eq!(held(&store, &address(Some("mia"))), None, "the value is gone again");
    assert!(store.states == state && !state.is_empty(), "the person state stays as it was");
}

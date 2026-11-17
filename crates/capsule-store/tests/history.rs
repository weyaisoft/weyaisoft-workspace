// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 TST-0030
//! Ticket 2759: the store keeps every accepted change set and every core adoption in its change set log, whole, with
//! its maker, at the world revision it made and the time it was saved, in the same transaction as its rows; and the
//! history read path summarises the log newest first without ever returning a change set's text (REQ-0022).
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
/// One person's own layout width on rooms.main, at a value no other row holds. The baseline stores owner's, so these
/// tests save mia's and ann's.
fn width(person: &str, value: u64) -> Value {
    json!({"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width","scope":"personal",
        "person":person,"value":value,"revision":1,"changed_ms":SAVED_MS,"changed_by":person})
}
/// A personal set by `person`, with one put capsule and one text key when `extra`.
fn change(store: &MemoryStore, person: &str, value: u64, extra: bool) -> Value {
    let mut change = json!({"schema":"capsuleer/change-set@1","id":format!("settings.{person}"),"made_by":{"kind":"person","id":person},
        "intent":format!("Save {person}'s width"),"base_world_revision":store.metadata.revision,"check_only":false,
        "put":[],"delete":[],"text":{},"state":[],"set":[{"value":width(person, value),"replaces_revision":null}]});
    if extra {
        change["put"] = json!([{"replaces_revision":null,"capsule":{"schema":"capsuleer/capsule@1","id":"spec.history.map",
            "type":{"id":"app_map","version":1},"revision":1,"owner":{"kind":"system","id":"capsuleer"},
            "text":{"title_key":"spec.history.title","intent":"Show the shell as a tree.","description":"A map for the history test."},
            "origin":{"made_by":{"kind":"agent","id":"spec"},"created_ms":SAVED_MS}}}]);
        change["text"] = json!({"en-GB":{"spec.history.title":"History test"}});
    }
    change
}
fn apply(store: &mut MemoryStore, name: &str, change: &Value) -> Result<String, String> {
    apply_change_set(store, name, &change.to_string(), &mut NoMeter)
}
fn save(store: &mut MemoryStore, name: &str, person: &str, value: u64, extra: bool) -> Result<String, String> {
    let set = change(store, person, value, extra);
    apply(store, name, &set)
}

#[test]
fn a_saved_set_is_logged_whole_with_its_revision_maker_and_time() {
    let mut store = loaded();
    assert!(store.log.is_empty(), "loading the world logs nothing: a load isn't a saved change set");
    let set = change(&store, "mia", 1111, true);
    apply(&mut store, "settings.mia", &set).unwrap();
    let revision = store.metadata.revision;
    assert_eq!(store.log.values().cloned().collect::<Vec<_>>(), vec![ChangeSetLog { revision, name:"settings.mia".into(),
        made_by:json!({"kind":"person","id":"mia"}).to_string(), saved_ms:SAVED_MS, change_set:set.to_string() }]);
    assert_eq!(store.notification.as_ref().unwrap().world_revision, revision, "the entry is at the revision the save made");
}

#[test]
fn a_refused_dry_run_or_failed_set_leaves_the_log_unchanged() {
    let mut store = loaded();
    save(&mut store, "first", "mia", 1111, false).unwrap();
    let before = store.clone();
    // Stale: the same address again with no replaced revision, at an old base.
    let mut stale = change(&store, "mia", 1222, false);
    stale["base_world_revision"] = json!(0);
    assert!(apply(&mut store, "stale", &stale).is_err());
    assert!(store == before, "a refused set writes nothing, the log included");
    let mut dry = change(&store, "ann", 1333, false);
    dry["check_only"] = json!(true);
    apply(&mut store, "dry", &dry).unwrap();
    assert!(store == before, "a dry run writes nothing, the log included");
    // A commit that fails at any write leaves the log as it was.
    let set = change(&store, "ann", 1333, false);
    for after in 1..64 {
        let mut failing = store.clone();
        failing.fail_after = Some(after);
        if apply(&mut failing, "failing", &set).is_ok() { break; }
        assert_eq!(failing.log, before.log, "a failed commit (write {after}) keeps no entry");
    }
}

#[test]
fn a_log_entry_is_never_rewritten() {
    let mut store = loaded();
    save(&mut store, "first", "mia", 1111, false).unwrap();
    let before = store.clone();
    let mut world = store.metadata.clone();
    world.revision -= 1;
    let row = ChangeSetLog { revision:store.metadata.revision, name:"again".into(), made_by:"{}".into(), saved_ms:0, change_set:"{}".into() };
    let error = store.commit(Patch { world, log:Some(row), ..Patch::default() }).unwrap_err();
    assert!(error.contains("never rewritten"), "{error}");
    assert!(store == before);
}

#[test]
fn an_adoption_is_logged_as_the_systems() {
    let shipped = embedded::WITH_EXAMPLES.iter().find(|(n, _)| n.replace('\\', "/").ends_with("catalogue/core.json")).unwrap().1;
    let version = serde_json::from_str::<Value>(shipped).unwrap()["version"].as_u64().unwrap();
    let old: Vec<(String, String)> = sources().into_iter().map(|(name, text)| {
        if !name.replace('\\', "/").ends_with("catalogue/core.json") { return (name, text); }
        let mut core: Value = serde_json::from_str(&text).unwrap();
        core["version"] = json!(version - 1);
        (name, core.to_string())
    }).collect();
    let mut store = MemoryStore { clock_ms: SAVED_MS, ..MemoryStore::default() };
    load_world_batch(&mut store, &json!(old).to_string(), true).unwrap();
    adopt_shipped_core(&mut store).unwrap();
    let revision = store.metadata.revision;
    let (_, row) = store.log.iter().next().unwrap();
    assert_eq!((row.revision, row.name.as_str(), row.saved_ms), (revision, "core adoption", SAVED_MS));
    assert_eq!(serde_json::from_str::<Value>(&row.made_by).unwrap(), json!({"kind":"system","id":"capsuleer"}));
    let body: Value = serde_json::from_str(&row.change_set).unwrap();
    assert_eq!((&body["core"], &body["replaced"]), (&json!(version), &json!(version - 1)));
    let entries = history(&store, 10, None).unwrap();
    assert_eq!(entries.len(), 1, "the system's adoption is everyone's to see");
    let entry = &entries[0];
    assert_eq!((&entry.made_by, &entry.counts), (&Maker { kind:"system".into(), id:"capsuleer".into() }, &ChangeCounts::default()));
    assert!(entry.intent.contains(&format!("version {version}")), "{}", entry.intent);
    // A second call adopts nothing, so it logs nothing.
    adopt_shipped_core(&mut store).unwrap();
    assert_eq!(store.log.len(), 1);
}

#[test]
fn a_restart_keeps_the_log_and_logs_on() {
    let mut store = loaded();
    save(&mut store, "first", "mia", 1111, false).unwrap();
    persist_checked_state(&mut store).unwrap();
    for (how, mut restarted) in [("checkpoint", store.clone()), ("rows", MemoryStore { checked: None, ..store.clone() })] {
        restarted.cache = Default::default();
        save(&mut restarted, "second", "ann", 1333, false).unwrap();
        let names = |person| history(&restarted, 10, Some(person)).unwrap().into_iter().map(|e| (e.revision, e.name)).collect::<Vec<_>>();
        assert_eq!((names("mia"), names("ann")), (vec![(1, "first".to_string())], vec![(2, "second".to_string())]), "{how}");
        assert_eq!(restarted.log.len(), 2, "{how}");
    }
}

#[test]
fn history_is_newest_first_with_a_limit_and_counts() {
    let mut store = loaded();
    save(&mut store, "first", "mia", 1111, true).unwrap();
    store.clock_ms = SAVED_MS + 60_000;
    save(&mut store, "second", "ann", 1333, false).unwrap();
    let entries = history(&store, 10, Some("ann")).unwrap();
    assert_eq!(entries.iter().map(|e| e.revision).collect::<Vec<_>>(), vec![2, 1]);
    assert_eq!(entries[1], HistoryEntry { revision:1, name:"first".into(), made_by:Maker { kind:"person".into(), id:"mia".into() },
        saved_ms:SAVED_MS, intent:"Save mia's width".into(),
        counts:ChangeCounts { put:1, text:1, ..ChangeCounts::default() } }, "ann sees mia's shared capsule and text, not her width");
    assert_eq!(history(&store, 10, Some("mia")).unwrap()[0].counts, ChangeCounts { put:1, set:1, text:1, ..ChangeCounts::default() });
    assert_eq!(entries[0].saved_ms, SAVED_MS + 60_000);
    assert_eq!(history(&store, 1, Some("ann")).unwrap().iter().map(|e| e.revision).collect::<Vec<_>>(), vec![2]);
    assert_eq!(history(&store, 1, Some("mia")).unwrap().iter().map(|e| e.revision).collect::<Vec<_>>(), vec![1],
        "the limit counts only the change sets the reader may see");
    assert!(history(&store, 0, Some("ann")).unwrap().is_empty());
}

#[test]
fn another_profiles_personal_set_is_left_out_and_its_own_is_summarised_without_its_values() {
    let mut store = loaded();
    save(&mut store, "settings.ann", "ann", 1987, false).unwrap();
    assert!(store.log[&1].change_set.contains("1987"), "the store keeps the whole set for rollback");
    assert!(history(&store, 10, Some("mia")).unwrap().is_empty(), "mia can't read ann's history");
    assert!(history(&store, 10, None).unwrap().is_empty(), "nor can a reader with no profile");
    let entries = history(&store, 10, Some("ann")).unwrap();
    assert_eq!(entries.len(), 1);
    let shown = format!("{entries:?}");
    for private in ["1987", "layout.width", "rooms.main", "setting-value"] {
        assert!(!shown.contains(private), "history must not return {private}: {shown}");
    }
    assert_eq!(entries[0].counts, ChangeCounts { set:1, ..ChangeCounts::default() });
}

#[test]
fn person_state_and_lasting_values_count_only_for_their_own_profile() {
    let mut store = loaded();
    let state = |profile: &str| json!({"capsule":"rooms.main","field":"open","profile":profile,"value":true});
    let lasting = |profile: &str| json!({"variable":"seen","instance":"","profile":profile,"value":1});
    store.log.insert(1, ChangeSetLog { revision:1, name:"state".into(), made_by:json!({"kind":"person","id":"ann"}).to_string(), saved_ms:SAVED_MS,
        change_set:json!({"intent":"Open the room","state":[state("ann")],"state_reset":[state("mia")],
            "lasting":[lasting("ann"), lasting("")],"lasting_reset":[lasting("mia")]}).to_string() });
    let counts = |store: &MemoryStore, person| history(store, 10, person).unwrap().into_iter().map(|e| e.counts.state).collect::<Vec<_>>();
    assert_eq!(counts(&store, Some("ann")), vec![3], "ann's state, ann's lasting value and the world's");
    assert_eq!(counts(&store, Some("mia")), vec![3], "mia's state reset and lasting reset, and the world's lasting value");
    assert_eq!(counts(&store, Some("bo")), vec![1], "only the world's lasting value");
    assert_eq!(counts(&store, None), vec![1]);
    store.log.get_mut(&1).unwrap().change_set = json!({"intent":"Open the room","state":[state("ann")]}).to_string();
    assert_eq!((counts(&store, Some("ann")), counts(&store, Some("bo"))), (vec![1], vec![]), "a set with only ann's state is hers alone");
}

#[test]
fn another_profiles_personal_reset_is_left_out_and_a_shared_one_counts_for_everyone() {
    let mut store = loaded();
    let reset = |scope: &str, person: Option<&str>| {
        let mut entry = json!({"capsule":"rooms.main","setting":"layout.width","scope":scope,"revision":1});
        if let Some(person) = person { entry["person"] = json!(person); }
        entry
    };
    store.log.insert(1, ChangeSetLog { revision:1, name:"undo".into(), made_by:json!({"kind":"person","id":"ann"}).to_string(), saved_ms:SAVED_MS,
        change_set:json!({"intent":"Undo ann's width","reset":[reset("personal", Some("ann"))]}).to_string() });
    let resets = |store: &MemoryStore, person| history(store, 10, person).unwrap().into_iter().map(|e| e.counts.reset).collect::<Vec<_>>();
    assert_eq!(resets(&store, Some("ann")), vec![1], "ann's own undo is hers");
    assert_eq!(resets(&store, Some("mia")), Vec::<u64>::new(), "mia can't read ann's undo");
    assert_eq!(resets(&store, None), Vec::<u64>::new(), "nor can a reader with no profile");
    store.log.get_mut(&1).unwrap().change_set = json!({"intent":"Undo widths",
        "reset":[reset("personal", Some("ann")), reset("shared", None)]}).to_string();
    assert_eq!((resets(&store, Some("ann")), resets(&store, Some("mia")), resets(&store, None)), (vec![2], vec![1], vec![1]),
        "a shared reset counts for everyone, ann's personal one only for her");
}

#[test]
fn an_empty_change_set_is_everyones() {
    let mut store = loaded();
    store.log.insert(1, ChangeSetLog { revision:1, name:"empty".into(), made_by:json!({"kind":"person","id":"ann"}).to_string(), saved_ms:SAVED_MS,
        change_set:json!({"intent":"Nothing"}).to_string() });
    assert_eq!(history(&store, 10, Some("mia")).unwrap().len(), 1);
}

#[test]
fn a_malformed_log_entry_is_refused_not_guessed() {
    let mut store = loaded();
    save(&mut store, "first", "mia", 1111, false).unwrap();
    for (made_by, change_set) in [("{}", "{}"), ("not json", "{}"), (r#"{"kind":"person","id":"x"}"#, "[]")] {
        let mut broken = store.clone();
        let row = broken.log.get_mut(&1).unwrap();
        (row.made_by, row.change_set) = (made_by.into(), change_set.into());
        assert!(history(&broken, 10, Some("ann")).is_err(), "refused even for a reader the entry may not belong to: {made_by} {change_set}");
    }
}

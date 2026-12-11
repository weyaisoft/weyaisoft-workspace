// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0022 REQ-0045 REQ-0046 TST-0030
// trace: TST-0031
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0035 BRN-0036
//! Goal 7's as-of read: the store answers "as of revision N" with the setting values that held right after N was saved,
//! worked out from the current values by walking the change set log back from now, undoing each later set and reset
//! as undo does, and each later catalogue step's migration. What the log can't say is named, never guessed; a revision
//! outside the log is refused with the range it covers; and it shows only what setting_values would show (REQ-0022).
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

const SAVED_MS: u64 = 1793950000000;

fn sources(without: &[&str]) -> Vec<(String, String)> {
    embedded::WITH_EXAMPLES.iter().filter(|(name, _)| !without.iter().any(|w| name.replace('\\', "/").ends_with(w)))
        .map(|(name, text)| (name.to_string(), text.to_string())).collect()
}
fn load(without: &[&str], ships: Option<u64>) -> MemoryStore {
    let mut store = MemoryStore { ships_catalogue: ships, ..MemoryStore::default() };
    load_world_batch(&mut store, &json!(sources(without)).to_string(), true).unwrap();
    store.clock_ms = SAVED_MS;
    store
}
fn loaded() -> MemoryStore { load(&[], None) }
/// A layout width on rooms.main: `person`'s own, or the shared one with no person. The baseline stores owner's own
/// (stored revision 1, from before the log), so most tests save mia's.
fn width(person: Option<&str>, value: u64, revision: u64) -> Value {
    let mut doc = json!({"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width","scope":"shared",
        "value":value,"revision":revision,"changed_ms":SAVED_MS,"changed_by":person.unwrap_or("mia")});
    if let Some(person) = person { doc["scope"] = json!("personal"); doc["person"] = json!(person); }
    doc
}
fn address(person: Option<&str>) -> String { setting_id(&width(person, 0, 1)) }
fn save(store: &mut MemoryStore, person: &str, set: Value, reset: Value) {
    let change = json!({"schema":"capsuleer/change-set@1","id":format!("settings.{person}"),"made_by":{"kind":"person","id":person},
        "intent":format!("Save {person}'s width"),"base_world_revision":store.metadata.revision,"check_only":false,
        "put":[],"delete":[],"text":{},"state":[],"set":set,"reset":reset});
    apply_change_set(store, "settings", &change.to_string(), &mut NoMeter).unwrap();
}
/// The answer when no catalogue step came after `revision`: each value's current form is the value itself.
fn whole(revision: u64, values: Vec<SettingValue>) -> SettingValuesAsOf {
    let forward = values.iter().map(|v| ForwardValue { id:v.id.clone(), body:Some(v.body.clone()), reason:None }).collect();
    SettingValuesAsOf { revision, values, unknown:vec![], forward }
}
fn as_of(store: &MemoryStore, revision: u64, person: Option<&str>) -> SettingValuesAsOf {
    setting_values_as_of(store, revision, None, person).unwrap_or_else(|e| panic!("as of {revision}: {e}"))
}
/// Each value's address and whole document: the state, without the source document a removed value no longer has.
fn state(values: &[SettingValue]) -> Vec<(String, Value)> {
    values.iter().map(|v| (v.id.clone(), serde_json::from_str(&v.body).unwrap())).collect()
}
/// The readers whose views are compared: mia, ann, nobody, and mia narrowed to rooms.main.
const VIEWS: [(Option<&str>, Option<&str>); 4] = [(None, Some("mia")), (None, Some("ann")), (None, None), (Some("rooms.main"), Some("mia"))];
fn views(store: &MemoryStore) -> Vec<Vec<SettingValue>> {
    VIEWS.iter().map(|(capsule, person)| setting_values(store, *capsule, *person)).collect()
}

#[test]
fn as_of_each_earlier_revision_after_three_saves_is_exactly_the_state_then() {
    let mut store = loaded();
    let mut then = vec![];
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1111, 1),"replaces_revision":null}]), json!([]));
    then.push(views(&store));
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1222, 2),"replaces_revision":1},
        {"value":width(None, 1000, 1),"replaces_revision":null}]), json!([]));
    then.push(views(&store));
    save(&mut store, "ann", json!([{"value":width(Some("ann"), 1500, 1),"replaces_revision":null},
        {"value":width(None, 1300, 2),"replaces_revision":1}]), json!([]));
    then.push(views(&store));
    let before = store.clone();
    for (revision, views) in (1..=3).zip(&then) {
        for ((capsule, person), held) in VIEWS.iter().zip(views) {
            let read = setting_values_as_of(&store, revision, *capsule, *person).unwrap();
            assert_eq!(read, whole(revision, held.clone()), "as of {revision} for {capsule:?} {person:?}");
        }
    }
    assert!(store == before, "an as-of read writes nothing");
    // mia's width then is hidden from ann and from a reader with no person, as setting_values hides it.
    assert!(!as_of(&store, 1, Some("ann")).values.iter().any(|v| v.id == address(Some("mia"))));
}

#[test]
fn a_reset_in_between_is_undone() {
    let mut store = loaded();
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1111, 1),"replaces_revision":null}]), json!([]));
    let first = setting_values(&store, None, Some("mia"));
    save(&mut store, "mia", json!([]), json!([{"capsule":"rooms.main","setting":"layout.width","scope":"personal","person":"mia","revision":1}]));
    let second = setting_values(&store, None, Some("mia"));
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1222, 1),"replaces_revision":null}]), json!([]));
    assert_eq!(state(&as_of(&store, 1, Some("mia")).values), state(&first), "the reset value is back as revision 1 saved it");
    assert_eq!(as_of(&store, 2, Some("mia")).values, second, "after the reset there is no width of mia's");
    assert_eq!(as_of(&store, 3, Some("mia")).values, setting_values(&store, None, Some("mia")), "as of now is now");
    // Its source document was removed with the reset; the value saved since has a new one, so the read names none.
    let back = as_of(&store, 1, Some("mia")).values.into_iter().find(|v| v.id == address(Some("mia"))).unwrap();
    assert_eq!((back.document, back.revision), (0, 1));
}

#[test]
fn a_value_from_before_the_log_is_kept_or_named_as_unknown() {
    let mut store = loaded();
    let owner = store.settings[&address(Some("owner"))].clone();
    assert_eq!(serde_json::from_str::<Value>(&owner.body).unwrap()["value"], 900, "the baseline's own width, from before the log");
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1111, 1),"replaces_revision":null}]), json!([]));
    let (first, mia_then) = (setting_values(&store, None, Some("owner")), setting_values(&store, None, Some("mia")));
    // Untouched since, it is returned as it is.
    assert_eq!(as_of(&store, 1, Some("owner")).values, first);
    save(&mut store, "owner", json!([{"value":width(Some("owner"), 950, 2),"replaces_revision":1}]), json!([]));
    // Replaced since, its value then is from before the log: named, not guessed, and left out of the values.
    let read = as_of(&store, 1, Some("owner"));
    assert_eq!(read.unknown, vec![UnknownValue { id:owner.id.clone(), capsule:"rooms.main".into(), setting:"layout.width".into(),
        scope:"personal".into(), person:Some("owner".into()), locale:None,
        reason:"It was written before the log began; revision 2 replaced it".into() }]);
    assert_eq!(state(&read.values), state(&first).into_iter().filter(|(id, _)| *id != owner.id).collect::<Vec<_>>());
    // owner's own value is his: another reader sees neither it nor that it is unknown.
    assert_eq!(as_of(&store, 1, Some("mia")), whole(1, mia_then));
    // A reset of a value from before the log is named the same way.
    save(&mut store, "owner", json!([]), json!([{"capsule":"rooms.main","setting":"layout.width","scope":"personal","person":"owner","revision":2}]));
    assert_eq!(as_of(&store, 2, Some("owner")).values.iter().find(|v| v.id == owner.id).map(|v| v.revision), Some(2), "revision 2's value is in the log");
    assert_eq!(as_of(&store, 1, Some("owner")).unknown[0].reason, "It was written before the log began; revision 2 replaced it");
}

#[test]
fn a_revision_outside_the_log_is_refused_with_the_range_it_covers() {
    let mut store = loaded();
    assert_eq!(setting_values_as_of(&store, 0, None, None).unwrap_err(), "History holds no saved changes yet, so it can't look back to revision 0");
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1111, 1),"replaces_revision":null}]), json!([]));
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1222, 2),"replaces_revision":1}]), json!([]));
    assert_eq!(setting_values_as_of(&store, 3, None, None).unwrap_err(), "Revision 3 is after now; the log covers revisions 1 to 2");
    // A store whose log began after its first revision covers only what the log holds, and the state just before it.
    let mut later = store.clone();
    later.log.remove(&1);
    assert_eq!(setting_values_as_of(&later, 0, None, None).unwrap_err(), "Revision 0 is before the log began; the log covers revisions 2 to 2");
    // As of 1 is the state before 2: mia's width then was written before the log began, so it is named, not given.
    let before = as_of(&later, 1, Some("mia"));
    assert_eq!(state(&before.values), state(&as_of(&store, 1, Some("mia")).values).into_iter().filter(|(id, _)| *id != address(Some("mia"))).collect::<Vec<_>>());
    assert_eq!(before.unknown.iter().map(|u| (u.id.as_str(), u.reason.as_str())).collect::<Vec<_>>(),
        vec![(address(Some("mia")).as_str(), "It was written before the log began; revision 2 replaced it")]);
    // A revision the walk back must undo but the log lacks is refused, not skipped.
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1333, 3),"replaces_revision":2}]), json!([]));
    let mut gap = store.clone();
    gap.log.remove(&2);
    assert_eq!(setting_values_as_of(&gap, 1, None, None).unwrap_err(), "The log has no entry for revision 2, so it can't look back past it");
}

#[test]
fn as_of_a_time_is_the_state_at_the_last_revision_saved_by_then_and_a_time_outside_the_log_is_refused_with_its_range() {
    let mut store = loaded();
    assert_eq!(revision_at(&store, SAVED_MS, Some("mia")).unwrap_err(), format!("History holds no saved changes you can see yet, so it can't look back to time {SAVED_MS}"));
    for (n, value) in [1111, 1222, 1333].into_iter().enumerate() {
        store.clock_ms = SAVED_MS + 1000 * n as u64;
        let replaces = if n == 0 { Value::Null } else { json!(n) };
        save(&mut store, "mia", json!([{"value":width(Some("mia"), value, n as u64 + 1),"replaces_revision":replaces}]), json!([]));
    }
    store.clock_ms = SAVED_MS + 5000;
    for (offset, revision) in [(0, 1), (999, 1), (1000, 2), (1999, 2), (2000, 3), (4000, 3), (5000, 3)] {
        assert_eq!(revision_at(&store, SAVED_MS + offset, Some("mia")).unwrap(), revision, "at +{offset} ms");
        assert_eq!(setting_values_as_of_time(&store, SAVED_MS + offset, None, Some("mia")).unwrap(), as_of(&store, revision, Some("mia")));
        // Every save is mia's own, so history shows ann and a reader with no profile none of them: no time is covered, and
        // no save time is named.
        for person in [Some("ann"), None] {
            assert_eq!(setting_values_as_of_time(&store, SAVED_MS + offset, None, person).unwrap_err(),
                format!("History holds no saved changes you can see yet, so it can't look back to time {}", SAVED_MS + offset));
        }
    }
    let held = |offset: u64| setting_values_as_of_time(&store, SAVED_MS + offset, Some("rooms.main"), Some("mia")).unwrap().values.into_iter()
        .find(|v| v.id == address(Some("mia"))).map(|v| serde_json::from_str::<Value>(&v.body).unwrap()["value"].clone());
    assert_eq!((held(500), held(1500), held(4500)), (Some(json!(1111)), Some(json!(1222)), Some(json!(1333))));
    let range = format!("your history covers saved times {SAVED_MS} to {} (milliseconds since 1970)", SAVED_MS + 5000);
    assert_eq!(setting_values_as_of_time(&store, SAVED_MS - 1, None, Some("mia")).unwrap_err(),
        format!("Time {} is before your history began; {range}", SAVED_MS - 1), "never the current or a guessed state");
    assert_eq!(revision_at(&store, SAVED_MS + 5001, Some("mia")).unwrap_err(), format!("Time {} is after now; {range}", SAVED_MS + 5001));
    // A clock that went back between saves: the revision is the last one saved before the first save after the time.
    store.log.get_mut(&3).unwrap().saved_ms = SAVED_MS + 500;
    assert_eq!(revision_at(&store, SAVED_MS + 700, Some("mia")).unwrap(), 1, "revision 2, saved later, comes before 3 in the log");
}

#[test]
fn as_of_a_time_never_moves_at_the_save_time_of_a_change_set_history_hides_from_the_reader() {
    let mut store = loaded();
    for (n, person) in ["mia", "ann", "mia"].into_iter().enumerate() {
        store.clock_ms = SAVED_MS + 1000 * n as u64;
        let stored = if n == 2 { 2 } else { 1 };
        let replaces = if n == 2 { json!(1) } else { Value::Null };
        save(&mut store, person, json!([{"value":width(Some(person), 1000 + n as u64, stored),"replaces_revision":replaces}]), json!([]));
    }
    store.clock_ms = SAVED_MS + 5000;
    let at = |offset: u64, person| revision_at(&store, SAVED_MS + offset, person).unwrap();
    // Ann's save at +1000 ms is hers alone: mia's revision stays 1 until her own next save, and ann's history starts at it.
    assert_eq!([at(0, Some("mia")), at(999, Some("mia")), at(1000, Some("mia")), at(1999, Some("mia")), at(2000, Some("mia"))], [1, 1, 1, 1, 3]);
    assert_eq!([at(1000, Some("ann")), at(2000, Some("ann"))], [2, 2]);
    assert_eq!(revision_at(&store, SAVED_MS + 999, Some("ann")).unwrap_err(), format!("Time {} is before your history began; your history \
        covers saved times {} to {} (milliseconds since 1970)", SAVED_MS + 999, SAVED_MS + 1000, SAVED_MS + 5000), "never mia's save times");
    assert_eq!(revision_at(&store, SAVED_MS + 5000, None).unwrap_err(),
        format!("History holds no saved changes you can see yet, so it can't look back to time {}", SAVED_MS + 5000), "no save time named");
    // What mia reads at +1500 ms is what held then: ann's save changed nothing she may read.
    assert_eq!(setting_values_as_of_time(&store, SAVED_MS + 1500, None, Some("mia")).unwrap().values, as_of(&store, 2, Some("mia")).values);
    // Mia's history starts at her own first save, even when someone else saved first.
    let mut later = loaded();
    for (n, person) in ["ann", "mia"].into_iter().enumerate() {
        later.clock_ms = SAVED_MS + 1000 * n as u64;
        save(&mut later, person, json!([{"value":width(Some(person), 2000 + n as u64, 1),"replaces_revision":null}]), json!([]));
    }
    assert_eq!(revision_at(&later, SAVED_MS, Some("mia")).unwrap_err(), format!("Time {SAVED_MS} is before your history began; your history \
        covers saved times {} to {} (milliseconds since 1970)", SAVED_MS + 1000, SAVED_MS + 1000), "never ann's save time");
    assert_eq!(revision_at(&later, SAVED_MS + 1000, Some("mia")).unwrap(), 2);
    // A clock that went back past someone else's save: mia's answer moves only at her own saves.
    store.log.get_mut(&3).unwrap().saved_ms = SAVED_MS + 500;
    let at = |offset: u64, person| revision_at(&store, SAVED_MS + offset, person).unwrap();
    assert_eq!([at(499, Some("mia")), at(500, Some("mia")), at(999, Some("mia"))], [1, 3, 3]);
    // A malformed change set by then is refused, as history refuses it, never skipped.
    store.log.get_mut(&2).unwrap().change_set = "[]".into();
    assert_eq!(revision_at(&store, SAVED_MS + 1500, Some("mia")).unwrap_err(), "logged change set 2 is not a JSON object");
}

#[test]
fn as_of_just_before_the_oldest_entry_undoes_every_entry() {
    let mut store = loaded();
    let (start, owner) = (views(&store), store.settings[&address(Some("owner"))].clone());
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1111, 1),"replaces_revision":null},
        {"value":width(None, 1000, 1),"replaces_revision":null}]), json!([]));
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1222, 2),"replaces_revision":1}]), json!([]));
    let before = store.clone();
    // The state before revision 1, the log's oldest entry: both saves undone, for every reader.
    for ((capsule, person), held) in VIEWS.iter().zip(&start) {
        let read = setting_values_as_of(&store, 0, *capsule, *person).unwrap();
        assert_eq!(read, whole(0, held.clone()), "as of 0 for {capsule:?} {person:?}");
    }
    assert!(store == before, "an as-of read writes nothing");
    // A value from before the log that a logged change replaced is named, not guessed, as at any other revision.
    save(&mut store, "owner", json!([{"value":width(Some("owner"), 950, 2),"replaces_revision":1}]), json!([]));
    let read = as_of(&store, 0, Some("owner"));
    assert_eq!(read.unknown, vec![UnknownValue { id:owner.id.clone(), capsule:"rooms.main".into(), setting:"layout.width".into(),
        scope:"personal".into(), person:Some("owner".into()), locale:None,
        reason:"It was written before the log began; revision 3 replaced it".into() }]);
    assert!(!read.values.iter().any(|v| v.id == owner.id));
    // One further back is before the log began.
    let mut later = store.clone();
    later.log.remove(&1);
    assert!(setting_values_as_of(&later, 1, None, Some("mia")).is_ok());
    assert_eq!(setting_values_as_of(&later, 0, None, None).unwrap_err(), "Revision 0 is before the log began; the log covers revisions 2 to 3");
}

/// The shipped world at setting catalogue version 16 without the corpus change set that steps from it, on a build that
/// ships 17, as catalogue_revisions.rs plays a carried migration.
fn catalogue_store() -> MemoryStore { load(&["examples/valid/change-set-catalogue-revision.json"], Some(17)) }
fn example(file: &str) -> Value {
    let (_, text) = embedded::WITH_EXAMPLES.iter().find(|(name, _)| name.replace('\\', "/").ends_with(&format!("examples/valid/{file}"))).unwrap();
    let mut change: Value = serde_json::from_str(text).unwrap();
    change["check_only"] = json!(false);
    change
}
/// The valid example's step from 16 to 17 at `base`, carrying a migration that maps the stored opacity override of 90 to
/// 50 and retires every layout.width value.
fn migrating(base: u64) -> Value {
    let mut change = example("change-set-catalogue-revision.json");
    change["base_world_revision"] = json!(base);
    change["catalogues"][0]["revise"] = json!([{"id":"appearance.opacity","group":"appearance",
        "value_type":{"kind":"int","min":0,"max":50,"unit":"percent"},"default":50,"scopes":["shared","personal"],
        "label_key":"setting.appearance.opacity.label","since":1,"help_key":"setting.appearance.opacity.help"}]);
    change["catalogues"][0]["migration"] = json!({"schema":"capsuleer/migration@1","layer":"setting-catalogue","from_version":16,"to_version":17,"steps":[
        {"op":"map_value","setting":"appearance.opacity","map":[{"from":90,"to":50}]},
        {"op":"retire_values","setting":"layout.width","reason":"Widths are set by the layout now."}]});
    change
}
fn apply(store: &mut MemoryStore, change: &Value) { apply_change_set(store, "spec", &change.to_string(), &mut NoMeter).unwrap(); }
fn opacity(store: &MemoryStore) -> SettingValue { store.settings.values().find(|v| v.capsule == "header" && v.setting == "appearance.opacity").unwrap().clone() }
fn retired_widths(revision: u64) -> UnknownValue {
    UnknownValue { id:String::new(), capsule:String::new(), setting:"layout.width".into(), scope:String::new(), person:None, locale:None,
        reason:format!("The setting catalogue step at revision {revision} retired every layout.width value; any held from before the log began can't be listed") }
}

#[test]
fn as_of_across_a_catalogue_step_gives_each_value_in_its_form_then() {
    let mut store = catalogue_store();
    // Revision 1 saves an opacity override of 90, a shared and ann's width, and resets owner's width.
    let mut scopes = example("change-set-setting-scopes.json");
    scopes["state"] = json!([]); scopes["state_reset"] = json!([]);
    apply(&mut store, &scopes);
    let first = setting_values(&store, None, Some("ann"));
    let override_then = opacity(&store);
    assert_eq!(serde_json::from_str::<Value>(&override_then.body).unwrap()["value"], 90);
    // Revision 2's step maps the override to 50 in place and retires both widths.
    store.plays_release(&migrating(1));
    apply(&mut store, &migrating(1));
    assert_eq!(serde_json::from_str::<Value>(&opacity(&store).body).unwrap()["value"], 50);
    assert!(!store.settings.values().any(|v| v.setting == "layout.width"));
    let read = as_of(&store, 1, Some("ann"));
    assert_eq!(state(&read.values), state(&first), "the override is 90 again and both widths are back, as revision 1 saved them");
    assert_eq!(read.values.iter().find(|v| v.id == override_then.id), Some(&override_then), "the override kept its source document");
    assert_eq!(read.unknown, vec![retired_widths(2)], "widths from before the log that the step retired can't be listed");
    assert_eq!(as_of(&store, 2, Some("ann")).values, setting_values(&store, None, Some("ann")));
    // In the current catalogue's form (REQ-0046), carried through the step: the override is 50, as the store holds it
    // now; both widths were retired, so they have no current form; the rest are as they were.
    assert_eq!(read.forward.len(), read.values.len());
    for (value, now) in read.values.iter().zip(&read.forward) {
        assert_eq!((now.id.as_str(), &now.reason), (value.id.as_str(), &None));
        let then: Value = serde_json::from_str(&value.body).unwrap();
        match value.setting.as_str() {
            "layout.width" => assert_eq!(now.body, None, "{} was retired", value.id),
            "appearance.opacity" => {
                let carried: Value = serde_json::from_str(now.body.as_ref().unwrap()).unwrap();
                let mut expected = then.clone(); expected["value"] = json!(50);
                assert_eq!(carried, expected);
                assert_eq!(carried, serde_json::from_str::<Value>(&opacity(&store).body).unwrap(), "the form the store holds now");
            }
            _ => assert_eq!(serde_json::from_str::<Value>(now.body.as_ref().unwrap()).unwrap(), then, "{} untouched by the step", value.id),
        }
    }
    // As of the step itself nothing comes after it: every value is in its current form already.
    let after = as_of(&store, 2, Some("ann"));
    assert!(after.forward.iter().zip(&after.values).all(|(f, v)| f.body.as_deref() == Some(v.body.as_str())));
}

#[test]
fn a_step_whose_migration_the_store_does_not_hold_gives_no_current_form_and_names_the_step() {
    let mut store = catalogue_store();
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1111, 1),"replaces_revision":null}]), json!([]));
    store.plays_release(&migrating(1));
    apply(&mut store, &migrating(1));
    // The step's logged text loses its carried migration and names a version the world holds no migration from.
    let mut logged: Value = serde_json::from_str(&store.log[&2].change_set).unwrap();
    logged["catalogues"][0].as_object_mut().unwrap().remove("migration");
    logged["catalogues"][0]["replaces_version"] = json!(99);
    store.log.get_mut(&2).unwrap().change_set = logged.to_string();
    let read = as_of(&store, 1, Some("mia"));
    assert!(!read.forward.is_empty());
    for now in &read.forward {
        assert_eq!((&now.body, now.reason.as_deref()), (&None,
            Some("The setting catalogue step at revision 2 has no migration the store holds, so its form now can't be worked out")));
    }
}

#[test]
fn a_value_a_catalogue_step_rewrote_from_before_the_log_is_named_with_the_step() {
    let mut store = catalogue_store();
    // The baseline's override of 90 is from before the log; revision 1 saves only mia's width.
    let held = opacity(&store);
    assert_eq!(serde_json::from_str::<Value>(&held.body).unwrap()["value"], 90);
    save(&mut store, "mia", json!([{"value":width(Some("mia"), 1111, 1),"replaces_revision":null}]), json!([]));
    let mia = store.settings[&address(Some("mia"))].clone();
    store.plays_release(&migrating(1));
    apply(&mut store, &migrating(1));
    let read = as_of(&store, 1, Some("mia"));
    // 50 could be the step's rewrite of 90 or a 50 held all along: the log can't say, so the read names the step.
    assert!(!read.values.iter().any(|v| v.id == held.id), "no guessed form of the override");
    assert_eq!(read.unknown, vec![retired_widths(2), UnknownValue { id:held.id.clone(), capsule:"header".into(), setting:"appearance.opacity".into(),
        scope:"override".into(), person:None, locale:None,
        reason:"The setting catalogue step at revision 2 may have rewritten it, and its form before that is from before the log began".into() }]);
    // mia's width, which the log holds, is back whole.
    assert_eq!(state(&read.values).into_iter().find(|(id, _)| *id == mia.id), Some((mia.id.clone(), serde_json::from_str(&mia.body).unwrap())));
    // A value the step couldn't have produced is untouched by it, and kept.
    let policy = store.settings.values().find(|v| v.setting == "logic.queue_policy").unwrap().clone();
    assert!(read.values.contains(&policy));
}

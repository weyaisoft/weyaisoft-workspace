// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
//! Ticket 1543: the store saves a change set's stored setting values (`set`) and resets (`reset`) with its other
//! writes, reads them back, and checks later change sets against them after a restart. The compiler decides; these
//! tests only check what the store keeps. Expected red before implementation: `SettingValue` and `setting_values`
//! don't exist, so this file doesn't compile. Each test names what still fails once they do.
use capsule_compiler::Session;
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

/// The embedded baseline, with locale added to layout.width's scopes as the compiler's setting_changes cases do (no
/// shipped setting lists locale). It already stores owner's personal width, a system node limit, an enabled header
/// opacity override and a secret shared value. A test-only catalogue is no shipped version, so the ledger records no
/// hash for it (ticket 2697).
fn sources() -> Vec<(String, String)> {
    embedded::WITH_EXAMPLES.iter().map(|(name, text)| {
        if name.replace('\\', "/").ends_with("catalogue/setting-ledger.json") {
            let mut doc: Value = serde_json::from_str(text).unwrap();
            doc.as_object_mut().unwrap().remove("versions");
            return (name.to_string(), doc.to_string());
        }
        if !name.replace('\\', "/").ends_with("catalogue/settings.json") { return (name.to_string(), text.to_string()); }
        let mut doc: Value = serde_json::from_str(text).unwrap();
        let width = doc["settings"].as_array_mut().unwrap().iter_mut().find(|s| s["id"] == "layout.width").unwrap();
        width["scopes"].as_array_mut().unwrap().push(json!("locale"));
        (name.to_string(), doc.to_string())
    }).collect()
}
fn loaded() -> MemoryStore {
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources()).to_string(), true).unwrap();
    store
}
fn baseline(file: &str) -> Value {
    serde_json::from_str(embedded::WITH_EXAMPLES.iter().find(|(name, _)| name.replace('\\', "/").ends_with(file)).unwrap().1).unwrap()
}
fn value(capsule: &str, setting: &str, scope: &str, subject: Value, value: Value, revision: u64) -> Value {
    let mut v = json!({"schema":"capsuleer/setting-value@1","capsule":capsule,"setting":setting,"scope":scope,
        "value":value,"revision":revision,"changed_ms":1793010000000u64,"changed_by":"spec"});
    for (field, x) in subject.as_object().unwrap() { v[field] = x.clone(); }
    v
}
fn owner() -> Value { baseline("examples/valid/value-personal-width.json") }
fn shared() -> Value { value("rooms.main", "layout.width", "shared", json!({}), json!(1000), 1) }
fn ann(revision: u64) -> Value { value("rooms.main", "layout.width", "personal", json!({"person":"ann"}), json!(1000 + 100 * revision), revision) }
fn locale() -> Value { value("rooms.main", "layout.width", "locale", json!({"locale":"en-GB"}), json!(1200), 1) }
/// Replaces the loaded override (revision 3), switching it off and keeping its value.
fn opacity_off() -> Value { value("header", "appearance.opacity", "override", json!({"enabled":false}), json!(90), 4) }
/// Replaces the loaded system queue policy (revision 1). A platform limit has no stored system value (REQ-0010 step 4).
fn system_policy() -> Value { value("*", "logic.queue_policy", "system", json!({}), json!("drop_newest"), 2) }
fn set(value: Value, replaces: Option<u64>) -> Value { json!({"value":value,"replaces_revision":replaces}) }
fn reset(v: &Value, revision: u64) -> Value {
    let mut r = json!({"capsule":v["capsule"],"setting":v["setting"],"scope":v["scope"],"revision":revision});
    for field in ["person", "locale"] { if v.get(field).is_some() { r[field] = v[field].clone(); } }
    r
}
fn change(base: u64, set: Vec<Value>, reset: Vec<Value>) -> Value {
    json!({"schema":"capsuleer/change-set@1","id":"spec.stored_settings","made_by":{"kind":"agent","id":"builder"},
        "intent":"Save stored setting values.","base_world_revision":base,"check_only":false,
        "put":[],"delete":[],"text":{},"set":set,"reset":reset})
}
fn dry(mut change: Value) -> String { change["check_only"] = json!(true); change.to_string() }
fn apply(store: &mut MemoryStore, change: Value) -> Result<String, String> {
    apply_change_set(store, "spec", &change.to_string(), &mut NoMeter)
}
fn sorted(mut values: Vec<Value>) -> Vec<Value> { values.sort_by_key(|v| v.to_string()); values }
/// The read path's rows for a capsule, a person (their own personal values) or both, each row's address and revision
/// checked against the stored document it carries, returned as sorted documents.
fn stored(store: &MemoryStore, capsule: Option<&str>, person: Option<&str>) -> Vec<Value> {
    sorted(setting_values(store, capsule, person).into_iter().map(|row| {
        let body: Value = serde_json::from_str(&row.body).unwrap();
        assert_eq!([row.capsule.as_str(), row.setting.as_str(), row.scope.as_str()],
            [body["capsule"].as_str().unwrap(), body["setting"].as_str().unwrap(), body["scope"].as_str().unwrap()]);
        assert_eq!(row.person.as_deref(), (body["scope"] == "personal").then(|| body["person"].as_str().unwrap()));
        assert_eq!(row.locale.as_deref(), (body["scope"] == "locale").then(|| body["locale"].as_str().unwrap()));
        assert_eq!(body["revision"].as_f64(), Some(row.revision as f64));
        body
    }).collect())
}
/// A person's own personal values, out of what their read returns (which also holds every non-personal value).
fn personal(store: &MemoryStore, person: &str) -> Vec<Value> {
    stored(store, None, Some(person)).into_iter().filter(|v| v["scope"] == "personal").collect()
}
/// The ways a restarted module rebuilds its session: from the rows (no checkpoint at this revision yet), from the
/// persisted checkpoint, and from the rows again when that checkpoint belongs to another build. A copied store
/// starts with an empty memory cache, as a restart does.
fn restarts(store: &mut MemoryStore) -> Vec<(&'static str, MemoryStore)> {
    let rows = store.clone();
    persist_checked_state(store).unwrap();
    let checkpoint = store.clone();
    let mut damaged = store.clone();
    damaged.checked.as_mut().unwrap().store_lock.push('x');
    vec![("rows", rows), ("checkpoint", checkpoint), ("damaged checkpoint", damaged)]
}

/// Done 1, 2 and 4: personal, shared, locale and override values (and a system one) are saved and read back by
/// capsule and by person, one row per address. A replaced loaded value keeps one row; the revision advances once.
#[test]
fn personal_shared_locale_and_override_values_are_saved_and_read_back() {
    let mut store = loaded();
    assert_eq!(personal(&store, "owner"), vec![owner()], "a value loaded with the world is a stored row");
    apply(&mut store, change(0, vec![set(shared(), None), set(ann(1), None), set(locale(), None),
        set(opacity_off(), Some(3)), set(system_policy(), Some(1))], vec![])).unwrap();
    assert_eq!(store.metadata.revision, 1);
    // Ticket 1596: a read with no person holds no personal values; a person's read adds only their own.
    assert_eq!(stored(&store, Some("rooms.main"), None), sorted(vec![shared(), locale()]));
    assert_eq!(personal(&store, "ann"), vec![ann(1)]);
    assert_eq!(stored(&store, Some("rooms.main"), Some("ann")), sorted(vec![shared(), ann(1), locale()]));
    assert_eq!(stored(&store, Some("header"), None), vec![opacity_off()], "the replaced override keeps one row");
    assert_eq!(stored(&store, Some("*"), None), vec![system_policy()], "the replaced system value keeps one row");
    let all = stored(&store, None, None);
    assert_eq!(all.len(), 5, "three loaded non-personal values (two replaced) and two new ones: {all:?}");
    assert!(all.contains(&baseline("examples/valid/secret-setting-value.json")), "a secret value keeps its flag");
    assert!(all.iter().all(|v| v["scope"] != "personal"), "{all:?}");
}

/// Done 2: values, a reset, a put and its text commit in one transaction. A write failure at any point leaves every
/// row, values included, as it was; the successful call advances the revision once.
#[test]
fn values_resets_puts_and_text_commit_together_or_not_at_all() {
    let mut store = loaded();
    let mut capsule: Value = serde_json::from_str(&store.capsules["climate.app"].body).unwrap();
    capsule["id"] = json!("spec.stored"); capsule["revision"] = json!(1);
    capsule.as_object_mut().unwrap().remove("home");
    capsule["text"]["title_key"] = json!("spec.stored.title");
    let mut together = change(0, vec![set(ann(1), None), set(opacity_off(), Some(3))], vec![reset(&owner(), 1)]);
    together["put"] = json!([{"capsule":capsule,"replaces_revision":null}]);
    together["text"] = json!({"en-GB":{"spec.stored.title":"Stored together"}});
    for after in 1.. {
        let mut failing = store.clone(); failing.fail_after = Some(after);
        let before = failing.clone();
        match apply(&mut failing, together.clone()) {
            Err(error) => { assert!(error.contains("rolled back"), "{error}"); assert!(failing == before, "write {after} rolled back"); }
            Ok(_) => break,
        }
    }
    apply(&mut store, together).unwrap();
    assert_eq!(store.metadata.revision, 1);
    assert!(store.capsules.contains_key("spec.stored"));
    assert_eq!(store.text[&text_id("en-GB", "spec.stored.title")].value, "Stored together");
    assert_eq!(personal(&store, "ann"), vec![ann(1)]);
    assert_eq!(personal(&store, "owner"), Vec::<Value>::new());
    assert_eq!(stored(&store, Some("header"), None), vec![opacity_off()]);
}

/// Done 2, 3 and 5: a reset removes exactly one value, including one loaded with the world, and no restart brings it
/// back. Still red once the API exists if the rows restart rebuilds from documents that keep owner's loaded value or
/// lack the shared one: resetting owner again is then accepted instead of refused with R_RESET_MISSING.
#[test]
fn a_reset_removes_one_value_and_no_restart_brings_it_back() {
    let mut store = loaded();
    apply(&mut store, change(0, vec![set(shared(), None), set(ann(1), None)], vec![])).unwrap();
    apply(&mut store, change(1, vec![], vec![reset(&ann(1), 1), reset(&owner(), 1)])).unwrap();
    assert_eq!(store.metadata.revision, 2);
    assert_eq!(personal(&store, "ann"), Vec::<Value>::new());
    assert_eq!(personal(&store, "owner"), Vec::<Value>::new());
    assert_eq!(stored(&store, Some("rooms.main"), None), vec![shared()]);
    for (how, mut restarted) in restarts(&mut store) {
        assert_eq!(stored(&restarted, Some("rooms.main"), None), vec![shared()], "{how}");
        for gone in [owner(), ann(1)] {
            let error = apply_change_set(&mut restarted, "again", &dry(change(2, vec![], vec![reset(&gone, 1)])), &mut NoMeter).unwrap_err();
            assert!(error.contains("R_RESET_MISSING"), "{how}: {error}");
        }
        apply_change_set(&mut restarted, "anew", &dry(change(2, vec![set(ann(1), None)], vec![reset(&shared(), 1)])), &mut NoMeter)
            .unwrap_or_else(|error| panic!("{how}: {error}"));
    }
}

/// Done 3 and 5: a stale replacement or reset is refused and writes nothing, warm and after each restart; the correct
/// replacement is then saved. Each refused set also carries a valid new value, so a partial write would show. Still
/// red once the API exists if the rows restart never saw ann's value: replaces_revision null is then accepted.
#[test]
fn stale_replacements_and_resets_are_refused_with_nothing_written() {
    let mut store = loaded();
    apply(&mut store, change(0, vec![set(ann(1), None)], vec![])).unwrap();
    let new_policy = value("*", "logic.queue_policy", "system", json!({}), json!("drop_newest"), 1);
    let stale = [
        ("R_REPLACES_REVISION", change(1, vec![set(shared(), None), set(ann(1), None)], vec![])),
        ("R_REPLACES_REVISION", change(1, vec![set(shared(), None), set(ann(3), Some(2))], vec![])),
        ("R_RESET_REVISION", change(1, vec![set(shared(), None)], vec![reset(&ann(1), 2)])),
        ("R_REPLACES_REVISION", change(1, vec![set(shared(), None), set(new_policy, None)], vec![])),
        ("R_DUPLICATE_SETTING", change(1, vec![set(shared(), None), set(ann(2), Some(1))], vec![reset(&ann(1), 1)])),
    ];
    let restarted = restarts(&mut store);
    for (how, mut store) in std::iter::once(("warm", store)).chain(restarted) {
        for (code, refused) in &stale {
            let before = store.clone();
            let error = apply(&mut store, refused.clone()).unwrap_err();
            assert!(error.contains(code), "{how}: expected {code}: {error}");
            assert!(store == before, "{how}: a refused change set writes nothing ({code})");
            assert_eq!(stored(&store, None, Some("ann")), stored(&before, None, Some("ann")), "{how}");
        }
        apply(&mut store, change(1, vec![set(ann(2), Some(1))], vec![])).unwrap_or_else(|error| panic!("{how}: {error}"));
        assert_eq!(store.metadata.revision, 2);
        assert_eq!(personal(&store, "ann"), vec![ann(2)], "{how}");
    }
}

/// Done 3: after each restart, a following change set is checked against the saved values just as the warm session
/// and a full compiler check of the store's named documents (materialize) check it. Still red once the API exists if
/// those documents lack the new values or keep owner's reset one: the full check refuses the resets below.
#[test]
fn a_restarted_session_checks_against_the_stored_values() {
    let mut store = loaded();
    apply(&mut store, change(0, vec![set(shared(), None), set(ann(1), None), set(locale(), None),
        set(opacity_off(), Some(3)), set(system_policy(), Some(1))], vec![reset(&owner(), 1)])).unwrap();
    let opacity_on = value("header", "appearance.opacity", "override", json!({"enabled":true}), json!(80), 5);
    let next = dry(change(1, vec![set(ann(2), Some(1)), set(opacity_on, Some(4))],
        vec![reset(&shared(), 1), reset(&locale(), 1), reset(&system_policy(), 2)]));
    let warm = apply_change_set(&mut store, "next", &next, &mut NoMeter).unwrap();
    let docs = materialize(store.rows()).unwrap();
    let full = report(&Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&docs)).check_documents(&[("next", &next)], 1));
    assert_eq!(warm, full, "the store's documents must hold the stored values the session checks against");
    let stale = change(1, vec![set(ann(1), None)], vec![]);
    for (how, mut restarted) in restarts(&mut store) {
        assert_eq!(apply_change_set(&mut restarted, "next", &next, &mut NoMeter), Ok(warm.clone()), "{how}");
        let before = restarted.clone();
        assert!(apply(&mut restarted, stale.clone()).unwrap_err().contains("R_REPLACES_REVISION"), "{how}");
        assert!(restarted == before, "{how}");
    }
}

/// Done 2 and 5: a check_only change set with values and resets returns its verdict and writes nothing, before and
/// after values are saved. Its assertions already hold on the base commit; it guards the dry-run switch.
#[test]
fn check_only_writes_no_values() {
    let mut store = loaded();
    let values = change(0, vec![set(shared(), None), set(ann(1), None), set(opacity_off(), Some(3))], vec![reset(&owner(), 1)]);
    let before = store.clone();
    apply_change_set(&mut store, "dry", &dry(values.clone()), &mut NoMeter).unwrap();
    assert!(store == before);
    for person in ["ann", "owner"] { assert_eq!(stored(&store, None, Some(person)), stored(&before, None, Some(person))); }
    apply(&mut store, values).unwrap();
    let before = store.clone();
    apply_change_set(&mut store, "dry", &dry(change(1, vec![set(ann(2), Some(1))], vec![reset(&shared(), 1)])), &mut NoMeter).unwrap();
    assert!(store == before);
    assert_eq!(store.metadata.revision, 1);
    assert_eq!(personal(&store, "ann"), vec![ann(1)]);
}

/// Edge: JSON Schema integers include 1.0. Whatever the compiler decides for a value revision spelled 1.0, a refusal
/// writes nothing and an acceptance stores revision 1, so the next replacement names 1.
#[test]
fn a_value_revision_spelled_as_a_float_is_stored_as_its_integer() {
    let mut store = loaded();
    let mut spelled = ann(1);
    spelled["revision"] = json!(1.0);
    let before = store.clone();
    match apply(&mut store, change(0, vec![set(spelled, None)], vec![])) {
        Err(_) => assert!(store == before),
        Ok(_) => {
            let rows = setting_values(&store, None, Some("ann"));
            assert_eq!(rows.iter().filter(|row| row.scope == "personal").map(|row| row.revision).collect::<Vec<_>>(), vec![1]);
            apply(&mut store, change(1, vec![set(ann(2), Some(1))], vec![])).unwrap();
            assert_eq!(personal(&store, "ann"), vec![ann(2)]);
        }
    }
}

/// Edge (implement round 1): a new value's generated source name colliding with a loaded source refuses with
/// R_DOCUMENT_NAME, keeps every row and the warm session, and a replacement under that label adds no source.
#[test]
fn a_generated_value_source_name_collision_writes_nothing() {
    let mut sources = sources();
    let package = sources.iter_mut().find(|(_, text)| serde_json::from_str::<Value>(text).unwrap()["schema"] == "capsuleer/package@1").unwrap();
    package.0 = "collision@1.set[0].value".into();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    let saving = change(0, vec![set(shared(), None)], vec![]);
    apply_change_set(&mut store, "prime", &dry(saving.clone()), &mut NoMeter).unwrap();
    assert_eq!(store.cache.revision(), Some(0));
    let before = store.clone();
    let error = apply_change_set(&mut store, "collision", &saving.to_string(), &mut NoMeter).unwrap_err();
    assert!(error.contains("R_DOCUMENT_NAME") && error.contains("collision@1.set[0].value"), "{error}");
    assert!(store == before);
    assert_eq!(store.cache.revision(), Some(0), "the refusal keeps the warm session");
    apply_change_set(&mut store, "collision", &change(0, vec![set(system_policy(), Some(1))], vec![]).to_string(), &mut NoMeter).unwrap();
    apply_change_set(&mut store, "distinct", &change(1, vec![set(shared(), None)], vec![]).to_string(), &mut NoMeter).unwrap();
    assert_eq!(stored(&store, Some("rooms.main"), Some("owner")), sorted(vec![shared(), owner()]));
    assert_eq!(store.metadata.revision, 2);
}

/// Edge (implement round 1): two loaded values at one address can't share a row, so the load refuses and writes
/// nothing, whether they arrive in one batch or the second in a later one.
#[test]
fn two_loaded_values_at_one_address_refuse_the_load() {
    let duplicate = ("duplicate-width.json".to_string(), owner().to_string());
    let mut one = sources();
    one.push(duplicate.clone());
    let mut store = MemoryStore::default();
    let error = load_world_batch(&mut store, &json!(one).to_string(), true).unwrap_err();
    assert!(error.contains("occurs more than once"), "{error}");
    assert!(store == MemoryStore::default());
    load_world_batch(&mut store, &json!({"sequence":0,"total":2,"documents":sources()}).to_string(), false).unwrap();
    let before = store.clone();
    let error = load_world_batch(&mut store, &json!({"sequence":1,"total":2,"documents":[duplicate]}).to_string(), true).unwrap_err();
    assert!(error.contains("occurs more than once"), "{error}");
    assert!(store == before);
}

/// Ticket 1596 (REQ-0022): a person's read returns every non-personal value and only their own personal values; a
/// read with no person returns no personal values at all, so no caller can read another profile's personal values.
#[test]
fn each_profile_reads_only_its_own_personal_values() {
    let mut store = loaded();
    let ben = value("rooms.main", "layout.width", "personal", json!({"person":"ben"}), json!(1500), 1);
    apply(&mut store, change(0, vec![set(shared(), None), set(ann(1), None), set(ben.clone(), None),
        set(opacity_off(), Some(3))], vec![])).unwrap();
    let public = stored(&store, None, None);
    assert!(public.iter().all(|v| v["scope"] != "personal"), "the no-person read holds no personal value: {public:?}");
    assert!(public.contains(&shared()) && public.contains(&opacity_off()));
    for (person, own) in [("ann", ann(1)), ("ben", ben.clone()), ("owner", owner())] {
        let read = stored(&store, None, Some(person));
        assert_eq!(personal(&store, person), vec![own], "{person}'s personal values");
        assert!(read.iter().all(|v| v["scope"] != "personal" || v["person"] == person), "{person} reads another's value: {read:?}");
        assert_eq!(read.iter().filter(|v| v["scope"] != "personal").cloned().collect::<Vec<_>>(), public, "{person}");
    }
    // Narrowed to one capsule, a person still sees only their own personal value there.
    assert_eq!(stored(&store, Some("rooms.main"), Some("ben")), sorted(vec![shared(), ben]));
    assert_eq!(stored(&store, Some("rooms.main"), Some("nobody")), vec![shared()]);
}

/// Triage 2026-11-08 (review of the dry-run text check): a stored value names text keys too, as a menu item's label_key.
/// A set whose value names a key with no en-GB text is refused (TXT_MISSING_KEY) at the set's own path by the dry run
/// and the save, and writes nothing; with its text in the same set it saves, and every restart gives a later change set
/// the warm session's verdict. Expected red before the fix: the set was accepted with its key missing, and the full
/// check of a restart from the rows, or of any later type, theme or catalogue save, refused the stored value.
#[test]
fn a_stored_values_text_keys_are_checked_when_it_is_set() {
    let mut store = loaded();
    let menu = |key: &str| value("menus.tables", "content.menu.items", "personal", json!({"person":"ann"}),
        json!({"items":[{"kind":"action","action":"settings","label_key":key}]}), 1);
    let before = store.clone();
    for check_only in [true, false] {
        let mut missing = change(0, vec![set(menu("spec.menu.missing"), None)], vec![]);
        missing["check_only"] = json!(check_only);
        let error = apply(&mut store, missing).expect_err(if check_only { "the dry run" } else { "the save" });
        assert!(error.contains("TXT_MISSING_KEY") && error.contains("spec.menu.missing") && error.contains("spec.set[0].value.value.items[0].label_key"), "{error}");
        assert!(store == before, "a refused value writes nothing");
    }
    let mut named = change(0, vec![set(menu("spec.menu.mine"), None)], vec![]);
    named["text"] = json!({"en-GB":{"spec.menu.mine":"Mine"}});
    apply(&mut store, named).unwrap();
    assert_eq!(stored(&store, Some("menus.tables"), Some("ann")).into_iter().filter(|v| v["scope"] == "personal").collect::<Vec<_>>(),
        vec![menu("spec.menu.mine")], "the named value is stored");
    let next = dry(change(1, vec![set(ann(1), None)], vec![]));
    let warm = apply_change_set(&mut store, "next", &next, &mut NoMeter).unwrap();
    for (how, mut restarted) in restarts(&mut store) {
        assert_eq!(apply_change_set(&mut restarted, "next", &next, &mut NoMeter), Ok(warm.clone()), "{how}");
    }
}

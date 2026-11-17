// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
//! Ticket 1643: the store keeps each local profile's person-lifetime state from accepted change sets (ticket 1624's
//! `state` and `state_reset` entries), in the same transaction as the change set's other writes, reads it back for
//! that profile only, and checks later change sets against it after a restart. The compiler decides; these tests
//! check what the store keeps and what a restarted session holds.
//!
//! The contract these tests read, mirroring `setting_values` and `SettingValue` (ticket 1543):
//! - `PersonState`, one table row per capsule, field and profile, with public fields `id: String` (the address),
//!   `capsule: String`, `field: String`, `profile: String`, `revision: u64` and `value: String` (the value's JSON text).
//! - `person_states(&store, profile: Option<&str>, capsule: Option<&str>) -> Vec<PersonState>`, the read path the
//!   native harness and the module procedure `person_state(profile, capsule)` call: only that profile's rows,
//!   optionally narrowed to one capsule, sorted by id; with no profile, nothing (REQ-0022).
//! Expected red before implementation: `PersonState` and `person_states` don't exist, so this file doesn't compile.
//! Each test names what still fails once they do.
use capsule_compiler::Session;
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

/// Two baseline capsules with a person-lifetime field each (capsuleer-schemas/examples/valid/state-and-time.json).
const PANEL: (&str, &str) = ("lifetimes.panel", "person");
const RUN: (&str, &str) = ("lifetimes.run", "private_flag");
/// A test capsule this file puts and deletes; nothing else in the world uses it, so only its held state can stop a
/// delete.
const STATEFUL: &str = "spec.stateful";

fn baseline() -> Vec<(String, String)> {
    embedded::WITH_EXAMPLES.iter().map(|(name, text)| (name.to_string(), text.to_string())).collect()
}
fn loaded() -> MemoryStore {
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(baseline()).to_string(), true).unwrap();
    store
}
fn write((capsule, field): (&str, &str), profile: &str, value: Value, replaces: Option<u64>) -> Value {
    json!({"capsule":capsule,"field":field,"profile":profile,"value":value,"replaces_revision":replaces})
}
fn reset((capsule, field): (&str, &str), profile: &str, revision: u64) -> Value {
    json!({"capsule":capsule,"field":field,"profile":profile,"revision":revision})
}
fn change(base: u64, state: Vec<Value>, state_reset: Vec<Value>) -> Value {
    json!({"schema":"capsuleer/change-set@1","id":"spec.person_state","made_by":{"kind":"agent","id":"builder"},
        "intent":"Save a profile's person state.","base_world_revision":base,"check_only":false,
        "put":[],"delete":[],"text":{},"state":state,"state_reset":state_reset})
}
fn dry(mut change: Value) -> String { change["check_only"] = json!(true); change.to_string() }
fn apply(store: &mut MemoryStore, change: &Value) -> Result<String, String> {
    apply_change_set(store, "spec", &change.to_string(), &mut NoMeter)
}
/// A profile's rows as (capsule, field, profile, revision, value), each row's id checked unique and its value parsed.
fn read(store: &MemoryStore, profile: Option<&str>, capsule: Option<&str>) -> Vec<(String, String, String, u64, Value)> {
    let rows = person_states(store, profile, capsule);
    let ids: std::collections::BTreeSet<_> = rows.iter().map(|row| row.id.clone()).collect();
    assert_eq!(ids.len(), rows.len(), "one row per capsule, field and profile");
    assert!(rows.windows(2).all(|pair| pair[0].id < pair[1].id), "rows are sorted by id");
    let mut out: Vec<_> = rows.into_iter().map(|row| {
        let value = serde_json::from_str(&row.value).unwrap_or_else(|e| panic!("row value is JSON text: {e}"));
        (row.capsule, row.field, row.profile, row.revision, value)
    }).collect();
    // Compared by address, whatever id spelling the store chooses.
    out.sort_by(|a, b| (&a.0, &a.1, &a.2).cmp(&(&b.0, &b.1, &b.2)));
    out
}
fn row((capsule, field): (&str, &str), profile: &str, revision: u64, value: Value) -> (String, String, String, u64, Value) {
    (capsule.into(), field.into(), profile.into(), revision, value)
}
/// The ways a restarted module rebuilds its session, as tests/setting_values.rs does: from the rows (no checkpoint at
/// this revision yet), from the persisted checkpoint, and from the rows again when that checkpoint belongs to another
/// build. A copied store starts with an empty memory cache, as a restart does.
fn restarts(store: &mut MemoryStore) -> Vec<(&'static str, MemoryStore)> {
    let rows = store.clone();
    persist_checked_state(store).unwrap();
    let checkpoint = store.clone();
    let mut damaged = store.clone();
    damaged.checked.as_mut().unwrap().store_lock.push('x');
    vec![("rows", rows), ("checkpoint", checkpoint), ("damaged checkpoint", damaged)]
}
/// A standalone capsule with one person-lifetime field (folded) and one session field (open).
fn stateful(fields: Value) -> Value {
    json!({"schema":"capsuleer/capsule@1","id":STATEFUL,"type":{"id":"panel","version":1},"revision":1,
        "owner":{"kind":"system","id":"capsuleer"},"origin":{"made_by":{"kind":"system","id":"capsuleer"},"created_ms":1793059200000u64},
        "text":{"title_key":"capsule.menus.default.title","intent":"Hold a profile's state.",
            "description":"A test-only capsule whose person state the store keeps."},
        "state_fields":fields})
}
fn folded() -> Value { json!({"folded":{"value_type":{"kind":"bool"},"default":false,"lifetime":"person","audience":"local"},
    "open":{"value_type":{"kind":"bool"},"default":false,"lifetime":"session","audience":"local"}}) }
/// The store with STATEFUL put at revision 1 and ann's folded state written at revision 2.
fn holding() -> MemoryStore {
    let mut store = loaded();
    let mut put = change(0, vec![], vec![]);
    put["put"] = json!([{"capsule":stateful(folded()),"replaces_revision":null}]);
    apply(&mut store, &put).unwrap();
    apply(&mut store, &change(1, vec![write((STATEFUL, "folded"), "ann", json!(true), None)], vec![])).unwrap();
    assert_eq!(read(&store, Some("ann"), Some(STATEFUL)), vec![row((STATEFUL, "folded"), "ann", 1, json!(true))]);
    store
}

/// Done 1, 2 and 4: two profiles' state is saved and each profile reads only its own, optionally narrowed to one
/// capsule; a read with no profile, or for a profile with no state, returns nothing. The loaded world holds no state
/// rows: the baseline's trial change set (change-set-setting-scopes.json) carries state entries, but a trial is
/// checked, not applied, so ann's first write names no revision. The revision advances once; setting values are
/// untouched. Still red once the API exists if the store keeps no rows, keeps every profile's rows in each read, or
/// turns the trial's entries into rows.
#[test]
fn two_profiles_save_state_and_each_reads_only_its_own() {
    let mut store = loaded();
    for profile in [Some("ann"), Some("ben"), None] { assert_eq!(read(&store, profile, None), vec![], "{profile:?} after load"); }
    let values = setting_values(&store, None, None);
    apply(&mut store, &change(0, vec![write(PANEL, "ann", json!(true), None), write(RUN, "ann", json!(true), None),
        write(PANEL, "ben", json!(false), None)], vec![])).unwrap();
    assert_eq!(store.metadata.revision, 1);
    assert_eq!(read(&store, Some("ann"), None), vec![row(PANEL, "ann", 1, json!(true)), row(RUN, "ann", 1, json!(true))]);
    assert_eq!(read(&store, Some("ben"), None), vec![row(PANEL, "ben", 1, json!(false))]);
    assert_eq!(read(&store, Some("ann"), Some(RUN.0)), vec![row(RUN, "ann", 1, json!(true))]);
    assert_eq!(read(&store, Some("ben"), Some(RUN.0)), vec![], "ben has no state on lifetimes.run");
    for profile in [None, Some("nobody"), Some("")] {
        assert_eq!(read(&store, profile, None), vec![], "{profile:?} reads nothing");
        assert_eq!(read(&store, profile, Some(PANEL.0)), vec![], "{profile:?} reads nothing on one capsule");
    }
    assert_eq!(setting_values(&store, None, None), values, "state writes add no setting values");
}

/// Done 2: a replacement rewrites one row at the next revision and a reset removes exactly one, in one change set; the
/// other profile's row on the same field and the same profile's row on another capsule stay.
#[test]
fn a_replacement_and_a_reset_change_exactly_their_rows() {
    let mut store = loaded();
    apply(&mut store, &change(0, vec![write(PANEL, "ann", json!(true), None), write(PANEL, "ben", json!(true), None),
        write(RUN, "ben", json!(true), None)], vec![])).unwrap();
    apply(&mut store, &change(1, vec![write(PANEL, "ann", json!(false), Some(1))], vec![reset(PANEL, "ben", 1)])).unwrap();
    assert_eq!(store.metadata.revision, 2);
    assert_eq!(read(&store, Some("ann"), None), vec![row(PANEL, "ann", 2, json!(false))]);
    assert_eq!(read(&store, Some("ben"), None), vec![row(RUN, "ben", 1, json!(true))]);
    apply(&mut store, &change(2, vec![write(PANEL, "ann", json!(true), Some(2))], vec![])).unwrap();
    assert_eq!(read(&store, Some("ann"), None), vec![row(PANEL, "ann", 3, json!(true))]);
}

/// Done 2: state, a put, its text and a setting value commit in one transaction. A write failure at any point leaves
/// every row, state included, as it was; the successful call advances the revision once.
#[test]
fn state_and_other_writes_commit_together_or_not_at_all() {
    let mut store = loaded();
    let ann_width = json!({"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width","scope":"personal",
        "person":"ann","value":1100,"revision":1,"changed_ms":1793010000000u64,"changed_by":"spec"});
    let mut together = change(0, vec![write(PANEL, "ann", json!(true), None), write(RUN, "ben", json!(true), None)], vec![]);
    let mut capsule = stateful(folded());
    capsule["text"]["title_key"] = json!("spec.stateful.title");
    together["put"] = json!([{"capsule":capsule,"replaces_revision":null}]);
    together["text"] = json!({"en-GB":{"spec.stateful.title":"Saved together"}});
    together["set"] = json!([{"value":ann_width,"replaces_revision":null}]);
    for after in 1.. {
        let mut failing = store.clone(); failing.fail_after = Some(after);
        let before = failing.clone();
        match apply(&mut failing, &together) {
            Err(error) => {
                assert!(error.contains("rolled back"), "{error}");
                assert!(failing == before, "write {after} rolled back");
                assert_eq!(read(&failing, Some("ann"), None), vec![], "write {after} left no state row");
            }
            Ok(_) => break,
        }
    }
    apply(&mut store, &together).unwrap();
    assert_eq!(store.metadata.revision, 1);
    assert!(store.capsules.contains_key(STATEFUL));
    assert_eq!(read(&store, Some("ann"), None), vec![row(PANEL, "ann", 1, json!(true))]);
    assert_eq!(read(&store, Some("ben"), None), vec![row(RUN, "ben", 1, json!(true))]);
}

/// Done 2 and 3: a stale replacement, a stale or missing reset and a duplicate address are refused and write nothing,
/// warm and after each restart; the correct replacement is then saved. Each refused set also carries a valid new
/// write, so a partial write would show. Still red once the API exists if the rows restart doesn't rebuild the held
/// rows: replaces_revision null is then accepted for ann's stored row (see the gap in the spec note).
#[test]
fn stale_replacements_and_resets_are_refused_with_nothing_written() {
    let mut store = loaded();
    apply(&mut store, &change(0, vec![write(PANEL, "ann", json!(true), None)], vec![])).unwrap();
    let fresh = || write(RUN, "ben", json!(true), None);
    let stale = [
        ("R_REPLACES_REVISION", change(1, vec![fresh(), write(PANEL, "ann", json!(false), None)], vec![])),
        ("R_REPLACES_REVISION", change(1, vec![fresh(), write(PANEL, "ann", json!(false), Some(2))], vec![])),
        ("R_RESET_REVISION", change(1, vec![fresh()], vec![reset(PANEL, "ann", 2)])),
        ("R_RESET_MISSING", change(1, vec![fresh()], vec![reset(PANEL, "ben", 1)])),
        ("R_DUPLICATE_STATE", change(1, vec![fresh(), write(PANEL, "ann", json!(false), Some(1))], vec![reset(PANEL, "ann", 1)])),
    ];
    let restarted = restarts(&mut store);
    for (how, mut store) in std::iter::once(("warm", store)).chain(restarted) {
        for (code, refused) in &stale {
            let before = store.clone();
            let error = apply(&mut store, refused).unwrap_err();
            assert!(error.contains(code), "{how}: expected {code}: {error}");
            assert!(store == before, "{how}: a refused change set writes nothing ({code})");
            assert_eq!(read(&store, Some("ben"), None), vec![], "{how}: {code}");
        }
        apply(&mut store, &change(1, vec![write(PANEL, "ann", json!(false), Some(1))], vec![])).unwrap_or_else(|error| panic!("{how}: {error}"));
        assert_eq!(store.metadata.revision, 2);
        assert_eq!(read(&store, Some("ann"), None), vec![row(PANEL, "ann", 2, json!(false))], "{how}");
    }
}

/// Done 3: after each restart the stored rows are still read back, and the restarted session holds them: the correct
/// replacement and reset are accepted, a reset of a row that was reset is refused, and a later stale write is refused.
/// Still red once the API exists if a restart rebuilds the session without the rows (the rows and damaged-checkpoint
/// restarts, unless the compiler can seed them; see the gap in the spec note).
#[test]
fn a_restarted_session_holds_the_stored_rows() {
    let mut store = loaded();
    apply(&mut store, &change(0, vec![write(PANEL, "ann", json!(true), None), write(PANEL, "ben", json!(true), None)], vec![])).unwrap();
    apply(&mut store, &change(1, vec![write(PANEL, "ann", json!(false), Some(1))], vec![reset(PANEL, "ben", 1)])).unwrap();
    let held = read(&store, Some("ann"), None);
    assert_eq!(held, vec![row(PANEL, "ann", 2, json!(false))]);
    for (how, mut restarted) in restarts(&mut store) {
        assert_eq!(read(&restarted, Some("ann"), None), held, "{how}: the rows survive");
        assert_eq!(read(&restarted, Some("ben"), None), vec![], "{how}: the reset row stays gone");
        apply_change_set(&mut restarted, "next", &dry(change(2, vec![write(PANEL, "ann", json!(true), Some(2))], vec![])), &mut NoMeter)
            .unwrap_or_else(|error| panic!("{how}: {error}"));
        apply_change_set(&mut restarted, "next", &dry(change(2, vec![], vec![reset(PANEL, "ann", 2)])), &mut NoMeter)
            .unwrap_or_else(|error| panic!("{how}: {error}"));
        let gone = apply_change_set(&mut restarted, "again", &dry(change(2, vec![], vec![reset(PANEL, "ben", 1)])), &mut NoMeter).unwrap_err();
        assert!(gone.contains("R_RESET_MISSING"), "{how}: {gone}");
        let before = restarted.clone();
        let error = apply(&mut restarted, &change(2, vec![write(PANEL, "ann", json!(true), Some(1))], vec![])).unwrap_err();
        assert!(error.contains("R_REPLACES_REVISION"), "{how}: {error}");
        assert!(restarted == before, "{how}");
    }
}

/// Done 2: a check_only change set with state writes and resets returns its verdict and writes nothing, before and
/// after state is saved.
#[test]
fn check_only_writes_no_state() {
    let mut store = loaded();
    let writes = change(0, vec![write(PANEL, "ann", json!(true), None), write(RUN, "ben", json!(true), None)], vec![]);
    let before = store.clone();
    apply_change_set(&mut store, "dry", &dry(writes.clone()), &mut NoMeter).unwrap();
    assert!(store == before);
    assert_eq!(read(&store, Some("ann"), None), vec![]);
    apply(&mut store, &writes).unwrap();
    let before = store.clone();
    apply_change_set(&mut store, "dry", &dry(change(1, vec![write(PANEL, "ann", json!(false), Some(1))], vec![reset(RUN, "ben", 1)])), &mut NoMeter).unwrap();
    assert!(store == before);
    assert_eq!(store.metadata.revision, 1);
    assert_eq!(read(&store, Some("ann"), None), vec![row(PANEL, "ann", 1, json!(true))]);
    assert_eq!(read(&store, Some("ben"), None), vec![row(RUN, "ben", 1, json!(true))]);
}

/// Done 3 and 6 (ticket 1624's stranded-row rule): deleting a capsule that holds ann's state, or putting it without the
/// field, is refused with nothing written, warm and after each restart; with the matching state_reset each is accepted
/// and the row is gone. Still red once the API exists if a restart loses the held row: the delete is then accepted
/// and leaves no way to reach the row.
#[test]
fn a_change_that_strands_held_state_is_refused_unless_it_resets_it() {
    let mut store = holding();
    let mut delete = change(2, vec![], vec![]);
    delete["delete"] = json!([{"id":STATEFUL,"revision":1}]);
    let mut unfold = change(2, vec![], vec![]);
    let mut without = stateful(json!({"open":folded()["open"]}));
    without["revision"] = json!(2);
    unfold["put"] = json!([{"capsule":without,"replaces_revision":1}]);
    let restarted = restarts(&mut store);
    for (how, store) in std::iter::once(("warm", store)).chain(restarted) {
        for (what, stranding, code) in [("delete", &delete, "R_STATE_CAPSULE"), ("field removal", &unfold, "R_STATE_FIELD")] {
            let mut store = store.clone();
            let before = store.clone();
            let error = apply(&mut store, stranding).unwrap_err();
            assert!(error.contains(code) && error.contains(&format!("{STATEFUL}/folded/ann")), "{how}, {what}: {error}");
            assert!(store == before, "{how}, {what}: a refused change set writes nothing");
            let mut resetting = stranding.clone();
            resetting["state_reset"] = json!([reset((STATEFUL, "folded"), "ann", 1)]);
            apply(&mut store, &resetting).unwrap_or_else(|error| panic!("{how}, {what} with its reset: {error}"));
            assert_eq!(store.metadata.revision, 3);
            assert_eq!(read(&store, Some("ann"), Some(STATEFUL)), vec![], "{how}, {what}: the reset removed the row");
        }
    }
}

/// Done 5: the emitted app image is unchanged by state writes and resets: after them, the scheduled emit writes exactly
/// the compiler's emit of the documents the store held before them, at the new revision. The snapshot is taken after
/// the first accepted change set, which retires the baseline's trial change sets (prepare marks them inactive); the
/// second only writes and resets state. Still red once the API exists if a state write adds or changes a source
/// document the image is built from.
#[test]
fn state_writes_leave_the_app_image_unchanged() {
    let mut store = loaded();
    apply(&mut store, &change(0, vec![write(PANEL, "ann", json!(true), None), write(RUN, "ben", json!(true), None)], vec![])).unwrap();
    let documents = materialize(store.rows()).unwrap();
    apply(&mut store, &change(1, vec![write(PANEL, "ann", json!(false), Some(1))], vec![reset(RUN, "ben", 1)])).unwrap();
    emit_app_image(&mut store).unwrap();
    let image = app_image(&store).expect("the store holds an image");
    assert_eq!(image.revision, 2);
    let expected = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&documents)).emit_documents(&[], 2)
        .unwrap_or_else(|refused| panic!("emit refused: {}", report(&refused)));
    assert!(image.image == String::from_utf8(expected).unwrap(), "state writes change no source the image is built from");
    assert_eq!(materialize(store.rows()).unwrap(), documents, "state rows are kept in their own table, not as source documents");
}

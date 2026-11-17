// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 REQ-0046 TST-0030
//! A store session rebuilt from its table rows after a restart, not restored from the checkpoint, saves the next
//! setting reset, person-state reset or undo exactly as a store that never restarted does (PRD/triage.md,
//! "2026-11-07, 2782"). Two rebuilds are played: no checkpoint row at all, and a checkpoint left behind by a save
//! whose scheduled persist hadn't run, which the store can't restore at the new revision either.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

const SAVED_MS: u64 = 1793950000000;
/// A baseline capsule with a person-lifetime field (capsuleer-schemas/examples/valid/state-and-time.json).
const PANEL: (&str, &str) = ("lifetimes.panel", "person");

fn loaded() -> MemoryStore {
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(name, text)| (name.to_string(), text.to_string())).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store.clock_ms = SAVED_MS;
    store
}
/// `person`'s own layout width on rooms.main.
fn width(person: &str, value: u64, revision: u64) -> Value {
    json!({"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width","scope":"personal","person":person,
        "value":value,"revision":revision,"changed_ms":SAVED_MS,"changed_by":person})
}
fn gone(person: &str, revision: u64) -> Value {
    json!({"capsule":"rooms.main","setting":"layout.width","scope":"personal","person":person,"revision":revision})
}
fn change(store: &MemoryStore, person: &str, set: Value, reset: Value, state: Value, state_reset: Value) -> Value {
    json!({"schema":"capsuleer/change-set@1","id":format!("settings.{person}"),"made_by":{"kind":"person","id":person},
        "intent":format!("Save {person}'s settings"),"base_world_revision":store.metadata.revision,"check_only":false,
        "put":[],"delete":[],"text":{},"state":state,"state_reset":state_reset,"set":set,"reset":reset})
}
fn apply(store: &mut MemoryStore, change: &Value) -> Result<String, String> {
    apply_change_set(store, "settings", &change.to_string(), &mut NoMeter)
}
/// mia's width saved twice, once with ann's panel state, so each step below has an earlier change to reset or undo.
fn saved() -> MemoryStore {
    let mut store = loaded();
    let first = change(&store, "mia", json!([{"value":width("mia", 1111, 1),"replaces_revision":null}]), json!([]),
        json!([{"capsule":PANEL.0,"field":PANEL.1,"profile":"ann","value":true,"replaces_revision":null}]), json!([]));
    apply(&mut store, &first).unwrap();
    persist_checked_state(&mut store).unwrap();
    let second = change(&store, "mia", json!([{"value":width("mia", 1222, 2),"replaces_revision":1}]), json!([]), json!([]), json!([]));
    apply(&mut store, &second).unwrap();
    store
}

type Step = fn(&mut MemoryStore) -> Result<String, String>;
fn steps() -> [(&'static str, Step); 4] {
    [
        ("setting reset", |s| { let c = change(s, "mia", json!([]), json!([gone("mia", 2)]), json!([]), json!([])); apply(s, &c) }),
        ("setting reset with a set", |s| {
            let c = change(s, "mia", json!([{"value":width("ben", 1300, 1),"replaces_revision":null}]), json!([gone("mia", 2)]), json!([]), json!([]));
            apply(s, &c)
        }),
        ("plain reset", |s| {
            let c = change(s, "ann", json!([]), json!([]), json!([]), json!([{"capsule":PANEL.0,"field":PANEL.1,"profile":"ann","revision":1}]));
            apply(s, &c)
        }),
        ("undo", |s| undo_change_set(s, 2, &Maker::person("mia"), &mut NoMeter)),
    ]
}
/// The store as rows and log: what a restart keeps, without the checkpoint or the cached session.
fn kept(store: &MemoryStore) -> MemoryStore { MemoryStore { checked: None, cache: Default::default(), ..store.clone() } }

#[test]
fn a_session_rebuilt_from_rows_resets_and_undoes_as_a_warm_one_does() {
    let next = |s: &MemoryStore| change(s, "mia", json!([{"value":width("zoe", 1400, 1),"replaces_revision":null}]), json!([]), json!([]), json!([]));
    for (what, step) in steps() {
        let mut warm = saved();
        // Restarts of the warm store (a clone drops the cached session): its checkpoint row is missing, or is the one
        // persisted before its last save.
        let restarts = [("no checkpoint", kept(&warm)), ("stale checkpoint", warm.clone())];
        assert!(warm.cache.revision().is_some(), "the warm store keeps its session");
        let expected = step(&mut warm).unwrap_or_else(|e| panic!("{what}, warm: {e}"));
        let after = kept(&warm);
        // The warm session goes on to the next save.
        let c = next(&warm); apply(&mut warm, &c).unwrap_or_else(|e| panic!("{what}, warm next: {e}"));
        for (how, mut restarted) in restarts {
            assert!(restarted.cache.revision().is_none(), "{how}: no cached session");
            assert!(restarted.checked.as_ref().is_none_or(|_| restarted.metadata.checkpoint_pending), "{how}: the checkpoint can't be restored");
            let result = step(&mut restarted).unwrap_or_else(|e| panic!("{what}, {how}: {e}"));
            assert_eq!(result, expected, "{what}, {how}: the same report");
            assert!(kept(&restarted) == after, "{what}, {how}: the same rows, log and revision");
            // The rebuilt session goes on too: the next save is checked and written as the warm store's is.
            let c = next(&restarted); apply(&mut restarted, &c).unwrap_or_else(|e| panic!("{what}, {how}, next: {e}"));
            assert!(kept(&restarted) == kept(&warm), "{what}, {how}: the next save matches too");
        }
    }
}

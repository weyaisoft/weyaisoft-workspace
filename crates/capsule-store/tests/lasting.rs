// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0025 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 IMP-0010 IMP-0011 TST-0025
//! Decision variable_lifetimes (goal 12, 12d): the store keeps person and world variable values from accepted change
//! sets' `lasting` and `lasting_reset` entries, in the same transaction as the rest of the set, reads back the world's
//! and one profile's own, and checks later change sets against them after a restart.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

fn loaded() -> MemoryStore {
    let baseline: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(n, t)| (n.to_string(), t.to_string())).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(baseline).to_string(), true).unwrap();
    store
}
fn change(base: u64, lasting: Value, reset: Value) -> Value {
    json!({"schema":"capsuleer/change-set@1","id":"spec.lasting","made_by":{"kind":"person","id":"ann"},
        "intent":"Save lasting variable values.","base_world_revision":base,"check_only":false,
        "put":[],"delete":[],"text":{},"lasting":lasting,"lasting_reset":reset})
}
fn apply(store: &mut MemoryStore, change: &Value) -> Result<String, String> {
    apply_change_set(store, "spec", &change.to_string(), &mut NoMeter)
}
/// (variable, instance, profile, revision, value) for each row the read path returns.
fn read(store: &MemoryStore, profile: Option<&str>) -> Vec<(String, String, String, u64, Value)> {
    lasting_values(store, profile).into_iter()
        .map(|r| (r.variable, r.instance, r.profile, r.revision, serde_json::from_str(&r.value).unwrap())).collect()
}
fn row(variable: &str, instance: &str, profile: &str, revision: u64, value: Value) -> (String, String, String, u64, Value) {
    (variable.into(), instance.into(), profile.into(), revision, value)
}
/// As tests/person_state.rs restarts: from the rows, from the persisted checkpoint, and from the rows when the
/// checkpoint belongs to another build.
fn restarts(store: &mut MemoryStore) -> Vec<(&'static str, MemoryStore)> {
    let rows = store.clone();
    persist_checked_state(store).unwrap();
    let checkpoint = store.clone();
    let mut damaged = store.clone();
    damaged.checked.as_mut().unwrap().store_lock.push('x');
    vec![("rows", rows), ("checkpoint", checkpoint), ("damaged checkpoint", damaged)]
}
fn holding() -> MemoryStore {
    let mut store = loaded();
    apply(&mut store, &change(0, json!([
        {"variable":"lifetimes.person","profile":"ann","value":true,"replaces_revision":null},
        {"variable":"lifetimes.person","profile":"ben","value":false,"replaces_revision":null},
        {"variable":"lifetimes.run.world","value":true,"replaces_revision":null},
        {"variable":"lifetimes.run.person","instance":"cas.bar.right","profile":"ann","value":true,"replaces_revision":null}]), json!([])))
        .unwrap();
    store
}

#[test]
fn values_are_read_back_for_the_world_and_one_profile_only() {
    let store = holding();
    assert_eq!(store.metadata.revision, 1);
    assert_eq!(read(&store, Some("ann")), [
        row("lifetimes.person", "", "ann", 1, json!(true)),
        row("lifetimes.run.person", "cas.bar.right", "ann", 1, json!(true)),
        row("lifetimes.run.world", "", "", 1, json!(true))]);
    assert_eq!(read(&store, Some("ben")), [row("lifetimes.person", "", "ben", 1, json!(false)), row("lifetimes.run.world", "", "", 1, json!(true))]);
    assert_eq!(read(&store, None), [row("lifetimes.run.world", "", "", 1, json!(true))], "no profile reads only the world's");
    assert_eq!(read(&store, Some("")), [row("lifetimes.run.world", "", "", 1, json!(true))], "an empty profile is no profile");
}

#[test]
fn a_restarted_store_checks_against_its_values_and_resets_them() {
    let mut store = holding();
    for (how, mut store) in restarts(&mut store) {
        let stale = apply(&mut store, &change(1, json!([{"variable":"lifetimes.run.world","value":false,"replaces_revision":null}]), json!([])));
        assert!(stale.as_ref().is_err_and(|e| e.contains("current revision 1")), "{how}: {stale:?}");
        apply(&mut store, &change(1, json!([{"variable":"lifetimes.run.world","value":false,"replaces_revision":1}]),
            json!([{"variable":"lifetimes.person","profile":"ann","revision":1}]))).unwrap_or_else(|e| panic!("{how}: {e}"));
        assert_eq!(read(&store, Some("ann")), [
            row("lifetimes.run.person", "cas.bar.right", "ann", 1, json!(true)),
            row("lifetimes.run.world", "", "", 2, json!(false))], "{how}");
    }
}

#[test]
fn a_refused_value_writes_nothing() {
    let mut store = holding();
    let before = store.clone();
    let refused = apply(&mut store, &change(1, json!([
        {"variable":"lifetimes.person","profile":"cat","value":true,"replaces_revision":null},
        {"variable":"lifetimes.run.device","value":true,"replaces_revision":null}]), json!([])));
    assert!(refused.as_ref().is_err_and(|e| e.contains("R_LASTING_LIFETIME")), "{refused:?}");
    assert_eq!(store, before, "the valid entry beside it isn't written either");
}

#[test]
fn undo_refuses_a_change_set_with_lasting_values() {
    let mut store = holding();
    let undone = undo_change_set(&mut store, 1, &Maker::person("ann"), &mut NoMeter);
    assert!(undone.as_ref().is_err_and(|e| e.contains("lasting values")), "{undone:?}");
}

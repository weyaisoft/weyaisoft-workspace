// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 IMP-0025 TST-0031
//! Goal 24c (REQ-0046): the store rolls capsules' definitions back to a revision as one checked change set, working each
//! definition out from its log and adding the capsules a rollback would otherwise break a reference of: one still naming
//! a capsule that would be gone, and one a definition put back names that is gone now. What the log can't account for,
//! and anything the check refuses, refuses the whole rollback with nothing written.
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
fn body(store: &MemoryStore, id: &str) -> Option<Value> { store.capsules.get(id).map(|row| serde_json::from_str(&row.body).unwrap()) }
/// No logic, ports, wires, bindings, flow, machine or verdict that would need their own ends.
fn plain(v: &Value) -> bool { ["logic", "ports", "wires", "bindings", "flow", "machine", "verdict"].iter().all(|f| v.get(*f).is_none()) }
/// A baseline capsule homed in another, the pair cloned as spec.room and spec.child homed in it.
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
/// A change set by `person` with these puts, deletes and values, at the store's current revision.
fn change(store: &MemoryStore, person: &str, put: Value, delete: Value, set: Value) -> Value {
    json!({"schema":"capsuleer/change-set@1","id":format!("spec.{}", store.metadata.revision),"made_by":{"kind":"person","id":person},
        "intent":"Spec change","base_world_revision":store.metadata.revision,"check_only":false,"put":put,"delete":delete,
        "text":{},"state":[],"set":set,"reset":[]})
}
fn save(store: &mut MemoryStore, put: Value, delete: Value) -> u64 {
    let set = change(store, "mia", put, delete, json!([]));
    apply_change_set(store, "spec", &set.to_string(), &mut NoMeter).unwrap_or_else(|e| panic!("saved: {e}"));
    store.metadata.revision
}
/// The app's part of a rollback: its maker, intent and values, with no puts or deletes.
fn values(store: &MemoryStore, set: Value) -> String { change(store, "mia", json!([]), json!([]), set).to_string() }
fn plan(store: &mut MemoryStore, revision: u64, capsules: &[&str]) -> RollbackPlan {
    let text = values(store, json!([]));
    let ids: Vec<String> = capsules.iter().map(|c| c.to_string()).collect();
    let before = store.clone();
    let plan = rollback(store, revision, &ids, &text, true, &mut NoMeter).unwrap_or_else(|e| panic!("planned: {e}"));
    assert!(*store == before, "a plan writes nothing");
    plan
}
/// Saves a rollback of one capsule to `revision`.
fn roll(store: &mut MemoryStore, revision: u64, capsule: &str) {
    let text = values(store, json!([]));
    rollback(store, revision, &[capsule.to_string()], &text, false, &mut NoMeter).unwrap_or_else(|e| panic!("rolled back: {e}"));
}
fn refusals(report: &Value) -> String {
    report["refusals"].as_array().unwrap().iter().map(|d| format!("{} {}", d["code"].as_str().unwrap_or(""), d["message"].as_str().unwrap_or(""))).collect::<Vec<_>>().join("; ")
}
fn chosen(plan: &RollbackPlan) -> Vec<(String, &'static str, Option<(String, String, &'static str)>)> {
    plan.chosen.iter().map(|c| (c.id.clone(), c.then, c.added_by.as_ref().map(|b| (b.capsule.clone(), b.field.clone(), b.side)))).collect()
}
/// A rollback refused with `reason`, the store (its log included) left exactly as it was.
fn refused(store: &mut MemoryStore, revision: u64, capsules: &[&str], text: &str, reason: &str) {
    let before = store.clone();
    let ids: Vec<String> = capsules.iter().map(|c| c.to_string()).collect();
    let error = rollback(store, revision, &ids, text, false, &mut NoMeter).unwrap_err();
    assert!(error.contains(reason), "{error}");
    assert!(*store == before, "a refused rollback writes nothing");
}

#[test]
fn a_capsule_new_since_goes_and_takes_the_capsules_still_naming_it() {
    let mut store = loaded();
    let start = store.metadata.revision;
    let (room, child) = pair(&store);
    save(&mut store, json!([{"capsule":room,"replaces_revision":null}]), json!([]));
    let homed = save(&mut store, json!([{"capsule":child,"replaces_revision":null}]), json!([]));
    // Rolling back only the child removes it alone; nothing names it.
    let only = plan(&mut store, start, &["spec.child"]);
    assert_eq!(chosen(&only), vec![("spec.child".into(), "absent", None)]);
    assert_eq!(refusals(&only.report), "", "checked whole and accepted");
    assert_eq!(only.listed.iter().map(|c| (c.id.as_str(), c.now, c.then)).collect::<Vec<_>>(), vec![("spec.child", true, "absent"), ("spec.room", true, "absent")]);
    // Rolling back the room would leave the child homed in nothing: the child is added, naming the field.
    let room_back = plan(&mut store, start, &["spec.room"]);
    assert_eq!(chosen(&room_back), vec![("spec.room".into(), "absent", None),
        ("spec.child".into(), "absent", Some(("spec.room".into(), "home.capsule".into(), "refers")))]);
    assert_eq!(refusals(&room_back.report), "");
    // Saved, it is one new revision by the person that deletes both and leaves everything else as it was.
    let before = store.clone();
    roll(&mut store, start, "spec.room");
    assert_eq!(store.metadata.revision, homed + 1);
    assert!(body(&store, "spec.room").is_none() && body(&store, "spec.child").is_none());
    let others = |s: &MemoryStore| s.capsules.iter().filter(|(id, _)| !id.starts_with("spec.")).map(|(id, row)| (id.clone(), row.body.clone())).collect::<Vec<_>>();
    assert_eq!(others(&store), others(&before), "the rest untouched");
    let logged = &store.log[&store.metadata.revision];
    assert_eq!(serde_json::from_str::<Value>(&logged.made_by).unwrap(), json!({"kind":"person","id":"mia"}));
    let saved: Value = serde_json::from_str(&logged.change_set).unwrap();
    assert_eq!(saved["delete"].as_array().unwrap().iter().map(|d| d["id"].as_str().unwrap()).collect::<Vec<_>>(), vec!["spec.room", "spec.child"]);
    assert!(saved["put"].as_array().unwrap().is_empty() && saved["check_only"] == false);
}

/// BRN-0147: Roll back to here puts back what an agent's change sets put or deleted, as the person rolling back, like
/// anyone else's: the store lists capsules by what the log holds, never by who changed them.
#[test]
fn an_agents_capsule_changes_are_listed_and_rolled_back_by_a_person() {
    let mut store = loaded();
    let start = store.metadata.revision;
    let (room, _) = pair(&store);
    let mut agent = change(&store, "mia", json!([{"capsule":room,"replaces_revision":null}]), json!([]), json!([]));
    agent["made_by"] = json!({"kind":"agent","id":"claude"});
    apply_change_set(&mut store, "agent", &agent.to_string(), &mut NoMeter).unwrap();
    let listed = plan(&mut store, start, &[]);
    assert_eq!(listed.listed.iter().map(|c| (c.id.as_str(), c.now, c.then)).collect::<Vec<_>>(), vec![("spec.room", true, "absent")]);
    roll(&mut store, start, "spec.room");
    assert!(body(&store, "spec.room").is_none());
    let logged = &store.log[&store.metadata.revision];
    assert_eq!(serde_json::from_str::<Value>(&logged.made_by).unwrap(), json!({"kind":"person","id":"mia"}));
}

#[test]
fn a_definition_put_back_takes_what_it_names_and_keeps_the_revision_rule() {
    let mut store = loaded();
    let (room, child) = pair(&store);
    save(&mut store, json!([{"capsule":room.clone(),"replaces_revision":null}]), json!([]));
    let both = save(&mut store, json!([{"capsule":child.clone(),"replaces_revision":null}]), json!([]));
    // The room's intent changes, then a rollback to `both` puts it back with its revision one past the stored one.
    let mut edited = room.clone();
    edited["text"]["intent"] = json!("Edited since");
    edited["revision"] = json!(2);
    save(&mut store, json!([{"capsule":edited,"replaces_revision":1}]), json!([]));
    let back = plan(&mut store, both, &["spec.room"]);
    assert_eq!(chosen(&back), vec![("spec.room".into(), "present", None)]);
    roll(&mut store, both, "spec.room");
    let now = body(&store, "spec.room").unwrap();
    assert_eq!((now["text"]["intent"].clone(), now["revision"].clone()), (room["text"]["intent"].clone(), json!(3)));
    // Back as it was then, the room isn't listed as changed since, though a later change set touched it.
    assert!(plan(&mut store, both, &[]).listed.is_empty());
    // Both deleted together; rolling back the child alone to `both` needs its home back, so the room is added and restored.
    save(&mut store, json!([]), json!([{"id":"spec.child","revision":1},{"id":"spec.room","revision":3}]));
    let needed = plan(&mut store, both, &["spec.child"]);
    assert_eq!(chosen(&needed), vec![("spec.child".into(), "present", None),
        ("spec.room".into(), "present", Some(("spec.child".into(), "home.capsule".into(), "needed")))]);
    assert_eq!(refusals(&needed.report), "");
    roll(&mut store, both, "spec.child");
    assert_eq!(body(&store, "spec.child").unwrap(), child, "put back new as it was then");
    assert_eq!(body(&store, "spec.room").unwrap(), room);
    // Asking for what already holds its definition then is refused: nothing to roll back.
    let now = store.metadata.revision;
    let text = values(&store, json!([]));
    refused(&mut store, now, &["spec.room"], &text, "Nothing chosen differs from revision");
}

#[test]
fn what_the_log_cannot_account_for_or_the_check_refuses_refuses_the_whole_rollback() {
    let mut store = loaded();
    let start = store.metadata.revision;
    let (room, _) = pair(&store);
    // The room's home, a baseline capsule edited since, was written before the log began: its definition then isn't known.
    let host = room["home"]["capsule"].as_str().unwrap().to_string();
    let mut edited = body(&store, &host).unwrap();
    let stored = edited["revision"].as_u64().unwrap();
    edited["text"]["intent"] = json!("Edited since the load");
    edited["revision"] = json!(stored + 1);
    save(&mut store, json!([{"capsule":edited,"replaces_revision":stored},{"capsule":room,"replaces_revision":null}]), json!([]));
    let unknown = plan(&mut store, start, &[host.as_str()]);
    assert_eq!(unknown.chosen[0].then, "unknown");
    let why = format!("{host} was last written before the log began, so its definition as of revision {start} isn't known");
    assert_eq!(unknown.chosen[0].reason.as_deref(), Some(why.as_str()));
    assert_eq!(refusals(&unknown.report), format!("R_ROLLBACK {why}"));
    assert!(unknown.listed.iter().any(|c| c.id == host && c.then == "unknown"));
    let text = values(&store, json!([]));
    refused(&mut store, start, &[host.as_str()], &text, &why);
    // A value the check refuses refuses the capsules with it: the plan names the reason, a save writes nothing.
    let bad = json!([{"value":{"schema":"capsuleer/setting-value@1","capsule":"spec.room","setting":"layout.width","scope":"shared",
        "value":10,"revision":5,"changed_ms":SAVED_MS,"changed_by":"mia"},"replaces_revision":4}]);
    let text = values(&store, bad);
    let checked = rollback(&mut store, start, &["spec.room".into()], &text, true, &mut NoMeter).unwrap();
    assert!(refusals(&checked.report).contains("R_REPLACES_REVISION"), "{}", refusals(&checked.report));
    refused(&mut store, start, &["spec.room"], &text, "R_REPLACES_REVISION");
    // Outside the log, or a change set that isn't the app's part, is refused before anything is worked out.
    let now = store.metadata.revision;
    let text = values(&store, json!([]));
    refused(&mut store, now + 1, &["spec.room"], &text, &format!("Revision {} is outside the log; it can roll back to revisions {start} to {now}", now + 1));
    refused(&mut store, start, &["spec.room"], "[]", "is not a JSON object");
    let own = change(&store, "mia", json!([]), json!([{"id":"spec.room","revision":1}]), json!([])).to_string();
    refused(&mut store, start, &["spec.room"], &own, "carries its own puts or deletes");
    // With nothing chosen, the plan lists what changed since and checks nothing.
    let listing = plan(&mut store, start, &[]);
    assert!(listing.chosen.is_empty() && refusals(&listing.report).is_empty());
    // Saving with nothing chosen and no values is refused rather than writing nothing.
    refused(&mut store, start, &[], &text, &format!("Nothing is chosen to roll back to revision {start}"));
    assert_eq!(listing.listed.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), { let mut ids = vec![host.as_str(), "spec.room"]; ids.sort(); ids });
    // A log that begins later than the store's first save can't reach back before its own start.
    let mut renamed = room.clone();
    renamed["text"]["intent"] = json!("Renamed since the rollbacks were refused");
    renamed["revision"] = json!(2);
    let now = save(&mut store, json!([{"capsule":renamed,"replaces_revision":1}]), json!([]));
    let (dropped, _) = store.log.pop_first().unwrap();
    let text = values(&store, json!([]));
    refused(&mut store, dropped - 1, &["spec.room"], &text,
        &format!("Revision {} is outside the log; it can roll back to revisions {dropped} to {now}", dropped - 1));
}

#[test]
fn a_trace_put_back_is_stamped_with_the_revision_the_rollback_saves() {
    let mut store = loaded();
    let mut trace = store.capsules.values().map(|row| serde_json::from_str::<Value>(&row.body).unwrap())
        .find(|v| v["trace"].is_object()).expect("a baseline capsule with a trace");
    trace["id"] = json!("spec.trace");
    trace["revision"] = json!(1);
    trace["trace"]["world_revision"] = json!(store.metadata.revision + 1);
    let first = save(&mut store, json!([{"capsule":trace.clone(),"replaces_revision":null}]), json!([]));
    let mut edited = trace.clone();
    edited["text"]["intent"] = json!("Edited since");
    edited["revision"] = json!(2);
    edited["trace"]["world_revision"] = json!(first + 1);
    save(&mut store, json!([{"capsule":edited,"replaces_revision":1}]), json!([]));
    assert_eq!(plan(&mut store, first, &[]).listed.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), vec!["spec.trace"]);
    roll(&mut store, first, "spec.trace");
    let now = body(&store, "spec.trace").unwrap();
    assert_eq!((now["revision"].clone(), now["trace"]["world_revision"].clone()), (json!(3), json!(store.metadata.revision)));
    let unstamped = |mut v: Value| { v["revision"] = json!(0); v["trace"]["world_revision"] = json!(0); v };
    assert_eq!(unstamped(now), unstamped(trace), "otherwise as it was then");
    // Its trace stamped with a later revision, it is still back as it was then: not listed.
    assert!(plan(&mut store, first, &[]).listed.is_empty());
}

#[test]
fn a_capsule_deleted_and_put_back_by_rollbacks_follows_the_log() {
    let mut store = loaded();
    let start = store.metadata.revision;
    let (room, _) = pair(&store);
    let added = save(&mut store, json!([{"capsule":room.clone(),"replaces_revision":null}]), json!([]));
    roll(&mut store, start, "spec.room");
    let gone = store.metadata.revision;
    assert!(body(&store, "spec.room").is_none());
    roll(&mut store, added, "spec.room");
    assert_eq!(body(&store, "spec.room").unwrap(), room, "put back new, as it was");
    // As of the rollback that deleted it, it was absent; as of its first save, present and the same as now.
    assert_eq!(chosen(&plan(&mut store, gone, &["spec.room"])), vec![("spec.room".into(), "absent", None)]);
    assert!(plan(&mut store, added, &[]).listed.is_empty());
    roll(&mut store, gone, "spec.room");
    assert!(body(&store, "spec.room").is_none());
}

#[test]
fn a_capsule_whose_only_logged_change_is_a_delete_is_unknown_before_it() {
    let mut store = loaded();
    let (room, _) = pair(&store);
    let added = save(&mut store, json!([{"capsule":room,"replaces_revision":null}]), json!([]));
    save(&mut store, json!([]), json!([{"id":"spec.room","revision":1}]));
    // The log loses the save that added it: what it was before the delete isn't known, and saying so refuses.
    store.log.retain(|r, _| *r != added);
    let why = format!("spec.room was last written before the log began, so its definition as of revision {added} isn't known");
    let unknown = plan(&mut store, added, &["spec.room"]);
    assert_eq!((unknown.chosen[0].then, unknown.chosen[0].reason.as_deref()), ("unknown", Some(why.as_str())));
    let text = values(&store, json!([]));
    refused(&mut store, added, &["spec.room"], &text, &why);
}

#[test]
fn a_gap_in_the_log_refuses_a_rollback_on_either_side_of_it() {
    let mut store = loaded();
    let (room, _) = pair(&store);
    let added = save(&mut store, json!([{"capsule":room.clone(),"replaces_revision":null}]), json!([]));
    let mut edited = room.clone();
    for n in 2..=3 {
        edited["text"]["intent"] = json!(format!("Edited for the gap check, edit {n}"));
        edited["revision"] = json!(n);
        save(&mut store, json!([{"capsule":edited.clone(),"replaces_revision":n - 1}]), json!([]));
    }
    store.log.retain(|r, _| *r != added + 1);
    let text = values(&store, json!([]));
    // Before it, the later entries are incomplete; at or after it, the last entry that touched the room may be the one gone.
    for revision in [added, added + 1, added + 2] {
        refused(&mut store, revision, &["spec.room"], &text,
            &format!("The log has no entry for revision {}, so it can't work out definitions as of revision {revision}", added + 1));
    }
}

#[test]
fn a_store_restarted_after_a_full_check_deleted_capsules_takes_the_next_change() {
    let mut store = loaded();
    let start = store.metadata.revision;
    let (room, child) = pair(&store);
    save(&mut store, json!([{"capsule":room.clone(),"replaces_revision":null}]), json!([]));
    save(&mut store, json!([{"capsule":child,"replaces_revision":null}]), json!([]));
    // The rollback carries a value too, so the store checks it in full rather than incrementally.
    let width = json!([{"value":{"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width","scope":"personal",
        "person":"mia","value":321,"revision":1,"changed_ms":SAVED_MS,"changed_by":"mia"},"replaces_revision":null}]);
    let text = values(&store, width);
    rollback(&mut store, start, &["spec.room".into()], &text, false, &mut NoMeter).unwrap_or_else(|e| panic!("rolled back: {e}"));
    assert!(body(&store, "spec.room").is_none() && body(&store, "spec.child").is_none());
    // A restarted store (no module memory) saves the next change, and the checked state saved after the delete restores
    // as it is (a state that couldn't would be rebuilt from the rows instead).
    persist_checked_state(&mut store).unwrap();
    let mut restarted = store.clone();
    save(&mut restarted, json!([{"capsule":room,"replaces_revision":null}]), json!([]));
    assert!(body(&restarted, "spec.room").is_some());
    let mut binding = capsule_compiler::Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &embedded::WITH_EXAMPLES)
        .state_binding(store.metadata.revision);
    binding.catalogues = store.metadata.catalogues.clone();
    capsule_compiler::Session::restore_state(&store.checked.as_ref().unwrap().bytes, &binding).unwrap_or_else(|e| panic!("restored: {e}"));
}

#[test]
fn a_store_with_no_log_rolls_nothing_back() {
    let mut store = loaded();
    let now = store.metadata.revision;
    let text = values(&store, json!([]));
    refused(&mut store, now, &["spec.room"], &text, &format!("History holds no saved changes yet, so it can't roll back to revision {now}"));
}

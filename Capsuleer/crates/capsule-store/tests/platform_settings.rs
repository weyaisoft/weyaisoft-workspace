// trace: REQ-0010 ARC-0007 BRN-0161
//! REQ-0010 step 4, ARC-0007 point 7: a limit is changed by a change set that puts platform.settings (set_setting, from
//! the Settings page or the agent) through apply_change_set, where the compiler judges it. A value outside its range is
//! refused with the range; lowering a limit under what a capsule declares is refused naming that capsule; lowering it
//! under what the store keeps (a variable's kept value) is refused naming the app that keeps it. An accepted change is
//! logged with its maker and undone by Undo. Nothing refused is written.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};
use std::path::Path;

const SAVED_MS: u64 = 1795305600000;

fn package(path: &str) -> Value {
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages").join(path);
    serde_json::from_str(&std::fs::read_to_string(&file).unwrap_or_else(|e| panic!("{}: {e}", file.display()))).unwrap()
}
/// A blank world's app root holding a world variable, `blank.kept`, a list of whole numbers as long as data.list_items
/// allows (it names the limit), and declared lists `blank.held` of at most `declared` items. Neither declares its port:
/// a declared port naming a limit is refused today (issue 987), and the port comes from the op's value type.
fn kept(declared: u64) -> Vec<Value> {
    let variable = |id: &str, vt: Value, value: Value| json!({"schema":"capsuleer/capsule@1","id":id,"type":{"id":"variable","version":1},
        "revision":1,"owner":{"kind":"agent","id":"claude"},"origin":{"made_by":{"kind":"agent","id":"claude"},"created_ms":SAVED_MS},
        "text":{"title_key":"blank.app.title","intent":"A kept list in the platform settings tests.",
            "description":"A world variable whose kept value the platform settings tests size against data.list_items."},
        "home":{"capsule":"blank.app","host":"logic"},
        "logic":{"op":{"name":"variable","value_type":vt,"value":value,"lifetime":"world","audience":"shared"}}});
    let list = |max: Value| json!({"kind":"list","item":{"kind":"int","min":0,"max":9},"max_items":max});
    vec![variable("blank.kept", list(json!({"limit":"data.list_items"})), json!([])),
         variable("blank.held", list(json!(declared)), json!([]))]
}
/// The baseline, then a system seed: the blank app root, platform.settings from packages/platform and kept(2000).
fn loaded() -> MemoryStore { loaded_declaring(2000) }
fn loaded_declaring(declared: u64) -> MemoryStore {
    let baseline: Vec<(String, String)> = embedded::BASELINE.iter().map(|(n, t)| (n.to_string(), t.to_string())).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(baseline).to_string(), true).unwrap();
    store.clock_ms = SAVED_MS;
    let mut put: Vec<Value> = vec![package("blank/app.json"), package("platform/platform.settings.json")];
    put.extend(kept(declared));
    let mut text = package("blank/text.en-GB.json")["entries"].clone();
    text.as_object_mut().unwrap().extend(package("platform/text.en-GB.json")["entries"].as_object().unwrap().clone());
    let seed = json!({"schema":"capsuleer/change-set@1","id":"world.seed","made_by":{"kind":"system","id":"dev-store"},
        "intent":"Seed the world","base_world_revision":0,"check_only":false,
        "put":put.into_iter().map(|c| json!({"capsule":c,"replaces_revision":null})).collect::<Vec<_>>(),"delete":[],"text":{"en-GB":text}});
    apply_change_set(&mut store, "seed", &seed.to_string(), &mut NoMeter).unwrap();
    store
}
fn capsule(store: &MemoryStore, id: &str) -> Value {
    serde_json::from_str(&store.capsules[id].body).unwrap()
}
/// set_setting on platform.settings, as the agent's tool sends it: platform.settings put at its next revision with the
/// limit's value, made by the agent.
fn set_limit(store: &mut MemoryStore, setting: &str, value: Value) -> Result<String, String> {
    let mut settings = capsule(store, "platform.settings");
    let revision = settings["revision"].as_u64().unwrap();
    settings["revision"] = json!(revision + 1);
    settings["values"][setting] = value;
    let change = json!({"schema":"capsuleer/change-set@1","id":"agent.set_setting","made_by":{"kind":"agent","id":"claude"},
        "intent":format!("Set {setting}"),"base_world_revision":store.metadata.revision,"check_only":false,
        "put":[{"capsule":settings,"replaces_revision":revision}],"delete":[],"text":{}});
    apply_change_set(store, "agent", &change.to_string(), &mut NoMeter)
}
/// Keeps `n` items in blank.kept, made by a person.
fn keep(store: &mut MemoryStore, n: usize) {
    let change = json!({"schema":"capsuleer/change-set@1","id":"keep","made_by":{"kind":"person","id":"ann"},
        "intent":"Keep a list","base_world_revision":store.metadata.revision,"check_only":false,"put":[],"delete":[],"text":{},
        "lasting":[{"variable":"blank.kept","value":vec![1; n],"replaces_revision":null}]});
    apply_change_set(store, "keep", &change.to_string(), &mut NoMeter).unwrap();
}
fn messages(error: &str) -> String {
    let report: Value = serde_json::from_str(error).unwrap_or_else(|_| panic!("a refusal is a report: {error}"));
    report["refusals"].as_array().unwrap().iter()
        .map(|d| format!("{} {} {}", d["code"].as_str().unwrap(), d["capsule"].as_str().unwrap(), d["message"].as_str().unwrap()))
        .collect::<Vec<_>>().join("; ")
}
/// The change is refused with each of `reasons` in its report, and the store is left exactly as it was.
fn refused(store: &mut MemoryStore, setting: &str, value: Value, reasons: &[&str]) {
    let before = store.clone();
    let error = set_limit(store, setting, value).unwrap_err();
    let said = messages(&error);
    for reason in reasons { assert!(said.contains(reason), "{reason:?} in {said}"); }
    assert!(*store == before, "a refused change writes nothing");
}

#[test]
fn a_world_value_outside_its_range_is_refused_with_the_range() {
    let mut store = loaded();
    refused(&mut store, "data.list_items", json!(49642), &["T_VALUE platform.settings", "49642 is outside 1..49641"]);
    refused(&mut store, "logic.step_budget", json!(0), &["T_VALUE platform.settings", "0 is outside 1..198568"]);
    set_limit(&mut store, "data.list_items", json!(49641)).unwrap();
    assert_eq!(capsule(&store, "platform.settings")["values"]["data.list_items"], 49641);
}

#[test]
fn lowering_data_list_items_under_a_declared_list_is_refused_naming_the_capsule() {
    let mut store = loaded();
    refused(&mut store, "data.list_items", json!(1999), &["T_LIMIT blank.held", "data.list_items, which is 1999"]);
    set_limit(&mut store, "data.list_items", json!(2000)).unwrap();
}

#[test]
fn lowering_a_limit_under_kept_data_is_refused_naming_the_app() {
    // blank.held declares only 100 items, so only what blank.kept keeps stands in the way.
    let mut store = loaded_declaring(100);
    keep(&mut store, 600);
    // blank.kept names data.list_items, so its declaration follows the limit down; the 600 items it keeps don't.
    refused(&mut store, "data.list_items", json!(599), &["T_VALUE blank.kept", "blank.app"]);
    set_limit(&mut store, "data.list_items", json!(600)).unwrap();
    // The audit of the accepted world passes: what it keeps fits.
    store.run_audit(64).unwrap();
    assert_eq!(store_audit(&store).unwrap().status, "passed", "{:?}", store_audit(&store));
}

#[test]
fn the_agents_set_setting_changes_a_limit_and_undo_reverts_it() {
    let mut store = loaded();
    let before = store.metadata.revision;
    set_limit(&mut store, "data.list_items", json!(2100)).unwrap();
    let changed = store.metadata.revision;
    assert_eq!(changed, before + 1);
    assert_eq!(capsule(&store, "platform.settings")["values"]["data.list_items"], 2100);
    let entry = &history(&store, 1, None).unwrap()[0];
    assert_eq!((entry.revision, &entry.made_by), (changed, &Maker::agent("claude")));
    // The image the next run reads carries the world's value on platform.settings.
    emit_app_image(&mut store).unwrap();
    let image: Value = serde_json::from_str(&app_image(&store).unwrap().image).unwrap();
    assert_eq!(image["capsules"]["platform.settings"]["settings"]["data.list_items"]["layers"]["own"]["value"], 2100);
    // Undo, as History's row sends it for the person: the value the change replaced comes back.
    undo_change_set(&mut store, changed, &Maker::person("ann"), &mut NoMeter).unwrap();
    let settings = capsule(&store, "platform.settings");
    assert!(settings["values"].get("data.list_items").is_none(), "{settings}");
    assert_eq!(settings["revision"], 3);
}

/// A stored system value as a store loaded by a build before step 4 holds it: its own document and its setting row,
/// written in place, since this build's checks refuse such a row (A_LIMIT_PLACE).
fn hold_system_value(store: &mut MemoryStore, capsule: &str, setting: &str, value: i64, revision: u64) {
    let doc = json!({"schema":"capsuleer/setting-value@1","capsule":capsule,"setting":setting,"scope":"system","value":value,
        "revision":revision,"changed_ms":SAVED_MS,"changed_by":"owner"});
    let ordinal = store.metadata.next_document;
    store.metadata.next_document += 1;
    store.metadata.documents += 1;
    store.documents.insert(ordinal, Document { ordinal, name: format!("value-{capsule}-{setting}.json"), template: "null".into(), active: true });
    store.settings.insert(setting_id(&doc), SettingValue { id: setting_id(&doc), document: ordinal, capsule: capsule.into(),
        setting: setting.into(), scope: "system".into(), person: None, locale: None, revision, body: doc.to_string() });
}

#[test]
fn the_core_adoption_moves_stored_system_limit_values_into_platform_settings() {
    // ARC-0007 point 6: a store whose world lacks platform.settings and holds "*" rows for two limits beside the
    // examples' non-limit system value (logic.queue_policy).
    let baseline: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(n, t)| (n.to_string(), t.to_string())).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(baseline).to_string(), true).unwrap();
    assert!(!store.capsules.contains_key("platform.settings"));
    hold_system_value(&mut store, "*", "data.list_items", 2000, 1);
    hold_system_value(&mut store, "*", "logic.step_budget", 5000, 2);
    let before = store.metadata.revision;
    let outcome: Value = serde_json::from_str(&adopt_shipped_core(&mut store).unwrap()).unwrap();
    assert_eq!(outcome["moved"].as_array().map(Vec::len), Some(2), "{outcome}");
    // One system revision, logged as the system's, holds the move.
    assert_eq!(store.metadata.revision, before + 1);
    let entry = &history(&store, 1, None).unwrap()[0];
    assert_eq!(entry.made_by, Maker { kind: "system".into(), id: "capsuleer".into() });
    // platform.settings came from packages/platform with the values; no system limit row is left, the queue policy stays.
    let settings = capsule(&store, "platform.settings");
    assert_eq!(settings["values"], json!({"placement.shown": false, "data.list_items": 2000, "logic.step_budget": 5000}));
    assert!(!store.settings.values().any(|row| row.scope == "system" && row.setting != "logic.queue_policy"), "{:?}", store.settings.keys());
    assert!(store.settings.values().any(|row| row.setting == "logic.queue_policy"));
    assert!(store.text.values().any(|t| t.key == "platform.settings.title"));
    // The world the move left passes a change to platform.settings, and a second adoption moves nothing.
    let kept = set_limit(&mut store, "data.list_items", json!(2000));
    assert!(kept.is_ok(), "the moved values are a world the compiler accepts: {kept:?}");
    let again: Value = serde_json::from_str(&adopt_shipped_core(&mut store).unwrap()).unwrap();
    assert_eq!(again, json!({"adopted": false, "core": again["core"]}));
}

#[test]
fn a_moved_value_under_what_a_capsule_declares_refuses_the_adoption_and_writes_nothing() {
    // The examples' harness.positions (agent-tools.json) declares 1,000 items; a "*" row of 900 can't become the world's
    // value. (folders.json's binder.files names data.folder_files since catalogue 16 widened it.)
    let baseline: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(n, t)| (n.to_string(), t.to_string())).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(baseline).to_string(), true).unwrap();
    hold_system_value(&mut store, "*", "data.list_items", 900, 1);
    let before = store.clone();
    let error = adopt_shipped_core(&mut store).unwrap_err();
    assert!(error.contains("T_LIMIT") && error.contains("harness.positions") && error.contains("which is 900"), "{error}");
    assert!(store == before, "a refused move writes nothing");
}

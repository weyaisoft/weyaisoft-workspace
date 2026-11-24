// trace: BRN-0026 REQ-0047 REQ-0048 ARC-0022 TST-0032
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
//! Goal 25c (REQ-0048): a saved command's effects wait in the store as approval requests, tied to the revision its change
//! set made and saved in the same transaction; each settles once, by its own profile, as done, failed or refused; one
//! left past its request lifetime reads as expired and can no longer be settled; and they are read only by their profile.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

const SAVED_MS: u64 = 1793950000000;
const HOUR: u64 = 3_600_000;

fn loaded() -> MemoryStore {
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(name, text)| (name.to_string(), text.to_string())).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store.clock_ms = SAVED_MS;
    store
}
/// mia's command setting her own layout width on rooms.main to `value`, replacing her stored revision `replaces`, as a
/// change set at the store's current revision.
fn command(store: &MemoryStore, value: u64, replaces: Option<u64>) -> String {
    let width = json!({"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width","scope":"personal",
        "person":"mia","value":value,"revision":replaces.unwrap_or(0) + 1,"changed_ms":SAVED_MS,"changed_by":"mia"});
    json!({"schema":"capsuleer/change-set@1","id":"command.mia","made_by":{"kind":"person","id":"mia"},
        "intent":"Command: rooms.main set setting layout.width","base_world_revision":store.metadata.revision,"check_only":false,
        "put":[],"delete":[],"text":{},"state":[],"set":[{"value":width,"replaces_revision":replaces}],"reset":[]}).to_string()
}
fn notify() -> String { json!([{"effect":"notify","ports":{"to":"mia","message":"cas.command.saved"}}]).to_string() }
fn save(store: &mut MemoryStore, value: u64, replaces: Option<u64>) {
    let change = command(store, value, replaces);
    apply_command(store, "command", &change, "mia", &notify(), &mut NoMeter).unwrap();
}
fn states(store: &MemoryStore, since_ms: u64) -> Vec<(u64, String, u64, String)> {
    effect_requests(store, "mia", since_ms).into_iter().map(|r| (r.id, r.state, r.ended_ms, r.reason)).collect()
}

#[test]
fn a_saved_commands_effects_wait_for_approval_tied_to_its_revision() {
    let mut store = loaded();
    let before = store.metadata.revision;
    save(&mut store, 320, None);
    assert_eq!(store.metadata.revision, before + 1);
    let rows = effect_requests(&store, "mia", 0);
    assert_eq!(rows.len(), 1);
    let row = &rows[0];
    assert_eq!((row.id, row.revision, row.effect.as_str(), row.state.as_str(), row.made_ms, row.expires_ms, row.ended_ms),
        (1, before + 1, "notify", "awaiting", SAVED_MS, SAVED_MS + HOUR, 0));
    assert_eq!(serde_json::from_str::<Value>(&row.ports).unwrap(), json!({"to":"mia","message":"cas.command.saved"}));
    // The change set is saved and logged as ever; another profile reads none of mia's requests.
    assert_eq!(store.log.get(&(before + 1)).map(|entry| entry.name.as_str()), Some("command"));
    assert!(effect_requests(&store, "owner", 0).is_empty());
    // A command with no effects saves as a change set alone.
    let change = command(&store, 330, Some(1));
    apply_command(&mut store, "command", &change, "mia", "[]", &mut NoMeter).unwrap();
    assert_eq!((store.metadata.revision, effect_requests(&store, "mia", 0).len()), (before + 2, 1));
    // A command that only names effects saves an empty change set, whose revision its requests are tied to.
    let bare = json!({"schema":"capsuleer/change-set@1","id":"command.mia","made_by":{"kind":"person","id":"mia"},
        "intent":"Command: notify","base_world_revision":store.metadata.revision,"check_only":false,
        "put":[],"delete":[],"text":{},"state":[],"set":[],"reset":[]}).to_string();
    apply_command(&mut store, "command", &bare, "mia", &notify(), &mut NoMeter).unwrap();
    assert_eq!(store.metadata.revision, before + 3);
    assert_eq!(effect_requests(&store, "mia", 0).last().map(|r| r.revision), Some(before + 3));
}

#[test]
fn a_refused_request_or_change_set_saves_neither() {
    let mut store = loaded();
    let before = store.clone();
    let change = command(&store, 320, None);
    for (requests, why) in [
        (r#"[{"effect":"retokenise","ports":{"capsule":"rooms.main"}}]"#, "is not an effect a command can request"),
        (r#"[{"effect":"notify","ports":{"to":"mia"}}]"#, "notify takes exactly its ports to, message"),
        (r#"[{"effect":"notify","ports":{"to":"mia","message":3}}]"#, "notify's message is not text"),
        (r#"[{"effect":"notify","ports":{"to":"","message":"cas.command.saved"}}]"#, "doesn't fit notify's to"),
        (r#"[{"effect":"open_capsule","ports":{"capsule":"rooms.nothing"}}]"#, "doesn't fit open_capsule's capsule"),
        (r#"[{"effect":"notify","ports":{"to":"mia","message":"x"},"extra":1}]"#, "is not {effect, ports}"),
        (r#"{"effect":"notify"}"#, "are a JSON array"),
    ] {
        let error = apply_command(&mut store, "command", &change, "mia", requests, &mut NoMeter).unwrap_err();
        assert!(error.contains(why), "{requests}: {error}");
        assert!(store == before, "{requests} wrote something");
    }
    assert!(apply_command(&mut store, "command", &change, "", &notify(), &mut NoMeter).unwrap_err().contains("need the profile"));
    // A change set the store refuses (it replaces a stored revision mia doesn't have) records no request either.
    let stale = command(&store, 320, Some(7));
    assert!(apply_command(&mut store, "command", &stale, "mia", &notify(), &mut NoMeter).is_err());
    assert!(effect_requests(&store, "mia", 0).is_empty());
    assert_eq!(store.metadata.revision, before.metadata.revision);
}

#[test]
fn a_request_settles_once_by_its_profile_and_reads_expired_after_its_lifetime() {
    let mut store = loaded();
    save(&mut store, 320, None);
    save(&mut store, 330, Some(1));
    save(&mut store, 340, Some(2));
    store.clock_ms = SAVED_MS + 1000;
    assert_eq!(settle_request(&mut store, 1, "owner", "done", ""), Err("\"owner\" has no effect request 1.".into()));
    assert_eq!(settle_request(&mut store, 1, "mia", "approved", ""), Err("An effect request settles as done, failed or refused, not \"approved\".".into()));
    assert_eq!(settle_request(&mut store, 1, "mia", "failed", ""), Err("A failed effect request names why it failed.".into()));
    assert_eq!(settle_request(&mut store, 1, "mia", "done", "why"), Err("A done effect request takes no reason.".into()));
    settle_request(&mut store, 1, "mia", "done", "").unwrap();
    settle_request(&mut store, 2, "mia", "failed", "The app has no notice area.").unwrap();
    assert_eq!(settle_request(&mut store, 1, "mia", "refused", ""), Err("Effect request 1 is already done.".into()));
    // Only a file save, settled done before it writes, may turn failed after; a command's effect that ran stays done.
    assert_eq!(settle_request(&mut store, 1, "mia", "failed", "it didn't"), Err("Effect request 1 is already done.".into()));
    let at = SAVED_MS + 1000;
    assert_eq!(states(&store, 0), vec![(1, "done".into(), at, String::new()), (2, "failed".into(), at, "The app has no notice area.".into()),
        (3, "awaiting".into(), 0, String::new())]);
    // Past its lifetime an awaiting request reads as expired, ended at its expiry, and can't be settled.
    store.clock_ms = SAVED_MS + HOUR + 1;
    assert_eq!(settle_request(&mut store, 3, "mia", "refused", ""), Err("Effect request 3 expired before it was settled.".into()));
    // An approval that comes too late fails closed too: done is refused, so the app runs nothing.
    assert_eq!(settle_request(&mut store, 3, "mia", "done", ""), Err("Effect request 3 expired before it was settled.".into()));
    assert_eq!(states(&store, 0)[2], (3, "expired".into(), SAVED_MS + HOUR, String::new()));
    // Those that ended before since_ms are left out; an awaiting one is always read.
    assert_eq!(states(&store, at + 1), vec![(3, "expired".into(), SAVED_MS + HOUR, String::new())]);
    assert!(states(&store, SAVED_MS + HOUR + 1).is_empty());
    store.clock_ms = SAVED_MS + 2000;
    assert_eq!(states(&store, at + 1), vec![(3, "awaiting".into(), 0, String::new())]);
}

/// Goal 28e: a script run's save_file waits as a request too, so it outlasts a restart. It makes no change set, so it
/// has revision 0; only a files effect with a request lifetime can be asked this way, and its file must be a handle that
/// fits: exactly its fields, a size in range and a 64-digit lowercase hex hash.
#[test]
fn a_runs_file_save_waits_for_approval_without_a_change_set() {
    let mut store = loaded();
    let revision = store.metadata.revision;
    let file = json!({"name":"expenses.csv","type":"text/csv","size":42,"hash":"a".repeat(64)});
    let ids = request_effects(&mut store, "mia", &json!([{"effect":"save_file","ports":{"file":file}}]).to_string()).unwrap();
    assert_eq!(ids, vec![1]);
    assert_eq!(store.metadata.revision, revision, "a run's request saves no change set");
    let row = &effect_requests(&store, "mia", 0)[0];
    assert_eq!((row.revision, row.effect.as_str(), row.state.as_str(), row.expires_ms), (0, "save_file", "awaiting", SAVED_MS + HOUR));
    assert_eq!(serde_json::from_str::<Value>(&row.ports).unwrap(), json!({"file":file}));
    settle_request(&mut store, 1, "mia", "done", "").unwrap();
    // The app settles a save done before it writes; a write that then fails turns it failed, with why, past its lifetime
    // too, and only once.
    store.clock_ms = SAVED_MS + HOUR + 1;
    assert_eq!(settle_request(&mut store, 1, "mia", "refused", ""), Err("Effect request 1 is already done.".into()));
    settle_request(&mut store, 1, "mia", "failed", "The disk is full.").unwrap();
    assert_eq!(states(&store, 0), vec![(1, "failed".into(), SAVED_MS + HOUR + 1, "The disk is full.".into())]);
    assert_eq!(settle_request(&mut store, 1, "mia", "failed", "again"), Err("Effect request 1 is already failed.".into()));
    for (requests, why) in [
        (json!([{"effect":"notify","ports":{"to":"mia","message":"cas.command.saved"}}]), "is not an effect a run can ask approval for"),
        (json!([{"effect":"open_file","ports":{"capsule":"rooms.main","accept":".csv"}}]), "is not an effect a run can ask approval for"),
        (json!([{"effect":"save_file","ports":{}}]), "takes exactly its ports"),
        (json!([{"effect":"save_file","ports":{"file":{"name":"a.csv","type":"text/csv","size":42,"hash":"A".repeat(64)}}}]), "doesn't fit"),
        (json!([{"effect":"save_file","ports":{"file":{"name":"a.csv","type":"text/csv","size":-1,"hash":"a".repeat(64)}}}]), "doesn't fit"),
        // Core 35 names the size's ceiling data.file_bytes (REQ-0010); one past its default (1,120,748) is still refused.
        (json!([{"effect":"save_file","ports":{"file":{"name":"a.csv","type":"text/csv","size":1_120_749,"hash":"a".repeat(64)}}}]), "doesn't fit"),
        (json!([{"effect":"save_file","ports":{"file":{"name":"a.csv","size":1,"hash":"a".repeat(64)}}}]), "doesn't fit"),
        (json!([{"effect":"save_file","ports":{"file":{"name":"a.csv","type":"text/csv","size":1,"hash":"a".repeat(64),"path":"C:/x"}}}]), "doesn't fit"),
        (json!([]), "at least one"),
    ] {
        let refused = request_effects(&mut store, "mia", &requests.to_string()).unwrap_err();
        assert!(refused.contains(why), "{requests}: {refused}");
    }
    assert_eq!(effect_requests(&store, "mia", 0).len(), 1, "a refused request keeps nothing");
    assert!(request_effects(&mut store, "", &json!([{"effect":"save_file","ports":{"file":file}}]).to_string()).is_err());
}

/// BRN-0141: a run's save into a granted folder waits as a request too, naming the folder's group capsule, which must be
/// a capsule the store holds; settled done before the app writes, it may still turn failed with why.
#[test]
fn a_runs_folder_save_waits_for_approval_naming_a_capsule_the_store_holds() {
    let mut store = loaded();
    let file = json!({"name":"listing.csv","type":"text/csv","size":42,"hash":"b".repeat(64)});
    let refused = request_effects(&mut store, "mia", &json!([{"effect":"save_to_folder","ports":{"folder":"nowhere.shelf","file":file}}]).to_string()).unwrap_err();
    assert!(refused.contains("doesn't fit save_to_folder's folder"), "{refused}");
    let ids = request_effects(&mut store, "mia", &json!([{"effect":"save_to_folder","ports":{"folder":"binder.shelf","file":file}}]).to_string()).unwrap();
    let row = &effect_requests(&store, "mia", 0)[0];
    assert_eq!((ids, row.revision, row.effect.as_str(), row.state.as_str()), (vec![1], 0, "save_to_folder", "awaiting"));
    settle_request(&mut store, 1, "mia", "done", "").unwrap();
    settle_request(&mut store, 1, "mia", "failed", "the browser was not allowed to change the folder").unwrap();
    assert_eq!(states(&store, 0), vec![(1, "failed".into(), SAVED_MS, "the browser was not allowed to change the folder".into())]);
}

/// REQ-0013: a run's outside call waits as a request too, its ports each of its type: a method from the choice, the
/// address, headers as name and value pairs or absent, a body or absent, and a secret only as a secret capsule's handle,
/// never a value. The handler settles it done before it calls, and failed after that when the call couldn't be made. A
/// command can't ask for an effect that gives an answer, which only a script's step takes.
#[test]
fn a_runs_outside_call_waits_for_approval_with_a_secret_only_as_its_handle() {
    let mut store = loaded();
    let revision = store.metadata.revision;
    let handle = json!({"secret":{"capsule":"vault.report.token","revision":1}});
    let ports = json!({"method":"post","address":"https://weather.example/today","headers":[{"name":"accept","value":"text/plain"}],
        "body":null,"secret":handle,"secret_header":"x-api-key"});
    let ids = request_effects(&mut store, "mia", &json!([{"effect":"call_web_with_secret","ports":ports}]).to_string()).unwrap();
    assert_eq!(ids, vec![1]);
    assert_eq!(store.metadata.revision, revision, "a run's request saves no change set");
    let row = &effect_requests(&store, "mia", 0)[0];
    assert_eq!((row.revision, row.effect.as_str(), row.state.as_str(), row.expires_ms), (0, "call_web_with_secret", "awaiting", SAVED_MS + HOUR));
    assert_eq!(serde_json::from_str::<Value>(&row.ports).unwrap(), ports);
    settle_request(&mut store, 1, "mia", "done", "").unwrap();
    settle_request(&mut store, 1, "mia", "failed", "connection refused").unwrap();
    assert_eq!(states(&store, 0), vec![(1, "failed".into(), SAVED_MS, "connection refused".into())]);
    let plain = json!({"method":"get","address":"https://weather.example/today","headers":null,"body":null});
    request_effects(&mut store, "mia", &json!([{"effect":"call_web","ports":plain}]).to_string()).unwrap();
    let with = |key: &str, value: Value| { let mut p = ports.clone(); p[key] = value; json!([{"effect":"call_web_with_secret","ports":p}]) };
    for (requests, why) in [
        (with("method", json!("fetch")), "doesn't fit call_web_with_secret's method"),
        (with("secret", json!("the value itself")), "doesn't fit call_web_with_secret's secret"),
        (with("secret", json!({"secret":{"capsule":"rooms.main","revision":1}})), "doesn't fit call_web_with_secret's secret"),
        (with("secret", json!({"secret":{"capsule":"vault.report.token","revision":1},"value":"x"})), "doesn't fit call_web_with_secret's secret"),
        (with("headers", json!([{"name":"accept"}])), "doesn't fit call_web_with_secret's headers"),
        (json!([{"effect":"call_web","ports":ports}]), "takes exactly its ports"),
    ] {
        let refused = request_effects(&mut store, "mia", &requests.to_string()).unwrap_err();
        assert!(refused.contains(why), "{requests}: {refused}");
    }
    let change = command(&store, 320, None);
    let asked = json!([{"effect":"call_web","ports":{"method":"get","address":"https://weather.example/today","headers":"","body":""}}]).to_string();
    let refused = apply_command(&mut store, "command", &change, "mia", &asked, &mut NoMeter).unwrap_err();
    assert!(refused.contains("is not an effect a command can request"), "{refused}");
}

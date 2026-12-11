// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 TST-0030
//! Goal 24e (REQ-0045): the store keeps a capsule's live state for a profile - its resolved state, box and signals - as
//! the app records it, within the retention the app resolves for that capsule; answers what held at a time, or names the
//! range its history covers; never returns one profile's history to another; and never holds a secret value.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

const START_MS: u64 = 1793950000000;
const NOTE: &str = "rooms.main";

fn loaded() -> MemoryStore {
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(name, text)| (name.to_string(), text.to_string())).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store.clock_ms = START_MS;
    store
}
fn record(x: f64) -> String {
    json!({"state":{"layout.width":320},"box":{"x":x,"y":40,"width":200,"height":80},"signals":{"moved":x != 10.0}}).to_string()
}
fn person() -> String { json!({"keep":"person"}).to_string() }
/// Records the note at x for `profile` at `at` ms after the start.
fn at(store: &mut MemoryStore, profile: &str, x: f64, at: u64, retention: &str) -> Result<Option<u64>, String> {
    store.clock_ms = START_MS + at;
    record_live_state(store, profile, NOTE, &record(x), retention, false)
}
/// Records the note at x as the first record a newly opened app sends.
fn fresh_at(store: &mut MemoryStore, x: f64, at: u64) -> Result<Option<u64>, String> {
    store.clock_ms = START_MS + at;
    record_live_state(store, "owner", NOTE, &record(x), &person(), true)
}
fn x_of(row: &LiveRecord) -> f64 { serde_json::from_str::<Value>(&row.bounds).unwrap()["x"].as_f64().unwrap() }

#[test]
fn an_as_of_query_returns_the_state_that_held_and_a_time_outside_names_the_range() {
    let mut store = loaded();
    assert_eq!(at(&mut store, "owner", 10.0, 0, &person()), Ok(Some(1)));
    // The same state, box and signals again adds nothing.
    assert_eq!(at(&mut store, "owner", 10.0, 500, &person()), Ok(None));
    assert_eq!(at(&mut store, "owner", 60.0, 1000, &person()), Ok(Some(2)));
    assert_eq!(at(&mut store, "owner", 90.0, 2000, &person()), Ok(Some(3)));
    for (time, x) in [(0, 10.0), (999, 10.0), (1000, 60.0), (1500, 60.0), (2000, 90.0)] {
        let held = live_history_as_of(&store, NOTE, START_MS + time, "owner").unwrap();
        assert_eq!(x_of(&held), x, "at {time}");
        assert_eq!(serde_json::from_str::<Value>(&held.state).unwrap(), json!({"layout.width":320}));
    }
    let range = format!("its live history covers {} to {} (milliseconds since 1970)", START_MS, START_MS + 2000);
    assert_eq!(live_history_as_of(&store, NOTE, START_MS - 1, "owner"),
        Err(format!("Time {} is before {NOTE}'s live history began; {range}", START_MS - 1)));
    assert_eq!(live_history_as_of(&store, NOTE, START_MS + 2001, "owner"),
        Err(format!("Time {} is after {NOTE}'s last live-state record; {range}", START_MS + 2001)));
    assert!(live_history_as_of(&store, "cas.app", START_MS, "owner").unwrap_err().contains("cas.app has no live history for owner"));
    // The same record again adds none but moves the coverage on: the last state is known to hold up to then.
    assert_eq!(at(&mut store, "owner", 90.0, 2500, &person()), Ok(None));
    assert_eq!(store.live.len(), 3);
    assert_eq!(x_of(&live_history_as_of(&store, NOTE, START_MS + 2400, "owner").unwrap()), 90.0);
    assert_eq!(x_of(&live_history_as_of(&store, NOTE, START_MS + 2500, "owner").unwrap()), 90.0);
    assert_eq!(live_history_as_of(&store, NOTE, START_MS + 2501, "owner"),
        Err(format!("Time {} is after {NOTE}'s last live-state record; its live history covers {} to {} (milliseconds since 1970)",
            START_MS + 2501, START_MS, START_MS + 2500)));
}

#[test]
fn a_reopened_app_never_stretches_the_record_from_before_it_closed() {
    let mut store = loaded();
    assert_eq!(fresh_at(&mut store, 10.0, 0), Ok(Some(1)));
    assert_eq!(at(&mut store, "owner", 10.0, 500, &person()), Ok(None));
    // The app closed at 500 and opened again at 3000 showing the same state: a fresh record is added, the first left alone.
    assert_eq!(fresh_at(&mut store, 10.0, 3000), Ok(Some(2)));
    assert_eq!(store.live.len(), 2);
    assert_eq!(x_of(&live_history_as_of(&store, NOTE, START_MS + 500, "owner").unwrap()), 10.0);
    let range = format!("its live history covers {} to {} (milliseconds since 1970)", START_MS, START_MS + 3000);
    assert_eq!(live_history_as_of(&store, NOTE, START_MS + 1000, "owner"),
        Err(format!("Time {} is in a gap in {NOTE}'s live history, from {} to {}, when the app wasn't showing it; {range}",
            START_MS + 1000, START_MS + 500, START_MS + 3000)));
    assert_eq!(live_history_as_of(&store, NOTE, START_MS + 3000, "owner").unwrap().seq, 2);
    // A change while the app stays open holds the last record up to the change, so no gap opens before it.
    assert_eq!(at(&mut store, "owner", 60.0, 4000, &person()), Ok(Some(3)));
    assert_eq!(live_history_as_of(&store, NOTE, START_MS + 3999, "owner").unwrap().seq, 2);
    assert_eq!(x_of(&live_history_as_of(&store, NOTE, START_MS + 4000, "owner").unwrap()), 60.0);
    // A fresh record that differs leaves the last record's coverage as it was too.
    assert_eq!(fresh_at(&mut store, 90.0, 9000), Ok(Some(4)));
    assert!(live_history_as_of(&store, NOTE, START_MS + 4001, "owner").unwrap_err().contains(&format!("from {} to {}", START_MS + 4000, START_MS + 9000)));
}

#[test]
fn one_profiles_history_is_not_readable_by_another() {
    let mut store = loaded();
    at(&mut store, "owner", 10.0, 0, &person()).unwrap();
    at(&mut store, "mia", 70.0, 100, &person()).unwrap();
    assert_eq!(x_of(&live_history_as_of(&store, NOTE, START_MS, "owner").unwrap()), 10.0);
    assert_eq!(x_of(&live_history_as_of(&store, NOTE, START_MS + 100, "mia").unwrap()), 70.0);
    assert!(live_history_as_of(&store, NOTE, START_MS, "ann").unwrap_err().contains("has no live history for ann"));
    // mia's record isn't owner's last, so his same record again adds nothing, and hers starts her own range.
    assert_eq!(at(&mut store, "owner", 10.0, 200, &person()), Ok(None));
    assert!(live_history_as_of(&store, NOTE, START_MS, "mia").unwrap_err().contains("before"));
}

#[test]
fn retention_limits_are_kept() {
    // A count keeps the newest records of that capsule for that profile only.
    let mut store = loaded();
    let count = json!({"keep":"count","count":2}).to_string();
    at(&mut store, "mia", 5.0, 0, &person()).unwrap();
    for (n, x) in [20.0, 30.0, 40.0, 50.0].into_iter().enumerate() { at(&mut store, "owner", x, n as u64 * 1000, &count).unwrap(); }
    let kept: Vec<f64> = store.live.values().filter(|r| r.profile == "owner").map(x_of).collect();
    assert_eq!(kept, [40.0, 50.0]);
    assert_eq!(store.live.values().filter(|r| r.profile == "mia").count(), 1);
    assert!(live_history_as_of(&store, NOTE, START_MS + 1000, "owner").unwrap_err().contains(&format!("covers {} to {}", START_MS + 2000, START_MS + 3000)));
    // A span lets go the times before now less the span: a record whose coverage (to the next record's time) ended
    // before then is dropped when the next record comes, and the history starts at now less the span.
    let mut store = loaded();
    let span = json!({"keep":"span","span_ms":1500}).to_string();
    for (x, time) in [(20.0, 0), (30.0, 1000), (40.0, 2000), (50.0, 3000)] { at(&mut store, "owner", x, time, &span).unwrap(); }
    let kept: Vec<(u64, f64)> = store.live.values().map(|r| (r.time_ms - START_MS, x_of(r))).collect();
    assert_eq!(kept, [(1000, 30.0), (2000, 40.0), (3000, 50.0)]);
    let covers = |from: u64, to: u64| format!("its live history covers {} to {} (milliseconds since 1970)", START_MS + from, START_MS + to);
    assert_eq!(x_of(&live_history_as_of(&store, NOTE, START_MS + 1500, "owner").unwrap()), 30.0);
    assert!(live_history_as_of(&store, NOTE, START_MS + 1499, "owner").unwrap_err().ends_with(&covers(1500, 3000)));
    // With no new record, a read later still lets those times go.
    store.clock_ms = START_MS + 4000;
    assert_eq!(live_history_as_of(&store, NOTE, START_MS + 2400, "owner"),
        Err(format!("Time {} is before {NOTE}'s live history began; {}", START_MS + 2400, covers(2500, 3000))));
    assert_eq!(x_of(&live_history_as_of(&store, NOTE, START_MS + 2500, "owner").unwrap()), 40.0);
    store.clock_ms = START_MS + 10000;
    assert!(live_history_as_of(&store, NOTE, START_MS + 3000, "owner").unwrap_err().contains("has no live history for owner"));
    // The same record again keeps the last one held up to now, and drops those the span let go.
    assert_eq!(at(&mut store, "owner", 50.0, 10000, &span), Ok(None));
    let kept: Vec<(u64, u64)> = store.live.values().map(|r| (r.time_ms - START_MS, r.held_ms - START_MS)).collect();
    assert_eq!(kept, [(3000, 10000)]);
    assert_eq!(x_of(&live_history_as_of(&store, NOTE, START_MS + 9000, "owner").unwrap()), 50.0);
    assert!(live_history_as_of(&store, NOTE, START_MS + 8499, "owner").unwrap_err().ends_with(&covers(8500, 10000)));
    // A count lowered since is kept on the next record, equal or not.
    let mut store = loaded();
    for (x, time) in [(20.0, 0), (30.0, 1000), (40.0, 2000)] { at(&mut store, "owner", x, time, &person()).unwrap(); }
    assert_eq!(at(&mut store, "owner", 40.0, 2500, &json!({"keep":"count","count":1}).to_string()), Ok(None));
    assert_eq!(store.live.values().map(x_of).collect::<Vec<_>>(), [40.0]);
    // Person keeps them all.
    let mut store = loaded();
    for (x, time) in [(20.0, 0), (30.0, 1000), (40.0, 2000)] { at(&mut store, "owner", x, time, &person()).unwrap(); }
    assert_eq!(store.live.len(), 3);
}

#[test]
fn a_secret_value_is_never_recorded_and_anything_malformed_is_refused() {
    let mut store = loaded();
    fn refused_by(store: &mut MemoryStore, capsule: &str, record: &str, retention: &str) -> String {
        let before = store.live.len();
        let reason = record_live_state(store, "owner", capsule, record, retention, false).unwrap_err();
        assert_eq!(store.live.len(), before, "{reason}");
        reason
    }
    assert_eq!(refused_by(&mut store, "observability.program.private", &record(10.0), &person()),
        "observability.program.private is a secret capsule, so its live state is never recorded");
    assert_eq!(refused_by(&mut store, "no.such", &record(10.0), &person()), "no.such is not a capsule in this world");
    assert!(refused_by(&mut store, NOTE, &json!({"state":{},"box":null}).to_string(), &person()).contains("is {state, box, signals}"));
    assert!(refused_by(&mut store, NOTE, &json!({"state":[],"box":null,"signals":{}}).to_string(), &person()).contains("state is an object"));
    assert!(refused_by(&mut store, NOTE, &json!({"state":{},"box":{"x":1,"y":2,"width":-1,"height":3},"signals":{}}).to_string(), &person()).contains("box is null or"));
    assert!(refused_by(&mut store, NOTE, &json!({"state":{},"box":null,"signals":{"hovered":true}}).to_string(), &person()).contains("signals map"));
    assert!(refused_by(&mut store, NOTE, "{", &person()).contains("is JSON"));
    assert_eq!(refused_by(&mut store, NOTE, &record(10.0), &json!({"keep":"session"}).to_string()), "A session or device history is kept in the app, never in the store");
    assert!(refused_by(&mut store, NOTE, &record(10.0), &json!({"keep":"count","count":0}).to_string()).contains("whole number from 1"));
    assert!(refused_by(&mut store, NOTE, &record(10.0), &json!({"keep":"span"}).to_string()).contains("names its span_ms"));
    assert!(refused_by(&mut store, NOTE, &record(10.0), &json!({"keep":"forever"}).to_string()).starts_with("A retention is"));
    // A setting the image marks confidential, or one with a value stored secret, is never recorded.
    store.image = Some(AppImage { singleton: 0, revision: 1, image: json!({"confidential_settings":["data.token"],"zz":1}).to_string() });
    let token = json!({"state":{"layout.width":320,"data.token":"abc"},"box":null,"signals":{}}).to_string();
    assert_eq!(refused_by(&mut store, NOTE, &token, &person()), "A live-state record never holds a secret value; leave out data.token");
    let mut secret = store.settings.values().next().expect("the baseline stores a value").clone();
    let body: Value = serde_json::from_str(&secret.body).unwrap();
    let mut body = body.as_object().unwrap().clone();
    body.insert("secret".into(), json!(true));
    secret.body = Value::Object(body).to_string();
    let setting = secret.setting.clone();
    store.settings.insert(secret.id.clone(), secret);
    let held = json!({"state":{ setting.clone(): 1 },"box":null,"signals":{}}).to_string();
    assert_eq!(refused_by(&mut store, NOTE, &held, &person()), format!("A live-state record never holds a secret value; leave out {setting}"));
}

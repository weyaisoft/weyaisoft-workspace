// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0024 REQ-0025 ARC-0014 IMP-0010 TST-0008
//! Goal 26b: the store gives a client the world it checks change sets against before sending them - only what that
//! reader may read - and the compiler's WebAssembly entry points, opened on it, give the store's own verdict.
use capsule_compiler_wasm::{advance, open, try_change_set, ACCEPTED, BAD_REQUEST, REFUSED};
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

const PANEL: (&str, &str) = ("lifetimes.panel", "person");

fn loaded() -> MemoryStore {
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(*embedded::WITH_EXAMPLES).to_string(), true).unwrap();
    store
}
fn change(base: u64) -> Value {
    json!({"schema":"capsuleer/change-set@1","id":"spec.client_world","made_by":{"kind":"person","id":"ann"},
        "intent":"A client's edit.","base_world_revision":base,"check_only":false,"put":[],"delete":[],"text":{},
        "set":[],"reset":[]})
}
fn state(base: u64, profile: &str, value: bool, replaces: Option<u64>) -> Value {
    let mut c = change(base);
    c["state"] = json!([{"capsule":PANEL.0,"field":PANEL.1,"profile":profile,"value":value,"replaces_revision":replaces}]);
    c
}
/// ann and ben each hold person state, beside the baseline's personal width for owner.
fn holding() -> MemoryStore {
    let mut store = loaded();
    let mut both = state(0, "ann", true, None);
    both["state"].as_array_mut().unwrap().push(json!({"capsule":PANEL.0,"field":PANEL.1,"profile":"ben","value":false,"replaces_revision":null}));
    apply_change_set(&mut store, "spec", &both.to_string(), &mut NoMeter).unwrap();
    store
}
fn world(store: &MemoryStore, profile: Option<&str>) -> Value {
    serde_json::from_str(&client_world(store, profile).unwrap()).unwrap()
}
fn personal_people(world: &Value) -> Vec<String> {
    world["documents"].as_array().unwrap().iter().filter_map(|pair| {
        let doc: Value = serde_json::from_str(pair[1].as_str().unwrap()).unwrap();
        (doc["schema"] == "capsuleer/setting-value@1" && doc["scope"] == "personal").then(|| doc["person"].as_str().unwrap().to_string())
    }).collect()
}
fn opened(store: &MemoryStore, profile: &str) -> (u8, String) {
    let mut request = world(store, Some(profile));
    request["schemas"] = json!(embedded::SCHEMAS);
    request["index"] = json!(embedded::INDEX);
    let (status, payload) = open(&serde_json::to_vec(&request).unwrap());
    (status, String::from_utf8(payload).unwrap())
}
/// A verdict as (accepted, each refusal's code and capsule), from a report or the store's refusal text.
fn verdict(accepted: bool, payload: &str) -> (bool, Vec<(String, String)>) {
    let report: Value = serde_json::from_str(payload).unwrap_or_else(|_| panic!("not a report: {payload}"));
    let mut refusals: Vec<(String, String)> = report["refusals"].as_array().unwrap().iter()
        .map(|d| (d["code"].as_str().unwrap().to_string(), d["capsule"].as_str().unwrap_or("").to_string())).collect();
    refusals.sort();
    (accepted, refusals)
}

#[test]
fn the_client_world_holds_only_what_its_reader_may_read() {
    let store = holding();
    let ann = world(&store, Some("ann"));
    assert_eq!(ann["world_revision"], 1);
    assert_eq!(personal_people(&ann), Vec::<String>::new(), "owner's personal width isn't ann's to read");
    assert_eq!(ann["person_state"], json!([{"capsule":PANEL.0,"field":PANEL.1,"profile":"ann","value":true,"revision":1}]));
    assert_eq!(personal_people(&world(&store, Some("owner"))), vec!["owner".to_string()]);
    assert_eq!(world(&store, Some("owner"))["person_state"], json!([]));
    let anonymous = world(&store, None);
    assert_eq!((personal_people(&anonymous), anonymous["person_state"].clone()), (vec![], json!([])));
    let documents = |w: &Value| w["documents"].as_array().unwrap().iter()
        .map(|pair| serde_json::from_str::<Value>(pair[1].as_str().unwrap()).unwrap()).collect::<Vec<Value>>();
    assert!(documents(&ann).iter().all(|d| d["schema"] != "capsuleer/change-set@1"), "the stored example change sets are proposals");
    assert!(documents(&ann).iter().any(|d| d["schema"] == "capsuleer/capsule@1"));
    assert_eq!(client_world(&MemoryStore::default(), Some("ann")), Err("world loading is not complete".into()));
}

#[test]
fn a_client_checks_a_change_set_as_the_store_will() {
    let store = holding();
    let (status, payload) = opened(&store, "ann");
    assert_eq!(status, ACCEPTED, "{}", &payload[..payload.len().min(1500)]);
    let mut unknown_type = change(1);
    let mut capsule: Value = serde_json::from_str(&store.capsules.values().find(|c| c.id.starts_with("rooms.")).unwrap().body).unwrap();
    capsule["type"]["id"] = json!("missing.type");
    unknown_type["put"] = json!([{"capsule":capsule,"replaces_revision":capsule["revision"]}]);
    let mut renamed = change(1);
    renamed["text"] = json!({"en-GB":{"capsule.rooms.main.title":"Main (client check)"}});
    let cases = [
        ("a renamed title", renamed),
        ("a capsule of an unknown type", unknown_type),
        ("ann's next state", state(1, "ann", false, Some(1))),
        ("ann's state without the revision it replaces", state(1, "ann", false, None)),
        ("an edit built on an older world", { let mut c = change(0); c["text"] = json!({"en-GB":{"capsule.rooms.main.title":"Old"}}); c }),
    ];
    let mut seen = (false, false);
    for (label, case) in cases {
        let text = case.to_string();
        let (status, payload) = try_change_set(&serde_json::to_vec(&json!({"name":"client","text":text})).unwrap());
        assert_ne!(status, BAD_REQUEST, "{label}: {}", String::from_utf8_lossy(&payload));
        let client = verdict(status == ACCEPTED, &String::from_utf8(payload).unwrap());
        let mut copy = store.clone();
        let stored = match apply_change_set(&mut copy, "client", &text, &mut NoMeter) { Ok(p) => verdict(true, &p), Err(p) => verdict(false, &p) };
        assert_eq!(client, stored, "{label}: the client's verdict is the store's");
        if client.0 { seen.0 = true } else { seen.1 = true }
        assert!(status == ACCEPTED || status == REFUSED);
    }
    assert_eq!(seen, (true, true), "the cases hold both verdicts");
    // The open world is left as it was: the accepted rename is still the next revision's to make.
    let mut renamed = change(1);
    renamed["text"] = json!({"en-GB":{"capsule.rooms.main.title":"Again"}});
    let (status, _) = try_change_set(&serde_json::to_vec(&json!({"name":"client","text":renamed.to_string()})).unwrap());
    assert_eq!(status, ACCEPTED);
}

#[test]
fn a_bad_open_holds_nothing_and_try_needs_an_open_world() {
    let store = holding();
    let (status, payload) = opened(&store, "ann");
    assert_eq!(status, ACCEPTED, "{}", &payload[..payload.len().min(1500)]);
    let (status, message) = open(b"{\"schemas\":[]}");
    assert_eq!(status, BAD_REQUEST, "{}", String::from_utf8_lossy(&message));
    let (status, message) = try_change_set(&serde_json::to_vec(&json!({"name":"client","text":change(1).to_string()})).unwrap());
    assert_eq!((status, String::from_utf8(message).unwrap()), (BAD_REQUEST, "no world is open; call capc_open first".to_string()));
    // A world the compiler refuses is reported, and nothing is held.
    let mut request = world(&store, Some("ann"));
    request["schemas"] = json!(embedded::SCHEMAS);
    request["index"] = json!(embedded::INDEX);
    request["documents"].as_array_mut().unwrap().push(json!(["broken.json", "{"]));
    assert_eq!(open(&serde_json::to_vec(&request).unwrap()).0, REFUSED);
    assert_eq!(try_change_set(&serde_json::to_vec(&json!({"name":"client","text":change(1).to_string()})).unwrap()).0, BAD_REQUEST);
}

fn named(text: &str) -> Vec<u8> { serde_json::to_vec(&json!({"name":"client","text":text})).unwrap() }
fn client_verdict(text: &str) -> (bool, Vec<(String, String)>) {
    let (status, payload) = try_change_set(&named(text));
    assert_ne!(status, BAD_REQUEST, "{}", String::from_utf8_lossy(&payload));
    verdict(status == ACCEPTED, &String::from_utf8(payload).unwrap())
}
fn store_verdict(store: &MemoryStore, text: &str) -> (bool, Vec<(String, String)>) {
    match apply_change_set(&mut store.clone(), "client", text, &mut NoMeter) { Ok(p) => verdict(true, &p), Err(p) => verdict(false, &p) }
}

#[test]
fn the_open_world_follows_the_saves_the_store_makes() {
    let mut store = holding();
    let (status, payload) = opened(&store, "ann");
    assert_eq!(status, ACCEPTED, "{payload}");
    let id = store.capsules.values().find(|c| c.id.starts_with("rooms.") && c.standalone).map(|c| c.id.clone())
        .or_else(|| store.capsules.values().find(|c| c.id.starts_with("rooms.")).map(|c| c.id.clone())).unwrap();
    let mut capsule: Value = serde_json::from_str(&store.capsules[&id].body).unwrap();
    let old = capsule["revision"].clone();
    capsule["revision"] = json!(old.as_u64().unwrap() + 1);
    let mut put = change(1);
    put["put"] = json!([{"capsule":capsule.clone(),"replaces_revision":old}]);
    let mut renamed = change(2);
    renamed["text"] = json!({"en-GB":{"capsule.rooms.main.title":"Main (followed)"}});
    let mut dry = state(4, "ann", true, Some(2));
    dry["check_only"] = json!(true);
    // Each save the store makes, the open world takes; a check-only set moves neither.
    for (label, saved, revision) in [("a capsule's next revision", put, Some(2)), ("a renamed title", renamed, Some(3)),
                                     ("ann's next state", state(3, "ann", false, Some(1)), Some(4)), ("a check-only set", dry, None)] {
        let text = saved.to_string();
        let (status, payload) = advance(&named(&text));
        let stored = apply_change_set(&mut store, "client", &text, &mut NoMeter);
        assert!(stored.is_ok(), "{label}: {stored:?}");
        match revision {
            Some(r) => assert_eq!((status, String::from_utf8(payload).unwrap()), (ACCEPTED, r.to_string()), "{label}"),
            None => assert_eq!(status, REFUSED, "{label}: a check-only set doesn't move the open world"),
        }
    }
    assert_eq!(store.world().revision, 4);
    let mut stale_put = change(4);
    stale_put["put"] = json!([{"capsule":capsule,"replaces_revision":old}]);
    let mut renamed = change(4);
    renamed["text"] = json!({"en-GB":{"capsule.rooms.main.title":"Main (again)"}});
    for (label, case) in [("ann's state after hers", state(4, "ann", true, Some(2))), ("ann's stale state", state(4, "ann", true, Some(1))),
                          ("a put of a replaced revision", stale_put), ("a rename", renamed)] {
        let text = case.to_string();
        assert_eq!(client_verdict(&text), store_verdict(&store, &text), "{label}: the followed world gives the store's verdict");
    }
    // A change set the open world refuses moves nothing.
    let mut unknown = change(4);
    unknown["put"] = json!([{"capsule":{"schema":"capsuleer/capsule@1","id":"spec.unknown","revision":1,"type":{"id":"missing.type","revision":1}},"replaces_revision":null}]);
    assert_eq!(advance(&named(&unknown.to_string())).0, REFUSED);
    assert_eq!(client_verdict(&state(4, "ann", true, Some(2)).to_string()).0, true);
}

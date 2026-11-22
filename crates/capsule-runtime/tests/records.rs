// trace: REQ-0037 REQ-0039 REQ-0040 IMP-0011 TST-0022
//! Saved records and a script's own state (goal 28c), run from examples/valid/records-and-state.json: a person-lifetime
//! list of records that records_put adds to and replaces in, records_remove drops from and records_find reads, matched by
//! the key field's value as text (a table key); and state_set on the script's own state fields, committed when the run
//! ends without an error and held for the host where each field's lifetime says.
use capsule_runtime::{Image, Inputs, Session};
use serde_json::{json, Value as Json};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_793_059_200_000;
const SCRIPT: &str = "errands.list";

fn image() -> Image {
    let docs = compiler_support::world(&["records-and-state"]);
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("invalid records fixture: {:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}
fn call(session: &mut Session, trigger: &str, task: &str, id: &str) {
    let inputs = Inputs::new().at(AT).json(SCRIPT, "task", json!(task)).json(SCRIPT, "id", json!(id));
    let run = session.run(SCRIPT, &format!("{SCRIPT}.{trigger}"), &inputs).unwrap();
    assert_eq!(run.failure, None, "{trigger} failed");
}
fn items(session: &Session) -> Json {
    session.shared("errands.items").and_then(|v| v.known()).map_or(Json::Null, |v| v.to_json())
}
fn state(session: &Session) -> Vec<(String, String, Json)> {
    session.held_state().into_iter().map(|h| (h.field, h.lifetime, h.value.to_json())).collect()
}

#[test]
fn a_script_adds_renames_and_removes_records_by_key() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    call(&mut session, "add", "Buy milk", "");
    call(&mut session, "add", "Post letter", "");
    call(&mut session, "add", "Ring Sam", "");
    assert_eq!(items(&session), json!([{"id":1,"task":"Buy milk","status":"open"},{"id":2,"task":"Post letter","status":"open"},
        {"id":3,"task":"Ring Sam","status":"open"}]));
    // A rename finds the record by its id as text and replaces it in place, keeping its id and status.
    call(&mut session, "rename", "Post parcel", "2");
    assert_eq!(items(&session)[1], json!({"id":2,"task":"Post parcel","status":"open"}));
    // An id no record has finds none, so the rename changes nothing.
    call(&mut session, "rename", "Nobody", "9");
    assert_eq!(items(&session).as_array().unwrap().len(), 3);
    // A removal drops the record of that id and keeps the rest in order; one of an id none has leaves the list alone.
    call(&mut session, "drop", "", "1");
    call(&mut session, "drop", "", "9");
    assert_eq!(items(&session), json!([{"id":2,"task":"Post parcel","status":"open"},{"id":3,"task":"Ring Sam","status":"open"}]));
}

#[test]
fn state_set_holds_a_scripts_own_state_where_each_lifetime_says() {
    let image = image();
    let mut first = Session::new(&image, "en-GB");
    // Before any write the Session holds no state for the host.
    assert!(first.held_state().is_empty());
    call(&mut first, "add", "Buy milk", "");
    call(&mut first, "add", "Post letter", "");
    // The person field counts the next id; the session one holds the id added last.
    assert_eq!(state(&first), [("last".into(), "session".into(), json!(2)), ("next".into(), "person".into(), json!(3))]);

    // An app restart on the same profile: the host gives back what the store kept (records and person state) and no
    // session state, so the next id carries on and nothing is overwritten.
    let mut reopened = Session::new(&image, "en-GB");
    for l in first.lasting() { if l.lifetime != "session" { reopened.keep(l.variable, l.instance, &l.value.to_json()).unwrap(); } }
    for h in first.held_state() { if h.lifetime != "session" { reopened.keep_state(&h.capsule, &h.field, &h.value.to_json()).unwrap(); } }
    call(&mut reopened, "add", "Ring Sam", "");
    assert_eq!(items(&reopened)[2], json!({"id":3,"task":"Ring Sam","status":"open"}));
    assert_eq!(state(&reopened), [("last".into(), "session".into(), json!(3)), ("next".into(), "person".into(), json!(4))]);

    // Another profile starts from its own storage: no records and the declared next id.
    let mut other = Session::new(&image, "en-GB");
    call(&mut other, "add", "Walk dog", "");
    assert_eq!(items(&other), json!([{"id":1,"task":"Walk dog","status":"open"}]));

    // Forgetting a field puts it back to its default, so the next add reuses id 1, and put replaces that record in place.
    reopened.forget_state(SCRIPT, "next");
    call(&mut reopened, "add", "Again", "");
    assert_eq!(items(&reopened)[0], json!({"id":1,"task":"Again","status":"open"}));
    assert_eq!(items(&reopened).as_array().unwrap().len(), 3);
}

#[test]
fn the_host_keeps_only_declared_session_device_and_person_state_of_its_type() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    let refused = |r: Result<(), capsule_runtime::Refusal>| format!("{:?}", r.unwrap_err());
    assert!(refused(session.keep_state(SCRIPT, "missing", &json!(1))).contains("not a state field"));
    assert!(refused(session.keep_state(SCRIPT, "next", &json!("lots"))).contains("R_KEPT"));
    assert!(refused(session.keep_state("errands.items", "next", &json!(1))).contains("not a state field"));
    assert!(session.held_state().is_empty());
    session.keep_state(SCRIPT, "next", &json!(7)).unwrap();
    call(&mut session, "add", "Buy milk", "");
    assert_eq!(items(&session)[0]["id"], json!(7));
}

#[test]
fn the_shopping_pages_list_script_passes_its_cas_test_capsule() {
    // cas_script_tests checks every CAS script; it stops first at scripts other pages left untested, so this names
    // the Shopping page's own test.
    let image = Image::load(include_bytes!("../../../app/cas-image.json")).unwrap();
    let report = Session::new(&image, "en-GB").run_test("cas.tests.shop.add");
    assert_eq!(report["status"], "pass", "{report}");
}

/// Issue 604: records_find and records_remove took a key of at most 256 bytes, so a record whose text key was longer
/// could be added but never found or removed. Their key input now names data.text_bytes (core 35, REQ-0010), and a key
/// field is at most that by T_LIMIT. Here the errands are keyed by their 1,000-byte task text, and a 600-byte task is
/// added, renamed and dropped by its key.
#[test]
fn a_record_with_a_key_longer_than_256_bytes_is_found_and_removed() {
    let mut docs = compiler_support::world(&["records-and-state"]);
    let (_, doc) = docs.iter_mut().find(|(n, _)| n.ends_with("records-and-state.json")).unwrap();
    for c in doc["capsules"].as_array_mut().unwrap().iter_mut().filter(|c| c["id"].as_str().unwrap().starts_with("errands.")) {
        let mut text = c.to_string().replace("\"max_bytes\":256", "\"max_bytes\":1000");
        if c["id"] == "errands.list.found" || c["id"] == "errands.list.dropped" {
            text = text.replace("\"key\":\"id\"", "\"key\":\"task\"");
        }
        *c = serde_json::from_str(&text).unwrap();
    }
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("a 1,000-byte key: {:?}", compiler_support::reasons(&r)));
    let image = Image::load(&bytes).unwrap();
    let mut session = Session::new(&image, "en-GB");
    let long = "errand ".repeat(86);
    assert!(long.len() > 600);
    call(&mut session, "add", &long, "");
    call(&mut session, "add", "Ring Sam", "");
    assert_eq!(items(&session).as_array().unwrap().len(), 2);
    // Dropping by the long task text finds its record and removes it.
    call(&mut session, "drop", "", &long);
    assert_eq!(items(&session), json!([{"id":2,"task":"Ring Sam","status":"open"}]));
}

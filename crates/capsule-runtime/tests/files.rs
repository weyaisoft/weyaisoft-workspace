// trace: BRN-0011 BRN-0013 BRN-0016 BRN-0035 BRN-0038 BRN-0041 REQ-0037 REQ-0041 IMP-0011
//! Files (goal 28e, BRN-0041), run from examples/valid/files.json: a script asks the person to pick a file
//! (open_file), reads the one they picked through csv_read once the host gives its content with the run, and saves its
//! records through csv_write and save_file, which waits for approval. Content crosses only by hash: a run given no
//! content, or other content, reads nothing, and a recorded run replays with the same bytes.
use capsule_runtime::{Image, Inputs, Session, Runtime};
use serde_json::{json, Value as Json};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_795_132_800_000;
const SCRIPT: &str = "ledger.files";
const STATEMENT: &str = "Date,Payee,Amount,Id,Balance\n2026-11-01,Grocer,-12.50,t1,100.00\n2026-11-02,,4,t2,104\n2026-11-03,\"Smith, J\",250.00,t3,354\n";

fn image() -> Image {
    let docs = compiler_support::world(&["files"]);
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("invalid files fixture: {:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}
fn sha(text: &str) -> String { capsule_compiler::content_hash(text.as_bytes()) }
fn handle(text: &str) -> Json { json!({"name":"statement.csv","type":"text/csv","size":text.len(),"hash":sha(text)}) }
fn shared(session: &Session, variable: &str) -> Json {
    session.shared(variable).and_then(|v| v.known()).map_or(Json::Null, |v| v.to_json())
}
fn opened(text: &str) -> Inputs {
    Inputs::new().at(AT).json("ledger.files.opened", "capsule", json!(SCRIPT)).json("ledger.files.opened", "file", handle(text))
}

#[test]
fn open_file_asks_the_host_for_a_pick_and_needs_no_approval() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    let run = session.run(SCRIPT, "ledger.files.choose", &Inputs::new().at(AT)).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(run.effects.len(), 1);
    let effect = &run.effects[0];
    assert_eq!((effect.action.as_str(), effect.handler.as_str(), effect.needs_approval), ("open_file", "files", false));
    assert_eq!(effect.ports["capsule"].known().map(|v| v.to_json()), Some(json!(SCRIPT)));
    assert_eq!(effect.ports["accept"].known().map(|v| v.to_json()), Some(json!(".csv,text/csv")));
}

#[test]
fn a_picked_file_is_read_into_records_and_a_row_that_doesnt_fit_is_refused() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    let run = session.run(SCRIPT, "ledger.files.opened", &opened(STATEMENT).file(STATEMENT)).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(shared(&session, "ledger.rows"), json!([
        {"id":"t1","date":"2026-11-01","payee":"Grocer","amount":"-12.50"},
        {"id":"t3","date":"2026-11-03","payee":"Smith, J","amount":"250.00"}]));
    assert_eq!(shared(&session, "ledger.refused"), json!([{"row":3,"reason":"payee is empty"}]));
}

#[test]
fn a_file_whose_content_the_run_wasnt_given_reads_nothing() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    // No content at all: the handle names a file the person never picked here.
    let run = session.run(SCRIPT, "ledger.files.opened", &opened(STATEMENT)).unwrap();
    assert!(matches!(&run.failure, Some(Runtime::Error { code, .. }) if code == "file_unavailable"), "{:?}", run.failure);
    // Content for another file doesn't stand in for this one.
    let run = session.run(SCRIPT, "ledger.files.opened", &opened(STATEMENT).file("Date,Payee,Amount,Id\n")).unwrap();
    assert!(matches!(&run.failure, Some(Runtime::Error { code, .. }) if code == "file_unavailable"), "{:?}", run.failure);
    // Neither run set the rows.
    assert_eq!(shared(&session, "ledger.rows"), Json::Null);
}

#[test]
fn a_recorded_read_replays_with_the_same_content() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    let run = session.run(SCRIPT, "ledger.files.opened", &opened(STATEMENT).file(STATEMENT).traced()).unwrap();
    let again = Session::replay(&image, run.recording().unwrap()).unwrap();
    assert_eq!(again.failure, None);
    assert_eq!(again.steps, run.steps);
    assert_eq!(again.values, run.values);
}

#[test]
fn save_file_hands_the_written_content_by_hash_and_waits_for_approval() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    session.run(SCRIPT, "ledger.files.opened", &opened(STATEMENT).file(STATEMENT)).unwrap();
    let run = session.run(SCRIPT, "ledger.files.export", &Inputs::new().at(AT)).unwrap();
    assert_eq!(run.failure, None);
    let effect = &run.effects[0];
    assert_eq!((effect.action.as_str(), effect.handler.as_str(), effect.needs_approval), ("save_file", "files", true));
    let file = effect.ports["file"].known().unwrap().to_json();
    // The header names the columns in the order the op's csv lists them, not the order the image keeps a record's fields.
    let written = "date,payee,amount,id\r\n2026-11-01,Grocer,-12.50,t1\r\n2026-11-03,\"Smith, J\",250.00,t3\r\n";
    assert_eq!(file, json!({"name":"ledger.csv","type":"text/csv","size":written.len(),"hash":sha(written)}));
    assert_eq!(run.files.get(&sha(written)).map(String::as_str), Some(written));
    assert_eq!(run.files.len(), 1);
}

/// BRN-0141: the Spending page's script grants a folder, keeps its listing, reads a file in it and saves into it; each
/// path's test capsule passes, beside the page's earlier ones whose stubs now cover the folder effects.
#[test]
fn the_spending_pages_folder_paths_pass_their_cas_test_capsules() {
    let image = capsule_runtime::Image::load(include_bytes!("../../../app/cas-image.json")).unwrap();
    for test in ["folder_choose", "folder_listed", "folder_refresh", "folder_read", "folder_save", "choose", "open", "refused", "import", "export"] {
        let report = capsule_runtime::Session::new(&image, "en-GB").run_test(&format!("cas.tests.spending.{test}"));
        assert_eq!(report["status"], "pass", "{test}: {report}");
    }
}

/// REQ-0010: a test declaration's file is at most data.file_bytes long. test.schema.json can't name the setting in a
/// JSON-schema length, so the test runner refuses a longer file, naming it; a file at the bound runs as before.
#[test]
fn a_test_file_longer_than_data_file_bytes_is_refused_naming_the_setting() {
    let text: Json = serde_json::from_slice(include_bytes!("../../../app/cas-image.json")).unwrap();
    let run = |size: usize| {
        let mut json = text.clone();
        let test = &mut json["capsules"]["cas.tests.spending.open"]["declaration"]["test"];
        test["files"] = json!(["a".repeat(size)]);
        let image = Image::load(&serde_json::to_vec(&json).unwrap()).unwrap();
        Session::new(&image, "en-GB").run_test("cas.tests.spending.open")
    };
    let over = run(1_048_577);
    assert_eq!(over["status"], "refused", "{over}");
    assert!(over["refusal"]["reason"].as_str().unwrap().contains("more than data.file_bytes (1048576)"), "{over}");
    assert_ne!(run(1_048_576)["status"], "refused");
}

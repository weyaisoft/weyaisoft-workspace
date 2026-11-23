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
    let over = run(1_120_749);
    assert_eq!(over["status"], "refused", "{over}");
    assert!(over["refusal"]["reason"].as_str().unwrap().contains("more than data.file_bytes (1120748)"), "{over}");
    assert_ne!(run(1_120_748)["status"], "refused");
}

/// A script that reads the CSV a person opened into records of an id and a body, as many as data.list_items allows, and
/// keeps them (evidence/BRN-0161/budget-measurements.md's CSV case).
fn csv_reader() -> Image {
    let mut docs = compiler_support::base();
    let probe = |docs: &[(String, Json)], ty: &str, id: &str, op: Json| compiler_support::probe_capsule(docs, ty, id, Some(op), Some(json!({"capsule":"qa.csv","host":"steps"})));
    let row = json!({"kind":"object","fields":{"id":{"kind":"int","min":1,"max":1000000,"unit":"count"},
        "body":{"kind":"text","max_bytes":1024,"format":"plain"}},"required":["id","body"]});
    let rows = json!({"kind":"list","item":row,"max_items":{"limit":"data.list_items"}});
    let mut caps = vec![
        probe(&docs, "step", "qa.csv.opened", json!({"name":"trigger","on":"event","ref":"file.opened","from":["qa.csv"]})),
        probe(&docs, "rule", "qa.csv.read", json!({"name":"csv_read","value_type":rows})),
        probe(&docs, "step", "qa.csv.keep", json!({"name":"set","variable":"qa.csv.rows"})),
        probe(&docs, "step", "qa.csv.end", json!({"name":"return"})),
        probe(&docs, "variable", "qa.csv.rows", json!({"name":"variable","value_type":rows,"value":[],"lifetime":"session","audience":"shared"})),
    ];
    let mut script = compiler_support::probe_capsule(&docs, "script", "qa.csv", Some(json!({"name":"script","max_effects":0,"files":["read"]})), None);
    script["flow"] = json!([{"from":"qa.csv.opened","exit":"next","to":"qa.csv.keep"},{"from":"qa.csv.keep","exit":"next","to":"qa.csv.end"}]);
    script["wires"] = json!([{"from":{"capsule":"qa.csv.opened","port":"file"},"to":{"capsule":"qa.csv.read","port":"file"}},
        {"from":{"capsule":"qa.csv.read","port":"records"},"to":{"capsule":"qa.csv.keep","port":"value"}}]);
    caps.push(script);
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().to_string(), c)));
    Image::load(&compiler_support::emit(&docs).unwrap_or_else(|r| panic!("{:?}", compiler_support::reasons(&r)))).unwrap()
}
/// A CSV of exactly `bytes` bytes: a header, rows of an id and a body padding each to 1 KB, and a last shorter row.
fn csv_of(bytes: usize) -> String {
    let mut text = String::from("id,body\n");
    let mut id = 0;
    while text.len() < bytes {
        id += 1;
        let head = format!("{id},");
        let body = (bytes - text.len() - head.len() - 1).min(1023 - head.len());
        text.push_str(&head);
        text.push_str(&"b".repeat(body));
        text.push('\n');
    }
    assert_eq!(text.len(), bytes);
    text
}
/// One read of the CSV with `budgets` as the script's stored values: the run's failure code and the rows it kept.
fn read_csv(image: &Image, text: &str, budgets: &[(&str, u64)]) -> (Option<String>, usize) {
    let mut inputs = Inputs::new().at(AT).json("qa.csv.opened", "capsule", json!("qa.csv"))
        .json("qa.csv.opened", "file", json!({"name":"rows.csv","type":"text/csv","size":text.len(),"hash":sha(text)})).file(text);
    for (id, value) in budgets { inputs = inputs.stored("override", "qa.csv", id, json!(value)); }
    let mut session = Session::new(image, "en-GB");
    let (run, _) = session.run_in_chain("qa.csv", "qa.csv.opened", &inputs, None, false).unwrap();
    let code = match &run.failure { Some(Runtime::Error { code, .. }) => Some(code.clone()), _ => None };
    (code, shared(&session, "qa.csv.rows").as_array().map_or(0, Vec::len))
}

/// Issue 1005: catalogue 15's two 1 MiB defaults disagreed, so a CSV at data.file_bytes' default read into records over
/// logic.value_bytes' default and was refused value_size. Catalogue 16's Rule B defaults keep a file's records inside the
/// value budget: a CSV of data.file_bytes' default (1,120,748 bytes) reads whole at every default.
#[test]
fn a_csv_at_data_file_bytes_default_reads_whole_within_the_value_budget() {
    let image = csv_reader();
    let text = csv_of(1_120_748);
    let rows = text.lines().count() - 1;
    assert_eq!(read_csv(&image, &text, &[]), (None, rows));
    // Catalogue 15's defaults (its run budgets as stored values; its file default, 1 MiB, as the file's size): refused.
    let old = csv_of(1_048_576);
    let fifteen = [("logic.value_bytes", 1_048_576), ("logic.memory_bytes", 16_777_216), ("logic.step_budget", 10_000)];
    assert_eq!(read_csv(&image, &old, &fifteen), (Some("value_size".to_string()), 0));
}

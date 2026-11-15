// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0026
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036
//! Ticket 1264 acceptance tests. The initial spec failed at the missing runner API after its fixtures passed
//! the real compiler and image loader. No test implements execution or constructs a runner result.
//!
//! Report boundary: Session::run_test(test_capsule_id) returns JSON with status pass/fail/refused,
//! mismatches [{kind, subject, expected, actual}], refusal {step, reason}, runs [{trigger, steps, outputs}],
//! stubbed [capsule ids in invocation order], and effects/emits (unhandled host requests, always empty).
//! Outputs use their declared JSON representation. A never-entered expected step has actual "not_run".
//! Test capsules implement REQ-0041. The report adapter keeps the behavioral assertions separate from the API.
use capsule_runtime::{Image, Inputs, Runtime, Session, Value};
use serde_json::{json, Value as Json};
use std::sync::OnceLock;
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const SCRIPT: &str = "qa.test_script";
const TEST: &str = "qa.test_case";
const GO: &str = "qa.test_script.go";
const AGAIN: &str = "qa.test_script.again";
const BRANCH: &str = "qa.test_script.branch";
const SEND: &str = "qa.test_script.send";
const END: &str = "qa.test_script.end";
const VAR: &str = "qa.test_variable";

fn report(session: &mut Session<'_>, id: &str) -> Json { session.run_test(id) }

fn capsule(docs: &[(String, Json)], ty: &str, id: &str, op: Option<Json>, home: Option<&str>) -> Json {
    compiler_support::probe_capsule(docs, ty, id, op, home.map(|c| json!({"capsule":c,"host":"steps"})))
}
fn edge(from: &str, exit: &str, to: &str) -> Json { json!({"from":from,"exit":exit,"to":to}) }
fn port(name: &str, direction: &str, ty: &Json) -> Json { json!({"name":name,"direction":direction,"value_type":ty}) }
fn wire(from: &str, output: &str, to: &str, input: &str) -> Json {
    json!({"from":{"capsule":from,"port":output},"to":{"capsule":to,"port":input}})
}
fn binding(port: &str, kind: &str, target: &str) -> Json {
    json!({"port":port,"source":{"kind":kind,"ref":target}})
}
fn declarations() -> Vec<(String, Json)> {
    let mut docs = compiler_support::base();
    let text = json!({"kind":"text","max_bytes":40,"format":"plain"});
    let mut script = capsule(&docs,"script",SCRIPT,Some(json!({"name":"script","max_effects":8})),None);
    script["ports"] = json!([port("input","in",&text),port("out","out",&text)]);
    script["flow"] = json!([edge(GO,"next",BRANCH),edge(AGAIN,"next",BRANCH),
        edge(BRANCH,"then",SEND),edge(BRANCH,"else",END),edge(SEND,"next",END)]);
    script["wires"] = json!([wire(SCRIPT,"input",END,"out")]);
    let mut branch = capsule(&docs,"step",BRANCH,Some(json!({"name":"branch"})),Some(SCRIPT));
    branch["bindings"] = json!([binding("when","context","example.when")]);
    let mut send = capsule(&docs,"step",SEND,Some(json!({"name":"effect","action":"notify",
        "moves_money":false,"needs_approval":false})),Some(SCRIPT));
    send["bindings"] = json!([binding("to","context","example.to"),binding("message","context","example.message")]);
    let mut test = capsule(&docs,"test",TEST,None,None);
    test["test"] = json!({"target":{"capsule":SCRIPT,"revision":1},"mode":"isolated",
        "inputs":{"input":"fixed"},"bindings":[{"capsule":BRANCH,"port":"when","value":true},
            {"capsule":SEND,"port":"to","value":"stubbed-recipient"},
            {"capsule":SEND,"port":"message","value":"type.trace"}],
        "triggers":[{"capsule":GO,"payload":{}}],
        "expect":{"outputs":{"out":"fixed"},"exits":[{"capsule":GO,"exit":"next"},
            {"capsule":BRANCH,"exit":"then"},{"capsule":SEND,"exit":"next"},{"capsule":END,"exit":null}]},
        "effects":{"mode":"stub","responses":[{"capsule":SEND,"outputs":{},"exit":"next","error_code":null}]}});
    let cs = vec![script,branch,send,test,
        capsule(&docs,"step",GO,Some(json!({"name":"trigger","on":"call"})),Some(SCRIPT)),
        capsule(&docs,"step",AGAIN,Some(json!({"name":"trigger","on":"call"})),Some(SCRIPT)),
        capsule(&docs,"step",END,Some(json!({"name":"return"})),Some(SCRIPT))];
    docs.extend(cs.into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
    docs
}
fn emitted(docs: &[(String, Json)]) -> Json {
    let bytes = compiler_support::emit(docs).unwrap_or_else(|r| panic!("invalid acceptance fixture: {:?}",compiler_support::reasons(&r)));
    serde_json::from_slice(&bytes).unwrap()
}
fn load(json: &Json) -> Image { Image::load(&serde_json::to_vec(json).unwrap()).expect("acceptance image loads") }
fn fixture(change: impl FnOnce(&mut Vec<(String, Json)>)) -> Image {
    let mut docs = declarations();
    change(&mut docs);
    load(&emitted(&docs))
}
fn result(image: &Image) -> Json { report(&mut Session::new(image,"en-GB"),TEST) }
fn no_dispatch(r: &Json) {
    assert_eq!(r["effects"],json!([]),"test must expose no requests for a host to dispatch: {r}");
    assert_eq!(r["emits"],json!([]),"test must expose no events for a host to dispatch: {r}");
}
fn passed(r: &Json) {
    assert_eq!(r["status"],"pass","{r}");
    assert_eq!(r["mismatches"],json!([]),"{r}");
    no_dispatch(r);
}
fn mismatch<'a>(r: &'a Json, kind: &str, subject: &str, expected: Json, actual: Json) -> &'a Json {
    assert_eq!(r["status"],"fail","{r}");
    no_dispatch(r);
    let m = r["mismatches"].as_array().expect("mismatch list").iter()
        .find(|m| m["kind"] == kind && m["subject"] == subject)
        .unwrap_or_else(|| panic!("missing {kind} mismatch for {subject}: {r}"));
    assert_eq!(m["expected"],expected,"{r}");
    assert_eq!(m["actual"],actual,"{r}");
    m
}

// Done 1/2: positive control really asks an ordinary host for notify; the test run consumes the stub instead.
#[test]
fn stubbed_effect_passes_without_exposing_a_host_request() {
    let image = fixture(|_| {});
    // At a recorded time: notify has a rate_limit (core 23), and a live run with no time to count it by fails closed.
    let live = Session::new(&image,"en-GB").run(SCRIPT,GO,&Inputs::new().at(1_793_059_200_000)
        .json(SCRIPT,"input",json!("fixed")).json(BRANCH,"when",json!(true))
        .json(SEND,"to",json!("stubbed-recipient")).json(SEND,"message",json!("type.trace"))).unwrap();
    assert_eq!(live.failure,None);
    assert_eq!(live.effects.len(),1);
    assert_eq!(live.effects[0].step,SEND);
    let r = result(&image);
    passed(&r);
    assert_eq!(r["stubbed"],json!([SEND]));
    assert_eq!(r["runs"][0]["steps"],json!([GO,BRANCH,SEND,END]));
    assert_eq!(r["runs"][0]["outputs"]["out"],"fixed");
}

#[test]
fn triggers_fire_in_declared_order_and_stubs_cover_repeated_invocations() {
    let image = fixture(|docs| {
        compiler_support::capsule_mut(docs,TEST)["test"]["triggers"] = json!([
            {"capsule":AGAIN,"payload":{}},{"capsule":GO,"payload":{}}]);
    });
    let r = result(&image);
    passed(&r);
    assert_eq!(r["runs"].as_array().unwrap().len(),2);
    assert_eq!(r["runs"][0]["trigger"],AGAIN);
    assert_eq!(r["runs"][1]["trigger"],GO);
    assert_eq!(r["stubbed"],json!([SEND,SEND]));
}

#[test]
fn a_trigger_uses_its_declared_payload_instead_of_the_interface_snapshot() {
    let image = fixture(|docs| {
        compiler_support::capsule_mut(docs,GO)["logic"]["op"] = json!({"name":"trigger","on":"event","ref":"gesture.press","from":[SCRIPT]});
        let script = compiler_support::capsule_mut(docs,SCRIPT);
        script["ports"][1]["value_type"] = json!({"kind":"ref","to":"capsule"});
        script["wires"] = json!([wire(GO,"capsule",END,"out")]);
        let t = &mut compiler_support::capsule_mut(docs,TEST)["test"];
        t["triggers"][0]["payload"] = json!({"capsule":SCRIPT});
        t["expect"]["outputs"]["out"] = json!(SCRIPT);
    });
    let r = result(&image);
    passed(&r);
    assert_eq!(r["runs"][0]["outputs"]["out"],SCRIPT);
}

#[test]
fn a_stubbed_effect_still_obeys_the_runtime_effect_budget() {
    let mut json = emitted(&declarations());
    json["capsules"][SCRIPT]["declaration"]["logic"]["op"]["max_effects"] = json!(0);
    json["capsules"][SCRIPT]["execution"]["op"]["max_effects"] = json!(0);
    json["capsules"][TEST]["declaration"]["test"]["expect"] = json!({"error_code":"refused",
        "exits":[{"capsule":SEND,"exit":null,"error_code":"refused"}]});
    let r = result(&load(&json));
    passed(&r);
    assert!(!r["runs"][0]["steps"].as_array().unwrap().contains(&json!(END)),"a stub cannot bypass the effect budget: {r}");
}

#[test]
fn wrong_output_names_the_port_and_both_values() {
    let image = fixture(|docs| compiler_support::capsule_mut(docs,TEST)["test"]["expect"]["outputs"]["out"] = json!("wrong"));
    mismatch(&result(&image),"output","out",json!("wrong"),json!("fixed"));
}

#[test]
fn wrong_exit_names_the_step_and_both_exits() {
    let image = fixture(|docs| compiler_support::capsule_mut(docs,TEST)["test"]["expect"]["exits"][1]["exit"] = json!("else"));
    mismatch(&result(&image),"exit",BRANCH,json!("else"),json!("then"));
}

#[test]
fn wrong_error_code_names_the_step_and_run_error() {
    let image = fixture(|docs| {
        let send = compiler_support::capsule_mut(docs,SEND);
        send["logic"]["op"] = json!({"name":"fail","code":"refused","reason_key":"type.trace"});
        send.as_object_mut().unwrap().remove("bindings");
        compiler_support::capsule_mut(docs,SCRIPT)["flow"].as_array_mut().unwrap().retain(|e| e["from"] != SEND);
        let t = &mut compiler_support::capsule_mut(docs,TEST)["test"];
        t["bindings"].as_array_mut().unwrap().retain(|b| b["capsule"] != SEND);
        t["effects"]["responses"] = json!([]);
        t["expect"] = json!({"error_code":"timeout","exits":[{"capsule":SEND,"exit":null,"error_code":"timeout"}]});
    });
    let r = result(&image);
    mismatch(&r,"error_code",SEND,json!("timeout"),json!("refused"));
    mismatch(&r,"error_code",SCRIPT,json!("timeout"),json!("refused"));
}

#[test]
fn all_mismatches_are_reported_and_an_unvisited_step_is_not_a_terminal_success() {
    let image = fixture(|docs| {
        let t = &mut compiler_support::capsule_mut(docs,TEST)["test"];
        t["bindings"][0]["value"] = json!(false);
        t["expect"]["outputs"]["out"] = json!("wrong");
    });
    let r = result(&image);
    mismatch(&r,"output","out",json!("wrong"),json!("fixed"));
    mismatch(&r,"exit",BRANCH,json!("then"),json!("else"));
    mismatch(&r,"exit",SEND,json!("next"),json!("not_run"));
    assert_eq!(r["stubbed"],json!([]),"unreached effects must not consume stubs");
}

// Done 2/3: these edits preserve image schema validity but bypass static cross-reference checks on purpose.
// The runner must defend its own boundary, including when the compiler would reject the source declaration.
#[test]
fn missing_reached_stub_fails_naming_the_effect_without_dispatch() {
    let mut json = emitted(&declarations());
    json["capsules"][TEST]["declaration"]["test"]["effects"]["responses"] = json!([]);
    let r = result(&load(&json));
    assert_eq!(r["status"],"fail","{r}");
    no_dispatch(&r);
    assert!(r["mismatches"].as_array().unwrap().iter().any(|m|
        m["kind"] == "missing_stub" && m["subject"] == SEND),"must name {SEND}: {r}");
    assert!(!r["runs"][0]["steps"].as_array().unwrap().contains(&json!(END)),"must stop at the missing stub: {r}");
}

#[test]
fn revision_mismatch_is_refused_before_any_trigger_or_effect() {
    let mut json = emitted(&declarations());
    json["capsules"][TEST]["declaration"]["test"]["target"]["revision"] = json!(2);
    let r = result(&load(&json));
    assert_eq!(r["status"],"refused","{r}");
    let reason = r["refusal"]["reason"].as_str().unwrap();
    for part in [SCRIPT,"revision","1","2"] { assert!(reason.contains(part),"{r}"); }
    assert_eq!(r["runs"],json!([]));
    assert_eq!(r["stubbed"],json!([]));
    no_dispatch(&r);
}

#[test]
fn a_stubbed_failure_takes_the_runtime_catch_path_instead_of_next() {
    let image = fixture(|docs| {
        let flow = &mut compiler_support::capsule_mut(docs,SCRIPT)["flow"];
        flow.as_array_mut().unwrap().push(json!({"from":SEND,"exit":"catch","codes":["timeout"],"to":END}));
        let t = &mut compiler_support::capsule_mut(docs,TEST)["test"];
        t["effects"]["responses"][0]["exit"] = Json::Null;
        t["effects"]["responses"][0]["error_code"] = json!("timeout");
        t["expect"]["exits"][2] = json!({"capsule":SEND,"exit":null,"error_code":"timeout"});
        t["expect"]["error_code"] = Json::Null;
    });
    let r = result(&image);
    passed(&r);
    assert_eq!(r["runs"][0]["steps"],json!([GO,BRANCH,SEND,END]));
    assert_eq!(r["stubbed"],json!([SEND]));
}

#[test]
fn binding_snapshots_override_all_live_sources_and_test_writes_stay_isolated() {
    let image = fixture(|docs| {
        let text = json!({"kind":"text","max_bytes":40,"format":"plain"});
        let set_id = "qa.test_script.set";
        let mut variable = capsule(docs,"variable",VAR,Some(json!({"name":"variable","audience":"shared",
            "lifetime":"session","value_type":text,"value":"live-default"})),None);
        variable["ports"] = json!([port("value","out",&text)]);
        let mut set = capsule(docs,"step",set_id,Some(json!({"name":"set","variable":VAR})),Some(SCRIPT));
        set["bindings"] = json!([binding("value","context","input")]);
        docs.extend([variable,set].into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let script = compiler_support::capsule_mut(docs,SCRIPT);
        script["flow"][0]["to"] = json!(set_id);
        script["flow"].as_array_mut().unwrap().push(edge(set_id,"next",BRANCH));
        for name in ["context","table","variable","setting"] {
            script["ports"].as_array_mut().unwrap().push(port(name,"out",&text));
        }
        let end = compiler_support::capsule_mut(docs,END);
        end["values"] = json!({"text.name":"live-setting"});
        end["bindings"] = json!([binding("context","context","input"),binding("table","table_field","example.table"),
            binding("variable","variable",VAR),binding("setting","setting","text.name")]);
        let t = &mut compiler_support::capsule_mut(docs,TEST)["test"];
        t["bindings"].as_array_mut().unwrap().push(json!({"capsule":set_id,"port":"value","value":"fixed"}));
        for name in ["context","table","variable","setting"] {
            t["bindings"].as_array_mut().unwrap().push(json!({"capsule":END,"port":name,"value":"snapshot"}));
            t["expect"]["outputs"][name] = json!("snapshot");
        }
    });
    let mut session = Session::new(&image,"en-GB");
    let live = session.run(SCRIPT,GO,&Inputs::new().json(SCRIPT,"input",json!("ambient"))
        .json(BRANCH,"when",json!(false)).json("qa.test_script.set","value",json!("ambient"))).unwrap();
    assert_eq!(live.failure,None);
    assert_eq!(session.shared(VAR),Some(&Runtime::Known(Value::Text("ambient".into()))));
    let first = report(&mut session,TEST);
    passed(&first);
    assert_eq!(session.shared(VAR),Some(&Runtime::Known(Value::Text("ambient".into()))),"test must not commit into its caller's session");
    let second = report(&mut session,TEST);
    assert_eq!(first,second,"test runs must start with fresh state");
}

fn missing_snapshot(kind: &str) {
    let mut docs = declarations();
    if kind == "variable" {
        let variable = capsule(&docs,"variable",VAR,Some(json!({"name":"variable","audience":"shared",
            "lifetime":"session","value_type":{"kind":"text","max_bytes":40,"format":"plain"},"value":"live-default"})),None);
        docs.push((VAR.into(),variable));
    }
    let target = match kind { "setting" => "text.name", "variable" => VAR, "table_field" => "example.table", _ => "input" };
    let end = compiler_support::capsule_mut(&mut docs,END);
    end["bindings"] = json!([binding("out",kind,target)]);
    end["values"] = json!({"text.name":"live-setting"});
    compiler_support::capsule_mut(&mut docs,SCRIPT)["wires"] = json!([]);
    let t = &mut compiler_support::capsule_mut(&mut docs,TEST)["test"];
    t["bindings"].as_array_mut().unwrap().push(json!({"capsule":END,"port":"out","value":"snapshot"}));
    t["expect"]["outputs"]["out"] = json!("snapshot");
    let mut json = emitted(&docs);
    json["capsules"][TEST]["declaration"]["test"]["bindings"].as_array_mut().unwrap().retain(|b| b["capsule"] != END);
    let r = result(&load(&json));
    assert!(r["status"] == "fail" || r["status"] == "refused","a missing snapshot cannot read {kind}: {r}");
    assert!(r.to_string().contains(END) && r.to_string().contains("snapshot"),"must name the missing snapshot: {r}");
    no_dispatch(&r);
}
#[test] fn missing_context_snapshot_never_reads_the_interface() { missing_snapshot("context"); }
#[test] fn missing_table_snapshot_never_reads_a_live_table() { missing_snapshot("table_field"); }
#[test] fn missing_variable_snapshot_never_reads_live_or_default_state() { missing_snapshot("variable"); }
#[test] fn missing_setting_snapshot_never_reads_the_own_setting() { missing_snapshot("setting"); }

#[test]
fn inherited_script_op_is_resolved_from_the_emitted_execution_metadata() {
    let image = fixture(|docs| {
        compiler_support::capsule_mut(docs,SCRIPT).as_object_mut().unwrap().remove("logic");
        compiler_support::capsule_mut(docs,SCRIPT)["flow"].as_array_mut().unwrap().retain(|e| e["from"] != SEND);
        let send = compiler_support::capsule_mut(docs,SEND);
        send["logic"]["op"] = json!({"name":"fail","code":"refused","reason_key":"type.trace"});
        send.as_object_mut().unwrap().remove("bindings");
        let t = &mut compiler_support::capsule_mut(docs,TEST)["test"];
        t["effects"]["responses"] = json!([]);
        t["bindings"].as_array_mut().unwrap().retain(|b| b["capsule"] != SEND);
        compiler_support::capsule_mut(docs,TEST)["test"]["bindings"][0]["value"] = json!(false);
        compiler_support::capsule_mut(docs,TEST)["test"]["expect"]["exits"] = json!([
            {"capsule":GO,"exit":"next"},{"capsule":BRANCH,"exit":"else"},{"capsule":END,"exit":null}]);
    });
    passed(&result(&image));
}

fn program_case(wrong_verdict: bool) -> Image {
    let mut docs = compiler_support::base();
    let mut program = capsule(&docs,"program","qa.test_program",Some(json!({"name":"program","max_effects":0})),None);
    program["ports"] = json!([port("out","out",&json!({"kind":"bool"}))]);
    program["wires"] = json!([wire("qa.test_program.yes","out","qa.test_program","out")]);
    program["verdict"] = json!({"capsule":"qa.test_program.yes","port":"out"});
    let node = compiler_support::probe_capsule(&docs,"rule","qa.test_program.yes",
        Some(json!({"name":"const","value_type":{"kind":"bool"},"value":true})),
        Some(json!({"capsule":"qa.test_program","host":"nodes"})));
    let mut test = capsule(&docs,"test",TEST,None,None);
    test["test"] = json!({"target":{"capsule":"qa.test_program","revision":1},"mode":"isolated",
        "inputs":{},"bindings":[],"triggers":[],"effects":{"mode":"stub","responses":[]},
        "expect":{"outputs":{"out":true},"verdict":!wrong_verdict}});
    docs.extend([program,node,test].into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
    load(&emitted(&docs))
}
#[test] fn program_targets_run_without_script_triggers() { passed(&result(&program_case(false))); }
#[test] fn a_wrong_program_verdict_fails_with_both_values() {
    mismatch(&result(&program_case(true)),"verdict","qa.test_program",json!(false),json!(true));
}

#[test]
fn descriptor_shaped_plain_data_is_not_treated_as_an_effect_or_reference() {
    let image = fixture(|docs| {
        let ty = json!({"kind":"object","fields":{
            "kind":{"kind":"text","max_bytes":40,"format":"plain"},
            "capsule":{"kind":"text","max_bytes":40,"format":"plain"},
            "port":{"kind":"text","max_bytes":40,"format":"plain"}}});
        let data = json!({"kind":"effect","capsule":"not.a.capsule","port":"out"});
        let script = compiler_support::capsule_mut(docs,SCRIPT);
        script["ports"] = json!([port("input","in",&ty),port("out","out",&ty)]);
        let t = &mut compiler_support::capsule_mut(docs,TEST)["test"];
        t["inputs"]["input"] = data.clone();
        t["expect"]["outputs"]["out"] = data;
    });
    passed(&result(&image));
}

fn corpus() -> &'static Image {
    static IMAGE: OnceLock<Image> = OnceLock::new();
    IMAGE.get_or_init(|| Image::load(&capsule_compiler::emit(&Default::default()).unwrap()).unwrap())
}

#[test]
fn a_called_program_emit_is_stubbed_and_never_enters_the_host_event_queue() {
    let mut docs = compiler_support::corpus();
    compiler_support::capsule_mut(&mut docs,"scriptchecks.review_0")["test"]["bindings"][0]["value"] = json!(true);
    let image = load(&emitted(&docs));
    let r = report(&mut Session::new(&image,"en-GB"),"scriptchecks.review_0");
    passed(&r);
    assert_eq!(r["stubbed"],json!(["reviewchecks.emitter.raise"]));
    assert_eq!(r["runs"].as_array().unwrap().len(),1,"a stubbed emit must not enqueue an event-triggered run");
}

#[test]
fn a_missing_stub_inside_a_called_program_fails_without_emitting() {
    let mut docs = compiler_support::corpus();
    compiler_support::capsule_mut(&mut docs,"scriptchecks.review_0")["test"]["bindings"][0]["value"] = json!(true);
    let mut json = emitted(&docs);
    json["capsules"]["scriptchecks.review_0"]["declaration"]["test"]["effects"]["responses"] = json!([]);
    let image = load(&json);
    let r = report(&mut Session::new(&image,"en-GB"),"scriptchecks.review_0");
    assert_eq!(r["status"],"fail","{r}");
    no_dispatch(&r);
    assert!(r["mismatches"].as_array().unwrap().iter().any(|m|
        m["kind"] == "missing_stub" && m["subject"] == "reviewchecks.emitter.raise"),"{r}");
}
fn example(id: &str, refusal: Option<(&str,&str)>) {
    let r = report(&mut Session::new(corpus(),"en-GB"),id);
    match refusal {
        None => passed(&r),
        Some((step,reason)) => {
            assert_eq!(r["status"],"refused","{id}: {r}");
            assert_eq!(r["refusal"]["step"],step,"{id}: {r}");
            let actual = r["refusal"]["reason"].as_str().unwrap();
            if reason == "recorded time" {
                // Answering a prior effect through the completion path may establish a synthetic clock. Neither
                // that clock nor an absent clock supplies the recorded event this wait requires.
                assert!(actual.contains("a wait needs recorded time") || actual.contains("recording ends before an event or timeout"),"{id}: {r}");
            } else {
                assert!(actual.contains(reason),"{id}: {r}");
            }
            no_dispatch(&r);
        }
    }
}

// Done 4 / lead's addition: every shipped case is a separate test, including type-inherited ops and nested calls.
// The extra refusals (0, 2, review_4) were observed with Session::run on the emitted corpus, not guessed.
macro_rules! passing_examples {
    ($($name:ident => $id:literal),* $(,)?) => { $(#[test] fn $name() { example($id,None); })* };
}
passing_examples! {
    example_case_1 => "scriptchecks.case_1", example_case_3 => "scriptchecks.case_3",
    example_case_4 => "scriptchecks.case_4",
    example_case_8 => "scriptchecks.case_8", example_case_9 => "scriptchecks.case_9",
    example_case_10 => "scriptchecks.case_10", example_case_11 => "scriptchecks.case_11",
    example_case_12 => "scriptchecks.case_12", example_case_13 => "scriptchecks.case_13",
    example_review_0 => "scriptchecks.review_0", example_review_1 => "scriptchecks.review_1",
    example_review_2 => "scriptchecks.review_2", example_review_3 => "scriptchecks.review_3",
    example_review_5 => "scriptchecks.review_5", example_review_6 => "scriptchecks.review_6",
    example_review_7 => "scriptchecks.review_7", example_review_8 => "scriptchecks.review_8",
    example_review_9 => "scriptchecks.review_9", example_review_10 => "scriptchecks.review_10",
}
#[test] fn example_case_5_reuses_the_stub_for_every_loop_iteration() {
    let r = report(&mut Session::new(corpus(),"en-GB"),"scriptchecks.case_5");
    passed(&r);
    assert_eq!(r["stubbed"],json!(["loopboth.script.tell","loopboth.script.tell","loopboth.script.tell","loopboth.script.tell"]));
}
// Ticket 1278 (done 3): cases 0, 2, 14 and 15 now carry the recordings their waits need, so they pass. Ticket 1264
// had them refused for want of a recorded clock and events; those refusals are replaced, not weakened.
#[test] fn example_case_0_passes_with_its_recording() { example("scriptchecks.case_0",None); }
#[test] fn example_case_2_passes_with_its_recording() { example("scriptchecks.case_2",None); }
// Ticket 1271 runs these branches; retain the runner's outcome and no-dispatch checks as well as the chosen arm.
#[test]
fn example_case_6_takes_the_union_arm() {
    let r = report(&mut Session::new(corpus(),"en-GB"),"scriptchecks.case_6");
    passed(&r);
    assert_eq!(r["runs"][0]["steps"],json!(["typeops.union.start","typeops.union.branch","typeops.union.reading"]));
    assert_eq!(r["runs"][0]["exits"][1]["exit"],"reading");
}
#[test]
fn example_case_7_takes_the_ranges_arm() {
    let r = report(&mut Session::new(corpus(),"en-GB"),"scriptchecks.case_7");
    passed(&r);
    assert_eq!(r["runs"][0]["steps"],json!(["typeops.ranges.start","typeops.ranges.branch","typeops.ranges.negative"]));
    assert_eq!(r["runs"][0]["exits"][1]["exit"],"negative");
}
#[test] fn example_case_14_passes_with_its_recording() { example("scriptchecks.case_14",None); }
#[test] fn example_case_15_passes_with_its_nested_wait_recorded() { example("scriptchecks.case_15",None); }
#[test] fn example_review_4_refuses_wait_without_recordings() { example("scriptchecks.review_4",Some(("lifetimes.run.wait","recorded time"))); }

#[test]
fn signal_interface_occurrences_compare_as_signals() {
    let image = fixture(|docs| {
        let script = compiler_support::capsule_mut(docs,SCRIPT);
        script["ports"] = json!([port("input","in",&json!({"kind":"signal"})),port("out","out",&json!({"kind":"signal"}))]);
        let t = &mut compiler_support::capsule_mut(docs,TEST)["test"];
        t["inputs"]["input"] = json!({"signal":true});
        t["expect"]["outputs"]["out"] = json!({"signal":true});
    });
    passed(&result(&image));
}

#[test]
fn successful_stub_completion_registers_its_compensator() {
    // Ticket 1278 gives case_2 a recording, with which its run succeeds and never compensates. Without it, the wait
    // still fails uncaught and finally undoes the completed work: that is the path this test checks.
    let r = report(&mut Session::new(&without_recording("scriptchecks.case_2"),"en-GB"),"scriptchecks.case_2");
    assert_eq!(r["status"],"refused","{r}");
    assert_eq!(r["refusal"]["step"],"errorcases.s.wait");
    assert_eq!(r["stubbed"],json!(["errorcases.s.work","errorcases.s.undo"]),"successful stubs must use ordinary completion/undo handling: {r}");
    no_dispatch(&r);
}

/// The corpus image with one test capsule's recording removed (ticket 1278), so it runs as ticket 1264's tests did.
fn without_recording(test: &str) -> Image {
    let mut json = emitted(&compiler_support::corpus());
    remove_recording(&mut json["capsules"][test]["declaration"]["test"]);
    load(&json)
}

fn remove_recording(declaration: &mut Json) {
    declaration.as_object_mut().unwrap().remove("recording");
    for response in declaration["effects"]["responses"].as_array_mut().unwrap() {
        response.as_object_mut().unwrap().remove("at");
    }
}

#[test]
fn a_missing_compensation_stub_fails_even_after_an_unsupported_wait() {
    // As above, without case_2's recording (ticket 1278): with it the run succeeds and reaches no compensation.
    let mut json = emitted(&compiler_support::corpus());
    remove_recording(&mut json["capsules"]["scriptchecks.case_2"]["declaration"]["test"]);
    json["capsules"]["scriptchecks.case_2"]["declaration"]["test"]["effects"]["responses"]
        .as_array_mut().unwrap().retain(|r| r["capsule"] != "errorcases.s.undo");
    let image = load(&json);
    let r = report(&mut Session::new(&image,"en-GB"),"scriptchecks.case_2");
    mismatch(&r,"missing_stub","errorcases.s.undo",json!("stub response"),Json::Null);
}

#[test]
fn malformed_stub_outputs_are_refused_before_any_run() {
    let mut json = emitted(&declarations());
    json["capsules"][TEST]["declaration"]["test"]["effects"]["responses"][0]["outputs"] = json!({"undeclared":true});
    let r = result(&load(&json));
    assert_eq!(r["status"],"refused","{r}");
    assert_eq!(r["refusal"]["step"],SEND);
    assert!(r["refusal"]["reason"].as_str().unwrap().contains("undeclared ports"),"{r}");
    assert_eq!(r["runs"],json!([]));
    no_dispatch(&r);
}

#[test]
fn terminal_errors_declared_by_stubs_can_be_expected_without_a_catch() {
    let image = fixture(|docs| {
        let t = &mut compiler_support::capsule_mut(docs,TEST)["test"];
        t["effects"]["responses"][0]["exit"] = Json::Null;
        t["effects"]["responses"][0]["error_code"] = json!("timeout");
        t["expect"] = json!({"error_code":"timeout","exits":[{"capsule":SEND,"exit":null,"error_code":"timeout"}]});
    });
    let r = result(&image);
    passed(&r);
    assert_eq!(r["runs"][0]["steps"],json!([GO,BRANCH,SEND]));
}

#[test]
fn an_earlier_output_mismatch_is_not_hidden_by_a_matching_final_trigger() {
    let image = fixture(|docs| {
        let end2 = "qa.test_script.end_again";
        let last = capsule(docs,"step",end2,Some(json!({"name":"return"})),Some(SCRIPT));
        docs.push((end2.into(),last));
        for id in [GO,AGAIN] {
            compiler_support::capsule_mut(docs,id)["logic"]["op"] = json!({"name":"trigger","on":"event","ref":"gesture.press","from":[GO,SCRIPT]});
        }
        let script = compiler_support::capsule_mut(docs,SCRIPT);
        script["ports"][1]["value_type"] = json!({"kind":"ref","to":"capsule"});
        script["flow"][1]["to"] = json!(end2);
        script["wires"] = json!([wire(GO,"capsule",END,"out"),wire(AGAIN,"capsule",end2,"out")]);
        let t = &mut compiler_support::capsule_mut(docs,TEST)["test"];
        t["triggers"] = json!([{"capsule":GO,"payload":{"capsule":GO}}, {"capsule":AGAIN,"payload":{"capsule":SCRIPT}}]);
        t["expect"]["outputs"]["out"] = json!(SCRIPT);
    });
    let r = result(&image);
    mismatch(&r,"output","out",json!(SCRIPT),json!(GO));
    assert_eq!(r["runs"][1]["outputs"]["out"],SCRIPT);
}

// Review task-1284-finding-1: producers have one outcome per evaluation, including lazy calls and
// failures while reading their inputs. Cached rereads are not new evaluations.
mod producer_outcomes {
    use super::*;

    const PROGRAM: &str = "qa.lazy_program";
    const VALUE: &str = "qa.lazy_program.value";
    const FAIL: &str = "qa.lazy_program.a_fail";
    const LAZY: &str = "qa.test_script.lazy";

    fn declarations(fails: bool) -> Vec<(String, Json)> {
        let mut docs = super::declarations();
        let mut program = capsule(&docs,"program",PROGRAM,Some(json!({"name":"program","max_effects":0})),None);
        program["ports"] = json!([port("out","out",&json!({"kind":"bool"}))]);
        program["wires"] = json!([wire(VALUE,"out",PROGRAM,"out")]);
        let value = compiler_support::probe_capsule(&docs,"rule",VALUE,
            Some(json!({"name":"const","value_type":{"kind":"bool"},"value":true})),
            Some(json!({"capsule":PROGRAM,"host":"nodes"})));
        let lazy = capsule(&docs,"use",LAZY,Some(json!({"name":"use","component":PROGRAM,"revision":1})),Some(SCRIPT));
        let failure = compiler_support::probe_capsule(&docs,"rule",FAIL,
            Some(json!({"name":"fail","code":"refused","reason_key":"type.trace"})),
            Some(json!({"capsule":PROGRAM,"host":"nodes"})));
        docs.extend([program,value,lazy].into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        if fails { docs.push((FAIL.into(),failure)); }
        compiler_support::capsule_mut(&mut docs,BRANCH).as_object_mut().unwrap().remove("bindings");
        compiler_support::capsule_mut(&mut docs,SCRIPT)["wires"].as_array_mut().unwrap().push(wire(LAZY,"out",BRANCH,"when"));
        let test = &mut compiler_support::capsule_mut(&mut docs,TEST)["test"];
        test["bindings"].as_array_mut().unwrap().retain(|b| b["capsule"] != BRANCH);
        if fails {
            test["expect"] = json!({"error_code":"refused","exits":[
                {"capsule":LAZY,"exit":null,"error_code":"refused"},
                {"capsule":FAIL,"exit":null,"error_code":"refused"}]});
        } else {
            test["expect"]["exits"].as_array_mut().unwrap().extend([
                json!({"capsule":LAZY,"exit":"next"}),json!({"capsule":VALUE,"exit":null})]);
        }
        docs
    }

    fn once(r: &Json, id: &str, code: Option<&str>) {
        let outcomes: Vec<_> = r["runs"][0]["exits"].as_array().unwrap().iter().filter(|e| e["capsule"] == id).collect();
        let exit = (id == LAZY && code.is_none()).then_some("next");
        assert_eq!(outcomes,vec![&json!({"capsule":id,"exit":exit,"error_code":code})],"{r}");
    }

    #[test]
    fn lazy_program_failure_is_reported_as_executed() {
        let r = result(&load(&emitted(&declarations(true))));
        passed(&r);
        once(&r,LAZY,Some("refused"));
        once(&r,FAIL,Some("refused"));
    }

    #[test]
    fn lazy_program_success_is_recorded_once_across_cached_reads() {
        let mut docs = declarations(false);
        let again = "qa.test_script.read_again";
        let branch = capsule(&docs,"step",again,Some(json!({"name":"branch"})),Some(SCRIPT));
        docs.push((again.into(),branch));
        let script = compiler_support::capsule_mut(&mut docs,SCRIPT);
        script["flow"][2]["to"] = json!(again);
        script["flow"].as_array_mut().unwrap().push(edge(again,"then",SEND));
        script["wires"].as_array_mut().unwrap().push(wire(LAZY,"out",again,"when"));
        let r = result(&load(&emitted(&docs)));
        passed(&r);
        assert!(r["runs"][0]["steps"].as_array().unwrap().contains(&json!(again)),"{r}");
        once(&r,LAZY,None);
        once(&r,VALUE,None);
    }

    #[test]
    fn cached_lazy_failure_is_not_recorded_as_another_evaluation_in_catch() {
        let mut docs = declarations(true);
        let again = "qa.test_script.recover";
        let branch = capsule(&docs,"step",again,Some(json!({"name":"branch"})),Some(SCRIPT));
        docs.push((again.into(),branch));
        let script = compiler_support::capsule_mut(&mut docs,SCRIPT);
        script["flow"].as_array_mut().unwrap().push(edge(BRANCH,"catch",again));
        script["wires"].as_array_mut().unwrap().push(wire(LAZY,"out",again,"when"));
        let r = result(&load(&emitted(&docs)));
        passed(&r);
        assert!(r["runs"][0]["steps"].as_array().unwrap().contains(&json!(again)),"{r}");
        once(&r,LAZY,Some("refused"));
        once(&r,FAIL,Some("refused"));
    }

    #[test]
    fn lazy_producer_input_failure_records_both_attempted_producers_once() {
        let mut docs = declarations(false);
        let source = "qa.test_script.large";
        let ty = json!({"kind":"text","max_bytes":256,"format":"plain"});
        let large = capsule(&docs,"rule",source,Some(json!({"name":"const","value_type":ty,"value":"x".repeat(128)})),Some(SCRIPT));
        docs.push((source.into(),large));
        compiler_support::capsule_mut(&mut docs,PROGRAM)["ports"].as_array_mut().unwrap().push(port("input","in",&ty));
        let script = compiler_support::capsule_mut(&mut docs,SCRIPT);
        script["values"] = json!({"logic.value_bytes":64});
        script["wires"].as_array_mut().unwrap().push(wire(source,"out",LAZY,"input"));
        compiler_support::capsule_mut(&mut docs,TEST)["test"]["expect"] = json!({"error_code":"value_size","exits":[
            {"capsule":LAZY,"exit":null,"error_code":"value_size"},
            {"capsule":source,"exit":null,"error_code":"value_size"}]});
        let r = result(&load(&emitted(&docs)));
        passed(&r);
        once(&r,LAZY,Some("value_size"));
        once(&r,source,Some("value_size"));
    }

    #[test]
    fn program_input_admission_failure_records_the_attempted_node_once() {
        let mut docs = compiler_support::base();
        let ty = json!({"kind":"text","max_bytes":256,"format":"plain"});
        let mut program = capsule(&docs,"program",PROGRAM,Some(json!({"name":"program","max_effects":0})),None);
        program["values"] = json!({"logic.value_bytes":64});
        program["ports"] = json!([port("out","out",&json!({"kind":"optional","of":ty}))]);
        program["wires"] = json!([wire(VALUE,"out",PROGRAM,"out")]);
        let mut value = compiler_support::probe_capsule(&docs,"rule",VALUE,Some(json!({"name":"optional_make","value_type":{"kind":"optional","of":ty}})),
            Some(json!({"capsule":PROGRAM,"host":"nodes"})));
        value["bindings"] = json!([binding("value","context","example.message")]);
        let mut test = capsule(&docs,"test",TEST,None,None);
        test["test"] = json!({"target":{"capsule":PROGRAM,"revision":1},"mode":"isolated","inputs":{},
            "bindings":[{"capsule":VALUE,"port":"value","value":"x".repeat(128)}],"triggers":[],
            "effects":{"mode":"stub","responses":[]},"expect":{"error_code":"value_size","exits":[
                {"capsule":VALUE,"exit":null,"error_code":"value_size"}]}});
        docs.extend([program,value,test].into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let r = result(&load(&emitted(&docs)));
        passed(&r);
        once(&r,VALUE,Some("value_size"));
    }

    #[test]
    fn program_use_success_reports_its_declared_next_exit_once() {
        let mut docs = declarations(false);
        let wrapper = "qa.wrapper";
        let call = "qa.wrapper.call";
        let mut program = capsule(&docs,"program",wrapper,Some(json!({"name":"program","max_effects":0})),None);
        program["ports"] = json!([port("out","out",&json!({"kind":"bool"}))]);
        program["wires"] = json!([wire(call,"out",wrapper,"out")]);
        let node = compiler_support::probe_capsule(&docs,"use",call,
            Some(json!({"name":"use","component":PROGRAM,"revision":1})),
            Some(json!({"capsule":wrapper,"host":"nodes"})));
        docs.extend([program,node].into_iter().map(|c| (c["id"].as_str().unwrap().into(),c)));
        let test = &mut compiler_support::capsule_mut(&mut docs,TEST)["test"];
        test["target"]["capsule"] = json!(wrapper);
        test["inputs"] = json!({});
        test["bindings"] = json!([]);
        test["triggers"] = json!([]);
        test["effects"]["responses"] = json!([]);
        test["expect"] = json!({"outputs":{"out":true},"exits":[
            {"capsule":call,"exit":"next"},{"capsule":VALUE,"exit":null}]});
        let r = result(&load(&emitted(&docs)));
        passed(&r);
        let calls: Vec<_> = r["runs"][0]["exits"].as_array().unwrap().iter().filter(|e| e["capsule"] == call).collect();
        assert_eq!(calls,vec![&json!({"capsule":call,"exit":"next","error_code":null})],"{r}");
        once(&r,VALUE,None);
    }
}

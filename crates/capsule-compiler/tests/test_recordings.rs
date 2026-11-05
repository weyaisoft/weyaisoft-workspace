// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0026
//! Ticket 1278 acceptance tests: the compiler checks a test capsule's recording. The cases are shared with
//! test-recordings.test.mjs, which ran them on validate.mjs (since retired) until ticket 2685 left them here alone.
//!
//! Each case puts a copy of script-tests.json's scriptchecks.case_2 (target errorcases.s, which waits for
//! gesture.press and stubs two effects) under a new id, with the case's `recording` and its stubs' completion times
//! (`effects.responses[i].at`). A case naming a `base` copies that valid test instead (observability.emit_test for
//! an emit stub's time). The layout is the one tests/test_recordings.rs in capsule-runtime pins.
//! A refused case must be refused for its reason alone: one refusal, naming the recording (or the stub), with one of
//! the case's reason words in its message.
//!
//! Expected red on main: test.schema.json has no `recording` or stub `at`, so every case with either is refused as an
//! unknown field; valid cases fail on that refusal and refused cases on its reason. The case with neither passes.
mod support;
use serde_json::{json, Value};

fn cases() -> Vec<Value> {
    serde_json::from_str::<Value>(include_str!("test-recording-cases.json")).unwrap().as_array().unwrap().clone()
}

/// The case's base test (scriptchecks.case_2 unless it names another), as spec.timed_case, with this case's recording
/// and stub completion times.
fn probe(docs: &[(String, Value)], case: &Value) -> Value {
    let base = case["base"].as_str().unwrap_or("scriptchecks.case_2");
    let mut capsule = docs.iter().find_map(|(_, d)| d["capsules"].as_array().and_then(|l| l.iter().find(|c| c["id"] == base)))
        .unwrap_or_else(|| panic!("the valid corpus has {base}")).clone();
    capsule["id"] = json!("spec.timed_case");
    if case["recording"].is_null() { capsule["test"].as_object_mut().unwrap().remove("recording"); }
    else { capsule["test"]["recording"] = case["recording"].clone(); }
    for response in capsule["test"]["effects"]["responses"].as_array_mut().unwrap() {
        if let Some(at) = case["stub_at"].get(response["capsule"].as_str().unwrap()) { response["at"] = at.clone(); }
        else { response.as_object_mut().unwrap().remove("at"); }
    }
    json!({"schema":"capsuleer/change-set@1","id":"spec.timed","made_by":{"kind":"agent","id":"builder"},
        "intent":"Check a test capsule's recording.","base_world_revision":0,"check_only":true,
        "put":[{"capsule":capsule,"replaces_revision":null}],"delete":[],"text":{}})
}

fn check(case: &Value) {
    let name = case["name"].as_str().unwrap();
    let docs = support::corpus();
    let report = support::check(&docs, &[("spec.timed.json".into(), probe(&docs, case))]);
    let reasons = support::reasons(&report);
    if case["reason"].is_null() {
        assert!(report.accepted(), "{name}: {reasons:?}");
        return;
    }
    assert_eq!(report.refusals.len(), 1, "{name}: refused for its reason alone: {reasons:?}");
    let refusal = &report.refusals[0];
    let at = case["path"].as_str().unwrap();
    assert!(refusal.path.contains(at) || refusal.message.contains(at), "{name}: names the {at}: {reasons:?}");
    let message = refusal.message.to_lowercase();
    assert!(case["reason"].as_array().unwrap().iter().any(|r| message.contains(&r.as_str().unwrap().to_lowercase())),
        "{name}: {reasons:?}");
}

#[test]
fn every_shared_case_gets_its_verdict_and_reason() {
    let failed: Vec<String> = cases().iter().filter_map(|case| {
        std::panic::catch_unwind(|| check(case)).err().map(|e| e.downcast_ref::<String>().cloned().unwrap_or_default())
    }).collect();
    assert!(failed.is_empty(), "{} of {} cases failed:\n{}", failed.len(), cases().len(), failed.join("\n"));
}

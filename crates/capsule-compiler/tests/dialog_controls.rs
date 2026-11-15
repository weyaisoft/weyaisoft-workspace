// trace: BRN-0124
// FAIL-0079: a switch inside a dialog capsule binds its value by context to one of the dialog's ports, which the
// dialog's platform code sets (app/src/dialog.tsx); anywhere else a switch still needs a shared variable.
mod support;
use serde_json::Value;
use support::*;
use capsule_compiler::Report;

fn hide(docs: &[(String, Value)]) -> Vec<(String, Value)> {
    json_in("platform").into_iter().filter(|n| n.starts_with("hide")).map(|n| format!("platform/{n}"))
        .map(|p| (p.clone(), read(&p))).filter(|(_, d)| !docs.iter().any(|(_, o)| o["id"] == d["id"])).collect()
}
fn control_refusals(report: &Report) -> Vec<String> {
    report.refusals.iter().filter(|d| d.code == "T_CONTROL").map(|d| format!("{} {}", d.capsule, d.path)).collect()
}

#[test]
fn a_switch_in_a_dialog_binds_by_context_and_outside_one_is_still_refused() {
    let docs = corpus();
    let inputs = hide(&docs);
    assert!(inputs.iter().any(|(_, d)| d["id"] == "cas.hide.dont_ask"), "Hide's question ships a Don't ask again switch");
    let report = check(&docs, &inputs);
    assert_eq!(control_refusals(&report), Vec::<String>::new(), "{:?}", reasons(&report));

    // The same question with no dialog target is an ordinary panel: its switch's context binding is refused.
    let mut plain = inputs.clone();
    let (_, question) = plain.iter_mut().find(|(_, d)| d["id"] == "cas.hide").unwrap();
    question["values"].as_object_mut().unwrap().remove("placement.target");
    let report = check(&docs, &plain);
    let refused = control_refusals(&report);
    assert!(refused.iter().any(|r| r.starts_with("cas.hide.dont_ask ")), "{refused:?} {:?}", reasons(&report));
}

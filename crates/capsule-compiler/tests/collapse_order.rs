// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 IMP-0017 TST-0014
//! Ticket 2259 spec: capc reads layout.collapse_order from the shipped catalogue, so a capsule may hold either end of
//! its range (0 and 99) and is refused with T_VALUE for 100, -1, 1.5 and "50", as validate.mjs does
//! (capsuleer-schemas/collapse-order.test.mjs, and the examples in capsuleer-schemas/examples). Expected red on the
//! base commit: the setting does not exist, so capc refuses the value as an unknown setting before its value check.
mod support;
use serde_json::{json, Value};

fn probe(id: &str, value: Value) -> Value {
    let docs = support::corpus();
    let mut capsule = support::probe_capsule(&docs, "panel", id, None, None);
    capsule["values"] = json!({ "layout.collapse_order": value });
    capsule
}

#[test]
fn both_ends_of_the_collapse_order_range_are_accepted() {
    for value in [0, 99] {
        let docs = support::corpus();
        let id = format!("collapse.probe.{value}");
        let report = support::check(&docs, &[("collapse.order.json".into(), probe(&id, json!(value)))]);
        assert!(report.accepted(), "{value}: {:?}", support::reasons(&report));
    }
}

#[test]
fn a_collapse_order_out_of_range_or_not_whole_is_refused_with_t_value() {
    for (value, why) in [(json!(100), "outside 0..99"), (json!(-1), "outside 0..99"),
        (json!(1.5), "expected a whole number"), (json!("50"), "expected a whole number")] {
        let docs = support::corpus();
        let id = "collapse.probe.bad";
        let report = support::check(&docs, &[("collapse.order.bad.json".into(), probe(id, value.clone()))]);
        let reasons = support::reasons(&report);
        assert!(reasons.iter().any(|r| r.starts_with(&format!("T_VALUE {id} ")) && r.contains(why)),
            "{value}: {reasons:?}");
    }
}

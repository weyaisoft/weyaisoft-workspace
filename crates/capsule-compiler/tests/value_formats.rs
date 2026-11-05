// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0007 IMP-0010 TST-0007
//! Ticket 1322 (Codex's finding on PR 72, ticket 878): a text value with `format: "uri"` was refused with T_VALUE even
//! when it was a valid https address, because types.rs's fixed pattern `^https://[^\s]+$` didn't compile in the
//! pattern engine of the time and its `matches` helper turned that error into a mismatch. These tests check both paths
//! to types.rs's value check, a capsule's setting value and a const rule's `logic.op.value`, natively. On main
//! 092d011 they pass: the engine now reads `\s` (pattern.rs), and the differential's value-format trials
//! (differential.mjs, `formatCases`) agreed with validate.mjs on these cases until ticket 2717 retired both. They stay
//! as the regression.
mod support;
use serde_json::{json, Value};

fn uri() -> Value {
    json!({"kind":"text","format":"uri","max_bytes":256})
}

const VALID: [&str; 4] = ["https://example.com", "https://example.com/path?q=1#frag", "https://a", "https://example.com/\u{200b}"];
const INVALID: [&str; 6] = ["http://example.com", "https://", "https://exa mple.com", "https://example.com/\t", "https://example.com/\u{a0}",
    "ftp://example.com"];

#[test]
fn a_valid_https_setting_value_is_accepted_and_a_malformed_one_refused() {
    for value in VALID {
        assert_eq!(support::value_errors(&uri(), &json!(value), "value"), Vec::<String>::new(), "{value:?}");
    }
    for value in INVALID {
        let errors = support::value_errors(&uri(), &json!(value), "value");
        assert_eq!(errors.len(), 1, "{value:?}: {errors:?}");
        assert!(errors[0].contains("text has invalid format"), "{value:?}: {errors:?}");
    }
}

/// A program whose const rule holds `value` as a uri and gives it on the program's output, as a put would bring it.
fn program(value: &str) -> Vec<(String, Value)> {
    let docs = support::base();
    let home = json!({"capsule":"qa.uri","host":"nodes"});
    let mut program = support::probe_capsule(&docs, "program", "qa.uri", Some(json!({"name":"program","max_effects":0})), None);
    program["ports"] = json!([{"name":"out","direction":"out","value_type":uri()}]);
    program["wires"] = json!([{"from":{"capsule":"qa.uri.value","port":"out"},"to":{"capsule":"qa.uri","port":"out"}}]);
    let rule = support::probe_capsule(&docs, "rule", "qa.uri.value", Some(json!({"name":"const","value_type":uri(),"value":value})), Some(home));
    vec![("qa.uri.json".into(), program), ("qa.uri.value.json".into(), rule)]
}

#[test]
fn a_valid_https_const_value_passes_the_types_phase_and_a_malformed_one_is_t_value() {
    for value in VALID {
        let report = support::check(&support::base(), &program(value));
        assert!(report.accepted(), "{value:?}: {:?}", support::reasons(&report));
    }
    for value in INVALID {
        let report = support::check(&support::base(), &program(value));
        let reasons = support::reasons(&report);
        assert!(reasons.iter().any(|r| r.starts_with("T_VALUE qa.uri.value ") && r.contains("logic.op.value")),
            "{value:?}: {reasons:?}");
        assert!(reasons.iter().all(|r| r.contains("qa.uri.value") && r.starts_with("T_VALUE")), "{value:?}: only the value is refused: {reasons:?}");
    }
}

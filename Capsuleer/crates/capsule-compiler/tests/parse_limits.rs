// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Ticket 2717: the differential's parse-limit probes, kept when it was deleted with validate.mjs. The refused side
//! of each limit is pinned in the corpus (examples/invalid/parse-*.json); these hold the accepted side too: 64 levels
//! of nesting pass and 65 are refused with P_JSON_DEPTH, arrays alone or mixed with objects, and paired surrogate
//! escapes, an escaped backslash before `ud800` and ordinary Unicode text pass, while an unpaired surrogate in a string
//! or a property name is refused with P_JSON_SURROGATE. Each probe is valid JSON (as JSON.parse reads it) and fits its
//! schema, so nothing but the parse contract can refuse it.
mod support;
use capsule_compiler::Phase;

/// A setting value whose value is nested `levels` deep, arrays alone or alternating with objects.
fn nested(levels: usize, mixed: bool) -> String {
    let mut value = "0".to_string();
    for i in 0..levels - 1 {
        value = if mixed && i % 2 == 1 { format!("{{\"item\":{value}}}") } else { format!("[{value}]") };
    }
    format!("{{\"schema\":\"capsuleer/setting-value@1\",\"capsule\":\"rooms.main\",\"setting\":\"layout.width\",\"scope\":\"shared\",\"value\":{value},\"revision\":1,\"changed_ms\":0,\"changed_by\":\"probe\"}}")
}
/// A text document with one entry holding `value`, written as JSON source.
fn text(value: &str) -> String {
    format!("{{\"schema\":\"capsuleer/text@1\",\"locale\":\"en-GB\",\"entries\":{{\"probe\":\"{value}\"}}}}")
}

#[test]
fn each_parse_limit_refuses_one_past_its_boundary_and_accepts_up_to_it() {
    let mut cases: Vec<(String, String, Option<&str>)> = vec![
        ("depth-64".into(), nested(64, false), None),
        ("depth-65".into(), nested(65, false), Some("P_JSON_DEPTH")),
        ("depth-mixed-64".into(), nested(64, true), None),
        ("depth-mixed-65".into(), nested(65, true), Some("P_JSON_DEPTH")),
        ("review-depth-131".into(), nested(131, false), Some("P_JSON_DEPTH")),
    ];
    let quoted_brackets = format!("\\\"{}\\\"", "[".repeat(70));
    for (name, value, code) in [
        ("paired-surrogate", r"\ud800\udc00", None),
        ("paired-surrogate-upper", r"\udbff\udfff", None),
        ("high-surrogate", r"\ud800", Some("P_JSON_SURROGATE")),
        ("low-surrogate", r"\udfff", Some("P_JSON_SURROGATE")),
        ("reversed-surrogates", r"\udc00\ud800", Some("P_JSON_SURROGATE")),
        ("interrupted-pair", r"\ud800x\udc00", Some("P_JSON_SURROGATE")),
        ("two-high-surrogates", r"\ud800\ud800", Some("P_JSON_SURROGATE")),
        ("escaped-backslash", r"\\ud800", None),
        ("quoted-brackets", quoted_brackets.as_str(), None),
        ("unicode-text", "\u{10000}", None),
    ] {
        cases.push((name.into(), text(value), code));
    }
    cases.push(("surrogate-key".into(), nested(1, false).replace("\"value\":0", r#""value":{"\ud800":"value"}"#), Some("P_JSON_SURROGATE")));

    let mut session = support::session(&support::corpus());
    for (name, source, code) in &cases {
        let file = format!("{name}.json");
        let report = session.check_documents(&[(file.as_str(), source.as_str())], 0);
        match code {
            Some(code) => assert_eq!(report.refusals.iter().map(|d| d.code).collect::<Vec<_>>(), [*code], "{name}: {:?}", support::reasons(&report)),
            None => assert!(!report.refusals.iter().any(|d| matches!(d.phase, Phase::Parse | Phase::Schema)),
                "{name} passes parse and schema checks: {:?}", support::reasons(&report)),
        }
    }
}

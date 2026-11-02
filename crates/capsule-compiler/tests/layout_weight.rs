// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 IMP-0017 TST-0014
//! Ticket 2250 spec: real capc accepts weight values and refuses bad values for their type/range, not as unknown.
mod support;
use serde_json::json;
use support::*;

fn baseline() -> Vec<(String, serde_json::Value)> {
    corpus().into_iter().filter(|(name, _)| !name.ends_with("/layout-weight.json")).collect()
}

#[test]
fn d1_valid_own_weight_example() {
    let path = "examples/valid/layout-weight.json";
    let report = check(&baseline(), &[(path.into(), read(path))]);
    assert!(report.refusals.is_empty(), "{:?}", reasons(&report));
}

macro_rules! accepted {
    ($test:ident, $scope:literal, $spelling:literal) => {
        #[test]
        fn $test() {
            let scope = $scope;
            let mut value = read("examples/invalid/layout-weight-high.json");
            value["scope"] = json!(scope);
            if scope == "personal" { value["person"] = json!("ann"); }
            value["value"] = serde_json::from_str($spelling).unwrap();
            let report = check(&baseline(), &[("weight-probe.json".into(), value)]);
            assert!(report.refusals.is_empty(), "{scope} {}: {:?}", $spelling, reasons(&report));
        }
    };
}
accepted!(d1_shared_zero, "shared", "0");
accepted!(d1_shared_one, "shared", "1");
accepted!(d1_shared_hundred, "shared", "100");
accepted!(d1_shared_decimal_spelling, "shared", "1.0");
accepted!(d1_shared_exponent_spelling, "shared", "1e0");
accepted!(d1_personal_zero, "personal", "0");
accepted!(d1_personal_one, "personal", "1");
accepted!(d1_personal_hundred, "personal", "100");
accepted!(d1_personal_decimal_spelling, "personal", "1.0");
accepted!(d1_personal_exponent_spelling, "personal", "1e0");

macro_rules! refusal {
    ($test:ident, $file:literal, $reason:literal) => {
        #[test]
        fn $test() {
            let path = concat!("examples/invalid/layout-weight-", $file, ".json");
            let report = check(&baseline(), &[(path.into(), read(path))]);
            let errors = reasons(&report);
            assert_eq!(errors.len(), 1, "{errors:?}");
            assert!(errors[0].contains("layout.weight") && errors[0].contains($reason), "{errors:?}");
            assert!(!errors[0].contains("unknown setting"), "{errors:?}");
        }
    };
}
refusal!(d1_high_is_a_range_refusal, "high", "outside 0..100");
refusal!(d1_low_is_a_range_refusal, "low", "outside 0..100");
refusal!(d1_fraction_is_a_type_refusal, "fraction", "whole number");
refusal!(d1_string_is_a_type_refusal, "string", "whole number");

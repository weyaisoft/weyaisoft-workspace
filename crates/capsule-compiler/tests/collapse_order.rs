// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 IMP-0017 TST-0014
//! Ticket 2259 spec: capc reads layout.collapse_order from the shipped catalogue, so a capsule may hold either end of
//! its range (0 and 99) and is refused with T_VALUE for 100, -1, 1.5 and "50", as the retired validate.mjs
//! did (capsuleer-schemas/collapse-order.test.mjs, and the examples in capsuleer-schemas/examples). Expected red on the
//! base commit: the setting does not exist, so capc refuses the value as an unknown setting before its value check.
//! Ticket 2685: collapse-order.test.mjs's other cases moved here: the definition, its ledger entry, its en-GB words and
//! the README's Layout row, and each refused example refused with the reason expect.json pins. Ticket 2717: that pin is
//! now capc's own, in examples/expect-capc.json, since validate.mjs and its examples/invalid/expect.json were retired.
mod support;
use serde_json::{json, Value};

const ID: &str = "layout.collapse_order";

#[test]
fn the_catalogue_defines_it_as_a_whole_number_0_to_99_default_50_for_everyone_and_for_you() {
    let catalogue = support::read("catalogue/settings.json");
    let setting = catalogue["settings"].as_array().unwrap().iter().find(|s| s["id"] == ID).expect("the catalogue defines layout.collapse_order");
    assert_eq!(setting["group"], "layout");
    assert_eq!(setting["value_type"], json!({"kind": "int", "min": 0, "max": 99}));
    assert_eq!(setting["default"], 50);
    assert_eq!(setting["scopes"], json!(["shared", "personal"]));
    assert_eq!(setting["label_key"], format!("setting.{ID}.label"));
    assert_eq!(setting["help_key"], format!("setting.{ID}.help"));
}

#[test]
fn the_ledger_lists_it_and_english_names_what_it_does_for_a_host_that_runs_out_of_room() {
    assert!(support::read("catalogue/setting-ledger.json")["settings"].as_array().unwrap().contains(&json!(ID)), "the setting ledger lists {ID}");
    let words = support::read("catalogue/text.en-GB.json")["entries"].clone();
    let label = words[format!("setting.{ID}.label")].as_str().expect("an English label").to_lowercase();
    let help = words[format!("setting.{ID}.help")].as_str().expect("English help").to_lowercase();
    assert!(label.contains("collapse"), "{label}");
    assert!(help.contains("0 to 99"), "{help}");
    assert!(["icon", "narrow", "room", "order"].iter().any(|w| help.contains(w)), "{help}");
    let readme = std::fs::read_to_string(support::root().join("README.md")).unwrap();
    let row = readme.lines().find(|l| l.starts_with("| Layout")).unwrap_or("").to_lowercase();
    assert!(row.contains("collapse order"), "the README's Layout row names the collapse order");
}

#[test]
fn the_valid_example_holds_the_top_of_the_range_and_each_refused_example_gives_its_pinned_reason() {
    assert_eq!(support::read("examples/valid/collapse-order.json")["values"][ID], 99);
    let corpus = support::corpus();
    let report = support::check(&corpus, &[]);
    assert!(report.accepted(), "the valid example is accepted with the corpus: {:?}", support::reasons(&report));
    let expect = support::read("examples/expect-capc.json");
    for (file, why) in [("collapse-order-above.json", "100 is outside 0..99"), ("collapse-order-below.json", "-1 is outside 0..99"),
        ("collapse-order-fraction.json", "expected a whole number"), ("collapse-order-text.json", "expected a whole number")] {
        assert_eq!(expect[file]["code"], "T_VALUE", "{file}: expect-capc.json pins capc's code");
        let pinned = expect[file]["message"].as_str().unwrap_or_default();
        assert!(pinned.contains(why), "{file}: expect-capc.json pins the reason capc gives, got {pinned:?}");
        let path = format!("examples/invalid/{file}");
        let found = support::reasons(&support::check(&corpus, &[(path.clone(), support::read(&path))]));
        assert!(found.iter().any(|r| r.to_lowercase().contains(&why.to_lowercase())), "{file}: expected a refusal containing {why:?}, got {found:?}");
    }
}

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

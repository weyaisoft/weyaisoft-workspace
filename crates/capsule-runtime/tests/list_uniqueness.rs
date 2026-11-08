// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 ARC-0013 IMP-0011 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 TST-0024
use capsule_runtime::{Decimal, Value};
use serde_json::{json, Value as Json};
use std::collections::BTreeMap;

fn decimal_list() -> Json {
    json!({"kind":"list","item":{"kind":"decimal","unit":"count"},"unique":true})
}

fn decimal(spelling: &str) -> Value {
    Value::Decimal {
        value: Decimal::parse(spelling).expect("a valid decimal"),
        unit: "count".into(),
    }
}

fn list(values: Vec<Value>) -> Value {
    Value::List(values)
}

#[test]
fn written_decimal_spellings_stay_distinct() {
    let vt = decimal_list();
    for written in [
        json!(["1", "1.0"]),
        json!(["1.00", "1.000"]),
        json!(["0", "-0"]),
    ] {
        let value = Value::parse(&vt, &written)
            .expect("plain-canonical uniqueness accepts these spellings");
        assert_eq!(value.to_json(), written);
        value
            .check(&vt)
            .expect("written distinctions survive decoding");
    }
}

#[test]
fn host_built_decimal_spellings_stay_distinct() {
    let vt = decimal_list();
    let built = [
        list(vec![decimal("1"), decimal("1.0")]),
        list(vec![decimal("1.00"), decimal("1.000")]),
        list(vec![decimal("0"), decimal("-0")]),
    ];
    for value in built {
        value
            .check(&vt)
            .expect("the values' written forms remain distinct");
    }
}

#[test]
fn nested_decimal_lists_stay_distinct() {
    let item = json!({"kind":"decimal","unit":"count"});
    let vt = json!({
        "kind": "object",
        "fields": {
            "direct": {"kind":"list","item":item,"unique":true},
            "mapped": {"kind":"map","value":{"kind":"list","item":item,"unique":true}},
            "optional": {"kind":"optional","of":{"kind":"list","item":item,"unique":true}},
            "union": {"kind":"union","cases":{"numbers":{"kind":"list","item":item,"unique":true}}}
        },
        "required": ["direct", "mapped", "optional", "union"]
    });
    let written = json!({
        "direct": ["1", "1.0"],
        "mapped": {"key": ["1", "1.0"]},
        "optional": ["1", "1.0"],
        "union": {"case": "numbers", "value": ["1", "1.0"]}
    });
    let parsed = Value::parse(&vt, &written).expect("each written list is unique");
    parsed
        .check(&vt)
        .expect("nested written distinctions survive decoding");

    let built = Value::Record(BTreeMap::from([
        ("direct".into(), list(vec![decimal("1"), decimal("1.0")])),
        (
            "mapped".into(),
            Value::Map(BTreeMap::from([(
                "key".into(),
                list(vec![decimal("1"), decimal("1.0")]),
            )])),
        ),
        (
            "optional".into(),
            Value::Optional(Some(Box::new(list(vec![decimal("1"), decimal("1.0")])))),
        ),
        (
            "union".into(),
            Value::Union {
                case: "numbers".into(),
                value: Box::new(list(vec![decimal("1"), decimal("1.0")])),
            },
        ),
    ]));
    built
        .check(&vt)
        .expect("nested built distinctions survive decoding");
}

#[test]
fn equal_written_decimals_still_repeat() {
    let vt = decimal_list();
    let error = Value::parse(&vt, &json!(["1", "1"])).expect_err("written duplicates are refused");
    assert_eq!(error, "the list's items repeat");

    let error = list(vec![decimal("1"), decimal("1")])
        .check(&vt)
        .expect_err("built duplicates are refused");
    assert_eq!(error.reason, "the list's items repeat");
    assert_eq!(error.code, capsule_runtime::value::REFUSED);
}

#[test]
fn numeric_descriptors_keep_plain_canonical_uniqueness() {
    let vt = json!({"kind":"list","item":{"kind":"int"},"unique":true});
    let error =
        Value::parse(&vt, &json!([1, 1.0])).expect_err("canonical numeric spellings repeat");
    assert_eq!(error, "the list's items repeat");
}

// Goal 11 (REQ-0039), the one-capsule experiment's key-order case at run time: a record or map is equal to the same
// fields written in another order, so a unique list holding both repeats, and one really different field does not.
#[test]
fn records_and_maps_written_in_any_key_order_are_equal() {
    let record = json!({"kind":"object","fields":{"n":{"kind":"int"},"flag":{"kind":"bool"}}});
    let map = json!({"kind":"map","value":{"kind":"int"}});
    for (vt, one, other) in [
        (&record, json!({"n": 1, "flag": true}), json!({"flag": true, "n": 1})),
        (&map, json!({"b": 1, "a": 2}), json!({"a": 2, "b": 1})),
    ] {
        let (one, other) = (Value::parse(vt, &one).expect("valid"), Value::parse(vt, &other).expect("valid"));
        assert_eq!(one, other, "{vt}");
        let unique = json!({"kind":"list","item":vt,"unique":true});
        assert_eq!(list(vec![one, other]).check(&unique).expect_err("they repeat").reason, "the list's items repeat");
    }
    let unique = json!({"kind":"list","item":record,"unique":true});
    let error = Value::parse(&unique, &json!([{"n": 1, "flag": true}, {"flag": true, "n": 1}])).expect_err("written repeats");
    assert_eq!(error, "the list's items repeat");
    Value::parse(&unique, &json!([{"n": 1, "flag": true}, {"flag": false, "n": 1}])).expect("one field differs");
    let different = Value::parse(&record, &json!({"flag": true, "n": 2})).expect("valid");
    assert_ne!(Value::parse(&record, &json!({"n": 1, "flag": true})).expect("valid"), different);
}

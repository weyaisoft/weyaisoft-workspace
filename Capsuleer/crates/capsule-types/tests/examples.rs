// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Every valid example (and every valid app image) deserialises into the generated types; refused examples that
//! fail only for structure don't.
use capsule_types::Document;
use std::{fs, path::PathBuf};

fn schemas_dir(relative: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas").join(relative)
}

fn json_files(relative: &str) -> Vec<PathBuf> {
    let dir = schemas_dir(relative);
    let mut files: Vec<PathBuf> = fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("{}: {e}", dir.display()))
        .map(|entry| entry.expect("directory entry").path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
        .collect();
    files.sort();
    files
}

fn parse(path: &PathBuf) -> Result<Document, String> {
    let text = fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    Document::parse(&text)
}

#[test]
fn every_valid_example_deserialises() {
    let mut failures = Vec::new();
    let mut read = 0;
    for dir in ["examples/valid", "examples/app-image/valid"] {
        let files = json_files(dir);
        assert!(!files.is_empty(), "{dir} holds no examples");
        for path in files {
            read += 1;
            if let Err(e) = parse(&path) {
                failures.push(format!("{}: {e}", path.display()));
            }
        }
    }
    assert!(failures.is_empty(), "{} of {read} valid documents don't deserialise:\n{}", failures.len(), failures.join("\n"));
}

#[test]
fn refused_examples_that_fail_for_structure_do_not_deserialise() {
    // Each is refused by capc for its structure alone (as by the retired validate.mjs); the serde error names the same
    // field or value.
    for (file, names) in [
        ("package-with-script.json", "`script`"),  // unknown field "script"
        ("capsule-no-maker.json", "`origin`"),     // missing "origin"
        ("state-field-lifetime.json", "`forever`"), // "forever" is not one of the lifetimes
    ] {
        let path = schemas_dir("examples/invalid").join(file);
        match parse(&path) {
            Ok(_) => panic!("{file} deserialised, but its structure is refused"),
            Err(e) => assert!(e.contains(names), "{file}: expected an error naming {names}, got {e}"),
        }
    }
}

#[test]
fn an_explicit_null_is_kept_apart_from_an_absent_field() {
    use capsule_types::{keymap::TargetSetting, trace::{TraceStepsItem, TraceStepsItemExit}};
    use serde_json::{json, Value};
    let set = |extra: Value| {
        let mut target = json!({"kind": "setting", "setting": "layout.width", "do": "set"});
        for (k, v) in extra.as_object().expect("an object") {
            target[k] = v.clone();
        }
        serde_json::from_value::<TargetSetting>(target)
    };
    // An optional field: absent is None, an explicit null is Some(null) where the type allows null.
    assert_eq!(set(json!({"value": null})).expect("null is a value to set").value, Some(Value::Null));
    assert_eq!(set(json!({})).expect("the value may be omitted").value, None);
    assert_eq!(set(json!({"value": 240})).expect("a value").value, Some(json!(240)));
    // A null where the type allows none is refused, not read as absent.
    assert!(set(json!({"scope": null})).is_err(), "scope can't be null");
    // A required nullable field: null is None, and leaving it out is refused.
    let step = json!({"capsule": "x.step", "op": "not", "inputs": {}, "outputs": {}, "exit": null, "error_code": null});
    // Ticket 188 made exit a token, null or a redacted outcome, so null is one of three variants, not Option's None.
    assert_eq!(serde_json::from_value::<TraceStepsItem>(step.clone()).expect("null exit").exit, TraceStepsItemExit::Null(()));
    let mut missing = step;
    missing.as_object_mut().expect("an object").remove("exit");
    assert!(serde_json::from_value::<TraceStepsItem>(missing).is_err(), "exit is required");
}

#[test]
fn integer_fields_accept_equivalent_json_spellings() {
    use capsule_types::{app_image::AppImageFormatVersion, Integer};
    let mut document: serde_json::Value = serde_json::from_str(
        &fs::read_to_string(schemas_dir("examples/valid/rule-gate.json")).unwrap(),
    ).unwrap();
    // created_ms permits zero, so this generated field also exercises -0.
    document["origin"]["created_ms"] = serde_json::Value::Null;
    let template = serde_json::to_string(&document).unwrap();
    for (spelling, expected) in [
        ("1", 1), ("1.0", 1), ("1e0", 1), ("10e-1", 1), ("-0", 0),
        ("9007199254740991.0", 9007199254740991),
        ("-9007199254740991.0", -9007199254740991),
    ] {
        let text = template.replace("\"created_ms\":null", &format!("\"created_ms\":{spelling}"));
        let Document::Capsule(value) = Document::parse(&text).unwrap_or_else(|e| panic!("{spelling}: {e}")) else {
            panic!("expected a capsule");
        };
        assert_eq!(value.origin.created_ms, Integer(expected));
        if expected == 1 {
            assert!(serde_json::from_str::<AppImageFormatVersion>(spelling).is_ok(), "constant {spelling}");
        }
    }
    for spelling in [
        "1.5", "1e20", "-1e20", "9223372036854775808", "-9223372036854775809",
        "9007199254740993.0", "9007199254740992.0", "-9007199254740992.0", "1e300",
    ] {
        assert!(serde_json::from_str::<Integer>(spelling).is_err(), "direct integer {spelling} was accepted");
        let text = template.replace("\"created_ms\":null", &format!("\"created_ms\":{spelling}"));
        assert!(Document::parse(&text).is_err(), "invalid integer {spelling} was accepted");
    }
    assert!(serde_json::from_str::<AppImageFormatVersion>("1.5").is_err());
    assert_eq!(serde_json::from_str::<Vec<Option<Integer>>>("[1.0,null,10e-1,-0]").unwrap(),
        vec![Some(Integer(1)), None, Some(Integer(1)), Some(Integer(0))]);
    for value in [i64::MIN, i64::MAX] {
        assert_eq!(serde_json::from_str::<Integer>(&value.to_string()).unwrap(), Integer(value));
        let text = template.replace("\"created_ms\":null", &format!("\"created_ms\":{value}"));
        let Document::Capsule(document) = Document::parse(&text).unwrap() else { panic!("expected a capsule") };
        assert_eq!(document.origin.created_ms, Integer(value));
    }
}

#[test]
fn a_document_must_name_a_known_schema() {
    assert!(Document::parse(r#"{"id": "x"}"#).unwrap_err().contains("no schema field"));
    assert!(Document::parse(r#"{"schema": "capsuleer/nothing@1"}"#).unwrap_err().contains("unknown document schema"));
    assert!(Document::SCHEMAS.contains(&"capsuleer/capsule@1"));
}

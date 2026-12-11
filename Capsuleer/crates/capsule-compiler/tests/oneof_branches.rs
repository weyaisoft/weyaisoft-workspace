// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039
// trace: REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 REQ-0026 REQ-0037 ARC-0009 IMP-0007 IMP-0008 TST-0022
//! Ticket 2685: oneof-cases.mjs's cases, which app-image.test.mjs and renderer-props.test.mjs ran on their own copies of
//! the retired validate.mjs's schema checker, run on the compiler's (ticket 1606: a oneOf miss names the branch capc
//! names). The intended branch is the one branch whose discriminating constants match the value; with none, or more
//! than one, the miss stays "matches 0 of oneOf", and the branch with the fewest failures (the first of equals) is the
//! closest. Each case runs through both of the compiler's entry points, Schemas::check and Schemas::check_image.
//! Reasons are in the compiler's words: `outside maximum 1` for the reference checker's `above 1` and `violates
//! maxLength` for `longer than 2`.
use capsule_compiler::Schemas;
use serde_json::{json, Value};

fn loose(name: &str) -> Value {
    json!({"type": "object", "required": ["name"], "properties": {"name": {"const": name}}})
}
fn strict(name: Value) -> Value {
    json!({"type": "object", "additionalProperties": false, "required": ["name"], "properties": {"name": name, "n": {"type": "integer", "maximum": 1}}})
}
/// A schema with these properties added to a branch's.
fn with_properties(mut branch: Value, extra: Value) -> Value {
    for (k, v) in extra.as_object().unwrap() {
        branch["properties"][k] = v.clone();
    }
    branch
}
fn plain() -> Value {
    json!({"oneOf": [strict(json!({"const": "a"})), loose("b")]})
}
/// The intended branch has more failures than another, so a fewest-failures choice would name the other one.
fn too_many() -> Value {
    json!({"name": "a", "n": 2, "x": 1, "y": 1})
}
/// Each failure as `path: message`, through both entry points (which must agree).
fn run(schema: &Value, value: &Value) -> Vec<String> {
    let schemas = Schemas::default();
    let words = |errors: Vec<capsule_compiler::Diagnostic>| errors.into_iter().map(|d| format!("{}: {}", d.path, d.message)).collect::<Vec<_>>();
    let checked = words(schemas.check(schema, value, "$", schema, ""));
    assert_eq!(checked, words(schemas.check_image(schema, value)), "{schema} {value}: both entry points agree");
    checked
}
/// The first failure of the branch with the fewest (the first of equals): the reference checker's closest branch.
fn closest(schema: &Value, value: &Value) -> String {
    let schemas = Schemas::default();
    schema["oneOf"].as_array().unwrap().iter()
        .map(|b| schemas.check(b, value, "$", schema, "").into_iter().map(|d| format!("{}: {}", d.path, d.message)).collect::<Vec<_>>())
        .min_by_key(Vec::len).unwrap()[0].clone()
}

#[test]
fn a_value_matching_its_branch_is_accepted() {
    assert_eq!(run(&plain(), &json!({"name": "a", "n": 1})), Vec::<String>::new());
}

#[test]
fn an_intended_branch_names_its_own_reason() {
    let missing_ref = {
        let mut branch = strict(json!({"const": "a"}));
        branch["properties"]["unused"] = json!({"$ref": "#/$defs/Absent"});
        json!({"oneOf": [branch, loose("b")]})
    };
    let mut flat = too_many();
    flat["name"] = json!(1.0);
    let mut null = too_many();
    null["name"] = Value::Null;
    // [what it shows, schema, value, a reason the report must contain, a reason it must not]
    let cases = [
        ("a const discriminator names its branch over one with fewer errors", plain(), too_many(), "$.n: outside maximum 1", "$.name: must be \"b\""),
        ("a single-value enum is a discriminator", json!({"oneOf": [strict(json!({"enum": ["a"]})), loose("b")]}), too_many(), "$.n: outside maximum 1", "$.name: must be \"b\""),
        ("a branch reached through $ref keeps its discriminator",
            json!({"$defs": {"A": strict(json!({"const": "a"}))}, "oneOf": [{"$ref": "#/$defs/A"}, loose("b")]}), too_many(), "$.n: outside maximum 1", "$.name: must be \"b\""),
        ("a discriminator inside allOf counts",
            json!({"oneOf": [{"type": "object", "additionalProperties": false, "properties": {"name": {}, "n": {"maximum": 1}},
                "allOf": [{"required": ["name"], "properties": {"name": {"const": "a"}}}]}, loose("b")]}),
            too_many(), "$.n: outside maximum 1", "$.name: must be \"b\""),
        ("a nested discriminator such as op.name counts",
            json!({"oneOf": [{"type": "object", "properties": {"op": strict(json!({"const": "a"}))}}, {"type": "object", "properties": {"op": loose("b")}}]}),
            json!({"op": too_many()}), "$.op.n: outside maximum 1", "$.op.name: must be \"b\""),
        ("a constant every branch shares is not a discriminator, so a deeper one decides",
            json!({"oneOf": [{"type": "object", "properties": {"schema": {"const": "s@1"}, "op": strict(json!({"const": "a"}))}},
                {"type": "object", "properties": {"schema": {"const": "s@1"}, "op": loose("b")}}]}),
            json!({"schema": "s@1", "op": too_many()}), "$.op.n: outside maximum 1", "$.op.name: must be \"b\""),
        ("the shallowest discriminator decides, not a deeper constant the value contradicts",
            json!({"oneOf": [{"type": "object", "additionalProperties": false, "required": ["name"],
                "properties": {"name": {"const": "a"}, "inner": {"properties": {"kind": {"const": "x"}}}, "n": {"maximum": 1}}},
                {"type": "object", "required": ["name"], "properties": {"name": {"const": "b"}, "inner": {"properties": {"kind": {"const": "y"}}}}}]}),
            json!({"name": "a", "inner": {"kind": "y"}, "n": 2, "x": 1}), "$.inner.kind: must be \"x\"", "$.name: must be \"b\""),
        ("a referenced property enum identifies its branch",
            json!({"$defs": {"Tag": {"enum": ["a"]}}, "oneOf": [strict(json!({"$ref": "#/$defs/Tag"})), loose("b")]}), too_many(), "$.n: outside maximum 1", "$.name: must be \"b\""),
        ("an unresolved ref on an absent optional property supplies no discriminator", missing_ref, too_many(), "$.n: outside maximum 1", "$.name: must be \"b\""),
        ("numeric aliases use JSON numeric equality", json!({"oneOf": [strict(json!({"enum": [1]})), loose("b")]}), flat, "$.n: outside maximum 1", "$.name: must be \"b\""),
        ("null is a matching constant rather than a missing property", json!({"oneOf": [strict(json!({"const": null})), loose("b")]}), null, "$.n: outside maximum 1", "$.name: must be \"b\""),
        ("a dotted property name is distinct from a nested path",
            json!({"oneOf": [{"type": "object", "additionalProperties": false, "properties": {"a.b": {"const": "flat"}, "n": {"maximum": 1}}},
                {"type": "object", "properties": {"a": {"properties": {"b": {"const": "nested"}}}}}]}),
            json!({"a.b": "flat", "n": 2, "a": {"b": "wrong"}, "x": 1}), "$.n: outside maximum 1", "$.a.b: must be \"nested\""),
    ];
    for (shows, schema, value, want, not) in cases {
        let errors = run(&schema, &value);
        assert!(errors.iter().any(|e| e.contains(want)), "{shows}: the report names {want:?}; got {errors:?}");
        assert!(!errors.iter().any(|e| e.contains(not)), "{shows}: the report doesn't name {not:?}; got {errors:?}");
    }
}

#[test]
fn without_one_intended_branch_the_miss_keeps_its_report_and_closest_branch() {
    let twins = json!({"oneOf": [
        with_properties(json!({"type": "object", "additionalProperties": false, "required": ["name", "a"], "properties": {"name": {"const": "t"}}}), json!({"a": {}})),
        with_properties(json!({"type": "object", "additionalProperties": false, "required": ["name", "b"], "properties": {"name": {"const": "t"}}}), json!({"b": {}})),
        loose("u")]});
    let data = {
        let branch = with_properties(strict(json!({"enum": ["a", "c"]})), json!({"value_type": {"properties": {"kind": {"const": "list"}}}}));
        json!({"oneOf": [branch, loose("b")]})
    };
    // [what it shows, schema, value, the closest branch's first failure]
    let cases = [
        ("no branch's discriminator matches", plain(), json!({"name": "c", "n": 2, "x": 1}), "$.name: must be \"b\""),
        ("the value has no discriminator", plain(), json!({"n": 2}), "$: missing \"name\""),
        ("the value is not an object", plain(), json!(7), "$: expected object, got integer"),
        ("two branches' discriminators match", twins, json!({"name": "t"}), "$: missing \"a\""),
        ("the branches have no discriminator", json!({"oneOf": [{"type": "string", "maxLength": 2}, {"type": "integer", "maximum": 5}]}), json!("abc"), "$: violates maxLength"),
        ("data inside a multi-value enum branch does not identify an unknown op", data,
            json!({"name": "unknown", "n": 2, "x": 1, "y": 1, "value_type": {"kind": "list"}}), "$.name: must be \"b\""),
    ];
    for (shows, schema, value, nearest) in cases {
        assert_eq!(run(&schema, &value), ["$: matches 0 of oneOf"], "{shows}: keeps the miss");
        assert_eq!(closest(&schema, &value), nearest, "{shows}: the closest branch");
    }
    let double = json!({"oneOf": [loose("x"), {"type": "object"}]});
    assert_eq!(run(&double, &json!({"name": "x"})), ["$: matches 2 of oneOf"], "a value matching two branches");
}

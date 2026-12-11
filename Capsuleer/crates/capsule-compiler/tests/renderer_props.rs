// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0023 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0012 ARC-0018 IMP-0022 TST-0009
// trace: TST-0022 BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0026 BRN-0039
//! renderer-props.test.mjs, ported: the renderer contract table, every example capsule's props against its renderer's
//! contract, and the props and contract examples, each refused one for its stated reason. Contracts are checked by the
//! compiler's schema checker against renderer-props.schema.json, values by the compiler's value checker.
mod support;
use serde_json::{json, Map, Value};
use support::*;

const FORMAT: &str = "urn:capsuleer:renderer-props:1";
fn examples(dir: &str) -> Vec<(String, Value)> {
    // expect.json pins the checkers' reasons (renderer_props_checkers.rs); it isn't an example.
    json_in(format!("examples/renderer-props/{dir}")).into_iter().filter(|n| n != "expect.json").map(|n| { let v = read(format!("examples/renderer-props/{dir}/{n}")); (n, v) }).collect()
}
fn obj(v: &Value) -> &Map<String, Value> {
    v.as_object().unwrap()
}

/// A contract (`/$defs/Contract`) or a whole table (``) against the format, then every optional input's default
/// against its value type.
fn check_contracts(node: &Value, pointer: &str, label: &str) -> Vec<String> {
    let set = schema_set();
    let mut errs = schema_errors(&set, FORMAT, pointer, node, label);
    let contracts: Vec<(String, &Value)> = if pointer == "/$defs/Contract" {
        vec![(label.into(), node)]
    } else {
        node["renderers"].as_object().into_iter().flatten().map(|(id, c)| (format!("{label}.renderers.{id}"), c)).collect()
    };
    if !errs.is_empty() {
        // Unions without a unique discriminator retain S_ALTERNATIVE; ask the
        // branch directly for the reference checker's closest reason there.
        let failed = |errs: &[String], at: &str| errs.iter().any(|e| *e == format!("{at}: matches 0 of oneOf"));
        for (at, contract) in &contracts {
            if failed(&errs, at) {
                errs.extend(closest_errors(&set, FORMAT, "/$defs/Contract", contract, at));
            }
            for (name, input) in contract["props"].as_object().into_iter().flatten() {
                let at = format!("{at}.props.{name}");
                if failed(&errs, &at) {
                    errs.extend(closest_errors(&set, FORMAT, "/$defs/Prop", input, &at));
                }
                let at = format!("{at}.value_type");
                if failed(&errs, &at) {
                    errs.extend(closest_errors(&set, "urn:capsuleer:value-types:1", "/$defs/ValueType", &input["value_type"], &at));
                }
            }
        }
        return errs;
    }
    let mut errs = vec![];
    for (at, contract) in contracts {
        for (name, input) in obj(&contract["props"]) {
            if input["required"] != true {
                errs.extend(value_errors(&input["value_type"], &input["default"], &format!("{at}.props.{name}.default")));
            }
        }
    }
    errs
}
/// Props against a contract: no prop it doesn't name, every required input given, each value fitting its type;
/// optional inputs left out take their defaults.
fn check_props(renderer: &str, contract: &Value, props: &Value) -> (Vec<String>, Map<String, Value>) {
    let (mut errs, mut resolved) = (vec![], Map::new());
    for name in obj(props).keys() {
        if contract["props"].get(name).is_none() {
            errs.push(format!("{renderer}: unknown prop {name}"));
        }
    }
    for (name, input) in obj(&contract["props"]) {
        if let Some(v) = props.get(name) {
            errs.extend(value_errors(&input["value_type"], v, &format!("{renderer}.{name}")));
            resolved.insert(name.clone(), v.clone());
        } else if input["required"] == true {
            errs.push(format!("{renderer}: missing required prop {name}"));
        } else {
            resolved.insert(name.clone(), input["default"].clone());
        }
    }
    (errs, resolved)
}
fn tables() -> (Value, Value) {
    (read("schemas/renderer-contracts.json")["const"].clone(), read("examples/renderer-props/synthetic-contracts.json"))
}

#[test]
fn the_contract_tables_cover_the_catalogue_renderers() {
    let catalogue = read("schemas/renderer-contracts.json");
    let mut keys: Vec<_> = obj(&catalogue).keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, ["$id", "$schema", "const", "description", "title"], "renderer-contracts.json is the table as a const");
    let (table, synthetic) = tables();
    for (name, t) in [("catalogue", &table), ("synthetic-contracts.json", &synthetic)] {
        assert_eq!(check_contracts(t, "", name), Vec::<String>::new(), "{name} is a valid contract table");
    }
    // The compiler's world names the catalogue renderers (core.json's), each at its version.
    let core = read("catalogue/core.json");
    let renderers: Vec<(&str, &Value)> = core["renderers"].as_array().unwrap().iter().map(|r| (r["id"].as_str().unwrap(), &r["version"])).collect();
    let mut ids: Vec<_> = renderers.iter().map(|(id, _)| *id).collect();
    ids.sort();
    let mut contracts: Vec<_> = obj(&table["renderers"]).keys().map(String::as_str).collect();
    contracts.sort();
    assert_eq!(contracts, ids, "every catalogue renderer has a contract, and only those");
    for (id, version) in renderers {
        assert_eq!(&table["renderers"][id]["version"], version, "{id} contract is for its catalogue version");
    }
    let synthetic = obj(&synthetic["renderers"]);
    assert!(synthetic.keys().all(|id| !ids.contains(&id.as_str())) && synthetic.values().any(|c| !obj(&c["props"]).is_empty()), "the synthetic contracts have inputs and are for no catalogue renderer");
}

#[test]
fn every_example_capsule_passes_its_renderers_contract() {
    // The renderer each capsule's type names, as the compiler's image records it.
    let image: Value = serde_json::from_slice(&emit(&corpus()).expect("the valid corpus emits")).unwrap();
    let (table, _) = tables();
    let capsules = obj(&image["capsules"]);
    assert!(!capsules.is_empty());
    for (id, entry) in capsules {
        // A type with no renderer (a named layout) is never drawn: its entry names none and it has no contract.
        let Some(renderer) = entry["renderer"].as_str() else { continue };
        let props = entry["declaration"]["content"].get("props").cloned().unwrap_or(json!({}));
        assert_eq!(check_props(renderer, &table["renderers"][renderer], &props).0, Vec::<String>::new(), "{id} props pass the {renderer} contract");
    }
}

#[test]
fn props_examples_pass_or_fail_for_their_stated_reason() {
    let (table, synthetic) = tables();
    let contract = |spec: &Value| if spec["table"] == "synthetic-contracts.json" { synthetic["renderers"][spec["renderer"].as_str().unwrap()].clone() } else { table["renderers"][spec["renderer"].as_str().unwrap()].clone() };
    for (name, spec) in examples("valid") {
        let (errs, resolved) = check_props(spec["renderer"].as_str().unwrap(), &contract(&spec), &spec["props"]);
        assert_eq!(errs, Vec::<String>::new(), "{name} passes");
        assert_eq!(Value::Object(resolved), spec["resolved"], "{name} resolves to its inputs and defaults");
    }
    // Each refused example's reason, in the compiler's words where its value checker gives it.
    for (name, spec) in examples("invalid") {
        let renderer = spec["renderer"].as_str().unwrap();
        let (errs, _) = check_props(renderer, &contract(&spec), &spec["props"]);
        let expect = match name.as_str() {
            "value-out-of-range.json" => "sample_label.tone: value is not a declared choice",
            "wrong-value-type.json" => "sample_label.size: expected a whole number",
            _ => spec["expect"].as_str().unwrap(),
        };
        assert!(errs.iter().any(|e| e.contains(expect)), "{name} is refused with {expect:?}; got {errs:?}");
        // The reason comes from the example's props: the same renderer's valid example (or no props) isn't refused so.
        let control = examples("valid").into_iter().find(|(_, v)| v["renderer"] == spec["renderer"] && v["table"] == spec["table"]).map_or(json!({}), |(_, v)| v["props"].clone());
        let (control_errs, _) = check_props(renderer, &contract(&spec), &control);
        assert!(!control_errs.iter().any(|e| e.contains(expect)), "{name}: {renderer} with {control} is also refused with {expect:?}");
    }
}

#[test]
fn refused_contracts_fail_only_for_their_flaw() {
    let mut wrong = vec![];
    for (name, spec) in examples("invalid-contracts") {
        let errs = check_contracts(&spec["contract"], "/$defs/Contract", &name);
        // Ticket 1584: required=false selects the optional prop branch and exposes its missing default.
        // Undiscriminated unions retain their old wording; unknown fields are unquoted.
        let expect = if name == "optional-without-default.json" {
            "props.key: missing \"default\"".into()
        } else {
            spec["expect"].as_str().unwrap().replace("matches none of oneOf", "matches 0 of oneOf").replace("unknown field \"default\"", "unknown field default")
        };
        if !errs.iter().any(|e| e.contains(&expect)) {
            wrong.push(format!("{name} is refused with {expect:?}; got {errs:?}"));
        }
        // Ticket 1606 (renderer-props.test.mjs's ONE_OF_REASONS, ticket 2685): the reason each refused contract's oneOf
        // miss names. required: false picks the optional input's branch, so optional-without-default's reason is its
        // missing default, not the required branch's "must be true"; the other misses keep their reason.
        let (reason, not) = match name.as_str() {
            "optional-without-default.json" => (Some(".props.key: missing \"default\""), Some(".props.key.required: must be true")),
            "no-props-unstated.json" => (Some(": missing \"no_props\""), None),
            "required-with-default.json" => (Some(".props.key: unknown field default"), None),
            "unknown-value-type.json" => (Some(".props.key.value_type.kind: must be \"date\""), None),
            _ => (None, None),
        };
        if errs.iter().any(|e| e.contains(" of oneOf")) {
            assert!(reason.is_some(), "{name}: its oneOf miss's reason is listed: {errs:?}");
        }
        if let Some(reason) = reason {
            assert!(errs.iter().any(|e| e.contains(&format!("{name}{reason}"))), "{name} names {reason:?}; got {errs:?}");
        }
        if let Some(not) = not {
            assert!(!errs.iter().any(|e| e.contains(&format!("{name}{not}"))), "{name} doesn't name {not:?}; got {errs:?}");
        }
        let mut fixed = spec["contract"].clone();
        apply(&mut fixed, &spec["fix"]);
        assert_eq!(check_contracts(&fixed, "/$defs/Contract", &name), Vec::<String>::new(), "{name} passes once fixed");
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

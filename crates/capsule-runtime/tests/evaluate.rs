// trace: TST-0022 ARC-0011
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0024 TST-0034 REQ-0007
//! The run-time part of TST-0024: each program op computes its expected results on fixed inputs, unknown and error
//! values travel as REQ-0009 says, and mismatches the compiler can't rule out are refused. Images are built from the
//! damp-and-loop example image, so every one passes the same load checks a compiled image does.
use capsule_runtime::{Decimal, Image, Inputs, Resolved, Runtime, Session, Value};
use serde_json::{json, Value as Json};
use std::{
    collections::BTreeMap,
    path::Path,
    sync::{Mutex, OnceLock},
};

fn fixture() -> Json {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas/examples/app-image/valid/damp-and-loop.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}
/// Loads an image once per distinct JSON: every load checks the whole image against the app-image schema, and the
/// tests build many images again and again. A loaded image lives for the whole test run.
fn load(image: &Json) -> Result<&'static Image, capsule_runtime::Refusal> {
    type Loaded = Result<&'static Image, capsule_runtime::Refusal>;
    static LOADED: OnceLock<Mutex<BTreeMap<String, Loaded>>> = OnceLock::new();
    let cache = LOADED.get_or_init(Default::default);
    let text = serde_json::to_string(image).unwrap();
    if let Some(done) = cache.lock().unwrap().get(&text) {
        return done.clone();
    }
    let done: Loaded = Image::load(text.as_bytes()).map(|image| &*Box::leak(Box::new(image)));
    cache.lock().unwrap().insert(text, done.clone());
    done
}

fn port(name: &str, direction: &str, vt: Json) -> Json {
    json!({"name": name, "direction": direction, "value_type": vt})
}
fn input(name: &str, vt: Json) -> Json {
    port(name, "in", vt)
}
fn output(name: &str, vt: Json) -> Json {
    port(name, "out", vt)
}
fn many(name: &str, vt: Json) -> Json {
    json!({"name": name, "direction": "in", "value_type": vt, "many": true})
}
fn dec() -> Json {
    json!({"kind": "decimal", "unit": "percent"})
}
/// A decimal with no unit: one side of a mul or div (V8).
fn unitless() -> Json {
    json!({"kind": "decimal", "unit": "none"})
}
fn int() -> Json {
    json!({"kind": "int", "min": -1000, "max": 1000, "unit": "count"})
}
fn boolean() -> Json {
    json!({"kind": "bool"})
}
fn signal() -> Json {
    json!({"kind": "signal"})
}
fn list_of(item: Json) -> Json {
    json!({"kind": "list", "item": item, "max_items": 8})
}
fn known(v: Json) -> Json {
    json!({"state": "known", "value": v})
}
fn code(r: &Json) -> &str {
    r["code"].as_str().unwrap_or("")
}

/// Adds rules (cloned from the fixture's const rule) and programs (cloned from its program) to the fixture.
struct Build(Json);
impl Build {
    fn new() -> Self {
        Self(fixture())
    }
    fn capsule(mut self, template: &str, id: &str, op: Json, ports: &[Json]) -> Self {
        let mut c = self.0["capsules"][template].clone();
        c["declaration"]["id"] = json!(id);
        c["declaration"]["logic"]["op"] = op.clone();
        c["execution"] = json!({"op": op, "source": {"capsule": id, "path": "/logic/op"}});
        c["declaration"]["ports"] = json!(ports);
        c["ports"] = json!(ports.iter().map(|p| {
            let mut p = p.clone();
            p["source"] = json!({"capsule": id, "path": "/ports"});
            p
        }).collect::<Vec<_>>());
        c["source"] = json!({"capsule": id, "path": ""});
        self.0["capsules"][id] = c;
        self
    }
    fn rule(self, id: &str, op: Json, ports: &[Json]) -> Self {
        self.capsule("monitor.damp.minimum", id, op, ports)
    }
    fn program(mut self, id: &str, interface: &[Json], order: &[&str], wires: &[(&str, &str, &str, &str)], verdict: Option<(&str, &str)>) -> Self {
        self = self.capsule("monitor.damp", id, json!({"name": "program"}), interface);
        let d = self.0["capsules"][id]["declaration"].as_object_mut().unwrap();
        d.insert("wires".into(), json!([]));
        d.remove("verdict");
        let pin = |c: &str, p: &str| json!({"capsule": c, "port": p, "revision": 1});
        let mut p = json!({
            "revision": 1,
            "order": order.iter().map(|n| json!({"capsule": n, "revision": 1, "source": {"capsule": n, "path": ""}})).collect::<Vec<_>>(),
            "wires": wires.iter().map(|(fc, fp, tc, tp)| json!({"from": pin(fc, fp), "to": pin(tc, tp), "source": {"capsule": id, "path": "/wires"}})).collect::<Vec<_>>(),
            "source": {"capsule": id, "path": ""},
        });
        if let Some((c, port)) = verdict {
            p["verdict"] = json!({"capsule": c, "port": port, "revision": 1, "source": {"capsule": id, "path": "/verdict"}});
        }
        self.0["programs"][id] = p;
        self
    }
    /// Declares a program's or script's max_effects, as its declaration and compiled op both carry it.
    fn max_effects(&mut self, id: &str, most: i64) {
        self.0["capsules"][id]["declaration"]["logic"]["op"]["max_effects"] = json!(most);
        self.0["capsules"][id]["execution"]["op"]["max_effects"] = json!(most);
    }
    fn text(mut self, key: &str, text: &str) -> Self {
        self.0["text"]["en-GB"][key] = json!({"text": text, "source": {"text": "en-GB", "path": format!("/entries/{key}")}});
        self
    }
    fn image(&self) -> &'static Image {
        load(&self.0).unwrap()
    }
}

/// Evaluates one rule with the given inputs on its ports and gives each output in the Runtime JSON form.
fn rule_with(op: Json, ports: &[Json], inputs: impl Fn(Inputs) -> Inputs) -> BTreeMap<String, Json> {
    let image = Build::new().rule("t.r", op, ports).program("t.p", &[], &["t.r"], &[], None).image();
    let e = Session::new(&image, "en-GB").evaluate("t.p", &inputs(Inputs::new())).unwrap();
    ports.iter().filter(|p| p["direction"] == "out").map(|p| (p["name"].as_str().unwrap().to_string(), e.value("t.r", p["name"].as_str().unwrap()).unwrap().to_json())).collect()
}
fn rule(op: Json, ports: &[Json], inputs: &[(&str, Json)]) -> BTreeMap<String, Json> {
    rule_with(op, ports, |mut i| {
        for (p, v) in inputs {
            i = i.json("t.r", p, v.clone());
        }
        i
    })
}
fn math(f: &str, vt: Json, a: Json, b: Json) -> Json {
    rule(json!({"name": "math", "fn": f}), &[input("a", vt.clone()), input("b", vt.clone()), output("out", vt)], &[("a", a), ("b", b)])["out"].clone()
}

#[test]
fn loads_and_evaluates_the_example_program() {
    let image = load(&fixture()).unwrap();
    assert_eq!(image.programs().collect::<Vec<_>>(), ["monitor.damp"]);
    let mut session = Session::new(&image, "en-GB");
    let damp = session.evaluate("monitor.damp", &Inputs::new().json("cells.humidity", "value", json!("75"))).unwrap();
    assert_eq!(damp.verdict, Some(Runtime::Known(Value::Bool(true))));
    assert_eq!((damp.nodes, damp.wires), (3, 2));
    let dry = session.evaluate("monitor.damp", &Inputs::new().json("cells.humidity", "value", json!("65"))).unwrap();
    assert_eq!(dry.verdict, Some(Runtime::Known(Value::Bool(false))));
    let unread = session.evaluate("monitor.damp", &Inputs::new()).unwrap();
    assert!(matches!(unread.verdict, Some(Runtime::Unknown(_))), "{:?}", unread.verdict);
}

#[test]
fn refuses_an_image_it_cannot_trust() {
    let refusal = |image: &Json| load(image).err().map(|r| r.code);
    let mut digest = fixture();
    digest["built_against"]["schema_index"] = json!("0".repeat(64));
    assert_eq!(refusal(&digest), Some("R_DIGEST"));
    // The keymap schema counts only while the image carries a keymap value, so dropping it changes the digest.
    let mut no_keymap = fixture();
    no_keymap["capsules"].as_object_mut().unwrap().remove("keymaps.default");
    assert_eq!(refusal(&no_keymap), Some("R_DIGEST"));
    // A package's setting value has a type the image doesn't carry, so it may hold a keymap: the keymap schema may
    // then count, though the digest must still be one these schemas give.
    no_keymap["capsules"]["monitor.damp.gate"]["declaration"]["values"] = json!({"content.probe.zoom": 2});
    assert_eq!(refusal(&no_keymap), None);
    no_keymap["built_against"]["schema_index"] = json!("0".repeat(64));
    assert_eq!(refusal(&no_keymap), Some("R_DIGEST"));
    for part in ["core", "setting_catalogue"] {
        let mut other = fixture();
        // A version this runtime doesn't ship: one above the fixture's, which is the shipped one (ticket 2697).
        other["built_against"][part] = json!(other["built_against"][part].as_u64().unwrap() + 1);
        assert_eq!(refusal(&other), Some("R_CATALOGUE"));
    }
    let mut shape = fixture();
    shape.as_object_mut().unwrap().remove("programs");
    assert_eq!(refusal(&shape), Some("R_SHAPE"));
    assert_eq!(Image::load(b"{").err().map(|r| r.code), Some("R_JSON"));
    // A program whose entry doesn't hold together is left out on its own (goal 6), with its code.
    let program_left_out = |image: &Json| load(image).unwrap().left_out().get("monitor.damp").map(|r| r.code);
    let mut dangling = fixture();
    dangling["programs"]["monitor.damp"]["wires"][0]["to"]["port"] = json!("c");
    assert_eq!(program_left_out(&dangling), Some("R_PROGRAM"));
    let mut stale = fixture();
    stale["programs"]["monitor.damp"]["order"][0]["revision"] = json!(2);
    assert_eq!(program_left_out(&stale), Some("R_PROGRAM"));
}

#[test]
fn unknown_and_error_inputs_carry_through() {
    let ports = [input("a", dec()), input("b", dec()), output("out", dec())];
    let add = json!({"name": "math", "fn": "add"});
    assert_eq!(rule(add.clone(), &ports, &[("a", json!("1"))])["out"]["state"], "unknown");
    // Ten decimal places is more precision than a decimal holds: the input is an error, and it wins over unknown.
    assert_eq!(code(&rule(add.clone(), &ports, &[("a", json!("1.0000000001"))])["out"]), "parse_failed");
    let failed = rule_with(add, &ports, |i| i.value("t.r", "a", Runtime::error("timeout", "slow")).json("t.r", "b", json!("1")));
    assert_eq!(failed["out"], json!({"state": "error", "code": "timeout", "reason": "slow"}));
}

#[test]
fn select_and_fallback_choose_around_unknown_and_error() {
    let ports = [input("when", boolean()), input("then", dec()), input("else", dec()), output("out", dec())];
    let select = |when: Option<bool>| {
        let mut inputs = vec![("then", json!("1")), ("else", json!("2"))];
        inputs.extend(when.map(|w| ("when", json!(w))));
        rule(json!({"name": "select"}), &ports, &inputs)["out"].clone()
    };
    assert_eq!(select(Some(true)), known(json!("1")));
    assert_eq!(select(Some(false)), known(json!("2")));
    assert_eq!(select(None), known(json!("2")), "only a known true takes then");
    let ports = [input("value", dec()), input("otherwise", dec()), output("out", dec())];
    let fallback = |value: Option<&str>| {
        let mut inputs = vec![("otherwise", json!("9"))];
        inputs.extend(value.map(|v| ("value", json!(v))));
        rule(json!({"name": "fallback"}), &ports, &inputs)["out"].clone()
    };
    assert_eq!(fallback(Some("3")), known(json!("3")));
    assert_eq!(fallback(None), known(json!("9")));
    assert_eq!(fallback(Some("three")), known(json!("9")), "an error falls back too");
}

#[test]
fn decimals_are_exact_to_nine_places() {
    // mul and div take unitless sides (V8); the rest share percent.
    let m = |f: &str, a: &str, b: &str| math(f, if matches!(f, "mul" | "div") { unitless() } else { dec() }, json!(a), json!(b));
    assert_eq!(m("add", "0.1", "0.2"), known(json!("0.3")));
    assert_eq!(m("sub", "1", "1.000000001"), known(json!("-0.000000001")));
    assert_eq!(m("mul", "1.5", "1.5"), known(json!("2.25")));
    assert_eq!(m("mul", "999999999999999999.5", "2"), known(json!("1999999999999999999")));
    // An inexact product or quotient rounds half to even at the ninth place.
    assert_eq!(m("mul", "0.000000001", "0.5"), known(json!("0")));
    assert_eq!(m("mul", "0.000000003", "0.5"), known(json!("0.000000002")));
    assert_eq!(m("div", "1", "3"), known(json!("0.333333333")));
    assert_eq!(m("div", "-2", "3"), known(json!("-0.666666667")));
    assert_eq!(m("min", "2", "-3"), known(json!("-3")));
    assert_eq!(m("max", "2", "-3"), known(json!("2")));
    assert_eq!(code(&m("div", "1", "0")), "div_by_zero");
    assert_eq!(code(&m("add", "999999999999999999999999999", "1")), "overflow");
    assert_eq!(code(&m("mul", "100000000000000000", "100000000000000000")), "overflow");
    let bounded = json!({"kind": "decimal", "unit": "percent", "min": "0", "max": "100"});
    assert_eq!(code(&math("add", bounded, json!("60"), json!("50"))), "refused", "a result outside the out port's range is refused");
}

#[test]
fn whole_numbers_and_durations() {
    // mul and div take whole numbers with no unit (V8); the rest share count.
    let m = |f: &str, a: i64, b: i64| math(f, if matches!(f, "mul" | "div") { json!({"kind": "int", "min": -1000, "max": 1000}) } else { int() }, json!(a), json!(b));
    assert_eq!(m("add", 2, 3), known(json!(5)));
    assert_eq!(m("mul", -4, 3), known(json!(-12)));
    assert_eq!(m("div", 7, 2), known(json!(4)));
    assert_eq!(m("div", 5, 2), known(json!(2)));
    assert_eq!(m("div", -7, 2), known(json!(-4)));
    assert_eq!(code(&m("div", 1, 0)), "div_by_zero");
    assert_eq!(code(&m("add", 999, 2)), "refused");
    let ms = json!({"kind": "duration", "min_ms": 0, "max_ms": 86400000});
    assert_eq!(math("add", ms.clone(), json!(1000), json!(500)), known(json!(1500)));
    assert_eq!(code(&math("sub", ms, json!(1000), json!(1500))), "refused");
}

#[test]
fn units_combine_only_within_one_dimension() {
    // A host value in another unit is a mismatch the compiler can't see; the port refuses it and math carries that.
    let ports = [input("a", dec()), input("b", dec()), output("out", dec())];
    let ratio = Runtime::Known(Value::Decimal { value: Decimal::parse("1").unwrap(), unit: "ratio".into() });
    let mixed = rule_with(json!({"name": "math", "fn": "add"}), &ports, |i| i.value("t.r", "a", ratio.clone()).json("t.r", "b", json!("1")));
    assert_eq!(code(&mixed["out"]), "refused");
    assert!(mixed["out"]["reason"].as_str().unwrap().contains("unit ratio where percent is declared"), "{}", mixed["out"]);
    let convert = |value: Json, from: Json, to: Json, unit: &str| rule(json!({"name": "convert", "unit": unit}), &[input("value", from), output("out", to)], &[("value", value)])["out"].clone();
    let ratio = json!({"kind": "decimal", "unit": "ratio"});
    assert_eq!(convert(json!("50"), dec(), ratio.clone(), "ratio"), known(json!("0.5")));
    assert_eq!(convert(json!("0.125"), ratio.clone(), dec(), "percent"), known(json!("12.5")));
    let whole = json!({"kind": "int", "min": 0, "max": 100, "unit": "percent"});
    assert_eq!(convert(json!("0.25"), ratio.clone(), whole.clone(), "percent"), known(json!(25)));
    assert_eq!(code(&convert(json!("0.333"), ratio, whole, "percent")), "refused");
    assert_eq!(code(&convert(json!("5"), json!({"kind": "decimal", "unit": "ms"}), dec(), "percent")), "refused");
}

#[test]
fn package_units_convert_through_the_images_unit_table() {
    // package-acme's acme.kilolux rule: the image carries its two units as the package defines them.
    let unit = |dimension: &str, scale: &str, id: &str| json!({"dimension": dimension, "scale": scale, "source": {"package": "acme", "path": format!("/units/{id}")}});
    let ports = [input("value", json!({"kind": "decimal", "unit": "acme-lux"})), output("out", json!({"kind": "decimal", "unit": "acme-kilolux"}))];
    let mut build = Build::new().rule("t.r", json!({"name": "convert", "unit": "acme-kilolux"}), &ports).program("t.p", &[], &["t.r"], &[], None);
    build.0["units"] = json!({"acme-lux": unit("illuminance", "1", "acme-lux"), "acme-kilolux": unit("illuminance", "1000", "acme-kilolux")});
    let converted = |image: &Image| Session::new(image, "en-GB").evaluate("t.p", &Inputs::new().json("t.r", "value", json!("2000"))).unwrap().value("t.r", "out").unwrap().to_json();
    assert_eq!(converted(build.image()), known(json!("2")));
    // A unit in neither the core nor the image's table is still refused.
    let mut bare = build.0.clone();
    bare.as_object_mut().unwrap().remove("units");
    assert_eq!(code(&converted(load(&bare).unwrap())), "refused");
    // An image unit with a core unit's id, and a malformed one, refuse the image.
    let mut core = build.0.clone();
    core["units"]["percent"] = unit("ratio", "0.01", "percent");
    assert_eq!(load(&core).err().map(|r| r.code), Some("R_CATALOGUE"));
    for (field, value) in [("scale", json!("0")), ("dimension", json!("Illuminance")), ("source", json!({"capsule": "t.r", "path": ""}))] {
        let mut bad = build.0.clone();
        bad["units"]["acme-lux"][field] = value;
        assert_eq!(load(&bad).err().map(|r| r.code), Some("R_SHAPE"), "{field}");
    }
}

#[test]
fn comparisons_ranges_and_members() {
    let compare = |cmp: &str, a: &str, b: &str| rule(json!({"name": "compare", "cmp": cmp}), &[input("a", dec()), input("b", dec()), output("out", boolean())], &[("a", json!(a)), ("b", json!(b))])["out"].clone();
    assert_eq!(compare("eq", "1.50", "1.5"), known(json!(true)));
    assert_eq!(compare("lt", "1", "2"), known(json!(true)));
    assert_eq!(compare("le", "2", "2"), known(json!(true)));
    assert_eq!(compare("gt", "1", "2"), known(json!(false)));
    assert_eq!(compare("ge", "-1", "-2"), known(json!(true)));
    let range = |value: &str, hi_inclusive: bool| {
        rule(
            json!({"name": "range", "lo_inclusive": true, "hi_inclusive": hi_inclusive}),
            &[input("value", dec()), input("lo", dec()), input("hi", dec()), output("out", boolean())],
            &[("value", json!(value)), ("lo", json!("0")), ("hi", json!("10"))],
        )["out"]
            .clone()
    };
    assert_eq!(range("10", true), known(json!(true)));
    assert_eq!(range("10", false), known(json!(false)));
    assert_eq!(range("0", false), known(json!(true)));
    assert_eq!(range("-0.1", true), known(json!(false)));
    let token = json!({"kind": "text", "max_bytes": 64, "format": "token"});
    let member = |v: &str| rule(json!({"name": "member", "values": ["ready", "done"]}), &[input("value", token.clone()), output("out", boolean())], &[("value", json!(v))])["out"].clone();
    assert_eq!(member("ready"), known(json!(true)));
    assert_eq!(member("idle"), known(json!(false)));
}

#[test]
fn clamp_and_round() {
    let clamp = |v: &str, lo: &str, hi: &str| {
        rule(json!({"name": "clamp"}), &[input("value", dec()), input("lo", dec()), input("hi", dec()), output("out", dec())], &[("value", json!(v)), ("lo", json!(lo)), ("hi", json!(hi))])["out"].clone()
    };
    assert_eq!(clamp("150", "0", "100"), known(json!("100")));
    assert_eq!(clamp("-5", "0", "100"), known(json!("0")));
    assert_eq!(clamp("50", "0", "100"), known(json!("50")));
    assert_eq!(code(&clamp("50", "10", "0")), "refused");
    let round = |v: &str, quantum: &str, mode: &str| rule(json!({"name": "round", "quantum": quantum, "mode": mode}), &[input("value", dec()), output("out", dec())], &[("value", json!(v))])["out"].clone();
    assert_eq!(round("2.5", "1", "half_even"), known(json!("2")));
    assert_eq!(round("3.5", "1", "half_even"), known(json!("4")));
    assert_eq!(round("-2.5", "1", "half_even"), known(json!("-2")));
    assert_eq!(round("-1.5", "1", "floor"), known(json!("-2")));
    assert_eq!(round("1.01", "1", "ceil"), known(json!("2")));
    assert_eq!(round("-1.9", "1", "toward_zero"), known(json!("-1")));
    // FAIL-0113: the result is written to the quantum's places, so a sum of money rounded to 0.01 shows its pence.
    assert_eq!(round("1.025", "0.05", "half_even"), known(json!("1.00")));
    assert_eq!(round("1.075", "0.05", "half_even"), known(json!("1.10")));
    assert_eq!(round("12.5", "0.01", "half_even"), known(json!("12.50")));
    assert_eq!(round("2400", "0.01", "half_even"), known(json!("2400.00")));
    assert_eq!(round("-3.333", "0.01", "half_even"), known(json!("-3.33")));
    assert_eq!(code(&round("1", "0", "floor")), "refused");
}

#[test]
fn gates_read_only_known_values() {
    let gate = |name: &str| json!({"name": name});
    let image = Build::new()
        .rule("t.yes", json!({"name": "const", "value_type": boolean(), "value": true}), &[output("out", boolean())])
        .rule("t.no", json!({"name": "const", "value_type": boolean(), "value": false}), &[output("out", boolean())])
        .rule("t.maybe", json!({"name": "input", "value_type": boolean()}), &[output("out", boolean())])
        .rule("t.all1", gate("all"), &[many("in", boolean()), output("out", boolean())])
        .rule("t.all2", gate("all"), &[many("in", boolean()), output("out", boolean())])
        .rule("t.any1", gate("any"), &[many("in", boolean()), output("out", boolean())])
        .rule("t.any2", gate("any"), &[many("in", boolean()), output("out", boolean())])
        .rule("t.not1", gate("not"), &[input("in", boolean()), output("out", boolean())])
        .rule("t.not2", gate("not"), &[input("in", boolean()), output("out", boolean())])
        .program(
            "t.p",
            &[],
            &["t.maybe", "t.no", "t.yes", "t.all1", "t.all2", "t.any1", "t.any2", "t.not1", "t.not2"],
            &[
                ("t.yes", "out", "t.all1", "in"),
                ("t.maybe", "out", "t.all1", "in"),
                ("t.no", "out", "t.all2", "in"),
                ("t.maybe", "out", "t.all2", "in"),
                ("t.yes", "out", "t.any1", "in"),
                ("t.maybe", "out", "t.any1", "in"),
                ("t.no", "out", "t.any2", "in"),
                ("t.maybe", "out", "t.any2", "in"),
                ("t.maybe", "out", "t.not1", "in"),
                ("t.no", "out", "t.not2", "in"),
            ],
            None,
        )
        .image();
    let e = Session::new(&image, "en-GB").evaluate("t.p", &Inputs::new()).unwrap();
    let out = |id: &str| e.value(id, "out").unwrap().to_json();
    assert_eq!(out("t.all1")["state"], "unknown");
    assert_eq!(out("t.all2"), known(json!(false)));
    assert_eq!(out("t.any1"), known(json!(true)));
    assert_eq!(out("t.any2")["state"], "unknown");
    assert_eq!(out("t.not1")["state"], "unknown", "not never turns unknown into a known true");
    assert_eq!(out("t.not2"), known(json!(true)));
    assert_eq!(e.wires, 10);
}

#[test]
fn stateful_ops_keep_state_between_evaluations() {
    let count = json!({"kind": "decimal", "unit": "count"});
    let image = Build::new()
        .rule("t.latch", json!({"name": "latch"}), &[input("set", boolean()), input("reset", boolean()), output("out", boolean())])
        .rule("t.sample", json!({"name": "sample"}), &[input("value", dec()), input("take", signal()), output("out", dec())])
        .rule("t.peak", json!({"name": "peak"}), &[input("value", dec()), input("reset", signal()), output("out", dec())])
        .rule("t.cache", json!({"name": "cache", "max_age_ms": 1000}), &[input("value", dec()), output("out", dec())])
        .rule("t.window", json!({"name": "count_in_window", "window_ms": 1000}), &[input("in", signal()), output("out", count)])
        .rule("t.clock", json!({"name": "clock"}), &[output("out", json!({"kind": "timestamp"}))])
        .program("t.p", &[], &["t.cache", "t.clock", "t.latch", "t.peak", "t.sample", "t.window"], &[], None)
        .image();
    let fire = Runtime::Known(Value::Signal);
    let mut session = Session::new(&image, "en-GB");
    let mut step = |inputs: Inputs| {
        let e = session.evaluate("t.p", &inputs).unwrap();
        ["t.latch", "t.sample", "t.peak", "t.cache", "t.window", "t.clock"].map(|id| e.value(id, "out").unwrap().to_json())
    };
    let first = step(Inputs::new().at(0).json("t.latch", "set", json!(true)).json("t.sample", "value", json!("1")).value("t.sample", "take", fire.clone()).json("t.peak", "value", json!("5")).json("t.cache", "value", json!("7")).value("t.window", "in", fire.clone()));
    assert_eq!(first, [known(json!(true)), known(json!("1")), known(json!("5")), known(json!("7")), known(json!("1")), known(json!(0))]);
    let second = step(Inputs::new().at(500).json("t.latch", "set", json!(false)).json("t.sample", "value", json!("2")).json("t.peak", "value", json!("3")).value("t.window", "in", fire.clone()));
    assert_eq!(second, [known(json!(true)), known(json!("1")), known(json!("5")), known(json!("7")), known(json!("2")), known(json!(500))]);
    let third = step(Inputs::new().at(1200).json("t.latch", "reset", json!(true)).json("t.peak", "value", json!("2")).value("t.peak", "reset", fire));
    assert_eq!(&third[..2], [known(json!(false)), known(json!("1"))]);
    assert_eq!(third[2], known(json!("2")));
    assert_eq!(third[3]["state"], "unknown", "the cached value is older than max_age_ms");
    assert_eq!(third[4], known(json!("1")));
    let unclocked = step(Inputs::new());
    assert_eq!(unclocked[5]["state"], "unknown", "no clock is read without the run's recorded time");
}

#[test]
fn stateful_wires_read_the_previous_evaluation_whatever_the_ids() {
    // An input wired into a peak: the compiler leaves that wire out of the order and breaks the tie by capsule id, so
    // the ids decide which runs first. The peak reads its source from the previous evaluation either way.
    let run = |source: &str, peak: &str| {
        let mut order = [source, peak];
        order.sort();
        let image = Build::new()
            .rule(source, json!({"name": "input", "value_type": dec()}), &[output("out", dec())])
            .rule(peak, json!({"name": "peak"}), &[input("value", dec()), input("reset", signal()), output("out", dec())])
            .program("t.p", &[], &order, &[(source, "out", peak, "value")], None)
            .image();
        let mut session = Session::new(image, "en-GB");
        // State and value only: an unknown's reason names the source's id.
        ["10", "20", "5"].map(|v| session.evaluate("t.p", &Inputs::new().json(source, "out", json!(v))).unwrap().value(peak, "out").unwrap().to_json()).map(|mut r| {
            r.as_object_mut().unwrap().remove("reason");
            r
        })
    };
    let (source_first, peak_first) = (run("t.a", "t.b"), run("t.b", "t.a"));
    assert_eq!(source_first, peak_first);
    assert_eq!(source_first[0]["state"], "unknown", "{source_first:?}");
    assert_eq!(source_first[1..], [known(json!("10")), known(json!("20"))]);
}

#[test]
fn unique_lists_compare_items_as_written() {
    // value-types: a list's unique uses plain canonical form, as the compiler checks it, so "1" and "1.0" (and "0" and
    // "-0") are distinct items, on the JSON and prebuilt-value paths and through a port; a repeat is still refused.
    let vt = json!({"kind": "list", "item": dec(), "max_items": 8, "unique": true});
    let ports = [input("when", boolean()), input("then", vt.clone()), input("else", vt.clone()), output("out", vt.clone())];
    let pick = |given: &dyn Fn(Inputs) -> Inputs| rule_with(json!({"name": "select"}), &ports, |i| given(i.json("t.r", "when", json!(true))))["out"].clone();
    let built = |items: &[&str]| Value::List(items.iter().map(|x| Value::Decimal { value: Decimal::parse(x).unwrap(), unit: "percent".into() }).collect());
    for distinct in [json!(["1", "1.0"]), json!(["0", "-0"]), json!(["2.50", "2.5"])] {
        assert_eq!(Value::parse(&vt, &distinct).map(|v| v.to_json()), Ok(distinct.clone()));
        assert_eq!(pick(&|i| i.json("t.r", "then", distinct.clone())), known(distinct.clone()));
        let items: Vec<&str> = distinct.as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
        assert!(built(&items).check(&vt).is_ok(), "{distinct}");
        assert_eq!(pick(&|i| i.value("t.r", "then", Runtime::Known(built(&items)))), known(distinct.clone()));
    }
    assert!(Value::parse(&vt, &json!(["1.0", "1.0"])).is_err());
    assert_eq!(code(&pick(&|i| i.json("t.r", "then", json!(["1", "1"])))), "parse_failed");
    assert_eq!(built(&["1", "1"]).check(&vt).unwrap_err().code, "refused");
    assert_eq!(code(&pick(&|i| i.value("t.r", "then", Runtime::Known(built(&["1.0", "1.0"]))))), "refused");
    // Equality and order stay by value.
    assert_eq!(Decimal::parse("1.0"), Decimal::parse("1"));
    assert_eq!(rule(json!({"name": "compare", "cmp": "eq"}), &[input("a", dec()), input("b", dec()), output("out", boolean())], &[("a", json!("1.0")), ("b", json!("1"))])["out"], known(json!(true)));

    // Written JSON is compared before reading fills in defaults: an interval's omitted lo_inclusive is distinct from an
    // explicit true, at the top level and nested in a record's unique list, and stays accepted through a port.
    let span = json!({"kind": "interval", "of": int()});
    let spans = json!({"kind": "list", "item": span, "max_items": 8, "unique": true});
    let holder = json!({"kind": "object", "fields": {"spans": spans}, "required": ["spans"]});
    let held = json!({"kind": "list", "item": holder, "max_items": 8, "unique": true});
    let two = json!([{}, {"lo_inclusive": true}]);
    for (vt, written) in [(spans.clone(), two.clone()), (holder.clone(), json!({"spans": two})), (held.clone(), json!([{"spans": [{}]}, {"spans": [{"lo_inclusive": true}]}]))] {
        assert!(Value::parse(&vt, &written).is_ok(), "{written}");
        let ports = [input("when", boolean()), input("then", vt.clone()), input("else", vt.clone()), output("out", vt.clone())];
        let out = rule_with(json!({"name": "select"}), &ports, |i| i.json("t.r", "when", json!(true)).json("t.r", "then", written.clone()))["out"].clone();
        assert_eq!(out["state"], "known", "{written}: {out}");
    }
    assert!(Value::parse(&spans, &json!([{"lo": 1}, {"lo": 1}])).is_err());
    assert!(Value::parse(&holder, &json!({"spans": [{}, {}]})).is_err(), "a nested repeat is refused");
    // A built value has no written form: its items compare as it writes them, so two built intervals that are the same
    // value repeat.
    let open = Value::Interval(Box::new(capsule_runtime::Interval { lo: None, hi: None, lo_inclusive: true, hi_inclusive: true, best: None }));
    assert_eq!(Value::List(vec![open.clone(), open]).check(&spans).unwrap_err().code, "refused");
}

#[test]
fn descriptor_bounds_past_the_safe_range_still_bound() {
    // A min of 2^53 admits no value this runtime holds, rather than being dropped; a max past it admits every one.
    let big = 9_007_199_254_740_992u64;
    let int = |extra: Json| {
        let mut vt = json!({"kind": "int", "unit": "count"});
        for (k, v) in extra.as_object().unwrap() {
            vt[k] = v.clone();
        }
        vt
    };
    let one = |vt: &Json, v: i64| (Value::parse(vt, &json!(v)).is_ok(), Value::Int { value: v, unit: Some("count".into()) }.check(vt).map_err(|f| f.code));
    assert_eq!(one(&int(json!({"min": big})), 0), (false, Err("refused")));
    assert_eq!(one(&int(json!({"max": -(big as i64)})), 0), (false, Err("refused")));
    assert_eq!(one(&int(json!({"min": -(big as i64), "max": big})), 9_007_199_254_740_991), (true, Ok(())));
    assert_eq!(one(&int(json!({"min": 1.5})), 3).1, Err("refused"), "a bound that isn't whole is refused, not ignored");
    let duration = json!({"kind": "duration", "min_ms": big, "max_ms": big});
    assert!(Value::parse(&duration, &json!(0)).is_err());
    assert_eq!(Value::Duration(0).check(&duration).unwrap_err().code, "refused");
    let long = json!({"kind": "list", "item": boolean(), "min_items": big, "max_items": big});
    assert_eq!(Value::List(vec![]).check(&long).unwrap_err().code, "refused");
    // A port can't declare such a bound: the app-image schema refuses the capsule at load, which leaves it out.
    let vt = int(json!({"min": big}));
    let image = Build::new().rule("t.r", json!({"name": "select"}), &[input("when", boolean()), input("then", vt.clone()), input("else", vt.clone()), output("out", vt)]);
    assert_eq!(load(&image.0).unwrap().left_out().get("t.r").map(|r| r.code), Some("R_SHAPE"));
}

#[test]
fn prebuilt_integers_and_durations_stay_in_the_safe_range() {
    let int = json!({"kind": "int", "unit": "count", "min": i64::MIN, "max": i64::MAX});
    let duration = json!({"kind": "duration", "min_ms": i64::MIN, "max_ms": i64::MAX});
    let safe = 9_007_199_254_740_991i64;
    for n in [-safe, safe, -safe - 1, safe + 1, i64::MIN, i64::MAX] {
        for (vt, value) in [(&int, Value::Int { value: n, unit: Some("count".into()) }), (&duration, Value::Duration(n))] {
            let expected = (-safe..=safe).contains(&n);
            assert_eq!(Value::parse(vt, &json!(n)).is_ok(), expected, "JSON {n}");
            assert_eq!(value.check(vt).is_ok(), expected, "prebuilt {n}");
        }
    }
}

#[test]
fn records_optionals_and_unions() {
    let date = json!({"kind": "date"});
    let record = json!({"kind": "object", "fields": {"reading": dec(), "note": date}, "required": ["reading"]});
    let get = |field: &str, v: Json, out: Json| rule(json!({"name": "record_get", "value_type": record, "field": field}), &[input("record", record.clone()), output("out", out)], &[("record", v)])["out"].clone();
    assert_eq!(get("reading", json!({"note": "2026-10-28", "reading": "70"}), dec()), known(json!("70")));
    let optional_date = json!({"kind": "optional", "of": {"kind": "date"}});
    assert_eq!(get("note", json!({"reading": "70"}), optional_date.clone()), known(json!(null)));
    assert_eq!(get("note", json!({"reading": "70", "note": "2026-10-28"}), optional_date), known(json!("2026-10-28")));
    let flag = json!({"kind": "object", "fields": {"out": boolean()}, "required": ["out"]});
    let made = rule(json!({"name": "record_make", "value_type": flag, "field_ports": {"out": "value"}}), &[input("value", boolean()), output("out", flag.clone())], &[("value", json!(true))]);
    assert_eq!(made["out"], known(json!({"out": true})));
    let maybe = json!({"kind": "optional", "of": dec()});
    let wrap = rule(json!({"name": "optional_make", "value_type": maybe}), &[input("value", dec()), output("out", maybe.clone())], &[("value", json!("4"))]);
    assert_eq!(wrap["out"], known(json!("4")));
    let read = |v: Json| rule(json!({"name": "optional_read", "value_type": maybe}), &[input("value", maybe.clone()), input("fallback", dec()), output("present", boolean()), output("out", dec())], &[("value", v), ("fallback", json!("0"))]);
    assert_eq!(read(json!("4")), BTreeMap::from([("out".into(), known(json!("4"))), ("present".into(), known(json!(true)))]));
    assert_eq!(read(json!(null)), BTreeMap::from([("out".into(), known(json!("0"))), ("present".into(), known(json!(false)))]));
    let union = json!({"kind": "union", "cases": {"reading": dec(), "ready": boolean()}});
    let make = rule(json!({"name": "union_make", "value_type": union, "case": "reading"}), &[input("value", dec()), output("out", union.clone())], &[("value", json!("3"))]);
    assert_eq!(make["out"], known(json!({"case": "reading", "value": "3"})));
    let union_read = |v: Json| rule(json!({"name": "union_read", "value_type": union, "case": "reading"}), &[input("value", union.clone()), output("matched", boolean()), output("out", json!({"kind": "optional", "of": dec()}))], &[("value", v)]);
    assert_eq!(union_read(json!({"case": "reading", "value": "3"}))["out"], known(json!("3")));
    let other = union_read(json!({"value": true, "case": "ready"}));
    assert_eq!((other["matched"].clone(), other["out"].clone()), (known(json!(false)), known(json!(null))));
}

#[test]
fn intervals_keep_their_bounds() {
    let span = json!({"kind": "interval", "of": {"kind": "decimal", "unit": "percent", "min": "-100", "max": "100"}, "with_best": true});
    let inner = span["of"].clone();
    let make = |inputs: &[(&str, Json)], lo_inclusive: bool| {
        rule(
            json!({"name": "interval_make", "value_type": span, "lo_inclusive": lo_inclusive}),
            &[input("lo", inner.clone()), input("hi", inner.clone()), input("best", inner.clone()), output("out", span.clone())],
            inputs,
        )["out"]
            .clone()
    };
    assert_eq!(make(&[("lo", json!("1")), ("hi", json!("3")), ("best", json!("2"))], true), known(json!({"lo": "1", "hi": "3", "best": "2"})));
    assert_eq!(make(&[("hi", json!("3"))], false), known(json!({"hi": "3", "lo_inclusive": false})), "a missing bound is an open end");
    assert_eq!(code(&make(&[("lo", json!("3")), ("hi", json!("1"))], true)), "refused");
    assert_eq!(code(&make(&[("lo", json!("1")), ("hi", json!("3")), ("best", json!("5"))], true)), "refused");
    let read = rule(
        json!({"name": "interval_read", "value_type": span}),
        &[input("value", span.clone()), output("lo", json!({"kind": "optional", "of": inner})), output("hi", json!({"kind": "optional", "of": inner})), output("best", json!({"kind": "optional", "of": inner})), output("lo_inclusive", boolean()), output("hi_inclusive", boolean())],
        &[("value", json!({"lo": "1", "best": "2", "hi_inclusive": false}))],
    );
    assert_eq!(read["lo"], known(json!("1")));
    assert_eq!(read["hi"], known(json!(null)));
    assert_eq!(read["best"], known(json!("2")));
    assert_eq!((read["lo_inclusive"].clone(), read["hi_inclusive"].clone()), (known(json!(true)), known(json!(false))));
    let combine = |f: &str, a: Json, b: Json| rule(json!({"name": "interval_math", "value_type": span, "fn": f}), &[input("a", span.clone()), input("b", span.clone()), output("out", span.clone())], &[("a", a), ("b", b)])["out"].clone();
    let (a, b) = (json!({"lo": "1", "hi": "3", "best": "2"}), json!({"lo": "10", "hi": "20", "hi_inclusive": false}));
    assert_eq!(combine("add", a.clone(), b.clone()), known(json!({"lo": "11", "hi": "23", "hi_inclusive": false})));
    assert_eq!(combine("sub", a.clone(), b.clone()), known(json!({"lo": "-19", "hi": "-7", "lo_inclusive": false})));
    assert_eq!(combine("min", a.clone(), json!({"lo": "2"})), known(json!({"lo": "1", "hi": "3"})));
    assert_eq!(combine("max", a.clone(), json!({"hi": "2"})), known(json!({"lo": "1", "hi": "3"})));
    assert_eq!(combine("add", a.clone(), json!({"lo": "1", "best": "5"})), known(json!({"lo": "2", "best": "7"})));
    assert_eq!(code(&combine("add", json!({"hi": "90"}), json!({"hi": "60"}))), "refused", "100 is the inner type's maximum");
    let contains = |i: Json, v: &str| rule(json!({"name": "interval_contains", "value_type": span}), &[input("interval", span.clone()), input("value", inner.clone()), output("out", boolean())], &[("interval", i), ("value", json!(v))])["out"].clone();
    assert_eq!(contains(json!({"lo": "1", "hi": "3", "hi_inclusive": false}), "3"), known(json!(false)));
    assert_eq!(contains(json!({"lo": "1", "hi": "3"}), "1"), known(json!(true)));
    assert_eq!(contains(json!({"lo": "1"}), "99"), known(json!(true)));
}

#[test]
fn dates_and_times() {
    let (date, zone) = (json!({"kind": "date"}), json!({"kind": "zone"}));
    let days = json!({"kind": "int", "min": -100000, "max": 100000, "unit": "count"});
    let add_days = |d: &str, n: i64| rule(json!({"name": "date_add"}), &[input("date", date.clone()), input("days", days.clone()), input("zone", zone.clone()), output("out", date.clone())], &[("date", json!(d)), ("days", json!(n)), ("zone", json!("Europe/London"))])["out"].clone();
    assert_eq!(add_days("2024-02-28", 1), known(json!("2024-02-29")));
    assert_eq!(add_days("2023-02-28", 1), known(json!("2023-03-01")));
    assert_eq!(add_days("2024-03-01", -366), known(json!("2023-03-01")));
    assert_eq!(code(&add_days("9999-12-31", 1)), "overflow");
    assert_eq!(code(&add_days("2023-02-29", 1)), "parse_failed");
    let (stamp, ms) = (json!({"kind": "timestamp"}), json!({"kind": "duration", "min_ms": 0, "max_ms": 86400000}));
    let shift = |f: &str, at: i64, d: i64| rule(json!({"name": "time_add", "fn": f}), &[input("at", stamp.clone()), input("duration", ms.clone()), input("zone", zone.clone()), output("out", stamp.clone())], &[("at", json!(at)), ("duration", json!(d)), ("zone", json!("UTC"))])["out"].clone();
    assert_eq!(shift("add", 1000, 500), known(json!(1500)));
    assert_eq!(code(&shift("sub", 1000, 1500)), "refused");
    let clock = json!({"kind": "time_of_day"});
    let at = |d: &str, t: i64, z: &str| rule(json!({"name": "time_at"}), &[input("date", date.clone()), input("time", clock.clone()), input("zone", zone.clone()), output("out", stamp.clone())], &[("date", json!(d)), ("time", json!(t)), ("zone", json!(z))])["out"].clone();
    assert_eq!(at("2024-02-29", 3_600_000, "UTC"), known(json!(1_709_168_400_000i64)));
    assert_eq!(at("2024-02-29", 3_600_000, "Etc/GMT-1"), known(json!(1_709_164_800_000i64)));
    assert_eq!(code(&at("2024-02-29", 0, "Europe/London")), "refused", "the image pins no rules for this zone yet");
    let parts = |t: i64, z: &str| rule(json!({"name": "time_parts"}), &[input("at", stamp.clone()), input("zone", zone.clone()), output("date", date.clone()), output("time", clock.clone())], &[("at", json!(t)), ("zone", json!(z))]);
    assert_eq!(parts(1_709_168_400_000, "UTC"), BTreeMap::from([("date".into(), known(json!("2024-02-29"))), ("time".into(), known(json!(3_600_000)))]));
    assert_eq!(parts(1_709_168_400_000, "Etc/GMT+5"), BTreeMap::from([("date".into(), known(json!("2024-02-28"))), ("time".into(), known(json!(72_000_000)))]));
}

/// Ticket 2559 round 2: past each zone's last listed transition only its ongoing yearly rule applies (time.rs `ongoing`),
/// so each shape the table's rules take is followed there: Dublin's negative saving with UTC change times, Lord Howe's
/// 30-minute saving, Gaza's on-or-before days, Sydney's standard-time change times and Santiago's UTC change times west
/// of Greenwich, whose local change falls on the day before. Each change's instants and local times are system
/// zoneinfo's: the last millisecond before it, the instant of it, a local time inside its gap (skipped) or overlap
/// (repeated), and one two hours after it.
#[test]
fn ongoing_zone_rules_follow_every_rule_shape() {
    let table: Json = serde_json::from_str(&std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas/tzdata/zones.json")).unwrap()).unwrap();
    let names = ["Europe/Dublin", "Australia/Lord_Howe", "Asia/Gaza", "Australia/Sydney", "America/Santiago"];
    let pinned: serde_json::Map<String, Json> = names.iter().map(|z| (z.to_string(), table["zones"][z].clone())).collect();
    let (date, zone, stamp, clock) = (json!({"kind": "date"}), json!({"kind": "zone"}), json!({"kind": "timestamp"}), json!({"kind": "time_of_day"}));
    let run = |op: Json, ports: &[Json], inputs: &[(&str, Json)]| {
        let mut build = Build::new().rule("t.r", op, ports).program("t.p", &[], &["t.r"], &[], None);
        build.0["zone_rules"] = json!({"tzdata": table["version"], "zones": pinned});
        let image = build.image();
        let given = inputs.iter().fold(Inputs::new(), |i, (p, v)| i.json("t.r", p, v.clone()));
        let e = Session::new(image, "en-GB").evaluate("t.p", &given).unwrap();
        ports.iter().filter(|p| p["direction"] == "out").map(|p| (p["name"].as_str().unwrap().to_string(), e.value("t.r", p["name"].as_str().unwrap()).unwrap().to_json())).collect::<BTreeMap<_, _>>()
    };
    let at = |d: &str, t: i64, z: &str| run(json!({"name": "time_at"}), &[input("date", date.clone()), input("time", clock.clone()), input("zone", zone.clone()), output("out", stamp.clone())], &[("date", json!(d)), ("time", json!(t)), ("zone", json!(z))])["out"].clone();
    let parts = |t: i64, z: &str| run(json!({"name": "time_parts"}), &[input("at", stamp.clone()), input("zone", zone.clone()), output("date", date.clone()), output("time", clock.clone())], &[("at", json!(t)), ("zone", json!(z))]);
    let local = |(d, t): (&str, i64)| BTreeMap::from([("date".into(), known(json!(d))), ("time".into(), known(json!(t)))]);
    // Zone, the change's instant (ms), the offsets before and after it (s), the local time 1 ms before it, the local time
    // at it, a local time inside its gap or overlap, and a local time two hours after it with its instant.
    #[rustfmt::skip]
    let changes = [
        ("Europe/Dublin", 2248304400000i64, 0, 3600, ("2041-03-31", 3599999), ("2041-03-31", 7200000), ("2041-03-31", 5400000), ("2041-03-31", 14400000, 2248311600000i64)),
        ("Europe/Dublin", 2266448400000, 3600, 0, ("2041-10-27", 7199999), ("2041-10-27", 3600000), ("2041-10-27", 5400000), ("2041-10-27", 10800000, 2266455600000)),
        ("Australia/Lord_Howe", 2248873200000, 39600, 37800, ("2041-04-07", 7199999), ("2041-04-07", 5400000), ("2041-04-07", 6300000), ("2041-04-07", 12600000, 2248880400000)),
        ("Australia/Lord_Howe", 2264599800000, 37800, 39600, ("2041-10-06", 7199999), ("2041-10-06", 9000000), ("2041-10-06", 8100000), ("2041-10-06", 16200000, 2264607000000)),
        ("Asia/Gaza", 3794083200000, 7200, 10800, ("2090-03-25", 7199999), ("2090-03-25", 10800000), ("2090-03-25", 9000000), ("2090-03-25", 18000000, 3794090400000)),
        ("Asia/Gaza", 3812828400000, 10800, 7200, ("2090-10-28", 7199999), ("2090-10-28", 3600000), ("2090-10-28", 5400000), ("2090-10-28", 10800000, 3812835600000)),
        ("Australia/Sydney", 2248876800000, 39600, 36000, ("2041-04-07", 10799999), ("2041-04-07", 7200000), ("2041-04-07", 9000000), ("2041-04-07", 14400000, 2248884000000)),
        ("Australia/Sydney", 2264601600000, 36000, 39600, ("2041-10-06", 7199999), ("2041-10-06", 10800000), ("2041-10-06", 9000000), ("2041-10-06", 18000000, 2264608800000)),
        ("America/Santiago", 2248916400000, -10800, -14400, ("2041-04-06", 86399999), ("2041-04-06", 82800000), ("2041-04-06", 84600000), ("2041-04-07", 3600000, 2248923600000)),
        ("America/Santiago", 2262225600000, -14400, -10800, ("2041-09-07", 86399999), ("2041-09-08", 3600000), ("2041-09-08", 1800000), ("2041-09-08", 10800000, 2262232800000)),
    ];
    for z in names {
        let last = table["zones"][z]["transitions"].as_array().unwrap().last().unwrap()[0].as_i64().unwrap();
        assert!(changes.iter().filter(|c| c.0 == z).all(|c| c.1 / 1000 > last), "{z}: every instant is past the listed transitions");
    }
    for (z, change, before, after, last_before, first_after, inside, (clear_date, clear_time, clear_at)) in changes {
        assert_eq!(parts(change - 1, z), local(last_before), "{z} at {change}: 1 ms before the change");
        assert_eq!(parts(change, z), local(first_after), "{z} at {change}: the change");
        let refused = at(inside.0, inside.1, z);
        let how = if after > before { "doesn't happen in" } else { "happens twice in" };
        assert_eq!(code(&refused), "refused", "{z} at {change}: {inside:?}");
        assert!(refused["reason"].as_str().unwrap().contains(how), "{z} at {change}: {}", refused["reason"]);
        assert_eq!(at(clear_date, clear_time, z), known(json!(clear_at)), "{z} at {change}: two hours after");
        assert_eq!(parts(clear_at, z), local((clear_date, clear_time)), "{z} at {change}: two hours after");
    }
}

/// Ticket 2559 round 3 (review finding task-2599-finding-1 and -2): the numbers of a pinned zone are bounded, so reading
/// them can't overflow. An image with an offset, saving or change time outside the app-image schema's range, or an
/// instant outside the years 0000 to 9999, is refused when it loads; a transition's offset, which the schema can't type
/// apart from its instant, is checked by the load itself. The bounds themselves load, and the extreme timestamps a value
/// can hold give a value or a refusal through the pinned rules, never a wrapped offset.
#[test]
fn a_pinned_zone_out_of_range_is_refused_when_the_image_loads() {
    let table: Json = serde_json::from_str(&std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas/tzdata/zones.json")).unwrap()).unwrap();
    let london = table["zones"]["Europe/London"].clone();
    let pinned = |zone: Json| {
        let mut build = Build::new();
        build.0["zone_rules"] = json!({"tzdata": table["version"], "zones": {"Europe/London": zone}});
        build
    };
    let with = |edit: &dyn Fn(&mut Json)| {
        let mut zone = london.clone();
        edit(&mut zone);
        load(&pinned(zone).0)
    };
    let big = 9_000_000_000_000_000i64;
    for (what, edit) in [
        ("initial", Box::new(move |z: &mut Json| z["initial"] = json!(big)) as Box<dyn Fn(&mut Json)>),
        ("initial below", Box::new(|z: &mut Json| z["initial"] = json!(-86_400))),
        ("transition instant", Box::new(move |z: &mut Json| z["transitions"][0][0] = json!(big))),
        ("std", Box::new(|z: &mut Json| z["rule"]["std"] = json!(86_400))),
        ("save", Box::new(move |z: &mut Json| z["rule"]["rules"][0]["save"] = json!(-big))),
        ("at", Box::new(|z: &mut Json| z["rule"]["rules"][0]["at"] = json!(172_801))),
    ] {
        let refusal = with(&*edit).err().unwrap_or_else(|| panic!("{what}: the image loads"));
        assert_eq!(refusal.code, "R_SHAPE", "{what}: {}", refusal.message);
    }
    // A transition offset past the instant range is the schema's; one within it but a day or more is the load's.
    let refusal = with(&|z: &mut Json| z["transitions"][0][1] = json!(big)).err().expect("a huge transition offset loads");
    assert_eq!(refusal.code, "R_SHAPE", "{}", refusal.message);
    for offset in [86_400, -86_400] {
        let refusal = with(&|z: &mut Json| z["transitions"][0][1] = json!(offset)).err().unwrap_or_else(|| panic!("transition offset {offset}: the image loads"));
        assert_eq!(refusal.code, "R_SHAPE");
        assert!(refusal.message.contains("zone Europe/London") && refusal.message.contains("not within a day"), "{}", refusal.message);
    }
    assert!(with(&|z: &mut Json| {
        z["initial"] = json!(-86_399);
        z["transitions"][0][1] = json!(86_399);
        z["rule"]["rules"][0]["at"] = json!(172_800);
        z["rule"]["rules"][1]["at"] = json!(-86_400);
    }).is_ok(), "the bounds themselves load");
    // The timestamps a value can hold, at both ends, through the pinned rules.
    let (zone, stamp, date, clock) = (json!({"kind": "zone"}), json!({"kind": "timestamp"}), json!({"kind": "date"}), json!({"kind": "time_of_day"}));
    let ports = [input("at", stamp.clone()), input("zone", zone), output("date", date), output("time", clock)];
    let image = pinned(london).rule("t.r", json!({"name": "time_parts"}), &ports).program("t.p", &[], &["t.r"], &[], None).image();
    for (at, expected) in [(0i64, "known"), (9_007_199_254_740_991, "overflow")] {
        let given = Inputs::new().json("t.r", "at", json!(at)).json("t.r", "zone", json!("Europe/London"));
        let e = Session::new(image, "en-GB").evaluate("t.p", &given).unwrap();
        let date = e.value("t.r", "date").unwrap().to_json();
        assert_eq!(if expected == "known" { date["state"].as_str().unwrap() } else { code(&date) }, expected, "{at}: {date}");
    }
}

/// Ticket 2559: a named zone follows the rules the image pins from the tzdata table, daylight saving included.
#[test]
fn named_zones_follow_the_pinned_rules() {
    let table: Json = serde_json::from_str(&std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas/tzdata/zones.json")).unwrap()).unwrap();
    let (date, zone, stamp, clock) = (json!({"kind": "date"}), json!({"kind": "zone"}), json!({"kind": "timestamp"}), json!({"kind": "time_of_day"}));
    let run = |op: Json, ports: &[Json], inputs: &[(&str, Json)]| {
        let mut build = Build::new().rule("t.r", op, ports).program("t.p", &[], &["t.r"], &[], None);
        build.0["zone_rules"] = json!({"tzdata": table["version"], "zones": {"Europe/London": table["zones"]["Europe/London"]}});
        let image = build.image();
        let given = inputs.iter().fold(Inputs::new(), |i, (p, v)| i.json("t.r", p, v.clone()));
        let e = Session::new(image, "en-GB").evaluate("t.p", &given).unwrap();
        ports.iter().filter(|p| p["direction"] == "out").map(|p| (p["name"].as_str().unwrap().to_string(), e.value("t.r", p["name"].as_str().unwrap()).unwrap().to_json())).collect::<BTreeMap<_, _>>()
    };
    let at = |d: &str, t: i64, z: &str| run(json!({"name": "time_at"}), &[input("date", date.clone()), input("time", clock.clone()), input("zone", zone.clone()), output("out", stamp.clone())], &[("date", json!(d)), ("time", json!(t)), ("zone", json!(z))])["out"].clone();
    let parts = |t: i64, z: &str| run(json!({"name": "time_parts"}), &[input("at", stamp.clone()), input("zone", zone.clone()), output("date", date.clone()), output("time", clock.clone())], &[("at", json!(t)), ("zone", json!(z))]);
    let local = |d: &str, t: i64| BTreeMap::from([("date".into(), known(json!(d))), ("time".into(), known(json!(t)))]);
    // Winter is GMT and summer BST; past the table's listed transitions the ongoing rule keeps it up.
    assert_eq!(at("2026-01-15", 43_200_000, "Europe/London"), known(json!(1_768_478_400_000i64)));
    assert_eq!(at("2026-07-15", 43_200_000, "Europe/London"), known(json!(1_784_113_200_000i64)));
    assert_eq!(at("2050-07-01", 43_200_000, "Europe/London"), known(json!(2_540_286_000_000i64)));
    assert_eq!(at("2050-12-01", 43_200_000, "Europe/London"), known(json!(2_553_508_800_000i64)));
    assert_eq!(parts(1_768_478_400_000, "Europe/London"), local("2026-01-15", 43_200_000));
    assert_eq!(parts(1_784_113_200_000, "Europe/London"), local("2026-07-15", 43_200_000));
    assert_eq!(parts(2_540_286_000_000, "Europe/London"), local("2050-07-01", 43_200_000));
    // The clocks go forward at 01:00 UTC on 29 March 2026 and back at 01:00 UTC on 25 October.
    assert_eq!(parts(1_774_745_999_999, "Europe/London"), local("2026-03-29", 3_599_999));
    assert_eq!(parts(1_774_746_000_000, "Europe/London"), local("2026-03-29", 7_200_000));
    assert_eq!(parts(1_792_889_999_999, "Europe/London"), local("2026-10-25", 7_199_999));
    assert_eq!(parts(1_792_890_000_000, "Europe/London"), local("2026-10-25", 3_600_000));
    assert_eq!(at("2026-03-29", 7_200_000, "Europe/London"), known(json!(1_774_746_000_000i64)));
    assert_eq!(at("2026-10-25", 3_540_000, "Europe/London"), known(json!(1_792_886_340_000i64)));
    assert_eq!(at("2026-10-25", 7_200_000, "Europe/London"), known(json!(1_792_893_600_000i64)));
    // 01:30 on 29 March never happens and 01:30 on 25 October happens twice: neither names one instant.
    let skipped = at("2026-03-29", 5_400_000, "Europe/London");
    assert_eq!((code(&skipped), skipped["reason"].as_str().unwrap()), ("refused", "2026-03-29 01:30:00 doesn't happen in Europe/London: the clocks skip it"));
    let repeated = at("2026-10-25", 5_400_000, "Europe/London");
    assert_eq!((code(&repeated), repeated["reason"].as_str().unwrap()), ("refused", "2026-10-25 01:30:00 happens twice in Europe/London: the clocks repeat it"));
    // A zone the image pins no rules for is still refused; UTC and Etc/GMT need none.
    let unpinned = "the image pins no rules for zone America/New_York; only UTC and fixed Etc/GMT offsets are known";
    let ny = at("2026-01-15", 0, "America/New_York");
    assert_eq!((code(&ny), ny["reason"].as_str().unwrap()), ("refused", unpinned));
    let ny = parts(0, "America/New_York");
    assert_eq!((code(&ny["date"]), ny["date"]["reason"].as_str().unwrap()), ("refused", unpinned));
    assert_eq!(at("2026-07-15", 43_200_000, "UTC"), known(json!(1_784_116_800_000i64)));
    assert_eq!(parts(1_784_113_200_000, "Etc/GMT-1"), local("2026-07-15", 43_200_000));
}

#[test]
fn format_and_sort() {
    let args = json!({"kind": "object", "fields": {"reading": dec(), "note": {"kind": "date"}}, "required": ["reading"]});
    let text = json!({"kind": "text", "max_bytes": 16384, "format": "plain"});
    let format = |key: &str, v: Json| {
        let image = Build::new()
            .text("t.reading", "Reading: {reading} on {note}")
            .rule("t.r", json!({"name": "format", "value_type": args, "text_key": key}), &[input("args", args.clone()), output("out", text.clone())])
            .program("t.p", &[], &["t.r"], &[], None)
            .image();
        Session::new(&image, "en-GB").evaluate("t.p", &Inputs::new().json("t.r", "args", v)).unwrap().value("t.r", "out").unwrap().to_json()
    };
    assert_eq!(format("t.reading", json!({"reading": "70.5", "note": "2026-10-28"})), known(json!("Reading: 70.5 on 2026-10-28")));
    assert_eq!(format("t.reading", json!({"reading": "70"})), known(json!("Reading: 70 on ")));
    assert_eq!(code(&format("t.missing", json!({"reading": "70"}))), "refused");
    let items = list_of(dec());
    let sort = |order: &str| rule(json!({"name": "sort", "value_type": items, "order": order}), &[input("items", items.clone()), output("out", items.clone())], &[("items", json!(["3", "1", "2", "1.0"]))])["out"].clone();
    // Equal items keep their given order and spelling.
    assert_eq!(sort("asc"), known(json!(["1", "1.0", "2", "3"])));
    assert_eq!(sort("desc"), known(json!(["3", "2", "1", "1.0"])));
}

/// Component programs for the list ops and use: double, sum, big (above ten) and size (high or low).
fn components() -> Build {
    let token = json!({"kind": "text", "max_bytes": 64, "format": "token"});
    let pick = |id: &str, word: &str| (id.to_string(), json!({"name": "const", "value_type": token, "value": word}));
    let (hi, lo) = (pick("t.high", "high"), pick("t.low", "low"));
    Build::new()
        .rule("t.two", json!({"name": "const", "value_type": unitless(), "value": "2"}), &[output("out", unitless())])
        .rule("t.ten", json!({"name": "const", "value_type": dec(), "value": "10"}), &[output("out", dec())])
        .rule("t.mul", json!({"name": "math", "fn": "mul"}), &[input("a", dec()), input("b", unitless()), output("out", dec())])
        .rule("t.add", json!({"name": "math", "fn": "add"}), &[input("a", dec()), input("b", dec()), output("out", dec())])
        .rule("t.gt", json!({"name": "compare", "cmp": "gt"}), &[input("a", dec()), input("b", dec()), output("out", boolean())])
        .rule("t.gt2", json!({"name": "compare", "cmp": "gt"}), &[input("a", dec()), input("b", dec()), output("out", boolean())])
        .rule(&hi.0, hi.1, &[output("out", token.clone())])
        .rule(&lo.0, lo.1, &[output("out", token.clone())])
        .rule("t.choose", json!({"name": "select"}), &[input("when", boolean()), input("then", token.clone()), input("else", token.clone()), output("out", token.clone())])
        .program("t.double", &[input("item", dec()), output("out", dec())], &["t.two", "t.mul"], &[("t.double", "item", "t.mul", "a"), ("t.two", "out", "t.mul", "b"), ("t.mul", "out", "t.double", "out")], None)
        .program("t.sum", &[input("item", dec()), input("accumulator", dec()), output("out", dec())], &["t.add"], &[("t.sum", "item", "t.add", "a"), ("t.sum", "accumulator", "t.add", "b"), ("t.add", "out", "t.sum", "out")], None)
        .program("t.big", &[input("item", dec()), output("out", boolean())], &["t.ten", "t.gt"], &[("t.big", "item", "t.gt", "a"), ("t.ten", "out", "t.gt", "b"), ("t.gt", "out", "t.big", "out")], None)
        .program(
            "t.size",
            &[input("item", dec()), output("out", token.clone())],
            &["t.high", "t.low", "t.ten", "t.gt2", "t.choose"],
            &[("t.size", "item", "t.gt2", "a"), ("t.ten", "out", "t.gt2", "b"), ("t.gt2", "out", "t.choose", "when"), ("t.high", "out", "t.choose", "then"), ("t.low", "out", "t.choose", "else"), ("t.choose", "out", "t.size", "out")],
            None,
        )
}

#[test]
fn components_run_through_use_and_the_list_ops() {
    let items = list_of(dec());
    let groups = json!({"kind": "map", "value": items, "max_entries": 8});
    let errors = [output("error_code", json!({"kind": "text", "max_bytes": 64, "format": "token"})), output("error_reason", json!({"kind": "text", "max_bytes": 200, "format": "plain"}))];
    let image = components()
        .rule("t.map", json!({"name": "map", "value_type": items, "component": "t.double", "revision": 1}), &[input("items", items.clone()), output("out", items.clone())])
        .rule("t.filter", json!({"name": "filter", "value_type": items, "component": "t.big", "revision": 1}), &[input("items", items.clone()), output("out", items.clone())])
        .rule("t.reduce", json!({"name": "reduce", "value_type": items, "component": "t.sum", "revision": 1, "result_type": dec()}), &[input("items", items.clone()), input("initial", dec()), output("out", dec())])
        .rule("t.group", json!({"name": "group", "value_type": items, "component": "t.size", "revision": 1}), &[input("items", items.clone()), output("out", groups)])
        .rule("t.use", json!({"name": "use", "component": "t.double", "revision": 1}), &[input("item", dec()), output("out", dec()), errors[0].clone(), errors[1].clone()])
        .rule("t.each", json!({"name": "use", "component": "t.double", "revision": 1, "each": true, "max_items": 8}), &[input("item", items.clone()), output("out", items.clone()), errors[0].clone(), errors[1].clone()])
        .program("t.p", &[], &["t.each", "t.filter", "t.group", "t.map", "t.reduce", "t.use"], &[], None)
        .image();
    let list = json!(["1", "5", "20"]);
    let inputs = ["t.map", "t.filter", "t.reduce", "t.group"].iter().fold(Inputs::new(), |i, id| i.json(id, "items", list.clone()));
    let inputs = inputs.json("t.reduce", "initial", json!("0")).json("t.use", "item", json!("4")).json("t.each", "item", json!(["1", "2"]));
    let e = Session::new(&image, "en-GB").evaluate("t.p", &inputs).unwrap();
    let out = |id: &str| e.value(id, "out").unwrap().to_json();
    assert_eq!(out("t.map"), known(json!(["2", "10", "40"])));
    assert_eq!(out("t.filter"), known(json!(["20"])));
    assert_eq!(out("t.reduce"), known(json!("26")));
    assert_eq!(out("t.group"), known(json!({"high": ["20"], "low": ["1", "5"]})));
    assert_eq!(out("t.use"), known(json!("8")));
    assert_eq!(e.value("t.use", "error_code").unwrap().to_json()["state"], "unknown");
    assert_eq!(out("t.each"), known(json!(["2", "4"])));
    // 6 top nodes; double runs 3+1+2 times, big 3, sum 3 and size 3 times.
    assert_eq!(e.nodes, 6 + 6 * 2 + 3 * 2 + 3 + 3 * 5);
}

/// Issue 962: each item's run of a list op gives its values up when it returns, so logic.memory_bytes counts what is
/// still live. A fold that appends 512 items keeps about 2 KB live (the items, the accumulator, the result); before,
/// every item's accumulator stayed charged, about 512 squared bytes.
#[test]
fn a_list_ops_per_item_values_are_released_when_each_item_returns() {
    let wide = json!({"kind": "list", "item": dec(), "max_items": 512});
    let image = components()
        .rule("t.app", json!({"name": "list", "value_type": wide, "fn": "append"}), &[input("items", wide.clone()), input("item", dec()), output("out", wide.clone())])
        .program("t.fold", &[input("item", dec()), input("accumulator", wide.clone()), output("out", wide.clone())], &["t.app"], &[("t.fold", "accumulator", "t.app", "items"), ("t.fold", "item", "t.app", "item"), ("t.app", "out", "t.fold", "out")], None)
        .rule("t.reduce", json!({"name": "reduce", "value_type": wide, "component": "t.fold", "revision": 1, "result_type": wide}), &[input("items", wide.clone()), input("initial", wide.clone()), output("out", wide.clone())])
        .program("t.p", &[], &["t.reduce"], &[], None)
        .image();
    let items = json!(vec!["1"; 512]);
    let inputs = Inputs::new().json("t.reduce", "items", items.clone()).json("t.reduce", "initial", json!([]))
        .stored("override", "t.p", "logic.memory_bytes", json!(64 * 1024))
        .stored("override", "t.p", "logic.step_budget", json!(2000));
    let e = Session::new(&image, "en-GB").evaluate("t.p", &inputs).unwrap();
    assert_eq!(e.failure, None);
    assert_eq!(e.value("t.reduce", "out").unwrap().to_json(), known(items));
}

/// Issue 962: a list op's item runs keep only the values a stateful node reads next time, and those still reach it:
/// each item's peak reads its own item's doubled value from the previous evaluation.
#[test]
fn a_stateful_node_in_a_list_ops_component_reads_its_items_earlier_value() {
    let items = list_of(dec());
    let image = components()
        .rule("t.zero", json!({"name": "const", "value_type": dec(), "value": "0"}), &[output("out", dec())])
        .rule("t.peak", json!({"name": "peak"}), &[input("value", dec()), input("reset", signal()), output("out", dec())])
        .rule("t.known", json!({"name": "fallback"}), &[input("value", dec()), input("otherwise", dec()), output("out", dec())])
        .program("t.held", &[input("item", dec()), output("out", dec())], &["t.two", "t.zero", "t.mul", "t.peak", "t.known"], &[
            ("t.held", "item", "t.mul", "a"), ("t.two", "out", "t.mul", "b"), ("t.mul", "out", "t.peak", "value"),
            ("t.peak", "out", "t.known", "value"), ("t.zero", "out", "t.known", "otherwise"), ("t.known", "out", "t.held", "out")], None)
        .rule("t.map", json!({"name": "map", "value_type": items, "component": "t.held", "revision": 1}), &[input("items", items.clone()), output("out", items.clone())])
        .program("t.p", &[], &["t.map"], &[], None)
        .image();
    let mut session = Session::new(&image, "en-GB");
    let mut step = |list: Json| session.evaluate("t.p", &Inputs::new().json("t.map", "items", list)).unwrap().value("t.map", "out").unwrap().to_json();
    assert_eq!(step(json!(["1", "5"])), known(json!(["0", "0"])), "no earlier value yet");
    assert_eq!(step(json!(["3", "1"])), known(json!(["2", "10"])));
    assert_eq!(step(json!(["1", "1"])), known(json!(["6", "10"])));
}

#[test]
fn a_context_binding_reads_the_program_interface_it_names() {
    // t.flip's member t.not takes its input from the interface input flag through a context binding, as the compiler
    // connects it; t.lamp's context names no interface input, so the host still gives it.
    let errors = [output("error_code", json!({"kind": "text", "max_bytes": 64, "format": "token"})), output("error_reason", json!({"kind": "text", "max_bytes": 200, "format": "plain"}))];
    let mut build = Build::new()
        .rule("t.not", json!({"name": "not"}), &[input("in", boolean()), output("out", boolean())])
        .rule("t.lamp", json!({"name": "not"}), &[input("in", boolean()), output("out", boolean())])
        .program("t.flip", &[input("flag", boolean()), output("out", boolean())], &["t.not", "t.lamp"], &[("t.not", "out", "t.flip", "out")], None)
        .rule("t.call", json!({"name": "use", "component": "t.flip", "revision": 1}), &[input("flag", boolean()), output("out", boolean()), errors[0].clone(), errors[1].clone()])
        .program("t.p", &[], &["t.call"], &[], None);
    build.0["capsules"]["t.not"]["declaration"]["bindings"] = json!([{"port": "in", "source": {"kind": "context", "ref": "flag"}}]);
    build.0["capsules"]["t.lamp"]["declaration"]["bindings"] = json!([{"port": "in", "source": {"kind": "context", "ref": "light.on"}}]);
    let image = build.image();
    let e = Session::new(&image, "en-GB").evaluate("t.flip", &Inputs::new().json("t.flip", "flag", json!(true)).json("t.lamp", "in", json!(true))).unwrap();
    assert_eq!(e.value("t.not", "out").unwrap().to_json(), known(json!(false)));
    assert_eq!(e.value("t.lamp", "out").unwrap().to_json(), known(json!(false)));
    let used = Session::new(&image, "en-GB").evaluate("t.p", &Inputs::new().json("t.call", "flag", json!(false))).unwrap();
    assert_eq!(used.value("t.call", "out").unwrap().to_json(), known(json!(true)));
    // An interface input that isn't given is unknown through the binding, never the member's own host port.
    let missing = Session::new(&image, "en-GB").evaluate("t.flip", &Inputs::new().json("t.not", "in", json!(true))).unwrap();
    assert_eq!(missing.value("t.not", "out").unwrap().to_json()["state"], "unknown");
}

#[test]
fn a_fail_rule_ends_the_run_with_its_code() {
    let token = json!({"kind": "text", "max_bytes": 64, "format": "token"});
    let image = Build::new()
        .text("t.why", "Not today")
        .rule("t.fail", json!({"name": "fail", "code": "refused", "reason_key": "t.why"}), &[output("error_code", token), output("error_reason", json!({"kind": "text", "max_bytes": 200, "format": "plain"}))])
        .rule("t.after", json!({"name": "const", "value_type": boolean(), "value": true}), &[output("out", boolean())])
        .program("t.p", &[output("ok", boolean())], &["t.fail", "t.after"], &[("t.after", "out", "t.p", "ok")], Some(("t.after", "out")))
        .image();
    let e = Session::new(&image, "en-GB").evaluate("t.p", &Inputs::new()).unwrap();
    let failure = Runtime::error("refused", "Not today");
    assert_eq!(e.failure, Some(failure.clone()));
    assert_eq!(e.verdict, Some(failure.clone()));
    assert_eq!(e.outputs["ok"], failure);
    assert_eq!(e.value("t.fail", "error_code"), Some(&Runtime::Known(Value::Text("refused".into()))));
    assert!(e.value("t.after", "out").is_none(), "nothing after a fail rule runs");
}

#[test]
fn data_variables_state_secrets_and_emits() {
    let secret = json!({"kind": "secret", "purpose": "api_key"});
    let mut build = Build::new()
        .rule("t.clock", json!({"name": "clock"}), &[output("out", json!({"kind": "timestamp"}))])
        .rule("t.off", json!({"name": "disabled"}), &[output("out", dec())])
        .rule("t.given", json!({"name": "input", "value_type": dec()}), &[output("out", dec())])
        .rule("t.level", json!({"name": "variable", "value_type": dec(), "value": "5", "lifetime": "session", "audience": "local"}), &[output("value", dec())])
        .rule("t.read", json!({"name": "state_get", "capsule": "t.holder", "field": "level"}), &[output("out", dec())])
        .rule("t.key", json!({"name": "secret", "value_type": secret, "handle": "keys.api", "users": [{"kind": "system", "id": "capsuleer"}], "effects": ["net.call"]}), &[output("out", secret.clone())])
        .rule("t.peek", json!({"name": "compare", "cmp": "eq"}), &[input("a", secret.clone()), input("b", secret.clone()), output("out", boolean())])
        .rule("t.emit", json!({"name": "emit", "event": "t.ready", "needs_approval": false}), &[many("when", boolean())])
        .rule("t.holder", json!({"name": "const", "value_type": dec(), "value": "0"}), &[output("out", dec())]);
    build.0["capsules"]["t.holder"]["declaration"]["state_fields"] = json!({"level": {"value_type": dec(), "default": "1", "lifetime": "session", "audience": "local"}});
    let mut build = build
        .program("t.p", &[], &["t.clock", "t.emit", "t.given", "t.key", "t.level", "t.off", "t.read", "t.peek"], &[("t.key", "out", "t.peek", "a"), ("t.key", "out", "t.peek", "b")], None);
    // It emits, so it declares max_effects, as capc requires (L_EFFECT_BUDGET).
    build.max_effects("t.p", 1);
    let image = build.image();
    let mut session = Session::new(&image, "en-GB");
    let e = session.evaluate("t.p", &Inputs::new().at(1_000).json("t.given", "out", json!("3")).json("t.emit", "when", json!(true))).unwrap();
    let out = |e: &capsule_runtime::Evaluation, id: &str, port: &str| e.value(id, port).unwrap().to_json();
    assert_eq!(out(&e, "t.clock", "out"), known(json!(1000)));
    assert_eq!(out(&e, "t.off", "out")["state"], "unknown");
    assert_eq!(out(&e, "t.given", "out"), known(json!("3")));
    assert_eq!(out(&e, "t.level", "value"), known(json!("5")));
    assert_eq!(out(&e, "t.read", "out"), known(json!("1")));
    assert_eq!(out(&e, "t.key", "out"), known(json!({"secret": {"capsule": "t.key", "revision": 1}})));
    assert_eq!(code(&out(&e, "t.peek", "out")), "refused", "no op reads a secret");
    assert_eq!(e.emits.len(), 1);
    assert_eq!(e.emits[0].event, "t.ready");
    let later = session.evaluate("t.p", &Inputs::new().json("t.level", "value", json!("6")).state("t.holder", "level", json!("2"))).unwrap();
    assert_eq!(out(&later, "t.given", "out")["state"], "unknown");
    assert_eq!(out(&later, "t.level", "value"), known(json!("6")));
    assert_eq!(out(&later, "t.read", "out"), known(json!("2")));
    assert!(later.emits.is_empty());
}

/// J5 (BRN-0130): a program's max_effects bounds its emits at run time too, its components' included, not only in capc. An
/// image whose program emits more than it declares (here a hand-changed one) ends the evaluation refused at that emit,
/// and the event is never raised.
#[test]
fn a_program_over_its_max_effects_is_refused_at_the_emit_that_passes_it() {
    let build = |budget: Option<i64>| {
        let mut build = Build::new()
            .rule("t.first", json!({"name": "emit", "event": "t.ready", "needs_approval": false}), &[many("when", boolean())])
            .rule("t.second", json!({"name": "emit", "event": "t.ready", "needs_approval": false}), &[many("when", boolean())])
            .program("t.p", &[], &["t.first", "t.second"], &[], None);
        if let Some(budget) = budget { build.max_effects("t.p", budget); }
        build.image()
    };
    let inputs = Inputs::new().json("t.first", "when", json!(true)).json("t.second", "when", json!(true));
    let both = Session::new(build(Some(2)), "en-GB").evaluate("t.p", &inputs).unwrap();
    assert_eq!((both.emits.len(), &both.failure), (2, &None));
    let over = Session::new(build(Some(1)), "en-GB").evaluate("t.p", &inputs).unwrap();
    assert_eq!(over.emits.len(), 1, "the emit over the budget is never raised");
    assert_eq!(over.failure, Some(Runtime::error("refused", "t.p took more than its max_effects of 1")));
    // A program that declares none may emit nothing.
    let none = Session::new(build(None), "en-GB").evaluate("t.p", &inputs).unwrap();
    assert_eq!((none.emits.len(), none.failure), (0, Some(Runtime::error("refused", "t.p took more than its max_effects of 0"))));
}

#[test]
fn an_input_rule_output_bound_to_a_setting_or_variable_reads_its_binding() {
    // As observability.program.setting does: the input op's output takes its declared binding, not a host port value.
    let mut build = Build::new()
        .rule("t.shown", json!({"name": "input", "value_type": boolean()}), &[output("out", boolean())])
        .rule("t.level", json!({"name": "variable", "value_type": dec(), "value": "5", "lifetime": "session", "audience": "local"}), &[output("value", dec())])
        .rule("t.held", json!({"name": "input", "value_type": dec()}), &[output("out", dec())])
        .rule("t.given", json!({"name": "input", "value_type": dec()}), &[output("out", dec())]);
    build.0["capsules"]["t.shown"]["declaration"]["bindings"] = json!([{"port": "out", "source": {"kind": "setting", "ref": "appearance.show_title"}}]);
    build.0["capsules"]["t.held"]["declaration"]["bindings"] = json!([{"port": "out", "source": {"kind": "variable", "ref": "t.level"}}]);
    let image = build.program("t.p", &[], &["t.shown", "t.level", "t.held", "t.given"], &[], None).image();
    let out = |inputs: &Inputs, id: &str| Session::new(image, "en-GB").evaluate("t.p", inputs).unwrap().value(id, "out").unwrap().to_json();
    let stored = Inputs::new().stored("personal", "t.shown", "appearance.show_title", json!(true));
    assert_eq!(image.setting("t.shown", "appearance.show_title", &stored).unwrap(), Resolved::Value { value: json!(true), layer: "personal" });
    assert_eq!(out(&stored, "t.shown"), known(json!(true)));
    assert_eq!(out(&Inputs::new(), "t.held"), known(json!("5")));
    // Without a binding the host still gives the value, and nothing given is unknown.
    assert_eq!(out(&Inputs::new().json("t.given", "out", json!("3")), "t.given"), known(json!("3")));
    assert_eq!(out(&Inputs::new(), "t.given")["state"], "unknown");
}

#[test]
fn settings_resolve_through_their_ordered_layers() {
    let image = load(&fixture()).unwrap();
    let none = Inputs::new();
    let resolved = |inputs: &Inputs, capsule: &str, id: &str| image.setting(capsule, id, inputs).unwrap();
    let value = |v: Json, layer: &'static str| Resolved::Value { value: v, layer };
    assert_eq!(resolved(&none, "menus.default", "appearance.show_title"), value(json!(false), "type_default"));
    let personal = Inputs::new().stored("personal", "menus.default", "appearance.show_title", json!(true));
    assert_eq!(resolved(&personal, "menus.default", "appearance.show_title"), value(json!(true), "personal"));
    let both = personal.clone().stored("override", "menus.default", "appearance.show_title", json!(false));
    assert_eq!(resolved(&both, "menus.default", "appearance.show_title"), value(json!(false), "global_override"));
    assert_eq!(resolved(&none, "monitor.damp.gate", "behaviour.closed"), Resolved::Off);
    // A setting the image doesn't list resolves from the shipped catalogue and the stores its scopes allow.
    assert_eq!(resolved(&none, "menus.default", "placement.display"), value(json!("full"), "catalogue_default"));
    let shared = Inputs::new().stored("shared", "menus.default", "placement.display", json!("compact"));
    assert_eq!(resolved(&shared, "menus.default", "placement.display"), value(json!("compact"), "shared"));
    let system = Inputs::new().stored("system", "menus.default", "placement.display", json!("icon"));
    assert_eq!(resolved(&system, "menus.default", "placement.display"), value(json!("full"), "catalogue_default"), "its scopes allow no system store");
    let bad = Inputs::new().stored("shared", "menus.default", "placement.display", json!("huge"));
    assert_eq!(image.setting("menus.default", "placement.display", &bad).err().map(|r| r.code), Some("R_SETTING"));
    assert_eq!(image.setting("menus.default", "no.such", &none).err().map(|r| r.code), Some("R_SETTING"));
}

#[test]
fn the_same_image_and_inputs_give_the_same_values() {
    let items = list_of(dec());
    let build = || {
        components()
            .rule("t.map", json!({"name": "map", "value_type": items, "component": "t.double", "revision": 1}), &[input("items", items.clone()), output("out", items.clone())])
            .rule("t.div", json!({"name": "math", "fn": "div"}), &[input("a", dec()), input("b", unitless()), output("out", dec())])
            .program("t.p", &[], &["t.div", "t.map"], &[], None)
            .image()
    };
    let inputs = Inputs::new().at(5).json("t.map", "items", json!(["0.1", "0.7"])).json("t.div", "a", json!("2")).json("t.div", "b", json!("7"));
    let runs: Vec<String> = (0..2).map(|_| serde_json::to_string(&Session::new(&build(), "en-GB").evaluate("t.p", &inputs).unwrap().to_json()).unwrap()).collect();
    assert_eq!(runs[0], runs[1]);
    assert!(runs[0].contains(r#""0.285714286""#), "{}", runs[0]);
}

#[test]
fn whole_numbers_at_the_integer_boundaries() {
    // Host whole numbers outside JavaScript's safe range are parse failures, never a panic - i64::MIN included.
    let safe = 9_007_199_254_740_991i64;
    let wide = json!({"kind": "int", "min": -safe, "max": safe, "unit": "count"});
    for (n, ok) in [(json!(safe), true), (json!(-safe), true), (json!(safe + 1), false), (json!(-safe - 1), false), (json!(i64::MIN), false), (json!(i64::MAX), false), (json!(u64::MAX), false)] {
        assert_eq!(Value::parse(&wide, &n).is_ok(), ok, "{n}");
    }
    // A product's sides are unitless (V8).
    let unitless_wide = json!({"kind": "int", "min": -safe, "max": safe});
    let mul = |a: Json, b: Json| math("mul", unitless_wide.clone(), a, b);
    assert_eq!(code(&rule(json!({"name": "math", "fn": "add"}), &[input("a", wide.clone()), input("b", wide.clone()), output("out", wide.clone())], &[("a", json!(i64::MIN)), ("b", json!(1))])["out"]), "parse_failed");
    // -2^52 * 2^11 is exactly i64::MIN: an exact product past the safe range is overflow.
    assert_eq!(code(&mul(json!(-4_503_599_627_370_496i64), json!(2048))), "overflow");
    assert_eq!(mul(json!(-4_503_599_627_370_496i64), json!(1)), known(json!(-4_503_599_627_370_496i64)));
}

/// One rule in a program of its own, evaluated at each recorded time with the inputs given for it.
fn over_time(op: Json, ports: &[Json], steps: &[(Option<i64>, Inputs)], port: &str) -> Vec<Json> {
    let image = Build::new().rule("t.r", op, ports).program("t.p", &[], &["t.r"], &[], None).image();
    let mut session = Session::new(&image, "en-GB");
    steps
        .iter()
        .map(|(at, inputs)| {
            let inputs = at.map_or_else(|| inputs.clone(), |t| inputs.clone().at(t));
            session.evaluate("t.p", &inputs).unwrap().value("t.r", port).unwrap().to_json()
        })
        .collect()
}

#[test]
fn timers_fire_on_the_recorded_clock() {
    let ports = [input("start", signal()), input("stop", signal()), input("reset", signal()), output("due", signal())];
    let fire = |port: &str| Inputs::new().value("t.r", port, Runtime::Known(Value::Signal));
    let due = known(json!({"signal": true}));
    let repeating = over_time(
        json!({"name": "timer", "duration_ms": 10, "repeat": true}),
        &ports,
        &[
            (Some(0), fire("start")),
            (Some(5), Inputs::new()),
            (Some(10), Inputs::new()),
            (Some(25), Inputs::new()),
            (Some(27), fire("reset")),
            (Some(35), Inputs::new()),
            (Some(37), Inputs::new()),
            (Some(40), fire("stop")),
            (Some(100), Inputs::new()),
        ],
        "due",
    );
    let states: Vec<_> = repeating.iter().map(|r| if r == &due { "due" } else { r["state"].as_str().unwrap() }).collect();
    // Due at 10; a late evaluation at 25 fires once and is next due at 30; reset at 27 moves that to 37; stop ends it.
    assert_eq!(states, ["unknown", "unknown", "due", "due", "unknown", "unknown", "due", "unknown", "unknown"]);
    // stop wins: stopped at its due time, a timer doesn't fire, and start beside stop leaves it stopped.
    let both = fire("start").value("t.r", "stop", Runtime::Known(Value::Signal));
    let stopped = over_time(
        json!({"name": "timer", "duration_ms": 10, "repeat": true}),
        &ports,
        &[(Some(0), fire("start")), (Some(10), fire("stop")), (Some(20), Inputs::new()), (Some(30), both), (Some(40), Inputs::new()), (Some(50), Inputs::new())],
        "due",
    );
    assert!(stopped.iter().all(|r| r["state"] == "unknown"), "{stopped:?}");
    let once = over_time(json!({"name": "timer", "duration_ms": 10, "repeat": false}), &ports, &[(Some(0), fire("start")), (Some(10), Inputs::new()), (Some(20), Inputs::new())], "due");
    assert_eq!((once[1].clone(), once[2]["state"].clone()), (due, json!("unknown")));
    let unclocked = over_time(json!({"name": "timer", "duration_ms": 10, "repeat": true}), &ports, &[(None, fire("start"))], "due");
    assert_eq!(unclocked[0]["state"], "unknown", "no clock is read without the run's recorded time");
    let failed = Inputs::new().value("t.r", "start", Runtime::error("timeout", "slow"));
    let failed = over_time(json!({"name": "timer", "duration_ms": 10, "repeat": true}), &ports, &[(Some(0), failed)], "due");
    assert_eq!(code(&failed[0]), "timeout");
}

/// Goal 28d: a program's own timer is a lasting value too (lifetime device, its next due time), so a new Session given
/// it keeps the timer's phase: a store refresh, Hide and Restore, or a reload don't start it again.
#[test]
fn a_programs_timer_keeps_its_phase_in_a_new_session_given_its_due_time() {
    let ports = [input("start", signal()), input("stop", signal()), input("reset", signal()), output("due", signal())];
    let image = Build::new().rule("t.r", json!({"name": "timer", "duration_ms": 10, "repeat": true}), &ports)
        .program("t.p", &[], &["t.r"], &[], None).image();
    let mut first = Session::new(&image, "en-GB");
    first.evaluate("t.p", &Inputs::new().at(3).value("t.r", "start", Runtime::Known(Value::Signal))).unwrap();
    let kept: Vec<_> = first.lasting().iter().map(|l| (l.variable.to_string(), l.lifetime.to_string(), l.value.to_json())).collect();
    assert_eq!(kept, [("t.r".to_string(), "device".to_string(), json!(13))]);
    let mut second = Session::new(&image, "en-GB");
    second.keep("t.r", None, &json!(13)).unwrap();
    let due = |session: &mut Session, at: i64| session.evaluate("t.p", &Inputs::new().at(at)).unwrap().value("t.r", "due").unwrap().to_json();
    assert_eq!(due(&mut second, 12)["state"], "unknown");
    assert_eq!(due(&mut second, 13), known(json!({"signal": true})));
    assert_eq!(second.lasting()[0].value.to_json(), json!(23));
    // Kept as stopped, it stays stopped until something starts it.
    let mut third = Session::new(&image, "en-GB");
    third.keep("t.r", None, &Json::Null).unwrap();
    assert_eq!(due(&mut third, 13)["state"], "unknown");
}

#[test]
fn one_shot_reset_at_or_after_due_restarts_the_timer() {
    let ports = [input("start", signal()), input("stop", signal()), input("reset", signal()), output("due", signal())];
    let fire = |port: &str| Inputs::new().value("t.r", port, Runtime::Known(Value::Signal));
    for at in [10, 12] {
        let results = over_time(json!({"name": "timer", "duration_ms": 10, "repeat": false}), &ports,
            &[(Some(0), fire("start")), (Some(at), fire("reset")), (Some(at + 9), Inputs::new()), (Some(at + 10), Inputs::new())], "due");
        assert_eq!(results[1], known(json!({"signal": true})));
        assert_eq!(results[2]["state"], "unknown");
        assert_eq!(results[3], known(json!({"signal": true})));
    }
}

#[test]
fn cycles_step_their_levels_on_the_recorded_clock() {
    let level = json!({"kind": "decimal", "unit": "percent"});
    let cycle = |extra: Json, times: &[Option<i64>]| {
        let mut op = json!({"name": "cycle", "unit": "percent", "initial": "0", "step": {"kind": "add", "by": "1"}, "min": "0", "max": "3", "end": "reset", "duration_ms": 10, "rounding": "half_even"});
        for (k, v) in extra.as_object().unwrap() {
            op[k] = v.clone();
        }
        let steps: Vec<_> = times.iter().map(|t| (*t, Inputs::new())).collect();
        over_time(op, &[output("out", level.clone())], &steps, "out").into_iter().map(|r| r.get("value").cloned().unwrap_or(r)).collect::<Vec<_>>()
    };
    // The reviewer's probe: the first evaluation shows the initial level.
    assert_eq!(cycle(json!({"initial": "70", "max": "100"}), &[Some(0)]), [json!("70")]);
    // Levels 0..3, one every 10 ms from the first evaluation (at 100 here); reset starts again, bounce walks back.
    let times = [100, 110, 135, 140, 150, 160, 170].map(Some);
    assert_eq!(cycle(json!({}), &times), ["0", "1", "3", "0", "1", "2", "3"].map(|x| json!(x)));
    assert_eq!(cycle(json!({"end": "bounce"}), &times), ["0", "1", "3", "2", "1", "0", "1"].map(|x| json!(x)));
    // mul by 1.5, floored to halves: 1, 1.5, 2 (2.25), 3; 4.5 is past max.
    let mul = json!({"initial": "1", "step": {"kind": "mul", "by": "1.5"}, "quantum": "0.5", "rounding": "floor", "max": "4"});
    assert_eq!(cycle(mul, &[0, 10, 20, 30, 40].map(Some)), ["1", "1.5", "2", "3", "1"].map(|x| json!(x)));
    assert_eq!(cycle(json!({"max_levels": 2}), &[0, 10, 20, 30].map(Some)), ["0", "1", "0", "1"].map(|x| json!(x)));
    // A step that leaves the level unchanged ends the walk.
    assert_eq!(cycle(json!({"step": {"kind": "mul", "by": "1"}, "initial": "2"}), &[0, 10].map(Some)), ["2", "2"].map(|x| json!(x)));
    let outside = cycle(json!({"initial": "5"}), &[Some(0)]);
    assert_eq!(code(&outside[0]), "refused");
    assert_eq!(cycle(json!({}), &[None])[0]["state"], "unknown", "no clock is read without the run's recorded time");
}

#[test]
fn a_cycle_walks_each_elapsed_step_once() {
    // No max_levels and an end far away: each evaluation walks on from the last, so 100 evaluations 5,000 steps apart
    // walk 500,000 steps in all, not the 25 million that walking again from the first level each time would.
    let op = json!({"name": "cycle", "unit": "percent", "initial": "0", "step": {"kind": "add", "by": "1"}, "min": "0", "max": "1000000000", "end": "reset", "duration_ms": 1, "rounding": "half_even"});
    let times: Vec<_> = (0..100).map(|k| (Some(k * 5_000), Inputs::new())).collect();
    let started = std::time::Instant::now();
    let levels = over_time(op, &[output("out", json!({"kind": "decimal", "unit": "percent"}))], &times, "out");
    let took = started.elapsed();
    assert_eq!(levels, (0..100).map(|k| known(json!((k * 5_000).to_string()))).collect::<Vec<_>>());
    assert!(took < std::time::Duration::from_secs(10), "100 evaluations took {took:?}");
    // Bounce walking back, and a clock set back, walk again from the first level and still give the right level.
    let bounce = json!({"name": "cycle", "unit": "percent", "initial": "0", "step": {"kind": "add", "by": "1"}, "min": "0", "max": "3", "end": "bounce", "duration_ms": 10, "rounding": "half_even"});
    let back = [0, 30, 40, 50, 20, 0].map(|t| (Some(t), Inputs::new()));
    let levels = over_time(bounce, &[output("out", json!({"kind": "decimal", "unit": "percent"}))], &back, "out");
    assert_eq!(levels, ["0", "3", "2", "1", "2", "0"].map(|x| known(json!(x))));
}

#[test]
fn recorded_time_arithmetic_never_overflows() {
    let safe = 9_007_199_254_740_991i64;
    let ports = [input("start", signal()), input("stop", signal()), input("reset", signal()), output("due", signal())];
    let start = || Inputs::new().value("t.r", "start", Runtime::Known(Value::Signal));
    let timer = |duration: Json, steps: &[(Option<i64>, Inputs)]| over_time(json!({"name": "timer", "duration_ms": duration, "repeat": true}), &ports, steps, "due");
    // The reviewer's probe: a schema-valid duration past every timestamp is a coded overflow, not a panic.
    assert_eq!(code(&timer(json!(9_223_372_036_854_774_784u64), &[(Some(1024), start())])[0]), "overflow");
    assert_eq!(code(&timer(json!(i64::MAX), &[(Some(0), start())])[0]), "overflow");
    // A repeat whose next due time passes the timestamp range fires, then stops with overflow.
    let late = timer(json!(10), &[(Some(safe - 15), start()), (Some(safe - 5), Inputs::new()), (Some(safe), Inputs::new())]);
    assert_eq!((code(&late[1]), late[2]["state"].as_str()), ("overflow", Some("unknown")));
    // A cycle or window as long as an image allows holds its first level or keeps every signal.
    let level = json!({"kind": "decimal", "unit": "percent"});
    let cycle = json!({"name": "cycle", "unit": "percent", "initial": "0", "step": {"kind": "add", "by": "1"}, "min": "0", "max": "3", "end": "reset", "duration_ms": i64::MAX, "rounding": "half_even"});
    assert_eq!(over_time(cycle, &[output("out", level)], &[(Some(0), Inputs::new()), (Some(safe), Inputs::new())], "out")[1], known(json!("0")));
    let count = json!({"kind": "decimal", "unit": "count"});
    let tick = || Inputs::new().value("t.r", "in", Runtime::Known(Value::Signal));
    let window = over_time(json!({"name": "count_in_window", "window_ms": i64::MAX}), &[input("in", signal()), output("out", count)], &[(Some(0), tick()), (Some(safe), tick())], "out");
    assert_eq!(window[1], known(json!("2")));
    // The recorded time itself is a timestamp; anything else is refused before any op runs.
    let image = Build::new().rule("t.r", json!({"name": "clock"}), &[output("out", json!({"kind": "timestamp"}))]).program("t.p", &[], &["t.r"], &[], None).image();
    let mut session = Session::new(&image, "en-GB");
    for at in [-1, safe + 1, i64::MIN, i64::MAX] {
        assert_eq!(session.evaluate("t.p", &Inputs::new().at(at)).err().map(|r| r.code), Some("R_TIME"), "{at}");
    }
    assert_eq!(session.evaluate("t.p", &Inputs::new().at(safe)).unwrap().value("t.r", "out").unwrap().to_json(), known(json!(safe)));
}

#[test]
fn menus_keymaps_and_styles_keep_their_structure() {
    let samples = [
        ("menu", json!({"items": [{"kind": "action", "action": "help"}]})),
        ("keymap", json!({"bindings": [{"scope": "focused", "trigger": {"kind": "chord", "chord": {"key": "h"}}, "target": {"kind": "action", "action": "help"}}]})),
        ("style", json!({"base": {"text_colour": "#123456"}})),
    ];
    for (kind, sample) in samples {
        let vt = json!({ "kind": kind });
        assert!(Value::parse(&vt, &sample).is_ok(), "{kind}");
        let bad = json!({"unexpected": 123});
        assert!(Value::parse(&vt, &bad).unwrap_err().contains(&format!("not a {kind}")), "{kind}");
        // A run-time value built by the host is checked the same way at the port.
        let ports = [input("when", boolean()), input("then", vt.clone()), input("else", vt.clone()), output("out", vt.clone())];
        let built = |value: Json| Runtime::Known(Value::Data { kind: kind.into(), value });
        let pick = |value: Json| rule_with(json!({"name": "select"}), &ports, |i| i.json("t.r", "when", json!(true)).value("t.r", "then", built(value.clone())))["out"].clone();
        assert_eq!(pick(sample.clone()), known(sample), "{kind}");
        assert_eq!(code(&pick(bad)), "parse_failed", "{kind}");
    }
}

#[test]
fn malformed_structured_values_fail_to_parse_on_both_paths() {
    // Each non-scalar value type with a well-formed value and a malformed one, written as JSON and built as a value.
    let record = json!({"kind": "object", "fields": {"a": boolean(), "b": boolean()}, "required": ["a"]});
    let union = json!({"kind": "union", "cases": {"on": boolean()}});
    let span = json!({"kind": "interval", "of": int()});
    let map = json!({"kind": "map", "value": boolean(), "max_entries": 4});
    let colour = json!({"kind": "colour"});
    let fields = |pairs: &[(&str, Value)]| Value::Record(pairs.iter().map(|(k, v)| (k.to_string(), v.clone())).collect());
    let t = Value::Bool(true);
    let cases: [(Json, Json, Value, Json, Value); 5] = [
        (record.clone(), json!({"a": true}), fields(&[("a", t.clone())]), json!({"b": true}), fields(&[("a", t.clone()), ("c", t.clone())])),
        (union.clone(), json!({"case": "on", "value": true}), Value::Union { case: "on".into(), value: Box::new(t.clone()) }, json!({"case": "off", "value": true}), Value::Union { case: "off".into(), value: Box::new(t.clone()) }),
        (span.clone(), json!({"lo": 1, "hi": 2}), Value::Interval(Box::new(capsule_runtime::Interval { lo: None, hi: None, lo_inclusive: true, hi_inclusive: true, best: None })), json!({"lo": 1, "best": 1}), Value::Interval(Box::new(capsule_runtime::Interval { lo: None, hi: None, lo_inclusive: true, hi_inclusive: true, best: Some(Value::Int { value: 1, unit: Some("count".into()) }) }))),
        (map.clone(), json!({"ok": true}), Value::Map(BTreeMap::from([("ok".to_string(), t.clone())])), json!({"Not a token": true}), Value::Map(BTreeMap::from([("Not a token".to_string(), t.clone())]))),
        (colour.clone(), json!("#a0b1c2"), Value::Colour(json!({"token": "accent"})), json!({"hex": 1}), Value::Colour(json!(17))),
    ];
    for (vt, good_json, good_value, bad_json, bad_value) in cases {
        let ports = [input("when", boolean()), input("then", vt.clone()), input("else", vt.clone()), output("out", vt.clone())];
        let pick = |given: &dyn Fn(Inputs) -> Inputs| rule_with(json!({"name": "select"}), &ports, |i| given(i.json("t.r", "when", json!(true))))["out"].clone();
        assert_eq!(pick(&|i| i.json("t.r", "then", good_json.clone()))["state"], "known", "{vt}");
        assert_eq!(pick(&|i| i.value("t.r", "then", Runtime::Known(good_value.clone())))["state"], "known", "{vt}");
        assert_eq!(code(&pick(&|i| i.json("t.r", "then", bad_json.clone()))), "parse_failed", "{vt}");
        assert_eq!(code(&pick(&|i| i.value("t.r", "then", Runtime::Known(bad_value.clone())))), "parse_failed", "{vt}");
        // A value of another kind entirely is a mismatch, not a malformed value.
        assert_eq!(code(&pick(&|i| i.value("t.r", "then", Runtime::Known(Value::Bool(false))))), "refused", "{vt}");
    }
}

/// One rule in a program of its own, evaluated once per input set in one session; each run's outputs as JSON.
fn each_input(op: Json, ports: &[Json], sets: &[Vec<(&str, Value)>], at: Option<i64>) -> Vec<BTreeMap<String, Json>> {
    let image = Build::new().rule("t.r", op, ports).program("t.p", &[], &["t.r"], &[], None).image();
    let mut session = Session::new(&image, "en-GB");
    sets.iter()
        .map(|set| {
            let inputs = set.iter().fold(at.map_or_else(Inputs::new, |t| Inputs::new().at(t)), |i, (port, v)| i.value("t.r", port, Runtime::Known(v.clone())));
            let e = session.evaluate("t.p", &inputs).unwrap();
            ports.iter().filter(|p| p["direction"] == "out").map(|p| {
                let name = p["name"].as_str().unwrap();
                (name.to_string(), e.value("t.r", name).unwrap().to_json())
            }).collect()
        })
        .collect()
}

#[test]
fn no_op_panics_at_the_integer_limits() {
    let safe = 9_007_199_254_740_991i64;
    let wide = json!({"kind": "int", "min": i64::MIN, "max": i64::MAX, "unit": "count"});
    let ms = json!({"kind": "duration", "min_ms": 0, "max_ms": i64::MAX});
    let (stamp, day, clock, zone) = (json!({"kind": "timestamp"}), json!({"kind": "date"}), json!({"kind": "time_of_day"}), json!({"kind": "zone"}));
    let percent = json!({"kind": "decimal", "unit": "percent"});
    let ratio = json!({"kind": "decimal", "unit": "ratio"});
    let ints: Vec<Value> = [i64::MIN, i64::MIN + 1, -1, 0, 1, i64::MAX].map(|n| Value::Int { value: n, unit: Some("count".into()) }).to_vec();
    let durations: Vec<Value> = [0, 1, i64::MAX].map(Value::Duration).to_vec();
    let limits = ["-999999999999999999999999999.999999999", "-0.000000001", "0", "0.000000001", "999999999999999999999999999.999999999"];
    let decimals = |unit: &str| limits.iter().map(|d| Value::Decimal { value: Decimal::parse(d).unwrap(), unit: unit.into() }).collect::<Vec<_>>();
    let stamps: Vec<Value> = [0, safe].map(Value::Timestamp).to_vec();
    let days: Vec<Value> = ["0000-01-01", "9999-12-31"].map(|d| Value::Date(capsule_runtime::Date::parse(d).unwrap())).to_vec();
    let times: Vec<Value> = [0, 86_399_999].map(Value::TimeOfDay).to_vec();
    let zones: Vec<Value> = ["Etc/GMT-14", "Etc/GMT+12", "UTC"].map(|z| Value::Zone(z.into())).to_vec();
    let pairs = |names: [&'static str; 2], a: &[Value], b: &[Value]| a.iter().flat_map(|x| b.iter().map(move |y| vec![(names[0], x.clone()), (names[1], y.clone())])).collect::<Vec<_>>();
    let triples = |names: [&'static str; 3], a: &[Value], b: &[Value], c: &[Value]| {
        let mut sets = vec![];
        for x in a {
            for y in b {
                for z in c {
                    sets.push(vec![(names[0], x.clone()), (names[1], y.clone()), (names[2], z.clone())]);
                }
            }
        }
        sets
    };
    let mut runs = 0;
    let mut check = |label: &str, outs: Vec<BTreeMap<String, Json>>| {
        for out in outs {
            for (port, r) in out {
                runs += 1;
                assert!(r["state"] == "known" || ["overflow", "div_by_zero", "refused"].contains(&r["code"].as_str().unwrap_or("")), "{label}.{port}: {r}");
            }
        }
    };
    for (vt, values) in [(wide.clone(), ints.clone()), (ms.clone(), durations.clone()), (percent.clone(), decimals("percent"))] {
        for f in ["add", "sub", "mul", "div", "min", "max"] {
            check(f, each_input(json!({"name": "math", "fn": f}), &[input("a", vt.clone()), input("b", vt.clone()), output("out", vt.clone())], &pairs(["a", "b"], &values, &values), None));
        }
        let three = [input("value", vt.clone()), input("lo", vt.clone()), input("hi", vt.clone())];
        let sets = triples(["value", "lo", "hi"], &values, &values, &values);
        check("clamp", each_input(json!({"name": "clamp"}), &[three[0].clone(), three[1].clone(), three[2].clone(), output("out", vt.clone())], &sets, None));
        check("range", each_input(json!({"name": "range", "lo_inclusive": true, "hi_inclusive": false}), &[three[0].clone(), three[1].clone(), three[2].clone(), output("out", boolean())], &sets, None));
        check("compare", each_input(json!({"name": "compare", "cmp": "lt"}), &[input("a", vt.clone()), input("b", vt.clone()), output("out", boolean())], &pairs(["a", "b"], &values, &values), None));
    }
    for quantum in ["0.000000001", "1", "999999999999999999999999999"] {
        for mode in ["floor", "ceil", "toward_zero", "half_even"] {
            let sets: Vec<_> = decimals("percent").into_iter().map(|v| vec![("value", v)]).collect();
            check("round", each_input(json!({"name": "round", "quantum": quantum, "mode": mode}), &[input("value", percent.clone()), output("out", percent.clone())], &sets, None));
        }
    }
    for (from, to, unit, values) in [(percent.clone(), ratio.clone(), "ratio", decimals("percent")), (ratio.clone(), percent.clone(), "percent", decimals("ratio")), (wide.clone(), wide.clone(), "count", ints.clone())] {
        let sets: Vec<_> = values.into_iter().map(|v| vec![("value", v)]).collect();
        check("convert", each_input(json!({"name": "convert", "unit": unit}), &[input("value", from), output("out", to)], &sets, None));
    }
    let span = json!({"kind": "interval", "of": wide, "with_best": true});
    let bound = |lo: &Value, hi: &Value| Value::Interval(Box::new(capsule_runtime::Interval { lo: Some(lo.clone()), hi: Some(hi.clone()), lo_inclusive: true, hi_inclusive: true, best: Some(lo.clone()) }));
    let spans: Vec<Value> = ints.iter().flat_map(|lo| ints.iter().map(move |hi| (lo, hi))).filter(|(lo, hi)| lo.order(hi).unwrap().is_le()).map(|(lo, hi)| bound(lo, hi)).collect();
    for f in ["add", "sub", "min", "max"] {
        check("interval_math", each_input(json!({"name": "interval_math", "value_type": span, "fn": f}), &[input("a", span.clone()), input("b", span.clone()), output("out", span.clone())], &pairs(["a", "b"], &spans, &spans), None));
    }
    check("interval_contains", each_input(json!({"name": "interval_contains", "value_type": span}), &[input("interval", span.clone()), input("value", wide.clone()), output("out", boolean())], &pairs(["interval", "value"], &spans, &ints), None));
    check("date_add", each_input(json!({"name": "date_add"}), &[input("date", day.clone()), input("days", wide.clone()), input("zone", zone.clone()), output("out", day.clone())], &triples(["date", "days", "zone"], &days, &ints, &zones), None));
    for f in ["add", "sub"] {
        check("time_add", each_input(json!({"name": "time_add", "fn": f}), &[input("at", stamp.clone()), input("duration", ms.clone()), input("zone", zone.clone()), output("out", stamp.clone())], &triples(["at", "duration", "zone"], &stamps, &durations, &zones), None));
    }
    let at_sets: Vec<_> = triples(["date", "time", "zone"], &days, &times, &zones);
    check("time_at", each_input(json!({"name": "time_at"}), &[input("date", day.clone()), input("time", clock.clone()), input("zone", zone.clone()), output("out", stamp.clone())], &at_sets, None));
    check("time_parts", each_input(json!({"name": "time_parts"}), &[input("at", stamp.clone()), input("zone", zone.clone()), output("date", day.clone()), output("time", clock.clone())], &pairs(["at", "zone"], &stamps, &zones), None));
    // The time-keeping ops at the ends of the recorded clock, with the longest durations an image allows.
    for at in [0, safe] {
        let start = vec![vec![("start", Value::Signal)]];
        check("timer", each_input(json!({"name": "timer", "duration_ms": i64::MAX, "repeat": true}), &[input("start", signal()), output("due", signal())], &start, Some(at)));
        check("count_in_window", each_input(json!({"name": "count_in_window", "window_ms": i64::MAX}), &[input("in", signal()), output("out", json!({"kind": "decimal", "unit": "count"}))], &[vec![("in", Value::Signal)]], Some(at)));
        for (kind, by) in [("add", limits[4]), ("mul", limits[4]), ("add", limits[3]), ("mul", "1.000000001")] {
            let cycle = json!({"name": "cycle", "unit": "percent", "initial": limits[3], "step": {"kind": kind, "by": by}, "min": limits[0], "max": limits[4], "end": "bounce", "duration_ms": 1, "rounding": "half_even", "max_levels": 64});
            check("cycle", each_input(cycle, &[output("out", percent.clone())], &[vec![]], Some(at)));
        }
    }
    assert!(runs > 3000, "{runs} outputs checked");
}

#[test]
fn structured_values_meet_every_schema_constraint() {
    // The reviewer's four cases, each refused with the schema's own reason, on both the JSON and prebuilt paths.
    let binding = json!({"scope": "focused", "trigger": {"kind": "chord", "chord": {"key": "h"}}, "target": {"kind": "action", "action": "help"}});
    let cases = [
        ("menu", json!({"items": [{"kind": "action", "action": "help"}]}), json!({"items": []}), "violates minItems"),
        // A keymap has no count of bindings (REQ-0010 step 7); a long press still has its 200 ms floor.
        ("keymap", json!({"bindings": vec![binding.clone(); 129]}), json!({"bindings": [{"scope": "focused", "trigger": {"kind": "long_press", "ms": 199}, "target": {"kind": "action", "action": "help"}}]}), "outside minimum 200"),
        ("style", json!({"base": {"opacity": 100}}), json!({"base": {"opacity": 101}}), "outside maximum 100"),
        ("style", json!({"base": {"text_colour": "#123456"}}), json!({"base": {"text_colour": "banana"}}), "S_"),
    ];
    for (kind, good, bad, why) in cases {
        let vt = json!({ "kind": kind });
        assert!(Value::parse(&vt, &good).is_ok(), "{kind} {good}");
        let refusal = Value::parse(&vt, &bad).unwrap_err();
        assert!(why == "S_" || refusal.contains(why), "{kind}: {refusal}");
        let built = |value: &Json| Value::Data { kind: kind.into(), value: value.clone() };
        assert!(built(&good).check(&vt).is_ok(), "{kind} {good}");
        assert_eq!(built(&bad).check(&vt).unwrap_err().code, "parse_failed", "{kind} {bad}");
        // Through a port, too: a host's JSON and a host's built value are both parse_failed.
        let ports = [input("when", boolean()), input("then", vt.clone()), input("else", vt.clone()), output("out", vt.clone())];
        let pick = |given: &dyn Fn(Inputs) -> Inputs| rule_with(json!({"name": "select"}), &ports, |i| given(i.json("t.r", "when", json!(true))))["out"].clone();
        assert_eq!(code(&pick(&|i| i.json("t.r", "then", bad.clone()))), "parse_failed", "{kind}");
        assert_eq!(code(&pick(&|i| i.value("t.r", "then", Runtime::Known(built(&bad))))), "parse_failed", "{kind}");
    }
    // banana is refused by the colour definition the schema states, not by a rule written here.
    assert!(Value::parse(&json!({"kind": "style"}), &json!({"base": {"text_colour": "banana"}})).unwrap_err().contains("text_colour"));
}

#[test]
fn warm_schema_checks_still_refuse_bad_values_and_images() {
    let vt = json!({"kind":"style"});
    let good = json!({"base":{"text_colour":"#123456"}});
    let bad = json!({"base":{"text_colour":"banana"}});
    let first = Value::parse(&vt, &bad).unwrap_err();
    // The image checker keeps what it accepted: warm it with the valid image, whose parts the malformed one shares.
    assert!(Image::load(&serde_json::to_vec(&fixture()).unwrap()).is_ok());
    for _ in 0..3 {
        assert!(Value::parse(&vt, &good).is_ok());
        assert_eq!(Value::parse(&vt, &bad).unwrap_err(), first);
        assert_eq!(Value::Data { kind:"style".into(), value:bad.clone() }.check(&vt).unwrap_err().code, "parse_failed");
        let mut malformed = fixture();
        malformed["capsules"]["monitor.damp"]["renderer"] = json!("Not a renderer");
        assert_eq!(Image::load(&serde_json::to_vec(&malformed).unwrap()).unwrap().left_out()["monitor.damp"].code, "R_SHAPE");
    }
}

#[test]
fn the_embedded_schema_loader_matches_the_directory_loader() {
    // The runtime loads the shipped schemas from bytes; the compiler loads them from the directory. Both give the same
    // set, so the runtime checks structured values against exactly the schemas the compiler does.
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
    let mut errors = vec![];
    let from_dir = capsule_compiler::Schemas::load(&dir, &mut errors);
    assert!(errors.is_empty(), "{errors:?}");
    let files: Vec<(String, String)> = std::fs::read_dir(dir.join("schemas"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(), std::fs::read_to_string(&p).unwrap()))
        .collect();
    let documents: Vec<(&str, &str)> = files.iter().map(|(n, t)| (n.as_str(), t.as_str())).collect();
    let from_bytes = capsule_compiler::Schemas::from_documents(&documents, &mut errors);
    assert!(errors.is_empty(), "{errors:?}");
    assert_eq!((from_bytes.docs, from_bytes.files), (from_dir.docs, from_dir.files));
    // A document that isn't JSON, or has no $id, is reported as the directory loader reports it.
    capsule_compiler::Schemas::from_documents(&[("broken.schema.json", "{"), ("anonymous.schema.json", "{}")], &mut errors);
    assert_eq!(errors.iter().map(|e| e.code).collect::<Vec<_>>(), ["P_JSON", "S_ID"]);
}

#[test]
fn schema_owned_shapes_go_through_the_shared_checker() {
    // Each value whose shape a schema definition owns - design's Colour, value-types' Token, DottedId and Decimal - is
    // checked against it on the JSON path, as a built value and through a port: malformed is parse_failed.
    let long = "a".repeat(65);
    let dotted_long = format!("a.{}", "b".repeat(127));
    let colour = json!({"kind": "colour"});
    let token = json!({"kind": "text", "max_bytes": 512, "format": "token"});
    let key = json!({"kind": "text", "max_bytes": 512, "format": "text_key"});
    let ref_capsule = json!({"kind": "ref", "to": "capsule"});
    let ref_part = json!({"kind": "ref", "to": "part"});
    let built = |vt: &Json, v: &Json| match vt["kind"].as_str().unwrap() {
        "colour" => Value::Colour(v.clone()),
        "text" => Value::Text(v.as_str().unwrap().into()),
        _ => Value::Ref(v.as_str().unwrap().into()),
    };
    let cases: Vec<(Json, Json, Json)> = vec![
        // The reviewer's colour cases: an empty token name, one that isn't a Token, and one past 64 characters.
        (colour.clone(), json!({"token": "accent"}), json!({"token": ""})),
        (colour.clone(), json!({"token": "accent"}), json!({"token": "Not a token"})),
        (colour.clone(), json!({"token": "a".repeat(64)}), json!({"token": long})),
        (colour.clone(), json!("#a0b1c2ff"), json!("#A0B1C2")),
        (token.clone(), json!("ready"), json!("Ready")),
        (token.clone(), json!("a".repeat(64)), json!(long)),
        (key.clone(), json!("app.title"), json!("app..title")),
        // A dotted id has no length cap (REQ-0010 step 7): a long one is accepted, a malformed one still refused.
        (key.clone(), json!(dotted_long), json!(format!("a.{}B", "b".repeat(126)))),
        (ref_capsule.clone(), json!("rooms.main"), json!("Rooms.main")),
        (ref_part.clone(), json!("frame"), json!("frame.head")),
    ];
    for (vt, good, bad) in cases {
        assert!(Value::parse(&vt, &good).is_ok(), "{vt} {good}");
        assert!(Value::parse(&vt, &bad).is_err(), "{vt} {bad}");
        assert!(built(&vt, &good).check(&vt).is_ok(), "{vt} {good}");
        assert_eq!(built(&vt, &bad).check(&vt).unwrap_err().code, "parse_failed", "{vt} {bad}");
        let ports = [input("when", boolean()), input("then", vt.clone()), input("else", vt.clone()), output("out", vt.clone())];
        let pick = |given: &dyn Fn(Inputs) -> Inputs| rule_with(json!({"name": "select"}), &ports, |i| given(i.json("t.r", "when", json!(true))))["out"].clone();
        assert_eq!(pick(&|i| i.json("t.r", "then", good.clone())), known(good.clone()), "{vt}");
        assert_eq!(code(&pick(&|i| i.json("t.r", "then", bad.clone()))), "parse_failed", "{vt} {bad}");
        assert_eq!(code(&pick(&|i| i.value("t.r", "then", Runtime::Known(built(&vt, &bad))))), "parse_failed", "{vt} {bad}");
    }
    // A map's keys are Tokens.
    let map = json!({"kind": "map", "value": boolean(), "max_entries": 4});
    let keyed = |k: &str| Value::Map(BTreeMap::from([(k.to_string(), Value::Bool(true))]));
    assert!(Value::parse(&map, &json!({ long.clone(): true })).is_err());
    assert_eq!(keyed(&long).check(&map).unwrap_err().code, "parse_failed");
    assert!(keyed("ok").check(&map).is_ok());
    // A decimal's spelling is value-types' Decimal (a built decimal is already a number, so only JSON carries one).
    for (spelling, ok) in [("1.5", true), ("-0.000000001", true), ("01.5", false), ("1.", false), ("+1", false), ("1e3", false)] {
        assert_eq!(Value::parse(&dec(), &json!(spelling)).is_ok(), ok, "{spelling}");
    }
    let ports = [input("a", dec()), input("b", dec()), output("out", dec())];
    assert_eq!(code(&rule(json!({"name": "math", "fn": "add"}), &ports, &[("a", json!("01.5")), ("b", json!("1"))])["out"]), "parse_failed");
}

#[test]
fn every_host_value_crosses_one_boundary() {
    // Unknown and error wrappers a host gives are value-types' Runtime: a malformed code and an empty error reason are
    // parse_failed at the port, and well-formed ones still travel as REQ-0009 says.
    let ports = [input("a", dec()), input("b", dec()), output("out", dec())];
    let add = |r: Runtime| rule_with(json!({"name": "math", "fn": "add"}), &ports, |i| i.value("t.r", "a", r.clone()).json("t.r", "b", json!("1")))["out"].clone();
    for bad in [
        Runtime::Error { code: "Not a token".into(), reason: "slow".into() },
        Runtime::Error { code: "timeout".into(), reason: String::new() },
    ] {
        let out = add(bad.clone());
        assert_eq!(code(&out), "parse_failed", "{bad:?}");
        assert!(out["reason"].as_str().unwrap().contains("not a run-time value"), "{out}");
    }
    // Issue 985: a reason's own 200 is gone. A longer one travels whole; one past data.text_bytes's ceiling (39,953,648
    // bytes) is cut there and says so.
    assert_eq!(add(Runtime::Unknown("x".repeat(201))), json!({"state": "unknown", "reason": "x".repeat(201)}));
    let long = add(Runtime::Unknown("x".repeat(39_953_648 + 1)));
    let reason = long["reason"].as_str().unwrap();
    assert_eq!(long["state"], "unknown");
    assert!(reason.len() <= 39_953_648 && reason.ends_with(" … (cut at 39953648 bytes)"), "{} bytes", reason.len());
    assert_eq!(add(Runtime::error("timeout", "slow")), json!({"state": "error", "code": "timeout", "reason": "slow"}));
    let fallback = [input("value", dec()), input("otherwise", dec()), output("out", dec())];
    let chosen = rule_with(json!({"name": "fallback"}), &fallback, |i| i.value("t.r", "value", Runtime::error("timeout", "slow")).json("t.r", "otherwise", json!("9")));
    assert_eq!(chosen["out"], known(json!("9")), "a valid error still falls back");

    // A state field the host gives crosses it too.
    let mut build = Build::new()
        .rule("t.read", json!({"name": "state_get", "capsule": "t.holder", "field": "level"}), &[output("out", dec())])
        .rule("t.holder", json!({"name": "const", "value_type": dec(), "value": "0"}), &[output("out", dec())]);
    build.0["capsules"]["t.holder"]["declaration"]["state_fields"] = json!({"level": {"value_type": dec(), "default": "1", "lifetime": "session", "audience": "local"}});
    let image = build.program("t.p", &[], &["t.holder", "t.read"], &[], None).image();
    let read = |v: Json| Session::new(image, "en-GB").evaluate("t.p", &Inputs::new().state("t.holder", "level", v)).unwrap().value("t.read", "out").unwrap().to_json();
    assert_eq!(read(json!("2")), known(json!("2")));
    assert_eq!(code(&read(json!("01.5"))), "parse_failed");

    // A stored layer for a package's setting: the image carries no type for it, so a stored value isn't taken.
    let mut packaged = fixture();
    let at = |path: &str| json!({"package": "probe", "path": format!("/settings/content.probe.zoom/{path}")});
    packaged["capsules"]["monitor.damp.gate"]["settings"]["content.probe.zoom"] = json!({
        "policy": "on", "source": at("policy"),
        "layers": {"catalogue_default": {"value": 1, "source": at("default")}, "type_default": {"empty": true}, "own": {"empty": true},
            "shared": {"closed": "scope", "source": at("scopes")}, "personal": {"store": "personal", "source": at("scopes")},
            "global_override": {"store": "override", "source": at("scopes")}},
    });
    let image = load(&packaged).unwrap();
    assert_eq!(image.setting("monitor.damp.gate", "content.probe.zoom", &Inputs::new()).unwrap(), Resolved::Value { value: json!(1), layer: "catalogue_default" });
    let stored = Inputs::new().stored("personal", "monitor.damp.gate", "content.probe.zoom", json!(2));
    assert_eq!(image.setting("monitor.damp.gate", "content.probe.zoom", &stored).err().map(|r| r.code), Some("R_SETTING"));

    // A stored setting reaching a port through a setting binding keeps its boundary code: a malformed menu is
    // parse_failed there exactly as it is given to the port directly, and a valid one still arrives.
    let menu = json!({"kind": "menu"});
    let ports = [input("when", boolean()), input("then", menu.clone()), input("else", menu.clone()), output("out", menu.clone())];
    let mut build = Build::new().rule("t.r", json!({"name": "select"}), &ports);
    build.0["capsules"]["t.r"]["declaration"]["bindings"] = json!([{"port": "then", "source": {"kind": "setting", "ref": "content.menu.items"}}]);
    build.0["capsules"]["t.r"]["settings"].as_object_mut().unwrap().remove("content.menu.items");
    let image = build.program("t.p", &[], &["t.r"], &[], None).image();
    let via_setting = |v: Json| Session::new(image, "en-GB").evaluate("t.p", &Inputs::new().json("t.r", "when", json!(true)).stored("personal", "t.r", "content.menu.items", v)).unwrap().value("t.r", "out").unwrap().to_json();
    let direct = |v: Json| rule_with(json!({"name": "select"}), &ports, |i| i.json("t.r", "when", json!(true)).json("t.r", "then", v.clone()))["out"].clone();
    let empty = json!({"items": []});
    assert_eq!(code(&direct(empty.clone())), "parse_failed");
    assert_eq!(code(&via_setting(empty)), "parse_failed");
    let good = json!({"items": [{"kind": "action", "action": "help"}]});
    assert_eq!(via_setting(good.clone()), known(good.clone()));
    assert_eq!(direct(good.clone()), known(good));

    // The image itself: a constraint its typed structure can't see (a source path that isn't a JSON Pointer) is
    // caught by the app-image schema, which leaves that capsule out.
    let mut pointer = fixture();
    pointer["capsules"]["monitor.damp"]["source"]["path"] = json!("no-slash");
    assert_eq!(load(&pointer).unwrap().left_out().get("monitor.damp").map(|r| r.code), Some("R_SHAPE"));
}

// ---- Compute ops (BRN-0130, core 28): each at the runtime, with its bounds and its empty and out-of-range inputs. ----

/// FAIL-0095: record_with copies a record with the named fields replaced and keeps the rest.
#[test]
fn record_with_replaces_only_the_named_fields() {
    let token = json!({"kind": "text", "max_bytes": 64, "format": "token"});
    let entry = json!({"kind": "object", "fields": {"name": token, "score": dec(), "note": {"kind": "date"}}, "required": ["name", "score"]});
    let op = json!({"name": "record_with", "value_type": entry, "fields": ["score"]});
    let ports = [input("record", entry.clone()), input("score", dec()), output("out", entry.clone())];
    let out = rule(op, &ports, &[("record", json!({"name": "fern", "score": "40", "note": "2026-11-15"})), ("score", json!("75"))]);
    assert_eq!(out["out"], known(json!({"name": "fern", "score": "75", "note": "2026-11-15"})));
    let unknown = rule(json!({"name": "record_with", "value_type": entry, "fields": ["score"]}), &ports, &[("record", json!({"name": "fern", "score": "40"}))]);
    assert_eq!(unknown["out"]["state"], "unknown", "a replacement with no writer leaves the copy unknown");
}

/// FAIL-0095: the ten list functions, with an empty list, an index past the end and a result past max_items.
#[test]
fn list_functions_stay_inside_their_bounds() {
    let items = list_of(dec());
    let index = json!({"kind": "int", "min": 0, "max": 99999, "unit": "count"});
    let count = json!({"kind": "int", "min": 0, "max": 1024, "unit": "count"});
    let filtered = json!({"kind": "list", "item": dec(), "max_items": 8, "min_items": 0});
    let optional = json!({"kind": "optional", "of": dec()});
    let list = |f: &str, extra: &[Json], outs: &[Json], given: &[(&str, Json)]| {
        let mut ports = vec![input("items", items.clone())];
        ports.extend_from_slice(extra);
        ports.extend_from_slice(outs);
        rule(json!({"name": "list", "value_type": items, "fn": f}), &ports, given)
    };
    let five = json!(["3", "1", "2", "1.0", "3"]);
    let one = |f: &str, out: Json, given: &[(&str, Json)]| list(f, &[], &[output("out", out)], given)["out"].clone();
    assert_eq!(one("length", count.clone(), &[("items", five.clone())]), known(json!(5)));
    assert_eq!(one("length", count.clone(), &[("items", json!([]))]), known(json!(0)));
    let at = |i: i64| list("at", &[input("index", index.clone())], &[output("found", boolean()), output("out", optional.clone())], &[("items", five.clone()), ("index", json!(i))]);
    assert_eq!((at(2)["found"].clone(), at(2)["out"].clone()), (known(json!(true)), known(json!("2"))));
    assert_eq!((at(5)["found"].clone(), at(5)["out"].clone()), (known(json!(false)), known(Json::Null)), "past the end is not found, never a panic");
    let contains = |v: &str| list("contains", &[input("value", dec())], &[output("out", boolean())], &[("items", five.clone()), ("value", json!(v))])["out"].clone();
    assert_eq!(contains("1.00"), known(json!(true)), "equal decimals match whatever their spelling");
    assert_eq!(contains("4"), known(json!(false)));
    let slice = |s: i64, e: i64| list("slice", &[input("start", index.clone()), input("end", index.clone())], &[output("out", filtered.clone())], &[("items", five.clone()), ("start", json!(s)), ("end", json!(e))])["out"].clone();
    assert_eq!(slice(1, 3), known(json!(["1", "2"])));
    assert_eq!(slice(3, 99), known(json!(["1.0", "3"])), "an end past the list stops at its end");
    assert_eq!(slice(4, 2), known(json!([])), "an end before start gives no items");
    let append = |given: Json| list("append", &[input("item", dec())], &[output("out", items.clone())], &[("items", given), ("item", json!("9"))])["out"].clone();
    assert_eq!(append(json!(["1"])), known(json!(["1", "9"])));
    assert_eq!(code(&append(json!(["1", "2", "3", "4", "5", "6", "7", "8"]))), "refused", "a ninth item is past max_items");
    let concat = list("concat", &[input("other", items.clone())], &[output("out", items.clone())], &[("items", json!(["1"])), ("other", json!(["2", "1"]))]);
    assert_eq!(concat["out"], known(json!(["1", "2", "1"])));
    assert_eq!(one("distinct", filtered.clone(), &[("items", five.clone())]), known(json!(["3", "1", "2"])), "the first of each is kept, in order");
    assert_eq!(one("sum", dec(), &[("items", five.clone())]), known(json!("10")));
    assert_eq!(one("sum", dec(), &[("items", json!([]))]), known(json!("0")), "the sum of no items is zero");
    let huge = json!({"kind": "list", "item": unitless(), "max_items": 8});
    let sum = rule(json!({"name": "list", "value_type": huge, "fn": "sum"}), &[input("items", huge.clone()), output("out", unitless())], &[("items", json!(["999999999999999999999999999", "1"]))]);
    assert_eq!(code(&sum["out"]), "overflow");
    assert_eq!(one("min", dec(), &[("items", five.clone())]), known(json!("1")), "the first of the least");
    assert_eq!(one("max", dec(), &[("items", five.clone())]), known(json!("3")));
    assert_eq!(one("min", dec(), &[("items", json!([]))])["state"], "unknown", "an empty list has no min");
    assert_eq!(one("max", dec(), &[("items", json!([]))])["state"], "unknown");
}

/// FAIL-0095: sort by a record field is stable; count and find_first run their program per item, find_first stopping.
#[test]
fn sort_by_count_and_find_first() {
    let token = json!({"kind": "text", "max_bytes": 64, "format": "token"});
    let entry = json!({"kind": "object", "fields": {"name": token, "score": dec()}, "required": ["name", "score"]});
    let entries = list_of(entry);
    let sorted = rule(json!({"name": "sort", "value_type": entries, "order": "desc", "by": "score"}), &[input("items", entries.clone()), output("out", entries.clone())],
        &[("items", json!([{"name": "a", "score": "1"}, {"name": "b", "score": "5"}, {"name": "c", "score": "1.0"}]))]);
    assert_eq!(sorted["out"], known(json!([{"name": "b", "score": "5"}, {"name": "a", "score": "1"}, {"name": "c", "score": "1.0"}])), "ties keep their order");
    let items = list_of(dec());
    let count = json!({"kind": "int", "min": 0, "max": 1024, "unit": "count"});
    let image = components()
        .rule("t.count", json!({"name": "count", "value_type": items, "component": "t.big", "revision": 1}), &[input("items", items.clone()), output("out", count)])
        .rule("t.first", json!({"name": "find_first", "value_type": items, "component": "t.big", "revision": 1}), &[input("items", items.clone()), output("found", boolean()), output("out", json!({"kind": "optional", "of": dec()}))])
        .program("t.p", &[], &["t.count", "t.first"], &[], None)
        .image();
    let run = |list: Json| {
        let inputs = Inputs::new().json("t.count", "items", list.clone()).json("t.first", "items", list);
        let e = Session::new(&image, "en-GB").evaluate("t.p", &inputs).unwrap();
        ["t.count#out", "t.first#found", "t.first#out"].map(|k| { let (c, p) = k.split_once('#').unwrap(); e.value(c, p).unwrap().to_json() })
    };
    assert_eq!(run(json!(["1", "20", "5", "30"])), [known(json!(2)), known(json!(true)), known(json!("20"))]);
    assert_eq!(run(json!(["1", "5"])), [known(json!(0)), known(json!(false)), known(Json::Null)]);
    assert_eq!(run(json!([])), [known(json!(0)), known(json!(false)), known(Json::Null)]);
}

/// FAIL-0095: map_get, map_put past max_entries, and map_keys in key order.
#[test]
fn maps_get_put_and_list_their_keys() {
    let board = json!({"kind": "map", "value": dec(), "max_entries": 2});
    let token = json!({"kind": "text", "max_bytes": 64, "format": "token"});
    let map = json!({"fern": "40", "basil": "75"});
    let get = |k: &str| rule(json!({"name": "map_get", "value_type": board}), &[input("map", board.clone()), input("key", token.clone()), output("found", boolean()), output("out", json!({"kind": "optional", "of": dec()}))], &[("map", map.clone()), ("key", json!(k))]);
    assert_eq!((get("fern")["found"].clone(), get("fern")["out"].clone()), (known(json!(true)), known(json!("40"))));
    assert_eq!((get("mint")["found"].clone(), get("mint")["out"].clone()), (known(json!(false)), known(Json::Null)));
    let put = |k: &str| rule(json!({"name": "map_put", "value_type": board}), &[input("map", board.clone()), input("key", token.clone()), input("value", dec()), output("out", board.clone())], &[("map", map.clone()), ("key", json!(k)), ("value", json!("10"))])["out"].clone();
    assert_eq!(put("fern"), known(json!({"fern": "10", "basil": "75"})), "an existing entry is replaced");
    assert_eq!(code(&put("mint")), "refused", "a third entry is past max_entries");
    let keys = json!({"kind": "list", "item": token, "max_items": 2, "unique": true});
    let out = rule(json!({"name": "map_keys", "value_type": board}), &[input("map", board.clone()), output("out", keys)], &[("map", map)]);
    assert_eq!(out["out"], known(json!(["basil", "fern"])));
}

/// FAIL-0096: join puts tokens together with a catalogued separator; a result past the out port's bytes is refused.
#[test]
fn join_puts_tokens_together() {
    let tags = list_of(json!({"kind": "text", "max_bytes": 64, "format": "token"}));
    let join = |sep: &str, out: Json, given: Json| rule(json!({"name": "join", "value_type": tags, "separator": sep}), &[input("items", tags.clone()), output("out", out)], &[("items", given)])["out"].clone();
    let text = json!({"kind": "text", "max_bytes": 16384, "format": "plain"});
    assert_eq!(join("comma_space", text.clone(), json!(["fern", "basil", "mint"])), known(json!("fern, basil, mint")));
    assert_eq!(join("none", text.clone(), json!([])), known(json!("")));
    assert_eq!(code(&join("dash", json!({"kind": "text", "max_bytes": 4, "format": "plain"}), json!(["fern", "basil"]))), "refused");
}

/// FAIL-0096: interval_overlaps, intersect, width and interval_clamp, with open ends, exclusive bounds and no overlap.
#[test]
fn intervals_overlap_intersect_measure_and_clamp() {
    let span = json!({"kind": "interval", "of": dec()});
    let pair = |op: Json, out: Json, a: Json, b: Json| rule(op, &[input("a", span.clone()), input("b", span.clone()), output("out", out)], &[("a", a), ("b", b)])["out"].clone();
    let overlaps = |a: Json, b: Json| pair(json!({"name": "interval_overlaps", "value_type": span}), boolean(), a, b);
    let intersect = |a: Json, b: Json| pair(json!({"name": "interval_math", "value_type": span, "fn": "intersect"}), span.clone(), a, b);
    assert_eq!(overlaps(json!({"lo": "0", "hi": "10"}), json!({"lo": "5", "hi": "20"})), known(json!(true)));
    assert_eq!(overlaps(json!({"lo": "0", "hi": "5"}), json!({"lo": "5", "hi": "20"})), known(json!(true)), "both hold 5");
    assert_eq!(overlaps(json!({"lo": "0", "hi": "5", "hi_inclusive": false}), json!({"lo": "5", "hi": "20"})), known(json!(false)));
    assert_eq!(overlaps(json!({"lo": "0", "hi": "0.000000001", "lo_inclusive": false, "hi_inclusive": false}), json!({})), known(json!(false)), "no nine-place decimal lies strictly between");
    assert_eq!(overlaps(json!({"hi": "3"}), json!({"lo": "-50"})), known(json!(true)), "open ends reach each other");
    assert_eq!(intersect(json!({"lo": "0", "hi": "10"}), json!({"lo": "5"})), known(json!({"lo": "5", "hi": "10"})));
    assert_eq!(intersect(json!({"lo": "0", "hi": "2"}), json!({"lo": "5", "hi": "9"}))["state"], "unknown", "no shared value gives unknown");
    let width = |v: Json| rule(json!({"name": "interval_read", "value_type": span}), &[input("value", span.clone()), output("width", json!({"kind": "optional", "of": {"kind": "decimal", "unit": "percent", "min": "0"}}))], &[("value", v)])["width"].clone();
    assert_eq!(width(json!({"lo": "2.5", "hi": "10"})), known(json!("7.5")));
    assert_eq!(width(json!({"lo": "2.5"})), known(Json::Null), "an open end has no width");
    let clamp = |i: Json, v: &str| rule(json!({"name": "interval_clamp", "value_type": span}), &[input("interval", span.clone()), input("value", dec()), output("out", dec())], &[("interval", i), ("value", json!(v))])["out"].clone();
    assert_eq!(clamp(json!({"lo": "0", "hi": "10"}), "-4"), known(json!("0")));
    assert_eq!(clamp(json!({"lo": "0", "hi": "10"}), "40"), known(json!("10")));
    assert_eq!(clamp(json!({"lo": "0", "hi": "10"}), "4"), known(json!("4")));
    assert_eq!(clamp(json!({"lo": "0"}), "400"), known(json!("400")), "an open end holds nothing back");
    assert_eq!(code(&clamp(json!({"lo": "0", "hi": "10", "hi_inclusive": false}), "40")), "refused", "past an exclusive bound there is no nearest value");
}

/// FAIL-0097: is_known reads unknown and error as false; ne; abs, neg and mod with their edges.
#[test]
fn is_known_ne_abs_neg_and_mod() {
    let is_known = |given: &[(&str, Json)]| rule(json!({"name": "is_known"}), &[input("value", dec()), output("out", boolean())], given)["out"].clone();
    assert_eq!(is_known(&[("value", json!("4"))]), known(json!(true)));
    assert_eq!(is_known(&[]), known(json!(false)), "no writer is unknown");
    assert_eq!(is_known(&[("value", json!("four"))]), known(json!(false)), "an error is not known");
    let ne = |a: &str, b: &str| rule(json!({"name": "compare", "cmp": "ne"}), &[input("a", dec()), input("b", dec()), output("out", boolean())], &[("a", json!(a)), ("b", json!(b))])["out"].clone();
    assert_eq!(ne("1", "1.0"), known(json!(false)));
    assert_eq!(ne("1", "2"), known(json!(true)));
    let unary = |f: &str, vt: Json, a: Json| rule(json!({"name": "math", "fn": f}), &[input("a", vt.clone()), output("out", vt)], &[("a", a)])["out"].clone();
    assert_eq!(unary("abs", dec(), json!("-2.5")), known(json!("2.5")));
    assert_eq!(unary("neg", dec(), json!("-2.5")), known(json!("2.5")));
    assert_eq!(unary("neg", int(), json!(7)), known(json!(-7)));
    assert_eq!(unary("abs", int(), json!(-7)), known(json!(7)));
    assert_eq!(code(&unary("neg", json!({"kind": "duration", "min_ms": 0, "max_ms": 10}), json!(5))), "refused", "a duration is never negative");
    assert_eq!(math("mod", dec(), json!("7.5"), json!("2")), known(json!("1.5")));
    assert_eq!(math("mod", dec(), json!("-7"), json!("2")), known(json!("-1")), "the remainder has a's sign");
    assert_eq!(math("mod", int(), json!(7), json!(-2)), known(json!(1)));
    assert_eq!(code(&math("mod", int(), json!(7), json!(0))), "div_by_zero");
}

/// FAIL-0097: mul and div follow the scale rule (V8): a none or ratio side, the result in the other side's unit.
#[test]
fn mul_and_div_follow_the_scale_rule() {
    let px = json!({"kind": "decimal", "unit": "px"});
    let ratio = json!({"kind": "decimal", "unit": "ratio"});
    let ms = json!({"kind": "duration", "min_ms": 0, "max_ms": 100000});
    let scaled = |f: &str, a: (Json, &str), b: (Json, &str), out: Json| rule(json!({"name": "math", "fn": f}), &[input("a", a.0), input("b", b.0), output("out", out)], &[("a", json!(a.1)), ("b", json!(b.1))])["out"].clone();
    assert_eq!(scaled("mul", (ratio.clone(), "0.5"), (px.clone(), "300"), px.clone()), known(json!("150")), "a ratio side scales px");
    assert_eq!(scaled("mul", (px.clone(), "300"), (unitless(), "2"), px.clone()), known(json!("600")));
    assert_eq!(scaled("div", (px.clone(), "300"), (unitless(), "4"), px.clone()), known(json!("75")));
    assert_eq!(code(&scaled("mul", (px.clone(), "3"), (px.clone(), "4"), px.clone())), "refused", "px by px has no unit");
    assert_eq!(code(&scaled("div", (unitless(), "3"), (px.clone(), "4"), px.clone())), "refused", "none by px would be per px");
    let durations = rule(json!({"name": "math", "fn": "mul"}), &[input("a", ms.clone()), input("b", ms.clone()), output("out", ms)], &[("a", json!(2)), ("b", json!(3))]);
    assert_eq!(code(&durations["out"]), "refused", "ms by ms has no unit");
}

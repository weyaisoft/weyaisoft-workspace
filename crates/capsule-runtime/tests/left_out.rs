// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0036 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0022
//! Goal 6 (REQ-0036): one malformed capsule never takes the runtime down. Image::load checks each capsule entry on
//! its own: a malformed one is left out of the session and reported under its id with the path the schema refused,
//! every other capsule runs. A program, script or machine that uses a left-out capsule is left out with it and refuses
//! under its own id; the left-out capsule's own members still run. Image-wide parts still refuse the whole image.
use capsule_runtime::{Image, Inputs, Refusal, Runtime, Session, Value};
use serde_json::{json, Value as Json};

const AT: i64 = 1_793_059_200_000;
const TEXT: &str = "cas.pages.home.text";
const BAR: &str = "casmachines.bar";
const BOTTOM: Option<&str> = Some("cas.bar.bottom");

/// The CAS image the app runs.
fn cas() -> Json {
    serde_json::from_slice(include_bytes!("../../../app/cas-image.json")).unwrap()
}
fn load(image: &Json) -> Result<Image, Refusal> {
    Image::load(&serde_json::to_vec(image).unwrap())
}
fn ids<'a>(list: impl Iterator<Item = &'a str>) -> Vec<String> {
    list.map(str::to_string).collect()
}
/// The bar machine's bottom instance starts hidden and one allowed press shows it.
fn bar_opens(image: &Image) {
    let mut session = Session::new(image, "en-GB");
    let start = session.start_machine_instance(BAR, BOTTOM, &Inputs::new().at(AT)).unwrap();
    assert_eq!((start.state.as_str(), start.failure), ("hidden", None));
    let press = Inputs::new().at(AT).json("casmachines.bar.allowed", "out", json!(true));
    let shown = session.machine_event_instance(BAR, BOTTOM, "gesture.press", &press).unwrap();
    assert_eq!((shown.state.as_str(), shown.failure), ("visible", None));
}
/// monitor.damp evaluates as it does in a whole image: damp at 75 %.
fn damp_runs(image: &Image) {
    let damp = Session::new(image, "en-GB").evaluate("monitor.damp", &Inputs::new().json("cells.humidity", "value", json!("75"))).unwrap();
    assert_eq!(damp.verdict, Some(Runtime::Known(Value::Bool(true))));
}

#[test]
fn one_malformed_capsule_is_left_out_and_every_other_capsule_runs() {
    let whole_json = cas();
    let whole = load(&whole_json).unwrap();
    assert!(whole.left_out().is_empty());
    bar_opens(&whole);
    damp_runs(&whole);
    // The two breaks app/src/App.test.tsx and the goal 6 browser test use: content.props null, and no ports.
    let breaks: [(&dyn Fn(&mut Json), &str); 2] = [
        (&|image| image["capsules"][TEXT]["declaration"]["content"] = json!({"props": null}),
            "$.capsules.cas.pages.home.text.declaration.content.props expected object, got null"),
        (&|image| { image["capsules"][TEXT].as_object_mut().unwrap().remove("ports"); }, "missing \"ports\""),
    ];
    for (break_it, why) in breaks {
        let mut broken = whole_json.clone();
        break_it(&mut broken);
        let image = load(&broken).unwrap_or_else(|r| panic!("{why}: one malformed capsule refused the whole image: {r}"));
        assert_eq!(ids(image.left_out().keys().map(String::as_str)), [TEXT], "{why}");
        let refusal = &image.left_out()[TEXT];
        assert_eq!(refusal.code, "R_SHAPE", "{why}");
        assert!(refusal.message.starts_with("$.capsules.cas.pages.home.text") && refusal.message.contains(why), "{why}: {}", refusal.message);
        // Only that capsule is out: every other capsule, program, script and machine is there and runs.
        let mut rest = ids(whole.capsules());
        rest.retain(|id| id != TEXT);
        assert_eq!(ids(image.capsules()), rest, "{why}");
        assert_eq!(ids(image.programs()), ids(whole.programs()), "{why}");
        assert_eq!(ids(image.scripts()), ids(whole.scripts()), "{why}");
        assert!(image.ports(TEXT).is_empty());
        bar_opens(&image);
        damp_runs(&image);
    }
}

#[test]
fn a_program_or_machine_using_a_left_out_capsule_is_left_out_with_it_and_its_members_still_run() {
    // A machine's own node is malformed: the machine goes with it, under its own id; its other nodes stay.
    let mut broken = cas();
    broken["capsules"]["casmachines.bar.apply"].as_object_mut().unwrap().remove("ports");
    let image = load(&broken).unwrap();
    assert_eq!(ids(image.left_out().keys().map(String::as_str)), ["casmachines.bar", "casmachines.bar.apply"]);
    let node = &image.left_out()["casmachines.bar.apply"];
    assert_eq!(node.code, "R_SHAPE");
    assert!(node.message.contains("missing \"ports\"") && node.message.contains("machine casmachines.bar, which uses it, is left out too"), "{}", node.message);
    let machine = &image.left_out()[BAR];
    // The machine's report carries the cause, since it is often the only one a person sees.
    assert_eq!((machine.code, machine.message.as_str()), ("R_LEFT_OUT",
        "machine casmachines.bar uses casmachines.bar.apply, which was left out (R_SHAPE: $.capsules.casmachines.bar.apply missing \"ports\")"));
    let mut session = Session::new(&image, "en-GB");
    assert_eq!(session.start_machine_instance(BAR, BOTTOM, &Inputs::new().at(AT)).unwrap_err(), *machine);
    assert_eq!(session.machine_event_instance(BAR, BOTTOM, "gesture.press", &Inputs::new().at(AT)).unwrap_err(), *machine);
    assert!(image.capsules().any(|id| id == "casmachines.bar.value"), "a well-formed node of the left-out machine stays");
    assert!(image.capsules().any(|id| id == BAR), "the machine's own capsule is well-formed and stays");
    let other = session.start_machine_instance("machines.bar_show", BOTTOM, &Inputs::new().at(AT)).unwrap();
    assert_eq!(other.failure, None, "another machine still runs");
    damp_runs(&image);

    // A program's own capsule is malformed: its program goes with it, reported under its id; its nodes stay and run.
    let mut broken = cas();
    broken["capsules"]["monitor.damp"].as_object_mut().unwrap().remove("ports");
    let image = load(&broken).unwrap();
    assert_eq!(ids(image.left_out().keys().map(String::as_str)), ["monitor.damp"]);
    assert!(!image.programs().any(|id| id == "monitor.damp"));
    let refused = Session::new(&image, "en-GB").evaluate("monitor.damp", &Inputs::new()).unwrap_err();
    assert_eq!(refused, image.left_out()["monitor.damp"]);
    assert_eq!(refused.code, "R_SHAPE");
    for node in ["cells.humidity", "monitor.damp.minimum", "monitor.damp.gate"] {
        assert!(image.capsules().any(|id| id == node), "{node}");
    }
    bar_opens(&image);
}

#[test]
fn image_wide_parts_still_refuse_the_whole_image() {
    let edits: [(&dyn Fn(&mut Json), &str); 4] = [
        (&|image| image["schema"] = json!("capsuleer/app-image@2"), "R_SHAPE"),
        (&|image| image["format_version"] = json!(2), "R_SHAPE"),
        (&|image| { image["built_against"].as_object_mut().unwrap().remove("core"); }, "R_SHAPE"),
        (&|image| image["built_against"]["core"] = json!(image["built_against"]["core"].as_u64().unwrap() + 1), "R_CATALOGUE"),
    ];
    for (edit, code) in edits {
        for with_a_broken_capsule in [false, true] {
            let mut image = cas();
            edit(&mut image);
            if with_a_broken_capsule {
                image["capsules"][TEXT]["declaration"]["content"] = json!({"props": null});
            }
            let refusal = load(&image).err().unwrap_or_else(|| panic!("{code}: the image loads"));
            assert_eq!(refusal.code, code, "{}", refusal.message);
            assert!(!refusal.message.contains(TEXT), "an image-wide refusal names the image-wide part: {}", refusal.message);
        }
    }
    // Every capsule malformed leaves no capsules, which the image schema refuses.
    let mut image = cas();
    for (_, capsule) in image["capsules"].as_object_mut().unwrap() {
        capsule.as_object_mut().unwrap().remove("ports");
    }
    assert_eq!(load(&image).err().map(|r| r.code), Some("R_SHAPE"));
}

/// The ids loading left out, with each one's code.
fn codes(image: &Image) -> Vec<(String, &'static str)> {
    image.left_out().iter().map(|(id, r)| (id.clone(), r.code)).collect()
}

#[test]
fn a_machine_whose_wires_no_longer_resolve_is_left_out_on_its_own() {
    // A node with no ports is a capsule's shape, but the machine's wires to it no longer resolve.
    let mut broken = cas();
    broken["capsules"]["casmachines.bar.apply"]["ports"] = json!([]);
    let image = load(&broken).unwrap_or_else(|r| panic!("a machine's bad wiring refused the image: {r}"));
    assert_eq!(codes(&image), [(BAR.to_string(), "R_MACHINE")]);
    assert!(image.left_out()[BAR].message.starts_with("machine casmachines.bar: casmachines.bar.apply."), "{}", image.left_out()[BAR].message);
    assert_eq!(Session::new(&image, "en-GB").start_machine_instance(BAR, BOTTOM, &Inputs::new().at(AT)).unwrap_err(), image.left_out()[BAR]);
    damp_runs(&image);
}

#[test]
fn a_machine_holding_a_node_at_another_revision_is_left_out_on_its_own() {
    // A node at a revision the machine wasn't built against.
    let mut broken = cas();
    broken["capsules"]["casmachines.bar.apply"]["declaration"]["revision"] = json!(7);
    let image = load(&broken).unwrap_or_else(|r| panic!("a changed revision refused the image: {r}"));
    assert_eq!(codes(&image), [(BAR.to_string(), "R_MACHINE")]);
    assert_eq!(image.left_out()[BAR].message, "machine casmachines.bar: has casmachines.bar.apply at revision 1, which the image doesn't hold");
    damp_runs(&image);
}

#[test]
fn a_script_whose_capsule_has_no_compiled_op_is_left_out_with_the_script_calling_it() {
    // A script capsule with no compiled op: its script is left out, and the script that calls it with it.
    let mut broken = cas();
    broken["capsules"]["typeduse.leaf_script"]["execution"] = Json::Null;
    let image = load(&broken).unwrap_or_else(|r| panic!("a script capsule with no op refused the image: {r}"));
    assert_eq!(codes(&image), [("typeduse.caller_script".to_string(), "R_LEFT_OUT"), ("typeduse.leaf_script".to_string(), "R_SCRIPT")]);
    assert_eq!(image.left_out()["typeduse.leaf_script"].message.split(';').next().unwrap(),
        "script typeduse.leaf_script: its capsule has no compiled op, not script");
    assert!(image.scripts().any(|id| id == "alerts.on_alert"));
    bar_opens(&image);
}

#[test]
fn a_malformed_program_script_or_machine_entry_is_left_out_on_its_own() {
    // A malformed entry in each body table is left out under its id, with the path the schema refused; its capsule
    // is well-formed and stays.
    let tables: [(&str, &str, &str, Json, &str); 3] = [
        ("programs", "monitor.damp", "order", json!("x"), "$.programs.monitor.damp.order"),
        ("scripts", "alerts.on_alert", "steps", json!(5), "$.scripts.alerts.on_alert.steps"),
        ("machines", BAR, "states", json!([]), "$.machines.casmachines.bar.states"),
    ];
    for (table, id, field, value, path) in tables {
        let mut broken = cas();
        broken[table][id][field] = value;
        let image = load(&broken).unwrap_or_else(|r| panic!("{table}: one malformed entry refused the image: {r}"));
        assert_eq!(image.left_out()[id].code, "R_SHAPE", "{table}");
        assert!(image.left_out()[id].message.starts_with(path), "{table}: {}", image.left_out()[id].message);
        assert!(image.left_out().iter().all(|(other, r)| other == id || r.code == "R_LEFT_OUT"), "{table}: {:?}", codes(&image));
        assert!(image.capsules().any(|c| c == id), "{table}: the capsule itself stays");
        if table != "machines" { bar_opens(&image) }
        if table != "programs" { damp_runs(&image) }
    }
}

#[test]
fn a_program_using_a_left_out_program_is_left_out_with_it_through_a_chain() {
    // runrules.u2 uses runrules.u1, which uses runrules.p, each through a use node's component.
    let mut broken = cas();
    broken["programs"]["runrules.p"]["order"][0]["revision"] = json!(99);
    let image = load(&broken).unwrap_or_else(|r| panic!("a program's bad order refused the image: {r}"));
    assert_eq!(codes(&image), [("runrules.p".to_string(), "R_PROGRAM"), ("runrules.u1".to_string(), "R_LEFT_OUT"),
        ("runrules.u2".to_string(), "R_LEFT_OUT")]);
    let u1 = &image.left_out()["runrules.u1"];
    assert!(u1.message.starts_with("program runrules.u1 uses runrules.p, which was left out (R_PROGRAM: program runrules.p: orders runrules.p.cache at revision 99"), "{}", u1.message);
    assert!(image.left_out()["runrules.u2"].message.starts_with("program runrules.u2 uses runrules.u1, which was left out (R_LEFT_OUT: program runrules.u1 uses runrules.p"));
    let mut session = Session::new(&image, "en-GB");
    for id in ["runrules.p", "runrules.u1", "runrules.u2"] {
        assert_eq!(session.evaluate(id, &Inputs::new()).unwrap_err(), image.left_out()[id], "{id} refuses with its own report");
    }
    for node in ["runrules.p.cache", "runrules.u1.use", "runrules.u2.use"] {
        assert!(image.capsules().any(|c| c == node), "{node} stays");
    }
    damp_runs(&image);
    bar_opens(&image);
}

#[test]
fn a_program_or_script_reading_a_left_out_variable_is_left_out_with_it() {
    // climate.guard's node climate.guard.limit reads climate.max_humidity, and alerts.on_alert's step
    // alerts.on_alert.add reads alerts.count, through a port bound to the variable; neither variable is a member.
    for (variable, owner, kind) in [("climate.max_humidity", "climate.guard", "program"), ("alerts.count", "alerts.on_alert", "script")] {
        let mut broken = cas();
        broken["capsules"][variable].as_object_mut().unwrap().remove("ports");
        let image = load(&broken).unwrap_or_else(|r| panic!("{variable}: {r}"));
        assert_eq!(image.left_out()[variable].code, "R_SHAPE", "{variable}");
        let refusal = &image.left_out()[owner];
        assert_eq!(refusal.code, "R_LEFT_OUT", "{owner}");
        assert!(refusal.message.starts_with(&format!("{kind} {owner} uses {variable}, which was left out (R_SHAPE: $.capsules.{variable} missing \"ports\")")),
            "{}", refusal.message);
        let mut session = Session::new(&image, "en-GB");
        let called = if kind == "program" { session.evaluate(owner, &Inputs::new()).map(|_| ()) }
            else { session.run(owner, "alerts.on_alert.start", &Inputs::new()).map(|_| ()) };
        assert_eq!(called.unwrap_err(), *refusal, "{owner} refuses with its own report");
        // The session still runs everything else afterwards.
        damp_runs(&image);
        bar_opens(&image);
    }
}

#[test]
fn a_member_missing_at_a_revision_beyond_i64_is_left_out_not_a_panic() {
    const HUGE: &str = "9223372036854775808";
    let huge: Json = serde_json::from_str(HUGE).unwrap();
    // A program's node, a script's step and a machine's node (and the actions naming it) replaced by a capsule the
    // image doesn't hold, at a revision no i64 holds.
    let mut program = cas();
    program["programs"]["monitor.damp"]["order"][0]["capsule"] = json!("no.such");
    program["programs"]["monitor.damp"]["order"][0]["revision"] = huge.clone();
    let mut script = cas();
    script["scripts"]["alerts.on_alert"]["steps"][0]["capsule"] = json!("no.such");
    script["scripts"]["alerts.on_alert"]["steps"][0]["revision"] = huge.clone();
    let mut machine = cas();
    let text = serde_json::to_string(&machine["machines"][BAR]).unwrap().replace("\"casmachines.bar.apply\",\"revision\":1", &format!("\"no.such\",\"revision\":{HUGE}"));
    machine["machines"][BAR] = serde_json::from_str(&text).unwrap();
    for (image, id, code, has) in [(program, "monitor.damp", "R_PROGRAM", "orders"), (script, "alerts.on_alert", "R_SCRIPT", "has"), (machine, BAR, "R_MACHINE", "has")] {
        let image = load(&image).unwrap_or_else(|r| panic!("{id}: {r}"));
        let refusal = &image.left_out()[id];
        assert_eq!((refusal.code, refusal.message.as_str()), (code, format!("{} {id}: {has} no.such at revision {HUGE}, which the image doesn't hold",
            code[2..].to_lowercase()).as_str()));
        let mut session = Session::new(&image, "en-GB");
        assert_eq!(session.evaluate("climate.guard", &Inputs::new().json("cells.humidity", "value", json!("75"))).map(|e| e.failure.is_none()), Ok(true));
    }
}

#[test]
fn a_declaration_filed_under_another_id_is_left_out_on_its_own() {
    let mut broken = cas();
    broken["capsules"][TEXT]["declaration"]["id"] = json!("cas.pages.home.other");
    let image = load(&broken).unwrap();
    assert_eq!(image.left_out()[TEXT], Refusal { code: "R_SHAPE",
        message: "$.capsules.cas.pages.home.text.declaration.id is \"cas.pages.home.other\", not its key".into(), value_code: None });
    assert_eq!(codes(&image), [(TEXT.to_string(), "R_SHAPE")]);
    assert!(!image.capsules().any(|id| id == TEXT || id == "cas.pages.home.other"));
    bar_opens(&image);
    damp_runs(&image);
}

#[test]
fn a_malformed_text_or_package_setting_entry_is_left_out_on_its_own() {
    // One entry of the text table or the package settings table that isn't its shape is left out under its path, as a
    // capsule entry is; a locale whose table isn't one is left out whole. The rest of the image loads and runs, and the
    // text and settings it still holds read as before.
    let move_text = "Move (drag, or press the arrow keys)";
    let edits: [(&dyn Fn(&mut Json), &str, &str); 6] = [
        (&|image| image["text"]["en-GB"]["cas.app.move"] = json!(5), "$.text.en-GB.cas.app.move", "expected object"),
        (&|image| { image["text"]["en-GB"]["cas.app.move"].as_object_mut().unwrap().remove("source"); }, "$.text.en-GB.cas.app.move", "missing \"source\""),
        (&|image| image["text"]["en-GB"]["Not A Key"] = image["text"]["en-GB"]["cas.app.move"].clone(), "$.text.en-GB.Not A Key", ""),
        (&|image| image["text"]["xx-yy"] = json!({}), "$.text.xx-yy", ""),
        (&|image| image["settings"]["content.acme.zoom"] = json!(null), "$.settings.content.acme.zoom", "expected object"),
        (&|image| image["settings"]["content.acme.zoom"]["definition"]["value_type"] = json!(5), "$.settings.content.acme.zoom", ""),
    ];
    for (edit, path, why) in edits {
        let mut broken = cas();
        edit(&mut broken);
        let image = load(&broken).unwrap_or_else(|r| panic!("{path}: one malformed entry refused the whole image: {r}"));
        assert_eq!(ids(image.left_out().keys().map(String::as_str)), [path]);
        let refusal = &image.left_out()[path];
        assert_eq!(refusal.code, "R_SHAPE", "{path}");
        assert!(refusal.message.starts_with(path) && refusal.message.contains(why), "{path}: {}", refusal.message);
        assert_eq!(ids(image.capsules()), ids(load(&cas()).unwrap().capsules()), "{path}: every capsule stays");
        if !path.ends_with("cas.app.move") {
            assert_eq!(image.text("en-GB", "cas.app.move"), Some(move_text), "{path}");
        } else {
            assert_eq!(image.text("en-GB", "cas.app.move"), None, "{path}: the malformed entry is out");
        }
        bar_opens(&image);
        damp_runs(&image);
    }
    // A locale whose table isn't an object is left out whole, and the image still loads.
    let mut broken = cas();
    broken["text"]["fr-FR"] = json!(5);
    let image = load(&broken).unwrap_or_else(|r| panic!("a malformed locale refused the whole image: {r}"));
    assert_eq!(ids(image.left_out().keys().map(String::as_str)), ["$.text.fr-FR"]);
    bar_opens(&image);
}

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
    assert_eq!((machine.code, machine.message.as_str()), ("R_LEFT_OUT", "machine casmachines.bar uses casmachines.bar.apply, which was left out"));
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

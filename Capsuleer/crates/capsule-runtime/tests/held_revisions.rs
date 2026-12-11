// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0008 REQ-0009 REQ-0010 REQ-0015 TST-0034
//! Goal 20 (REQ-0010): an exact use whose component has moved past the revision it pins keeps running that revision,
//! held whole beside today's component, until a change set moves the pin up. The image runs the held copy for the use
//! and today's revision everywhere else.
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod support;
use capsule_runtime::{Image, Inputs, Session};
use serde_json::{json, Value as Json};

/// logic-use-component with lib.min_level raised to revision 2, its floor from 40 to 60, revision 1 held as the
/// compiler writes it, and lib.check's use still pinning revision 1.
fn emitted() -> Json {
    let mut docs = support::world(&["logic-use-component", "text.en-GB"]);
    let members = ["lib.min_level", "lib.min_level.floor", "lib.min_level.cmp"];
    let before: Vec<Json> = members.iter().map(|id| support::capsule_mut(&mut docs, id).clone()).collect();
    for id in &members[..2] {
        support::capsule_mut(&mut docs, id)["revision"] = json!(2);
    }
    support::capsule_mut(&mut docs, "lib.min_level.floor")["logic"]["op"]["value"] = json!("60");
    docs.push(("held/lib.min_level@1.json".into(),
        json!({"schema": "capsuleer/held-revision@1", "component": "lib.min_level", "revision": 1, "capsules": before})));
    serde_json::from_slice(&support::emit(&docs).unwrap_or_else(|r| panic!("{r:?}"))).unwrap()
}
fn image() -> Image { Image::load(&serde_json::to_vec(&emitted()).unwrap()).unwrap() }

#[test]
fn the_pinned_use_runs_the_held_floor_and_the_component_runs_todays() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    // A level of 50 clears the held floor of 40 and falls short of today's 60.
    let level = |capsule: &str| Inputs::new().at(1_793_059_200_000).json(capsule, "level", json!("50"));
    let ok = |e: &capsule_runtime::Evaluation, id: &str| e.value(id, "ok").map(|v| v.to_json());
    let pinned = session.evaluate("lib.check", &level("lib.check.minlevel")).unwrap();
    assert_eq!(ok(&pinned, "lib.check.minlevel"), Some(json!({"state": "known", "value": true})), "{:?}", pinned.to_json());
    let today = session.evaluate("lib.min_level", &level("lib.min_level")).unwrap();
    assert_eq!(today.outputs.get("ok").map(|v| v.to_json()), Some(json!({"state": "known", "value": false})), "{:?}", today.to_json());
}

#[test]
fn a_held_entry_that_does_not_match_its_key_or_its_declaration_is_left_out() {
    let floor = "lib.min_level.floor@lib.min_level@1";
    let forged = |edit: &dyn Fn(&mut Json)| {
        let mut image = emitted();
        edit(&mut image["capsules"][floor]["held"]);
        // The forged entry is left out on its own, as the app's reader leaves out a malformed one.
        let loaded = Image::load(&serde_json::to_vec(&image).unwrap()).unwrap();
        assert_eq!(loaded.left_out().get(floor).map(|r| &*r.code), Some("R_SHAPE"), "{:?}", image["capsules"][floor]["held"]);
    };
    forged(&|held| held["revision"] = json!(2));
    forged(&|held| held["component"] = json!("lib.check"));
    forged(&|held| held["capsule"] = json!("lib.min_level.cmp"));
}

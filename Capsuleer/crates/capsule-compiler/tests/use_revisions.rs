// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0008 REQ-0009 REQ-0010 REQ-0015 TST-0034
//! Goal 20 (REQ-0007, REQ-0010): a use either pins an exact revision or follows the component's latest, and a type
//! default reaches every capsule of the type that has no value of its own. A following use is pinned in the image to
//! the component's revision at that compile, so a new revision reaches it at the next compile without a change set.
mod support;
use serde_json::{json, Value};

fn image(docs: &[(String, Value)]) -> Value {
    serde_json::from_slice(&support::emit(docs).unwrap_or_else(|r| panic!("{r:?}"))).unwrap()
}
/// The capsule `id`, in a package's capsules or as a capsule document of its own.
fn capsule_mut<'a>(docs: &'a mut [(String, Value)], id: &str) -> &'a mut Value {
    docs.iter_mut()
        .flat_map(|(_, d)| match d["schema"] == "capsuleer/capsule@1" {
            true => vec![d],
            false => d.get_mut("capsules").and_then(Value::as_array_mut).map(|cs| cs.iter_mut().collect()).unwrap_or_default(),
        })
        .find(|c| c["id"] == id)
        .unwrap_or_else(|| panic!("no capsule {id}"))
}
fn pin(image: &Value, id: &str) -> Value {
    image["capsules"][id]["pins"]["/declaration/logic/op/component"].clone()
}

#[test]
fn a_following_use_takes_the_components_newest_revision_at_each_compile() {
    let mut docs = support::world(&["logic-use-latest", "text.en-GB"]);
    assert_eq!(capsule_mut(&mut docs, "follow.check.minlevel")["logic"]["op"]["revision"], "latest");
    assert_eq!(pin(&image(&docs), "follow.check.minlevel"), json!({"capsule": "follow.min_level", "revision": 2}));
    // A new revision of the component, with nothing else changed: the follower is pinned to it at the next compile.
    capsule_mut(&mut docs, "follow.min_level")["revision"] = json!(3);
    assert_eq!(pin(&image(&docs), "follow.check.minlevel"), json!({"capsule": "follow.min_level", "revision": 3}));
}

#[test]
fn a_type_default_reaches_each_capsule_of_the_type_without_a_value_of_its_own() {
    let mut docs = support::world(&["bar-left", "text.en-GB"]);
    // Three bars in one world: two with no layout.resizable of their own, one with its own value.
    let left = docs.iter().find(|(_, d)| d["id"] == "bar.left").map(|(_, d)| d.clone()).expect("bar.left");
    for (id, edge, own) in [("bar.right", "right", None), ("bar.bottom", "bottom", Some(true))] {
        let mut bar = left.clone();
        bar["id"] = json!(id);
        bar["values"]["layout.edge"] = json!(edge);
        if let Some(value) = own { bar["values"]["layout.resizable"] = json!(value); }
        docs.push((format!("{id}.json"), bar));
    }
    let layers = |docs: &[(String, Value)], id: &str| image(docs)["capsules"][id]["settings"]["layout.resizable"]["layers"].clone();
    let compiled = image(&docs);
    for id in ["bar.left", "bar.right", "bar.bottom"] {
        assert_eq!(compiled["capsules"][id]["settings"]["layout.resizable"]["layers"]["type_default"]["value"], true, "{id}");
    }
    // A changed type default, with no capsule edited, reaches every bar at the next compile; each without a value of its
    // own takes it, and the one with its own value keeps that.
    let core = docs.iter_mut().find(|(p, _)| p == "catalogue/core.json").map(|(_, d)| d).expect("core catalogue");
    let bar = core["types"].as_array_mut().unwrap().iter_mut().find(|t| t["id"] == "bar").expect("bar type");
    bar["defaults"]["layout.resizable"] = json!(false);
    let compiled = image(&docs);
    for id in ["bar.left", "bar.right", "bar.bottom"] {
        assert_eq!(compiled["capsules"][id]["settings"]["layout.resizable"]["layers"]["type_default"]["value"], false, "{id}");
    }
    for id in ["bar.left", "bar.right"] {
        assert_eq!(compiled["capsules"][id]["settings"]["layout.resizable"]["layers"]["own"], json!({"empty": true}),
            "{id} has no value of its own, so the type default is what it takes");
    }
    let own = &compiled["capsules"]["bar.bottom"]["settings"]["layout.resizable"]["layers"];
    assert_eq!((own["own"]["value"].clone(), own["type_default"]["value"].clone()), (json!(true), json!(false)));
    // A bar given its own value keeps it over the changed default.
    capsule_mut(&mut docs, "bar.left")["values"]["layout.resizable"] = json!(true);
    let own = layers(&docs, "bar.left");
    assert_eq!((own["own"]["value"].clone(), own["type_default"]["value"].clone()), (json!(true), json!(false)));
}

#[test]
fn a_word_other_than_latest_is_no_revision() {
    let mut docs = support::world(&["logic-use-latest", "text.en-GB"]);
    capsule_mut(&mut docs, "follow.check.minlevel")["logic"]["op"]["revision"] = json!("newest");
    let refused = support::emit(&docs).expect_err("newest is neither an exact revision nor latest");
    assert!(refused.refusals.iter().any(|d| d.code == "S_ALTERNATIVE" && d.path.ends_with("logic.op.revision")), "{:?}", refused.refusals);
}

/// A change set putting `puts` (each at its next revision) on the world at revision 0, checked only.
fn changed(docs: &[(String, Value)], puts: &[&str]) -> capsule_compiler::Report {
    changed_with(docs, puts, |_| ())
}
/// As changed, with `edit` applied to each capsule put.
fn changed_with(docs: &[(String, Value)], puts: &[&str], edit: impl Fn(&mut Value)) -> capsule_compiler::Report {
    let mut session = support::session(docs);
    let loaded = session.check_documents(&[], 0);
    assert!(loaded.accepted(), "{:?}", loaded.refusals);
    let put: Vec<Value> = puts.iter().map(|id| {
        let mut c = docs.iter().flat_map(|(_, d)| d["capsules"].as_array().cloned().unwrap_or_default()).find(|c| c["id"] == *id).unwrap();
        let r = c["revision"].as_u64().unwrap();
        c["revision"] = json!(r + 1);
        edit(&mut c);
        json!({"capsule": c, "replaces_revision": r})
    }).collect();
    let change = json!({"schema":"capsuleer/change-set@1","id":"follow.edit","made_by":{"kind":"agent","id":"builder"},
        "intent":"Edit the floor of the level check.","base_world_revision":0,"check_only":true,"put":put,"delete":[],"text":{}});
    session.check_change_set("follow.edit.json", &change.to_string(), 0).0
}

#[test]
fn a_change_inside_an_exactly_pinned_component_must_raise_the_component() {
    let mut docs = support::world(&["logic-use-latest", "text.en-GB"]);
    // Following: the floor changes freely, and the follower takes it at the next compile.
    assert!(changed(&docs, &["follow.min_level.floor"]).accepted());
    // Pinned exactly at the component's revision: the floor can't change under the pin unless the component moves up.
    capsule_mut(&mut docs, "follow.check.minlevel")["logic"]["op"]["revision"] = json!(2);
    let refused = changed(&docs, &["follow.min_level.floor"]);
    assert!(refused.refusals.iter().any(|d| d.code == "R_COMPONENT_UNRAISED" && d.capsule == "follow.min_level"
        && d.message.contains("follow.min_level.floor") && d.message.contains("revision 2")), "{:?}", refused.refusals);
    let raised = changed(&docs, &["follow.min_level.floor", "follow.min_level"]);
    assert!(raised.accepted(), "the pinned revision is held, so the use keeps it: {:?}", raised.refusals);
}

#[test]
fn a_change_set_holds_the_revision_it_raises_past_and_drops_the_one_it_frees() {
    // Raising lib.min_level past the use's exact pin holds revision 1 for the use.
    let docs = support::world(&["logic-use-component", "text.en-GB"]);
    let raised = changed(&docs, &["lib.min_level", "lib.min_level.floor"]);
    assert!(raised.accepted(), "{:?}", raised.refusals);
    // A new use pinning a revision nobody holds is still refused.
    let mut fresh = raised_world(false);
    capsule_mut(&mut fresh, "lib.check.minlevel")["logic"]["op"]["revision"] = json!(2);
    let refused = changed_with(&fresh, &["lib.check.minlevel"], |c| c["logic"]["op"]["revision"] = json!(1));
    assert!(refused.refusals.iter().any(|d| d.code == "R_COMPONENT_UNHELD"), "{:?}", refused.refusals);
    let docs = raised_world(true);
    // Moving the last pin up frees revision 1, which the change set drops rather than leave it held for nothing.
    let moved = changed_with(&docs, &["lib.check.minlevel"], |c| c["logic"]["op"]["revision"] = json!(2));
    assert!(moved.accepted(), "{:?}", moved.refusals);
}

/// The world of logic-use-component with lib.min_level raised to revision 2 (its floor from 40 to 60), the use still
/// pinning revision 1, and, when `held`, revision 1 held as the compiler writes it.
fn raised_world(held: bool) -> Vec<(String, Value)> {
    let mut docs = support::world(&["logic-use-component", "text.en-GB"]);
    let members = ["lib.min_level", "lib.min_level.floor", "lib.min_level.cmp"];
    let before: Vec<Value> = members.iter().map(|id| capsule_mut(&mut docs, id).clone()).collect();
    for id in members.iter().take(2) {
        capsule_mut(&mut docs, id)["revision"] = json!(2);
    }
    capsule_mut(&mut docs, "lib.min_level.floor")["logic"]["op"]["value"] = json!("60");
    if held {
        let doc = json!({"schema": "capsuleer/held-revision@1", "component": "lib.min_level", "revision": 1, "capsules": before});
        docs.push(("held/lib.min_level@1.json".into(), doc));
    }
    docs
}

#[test]
fn an_exact_use_behind_its_component_runs_the_held_revision_it_pins() {
    let image = image(&raised_world(true));
    let errors = support::image_errors(&support::schema_set(), &image);
    assert!(errors.is_empty(), "{errors:?}");
    let user = &image["capsules"]["lib.check.minlevel"];
    assert_eq!(user["execution"]["op"]["component"], "lib.min_level@lib.min_level@1", "the use runs the held copy");
    assert_eq!(user["declaration"]["logic"]["op"]["component"], "lib.min_level", "its declaration names the component as written");
    assert_eq!(user["offer"], json!({"component": "lib.min_level", "revision": 2}), "the newer revision is offered");
    let held = &image["capsules"]["lib.min_level.floor@lib.min_level@1"];
    assert_eq!(held["held"], json!({"capsule": "lib.min_level.floor", "component": "lib.min_level", "revision": 1}));
    assert_eq!(held["declaration"]["id"], "lib.min_level.floor");
    assert_eq!((held["execution"]["op"]["value"].clone(), held["home"]["capsule"].clone()), (json!("40"), json!("lib.min_level@lib.min_level@1")));
    assert_eq!(image["capsules"]["lib.min_level.floor"]["execution"]["op"]["value"], "60", "today's component is untouched");
    assert!(image["capsules"]["lib.min_level"].get("held").is_none() && user.get("held").is_none());
}

#[test]
fn a_held_revision_holds_only_an_earlier_revision_of_a_component_and_its_own_members() {
    let held = |docs: &mut Vec<(String, Value)>| -> usize { docs.iter().position(|(name, _)| name.starts_with("held/")).unwrap() };
    let refused_with = |docs: &[(String, Value)], words: &str| {
        let refused = support::emit(docs).expect_err(words);
        assert!(refused.refusals.iter().any(|d| d.code == "R_HELD_SHAPE" && d.message.contains(words)), "{words}: {:?}", refused.refusals);
    };
    // Not behind: the document holds the component's revision now.
    let mut docs = raised_world(true);
    let i = held(&mut docs);
    docs[i].1["revision"] = json!(2);
    docs[i].1["capsules"][0]["revision"] = json!(2);
    refused_with(&docs, "isn't behind the component's revision 2");
    // A component the world doesn't have.
    let mut docs = raised_world(true);
    let i = held(&mut docs);
    docs[i].1["component"] = json!("lib.gone");
    docs[i].1["capsules"][0]["id"] = json!("lib.gone");
    refused_with(&docs, "a component this world doesn't have");
    // A capsule outside the component.
    let mut docs = raised_world(true);
    let i = held(&mut docs);
    docs[i].1["capsules"][1]["home"]["capsule"] = json!("lib.check");
    refused_with(&docs, "which isn't homed under lib.min_level");
}

#[test]
fn only_the_compiler_names_a_held_copy() {
    let refused = |edit: &dyn Fn(&mut Vec<(String, Value)>), path: &str| {
        let mut docs = raised_world(true);
        edit(&mut docs);
        let refused = support::emit(&docs).expect_err(path);
        assert!(refused.refusals.iter().any(|d| d.code == "R_HELD_REFERENCE" && d.path.ends_with(path)), "{path}: {:?}", refused.refusals);
    };
    // Today's capsule homed under the held root would join the held revision.
    refused(&|docs| capsule_mut(docs, "lib.min_level.cmp")["home"]["capsule"] = json!("lib.min_level@lib.min_level@1"), "home.capsule");
    // Today's component wired to a held copy.
    refused(&|docs| capsule_mut(docs, "lib.min_level")["wires"][1]["from"]["capsule"] = json!("lib.min_level.floor@lib.min_level@1"), "wires[1].from.capsule");
    // A use naming a held root for a revision other than the one it holds.
    refused(&|docs| {
        let op = &mut capsule_mut(docs, "lib.check.minlevel")["logic"]["op"];
        op["component"] = json!("lib.min_level@lib.min_level@1");
        op["revision"] = json!(2);
    }, "logic.op.component");
}

#[test]
fn a_behind_use_needs_its_revision_held_and_a_held_revision_needs_a_pin() {
    let refused = support::emit(&raised_world(false)).expect_err("nothing holds revision 1");
    assert!(refused.refusals.iter().any(|d| d.code == "R_COMPONENT_UNHELD" && d.capsule == "lib.check.minlevel" && d.path.ends_with("logic.op.revision")),
        "{:?}", refused.refusals);
    let mut docs = raised_world(true);
    capsule_mut(&mut docs, "lib.check.minlevel")["logic"]["op"]["revision"] = json!(2);
    let refused = support::emit(&docs).expect_err("revision 1 is held with no use pinning it");
    assert!(refused.refusals.iter().any(|d| d.code == "R_HELD_UNPINNED" && d.path == "held/lib.min_level@1.json.capsules[0]"),
        "{:?}", refused.refusals);
}

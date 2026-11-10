// trace: REQ-0007 REQ-0010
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
    let layers = |docs: &[(String, Value)]| image(docs)["capsules"]["bar.left"]["settings"]["layout.resizable"]["layers"].clone();
    assert_eq!(layers(&docs)["type_default"]["value"], true);
    // A changed type default, with no capsule edited, reaches the bar at the next compile.
    let core = docs.iter_mut().find(|(p, _)| p == "catalogue/core.json").map(|(_, d)| d).expect("core catalogue");
    let bar = core["types"].as_array_mut().unwrap().iter_mut().find(|t| t["id"] == "bar").expect("bar type");
    bar["defaults"]["layout.resizable"] = json!(false);
    let changed = layers(&docs);
    assert_eq!(changed["type_default"]["value"], false);
    assert_eq!(changed["own"], json!({"empty": true}), "the bar has no value of its own, so the type default is what it takes");
    // A bar with its own value keeps it over the changed default.
    capsule_mut(&mut docs, "bar.left")["values"]["layout.resizable"] = json!(true);
    let own = layers(&docs);
    assert_eq!((own["own"]["value"].clone(), own["type_default"]["value"].clone()), (json!(true), json!(false)));
}

#[test]
fn a_word_other_than_latest_is_no_revision() {
    let mut docs = support::world(&["logic-use-latest", "text.en-GB"]);
    capsule_mut(&mut docs, "follow.check.minlevel")["logic"]["op"]["revision"] = json!("newest");
    let refused = support::emit(&docs).expect_err("newest is neither an exact revision nor latest");
    assert!(refused.refusals.iter().any(|d| d.code == "S_ALTERNATIVE" && d.path.ends_with("logic.op.revision")), "{:?}", refused.refusals);
}

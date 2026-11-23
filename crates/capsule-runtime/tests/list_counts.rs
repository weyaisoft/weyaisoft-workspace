// trace: REQ-0010 ARC-0007 BRN-0161
//! Issue 985 (REQ-0010 point 5c): a list may be declared with up to data.list_items items, and the count of one follows
//! that limit. Core 36's list length and count outputs name data.list_items, so a list past 1,024 items is counted in
//! full, run from examples/valid/compute-ops.json with its lists declared at the limit. Before, the outputs stopped at
//! 1,024 and a longer list's count was refused.
use capsule_runtime::{Image, Inputs, Session};
use serde_json::{json, Value as Json};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

/// compute-ops with its length and count rules' lists declared at data.list_items, in a world whose platform.settings
/// holds `list_items` as that limit's value when given.
fn image(list_items: Option<u64>) -> Image {
    let mut docs = compiler_support::world(&["compute-ops"]);
    for id in ["computeops.p.length", "computeops.p.count"] {
        compiler_support::capsule_mut(&mut docs, id)["logic"]["op"]["value_type"]["max_items"] = json!({"limit": "data.list_items"});
    }
    if let Some(n) = list_items {
        let platform = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/platform");
        for name in ["platform.settings.json", "text.en-GB.json"] {
            let mut doc: Json = serde_json::from_str(&std::fs::read_to_string(platform.join(name)).unwrap()).unwrap();
            if name == "platform.settings.json" {
                doc["values"]["data.list_items"] = json!(n);
            }
            docs.push((format!("packages/platform/{name}"), doc));
        }
    }
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("compute-ops at data.list_items: {:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}
/// The length and the count of positive items of a list of `n` items, each 1.
fn counted(image: &Image, n: usize) -> [Json; 2] {
    let items = json!(vec!["1"; n]);
    let inputs = Inputs::new().json("computeops.p.length", "items", items.clone()).json("computeops.p.count", "items", items);
    let e = Session::new(image, "en-GB").evaluate("computeops.p", &inputs).unwrap();
    ["computeops.p.length", "computeops.p.count"].map(|id| e.value(id, "out").unwrap().to_json())
}
fn known(n: usize) -> Json {
    json!({"state": "known", "value": n})
}

#[test]
fn a_list_past_1024_items_is_counted_in_full() {
    let image = image(None);
    for n in [1024, 1025, 2000, 2499] {
        assert_eq!(counted(&image, n), [known(n), known(n)], "{n} items, data.list_items at its default 2,499");
    }
}

#[test]
fn the_count_follows_the_worlds_data_list_items() {
    // A world that raises data.list_items to 3,000 declares and counts a list of 3,000.
    let image = image(Some(3000));
    assert_eq!(counted(&image, 3000), [known(3000), known(3000)]);
}

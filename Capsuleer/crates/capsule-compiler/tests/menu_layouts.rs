// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 TST-0013
//! Goal 2 (TST-0013): the Layouts entry comes from a menu item of kind layouts, not from the menu's id. capc checks a
//! menu value against menu.schema.json's items, so the kind is accepted written as a separator is (its kind alone) and
//! refused with anything else beside it; the shipped default menu lists it straight after Move.
//! Expected red on the base commit: the menu schema has no layouts kind, and the default menu doesn't list it.
mod support;
use serde_json::json;

fn menu_errors(items: serde_json::Value) -> Vec<String> {
    support::value_errors(&json!({"kind": "menu"}), &json!({"items": items}), "menu")
}

#[test]
fn a_layouts_item_is_accepted_on_any_menu_alone_or_in_a_submenu() {
    assert_eq!(menu_errors(json!([{"kind": "layouts"}])), Vec::<String>::new());
    assert_eq!(menu_errors(json!([{"kind": "action", "action": "help"},
        {"kind": "submenu", "label_key": "menu.size", "items": [{"kind": "layouts"}]}])), Vec::<String>::new());
}

#[test]
fn a_layouts_item_with_anything_beside_its_kind_is_refused() {
    for extra in [json!({"kind": "layouts", "action": "move"}), json!({"kind": "layouts", "label_key": "menu.size"})] {
        assert_ne!(menu_errors(json!([extra.clone()])), Vec::<String>::new(), "{extra} is refused");
    }
}

#[test]
fn the_shipped_default_menu_lists_layouts_straight_after_move() {
    let definition = support::read("catalogue/settings.json")["settings"].as_array().unwrap().iter()
        .find(|s| s["id"] == "content.menu.items").cloned().expect("content.menu.items is catalogued");
    let items = definition["default"]["items"].as_array().unwrap();
    let move_at = items.iter().position(|i| i == &json!({"kind": "action", "action": "move"})).expect("the default menu has Move");
    assert_eq!(items[move_at + 1], json!({"kind": "layouts"}));
    assert_eq!(items.iter().filter(|i| i["kind"] == "layouts").count(), 1);
    assert_eq!(menu_errors(definition["default"]["items"].clone()), Vec::<String>::new());
}

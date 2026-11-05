// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 TST-0017
//! Ticket 2679: the image carries every shipped theme for appearance.theme to pick from, with its default as `theme`,
//! and emit refuses a theme list a person couldn't switch through.
mod support;
use serde_json::{json, Value};
use support::*;

fn themes_world() -> Vec<(String, Value)> {
    world(&["contrast-edges", "text.en-GB"])
}
fn doc<'a>(docs: &'a mut [(String, Value)], path: &str) -> &'a mut Value {
    &mut docs.iter_mut().find(|(p, _)| p == path).unwrap().1
}
fn refused(docs: &[(String, Value)]) -> Vec<String> {
    reasons(&emit(docs).expect_err("emit refuses the world"))
}

#[test]
fn the_image_carries_every_shipped_theme_and_its_default_as_theme() {
    let image: Value = serde_json::from_slice(&emit(&themes_world()).unwrap_or_else(|r| panic!("{:?}", reasons(&r)))).unwrap();
    let ids: Vec<_> = image["themes"].as_object().unwrap().keys().cloned().collect();
    assert_eq!(ids, ["dark", "light"]);
    assert_eq!(image["themes"]["dark"], read("themes/dark.json"));
    assert_eq!(image["themes"]["light"], read("themes/light.json"));
    assert_eq!(image["theme"], image["themes"]["dark"], "theme stays appearance.theme's default");
    assert_eq!(image_errors(&schema_set(), &image), Vec::<String>::new());
    let mut invalid = image.clone();
    invalid["themes"]["light"]["tokens"]["surface"]["kind"] = json!("unknown");
    let errors = image_errors(&schema_set(), &invalid);
    assert!(errors.iter().any(|e| e.contains("themes.light.tokens.surface")), "{errors:?}");
    let mut empty = image.clone();
    empty["themes"] = json!({});
    assert!(!image_errors(&schema_set(), &empty).is_empty(), "a theme list has at least one theme");
    let mut older = image;
    older.as_object_mut().unwrap().remove("themes");
    assert_eq!(image_errors(&schema_set(), &older), Vec::<String>::new(), "an image with only theme still reads");
}

#[test]
fn the_light_theme_has_the_dark_themes_tokens_and_the_light_colour_scheme() {
    let (dark, light) = (read("themes/dark.json"), read("themes/light.json"));
    assert_eq!(light["colour_scheme"], "light");
    let kinds = |t: &Value| t["tokens"].as_object().unwrap().iter().map(|(n, v)| (n.clone(), v["kind"].clone())).collect::<Vec<_>>();
    assert_eq!(kinds(&light), kinds(&dark));
    let choice = read("catalogue/settings.json")["settings"].as_array().unwrap().iter()
        .find(|s| s["id"] == "appearance.theme").cloned().unwrap();
    assert_eq!(choice["value_type"], json!({"kind": "choice", "values": ["dark", "light"]}));
    assert_eq!(choice["default"], "dark");
    assert_eq!(choice["scopes"], json!(["shared", "personal"]));
}

#[test]
fn emit_refuses_a_theme_whose_tokens_differ_from_the_default_themes() {
    let mut docs = themes_world();
    doc(&mut docs, "themes/light.json")["tokens"].as_object_mut().unwrap().remove("attention");
    let reasons = refused(&docs);
    assert!(reasons.iter().any(|r| r.contains("E_EMIT_THEME")
        && r.contains("the theme light must declare the same tokens, of the same kinds, as the default theme dark")), "{reasons:?}");
    let mut docs = themes_world();
    doc(&mut docs, "themes/light.json")["tokens"]["sparkle"] = json!({"kind": "colour", "value": "#000000"});
    assert!(refused(&docs).iter().any(|r| r.contains("E_EMIT_THEME") && r.contains("the theme light")));
    let mut docs = themes_world();
    doc(&mut docs, "themes/light.json")["tokens"]["attention"] = json!({"kind": "shadow", "value": "none"});
    let reasons = refused(&docs);
    assert!(reasons.iter().any(|r| r.contains("the theme light must declare the same tokens, of the same kinds")), "{reasons:?}");
}

#[test]
fn emit_refuses_a_theme_choice_that_isnt_shipped() {
    let mut docs = themes_world();
    let settings = doc(&mut docs, "catalogue/settings.json");
    let choice = settings["settings"].as_array_mut().unwrap().iter_mut().find(|s| s["id"] == "appearance.theme").unwrap();
    choice["value_type"]["values"].as_array_mut().unwrap().push(json!("sepia"));
    // A test-only catalogue is no shipped version, so the ledger records no hash for it (ticket 2697).
    doc(&mut docs, "catalogue/setting-ledger.json").as_object_mut().unwrap().remove("versions");
    let reasons = refused(&docs);
    assert!(reasons.iter().any(|r| r.contains("E_EMIT_THEME") && r.contains("appearance.theme offers the theme sepia, which isn't shipped")),
        "{reasons:?}");
}

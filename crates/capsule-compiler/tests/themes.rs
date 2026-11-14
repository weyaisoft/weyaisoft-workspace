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
    // Goal 28f ships Market and Steeped, the Shopping and Tea apps' looks, and issue #659 Ledger, Expenses', beside dark and light.
    assert_eq!(ids, ["dark", "ledger", "light", "market", "steeped"]);
    for id in &ids { assert_eq!(image["themes"][id], read(&format!("themes/{id}.json"))); }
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
    assert_eq!(choice["value_type"], json!({"kind": "ref", "to": "theme"}), "a theme the world holds, not a fixed list");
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
fn a_default_theme_the_world_doesnt_hold_is_refused() {
    let mut docs = themes_world();
    let settings = doc(&mut docs, "catalogue/settings.json");
    let choice = settings["settings"].as_array_mut().unwrap().iter_mut().find(|s| s["id"] == "appearance.theme").unwrap();
    choice["default"] = json!("sepia");
    // A test-only catalogue is no shipped version, so the ledger records no hash for it (ticket 2697).
    doc(&mut docs, "catalogue/setting-ledger.json").as_object_mut().unwrap().remove("versions");
    // Goal 1: appearance.theme refers to a held theme, so its default is checked as a value is, naming the theme.
    let reasons = reasons(&check(&docs, &[]));
    assert!(reasons.iter().any(|r| r.starts_with("T_VALUE  catalogue/settings.json.settings[") && r.contains("default: the world holds no theme sepia")),
        "{reasons:?}");
}

/// Ticket 2697: the theme world without the light theme, as a store built before ticket 2679 holds it, checked. It holds
/// only dark, so it has none of the themes shipped since (goal 28f's Market and Steeped).
fn without_light() -> capsule_compiler::Session {
    let docs: Vec<_> = themes_world().into_iter().filter(|(p, _)| !p.starts_with("themes/") || p == "themes/dark.json").collect();
    let mut session = session(&docs);
    let baseline = session.check_documents(&[], 0);
    assert!(baseline.accepted(), "{:?}", reasons(&baseline));
    session
}
fn themes_change(base: u64, themes: Value) -> String {
    json!({"schema":"capsuleer/change-set@1","id":"spec.themes","made_by":{"kind":"system","id":"release"},
        "intent":"Bring in the shipped themes.","base_world_revision":base,"check_only":false,"put":[],"delete":[],"text":{},"themes":themes}).to_string()
}
fn theme_refusals(session: &mut capsule_compiler::Session, themes: Value) -> Vec<String> {
    let (report, token) = session.check_change_set("spec", &themes_change(0, themes), 0);
    assert!(token.is_none() && !report.accepted(), "the themes are refused");
    reasons(&report)
}

/// Ticket 2697: a change set's themes add a theme the world lacks; saving it gives the world both themes, so the image
/// that carried only dark now carries light too, and a newer version of a held theme replaces it in place.
#[test]
fn a_change_sets_theme_is_accepted_saved_and_emitted() {
    let mut session = without_light();
    let image: Value = serde_json::from_slice(&session.emit_documents(&[], 0).unwrap_or_else(|r| panic!("{:?}", reasons(&r)))).unwrap();
    assert_eq!(image["themes"].as_object().unwrap().keys().collect::<Vec<_>>(), ["dark"], "the image carries the themes the world holds");
    let (report, token) = session.check_change_set("spec", &themes_change(0, json!([read("themes/light.json")])), 0);
    assert!(report.accepted(), "{:?}", reasons(&report));
    let revision = session.advance(token.unwrap()).unwrap();
    assert_eq!(revision, 1);
    assert!(session.world_documents().iter().any(|(name, _)| name == "spec@1.themes[0].theme"), "a new theme is a document of its own");
    let image: Value = serde_json::from_slice(&session.emit_documents(&[], revision).unwrap_or_else(|r| panic!("{:?}", reasons(&r)))).unwrap();
    assert_eq!(image["themes"]["light"], read("themes/light.json"));
    assert_eq!(image["themes"]["dark"], read("themes/dark.json"));
    let mut dark = read("themes/dark.json");
    dark["version"] = json!(dark["version"].as_u64().unwrap() + 1);
    dark["tokens"]["accent"]["value"] = json!("#5b9bff");
    let (report, token) = session.check_change_set("next", &themes_change(revision, json!([dark])), revision);
    assert!(report.accepted(), "{:?}", reasons(&report));
    let revision = session.advance(token.unwrap()).unwrap();
    let held: Vec<_> = session.world_documents().into_iter()
        .filter(|(_, text)| serde_json::from_str::<Value>(text).is_ok_and(|d| d["schema"] == "capsuleer/theme@1" && d["id"] == "dark")).collect();
    assert_eq!(held.iter().map(|(name, _)| name.as_str()).collect::<Vec<_>>(), ["themes/dark.json"], "the held document is replaced in place");
    let image: Value = serde_json::from_slice(&session.emit_documents(&[], revision).unwrap()).unwrap();
    assert_eq!(image["themes"]["dark"], dark);
}

/// Ticket 2697: a theme that fails contrast is refused naming its pair, as a shipped one is, and nothing is saved.
#[test]
fn a_change_sets_theme_that_fails_contrast_is_refused_naming_its_pair() {
    let mut session = without_light();
    let held = session.save_state(0).unwrap();
    let mut light = read("themes/light.json");
    light["tokens"]["text"]["value"] = light["tokens"]["surface"]["value"].clone();
    let refused = theme_refusals(&mut session, json!([light]));
    assert!(refused.iter().any(|r| r.starts_with("T_CONTRAST contrast.edges")
        && r.contains("theme light capsule contrast.edges part cell state base: text_colour token(text) against background token(surface)")), "{refused:?}");
    assert!(session.save_state(0).unwrap() == held, "a refused theme changes nothing");
}

/// Ticket 2697: a theme is checked as a shipped theme is: the theme schema, and the default theme's token names and
/// kinds; a held theme is replaced only at a newer version, and each theme occurs once.
#[test]
fn a_change_sets_theme_is_refused_as_a_shipped_theme_is() {
    let mut session = without_light();
    let light = read("themes/light.json");
    let mut missing = light.clone();
    missing["tokens"].as_object_mut().unwrap().remove("attention");
    let refused = theme_refusals(&mut session, json!([missing]));
    assert!(refused.iter().any(|r| r.starts_with("T_TOKEN  spec.themes[0].tokens")
        && r.contains("theme light must declare the same tokens, of the same kinds, as the theme dark; token attention differs")), "{refused:?}");
    let mut kind = light.clone();
    kind["tokens"]["attention"] = json!({"kind": "shadow", "value": "none"});
    assert!(theme_refusals(&mut session, json!([kind])).iter().any(|r| r.contains("token attention differs")));
    let mut invalid = light.clone();
    invalid["tokens"]["surface"]["value"] = json!("blue");
    let refused = theme_refusals(&mut session, json!([invalid]));
    assert!(refused.iter().any(|r| r.contains("themes[0]") && r.contains("surface")), "{refused:?}");
    let refused = theme_refusals(&mut session, json!([read("themes/dark.json")]));
    assert!(refused.iter().any(|r| r.starts_with("R_THEME_VERSION  spec.themes[0].version")
        && r.contains("theme dark has version 2, but the world holds version 2")), "{refused:?}");
    let refused = theme_refusals(&mut session, json!([light.clone(), light]));
    assert!(refused.iter().any(|r| r.starts_with("R_THEME_TWICE  spec.themes[1]")), "{refused:?}");
}

/// Goal 1: a theme is checked against every colour pair the CAS frame draws (core's frame_pairs), not only the pairs
/// some capsule's design.parts names. Secondary text the same colour as the surface is refused at compile, naming the
/// theme and the pair.
#[test]
fn a_theme_failing_a_frame_pair_is_refused_at_compile_naming_the_pair() {
    let pairs = read("catalogue/core.json")["frame_pairs"].clone();
    assert!(pairs.as_array().is_some_and(|p| p.iter().any(|p| p["foreground"] == "text_2" && p["background"] == "surface")),
        "core lists text_2 on surface: {pairs}");
    let mut docs = themes_world();
    let surface = doc(&mut docs, "themes/light.json")["tokens"]["surface"]["value"].clone();
    doc(&mut docs, "themes/light.json")["tokens"]["text_2"]["value"] = surface;
    let report = check(&docs, &[]);
    let refused = reasons(&report);
    assert!(refused.iter().any(|r| r.starts_with("T_CONTRAST")
        && r.contains("theme light frame pair text_2 on surface: token(text_2) against token(surface) is 1.00:1; requires 4.5:1")), "{refused:?}");
    assert!(!refused.iter().any(|r| r.contains("theme dark frame pair")), "only the failing theme is named: {refused:?}");
}

/// FAIL-0001: a theme failing a frame pair is refused at the theme's token, read from a file or from a change set, not
/// at core's frame_pairs row.
#[test]
fn a_frame_pair_refusal_points_at_the_themes_token() {
    let mut docs = themes_world();
    let surface = doc(&mut docs, "themes/light.json")["tokens"]["surface"]["value"].clone();
    doc(&mut docs, "themes/light.json")["tokens"]["text_2"]["value"] = surface;
    let refused = reasons(&check(&docs, &[]));
    let contrast: Vec<_> = refused.iter().filter(|r| r.contains("frame pair text_2 on surface")).collect();
    assert!(!contrast.is_empty() && contrast.iter().all(|r| r.starts_with("T_CONTRAST  themes/light.json.tokens.text_2:")),
        "{refused:?}");
    let mut session = without_light();
    let mut light = read("themes/light.json");
    light["tokens"]["text_2"]["value"] = light["tokens"]["surface"]["value"].clone();
    let refused = theme_refusals(&mut session, json!([light]));
    assert!(refused.iter().any(|r| r.starts_with("T_CONTRAST  spec.themes[0].tokens.text_2:")
        && r.contains("frame pair text_2 on surface")), "{refused:?}");
    assert!(!refused.iter().any(|r| r.contains("core.json")), "{refused:?}");
}

/// Goal 1: a change set's theme failing a frame pair is refused naming it, and nothing is saved.
#[test]
fn a_change_sets_theme_failing_a_frame_pair_is_refused_naming_the_pair() {
    let mut session = without_light();
    let held = session.save_state(0).unwrap();
    let mut light = read("themes/light.json");
    light["tokens"]["text_2"]["value"] = light["tokens"]["surface"]["value"].clone();
    let refused = theme_refusals(&mut session, json!([light]));
    assert!(refused.iter().any(|r| r.starts_with("T_CONTRAST")
        && r.contains("theme light frame pair text_2 on surface: token(text_2) against token(surface) is 1.00:1; requires 4.5:1")), "{refused:?}");
    assert!(session.save_state(0).unwrap() == held, "a refused theme changes nothing");
}

/// A person's appearance.theme value on contrast.edges, as a stored setting-value document.
fn theme_value(value: &str) -> (String, Value) {
    ("value-theme.json".into(), json!({"schema":"capsuleer/setting-value@1","capsule":"contrast.edges","setting":"appearance.theme",
        "scope":"personal","person":"owner","value":value,"revision":1,"changed_ms":1793010000000u64,"changed_by":"owner"}))
}

/// Goal 1: appearance.theme refers to a theme the world holds. A held theme is a fitting value, one the world doesn't hold
/// is refused naming it, and a theme a change set brings can be picked in the same set.
#[test]
fn appearance_theme_names_a_theme_the_world_holds() {
    let mut docs = themes_world();
    docs.push(theme_value("light"));
    let report = check(&docs, &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
    let mut docs = themes_world();
    docs.push(theme_value("sepia"));
    let refused = reasons(&check(&docs, &[]));
    assert!(refused.iter().any(|r| r.starts_with("T_VALUE contrast.edges") && r.contains("appearance.theme: the world holds no theme sepia")),
        "{refused:?}");
    let mut session = without_light();
    let set = json!([{"replaces_revision":null,"value":theme_value("light").1}]);
    let mut change: Value = serde_json::from_str(&themes_change(0, json!([]))).unwrap();
    change["set"] = set;
    let (report, _) = session.check_change_set("spec", &change.to_string(), 0);
    assert!(reasons(&report).iter().any(|r| r.contains("the world holds no theme light")), "light isn't held yet: {:?}", reasons(&report));
    change["themes"] = json!([read("themes/light.json")]);
    let (report, token) = session.check_change_set("spec", &change.to_string(), 0);
    assert!(report.accepted() && token.is_some(), "{:?}", reasons(&report));
}

/// FAIL-0015: a tried theme names the default theme as its base, so a release that adds a token to the shipped themes
/// is accepted while the person holds it, and the image fills the new token into it from the base. A tried theme with
/// no base still blocks that release, and a base that isn't a held theme without a base of its own is refused.
#[test]
fn a_based_theme_takes_a_token_a_release_adds_to_its_base() {
    fn tried(base: u64, theme: Value) -> String {
        let label = format!("theme.{}", theme["id"].as_str().unwrap());
        json!({"schema":"capsuleer/change-set@1","id":"themes.tried","made_by":{"kind":"person","id":"owner"},
            "intent":"Try a theme.","base_world_revision":base,"check_only":false,"put":[],"delete":[],
            "text":{"en-GB":{label:"Tried"}},"themes":[theme]}).to_string()
    }
    fn mine(id: &str, based_on: Option<&str>) -> Value {
        let mut theme = read("themes/light.json");
        theme["id"] = json!(id);
        theme["label_key"] = json!(format!("theme.{id}"));
        theme["version"] = json!(1);
        if let Some(base) = based_on { theme["based_on"] = json!(base); }
        theme
    }
    let mut dark = read("themes/dark.json");
    dark["version"] = json!(dark["version"].as_u64().unwrap() + 1);
    dark["tokens"]["glint"] = json!({"kind": "colour", "value": "#5b9bff"});

    let mut session = without_light();
    let (report, token) = session.check_change_set("tried", &tried(0, mine("mine", Some("dark"))), 0);
    assert!(report.accepted(), "{:?}", reasons(&report));
    let revision = session.advance(token.unwrap()).unwrap();
    let (report, token) = session.check_change_set("release", &themes_change(revision, json!([dark.clone()])), revision);
    assert!(report.accepted(), "a release adds a token while a based theme is held: {:?}", reasons(&report));
    let revision = session.advance(token.unwrap()).unwrap();
    let image: Value = serde_json::from_slice(&session.emit_documents(&[], revision).unwrap_or_else(|r| panic!("{:?}", reasons(&r)))).unwrap();
    assert_eq!(image["themes"]["mine"]["tokens"]["glint"], dark["tokens"]["glint"], "the image fills the token from the base");
    assert_eq!(image["themes"]["mine"]["tokens"]["surface"], read("themes/light.json")["tokens"]["surface"], "the theme's own tokens stay");
    for (based_on, why) in [("nowhere", "isn't held"), ("plain", "itself"), ("mine", "has a base of its own")] {
        let refused = theme_refusals_of(&mut session, &tried(revision, mine("plain", Some(based_on))), revision);
        assert!(refused.iter().any(|r| r.starts_with("R_THEME_BASE  spec.themes[0].based_on")
            && r.contains(&format!("theme plain is based on {based_on}"))), "a base that {why} is refused: {refused:?}");
    }

    let mut session = without_light();
    let (report, token) = session.check_change_set("tried", &tried(0, mine("plain", None)), 0);
    assert!(report.accepted(), "{:?}", reasons(&report));
    let revision = session.advance(token.unwrap()).unwrap();
    let refused = theme_refusals_of(&mut session, &themes_change(revision, json!([dark])), revision);
    assert!(refused.iter().any(|r| r.contains("theme dark must declare the same tokens, of the same kinds, as the theme plain; token glint differs")),
        "a tried theme with no base still blocks the release: {refused:?}");
}
fn theme_refusals_of(session: &mut capsule_compiler::Session, change: &str, revision: u64) -> Vec<String> {
    let (report, token) = session.check_change_set("spec", change, revision);
    assert!(token.is_none() && !report.accepted(), "the change set is refused");
    reasons(&report)
}

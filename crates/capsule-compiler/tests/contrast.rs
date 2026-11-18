// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 ARC-0015 IMP-0019 TST-0017
mod support;
use serde_json::{json, Value};
use support::*;

fn capsule(style: Value) -> Value {
    let mut c = read("examples/valid/contrast-edges.json");
    c["id"] = json!("contrast.probe");
    c["values"]["design.parts"] = style;
    c
}

const THEMES: [&str; 6] = ["blueprint", "dark", "light", "lined", "market", "steeped"];

#[test]
fn contrast_fixtures_refuse_exact_pairs_and_unrounded_edges() {
    let docs = corpus();
    assert!(check(&docs, &[]).accepted());
    for (name, count, ratio, minimum) in [
        ("normal", 4, "4.48", "4.5"),
        ("large", 4, "3.00", "3"),
        ("border", 4, "2.32", "3"),
        ("hover", 1, "4.48", "4.5"),
        ("alpha", 4, "1.00", "4.5"),
    ] {
        let path = format!("examples/invalid/contrast-{name}.json");
        let report = check(&docs, &[(path.clone(), read(&path))]);
        // A literal pair fails in every theme the world holds alike, so each is refused once per theme (ticket 2679): the
        // shipped dark, light, Market and Steeped (goal 28f) and Ledger (lined, issue #659), and goal 22's example Blueprint, in id order.
        assert_eq!(
            report.refusals.len(),
            count * THEMES.len(),
            "{name}: {:?}",
            reasons(&report)
        );
        for (i, error) in report.refusals.iter().enumerate() {
            let state = if name == "hover" {
                "hover"
            } else {
                ["base", "hover", "focus", "selected"][i % count]
            };
            let theme = THEMES[i / count];
            assert_eq!(error.code, "T_CONTRAST");
            assert!(error.message.contains(&format!(
                "theme {theme} capsule contrast.{name} part title state {state}"
            )));
            assert!(error
                .message
                .contains(&format!("is {ratio}:1; requires {minimum}:1")));
            assert!(error.path.contains(state));
            assert_eq!(error.capsule, format!("contrast.{name}"));
        }
    }
}

#[test]
fn contrast_merges_type_and_capsule_properties_before_each_state() {
    let mut docs = world(&["contrast-edges", "text.en-GB"]);
    let core = &mut docs
        .iter_mut()
        .find(|(path, _)| path == "catalogue/core.json")
        .unwrap()
        .1;
    let table = core["types"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|t| t["id"] == "table")
        .unwrap();
    table["defaults"]["design.parts"] = json!({"title": {
        "base": {"background":"#ffffff","text_colour":"#000000"},
        "hover": {"background":"#000000","text_colour":"#ffffff"},
        "active": {"background":"#ffffff","text_colour":"#ffffff"},
        "disabled": {"background":"#ffffff","text_colour":"#ffffff"}
    }});
    let bad = capsule(json!({"title":{"hover":{"background":"#ffffff"}}}));
    let report = check(&docs, &[("layered".into(), bad.clone())]);
    let pairs: Vec<_> = report
        .refusals
        .iter()
        .filter(|d| d.code == "T_CONTRAST")
        .collect();
    // One pair, refused in each shipped theme (ticket 2679).
    assert_eq!(pairs.len(), 5, "{:?}", reasons(&report));
    for (pair, theme) in pairs.iter().zip(["dark", "light", "lined", "market", "steeped"]) {
        assert!(pair
            .message
            .contains(&format!("theme {theme} capsule contrast.probe part title state hover")));
    }
    let mut good = bad;
    good["values"]["design.parts"]["title"]["hover"]["text_colour"] = json!("#000000");
    let report = check(&docs, &[("layered".into(), good)]);
    assert!(report.accepted(), "{:?}", reasons(&report));
    let core = &mut docs
        .iter_mut()
        .find(|(path, _)| path == "catalogue/core.json")
        .unwrap()
        .1;
    let table = core["types"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|t| t["id"] == "table")
        .unwrap();
    table["defaults"]["design.parts"]["title"]["base"]["text_colour"] = json!("#777777");
    assert!(check(&docs, &[])
        .refusals
        .iter()
        .any(|d| d.code == "T_CONTRAST" && d.message.contains("type table part title state base")));
}

#[test]
fn contrast_respects_font_border_alpha_and_missing_background_boundaries() {
    let docs = corpus();
    for (size, weight, passes) in [
        (24, 400, true),
        (23, 400, false),
        (19, 700, true),
        (19, 600, false),
        (18, 700, false),
    ] {
        let c = capsule(
            json!({"title":{"base":{"background":"#ffffff","text_colour":"#949494","font_size":size,"font_weight":weight}}}),
        );
        assert_eq!(
            check(&docs, &[("font".into(), c)]).accepted(),
            passes,
            "{size}px/{weight}"
        );
    }
    for (style, width, passes) in [("none", 1, true), ("solid", 0, true), ("solid", 1, false)] {
        let c = capsule(
            json!({"title":{"base":{"background":"#ffffff","border_colour":"#aaaaaa","border_style":style,"border_width":width}}}),
        );
        assert_eq!(check(&docs, &[("border".into(), c)]).accepted(), passes);
    }
    for (text, passes) in [("#00000080", false), ("#000000c0", true)] {
        let c = capsule(json!({"title":{"base":{"background":"#ffffff","text_colour":text}}}));
        assert_eq!(check(&docs, &[("alpha".into(), c)]).accepted(), passes);
    }
    let c = capsule(
        json!({"title":{"base":{"text_colour":"#777777"},"disabled":{"background":"#ffffff"},"active":{"background":"#ffffff"}}}),
    );
    assert!(check(&docs, &[("no-background".into(), c)]).accepted());
}

#[test]
fn contrast_resolves_each_theme_independently() {
    let mut docs = corpus();
    let mut theme = read("themes/dark.json");
    theme["id"] = json!("other");
    theme["tokens"]["text"]["value"] = json!("#14171c");
    docs.push(("other-theme".into(), theme));
    let report = check(&docs, &[]);
    assert!(report.refusals.iter().any(|d| d.code == "T_CONTRAST"
        && d.message
            .contains("theme other capsule contrast.edges part cell state base")
        && d.message
            .contains("token(text) against background token(surface)")));
    assert!(report
        .refusals
        .iter()
        .all(|d| !d.message.contains("theme dark")));
}

// Ticket 2679: the shipped light theme is checked with every other theme, and a light theme failing contrast is refused,
// by check and by emit, naming its failing pair.
#[test]
fn the_shipped_light_theme_passes_and_a_failing_one_is_refused_with_its_pair() {
    let mut docs = corpus();
    assert!(docs.iter().any(|(path, _)| path == "themes/light.json"));
    let report = check(&docs, &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
    docs.iter_mut().find(|(path, _)| path == "themes/light.json").unwrap().1["tokens"]["text"]["value"] = json!("#f3f5f8");
    let report = check(&docs, &[]);
    let pairs: Vec<_> = report.refusals.iter().filter(|d| d.code == "T_CONTRAST").collect();
    assert!(!pairs.is_empty() && pairs.iter().all(|d| d.message.contains("theme light ")), "{:?}", reasons(&report));
    assert!(pairs.iter().any(|d| d.message.contains("theme light capsule contrast.edges part cell state base")
        && d.message.contains("text_colour token(text) against background token(surface) is 1.00:1; requires 4.5:1")),
        "{:?}", reasons(&report));
    let mut docs = world(&["contrast-edges", "text.en-GB"]);
    docs.iter_mut().find(|(path, _)| path == "themes/light.json").unwrap().1["tokens"]["text"]["value"] = json!("#f3f5f8");
    let refused = reasons(&emit(&docs).unwrap_err());
    assert!(refused.iter().any(|r| r.contains("T_CONTRAST") && r.contains("theme light")
        && r.contains("token(text) against background token(surface)")), "{refused:?}");
}

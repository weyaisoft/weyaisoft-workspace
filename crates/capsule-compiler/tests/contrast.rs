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
        assert_eq!(
            report.refusals.len(),
            count,
            "{name}: {:?}",
            reasons(&report)
        );
        for (i, error) in report.refusals.iter().enumerate() {
            let state = if name == "hover" {
                "hover"
            } else {
                ["base", "hover", "focus", "selected"][i]
            };
            assert_eq!(error.code, "T_CONTRAST");
            assert!(error.message.contains(&format!(
                "theme dark capsule contrast.{name} part title state {state}"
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
    assert_eq!(pairs.len(), 1, "{:?}", reasons(&report));
    assert!(pairs[0]
        .message
        .contains("capsule contrast.probe part title state hover"));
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

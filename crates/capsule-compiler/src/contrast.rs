// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 ARC-0015 IMP-0019 TST-0017
//! WCAG 2.2 contrast for design parts. T_CONTRAST refuses one failing colour pair per
//! theme, subject, part and state. Parts with no effective background are not checked;
//! no renderer background is guessed. Theme tokens supply values, type defaults are
//! overlaid by capsule properties, and each state's properties override base. Every theme is also checked against
//! the colour pairs the CAS frame itself draws (core's frame_pairs): text 4.5:1, non_text 3:1.
// trace: REQ-0024 REQ-0025 ARC-0014 IMP-0010
use super::World;
use crate::{entries, integer, s, Diagnostic, Phase};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::collections::BTreeSet;

#[derive(Clone, Default)]
pub(super) struct Selection {
    capsules: BTreeSet<String>,
    types: BTreeSet<String>,
    themes: BTreeSet<String>,
    all: bool,
}
impl Selection {
    pub(super) fn between(base: &World, trial: &World, touched: &BTreeSet<&str>) -> Self {
        let mut result = Self {
            capsules: touched.iter().map(|id| (*id).to_string()).collect(),
            all: base.get("setting", "design.parts") != trial.get("setting", "design.parts"),
            ..Self::default()
        };
        for (id, entry) in trial.table("type") {
            if base.get("type", id).map(|v| &v["defaults"]["design.parts"])
                != Some(&entry.value["defaults"]["design.parts"]) {
                result.types.insert(id.clone());
            }
        }
        // A type's effective parts are also inherited by its existing instances.
        if !result.types.is_empty() {
            result.capsules.extend(trial.table("capsule").iter()
                .filter(|(_, e)| result.types.contains(s(&e.value["type"]["id"])))
                .map(|(id, _)| id.clone()));
        }
        // FAIL-0015: a based theme changes when its base does, so themes compare as readers see them.
        let held = base.themes_resolved();
        result.themes.extend(trial.themes_resolved().into_iter().filter(|(id, theme)| held.get(id) != Some(theme))
            .map(|(id, _)| id));
        result
    }
}

const STATES: &[&str] = &["base", "hover", "focus", "selected"];

fn styles(layers: &[&Value]) -> BTreeMap<String, BTreeMap<String, Map<String, Value>>> {
    let mut merged = BTreeMap::<String, BTreeMap<String, Map<String, Value>>>::new();
    for layer in layers {
        for (part, style) in entries(layer) {
            for state in STATES {
                if let Some(properties) = style[state].as_object() {
                    merged
                        .entry(part.clone())
                        .or_default()
                        .entry((*state).into())
                        .or_default()
                        .extend(properties.clone());
                }
            }
        }
    }
    merged
}

fn effective(style: &BTreeMap<String, Map<String, Value>>, state: &str) -> Map<String, Value> {
    let mut properties = style.get("base").cloned().unwrap_or_default();
    if state != "base" {
        if let Some(overrides) = style.get(state) {
            properties.extend(overrides.clone());
        }
    }
    properties
}

fn resolved<'a>(theme: &'a Value, value: &'a Value) -> Option<&'a Value> {
    if let Some(token) = value["token"].as_str() {
        theme["tokens"].get(token)?.get("value")
    } else {
        Some(value)
    }
}
fn label(value: &Value) -> String {
    value["token"]
        .as_str()
        .map(|name| format!("token({name})"))
        .unwrap_or_else(|| s(value).into())
}

pub(super) fn check(world: &World, errors: &mut Vec<Diagnostic>) {
    let selection = world.selected.as_ref().and(world.contrast.as_ref());
    let all_subjects = selection.is_none_or(|q| q.all || !q.themes.is_empty());
    let empty = Value::Null;
    let defaults = world
        .get("setting", "design.parts")
        .map(|d| &d["default"])
        .unwrap_or(&empty);
    // Resolve each subject's layers once, not independently for its colour pairs.
    let mut subjects = vec![];
    for (id, entry) in world.table("type") {
        if !all_subjects && !selection.unwrap().types.contains(id) { continue; }
        let parts = styles(&[defaults, &entry.value["defaults"]["design.parts"]]);
        if !parts.is_empty() {
            subjects.push(("type", id, &entry.path, parts));
        }
    }
    let capsules: Box<dyn Iterator<Item = (&String, &super::Entry)>> = if all_subjects {
        Box::new(world.table("capsule").iter())
    } else {
        Box::new(selection.unwrap().capsules.iter().filter_map(|id| world.table("capsule").get(id).map(|e| (id, e))))
    };
    for (id, entry) in capsules {
        let ty = world
            .get("type", s(&entry.value["type"]["id"]))
            .unwrap_or(&empty);
        let parts = styles(&[
            defaults,
            &ty["defaults"]["design.parts"],
            &entry.value["values"]["design.parts"],
        ]);
        if !parts.is_empty() {
            subjects.push(("capsule", id, &entry.path, parts));
        }
    }
    let themes = world.themes_resolved();
    for (theme_id, theme) in &themes {
        // A trial that changes no theme leaves the frame pairs as the held world checked them.
        if selection.is_none_or(|q| q.all || q.themes.contains(theme_id)) {
            frame_pairs(world, theme_id, theme, errors);
        }
        for (kind, id, path, parts) in &subjects {
            if let Some(q) = selection {
                if !q.all && !q.themes.contains(theme_id)
                    && !(if *kind == "type" { &q.types } else { &q.capsules }).contains(*id) { continue; }
            }
            for (part, style) in parts {
                for state in STATES {
                    let props = effective(style, state);
                    let Some(background_value) = props.get("background") else {
                        continue;
                    };
                    let where_ = format!("theme {theme_id} {kind} {id} part {part} state {state}");
                    let at = format!("{path}.design.parts.{part}.{state}");
                    let mut read = |property: &str| -> Option<Value> {
                        let original = props.get(property)?;
                        let values = original
                            .as_array()
                            .map(Vec::as_slice)
                            .unwrap_or(std::slice::from_ref(original));
                        let mut resolved_values = vec![];
                        for value in values {
                            if let Some(value) = resolved(theme, value) {
                                resolved_values.push(value.clone());
                            } else {
                                let mut error = Diagnostic::new(Phase::Types, "T_TOKEN", if *kind == "capsule" { id } else { "" },
                                    &format!("{at}.{property}"), format!("T_TOKEN: {where_}: {property} {} is absent from this theme", label(value)));
                                error.fix = "Declare the token in every applicable theme.".into();
                                errors.push(error);
                                return None;
                            }
                        }
                        if original.is_array() {
                            Some(Value::Array(resolved_values))
                        } else {
                            resolved_values.pop()
                        }
                    };
                    let Some(background) = read("background").and_then(|v| colour(s(&v))) else {
                        continue;
                    };
                    let size = read("font_size").and_then(|v| integer(&v)).unwrap_or(0.0);
                    let weight = props.get("font_weight").and_then(integer).unwrap_or(400.0);
                    let text_threshold = if size >= 24.0 || size >= 19.0 && weight >= 700.0 {
                        3.0
                    } else {
                        4.5
                    };
                    let width = read("border_width").is_some_and(|v| {
                        let positive = |v: &Value| integer(v).is_some_and(|n| n > 0.0);
                        v.as_array()
                            .map(|sides| sides.iter().any(positive))
                            .unwrap_or_else(|| positive(&v))
                    });
                    let border = props
                        .get("border_style")
                        .and_then(Value::as_str)
                        .is_some_and(|v| v != "none")
                        && width;
                    let foregrounds = [
                        ("text_colour", read("text_colour")),
                        (
                            "border_colour",
                            if border { read("border_colour") } else { None },
                        ),
                    ];
                    for ((property, foreground), threshold) in
                        foregrounds.into_iter().zip([text_threshold, 3.0])
                    {
                        let Some(foreground) = foreground.and_then(|v| colour(s(&v))) else {
                            continue;
                        };
                        let actual = ratio(foreground, background);
                        if actual >= threshold {
                            continue;
                        }
                        let message = format!("T_CONTRAST: {where_}: {property} {} against background {} is {actual:.2}:1; requires {threshold}:1",
                            label(&props[property]), label(background_value));
                        let mut error = Diagnostic::new(
                            Phase::Types,
                            "T_CONTRAST",
                            if *kind == "capsule" { id } else { "" },
                            &format!("{at}.{property}"),
                            message,
                        );
                        error.fix = "Choose colours meeting the WCAG contrast threshold in this theme and state.".into();
                        errors.push(error);
                    }
                }
            }
        }
    }
}

/// The theme against each colour pair the frame draws. A pair naming a token the theme lacks, or one that isn't a
/// colour, is refused: the frame can't be drawn from it, and no colour is guessed.
fn frame_pairs(world: &World, theme_id: &str, theme: &Value, errors: &mut Vec<Diagnostic>) {
    for pair in &world.frame_pairs {
        let (foreground, background) = (s(&pair.value["foreground"]), s(&pair.value["background"]));
        let where_ = format!("theme {theme_id} frame pair {foreground} on {background}");
        // The refusal points at the theme's token, not at core's frame_pairs row (FAIL-0001).
        let at = |name: &str| {
            let theme = world.theme_paths.get(theme_id).cloned().unwrap_or_else(|| format!("theme {theme_id}"));
            format!("{theme}.tokens.{name}")
        };
        let token = |name: &str| {
            let token = &theme["tokens"][name];
            (token["kind"] == "colour").then(|| colour(s(&token["value"]))).flatten()
        };
        let (Some(front), Some(back)) = (token(foreground), token(background)) else {
            let missing = if token(foreground).is_none() { foreground } else { background };
            let mut error = Diagnostic::new(Phase::Types, "T_TOKEN", "", &at(missing),
                format!("T_TOKEN: {where_}: token {missing} is not a colour in this theme"));
            error.fix = "Declare every token the frame draws as a colour in every theme.".into();
            errors.push(error);
            continue;
        };
        let threshold = if pair.value["use"] == "text" { 4.5 } else { 3.0 };
        let actual = ratio(front, back);
        if actual >= threshold {
            continue;
        }
        let mut error = Diagnostic::new(Phase::Types, "T_CONTRAST", "", &at(foreground),
            format!("T_CONTRAST: {where_}: token({foreground}) against token({background}) is {actual:.2}:1; requires {threshold}:1"));
        error.fix = "Choose theme colours meeting the WCAG contrast threshold for every pair the frame draws.".into();
        errors.push(error);
    }
}

#[derive(Clone, Copy, Debug)]
struct Colour {
    rgb: [f64; 3],
    alpha: f64,
}

fn colour(hex: &str) -> Option<Colour> {
    let digits = hex.strip_prefix('#')?;
    if ![6, 8].contains(&digits.len()) || !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let channel = |at| {
        u8::from_str_radix(&digits[at..at + 2], 16)
            .ok()
            .map(|n| n as f64 / 255.0)
    };
    Some(Colour {
        rgb: [channel(0)?, channel(2)?, channel(4)?],
        alpha: if digits.len() == 8 { channel(6)? } else { 1.0 },
    })
}

fn linear(channel: f64) -> f64 {
    if channel <= 0.04045 {
        channel / 12.92
    } else {
        ((channel + 0.055) / 1.055).powf(2.4)
    }
}
fn luminance(rgb: [f64; 3]) -> f64 {
    0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2])
}
fn composite(front: Colour, back: [f64; 3]) -> [f64; 3] {
    std::array::from_fn(|i| front.rgb[i] * front.alpha + back[i] * (1.0 - front.alpha))
}
fn ratio(front: Colour, back: Colour) -> f64 {
    [0.0, 1.0]
        .into_iter()
        .map(|underlay| {
            let background = composite(back, [underlay; 3]);
            let a = luminance(composite(front, background));
            let b = luminance(background);
            (a.max(b) + 0.05) / (a.min(b) + 0.05)
        })
        .fold(f64::INFINITY, f64::min)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn trial_checks_only_changed_capsules_types_and_themes() {
        let mut base = World::default();
        for kind in ["capsule", "type", "setting"] { base.tables.insert(kind, super::super::Table::new()); }
        let mut errors = vec![];
        for id in ["a", "b"] {
            base.insert("type", &json!({"id":id,"defaults":{"design.parts":{"body":{"base":{
                "background":"#ffffff","text_colour":"#ffffff"}}}}}), id.into(), &mut errors);
            base.insert("capsule", &json!({"id":id,"type":{"id":id}}), id.into(), &mut errors);
        }
        base.themes.insert("first".into(),json!({"tokens":{}}));
        base.themes.insert("second".into(),json!({"tokens":{}}));
        assert!(errors.is_empty());
        let mut trial = base.clone();
        trial.selected = Some(BTreeSet::from(["a".into()]));
        trial.contrast = Some(Selection::between(&base,&trial,&BTreeSet::from(["a"])));
        check(&trial,&mut errors);
        assert_eq!(errors.len(),8,"one capsule's four states in two themes");
        assert!(errors.iter().all(|e| e.capsule == "a"));
        errors.clear();
        trial.tables.get_mut("type").unwrap().get_mut("a").unwrap().value["defaults"]["design.parts"]["body"]["base"]["text_colour"] = json!("#eeeeee");
        trial.contrast = Some(Selection::between(&base,&trial,&BTreeSet::new()));
        check(&trial,&mut errors);
        assert_eq!(errors.len(),16,"the changed type and its instance in both themes");
        errors.clear();
        let mut trial = base.clone();
        trial.selected = Some(BTreeSet::new());
        trial.themes.get_mut("first").unwrap()["version"] = json!(2);
        trial.contrast = Some(Selection::between(&base,&trial,&BTreeSet::new()));
        check(&trial,&mut errors);
        assert_eq!(errors.len(),16,"all four subjects, only in the changed theme");
        assert!(errors.iter().all(|e| e.message.contains("theme first")));
    }
    #[test]
    fn wcag_luminance_ratios_and_alpha_use_unrounded_values() {
        let white = colour("#ffffff").unwrap();
        let black = colour("#000000").unwrap();
        assert_eq!(luminance(white.rgb), 1.0);
        assert_eq!(luminance(black.rgb), 0.0);
        assert_eq!(ratio(black, white), 21.0);
        assert_eq!(ratio(white, white), 1.0);
        let fail = ratio(colour("#777777").unwrap(), white);
        let pass = ratio(colour("#767676").unwrap(), white);
        assert!((fail - 4.478089453577214).abs() < 1e-12);
        assert!((pass - 4.542224959605253).abs() < 1e-12);
        assert!(fail < 4.5 && pass > 4.5);
        assert_eq!(format!("{fail:.2}"), "4.48");
        assert_eq!(format!("{pass:.2}"), "4.54");
        assert!((linear(0.04045) - 0.0031308049535603713).abs() < 1e-15);
        assert_eq!(ratio(black, colour("#ffffff00").unwrap()), 1.0);
        assert_eq!(ratio(colour("#00000000").unwrap(), white), 1.0);
    }
}

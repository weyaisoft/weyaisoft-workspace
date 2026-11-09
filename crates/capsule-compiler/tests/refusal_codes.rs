// trace: BRN-0007 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038
// trace: REQ-0007 REQ-0009 REQ-0011 REQ-0012 REQ-0014 REQ-0024 TST-0007
//! Goal 19: every refusal code capc can give has a refused example pinned in
//! capsuleer-schemas/examples/expect-capc.json, or a test that names it. A code is a quoted upper-case name whose
//! phase prefix has one to three letters (`"L_FLOW_CYCLE"`, `"TXT_INTENT_TITLE"`) in capc's own source, outside its
//! `#[cfg(test)]` modules; longer prefixes are other names (`"CARGO_PKG_VERSION"`). A pin counts only while its
//! example file is there, so deleting a code's last refused example makes this test name the code.
use std::{collections::BTreeSet, fs, path::Path};

const ROOT: &str = env!("CARGO_MANIFEST_DIR");

fn is_code(word: &str) -> bool {
    let Some((phase, rest)) = word.split_once('_') else { return false };
    (1..=3).contains(&phase.len())
        && phase.chars().all(|c| c.is_ascii_uppercase())
        && !rest.is_empty()
        && !rest.ends_with('_')
        && rest.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

/// Every `"CODE"` in a text, read straight from the quotes around it.
fn codes(text: &str, into: &mut BTreeSet<String>) {
    for (i, word) in text.split('"').enumerate() {
        if i % 2 == 1 && is_code(word) {
            into.insert(word.to_string());
        }
    }
    // A quote inside a char literal or an escape can shift the pairing; read the text both ways so no code is missed.
    for (i, word) in text.split('"').enumerate() {
        if i % 2 == 0 && i > 0 && is_code(word) {
            into.insert(word.to_string());
        }
    }
}

fn rust_files(dir: &Path, out: &mut Vec<String>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            rust_files(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs" || e == "json") {
            out.push(fs::read_to_string(&path).unwrap());
        }
    }
}

/// The codes capc gives, and the codes its tests name.
fn given_and_tested() -> (BTreeSet<String>, BTreeSet<String>) {
    let (mut given, mut tested) = (BTreeSet::new(), BTreeSet::new());
    let mut sources = Vec::new();
    rust_files(&Path::new(ROOT).join("src"), &mut sources);
    for text in sources.iter().filter(|t| !t.trim_start().starts_with(['{', '['])) {
        let (prod, test) = text.split_once("#[cfg(test)]").unwrap_or((text, ""));
        codes(prod, &mut given);
        codes(test, &mut tested);
    }
    let mut tests = Vec::new();
    rust_files(&Path::new(ROOT).join("tests"), &mut tests);
    for text in &tests {
        codes(text, &mut tested);
    }
    (given, tested)
}

/// The codes pinned for refused examples that exist, leaving out the named files.
fn pinned(without: &[&str]) -> BTreeSet<String> {
    let schemas = Path::new(ROOT).join("../../capsuleer-schemas/examples");
    let pins: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(schemas.join("expect-capc.json")).unwrap()).unwrap();
    pins.as_object()
        .unwrap()
        .iter()
        .filter(|(file, _)| !without.contains(&file.as_str()) && schemas.join("invalid").join(file).is_file())
        .map(|(_, pin)| pin["code"].as_str().unwrap().to_string())
        .collect()
}

fn uncovered(without: &[&str]) -> Vec<String> {
    let (given, tested) = given_and_tested();
    let pinned = pinned(without);
    given.into_iter().filter(|code| !pinned.contains(code) && !tested.contains(code)).collect()
}

#[test]
fn every_refusal_code_has_a_pinned_or_tested_refused_example() {
    let missing = uncovered(&[]);
    assert!(missing.is_empty(), "refusal codes with no pinned refused example and no test: {missing:?}");
}

#[test]
fn removing_the_only_example_for_a_code_names_that_code() {
    let (_, tested) = given_and_tested();
    let schemas = Path::new(ROOT).join("../../capsuleer-schemas/examples");
    let pins: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(schemas.join("expect-capc.json")).unwrap()).unwrap();
    let pins = pins.as_object().unwrap();
    let (file, code) = pins
        .iter()
        .map(|(file, pin)| (file.as_str(), pin["code"].as_str().unwrap()))
        .find(|(_, code)| !tested.contains(*code) && pins.values().filter(|p| p["code"] == *code).count() == 1)
        .expect("some code is pinned by exactly one example and named by no test");
    assert!(!uncovered(&[]).contains(&code.to_string()), "{code} is covered while invalid/{file} is there");
    assert!(uncovered(&[file]).contains(&code.to_string()), "without invalid/{file}, the guard names {code}");
}

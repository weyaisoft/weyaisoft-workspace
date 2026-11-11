// trace: BRN-0007 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038
// trace: REQ-0007 REQ-0009 REQ-0011 REQ-0012 REQ-0014 REQ-0024 TST-0007
//! Goal 19 and TST-0007: every refusal code capc can give has a refused example pinned in
//! capsuleer-schemas/examples/expect-capc.json, unless no document can cause it; those are listed in NO_EXAMPLE with
//! why, and each is still named by a test. A code is a string literal holding an
//! upper-case name whose phase prefix has one to three letters (L_FLOW_CYCLE, TXT_INTENT_TITLE) in capc's own source,
//! outside its `#[cfg(test)]` items; longer prefixes are other names (CARGO_PKG_VERSION). Comments never count, and
//! a code counts as tested only when a string literal inside a `#[cfg(test)]` item, or another test file, names it
//! (alone or as a word in a longer expected line). A pin
//! counts only while its example file is there, so deleting a code's last refused example makes this test name it.
use std::{collections::BTreeSet, fs, path::Path};

const ROOT: &str = env!("CARGO_MANIFEST_DIR");

/// The refusal codes no refused example can produce, and why. The corpus checks each example beside the valid ones
/// at world revision 0; these come from somewhere else or sit behind a check that always refuses first.
const NO_EXAMPLE: &[(&str, &str)] = &[
    ("C_PATTERN_INTERNAL", "a pattern in capc's own schemas that its engine can't compile; every shipped one compiles"),
    ("C_SECRET_RECORD", "an older trace's secret record; a trace is older only past world revision 0"),
    ("X_TRACE_OLD_SHAPE", "an older trace's outcome; a trace is older only past world revision 0"),
    ("L_TIMEOUT_SETTING", "the catalogue always holds the timeout settings; dropping one is refused as E_SETTING_LOST"),
    ("T_PROP_MISSING", "no shipped renderer contract has a required prop"),
    ("S_FORBIDDEN", "no shipped document schema has a false subschema"),
    ("S_NOT", "the shipped document schemas use not only inside oneOf, which refuses as S_ALTERNATIVE"),
    ("S_ID", "a fault in a schema file, not a document"),
    ("S_KEYWORD", "a fault in a schema file, not a document"),
    ("S_REF", "a fault in a schema file, not a document"),
    ("R_DOCUMENT_NAME", "two inputs under one name; the corpus checks one file at a time"),
    ("R_WORLD_REVISION", "a saved checkpoint at another world revision, not a document"),
    ("E_EMIT_FAMILY", "raised while emitting the app image, which the corpus doesn't do"),
    ("E_EMIT_ORDER", "raised while emitting the app image, which the corpus doesn't do"),
    ("E_EMIT_PIN", "raised while emitting the app image, which the corpus doesn't do"),
    ("E_EMIT_PORTS", "raised while emitting the app image, which the corpus doesn't do"),
    ("E_EMIT_SCHEMA", "raised while emitting the app image, which the corpus doesn't do"),
    ("E_EMIT_SOURCE", "raised while emitting the app image, which the corpus doesn't do"),
    ("E_EMIT_THEME", "raised while emitting the app image, which the corpus doesn't do"),
    ("E_EMIT_TYPE", "raised while emitting the app image, which the corpus doesn't do"),
    ("E_MATRIX_SNAPSHOT", "raised while generating the capability matrix without a checked world"),
    ("T_MANUAL", "raised while generating the manual"),
    ("E_EMIT_SNAPSHOT", "raised while emitting the app image, which the corpus doesn't do"),
    ("T_SECRET_UNRESOLVED", "an older trace's unresolved record; a trace is older only past world revision 0"),
    ("T_TYPE_VARIABLE", "an op's port names an undeclared type variable; only the core catalogue declares ops"),
    ("R_HELD_SHAPE", "a held copy's id holds @, which no document's capsule id may; only the compiler writes held copies"),
    ("R_HELD_UNPINNED", "a held copy's id holds @, which no document's capsule id may; only the compiler writes held copies"),
    ("R_SCHEMA_STORED", "a stored document failing a schema version a change set adopts; no later version is shipped"),
    ("R_STATE_SEED", "a store's rows seeded into a session, not a document"),
];

fn no_example(code: &str) -> bool {
    NO_EXAMPLE.iter().any(|(c, _)| *c == code)
}

fn is_code(word: &str) -> bool {
    let Some((phase, rest)) = word.split_once('_') else { return false };
    (1..=3).contains(&phase.len())
        && phase.chars().all(|c| c.is_ascii_uppercase())
        && !rest.is_empty()
        && !rest.ends_with('_')
        && rest.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

/// The string literals of a Rust source, split into those outside and inside `#[cfg(test)]` items. Comments are
/// skipped; byte and raw strings (`b"…"`, `r#"…"#`, `br#"…"#`) are read whole. A `#[cfg(test)]` item runs from its
/// attribute to the brace that closes its body, or to the `;` or `,` that ends it at the attribute's own nesting (a
/// `use`, a field, a variant), or to the end of the block it sits in.
fn literals(src: &str) -> (Vec<String>, Vec<String>) {
    let c: Vec<char> = src.chars().collect();
    let (mut prod, mut test) = (vec![], vec![]);
    let (mut i, mut depth) = (0usize, 0usize);
    let mut nest = 0usize; // open ( and [
    let mut pending: Option<(usize, usize)> = None; // a #[cfg(test)] item's (depth, nest) until its body opens
    let mut test_until: Option<usize> = None; // the depth whose closing brace ends the test item
    let ident = |at: usize| at > 0 && (c[at - 1].is_alphanumeric() || c[at - 1] == '_');
    let byte = |at: usize| c[at] == 'b' && !ident(at);
    while i < c.len() {
        let in_test = pending.is_some() || test_until.is_some();
        if c[i] == '/' && c.get(i + 1) == Some(&'/') {
            while i < c.len() && c[i] != '\n' { i += 1; }
        } else if c[i] == '/' && c.get(i + 1) == Some(&'*') {
            i += 2;
            while i + 1 < c.len() && !(c[i] == '*' && c[i + 1] == '/') { i += 1; }
            i += 2;
        } else if byte(i) && c.get(i + 1) == Some(&'r') && matches!(c.get(i + 2), Some('"') | Some('#')) {
            i += 1; // br"…" and br#"…"#: the raw string after the b
        } else if byte(i) && c.get(i + 1) == Some(&'"') {
            i += 1; // b"…": the string after the b
        } else if c[i] == 'r' && (!ident(i) || byte(i - 1)) && matches!(c.get(i + 1), Some('"') | Some('#')) {
            let mut j = i + 1;
            let mut hashes = 0;
            while c.get(j) == Some(&'#') { hashes += 1; j += 1; }
            if c.get(j) != Some(&'"') { i += 1; continue; }
            let from = j + 1;
            let mut k = from;
            while k < c.len() && !(c[k] == '"' && (0..hashes).all(|h| c.get(k + 1 + h) == Some(&'#'))) { k += 1; }
            let s: String = c[from..k.min(c.len())].iter().collect();
            if in_test { test.push(s) } else { prod.push(s) }
            i = k + 1 + hashes;
        } else if c[i] == '"' {
            let mut k = i + 1;
            let mut s = String::new();
            while k < c.len() && c[k] != '"' {
                if c[k] == '\\' { k += 1; }
                if k < c.len() { s.push(c[k]); }
                k += 1;
            }
            if in_test { test.push(s) } else { prod.push(s) }
            i = k + 1;
        } else if c[i] == '\'' {
            // A char literal ('x', '\n', '{') or a lifetime ('a): only the literal is skipped whole.
            if c.get(i + 1) == Some(&'\\') {
                let mut k = i + 2;
                while k < c.len() && c[k] != '\'' { k += 1; }
                i = k + 1;
            } else if c.get(i + 2) == Some(&'\'') {
                i += 3;
            } else {
                i += 1;
            }
        } else if src_at(&c, i, "#[cfg(test)]") {
            if test_until.is_none() { pending = Some((depth, nest)); }
            i += "#[cfg(test)]".len();
        } else {
            match c[i] {
                '{' => {
                    if pending.is_some_and(|(_, n)| n == nest) { test_until = Some(depth); pending = None; }
                    depth += 1;
                }
                '}' => {
                    depth = depth.saturating_sub(1);
                    if test_until == Some(depth) { test_until = None; }
                    if pending.is_some_and(|(d, _)| depth < d) { pending = None; }
                }
                '(' | '[' => nest += 1,
                ')' | ']' => nest = nest.saturating_sub(1),
                ';' | ',' if pending.is_some_and(|(d, n)| d == depth && n == nest) => pending = None,
                _ => {}
            }
            i += 1;
        }
    }
    (prod, test)
}
fn src_at(c: &[char], at: usize, word: &str) -> bool {
    word.chars().enumerate().all(|(k, w)| c.get(at + k) == Some(&w))
}

fn files(dir: &Path, out: &mut Vec<(String, String)>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files(&path, out);
        } else if path.file_name().is_some_and(|n| n == "refusal_codes.rs") {
            // NO_EXAMPLE names codes; this file doesn't test them.
        } else if let Some(ext) = path.extension().filter(|e| *e == "rs" || *e == "json") {
            out.push((ext.to_string_lossy().into_owned(), fs::read_to_string(&path).unwrap()));
        }
    }
}

/// The codes a test's string literal names: a test may name one inside a longer expected line ("R_THEME_TWICE  spec…").
fn words(literal: &str) -> Vec<String> {
    literal.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).filter(|w| is_code(w)).map(str::to_string).collect()
}

/// The codes capc gives, and the codes its tests name.
fn given_and_tested() -> (BTreeSet<String>, BTreeSet<String>) {
    let (mut given, mut tested) = (BTreeSet::new(), BTreeSet::new());
    let mut sources = Vec::new();
    files(&Path::new(ROOT).join("src"), &mut sources);
    for (_, text) in sources.iter().filter(|(ext, _)| ext == "rs") {
        let (prod, test) = literals(text);
        given.extend(prod.into_iter().filter(|s| is_code(s)));
        tested.extend(test.iter().flat_map(|s| words(s)));
    }
    let mut tests = Vec::new();
    files(&Path::new(ROOT).join("tests"), &mut tests);
    for (ext, text) in &tests {
        let found = if ext == "rs" {
            let (prod, test) = literals(text);
            prod.into_iter().chain(test).collect::<Vec<_>>()
        } else {
            text.split('"').skip(1).step_by(2).map(str::to_string).collect()
        };
        tested.extend(found.iter().flat_map(|s| words(s)));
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

/// The codes capc gives that have no pinned refused example and aren't in NO_EXAMPLE.
fn uncovered(without: &[&str]) -> Vec<String> {
    let (given, _) = given_and_tested();
    let pinned = pinned(without);
    given.into_iter().filter(|code| !pinned.contains(code) && !no_example(code)).collect()
}

#[test]
fn every_refusal_code_a_document_can_cause_has_a_pinned_refused_example() {
    let missing = uncovered(&[]);
    assert!(missing.is_empty(), "refusal codes with no pinned refused example: {missing:?}");
    // NO_EXAMPLE stays true: each code is still given, still has no example, and a test still names it.
    let (given, tested) = given_and_tested();
    let pinned = pinned(&[]);
    let stale: Vec<_> = NO_EXAMPLE.iter().map(|(code, _)| *code)
        .filter(|code| !given.contains(*code) || pinned.contains(*code) || !tested.contains(*code)).collect();
    assert!(stale.is_empty(), "NO_EXAMPLE codes no longer given, now pinned, or named by no test: {stale:?}");
}

#[test]
fn removing_the_only_example_for_a_code_names_that_code() {
    let schemas = Path::new(ROOT).join("../../capsuleer-schemas/examples");
    let pins: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(schemas.join("expect-capc.json")).unwrap()).unwrap();
    let pins = pins.as_object().unwrap();
    let (file, code) = pins
        .iter()
        .map(|(file, pin)| (file.as_str(), pin["code"].as_str().unwrap()))
        .find(|(_, code)| pins.values().filter(|p| p["code"] == *code).count() == 1)
        .expect("some code is pinned by exactly one example");
    assert!(!uncovered(&[]).contains(&code.to_string()), "{code} is covered while invalid/{file} is there");
    assert!(uncovered(&[file]).contains(&code.to_string()), "without invalid/{file}, the guard names {code}");
}

#[test]
fn only_cfg_test_items_count_as_tests_and_comments_count_as_nothing() {
    let src = r##"
#[cfg(test)]
fn helper() -> &'static str { "A_HELPER" }
#[cfg(test)]
use std::fmt;
fn given() { let brace = '{'; let s = r#"B_RAW"#; issue("C_GIVEN \"quoted\""); } // "D_COMMENT"
/* "E_BLOCK" */
#[cfg(test)]
mod tests { fn t() { let x = json!({"a": {"b": 1}}); check("F_TESTED"); } }
fn after() { issue("G_AFTER"); }
#[cfg(test)]
mod bytes { fn t() { parse(br#"{"x": "\"}"#, b"}"); check("H_TESTED"); } }
enum E { #[cfg(test)] Probe(&'static str), Shipped }
fn variant() { issue("I_AFTER_VARIANT"); }
struct S { #[cfg(test)] probe: [u8; 2], shipped: u8 }
fn field() { issue("J_AFTER_FIELD"); }
"##;
    let (prod, test) = literals(src);
    assert_eq!(prod, ["B_RAW", "C_GIVEN \"quoted\"", "G_AFTER", "I_AFTER_VARIANT", "J_AFTER_FIELD"]);
    assert_eq!(test, ["A_HELPER", "a", "b", "F_TESTED", "{\"x\": \"\\\"}", "}", "H_TESTED"]);
}

/// TST-0007: a refusal names the capsule, the field path and a fix. For every pinned refused example, the refusal it
/// pins carries a fix, and when its path lies inside a capsule (a capsule document, a package's `.capsules[N]` or a
/// change set's `.put[N].capsule`, in the example or in a document it touches) it names that capsule's id. A fault in
/// a text, theme, trace, catalogue or schema
/// document has no capsule to name.
#[test]
fn every_pinned_refusal_names_its_capsule_and_gives_a_fix() {
    let options = capsule_compiler::Options::default();
    let root = options.root.clone();
    let mut session = capsule_compiler::Session::new(&options);
    let pins: serde_json::Value = serde_json::from_str(&fs::read_to_string(root.join("examples/expect-capc.json")).unwrap()).unwrap();
    let index = |path: &str, field: &str| path.strip_prefix(&format!(".{field}["))
        .and_then(|rest| rest.split_once(']')).and_then(|(n, rest)| Some((n.parse::<usize>().ok()?, rest.to_string())));
    let (mut checked, mut named, mut wrong) = (0, 0, vec![]);
    for (name, pin) in pins.as_object().unwrap() {
        let example = root.join("examples/invalid").join(name);
        if !example.is_file() { continue }
        let document: serde_json::Value = serde_json::from_str(&fs::read_to_string(&example).unwrap()).unwrap_or_default();
        let report = session.check(std::slice::from_ref(&example), 0);
        let found = report.refusals.iter().find(|d| pin["code"] == d.code && pin["message"] == d.message.as_str());
        let Some(refusal) = found else { wrong.push(format!("{name}: its pinned refusal isn't given")); continue };
        checked += 1;
        if refusal.fix.trim().is_empty() { wrong.push(format!("{name}: {} gives no fix", refusal.code)) }
        // The path lies in the example (from `.`) or in another document it touches (from that file's path), such as
        // a shared menu: the capsule named is the one holding the path.
        let pinned = pin["path"].as_str().unwrap();
        let (document, path) = match pinned.find(".json").filter(|_| !pinned.starts_with('.')) {
            Some(end) => (serde_json::from_str(&fs::read_to_string(root.join(&pinned[..end + 5])).unwrap()).unwrap_or_default(),
                &pinned[end + 5..]),
            None => (document, pinned),
        };
        let owner = if document["schema"] == "capsuleer/capsule@1" { Some(&document["id"]) }
            else if let Some((n, _)) = index(path, "capsules") { Some(&document["capsules"][n]["id"]) }
            else if let Some((n, rest)) = index(path, "put") { rest.starts_with(".capsule").then(|| &document["put"][n]["capsule"]["id"]) }
            else { None };
        if let Some(id) = owner.and_then(|id| id.as_str()) {
            named += 1;
            if refusal.capsule != id { wrong.push(format!("{name}: {} names capsule {:?}, not {id}", refusal.code, refusal.capsule)) }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
    // Every refused example was checked, and the capsule rule reached the capsule faults among them.
    assert!(checked >= 200 && named >= 100, "checked {checked}, named {named}");
}

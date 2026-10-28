// trace: BRN-0007 REQ-0024 ARC-0009 IMP-0008 TST-0007
//! Worlds for the ported schema tests: the schema set and chosen documents, given to a session as text, so a test can
//! check, emit or build the matrix of a world it has edited, as validate.mjs's tests edit theirs.
#![allow(dead_code)]
use capsule_compiler::{Report, Session};
use serde_json::Value;
use std::{fs, path::{Path, PathBuf}};

pub fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas")
}
pub fn read(path: impl AsRef<Path>) -> Value {
    let path = root().join(path);
    serde_json::from_str(&fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))).unwrap()
}
pub fn json_in(dir: impl AsRef<Path>) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(root().join(dir)).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".json")).collect();
    names.sort();
    names
}
/// validate.mjs's BASE: the four catalogue files, then the themes, each under its path from the schemas root.
pub fn base() -> Vec<(String, Value)> {
    let mut docs: Vec<(String, Value)> = ["settings", "setting-ledger", "text.en-GB", "core"].iter().map(|n| format!("catalogue/{n}.json")).map(|p| (p.clone(), read(&p))).collect();
    docs.extend(json_in("themes").into_iter().map(|n| format!("themes/{n}")).map(|p| (p.clone(), read(&p))));
    docs
}
/// BASE with these valid examples (names without .json), in that order.
pub fn world(examples: &[&str]) -> Vec<(String, Value)> {
    let mut docs = base();
    docs.extend(examples.iter().map(|n| format!("examples/valid/{n}.json")).map(|p| (p.clone(), read(&p))));
    docs
}
/// BASE with every valid example: capc's own baseline.
pub fn corpus() -> Vec<(String, Value)> {
    let names = json_in("examples/valid");
    world(&names.iter().map(|n| n.trim_end_matches(".json")).collect::<Vec<_>>())
}
/// The shipped schema set, each schema under its file name, with index.json's text apart.
pub fn schemas() -> (Vec<(String, String)>, String) {
    let set = json_in("schemas").into_iter().map(|n| { let text = fs::read_to_string(root().join("schemas").join(&n)).unwrap(); (n, text) }).collect();
    (set, fs::read_to_string(root().join("schemas/index.json")).unwrap())
}
fn texts(docs: &[(String, Value)]) -> Vec<(String, String)> {
    docs.iter().map(|(name, doc)| (name.clone(), serde_json::to_string(doc).unwrap())).collect()
}
fn pairs(texts: &[(String, String)]) -> Vec<(&str, &str)> {
    texts.iter().map(|(n, t)| (n.as_str(), t.as_str())).collect()
}
/// A session whose baseline is these documents, checked against this schema set.
pub fn session_with(schemas: &(Vec<(String, String)>, String), docs: &[(String, Value)]) -> Session {
    let (set, index) = schemas;
    Session::from_documents(&pairs(set), index, &pairs(&texts(docs)))
}
pub fn session(docs: &[(String, Value)]) -> Session {
    session_with(&schemas(), docs)
}
/// The world's verdict with these inputs added.
pub fn check(docs: &[(String, Value)], inputs: &[(String, Value)]) -> Report {
    session(docs).check_documents(&pairs(&texts(inputs)), 0)
}
/// The world's image, as capc emit writes it.
pub fn emit(docs: &[(String, Value)]) -> Result<Vec<u8>, Report> {
    session(docs).emit_documents(&[], 0)
}
/// Each refusal as `code capsule path: message`, for asserting on reasons.
pub fn reasons(report: &Report) -> Vec<String> {
    report.refusals.iter().map(|d| format!("{} {} {}: {}", d.code, d.capsule, d.path, d.message)).collect()
}
/// A JSON Pointer's unescaped steps (RFC 6901).
pub fn steps(pointer: &str) -> Vec<String> {
    pointer.split('/').skip(1).map(|p| p.replace("~1", "/").replace("~0", "~")).collect()
}
pub fn at<'a>(doc: &'a Value, pointer: &str) -> Option<&'a Value> {
    steps(pointer).iter().try_fold(doc, |node, key| match node {
        Value::Array(a) => key.parse::<usize>().ok().and_then(|i| a.get(i)),
        _ => node.get(key),
    })
}
/// Applies {path, value} and {path, remove} changes, as the JS tests' fixtures state them.
pub fn apply(doc: &mut Value, changes: &Value) {
    for change in changes.as_array().unwrap() {
        let mut keys = steps(change["path"].as_str().unwrap());
        let last = keys.pop().unwrap();
        let parent = keys.iter().fold(&mut *doc, |node, key| match node {
            Value::Array(a) => &mut a[key.parse::<usize>().unwrap()],
            _ => &mut node[key.as_str()],
        });
        if change["remove"] == true {
            match parent {
                Value::Array(a) => { a.remove(last.parse::<usize>().unwrap()); }
                _ => { parent.as_object_mut().unwrap().remove(&last).unwrap_or_else(|| panic!("{} exists", change["path"])); }
            }
        } else {
            match parent {
                Value::Array(a) => a[last.parse::<usize>().unwrap()] = change["value"].clone(),
                _ => parent[last.as_str()] = change["value"].clone(),
            }
        }
    }
}
/// Canonical JSON as validate.mjs writes it: keys sorted at every level (every key here is ASCII), arrays in order.
pub fn canonical(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(o) => {
            let mut keys: Vec<_> = o.keys().collect();
            keys.sort();
            format!("{{{}}}", keys.iter().map(|k| format!("{}:{}", serde_json::to_string(k).unwrap(), canonical(&o[k.as_str()]))).collect::<Vec<_>>().join(","))
        }
        _ => serde_json::to_string(v).unwrap(),
    }
}

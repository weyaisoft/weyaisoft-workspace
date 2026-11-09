// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0023 REQ-0024 ARC-0011 IMP-0009 TST-0007
//! Worlds for the ported schema tests: the schema set and chosen documents, given to a session as text, so a test can
//! check, emit or build the matrix of a world it has edited, as the retired validate.mjs's tests edited theirs.
#![allow(dead_code)]
use capsule_compiler::{Report, Schemas, Session};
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
/// The retired validate.mjs's BASE: the four catalogue files with every shipped setting-catalogue migration (ticket 2697,
/// capsule_compiler::setting_migrations), then the themes, each under its path from the schemas root.
pub fn base() -> Vec<(String, Value)> {
    let mut names: Vec<String> = ["settings", "setting-ledger", "text.en-GB", "core"].iter().map(|n| format!("catalogue/{n}.json")).collect();
    names.extend(capsule_compiler::setting_migrations(&root()).iter().map(|p| format!("catalogue/{}", p.file_name().unwrap().to_string_lossy())));
    let mut docs: Vec<(String, Value)> = names.into_iter().map(|p| (p.clone(), read(&p))).collect();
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
/// The world's image when it may hold a script that triggers itself, for runtime tests of the chain and queue budgets
/// that stop such a loop in an image capc never checked. capc refuses those scripts (REQ-0040, L_RETRIGGER), so each
/// trigger a script fires itself through compiles waiting on an unraised copy of what it waits for (an event of the
/// same payload, or a variable of the same type), and the emitted image gets the trigger's real op back. Any other
/// refusal, and a loop through other scripts, stands.
pub fn emit_looping(docs: &[(String, Value)]) -> Result<Vec<u8>, Report> {
    let mut docs = docs.to_vec();
    let mut restored: Vec<(String, Value)> = vec![];
    loop {
        let report = match emit(&docs) {
            Ok(bytes) if restored.is_empty() => return Ok(bytes),
            Ok(bytes) => {
                let mut image: Value = serde_json::from_slice(&bytes).unwrap();
                for (id, op) in restored {
                    image["capsules"][&id]["declaration"]["logic"]["op"] = op.clone();
                    image["capsules"][&id]["execution"]["op"] = op;
                }
                return Ok(serde_json::to_vec(&image).unwrap());
            }
            Err(report) => report,
        };
        let mut triggers = vec![];
        for d in &report.refusals {
            match d.message.strip_prefix("script directly re-triggers itself through ") {
                Some(trigger) if d.code == "L_RETRIGGER" && !restored.iter().any(|(id, _)| id == trigger) => triggers.push(trigger.to_string()),
                _ => return Err(report),
            }
        }
        for trigger in triggers {
            let op = capsule_mut(&mut docs, &trigger)["logic"]["op"].clone();
            let waited = op["ref"].as_str().unwrap_or_else(|| panic!("{trigger} waits on no ref")).to_string();
            let unraised = format!("{waited}_unraised");
            // Triggers waiting on the same thing share one copy.
            if restored.iter().any(|(_, o)| o["on"] == op["on"] && o["ref"] == op["ref"]) {
            } else if op["on"] == "event" {
                let (doc, at) = docs.iter().enumerate()
                    .find_map(|(i, (_, d))| d["events"].as_array().and_then(|es| es.iter().position(|e| e["id"] == waited.as_str())).map(|j| (i, j)))
                    .unwrap_or_else(|| panic!("no document declares event {waited}"));
                let mut event = docs[doc].1["events"][at].clone();
                event["id"] = unraised.clone().into();
                docs[doc].1["events"].as_array_mut().unwrap().push(event);
            } else if op["on"] == "change" && op["source"] == "variable" {
                let mut variable = capsule_mut(&mut docs, &waited).clone();
                variable["id"] = unraised.clone().into();
                docs.push((unraised.clone(), variable));
            } else {
                panic!("{trigger}: emit_looping can't stand in for a {} trigger", op["on"]);
            }
            capsule_mut(&mut docs, &trigger)["logic"]["op"]["ref"] = unraised.into();
            restored.push((trigger, op));
        }
    }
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
/// A capsule of a world to edit, written as its own document or in a catalogue's or package's list.
pub fn capsule_mut<'a>(docs: &'a mut [(String, Value)], id: &str) -> &'a mut Value {
    for (_, d) in docs.iter_mut() {
        if d["schema"] == "capsuleer/capsule@1" && d["id"] == id {
            return d;
        }
        if let Some(c) = d.get_mut("capsules").and_then(Value::as_array_mut).and_then(|l| l.iter_mut().find(|c| c["id"] == id)) {
            return c;
        }
    }
    panic!("no capsule {id} in the world")
}
/// The shipped schema set, loaded by the compiler from text.
pub fn schema_set_from(set: &[(String, String)]) -> Schemas {
    let mut errors = vec![];
    let schemas = Schemas::from_documents(&pairs(set), &mut errors);
    assert!(errors.is_empty(), "{:?}", errors.iter().map(|e| &e.message).collect::<Vec<_>>());
    schemas
}
pub fn schema_set() -> Schemas {
    schema_set_from(&schemas().0)
}
/// A value against a definition of a schema (its $id and a JSON Pointer inside it, "" for the whole schema), by the
/// compiler's schema checker: each failure as `path: message`, paths starting at `label`.
pub fn schema_errors(schemas: &Schemas, id: &str, pointer: &str, value: &Value, label: &str) -> Vec<String> {
    let doc = &schemas.docs[id];
    let node = doc.pointer(pointer).unwrap_or_else(|| panic!("{id}#{pointer}"));
    schemas.check(node, value, label, doc, "").iter().map(|d| format!("{}: {}", d.path, d.message)).collect()
}
/// The closest branch's failures for a value that fails a `oneOf` or `anyOf`, which the retired validate.mjs's checker
/// named beside "matches none of oneOf": the value against each branch of the definition at `pointer` in schema `id`,
/// by the compiler's schema checker, and the failures of the branch with the fewest (the first of equals), as `path:
/// message`.
pub fn closest_errors(schemas: &Schemas, id: &str, pointer: &str, value: &Value, label: &str) -> Vec<String> {
    let doc = &schemas.docs[id];
    let node = doc.pointer(pointer).unwrap_or_else(|| panic!("{id}#{pointer}"));
    let branches = node.get("oneOf").or_else(|| node.get("anyOf")).and_then(Value::as_array).unwrap_or_else(|| panic!("{id}#{pointer} has no oneOf or anyOf"));
    let failures = branches.iter().map(|b| schemas.check(b, value, label, doc, "").iter().map(|d| format!("{}: {}", d.path, d.message)).collect::<Vec<_>>());
    failures.min_by_key(Vec::len).unwrap_or_default()
}
/// An app image against the image schema, by the compiler's image check: each failure as `path: message`.
pub fn image_errors(schemas: &Schemas, image: &Value) -> Vec<String> {
    let schema = &schemas.docs["urn:capsuleer:app-image:1"];
    schemas.check_image(schema, image).iter().map(|d| format!("{}: {}", d.path, d.message)).collect()
}
/// The type a capsule of `ty` names, at its catalogue version.
pub fn type_version(docs: &[(String, Value)], ty: &str) -> Value {
    docs.iter().flat_map(|(_, d)| d["types"].as_array().into_iter().flatten().chain(std::iter::once(d))).find(|t| t["id"] == ty && t.get("forms").is_some()).map_or(Value::Null, |t| t["version"].clone())
}
/// A temporary capsule, as the retired validate.mjs's tests wrote their probes.
pub fn probe_capsule(docs: &[(String, Value)], ty: &str, id: &str, op: Option<Value>, home: Option<Value>) -> Value {
    let mut c = serde_json::json!({"schema":"capsuleer/capsule@1","id":id,"type":{"id":ty,"version":type_version(docs, ty)},"revision":1,
        "owner":{"kind":"system","id":"capsuleer"},"origin":{"made_by":{"kind":"system","id":"capsuleer"},"created_ms":1793059200000u64},
        "text":{"title_key":"capsule.menus.default.title","intent":"Checks a declared schema capability before presenting it.","description":"A temporary capsule checked by the same validator as ordinary documents."}});
    if let Some(op) = op {
        c["logic"] = serde_json::json!({"op": op});
    }
    if let Some(home) = home {
        c["home"] = home;
    }
    c
}
pub const PROBE_SETTING: &str = "content.renderer_props_probe";
pub const PROBE: &str = "renderer_props.probe";
/// A value against a value type, by the compiler's own value checker: as the retired validate.mjs's tests did, the
/// catalogue gets one setting of the value type and a capsule holds the value, and only that capsule's refusals for
/// that setting are kept, each as `path: message` with the path from `label`.
pub fn value_errors(vt: &Value, value: &Value, label: &str) -> Vec<String> {
    let mut docs = base();
    let settings = docs[0].1["settings"].as_array_mut().unwrap();
    let mut setting = settings[0].clone();
    setting["id"] = PROBE_SETTING.into();
    setting["group"] = "content".into();
    setting["value_type"] = vt.clone();
    settings.push(setting);
    let mut probe = probe_capsule(&docs, "panel", PROBE, None, None);
    probe["text"]["intent"] = "Holds one renderer prop value for the value checker.".into();
    probe["values"] = serde_json::json!({ PROBE_SETTING: value });
    let report = check(&docs, &[("probe".into(), probe)]);
    report
        .refusals
        .iter()
        .filter(|d| d.capsule == PROBE && d.path.contains(PROBE_SETTING))
        .map(|d| format!("{label}{}: {}", d.path.split(PROBE_SETTING).nth(1).unwrap_or(""), d.message))
        .collect()
}
/// Canonical JSON as the retired validate.mjs wrote it: keys sorted at every level (every key here is ASCII), arrays in
/// order.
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

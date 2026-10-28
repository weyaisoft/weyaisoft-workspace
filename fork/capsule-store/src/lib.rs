// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010
//! S4's table-backed write path. The compiler alone decides whether a change set is sound.
use capsule_compiler::{Report, Session};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use spacetimedb::table;

pub mod embedded { include!(concat!(env!("OUT_DIR"), "/embedded.rs")); }
#[cfg(target_arch = "wasm32")]
mod module;
#[cfg(not(target_arch = "wasm32"))]
pub mod native;

#[table(accessor = document)]
#[derive(Clone, Debug, PartialEq)]
pub struct Document {
    #[primary_key]
    pub ordinal: u64,
    pub name: String,
    pub template: String,
}
#[table(accessor = capsule)]
#[derive(Clone, Debug, PartialEq)]
pub struct Capsule {
    #[primary_key]
    pub id: String,
    pub document: u64,
    pub slot: u32,
    pub standalone: bool,
    pub body: String,
}
#[table(accessor = text_entry)]
#[derive(Clone, Debug, PartialEq)]
pub struct TextEntry {
    #[primary_key]
    pub id: String,
    pub document: u64,
    pub locale: String,
    pub key: String,
    pub value: String,
}
#[table(accessor = world)]
#[derive(Clone, Debug, PartialEq)]
pub struct World {
    #[primary_key]
    pub singleton: u8,
    pub revision: u64,
    pub next_document: u64,
    pub ready: bool,
}
impl Default for World {
    fn default() -> Self { Self { singleton: 0, revision: 0, next_document: 0, ready: false } }
}
#[derive(Default)]
pub struct Rows { pub documents: Vec<Document>, pub capsules: Vec<Capsule>, pub text: Vec<TextEntry> }
#[derive(Default)]
pub struct Patch {
    pub rows: Rows,
    pub delete_documents: Vec<u64>,
    pub delete_capsules: Vec<String>,
    pub world: World,
}
/// commit must be one transaction, including the world revision, or leave all rows unchanged on error.
pub trait Backend {
    fn world(&self) -> World;
    fn document(&self, ordinal: u64) -> Option<Document>;
    fn rows(&self) -> Rows;
    fn capsule(&self, id: &str) -> Option<Capsule>;
    fn text(&self, id: &str) -> Option<TextEntry>;
    fn commit(&mut self, patch: Patch) -> Result<(), String>;
}
/// Timers are observational. A refusal never records anything in a database table.
pub trait Meter { fn start(&mut self, phase: &'static str); fn end(&mut self); }
pub struct NoMeter;
impl Meter for NoMeter { fn start(&mut self, _: &'static str) {} fn end(&mut self) {} }
pub fn report(r: &Report) -> String {
    json!({"refusals":r.refusals.iter().map(|d| d.json()).collect::<Vec<_>>(), "skipped":r.skipped,"documents":r.documents}).to_string()
}
pub fn borrowed(docs: &[(String, String)]) -> Vec<(&str, &str)> {
    docs.iter().map(|(n,t)| (n.as_str(),t.as_str())).collect()
}
pub fn text_id(locale: &str, key: &str) -> String { json!([locale,key]).to_string() }

/// Recreate named compiler inputs in their original order, keeping capsules and locale entries in their tables.
pub fn materialize(rows: Rows) -> Result<Vec<(String, String)>, String> {
    let mut docs: BTreeMap<u64, (String, Value)> = rows.documents.into_iter().map(|d| {
        serde_json::from_str(&d.template).map(|v| (d.ordinal,(d.name,v))).map_err(|e| e.to_string())
    }).collect::<Result<_,_>>()?;
    let mut capsules = rows.capsules;
    capsules.sort_by_key(|c| (c.document,c.slot));
    for c in capsules {
        let (_, doc) = docs.get_mut(&c.document).ok_or("capsule has no source document")?;
        let value: Value = serde_json::from_str(&c.body).map_err(|e| e.to_string())?;
        if c.standalone { *doc = value; }
        else { doc["capsules"].as_array_mut().ok_or("capsule's document is not a package or core catalogue")?.push(value); }
    }
    for t in rows.text {
        let (_, doc) = docs.get_mut(&t.document).ok_or("text has no source document")?;
        let field = if doc["schema"] == "capsuleer/text@1" { "entries" } else { "text" };
        doc[field][&t.key] = json!(t.value);
    }
    Ok(docs.into_values().map(|(n,v)| (n,v.to_string())).collect())
}
fn split(ordinal: u64, name: String, text: String, out: &mut Rows) -> Result<(), String> {
    let mut doc: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let tag = doc["schema"].as_str().unwrap_or("").to_string();
    if tag == "capsuleer/capsule@1" {
        out.capsules.push(Capsule { id: doc["id"].as_str().ok_or("capsule id is missing")?.into(), document:ordinal, slot:0, standalone:true, body:doc.to_string() });
        doc = Value::Null;
    } else if ["capsuleer/core@1","capsuleer/package@1"].contains(&tag.as_str()) {
        if let Some(capsules) = doc.get_mut("capsules").and_then(Value::as_array_mut) {
            for (slot, c) in std::mem::take(capsules).into_iter().enumerate() {
                out.capsules.push(Capsule { id:c["id"].as_str().ok_or("capsule id is missing")?.into(), document:ordinal, slot:slot as u32, standalone:false, body:c.to_string() });
            }
        }
    }
    let field = if tag == "capsuleer/text@1" { "entries" } else { "text" };
    let locale = if tag == "capsuleer/text@1" { doc["locale"].as_str().unwrap_or("").to_string() } else { "en-GB".into() };
    if ["capsuleer/text@1","capsuleer/package@1"].contains(&tag.as_str()) {
        if let Some(entries) = doc.get_mut(field).and_then(Value::as_object_mut) {
            for (key, value) in std::mem::take(entries) {
                out.text.push(TextEntry { id:text_id(&locale,&key), document:ordinal, locale:locale.clone(), key, value:value.as_str().ok_or("text entry is not a string")?.into() });
            }
        }
    }
    out.documents.push(Document { ordinal, name, template:doc.to_string() });
    Ok(())
}
/// Staging is unavailable to apply_change_set until the final batch's complete compiler check accepts it.
pub fn load_world_batch(store: &mut impl Backend, batch: &str, finish: bool) -> Result<(), String> {
    let mut world = store.world();
    if world.ready { return Err("the checked world is sealed; use apply_change_set".into()); }
    let input: Value = serde_json::from_str(batch).map_err(|e| format!("invalid load batch: {e}"))?;
    let mut patch = Patch::default();
    let pending = store.document(world.next_document);
    if let Some(chunk) = input.as_object() {
        if chunk.len() != 4 { return Err("chunk requires name, offset, text and last".into()); }
        let name = chunk.get("name").and_then(Value::as_str).ok_or("chunk name must be a string")?;
        let offset = chunk.get("offset").and_then(Value::as_u64).ok_or("chunk offset must be a byte count")?;
        let text = chunk.get("text").and_then(Value::as_str).ok_or("chunk text must be a string")?;
        let last = chunk.get("last").and_then(Value::as_bool).ok_or("chunk last must be a boolean")?;
        if text.is_empty() { return Err("chunk text is empty".into()); }
        let mut document = pending.clone().unwrap_or(Document {
            ordinal:world.next_document, name:name.into(), template:String::new(),
        });
        if document.name != name || document.template.len() as u64 != offset {
            return Err("chunk does not continue the pending source at its byte offset".into());
        }
        document.template.push_str(text);
        if pending.is_some() { patch.delete_documents.push(world.next_document); }
        if last {
            split(world.next_document, document.name, document.template, &mut patch.rows)?;
            world.next_document += 1;
        } else {
            if finish { return Err("cannot finish loading an incomplete source".into()); }
            patch.rows.documents.push(document);
        }
    } else {
        if pending.is_some() { return Err("complete the pending source before another batch".into()); }
        let inputs: Vec<(String,String)> = serde_json::from_value(input).map_err(|e| format!("batch must be [name, text] pairs: {e}"))?;
        for (name, text) in inputs {
            split(world.next_document, name, text, &mut patch.rows)?;
            world.next_document += 1;
        }
    }
    if finish {
        let mut rows = store.rows();
        rows.documents.retain(|d| !patch.delete_documents.contains(&d.ordinal));
        rows.documents.extend(patch.rows.documents.iter().cloned());
        rows.capsules.extend(patch.rows.capsules.iter().cloned());
        rows.text.extend(patch.rows.text.iter().cloned());
        let docs = materialize(rows)?;
        let checked = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&docs)).check_documents(&[],world.revision);
        if !checked.accepted() { return Err(report(&checked)); }
        world.ready = true;
    }
    patch.world = world;
    store.commit(patch)
}
fn prepare(store: &impl Backend, change: &Value) -> Patch {
    let mut patch = Patch { world:store.world(), ..Patch::default() };
    for entry in change["put"].as_array().unwrap() {
        let c = &entry["capsule"];
        let id = c["id"].as_str().unwrap();
        let mut row = store.capsule(id).unwrap_or_else(|| {
            let ordinal = patch.world.next_document;
            patch.world.next_document += 1;
            patch.rows.documents.push(Document { ordinal, name:format!("stored/{id}.json"), template:"null".into() });
            Capsule { id:id.into(), document:ordinal, slot:0, standalone:true, body:String::new() }
        });
        row.body = c.to_string(); patch.rows.capsules.push(row);
    }
    for entry in change["delete"].as_array().unwrap() {
        let id = entry["id"].as_str().unwrap();
        if let Some(old) = store.capsule(id) {
            if old.standalone { patch.delete_documents.push(old.document); }
        }
        patch.delete_capsules.push(id.into());
    }
    let mut added = BTreeMap::new();
    for (locale, entries) in change["text"].as_object().unwrap() {
        for (key, value) in entries.as_object().unwrap() {
            let id = text_id(locale,key);
            let mut row = store.text(&id).unwrap_or_else(|| {
                let document = *added.entry(locale.clone()).or_insert_with(|| {
                    let ordinal = patch.world.next_document;
                    patch.world.next_document += 1;
                    patch.rows.documents.push(Document { ordinal, name:format!("stored/text-{locale}-{ordinal}.json"), template:json!({"schema":"capsuleer/text@1","locale":locale,"entries":{}}).to_string() });
                    ordinal
                });
                TextEntry { id, document, locale:locale.clone(), key:key.clone(), value:String::new() }
            });
            row.value = value.as_str().unwrap().into(); patch.rows.text.push(row);
        }
    }
    patch.world.revision += 1;
    patch
}
/// Check first, then write one prepared transaction. No compiler rules are reimplemented here.
pub fn apply_change_set(store: &mut impl Backend, name: &str, text: &str, meter: &mut impl Meter) -> Result<String,String> {
    if !store.world().ready { return Err("world loading is not complete".into()); }
    meter.start("read");
    let docs = materialize(store.rows());
    meter.end();
    let docs = docs?;
    meter.start("check");
    let mut compiler = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&docs));
    let result = compiler.check_documents(&[(name,text)],store.world().revision);
    let payload = report(&result);
    meter.end();
    if !result.accepted() { return Err(payload); }
    // The compiler may accept other document kinds, but this reducer's write vocabulary is exactly a change set.
    let change: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    if change["schema"] != "capsuleer/change-set@1" { return Err("apply_change_set requires capsuleer/change-set@1".into()); }
    if change["check_only"] == true { return Ok(payload); }
    meter.start("write");
    let patch = prepare(store,&change);
    let committed = store.commit(patch);
    meter.end();
    committed?;
    Ok(payload)
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011
//! The runtime's own schema-index digest for an image, worked out from the schemas it ships, as the image schema's
// trace: REQ-0023 ARC-0011 ARC-0012 IMP-0009
//! built_against.schema_index describes: app-image, plus the menu, keymap and design schemas when the image's
//! declared typed values hold one, plus every schema those reach through $ref.
use capsule_compiler::Schemas;
use serde_json::Value as Json;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Mutex, OnceLock},
};

macro_rules! shipped {
    ($($file:literal),* $(,)?) => { &[$(($file, include_str!(concat!("../../../capsuleer-schemas/schemas/", $file)))),*] };
}
/// Every schema in schemas/index.json, as this runtime was built with them: (file name, JSON text).
const SCHEMAS: &[(&str, &str)] = shipped!(
    "app-image.schema.json", "capsule-type.schema.json", "capsule.schema.json", "change-set.schema.json",
    "core.schema.json", "design.schema.json", "held-revision.schema.json", "keymap.schema.json", "menu.schema.json", "migration.schema.json",
    "package.schema.json", "renderer-contracts.json", "renderer-props.schema.json", "schema-index.schema.json",
    "setting-catalogue.schema.json", "setting-definition.schema.json", "setting-ledger.schema.json",
    "setting-value.schema.json", "test.schema.json", "text.schema.json", "theme.schema.json", "trace.schema.json",
    "value-types.schema.json",
);

/// The shipped schemas, loaded once by the compiler's own loader and checker (decision capsule_compiler: one
/// implementation of the schema rules), or why they don't load.
pub(crate) fn schemas() -> Result<&'static Schemas, String> {
    static LOADED: OnceLock<Result<Schemas, String>> = OnceLock::new();
    LOADED
        .get_or_init(|| {
            let mut errors = vec![];
            let mut schemas = Schemas::from_documents(SCHEMAS, &mut errors);
            schemas.prepare_patterns();
            match errors.first() {
                Some(e) => Err(format!("a shipped schema doesn't load: {} {}", e.path, e.message)),
                None => Ok(schemas),
            }
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// An app image against the app-image schema, by one checker kept for this process. It also remembers which parts of
/// images it accepted (by their exact JSON and rule), with a bounded value cache that is evicted when full.
/// Compiled patterns stay shared even after eviction. A refusal is never remembered. `pointer` picks a definition
/// inside the app-image schema ("" for the whole image), so one capsule entry can be checked on its own by the same
/// checker and cache.
pub(crate) fn check_image(pointer: &str, image: &Json) -> Result<Vec<capsule_compiler::Diagnostic>, String> {
    const APP_IMAGE: &str = "urn:capsuleer:app-image:1";
    type Check = dyn Fn(&str, &str, &Json) -> Option<Vec<capsule_compiler::Diagnostic>> + Send + Sync;
    static CHECK: OnceLock<Result<Box<Check>, String>> = OnceLock::new();
    let checker = CHECK.get_or_init(|| Ok(Box::new(schemas()?.prepared_checker()))).as_ref().map_err(Clone::clone)?;
    checker(APP_IMAGE, pointer, image).ok_or_else(|| format!("this runtime ships no app-image schema definition #{pointer}"))
}
/// A host value against a definition of a shipped schema, with the rules' compiled patterns and nothing kept from
/// one call to the next: host inputs vary without end, so their results aren't remembered.
pub(crate) fn check(id: &str, pointer: &str, value: &Json) -> Result<Vec<capsule_compiler::Diagnostic>, String> {
    let schemas = schemas()?;
    let base = schemas.docs.get(id).ok_or_else(|| format!("this runtime ships no schema {id}"))?;
    let schema = base.pointer(pointer).ok_or_else(|| format!("this runtime ships no schema definition {id}#{pointer}"))?;
    Ok(schemas.check(schema, value, "$", base, ""))
}

fn entries(v: &Json) -> impl Iterator<Item = (&String, &Json)> {
    v.as_object().into_iter().flat_map(|m| m.iter())
}
fn list(v: &Json) -> &[Json] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}

/// The value kinds an image's typed values hold, and whether some value's type isn't one this runtime ships.
#[derive(Default)]
struct Kinds {
    seen: BTreeSet<String>,
    untyped: bool,
}

/// Collects the value kinds a typed value holds, walked by its declared type, never by its shape.
fn typed(settings: &BTreeMap<String, Json>, vt: &Json, v: &Json, kinds: &mut Kinds) {
    if v.is_null() || !vt.is_object() {
        return;
    }
    let kind = vt["kind"].as_str().unwrap_or("");
    kinds.seen.insert(kind.into());
    match kind {
        "optional" => typed(settings, &vt["of"], v, kinds),
        "list" => list(v).iter().for_each(|x| typed(settings, &vt["item"], x, kinds)),
        "map" | "object" => {
            for (key, x) in entries(v) {
                typed(settings, if kind == "map" { &vt["value"] } else { &vt["fields"][key] }, x, kinds)
            }
        }
        "union" => typed(settings, &vt["cases"][v["case"].as_str().unwrap_or("")], &v["value"], kinds),
        "interval" => ["lo", "hi", "best"].iter().for_each(|k| typed(settings, &vt["of"], &v[*k], kinds)),
        "keymap" => {
            for b in list(&v["bindings"]) {
                let target = &b["target"];
                if target["kind"] == "setting" && target.get("value").is_some() {
                    setting(settings, target["setting"].as_str().unwrap_or(""), &target["value"], kinds)
                }
            }
        }
        _ => {}
    }
}
/// A setting value, walked by its declared type. Legacy images may omit a package setting's definition.
fn setting(settings: &BTreeMap<String, Json>, id: &str, v: &Json, kinds: &mut Kinds) {
    match settings.get(id) {
        Some(t) => typed(settings, t, v, kinds),
        None => kinds.untyped |= !v.is_null(),
    }
}

fn setting_layers(settings: &BTreeMap<String, Json>, table: &Json, kinds: &mut Kinds) {
    for (key, entry) in entries(table) {
        for (_, layer) in entries(&entry["layers"]) {
            if let Some(value) = layer.get("value") { setting(settings, key, value, kinds); }
        }
    }
}

/// The digests this runtime accepts for the image; `settings` maps each shipped setting to its value type. That is
/// one digest, unless some value's type is unknown here: then the menu, keymap and design schemas the image's known
/// values need must be in it, and any of the others may be.
pub(crate) fn expected(image: &Json, settings: &BTreeMap<String, Json>) -> Result<Vec<String>, String> {
    let mut definitions = std::borrow::Cow::Borrowed(settings);
    for (id, entry) in entries(&image["settings"]) {
        definitions.to_mut().insert(id.clone(), entry["definition"]["value_type"].clone());
    }
    let settings = definitions.as_ref();
    let mut kinds = Kinds::default();
    for (_, entry) in entries(&image["settings"]) {
        typed(settings, &entry["definition"]["value_type"], &entry["definition"]["default"], &mut kinds);
    }
    setting_layers(settings, &image["settings"], &mut kinds);
    for (_, c) in entries(&image["capsules"]) {
        let d = &c["declaration"];
        for (key, v) in entries(&d["values"]) {
            setting(settings, key, v, &mut kinds)
        }
        for (_, f) in entries(&d["state_fields"]) {
            typed(settings, &f["value_type"], &f["default"], &mut kinds)
        }
        let op = &d["logic"]["op"];
        if op.get("value").is_some() {
            typed(settings, &op["value_type"], &op["value"], &mut kinds)
        }
        setting_layers(settings, &c["settings"], &mut kinds);
    }
    let docs = &schemas()?.docs;
    const VALUE_SCHEMAS: [(&str, &str); 3] = [("menu", "urn:capsuleer:menu:1"), ("keymap", "urn:capsuleer:keymap:1"), ("style", "urn:capsuleer:design:1")];
    let (needed, optional): (Vec<_>, Vec<_>) = VALUE_SCHEMAS.iter().partition(|(kind, _)| kinds.seen.contains(*kind));
    let optional = if kinds.untyped { optional } else { vec![] };
    (0..1usize << optional.len())
        .map(|subset| {
            let extra = optional.iter().enumerate().filter(|(i, _)| subset >> i & 1 == 1).map(|(_, x)| x);
            digest(docs, needed.iter().chain(extra).map(|(_, id)| id.to_string()).collect())
        })
        .collect()
}

/// The sha256 of the sorted $ids of app-image, the given schemas and every schema they reach through $ref.
fn digest(docs: &BTreeMap<String, Json>, mut pending: Vec<String>) -> Result<String, String> {
    // These are subsets of the three shipped value schemas, always against the
    // same immutable embedded documents: at most eight dependency sets.
    static DIGESTS: OnceLock<Mutex<BTreeMap<Vec<String>, Result<String, String>>>> = OnceLock::new();
    pending.sort();
    let mut digests = DIGESTS.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
    digests.entry(pending.clone()).or_insert_with(|| digest_uncached(docs, pending)).clone()
}

fn digest_uncached(docs: &BTreeMap<String, Json>, mut pending: Vec<String>) -> Result<String, String> {
    pending.push("urn:capsuleer:app-image:1".into());
    fn refs(v: &Json, pending: &mut Vec<String>) {
        match v {
            Json::Array(a) => a.iter().for_each(|v| refs(v, pending)),
            Json::Object(o) => {
                if let Some(uri) = o.get("$ref").and_then(Json::as_str).map(|r| r.split('#').next().unwrap_or("")) {
                    if !uri.is_empty() {
                        pending.push(uri.into())
                    }
                }
                o.values().for_each(|v| refs(v, pending))
            }
            _ => {}
        }
    }
    let mut reached = BTreeSet::new();
    while let Some(id) = pending.pop() {
        if reached.insert(id.clone()) {
            refs(docs.get(&id).ok_or_else(|| format!("the image needs schema {id}, which this runtime doesn't ship"))?, &mut pending)
        }
    }
    let mut ids: Vec<String> = reached.into_iter().collect();
    ids.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    Ok(sha256(serde_json::to_string(&ids).expect("strings serialise").as_bytes()))
}

pub(crate) fn sha256(bytes: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
        0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
        0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
        0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
        0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
        0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
        0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let mut data = bytes.to_vec();
    data.push(0x80);
    while data.len() % 64 != 56 {
        data.push(0)
    }
    data.extend_from_slice(&((bytes.len() as u64) * 8).to_be_bytes());
    for chunk in data.chunks_exact(64) {
        let mut w = [0u32; 64];
        for (i, b) in chunk.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        }
        for i in 16..64 {
            let a = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let b = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(a).wrapping_add(w[i - 7]).wrapping_add(b);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut z] = h;
        for i in 0..64 {
            let t = z
                .wrapping_add(e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25))
                .wrapping_add((e & f) ^ (!e & g))
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let u = (a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22)).wrapping_add((a & b) ^ (a & c) ^ (b & c));
            (z, g, f, e, d, c, b, a) = (g, f, e, d.wrapping_add(t), c, b, a, t.wrapping_add(u));
        }
        for (v, x) in h.iter_mut().zip([a, b, c, d, e, f, g, z]) {
            *v = v.wrapping_add(x);
        }
    }
    h.iter().map(|v| format!("{v:08x}")).collect()
}

#[cfg(test)]
mod tests {
    #[test]
    fn standard_hash_vectors() {
        assert_eq!(super::sha256(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        assert_eq!(super::sha256(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}

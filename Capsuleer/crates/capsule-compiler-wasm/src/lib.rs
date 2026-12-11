// trace: BRN-0007 REQ-0024 ARC-0009 ARC-0014 IMP-0010 BRN-0025 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0023 BRN-0024 BRN-0039 BRN-0012 BRN-0038 REQ-0025
//! The capsule compiler's check and emit behind a plain C ABI, for the WebAssembly hosts it must run in - a Fork
//! module and the browser (ARC-0014) - with no file system, process or new crate: bytes in, bytes out.
//!
//! A host calls `capc_alloc(len)`, writes a request there, calls `capc_check(ptr, len)` or `capc_emit(ptr, len)`,
//! reads the result buffer that returns, then frees the request with `capc_free(ptr, len)` and the result with
//! `capc_free_result(result)`.
//!
//! The request is one JSON object: `{"schemas": [[file, text], ...], "index": text, "baseline": [[name, text], ...],
//! "inputs": [[name, text], ...], "world_revision": n}`. Each text is a document exactly as written, read with the
//! compiler's own JSON checks; each name is what its refusals cite (capc uses the path). `schemas` is the schema set
//! by file name, `index` is schemas/index.json, and `baseline` is the documents capc reads before its inputs, in its
//! order: the catalogue files (with the shipped setting-catalogue migration), the themes, then the valid examples. `world_revision` defaults to 0.
//!
//! The result buffer is `[length: u32 little-endian][status: u8][payload]`, length counting status and payload.
//! Status 0: accepted - for check the report, for emit the image's bytes, identical to `capc emit`'s file. Status 1:
//! refused - the report. Status 2: the request isn't that object - a UTF-8 message. A report is the JSON line
//! `capc check-batch` prints: `{"refusals": [...], "skipped": [...], "documents": n}`.
//!
//! A client that checks its edits before sending them (ARC-0014) holds the store's world open between checks:
//! `capc_open(ptr, len)` takes `{"schemas", "index", "documents": [[name, text], ...], "person_state": [...],
//! "lasting": [...], "world_revision": n}` - the world's documents as the store reads them, and the stored rows in the
//! form `Session::seed_person_state` and `seed_lasting` take - and builds the session the store builds from the same
//! rows. `capc_try(ptr, len)` takes `{"name", "text"}` and checks that change set against the open world, as the
//! store's change-set reducer does, without changing it. Once the store has saved a change set, `capc_advance(ptr, len)`
//! with the same `{"name", "text"}` checks it again and moves the open world on by it, as the store's session moves:
//! status 0 with the new revision as text, 1 with the report when the open world doesn't accept it (nothing moves; a
//! check-only set never moves it), and 2 when it can't be taken (the open world is then dropped). All return the same
//! result buffer; with no open world they are malformed requests.
use capsule_compiler::{Report, Session};
use std::cell::RefCell;
use serde_json::{json, Value};

pub const ACCEPTED: u8 = 0;
pub const REFUSED: u8 = 1;
pub const BAD_REQUEST: u8 = 2;

struct Request {
    schemas: Vec<(String, String)>,
    index: String,
    baseline: Vec<(String, String)>,
    inputs: Vec<(String, String)>,
    world_revision: u64,
}

fn pairs(v: &Value, field: &str) -> Result<Vec<(String, String)>, String> {
    let bad = || format!("{field} must be a list of [name, text] pairs");
    v[field]
        .as_array()
        .ok_or_else(bad)?
        .iter()
        .map(|p| match p.as_array().map(Vec::as_slice) {
            Some([Value::String(name), Value::String(text)]) => Ok((name.clone(), text.clone())),
            _ => Err(bad()),
        })
        .collect()
}

fn request(bytes: &[u8]) -> Result<Request, String> {
    let v: Value = serde_json::from_slice(bytes).map_err(|e| format!("the request isn't JSON: {e}"))?;
    if !v.is_object() {
        return Err("the request must be a JSON object".into());
    }
    let world_revision = match v.get("world_revision") {
        None => 0,
        // As capc's --world-revision: a whole number no larger than JavaScript's safe integers.
        Some(n) => n.as_u64().filter(|n| *n <= 9_007_199_254_740_991).ok_or("world_revision must be a whole number from 0 to 2^53 - 1")?,
    };
    Ok(Request {
        schemas: pairs(&v, "schemas")?,
        index: v["index"].as_str().ok_or("index must be schemas/index.json's text")?.to_string(),
        baseline: pairs(&v, "baseline")?,
        inputs: pairs(&v, "inputs")?,
        world_revision,
    })
}

fn borrowed(pairs: &[(String, String)]) -> Vec<(&str, &str)> {
    pairs.iter().map(|(name, text)| (name.as_str(), text.as_str())).collect()
}

fn session(r: &Request) -> Session {
    Session::from_documents(&borrowed(&r.schemas), &r.index, &borrowed(&r.baseline))
}

/// The report as `capc check-batch` prints it.
pub fn report(r: &Report) -> Vec<u8> {
    let refusals: Vec<Value> = r.refusals.iter().map(|d| d.json()).collect();
    serde_json::to_vec(&json!({"refusals": refusals, "skipped": r.skipped, "documents": r.documents})).expect("a report serialises")
}

/// check for a request's bytes: (status, payload).
pub fn check(bytes: &[u8]) -> (u8, Vec<u8>) {
    match request(bytes) {
        Ok(r) => {
            let outcome = session(&r).check_documents(&borrowed(&r.inputs), r.world_revision);
            (if outcome.accepted() { ACCEPTED } else { REFUSED }, report(&outcome))
        }
        Err(e) => (BAD_REQUEST, e.into_bytes()),
    }
}

/// emit for a request's bytes: (status, payload), the payload the image's bytes when accepted.
pub fn emit(bytes: &[u8]) -> (u8, Vec<u8>) {
    match request(bytes) {
        Ok(r) => match session(&r).emit_documents(&borrowed(&r.inputs), r.world_revision) {
            Ok(image) => (ACCEPTED, image),
            Err(outcome) => (REFUSED, report(&outcome)),
        },
        Err(e) => (BAD_REQUEST, e.into_bytes()),
    }
}

thread_local! {
    /// The open world and its revision: one per module instance, replaced by each capc_open.
    static HELD: RefCell<Option<(u64, Session)>> = const { RefCell::new(None) };
}

fn object(bytes: &[u8]) -> Result<Value, String> {
    let v: Value = serde_json::from_slice(bytes).map_err(|e| format!("the request isn't JSON: {e}"))?;
    if v.is_object() { Ok(v) } else { Err("the request must be a JSON object".into()) }
}

fn rows(v: &Value, field: &str) -> Result<Vec<Value>, String> {
    v[field].as_array().cloned().ok_or_else(|| format!("{field} must be a list of stored rows"))
}

/// open for a request's bytes: builds and holds the world, as the store builds its session from stored rows - the
/// documents checked as one world, then its person state and lasting values held. A refusal holds nothing.
pub fn open(bytes: &[u8]) -> (u8, Vec<u8>) {
    HELD.with_borrow_mut(|held| *held = None);
    let parsed = object(bytes).and_then(|v| {
        let revision = match v.get("world_revision") {
            Some(n) => n.as_u64().filter(|n| *n <= 9_007_199_254_740_991).ok_or("world_revision must be a whole number from 0 to 2^53 - 1")?,
            None => return Err("world_revision must be the open world's revision".into()),
        };
        let index = v["index"].as_str().ok_or("index must be schemas/index.json's text")?.to_string();
        Ok((pairs(&v, "schemas")?, index, pairs(&v, "documents")?, rows(&v, "person_state")?, rows(&v, "lasting")?, revision))
    });
    let (schemas, index, documents, person_state, lasting, revision) = match parsed {
        Ok(parts) => parts,
        Err(e) => return (BAD_REQUEST, e.into_bytes()),
    };
    let mut session = Session::from_documents(&borrowed(&schemas), &index, &borrowed(&documents));
    let checked = session.check_documents(&[], revision);
    if !checked.accepted() { return (REFUSED, report(&checked)); }
    for seeded in [session.seed_person_state(&person_state, revision), session.seed_lasting(&lasting, revision)] {
        if !seeded.accepted() { return (REFUSED, report(&seeded)); }
    }
    HELD.with_borrow_mut(|held| *held = Some((revision, session)));
    (ACCEPTED, report(&checked))
}

fn named_change(bytes: &[u8]) -> Result<(String, String), String> {
    object(bytes).and_then(|v| match (v["name"].as_str(), v["text"].as_str()) {
        (Some(name), Some(text)) => Ok((name.to_string(), text.to_string())),
        _ => Err("name and text must be the change set's name and its text".to_string()),
    })
}

/// try for a request's bytes: the open world's verdict on one change set; the world is left as it was.
pub fn try_change_set(bytes: &[u8]) -> (u8, Vec<u8>) {
    let (name, text) = match named_change(bytes) {
        Ok(pair) => pair,
        Err(e) => return (BAD_REQUEST, e.into_bytes()),
    };
    HELD.with_borrow_mut(|held| match held {
        None => (BAD_REQUEST, b"no world is open; call capc_open first".to_vec()),
        Some((revision, session)) => {
            let (outcome, _) = session.check_change_set(&name, &text, *revision);
            (if outcome.accepted() { ACCEPTED } else { REFUSED }, report(&outcome))
        }
    })
}

/// advance for a request's bytes: the open world takes a change set the store saved; (status, payload) as above.
pub fn advance(bytes: &[u8]) -> (u8, Vec<u8>) {
    let (name, text) = match named_change(bytes) {
        Ok(pair) => pair,
        Err(e) => return (BAD_REQUEST, e.into_bytes()),
    };
    HELD.with_borrow_mut(|held| {
        let Some((revision, session)) = held.as_mut() else { return (BAD_REQUEST, b"no world is open; call capc_open first".to_vec()) };
        let (outcome, accepted) = session.check_change_set(&name, &text, *revision);
        let Some(change) = accepted else { return (REFUSED, report(&outcome)) };
        match session.advance(change) {
            Ok(next) => { *revision = next; (ACCEPTED, next.to_string().into_bytes()) }
            Err(e) => { *held = None; (BAD_REQUEST, e.into_bytes()) }
        }
    })
}

/// The result buffer for a host: [length][status][payload], owned until capc_free_result.
fn result((status, payload): (u8, Vec<u8>)) -> *mut u8 {
    let (status, payload) = match u32::try_from(payload.len() + 1) {
        Ok(_) => (status, payload),
        Err(_) => (BAD_REQUEST, b"the result is larger than a 32-bit length can describe".to_vec()),
    };
    let mut out = Vec::with_capacity(payload.len() + 5);
    out.extend_from_slice(&(payload.len() as u32 + 1).to_le_bytes());
    out.push(status);
    out.extend_from_slice(&payload);
    Box::into_raw(out.into_boxed_slice()) as *mut u8
}

/// Reserves `len` bytes for a request.
#[no_mangle]
pub extern "C" fn capc_alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len);
    let ptr = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    ptr
}

/// Frees a request capc_alloc reserved.
///
/// # Safety
/// `ptr` and `len` must be exactly a capc_alloc result and the length passed to it, freed once.
#[no_mangle]
pub unsafe extern "C" fn capc_free(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len))
}

/// Checks the world a request describes; returns a result buffer.
///
/// # Safety
/// `ptr` must point at `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn capc_check(ptr: *const u8, len: usize) -> *mut u8 {
    result(check(std::slice::from_raw_parts(ptr, len)))
}

/// Checks the world a request describes and, when it passes, emits its image; returns a result buffer.
///
/// # Safety
/// `ptr` must point at `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn capc_emit(ptr: *const u8, len: usize) -> *mut u8 {
    result(emit(std::slice::from_raw_parts(ptr, len)))
}

/// Opens the world a request describes for capc_try; returns a result buffer.
///
/// # Safety
/// `ptr` must point at `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn capc_open(ptr: *const u8, len: usize) -> *mut u8 {
    result(open(std::slice::from_raw_parts(ptr, len)))
}

/// Checks one change set against the open world; returns a result buffer.
///
/// # Safety
/// `ptr` must point at `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn capc_try(ptr: *const u8, len: usize) -> *mut u8 {
    result(try_change_set(std::slice::from_raw_parts(ptr, len)))
}

/// Moves the open world on by a change set the store saved; returns a result buffer.
///
/// # Safety
/// `ptr` must point at `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn capc_advance(ptr: *const u8, len: usize) -> *mut u8 {
    result(advance(std::slice::from_raw_parts(ptr, len)))
}

/// Frees a result buffer capc_check, capc_emit, capc_open, capc_try or capc_advance returned.
///
/// # Safety
/// `ptr` must be such a result, freed once.
#[no_mangle]
pub unsafe extern "C" fn capc_free_result(ptr: *mut u8) {
    let len = u32::from_le_bytes([*ptr, *ptr.add(1), *ptr.add(2), *ptr.add(3)]) as usize + 4;
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)))
}

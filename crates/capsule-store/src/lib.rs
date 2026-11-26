// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010
// trace: BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0022 BRN-0026 BRN-0028 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022
// trace: REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
//! S4's table-backed write path. The compiler alone decides whether a change set is sound.
use capsule_compiler::{Report, Session, StateBinding};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use serde::{Deserialize, Serialize};

pub mod embedded { include!(concat!(env!("OUT_DIR"), "/embedded.rs")); }
#[cfg(target_arch = "wasm32")]
mod abi;
pub mod snapshot;
pub mod native;
pub mod branch;
pub use branch::*;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Document {
    pub ordinal: u64,
    pub name: String,
    pub template: String,
    pub active: bool,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Capsule {
    pub id: String,
    pub document: u64,
    pub slot: u32,
    pub standalone: bool,
    pub body: String,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TextEntry {
    pub id: String,
    pub document: u64,
    pub locale: String,
    pub key: String,
    pub value: String,
}
/// One stored setting value per address. The body is its whole setting-value document, kept in its own source
/// document like a standalone capsule, so a full check of the materialized world sees it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SettingValue {
    pub id: String,
    pub document: u64,
    pub capsule: String,
    pub setting: String,
    pub scope: String,
    pub person: Option<String>,
    pub locale: Option<String>,
    pub revision: u64,
    pub body: String,
}
/// One stored person-lifetime state value per capsule, field and profile (ticket 1643), written only from an accepted
/// change set's `state` entries and removed by its `state_reset` entries. The id is the address as the compiler keys
/// it; value is the value's JSON text. State isn't a source document: a session rebuilt from documents is seeded
/// with these rows.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PersonState {
    pub id: String,
    pub profile: String,
    pub capsule: String,
    pub field: String,
    pub revision: u64,
    pub value: String,
}
/// One stored person- or world-lifetime variable value (decision variable_lifetimes), per variable, machine instance and
/// profile, written only from an accepted change set's `lasting` entries and removed by its `lasting_reset` entries. The
/// id is the address as the compiler keys it; instance and profile are empty when the value has none (a world value has
/// no profile); value is the value's JSON text. The host gives these to the runtime when it opens a session.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LastingValue {
    pub id: String,
    pub profile: String,
    pub variable: String,
    pub instance: String,
    pub revision: u64,
    pub value: String,
}
/// Content history (REQ-0045, ticket 2759): every accepted change set and every core adoption, kept whole with its maker
/// (made_by's JSON text) at the world revision it made and the time it was saved, in the same transaction as its rows.
/// Never rewritten or deleted. Clients read it only through `history`, which never returns a change set's text.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChangeSetLog {
    pub revision: u64,
    pub name: String,
    pub made_by: String,
    pub saved_ms: u64,
    pub change_set: String,
}
/// Who made a logged change set, as its made_by names them.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Maker { pub kind: String, pub id: String }
impl Maker {
    pub fn person(id: &str) -> Self { Maker { kind: "person".into(), id: id.into() } }
    pub fn agent(id: &str) -> Self { Maker { kind: "agent".into(), id: id.into() } }
}
/// How many entries of each kind a logged change set holds: text counts its keys across locales, state its state and
/// state_reset entries.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct ChangeCounts { pub put: u64, pub delete: u64, pub set: u64, pub reset: u64, pub text: u64, pub state: u64, pub themes: u64, pub catalogues: u64, pub types: u64 }
/// One history entry as clients read it: a summary of a logged change set, never its text, since a change set can carry
/// another person's personal values (REQ-0022).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct HistoryEntry { pub revision: u64, pub name: String, pub made_by: Maker, pub saved_ms: u64, pub intent: String, pub counts: ChangeCounts }
/// The last successfully emitted image. Its revision belongs to the world snapshot, not the image format.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AppImage {
    pub singleton: u8,
    pub revision: u64,
    pub image: String,
}
/// The only public table: revision metadata for subscriptions, never a world or profile payload.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WorldRevision {
    pub singleton: u8,
    pub world_revision: u64,
    pub image_revision: Option<u64>,
    /// The revision whose emit last changed the image's text (#1118). A change set that leaves the image as it was, such
    /// as one that only stores values, still raises image_revision, so a reader waiting for the image of the newest
    /// revision sees it, but leaves this as it was, so a reader holding the image doesn't read all of it again. Absent
    /// from a store from before it, and from a world with no image yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_changed: Option<u64>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct World {
    pub singleton: u8,
    pub revision: u64,
    pub next_document: u64,
    pub ready: bool,
    pub catalogues: String,
    pub documents: u64,
    pub checkpoint_pending: bool,
    pub image_pending: bool,
    pub trials: Vec<u64>,
    pub load_next: u64,
    pub load_total: u64,
}
impl Default for World {
    fn default() -> Self { Self { singleton: 0, revision: 0, next_document: 0, ready: false, catalogues: String::new(), documents: 0, checkpoint_pending: false, image_pending: false, trials: vec![], load_next:0, load_total:0 } }
}
/// Live-state history (goal 24e, REQ-0045): one record of a capsule's resolved state, box and signals as one profile saw
/// it, for a capsule that profile turned state.history on for, kept for the person (state.history_keep person, count or
/// span; session and device histories stay in the app, as decision variable_lifetimes keeps those lifetimes). seq is the
/// store's order and time_ms the transaction's time. state, bounds and signals are JSON text. held_ms is the last time the
/// app recorded this same state again (a record equal to the last moves it on, so the history covers up to then), and
/// span_ms the span retention it was kept under, 0 for none, so a span lets times go at read time too. A record is a dated
/// observation, read only to answer what held then (live_history_as_of) and never to draw now; only its profile reads it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LiveRecord {
    pub seq: u64,
    pub profile: String,
    pub capsule: String,
    pub time_ms: u64,
    pub state: String,
    pub bounds: String,
    pub signals: String,
    pub held_ms: u64,
    pub span_ms: u64,
}
/// A command's effect waiting for approval (goal 25c, REQ-0048): an effect that leaves the shell, from a command one
/// profile saved as the change set at `revision`. ports is the effect's port values as JSON text. state is awaiting until
/// the person settles it: done once approved and run, failed (with its reason) when it ran and failed, refused when they
/// denied it; one still awaiting after expires_ms (made_ms plus the effect's request lifetime) reads as expired, ended at
/// expires_ms. ended_ms is when it was settled, 0 while it awaits. Only its profile reads or settles it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct EffectRequest {
    pub id: u64,
    pub profile: String,
    pub revision: u64,
    pub effect: String,
    pub ports: String,
    pub state: String,
    pub made_ms: u64,
    pub expires_ms: u64,
    pub ended_ms: u64,
    pub reason: String,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CheckedState {
    pub singleton: u8,
    pub store_lock: String,
    #[serde(with = "base64")]
    pub bytes: Vec<u8>,
}
/// The store's own audit (goal 26, ARC-0014): after commits a scheduled job checks the whole materialised world again,
/// one dependency-complete batch per run, so no run holds the whole check. A newer revision restarts it. status is
/// running, passed or failed; batch is the next batch to check and batches the plan's count; refusals is the compiler's
/// report, or why the world could not be read, when it failed. started_ms and finished_ms are transaction times.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct StoreAudit {
    pub singleton: u8,
    pub revision: u64,
    pub status: String,
    pub batch: u64,
    pub batches: u64,
    pub refusals: String,
    pub started_ms: u64,
    pub finished_ms: u64,
}
/// The audit's checked prefix between runs, as the load keeps its own: the saved session and its catalogue identity.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AuditState {
    pub singleton: u8,
    pub catalogues: String,
    #[serde(with = "base64")]
    pub bytes: Vec<u8>,
}
/// Saved session bytes travel to and from the Convex functions as base64 text (RFC 4648, padded).
pub mod base64 {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    pub fn encode(bytes: &[u8]) -> String {
        let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
        for chunk in bytes.chunks(3) {
            let n = (u32::from(chunk[0]) << 16) | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8) | u32::from(*chunk.get(2).unwrap_or(&0));
            for (i, shift) in [18, 12, 6, 0].into_iter().enumerate() {
                out.push(if i <= chunk.len() { ALPHABET[(n >> shift) as usize & 63] as char } else { '=' });
            }
        }
        out
    }
    pub fn decode(text: &str) -> Result<Vec<u8>, String> {
        let bytes = text.as_bytes();
        if bytes.len() % 4 != 0 { return Err("base64 text is not a whole number of quads".into()); }
        let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
        for (q, quad) in bytes.chunks(4).enumerate() {
            let last = q + 1 == bytes.len() / 4;
            let pad = quad.iter().rev().take_while(|b| **b == b'=').count();
            if pad > 2 || (pad > 0 && !last) { return Err("base64 padding is misplaced".into()); }
            let mut n = 0u32;
            for &b in &quad[..4 - pad] {
                let v = ALPHABET.iter().position(|a| *a == b).ok_or("base64 text holds a character outside its alphabet")?;
                n = (n << 6) | v as u32;
            }
            n <<= 6 * pad as u32;
            out.extend_from_slice(&n.to_be_bytes()[1..4 - pad]);
        }
        Ok(out)
    }
    pub fn serialize<S: serde::Serializer>(bytes: &[u8], s: S) -> Result<S::Ok, S::Error> { s.serialize_str(&encode(bytes)) }
    pub fn deserialize<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        let text: String = serde::Deserialize::deserialize(d)?;
        decode(&text).map_err(serde::de::Error::custom)
    }
    #[cfg(test)]
    mod tests {
        #[test]
        fn round_trips_every_length() {
            for len in 0..300usize {
                let bytes: Vec<u8> = (0..len).map(|i| (i * 37 + len) as u8).collect();
                assert_eq!(super::decode(&super::encode(&bytes)).unwrap(), bytes);
            }
            assert_eq!(super::encode(b"Man"), "TWFu");
            assert_eq!(super::encode(b"Ma"), "TWE=");
            assert!(super::decode("TW=u").is_err());
        }
    }
}
/// Only database rows are copied for native transaction snapshots; a copied store restores its own session.
#[derive(Default)]
pub struct SessionCache(Option<(u64, Session)>);
impl Clone for SessionCache { fn clone(&self) -> Self { Self::default() } }
impl std::fmt::Debug for SessionCache {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { f.debug_tuple("SessionCache").field(&self.revision()).finish() }
}
impl PartialEq for SessionCache { fn eq(&self, _: &Self) -> bool { true } }
impl SessionCache {
    pub fn revision(&self) -> Option<u64> { self.0.as_ref().map(|(revision,_)| *revision) }
}
fn store_lock() -> String { include_str!("../../../Cargo.lock").replace("\r\n", "\n") }
fn expected_binding(world: &World) -> StateBinding {
    // Schema and compiler identities come from this binary; catalogue identity is the trusted world record,
    // never metadata extracted from the saved blob. Change sets cannot edit schema documents; one with types
    // (ticket 2608) or catalogues (ticket 2649) edits catalogue documents, and its save commits their new identity
    // in this record.
    static ENVIRONMENT: std::sync::OnceLock<StateBinding> = std::sync::OnceLock::new();
    let mut binding = ENVIRONMENT.get_or_init(|| Session::from_documents(embedded::SCHEMAS, embedded::INDEX, embedded::BASELINE).state_binding(0)).clone();
    binding.world_revision = world.revision;
    binding.catalogues = world.catalogues.clone();
    binding
}
fn checkpoint(session: &Session, revision: u64) -> Result<CheckedState,String> {
    Ok(CheckedState { singleton:0, store_lock:store_lock(), bytes:session.save_state(revision)? })
}
#[derive(Clone, Default, Serialize)]
pub struct Rows { pub documents: Vec<Document>, pub capsules: Vec<Capsule>, pub text: Vec<TextEntry>, pub settings: Vec<SettingValue> }
#[derive(Clone, Default, Serialize)]
pub struct Patch {
    pub rows: Rows,
    pub delete_documents: Vec<u64>,
    pub delete_capsules: Vec<String>,
    pub delete_settings: Vec<String>,
    pub states: Vec<PersonState>,
    pub delete_states: Vec<String>,
    pub lasting: Vec<LastingValue>,
    pub delete_lasting: Vec<String>,
    pub world: World,
    pub checkpoint: Option<CheckedState>,
    pub image: Option<AppImage>,
    pub notification: Option<WorldRevision>,
    /// The change set log entry this revision adds; its revision must be new.
    pub log: Option<ChangeSetLog>,
    /// The effect requests a saved command adds (goal 25c), each given the store's next id.
    pub requests: Vec<EffectRequest>,
}
/// commit must be one transaction, including the world revision, or leave all rows unchanged on error.
pub trait Backend {
    fn world(&self) -> World;
    fn document(&self, ordinal: u64) -> Option<Document>;
    fn rows(&self) -> Rows;
    fn capsule(&self, id: &str) -> Option<Capsule>;
    fn text(&self, id: &str) -> Option<TextEntry>;
    fn setting(&self, id: &str) -> Option<SettingValue>;
    fn settings(&self) -> Vec<SettingValue>;
    /// Every stored person-state row, for seeding a rebuilt session; never a read path.
    fn person_rows(&self) -> Vec<PersonState>;
    /// One profile's stored person-state rows.
    fn profile_rows(&self, profile: &str) -> Vec<PersonState>;
    /// Every stored lasting value, for seeding a rebuilt session; never a read path.
    fn lasting_rows(&self) -> Vec<LastingValue>;
    /// The stored lasting values with this profile; the empty profile holds the world's.
    fn profile_lasting(&self, profile: &str) -> Vec<LastingValue>;
    /// Whether an active source document has this name.
    fn document_named(&self, name: &str) -> bool;
    /// The active source document with this name, for a type a change set revises in place (ticket 2608).
    fn named_document(&self, name: &str) -> Option<Document>;
    /// The setting catalogue version this build ships, the only one a change set may save (ticket 2649). A test
    /// backend may play another build's.
    fn ships_catalogue_version(&self) -> u64 { shipped_catalogue_version() }
    /// What this build released as setting catalogue `version`, the only content a catalogue step to it may save. A test
    /// backend playing another build's version plays its release too.
    fn released_catalogue(&self, version: u64) -> Option<ReleasedCatalogue> { released_catalogue(version) }
    fn checkpoint(&self) -> Option<CheckedState>;
    fn image(&self) -> Option<AppImage>;
    fn notification(&self) -> Option<WorldRevision>;
    /// Every change set log entry, for the history read path.
    fn log(&self) -> Vec<ChangeSetLog>;
    /// The transaction's time in ms since 1970: the module's timestamp.
    fn now_ms(&self) -> u64;
    fn take_cache(&mut self) -> SessionCache;
    fn put_cache(&mut self, cache: SessionCache);
    fn commit(&mut self, patch: Patch) -> Result<(), String>;
    /// One profile's live-state records, in seq order (goal 24e).
    fn live_rows(&self, profile: &str) -> Vec<LiveRecord>;
    /// Adds one live-state record, its seq the store's next, and drops the records `drop` names, in one transaction.
    /// Returns the new record's seq.
    fn record_live(&mut self, row: LiveRecord, drop: &[u64]) -> Result<u64, String>;
    /// Replaces the live-state record with `row`'s seq by `row`, and drops the records `drop` names, in one transaction.
    fn update_live(&mut self, row: LiveRecord, drop: &[u64]) -> Result<(), String>;
    /// The store audit's report (goal 26).
    fn audit(&self) -> Option<StoreAudit>;
    /// The checked prefix the audit carries to its next batch.
    fn audit_state(&self) -> Option<AuditState>;
    /// Replaces the audit's report and its carried prefix (None clears it) in one transaction; with `more`, schedules
    /// the next run.
    fn commit_audit(&mut self, audit: StoreAudit, state: Option<AuditState>, more: bool) -> Result<(), String>;
    /// One profile's effect requests, in id order (goal 25c).
    fn requests(&self, profile: &str) -> Vec<EffectRequest>;
    /// Replaces the effect request with `row`'s id by `row`.
    fn settle(&mut self, row: EffectRequest) -> Result<(), String>;
    /// Adds effect requests a run asked for (goal 28e), each given the store's next id, in one transaction. Returns the
    /// ids given, in order.
    fn add_requests(&mut self, rows: Vec<EffectRequest>) -> Result<Vec<u64>, String>;
    /// Every open branch of the world (REQ-0015), in id order.
    fn branches(&self) -> Vec<Branch>;
    /// The last branch id given, as the module's auto_inc gives them.
    fn branch_seq(&self) -> u64;
    /// Keeps a branch: a new one (its id the next after branch_seq, which moves on to it) or a replacement by id.
    fn put_branch(&mut self, row: Branch) -> Result<(), String>;
    /// Drops the branch with this id.
    fn drop_branch(&mut self, id: u64) -> Result<(), String>;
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
/// The version of capsuleer-schemas/catalogue/settings.json, embedded here as capsule-runtime compiles it in. The runtime
/// refuses an image built against any other setting catalogue version (R_CATALOGUE), so a store saves only this one.
pub fn shipped_catalogue_version() -> u64 {
    static VERSION: std::sync::OnceLock<u64> = std::sync::OnceLock::new();
    *VERSION.get_or_init(|| {
        let (_, text) = embedded::BASELINE.iter().find(|(name, _)| name.replace('\\', "/").ends_with("capsuleer-schemas/catalogue/settings.json"))
            .expect("the shipped setting catalogue is embedded");
        serde_json::from_str::<Value>(text).ok().and_then(|catalogue| catalogue["version"].as_u64()).expect("the shipped setting catalogue has a version")
    })
}
/// A platform limit's default in the setting catalogue this build ships (a setting whose definition has limit, setting
/// catalogue 15), for a size bound that names it (REQ-0010).
fn shipped_limit_default(id: &str) -> Option<i64> {
    let shipped = released_catalogue(shipped_catalogue_version())?;
    list(&shipped.catalogue["settings"]).iter().find(|d| d["id"] == id && d["limit"].is_object())?["default"].as_i64()
}
/// What the core adoption moves (REQ-0010 step 4): the stored system limit rows it deletes, the capsules that take
/// their values (platform.settings and any capsule a row was for), and a new platform.settings's documents and text.
struct LimitMoves { deleted: Vec<SettingValue>, capsules: Vec<Capsule>, rows: Rows }
fn limit_moves(world: &World, rows: &Rows) -> Result<LimitMoves, String> {
    const PLATFORM: &str = "platform.settings";
    let mut deleted: Vec<SettingValue> = rows.settings.iter()
        .filter(|row| row.scope == "system" && shipped_limit_default(&row.setting).is_some()).cloned().collect();
    deleted.sort_by(|a, b| (&a.capsule, &a.setting, a.revision).cmp(&(&b.capsule, &b.setting, b.revision)));
    let mut out = LimitMoves { deleted: vec![], capsules: vec![], rows: Rows::default() };
    if deleted.is_empty() { return Ok(out); }
    // The newest value per capsule and setting.
    let mut newest: BTreeMap<(String, String), Value> = BTreeMap::new();
    for row in &deleted {
        let body: Value = serde_json::from_str(&row.body).map_err(|e| format!("setting value {}: {e}", row.id))?;
        newest.insert((row.capsule.clone(), row.setting.clone()), body["value"].clone());
    }
    let mut bodies: BTreeMap<String, (Capsule, Value)> = BTreeMap::new();
    for ((capsule, setting), value) in newest {
        let target = if capsule == "*" { PLATFORM.to_string() } else { capsule };
        if !bodies.contains_key(&target) {
            let held = rows.capsules.iter().find(|c| c.id == target).cloned();
            let (row, body) = match held {
                Some(row) => {
                    let mut body: Value = serde_json::from_str(&row.body).map_err(|e| e.to_string())?;
                    body["revision"] = json!(body["revision"].as_u64().unwrap_or(0) + 1);
                    (row, body)
                }
                None if target == PLATFORM => {
                    // The world lacks platform.settings: it comes from packages/platform, with the text it names that the
                    // world's text lacks, each file a document of its own.
                    let mut next = world.next_document;
                    let mut new = Rows::default();
                    for (name, text) in embedded::PLATFORM_PACKAGE {
                        split(next, (*name).to_string(), (*text).to_string(), &mut new)?;
                        next += 1;
                    }
                    new.text.retain(|t| !rows.text.iter().any(|held| held.id == t.id));
                    let row = new.capsules.iter().find(|c| c.id == PLATFORM).cloned().ok_or("packages/platform holds no platform.settings")?;
                    let body: Value = serde_json::from_str(&row.body).map_err(|e| e.to_string())?;
                    out.rows.documents.extend(new.documents);
                    out.rows.text.extend(new.text);
                    (row, body)
                }
                // A row for a capsule the world no longer holds moves nowhere; it only goes.
                None => continue,
            };
            bodies.insert(target.clone(), (row, body));
        }
        let (_, body) = bodies.get_mut(&target).expect("inserted above");
        let own = body["values"][&setting].as_i64();
        let combined = match (own, value.as_i64()) {
            (Some(own), Some(given)) if setting == "logic.min_period_ms" => json!(own.max(given)),
            (Some(own), Some(given)) if target != PLATFORM => json!(own.min(given)),
            _ => value,
        };
        if !body["values"].is_object() { body["values"] = json!({}); }
        body["values"][&setting] = combined;
    }
    out.capsules = bodies.into_values().map(|(mut row, body)| { row.body = body.to_string(); row }).collect();
    out.deleted = deleted;
    Ok(out)
}
/// The world's value of a platform limit (REQ-0010 step 4, ARC-0007 point 5): platform.settings's own value in the
/// store, else the shipped catalogue's default. None when the id names no limit.
pub fn world_limit(store: &impl Backend, id: &str) -> Option<i64> {
    let default = shipped_limit_default(id)?;
    let held = store.capsule("platform.settings").and_then(|c| serde_json::from_str::<Value>(&c.body).ok())
        .and_then(|c| c["values"][id].as_i64());
    Some(held.unwrap_or(default))
}
/// The setting catalogue versions released before the one this build ships, as the embedded
/// capsuleer-schemas/catalogue/setting-ledger.json records them. A store more than one version behind steps through each
/// in turn (scripts/dev_store.py's refresh, one checked set per version), so it saves these too on its way to the
/// shipped version.
pub fn released_catalogue_versions() -> &'static [u64] {
    static VERSIONS: std::sync::OnceLock<Vec<u64>> = std::sync::OnceLock::new();
    VERSIONS.get_or_init(|| {
        let (_, text) = embedded::BASELINE.iter().find(|(name, _)| name.replace('\\', "/").ends_with("capsuleer-schemas/catalogue/setting-ledger.json"))
            .expect("the shipped setting ledger is embedded");
        let ledger: Value = serde_json::from_str(text).expect("the shipped setting ledger is JSON");
        list(&ledger["versions"]).iter().filter_map(|record| record["version"].as_u64()).collect()
    })
}
/// A setting catalogue as this build released it: the catalogue, and the migration that steps to it when one ships.
#[derive(Clone, Debug, PartialEq)]
pub struct ReleasedCatalogue { pub catalogue: Value, pub migration: Option<Value> }
/// Setting catalogue `version` as this build released it: capsuleer-schemas/catalogue/settings.json for the version it
/// ships, catalogue/releases/settings-<version>.json for one released before (the files scripts/dev_store.py's refresh
/// steps a store through), with catalogue/setting-migration-<version>.json; None when it holds no such release.
pub fn released_catalogue(version: u64) -> Option<ReleasedCatalogue> {
    let find = |files: &[(&str, &'static str)], suffix: &str| files.iter().find(|(name, _)| name.replace('\\', "/").ends_with(suffix))
        .and_then(|(_, text)| serde_json::from_str::<Value>(text).ok());
    let catalogue = if version == shipped_catalogue_version() { find(embedded::BASELINE, "capsuleer-schemas/catalogue/settings.json") }
        else { find(embedded::RELEASES, &format!("settings-{version}.json")) }.filter(|c| c["version"].as_u64() == Some(version))?;
    let migration = find(embedded::BASELINE, &format!("capsuleer-schemas/catalogue/setting-migration-{version}.json"));
    Some(ReleasedCatalogue { catalogue, migration })
}
/// The themes CAS ships, capsuleer-schemas/themes/, which every person shares.
fn shipped_themes() -> &'static [Value] {
    static THEMES: std::sync::OnceLock<Vec<Value>> = std::sync::OnceLock::new();
    THEMES.get_or_init(|| embedded::BASELINE.iter().filter(|(n, _)| n.replace('\\', "/").contains("capsuleer-schemas/themes/"))
        .map(|(_, text)| serde_json::from_str::<Value>(text).expect("a shipped theme is JSON"))
        .filter(|theme| theme["schema"] == "capsuleer/theme@1").collect())
}
/// How a catalogue a step would save differs from the one released, or None when it is the release: the same fields and
/// the same settings, compared as parsed JSON by id, since a step appends what it adds and revises in place. A setting the
/// store held before the step (not one of `added`) keeps its held since, which no step can change: a store loaded while
/// version 1 still listed settings that release 2 dates since 2 steps to the release as the refresh sends it.
fn catalogue_difference(saved: &Value, released: &Value, added: &[&str]) -> Option<String> {
    let fields = |c: &Value| c.as_object().map(|o| o.iter().filter(|(k, _)| *k != "settings").map(|(k, v)| (k.clone(), v.clone())).collect::<BTreeMap<_, _>>());
    if fields(saved) != fields(released) { return Some("its fields other than settings differ".into()); }
    let by_id = |c: &Value| -> Result<BTreeMap<String, Value>, String> {
        let mut settings = BTreeMap::new();
        for s in list(&c["settings"]) {
            let id = s["id"].as_str().ok_or("a setting has no id")?;
            if settings.insert(id.to_string(), s.clone()).is_some() { return Err(format!("it holds {id} twice")); }
        }
        Ok(settings)
    };
    let (saved, released) = match (by_id(saved), by_id(released)) { (Ok(s), Ok(r)) => (s, r), (Err(e), _) | (_, Err(e)) => return Some(e) };
    let missing: Vec<&str> = released.keys().filter(|id| !saved.contains_key(*id)).map(String::as_str).collect();
    let extra: Vec<&str> = saved.keys().filter(|id| !released.contains_key(*id)).map(String::as_str).collect();
    let differs = |id: &str, s: &Value, r: &Value| {
        if added.contains(&id) { return r != s; }
        let mut r = r.clone();
        r["since"] = s["since"].clone();
        &r != s
    };
    let changed: Vec<&str> = saved.iter().filter(|(id, s)| released.get(*id).is_some_and(|r| differs(id, s, r))).map(|(id, _)| id.as_str()).collect();
    let mut parts = vec![];
    if !missing.is_empty() { parts.push(format!("it lacks {}", missing.join(", "))); }
    if !extra.is_empty() { parts.push(format!("it holds {}, which the release lacks", extra.join(", "))); }
    if !changed.is_empty() { parts.push(format!("its {} {} from the release", changed.join(", "), if changed.len() == 1 { "differs" } else { "differ" })); }
    (!parts.is_empty()).then(|| parts.join("; "))
}
/// The refusal, as a report like the compiler's, of a change set saving what this build didn't ship: a catalogue step
/// whose version this build neither ships nor released on the way (Q3), or whose catalogue or carried migration isn't the
/// one released for that version, whoever sends it (triage 2026-11-08, catalogue stepping); or a theme with the id of
/// one CAS ships but other content, since every person shares it and a new version comes only with a release (triage
/// 2026-11-08, try a theme). The build's refresh sends shipped themes and released steps exactly as shipped.
fn unshipped(store: &impl Backend, session: &Session, name: &str, change: &Value) -> Option<String> {
    let refuse = |code: &'static str, path: String, message: String, fix: &str| {
        let mut error = capsule_compiler::Diagnostic::new(capsule_compiler::Phase::Resolve, code, "", &path, message);
        error.fix = fix.into();
        Some(json!({"refusals":[error.json()],"skipped":[],"documents":store.world().documents}).to_string())
    };
    let ships = store.ships_catalogue_version();
    for (index, entry) in list(&change["catalogues"]).iter().enumerate() {
        let version = entry["version"].as_f64().filter(|f| f.fract() == 0.0 && *f >= 1.0).map(|f| f as u64)
            .filter(|v| *v == ships || (*v < ships && released_catalogue_versions().contains(v)));
        let Some(version) = version else {
            return refuse("R_CATALOGUE_SHIPPED", format!("{name}.catalogues[{index}].version"),
                format!("setting catalogue version {} is neither the version this build ships ({ships}) nor one it released on the way; an image emitted from it would be refused with R_CATALOGUE", entry["version"]),
                "Save the setting catalogue version this build ships, or a version it released on the way; check any other in file mode.");
        };
        let fix = "Send the step the build's refresh sends: the setting catalogue and migration exactly as released.";
        let Some(released) = store.released_catalogue(version) else {
            return refuse("R_CATALOGUE_RELEASED", format!("{name}.catalogues[{index}]"),
                format!("this build holds no setting catalogue released as version {version}, so it can't check the step's content"), fix);
        };
        let saved = match session.catalogue_revision(entry) { Ok(revision) => revision.catalogue.1, Err(error) => return Some(error) };
        let added: Vec<&str> = list(&entry["add"]).iter().filter_map(|s| s["id"].as_str()).collect();
        if let Some(difference) = catalogue_difference(&saved, &released.catalogue, &added) {
            return refuse("R_CATALOGUE_RELEASED", format!("{name}.catalogues[{index}]"),
                format!("the setting catalogue this step saves isn't the one this build released as version {version}: {difference}"), fix);
        }
        if let Some(carried) = entry.get("migration").filter(|m| m.is_object()) {
            if released.migration.as_ref() != Some(carried) {
                return refuse("R_CATALOGUE_RELEASED", format!("{name}.catalogues[{index}].migration"),
                    format!("the migration this step carries isn't the one this build released as version {version}"), fix);
            }
        }
    }
    for (index, theme) in list(&change["themes"]).iter().enumerate() {
        if shipped_themes().iter().any(|shipped| shipped["id"] == theme["id"] && shipped != theme) {
            return refuse("R_THEME_SHIPPED", format!("{name}.themes[{index}].id"),
                format!("theme {} ships with CAS and every person shares it; a change set can't replace it, and a new version of it comes only with a CAS release", theme["id"].as_str().unwrap_or("")),
                "Give the theme an id of its own.");
        }
    }
    None
}
/// A stored value's address, keyed as the compiler's settings check keys it: a person only for a personal value and
/// a locale only for a locale value. Works for a setting-value document and a reset entry alike.
pub fn setting_id(v: &Value) -> String {
    let subject = |scope: &str, field: &str| if v["scope"] == scope { v[field].clone() } else { Value::Null };
    json!([v["capsule"], v["setting"], v["scope"], subject("personal","person"), subject("locale","locale")]).to_string()
}
fn setting_row(v: &Value, document: u64) -> SettingValue {
    let text = |field: &str| v[field].as_str().unwrap_or("").to_string();
    let subject = |scope: &str, field: &str| (v["scope"] == scope).then(|| text(field));
    // The compiler accepts integer spellings such as 1.0; the row keeps the integer.
    SettingValue { id:setting_id(v), document, capsule:text("capsule"), setting:text("setting"), scope:text("scope"),
        person:subject("personal","person"), locale:subject("locale","locale"),
        revision:v["revision"].as_f64().unwrap_or(0.0) as u64, body:v.to_string() }
}
/// The read path: every non-personal value (system, shared, locale and override), plus only the given person's own
/// personal values, optionally narrowed to one capsule. No call returns another person's personal values; a call with
/// no person returns none (REQ-0022).
pub fn setting_values(store: &impl Backend, capsule: Option<&str>, person: Option<&str>) -> Vec<SettingValue> {
    let mut values: Vec<_> = store.settings().into_iter()
        .filter(|v| capsule.is_none_or(|c| v.capsule == c) && (v.scope != "personal" || (person.is_some() && v.person.as_deref() == person)))
        .collect();
    values.sort_by(|a,b| a.id.cmp(&b.id));
    values
}

/// A person-state row's address, keyed as the compiler's held state keys it. Works for a state and a state_reset entry.
pub fn person_state_id(entry: &Value) -> String { json!([entry["capsule"], entry["field"], entry["profile"]]).to_string() }
/// The read path: only the given profile's person-state rows, optionally narrowed to one capsule. A call with no profile
/// returns nothing, so no caller reads another profile's state (REQ-0022).
pub fn person_states(store: &impl Backend, profile: Option<&str>, capsule: Option<&str>) -> Vec<PersonState> {
    let Some(profile) = profile else { return vec![] };
    let mut rows: Vec<_> = store.profile_rows(profile).into_iter()
        .filter(|row| row.profile == profile && capsule.is_none_or(|c| row.capsule == c)).collect();
    rows.sort_by(|a,b| a.id.cmp(&b.id));
    rows
}
/// A lasting value's address, keyed as the compiler's held values key it. Works for a lasting and a lasting_reset entry.
pub fn lasting_id(entry: &Value) -> String { json!([entry["variable"], entry["instance"], entry["profile"]]).to_string() }
/// The read path for lasting values: the world's, and the given profile's own when one is named; never another
/// profile's (REQ-0022).
pub fn lasting_values(store: &impl Backend, profile: Option<&str>) -> Vec<LastingValue> {
    let mut rows = store.profile_lasting("");
    if let Some(profile) = profile.filter(|p| !p.is_empty()) { rows.extend(store.profile_lasting(profile)); }
    rows.retain(|row| row.profile.is_empty() || Some(row.profile.as_str()) == profile);
    rows.sort_by(|a,b| a.id.cmp(&b.id));
    rows
}
/// The stored lasting values in the form Session::seed_lasting takes.
fn seed_lasting_rows(store: &impl Backend) -> Result<Vec<Value>,String> { lasting_seeds(store.lasting_rows()) }
fn lasting_seeds(rows: Vec<LastingValue>) -> Result<Vec<Value>,String> {
    rows.into_iter().map(|row| {
        let value: Value = serde_json::from_str(&row.value).map_err(|e| format!("lasting value {} has no JSON value: {e}", row.id))?;
        let mut seed = json!({"variable":row.variable,"value":value,"revision":row.revision});
        if !row.instance.is_empty() { seed["instance"] = json!(row.instance); }
        if !row.profile.is_empty() { seed["profile"] = json!(row.profile); }
        Ok(seed)
    }).collect()
}
/// Hold the store's person state and lasting values in a session just rebuilt from documents.
fn seed_held(session: &mut Session, store: &impl Backend, revision: u64) -> Result<(),String> {
    let seeded = session.seed_person_state(&seed_rows(store)?, revision);
    if !seeded.accepted() { return Err(report(&seeded)); }
    let seeded = session.seed_lasting(&seed_lasting_rows(store)?, revision);
    if seeded.accepted() { Ok(()) } else { Err(report(&seeded)) }
}
/// The stored rows in the form Session::seed_person_state takes.
fn seed_rows(store: &impl Backend) -> Result<Vec<Value>,String> { person_seeds(store.person_rows()) }
fn person_seeds(rows: Vec<PersonState>) -> Result<Vec<Value>,String> {
    rows.into_iter().map(|row| {
        let value: Value = serde_json::from_str(&row.value).map_err(|e| format!("person state {} has no JSON value: {e}", row.id))?;
        Ok(json!({"capsule":row.capsule,"field":row.field,"profile":row.profile,"value":value,"revision":row.revision}))
    }).collect()
}

/// Whether a logged change set entry, under its field, is the reader's to see (REQ-0022, REQ-0045): another person's
/// personal value or reset, and another profile's person state or lasting value, are not; a world lasting value and every
/// other entry are. With no reader only what belongs to no profile is.
fn readable(field: &str, entry: &Value, person: Option<&str>) -> bool {
    let mine = |owner: &Value| person.is_some() && owner.as_str() == person;
    match field {
        "set" => entry["value"]["scope"] != "personal" || mine(&entry["value"]["person"]),
        "reset" => entry["scope"] != "personal" || mine(&entry["person"]),
        "state" | "state_reset" => mine(&entry["profile"]),
        "lasting" | "lasting_reset" => entry["profile"].as_str().is_none_or(str::is_empty) || mine(&entry["profile"]),
        _ => true,
    }
}
/// A logged change set's counts as `person` may see them - only the entries readable says they may - or none when it holds
/// entries and every one is someone else's, so the reader isn't shown it at all.
fn shown_counts(change: &Value, person: Option<&str>) -> Option<ChangeCounts> {
    let count = |field: &str| list(&change[field]).iter().filter(|entry| readable(field, entry, person)).count() as u64;
    let others = ["set","reset","state","state_reset","lasting","lasting_reset"].iter()
        .any(|field| list(&change[field]).iter().any(|entry| !readable(field, entry, person)));
    let counts = ChangeCounts { put:count("put"), delete:count("delete"), set:count("set"), reset:count("reset"), text:text_keys(change) as u64,
        state:count("state") + count("state_reset") + count("lasting") + count("lasting_reset"), themes:count("themes"), catalogues:count("catalogues"), types:count("types") };
    (!others || counts != ChangeCounts::default()).then_some(counts)
}
/// The read path for content history (ticket 2759, goal 24): at most `limit` logged change sets the reader may see, newest
/// first, each summarised as its revision, name, maker, saved time, intent and the counts of its entries the reader may
/// see. A change set whose every entry belongs to another person or profile is left out (REQ-0045), and a change set's
/// text is never returned: it can carry another person's personal values (REQ-0022). A logged entry that isn't a JSON
/// object, or whose maker isn't one, is refused rather than guessed at, whoever it belongs to.
pub fn history(store: &impl Backend, limit: u32, person: Option<&str>) -> Result<Vec<HistoryEntry>,String> {
    let mut log = store.log();
    log.sort_by(|a,b| b.revision.cmp(&a.revision));
    let mut entries = vec![];
    for row in log {
        if entries.len() == limit as usize { break; }
        let change: Value = serde_json::from_str(&row.change_set).ok().filter(Value::is_object)
            .ok_or_else(|| format!("logged change set {} is not a JSON object", row.revision))?;
        let maker: Value = serde_json::from_str(&row.made_by).map_err(|e| format!("logged change set {} has no maker: {e}", row.revision))?;
        let (Some(kind), Some(id)) = (maker["kind"].as_str(), maker["id"].as_str()) else {
            return Err(format!("logged change set {}'s maker has no kind and id", row.revision));
        };
        let Some(counts) = shown_counts(&change, person) else { continue };
        entries.push(HistoryEntry { revision:row.revision, name:row.name, made_by:Maker { kind:kind.into(), id:id.into() }, saved_ms:row.saved_ms,
            intent:change["intent"].as_str().unwrap_or("").into(), counts });
    }
    Ok(entries)
}
/// As of a time (goal 24, REQ-0045): the revision that held at `time_ms` for `person`, in milliseconds since 1970 as the
/// log's saved times are. Only the change sets history shows the reader count: one it leaves out changes nothing they may
/// read, so their values are the same either side of it, and neither the revision given nor a refusal's range ever moves
/// at its save time, which would tell them when it was saved. Of those, the answer is the last, in revision order, saved
/// at or before the time, so a clock that stepped back never puts a later revision before an earlier one. A time before
/// the oldest of them is refused, since nothing the reader may see is known to hold before it, and so is a time after the
/// store's clock; each refusal names the saved times the reader's history covers. With none to show, nothing is covered
/// and no save time is named. A malformed logged change set is refused, as history refuses it.
pub fn revision_at(store: &impl Backend, time_ms: u64, person: Option<&str>) -> Result<u64,String> {
    let mut log = store.log();
    log.sort_by_key(|row| row.revision);
    let mut shown = vec![];
    for row in log {
        let change = logged(&row).ok_or_else(|| format!("logged change set {} is not a JSON object", row.revision))?;
        if shown_counts(&change, person).is_some() { shown.push(row); }
    }
    let Some(oldest) = shown.first() else {
        return Err(format!("History holds no saved changes you can see yet, so it can't look back to time {time_ms}"));
    };
    let now = store.now_ms();
    let range = format!("your history covers saved times {} to {now} (milliseconds since 1970)", oldest.saved_ms);
    if time_ms < oldest.saved_ms { return Err(format!("Time {time_ms} is before your history began; {range}")); }
    if time_ms > now { return Err(format!("Time {time_ms} is after now; {range}")); }
    Ok(shown.iter().take_while(|row| row.saved_ms <= time_ms).last().map_or(oldest.revision, |row| row.revision))
}
/// The stored values that held at `time_ms` (goal 24): setting_values_as_of at the revision revision_at gives, with its
/// refusals.
pub fn setting_values_as_of_time(store: &impl Backend, time_ms: u64, capsule: Option<&str>, person: Option<&str>) -> Result<SettingValuesAsOf,String> {
    setting_values_as_of(store, revision_at(store, time_ms, person)?, capsule, person)
}

/// What an undo can't hold yet (ticket 2782), by the change set field and as its refusal names it. Person state isn't
/// among them (BRN-0135): an undo leaves it as it is (see undo_change_set).
const UNDO_REFUSES: [(&str, &str); 5] = [("lasting","lasting values"), ("lasting_reset","lasting values"), ("themes","themes"),
    ("catalogues","setting catalogues"), ("types","types")];
fn text_keys(change: &Value) -> usize { change["text"].as_object().map_or(0, |locales| locales.values().filter_map(Value::as_object).map(|keys| keys.len()).sum()) }
fn logged(row: &ChangeSetLog) -> Option<Value> { serde_json::from_str(&row.change_set).ok().filter(Value::is_object) }
fn stored_revision(v: &Value) -> Option<u64> { v.as_f64().filter(|r| *r >= 1.0 && r.fract() == 0.0).map(|r| r as u64) }
/// The value the log's newest set before `before` wrote at `address` as its stored revision `stored`: the value that
/// revision held, since a stored revision is only ever written once until a reset starts the address again.
fn written(log: &[ChangeSetLog], address: &str, stored: u64, before: u64) -> Option<Value> {
    written_at(log, address, stored, before).map(|(_, value)| value)
}
/// written's value with the logged revision that wrote it.
fn written_at(log: &[ChangeSetLog], address: &str, stored: u64, before: u64) -> Option<(u64, Value)> {
    log.iter().rev().filter(|row| row.revision < before).find_map(|row| {
        list(&logged(row)?["set"]).iter().map(|e| &e["value"]).find(|v| setting_id(v) == address && stored_revision(&v["revision"]) == Some(stored))
            .map(|v| (row.revision, v.clone()))
    })
}
/// The newest logged revision after `after` that wrote or removed `address`, or migrated values with a catalogue step.
fn changed_at(log: &[ChangeSetLog], address: &str, after: u64) -> Option<u64> {
    log.iter().rev().filter(|row| row.revision > after).find(|row| logged(row).is_some_and(|change| !list(&change["catalogues"]).is_empty()
        || list(&change["set"]).iter().any(|e| setting_id(&e["value"]) == address) || list(&change["reset"]).iter().any(|e| setting_id(e) == address)))
        .map(|row| row.revision)
}
/// A capsule body without what every save moves on (its revision and its trace's world revision), so two bodies that
/// differ only there compare equal.
fn unmoved(v: &Value) -> Value {
    let mut v = v.clone();
    if let Some(o) = v.as_object_mut() { o.remove("revision"); }
    if let Some(t) = v.get_mut("trace").and_then(Value::as_object_mut) { t.remove("world_revision"); }
    v
}
/// The newest logged revision after `after` that put or deleted capsule `id`.
fn capsule_changed_at(log: &[(u64, Value)], id: &str, after: u64) -> Option<u64> {
    log.iter().rev().find(|(r, c)| *r > after && touches(c, id).is_some()).map(|(r, _)| *r)
}
/// The value the newest logged change set before `before` wrote for text `key` in `locale`.
fn text_written(log: &[(u64, Value)], locale: &str, key: &str, before: u64) -> Option<String> {
    log.iter().rev().filter(|(r, _)| *r < before).find_map(|(_, c)| c["text"][locale][key].as_str().map(String::from))
}
/// Undo (REQ-0046, ticket 2782; REQ-0004, BRN-0147): the logged change set at `revision`, undone by `maker` (a person by
/// their profile, or an agent by its id): their own, or, for a person, any agent's, since each agent change can be undone
/// from History. It is undone as one new change set named undo.<revision>, made by the one undoing it, that puts back
/// what it changed. apply_change_set checks and saves it like any other, so it is a new revision in the log, which is
/// never rewritten. A value set that replaced nothing becomes a reset of the value it wrote; one that replaced a stored
/// revision, and a reset, become a set back to the value written at that revision, found in the log. A capsule it put
/// goes back to its definition before it (definition_at): deleted when it was put new, put back otherwise; a capsule it
/// deleted is put back. A text entry it replaced gets back the value the log wrote before; one it added stays, unused,
/// since a change set can't remove text. An undo is undone the same way (a redo). Person state the set saved (a
/// person's folds, or the command bar's suggestion uses saved with each command) stays as it is: it is the person's own
/// working state, not what the change made, and a count every later command moves would otherwise stop the undo of any
/// command but the last (BRN-0135). It is refused, as a report like the compiler's and with nothing written, when the set
/// isn't the maker's own (or, for a person, an agent's), holds lasting values, themes, catalogues or types, changes only person state or nothing at all,
/// anything it wrote or removed has changed since, or what it replaced was written before the log began.
pub fn undo_change_set(store: &mut impl Backend, revision: u64, maker: &Maker, meter: &mut impl Meter) -> Result<String,String> {
    let name = format!("undo.{revision}");
    let refuse = |message: String| {
        let error = capsule_compiler::Diagnostic::new(capsule_compiler::Phase::Resolve, "R_UNDO", "", &name, message);
        json!({"refusals":[error.json()],"skipped":[],"documents":0}).to_string()
    };
    let profile = maker.id.as_str();
    if !["person", "agent"].contains(&maker.kind.as_str()) {
        return Err(refuse(format!("Only a person or an agent undoes its own change, not {} {profile}", maker.kind)));
    }
    let mut log = store.log();
    log.sort_by_key(|row| row.revision);
    let row = log.iter().find(|row| row.revision == revision).ok_or_else(|| refuse(format!("No saved change has revision {revision}")))?;
    let change = logged(row).ok_or_else(|| refuse(format!("logged change set {revision} is not a JSON object")))?;
    // Text this revision added sits in a text document of its own, named as prepare names it.
    let own_text = |locale: &str| format!("{}@{revision}.text.{locale}", row.name);
    let made: Value = serde_json::from_str(&row.made_by).unwrap_or(Value::Null);
    let own = made["kind"] == maker.kind.as_str() && made["id"] == profile;
    if !own && !(maker.kind == "person" && made["kind"] == "agent") {
        return Err(refuse(format!("Revision {revision} isn't {profile}'s own change; only the one who made a change, or a person for an agent's, can undo it")));
    }
    let mut kinds: Vec<&str> = vec![];
    for (field, kind) in UNDO_REFUSES {
        if !list(&change[field]).is_empty() && !kinds.contains(&kind) { kinds.push(kind); }
    }
    if !kinds.is_empty() { return Err(refuse(format!("This change can't be undone yet: it changes {}", kinds.join(", ")))); }
    if ["set", "reset", "put", "delete"].iter().all(|field| list(&change[*field]).is_empty()) && text_keys(&change) == 0 {
        if ["state", "state_reset"].iter().any(|field| !list(&change[*field]).is_empty()) {
            return Err(refuse(format!("Revision {revision} changes only person state, which an undo leaves as it is")));
        }
        return Err(refuse(format!("Revision {revision} changes nothing, so there is nothing to undo")));
    }
    let world = store.world();
    let changed = |v: &Value, address: &str| refuse(format!("{} {} changed again at revision {}; undo that first", v["capsule"].as_str().unwrap_or(""),
        v["setting"].as_str().unwrap_or(""), changed_at(&log, address, revision).unwrap_or(world.revision)));
    let before = || refuse(format!("History doesn't reach back to the value before revision {revision}"));
    let now = store.now_ms();
    // The value put back is the one written then, saved now by the one undoing it.
    let back = |mut value: Value, stored: u64| { value["revision"] = json!(stored); value["changed_ms"] = json!(now); value["changed_by"] = json!(profile); value };
    let (mut set, mut reset) = (vec![], vec![]);
    for entry in list(&change["set"]) {
        let value = &entry["value"];
        let address = setting_id(value);
        let wrote = stored_revision(&value["revision"]).ok_or_else(|| refuse(format!("logged change set {revision} sets a value with no revision")))?;
        // Unchanged means the stored row is the one this entry wrote: its revision, and its whole document, which a catalogue
        // step's migration rewrites in place.
        let held = store.setting(&address).filter(|row| row.revision == wrote && serde_json::from_str::<Value>(&row.body).ok().as_ref() == Some(value));
        if held.is_none() { return Err(changed(value, &address)); }
        match entry["replaces_revision"].as_f64() {
            None => {
                let mut gone = json!({"capsule":value["capsule"],"setting":value["setting"],"scope":value["scope"],"revision":wrote});
                for (scope, field) in [("personal","person"), ("locale","locale")] { if value["scope"] == scope { gone[field] = value[field].clone(); } }
                reset.push(gone);
            }
            Some(replaced) => {
                let old = written(&log, &address, replaced as u64, revision).ok_or_else(before)?;
                set.push(json!({"value":back(old, wrote + 1),"replaces_revision":wrote}));
            }
        }
    }
    for entry in list(&change["reset"]) {
        let address = setting_id(entry);
        if store.setting(&address).is_some() { return Err(changed(entry, &address)); }
        let removed = stored_revision(&entry["revision"]).ok_or_else(|| refuse(format!("logged change set {revision} resets a value with no revision")))?;
        let old = written(&log, &address, removed, revision).ok_or_else(before)?;
        set.push(json!({"value":back(old, 1),"replaces_revision":null}));
    }
    // Capsules and text, each put back as it was right before the revision, read from the log.
    let mut parsed = vec![];
    for row in &log { parsed.push((row.revision, logged(row).ok_or_else(|| refuse(format!("logged change set {} is not a JSON object", row.revision)))?)); }
    let body = |id: &str| store.capsule(id).and_then(|row| serde_json::from_str::<Value>(&row.body).ok());
    let produced = world.revision + 1;
    let (mut put, mut delete) = (vec![], vec![]);
    let touched = list(&change["put"]).iter().map(|e| (&e["capsule"]["id"], Some(&e["capsule"])))
        .chain(list(&change["delete"]).iter().map(|e| (&e["id"], None)));
    for (id, wrote) in touched {
        let id = id.as_str().ok_or_else(|| refuse(format!("logged change set {revision} names a capsule with no id")))?;
        let now = body(id);
        // Unchanged since: the body it put, or still gone after its delete.
        let held = match (wrote, &now) { (Some(w), Some(n)) => unmoved(w) == unmoved(n), (None, None) => true, _ => false };
        if !held {
            return Err(refuse(format!("{id} changed again at revision {}; undo that first", capsule_changed_at(&parsed, id, revision).unwrap_or(world.revision))));
        }
        let stored = now.as_ref().map(|v| v["revision"].clone());
        match definition_at(&parsed, revision - 1, id, now.clone()) {
            Definition::Body(mut b) => {
                if let Some(stored) = stored.as_ref().and_then(Value::as_u64) { b["revision"] = json!(stored + 1); }
                if b["trace"].is_object() { b["trace"]["world_revision"] = json!(produced); }
                put.push(json!({"capsule": b, "replaces_revision": stored}));
            }
            Definition::Absent => if now.is_some() { delete.push(json!({"id": id, "revision": stored})); },
            Definition::Unknown(why) => return Err(refuse(why)),
        }
    }
    let mut text = serde_json::Map::new();
    for (locale, entries) in change["text"].as_object().into_iter().flatten() {
        for (key, value) in entries.as_object().into_iter().flatten() {
            let held = store.text(&text_id(locale, key));
            if held.as_ref().map(|r| r.value.as_str()) != value.as_str() {
                return Err(refuse(format!("Text {key} ({locale}) changed again since revision {revision}; undo that first")));
            }
            let added = held.and_then(|r| store.document(r.document)).is_some_and(|d| d.name == own_text(locale));
            match text_written(&parsed, locale, key, revision) {
                Some(old) => { text.entry(locale.clone()).or_insert_with(|| json!({}))[key] = json!(old); }
                None if added => {}
                None => return Err(refuse(format!("Text {key} ({locale}) was last written before the log began, so its value before revision {revision} isn't known"))),
            }
        }
    }
    let undo = json!({"schema":"capsuleer/change-set@1","id":name.as_str(),"made_by":{"kind":maker.kind,"id":profile},"intent":format!("Undo revision {revision}"),
        "base_world_revision":world.revision,"check_only":false,"put":put,"delete":delete,"text":text,"state":[],"set":set,"reset":reset});
    apply_change_set(store, &name, &undo.to_string(), meter)
}

/// A stored value the as-of read can't give (goal 7), named with why, never guessed: one from before the log began that
/// a later change replaced or reset, or that a later setting catalogue step may have rewritten. A step that retired every
/// value of a setting is named once with an empty id, capsule and scope: values from before the log it retired can't be
/// listed.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct UnknownValue { pub id: String, pub capsule: String, pub setting: String, pub scope: String, pub person: Option<String>, pub locale: Option<String>, pub reason: String }
/// One as-of value in the current setting catalogue's form (REQ-0046): its document carried through every catalogue
/// step after the as-of revision (`body`); nothing when a step since retired it, so it has no current form; or, when a
/// step's migration isn't held and its effect can't be worked out, why (`reason`, naming the step), never a guess.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ForwardValue { pub id: String, pub body: Option<String>, pub reason: Option<String> }
/// The as-of read's answer: the stored values that held right after `revision` was saved, as setting_values gives them,
/// what it can't give, and each value's current form (`forward`, one per value, in the same order).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct SettingValuesAsOf { pub revision: u64, pub values: Vec<SettingValue>, pub unknown: Vec<UnknownValue>, pub forward: Vec<ForwardValue> }
/// One address's value during the walk back: held, or not knowable from the log.
enum Held { Value(SettingValue), Unknown(UnknownValue) }
fn unknown_value(v: &Value, reason: String) -> Held {
    let text = |field: &str| v[field].as_str().unwrap_or("").to_string();
    let subject = |scope: &str, field: &str| (v["scope"] == scope).then(|| text(field));
    Held::Unknown(UnknownValue { id:setting_id(v), capsule:text("capsule"), setting:text("setting"), scope:text("scope"),
        person:subject("personal","person"), locale:subject("locale","locale"), reason })
}
/// One logged setting catalogue step: the revision that saved it, its migration (carried, or the one the world holds
/// from the version it replaced) and the addresses its own set and reset entries wrote, which the migration left alone.
struct Step { revision: u64, migration: Value, own: Vec<String> }
/// A value written at revision `from`, as each catalogue step after it and before `before` moved it; None if one retired it.
fn carried(steps: &[Step], address: &str, mut value: Value, from: u64, before: u64) -> Option<Value> {
    let setting = value["setting"].as_str().unwrap_or("").to_string();
    for step in steps.iter().filter(|s| s.revision > from && s.revision < before && !s.own.iter().any(|a| a == address)) {
        match capsule_compiler::migrated_value(&step.migration, &setting, &value["value"]) {
            Some(Some(to)) => value["value"] = to,
            Some(None) => return None,
            None => {}
        }
    }
    Some(value)
}
/// A value held right after revision `after`, carried forward through each catalogue step logged since, as each step's
/// migration moved held values: its current form, None when a step retired it, or the revision of a step whose migration
/// isn't held, so what it did can't be worked out. A step's own set and reset entries don't shield a value from its
/// migration here, since the value carried is the one held before the step.
fn forward(steps: &[Step], value: &Value, after: u64) -> Result<Option<Value>, u64> {
    let setting = value["setting"].as_str().unwrap_or("");
    let mut now = value.clone();
    for step in steps.iter().filter(|s| s.revision > after) {
        if !step.migration.is_object() { return Err(step.revision); }
        match capsule_compiler::migrated_value(&step.migration, setting, &now["value"]) {
            Some(Some(to)) => now["value"] = to,
            Some(None) => return Ok(None),
            None => {}
        }
    }
    Ok(Some(now))
}
/// The newest logged write of `address` before `before`: a set's value, or None for a reset.
fn last_write(log: &[ChangeSetLog], address: &str, before: u64) -> Option<(u64, Option<Value>)> {
    log.iter().rev().filter(|row| row.revision < before).find_map(|row| {
        let change = logged(row)?;
        if let Some(v) = list(&change["set"]).iter().map(|e| &e["value"]).find(|v| setting_id(v) == address) { return Some((row.revision, Some(v.clone()))); }
        list(&change["reset"]).iter().any(|e| setting_id(e) == address).then_some((row.revision, None))
    })
}
/// The one value of `setting` a step's migration turns into `now` (itself when the migration leaves it), or None when
/// more than one could have, or none.
fn moved_from(migration: &Value, setting: &str, now: &Value) -> Option<Value> {
    let steps = || list(&migration["steps"]).iter().filter(|s| s["setting"] == setting);
    let froms = steps().flat_map(|s| list(&s["map"]).iter().map(|m| m["from"].clone()));
    // An insert_item step's list could have held the item already or gained it: both are candidates.
    let without = steps().filter(|s| s["op"] == "insert_item").filter_map(|s| {
        let mut x = now.clone();
        let items = capsule_compiler::step_list(&mut x, s)?;
        let before = items.len();
        items.retain(|v| v != &s["item"]);
        (items.len() < before).then_some(x)
    });
    let mut sources: Vec<Value> = vec![];
    for x in std::iter::once(now.clone()).chain(froms).chain(without) {
        let lands = match capsule_compiler::migrated_value(migration, setting, &x) { None => &x == now, Some(Some(to)) => &to == now, Some(None) => false };
        if lands && !sources.contains(&x) { sources.push(x); }
    }
    if sources.len() == 1 { sources.pop() } else { None }
}
/// A capsule's definition as of a revision (goal 24c, REQ-0046): its body then, none (it didn't exist then), or why the
/// log can't say.
#[derive(Debug, Clone, PartialEq)]
pub enum Definition { Body(Value), Absent, Unknown(String) }
/// The put body or the delete (None) a logged change set holds for capsule `id`, if it touches it.
fn touches(change: &Value, id: &str) -> Option<Option<Value>> {
    // A core adoption's widened bodies (issue 985) are written as its puts are.
    if let Some(entry) = list(&change["put"]).iter().chain(list(&change["widened"])).find(|e| e["capsule"]["id"] == id) {
        return Some(Some(entry["capsule"].clone()));
    }
    list(&change["delete"]).iter().any(|e| e["id"] == id).then_some(None)
}
/// Capsule `id`'s definition right after `revision`, from the log (sorted by revision) and its body now: now's, when no
/// logged change set after `revision` touched it; else what the last logged change set at or before `revision` that
/// touched it left (its put's body, or none after a delete); else none when the first later touch put it new (replacing
/// no revision); else unknown, since it was last written before the log began.
fn definition_at(log: &[(u64, Value)], revision: u64, id: &str, now: Option<Value>) -> Definition {
    let mut later = log.iter().filter(|(r, _)| *r > revision).filter(|(_, c)| touches(c, id).is_some());
    let Some((_, first)) = later.next() else { return now.map_or(Definition::Absent, Definition::Body) };
    if let Some(then) = log.iter().rev().filter(|(r, _)| *r <= revision).find_map(|(_, c)| touches(c, id)) {
        return then.map_or(Definition::Absent, Definition::Body);
    }
    if list(&first["put"]).iter().any(|e| e["capsule"]["id"] == id && e["replaces_revision"].is_null()) { return Definition::Absent; }
    Definition::Unknown(format!("{id} was last written before the log began, so its definition as of revision {revision} isn't known"))
}
/// Why a capsule is in a rollback: chosen, or added because rolling back another breaks a reference without it.
#[derive(Debug, Clone, PartialEq)]
pub struct RollbackCapsule {
    pub id: String,
    /// Whether it exists now and whether it did then ("present", "absent", or "unknown" with `reason`).
    pub now: bool,
    pub then: &'static str,
    pub reason: Option<String>,
    /// For an added capsule: the capsule whose rollback added it, the reference's field and which side holds it ("refers"
    /// - this capsule names that one, which would be gone; "needed" - that one's definition then names this one).
    pub added_by: Option<AddedBy>,
}
#[derive(Debug, Clone, PartialEq)]
pub struct AddedBy { pub capsule: String, pub field: String, pub side: &'static str }
/// A rollback's plan: every capsule a logged change set put or deleted after the revision (`listed`, by id), the capsules
/// it rolls back (`chosen`: those asked for, then each one added, in the order added), and the check's report.
#[derive(Debug, Clone, PartialEq)]
pub struct RollbackPlan { pub revision: u64, pub listed: Vec<RollbackCapsule>, pub chosen: Vec<RollbackCapsule>, pub report: Value }
impl RollbackCapsule {
    pub fn json(&self) -> Value {
        let mut v = json!({"id": self.id, "now": self.now, "then": self.then});
        if let Some(reason) = &self.reason { v["reason"] = json!(reason); }
        if let Some(by) = &self.added_by { v["added_by"] = json!({"capsule": by.capsule, "field": by.field, "side": by.side}); }
        v
    }
}
impl RollbackPlan {
    /// The plan as the rollback_plan procedure returns it.
    pub fn json(&self) -> Value {
        json!({"revision": self.revision, "listed": self.listed.iter().map(RollbackCapsule::json).collect::<Vec<_>>(),
            "chosen": self.chosen.iter().map(RollbackCapsule::json).collect::<Vec<_>>(), "report": self.report})
    }
}
fn rollback_refusal(name: &str, message: String) -> String {
    let error = capsule_compiler::Diagnostic::new(capsule_compiler::Phase::Resolve, "R_ROLLBACK", "", name, message);
    json!({"refusals":[error.json()],"skipped":[],"documents":0}).to_string()
}
/// Roll back (goal 24c, REQ-0046): capsules' definitions put back as they were right after `revision`, in one change set
/// with the values the app's `change_set` carries (its set and reset entries, maker and intent; its put and delete must
/// be empty). Every capsule's definition then comes from the log (definition_at). The chosen capsules grow until nothing
/// more is needed: one that would be gone adds every capsule still naming it, one put back adds each capsule its
/// definition then names that would be gone, each in turn rolled back to `revision` too. A capsule the log can't account
/// for, or a revision outside the log, refuses the whole rollback. Each chosen capsule is then put back (its revision one
/// past the stored one, a trace recorded at the revision it produces), put new, deleted, or left when its definition
/// then is the one stored now but for its revision. apply_change_set checks the set whole, so a reference it would still
/// break refuses it with the compiler's reasons, and nothing is half applied; `check_only` checks without saving.
/// Definitions never leave the store: the plan names capsules only.
pub fn rollback(store: &mut impl Backend, revision: u64, capsules: &[String], change_set: &str, check_only: bool, meter: &mut impl Meter)
    -> Result<RollbackPlan, String> {
    let name = format!("rollback.{revision}");
    let refuse = |message: String| rollback_refusal(&name, message);
    let mut change: Value = serde_json::from_str(change_set).ok().filter(Value::is_object)
        .ok_or_else(|| refuse("The rollback's change set is not a JSON object".into()))?;
    if !list(&change["put"]).is_empty() || !list(&change["delete"]).is_empty() {
        return Err(refuse("The rollback's change set carries its own puts or deletes; the store adds them".into()));
    }
    let mut rows = store.log();
    rows.sort_by_key(|row| row.revision);
    let mut log = vec![];
    for row in &rows { log.push((row.revision, logged(row).ok_or_else(|| refuse(format!("logged change set {} is not a JSON object", row.revision)))?)); }
    let world = store.world();
    let first = log.first().map_or(world.revision + 1, |(r, _)| *r);
    if log.is_empty() || revision > world.revision || revision + 1 < first {
        return Err(refuse(if log.is_empty() { format!("History holds no saved changes yet, so it can't roll back to revision {revision}") }
            else { format!("Revision {revision} is outside the log; it can roll back to revisions {} to {}", first - 1, world.revision) }));
    }
    // A definition then is read from the last entry at or before it that touched the capsule, and the entries after it, so
    // a revision missing anywhere in the log could hide either.
    if let Some(gap) = (first..=world.revision).find(|r| log.binary_search_by_key(r, |(at, _)| *at).is_err()) {
        return Err(refuse(format!("The log has no entry for revision {gap}, so it can't work out definitions as of revision {revision}")));
    }
    let body = |id: &str| store.capsule(id).and_then(|row| serde_json::from_str::<Value>(&row.body).ok());
    // Each capsule's definition then, worked out once.
    let known: std::cell::RefCell<BTreeMap<String, Definition>> = Default::default();
    let then = |id: &str| -> Definition {
        if let Some(definition) = known.borrow().get(id) { return definition.clone(); }
        let definition = definition_at(&log, revision, id, body(id));
        known.borrow_mut().insert(id.into(), definition.clone());
        definition
    };
    // Whether a definition then is what's stored now, leaving out the revision and the trace's world revision, which
    // every save moves on.
    let unmoved = |v: &Value| { let mut v = v.clone(); if let Some(o) = v.as_object_mut() { o.remove("revision"); }
        if let Some(t) = v.get_mut("trace").and_then(Value::as_object_mut) { t.remove("world_revision"); } v };
    let same = |then: &Definition, now: &Option<Value>| match (then, now) {
        (Definition::Body(b), Some(now)) => unmoved(b) == unmoved(now),
        (Definition::Absent, None) => true,
        _ => false,
    };
    let describe = |id: &str, added_by: Option<AddedBy>| {
        let (then, reason) = match then(id) { Definition::Body(_) => ("present", None), Definition::Absent => ("absent", None), Definition::Unknown(why) => ("unknown", Some(why)) };
        RollbackCapsule { id: id.into(), now: store.capsule(id).is_some(), then, reason, added_by }
    };
    let mut touched: Vec<String> = log.iter().filter(|(r, _)| *r > revision)
        .flat_map(|(_, c)| list(&c["put"]).iter().map(|e| &e["capsule"]["id"]).chain(list(&c["delete"]).iter().map(|e| &e["id"])))
        .filter_map(|id| id.as_str().map(String::from)).collect();
    touched.sort();
    touched.dedup();
    // Listed: each capsule a later change set touched that isn't back as it was then.
    let listed: Vec<RollbackCapsule> = touched.iter().filter(|id| !same(&then(id), &body(id))).map(|id| describe(id, None)).collect();
    let mut chosen: Vec<RollbackCapsule> = vec![];
    for id in capsules { if !chosen.iter().any(|c| &c.id == id) { chosen.push(describe(id, None)); } }
    // Every capsule now, by id, for the references that name a capsule a rollback would remove; read only when one would.
    let mut everyone: Option<Vec<(String, Value)>> = None;
    let mut next = 0;
    while next < chosen.len() {
        let id = chosen[next].id.clone();
        next += 1;
        let mut more: Vec<(String, AddedBy)> = vec![];
        match then(&id) {
            Definition::Absent => for (other, v) in everyone.get_or_insert_with(|| store.rows().capsules.into_iter()
                .filter_map(|row| serde_json::from_str::<Value>(&row.body).ok().map(|v| (row.id, v))).collect()).iter() {
                if let Some((field, _)) = capsule_compiler::capsule_references(v).into_iter().find(|(_, target)| *target == id) {
                    more.push((other.clone(), AddedBy { capsule: id.clone(), field, side: "refers" }));
                }
            },
            Definition::Body(b) => for (field, target) in capsule_compiler::capsule_references(&b) {
                if !target.is_empty() && target != id && store.capsule(&target).is_none() {
                    more.push((target, AddedBy { capsule: id.clone(), field, side: "needed" }));
                }
            },
            Definition::Unknown(_) => {}
        }
        for (other, by) in more { if !chosen.iter().any(|c| c.id == other) { chosen.push(describe(&other, Some(by))); } }
    }
    // A refusal: the plan with its report when only checking, so the app can show what was chosen and why it can't go back.
    let refused = |listed: Vec<RollbackCapsule>, chosen: Vec<RollbackCapsule>, report: String| if check_only {
        Ok(RollbackPlan { revision, listed, chosen, report: serde_json::from_str(&report).unwrap_or(Value::Null) }) } else { Err(report) };
    if let Some(unknown) = chosen.iter().find(|c| c.then == "unknown") {
        let report = refuse(unknown.reason.clone().unwrap_or_default());
        return refused(listed, chosen, report);
    }
    let produced = world.revision + 1;
    let (mut put, mut delete) = (vec![], vec![]);
    for c in &chosen {
        let now = body(&c.id);
        let stored = now.as_ref().map(|v| v["revision"].clone());
        let definition = then(&c.id);
        if same(&definition, &now) { continue; }
        match (definition, now) {
            (Definition::Body(mut b), Some(_)) => {
                b["revision"] = json!(stored.as_ref().and_then(Value::as_u64).unwrap_or(0) + 1);
                if b["trace"].is_object() { b["trace"]["world_revision"] = json!(produced); }
                put.push(json!({"capsule": b, "replaces_revision": stored}));
            }
            (Definition::Body(mut b), None) => {
                if b["trace"].is_object() { b["trace"]["world_revision"] = json!(produced); }
                put.push(json!({"capsule": b, "replaces_revision": null}));
            }
            (Definition::Absent, Some(_)) => delete.push(json!({"id": c.id, "revision": stored})),
            _ => {}
        }
    }
    change["put"] = json!(put);
    change["delete"] = json!(delete);
    change["check_only"] = json!(check_only);
    if capsules.is_empty() && list(&change["set"]).is_empty() && list(&change["reset"]).is_empty() {
        if !check_only { return Err(refuse(format!("Nothing is chosen to roll back to revision {revision}"))); }
        return Ok(RollbackPlan { revision, listed, chosen, report: json!({"refusals":[],"skipped":[],"documents":0}) });
    }
    if put.is_empty() && delete.is_empty() && list(&change["set"]).is_empty() && list(&change["reset"]).is_empty() {
        let report = refuse(format!("Nothing chosen differs from revision {revision}, so there is nothing to roll back"));
        return refused(listed, chosen, report);
    }
    let id = change["id"].as_str().unwrap_or(&name).to_string();
    match apply_change_set(store, &id, &change.to_string(), meter) {
        Ok(report) => Ok(RollbackPlan { revision, listed, chosen, report: serde_json::from_str(&report).unwrap_or(Value::Null) }),
        Err(report) if serde_json::from_str::<Value>(&report).is_ok_and(|v| v["refusals"].is_array()) => refused(listed, chosen, report),
        Err(error) => Err(error),
    }
}
/// Redraw (goal 24d, REQ-0045): the app image as the world stood right after `revision`, for `person`, built from the
/// rows now with every later change set walked back - each capsule a later one put or deleted as it was then
/// (definition_at), each text entry a later one wrote with the value last written at or before it, and the stored
/// values setting_values_as_of gives that reader - and emitted by the compiler as the store's image is. Nothing is
/// guessed: a revision outside the log or a gap in it, a later change set that revised types, themes, setting
/// catalogues or schemas, and any capsule, text entry or value the log can't give as of then refuse the redraw, naming
/// each. Reading writes nothing.
pub fn image_as_of(store: &impl Backend, revision: u64, person: Option<&str>) -> Result<AppImage, String> {
    let mut rows = store.log();
    rows.sort_by_key(|row| row.revision);
    let mut log = vec![];
    for row in &rows { log.push((row.revision, logged(row).ok_or_else(|| format!("logged change set {} is not a JSON object", row.revision))?)); }
    let world = store.world();
    let Some(first) = log.first().map(|(r, _)| *r) else {
        return Err(format!("History holds no saved changes yet, so it can't redraw revision {revision}"));
    };
    if revision > world.revision || revision + 1 < first {
        return Err(format!("Revision {revision} is outside the log; it can redraw revisions {} to {}", first - 1, world.revision));
    }
    if let Some(gap) = (first..=world.revision).find(|r| log.binary_search_by_key(r, |(at, _)| *at).is_err()) {
        return Err(format!("The log has no entry for revision {gap}, so it can't redraw revision {revision}"));
    }
    let later: Vec<&(u64, Value)> = log.iter().filter(|(r, _)| *r > revision).collect();
    for (field, what) in [("types", "types"), ("themes", "themes"), ("catalogues", "setting catalogues"), ("schemas", "schemas")] {
        if let Some((at, _)) = later.iter().find(|(_, c)| !list(&c[field]).is_empty()) {
            return Err(format!("Revision {at} revised {what}, and a redraw can't put {what} back yet, so it can't redraw revision {revision}"));
        }
    }
    let mut now = store.rows();
    let mut unknown: Vec<String> = vec![];
    let mut next = now.documents.iter().map(|d| d.ordinal).max().map_or(0, |o| o + 1).max(world.next_document);
    let mut add_document = |documents: &mut Vec<Document>, name: String| { let ordinal = next; next += 1;
        documents.push(Document { ordinal, name, template: "null".into(), active: true }); ordinal };
    // Capsules: each one a later change set touched, as it was then.
    let mut touched: Vec<String> = later.iter()
        .flat_map(|(_, c)| list(&c["put"]).iter().map(|e| &e["capsule"]["id"]).chain(list(&c["delete"]).iter().map(|e| &e["id"])))
        .filter_map(|id| id.as_str().map(String::from)).collect();
    touched.sort();
    touched.dedup();
    let mut retired: std::collections::BTreeSet<u64> = Default::default();
    for id in &touched {
        let current = now.capsules.iter().position(|c| &c.id == id);
        let body = current.and_then(|at| serde_json::from_str::<Value>(&now.capsules[at].body).ok());
        match (definition_at(&log, revision, id, body), current) {
            (Definition::Body(b), Some(at)) => now.capsules[at].body = b.to_string(),
            (Definition::Body(b), None) => {
                let document = add_document(&mut now.documents, format!("redraw@{revision}.capsule.{id}"));
                now.capsules.push(Capsule { id: id.clone(), document, slot: 0, standalone: true, body: b.to_string() });
            }
            (Definition::Absent, Some(at)) => { let row = now.capsules.remove(at); if row.standalone { retired.insert(row.document); } }
            (Definition::Absent, None) => {}
            (Definition::Unknown(why), _) => unknown.push(why),
        }
    }
    // Text: each entry a later change set wrote, with the value last written at or before the revision. One the log
    // never wrote by then is new since when its row is in the text document the first later write added for it.
    let mut keys: Vec<(String, String)> = later.iter().flat_map(|(_, c)| c["text"].as_object().into_iter().flatten()
        .flat_map(|(locale, entries)| entries.as_object().into_iter().flatten().map(move |(key, _)| (locale.clone(), key.clone())))).collect();
    keys.sort();
    keys.dedup();
    for (locale, key) in keys {
        let then = log.iter().rev().filter(|(r, _)| *r <= revision).find_map(|(_, c)| c["text"][&locale][&key].as_str().map(String::from));
        let at = now.text.iter().position(|t| t.locale == locale && t.key == key);
        let added = || {
            let (written, _) = later.iter().find(|(_, c)| c["text"][&locale][&key].is_string())?;
            let row = &now.text[at?];
            now.documents.iter().find(|d| d.ordinal == row.document).map(|d| d.name.ends_with(&format!("@{written}.text.{locale}")))
        };
        match (then, at) {
            (Some(value), Some(at)) => now.text[at].value = value,
            (None, Some(at)) if added() == Some(true) => { now.text.remove(at); }
            _ => unknown.push(format!("Text {key} ({locale}) was last written before the log began, so its text as of revision {revision} isn't known")),
        }
    }
    // A text document left with no entries (one a key new since added) wasn't there then either.
    for document in &now.documents {
        let text = serde_json::from_str::<Value>(&document.template).is_ok_and(|t| t["schema"] == "capsuleer/text@1");
        if text && !now.text.iter().any(|t| t.document == document.ordinal) { retired.insert(document.ordinal); }
    }
    // Stored values: as of the revision, as that reader may see them.
    let values = setting_values_as_of(store, revision, None, person)?;
    unknown.extend(values.unknown.iter().map(|u| format!("{} on {} ({}): {}", u.setting, u.capsule, u.scope, u.reason)));
    if !unknown.is_empty() {
        return Err(format!("Revision {revision} can't be redrawn: {}", unknown.join("; ")));
    }
    retired.extend(now.settings.iter().map(|v| v.document));
    let mut settings = vec![];
    for mut value in values.values {
        if value.document == 0 || !now.documents.iter().any(|d| d.ordinal == value.document) {
            value.document = add_document(&mut now.documents, format!("redraw@{revision}.value.{}", value.id));
        }
        retired.remove(&value.document);
        settings.push(value);
    }
    now.settings = settings;
    now.documents.retain(|d| !retired.contains(&d.ordinal));
    let documents = materialize(now)?;
    let mut session = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&documents));
    let bytes = session.emit_documents(&[], revision).map_err(|refused| report(&refused))?;
    Ok(AppImage { singleton: 0, revision, image: String::from_utf8(bytes).map_err(|e| e.to_string())? })
}
/// As of (goal 7, REQ-0045): the stored values that held right after `revision` was saved, worked out from the current
/// values by walking the change set log back from now and undoing each later change set, newest first, as undo does: a
/// set that replaced nothing is undone by removing its value, one that replaced a stored revision and a reset by putting
/// back the value written at that revision, found in the log; a catalogue step by putting back each value its migration
/// mapped or retired. A value the log carries is given in the form it had then, carried through any step between its
/// write and then. What the log can't say is in `unknown`, named, never guessed: a value from before the log began that a
/// later change replaced or reset, or that a later step may have rewritten. Values whose source document has gone since
/// carry document 0. `forward` gives each value carried on through every step after `revision`, in the current catalogue's
/// form, which a rollback compares and saves (REQ-0046). Only what setting_values shows the same reader is returned (REQ-0022), narrowed the same way. The
/// revision just before the log's oldest entry gives the state before it, with every logged entry undone; one further
/// back, or after now, is refused, naming the range the log covers, and so is a walk past a revision the log lacks.
/// Reading writes nothing. Capsule documents and their own values are not walked back.
pub fn setting_values_as_of(store: &impl Backend, revision: u64, capsule: Option<&str>, person: Option<&str>) -> Result<SettingValuesAsOf,String> {
    let mut log = store.log();
    log.sort_by_key(|row| row.revision);
    let now = store.world().revision;
    let Some(oldest) = log.first().map(|row| row.revision) else {
        return Err(format!("History holds no saved changes yet, so it can't look back to revision {revision}"));
    };
    let range = format!("the log covers revisions {oldest} to {now}");
    if revision < oldest.saturating_sub(1) { return Err(format!("Revision {revision} is before the log began; {range}")); }
    if revision > now { return Err(format!("Revision {revision} is after now; {range}")); }
    let changes: BTreeMap<u64, Value> = log.iter().map(|row| logged(row).map(|change| (row.revision, change))
        .ok_or_else(|| format!("logged change set {} is not a JSON object", row.revision))).collect::<Result<_,_>>()?;
    if let Some(gap) = (revision + 1..=now).rev().find(|r| !changes.contains_key(r)) {
        return Err(format!("The log has no entry for revision {gap}, so it can't look back past it"));
    }
    let own = |change: &Value| -> Vec<String> { list(&change["set"]).iter().map(|e| setting_id(&e["value"])).chain(list(&change["reset"]).iter().map(setting_id)).collect() };
    // The setting migrations the world holds, read only when a step didn't carry its own.
    let mut held_migrations: Option<Vec<Value>> = None;
    let mut steps = vec![];
    for (r, change) in &changes {
        for entry in list(&change["catalogues"]) {
            let migration = match entry.get("migration").filter(|m| m.is_object()) {
                Some(carried) => carried.clone(),
                None => held_migrations.get_or_insert_with(|| store.rows().documents.into_iter().filter(|d| d.active)
                    .filter_map(|d| serde_json::from_str::<Value>(&d.template).ok())
                    .filter(|m| m["schema"] == "capsuleer/migration@1" && m["layer"] == "setting-catalogue" && m["subject"].as_str().unwrap_or("").is_empty())
                    .collect()).iter().find(|m| m["from_version"].as_f64().is_some() && m["from_version"].as_f64() == entry["replaces_version"].as_f64())
                    .cloned().unwrap_or(Value::Null),
            };
            steps.push(Step { revision:*r, migration, own:own(change) });
        }
    }
    let mut held: BTreeMap<String, Held> = store.settings().into_iter().map(|row| (row.id.clone(), Held::Value(row))).collect();
    let mut retired = vec![];
    for r in (revision + 1..=now).rev() {
        let change = &changes[&r];
        // The value at `stored`, written before r, as it stood just before r; None when a step retired it since.
        let before = |v: &Value, address: &str, stored: u64, verb: &str, document: u64| match written_at(&log, address, stored, r) {
            Some((from, value)) => carried(&steps, address, value, from, r).map(|value| Held::Value(setting_row(&value, document))),
            None => Some(unknown_value(v, format!("It was written before the log began; revision {r} {verb} it"))),
        };
        for entry in list(&change["set"]) {
            let value = &entry["value"];
            let address = setting_id(value);
            // A value set in place keeps its source document.
            let document = match held.get(&address) { Some(Held::Value(row)) => row.document, _ => 0 };
            let back = match entry["replaces_revision"].as_f64() {
                None => None,
                Some(replaced) => before(value, &address, replaced as u64, "replaced", document),
            };
            match back { Some(back) => { held.insert(address, back); } None => { held.remove(&address); } }
        }
        for entry in list(&change["reset"]) {
            let address = setting_id(entry);
            let stored = stored_revision(&entry["revision"]).ok_or_else(|| format!("logged change set {r} resets a value with no revision"))?;
            match before(entry, &address, stored, "reset", 0) { Some(back) => { held.insert(address, back); } None => { held.remove(&address); } }
        }
        for step in steps.iter().filter(|s| s.revision == r).rev() {
            let settings: Vec<&str> = list(&step.migration["steps"]).iter().filter_map(|s| s["setting"].as_str()).collect();
            // Each value the step's migration may have mapped, put back as it was before the step.
            for (address, value) in held.iter_mut().filter(|(address, _)| !step.own.contains(address)) {
                let Held::Value(row) = value else { continue };
                if !settings.contains(&row.setting.as_str()) { continue; }
                let mut body: Value = serde_json::from_str(&row.body).map_err(|e| format!("a stored value of {} on {} is not JSON: {e}", row.setting, row.capsule))?;
                match written_at(&log, address, row.revision, r) {
                    Some((from, written)) => if let Some(then) = carried(&steps, address, written, from, r) { *value = Held::Value(setting_row(&then, row.document)); },
                    None => match moved_from(&step.migration, &row.setting, &body["value"]) {
                        Some(then) if then == body["value"] => {}
                        Some(then) => { body["value"] = then; row.body = body.to_string(); }
                        None => *value = unknown_value(&body, format!("The setting catalogue step at revision {r} may have rewritten it, and its form before that is from before the log began")),
                    },
                }
            }
            // Each value of a setting the step retired, put back where the log holds it; what it doesn't is named once.
            for setting in list(&step.migration["steps"]).iter().filter(|s| s["op"] == "retire_values").filter_map(|s| s["setting"].as_str()) {
                let mut addresses: Vec<String> = vec![];
                for row in log.iter().filter(|row| row.revision < r) {
                    for v in list(&changes[&row.revision]["set"]).iter().map(|e| &e["value"]).filter(|v| v["setting"] == setting) {
                        let address = setting_id(v);
                        if !addresses.contains(&address) { addresses.push(address); }
                    }
                }
                for address in addresses.into_iter().filter(|a| !step.own.contains(a)) {
                    if held.contains_key(&address) { continue; }
                    if let Some((from, Some(written))) = last_write(&log, &address, r) {
                        if let Some(then) = carried(&steps, &address, written, from, r) { held.insert(address, Held::Value(setting_row(&then, 0))); }
                    }
                }
                retired.push(UnknownValue { id:String::new(), capsule:String::new(), setting:setting.into(), scope:String::new(), person:None, locale:None,
                    reason:format!("The setting catalogue step at revision {r} retired every {setting} value; any held from before the log began can't be listed") });
            }
        }
    }
    // setting_values' rule (REQ-0022); a step's marker names no capsule, so it stands for every one.
    let shown = |of: &str, scope: &str, owner: Option<&str>| capsule.is_none_or(|c| of == c || of.is_empty()) && (scope != "personal" || (person.is_some() && owner == person));
    let (mut values, mut unknown) = (vec![], retired);
    for value in held.into_values() {
        match value {
            Held::Value(row) => if shown(&row.capsule, &row.scope, row.person.as_deref()) { values.push(row) },
            Held::Unknown(u) => if shown(&u.capsule, &u.scope, u.person.as_deref()) { unknown.push(u) },
        }
    }
    values.sort_by(|a,b| a.id.cmp(&b.id));
    unknown.sort_by(|a,b| (&a.id, &a.setting, &a.reason).cmp(&(&b.id, &b.setting, &b.reason)));
    let forward = values.iter().map(|row| {
        let body: Value = serde_json::from_str(&row.body).map_err(|e| format!("a stored value of {} on {} is not JSON: {e}", row.setting, row.capsule))?;
        Ok(match self::forward(&steps, &body, revision) {
            Ok(now) => ForwardValue { id:row.id.clone(), body:now.map(|v| v.to_string()), reason:None },
            Err(r) => ForwardValue { id:row.id.clone(), body:None, reason:Some(format!(
                "The setting catalogue step at revision {r} has no migration the store holds, so its form now can't be worked out")) },
        })
    }).collect::<Result<Vec<_>,String>>()?;
    Ok(SettingValuesAsOf { revision, values, unknown, forward })
}

/// How long the store keeps one capsule's live history for a profile (goal 24e): as state.history_keep, its count and
/// its span resolve for that capsule. Session and device histories never reach the store.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Keep { Person, Count(u64), Span(u64) }
fn keep_of(text: &str) -> Result<Keep, String> {
    let v: Value = serde_json::from_str(text).map_err(|_| "A retention is JSON".to_string())?;
    let whole = |key: &str| v[key].as_u64().filter(|n| *n >= 1 && *n <= 9007199254740991)
        .ok_or_else(|| format!("A {} retention names its {key}, a whole number from 1", v["keep"].as_str().unwrap_or("")));
    let fields = v.as_object().map_or(0, |o| o.len());
    match v["keep"].as_str() {
        Some("person") if fields == 1 => Ok(Keep::Person),
        Some("count") => whole("count").and_then(|n| if fields == 2 { Ok(Keep::Count(n)) } else { Err("A count retention holds only keep and count".into()) }),
        Some("span") => whole("span_ms").and_then(|n| if fields == 2 { Ok(Keep::Span(n)) } else { Err("A span retention holds only keep and span_ms".into()) }),
        Some("session" | "device") => Err("A session or device history is kept in the app, never in the store".into()),
        _ => Err("A retention is {keep: person}, {keep: count, count} or {keep: span, span_ms}".into()),
    }
}
const SIGNAL_NAMES: [&str; 5] = ["changed", "moved", "visible", "focused", "status"];
/// A record as the app sends it: {state, box, signals}, every part checked; anything else is refused.
fn live_parts(text: &str) -> Result<(Value, Value, Value), String> {
    let v: Value = serde_json::from_str(text).map_err(|_| "A live-state record is JSON".to_string())?;
    let o = v.as_object().filter(|o| o.len() == 3 && ["state", "box", "signals"].iter().all(|k| o.contains_key(*k)))
        .ok_or("A live-state record is {state, box, signals}")?;
    let state = o["state"].clone();
    if !state.is_object() { return Err("A live-state record's state is an object of setting values".into()); }
    let bounds = o["box"].clone();
    let side = |k: &str| bounds[k].as_f64().filter(|n| n.is_finite());
    let fits = bounds.as_object().is_some_and(|b| b.len() == 4) && ["x", "y"].iter().all(|k| side(k).is_some())
        && ["width", "height"].iter().all(|k| side(k).is_some_and(|n| n >= 0.0));
    if !bounds.is_null() && !fits { return Err("A live-state record's box is null or {x, y, width, height}, each a finite number, the sizes from 0".into()); }
    let signals = o["signals"].clone();
    let good = signals.as_object().is_some_and(|s| s.iter().all(|(k, v)| SIGNAL_NAMES.contains(&k.as_str()) && (v.is_boolean() || v.is_string())));
    if !good { return Err(format!("A live-state record's signals map {} to true, false or a word", SIGNAL_NAMES.join(", "))); }
    Ok((state, bounds, signals))
}
/// The settings no record may hold a value of (REQ-0041): those the latest image marks confidential, and any with a value
/// stored secret.
fn confidential_settings(store: &impl Backend) -> std::collections::BTreeSet<String> {
    let mut hidden: std::collections::BTreeSet<String> = store.settings().iter()
        .filter(|row| serde_json::from_str::<Value>(&row.body).is_ok_and(|b| b["secret"] == true)).map(|row| row.setting.clone()).collect();
    if let Some(image) = store.image() {
        // The image is canonical JSON, so its confidential_settings array is read where it stands, not by parsing it all.
        let key = "\"confidential_settings\":";
        if let Some(at) = image.image.find(key) {
            let rest = &image.image[at + key.len()..];
            if let Some(end) = rest.find(']') {
                if let Ok(Value::Array(names)) = serde_json::from_str::<Value>(&rest[..=end]) {
                    hidden.extend(names.iter().filter_map(|n| n.as_str().map(str::to_string)));
                }
            }
        }
    }
    hidden
}
/// Records one capsule's live state for a profile (goal 24e, REQ-0045): `record` is {state, box, signals} as the app
/// resolved and measured them, `retention` how long this capsule's history is kept (keep_of), and `fresh` whether it is the
/// first the app sends for this capsule since it opened (or since a redraw paused its recording). A secret capsule, a value
/// of a confidential setting, an unknown capsule and anything malformed are refused, naming why. Each record covers from
/// its time to its held_ms, the last time the app saw that state. A record equal to the last that isn't fresh adds none:
/// it moves the last one's held_ms on to now. Any other adds a record; one that isn't fresh also moves the last one's
/// held_ms on to now, the moment its state changed, while a fresh one leaves it, so the time the app wasn't showing the
/// capsule (closed, crashed or showing a past revision) stays a gap no record covers. The records retention lets go -
/// beyond the newest count, or whose coverage ended before now less the span - are dropped in the same transaction.
/// Returns the new record's seq, or None when no record was added.
pub fn record_live_state(store: &mut impl Backend, profile: &str, capsule: &str, record: &str, retention: &str, fresh: bool) -> Result<Option<u64>, String> {
    if profile.is_empty() { return Err("A live-state record names its profile".into()); }
    let row = store.capsule(capsule).ok_or_else(|| format!("{capsule} is not a capsule in this world"))?;
    if serde_json::from_str::<Value>(&row.body).is_ok_and(|b| b["secret"] == true) {
        return Err(format!("{capsule} is a secret capsule, so its live state is never recorded"));
    }
    let (state, bounds, signals) = live_parts(record)?;
    let keep = keep_of(retention)?;
    let hidden = confidential_settings(store);
    let secret: Vec<&str> = state.as_object().into_iter().flat_map(|o| o.keys()).filter(|k| hidden.contains(*k)).map(String::as_str).collect();
    if !secret.is_empty() {
        return Err(format!("A live-state record never holds a secret value; leave out {}", secret.join(", ")));
    }
    let mut rows: Vec<LiveRecord> = store.live_rows(profile).into_iter().filter(|r| r.capsule == capsule).collect();
    let parse = |text: &str| serde_json::from_str::<Value>(text).unwrap_or(Value::Null);
    let now = store.now_ms();
    let span_ms = match keep { Keep::Span(span) => span, _ => 0 };
    let same = !fresh && rows.last().is_some_and(|last| parse(&last.state) == state && parse(&last.bounds) == bounds && parse(&last.signals) == signals);
    // The last record, held on to now: the record itself when it is the same, else the one before a change.
    let held = if fresh { None } else { rows.last_mut().map(|last| { last.held_ms = now.max(last.held_ms); last.seq }) };
    if same {
        rows.last_mut().expect("an equal record has a last one").span_ms = span_ms;
    } else {
        rows.push(LiveRecord { seq: 0, profile: profile.into(), capsule: capsule.into(), time_ms: now,
            state: state.to_string(), bounds: bounds.to_string(), signals: signals.to_string(), held_ms: now, span_ms });
    }
    let gone = match keep {
        Keep::Person => 0,
        Keep::Count(count) => rows.len().saturating_sub(usize::try_from(count).unwrap_or(usize::MAX)),
        Keep::Span(_) => live_cover(&rows, now).0,
    };
    let drop: Vec<u64> = rows[..gone].iter().map(|r| r.seq).collect();
    let last = rows.pop().expect("a record is kept or added");
    if same { return store.update_live(last, &drop).map(|_| None); }
    if let Some(before) = held.and_then(|seq| rows.iter().find(|r| r.seq == seq && !drop.contains(&seq))) {
        store.update_live(before.clone(), &[])?;
    }
    store.record_live(last, &drop).map(Some)
}
/// Where a profile's capsule history (its records in seq order) still covers at `now`: how many of its oldest records
/// a span retention has let go, and the first time it covers. Each record covers from its time to its held_ms. Under a
/// span (the last record's span_ms; 0 keeps every record) the times before now less the span are let go, so a record whose
/// coverage ended before then goes, and coverage starts at now less the span at the earliest.
fn live_cover(rows: &[LiveRecord], now: u64) -> (usize, u64) {
    let (Some(first), Some(last)) = (rows.first(), rows.last()) else { return (0, 0) };
    if last.span_ms == 0 { return (0, first.time_ms); }
    let from = now.saturating_sub(last.span_ms);
    let gone = rows.iter().position(|r| r.held_ms >= from).unwrap_or(rows.len());
    (gone, rows.get(gone).map_or(from, |r| r.time_ms.max(from)))
}
/// The live state that held for a profile's capsule at `time_ms` (goal 24e, REQ-0045): the last record kept by then,
/// while its coverage (to its held_ms) lasts. Its history covers the times from its first kept record (or now less a span
/// retention, if later) to its last record's held_ms; a time outside them, a time in a gap between one record's coverage
/// and the next record (the app wasn't showing the capsule), or a capsule with none, returns no record and names the range
/// and the gap. Only that profile's records are read, so another profile's history is never returned.
pub fn live_history_as_of(store: &impl Backend, capsule: &str, time_ms: u64, profile: &str) -> Result<LiveRecord, String> {
    let rows: Vec<LiveRecord> = store.live_rows(profile).into_iter().filter(|r| r.capsule == capsule).collect();
    let (gone, start) = live_cover(&rows, store.now_ms());
    let rows = &rows[gone..];
    let Some(last) = rows.last() else {
        return Err(format!("{capsule} has no live history for {profile}, so nothing is known of time {time_ms}"));
    };
    let range = format!("its live history covers {start} to {} (milliseconds since 1970)", last.held_ms);
    if time_ms < start { return Err(format!("Time {time_ms} is before {capsule}'s live history began; {range}")); }
    if time_ms > last.held_ms { return Err(format!("Time {time_ms} is after {capsule}'s last live-state record; {range}")); }
    let at = rows.iter().rposition(|r| r.time_ms <= time_ms).expect("a record holds from the first time");
    let held = &rows[at];
    if time_ms > held.held_ms {
        return Err(format!("Time {time_ms} is in a gap in {capsule}'s live history, from {} to {}, when the app wasn't showing it; {range}",
            held.held_ms, rows[at + 1].time_ms));
    }
    Ok(held.clone())
}
pub fn app_image(store: &impl Backend) -> Option<AppImage> { store.image() }

/// The same persisted notification read by the module and the native harness.
pub fn world_revision(store: &impl Backend) -> Option<WorldRevision> { store.notification() }

// A save keeps the image the notice already names, so it keeps when that image's text last changed (#1118).
fn revision_update(store: &impl Backend, revision: u64, image_revision: Option<u64>) -> Option<WorldRevision> {
    let changed = image_revision.and(world_revision(store).and_then(|row| row.image_changed));
    notice(store, revision, image_revision, changed)
}
fn notice(store: &impl Backend, revision: u64, image_revision: Option<u64>, image_changed: Option<u64>) -> Option<WorldRevision> {
    let row = WorldRevision { singleton:0, world_revision:revision, image_revision, image_changed };
    (world_revision(store).as_ref() != Some(&row)).then_some(row)
}

/// Whether two emitted images are the same but for the world revision each was emitted at (capsule-compiler emit.rs),
/// which a save of stored values alone changes and only a run's trace names (app/src/capsule-machines.ts compiledSource).
/// Each top-level entry is compared as written, not parsed into a tree.
fn same_text(a: &str, b: &str) -> bool {
    fn entries(text: &str) -> Option<Vec<(String, &str)>> {
        let top: std::collections::BTreeMap<String, &serde_json::value::RawValue> = serde_json::from_str(text).ok()?;
        Some(top.into_iter().filter(|(key, _)| key != "world_revision").map(|(key, raw)| (key, raw.get())).collect())
    }
    matches!((entries(a), entries(b)), (Some(x), Some(y)) if x == y)
}

/// Scheduled work: emit the newest committed world once, and replace the image in a separate transaction.
pub fn emit_app_image(store: &mut impl Backend) -> Result<(),String> {
    let mut world = store.world();
    if !world.ready { return Err("world loading is not complete".into()); }
    if !world.image_pending { return Ok(()); }
    let previous = store.image();
    let current = previous.as_ref().map(|image| image.revision);
    let image = if current.is_some_and(|revision| revision >= world.revision) {
        None
    } else {
        // Use authoritative documents, including stored values omitted from a warm session's source list.
        let documents = materialize(store.rows())?;
        let mut session = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&documents));
        let bytes = session.emit_documents(&[], world.revision).map_err(|refused| report(&refused))?;
        Some(AppImage { singleton:0, revision:world.revision, image:String::from_utf8(bytes).map_err(|e|e.to_string())? })
    };
    world.image_pending = false;
    let image_revision = image.as_ref().map(|image| image.revision).or(current);
    // #1118: an image whose text is the one already held keeps the revision that text first came at (that image's own
    // revision, in a store from before image_changed); a new text changes it to this revision.
    let kept = || world_revision(store).and_then(|row| row.image_changed).or(current);
    let image_changed = match (&image, &previous) {
        (Some(new), Some(old)) if same_text(&new.image, &old.image) => kept(),
        (Some(new), _) => Some(new.revision),
        (None, _) => kept(),
    };
    let notification = notice(store, world.revision, image_revision, image_changed);
    store.commit(Patch { world, image, notification, ..Patch::default() })
}

/// The capsules one audit run checks at most, unless a source document or a reference cycle is larger: the load batch
/// size spike S4 measured within the old host's per-call limits. On Convex one run of 4096 takes about half a second
/// (crates/capsule-store/README.md, "Limits").
pub const AUDIT_BATCH_CAPSULES: usize = 4096;

/// The scheduled audit's work (goal 26): check the next batch of the materialised world on the prefix the last run
/// checked, as an ordered load does, and record the verdict once the last batch is checked. A world that moved on since
/// the last run restarts the audit at the new revision; one already audited is left alone. Gives whether another run is
/// due. The verdict equals a full check of the world, since each batch closes its forward references and the load's
/// checked prefix is the same check.
pub fn audit_store(store: &mut impl Backend, batch_capsules: usize) -> Result<bool,String> {
    let world = store.world();
    if !world.ready { return Ok(false); }
    let now = store.now_ms();
    let fresh = StoreAudit { singleton:0, revision:world.revision, status:"running".into(), batch:0, batches:0,
        refusals:String::new(), started_ms:now, finished_ms:0 };
    let mut audit = match store.audit() {
        Some(audit) if audit.revision == world.revision && audit.status != "running" => return Ok(false),
        Some(audit) if audit.revision == world.revision => audit,
        _ => fresh.clone(),
    };
    // A prefix that can't be restored (a newer compiler, a lost row) is no finding about the world: start again.
    let carried = match (audit.batch, store.audit_state()) {
        (0, _) => Some(Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &[])),
        (_, Some(state)) => {
            let mut binding = expected_binding(&world);
            binding.catalogues = state.catalogues;
            Session::restore_state(&state.bytes, &binding).ok()
        }
        _ => None,
    };
    let Some(mut session) = carried else { return store.commit_audit(fresh, None, true).map(|_| true) };
    let outcome = (|| -> Result<Option<AuditState>,String> {
        let documents = audited_documents(store.rows())?;
        let plan = order_load(&documents, batch_capsules)?;
        audit.batches = plan.len() as u64;
        let index = audit.batch as usize;
        let batch = plan.get(index).ok_or_else(|| format!("audit batch {index} is past the world's {} batches", plan.len()))?;
        let checked = session.load_documents(&borrowed(batch), world.revision);
        if !checked.accepted() { return Err(report(&checked)); }
        if index + 1 < plan.len() {
            let catalogues = session.state_binding(world.revision).catalogues;
            return Ok(Some(AuditState { singleton:0, catalogues, bytes:session.save_state(world.revision)? }));
        }
        // The stored person state and lasting values are checked against the whole world, as a rebuilt session holds them.
        seed_held(&mut session, store, world.revision)?;
        Ok(None)
    })();
    match outcome {
        Ok(Some(state)) => { audit.batch += 1; store.commit_audit(audit, Some(state), true).map(|_| true) }
        Ok(None) => {
            audit.batch = audit.batches; audit.status = "passed".into(); audit.finished_ms = now;
            store.commit_audit(audit, None, false).map(|_| false)
        }
        Err(refusals) => {
            audit.status = "failed".into(); audit.refusals = refusals; audit.finished_ms = now;
            store.commit_audit(audit, None, false).map(|_| false)
        }
    }
}
/// The world the audit checks: every stored document except the change sets kept beside it (the shipped examples of
/// proposed changes). Those are proposals, not world content; checking one tries it against the whole world, which at
/// 50,000 capsules costs about a full check per run and no reducer call fits, while the schema suite checks the
/// examples on every build. Every row is still read, so an unreadable change set is still named.
pub fn audited_documents(rows: Rows) -> Result<Vec<(String, String)>, String> {
    Ok(materialize_values(rows)?.into_iter().filter(|(_, doc)| doc["schema"] != "capsuleer/change-set@1")
        .map(|(name, doc)| (name, doc.to_string())).collect())
}
/// The world a client opens to check its change sets before sending them (ARC-0014; capsule-compiler-wasm's capc_open):
/// the documents the audit checks, with only the setting values setting_values gives the reader, plus the reader's own
/// person state and the lasting values lasting_values gives them, in the form the session's seeds take. Another
/// person's personal values and another profile's rows are never in it (REQ-0022). The client builds from it the
/// session the store builds from its rows, so a change set of the reader's own is checked as the store will check it.
pub fn client_world(store: &impl Backend, profile: Option<&str>) -> Result<String,String> {
    let world = store.world();
    if !world.ready { return Err("world loading is not complete".into()); }
    let mut rows = store.rows();
    // A stored value is a document of its own: a value withheld from the reader takes its document with it.
    let readable: std::collections::BTreeSet<String> = setting_values(store, None, profile).into_iter().map(|v| v.id).collect();
    let withheld: std::collections::BTreeSet<u64> = rows.settings.iter().filter(|v| !readable.contains(&v.id)).map(|v| v.document).collect();
    rows.documents.retain(|d| !withheld.contains(&d.ordinal));
    rows.settings.retain(|v| !withheld.contains(&v.document));
    let documents = audited_documents(rows)?;
    let state = profile.filter(|p| !p.is_empty()).map(|p| store.profile_rows(p)).unwrap_or_default();
    Ok(json!({"world_revision": world.revision, "documents": documents, "person_state": person_seeds(state)?,
              "lasting": lasting_seeds(lasting_values(store, profile))?}).to_string())
}
/// The store audit's report, read by the module's procedure and the native harness.
pub fn store_audit(store: &impl Backend) -> Option<StoreAudit> { store.audit() }

fn order_load(documents: &[(String,String)], batch_capsules: usize) -> Result<Vec<Vec<(String,String)>>,String> {
    use std::collections::{BTreeSet, HashMap};
    let parsed: Vec<Value> = documents.iter().map(|(_,text)| serde_json::from_str(text).map_err(|e|e.to_string())).collect::<Result<_,_>>()?;
    let mut providers: HashMap<String,BTreeSet<usize>> = HashMap::new();
    for (index, doc) in parsed.iter().enumerate() {
        let mut declare = |name: &str| { if !name.is_empty() { providers.entry(name.into()).or_default().insert(index); } };
        for field in ["id", "name"] { if let Some(id) = doc[field].as_str() { declare(id); } }
        if doc["schema"] == "capsuleer/setting-value@1" { declare(&setting_id(doc)); }
        for field in ["capsules", "settings", "types", "units", "events", "effects", "ops", "renderers"] {
            for value in doc[field].as_array().into_iter().flatten() {
                for key in ["id", "name"] { if let Some(id) = value[key].as_str() { declare(id); } }
            }
        }
        if doc["schema"] == "capsuleer/package@1" || doc["schema"] == "capsuleer/text@1" {
            let field = if doc["schema"] == "capsuleer/text@1" { "entries" } else { "text" };
            for key in doc[field].as_object().into_iter().flat_map(|v|v.keys()) { declare(key); }
        }
    }
    fn references(value: &Value, providers: &HashMap<String,BTreeSet<usize>>, last: &mut usize) {
        match value {
            Value::String(name) => if let Some(indices) = providers.get(name) { if let Some(index) = indices.last() { *last = (*last).max(*index); } },
            Value::Array(items) => for item in items { references(item, providers, last); },
            Value::Object(items) => for (name,item) in items {
                if let Some(indices) = providers.get(name) { if let Some(index) = indices.last() { *last = (*last).max(*index); } }
                references(item, providers, last);
            },
            _ => (),
        }
    }
    let mut through: Vec<_> = (0..parsed.len()).collect();
    for (i,doc) in parsed.iter().enumerate() { references(doc, &providers, &mut through[i]); }
    // A change set's set and reset entries address stored values, which declare no id or name of their own.
    for (i,doc) in parsed.iter().enumerate().filter(|(_,doc)| doc["schema"] == "capsuleer/change-set@1") {
        let addresses = list(&doc["set"]).iter().map(|entry| setting_id(&entry["value"])).chain(list(&doc["reset"]).iter().map(setting_id));
        for address in addresses {
            if let Some(index) = providers.get(&address).and_then(|indices| indices.last()) { through[i] = through[i].max(*index); }
        }
    }
    let count = |doc: &Value| if doc["schema"] == "capsuleer/capsule@1" { 1 } else { doc["capsules"].as_array().map_or(0,Vec::len) };
    let mut batches = vec![];
    let mut start = 0;
    while start < documents.len() {
        let (mut end, mut scanned, mut capsules) = (start, start, 0);
        loop {
            while scanned <= end {
                end = end.max(through[scanned]);
                capsules += count(&parsed[scanned]); scanned += 1;
            }
            if end + 1 == documents.len() || capsules + count(&parsed[end+1]) > batch_capsules { break; }
            end += 1;
        }
        batches.push(documents[start..=end].to_vec()); start = end + 1;
    }
    Ok(batches)
}

/// Recreate named compiler inputs in their original order, keeping capsules and locale entries in their tables.
pub fn materialize(rows: Rows) -> Result<Vec<(String, String)>, String> {
    Ok(materialize_values(rows)?.into_iter().map(|(name, doc)| (name, doc.to_string())).collect())
}
fn materialize_values(rows: Rows) -> Result<Vec<(String, Value)>, String> {
    let mut docs: BTreeMap<u64, (String, Value)> = rows.documents.into_iter().filter(|d| d.active).map(|d| {
        serde_json::from_str(&d.template).map(|v| (d.ordinal,(d.name.clone(),v))).map_err(|e| format!("source document {} ({}): {e}", d.ordinal, d.name))
    }).collect::<Result<_,_>>()?;
    let mut capsules = rows.capsules;
    capsules.sort_by_key(|c| (c.document,c.slot));
    for c in capsules {
        let (_, doc) = docs.get_mut(&c.document).ok_or_else(|| format!("capsule {} has no source document", c.id))?;
        let value: Value = serde_json::from_str(&c.body).map_err(|e| format!("capsule {}: {e}", c.id))?;
        if c.standalone { *doc = value; }
        else { doc["capsules"].as_array_mut().ok_or_else(|| format!("capsule {}'s document is not a package or core catalogue", c.id))?.push(value); }
    }
    let mut text = rows.text;
    text.sort_by(|a,b| a.id.cmp(&b.id));
    for t in text {
        let (_, doc) = docs.get_mut(&t.document).ok_or_else(|| format!("text {} has no source document", t.id))?;
        let field = if doc["schema"] == "capsuleer/text@1" { "entries" } else { "text" };
        doc[field][&t.key] = json!(t.value);
    }
    for v in rows.settings {
        let (_, doc) = docs.get_mut(&v.document).ok_or_else(|| format!("setting value {} has no source document", v.id))?;
        *doc = serde_json::from_str(&v.body).map_err(|e| format!("setting value {}: {e}", v.id))?;
    }
    Ok(docs.into_values().collect())
}
fn split(ordinal: u64, name: String, text: String, out: &mut Rows) -> Result<(), String> {
    let mut doc: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let tag = doc["schema"].as_str().unwrap_or("").to_string();
    if tag == "capsuleer/capsule@1" {
        out.capsules.push(Capsule { id: doc["id"].as_str().ok_or("capsule id is missing")?.into(), document:ordinal, slot:0, standalone:true, body:doc.to_string() });
        doc = Value::Null;
    } else if tag == "capsuleer/setting-value@1" {
        out.settings.push(setting_row(&doc, ordinal));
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
    out.documents.push(Document { ordinal, name, template:doc.to_string(), active:true });
    Ok(())
}
/// Only checked, numbered prefixes are loaded. Sealing changes no compiler verdict.
pub fn load_world_batch(store: &mut impl Backend, batch: &str, finish: bool) -> Result<(), String> {
    let world = store.world();
    if world.ready { return Err("the checked world is sealed; use apply_change_set".into()); }
    let input: Value = serde_json::from_str(batch).map_err(|e| format!("invalid load batch: {e}"))?;
    if input.get("sequence").is_some() { return load_ordered_batch(store, input, finish); }
    if world.load_total != 0 { return Err("continue the ordered load with its next numbered batch".into()); }
    // Retain the small, one-call fixture form. Multi-call loaders must declare
    // their batch count up front, so a missing batch cannot be mistaken for EOF.
    if !finish || !input.is_array() { return Err("use numbered dependency-complete load batches".into()); }
    load_ordered_batch(store,json!({"sequence":0,"total":1,"documents":input}),true)
}

/// Numbered, dependency-complete batches. Transport chunks stage only bytes; the
/// last chunk checks exactly one complete batch and commits its checked prefix.
fn load_ordered_batch(store: &mut impl Backend, input: Value, finish: bool) -> Result<(),String> {
    let mut world = store.world();
    let sequence = input["sequence"].as_u64().ok_or("load sequence must be an integer")?;
    let total = input["total"].as_u64().filter(|n| *n > 0).ok_or("load total must be positive")?;
    if sequence != world.load_next || sequence >= total || (world.load_total != 0 && total != world.load_total) {
        return Err("load batch is missing, repeated, or belongs to a different batch count".into());
    }
    world.load_total = total;
    let mut patch = Patch::default();
    let pending = store.document(world.next_document);
    let documents = if input.get("text").is_some() {
        if input.as_object().unwrap().len() != 5 { return Err("load chunk requires sequence, total, offset, text and last".into()); }
        let offset = input["offset"].as_u64().ok_or("load chunk offset must be a byte count")?;
        let text = input["text"].as_str().filter(|s| !s.is_empty()).ok_or("load chunk text must not be empty")?;
        let last = input["last"].as_bool().ok_or("load chunk last must be a boolean")?;
        let mut row = pending.clone().unwrap_or(Document { ordinal:world.next_document, name:String::new(), template:String::new(), active:false });
        if row.active || row.template.len() as u64 != offset { return Err("load chunk does not continue its pending batch at the byte offset".into()); }
        row.template.push_str(text);
        if pending.is_some() { patch.delete_documents.push(row.ordinal); }
        if !last {
            if finish { return Err("cannot seal an incomplete load batch".into()); }
            patch.rows.documents.push(row); patch.world = world;
            return store.commit(patch);
        }
        serde_json::from_str(&row.template).map_err(|e| format!("invalid complete load batch: {e}"))?
    } else {
        if input.as_object().unwrap().len() != 3 || pending.is_some() { return Err("complete the pending load chunk before another batch".into()); }
        input["documents"].clone()
    };
    let documents: Vec<(String,String)> = serde_json::from_value(documents).map_err(|e| format!("load documents must be [name,text] pairs: {e}"))?;
    if documents.is_empty() { return Err("ordered load batch is empty".into()); }
    if finish != (sequence + 1 == total) { return Err("only the last declared batch can seal the world".into()); }
    let mut cache = store.take_cache();
    // Loads keep revision zero. A host-aborted transaction can leave memory one
    // prefix ahead, so revision alone cannot identify the authoritative session.
    if cache.0.as_ref().is_some_and(|(revision,session)| *revision != world.revision || session.document_count() as u64 != world.documents) {
        cache = SessionCache::default();
    }
    let result = (|| {
        if cache.0.is_none() {
            let session = if world.documents == 0 {
                Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &[])
            } else {
                store.checkpoint().filter(|s| s.store_lock == store_lock())
                    .ok_or_else(|| "checked load prefix has no compatible saved state".to_string())
                    .and_then(|s| Session::restore_state(&s.bytes, &expected_binding(&world)))?
            };
            cache.0 = Some((world.revision,session));
        }
        let checked = cache.0.as_mut().unwrap().1.load_documents(&borrowed(&documents),world.revision);
        if !checked.accepted() { return Err(report(&checked)); }
        let (_,session) = cache.0.take().unwrap();
        for (name,text) in documents {
            let value: Value = serde_json::from_str(&text).unwrap();
            if value["schema"] == "capsuleer/change-set@1" { world.trials.push(world.next_document); }
            split(world.next_document,name,text,&mut patch.rows)?;
            world.next_document += 1;
        }
        // The compiler accepts two stored values at one address; the table keeps one row per address.
        let mut addresses = std::collections::BTreeSet::new();
        if let Some(v) = patch.rows.settings.iter().find(|v| store.setting(&v.id).is_some() || !addresses.insert(&v.id)) {
            return Err(format!("stored setting value {} occurs more than once; store one value per address", v.id));
        }
        world.load_next += 1;
        world.documents = world.next_document;
        world.catalogues = session.state_binding(world.revision).catalogues;
        world.ready = finish;
        world.image_pending = finish;
        patch.checkpoint = Some(checkpoint(&session,world.revision)?);
        if finish { patch.notification = revision_update(store, world.revision, None); }
        patch.world = world.clone();
        store.commit(patch)?;
        cache.0 = Some((world.revision,session));
        Ok(())
    })();
    store.put_cache(cache);
    result
}
fn prepare(store: &impl Backend, session: &Session, name: &str, change: &Value, accepted: Option<&capsule_compiler::AcceptedChange>) -> Result<Patch,String> {
    let mut patch = Patch { world:store.world(), ..Patch::default() };
    let revision = patch.world.revision + 1;
    // Session::advance drops baseline trial documents. Retain their original evidence as inactive rows,
    // so a restart's full check does not replay old change sets at the new world revision.
    for ordinal in std::mem::take(&mut patch.world.trials) {
        if let Some(mut document) = store.document(ordinal) {
            document.active = false;
            patch.delete_documents.push(ordinal);
            patch.rows.documents.push(document);
            patch.world.documents -= 1;
        }
    }
    for (index, entry) in change["put"].as_array().unwrap().iter().enumerate() {
        let c = &entry["capsule"];
        let id = c["id"].as_str().unwrap();
        let mut row = store.capsule(id).unwrap_or_else(|| {
            let ordinal = patch.world.next_document;
            patch.world.next_document += 1;
            patch.rows.documents.push(Document { ordinal, name:format!("{name}@{revision}.put[{index}].capsule"), template:"null".into(), active:true });
            Capsule { id:id.into(), document:ordinal, slot:0, standalone:true, body:String::new() }
        });
        row.body = c.to_string(); patch.rows.capsules.push(row);
    }
    // Ticket 2608: each type is one document row, written where the checked world declares it, as Session::advance
    // writes it: a standalone type replaces its document's template, a package's type its slot in the package
    // template's types, and a new type gets a document of its own, named as a new capsule's is.
    let mut retyped: BTreeMap<u64, (Document, Value)> = BTreeMap::new();
    for (index, entry) in list(&change["types"]).iter().enumerate() {
        let t = &entry["type"];
        let Some((source, slot)) = session.type_source(t["id"].as_str().unwrap_or("")) else {
            let ordinal = patch.world.next_document;
            patch.world.next_document += 1;
            patch.rows.documents.push(Document { ordinal, name:format!("{name}@{revision}.types[{index}].type"), template:t.to_string(), active:true });
            continue;
        };
        let document = store.named_document(&source).ok_or_else(|| format!("type {} has no stored source document {source:?}", t["id"]))?;
        let (_, template) = match retyped.entry(document.ordinal) {
            std::collections::btree_map::Entry::Occupied(at) => at.into_mut(),
            std::collections::btree_map::Entry::Vacant(at) => {
                let template = serde_json::from_str(&document.template).map_err(|e| e.to_string())?;
                at.insert((document, template))
            }
        };
        match slot {
            Some(slot) => *template["types"].get_mut(slot).ok_or_else(|| format!("{source} has no types[{slot}]"))? = t.clone(),
            None => *template = t.clone(),
        }
    }
    // A rewritten template replaces its row: deleted and inserted in the same patch, as a trial's row is, since ordinal is
    // the document table's primary key. The count below then nets each replaced row out.
    for (_, (mut document, template)) in retyped {
        document.template = template.to_string();
        patch.delete_documents.push(document.ordinal);
        patch.rows.documents.push(document);
    }
    // Ticket 2697: a theme replaces the row of the held document that declares it, as Session::advance replaces the
    // document, and a new theme is a document row of its own, named as a new type's is. The next emit carries it.
    for (index, theme) in list(&change["themes"]).iter().enumerate() {
        match session.theme_source(theme["id"].as_str().unwrap_or("")) {
            Some(source) => {
                let mut document = store.named_document(&source).ok_or_else(|| format!("theme {} has no stored source document {source:?}", theme["id"]))?;
                document.template = theme.to_string();
                patch.delete_documents.push(document.ordinal);
                patch.rows.documents.push(document);
            }
            None => {
                let ordinal = patch.world.next_document;
                patch.world.next_document += 1;
                patch.rows.documents.push(Document { ordinal, name:format!("{name}@{revision}.themes[{index}].theme"), template:theme.to_string(), active:true });
            }
        }
    }
    // Ticket 2649: a setting catalogue revision rewrites the catalogue's and the ledger's rows as Session::advance writes
    // their documents, and a carried migration is a document row of its own, named as a new type's is. The step's
    // migration moves the held values it maps or retires: stored values in place, a retired one leaving with its
    // document as a reset's does, and capsules' own values. The set's own puts, sets and resets stay as written.
    let own_capsules: Vec<&str> = list(&change["put"]).iter().map(|e| &e["capsule"]).chain(list(&change["delete"])).filter_map(|e| e["id"].as_str()).collect();
    let own_values: Vec<String> = list(&change["set"]).iter().map(|e| setting_id(&e["value"])).chain(list(&change["reset"]).iter().map(setting_id)).collect();
    for (index, entry) in list(&change["catalogues"]).iter().enumerate() {
        let catalogue = session.catalogue_revision(entry)?;
        for (source, template) in [Some(catalogue.catalogue), catalogue.ledger].into_iter().flatten() {
            let mut document = store.named_document(&source).ok_or_else(|| format!("the setting catalogue has no stored source document {source:?}"))?;
            document.template = template.to_string();
            patch.delete_documents.push(document.ordinal);
            patch.rows.documents.push(document);
        }
        if let Some(migration) = &catalogue.carried {
            let ordinal = patch.world.next_document;
            patch.world.next_document += 1;
            patch.rows.documents.push(Document { ordinal, name:format!("{name}@{revision}.catalogues[{index}].migration"), template:migration.to_string(), active:true });
        }
        if list(&catalogue.migration["steps"]).is_empty() { continue; }
        for row in store.settings().into_iter().filter(|row| !own_values.contains(&row.id)) {
            let mut body: Value = serde_json::from_str(&row.body).map_err(|e| e.to_string())?;
            match capsule_compiler::migrated_value(&catalogue.migration, &row.setting, &body["value"]) {
                Some(Some(to)) => { body["value"] = to; patch.rows.settings.push(SettingValue { body:body.to_string(), ..row }); }
                Some(None) => { patch.delete_documents.push(row.document); patch.delete_settings.push(row.id); }
                None => {}
            }
        }
        for mut row in store.rows().capsules.into_iter().filter(|row| !own_capsules.contains(&row.id.as_str())) {
            let mut body: Value = serde_json::from_str(&row.body).map_err(|e| e.to_string())?;
            let Some(values) = body.get_mut("values").and_then(Value::as_object_mut) else { continue };
            if capsule_compiler::migrate_own_values(&catalogue.migration, values) { row.body = body.to_string(); patch.rows.capsules.push(row); }
        }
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
                    patch.rows.documents.push(Document { ordinal, name:format!("{name}@{revision}.text.{locale}"), template:json!({"schema":"capsuleer/text@1","locale":locale,"entries":{}}).to_string(), active:true });
                    ordinal
                });
                TextEntry { id, document, locale:locale.clone(), key:key.clone(), value:String::new() }
            });
            row.value = value.as_str().unwrap().into(); patch.rows.text.push(row);
        }
    }
    // A set replaces its address's row in place; a new address gets its own source document, as a new capsule does.
    for (index, entry) in list(&change["set"]).iter().enumerate() {
        let value = &entry["value"];
        let document = match store.setting(&setting_id(value)) {
            Some(old) => old.document,
            None => {
                let source = format!("{name}@{revision}.set[{index}].value");
                // The compiler's advance indexes only its own generated names, so the store checks the ones it adds.
                if store.document_named(&source) {
                    let mut error = capsule_compiler::Diagnostic::new(capsule_compiler::Phase::Resolve, "R_DOCUMENT_NAME", "", &source,
                        format!("source name {source:?} is already a stored source document"));
                    error.fix = "Give every source document a unique name before checking or saving the world.".into();
                    return Err(error.json().to_string());
                }
                let ordinal = patch.world.next_document;
                patch.world.next_document += 1;
                patch.rows.documents.push(Document { ordinal, name:source, template:"null".into(), active:true });
                ordinal
            }
        };
        patch.rows.settings.push(setting_row(value, document));
    }
    for entry in list(&change["reset"]) {
        let id = setting_id(entry);
        if let Some(old) = store.setting(&id) { patch.delete_documents.push(old.document); }
        patch.delete_settings.push(id);
    }
    // Person state is a row per address, never a source document; the compiler's advance holds the same rows.
    for entry in list(&change["state"]) {
        let text = |field: &str| entry[field].as_str().unwrap_or("").to_string();
        let replaces = entry["replaces_revision"].as_f64().map_or(0, |r| r as u64);
        patch.states.push(PersonState { id:person_state_id(entry), profile:text("profile"), capsule:text("capsule"), field:text("field"),
            revision:replaces + 1, value:entry["value"].to_string() });
    }
    for entry in list(&change["state_reset"]) { patch.delete_states.push(person_state_id(entry)); }
    // Lasting values are rows the same way, keyed as the compiler holds them.
    for entry in list(&change["lasting"]) {
        let text = |field: &str| entry[field].as_str().unwrap_or("").to_string();
        let replaces = entry["replaces_revision"].as_f64().map_or(0, |r| r as u64);
        patch.lasting.push(LastingValue { id:lasting_id(entry), profile:text("profile"), variable:text("variable"),
            instance:text("instance"), revision:replaces + 1, value:entry["value"].to_string() });
    }
    for entry in list(&change["lasting_reset"]) { patch.delete_lasting.push(lasting_id(entry)); }
    // Decision use_revision_latest: each held revision the compiler holds for an exact use is a document row of its own,
    // under the source name Session::advance gives it, and one it drops leaves with its row.
    if let Some(accepted) = accepted {
        let (written, dropped) = accepted.held_revisions();
        for (source, doc) in written {
            let ordinal = patch.world.next_document;
            patch.world.next_document += 1;
            patch.rows.documents.push(Document { ordinal, name:source.clone(), template:doc.to_string(), active:true });
        }
        for source in dropped {
            let document = store.named_document(source).ok_or_else(|| format!("held revision {source:?} has no stored document"))?;
            patch.delete_documents.push(document.ordinal);
        }
    }
    patch.world.documents += patch.rows.documents.len() as u64;
    patch.world.documents -= patch.delete_documents.len() as u64;
    patch.world.revision += 1;
    Ok(patch)
}
/// set, reset, state, state_reset, lasting and lasting_reset are optional in a change set.
fn list(v: &Value) -> &[Value] { v.as_array().map(Vec::as_slice).unwrap_or(&[]) }
/// Check first, then write one prepared transaction. No compiler rules are reimplemented here.
/// Every capsule a source document holds: the document itself, or a package's or core catalogue's capsules.
fn capsules_in(doc: &mut Value) -> Vec<&mut Value> {
    if doc["schema"] == "capsuleer/capsule@1" { return vec![doc]; }
    doc.get_mut("capsules").and_then(Value::as_array_mut).map(|all| all.iter_mut().collect()).unwrap_or_default()
}
/// ARC-0007 point 11, the orchestrator's ruling of 23 Nov 2026: a system setting catalogue step whose new defaults widen
/// a limit-named output past the ports joined to it widens those copies as a core adoption does (adopt_shipped_core).
/// The world as the step would leave it (its catalogue, ledger and carried migration, and the held values the migration
/// moves) is widened with capsule_compiler::widen_documents, the raises are written on the world as it stands, and the
/// session for checking the set again is built from that. Each widened capsule keeps its revision; its body as the step
/// leaves it is returned. None when the set isn't a system catalogue step, nothing is raised, or the raises can't bring
/// the world to acceptance (a side the catalogue or a capsule type fixes isn't raised): the set's own refusal stands.
fn catalogue_step_widening(store: &impl Backend, session: &Session, name: &str, text: &str, revision: u64) -> Option<(Session, Vec<(String, Value)>)> {
    let change: Value = serde_json::from_str(text).ok()?;
    if change["made_by"]["kind"] != "system" || list(&change["catalogues"]).is_empty() { return None; }
    let current = materialize_values(store.rows()).ok()?;
    let mut stepped = current.clone();
    for (index, entry) in list(&change["catalogues"]).iter().enumerate() {
        let step = session.catalogue_revision(entry).ok()?;
        for (source, template) in [Some(step.catalogue), step.ledger].into_iter().flatten() {
            let (_, doc) = stepped.iter_mut().find(|(n, _)| *n == source)?;
            *doc = template;
        }
        if let Some(migration) = step.carried { stepped.push((format!("{name}.catalogues[{index}].migration"), migration)); }
        stepped.retain_mut(|(_, doc)| {
            if doc["schema"] == "capsuleer/setting-value@1" {
                let setting = doc["setting"].as_str().unwrap_or_default().to_string();
                return match capsule_compiler::migrated_value(&step.migration, &setting, &doc["value"]) {
                    Some(Some(to)) => { doc["value"] = to; true }
                    Some(None) => false,
                    None => true,
                };
            }
            for capsule in capsules_in(doc) {
                if let Some(values) = capsule.get_mut("values").and_then(Value::as_object_mut) { capsule_compiler::migrate_own_values(&step.migration, values); }
            }
            true
        });
    }
    // The step's text too (the refresh's catalogue step carries the text its new settings name).
    with_text(&mut stepped, name, &change["text"]);
    let widening = capsule_compiler::widen_documents(stepped, revision, |docs| Session::from_documents(embedded::SCHEMAS, embedded::INDEX, docs));
    if widening.widened.is_empty() || !widening.report.accepted() { return None; }
    // A raise moves a type's bound, never a value, so each widened capsule keeps the own values it holds now.
    let mut raised = current;
    for (id, widened_body) in &widening.widened {
        let held = raised.iter_mut().flat_map(|(_, doc)| capsules_in(doc)).find(|c| c["id"] == json!(id))?;
        let values = held.get("values").cloned();
        *held = widened_body.clone();
        match values { Some(values) => held["values"] = values, None => { held.as_object_mut()?.remove("values"); } }
    }
    let texts: Vec<(String, String)> = raised.iter().map(|(n, v)| (n.clone(), v.to_string())).collect();
    let mut checking = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&texts));
    if !checking.check_documents(&[], revision).accepted() { return None; }
    seed_held(&mut checking, store, revision).ok()?;
    Some((checking, widening.widened))
}
/// A set's text written into the documents as the store keeps it: a key's held entry in place, else a text document of
/// its own per locale.
fn with_text(docs: &mut Vec<(String, Value)>, name: &str, text: &Value) {
    for (locale, entries) in text.as_object().into_iter().flatten() {
        let mut own = serde_json::Map::new();
        for (key, value) in entries.as_object().into_iter().flatten() {
            let held = docs.iter_mut().map(|(_, d)| d).find_map(|d| {
                let field = if d["schema"] == "capsuleer/text@1" { if d["locale"] != json!(locale) { return None; } "entries" } else { "text" };
                d.get_mut(field)?.get_mut(key)
            });
            match held { Some(held) => *held = value.clone(), None => { own.insert(key.clone(), value.clone()); } }
        }
        if !own.is_empty() { docs.push((format!("{name}.text.{locale}"), json!({"schema":"capsuleer/text@1","locale":locale,"entries":own}))); }
    }
}
/// Each held value a setting catalogue step's migration moves, as prepare moves it (REQ-0010 point 4: a value a step maps
/// or retires is listed, never cut silently): capsules' own values as {capsule, setting, from, to}, stored values with
/// their scope too; `to` is null for a value retired. The set's own puts, deletes, sets and resets stay as written.
fn migration_moves(store: &impl Backend, session: &Session, change: &Value) -> Vec<Value> {
    let own_capsules: Vec<&str> = list(&change["put"]).iter().map(|e| &e["capsule"]).chain(list(&change["delete"])).filter_map(|e| e["id"].as_str()).collect();
    let own_values: Vec<String> = list(&change["set"]).iter().map(|e| setting_id(&e["value"])).chain(list(&change["reset"]).iter().map(setting_id)).collect();
    let mut moves = vec![];
    for entry in list(&change["catalogues"]) {
        let Ok(step) = session.catalogue_revision(entry) else { continue };
        if list(&step.migration["steps"]).is_empty() { continue; }
        for row in store.settings().into_iter().filter(|row| !own_values.contains(&row.id)) {
            let Ok(body) = serde_json::from_str::<Value>(&row.body) else { continue };
            if let Some(to) = capsule_compiler::migrated_value(&step.migration, &row.setting, &body["value"]) {
                moves.push(json!({"capsule": row.capsule, "setting": row.setting, "scope": row.scope, "from": body["value"], "to": to}));
            }
        }
        for row in store.rows().capsules.into_iter().filter(|row| !own_capsules.contains(&row.id.as_str())) {
            let Ok(body) = serde_json::from_str::<Value>(&row.body) else { continue };
            let Some(values) = body["values"].as_object() else { continue };
            for (setting, value) in values {
                if let Some(to) = capsule_compiler::migrated_value(&step.migration, setting, value) {
                    moves.push(json!({"capsule": row.id, "setting": setting, "from": value, "to": to}));
                }
            }
        }
    }
    moves
}
pub fn apply_change_set(store: &mut impl Backend, name: &str, text: &str, meter: &mut impl Meter) -> Result<String,String> {
    let mut cache = store.take_cache();
    let result = apply_cached(store, name, text, meter, &mut cache, vec![]);
    store.put_cache(cache);
    result
}
/// Saves a command (goal 25c, REQ-0048): its change set as apply_change_set saves it, and its effects as requests awaiting
/// approval for `profile`, tied to the revision the change set makes, in the same transaction. `requests` is a JSON array
/// of {effect, ports}, checked before anything else; a refusal of either saves neither.
pub fn apply_command(store: &mut impl Backend, name: &str, text: &str, profile: &str, requests: &str, meter: &mut impl Meter) -> Result<String,String> {
    let requests = command_requests(store, profile, requests)?;
    let mut cache = store.take_cache();
    let result = apply_cached(store, name, text, meter, &mut cache, requests);
    store.put_cache(cache);
    result
}
/// The effect a command may request (goal 25c): one of the shipped core catalogue's effects with a request lifetime.
fn requestable(id: &str) -> Option<Value> {
    let core: Value = serde_json::from_str(shipped_core()).ok()?;
    list(&core["effects"]).iter().find(|e| e["id"] == id && e["request_lifetime_ms"].as_u64().is_some()).cloned()
}
/// A command's requests (goal 25c), checked before anything is saved: each {effect, ports}, an effect a command may
/// request, its ports exactly the effect's, each a string - text not empty and no longer than its max_bytes, a capsule
/// ref a capsule the store holds. Anything else is refused, naming the request by its place.
fn command_requests(store: &impl Backend, profile: &str, text: &str) -> Result<Vec<EffectRequest>,String> {
    if profile.is_empty() { return Err("A command's requests need the profile they are for.".into()); }
    let requests: Value = serde_json::from_str(text).map_err(|e| format!("A command's requests are not JSON: {e}"))?;
    let Some(requests) = requests.as_array() else { return Err("A command's requests are a JSON array.".into()) };
    let now = store.now_ms();
    requests.iter().enumerate().map(|(at, request)| {
        let Some(entry) = request.as_object().filter(|o| o.len() == 2 && o.contains_key("effect") && o.contains_key("ports")) else {
            return Err(format!("Request {at} is not {{effect, ports}}."));
        };
        let id = entry["effect"].as_str().unwrap_or_default();
        // An effect that gives an answer (REQ-0013, an outside call) answers only a script's step, never a command.
        let effect = requestable(id).filter(|e| e.get("answers").is_none())
            .ok_or_else(|| format!("Request {at}: {} is not an effect a command can request.", entry["effect"]))?;
        let ports = entry["ports"].as_object().ok_or_else(|| format!("Request {at}: its ports are not an object."))?;
        let declared = list(&effect["ports"]);
        let names: Vec<&str> = declared.iter().map(|p| p["name"].as_str().unwrap_or_default()).collect();
        if ports.len() != names.len() || names.iter().any(|name| !ports.contains_key(*name)) {
            return Err(format!("Request {at}: {id} takes exactly its ports {}.", names.join(", ")));
        }
        for (port, name) in declared.iter().zip(&names) {
            let vt = &port["value_type"];
            let Some(value) = ports[*name].as_str() else { return Err(format!("Request {at}: {id}'s {name} is not text.")) };
            let fits = match vt["kind"].as_str() {
                Some("ref") if vt["to"] == "capsule" => store.capsule(value).is_some(),
                Some("text") => !value.is_empty() && vt["max_bytes"].as_u64().is_none_or(|max| value.len() as u64 <= max),
                _ => return Err(format!("Request {at}: {id}'s {name} takes a value a command can't send.")),
            };
            if !fits { return Err(format!("Request {at}: {value:?} doesn't fit {id}'s {name}.")); }
        }
        let lifetime = effect["request_lifetime_ms"].as_u64().unwrap_or_default();
        Ok(EffectRequest { id:0, profile:profile.into(), revision:0, effect:id.into(), ports:entry["ports"].to_string(),
            state:"awaiting".into(), made_ms:now, expires_ms:now.saturating_add(lifetime), ended_ms:0, reason:String::new() })
    }).collect()
}
/// The effects a script run may ask the person to approve (goal 28e): the shipped core's effects with a request lifetime
/// that the files handler runs, such as save_file, and (REQ-0013) the request handler's that give an answer: the outside
/// calls, whose step waits for it.
fn run_requestable(id: &str) -> Option<Value> {
    requestable(id).filter(|effect| effect["handler"] == "files" || (effect["handler"] == "request" && effect.get("answers").is_some()))
}
/// Whether an effect a run may request gives an answer (REQ-0013): the handler settles its request done before it acts,
/// so one refused or expired elsewhere does nothing, and failed after that when it couldn't.
fn answering(id: &str) -> bool {
    run_requestable(id).is_some_and(|effect| effect.get("answers").is_some())
}
/// Whether a port's value fits its declared type, for the shapes a run's request carries: text within max_bytes, a whole
/// number within its range, a record holding exactly its fields, each required one present and fitting, and a capsule
/// the store holds (a folder save's group capsule, BRN-0141); and for an outside call's (REQ-0013) one of a choice's
/// values, an optional's absence (null) or value, a list within its max_items of fitting items, and a secret as its
/// handle only, {"secret": {"capsule", "revision"}} naming a secret capsule the store holds, never a value.
fn run_port_fits(store: &impl Backend, vt: &Value, value: &Value) -> bool {
    // A bound is absent, a number, or (core 35, REQ-0010) {"limit": "<setting id>"}, read as the world's value of that
    // limit, as the runtime reads it; a bound naming no limit fits nothing.
    let bound = |b: &Value| -> Option<Option<i64>> {
        if b.is_null() { return Some(None) }
        if let Some(n) = b.as_i64() { return Some(Some(n)) }
        Some(Some(world_limit(store, b["limit"].as_str()?)?))
    };
    match vt["kind"].as_str() {
        Some("ref") if vt["to"] == "capsule" => value.as_str().is_some_and(|id| store.capsule(id).is_some()),
        Some("text") => value.as_str().is_some_and(|text| bound(&vt["max_bytes"]).is_some_and(|max| max.is_none_or(|max| text.len() as i64 <= max))),
        Some("int") => value.as_i64().is_some_and(|n| bound(&vt["min"]).is_some_and(|min| min.is_none_or(|min| n >= min))
            && bound(&vt["max"]).is_some_and(|max| max.is_none_or(|max| n <= max))),
        Some("object") => {
            let (Some(fields), Some(given)) = (vt["fields"].as_object(), value.as_object()) else { return false };
            given.keys().all(|k| fields.contains_key(k))
                && list(&vt["required"]).iter().all(|r| r.as_str().is_some_and(|r| given.contains_key(r)))
                && given.iter().all(|(k, v)| run_port_fits(store, &fields[k], v))
        }
        Some("choice") => value.as_str().is_some_and(|v| list(&vt["values"]).iter().any(|c| c == v)),
        Some("optional") => value.is_null() || run_port_fits(store, &vt["of"], value),
        Some("list") => value.as_array().is_some_and(|items| bound(&vt["max_items"]).is_some_and(|max| max.is_none_or(|max| items.len() as i64 <= max))
            && items.iter().all(|item| run_port_fits(store, &vt["item"], item))),
        Some("secret") => {
            let handle = value.as_object().filter(|o| o.len() == 1).and_then(|o| o.get("secret")).and_then(Value::as_object);
            handle.is_some_and(|h| h.len() == 2 && h.get("revision").is_some_and(Value::is_u64)
                && h.get("capsule").and_then(Value::as_str).and_then(|id| store.capsule(id))
                    .and_then(|row| serde_json::from_str::<Value>(&row.body).ok()).is_some_and(|c| c["logic"]["op"]["name"] == "secret"))
        }
        _ => false,
    }
}
/// Keeps the effects a script run asked for (goal 28e) as requests awaiting `profile`'s approval, as a command's are
/// (goal 25c), so they outlast a restart: each {effect, ports}, an effect a run may request, its ports exactly the
/// effect's and each fitting its type, a file's hash 64 lowercase hex digits. A run makes no change set, so a request it
/// makes has revision 0 and offers no rollback. Anything else refuses them all, naming the request by its place. Returns
/// the ids given, in order.
pub fn request_effects(store: &mut impl Backend, profile: &str, requests: &str) -> Result<Vec<u64>,String> {
    if profile.is_empty() { return Err("A run's requests need the profile they are for.".into()); }
    let requests: Value = serde_json::from_str(requests).map_err(|e| format!("A run's requests are not JSON: {e}"))?;
    let Some(requests) = requests.as_array().filter(|r| !r.is_empty()) else { return Err("A run's requests are a JSON array of at least one.".into()) };
    let now = store.now_ms();
    let rows = requests.iter().enumerate().map(|(at, request)| {
        let Some(entry) = request.as_object().filter(|o| o.len() == 2 && o.contains_key("effect") && o.contains_key("ports")) else {
            return Err(format!("Request {at} is not {{effect, ports}}."));
        };
        let id = entry["effect"].as_str().unwrap_or_default();
        let effect = run_requestable(id).ok_or_else(|| format!("Request {at}: {} is not an effect a run can ask approval for.", entry["effect"]))?;
        let ports = entry["ports"].as_object().ok_or_else(|| format!("Request {at}: its ports are not an object."))?;
        let declared = list(&effect["ports"]);
        if ports.len() != declared.len() || declared.iter().any(|p| !ports.contains_key(p["name"].as_str().unwrap_or_default())) {
            return Err(format!("Request {at}: {id} takes exactly its ports."));
        }
        for port in declared {
            let name = port["name"].as_str().unwrap_or_default();
            let value = &ports[name];
            let hex = |h: &str| h.len() == 64 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
            let hash_ok = value.get("hash").is_none_or(|h| h.as_str().is_some_and(hex));
            if !run_port_fits(store, &port["value_type"], value) || !hash_ok {
                return Err(format!("Request {at}: {value} doesn't fit {id}'s {name}."));
            }
        }
        let lifetime = effect["request_lifetime_ms"].as_u64().unwrap_or_default();
        Ok(EffectRequest { id:0, profile:profile.into(), revision:0, effect:id.into(), ports:entry["ports"].to_string(),
            state:"awaiting".into(), made_ms:now, expires_ms:now.saturating_add(lifetime), ended_ms:0, reason:String::new() })
    }).collect::<Result<Vec<_>,String>>()?;
    store.add_requests(rows)
}
/// Settles an awaiting effect request (goal 25c): done once the person approved it and the app ran it, failed with the
/// reason when it ran and failed, refused when they denied it. Only its profile settles it, only while it awaits, and not
/// once it has expired. A file save settled done may still turn failed, with the reason: the app settles it done before
/// it opens the save picker, so that one denied or expired elsewhere touches no file (goal 28e), and a save then not
/// chosen or not written says so; a save into a granted folder likewise, before it writes (BRN-0141). Any other effect
/// settled done stays done.
pub fn settle_request(store: &mut impl Backend, id: u64, profile: &str, state: &str, reason: &str) -> Result<(),String> {
    let mut row = store.requests(profile).into_iter().find(|r| r.id == id).ok_or_else(|| format!("{profile:?} has no effect request {id}."))?;
    let failed_after = (matches!(row.effect.as_str(), "save_file" | "save_to_folder") || answering(&row.effect)) && row.state == "done" && state == "failed";
    if row.state != "awaiting" && !failed_after { return Err(format!("Effect request {id} is already {}.", row.state)); }
    let now = store.now_ms();
    if now > row.expires_ms && !failed_after { return Err(format!("Effect request {id} expired before it was settled.")); }
    match (state, reason.is_empty()) {
        ("done" | "refused", true) | ("failed", false) => {}
        ("failed", true) => return Err("A failed effect request names why it failed.".into()),
        ("done" | "refused", false) => return Err(format!("A {state} effect request takes no reason.")),
        _ => return Err(format!("An effect request settles as done, failed or refused, not {state:?}.")),
    }
    row.state = state.into();
    row.reason = reason.into();
    row.ended_ms = now;
    store.settle(row)
}
/// One profile's effect requests as clients read them (goal 25c): those awaiting, and those that ended at or after
/// `since_ms`, in id order; one awaiting past its expiry reads as expired, ended at expires_ms.
pub fn effect_requests(store: &impl Backend, profile: &str, since_ms: u64) -> Vec<EffectRequest> {
    let now = store.now_ms();
    store.requests(profile).into_iter().map(|mut row| {
        if row.state == "awaiting" && now > row.expires_ms { row.state = "expired".into(); row.ended_ms = row.expires_ms; }
        row
    }).filter(|row| row.state == "awaiting" || row.ended_ms >= since_ms).collect()
}
/// One of a profile's effect requests by id, as effect_requests reads it, or None: the local handler reads the request it
/// carries out alone (REQ-0014), since an agent's model calls each keep a whole conversation and every request a profile
/// made would soon be more than one read may return.
pub fn effect_request(store: &impl Backend, profile: &str, id: u64) -> Option<EffectRequest> {
    effect_requests(store, profile, 0).into_iter().find(|row| row.id == id)
}
fn ensure_cached(store: &mut impl Backend, meter: &mut impl Meter, cache: &mut SessionCache) -> Result<World,String> {
    if !store.world().ready { return Err("world loading is not complete".into()); }
    let world = store.world();
    if cache.revision() != Some(world.revision) {
        cache.0 = None;
        meter.start("read");
        let restored = store.checkpoint().filter(|state| state.store_lock == store_lock())
            .and_then(|state| Session::restore_state(&state.bytes, &expected_binding(&world)).ok());
        let session = match restored {
            Some(session) => Ok(session),
            None => materialize(store.rows()).and_then(|docs| {
                let mut session = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&docs));
                let checked = session.check_documents(&[], world.revision);
                if !checked.accepted() { return Err(report(&checked)); }
                // Documents carry no person state or lasting values; hold the stored rows before any change set is checked.
                seed_held(&mut session, store, world.revision).map(|_| session)
            }),
        };
        meter.end();
        cache.0 = Some((world.revision, session?));
    }
    Ok(world)
}
/// The scheduled reducer's work, also exercised by the native harness after the measured write returns.
pub fn persist_checked_state(store: &mut impl Backend) -> Result<(),String> {
    let mut cache = store.take_cache();
    let result = (|| {
        let mut world = ensure_cached(store, &mut NoMeter, &mut cache)?;
        world.catalogues = cache.0.as_ref().unwrap().1.state_binding(world.revision).catalogues;
        let state = checkpoint(&cache.0.as_ref().unwrap().1, world.revision)?;
        world.checkpoint_pending = false;
        store.commit(Patch { world, checkpoint:Some(state), ..Patch::default() })
    })();
    store.put_cache(cache);
    result
}
fn apply_cached(store: &mut impl Backend, name: &str, text: &str, meter: &mut impl Meter, cache: &mut SessionCache,
    requests: Vec<EffectRequest>) -> Result<String,String> {
    let world = ensure_cached(store, meter, cache)?;
    meter.start("check");
    let (mut result, mut accepted) = cache.0.as_mut().unwrap().1.check_change_set(name, text, world.revision);
    // ARC-0007 point 11 (the orchestrator's ruling of 23 Nov 2026): a system setting catalogue step that widens a
    // limit-named output past the copies joined to it widens them, as a core adoption does, and is checked again.
    let mut widened: Vec<(String, Value)> = vec![];
    if !result.accepted() {
        if let Some((mut session, raised)) = catalogue_step_widening(store, &cache.0.as_ref().unwrap().1, name, text, world.revision) {
            let (again, token) = session.check_change_set(name, text, world.revision);
            if again.accepted() { cache.0 = Some((world.revision, session)); result = again; accepted = token; widened = raised; }
        }
    }
    // The compiler's incremental report retains its original baseline count after advance. The store owns
    // the current source-document count, including new locale documents and deletions.
    result.documents = world.documents as usize + usize::from(!result.refusals.iter().any(|d| d.phase == capsule_compiler::Phase::Parse));
    let mut payload = report(&result);
    meter.end();
    if !result.accepted() { return Err(payload); }
    // The compiler may accept other document kinds, but this reducer's write vocabulary is exactly a change set.
    let change: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    if change["schema"] != "capsuleer/change-set@1" { return Err("apply_change_set requires capsuleer/change-set@1".into()); }
    // A catalogue step's outcome lists the capsules it widened and every held value its migration moved (REQ-0010 point
    // 4: none is cut silently); the log entry keeps each widened body, as a core adoption's does.
    let moved = migration_moves(store, &cache.0.as_ref().unwrap().1, &change);
    let mut logged = text.to_string();
    if !widened.is_empty() || !moved.is_empty() {
        let mut outcome: Value = serde_json::from_str(&payload).map_err(|e| e.to_string())?;
        if !widened.is_empty() {
            outcome["widened"] = json!(widened.iter().map(|(id, _)| id).collect::<Vec<_>>());
            let mut body = change.clone();
            body["widened"] = json!(widened.iter().map(|(_, b)| json!({"capsule": b})).collect::<Vec<_>>());
            logged = body.to_string();
        }
        if !moved.is_empty() { outcome["migrated"] = json!(moved); }
        payload = outcome.to_string();
    }
    // Ticket 2649 (Q3): images emitted after a save are refused by R_CATALOGUE unless built against the setting catalogue
    // version this build ships, so the store saves no other, and a dry run gives the same verdict. File mode checks any.
    // A store more than one version behind is stepped by the build's refresh through each version this build released
    // on the way (the compiler keeps each step to the held version plus one), so those are saved too, each only as
    // released; and no change set replaces a theme CAS ships.
    if let Some(refusal) = unshipped(store, &cache.0.as_ref().unwrap().1, name, &change) { return Err(refusal); }
    if change["check_only"] == true { return Ok(payload); }
    meter.start("write");
    let mut patch = match prepare(store,&cache.0.as_ref().unwrap().1,name,&change,accepted.as_ref()) { Ok(patch) => patch, Err(error) => { meter.end(); return Err(error); } };
    // Each widened capsule's row takes its widened body (its migrated own values included), at its own revision: in
    // this set's rows when the step's migration already rewrites it, else the store's row.
    for (id, widened_body) in &widened {
        match patch.rows.capsules.iter_mut().find(|c| &c.id == id) {
            Some(row) => row.body = widened_body.to_string(),
            None => match store.capsule(id) {
                Some(row) => patch.rows.capsules.push(Capsule { body: widened_body.to_string(), ..row }),
                None => { meter.end(); return Err(format!("widened capsule {id} has no row")); }
            },
        }
    }
    // Restore the unchanged session on an advance refusal. Discard an advanced session if the database
    // commit fails, so the next call restores the old committed checkpoint.
    let (_, mut session) = cache.0.take().unwrap();
    let committed = (|| {
        let revision = match accepted.ok_or_else(|| "saving change has no accepted token".to_string()).and_then(|token| session.advance(token)) {
            Ok(revision) => revision,
            Err(error) => { cache.0 = Some((world.revision, session)); return Err(error); }
        };
        // A change set's types (ticket 2608) and catalogues (ticket 2649) edit catalogue inputs, so their trusted identity
        // is recomputed from the advanced session and committed with the rows; a set without either leaves it as it was,
        // and keeps the hash off an ordinary save's foreground write. Checkpoint persistence then saves the state outside
        // the foreground write.
        if !list(&change["types"]).is_empty() || !list(&change["catalogues"]).is_empty() { patch.world.catalogues = session.state_binding(revision).catalogues; }
        patch.world.checkpoint_pending = true;
        patch.world.image_pending = true;
        // Ordinary saves read only the small notification. A pre-notification database can
        // recover its last image revision on its first saving call after a module update.
        let image_revision = match world_revision(store) {
            Some(row) => row.image_revision,
            None => store.image().map(|image| image.revision),
        };
        patch.notification = revision_update(store, patch.world.revision, image_revision);
        // Ticket 2759: the set is kept whole, with its maker, at the revision it makes, in the same transaction.
        patch.log = Some(ChangeSetLog { revision:patch.world.revision, name:name.into(), made_by:change["made_by"].to_string(),
            saved_ms:store.now_ms(), change_set:logged.clone() });
        // Goal 25c: a command's effects wait for approval, tied to the revision its change set makes.
        let revision_made = patch.world.revision;
        patch.requests = requests.into_iter().map(|row| EffectRequest { revision:revision_made, ..row }).collect();
        store.commit(patch)?;
        cache.0 = Some((revision, session));
        Ok::<_,String>(())
    })();
    meter.end();
    committed?;
    Ok(payload)
}

/// The core catalogue this build ships, capsuleer-schemas/catalogue/core.json, as capsule-runtime compiles it in.
fn shipped_core() -> &'static str {
    embedded::BASELINE.iter().find(|(name, _)| name.replace('\\', "/").ends_with("capsuleer-schemas/catalogue/core.json"))
        .map(|(_, text)| *text).expect("the shipped core catalogue is embedded")
}
/// Decision revision_writes_rulings Q2: no change set revises the core; it ships with a release. A world loaded by an
/// older build keeps that build's core, which the newer runtime refuses (R_CATALOGUE) or lacks types and renderers for.
/// This adopts the core this build ships: the world's core document and its capsules are replaced, the whole world is
/// checked against them, and the result is one new revision with its checkpoint and a pending image, or a refusal with
/// the checker's reasons and nothing written. A newer core is refused, and so is a core capsule saved since at a
/// revision above the shipped one, which adopting would overwrite. The shipped themes come with it (shipped_theme_repair):
/// a held theme with the id of one this build ships but other content, whatever its version, is replaced by the shipped
/// one, also in a world already at the shipped core, since a theme saved under an id before a release shipped it, or
/// before store_trust, would otherwise stay as everyone's copy, and no change set can lower its version. The reducer
/// takes nothing from its caller, so it writes only what this build ships. A world holding the shipped core and no
/// such theme is left alone.
pub fn adopt_shipped_core(store: &mut impl Backend) -> Result<String,String> {
    let mut world = store.world();
    if !world.ready { return Err("world loading is not complete".into()); }
    let rows = store.rows();
    let template = |d: &Document| serde_json::from_str::<Value>(&d.template).map_err(|e| e.to_string());
    let mut held = None;
    for document in rows.documents.iter().filter(|d| d.active) {
        if template(document)?["schema"] == "capsuleer/core@1" {
            if held.is_some() { return Err("the world holds more than one core catalogue".into()); }
            held = Some(document.clone());
        }
    }
    let held = held.ok_or("the world holds no core catalogue")?;
    let shipped: Value = serde_json::from_str(shipped_core()).map_err(|e| e.to_string())?;
    let version = |v: &Value| v["version"].as_u64().filter(|n| *n >= 1).ok_or("a core catalogue has no version");
    let (held_version, version) = (version(&template(&held)?)?, version(&shipped)?);
    if held_version > version {
        return Err(format!("the world holds core version {held_version}, newer than the {version} this build ships"));
    }
    let core_due = held_version < version;
    // A new core can check themes differently (its frame_pairs), and a theme at a shipped id belongs to every person, so
    // the shipped themes come with each adoption: each held theme with a shipped id but other content is replaced in its
    // row by the shipped one, whatever its version, and the world is checked with those, as the refresh leaves it. An
    // exact shipped theme keeps its row; a theme with an id of its own is checked as it is, and refused if it fails. A
    // shipped theme the world lacks comes by the refresh's change set.
    let mut themes = Vec::new();
    for (_, shipped_text) in embedded::BASELINE.iter().filter(|(n, _)| n.replace('\\', "/").contains("capsuleer-schemas/themes/")) {
        let shipped: Value = serde_json::from_str(shipped_text).map_err(|e| e.to_string())?;
        if shipped["schema"] != "capsuleer/theme@1" { continue; }
        for document in rows.documents.iter().filter(|d| d.active) {
            let declared = template(document)?;
            if declared["schema"] == "capsuleer/theme@1" && declared["id"] == shipped["id"] && declared != shipped {
                themes.push(Document { template: shipped_text.to_string(), ..document.clone() });
            }
        }
    }
    // REQ-0010 step 4 (ARC-0007 points 1 and 6): each stored system value of a platform limit moves, in this same system
    // revision, into the one place a limit's value has: the world-wide "*" row's newest value into platform.settings's
    // own values (put from packages/platform when the world lacks it), a row for one capsule into that capsule's own
    // values, combined with what it declares as the compiler combines them. The rows go; A_LIMIT_PLACE refuses any after.
    let moves = limit_moves(&world, &rows)?;
    if !core_due && themes.is_empty() && moves.deleted.is_empty() { return Ok(json!({"adopted":false,"core":version}).to_string()); }
    let mut core = Rows::default();
    let mut dropped = Vec::new();
    let mut text = Vec::new();
    if core_due {
        let shipped_revision: BTreeMap<&str, u64> = list(&shipped["capsules"]).iter()
            .filter_map(|c| Some((c["id"].as_str()?, c["revision"].as_u64()?))).collect();
        for row in rows.capsules.iter().filter(|c| c.document == held.ordinal) {
            let revision = serde_json::from_str::<Value>(&row.body).map_err(|e| e.to_string())?["revision"].as_u64().unwrap_or(0);
            if shipped_revision.get(row.id.as_str()).is_some_and(|shipped| revision > *shipped) {
                return Err(format!("core capsule {} is saved at revision {revision}, above the shipped core's; adopting core version {version} would overwrite it", row.id));
            }
        }
        split(held.ordinal, held.name.clone(), shipped_core().to_string(), &mut core)?;
        let kept: Vec<String> = core.capsules.iter().map(|c| c.id.clone()).collect();
        dropped = rows.capsules.iter().filter(|c| c.document == held.ordinal && !kept.contains(&c.id)).map(|c| c.id.clone()).collect();
        // The words a new core names ship with it, in the catalogue's text documents: each entry the world's copy lacks
        // joins it. An entry the world holds is kept as it is, so no saved wording is overwritten.
        for (name, shipped_text) in embedded::BASELINE.iter().filter(|(n, _)| n.replace('\\', "/").contains("capsuleer-schemas/catalogue/text.")) {
            let suffix = name.replace('\\', "/");
            let suffix = &suffix[suffix.find("capsuleer-schemas/catalogue/").unwrap()..];
            let document = rows.documents.iter().find(|d| d.active && d.name.replace('\\', "/").ends_with(suffix))
                .ok_or_else(|| format!("the world holds no {suffix}, which carries the shipped core's words"))?;
            let mut entries = Rows::default();
            split(document.ordinal, document.name.clone(), shipped_text.to_string(), &mut entries)?;
            text.extend(entries.text.into_iter().filter(|t| !rows.text.iter().any(|held| held.id == t.id)));
        }
    }
    // As prepare does, baseline trial documents are kept as inactive evidence, so the check doesn't replay old change sets
    // at the new revision.
    let trials: Vec<Document> = std::mem::take(&mut world.trials).into_iter().filter_map(|o| store.document(o))
        .map(|d| Document { active:false, ..d }).collect();
    let mut adopted = rows;
    adopted.documents.retain(|d| !themes.iter().any(|t| t.ordinal == d.ordinal));
    adopted.documents.extend(themes.iter().cloned());
    adopted.documents.retain(|d| (!core_due || d.ordinal != held.ordinal) && !trials.iter().any(|t| t.ordinal == d.ordinal));
    if core_due { adopted.capsules.retain(|c| c.document != held.ordinal); }
    adopted.documents.extend(core.documents.iter().cloned());
    adopted.capsules.extend(core.capsules.iter().cloned());
    adopted.text.extend(text.iter().cloned());
    let deleted_settings: Vec<String> = moves.deleted.iter().map(|row| row.id.clone()).collect();
    let deleted_value_documents: Vec<u64> = moves.deleted.iter().map(|row| row.document).collect();
    adopted.settings.retain(|row| !deleted_settings.contains(&row.id));
    adopted.documents.retain(|d| !deleted_value_documents.contains(&d.ordinal));
    adopted.capsules.retain(|c| !moves.capsules.iter().any(|m| m.id == c.id));
    adopted.capsules.extend(moves.capsules.iter().cloned());
    adopted.documents.extend(moves.rows.documents.iter().cloned());
    adopted.text.extend(moves.rows.text.iter().cloned());
    world.next_document += moves.rows.documents.len() as u64;
    world.documents += moves.rows.documents.len() as u64;
    world.documents -= deleted_value_documents.len() as u64;
    let documents = materialize(adopted)?;
    let revision = world.revision + 1;
    let mut session = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&documents));
    let mut checked = session.check_documents(&[], revision);
    // Issue 985 (ARC-0007 revision 5): a new core whose output ports name wider limits than the ports already joined to
    // them widens those documents in this same revision, each narrower bound raised to what its source carries
    // (capsule_compiler::widen_documents), so the world's own copies move with the core. A raise never lowers a maximum,
    // so every kept value still fits. A world the widening can't bring to acceptance is refused as before.
    let mut widened: Vec<(String, Value)> = vec![];
    if !checked.accepted() && core_due {
        let parsed = documents.iter().map(|(name, text)| serde_json::from_str(text).map(|v| (name.clone(), v)))
            .collect::<Result<Vec<(String, Value)>, _>>().map_err(|e| e.to_string())?;
        let widening = capsule_compiler::widen_documents(parsed, revision,
            |docs| Session::from_documents(embedded::SCHEMAS, embedded::INDEX, docs));
        checked = widening.report;
        session = widening.session;
        widened = widening.widened;
    }
    if !checked.accepted() { return Err(report(&checked)); }
    seed_held(&mut session, store, revision)?;
    world.revision = revision;
    world.catalogues = session.state_binding(revision).catalogues;
    world.checkpoint_pending = false;
    world.image_pending = true;
    let image_revision = match world_revision(store) {
        Some(row) => row.image_revision,
        None => store.image().map(|image| image.revision),
    };
    world.documents -= trials.len() as u64;
    let mut delete_documents = if core_due { vec![held.ordinal] } else { vec![] };
    delete_documents.extend(trials.iter().map(|t| t.ordinal));
    delete_documents.extend(deleted_value_documents.iter().copied());
    delete_documents.extend(themes.iter().map(|t| t.ordinal));
    let mut replaced_themes: Vec<Value> = themes.iter().map(|t| template(t).map(|v| v["id"].clone())).collect::<Result<_,_>>()?;
    // Two rows of one id (a file-loaded world) are both replaced; the id is named once.
    { let mut seen = std::collections::BTreeSet::new(); replaced_themes.retain(|id| seen.insert(id.to_string())); }
    let mut documents = core.documents;
    documents.extend(trials);
    documents.extend(themes);
    // Ticket 2759: the adoption isn't a change set, but it makes a revision, so the log keeps a small entry naming the
    // core versions and the themes it replaced, made by the system.
    let moved: Vec<Value> = moves.deleted.iter().map(|row| json!({"capsule":row.capsule,"setting":row.setting})).collect();
    let mut body = if core_due {
        json!({"intent":format!("Adopt the core catalogue version {version} this build ships, replacing version {held_version}"),
            "core":version,"replaced":held_version,"themes":replaced_themes})
    } else if replaced_themes.is_empty() {
        json!({"intent":format!("Move {} stored system limit {} into platform.settings", moved.len(), if moved.len() == 1 { "value" } else { "values" }),
            "core":version,"themes":replaced_themes})
    } else {
        let ids: Vec<&str> = replaced_themes.iter().filter_map(Value::as_str).collect();
        json!({"intent":format!("Bring back the shipped {} {}, which a held theme of the same id had replaced", if ids.len() == 1 { "theme" } else { "themes" }, ids.join(", ")),
            "core":version,"themes":replaced_themes})
    };
    // The outcome says what changed: the core it adopted, any shipped themes it brought back (repaired) and the stored
    // limit values it moved (REQ-0010 step 4).
    let mut outcome = if core_due { json!({"adopted":true,"core":version,"replaced":held_version}) }
        else { json!({"adopted":false,"repaired":!replaced_themes.is_empty(),"core":version}) };
    if !replaced_themes.is_empty() { outcome["themes"] = json!(replaced_themes); }
    if !moved.is_empty() { outcome["moved"] = json!(moved); body["moved"] = json!(moved); }
    documents.extend(moves.rows.documents.iter().cloned());
    let mut capsules = core.capsules;
    capsules.extend(moves.capsules.iter().cloned());
    // Each widened capsule's row takes its widened body, at its own revision: in this set's rows when the core or a moved
    // limit value already rewrites it, else the store's row.
    // The log keeps each widened body, as a put's, so a definition read from the log after this revision (an undo, a
    // rollback, touches) is the widened one, not the narrower one an earlier change set logged.
    let ids: Vec<&str> = widened.iter().map(|(id, _)| id.as_str()).collect();
    if !ids.is_empty() {
        outcome["widened"] = json!(ids);
        body["widened"] = json!(widened.iter().map(|(_, b)| json!({"capsule": b})).collect::<Vec<_>>());
    }
    for (id, widened_body) in &widened {
        match capsules.iter_mut().find(|c| &c.id == id) {
            Some(row) => row.body = widened_body.to_string(),
            None => {
                let row = store.capsule(id).ok_or_else(|| format!("widened capsule {id} has no row"))?;
                capsules.push(Capsule { body: widened_body.to_string(), ..row });
            }
        }
    }
    let mut text = text;
    text.extend(moves.rows.text.iter().cloned());
    let patch = Patch {
        rows: Rows { documents, capsules, text, ..Rows::default() },
        delete_documents,
        delete_capsules: dropped,
        delete_settings: deleted_settings,
        checkpoint: Some(checkpoint(&session, revision)?),
        notification: revision_update(store, revision, image_revision),
        log: Some(ChangeSetLog { revision, name:"core adoption".into(), made_by:json!({"kind":"system","id":"capsuleer"}).to_string(),
            saved_ms:store.now_ms(), change_set:body.to_string() }),
        world,
        ..Patch::default()
    };
    store.commit(patch)?;
    // The cached session is the checked one, at the committed revision.
    let mut cache = store.take_cache();
    cache.0 = Some((revision, session));
    store.put_cache(cache);
    Ok(outcome.to_string())
}

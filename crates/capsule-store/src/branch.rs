// trace: REQ-0015 REQ-0011 BRN-0118 BRN-0162
//! Stage 3 (REQ-0015): branches of the world. A branch is a run of change sets held apart from the shared world: the
//! world as the branch has it is the shared world now with the branch's change sets replayed on a copy, each checked by
//! the compiler as any change set is, so nothing here is a second model of the world. While a branch is open the shared
//! world is untouched; only promote writes it, by applying each of the branch's change sets through apply_change_set, so
//! each is a checked change listed in History and undoable like any other. Discard drops the branch and writes nothing
//! else.
//!
//! A branch whose base moved (the shared world changed since it began) is checked again against the shared world every
//! time it is read, written or promoted: each change set is rebased on the copy's revision and checked again, and one that
//! touches a capsule, stored value or text entry the shared world changed since the branch began is a conflict, refused
//! naming the capsules, with nothing written.
use super::*;
use crate::native::MemoryStore;
use std::collections::{BTreeMap, BTreeSet};

/// A branch as the store keeps it: who made it (made_by's JSON text, as the log keeps a maker), the shared world revision
/// it began at, when, and its change sets in order (`changes`, a JSON array of BranchChange).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Branch { pub id: u64, pub made_by: String, pub base: u64, pub made_ms: u64, pub changes: String }
/// One change set on a branch, as it was made (its base the branch's revision then), with its name and save time.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BranchChange { pub name: String, pub saved_ms: u64, pub change_set: String }
/// A branch as clients list it: never a change set's text, which can carry another person's values (REQ-0022).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BranchSummary { pub id: u64, pub made_by: Maker, pub base: u64, pub made_ms: u64, pub changes: u64, pub edited_ms: u64 }
/// A branch's revision as a reader follows it: the shared world's revision plus the branch's change sets, which rises
/// with either (both only grow while the branch is open), and the image revision with it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BranchRevision { pub singleton: u8, pub world_revision: u64, pub image_revision: Option<u64>, pub base: u64, pub changes: u64 }

/// A refusal as a report like the compiler's, one diagnostic per message, so callers show it as they show any.
fn refusal(code: &'static str, name: &str, entries: Vec<(String, String)>) -> String {
    let refusals: Vec<Value> = entries.into_iter()
        .map(|(capsule, message)| capsule_compiler::Diagnostic::new(capsule_compiler::Phase::Resolve, code, &capsule, name, message).json()).collect();
    json!({"refusals": refusals, "skipped": [], "documents": 0}).to_string()
}
fn refuse(code: &'static str, name: &str, message: String) -> String { refusal(code, name, vec![(String::new(), message)]) }
/// A report's refusals led by a refusal of our own that says what it was refusing.
fn led_by(code: &'static str, name: &str, message: String, report: &str) -> String {
    let lead = capsule_compiler::Diagnostic::new(capsule_compiler::Phase::Resolve, code, "", name, message).json();
    let mut out: Value = serde_json::from_str(report).ok().filter(|v: &Value| v["refusals"].is_array())
        .unwrap_or_else(|| json!({"refusals": [capsule_compiler::Diagnostic::new(capsule_compiler::Phase::Resolve, code, "", name, report.to_string()).json()],
            "skipped": [], "documents": 0}));
    out["refusals"].as_array_mut().unwrap().insert(0, lead);
    out.to_string()
}

fn maker_of(row: &Branch) -> Maker {
    serde_json::from_str(&row.made_by).unwrap_or(Maker { kind: String::new(), id: String::new() })
}
fn changes_of(row: &Branch) -> Result<Vec<BranchChange>, String> {
    serde_json::from_str(&row.changes).map_err(|e| format!("branch {} holds changes that aren't a list of change sets: {e}", row.id))
}
fn branch_row(store: &impl Backend, id: u64, name: &str) -> Result<Branch, String> {
    store.branches().into_iter().find(|b| b.id == id)
        .ok_or_else(|| refuse("R_BRANCH", name, format!("There is no branch {id}; it may have been promoted or discarded")))
}
/// The branch's name in refusals and log names.
fn label(id: u64) -> String { format!("branch.{id}") }

/// Opens a branch for `maker` (a person by their profile, or an agent by its id) at the shared world's revision now, with
/// no change sets yet: until one is made it is drawn as the shared world. Gives its id, the store's next.
pub fn branch_open(store: &mut impl Backend, maker: &Maker) -> Result<u64, String> {
    if !["person", "agent"].contains(&maker.kind.as_str()) || maker.id.is_empty() {
        return Err(refuse("R_BRANCH", "branch", format!("Only a person or an agent opens a branch, not {} {:?}", maker.kind, maker.id)));
    }
    let world = store.world();
    if !world.ready { return Err("world loading is not complete".into()); }
    let id = store.branch_seq() + 1;
    store.put_branch(Branch { id, made_by: json!(maker).to_string(), base: world.revision, made_ms: store.now_ms(), changes: "[]".into() })?;
    Ok(id)
}

/// How a branch's diff shows one kind of write a change set carries, before Promote applies it (issue 1056: nothing
/// promote writes goes unseen).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shown {
    /// Listed in the diff.
    Listed,
    /// Listed when it is the reader's own or everyone's. One that is another person's own (a personal value, their person
    /// state, a lasting value of theirs) is withheld: the person promoting can't see it (REQ-0022), so it isn't promoted.
    Own,
    /// Withheld: it comes only with a CAS release (a setting catalogue step, a schema move), which the store's refresh
    /// saves in the shared world, never a branch.
    Release,
}
/// A change set's header: what it is, who made it and on what, which writes nothing.
pub const CHANGE_SET_HEADER: [&str; 6] = ["schema", "id", "made_by", "intent", "base_world_revision", "check_only"];
/// Every kind of write a change set carries (each property of the change-set schema beyond its header) and how a branch's
/// diff shows it. A change set on a branch carrying any other is withheld as a kind the diff can't show, so a kind added
/// to change sets later is refused at promote until it is listed here.
pub const BRANCH_WRITES: [(&str, Shown); 13] = [
    ("put", Shown::Listed), ("delete", Shown::Listed), ("text", Shown::Listed), ("themes", Shown::Listed), ("types", Shown::Listed),
    ("set", Shown::Own), ("reset", Shown::Own), ("state", Shown::Own), ("state_reset", Shown::Own), ("lasting", Shown::Own),
    ("lasting_reset", Shown::Own), ("catalogues", Shown::Release), ("schemas", Shown::Release),
];
/// What on a branch can't be shown to `person`, so is never promoted: for each change set (numbered from 1) and kind, a
/// Release kind, another person's own values, and any kind BRANCH_WRITES doesn't name, each {change, kind, reason}
/// (reason release, personal or unknown). Read from the change sets as promote applies them, whole.
fn withheld(row: &Branch, changes: &[BranchChange], person: Option<&str>) -> Result<Vec<Value>, String> {
    let empty = |v: &Value| v.is_null() || v.as_array().is_some_and(Vec::is_empty) || v.as_object().is_some_and(|o| o.is_empty());
    let mut out = vec![];
    for (at, change) in changes.iter().enumerate() {
        let parsed: Value = serde_json::from_str(&change.change_set).ok().filter(Value::is_object)
            .ok_or_else(|| format!("a change set on branch {} is not a JSON object", row.id))?;
        for (kind, content) in parsed.as_object().into_iter().flatten() {
            if CHANGE_SET_HEADER.contains(&kind.as_str()) || empty(content) { continue; }
            let reason = match BRANCH_WRITES.iter().find(|(k, _)| k == kind).map(|(_, shown)| *shown) {
                Some(Shown::Listed) => continue,
                Some(Shown::Own) if content.is_array() && list(content).iter().all(|e| owner(kind, e).is_none_or(|p| Some(p) == person)) => continue,
                Some(Shown::Own) => "personal",
                Some(Shown::Release) => "release",
                None => "unknown",
            };
            out.push(json!({"change": at + 1, "kind": kind, "reason": reason}));
        }
    }
    Ok(out)
}
/// Whose own a write is: a personal value's person, a person state's profile, a person-lifetime lasting value's profile;
/// None for one that is everyone's.
fn owner<'a>(kind: &str, entry: &'a Value) -> Option<&'a str> {
    let named = |v: &'a Value| v.as_str().unwrap_or("");
    match kind {
        "set" => (entry["value"]["scope"] == "personal").then(|| named(&entry["value"]["person"])),
        "reset" => (entry["scope"] == "personal").then(|| named(&entry["person"])),
        "state" | "state_reset" => Some(named(&entry["profile"])),
        "lasting" | "lasting_reset" => entry["profile"].as_str().filter(|p| !p.is_empty()),
        _ => None,
    }
}
/// A withheld entry as the store's refusal says it.
fn withheld_message(id: u64, entry: &Value) -> String {
    let (n, kind) = (&entry["change"], entry["kind"].as_str().unwrap_or(""));
    match entry["reason"].as_str() {
        Some("release") => format!("Change {n} on branch {id} carries {kind}, which comes only with a CAS release, so the branch isn't promoted"),
        Some("personal") => format!("Change {n} on branch {id} writes another person's own {kind}, which the person promoting it can't see, so the branch isn't promoted"),
        _ => format!("Change {n} on branch {id} carries {kind}, which a branch's diff can't show, so the branch isn't promoted"),
    }
}

/// What a change set touches, by the capsule each names: capsules it puts or deletes, stored values it sets or resets, and
/// text entries it writes; and what only the diff lists: the themes and types it saves, by id, and the person state and
/// lasting values it writes or resets, by address.
#[derive(Default)]
struct Touched { capsules: BTreeSet<String>, values: BTreeMap<String, (String, String)>, text: BTreeSet<(String, String)>, themes: BTreeSet<String>,
    types: BTreeSet<String>, state: BTreeSet<(String, String, String)>, lasting: BTreeSet<(String, String, String)> }
impl Touched {
    fn add(&mut self, change: &Value) {
        for entry in list(&change["put"]).iter().chain(list(&change["widened"])) {
            if let Some(id) = entry["capsule"]["id"].as_str() { self.capsules.insert(id.into()); }
        }
        for entry in list(&change["delete"]) { if let Some(id) = entry["id"].as_str() { self.capsules.insert(id.into()); } }
        for value in list(&change["set"]).iter().map(|e| &e["value"]).chain(list(&change["reset"])) {
            let text = |f: &str| value[f].as_str().unwrap_or("").to_string();
            self.values.insert(setting_id(value), (text("capsule"), text("setting")));
        }
        for (locale, entries) in change["text"].as_object().into_iter().flatten() {
            for key in entries.as_object().into_iter().flatten().map(|(k, _)| k) { self.text.insert((locale.clone(), key.clone())); }
        }
        for theme in list(&change["themes"]) { if let Some(id) = theme["id"].as_str() { self.themes.insert(id.into()); } }
        for entry in list(&change["types"]) { if let Some(id) = entry["type"]["id"].as_str() { self.types.insert(id.into()); } }
        let text = |v: &Value| v.as_str().unwrap_or("").to_string();
        for entry in list(&change["state"]).iter().chain(list(&change["state_reset"])) {
            self.state.insert((text(&entry["capsule"]), text(&entry["field"]), text(&entry["profile"])));
        }
        for entry in list(&change["lasting"]).iter().chain(list(&change["lasting_reset"])) {
            self.lasting.insert((text(&entry["variable"]), text(&entry["instance"]), text(&entry["profile"])));
        }
    }
}
/// The conflicts between a branch and the shared world: each capsule, stored value and text entry the branch touches that a
/// logged change set saved after the branch began also touched, named with the newest such revision.
fn conflicts(store: &impl Backend, row: &Branch, changes: &[BranchChange]) -> Result<Vec<(String, String)>, String> {
    let mut mine = Touched::default();
    for change in changes {
        let parsed: Value = serde_json::from_str(&change.change_set).map_err(|e| format!("a change set on branch {} isn't JSON: {e}", row.id))?;
        mine.add(&parsed);
    }
    let mut log = store.log();
    log.sort_by_key(|r| r.revision);
    // Each conflicting thing once, at the newest shared revision that touched it.
    let mut found: BTreeMap<(u8, String), (String, String, u64)> = BTreeMap::new();
    for entry in log.iter().filter(|r| r.revision > row.base) {
        let Some(change) = logged(entry) else { return Err(format!("logged change set {} is not a JSON object", entry.revision)) };
        let mut theirs = Touched::default();
        theirs.add(&change);
        for id in theirs.capsules.intersection(&mine.capsules) {
            found.insert((0, id.clone()), (id.clone(), String::new(), entry.revision));
        }
        for (address, (capsule, setting)) in &theirs.values {
            if mine.values.contains_key(address) { found.insert((1, address.clone()), (capsule.clone(), setting.clone(), entry.revision)); }
        }
        for (locale, key) in theirs.text.intersection(&mine.text) {
            found.insert((2, format!("{locale}/{key}")), (String::new(), format!("{key} ({locale})"), entry.revision));
        }
    }
    let base = row.base;
    Ok(found.into_iter().map(|((kind, _), (capsule, what, revision))| {
        let message = match kind {
            0 => format!("{capsule} changed in the shared world at revision {revision}, after this branch began at revision {base}"),
            1 => format!("{capsule}'s {what} changed in the shared world at revision {revision}, after this branch began at revision {base}"),
            _ => format!("Text {what} changed in the shared world at revision {revision}, after this branch began at revision {base}"),
        };
        (capsule, message)
    }).collect())
}
/// A change set made on the branch, moved onto `revision`: its base is that revision, and a trace it stores is recorded at
/// the revision it produces. What it replaces (each capsule's and value's revision) stays as it was, so a capsule the
/// shared world changed since is refused by the compiler too.
fn rebase(text: &str, revision: u64) -> Result<String, String> {
    let mut change: Value = serde_json::from_str(text).ok().filter(Value::is_object).ok_or("a change set on a branch is not a JSON object")?;
    change["base_world_revision"] = json!(revision);
    change["check_only"] = json!(false);
    if let Some(puts) = change["put"].as_array_mut() {
        for entry in puts {
            if entry["capsule"]["trace"].is_object() { entry["capsule"]["trace"]["world_revision"] = json!(revision + 1); }
        }
    }
    Ok(change.to_string())
}
/// The shared world's rows as a store of its own, which the branch's change sets are replayed on: the shared world is never
/// written by a replay.
fn copy(store: &impl Backend) -> MemoryStore {
    let rows = store.rows();
    MemoryStore {
        documents: rows.documents.into_iter().map(|d| (d.ordinal, d)).collect(),
        capsules: rows.capsules.into_iter().map(|c| (c.id.clone(), c)).collect(),
        text: rows.text.into_iter().map(|t| (t.id.clone(), t)).collect(),
        settings: rows.settings.into_iter().map(|v| (v.id.clone(), v)).collect(),
        states: store.person_rows().into_iter().map(|r| (r.id.clone(), r)).collect(),
        lasting: store.lasting_rows().into_iter().map(|r| (r.id.clone(), r)).collect(),
        metadata: store.world(),
        checked: store.checkpoint(),
        notification: store.notification(),
        log: store.log().into_iter().map(|r| (r.revision, r)).collect(),
        clock_ms: store.now_ms(),
        ships_catalogue: Some(store.ships_catalogue_version()),
        ..MemoryStore::default()
    }
}
/// The world as the branch has it: the shared world now, its conflicts with the branch refused, and each of the branch's
/// change sets rebased and applied on a copy, checked as any change set is. A change set that no longer fits refuses it
/// with the compiler's reasons, led by which change it was. Each replayed change is logged in the copy at the time it was
/// made, so the copy's history lists the branch's changes over the shared world's.
pub fn branch_world(store: &impl Backend, row: &Branch, meter: &mut impl Meter) -> Result<MemoryStore, String> {
    let name = label(row.id);
    let changes = changes_of(row)?;
    let found = conflicts(store, row, &changes)?;
    if !found.is_empty() { return Err(refusal("R_BRANCH_CONFLICT", &name, found)); }
    let mut scratch = copy(store);
    let now = scratch.clock_ms;
    for (at, change) in changes.iter().enumerate() {
        let rebased = rebase(&change.change_set, scratch.metadata.revision)?;
        scratch.clock_ms = change.saved_ms;
        if let Err(report) = apply_change_set(&mut scratch, &change.name, &rebased, meter) {
            let intent = serde_json::from_str::<Value>(&change.change_set).ok().and_then(|c| c["intent"].as_str().map(String::from)).unwrap_or_default();
            return Err(led_by("R_BRANCH_REPLAY", &name, format!("Change {} on this branch ({intent}) no longer fits the shared world", at + 1), &report));
        }
    }
    scratch.clock_ms = now;
    Ok(scratch)
}

/// Saves a change set on branch `id`: checked against the world as the branch has it (its base must be the branch's
/// revision), and kept on the branch when accepted; the shared world is untouched. Only the branch's maker writes to it,
/// as the change set's made_by says. A check_only change set is checked and not kept. Gives the compiler's report.
pub fn branch_apply(store: &mut impl Backend, id: u64, name: &str, text: &str, meter: &mut impl Meter) -> Result<String, String> {
    let mut row = branch_row(store, id, name)?;
    let change: Value = serde_json::from_str(text).ok().filter(Value::is_object)
        .ok_or_else(|| refuse("R_BRANCH", name, "A change set on a branch is a JSON object".into()))?;
    let maker = maker_of(&row);
    if change["made_by"]["kind"] != maker.kind.as_str() || change["made_by"]["id"] != maker.id.as_str() {
        return Err(refuse("R_BRANCH_MAKER", name, format!("Branch {id} is {}'s; only they make changes on it", maker.id)));
    }
    let mut scratch = branch_world(store, &row, meter)?;
    let report = apply_change_set(&mut scratch, name, text, meter)?;
    if change["check_only"] == true { return Ok(report); }
    let mut changes = changes_of(&row)?;
    changes.push(BranchChange { name: name.into(), saved_ms: store.now_ms(), change_set: text.into() });
    row.changes = json!(changes).to_string();
    store.put_branch(row)?;
    Ok(report)
}

/// Undoes a change on branch `id` (its revision as the branch has it) as the store undoes one in the shared world
/// (undo_change_set, on the world as the branch has it): the undo is a new change set kept on the branch, made by the one
/// undoing it, so the branch's revisions only rise. Only a change on the branch is undone here.
pub fn branch_undo(store: &mut impl Backend, id: u64, revision: u64, maker: &Maker, meter: &mut impl Meter) -> Result<String, String> {
    let name = format!("undo.{revision}");
    let mut row = branch_row(store, id, &name)?;
    let owner = maker_of(&row);
    if owner != *maker { return Err(refuse("R_BRANCH_MAKER", &name, format!("Branch {id} is {}'s; only they make changes on it", owner.id))); }
    let shared = store.world().revision;
    let mut scratch = branch_world(store, &row, meter)?;
    if revision <= shared || revision > scratch.metadata.revision {
        return Err(refuse("R_UNDO", &name, format!("Revision {revision} isn't a change on branch {id}, which holds revisions {} to {}", shared + 1, scratch.metadata.revision)));
    }
    let report = undo_change_set(&mut scratch, revision, maker, meter)?;
    let undone = scratch.log.values().next_back().ok_or("the undo left nothing in the log")?.clone();
    let mut changes = changes_of(&row)?;
    changes.push(BranchChange { name: undone.name, saved_ms: store.now_ms(), change_set: undone.change_set });
    row.changes = json!(changes).to_string();
    store.put_branch(row)?;
    Ok(report)
}

/// Promotes branch `id` into the shared world, by a person only: the branch is checked again against the shared world
/// (branch_world: a conflict or a change that no longer fits refuses the whole promote, naming why, with nothing written),
/// then each of its change sets is rebased and applied to the shared world through apply_change_set, in order, each a
/// revision of its own listed in History with its maker, and so undoable as any other; then the branch is dropped. Gives
/// the revisions made. `seen` is how many change sets the branch held in the diff the person promoting it was shown: a
/// branch that has had more saved on it since (its maker still working) is refused, so nothing they haven't seen is promoted;
/// so is one holding anything its diff withholds from them (a release's step, another person's own values, a kind the diff
/// can't show), naming each.
pub fn promote_branch(store: &mut impl Backend, id: u64, maker: &Maker, seen: u64, meter: &mut impl Meter) -> Result<Vec<u64>, String> {
    let name = label(id);
    if maker.kind != "person" || maker.id.is_empty() {
        return Err(refuse("R_BRANCH_PROMOTE", &name, format!("Only a person promotes a branch into the shared world, not {} {}", maker.kind, maker.id)));
    }
    let row = branch_row(store, id, &name)?;
    let changes = changes_of(&row)?;
    if changes.is_empty() { return Err(refuse("R_BRANCH_PROMOTE", &name, format!("Branch {id} holds no changes, so there is nothing to promote"))); }
    if changes.len() as u64 != seen {
        return Err(refuse("R_BRANCH_PROMOTE", &name, format!("Branch {id} now holds {} changes, not the {seen} shown; look at what it changes again before promoting it", changes.len())));
    }
    let held = withheld(&row, &changes, Some(&maker.id))?;
    if !held.is_empty() {
        return Err(refusal("R_BRANCH_WITHHELD", &name, held.iter().map(|entry| (String::new(), withheld_message(id, entry))).collect()));
    }
    // The whole promote is checked on a copy first, so a refusal part way writes nothing even where a store keeps each
    // commit as it is made.
    branch_world(store, &row, meter)?;
    let mut made = vec![];
    for change in &changes {
        let rebased = rebase(&change.change_set, store.world().revision)?;
        apply_change_set(store, &change.name, &rebased, meter)
            .map_err(|report| led_by("R_BRANCH_PROMOTE", &name, format!("Branch {id} couldn't be promoted"), &report))?;
        made.push(store.world().revision);
    }
    store.drop_branch(id)?;
    Ok(made)
}

/// Drops branch `id` and its change sets; the shared world is untouched. Its maker drops it, and a person drops an agent's,
/// as a person undoes an agent's change.
pub fn discard_branch(store: &mut impl Backend, id: u64, maker: &Maker) -> Result<(), String> {
    let name = label(id);
    let row = branch_row(store, id, &name)?;
    let owner = maker_of(&row);
    if owner != *maker && !(maker.kind == "person" && owner.kind == "agent") {
        return Err(refuse("R_BRANCH_MAKER", &name, format!("Branch {id} is {}'s; only they, or a person for an agent's, discard it", owner.id)));
    }
    store.drop_branch(id)
}

/// The open branches, oldest first, each summarised: its maker, base, how many change sets it holds and when it last
/// changed.
pub fn branches(store: &impl Backend) -> Result<Vec<BranchSummary>, String> {
    let mut rows = store.branches();
    rows.sort_by_key(|b| b.id);
    rows.iter().map(|row| {
        let changes = changes_of(row)?;
        Ok(BranchSummary { id: row.id, made_by: maker_of(row), base: row.base, made_ms: row.made_ms, changes: changes.len() as u64,
            edited_ms: changes.last().map_or(row.made_ms, |c| c.saved_ms) })
    }).collect()
}

/// Branch `id`'s revision for a reader that follows it (the branch's revision notice), or None when it isn't open.
pub fn branch_revision(store: &impl Backend, id: u64) -> Result<Option<BranchRevision>, String> {
    let Some(row) = store.branches().into_iter().find(|b| b.id == id) else { return Ok(None) };
    let changes = changes_of(&row)?.len() as u64;
    let revision = store.world().revision + changes;
    Ok(Some(BranchRevision { singleton: 0, world_revision: revision, image_revision: Some(revision), base: row.base, changes }))
}

/// The image of a store's world as it stands, emitted by the compiler from its rows as the store's image job emits one.
fn emitted(store: &impl Backend) -> Result<AppImage, String> {
    let revision = store.world().revision;
    let documents = materialize(store.rows())?;
    let mut session = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&documents));
    let bytes = session.emit_documents(&[], revision).map_err(|refused| report(&refused))?;
    Ok(AppImage { singleton: 0, revision, image: String::from_utf8(bytes).map_err(|e| e.to_string())? })
}
/// The reads a client makes of the world, made of the world as branch `id` has it: its image, stored values, documents,
/// history (the branch's changes over the shared world's), person state and lasting values, each as the read of the same
/// name gives it for the shared world.
pub const BRANCH_READS: [&str; 6] = ["app_image", "setting_values", "client_world", "history", "person_state", "lasting"];
pub fn branch_read(store: &impl Backend, id: u64, op: &str, args: &Value) -> Result<Value, String> {
    let row = branch_row(store, id, op)?;
    let scratch = branch_world(store, &row, &mut NoMeter)?;
    let text = |name: &str| args[name].as_str();
    match op {
        "app_image" => Ok(json!(emitted(&scratch)?)),
        "setting_values" => Ok(json!(setting_values(&scratch, text("capsule"), text("person")))),
        "client_world" => client_world(&scratch, text("profile")).map(Value::String),
        "history" => {
            let limit = args["limit"].as_u64().filter(|n| *n <= u32::MAX as u64).ok_or("argument limit: a whole number")?;
            history(&scratch, limit as u32, text("person")).map(|v| json!(v))
        }
        "person_state" => Ok(json!(person_states(&scratch, text("profile"), text("capsule")))),
        "lasting" => Ok(json!(lasting_values(&scratch, text("profile")))),
        _ => Err(format!("A branch answers the reads {}, not {op}", BRANCH_READS.join(", "))),
    }
}

/// What branch `id` changes, as the world as it has it differs from the shared world now (its net effect: a capsule it
/// made and then deleted isn't listed): each capsule made, changed (with the fields and setting values that differ) or
/// deleted, each stored value set, changed or removed that `person` may read, each theme and type added or changed, each
/// of `person`'s own person state and each lasting value (the world's or `person`'s own) set, changed or removed, and
/// each text entry added or changed. A secret or confidential value is never given: a setting either world marks
/// confidential (the branch's by its own image, emitted here, since its replay holds none) or holds secret, and every value
/// of a capsule secret on either side. Titles are the capsules' own words in `locale`. `withheld` lists what Promote
/// refuses (withheld above): a release's step, another person's own values (never listed), a kind the diff can't show. A
/// branch that conflicts or no longer fits gives its refusal (`refused`, a report), its withheld entries and nothing else.
pub fn branch_diff(store: &impl Backend, id: u64, locale: &str, person: Option<&str>) -> Result<Value, String> {
    let row = branch_row(store, id, "branch_diff")?;
    let changes = changes_of(&row)?;
    let held = withheld(&row, &changes, person)?;
    let summary = json!({"id": id, "base": row.base, "made_by": maker_of(&row), "changes": changes.len()});
    let scratch = match branch_world(store, &row, &mut NoMeter) {
        Ok(scratch) => scratch,
        Err(report) => return Ok(json!({"branch": summary, "revision": null, "refused": report, "withheld": held, "capsules": [], "values": [],
            "themes": [], "types": [], "state": [], "lasting": [], "text": []})),
    };
    let mut touched = Touched::default();
    for change in &changes { if let Ok(parsed) = serde_json::from_str::<Value>(&change.change_set) { touched.add(&parsed); } }
    // A capsule's body and its title in `locale`: the branch's, else the shared world's.
    let body = |id: &str| (capsule_body(&scratch, id), capsule_body(store, id));
    let title = |capsule: &Value| title_of(&scratch, capsule, locale).or_else(|| title_of(store, capsule, locale));
    let words = |key: Option<&str>| key.and_then(|key| scratch.text(&text_id(locale, key)).or_else(|| store.text(&text_id(locale, key)))).map(|t| t.value);
    let named = |id: &str| { let (after, before) = body(id); after.or(before).and_then(|c| title(&c)) };
    let mut capsules = vec![];
    for id in &touched.capsules {
        let (after, before) = body(id);
        let (change, fields) = match (&before, &after) {
            (None, Some(_)) => ("made", vec![]),
            (Some(_), None) => ("deleted", vec![]),
            (Some(b), Some(a)) if unmoved(b) != unmoved(a) => ("changed", changed_fields(&unmoved(b), &unmoved(a))),
            _ => continue,
        };
        let shown = after.as_ref().or(before.as_ref()).unwrap();
        capsules.push(json!({"id": id, "title": title(shown), "change": change, "fields": fields}));
    }
    // What stays hidden. The branch's own image is emitted only when it writes a value, state or lasting value.
    let image: Option<Value> = if touched.values.is_empty() && touched.state.is_empty() && touched.lasting.is_empty() { None }
        else { Some(serde_json::from_str(&emitted(&scratch)?.image).map_err(|e| format!("branch {id}'s image isn't JSON: {e}"))?) };
    let mut hidden = confidential_settings(store);
    hidden.extend(confidential_settings(&scratch));
    if let Some(image) = &image { hidden.extend(list(&image["confidential_settings"]).iter().filter_map(|s| s.as_str().map(String::from))); }
    let secret_capsule = |id: &str| { let (after, before) = body(id); [after, before].iter().flatten().any(|c| c["secret"] == true) };
    let change_of = |b: Option<&Value>, a: Option<&Value>| match (b, a) {
        (None, Some(_)) => Some("set"),
        (Some(_), None) => Some("removed"),
        (Some(x), Some(y)) if x != y => Some("changed"),
        _ => None,
    };
    // Stored values the reader may read, as setting_values gives them: the shared world's beside the branch's.
    let readable = |values: Vec<SettingValue>| -> BTreeMap<String, Value> {
        values.into_iter().filter_map(|v| serde_json::from_str::<Value>(&v.body).ok().map(|d| (v.id, d))).collect() };
    let (before, after) = (readable(setting_values(store, None, person)), readable(setting_values(&scratch, None, person)));
    let mut values = vec![];
    for (address, (capsule, setting)) in &touched.values {
        let (b, a) = (before.get(address), after.get(address));
        // Compared whole but for when and by whom it was written, so an override switched on or off, or a value's secret
        // flag, is listed though its value stays the same.
        let written = |d: &Value| { let mut d = d.clone(); for k in ["revision", "changed_ms", "changed_by"] { d.as_object_mut().map(|o| o.remove(k)); } d };
        let Some(change) = change_of(b.map(written).as_ref(), a.map(written).as_ref()) else { continue };
        let held = a.or(b).unwrap();
        let secret = hidden.contains(setting) || held["secret"] == true || secret_capsule(capsule);
        values.push(json!({"capsule": capsule, "title": named(capsule), "setting": setting, "scope": held["scope"], "change": change,
            "value": if secret { Value::Null } else { a.map_or(Value::Null, |d| d["value"].clone()) }, "secret": secret}));
    }
    // Each theme and type the branch saves, as the world as it has it holds it beside the shared world's, titled by its label.
    let mut themes = vec![];
    let (held_before, held_after) = (themes_held(store, &touched.themes), themes_held(&scratch, &touched.themes));
    for (id, after) in &held_after {
        let change = match held_before.get(id) { None => "added", Some(before) if before != after => "changed", _ => continue };
        themes.push(json!({"id": id, "title": words(after["label_key"].as_str()), "change": change}));
    }
    let mut types = vec![];
    let (held_before, held_after) = (types_held(store, &touched.types), types_held(&scratch, &touched.types));
    for (id, after) in &held_after {
        let change = match held_before.get(id) { None => "added", Some(before) if before != after => "changed", _ => continue };
        types.push(json!({"id": id, "title": words(after["label_key"].as_str()), "change": change, "version": after["version"]}));
    }
    // The reader's own person state, by address: another profile's is withheld, never listed.
    let parsed = |text: &str| serde_json::from_str::<Value>(text).unwrap_or(Value::Null);
    let states = |rows: Vec<PersonState>| -> BTreeMap<(String, String, String), Value> {
        rows.into_iter().map(|r| ((r.capsule, r.field, r.profile), parsed(&r.value))).collect() };
    let (before, after) = (states(person_states(store, person, None)), states(person_states(&scratch, person, None)));
    let mut state = vec![];
    for address in touched.state.iter().filter(|a| Some(a.2.as_str()) == person) {
        let (b, a) = (before.get(address), after.get(address));
        let Some(change) = change_of(b, a) else { continue };
        let secret = secret_capsule(&address.0);
        state.push(json!({"capsule": address.0, "title": named(&address.0), "field": address.1, "change": change,
            "value": if secret { Value::Null } else { a.cloned().unwrap_or(Value::Null) }, "secret": secret}));
    }
    // Lasting values: the world's and the reader's own; a variable whose value port the branch's image hides is hidden.
    let lasting_of = |rows: Vec<LastingValue>| -> BTreeMap<(String, String, String), Value> {
        rows.into_iter().map(|r| ((r.variable, r.instance, r.profile), parsed(&r.value))).collect() };
    let (before, after) = (lasting_of(lasting_values(store, person)), lasting_of(lasting_values(&scratch, person)));
    let mut lasting = vec![];
    for address in touched.lasting.iter().filter(|a| a.2.is_empty() || Some(a.2.as_str()) == person) {
        let (b, a) = (before.get(address), after.get(address));
        let Some(change) = change_of(b, a) else { continue };
        let ported = image.as_ref().is_some_and(|i| list(&i["capsules"][address.0.as_str()]["confidential"]["ports"]).iter().any(|p| p == "value"));
        let secret = secret_capsule(&address.0) || ported;
        lasting.push(json!({"variable": address.0, "title": named(&address.0), "instance": address.1,
            "scope": if address.2.is_empty() { "world" } else { "person" }, "change": change,
            "value": if secret { Value::Null } else { a.cloned().unwrap_or(Value::Null) }, "secret": secret}));
    }
    let mut text = vec![];
    for (at, key) in &touched.text {
        let (b, a) = (store.text(&text_id(at, key)), scratch.text(&text_id(at, key)));
        let change = match (&b, &a) {
            (None, Some(_)) => "added",
            (Some(x), Some(y)) if x.value != y.value => "changed",
            _ => continue,
        };
        text.push(json!({"locale": at, "key": key, "change": change, "value": a.map(|t| t.value)}));
    }
    Ok(json!({"branch": summary, "revision": scratch.metadata.revision, "refused": null, "withheld": held, "capsules": capsules, "values": values,
        "themes": themes, "types": types, "state": state, "lasting": lasting, "text": text}))
}
/// The themes with these ids a store's world holds, each by its newest version among the active documents.
fn themes_held(store: &impl Backend, ids: &BTreeSet<String>) -> BTreeMap<String, Value> {
    held_documents(store, ids, |template| if template["schema"] == "capsuleer/theme@1" { vec![template] } else { vec![] })
}
/// The types with these ids a store's world holds: a type document's, or one in a package's types.
fn types_held(store: &impl Backend, ids: &BTreeSet<String>) -> BTreeMap<String, Value> {
    held_documents(store, ids, |template| if template["schema"] == "capsuleer/capsule-type@1" { vec![template] }
        else { list(&template["types"]).to_vec() })
}
/// The documents with these ids that `found` finds in a store's active documents, each by its newest version.
fn held_documents(store: &impl Backend, ids: &BTreeSet<String>, found: impl Fn(Value) -> Vec<Value>) -> BTreeMap<String, Value> {
    let mut held: BTreeMap<String, Value> = BTreeMap::new();
    if ids.is_empty() { return held; }
    for document in store.rows().documents.into_iter().filter(|d| d.active) {
        let Ok(template) = serde_json::from_str::<Value>(&document.template) else { continue };
        for item in found(template) {
            let Some(id) = item["id"].as_str().filter(|id| ids.contains(*id)).map(String::from) else { continue };
            if held.get(&id).is_none_or(|old| old["version"].as_u64() < item["version"].as_u64()) { held.insert(id, item); }
        }
    }
    held
}
fn capsule_body(store: &impl Backend, id: &str) -> Option<Value> { store.capsule(id).and_then(|row| serde_json::from_str(&row.body).ok()) }
fn title_of(store: &impl Backend, capsule: &Value, locale: &str) -> Option<String> {
    capsule["text"]["title_key"].as_str().and_then(|key| store.text(&text_id(locale, key))).map(|t| t.value)
}
/// The fields two bodies of a capsule differ in: each top-level field, and for its own values each setting by id.
fn changed_fields(before: &Value, after: &Value) -> Vec<String> {
    let keys = |v: &Value| v.as_object().map(|o| o.keys().cloned().collect::<BTreeSet<String>>()).unwrap_or_default();
    let mut fields = vec![];
    for key in keys(before).union(&keys(after)) {
        if before[key] == after[key] { continue; }
        if key == "values" {
            let (b, a) = (&before[key], &after[key]);
            fields.extend(keys(b).union(&keys(a)).filter(|s| b[s.as_str()] != a[s.as_str()]).cloned());
        } else { fields.push(key.clone()); }
    }
    fields
}

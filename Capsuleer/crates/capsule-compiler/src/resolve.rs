// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007
// trace: REQ-0022
// trace: REQ-0040
// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014
// trace: TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Name lookup and private trial worlds. Value/port compatibility and execution graphs belong to later phases.
// trace: ARC-0014 IMP-0010 BRN-0023 BRN-0039
// trace: ARC-0011 IMP-0009 REQ-0023
// trace: IMP-0008 REQ-0025 REQ-0026
// trace: IMP-0022 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051
use crate::{entries, integer, list, s, schema::Schemas, Diagnostic, Phase};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use std::ops::{Deref, DerefMut, Index};
use crate::checkpoint::{Codec, Reader, Sink};
const EVENT_WAITS: &[&str] = &["wait", "debounce", "throttle"];
/// The input port any drawn capsule may have, bound to a bool variable: the renderer draws the capsule only while it is
/// true (app/src/frame.tsx), so logic can show and hide it. It is no content input, so a renderer's contract ports and a
/// text body's placeholders leave it out.
const SHOWN_PORT: &str = "shown";
const LIST_CALLS: &[&str] = &["map", "filter", "count", "find_first", "reduce", "group"];
#[path = "types.rs"]
mod types;
#[path = "contrast.rs"]
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 ARC-0015 IMP-0019 TST-0017
mod contrast;
#[path = "logic.rs"]
mod logic;
#[path = "text.rs"]
mod text;
#[path = "evolution.rs"]
mod evolution;
#[path = "policy.rs"]
mod access;
#[path = "acceptance.rs"]
mod acceptance;
#[path = "confidentiality.rs"]
mod confidentiality;
#[path = "emit.rs"]
mod emit;
#[path = "matrix.rs"]
mod matrix;
#[path = "incremental.rs"]
mod incremental;
#[path = "limits.rs"]
mod limits;
#[path = "widen.rs"]
pub(crate) mod widen;
pub(crate) use matrix::generate as matrix;
#[derive(Default)]
pub(crate) struct CheckCache {
    pub(crate) full: bool,
    held: Option<(u64, World)>,
    dependencies: Option<(u64, BTreeMap<String, BTreeSet<String>>)>,
    resolved: Option<(u64, Vec<Diagnostic>)>,
    typed: types::Cache,
    logic: logic::Cache,
    text: text::Cache,
    text_baseline: Option<text::State>,
    evolved: evolution::Cache,
    policy: access::Cache,
    acceptance: acceptance::Cache,
    confidentiality: confidentiality::Cache,
    summary: Option<incremental::Summary>,
    /// How often each stage-two path was taken (see Session::shortcuts).
    pub(crate) shortcuts: BTreeMap<&'static str, usize>,
    capture_emit: bool,
    emit_world: Option<(World, Vec<(String, Value)>)>,
    pub(crate) capture_trial: bool,
    pub(crate) pending: Option<Accepted>,
    pub(crate) loading: bool,
    source_documents: BTreeMap<String, usize>,
    // Mutation identity comes from source structure, never from diagnostic paths.
    source_capsules: BTreeMap<String, (String, Option<usize>)>,
    source_text: BTreeMap<(String, String), String>,
    dependency_literals: BTreeMap<String, BTreeSet<String>>,
    default_literals: BTreeSet<String>,
    type_literals: BTreeMap<String, BTreeSet<String>>,
    /// Issue 985: while Some, a world check that refuses a join leaves here the raises that answer it (widen.rs).
    pub(crate) widen: Option<Vec<widen::Raise>>,
}
pub(crate) struct Accepted {
    world: World,
    typed: Arc<types::Typed>,
    changed: BTreeSet<String>,
    prose: bool,
}
impl Accepted {
    pub(crate) fn base_revision(&self) -> u64 { self.world.revision - 1 }
    /// The trial's stored values and the source each came from, which a full check of saved documents must hold too
    /// (ticket 2649).
    pub(crate) fn stored_values(&self) -> impl Iterator<Item = (&str, &Value)> { self.world.values.iter().map(|e| (e.path.as_str(), &e.value)) }
    /// The held-revision documents the change set writes, under their source names, and the source names it drops.
    pub(crate) fn holds(&self) -> (&[(String, Value)], &[String]) { (&self.world.holds_written, &self.world.holds_dropped) }
}
impl CheckCache {
    pub(crate) fn document_position(&self, name: &str) -> usize { self.source_documents[name] }
    pub(crate) fn source_position(&self, name: &str) -> Option<usize> { self.source_documents.get(name).copied() }
    pub(crate) fn text_source(&self, locale: &str, key: &str) -> Option<String> {
        self.source_text.get(&(locale.into(), key.into())).cloned()
    }
    pub(crate) fn capsule_source(&self, id: &str) -> Option<(String, Option<usize>)> {
        self.source_capsules.get(id).cloned()
    }
    pub(crate) fn trial_sources(&self) -> BTreeSet<String> {
        self.held.as_ref().unwrap().1.changes.iter().map(|entry| entry.path.clone()).collect()
    }
    /// Where the held world declares a type (ticket 2608): its own document, or a slot in a document's types array.
    pub(crate) fn type_source(&self, id: &str) -> Option<(String, Option<usize>)> {
        let path = &self.held.as_ref()?.1.table("type").get(id)?.path;
        if self.source_documents.contains_key(path) { return Some((path.clone(), None)); }
        let (document, slot) = path.strip_suffix(']')?.rsplit_once(".types[")?;
        let slot = slot.parse().ok()?;
        self.source_documents.contains_key(document).then(|| (document.to_string(), Some(slot)))
    }
    /// A cache rebuilt by a full check of saved documents holds no person state or lasting values, which aren't
    /// documents; it takes the accepted trial's rows, as a session rebuilt from documents is seeded with the store's
    /// (ticket 2608).
    pub(crate) fn adopt_person_state(&mut self, accepted: &Accepted) {
        if let Some((_, world)) = self.held.as_mut() {
            world.person_state = accepted.world.person_state.clone();
            world.lasting = accepted.world.lasting.clone();
        }
    }
    pub(crate) fn index_sources<'a>(&mut self, documents: impl IntoIterator<Item = &'a (String, Value)>) {
        let documents: Vec<_> = documents.into_iter().collect();
        self.source_documents = documents.iter().enumerate().map(|(i,(name,_))| (name.clone(),i)).collect();
        self.source_capsules.clear();
        for (name, doc) in &documents {
            if doc["schema"] == "capsuleer/capsule@1" {
                self.source_capsules.insert(s(&doc["id"]).into(), (name.clone(), None));
            } else if ["capsuleer/core@1", "capsuleer/package@1"].contains(&s(&doc["schema"])) {
                for (slot, capsule) in list(&doc["capsules"]).iter().enumerate() {
                    self.source_capsules.insert(s(&capsule["id"]).into(), (name.clone(), Some(slot)));
                }
            }
        }
        self.source_text.clear();
        for (name, doc) in &documents {
            let (locale, field) = if doc["schema"] == "capsuleer/text@1" { (s(&doc["locale"]), "entries") }
                else if doc["schema"] == "capsuleer/package@1" { ("en-GB", "text") } else { continue };
            for (key,_) in entries(&doc[field]) { self.source_text.insert((locale.into(),key.clone()),name.clone()); }
        }
        if let Some((_, world)) = &mut self.held {
            world.text.index_sources(documents.iter().copied());
            self.default_literals.clear(); self.type_literals.clear(); self.dependency_literals.clear();
            for entry in world.table("setting").values() { World::literal_names(&entry.value["default"], &mut self.default_literals); }
            for (id, entry) in world.table("type") {
                let mut names = BTreeSet::new(); World::literal_names(&entry.value, &mut names);
                self.type_literals.insert(id.clone(), names);
            }
            for (id, entry) in world.table("capsule") {
                for name in world.literal_reads(&entry.value, &self.default_literals, &self.type_literals) {
                    self.dependency_literals.entry(name).or_default().insert(id.clone());
                }
            }
        }
    }
    pub(crate) fn revision(&self) -> Option<u64> { self.held.as_ref().map(|(r,_)| *r) }
    /// The ids in one of the held world's tables; None when it has no such table.
    #[cfg(test)]
    pub(crate) fn held_ids(&self, kind: &str) -> Option<Vec<String>> {
        self.held.as_ref()?.1.tables.get(kind).map(|table| table.keys().cloned().collect())
    }
    fn accepted(world: World, typed: Arc<types::Typed>, dependencies: BTreeMap<String, BTreeSet<String>>, summary: Option<incremental::Summary>) -> Self {
        let r = world.revision;
        Self { held: Some((r, world)), dependencies: Some((r, dependencies)), resolved: Some((r, vec![])),
            typed: types::Cache::accepted(r, typed), logic: logic::Cache::accepted(r), text: text::Cache::accepted(r),
            evolved: evolution::Cache::accepted(r), policy: access::Cache::accepted(r), acceptance: acceptance::Cache::accepted(r),
            confidentiality: confidentiality::Cache::accepted(r), summary, ..Self::default() }
    }
    pub(crate) fn save(&self, revision: u64, out: &mut dyn Sink) -> Result<(), String> {
        let world = &self.held.as_ref().filter(|(r,_)| *r == revision).ok_or("no checked world at this revision; run a full check")?.1;
        let typed = self.typed.saved(revision).ok_or("world has no accepted type state")?;
        let dependencies = &self.dependencies.as_ref().filter(|(r,_)| *r == revision).ok_or("world has no dependency state")?.1;
        world.encode(out); typed.encode(out); dependencies.encode(out); self.summary.encode(out);
        Ok(())
    }
    pub(crate) fn restore(input: &mut Reader<'_>, revision: u64) -> Result<Self, String> {
        let world = World::decode(input)?;
        if world.revision != revision { return Err("saved world revision differs from its binding".into()); }
        let typed: Arc<types::Typed> = Codec::decode(input)?; let dependencies = Codec::decode(input)?; let mut summary: Option<incremental::Summary> = Codec::decode(input)?;
        if summary.as_ref().is_some_and(|s| s.revision != revision) { return Err("saved summary revision differs".into()); }
        if let Some(summary) = &mut summary { summary.index_labels(&world, &typed)?; }
        Ok(Self::accepted(world, typed, dependencies, summary))
    }
    pub(crate) fn advance(&mut self, mut accepted: Accepted, documents: &[(String, Value)], schemas: &Schemas, delta: &crate::checkpoint::Advance) -> u64 {
        let revision = accepted.world.revision;
        // The previous baseline is obsolete once its accepted trial is installed.
        // Move reusable maps and release its other indexes before rebasing sources.
        let mut previous = std::mem::take(self);
        let mut dependencies = previous.dependencies.take().unwrap().1;
        // Only a changed declaration, or a string whose capsule appears/disappears,
        // can change this reverse graph. Index potential names too: stored data may
        // already contain a string naming a capsule this change is about to add.
        let old_world = &previous.held.as_ref().unwrap().1;
        let loaded_from = (old_world.values.len(),old_world.traces.len(),old_world.packages.len());
        // A load only appends stored values, which the summary's load_units adds; a set or reset moves them.
        let values_moved = !delta.loading && (old_world.values.len() != accepted.world.values.len()
            || old_world.values.iter().zip(&accepted.world.values).any(|(old, new)| old.value != new.value));
        let mut units: BTreeSet<String> = delta.deleted.clone();
        units.extend(delta.capsules.iter().map(|(_,c)| s(&c["id"]).to_string()));
        let direct = units.clone();
        for id in &direct {
            if old_world.table("capsule").get(id).is_some() != accepted.world.table("capsule").get(id).is_some() {
                units.extend(previous.dependency_literals.get(id).into_iter().flatten().cloned());
            }
        }
        let reads = |world: &World, id: &str| world.table("capsule").get(id)
            .map(|entry| world.literal_reads(&entry.value, &previous.default_literals, &previous.type_literals)).unwrap_or_default();
        let mut affected_edges = BTreeSet::new();
        let mut new_units = BTreeMap::new();
        for id in &units {
            affected_edges.extend(old_world.dependency_unit(id, &reads(old_world,id)));
            let edges = accepted.world.dependency_unit(id, &reads(&accepted.world,id));
            affected_edges.extend(edges.iter().cloned()); new_units.insert(id.clone(), edges);
        }
        for (from,to) in affected_edges {
            for id in [&from,&to] {
                if !new_units.contains_key(id) { new_units.insert(id.clone(), accepted.world.dependency_unit(id, &reads(&accepted.world,id))); }
            }
            let edge = (from.clone(),to.clone());
            if new_units[&from].contains(&edge) || new_units[&to].contains(&edge) {
                dependencies.entry(from).or_default().insert(to);
            } else if let Some(readers) = dependencies.get_mut(&from) {
                readers.remove(&to); if readers.is_empty() { dependencies.remove(&from); }
            }
        }
        // platform.settings put or deleted: every capsule reads it while it exists (World::dependencies).
        if direct.contains(limits::PLATFORM) {
            if accepted.world.table("capsule").get(limits::PLATFORM).is_some() {
                let readers = dependencies.entry(limits::PLATFORM.to_string()).or_default();
                readers.extend(accepted.world.table("capsule").keys().filter(|id| *id != limits::PLATFORM).cloned());
            } else {
                dependencies.remove(limits::PLATFORM);
            }
        }
        for id in &direct {
            let old = reads(old_world,id); let new = reads(&accepted.world,id);
            for name in old.difference(&new) {
                let readers = previous.dependency_literals.get_mut(name).unwrap(); readers.remove(id);
                if readers.is_empty() { previous.dependency_literals.remove(name); }
            }
            for name in new.difference(&old) { previous.dependency_literals.entry(name.clone()).or_default().insert(id.clone()); }
        }
        let summary = previous.summary.take();
        let shortcuts = std::mem::take(&mut previous.shortcuts);
        let mut source_text = std::mem::take(&mut previous.source_text);
        let mut source_documents = std::mem::take(&mut previous.source_documents);
        let mut source_capsules = std::mem::take(&mut previous.source_capsules);
        let dependency_literals = std::mem::take(&mut previous.dependency_literals);
        let default_literals = std::mem::take(&mut previous.default_literals);
        let type_literals = std::mem::take(&mut previous.type_literals);
        let mut text = std::mem::take(&mut previous.held.as_mut().unwrap().1.text);
        drop(previous);
        // Source names remain those of the materialised world, rather than the
        // trial envelope; future full and incremental diagnostics then agree.
        if delta.loading { text = std::mem::take(&mut accepted.world.text); }
        else { text.advance(&delta.capsules, &delta.deleted, &delta.text); }
        for entry in Arc::make_mut(&mut accepted.world.packages.0) {
            if let Some(edit) = delta.edits.get(&entry.path) { edit.apply(&mut entry.value); }
        }
        for (path, capsule) in &delta.capsules {
            if let Some(entry) = accepted.world.tables.get_mut("capsule").unwrap().0.get_mut(s(&capsule["id"])) {
                if entry.path != *path { Arc::make_mut(entry).path = path.clone(); }
            }
        }
        accepted.world.text = text;
        if !delta.loading { accepted.world.changes.clear(); }
        let summary = summary.and_then(|mut summary| {
            if delta.loading { summary.load_packages(&accepted.world,loaded_from.2); }
            let good = summary.advance(&mut accepted.world, &accepted.typed, schemas, &accepted.changed, accepted.prose, values_moved);
            let loaded = !delta.loading || summary.load_units(&mut accepted.world,&accepted.typed,schemas,loaded_from.0,loaded_from.1);
            (good && loaded).then_some(summary)
        });
        *self = Self::accepted(accepted.world, accepted.typed, dependencies, summary);
        self.shortcuts = shortcuts;
        for name in &delta.removed_sources { source_documents.remove(name); }
        // A replacement moves no documents. Appends index only the new tail;
        // deletion updates the suffix whose positions shifted, retaining its keys.
        for (i, (name, _)) in documents.iter().enumerate().skip(delta.sources_from) {
            if let Some(position) = source_documents.get_mut(name) { *position = i; }
            else { source_documents.insert(name.clone(), i); }
        }
        self.source_documents = source_documents;
        for id in &delta.deleted { source_capsules.remove(id); }
        for (id, source) in &delta.capsule_sources { source_capsules.insert(id.clone(), source.clone()); }
        self.source_capsules = source_capsules;
        for (key, source) in &delta.text_sources { source_text.insert(key.clone(), source.clone()); }
        self.source_text = source_text;
        self.dependency_literals = dependency_literals; self.default_literals = default_literals; self.type_literals = type_literals;
        revision
    }
    pub(crate) fn capture_image(&mut self, enabled: bool) {
        self.capture_emit = enabled;
        if enabled { self.emit_world = None; }
    }
    pub(crate) fn image(&mut self, schemas: &Schemas) -> Result<Vec<u8>, Vec<Diagnostic>> {
        let Some((world, documents)) = self.emit_world.take() else {
            let mut e = Diagnostic::new(Phase::Emit, "E_EMIT_SNAPSHOT", "", "$", "no checked snapshot was retained");
            e.fix = "Run the complete checker before emitting an image.".into();
            return Err(vec![e]);
        };
        let image = emit::build(&world, &documents, schemas)?;
        Ok(format!("{}\n", crate::canonical::json(&image)).into_bytes())
    }
}

#[derive(Clone, Debug)]
struct Entry {
    value: Value,
    path: String,
}
checkpoint_struct!(Entry { value, path });
// Snapshot clones share declarations; only a replacement's entry is copied.
#[derive(Clone, Default)]
struct Table(BTreeMap<String, Arc<Entry>>);
checkpoint_tuple!(Table);
impl Table {
    fn new() -> Self { Self::default() }
    fn insert(&mut self, id: String, value: Entry) { self.0.insert(id, Arc::new(value)); }
    fn get(&self, id: &str) -> Option<&Entry> { self.0.get(id).map(Arc::as_ref) }
    fn get_key_value(&self, id: &str) -> Option<(&String, &Entry)> { self.0.get_key_value(id).map(|(k, v)| (k, v.as_ref())) }
    #[cfg(test)]
    fn get_mut(&mut self, id: &str) -> Option<&mut Entry> { self.0.get_mut(id).map(Arc::make_mut) }
    fn remove(&mut self, id: &str) { self.0.remove(id); }
    fn clear(&mut self) { self.0.clear(); }
    fn iter(&self) -> impl Iterator<Item = (&String, &Entry)> { self.0.iter().map(|(k,v)| (k,v.as_ref())) }
    fn values(&self) -> impl Iterator<Item = &Entry> { self.0.values().map(Arc::as_ref) }
    fn keys(&self) -> impl Iterator<Item = &String> { self.0.keys() }
    fn contains_key(&self, id: &str) -> bool { self.0.contains_key(id) }
    fn is_empty(&self) -> bool { self.0.is_empty() }
    fn len(&self) -> usize { self.0.len() }
}
impl<const N: usize> From<[(String, Entry); N]> for Table {
    fn from(values: [(String, Entry); N]) -> Self {
        Self(values.into_iter().map(|(k,v)| (k,Arc::new(v))).collect())
    }
}
impl From<BTreeMap<String, Entry>> for Table {
    fn from(values: BTreeMap<String, Entry>) -> Self {
        Self(values.into_iter().map(|(k,v)| (k,Arc::new(v))).collect())
    }
}
#[derive(Clone, Default)]
struct Tables(BTreeMap<&'static str, Table>);
checkpoint_tuple!(Tables);
impl Tables {
    fn insert(&mut self, kind: &'static str, value: impl Into<Table>) -> Option<Table> { self.0.insert(kind, value.into()) }
}
impl Deref for Tables { type Target = BTreeMap<&'static str, Table>; fn deref(&self) -> &Self::Target { &self.0 } }
impl DerefMut for Tables { fn deref_mut(&mut self) -> &mut Self::Target { &mut self.0 } }
impl<'a> IntoIterator for &'a Table {
    type Item = (&'a String, &'a Entry);
    type IntoIter = Box<dyn Iterator<Item=Self::Item> + 'a>;
    fn into_iter(self) -> Self::IntoIter { Box::new(self.iter()) }
}
impl Index<&str> for Table {
    type Output = Entry;
    fn index(&self, id: &str) -> &Entry { self.get(id).unwrap() }
}
impl Index<&String> for Table {
    type Output = Entry;
    fn index(&self, id: &String) -> &Entry { self.get(id).unwrap() }
}
#[derive(Clone, Default)]
struct Packages(Arc<Vec<Entry>>);
checkpoint_tuple!(Packages);
impl Packages {
    fn push(&mut self, entry: Entry) { Arc::make_mut(&mut self.0).push(entry); }
    /// The package whose name this is, for a trial that revises one of its types (ticket 2583).
    fn named_mut(&mut self, name: &str) -> Option<&mut Entry> { Arc::make_mut(&mut self.0).iter_mut().find(|p| s(&p.value["name"]) == name) }
}
impl Deref for Packages { type Target = Vec<Entry>; fn deref(&self) -> &Self::Target { &self.0 } }
#[cfg(test)]
impl DerefMut for Packages { fn deref_mut(&mut self) -> &mut Self::Target { Arc::make_mut(&mut self.0) } }
impl<'a> IntoIterator for &'a Packages {
    type Item = &'a Entry;
    type IntoIter = std::slice::Iter<'a, Entry>;
    fn into_iter(self) -> Self::IntoIter { self.0.iter() }
}
#[derive(Clone, Default)]
struct World {
    selected: Option<BTreeSet<String>>,
    // Trial-only work list; checkpoint state contains the complete checked world.
    contrast: Option<contrast::Selection>,
    tables: Tables,
    // Prepared once for an immutable checked snapshot, never reused across edits.
    component_children: Option<BTreeMap<String, Vec<String>>>,
    values: Vec<Entry>,
    person_state: Arc<BTreeMap<String, Entry>>,
    // Stored person and world variable values (decision variable_lifetimes), keyed by variable, instance and profile.
    lasting: Arc<BTreeMap<String, Entry>>,
    migrations: Vec<Entry>,
    changes: Vec<Entry>,
    traces: Vec<Entry>,
    themes: BTreeMap<String, Value>,
    // Where each theme was read from (a file, or a change set's spec.themes[N]), so a refusal points at the theme
    // (FAIL-0001). Checkpoint state leaves it out; a theme read back from one is named instead.
    theme_paths: BTreeMap<String, String>,
    // The colour pairs the CAS frame draws (core's frame_pairs), which every theme is checked against.
    frame_pairs: Vec<Entry>,
    revision: u64,
    text: text::State,
    catalogues: Vec<Entry>,
    ledger: Option<Entry>,
    packages: Packages,
    // Trial-only: the schema versions a change set's schemas adopt (ticket 2665). A held world adopts none until the
    // store records adoptions, so checkpoint state leaves it out.
    adopted: crate::schema::Adopted,
    // Trial-only (decision use_revision_latest): the held revisions a change set writes, each a document under its
    // source name, and the source names of those it drops. Saving writes and removes those documents.
    holds_written: Vec<(String, Value)>,
    holds_dropped: Vec<String>,
    // While a session summarises its held world, the capsule ids each world-wide check reads.
    recording: std::cell::Cell<bool>,
    reads: std::cell::RefCell<BTreeSet<String>>,
}
impl Codec for World {
    fn encode(&self, out: &mut dyn Sink) {
        self.tables.encode(out); self.component_children.encode(out);
        self.values.encode(out); self.person_state.encode(out); self.lasting.encode(out); self.migrations.encode(out); self.changes.encode(out); self.traces.encode(out);
        self.themes.encode(out); self.frame_pairs.encode(out); self.revision.encode(out); self.text.encode(out);
        self.catalogues.encode(out); self.ledger.encode(out); self.packages.encode(out);
    }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> {
        Ok(Self { tables: Codec::decode(input)?, component_children: Codec::decode(input)?,
            values: Codec::decode(input)?, person_state: Codec::decode(input)?, lasting: Codec::decode(input)?, migrations: Codec::decode(input)?, changes: Codec::decode(input)?, traces: Codec::decode(input)?,
            themes: Codec::decode(input)?, frame_pairs: Codec::decode(input)?, revision: Codec::decode(input)?, text: Codec::decode(input)?,
            catalogues: Codec::decode(input)?, ledger: Codec::decode(input)?, packages: Codec::decode(input)?, ..Self::default() })
    }
}

/// Each engine mechanic a machine decides (decisions capsules_name_their_machines, drag_and_layout_machines): the
/// ref-to-capsule setting that names the machine and the exact states the engine reads, in sorted order.
pub const MACHINE_SETTINGS: [(&str, [&str; 2]); 4] = [
    ("behaviour.show_machine", ["hidden", "visible"]),
    ("behaviour.pop_out_machine", ["docked", "floating"]),
    ("behaviour.drag_machine", ["dragging", "resting"]),
    ("behaviour.layout_machine", ["choosing", "settled"]),
];
fn machine_contract(setting: &str) -> Option<[&'static str; 2]> {
    MACHINE_SETTINGS.iter().find(|(name, _)| *name == setting).map(|(_, states)| *states)
}

impl World {
    /// Notes a capsule read while recording (every capsule lookup notes itself; ports and provenance reads call this).
    fn note(&self, id: &str) {
        if self.recording.get() {
            self.reads.borrow_mut().insert(id.to_string());
        }
    }
    fn record(&self) {
        self.reads.borrow_mut().clear();
        self.recording.set(true);
    }
    fn recorded(&self) -> BTreeSet<String> {
        self.recording.set(false);
        std::mem::take(&mut *self.reads.borrow_mut())
    }
    fn capsules(&self) -> Box<dyn Iterator<Item=(&String, &Entry)> + '_> {
        match &self.selected {
            Some(ids) => Box::new(ids.iter().filter_map(|id| self.table("capsule").get(id).map(|e| (id,e)))),
            None => Box::new(self.table("capsule").iter()),
        }
    }
    // Reader edges watch all capsule-valued strings, including typed data and
    // inherited defaults. Structural components additionally stay together, so
    // ownership, wires, calls and writers are checked with their support nodes.
    fn references(&self, value: &Value, out: &mut BTreeSet<String>) {
        match value {
            Value::String(id) if self.get("capsule", id).is_some() => { out.insert(id.clone()); },
            Value::Array(items) => for value in items { self.references(value, out); },
            Value::Object(items) => for value in items.values() { self.references(value, out); },
            _ => (),
        }
    }
    fn literal_names(value: &Value, out: &mut BTreeSet<String>) {
        match value {
            Value::String(name) if !name.is_empty() && name.bytes().all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c)) => { out.insert(name.clone()); },
            Value::Array(items) => for value in items { Self::literal_names(value,out); },
            Value::Object(items) => for value in items.values() { Self::literal_names(value,out); },
            _ => (),
        }
    }
    fn literal_reads(&self, capsule: &Value, defaults: &BTreeSet<String>, types: &BTreeMap<String, BTreeSet<String>>) -> BTreeSet<String> {
        let mut names = defaults.clone(); Self::literal_names(capsule, &mut names);
        if let Some(inherited) = types.get(s(&capsule["type"]["id"])) { names.extend(inherited.iter().cloned()); }
        names
    }
    /// The app a capsule is in: the nearest capsule of type app on its home chain, itself included.
    fn app_of(&self, id: &str) -> Option<String> {
        let mut at = id.to_string();
        let mut seen = BTreeSet::new();
        while seen.insert(at.clone()) {
            let c = self.get("capsule", &at)?;
            if c["type"]["id"] == "app" { return Some(at); }
            at = c["home"]["capsule"].as_str()?.to_string();
        }
        None
    }
    fn dependency_unit(&self, id: &str, names: &BTreeSet<String>) -> BTreeSet<(String,String)> {
        let Some(entry) = self.table("capsule").get(id) else { return BTreeSet::new(); };
        let mut edges: BTreeSet<_> = names.iter().filter(|name| self.table("capsule").get(name).is_some()).map(|name| (name.clone(),id.into())).collect();
        for (_,other) in self.capsule_refs(&entry.value) { edges.insert((id.into(),other.clone())); edges.insert((other,id.into())); }
        // REQ-0010 step 4: every capsule's checks read the platform limits, whose world values platform.settings holds.
        if id != limits::PLATFORM && self.table("capsule").get(limits::PLATFORM).is_some() {
            edges.insert((limits::PLATFORM.into(), id.into()));
        }
        edges
    }
    fn dependencies(&self) -> BTreeMap<String, BTreeSet<String>> {
        let mut types = BTreeMap::new();
        for (id, e) in self.table("type") {
            let mut refs = BTreeSet::new();
            self.references(&e.value, &mut refs);
            types.insert(id, refs);
        }
        let mut defaults = BTreeSet::new();
        for e in self.table("setting").values() { self.references(&e.value["default"], &mut defaults); }
        let mut graph: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for (id, e) in self.table("capsule") {
            let mut refs = defaults.clone();
            self.references(&e.value, &mut refs);
            if let Some(inherited) = types.get(&s(&e.value["type"]["id"]).to_string()) { refs.extend(inherited.iter().cloned()); }
            for other in refs {
                graph.entry(other).or_default().insert(id.clone());
            }
            for (_, other) in self.capsule_refs(&e.value) {
                graph.entry(id.clone()).or_default().insert(other.clone());
                graph.entry(other).or_default().insert(id.clone());
            }
        }
        // REQ-0010 step 4 (ARC-0007 point 5): every capsule's checks read the platform limits (run budgets, declared
        // sizes, the catalogue ports that name a limit), so each depends on platform.settings, which holds their world
        // values: a change to it checks them all again.
        if self.table("capsule").get(limits::PLATFORM).is_some() {
            let readers = graph.entry(limits::PLATFORM.to_string()).or_default();
            readers.extend(self.table("capsule").keys().filter(|id| *id != limits::PLATFORM).cloned());
        }
        graph
    }
    fn affected(&self, graph: &BTreeMap<String, BTreeSet<String>>, touched: &BTreeSet<&str>) -> BTreeSet<String> {
        let mut result = BTreeSet::new();
        let mut pending: Vec<String> = touched.iter().map(|id| (*id).into()).collect();
        // New references join the old dependency component, including its readers.
        for id in touched {
            if let Some(c) = self.get("capsule", id) {
                pending.extend(self.capsule_refs(c).into_iter().map(|(_, id)| id));
            }
        }
        while let Some(id) = pending.pop() {
            if result.insert(id.clone()) { pending.extend(graph.get(&id).into_iter().flatten().cloned()); }
        }
        result
    }
    fn table(&self, kind: &str) -> &Table {
        &self.tables[kind]
    }
    /// Issue #659: appearance.icon names a glyph the app draws, one the core catalogue lists. The app draws no other, so
    /// a name outside the list is refused here rather than shown as the capsule's error once it is drawn.
    fn icon(&self, v: &Value, id: &str, path: &str, errors: &mut Vec<Diagnostic>) {
        let Some(icons) = self.tables.get("icon") else { return };
        let Some(name) = v.as_str() else { return };
        if icons.is_empty() || icons.contains_key(name) { return; }
        let mut d = Diagnostic::new(Phase::Resolve, "R_UNKNOWN_ICON", id, path, format!("unknown icon {name}"));
        d.fix = "Name one of the icons the core catalogue lists: they are the glyphs the app draws.".into();
        d.nearest = nearest(name, icons.keys().map(|k| k.as_str()));
        errors.push(d);
    }
    /// FAIL-0015: the base a theme names in based_on, when it is a held theme other than itself that names no base of
    /// its own; None for a theme with no based_on or an unusable one, which themes_revised and the emit refuse.
    fn theme_base(&self, theme: &Value) -> Option<&Value> {
        theme["based_on"].as_str().and_then(|id| self.themes.get(id))
            .filter(|base| base["id"] != theme["id"] && base["based_on"].is_null())
    }
    /// FAIL-0015: every held theme as readers see it. A theme based on another takes each token it doesn't declare from
    /// that base, so a release that adds a token to the shipped themes reaches a tried theme as well. The wallpaper,
    /// density and shape tokens stay each theme's own choice (goal 22), so they never come from the base.
    fn themes_resolved(&self) -> BTreeMap<String, Value> {
        self.themes.iter().map(|(id, theme)| {
            let mut theme = theme.clone();
            if let Some(base) = self.theme_base(&theme) {
                for (name, token) in entries(&base["tokens"]) {
                    if !OPTIONAL_TOKEN_KINDS.contains(&s(&token["kind"])) && theme["tokens"].get(name).is_none() {
                        theme["tokens"][name] = token.clone();
                    }
                }
            }
            (id.clone(), theme)
        }).collect()
    }
    fn get(&self, kind: &str, id: &str) -> Option<&Value> {
        if kind == "capsule" {
            self.note(id);
        }
        self.table(kind).get(id).map(|e| &e.value)
    }
    fn op(&self, c: &Value) -> Value {
        if c["logic"]["op"].is_object() {
            c["logic"]["op"].clone()
        } else if let Some(name) = self
            .get("type", s(&c["type"]["id"]))
            .and_then(|t| t["logic"]["op"].as_str())
        {
            let mut op = json!({"name":name});
            if let Some(max) = self.get("type", s(&c["type"]["id"]))
                .and_then(|t| t["logic"].get("max_effects")) {
                op["max_effects"] = max.clone();
            }
            op
        } else {
            Value::Null
        }
    }
    fn machine_setting(&self, setting: &str, value: &Value, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
        let Some(expected) = machine_contract(setting) else { return; };
        let Some(name) = value.as_str() else { return; };
        if !matches!(crate::pattern::matches("^[a-z][a-z0-9_-]*(\\.[a-z0-9_-]+)*$", name), Ok(true)) { return; }
        let message = match self.get("capsule", name) {
            None => Some(format!("{setting} names {name}, which does not exist")),
            Some(machine) if s(&self.op(machine)["name"]) != "state_machine" =>
                Some(format!("{setting} names {name}, a {}, not a state_machine", s(&machine["type"]["id"]))),
            Some(machine) => {
                let mut states: Vec<_> = list(&machine["machine"]["states"]).iter().map(|state| s(&state["name"])).collect();
                states.sort();
                (states != expected).then(|| format!("{setting} names {name}, whose states {} are not exactly {}", states.join(", "), expected.join(", ")))
            }
        };
        if let Some(message) = message { issue(errors, "R_MACHINE_SETTING", cap, path, message, "Choose a state machine with the required states."); }
    }
    fn insert(
        &mut self,
        kind: &'static str,
        v: &Value,
        path: String,
        errors: &mut Vec<Diagnostic>,
    ) {
        if kind == "capsule" {
            self.component_children = None;
        }
        let id = s(&v[if ["op", "trigger"].contains(&kind) {
            "name"
        } else {
            "id"
        }]);
        let table = self.tables.get_mut(kind).unwrap();
        if table.contains_key(id) {
            issue(
                errors,
                "R_DUPLICATE",
                if kind == "capsule" { id } else { "" },
                &path,
                format!("{kind} {id} is declared twice"),
                "Remove the duplicate declaration; updates belong in a change set.",
            );
        } else {
            table.insert(
                id.into(),
                Entry {
                    value: v.clone(),
                    path,
                },
            );
        }
    }
    fn add(&mut self, doc: &Value, path: &str, errors: &mut Vec<Diagnostic>) {
        let tag = s(&doc["schema"]);
        if tag == "capsuleer/trace@1" {
            self.traces.push(Entry {
                value: doc.clone(),
                path: path.into(),
            });
            return;
        }
        if tag == "capsuleer/held-revision@1" {
            // An earlier revision an exact use still pins (decision use_revision_latest): each capsule loads as a
            // copy under its own id with the held suffix, its references to other held capsules renamed alike, and
            // the component's copy homed nowhere, so the copy runs beside today's component without touching it.
            let (component, revision) = (s(&doc["component"]), doc["revision"].as_i64().unwrap_or(0));
            let members: BTreeSet<&str> = list(&doc["capsules"]).iter().map(|c| s(&c["id"])).collect();
            for (i, c) in list(&doc["capsules"]).iter().enumerate() {
                let mut copy = c.clone();
                for (at, target) in self.capsule_refs(c) {
                    if members.contains(target.as_str()) {
                        if let Some(slot) = dotted_mut(&mut copy, &at) {
                            *slot = json!(held_id(&target, component, revision));
                        }
                    }
                }
                copy["id"] = json!(held_id(s(&c["id"]), component, revision));
                if s(&c["id"]) == component {
                    copy.as_object_mut().map(|o| o.remove("home"));
                }
                self.insert("capsule", &copy, format!("{path}.capsules[{i}]"), errors);
            }
            return;
        }
        if tag == "capsuleer/change-set@1" {
            self.changes.push(Entry {
                value: doc.clone(),
                path: path.into(),
            });
            return;
        }
        let fields = match tag {
            "capsuleer/setting-catalogue@1" => vec![("settings", "setting")],
            "capsuleer/core@1" => vec![
                ("units", "unit"),
                ("types", "type"),
                ("ops", "op"),
                ("trigger_kinds", "trigger"),
                ("events", "event"),
                ("effects", "effect"),
                ("errors", "error"),
                ("actions", "action"),
                ("capsules", "capsule"),
            ],
            "capsuleer/package@1" => vec![
                ("settings", "setting"),
                ("units", "unit"),
                ("types", "type"),
                ("events", "event"),
                ("effects", "effect"),
                ("capsules", "capsule"),
            ],
            _ => vec![],
        };
        for (field, kind) in fields {
            for (i, v) in list(&doc[field]).iter().enumerate() {
                self.insert(kind, v, format!("{path}.{field}[{i}]"), errors);
            }
        }
        match tag {
            "capsuleer/setting-catalogue@1" => self.catalogues.push(Entry {
                value: doc.clone(), path: path.into(),
            }),
            "capsuleer/setting-ledger@1" => self.ledger = Some(Entry {
                value: doc.clone(), path: path.into(),
            }),
            "capsuleer/package@1" => self.packages.push(Entry {
                value: doc.clone(), path: path.into(),
            }),
            "capsuleer/theme@1" => {
                theme_token_names(doc, path, errors);
                self.themes.insert(s(&doc["id"]).into(), doc.clone());
                self.theme_paths.insert(s(&doc["id"]).into(), path.into());
            }
            "capsuleer/capsule@1" => self.insert("capsule", doc, path.into(), errors),
            "capsuleer/capsule-type@1" => self.insert("type", doc, path.into(), errors),
            "capsuleer/setting-value@1" => self.values.push(Entry {
                value: doc.clone(),
                path: path.into(),
            }),
            "capsuleer/migration@1" => self.migrations.push(Entry {
                value: doc.clone(),
                path: path.into(),
            }),
            _ => (),
        }
        // The reference deliberately lets later renderer/theme declarations replace earlier ones.
        if tag == "capsuleer/core@1" {
            // Issue #659: the glyphs the app draws, which appearance.icon names. A core from before version 20 lists none,
            // and nothing is checked against it.
            let icons = self.tables.entry("icon").or_insert_with(Table::new);
            icons.clear();
            for (i, icon) in list(&doc["icons"]).iter().enumerate() {
                icons.insert(s(icon).into(), Entry { value: json!({"id": icon}), path: format!("{path}.icons[{i}]") });
            }
            let levels = self.tables.get_mut("log level").unwrap();
            levels.clear();
            for (i, level) in list(&doc["log_levels"]).iter().enumerate() {
                levels.insert(
                    s(level).into(),
                    Entry {
                        value: json!({"id":level}),
                        path: format!("{path}.log_levels[{i}]"),
                    },
                );
            }
            self.frame_pairs = list(&doc["frame_pairs"]).iter().enumerate()
                .map(|(i, pair)| Entry { value: pair.clone(), path: format!("{path}.frame_pairs[{i}]") }).collect();
            for (i, r) in list(&doc["renderers"]).iter().enumerate() {
                self.tables.get_mut("renderer").unwrap().insert(
                    s(&r["id"]).into(),
                    Entry {
                        value: r.clone(),
                        path: format!("{path}.renderers[{i}]"),
                    },
                );
            }
        }
    }
    fn need(
        &self,
        errors: &mut Vec<Diagnostic>,
        kind: &str,
        name: &str,
        cap: &str,
        path: &str,
    ) -> bool {
        self.need_matching(errors, kind, name, cap, path, |_| true)
    }
    fn need_matching(
        &self,
        errors: &mut Vec<Diagnostic>,
        kind: &str,
        name: &str,
        cap: &str,
        path: &str,
        accepts: impl Fn(&Value) -> bool,
    ) -> bool {
        if self.get(kind, name).is_some() {
            return true;
        }
        let mut d = Diagnostic::new(
            Phase::Resolve,
            "R_UNKNOWN_NAME",
            cap,
            path,
            format!("unknown {kind} {name}"),
        );
        d.fix = format!("Name a declared {kind}, or add its declaration to this world.");
        d.nearest = nearest(
            name,
            self.table(kind).iter().filter(|(_, e)| accepts(&e.value)).map(|(k, _)| k.as_str()),
        );
        errors.push(d);
        false
    }
    fn capsule_refs(&self, c: &Value) -> Vec<(String, String)> {
        capsule_references(c)
    }
    /// Goal 28f (#629): a store holds several apps, and each keeps its logic and data to itself. A capsule belongs to the
    /// app at the top of its home chain; a chain that ends at anything else is loose, and joins the app its references
    /// reach. Every reference but a capsule's own home (which is how it joins) and a use of a loose component (a shared
    /// program or script, whose runs are the caller's, refused only once the component is tied to another app) ties the
    /// two ends together, and no tie may join two apps: a
    /// capsule in one app that names one in another, or loose logic that both name, is refused with R_APP_REACH.
    fn app_reach(&self, errors: &mut Vec<Diagnostic>) {
        let capsules = self.table("capsule");
        let mut tops: BTreeMap<&str, Option<&str>> = BTreeMap::new();
        for id in capsules.keys() {
            let (mut at, mut seen) = (id.as_str(), BTreeSet::new());
            let top = loop {
                if !seen.insert(at) { break None; }
                match capsules.get(at) {
                    None => break None,
                    Some(e) => match e.value["home"]["capsule"].as_str() { Some(up) => at = up, None => break Some(at) },
                }
            };
            tops.insert(id, top);
        }
        let app = |top: &str| capsules.get(top).is_some_and(|e| e.value["type"]["id"] == "app");
        // Issue #659: the shell's capsules are drawn in every app, so they hold no logic or data and name nothing outside
        // the shell, and no capsule outside it names one of them (R_SHELL_LOGIC, R_SHELL_REACH). Only a capsule's home
        // joins it to the shell; a tab bound to an app or page, or a setting_field bound to a setting, is navigation and
        // an edit, not a reference, and placement.target only says where a capsule is drawn.
        let shell = |top: &str| capsules.get(top).is_some_and(|e| e.value["type"]["id"] == "shell");
        for (id, e) in capsules.iter() {
            if held_of(id).is_some() { continue; }
            let Some(Some(own)) = tops.get(id.as_str()).copied() else { continue };
            if shell(own) {
                let logic = self.get("type", s(&e.value["type"]["id"]))
                    .is_some_and(|t| ["logic_graph", "logic_node"].contains(&s(&t["renderer"])));
                if logic {
                    issue(errors, "R_SHELL_LOGIC", id, &format!("{}.type", e.path),
                        format!("{id} is logic in shell {own}, which every app draws"),
                        "Put scripts, programs, variables and machines in the app that uses them: the shell holds what every app draws, never logic or data.");
                }
            }
            for (path, target) in self.capsule_refs(&e.value) {
                if path == "home.capsule" { continue; }
                let Some(Some(other)) = tops.get(target.as_str()).copied() else { continue };
                if own == other || !(shell(own) || shell(other)) { continue; }
                let message = if shell(own) { format!("{id} is in shell {own} and names {target}, outside it") }
                    else { format!("{id} names {target}, a capsule of shell {other}") };
                issue(errors, "R_SHELL_REACH", id, &format!("{}.{path}", e.path), message,
                    "Keep the shell to itself: it is drawn in every app, so a reference into or out of it would tie every app together.");
            }
        }
        // Each group of tied chains, by its first top, with the app it holds, if any.
        let mut group: BTreeMap<&str, &str> = BTreeMap::new();
        fn find<'a>(group: &BTreeMap<&'a str, &'a str>, mut at: &'a str) -> &'a str {
            while let Some(&up) = group.get(at) { if up == at { break; } at = up; }
            at
        }
        let mut holds: BTreeMap<&str, &str> = BTreeMap::new();
        for &top in tops.values().flatten() {
            group.entry(top).or_insert(top);
            if app(top) { holds.insert(top, top); }
        }
        let mut uses: Vec<(&str, String, &str, &str, &str)> = vec![];
        for (id, e) in capsules.iter() {
            if held_of(id).is_some() { continue; }
            let Some(Some(own)) = tops.get(id.as_str()).copied() else { continue };
            // A content capsule's output binding (<program id>/<port>) reads that program, and so the data it reads.
            let outputs = list(&e.value["bindings"]).iter().enumerate()
                .filter(|(_, b)| b["source"]["kind"] == "output")
                .map(|(i, b)| (format!("bindings[{i}].source.ref"), s(&b["source"]["ref"]).rsplit_once('/').map_or("", |(p, _)| p).to_string()))
                .collect::<Vec<_>>();
            for (path, target) in self.capsule_refs(&e.value).into_iter().chain(outputs) {
                if path == "home.capsule" { continue; }
                let Some((&target, Some(other))) = tops.get_key_value(target.as_str()).map(|(k, v)| (k, *v)) else { continue };
                if shell(own) || shell(other) { continue; } // R_SHELL_REACH, above
                if path == "logic.op.component" && !app(other) {
                    uses.push((id.as_str(), format!("{}.{path}", e.path), target, own, other));
                    continue;
                }
                let (a, b) = (find(&group, own), find(&group, other));
                if a == b { continue; }
                match (holds.get(a).copied(), holds.get(b).copied()) {
                    (Some(x), Some(y)) => {
                        let message = if app(own) && app(other) {
                            format!("{id} is in app {own} and names {target}, a capsule of app {other}")
                        } else {
                            format!("{id} names {target}, which ties app {x} to app {y}")
                        };
                        issue(errors, "R_APP_REACH", id, &format!("{}.{path}", e.path), message,
                            "Keep each app's logic and data in it: name only capsules of the same app, and put logic two apps need in each.");
                    }
                    (x, y) => {
                        group.insert(b, a);
                        if let Some(app) = x.or(y) { holds.insert(a, app); }
                    }
                }
            }
        }
        // A loose component is shared only while it is tied to no app. Once its own references tie it to one (a shared
        // script naming an app's folder, BRN-0141), a use of it from another app reaches that app and is refused, and a
        // loose caller of it joins that app, so a chain of uses can't hide the tie.
        loop {
            let mut moved = false;
            uses.retain(|(id, at, target, own, other)| {
                let (a, b) = (find(&group, own), find(&group, other));
                let Some(y) = holds.get(b).copied() else { return true };
                match holds.get(a).copied() {
                    Some(x) if x == y => {}
                    Some(x) => issue(errors, "R_APP_REACH", id, at, format!("{id} uses {target}, which names a capsule of app {y}, from app {x}"),
                        "Keep each app's logic and data in it: name only capsules of the same app, and put logic two apps need in each."),
                    None => { group.insert(a, b); moved = true; }
                }
                false
            });
            if !moved { break; }
        }
    }
    /// Held revisions (decision use_revision_latest): each holds an earlier revision of a component that an exact
    /// use still pins, whole, with the component's copy at that revision and every other copy homed under it.
    fn holds(&self, errors: &mut Vec<Diagnostic>) {
        let capsules = self.table("capsule");
        // Only the compiler names a held copy: a capsule of today that refers into a held revision would join it or
        // reach into it without a change set raising anything. The one reference allowed is the compiler's own, an
        // exact use redirected to the held root of the revision it pins.
        for (id, e) in capsules.into_iter() {
            if held_of(id).is_some() { continue; }
            let pin = self.op(&e.value)["revision"].as_i64();
            for (path, target) in self.capsule_refs(&e.value) {
                let Some((x, c, r)) = held_of(&target) else { continue };
                if path == "logic.op.component" && x == c && pin == Some(r) { continue; }
                issue(errors, "R_HELD_REFERENCE", id, &format!("{}.{path}", e.path),
                    format!("{id} names {target}, a held copy of revision {r} of {c}"),
                    "Name today's capsule: held revisions are written and dropped by the compiler, and an exact use reaches one by pinning its revision.");
            }
        }
        let pinned: BTreeSet<&str> = capsules.into_iter()
            .filter_map(|(_, e)| e.value["logic"]["op"]["component"].as_str())
            .filter(|c| held_of(c).is_some())
            .collect();
        for (id, e) in capsules {
            let Some((capsule, component, r)) = held_of(id) else { continue };
            let root = held_id(component, component, r);
            let (code, message) = if capsule != component {
                let (mut at, mut seen) = (id.as_str(), BTreeSet::new());
                while at != root && seen.insert(at) {
                    match capsules.get(at).and_then(|c| c.value["home"]["capsule"].as_str()) {
                        Some(home) => at = home,
                        None => break,
                    }
                }
                if at == root { continue; }
                ("R_HELD_SHAPE", format!("held revision {r} of {component} holds {capsule}, which isn't homed under {component}"))
            } else {
                match capsules.get(component).and_then(|c| c.value["revision"].as_i64()) {
                    None => ("R_HELD_SHAPE", format!("held revision {r} of {component} holds a component this world doesn't have")),
                    Some(n) if n <= r => ("R_HELD_SHAPE", format!("held revision {r} of {component} isn't behind the component's revision {n}")),
                    _ if e.value["revision"].as_i64() != Some(r) => ("R_HELD_SHAPE",
                        format!("held revision {r} of {component} holds the component at revision {}", e.value["revision"])),
                    _ if !pinned.contains(id.as_str()) => ("R_HELD_UNPINNED",
                        format!("no exact use pins revision {r} of {component}, so nothing runs the held copy")),
                    _ => continue,
                }
            };
            issue(errors, code, capsule, &e.path, message,
                "Leave held revisions to the compiler: a change set that raises a component past an exact pin holds the pinned revision, and one that moves the last pin up drops it.");
        }
    }
    fn resolve(&self, schemas: &Schemas, errors: &mut Vec<Diagnostic>) {
        for (kind, names) in [
            (
                "trigger",
                list(&schemas.docs["urn:capsuleer:core:1"]["$defs"]["TriggerKindName"]["enum"]),
            ),
            (
                "op",
                list(&schemas.docs["urn:capsuleer:capsule:1"]["$defs"]["OpName"]["enum"]),
            ),
        ] {
            for n in names {
                self.need(errors, kind, s(n), "", &format!("catalogue.{kind}"));
            }
        }
        for code in [
            "step_budget",
            "time_budget",
            "memory_budget",
            "value_size",
            "chain_budget",
            "queue_full",
            "unknown_input",
            "div_by_zero",
            "overflow",
            "timeout",
            "refused",
            "cancelled",
            "not_approved",
            "parse_failed",
            "approval_expired",
        ] {
            self.need(errors, "error", code, "", "catalogue.errors");
        }
        if !self.table("op").is_empty() {
            self.need(errors, "event", "gesture.press", "", "catalogue.events");
        }
        self.holds(errors);
        self.app_reach(errors);
        for e in self.table("setting").values() {
            let d = &e.value;
            if machine_contract(s(&d["id"])).is_some() {
                self.machine_setting(s(&d["id"]), &d["default"], "", &format!("{}.default", e.path), errors);
            } else { self.value_refs(
                &d["value_type"],
                &d["default"],
                "",
                &format!("{}.default", e.path),
                schemas,
                errors,
            ); }
            for (i, dep) in list(&d["depends_on"]).iter().enumerate() {
                self.need(
                    errors,
                    "setting",
                    s(&dep["setting"]),
                    "",
                    &format!("{}.depends_on[{i}].setting", e.path),
                );
            }
            for (i, dep) in list(&d["depends_on"]).iter().enumerate() {
                if let Some(other) = self.get("setting", s(&dep["setting"])) {
                    self.value_refs(
                        &other["value_type"],
                        &dep["equals"],
                        "",
                        &format!("{}.depends_on[{i}].equals", e.path),
                        schemas,
                        errors,
                    );
                }
            }
            if let Some(n) = d["deprecated"]["replaced_by"].as_str() {
                self.need(
                    errors,
                    "setting",
                    n,
                    "",
                    &format!("{}.deprecated.replaced_by", e.path),
                );
            }
        }
        for e in self.table("type").values() {
            let t = &e.value;
            // A type with no renderer (ticket 2536, a named layout) names none to resolve.
            if !t["renderer"].is_null() {
                self.need(
                    errors,
                    "renderer",
                    s(&t["renderer"]),
                    "",
                    &format!("{}.renderer", e.path),
                );
            }
            for (k, _) in entries(&t["policy"]) {
                if let Some(group) = k.strip_prefix("group:") {
                    let groups = list(
                        &schemas.docs["urn:capsuleer:setting-definition:1"]["$defs"]["Group"]
                            ["enum"],
                    );
                    if !groups.iter().any(|v| s(v) == group) {
                        let mut d = Diagnostic::new(
                            Phase::Resolve,
                            "R_UNKNOWN_GROUP",
                            "",
                            &format!("{}.policy.{k}", e.path),
                            format!("policy names unknown group {k}"),
                        );
                        d.fix = "Name a declared setting group.".into();
                        d.nearest = nearest(group, groups.iter().map(s));
                        errors.push(d);
                    }
                } else if k != "*" {
                    self.need(errors, "setting", k, "", &format!("{}.policy.{k}", e.path));
                }
            }
            for (k, v) in entries(&t["defaults"]) {
                self.need(
                    errors,
                    "setting",
                    k,
                    "",
                    &format!("{}.defaults.{k}", e.path),
                );
                if let Some(d) = self.get("setting", k) {
                    if machine_contract(k).is_some() {
                        self.machine_setting(k, v, "", &format!("{}.defaults.{k}", e.path), errors);
                    } else { self.value_refs(
                        &d["value_type"],
                        v,
                        "",
                        &format!("{}.defaults.{k}", e.path),
                        schemas,
                        errors,
                    ); }
                }
            }
            for (i, h) in list(&t["hosts"]).iter().enumerate() {
                for (j, a) in list(&h["accepts"]).iter().enumerate() {
                    if s(a) != "*" {
                        self.need(
                            errors,
                            "type",
                            s(a),
                            "",
                            &format!("{}.hosts[{i}].accepts[{j}]", e.path),
                        );
                    }
                }
            }
        }
        for (_, e) in self.capsules() {
            let c = &e.value;
            let id = s(&c["id"]);
            let path = &e.path;
            if !self.need(
                errors,
                "type",
                s(&c["type"]["id"]),
                id,
                &format!("{path}.type.id"),
            ) {
                continue;
            }
            let t = self.get("type", s(&c["type"]["id"])).unwrap();
            if integer(&t["version"]) != integer(&c["type"]["version"]) {
                issue(
                    errors,
                    "R_TYPE_VERSION",
                    id,
                    &format!("{path}.type.version"),
                    format!(
                        "type {} is version {}, not {}",
                        s(&t["id"]),
                        t["version"],
                        c["type"]["version"]
                    ),
                    "Pin the installed type version.",
                );
            }
            let effective = self.op(c);
            let effective_name = s(&effective["name"]);
            for (field, target) in self.capsule_refs(c) {
                if field.starts_with("machine.") && effective_name != "state_machine" {
                    continue;
                }
                if (field.starts_with("flow[") || field == "finally") && effective_name != "script"
                {
                    continue;
                }
                if field == "logic.op.ref"
                    && s(&effective["on"]) == "change"
                    && !["variable", "state"].contains(&s(&effective["source"]))
                {
                    continue;
                }
                self.need(errors, "capsule", &target, id, &format!("{path}.{field}"));
            }
            if let Some(family) = c["family"]["of"].as_str() {
                if !id.starts_with(&format!("{family}.")) {
                    issue(
                        errors,
                        "R_FAMILY_ID",
                        id,
                        &format!("{path}.id"),
                        format!("a family member's id must start with {family}."),
                        "Give the member an id within its family's namespace.",
                    );
                }
            }
            if let Some(home) = c.get("home") {
                if s(&t["id"]) == "app" {
                    issue(
                        errors,
                        "R_HOME_ROOT",
                        id,
                        &format!("{path}.home"),
                        "an app is the root of its capsules and has no home",
                        "Remove the app's home.",
                    );
                }
                if s(&t["id"]) == "shell" {
                    issue(errors, "R_HOME_ROOT", id, &format!("{path}.home"),
                        "a shell is drawn in every app and has no home", "Remove the shell's home.");
                }
                if let Some(parent) = self.get("capsule", s(&home["capsule"])) {
                    if let Some(pt) = self.get("type", s(&parent["type"]["id"])) {
                        let hosts = list(&pt["hosts"]);
                        if !hosts.iter().any(|h| h["name"] == home["host"]) {
                            let mut d = Diagnostic::new(
                                Phase::Resolve,
                                "R_UNKNOWN_HOST",
                                id,
                                &format!("{path}.home.host"),
                                format!("{} has no host {}", s(&home["capsule"]), home["host"]),
                            );
                            d.fix = "Name a host declared by the parent capsule's type.".into();
                            d.nearest =
                                nearest(s(&home["host"]), hosts.iter().map(|h| s(&h["name"])));
                            errors.push(d);
                        } else if s(&t["id"]) != "group" {
                            let mut holder = parent;
                            let mut host = hosts.iter().find(|h| h["name"] == home["host"]);
                            let mut seen = BTreeSet::new();
                            while s(&holder["type"]["id"]) == "group"
                                && holder["home"].is_object()
                                && seen.insert(s(&holder["id"]))
                            {
                                let Some(up) = self.get("capsule", s(&holder["home"]["capsule"]))
                                else {
                                    host = None;
                                    break;
                                };
                                host = self.get("type", s(&up["type"]["id"])).and_then(|ty| {
                                    list(&ty["hosts"])
                                        .iter()
                                        .find(|h| h["name"] == holder["home"]["host"])
                                });
                                holder = up;
                            }
                            if let Some(h) = host {
                                if s(&t["id"]) == "app" || s(&t["id"]) == "shell"
                                    || !list(&h["accepts"])
                                        .iter()
                                        .any(|v| s(v) == "*" || v == &t["id"])
                                {
                                    issue(
                                        errors,
                                        "R_HOST_TYPE",
                                        id,
                                        &format!("{path}.home.host"),
                                        format!("host does not accept type {}", s(&t["id"])),
                                        "Choose a host that accepts this capsule's type.",
                                    );
                                }
                            }
                        }
                    }
                }
                let mut seen = BTreeSet::from([id]);
                let mut at = self.get("capsule", s(&home["capsule"]));
                while let Some(p) = at {
                    if !p["home"].is_object() {
                        break;
                    }
                    if !seen.insert(s(&p["id"])) {
                        issue(
                            errors,
                            "R_HOME_CYCLE",
                            id,
                            &format!("{path}.home"),
                            "home chain loops back",
                            "Choose a parent outside this capsule's descendants.",
                        );
                        break;
                    }
                    at = self.get("capsule", s(&p["home"]["capsule"]));
                }
            }
            for (k, v) in entries(&c["values"]) {
                self.need(errors, "setting", k, id, &format!("{path}.values.{k}"));
                if let Some(d) = self.get("setting", k) {
                    if k == "appearance.icon" { self.icon(v, id, &format!("{path}.values.{k}"), errors); }
                    if machine_contract(k).is_some() {
                        self.machine_setting(k, v, id, &format!("{path}.values.{k}"), errors);
                    } else { self.value_refs(
                        &d["value_type"],
                        v,
                        id,
                        &format!("{path}.values.{k}"),
                        schemas,
                        errors,
                    ); }
                }
            }
            for (field, d) in entries(&c["state_fields"]) {
                self.value_refs(
                    &d["value_type"],
                    &d["default"],
                    id,
                    &format!("{path}.state_fields.{field}.default"),
                    schemas,
                    errors,
                );
            }
            for (i, b) in list(&c["bindings"]).iter().enumerate() {
                let kind = s(&b["source"]["kind"]);
                let name = s(&b["source"]["ref"]);
                let p = format!("{path}.bindings[{i}].source.ref");
                if kind == "setting" {
                    self.need(errors, "setting", name, id, &p);
                }
                if kind == "variable" {
                    if let Some(v) = self.get("capsule", name) {
                        if s(&self.op(v)["name"]) != "variable" {
                            issue(
                                errors,
                                "R_TARGET_KIND",
                                id,
                                &p,
                                format!("{name} is not a variable"),
                                "Name a variable capsule.",
                            );
                        }
                    }
                }
            }
            let o = self.op(c);
            let name = s(&o["name"]);
            let p = format!("{path}.logic.op");
            if name == "log" {
                self.need(
                    errors,
                    "log level",
                    s(&o["level"]),
                    id,
                    &format!("{p}.level"),
                );
            }
            if !name.is_empty() {
                self.need(errors, "op", name, id, &format!("{p}.name"));
            }
            if ["const", "variable"].contains(&name) {
                self.value_refs(
                    &o["value_type"],
                    &o["value"],
                    id,
                    &format!("{p}.value"),
                    schemas,
                    errors,
                );
            }
            if name == "use" || LIST_CALLS.contains(&name) {
                if let Some(comp) = self.get("capsule", s(&o["component"])) {
                    let kind = self.op(comp);
                    let accepted = if name == "use" {
                        ["program", "script"].contains(&s(&kind["name"]))
                    } else {
                        s(&kind["name"]) == "program"
                    };
                    if !accepted {
                        issue(
                            errors,
                            "R_TARGET_KIND",
                            id,
                            &format!("{p}.component"),
                            format!(
                                "{name} requires a {} component",
                                if name == "use" {
                                    "program or script"
                                } else {
                                    "program"
                                }
                            ),
                            "Name an executable component of the required kind.",
                        );
                    }
                    if integer(&o["revision"]) > integer(&comp["revision"]) {
                        issue(
                            errors,
                            "R_COMPONENT_REVISION",
                            id,
                            &format!("{p}.revision"),
                            format!("{name} pins a future component revision"),
                            "Pin an available component revision.",
                        );
                    } else if integer(&o["revision"]).zip(integer(&comp["revision"])).is_some_and(|(p, n)| p < n) {
                        // prepare_components points a behind use at its held copy, so one still behind has none.
                        issue(
                            errors,
                            "R_COMPONENT_UNHELD",
                            id,
                            &format!("{p}.revision"),
                            format!("{name} pins revision {} of {}, which is at revision {} and holds no copy of revision {}",
                                o["revision"], s(&o["component"]), comp["revision"], o["revision"]),
                            "Pin the component's current revision or latest; a held revision exists only while the change set that raised the component past an exact pin left it running.",
                        );
                    }
                }
            }
            if name == "set" {
                if let Some(v) = self.get("capsule", s(&o["variable"])) {
                    if s(&self.op(v)["name"]) != "variable" {
                        issue(
                            errors,
                            "R_TARGET_KIND",
                            id,
                            &format!("{p}.variable"),
                            "set target is not a variable",
                            "Name a variable capsule.",
                        );
                    }
                }
            }
            if ["state_get", "state_set"].contains(&name)
                || (name == "trigger" && s(&o["on"]) == "change" && s(&o["source"]) == "state")
            {
                let dest = if name == "trigger" {
                    s(&o["ref"])
                } else {
                    s(&o["capsule"])
                };
                let field = s(&o["field"]);
                if let Some(owner) = self.get("capsule", dest) {
                    if owner["state_fields"].get(field).is_none() {
                        let mut d = Diagnostic::new(
                            Phase::Resolve,
                            "R_UNKNOWN_STATE",
                            id,
                            &format!("{p}.field"),
                            format!("undeclared state field {dest}.{field}"),
                        );
                        d.fix = "Name a state field declared by the destination capsule.".into();
                        d.nearest = nearest(
                            field,
                            entries(&owner["state_fields"]).map(|(k, _)| k.as_str()),
                        );
                        errors.push(d);
                    }
                }
            }
            if name == "trigger" {
                self.need(errors, "trigger", s(&o["on"]), id, &format!("{p}.on"));
                if s(&o["on"]) == "event" && o["ref"].is_string() {
                    self.need(errors, "event", s(&o["ref"]), id, &format!("{p}.ref"));
                }
                if s(&o["on"]) == "change" {
                    self.need(errors, "event", "state.changed", id, &p);
                    if ["variable", "state"].contains(&s(&o["source"])) && !o["ref"].is_string() {
                        self.need(errors, "capsule", "", id, &format!("{p}.ref"));
                    }
                    if s(&o["source"]) == "variable" {
                        if let Some(v) = self.get("capsule", s(&o["ref"])) {
                            if s(&self.op(v)["name"]) != "variable" {
                                issue(
                                    errors,
                                    "R_TARGET_KIND",
                                    id,
                                    &format!("{p}.ref"),
                                    "change trigger target is not a variable",
                                    "Name a variable capsule.",
                                );
                            }
                        }
                    }
                }
            }
            // A wait naming no event waits for its duration_ms (core 26); logic checks it names one or the other.
            if name == "emit" || (EVENT_WAITS.contains(&name) && !(name == "wait" && o.get("event").is_none())) {
                self.need_matching(errors, "event", s(&o["event"]), id, &format!("{p}.event"), |e| {
                    name != "emit" || (list(&e["raised_by"]).iter().any(|v| v == "logic")
                        && (e["needs_approval"] != true || o["needs_approval"] == true))
                });
            }
            if name == "effect" {
                self.need_matching(
                    errors,
                    "effect",
                    s(&o["action"]),
                    id,
                    &format!("{p}.action"),
                    |a| (a["moves_money"] != true || o["moves_money"] == true)
                        && ((a["needs_approval"] != true && a["handler"] != "request") || o["needs_approval"] == true),
                );
            }
            if name == "fail" {
                self.need(errors, "error", s(&o["code"]), id, &format!("{p}.code"));
            }
            if name == "secret" {
                for (i, action) in list(&o["effects"]).iter().enumerate() {
                    self.need_matching(errors, "effect", s(action), id, &format!("{p}.effects[{i}]"), |a| {
                        list(&a["ports"]).iter().any(|port| types::same_type(&port["value_type"], &o["value_type"]))
                    });
                }
            }
            for (i, f) in list(&c["flow"]).iter().enumerate() {
                for (j, code) in list(&f["codes"]).iter().enumerate() {
                    if s(&f["exit"]) == "catch" {
                        self.need(
                            errors,
                            "error",
                            s(code),
                            id,
                            &format!("{path}.flow[{i}].codes[{j}]"),
                        );
                    }
                }
            }
            if name == "state_machine" {
                // A wait (after_ms) names no event; L_MACHINE_AFTER refuses a transition with neither.
                for (i, tr) in list(&c["machine"]["transitions"]).iter().enumerate().filter(|(_, tr)| tr.get("event").is_some()) {
                    self.need(
                        errors,
                        "event",
                        s(&tr["event"]),
                        id,
                        &format!("{path}.machine.transitions[{i}].event"),
                    );
                }
            }
            for (setting, _) in MACHINE_SETTINGS {
                if policy(t, setting) != "off" && c["values"].get(setting).is_none() {
                    if let Some(v) = t["defaults"].get(setting).or_else(|| self.get("setting", setting).and_then(|d| d.get("default"))) {
                        self.machine_setting(setting, v, id, &format!("{path}.values.{setting}"), errors);
                    }
                }
            }
            // Menus and keymaps are capsule references even when supplied by an inherited default.
            for setting in ["interaction.menu", "interaction.keymap"] {
                if policy(t, setting) == "off" {
                    continue;
                }
                let v = c["values"]
                    .get(setting)
                    .or_else(|| t["defaults"].get(setting))
                    .or_else(|| self.get("setting", setting).and_then(|d| d.get("default")));
                if let Some(v) = v.and_then(Value::as_str) {
                    self.need(
                        errors,
                        "capsule",
                        v,
                        id,
                        &format!("{path}.values.{setting}"),
                    );
                    if setting == "interaction.menu" {
                        self.menu_refs(
                            v,
                            id,
                            &format!("{path}.values.{setting}"),
                            &mut BTreeSet::new(),
                            0,
                            errors,
                        );
                    }
                }
            }
        }
        for e in self.table("capsule").values() {
            let c = &e.value;
            let id = s(&c["id"]);
            if c["test"].is_object() {
                self.test_refs(&c["test"], id, &format!("{}.test", e.path), errors);
            }
            if c["trace"].is_object() {
                self.trace_refs(&c["trace"], id, &format!("{}.trace", e.path), errors);
            }
        }
        for e in &self.traces {
            self.trace_refs(&e.value, "", &e.path, errors);
        }
        for e in &self.values {
            let v = &e.value;
            self.need(
                errors,
                "setting",
                s(&v["setting"]),
                s(&v["capsule"]),
                &format!("{}.setting", e.path),
            );
            if s(&v["capsule"]) != "*" {
                self.need(
                    errors,
                    "capsule",
                    s(&v["capsule"]),
                    s(&v["capsule"]),
                    &format!("{}.capsule", e.path),
                );
            }
            if let Some(d) = self.get("setting", s(&v["setting"])) {
                if machine_contract(s(&v["setting"])).is_some() {
                    self.machine_setting(s(&v["setting"]), &v["value"], s(&v["capsule"]), &format!("{}.value", e.path), errors);
                } else { self.value_refs(
                    &d["value_type"],
                    &v["value"],
                    s(&v["capsule"]),
                    &format!("{}.value", e.path),
                    schemas,
                    errors,
                ); }
            }
        }
        for e in &self.migrations {
            for (i, step) in list(&e.value["steps"]).iter().enumerate() {
                let kind = match s(&step["op"]) {
                    "rename_setting" if s(&e.value["layer"]) == "setting-catalogue" => {
                        Some("setting")
                    }
                    "retype_capsules" => Some("type"),
                    _ => None,
                };
                if let Some(kind) = kind {
                    self.need(
                        errors,
                        kind,
                        s(&step["to"]),
                        "",
                        &format!("{}.steps[{i}].to", e.path),
                    );
                }
            }
        }
    }
    fn target<'a>(
        &'a self,
        reference: &Value,
        exact: bool,
        machines: bool,
        cap: &str,
        path: &str,
        errors: &mut Vec<Diagnostic>,
    ) -> Option<&'a Value> {
        let id = s(&reference["capsule"]);
        if !self.need(errors, "capsule", id, cap, &format!("{path}.capsule")) {
            return None;
        }
        let target = self.get("capsule", id).unwrap();
        let o = self.op(target);
        // A test runs a program or script; a trace may also record a machine's run (its start or one event).
        let name = s(&o["name"]);
        if !(["program", "script"].contains(&name) || machines && name == "state_machine") {
            let (message, fix) = if machines {
                ("target must name a program, script or state machine", "Name a program, script or state machine capsule.")
            } else {
                ("target must name a program or script", "Name a program or script capsule.")
            };
            issue(errors, "R_TARGET_KIND", cap, &format!("{path}.capsule"), message, fix);
            return None;
        }
        if integer(&reference["revision"]) > integer(&target["revision"])
            || (exact && integer(&reference["revision"]) != integer(&target["revision"]))
        {
            issue(
                errors,
                "R_TARGET_REVISION",
                cap,
                &format!("{path}.revision"),
                "target revision must match an available snapshot",
                "Pin an available revision; a trace at the loaded revision names its exact target revision.",
            );
        }
        Some(target)
    }
    fn children(&self) -> BTreeMap<String, Vec<String>> {
        let mut children: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for (id, e) in self.table("capsule") {
            if let Some(home) = e.value["home"]["capsule"].as_str() {
                children.entry(home.into()).or_default().push(id.clone());
            }
        }
        children
    }
    /// Capsule `id` as written: a held copy's own id, and every reference to a held copy, back to the capsule it
    /// stands for (decision use_revision_latest).
    fn as_written(&self, id: &str, c: &Value) -> Value {
        let mut out = c.clone();
        if let Some((capsule, _, _)) = held_of(id) {
            out["id"] = json!(capsule);
        }
        for (at, target) in self.capsule_refs(c) {
            if let (Some((capsule, _, _)), Some(slot)) = (held_of(&target), dotted_mut(&mut out, &at)) {
                *slot = json!(capsule);
            }
        }
        out
    }
    fn prepare_components(&mut self) {
        // An exact use behind its component runs the held copy of the revision it pins, so every check and the
        // image read that copy through the use's own component field; emit shows the pin as written.
        let mut moved = vec![];
        for (id, e) in self.table("capsule") {
            let o = &e.value["logic"]["op"];
            let (Some(component), Some(r)) = (o["component"].as_str(), o["revision"].as_i64()) else { continue };
            if held_of(component).is_some() || !(o["name"] == "use" || LIST_CALLS.contains(&s(&o["name"]))) {
                continue;
            }
            let held = held_id(component, component, r);
            let behind = self.table("capsule").get(component).and_then(|c| c.value["revision"].as_i64()).is_some_and(|n| n > r);
            if behind && self.table("capsule").get(&held).is_some() {
                let mut v = e.value.clone();
                v["logic"]["op"]["component"] = json!(held);
                moved.push((id.clone(), Entry { value: v, path: e.path.clone() }));
            }
        }
        let table = self.tables.get_mut("capsule").unwrap();
        for (id, entry) in moved {
            table.insert(id, entry);
        }
        self.component_children = Some(self.children());
    }
    fn component_nodes(&self, root: &str) -> BTreeSet<String> {
        // Ad-hoc worlds used by individual phase tests need no preparation. Full
        // checks share the index across phases and all their test/trace roots.
        let fallback;
        let children = if let Some(children) = &self.component_children {
            children
        } else {
            fallback = self.children();
            &fallback
        };
        let mut seen = BTreeSet::new();
        let mut pending = vec![root.to_owned()];
        while let Some(id) = pending.pop() {
            if !seen.insert(id.clone()) {
                continue;
            }
            for child in children.get(id.as_str()).into_iter().flatten() {
                pending.push(child.clone());
            }
            if let Some(c) = self.get("capsule", &id) {
                if let Some(component) = self.op(c)["component"].as_str() {
                    pending.push(component.into());
                }
            }
        }
        seen
    }
    fn result_refs(&self, result: &Value, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
        if let Some(code) = result["error_code"].as_str() {
            self.need(errors, "error", code, cap, &format!("{path}.error_code"));
        }
    }
    fn test_refs(&self, test: &Value, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
        let Some(target) = self.target(
            &test["target"],
            false,
            false,
            cap,
            &format!("{path}.target"),
            errors,
        ) else {
            return;
        };
        let nodes = self.component_nodes(s(&target["id"]));
        for field in ["bindings", "triggers"] {
            for (i, entry) in list(&test[field]).iter().enumerate() {
                self.need(
                    errors,
                    "capsule",
                    s(&entry["capsule"]),
                    cap,
                    &format!("{path}.{field}[{i}].capsule"),
                );
            }
        }
        if let Some(recording) = test.get("recording") {
            for (i, record) in list(&recording["events"]).iter().enumerate() {
                self.need(
                    errors,
                    "event",
                    s(&record["event"]),
                    cap,
                    &format!("{path}.recording.events[{i}].event"),
                );
            }
        }
        self.result_refs(&test["expect"], cap, &format!("{path}.expect"), errors);
        for (variable, _) in entries(&test["expect"]["writes"]) {
            self.need(errors, "capsule", variable, cap, &format!("{path}.expect.writes.{variable}"));
        }
        for (i, result) in list(&test["expect"]["exits"]).iter().enumerate() {
            let id = s(&result["capsule"]);
            let p = format!("{path}.expect.exits[{i}]");
            if self.need(errors, "capsule", id, cap, &format!("{p}.capsule")) && nodes.contains(id)
            {
                self.result_refs(result, cap, &p, errors);
            }
        }
        for (i, stub) in list(&test["effects"]["responses"]).iter().enumerate() {
            let id = s(&stub["capsule"]);
            let p = format!("{path}.effects.responses[{i}]");
            if self.need(errors, "capsule", id, cap, &format!("{p}.capsule")) && nodes.contains(id)
            {
                if let Some(c) = self.get("capsule", id) {
                    if ["effect", "emit"].contains(&s(&self.op(c)["name"])) {
                        self.result_refs(stub, cap, &p, errors);
                    }
                }
            }
        }
    }
    // A trace is checked against the snapshot it recorded, and the loaded world is the one snapshot held. A trace newer
    // than it is refused. A trace at its revision names the loaded target revision exactly. An older trace may name any
    // revision up to the current one, since its target may have changed since (the retired validate.mjs's rule;
    // ticket 188).
    fn trace_refs(&self, trace: &Value, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
        let world_revision = integer(&trace["world_revision"]);
        if world_revision > Some(self.revision as f64) {
            issue(
                errors,
                "R_TRACE_WORLD_REVISION",
                cap,
                &format!("{path}.world_revision"),
                "trace world_revision is newer than the loaded snapshot",
                "Load the matching world snapshot.",
            );
            return;
        }
        let older = world_revision < Some(self.revision as f64);
        let Some(target) = self.target(
            &trace["target"],
            !older,
            true,
            cap,
            &format!("{path}.target"),
            errors,
        ) else {
            return;
        };
        let nodes = self.component_nodes(s(&target["id"]));
        for (i, id) in list(&trace["access"]).iter().enumerate() {
            self.need(
                errors,
                "capsule",
                s(id),
                cap,
                &format!("{path}.access[{i}]"),
            );
        }
        for (i, step) in list(&trace["steps"]).iter().enumerate() {
            let id = s(&step["capsule"]);
            let p = format!("{path}.steps[{i}]");
            if !self.need(errors, "capsule", id, cap, &format!("{p}.capsule")) {
                continue;
            }
            if !nodes.contains(id) || self.op(self.get("capsule", id).unwrap()).is_null() {
                continue;
            }
            self.need(errors, "op", s(&step["op"]), cap, &format!("{p}.op"));
            self.result_refs(step, cap, &p, errors);
            if step["log"].is_object() {
                self.need(
                    errors,
                    "log level",
                    s(&step["log"]["level"]),
                    cap,
                    &format!("{p}.log.level"),
                );
            }
        }
    }
    fn value_refs(
        &self,
        vt: &Value,
        v: &Value,
        cap: &str,
        path: &str,
        schemas: &Schemas,
        errors: &mut Vec<Diagnostic>,
    ) {
        match s(&vt["kind"]) {
            "ref" => {
                let kind = s(&vt["to"]);
                if ["setting", "type", "capsule"].contains(&kind) {
                    if let Some(n) = v.as_str() {
                        match crate::pattern::matches("^[a-z][a-z0-9_-]*(\\.[a-z0-9_-]+)*$", n) {
                            Ok(true) => { self.need(errors, kind, n, cap, path); },
                            Ok(false) => {},
                            Err(message) => errors.push(crate::pattern::error(Phase::Resolve, cap, path, message)),
                        }
                    }
                }
            }
            "optional" if !v.is_null() => self.value_refs(&vt["of"], v, cap, path, schemas, errors),
            "union" => {
                if let Some(case) = v["case"].as_str() {
                    if let Some(ty) = vt["cases"].get(case) {
                        if let Some(value) = v.get("value") {
                            self.value_refs(
                                ty,
                                value,
                                cap,
                                &format!("{path}.value"),
                                schemas,
                                errors,
                            );
                        }
                    }
                }
            }
            "list" => {
                for (i, value) in list(v).iter().enumerate() {
                    self.value_refs(
                        &vt["item"],
                        value,
                        cap,
                        &format!("{path}[{i}]"),
                        schemas,
                        errors,
                    );
                }
            }
            "map" => {
                for (k, value) in entries(v) {
                    self.value_refs(
                        &vt["value"],
                        value,
                        cap,
                        &format!("{path}.{k}"),
                        schemas,
                        errors,
                    );
                }
            }
            "object" => {
                for (k, value) in entries(v) {
                    if let Some(ty) = vt["fields"].get(k) {
                        self.value_refs(ty, value, cap, &format!("{path}.{k}"), schemas, errors);
                    }
                }
            }
            "keymap" | "menu" => {
                let kind = s(&vt["kind"]);
                let sc = &schemas.docs[&crate::schema::in_force(&self.adopted, kind)];
                let def = if kind == "menu" { "Menu" } else { "Keymap" };
                if !schemas
                    .check(&sc["$defs"][def], v, path, sc, cap)
                    .is_empty()
                {
                    return;
                }
                if kind == "menu" {
                    self.menu_settings(&v["items"], cap, path, errors);
                } else {
                    for (i, b) in list(&v["bindings"]).iter().enumerate() {
                        let tg = &b["target"];
                        let p = format!("{path}.bindings[{i}].target");
                        if s(&tg["kind"]) == "setting" {
                            self.need(
                                errors,
                                "setting",
                                s(&tg["setting"]),
                                cap,
                                &format!("{p}.setting"),
                            );
                            if s(&tg["do"]) == "set" {
                                if let Some(d) = self.get("setting", s(&tg["setting"])) {
                                    self.value_refs(
                                        &d["value_type"],
                                        &tg["value"],
                                        cap,
                                        &format!("{p}.value"),
                                        schemas,
                                        errors,
                                    );
                                }
                            }
                        }
                        if s(&tg["kind"]) == "menu" {
                            self.need(errors, "capsule", s(&tg["menu"]), cap, &format!("{p}.menu"));
                        }
                        if let Some(n) = tg["capsule"].as_str() {
                            self.need(errors, "capsule", n, cap, &format!("{p}.capsule"));
                        }
                    }
                }
            }
            _ => (),
        }
    }
    fn menu_settings(&self, items: &Value, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
        for (i, item) in list(items).iter().enumerate() {
            let p = format!("{path}[{i}]");
            if s(&item["kind"]) == "setting" {
                self.need(
                    errors,
                    "setting",
                    s(&item["setting"]),
                    cap,
                    &format!("{p}.setting"),
                );
            }
            if s(&item["kind"]) == "submenu" {
                self.menu_settings(&item["items"], cap, &p, errors);
            }
        }
    }
    fn menu_refs(
        &self,
        id: &str,
        cap: &str,
        path: &str,
        seen: &mut BTreeSet<String>,
        depth: usize,
        errors: &mut Vec<Diagnostic>,
    ) {
        if depth > 6 || !seen.insert(id.into()) {
            return;
        }
        if let Some(c) = self.get("capsule", id) {
            if s(&c["type"]["id"]) != "menu" {
                return;
            }
            let t = self.get("type", "menu");
            let items = c["values"]
                .get("content.menu.items")
                .or_else(|| t.and_then(|t| t["defaults"].get("content.menu.items")))
                .or_else(|| {
                    self.get("setting", "content.menu.items")
                        .map(|d| &d["default"])
                });
            if let Some(items) = items {
                self.menu_links(&items["items"], cap, path, seen, depth + 1, errors);
            }
        }
        seen.remove(id);
    }
    fn menu_links(
        &self,
        items: &Value,
        cap: &str,
        path: &str,
        seen: &mut BTreeSet<String>,
        depth: usize,
        errors: &mut Vec<Diagnostic>,
    ) {
        if depth > 6 {
            return;
        }
        for (i, item) in list(items).iter().enumerate() {
            let p = format!("{path}[{i}]");
            if s(&item["kind"]) == "menu" {
                let id = s(&item["menu"]);
                self.need(errors, "capsule", id, cap, &p);
                self.menu_refs(id, cap, &p, seen, depth, errors);
            }
            if s(&item["kind"]) == "submenu" {
                self.menu_links(&item["items"], cap, &p, seen, depth + 1, errors);
            }
        }
    }
}
fn policy<'a>(t: &'a Value, setting: &str) -> &'a str {
    t["policy"]
        .get(setting)
        .or_else(|| {
            t["policy"].get(format!("group:{}", setting.split('.').next().unwrap()).as_str())
        })
        .or_else(|| t["policy"].get("*"))
        .and_then(Value::as_str).unwrap_or("off")
}
fn issue(
    errors: &mut Vec<Diagnostic>,
    code: &'static str,
    cap: &str,
    path: &str,
    message: impl Into<String>,
    fix: &str,
) {
    let mut d = Diagnostic::new(Phase::Resolve, code, cap, path, message);
    d.fix = fix.into();
    errors.push(d);
}
pub(crate) fn nearest<'a>(name: &str, names: impl Iterator<Item = &'a str>) -> Vec<String> {
    let a: Vec<_> = name.encode_utf16().collect();
    let mut ranked: Vec<_> = names
        .collect::<BTreeSet<_>>()
        .into_iter()
        .map(|n| {
            let b: Vec<_> = n.encode_utf16().collect();
            let mut prev: Vec<_> = (0..=b.len()).collect();
            for (i, x) in a.iter().enumerate() {
                let mut row = vec![i + 1];
                for (j, y) in b.iter().enumerate() {
                    row.push(
                        (prev[j + 1] + 1)
                            .min(row[j] + 1)
                            .min(prev[j] + usize::from(x != y)),
                    );
                }
                prev = row;
            }
            (prev[b.len()], n.encode_utf16().collect::<Vec<_>>(), n)
        })
        .collect();
    ranked.sort();
    ranked
        .into_iter()
        .take(3)
        .map(|(_, _, n)| n.into())
        .collect()
}
/// Ticket 2507: props on their own (a renderer props example) against a contract, by the check every capsule's
/// content.props takes. The contract's value types are self-contained, so no world is consulted.
pub(crate) fn renderer_props(schemas: &Schemas, renderer: &str, contract: &Value, props: &Value) -> Vec<Diagnostic> {
    let mut errors = vec![];
    types::props(&World::default(), schemas, renderer, contract, props, "", "props", &mut errors, &mut BTreeMap::new());
    errors
}
pub fn check(
    documents: &[&(String, Value)],
    baseline_count: usize,
    custom: bool,
    shape_sound: bool,
    revision: u64,
    schemas: &Schemas,
    cache: &mut CheckCache,
) -> Vec<Diagnostic> {
    let profile = crate::Profile::new("resolve");
    let loading = cache.loading;
    let unchanged = loading || documents[baseline_count..].iter().all(|(_, d)| s(&d["schema"]) == "capsuleer/change-set@1");
    let reuse_base = unchanged && !(cache.full && !custom);
    let reused = reuse_base && cache.held.as_ref().is_some_and(|(r,_)| *r == revision);
    let mut errors = vec![];
    let mut type_errors = vec![];
    let mut logic_errors = vec![];
    let mut text_errors = vec![];
    let mut family_errors = vec![];
    let mut catalogue_errors = vec![];
    let mut policy_errors = vec![];
    let mut acceptance_errors = vec![];
    let mut confidentiality_errors = vec![];
    let mut w = if reused { cache.held.as_ref().unwrap().1.clone() } else { World {
        revision,
        // State has no file document: a full audit at this revision still reads the session's held rows.
        person_state: cache.held.as_ref().filter(|(r,_)| *r == revision)
            .map(|(_,w)| w.person_state.clone()).unwrap_or_default(),
        lasting: cache.held.as_ref().filter(|(r,_)| *r == revision)
            .map(|(_,w)| w.lasting.clone()).unwrap_or_default(),
        ..World::default()
    }};
    if !reused {
    for kind in [
        "setting",
        "unit",
        "type",
        "op",
        "trigger",
        "event",
        "effect",
        "error",
        "action",
        "capsule",
        "renderer",
        "log level",
        "icon",
    ] {
        w.tables.insert(kind, Table::new());
    }
    for (i, (path, doc)) in documents.iter().enumerate() {
        if custom && i == baseline_count {
            w.changes.clear();
        }
        w.add(doc, path, &mut errors);
        // The session baseline is immutable; extra declarations and trial updates are private.
        if i >= baseline_count || cache.text_baseline.is_none() {
            w.text.add(doc, path);
        }
        if i + 1 == baseline_count {
            if let Some(baseline) = &cache.text_baseline {
                w.text = baseline.clone();
            } else {
                cache.text_baseline = Some(w.text.clone());
            }
        }
    }
    } else {
        if custom && !loading { w.changes.clear(); }
        if !loading {
            for (path, doc) in &documents[baseline_count..] { w.add(doc, path, &mut errors); }
        }
    }
    // REQ-0010: the catalogue's ports that name a platform limit take its world value.
    limits::resolve_catalogue(&mut w);
    for (path, doc) in documents {
        if s(&doc["schema"]) == "capsuleer/package@1" {
            for (j, r) in list(&doc["requires"]["renderers"]).iter().enumerate() {
                w.need(
                    &mut errors,
                    "renderer",
                    s(r),
                    "",
                    &format!("{path}.requires.renderers[{j}]"),
                );
            }
        }
    }
    if !reused { w.prepare_components(); }
    if let Some((_, refusals)) = cache
        .resolved
        .as_ref()
        .filter(|(r, _)| reuse_base && *r == revision)
    {
        errors.extend(refusals.iter().cloned());
    } else {
        let mut refusals = vec![];
        w.resolve(schemas, &mut refusals);
        if unchanged {
            cache.resolved = Some((revision, refusals.clone()));
        }
        errors.extend(refusals);
    }
    drop(profile);
    let mut base_typed = None;
    if errors.is_empty() {
        let typed = crate::profiled("types", || types::base(&w, schemas, &mut type_errors, &mut cache.typed, reuse_base));
        base_typed = Some(Arc::clone(&typed));
        let ports = &typed.ports;
        // Built once per world, when acceptance (for older traces) or confidentiality first needs them.
        let labels = std::cell::OnceCell::new();
        if type_errors.is_empty() {
            crate::profiled("logic", || logic::base(&w, schemas, &ports, &mut logic_errors, &mut cache.logic, reuse_base));
            if logic_errors.is_empty() {
                crate::profiled("text", || text::base(&w, &mut text_errors, &mut cache.text, reuse_base));
                if text_errors.is_empty() {
                    evolution::base(&w, &mut family_errors, &mut catalogue_errors, &mut cache.evolved, reuse_base);
                    if family_errors.is_empty() && catalogue_errors.is_empty() {
                        crate::profiled("policy", || access::base(&w, &mut policy_errors, &mut cache.policy, reuse_base));
                        if policy_errors.is_empty() {
                            crate::profiled("acceptance", || acceptance::base(&w, schemas, ports, &labels, &mut acceptance_errors, &mut cache.acceptance, reuse_base));
                            if acceptance_errors.is_empty() {
                                crate::profiled("confidentiality", || confidentiality::base(&w, &typed, &labels, &mut confidentiality_errors, &mut cache.confidentiality, reuse_base));
                            }
                        }
                    }
                }
            }
        }
    }
    // Issue 985: when a phase refuses, the raises that make every join in the world fit, for widen_documents.
    if let (Some(raises), Some(_)) = (cache.widen.as_mut(), base_typed.as_ref()) {
        let refused = [&type_errors, &logic_errors, &text_errors, &family_errors, &catalogue_errors, &policy_errors, &acceptance_errors, &confidentiality_errors]
            .iter().any(|e| !e.is_empty());
        if refused && errors.is_empty() {
            *raises = widen::plan(&w, schemas);
        }
    }
    let ready = shape_sound && unchanged && [&errors, &type_errors, &logic_errors, &text_errors, &family_errors, &catalogue_errors, &policy_errors, &acceptance_errors, &confidentiality_errors].iter().all(|e| e.is_empty());
    if ready {
        if cache.dependencies.as_ref().is_none_or(|(r,_)| *r != revision) {
            cache.dependencies = Some((revision, w.dependencies()));
        }
        if !reused {
            let mut held = w.clone();
            held.changes = documents[..baseline_count].iter().filter(|(_, d)| s(&d["schema"]) == "capsuleer/change-set@1")
                .map(|(path,value)| Entry { path:path.clone(), value:value.clone() }).collect();
            cache.held = Some((revision, held));
        }
        if cache.capture_trial && cache.source_documents.is_empty() { cache.index_sources(documents[..baseline_count].iter().copied()); }
        if cache.summary.as_ref().is_none_or(|summary| summary.revision != revision) {
            cache.summary = base_typed.as_ref().and_then(|typed| crate::profiled("summary", || incremental::summarise(&w, revision, typed, schemas)));
            *cache.shortcuts.entry(if cache.summary.is_some() { "summary" } else { "summary.refused" }).or_default() += 1;
        }
    }
    // Loading is an append to the checked world, at its existing revision. It
    // shares the change-set trial's selected checks and world-wide summaries.
    let load_change = Entry { path: String::new(), value: json!({"put":[], "delete":[], "text":{}}) };
    let changes = if loading { std::slice::from_ref(&load_change) } else { &w.changes[..] };
    for change in changes {
        let d = &change.value;
        let path = &change.path;
        if !loading && integer(&d["base_world_revision"]) != Some(revision as f64) {
            issue(
                &mut errors,
                "R_WORLD_REVISION",
                "",
                &format!("{path}.base_world_revision"),
                format!(
                    "expected world revision {}, current revision {revision}",
                    d["base_world_revision"]
                ),
                "Rebase the change set on the current world revision.",
            );
        }
        // The proposed world is the revision this change set produces. Traces already stored are older than it; a trace
        // the change set stores records a run on that revision, never an earlier one.
        let mut trial = w.clone();
        trial.component_children = None;
        trial.revision = revision + u64::from(!loading);
        let mut touched = BTreeSet::new();
        if loading {
            for (path, doc) in &documents[baseline_count..] {
                trial.add(doc, path, &mut errors);
                trial.text.add(doc, path);
                if doc["schema"] == "capsuleer/capsule@1" { touched.insert(s(&doc["id"])); }
                for capsule in list(&doc["capsules"]) { touched.insert(s(&capsule["id"])); }
            }
        }
        let adopted = schemas_adopted(d, path, &w, &mut trial, schemas, &mut errors);
        // Only sound puts reach the trial: one whose capsule isn't a capsule, or fails its shape, is refused by
        // schema checking and the rest of the change set is still checked (the retired validate.mjs's checkChangeSet).
        // Both are read through the trial's adopted schemas.
        let capsule_tag = format!("capsuleer/capsule@{}", crate::schema::held_version(&trial.adopted, "capsule"));
        let sound: Vec<(usize, &Value)> = crate::profiled("trial.schema", || list(&d["put"])
            .iter()
            .enumerate()
            .filter(|(i, entry)| {
                entry["capsule"]["schema"] == capsule_tag
                    && schemas.structure_in(&trial.adopted, &entry["capsule"], &format!("{path}.put[{i}].capsule")).is_empty()
            })
            .collect());
        for &(i, entry) in &sound {
            let c = &entry["capsule"];
            let id = s(&c["id"]);
            let p = format!("{path}.put[{i}]");
            if !touched.insert(id) {
                issue(
                    &mut errors,
                    "R_DUPLICATE_TOUCH",
                    id,
                    &p,
                    "capsule occurs more than once in put/delete",
                    "Touch a capsule once per change set.",
                );
            }
            let current = w
                .get("capsule", id)
                .map(|v| v["revision"].clone())
                .unwrap_or(Value::Null);
            if !revision_equal(&entry["replaces_revision"], &current) {
                issue(
                    &mut errors,
                    "R_REPLACES_REVISION",
                    id,
                    &format!("{p}.replaces_revision"),
                    format!(
                        "replaces revision {}, current revision {current}",
                        entry["replaces_revision"]
                    ),
                    "Use the stored capsule revision, or null for a new capsule.",
                );
            }
            if let Some(n) = integer(&current) {
                if integer(&c["revision"]) != Some(n + 1.0) {
                    issue(
                        &mut errors,
                        "R_CAPSULE_REVISION",
                        id,
                        &format!("{p}.capsule.revision"),
                        format!("expected capsule revision {}", n + 1.0),
                        "Increment the stored revision by one.",
                    );
                }
            }
            if c["trace"].is_object()
                && integer(&c["trace"]["world_revision"]) != Some(trial.revision as f64)
            {
                issue(
                    &mut errors,
                    "R_TRACE_STORED_REVISION",
                    id,
                    &format!("{p}.capsule.trace.world_revision"),
                    format!(
                        "a change set stores a trace only at the revision it produces ({}), not {}",
                        trial.revision, c["trace"]["world_revision"]
                    ),
                    "Record the trace at the revision the change set produces.",
                );
            }
            trial.tables.get_mut("capsule").unwrap().insert(
                id.into(),
                Entry {
                    value: c.clone(),
                    path: format!("{p}.capsule"),
                },
            );
        }
        for (i, entry) in list(&d["delete"]).iter().enumerate() {
            let id = s(&entry["id"]);
            let p = format!("{path}.delete[{i}]");
            if !touched.insert(id) {
                issue(
                    &mut errors,
                    "R_DUPLICATE_TOUCH",
                    id,
                    &p,
                    "capsule occurs more than once in put/delete",
                    "Touch a capsule once per change set.",
                );
            }
            let current = w
                .get("capsule", id)
                .map(|v| v["revision"].clone())
                .unwrap_or(Value::Null);
            if !revision_equal(&entry["revision"], &current) {
                issue(
                    &mut errors,
                    "R_DELETE_REVISION",
                    id,
                    &format!("{p}.revision"),
                    format!(
                        "deletes revision {}, current revision {current}",
                        entry["revision"]
                    ),
                    "Delete an existing capsule at its stored revision.",
                );
            }
            trial.tables.get_mut("capsule").unwrap().remove(id);
        }
        // REQ-0010 step 4: the catalogue's ports that name a limit take its new world value.
        if touched.contains(limits::PLATFORM) { limits::resolve_catalogue(&mut trial); }
        stored_adopted(&adopted, documents, &touched, &w, &trial, schemas, &mut errors);
        types_revised(d, path, &w, &mut trial, &mut errors);
        themes_revised(d, path, &w, &mut trial, &mut errors);
        catalogues_revised(d, path, &sound, &w, &mut trial, &mut errors);
        // A setting catalogue step can move a limit's default, its world value when platform.settings holds none, so the
        // catalogue's ports that name a limit take the stepped value too (catalogue 16's Rule B defaults, FAIL-0143).
        if !list(&d["catalogues"]).is_empty() { limits::resolve_catalogue(&mut trial); }
        settings(d, path, &sound, &w, &mut trial, &mut errors);
        person_state(d, path, &sound, &w, &mut trial, schemas,
            cache.capture_trial || !w.person_state.is_empty(), &mut errors, &mut type_errors);
        held_rows(&LASTING, d, path, &sound, &w, &mut trial, schemas,
            cache.capture_trial || !w.lasting.is_empty(), &mut errors, &mut type_errors);
        holds_kept(&w, &mut trial, &mut errors);
        trial.prepare_components();
        if !loading { components_raised(d, path, &touched, &w, &trial, &mut errors); }
        if !loading { trial.text.apply(d, &sound, path, &touched); }
        let mut resolve_profile = Some(crate::Profile::new("trial.resolve"));
        // Setting entries change stored values, which the incremental shortcut never re-reads: check those in full. So
        // does a type revision, which changes the checks of every capsule of that type (ticket 2583), a setting
        // catalogue revision, which changes what every value of a revised setting must fit (ticket 2625), a schema
        // adoption, which changes what every document and value of that schema must pass (ticket 2665), and a theme,
        // whose tokens every capsule's token references and contrast are checked in (ticket 2697).
        let mut incremental = ready && !cache.full && sound.len() == list(&d["put"]).len()
            && list(&d["set"]).is_empty() && list(&d["reset"]).is_empty() && list(&d["types"]).is_empty()
            && list(&d["themes"]).is_empty() && list(&d["catalogues"]).is_empty() && list(&d["schemas"]).is_empty()
            // A held revision written or dropped moves every use that pins it onto other capsules: check in full.
            && trial.holds_written.is_empty() && trial.holds_dropped.is_empty()
            && [&errors, &type_errors, &logic_errors, &text_errors, &family_errors, &catalogue_errors, &policy_errors, &acceptance_errors, &confidentiality_errors].iter().all(|e| e.is_empty());
        let mut same_semantics = !loading && incremental && list(&d["delete"]).is_empty() && sound.iter().all(|(_, entry)| {
            let c = &entry["capsule"];
            w.get("capsule", s(&c["id"])).is_some_and(|old| {
                let semantic = |v: &Value| v.as_object().unwrap().iter().filter(|(key,_)| !["revision", "text"].contains(&key.as_str()))
                    .map(|(key,value)| (key.clone(),value.clone())).collect::<BTreeMap<_,_>>();
                semantic(old) == semantic(c)
            })
        });
        let mut changed = None;
        if incremental {
            let text_readers = trial.text.affected(d);
            let mut roots = touched.clone();
            roots.extend(text_readers.iter().map(String::as_str));
            // Semantic trials recompute provenance for text readers too, including their suppliers and callers.
            let affected = if same_semantics { roots.iter().map(|id| (*id).to_string()).collect() }
                else { trial.affected(&cache.dependencies.as_ref().unwrap().1, &roots) };
            #[cfg(not(target_arch = "wasm32"))]
            if std::env::var_os("CAPC_PROFILE").is_some() {
                eprintln!("incremental-scope\t{}\t{}", affected.len(), trial.table("capsule").len());
            }
            changed = Some(affected.clone());
            trial.selected = Some(affected);
            trial.contrast = Some(contrast::Selection::between(&w, &trial, &touched));
        }
        for (i, entry) in list(&d["delete"]).iter().enumerate() {
            let id = s(&entry["id"]);
            for (_, c) in trial.table("capsule") {
                for (field, target) in trial.capsule_refs(&c.value) {
                    if target == id {
                        issue(
                            &mut errors,
                            "R_DELETE_USED",
                            id,
                            &format!("{path}.delete[{i}]"),
                            format!(
                                "capsule {id} is still used by {} at {field}",
                                s(&c.value["id"])
                            ),
                            "Remove or update surviving references in the same change set.",
                        );
                    }
                }
            }
        }
        // A shortcut may only establish acceptance. Refusals are always collected
        // by the full per-capsule traversal, including dependent revision checks.
        if !errors.is_empty() { trial.selected = None; incremental = false; same_semantics = false; }
        let starts = (errors.len(), type_errors.len(), logic_errors.len(), text_errors.len());
        let typed = loop {
            if !same_semantics { trial.resolve(schemas, &mut errors); }
            drop(resolve_profile.take());
            let mut typed = None;
            if errors.is_empty() {
                let result = crate::profiled("trial.types", || if same_semantics { Arc::clone(base_typed.as_ref().unwrap()) }
                    else { Arc::new(types::trial(&trial, schemas, &mut type_errors, if incremental { base_typed.as_deref() } else { None })) });
                if type_errors.is_empty() {
                    crate::profiled("trial.logic", || if !same_semantics { logic::check(&trial, schemas, &result.ports, &mut logic_errors); });
                    if logic_errors.is_empty() {
                        crate::profiled("trial.text", || text::check(&trial, &mut text_errors));
                    }
                }
                typed = Some(result);
            }
            if trial.selected.is_some() && [&errors, &type_errors, &logic_errors, &text_errors].iter().any(|e| !e.is_empty()) {
                errors.truncate(starts.0); type_errors.truncate(starts.1);
                logic_errors.truncate(starts.2); text_errors.truncate(starts.3);
                trial.selected = None; incremental = false; same_semantics = false;
                resolve_profile = Some(crate::Profile::new("trial.resolve"));
                continue;
            }
            break typed;
        };
        if [&errors, &type_errors, &logic_errors, &text_errors].iter().all(|e| e.is_empty()) {
            if let Some(typed) = typed {
                let ports = &typed.ports;
                let labels = std::cell::OnceCell::new();
                trial.selected = None;
                // Stage two: with an accepted, summarised baseline and nothing raised so far, each world-wide phase
                // reruns only what the change set can change; anything it raises sends that phase to the full check.
                let stage_two = changed.as_ref().filter(|_| incremental)
                    .zip(cache.summary.as_ref().filter(|summary| summary.revision == revision))
                    .map(|(changed, summary)| incremental::Trial::new(summary, &trial, &typed, same_semantics, &touched, changed,
                        loading.then_some((w.values.len(),w.traces.len()))));
                let quick = stage_two.as_ref();
                // Which way each phase went: its shortcut held, or it fell back to the full phase.
                let mut taken = vec![if quick.is_some_and(|q| q.prose()) { "prose" } else if quick.is_some() { "units" } else { "full" }];
                let mut went = |phase: &'static str, fallback: &'static str, held: bool| {
                    if quick.is_some_and(|q| !q.prose()) { taken.push(if held { phase } else { fallback }); }
                    held
                };
                let held = crate::profiled("family", || quick.is_some_and(|q| q.evolution()));
                if !went("evolution", "evolution.full", held) {
                    evolution::check(&trial, &mut family_errors, &mut catalogue_errors);
                }
                if family_errors.is_empty() && catalogue_errors.is_empty() {
                    crate::profiled("trial.policy", || if !went("policy", "policy.full", quick.is_some_and(|q| q.policy())) {
                        access::check(&trial, &mut policy_errors)
                    });
                    if policy_errors.is_empty() {
                        crate::profiled("trial.acceptance", || if !went("acceptance", "acceptance.full", quick.is_some_and(|q| q.acceptance(schemas))) {
                            acceptance::check(&trial, schemas, ports, &labels, &mut acceptance_errors)
                        });
                        if acceptance_errors.is_empty() {
                            crate::profiled("trial.confidentiality", || if !went("confidentiality", "confidentiality.full", quick.is_some_and(|q| q.confidentiality())) {
                                confidentiality::check(&trial, &typed, &labels, &mut confidentiality_errors)
                            });
                        }
                    }
                }
                drop(stage_two);
                for way in taken {
                    *cache.shortcuts.entry(way).or_default() += 1;
                }
                if cache.capture_trial && [&errors, &type_errors, &logic_errors, &text_errors, &family_errors, &catalogue_errors, &policy_errors, &acceptance_errors, &confidentiality_errors].iter().all(|e| e.is_empty()) {
                    // Checked in full, every capsule counts as changed, those the change set deleted too: the summary
                    // drops what it held for a capsule that's gone only when its id is among them.
                    let changed = changed.unwrap_or_else(|| trial.table("capsule").keys().chain(w.table("capsule").keys()).cloned().collect());
                    cache.pending = Some(Accepted { world: trial, typed, changed, prose: same_semantics });
                }
            }
        }
    }
    if cache.capture_emit && [&errors, &type_errors, &logic_errors, &text_errors, &family_errors, &catalogue_errors, &policy_errors, &acceptance_errors, &confidentiality_errors].iter().all(|e| e.is_empty()) {
        cache.emit_world = Some((w, documents.iter().map(|d| (*d).clone()).collect()));
    }
    if errors.is_empty() {
        if !type_errors.is_empty() { type_errors }
        else if !logic_errors.is_empty() { logic_errors }
        else if !text_errors.is_empty() { text_errors }
        else if !family_errors.is_empty() { family_errors }
        else if !catalogue_errors.is_empty() { catalogue_errors }
        else if !policy_errors.is_empty() { policy_errors }
        else if !acceptance_errors.is_empty() { acceptance_errors }
        else { confidentiality_errors }
    } else {
        errors
    }
}
/// Ticket 2665: a change set's schemas adopt by reference a schema the installed toolchain ships, never schema text
/// (the retired validate.mjs's checkChangeSet), and apply to the trial before its puts. The adopted $id is installed
/// and listed in schemas/index.json; it names the same schema as replaces, at exactly the next version; replaces is the
/// name's held version, and is never null for a name that has one (in file mode every name does); a name appears once.
/// The trial then reads its document tags and its menu, keymap and style value schemas through the adopted set. Returns
/// each applied adoption's name and entry path.
fn schemas_adopted(d: &Value, path: &str, w: &World, trial: &mut World, schemas: &Schemas, errors: &mut Vec<Diagnostic>) -> Vec<(String, String)> {
    let parse = |id: &str| -> Option<(String, u64)> {
        let (name, version) = id.strip_prefix("urn:capsuleer:")?.rsplit_once(':')?;
        Some((name.to_string(), version.parse().ok()?))
    };
    let mut seen = BTreeSet::new();
    let mut adopted = vec![];
    for (i, entry) in list(&d["schemas"]).iter().enumerate() {
        let p = format!("{path}.schemas[{i}]");
        let adopt = s(&entry["adopt"]);
        // A malformed $id fails the envelope's shape, which stops the check before the trial.
        let Some((name, version)) = parse(adopt) else { continue };
        let held = crate::schema::held_version(&w.adopted, &name);
        if !seen.insert(name.clone()) {
            issue(errors, "R_SCHEMA_TWICE", "", &p, format!("schema {name} occurs more than once in schemas"), "Adopt each schema once per change set.");
            continue;
        }
        // The installed files are exactly those schemas/index.json lists: a session refuses any other index.
        let installed = schemas.docs.contains_key(adopt) && schemas.files.values().any(|id| id == adopt);
        if !installed {
            issue(errors, "R_SCHEMA_INSTALLED", "", &p, format!("{adopt} isn't an installed schema"),
                "Adopt a schema the installed toolchain ships and schemas/index.json lists.");
        }
        match entry["replaces"].as_str().and_then(parse) {
            None => issue(errors, "R_SCHEMA_HELD", "", &p,
                format!("schema {name} already has held version {held}; replaces must name urn:capsuleer:{name}:{held}"),
                "Name the held version in replaces."),
            Some((from, _)) if from != name => issue(errors, "R_SCHEMA_NAME", "", &p,
                format!("adopts schema {name}, but replaces schema {from}"), "Adopt the next version of the schema it replaces."),
            Some((_, previous)) => {
                if previous != held {
                    issue(errors, "R_SCHEMA_REPLACES", "", &p, format!("schema {name} replaces version {previous}, held version {held}"),
                        "Replace the held version.");
                }
                if version != previous + 1 {
                    issue(errors, "R_SCHEMA_NEXT_VERSION", "", &p, format!("adopts version {version} after {previous}; expected {}", previous + 1),
                        "Adopt exactly the next version.");
                }
            }
        }
        if installed {
            trial.adopted.insert(name.clone(), version);
            adopted.push((name, p));
        }
    }
    adopted
}
/// Ticket 2665: each stored document of an adopted name must pass the adopted schema (the retired validate.mjs's
/// checkChangeSet); a capsule the set puts or deletes is checked as its put instead, or is gone. Change sets are
/// checks, never stored.
fn stored_adopted(adopted: &[(String, String)], documents: &[&(String, Value)], touched: &BTreeSet<&str>, w: &World, trial: &World,
    schemas: &Schemas, errors: &mut Vec<Diagnostic>) {
    for (name, p) in adopted {
        if name == "change-set" || !crate::schema::document_names().any(|n| n == name) { continue; }
        let id = crate::schema::in_force(&trial.adopted, name);
        let tag = format!("capsuleer/{name}@{}", crate::schema::held_version(&w.adopted, name));
        let schema = &schemas.docs[&id];
        for (at, stored) in documents.iter().map(|d| (&d.0, &d.1)) {
            if s(&stored["schema"]) != tag || (name == "capsule" && touched.contains(s(&stored["id"]))) { continue; }
            let failures = schemas.check(schema, stored, at, schema, s(&stored["id"]));
            if !failures.is_empty() {
                issue(errors, "R_SCHEMA_STORED", "", p, format!("stored document {at} fails {id}"),
                    "Adopt a version every stored document passes, or change those documents first.");
                errors.extend(failures);
            }
        }
    }
}
/// Ticket 2697: a change set's themes add a theme or replace a held one at a newer version, checked as a shipped theme is.
/// The change set's schema checks each against the theme schema; here each declares the same token names and kinds as the
/// world's default theme (appearance.theme's, or every other theme when the world has no such setting), as the emit
/// requires; and the trial's full check then checks every token reference and contrast pair in every theme.
fn themes_revised(d: &Value, path: &str, w: &World, trial: &mut World, errors: &mut Vec<Diagnostic>) {
    let mut saved = vec![];
    for (i, theme) in list(&d["themes"]).iter().enumerate() {
        let p = format!("{path}.themes[{i}]");
        let id = s(&theme["id"]);
        if saved.iter().any(|(_, other): &(String, &Value)| other["id"] == theme["id"]) {
            issue(errors, "R_THEME_TWICE", "", &p, format!("theme {id} occurs more than once in themes"),
                "Add or replace each theme once per change set.");
            continue;
        }
        if let Some(old) = w.themes.get(id) {
            let (held, version) = (integer(&old["version"]).unwrap_or(0.0), integer(&theme["version"]).unwrap_or(0.0));
            if version <= held {
                issue(errors, "R_THEME_VERSION", "", &format!("{p}.version"),
                    format!("theme {id} has version {version}, but the world holds version {held}"),
                    "Replace a held theme only at a newer version.");
                continue;
            }
        }
        trial.themes.insert(id.into(), theme.clone());
        trial.theme_paths.insert(id.into(), p.clone());
        saved.push((p, theme));
    }
    let kinds = |t: &Value| entries(&t["tokens"]).filter(|(_, token)| !OPTIONAL_TOKEN_KINDS.contains(&s(&token["kind"])))
        .map(|(name, token)| (name.clone(), token["kind"].clone())).collect::<BTreeMap<_, _>>();
    let default = w.get("setting", "appearance.theme").map(|d| s(&d["default"]).to_string()).filter(|id| trial.themes.contains_key(id));
    // FAIL-0015: tokens compare as readers see them, a based theme's filled from its base.
    let resolved = trial.themes_resolved();
    for (p, theme) in saved {
        let id = s(&theme["id"]);
        if !theme["based_on"].is_null() && trial.theme_base(theme).is_none() {
            issue(errors, "R_THEME_BASE", "", &format!("{p}.based_on"), format!(
                "theme {id} is based on {}, which isn't a held theme other than itself with no base of its own", s(&theme["based_on"])),
                "Base a theme on a theme the world holds, such as a shipped one.");
            continue;
        }
        let others: Vec<&String> = match &default {
            Some(other) if other != id => vec![other],
            _ => trial.themes.keys().filter(|other| *other != id).collect(),
        };
        let mine = kinds(&resolved[id]);
        for other in others {
            let theirs = kinds(&resolved[other]);
            if let Some(token) = mine.keys().chain(theirs.keys()).find(|token| mine.get(*token) != theirs.get(*token)) {
                let mut error = Diagnostic::new(Phase::Types, "T_TOKEN", "", &format!("{p}.tokens"), format!(
                    "T_TOKEN: theme {id} must declare the same tokens, of the same kinds, as the theme {other}; token {token} differs"));
                error.fix = "Declare every token of the default theme, with its kind.".into();
                errors.push(error);
                break;
            }
        }
    }
}
/// Goal 22: the token kinds a theme may carry or leave out; one without them draws no wallpaper, at comfortable density,
/// in the rounded shape. The rest a theme switch restyles through, so every theme declares the same ones.
pub(crate) const OPTIONAL_TOKEN_KINDS: [&str; 3] = ["wallpaper", "density", "shape"];
/// Goal 22 (decision theme_follow_rules_and_shapes): the engine reads a theme's wallpaper, density and shape by name, so
/// a token of one of those kinds under another name would draw nothing; it is refused, naming the name it needs.
fn theme_token_names(theme: &Value, path: &str, errors: &mut Vec<Diagnostic>) {
    for (name, token) in entries(&theme["tokens"]) {
        let kind = s(&token["kind"]);
        if OPTIONAL_TOKEN_KINDS.contains(&kind) && name != kind {
            let mut error = Diagnostic::new(Phase::Types, "T_TOKEN", "", &format!("{path}.tokens.{name}"),
                format!("a {kind} token must be named {kind}; theme {} names it {name}", s(&theme["id"])));
            error.fix = format!("Name the token {kind}, the name the engine reads.");
            errors.push(error);
        }
    }
}
/// Ticket 2625: a change set's catalogues save the setting catalogue's next version as a delta (the retired
/// validate.mjs's checkChangeSet). The core catalogue changes only with a release, and there is no new setting
/// catalogue. An added setting is new and since the new version, and joins the ledger in order; a revised one exists
/// and keeps its group, its since and every scope a stored value uses. The step has exactly one migration, carried or
/// already held, whose value steps (map_value, retire_values, insert_item) apply to the trial's held stored and own values (never to the
/// set's own puts or set entries, which must fit as written); the trial's phases then check that every value still fits
/// and every migration target exists.
fn catalogues_revised(d: &Value, path: &str, sound: &[(usize, &Value)], w: &World, trial: &mut World, errors: &mut Vec<Diagnostic>) {
    let held = w.catalogues.iter().filter_map(|c| integer(&c.value["version"])).fold(0.0, f64::max);
    let mut catalogued = false;
    for (i, entry) in list(&d["catalogues"]).iter().enumerate() {
        let p = format!("{path}.catalogues[{i}]");
        if entry["catalogue"] == "core" {
            issue(errors, "R_CATALOGUE_CORE", "", &p, "catalogue core changes only with a release, never by change set",
                "Leave the core catalogue to a release; a change set can revise the setting catalogue.");
            continue;
        }
        let Some(from) = integer(&entry["replaces_version"]) else {
            issue(errors, "R_CATALOGUE_NEW", "", &p,
                format!("there is no new setting catalogue; replaces_version must name the held version {held}"),
                "Name the held setting catalogue version in replaces_version.");
            continue;
        };
        if catalogued {
            issue(errors, "R_CATALOGUE_TWICE", "", &p, "the setting catalogue occurs more than once in catalogues",
                "Revise the setting catalogue once per change set.");
            continue;
        }
        catalogued = true;
        let to = integer(&entry["version"]).unwrap_or(0.0);
        if from != held {
            issue(errors, "R_CATALOGUE_REPLACES_VERSION", "", &format!("{p}.replaces_version"),
                format!("setting catalogue replaces version {from}, held version {held}"), "Use the held setting catalogue version.");
        }
        if to != from + 1.0 {
            issue(errors, "R_CATALOGUE_NEXT_VERSION", "", &format!("{p}.version"),
                format!("setting catalogue has version {to}, expected {}", from + 1.0), "Give the catalogue its held version plus one.");
        }
        let at = trial.catalogues.iter().position(|c| integer(&c.value["version"]) == Some(held));
        if let Some(k) = at { trial.catalogues[k].value["version"] = entry["version"].clone(); }
        for (j, def) in list(&entry["add"]).iter().enumerate() {
            let q = format!("{p}.add[{j}]");
            let id = s(&def["id"]);
            if w.get("setting", id).is_some() {
                issue(errors, "R_CATALOGUE_ADD_EXISTS", "", &q, format!("setting {id} already exists"), "Add only a new setting id.");
                continue;
            }
            if integer(&def["since"]) != Some(to) {
                issue(errors, "R_CATALOGUE_ADD_SINCE", "", &q, format!("setting {id} is since {}, not the new version {to}", def["since"]),
                    "Give an added setting the new catalogue version as its since.");
            }
            trial.tables.get_mut("setting").unwrap().insert(id.into(), Entry { value: def.clone(), path: q });
            if let Some(k) = at {
                if let Some(settings) = trial.catalogues[k].value["settings"].as_array_mut() { settings.push(def.clone()); }
            }
            if let Some(ledger) = trial.ledger.as_mut() {
                if let Some(ids) = ledger.value["settings"].as_array_mut() { ids.push(json!(id)); }
            }
        }
        for (j, def) in list(&entry["revise"]).iter().enumerate() {
            let q = format!("{p}.revise[{j}]");
            let id = s(&def["id"]);
            let Some(old) = w.get("setting", id) else {
                issue(errors, "R_CATALOGUE_REVISE_UNKNOWN", "", &q, format!("setting {id} doesn't exist"), "Revise only an existing setting.");
                continue;
            };
            if def["group"] != old["group"] {
                issue(errors, "R_CATALOGUE_REVISE_GROUP", "", &q,
                    format!("setting {id} changes its group from {} to {}", s(&old["group"]), s(&def["group"])), "Keep a revised setting's group.");
            }
            if integer(&def["since"]) != integer(&old["since"]) {
                issue(errors, "R_CATALOGUE_REVISE_SINCE", "", &q,
                    format!("setting {id} changes its since from {} to {}", old["since"], def["since"]), "Keep a revised setting's since.");
            }
            let mut scopes: Vec<&str> = vec![];
            // An override isn't one of a setting's scopes (a global override is allowed on any setting).
            for v in w.values.iter().filter(|v| s(&v.value["setting"]) == id && v.value["scope"] != "override") {
                let scope = s(&v.value["scope"]);
                if !scopes.contains(&scope) { scopes.push(scope); }
            }
            for scope in scopes {
                if !list(&def["scopes"]).iter().any(|x| x == scope) {
                    issue(errors, "R_CATALOGUE_REVISE_SCOPE", "", &q,
                        format!("setting {id} drops scope {scope}, which a stored value uses"), "Keep every scope a stored value uses.");
                }
            }
            trial.tables.get_mut("setting").unwrap().insert(id.into(), Entry { value: def.clone(), path: q });
            if let Some(k) = at {
                if let Some(slot) = trial.catalogues[k].value["settings"].as_array_mut().and_then(|all| all.iter_mut().find(|x| x["id"] == id)) {
                    *slot = def.clone();
                }
            }
        }
        let held_migration = w.migrations.iter().map(|m| &m.value)
            .find(|m| m["layer"] == "setting-catalogue" && s(&m["subject"]).is_empty() && integer(&m["from_version"]) == Some(from)).cloned();
        let carried = entry.get("migration").filter(|m| m.is_object());
        if let Some(m) = carried {
            if m["layer"] != "setting-catalogue" || !s(&m["subject"]).is_empty() || integer(&m["from_version"]) != Some(from) || integer(&m["to_version"]) != Some(to) {
                issue(errors, "R_CATALOGUE_MIGRATION_STEP", "", &format!("{p}.migration"),
                    format!("the migration must move the setting catalogue from {from} to {to}"), "Carry the setting catalogue's migration for this step.");
            }
            if held_migration.is_some() {
                issue(errors, "R_CATALOGUE_MIGRATION_HELD", "", &format!("{p}.migration"),
                    format!("the world already holds the setting catalogue's migration from {from} to {to}"), "Drop the carried migration; the held one applies.");
            }
            trial.migrations.push(Entry { value: m.clone(), path: format!("{p}.migration") });
        } else if held_migration.is_none() {
            issue(errors, "R_CATALOGUE_MIGRATION_MISSING", "", &p,
                format!("the setting catalogue's step from {from} to {to} needs a migration, and the world holds none"),
                "Carry the setting catalogue's migration for this step.");
        }
        // The step's migration maps or retires held values before the trial checks them; the set's puts stay as written.
        let put: Vec<&str> = sound.iter().map(|(_, entry)| s(&entry["capsule"]["id"])).collect();
        let migration = carried.cloned().or(held_migration).unwrap_or(Value::Null);
        // One rule for every step, as the store applies it to its rows (checkpoint::migrated_value).
        trial.values.retain_mut(|v| match crate::migrated_value(&migration, s(&v.value["setting"]), &v.value["value"]) {
            None => true,
            Some(None) => false,
            Some(Some(to)) => { v.value["value"] = to; true }
        });
        let ids: Vec<String> = trial.table("capsule").iter()
            .filter(|(id, c)| !put.contains(&id.as_str()) && c.value["values"].is_object()).map(|(id, _)| id.clone()).collect();
        for id in ids {
            let mut entry = trial.table("capsule").get(&id).unwrap().clone();
            if crate::migrate_own_values(&migration, entry.value["values"].as_object_mut().unwrap()) {
                trial.tables.get_mut("capsule").unwrap().insert(id, entry);
            }
        }
    }
}
/// The id of capsule `id`'s copy in the held revision `revision` of `component` (decision use_revision_latest).
pub(crate) fn held_id(id: &str, component: &str, revision: i64) -> String {
    format!("{id}@{component}@{revision}")
}
/// The capsule a held copy stands for, with the component and revision it is held under; None for any other id.
pub(crate) fn held_of(id: &str) -> Option<(&str, &str, i64)> {
    let mut parts = id.splitn(3, '@');
    let (capsule, component, revision) = (parts.next()?, parts.next()?, parts.next()?.parse().ok()?);
    Some((capsule, component, revision))
}
/// The value at a dotted capsule path such as `wires[2].from.capsule`, as capsule_refs names them.
fn dotted_mut<'a>(v: &'a mut Value, path: &str) -> Option<&'a mut Value> {
    let mut at = v;
    for step in path.split('.') {
        let (name, index) = match step.split_once('[') {
            Some((name, rest)) => (name, Some(rest.strip_suffix(']')?.parse::<usize>().ok()?)),
            None => (step, None),
        };
        at = at.get_mut(name)?;
        if let Some(i) = index {
            at = at.get_mut(i)?;
        }
    }
    Some(at)
}
/// Goal 20 (REQ-0010, decision use_revision_latest): a change set that raises a component past an exact use's pin
/// holds the pinned revision, whole as stored, so the use keeps running it; one that leaves a held revision with no
/// exact use pinning it drops it.
fn holds_kept(w: &World, trial: &mut World, errors: &mut Vec<Diagnostic>) {
    // The trial starts from the held world, which an earlier accepted trial may have been: its writes are saved.
    trial.holds_written.clear();
    trial.holds_dropped.clear();
    let pins: BTreeSet<(String, i64)> = trial.table("capsule").into_iter()
        .filter_map(|(_, e)| {
            let o = &e.value["logic"]["op"];
            let component = o["component"].as_str()?;
            if !(o["name"] == "use" || LIST_CALLS.contains(&s(&o["name"]))) { return None; }
            match held_of(component) {
                Some((_, c, r)) => Some((c.to_string(), r)),
                None => Some((component.to_string(), o["revision"].as_i64()?)),
            }
        })
        .collect();
    let revision = |world: &World, id: &str| world.table("capsule").get(id).and_then(|c| c.value["revision"].as_i64());
    let children = w.children();
    for (component, r) in &pins {
        let raised = revision(w, component) == Some(*r) && revision(trial, component).is_some_and(|n| n > *r);
        if !raised || trial.table("capsule").get(&held_id(component, component, *r)).is_some() { continue; }
        let (mut capsules, mut pending, mut seen) = (vec![], vec![component.clone()], BTreeSet::new());
        while let Some(id) = pending.pop() {
            if !seen.insert(id.clone()) { continue; }
            if let Some(e) = w.table("capsule").get(&id) {
                capsules.push(w.as_written(&id, &e.value));
            }
            pending.extend(children.get(&id).into_iter().flatten().rev().cloned());
        }
        let doc = json!({"schema":"capsuleer/held-revision@1","component":component,"revision":r,"capsules":capsules});
        let source = format!("held/{component}@{r}");
        trial.add(&doc, &source, errors);
        trial.holds_written.push((source, doc));
    }
    let dropped: Vec<String> = trial.table("capsule").into_iter()
        .filter(|(id, _)| held_of(id).is_some_and(|(_, c, r)| !pins.contains(&(c.to_string(), r))))
        .map(|(id, _)| id.clone())
        .collect();
    if !dropped.is_empty() {
        trial.component_children = None;
        let table = trial.tables.get_mut("capsule").unwrap();
        for id in dropped {
            // The component's copy leads its document, so its source names the document the hold was loaded from.
            let source = table.get(&id).filter(|_| held_of(&id).is_some_and(|(x, c, _)| x == c))
                .and_then(|e| e.path.strip_suffix(".capsules[0]").map(String::from));
            table.remove(&id);
            trial.holds_dropped.extend(source);
        }
    }
}
/// Goal 20 (REQ-0010): a component's revision names its whole homed subtree, so a change set that puts, deletes or
/// re-homes a capsule under a program or script that an exact use pins at its stored revision must also put that
/// component at its next revision; otherwise the pinned revision would change under the use. Uses nested inside the
/// component pin their own components, so only homed capsules count. A capsule that pins the component it is itself
/// homed in is no use that could be left behind (the component's interface check refuses that cycle), so it pins
/// nothing here.
fn components_raised(d: &Value, path: &str, touched: &BTreeSet<&str>, w: &World, trial: &World, errors: &mut Vec<Diagnostic>) {
    let mut pinned: BTreeMap<String, (f64, Vec<String>)> = BTreeMap::new();
    for (id, c) in trial.table("capsule") {
        let o = trial.op(&c.value);
        if !(o["name"] == "use" || LIST_CALLS.contains(&s(&o["name"]))) { continue; }
        let (Some(component), Some(r)) = (o["component"].as_str(), integer(&o["revision"])) else { continue };
        if held_of(component).is_some() { continue; }
        if w.get("capsule", component).and_then(|x| integer(&x["revision"])) == Some(r) && !touched.contains(component) {
            pinned.entry(component.to_string()).or_insert((r, vec![])).1.push(id.clone());
        }
    }
    if pinned.is_empty() { return; }
    let homed = |world: &World, root: &str| {
        let children = world.children();
        let (mut seen, mut pending) = (BTreeSet::new(), vec![root.to_string()]);
        while let Some(id) = pending.pop() {
            for child in children.get(&id).into_iter().flatten() {
                if seen.insert(child.clone()) { pending.push(child.clone()); }
            }
        }
        seen
    };
    for (component, (r, pinners)) in pinned {
        let mut members = homed(w, &component);
        members.extend(homed(trial, &component));
        if pinners.iter().all(|p| members.contains(p)) { continue; }
        if let Some(member) = members.iter().find(|m| touched.contains(m.as_str())) {
            let at = |key: &str, field: &str| list(&d[key]).iter().position(|e| s(&e[field]) == member.as_str() || s(&e["capsule"]["id"]) == member.as_str())
                .map(|i| format!("{path}.{key}[{i}]"));
            let at = at("put", "").or_else(|| at("delete", "id")).unwrap_or_else(|| path.to_string());
            issue(errors, "R_COMPONENT_UNRAISED", &component, &at,
                format!("change set changes {member} in component {component}, which an exact use pins at revision {r}"),
                &format!("Put {component} at revision {} in the same change set, so the exact use keeps the revision it pins.", r + 1.0));
        }
    }
}
/// Ticket 2583: a change set's types add a type or save its next version (the retired validate.mjs's checkChangeSet).
/// The world holds one version per type id: a new type has replaces_version null and version 1, a held one names its
/// held version and gives exactly one more, and every capsule that survives the set pinned to the replaced version must
/// be re-put in it. A core type changes only with a release; a package's type only in a set made by that package or the
/// system. The trial's phases check the rest, so a change to parts, hosts, forms, policy or renderer passes only if
/// every surviving capsule and stored value still does.
fn types_revised(d: &Value, path: &str, w: &World, trial: &mut World, errors: &mut Vec<Diagnostic>) {
    // A core catalogue's types sit beside its renderers: "<document>.types[i]" for a "<document>.renderers[j]".
    let core: Vec<String> = w.table("renderer").values()
        .filter_map(|r| r.path.rsplit_once(".renderers[").map(|(document, _)| format!("{document}.types[")))
        .collect();
    let (kind, by) = (s(&d["made_by"]["kind"]), s(&d["made_by"]["id"]));
    let mut revised = BTreeSet::new();
    for (i, entry) in list(&d["types"]).iter().enumerate() {
        let t = &entry["type"];
        let id = s(&t["id"]);
        let p = format!("{path}.types[{i}]");
        if !revised.insert(id) {
            issue(errors, "R_DUPLICATE_TYPE", "", &p, format!("type {id} occurs more than once in types"),
                "Revise a type once per change set.");
            continue;
        }
        let held = w.table("type").get(id);
        if held.is_some_and(|e| core.iter().any(|prefix| e.path.starts_with(prefix.as_str()))) {
            issue(errors, "R_TYPE_CORE", "", &p, format!("type {id} is a core type; core types change only with a release"),
                "Leave core types to a release; revise a package or standalone type instead.");
            continue;
        }
        let owner = w.packages.iter()
            .find(|pack| list(&pack.value["types"]).iter().any(|x| s(&x["id"]) == id))
            .map(|pack| s(&pack.value["name"]).to_string());
        if let Some(owner) = &owner {
            if kind != "system" && !(kind == "package" && by == owner) {
                issue(errors, "R_TYPE_OWNER", "", &p,
                    format!("type {id} belongs to package {owner}; only that package or the system may revise it"),
                    "Make the change set as the owning package or the system.");
            }
        }
        let current = held.map(|e| e.value["version"].clone()).unwrap_or(Value::Null);
        if !revision_equal(&entry["replaces_version"], &current) {
            issue(errors, "R_TYPE_REPLACES_VERSION", "", &format!("{p}.replaces_version"),
                format!("type {id} replaces version {}, held version {current}", entry["replaces_version"]),
                "Use the held type version, or null for a new type.");
        }
        let next = integer(&entry["replaces_version"]).unwrap_or(0.0) + 1.0;
        if integer(&t["version"]) != Some(next) {
            issue(errors, "R_TYPE_NEXT_VERSION", "", &format!("{p}.type.version"),
                format!("type {id} has version {}, expected {next}", t["version"]),
                "Give a new type version 1 and a revised one its held version plus one.");
        }
        trial.tables.get_mut("type").unwrap().insert(id.into(), Entry { value: t.clone(), path: format!("{p}.type") });
        if let Some(pack) = owner.as_deref().and_then(|owner| trial.packages.named_mut(owner)) {
            for x in pack.value["types"].as_array_mut().into_iter().flatten() {
                let same = s(&x["id"]) == id;
                if same { *x = t.clone(); }
            }
        }
        if let (Some(old), Some(new)) = (integer(&current), integer(&t["version"])) {
            if old != new {
                for (cid, c) in trial.table("capsule") {
                    if s(&c.value["type"]["id"]) == id && integer(&c.value["type"]["version"]) == Some(old) {
                        issue(errors, "R_TYPE_STILL_PINNED", cid, &p, format!("capsule {cid} still pins type {id} version {current}"),
                            "Re-put every capsule of the type, pinned to its new version, in the same change set.");
                    }
                }
            }
        }
    }
}
/// A change set's stored setting values follow put's revision rule: replaces_revision names the stored revision (null
/// for none) and the value's own revision is one more. The trial's value checks then name each set entry by its path.
/// An entry for a capsule whose put failed its shape is unchecked, as that capsule never reaches the trial
/// (the retired validate.mjs's checkChangeSet).
fn settings(d: &Value, path: &str, sound: &[(usize, &Value)], w: &World, trial: &mut World, errors: &mut Vec<Diagnostic>) {
    let refused: BTreeSet<&str> = list(&d["put"]).iter().enumerate()
        .filter(|(i, _)| !sound.iter().any(|(j, _)| j == i))
        .filter_map(|(_, entry)| entry["capsule"]["id"].as_str())
        .collect();
    // A person addresses only a personal value and a locale only a locale value; elsewhere they don't tell values apart.
    let subject = |v: &Value, scope: &str, field: &str| if v["scope"] == scope { v[field].clone() } else { Value::Null };
    let address = |v: &Value| json!([v["capsule"], v["setting"], v["scope"], subject(v, "personal", "person"),
        subject(v, "locale", "locale")]).to_string();
    let stored: BTreeMap<String, Value> = w.values.iter().map(|e| (address(&e.value), e.value["revision"].clone())).collect();
    let mut addressed = BTreeSet::new();
    let unchecked = |v: &Value, p: &str, errors: &mut Vec<Diagnostic>| {
        let id = s(&v["capsule"]);
        if refused.contains(id) {
            issue(errors, "R_UNCHECKED", id, p, format!("unchecked: the put of capsule {id} was refused"),
                "Correct that capsule's put; this entry is checked once it passes.");
        }
        refused.contains(id)
    };
    // Each address once per change set; its stored value leaves the trial, and a set entry's value takes its place.
    let mut settle = |v: &Value, p: &str, trial: &mut World, errors: &mut Vec<Diagnostic>| {
        let key = address(v);
        if !addressed.insert(key.clone()) {
            issue(errors, "R_DUPLICATE_SETTING", s(&v["capsule"]), p,
                format!("setting value {}/{} occurs more than once in set/reset", s(&v["capsule"]), s(&v["setting"])),
                "Set or reset each stored value once per change set.");
        }
        trial.values.retain(|e| address(&e.value) != key);
        stored.get(&key).cloned().unwrap_or(Value::Null)
    };
    for (i, entry) in list(&d["set"]).iter().enumerate() {
        let (v, p) = (&entry["value"], format!("{path}.set[{i}]"));
        let (id, name) = (s(&v["capsule"]), format!("{}/{}", s(&v["capsule"]), s(&v["setting"])));
        if unchecked(v, &p, errors) {
            continue;
        }
        let current = settle(v, &p, trial, errors);
        if !revision_equal(&entry["replaces_revision"], &current) {
            issue(errors, "R_REPLACES_REVISION", id, &format!("{p}.replaces_revision"),
                format!("setting value {name} replaces revision {}, current revision {current}", entry["replaces_revision"]),
                "Use the stored value's revision, or null when that scope has no stored value.");
        }
        let next = integer(&entry["replaces_revision"]).unwrap_or(0.0) + 1.0;
        if integer(&v["revision"]) != Some(next) {
            issue(errors, "R_SETTING_REVISION", id, &format!("{p}.value.revision"),
                format!("setting value {name} has revision {}, expected {next}", v["revision"]),
                "Give a new value revision 1, and a replacement the replaced revision plus one.");
        }
        trial.values.push(Entry { value: v.clone(), path: format!("{p}.value") });
    }
    for (i, entry) in list(&d["reset"]).iter().enumerate() {
        let p = format!("{path}.reset[{i}]");
        let (id, scope) = (s(&entry["capsule"]), s(&entry["scope"]));
        let name = format!("{id}/{}", s(&entry["setting"]));
        let field = match scope { "personal" => Some("person"), "locale" => Some("locale"), _ => None };
        if let Some(field) = field.filter(|field| s(&entry[*field]).is_empty()) {
            issue(errors, "R_RESET_SUBJECT", id, &p, format!("a {scope} reset needs its {field}"),
                "Name the person or locale whose stored value this resets.");
            continue;
        }
        if unchecked(entry, &p, errors) {
            continue;
        }
        let current = settle(entry, &p, trial, errors);
        if current.is_null() {
            issue(errors, "R_RESET_MISSING", id, &p, format!("setting value {name} has no stored value to reset"),
                "Reset only a value that is stored.");
        } else if !revision_equal(&entry["revision"], &current) {
            issue(errors, "R_RESET_REVISION", id, &format!("{p}.revision"),
                format!("setting value {name} resets revision {}, current revision {current}", entry["revision"]),
                "Use the stored value's revision.");
        }
    }
}
fn person_state_field<'a>(world: &'a World, row: &Value, path: &str, errors: &mut Vec<Diagnostic>) -> Option<&'a Value> {
    let (id, field, profile) = (s(&row["capsule"]), s(&row["field"]), s(&row["profile"]));
    let name = format!("{id}/{field}/{profile}");
    let Some(capsule) = world.get("capsule", id) else {
        issue(errors, "R_STATE_CAPSULE", id, path, format!("state {name}: unknown capsule {id}"),
            "Name a capsule that exists after the change set, or reset its held state in this change set.");
        return None;
    };
    let Some(declaration) = capsule["state_fields"].get(field) else {
        issue(errors, "R_STATE_FIELD", id, path, format!("state {name}: undeclared state field {field}"),
            "Name a declared state field, or reset its held state in this change set.");
        return None;
    };
    if declaration["lifetime"] != "person" {
        issue(errors, "R_STATE_LIFETIME", id, path, format!("state {name}: only person-lifetime state can be stored"),
            "Store only person-lifetime state, or reset its held state in this change set.");
        return None;
    }
    Some(declaration)
}
/// A lasting value's variable, as person_state_field is a state row's declaration: it exists, declares person or world
/// lifetime, names a profile exactly when it is a person value, and names an instance only when it isn't shared.
/// Whether an instance names a machine holding the variable is the runtime's check when the host opens a session.
fn lasting_variable<'a>(world: &'a World, row: &Value, path: &str, errors: &mut Vec<Diagnostic>) -> Option<&'a Value> {
    let (id, name) = (s(&row["variable"]), lasting_name(row));
    let Some(op) = world.get("capsule", id).map(|c| &c["logic"]["op"]).filter(|op| op["name"] == "variable") else {
        issue(errors, "R_LASTING_VARIABLE", id, path, format!("lasting value {name}: {id} is not a variable"),
            "Name a variable that exists after the change set, or reset its held value in this change set.");
        return None;
    };
    let lifetime = s(&op["lifetime"]);
    let person = !row["profile"].is_null();
    let refusal = match lifetime {
        "person" if !person => Some(("R_LASTING_PROFILE", "a person value names the profile it belongs to".to_string(),
            "Name the local profile, or reset this held value.")),
        "world" if person => Some(("R_LASTING_PROFILE", "a world value is everyone's and names no profile".to_string(),
            "Leave out the profile, or reset this held value.")),
        "person" | "world" => None,
        _ => Some(("R_LASTING_LIFETIME", format!("{id}'s lifetime is {lifetime}, and the store keeps only person and world values"),
            "Keep device values on the device and session or run values in the runtime, or reset this held value.")),
    }.or_else(|| (!row["instance"].is_null() && op["audience"] == "shared").then(|| ("R_LASTING_INSTANCE",
        "a shared variable belongs to no machine instance".to_string(), "Leave out the instance, or reset this held value.")));
    if let Some((code, message, fix)) = refusal {
        issue(errors, code, id, path, format!("lasting value {name}: {message}"), fix);
        return None;
    }
    Some(op)
}
fn lasting_name(row: &Value) -> String {
    let on = row["instance"].as_str().map(|i| format!(" on {i}")).unwrap_or_default();
    let of = row["profile"].as_str().map_or(" for everyone".to_string(), |p| format!(" for {p}"));
    format!("{}{on}{of}", s(&row["variable"]))
}
/// Rows a session holds outside documents, which change sets write and reset: person state, and lasting variable values.
/// Both follow one check - the address is written once, its declaration accepts the value, revisions match - and both
/// are rechecked when the capsule that declares them changes.
struct HeldRows {
    set: &'static str,
    reset: &'static str,
    noun: &'static str,
    address_words: &'static str,
    stored_revision: &'static str,
    missing_fix: &'static str,
    reset_revision_fix: &'static str,
    owner: fn(&Value) -> &str,
    address: fn(&Value) -> String,
    name: fn(&Value) -> String,
    declaration: for<'a> fn(&'a World, &Value, &str, &mut Vec<Diagnostic>) -> Option<&'a Value>,
    rows: fn(&World) -> &Arc<BTreeMap<String, Entry>>,
    rows_mut: fn(&mut World) -> &mut Arc<BTreeMap<String, Entry>>,
    // Seeding a session rebuilt from documents with the host's stored rows.
    seeded: &'static str,
    seed_shape: fn(&Value) -> bool,
    seed_message: &'static str,
    seed_fix: &'static str,
}
impl HeldRows {
    fn set_seed_path(&self) -> &'static str { if self.set == "state" { "person_state" } else { self.set } }
}
const PERSON_STATE: HeldRows = HeldRows { set: "state", reset: "state_reset", noun: "state",
    address_words: "capsule, field and profile", stored_revision: "the stored state revision",
    missing_fix: "Reset only state that is stored for this profile.", reset_revision_fix: "Use the stored state revision for this profile.",
    owner: |e| s(&e["capsule"]),
    address: |e| json!([e["capsule"], e["field"], e["profile"]]).to_string(),
    name: |e| format!("{}/{}/{}", s(&e["capsule"]), s(&e["field"]), s(&e["profile"])),
    declaration: person_state_field, rows: |w| &w.person_state, rows_mut: |w| &mut w.person_state,
    seeded: "person state",
    seed_shape: |row| row.as_object().is_some_and(|o| o.len() == 5 && o.contains_key("value"))
        && ["capsule", "field", "profile"].iter().all(|f| row[f].as_str().is_some_and(|v| !v.is_empty())),
    seed_message: "a held person-state row needs exactly capsule, field, profile, value and a revision of at least 1",
    seed_fix: "Seed each stored row as {capsule, field, profile, value, revision}." };
const LASTING: HeldRows = HeldRows { set: "lasting", reset: "lasting_reset", noun: "lasting value",
    address_words: "variable, instance and profile", stored_revision: "the stored value's revision",
    missing_fix: "Reset only a value that is stored.", reset_revision_fix: "Use the stored value's revision.",
    owner: |e| s(&e["variable"]),
    address: |e| json!([e["variable"], e["instance"], e["profile"]]).to_string(),
    name: lasting_name,
    declaration: lasting_variable, rows: |w| &w.lasting, rows_mut: |w| &mut w.lasting,
    seeded: "lasting values",
    seed_shape: |row| row.as_object().is_some_and(|o| o.contains_key("value")
        && o.keys().all(|k| ["variable", "instance", "profile", "value", "revision"].contains(&k.as_str())))
        && row["variable"].as_str().is_some_and(|v| !v.is_empty())
        && ["instance", "profile"].iter().all(|f| row.get(*f).is_none_or(|v| v.as_str().is_some_and(|v| !v.is_empty()))),
    seed_message: "a held lasting value needs a variable, a value and a revision of at least 1, and may name an instance and a profile",
    seed_fix: "Seed each stored row as {variable, instance?, profile?, value, revision}." };
/// Person state uses the setting-value trial/advance boundary. File worlds have no state-row documents;
/// revision checks require the explicit incremental session, whose held world owns these rows.
fn person_state(d: &Value, path: &str, sound: &[(usize, &Value)], w: &World, trial: &mut World,
    schemas: &Schemas, revisions: bool, errors: &mut Vec<Diagnostic>, type_errors: &mut Vec<Diagnostic>) {
    held_rows(&PERSON_STATE, d, path, sound, w, trial, schemas, revisions, errors, type_errors);
}
fn held_rows(rows: &HeldRows, d: &Value, path: &str, sound: &[(usize, &Value)], w: &World, trial: &mut World,
    schemas: &Schemas, revisions: bool, errors: &mut Vec<Diagnostic>, type_errors: &mut Vec<Diagnostic>) {
    let refused: BTreeSet<&str> = list(&d["put"]).iter().enumerate()
        .filter(|(i, _)| !sound.iter().any(|(j, _)| j == i))
        .filter_map(|(_, entry)| entry["capsule"]["id"].as_str()).collect();
    let mut addressed = BTreeSet::new();
    let mut removed = BTreeSet::new();
    let mut values = types::ValueCache::new();
    let address = rows.address;
    let noun = rows.noun;
    let mut counts = BTreeMap::<String, usize>::new();
    for kind in [rows.set, rows.reset] {
        for entry in list(&d[kind]) { *counts.entry(address(entry)).or_default() += 1; }
    }
    for kind in [rows.set, rows.reset] {
        for (i, entry) in list(&d[kind]).iter().enumerate() {
            let p = format!("{path}.{kind}[{i}]");
            let id = (rows.owner)(entry);
            let name = (rows.name)(entry);
            if refused.contains(id) {
                issue(errors, "R_UNCHECKED", id, &p, format!("unchecked: the put of capsule {id} was refused"),
                    "Correct that capsule's put; this entry is checked once it passes.");
                continue;
            }
            let key = address(entry);
            // A duplicate has no single proposed revision; report the address conflict before stale checks.
            let revisions = revisions && counts[&key] == 1;
            if !addressed.insert(key.clone()) {
                issue(errors, "R_DUPLICATE_STATE", id, &p,
                    format!("{noun} {name} occurs more than once in {}/{}", rows.set, rows.reset),
                    &format!("Write or reset each {} once per change set.", rows.address_words));
            }
            let current = (rows.rows)(w).get(&key).map(|e| e.value["revision"].clone()).unwrap_or(Value::Null);
            // A held row authorises its reset even if this change removes its capsule or field declaration.
            if kind == rows.set || current.is_null() {
                let Some(declaration) = (rows.declaration)(trial, entry, &p, errors) else { continue; };
                if kind == rows.set {
                    types::value(trial, schemas, &declaration["value_type"], &entry["value"], id,
                        &format!("{p}.value"), type_errors, &mut values);
                    trial.value_refs(&declaration["value_type"], &entry["value"], id, &format!("{p}.value"), schemas, errors);
                }
            }
            if kind == rows.set {
                if revisions && !revision_equal(&entry["replaces_revision"], &current) {
                    issue(errors, "R_REPLACES_REVISION", id, &format!("{p}.replaces_revision"),
                        format!("{noun} {name} replaces revision {}, current revision {current}", entry["replaces_revision"]),
                        &format!("Use {}, or null for a first write.", rows.stored_revision));
                }
                let mut stored = entry.clone();
                stored.as_object_mut().unwrap().remove("replaces_revision");
                stored["revision"] = json!(integer(&entry["replaces_revision"]).unwrap_or(0.0) + 1.0);
                Arc::make_mut((rows.rows_mut)(trial)).insert(key, Entry { value: stored, path: p });
            } else {
                if revisions {
                    if current.is_null() {
                        issue(errors, "R_RESET_MISSING", id, &p, format!("{noun} {name} has no stored value to reset"),
                            rows.missing_fix);
                    } else if !revision_equal(&entry["revision"], &current) {
                        issue(errors, "R_RESET_REVISION", id, &format!("{p}.revision"),
                            format!("{noun} {name} resets revision {}, current revision {current}", entry["revision"]),
                            rows.reset_revision_fix);
                    } else {
                        removed.insert(key.clone());
                    }
                }
                Arc::make_mut((rows.rows_mut)(trial)).remove(&key);
            }
        }
    }
    // The encoded address sorts by capsule first. Seek directly to each changed capsule's range, instead of
    // scanning unrelated profiles/capsules. A new value cannot hide an incompatible held row: reset it explicitly.
    let touched: Vec<(&str, String)> = sound.iter().map(|(i, entry)| (s(&entry["capsule"]["id"]), format!("{path}.put[{i}]")))
        .chain(list(&d["delete"]).iter().enumerate().map(|(i, entry)| (s(&entry["id"]), format!("{path}.delete[{i}]")))).collect();
    // REQ-0010 step 4 (ARC-0007 point 7): a change to platform.settings changes the world's limits, which every kept
    // value's declared type may name, so every held row is checked against it, and a refusal names the app keeping it.
    let platform = touched.iter().find(|(id, _)| *id == limits::PLATFORM).map(|(_, p)| p.clone());
    let ranges: Vec<(Option<&str>, String)> = match &platform {
        Some(p) => vec![(None, p.clone())],
        None => touched.iter().map(|(id, p)| (Some(*id), p.clone())).collect(),
    };
    for (id, p) in ranges {
        let prefix = id.map_or(String::new(), |id| format!("[{},", json!(id)));
        for (key, held) in (rows.rows)(w).range(prefix.clone()..).take_while(|(key,_)| key.starts_with(&prefix)) {
            if removed.contains(key) { continue; }
            let row = &held.value;
            let id = (rows.owner)(row);
            let Some(declaration) = (rows.declaration)(trial, row, &p, errors) else { continue; };
            let name = (rows.name)(row);
            let mut invalid_types = vec![];
            let mut invalid_refs = vec![];
            types::value(trial, schemas, &declaration["value_type"], &row["value"], id,
                &format!("{p}.value"), &mut invalid_types, &mut values);
            trial.value_refs(&declaration["value_type"], &row["value"], id, &format!("{p}.value"), schemas, &mut invalid_refs);
            let kept_by = match (&platform, trial.app_of(id)) {
                (Some(_), Some(app)) => format!(", kept by the app {app}, so {} can't go under it", limits::PLATFORM),
                (Some(_), None) => format!(", so {} can't go under it", limits::PLATFORM),
                _ => String::new(),
            };
            for e in invalid_types.iter_mut().chain(&mut invalid_refs) { e.message.push_str(&format!(" ({noun} {name}{kept_by})")); }
            type_errors.extend(invalid_types);
            errors.extend(invalid_refs);
        }
    }
}
fn revision_equal(a: &Value, b: &Value) -> bool {
    (a.is_null() && b.is_null()) || (a.is_number() && b.is_number() && integer(a) == integer(b))
}
impl CheckCache {
    /// Ticket 1643: hold a store's person-state rows in a session rebuilt from documents, which carry no state. Each
    /// row is checked as a held row is when its capsule changes (capsule exists, field declared, lifetime person,
    /// value fits). Any refusal refuses the whole seed and holds nothing.
    pub(crate) fn seed_person_state(&mut self, rows: &[Value], revision: u64, schemas: &Schemas) -> Vec<Diagnostic> {
        self.seed_held(&PERSON_STATE, rows, revision, schemas)
    }
    /// Decision variable_lifetimes: hold a store's person and world variable values the same way, each checked as a
    /// held value is when its variable changes.
    pub(crate) fn seed_lasting(&mut self, rows: &[Value], revision: u64, schemas: &Schemas) -> Vec<Diagnostic> {
        self.seed_held(&LASTING, rows, revision, schemas)
    }
    fn seed_held(&mut self, kind: &HeldRows, rows: &[Value], revision: u64, schemas: &Schemas) -> Vec<Diagnostic> {
        let mut errors = vec![];
        let what = kind.seeded;
        let Some((held, world)) = self.held.as_ref() else {
            issue(&mut errors, "R_WORLD_REVISION", "", "", "no checked world to seed; run a full check first",
                &format!("Check the world's documents before seeding its {what}."));
            return errors;
        };
        if *held != revision {
            issue(&mut errors, "R_WORLD_REVISION", "", "", "checked session is bound to another world revision",
                &format!("Seed {what} at the session's world revision."));
            return errors;
        }
        if !(kind.rows)(world).is_empty() {
            issue(&mut errors, "R_STATE_SEED", "", "", format!("the session already holds {what}"),
                &format!("Seed {what} once, after building the session from documents and before checking a change set."));
            return errors;
        }
        let (mut seeded, mut type_errors, mut values) = (BTreeMap::new(), vec![], types::ValueCache::new());
        for (i, row) in rows.iter().enumerate() {
            let p = format!("{}[{i}]", kind.set_seed_path());
            let id = (kind.owner)(row);
            let revision = integer(&row["revision"]).filter(|n| *n >= 1.0);
            if !(kind.seed_shape)(row) || revision.is_none() {
                issue(&mut errors, "R_STATE_SEED", id, &p, kind.seed_message, kind.seed_fix);
                continue;
            }
            let key = (kind.address)(row);
            let name = (kind.name)(row);
            if seeded.contains_key(&key) {
                issue(&mut errors, "R_DUPLICATE_STATE", id, &p, format!("{} {name} occurs more than once in the seed", kind.noun),
                    &format!("Seed one row per {}.", kind.address_words));
                continue;
            }
            let Some(declaration) = (kind.declaration)(world, row, &p, &mut errors) else { continue; };
            types::value(world, schemas, &declaration["value_type"], &row["value"], id, &format!("{p}.value"), &mut type_errors, &mut values);
            world.value_refs(&declaration["value_type"], &row["value"], id, &format!("{p}.value"), schemas, &mut errors);
            let mut stored = row.clone();
            stored["revision"] = json!(revision.unwrap());
            seeded.insert(key, Entry { value: stored, path: p });
        }
        errors.extend(type_errors);
        if errors.is_empty() { *(kind.rows_mut)(&mut self.held.as_mut().unwrap().1) = Arc::new(seeded); }
        errors
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn adopting_a_version_a_stored_document_fails_is_refused() {
        // Only version 1 of each schema ships, so this builds a text@2 that the stored text@1 document fails.
        let mut schemas = Schemas::default();
        schemas.docs.insert("urn:capsuleer:text:2".into(),
            json!({"$id":"urn:capsuleer:text:2","type":"object","required":["directions"]}));
        let w = World::default();
        let mut trial = w.clone();
        trial.adopted.insert("text".into(), 2);
        let stored = ("text.en-GB.json".to_string(), json!({"schema":"capsuleer/text@1","locale":"en-GB","entries":{}}));
        let mut errors = vec![];
        stored_adopted(&[("text".into(), "edit.json.schemas[0]".into())], &[&stored], &BTreeSet::new(), &w, &trial,
            &schemas, &mut errors);
        assert_eq!(errors.first().map(|e| (e.code, e.message.as_str())),
            Some(("R_SCHEMA_STORED", "stored document text.en-GB.json fails urn:capsuleer:text:2")), "{errors:?}");
    }
    #[test]
    fn entries_behind_a_refused_put_and_bad_seeds_are_named() {
        // A set, reset or state entry whose capsule's put was refused waits for that put: R_UNCHECKED.
        let w = World::default();
        let d = json!({"put":[{"capsule":{"id":"probe.room"}}],
            "set":[{"value":{"capsule":"probe.room","setting":"size","scope":"global","value":1,"revision":1},"replaces_revision":null}],
            "state":[{"capsule":"probe.room","field":"folded","profile":"ann","value":true,"replaces_revision":null}]});
        let (mut trial, mut errors, mut types) = (w.clone(), vec![], vec![]);
        settings(&d, "edit.json", &[], &w, &mut trial, &mut errors);
        person_state(&d, "edit.json", &[], &w, &mut trial, &Schemas::default(), true, &mut errors, &mut types);
        let codes: Vec<&str> = errors.iter().map(|e| e.code).collect();
        assert_eq!(codes, ["R_UNCHECKED", "R_UNCHECKED"], "{errors:?}");
        // Seeding person state needs a checked world at that revision, once, with well-formed rows.
        let seed = |cache: &mut CheckCache, rows: &[Value], revision: u64| -> Vec<&str> {
            cache.seed_person_state(rows, revision, &Schemas::default()).into_iter().map(|e| e.code).collect()
        };
        let mut cache = CheckCache::default();
        assert_eq!(seed(&mut cache, &[], 1), ["R_WORLD_REVISION"], "no checked world yet");
        cache.held = Some((1, World::default()));
        assert_eq!(seed(&mut cache, &[], 2), ["R_WORLD_REVISION"], "another revision");
        assert_eq!(seed(&mut cache, &[json!({"capsule":"probe.room"})], 1), ["R_STATE_SEED"], "a row missing its fields");
        let row = json!({"capsule":"probe.room","field":"folded","profile":"ann","value":true,"revision":1});
        Arc::make_mut(&mut cache.held.as_mut().unwrap().1.person_state)
            .insert(json!(["probe.room","folded","ann"]).to_string(), Entry { value: row.clone(), path: "held".into() });
        assert_eq!(seed(&mut cache, &[row], 1), ["R_STATE_SEED"], "state already held");
        // An image needs the checked snapshot a full check retains.
        let refused = CheckCache::default().image(&Schemas::default()).unwrap_err();
        assert_eq!(refused.iter().map(|e| e.code).collect::<Vec<_>>(), ["E_EMIT_SNAPSHOT"]);
    }
    #[test]
    fn held_state_checks_only_the_touched_capsule_range() {
        let mut w = World::default();
        w.tables.insert("capsule", Table::new());
        let capsule = json!({"id":"stateprobe.panel","state_fields":{"folded":{
            "value_type":{"kind":"bool"},"lifetime":"person"}}});
        w.tables.get_mut("capsule").unwrap().insert("stateprobe.panel".into(), Entry { value:capsule.clone(),path:"panel.json".into() });
        for id in ["stateprobe.panel", "stateprobe.panel.child", "stateprobe.panel_extra", "unrelated.panel"] {
            let row = json!({"capsule":id,"field":"folded","profile":"ann","value":true,"revision":1});
            Arc::make_mut(&mut w.person_state).insert(json!([id,"folded","ann"]).to_string(),Entry { value:row,path:"held".into() });
        }
        // The other rows have no capsule declaration: checking beyond the selected range would refuse this edit.
        let mut trial=w.clone();
        let d=json!({"put":[{"capsule":capsule}],"delete":[]});
        let mut errors=vec![];let mut types=vec![];
        person_state(&d,"edit.json",&[(0,&d["put"][0])],&w,&mut trial,&Schemas::default(),true,&mut errors,&mut types);
        assert!(errors.is_empty() && types.is_empty(),"{errors:?} {types:?}");
        assert!(Arc::ptr_eq(&w.person_state,&trial.person_state),"a declaration-only check shares the unchanged rows");
    }
    #[test]
    fn indexed_component_reach_keeps_groups_calls_cycles_and_snapshot_isolation() {
        let mut w = World::default();
        w.tables.insert("capsule", Table::new());
        w.tables.insert("type", Table::new());
        let mut errors = vec![];
        w.insert("type", &json!({"id":"component", "logic":{"op":"program"}}), "type".into(), &mut errors);
        for c in [
            json!({"id":"a", "type":{"id":"component"}}),
            json!({"id":"a.group", "home":{"capsule":"a"}}),
            json!({"id":"a.use", "home":{"capsule":"a.group"}, "logic":{"op":{"name":"use", "component":"b"}}}),
            json!({"id":"b", "type":{"id":"component"}}),
            json!({"id":"b.leaf", "home":{"capsule":"b"}}),
            json!({"id":"b.use", "home":{"capsule":"b"}, "logic":{"op":{"name":"use", "component":"a"}}}),
            json!({"id":"unrelated"}),
        ] {
            w.insert("capsule", &c, "capsule".into(), &mut errors);
        }
        assert!(errors.is_empty());
        let expected = ["a", "a.group", "a.use", "b", "b.leaf", "b.use"]
            .into_iter().map(String::from).collect::<BTreeSet<_>>();
        assert_eq!(w.component_nodes("a"), expected);
        w.prepare_components();
        assert_eq!(w.component_nodes("a"), expected);
        assert_eq!(w.component_nodes("missing"), BTreeSet::from(["missing".into()]));

        // A private replacement/deletion changes reach without changing its base.
        let mut trial = w.clone();
        trial.component_children = None;
        trial.tables.get_mut("capsule").unwrap().remove("a.group");
        trial.tables.get_mut("capsule").unwrap().get_mut("b.leaf").unwrap().value["home"]["capsule"] = json!("unrelated");
        trial.prepare_components();
        assert_eq!(trial.component_nodes("a"), BTreeSet::from(["a".into()]));
        assert!(trial.component_nodes("unrelated").contains("b.leaf"));
        assert_eq!(w.component_nodes("a"), expected);
        w.insert("capsule", &json!({"id":"a.new", "home":{"capsule":"a"}}), "new".into(), &mut errors);
        assert!(w.component_nodes("a").contains("a.new"), "insertion invalidates the derived index");
    }
    #[test]
    fn catalogue_references_and_independent_entries() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
        let mut shape = vec![];
        let schemas = Schemas::load(&root, &mut shape);
        assert!(shape.is_empty());
        let mut paths = vec![
            root.join("catalogue/settings.json"),
            root.join("catalogue/setting-ledger.json"),
            root.join("catalogue/text.en-GB.json"),
            root.join("catalogue/core.json"),
        ];
        paths.extend(crate::setting_migrations(&root));
        paths.extend(crate::json_files(&root.join("themes")));
        paths.extend(crate::json_files(&root.join("examples/valid")));
        let mut docs: Vec<_> = paths
            .iter()
            .map(|p| (p.display().to_string(), crate::read_json(p).unwrap()))
            .collect();
        assert!(check(
            &docs.iter().collect::<Vec<_>>(),
            docs.len(),
            false,
            true,
            0,
            &schemas,
            &mut CheckCache::default()
        )
        .is_empty());
        // Missing catalogue entries and independent reference failures must all survive the same phase.
        let core = docs
            .iter_mut()
            .find(|(_, d)| s(&d["schema"]) == "capsuleer/core@1")
            .unwrap();
        core.1["ops"]
            .as_array_mut()
            .unwrap()
            .retain(|o| s(&o["name"]) != "compare");
        core.1["trigger_kinds"]
            .as_array_mut()
            .unwrap()
            .retain(|o| s(&o["name"]) != "clock");
        core.1["errors"]
            .as_array_mut()
            .unwrap()
            .retain(|o| s(&o["id"]) != "overflow");
        let setting = docs
            .iter_mut()
            .find(|(_, d)| s(&d["schema"]) == "capsuleer/setting-catalogue@1")
            .unwrap();
        setting.1["settings"][0]["depends_on"] = json!([{"setting":"layout.absent","equals":true}]);
        let failures = check(
            &docs.iter().collect::<Vec<_>>(),
            docs.len(),
            false,
            true,
            0,
            &schemas,
            &mut CheckCache::default(),
        );
        for missing in [
            "unknown op compare",
            "unknown trigger clock",
            "unknown error overflow",
            "unknown setting layout.absent",
        ] {
            assert!(failures.iter().any(|e| e.message == missing), "{missing}");
        }
        assert!(failures
            .iter()
            .all(|e| e.phase == Phase::Resolve && !e.fix.is_empty()));
        let first: Vec<_> = failures.iter().map(Diagnostic::json).collect();
        assert_eq!(
            first,
            check(
                &docs.iter().collect::<Vec<_>>(),
                docs.len(),
                false,
                true,
                0,
                &schemas,
                &mut CheckCache::default()
            )
            .iter()
            .map(Diagnostic::json)
            .collect::<Vec<_>>()
        );
    }
    #[test]
    fn traces_keep_the_snapshot_they_recorded() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
        let mut shape = vec![];
        let schemas = Schemas::load(&root, &mut shape);
        let mut paths = vec![
            root.join("catalogue/settings.json"),
            root.join("catalogue/setting-ledger.json"),
            root.join("catalogue/text.en-GB.json"),
            root.join("catalogue/core.json"),
        ];
        paths.extend(crate::setting_migrations(&root));
        paths.extend(crate::json_files(&root.join("themes")));
        paths.extend(crate::json_files(&root.join("examples/valid")));
        // The world without its example change sets, which are checked against revision 0 only.
        let world: Vec<_> = paths
            .iter()
            .map(|p| (p.display().to_string(), crate::read_json(p).unwrap()))
            .filter(|(_, d)| s(&d["schema"]) != "capsuleer/change-set@1")
            .collect();
        let codes = |docs: &[(String, Value)], revision: u64| -> Vec<&'static str> {
            check(
                &docs.iter().collect::<Vec<_>>(),
                docs.len(),
                false,
                true,
                revision,
                &schemas,
                &mut CheckCache::default(),
            )
            .iter()
            .map(|d| d.code)
            .collect()
        };
        let package = |docs: &mut Vec<(String, Value)>| -> usize {
            docs.iter()
                .position(|(_, d)| s(&d["name"]) == "observability")
                .unwrap()
        };
        let capsule = |doc: &mut Value, id: &str| -> Value {
            doc["capsules"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| s(&c["id"]) == id)
                .unwrap()
                .clone()
        };
        // observability.trace and trace-record.json recorded revision 0, targeting observability.program at revision 1.
        // After the program moves to revision 2, they are exact at revision 0 (refused) and older at 1 (accepted).
        let mut edited = world.clone();
        let at = package(&mut edited);
        for c in edited[at].1["capsules"].as_array_mut().unwrap() {
            if s(&c["id"]) == "observability.program" {
                c["revision"] = json!(2);
            }
        }
        assert_eq!(
            codes(&edited, 0),
            ["R_TARGET_REVISION", "R_TARGET_REVISION"]
        );
        assert!(
            codes(&edited, 1).is_empty(),
            "an older trace may name an earlier target revision"
        );
        // A trace newer than the loaded world, or naming a revision no snapshot had, is refused.
        let mut ahead = world.clone();
        let at = package(&mut ahead);
        for c in ahead[at].1["capsules"].as_array_mut().unwrap() {
            if s(&c["id"]) == "observability.trace" {
                c["trace"]["world_revision"] = json!(1);
            }
        }
        assert_eq!(codes(&ahead, 0), ["R_TRACE_WORLD_REVISION"]);
        for c in ahead[at].1["capsules"].as_array_mut().unwrap() {
            if s(&c["id"]) == "observability.trace" {
                c["trace"]["target"]["revision"] = json!(3);
            }
        }
        assert_eq!(codes(&ahead, 2), ["R_TARGET_REVISION"]);
        // A change set stores a trace only at the revision it produces.
        let mut stored = world.clone();
        let at = package(&mut stored);
        let mut trace = capsule(&mut stored[at].1, "observability.branch_trace");
        trace["revision"] = json!(2);
        let change = |trace: &Value| {
            json!({"schema":"capsuleer/change-set@1","id":"cs.stored_trace","made_by":{"kind":"agent","id":"builder"},
                "intent":"Store a trace.","base_world_revision":0,"check_only":true,
                "put":[{"capsule":trace,"replaces_revision":1}],"delete":[],"text":{}})
        };
        stored.push(("stored".into(), change(&trace)));
        assert_eq!(codes(&stored, 0), ["R_TRACE_STORED_REVISION"]);
        trace["trace"]["world_revision"] = json!(1);
        stored.last_mut().unwrap().1 = change(&trace);
        assert!(
            codes(&stored, 0).is_empty(),
            "a trace at the revision the change set produces"
        );
    }
    #[test]
    fn inherited_ops_and_nearest_names() {
        let mut w = World::default();
        w.tables.insert(
            "type",
            Table::from([(
                "component".into(),
                Entry {
                    value: json!({"logic":{"op":"program"}}),
                    path: "type".into(),
                },
            )]),
        );
        let mut c = json!({"type":{"id":"component"}});
        assert_eq!(w.op(&c), json!({"name":"program"}));
        c["logic"] = json!({"op":{"name":"use","component":"other"}});
        assert_eq!(s(&w.op(&c)["name"]), "use");
        assert_eq!(
            nearest("cat", ["cut", "bat", "cat", "cat", "dog"].into_iter()),
            vec!["cat", "bat", "cut"]
        );
        assert_eq!(nearest("absent", std::iter::empty()), Vec::<String>::new());
    }
}

/// The capsules a capsule refers to, each with the field that names it: its home, family, verdict, finally, the capsule
/// field of the op it writes (a use, map, filter, reduce or group's component, a set's variable, an effect's
/// compensation, a state read or write's capsule, a timer, a button or change trigger's ref, an event trigger's from), its
/// wires' ends, its
/// variable bindings, its flow and its machine's entry and exit actions, guards and state variable. A delete is refused while any of these
/// names the deleted capsule (R_DELETE_USED), and a rollback adds the capsules they name or that name it (goal 24c). A
/// type's own op carries only its name, never a capsule field, so only an op the capsule writes is read.
pub fn capsule_references(c: &Value) -> Vec<(String, String)> {
    let mut refs = vec![];
    for (path, v) in [
        ("home.capsule", &c["home"]["capsule"]),
        ("family.of", &c["family"]["of"]),
        ("verdict.capsule", &c["verdict"]["capsule"]),
        ("finally", &c["finally"]),
    ] {
        if let Some(id) = v.as_str() {
            refs.push((path.into(), id.into()));
        }
    }
    let o = if c["logic"]["op"].is_object() { c["logic"]["op"].clone() } else { Value::Null };
    let field = match s(&o["name"]) {
        "use" | "map" | "filter" | "count" | "find_first" | "reduce" | "group" => Some("component"),
        "set" => Some("variable"),
        "effect" => Some("compensate"),
        "state_get" | "state_set" => Some("capsule"),
        "timer_start" | "timer_cancel" => Some("timer"),
        "trigger" if ["button", "change", "timer"].contains(&s(&o["on"])) => Some("ref"),
        _ => None,
    };
    if let Some(f) = field {
        if let Some(id) = o[f].as_str() {
            refs.push((format!("logic.op.{f}"), id.into()));
        }
    }
    // A constant whose value is a capsule names that capsule, so it joins the capsule's app (BRN-0141: a folder effect
    // reaches only a group capsule of its own app).
    if o["name"] == "const" && o["value_type"]["kind"] == "ref" && o["value_type"]["to"] == "capsule" {
        if let Some(id) = o["value"].as_str() {
            refs.push(("logic.op.value".into(), id.into()));
        }
    }
    if o["name"] == "trigger" && o["on"] == "event" {
        for (i, id) in list(&o["from"]).iter().enumerate() {
            refs.push((format!("logic.op.from[{i}]"), s(id).into()));
        }
    }
    for (i, w) in list(&c["wires"]).iter().enumerate() {
        for end in ["from", "to"] {
            refs.push((
                format!("wires[{i}].{end}.capsule"),
                s(&w[end]["capsule"]).into(),
            ));
        }
    }
    for (i, b) in list(&c["bindings"]).iter().enumerate() {
        if s(&b["source"]["kind"]) == "variable" {
            refs.push((
                format!("bindings[{i}].source.ref"),
                s(&b["source"]["ref"]).into(),
            ));
        }
    }
    for (i, f) in list(&c["flow"]).iter().enumerate() {
        for end in ["from", "to"] {
            refs.push((format!("flow[{i}].{end}"), s(&f[end]).into()));
        }
    }
    if let Some(m) = c.get("machine") {
        for (i, state) in list(&m["states"]).iter().enumerate() {
            for phase in ["entry", "exit"] {
                for (j, a) in list(&state[phase]).iter().enumerate() {
                    refs.push((format!("machine.states[{i}].{phase}[{j}]"), s(a).into()));
                }
            }
        }
        for (i, tr) in list(&m["transitions"]).iter().enumerate() {
            if let Some(id) = tr["guard"]["capsule"].as_str() {
                refs.push((format!("machine.transitions[{i}].guard.capsule"), id.into()));
            }
        }
        if let Some(id) = m["state_variable"].as_str() {
            refs.push(("machine.state_variable".into(), id.into()));
        }
    }
    refs
}

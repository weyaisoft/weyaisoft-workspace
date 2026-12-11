// trace: BRN-0007 REQ-0024 ARC-0009 ARC-0014 IMP-0010 REQ-0025 BRN-0023 BRN-0039
// trace: BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038
//! Incremental change-set checking, stage two: family, catalogue, policy, acceptance and confidentiality. A session
//! summarises its held world as the trial of a change set that changes nothing (the same world at the next revision):
//! each phase's checks split into units (a capsule's checks, a stored value, a stored trace), with the capsule ids and
//! label nodes each unit read. A change set's trial then runs only the units of the capsules it changes and the units
//! that read one. Every other unit gives the summary's result, which is empty: a summary exists only when that trial
//! is accepted by all five phases. A unit that raises anything sends its whole phase to the full check, so refusals,
//! and their order, always come from the full check.
use super::{acceptance, access, confidentiality, evolution, types, World};
use crate::schema::Schemas;
use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet};
use crate::checkpoint::{Codec, Reader, Sink};

/// A world-wide check: every check of one capsule in a phase, or one stored value or trace document.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Unit {
    Capsule(String),
    Value(usize),
    Trace(usize),
}
impl Codec for Unit {
    fn encode(&self, out: &mut dyn Sink) { match self {
        Self::Capsule(id) => { 0u64.encode(out); id.encode(out); }
        Self::Value(i) => { 1u64.encode(out); i.encode(out); }
        Self::Trace(i) => { 2u64.encode(out); i.encode(out); }
    } }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { Ok(match u64::decode(input)? {
        0 => Self::Capsule(Codec::decode(input)?), 1 => Self::Value(Codec::decode(input)?),
        2 => Self::Trace(Codec::decode(input)?), _ => return Err("invalid saved reader unit".into()),
    }) }
}
/// Each capsule id or label node a phase's units read, with the units that read it.
#[derive(Clone, Default)]
struct Readers(BTreeMap<String, Vec<Unit>>, BTreeMap<Unit, BTreeSet<String>>);
impl Codec for Readers {
    fn encode(&self, out: &mut dyn Sink) { self.0.encode(out); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> {
        let readers: BTreeMap<String, Vec<Unit>> = Codec::decode(input)?;
        let mut units: BTreeMap<Unit, BTreeSet<String>> = BTreeMap::new();
        for (read, list) in &readers { for unit in list { units.entry(unit.clone()).or_default().insert(read.clone()); } }
        Ok(Self(readers, units))
    }
}
impl Readers {
    fn add(&mut self, unit: &Unit, reads: BTreeSet<String>) {
        for read in reads {
            self.1.entry(unit.clone()).or_default().insert(read.clone());
            // Rebuilding visits capsules, values and traces in Unit order. Keep the
            // same order when a changed unit is reinserted into an existing list.
            let readers = self.0.entry(read).or_default();
            if let Err(at) = readers.binary_search(unit) { readers.insert(at, unit.clone()); }
        }
    }
    /// The units to run again: every check of a changed capsule, and every unit that read a changed capsule or node.
    fn rerun(&self, changed: &BTreeSet<String>, nodes: &BTreeSet<String>) -> BTreeSet<Unit> {
        let mut units: BTreeSet<Unit> = changed.iter().map(|id| Unit::Capsule(id.clone())).collect();
        for read in changed.iter().chain(nodes) {
            units.extend(self.0.get(read).into_iter().flatten().cloned());
        }
        units
    }
    fn remove(&mut self, units: &BTreeSet<Unit>) {
        for unit in units {
            for read in self.1.remove(unit).into_iter().flatten() {
                let readers = self.0.get_mut(&read).unwrap();
                if let Ok(at) = readers.binary_search(unit) { readers.remove(at); }
                if readers.is_empty() { self.0.remove(&read); }
            }
        }
    }
}
/// What a session keeps of its held world for the world-wide phases, at its world revision.
#[derive(Clone)]
pub(super) struct Summary {
    pub(super) revision: u64,
    /// Capsule ids package documents declare, with the packages declaring each: the only capsules the catalogue phase
    /// reads.
    packaged: BTreeMap<String, BTreeSet<usize>>,
    policy: Readers,
    /// The keymap each capsule uses, and how many capsules use each, for the app-wide binding check.
    keymaps: BTreeMap<String, String>,
    used: BTreeMap<String, usize>,
    acceptance: Readers,
    confidentiality: Readers,
    labels: confidentiality::LabelBase,
}
checkpoint_struct!(Summary { revision, packaged, policy, keymaps, used, acceptance, confidentiality, labels });
impl Summary {
    pub(super) fn load_packages(&mut self, world: &World, from: usize) {
        for (index,package) in world.packages.iter().enumerate().skip(from) {
            for capsule in crate::list(&package.value["capsules"]) {
                self.packaged.entry(crate::s(&capsule["id"]).into()).or_default().insert(index);
            }
        }
    }
    pub(super) fn load_units(&mut self, world: &mut World, typed: &types::Typed, schemas: &Schemas, values_from: usize, traces_from: usize) -> bool {
        world.revision += 1;
        let w = &*world;
        let mut errors = vec![];
        for (i, value) in w.values.iter().enumerate().skip(values_from) {
            w.record(); access::value_unit(w,value,&mut errors);
            self.policy.add(&Unit::Value(i),w.recorded());
        }
        let labels = self.labels.recording();
        for (i,e) in w.traces.iter().enumerate().skip(traces_from) {
            let unit = Unit::Trace(i);
            w.record(); access::trace_unit(w,&e.value,"",&e.path,&mut errors);
            self.policy.add(&unit,w.recorded());
            w.record(); labels.take_reads();
            acceptance::trace(w,schemas,&typed.ports,&e.value,"",&e.path,&mut errors,&mut BTreeMap::new(),Some(&labels));
            let mut reads = w.recorded(); reads.extend(labels.take_reads()); self.acceptance.add(&unit,reads);
            w.record(); labels.take_reads();
            confidentiality::trace(w,&typed.ports,&labels,&typed.flow,&e.value,"",&e.path,&mut errors);
            let mut reads = w.recorded(); reads.extend(labels.take_reads()); self.confidentiality.add(&unit,reads);
        }
        world.revision -= 1;
        errors.is_empty()
    }
    pub(super) fn index_labels(&mut self, world: &World, typed: &types::Typed) -> Result<(), String> { self.labels.index_order(world, &typed.ports) }
    /// Refresh only the units invalidated by the accepted edit. Graph/index
    /// reconstruction computes no verdicts; unchanged units keep their results.
    /// `values_moved`: the edit changed the stored values list other than by a load's append.
    pub(super) fn advance(&mut self, world: &mut World, typed: &types::Typed, schemas: &Schemas, changed: &BTreeSet<String>, prose: bool, values_moved: bool) -> bool {
        self.revision = world.revision;
        for id in changed { if world.table("capsule").get(id).is_none() { self.packaged.remove(id); } }
        if prose { return true; }
        world.revision += 1;
        let w = &*world;
        let nodes = self.labels.trial(&w, &typed.ports, changed).1;
        let mut policy = self.policy.rerun(changed, &BTreeSet::new());
        let accept = self.acceptance.rerun(changed, &nodes);
        let secret = self.confidentiality.rerun(changed, &nodes);
        // A stored value is a unit by its position, and a set or reset moves values: the stored one leaves the list and
        // a set's joins its end. So when the list moved, every value's unit is dropped and run again where it now is.
        if values_moved { policy.extend(self.policy.1.keys().filter(|unit| matches!(unit, Unit::Value(_))).cloned()); }
        self.policy.remove(&policy); self.acceptance.remove(&accept); self.confidentiality.remove(&secret);
        if values_moved {
            policy.retain(|unit| !matches!(unit, Unit::Value(_)));
            policy.extend((0..w.values.len()).map(Unit::Value));
        }
        self.labels.advance(&w, &typed.ports, changed);
        let mut errors = vec![];
        for unit in policy {
            w.record();
            match &unit {
                Unit::Capsule(id) => {
                    if let Some(old) = self.keymaps.remove(id) {
                        let count = self.used.get_mut(&old).unwrap(); *count -= 1;
                        if *count == 0 { self.used.remove(&old); }
                    }
                    if let Some(e) = w.table("capsule").get(id) {
                        if let Some(keymap) = access::capsule_unit(&w, id, e, &mut errors) {
                            *self.used.entry(keymap.clone()).or_default() += 1; self.keymaps.insert(id.clone(), keymap);
                        }
                        if e.value["trace"].is_object() { access::trace_unit(&w, &e.value["trace"], id, &format!("{}.trace", e.path), &mut errors); }
                    }
                }
                Unit::Value(i) => access::value_unit(&w, &w.values[*i], &mut errors),
                Unit::Trace(i) => access::trace_unit(&w, &w.traces[*i].value, "", &w.traces[*i].path, &mut errors),
            }
            self.policy.add(&unit, w.recorded());
        }
        let labels = self.labels.recording();
        for (units, readers, confidentiality) in [(accept, &mut self.acceptance, false), (secret, &mut self.confidentiality, true)] {
            for unit in units {
                w.record(); labels.take_reads();
                match &unit {
                    Unit::Capsule(id) => if let Some(e) = w.table("capsule").get(id) {
                        if confidentiality { confidentiality::effect_unit(&w, typed, id, e, &mut errors); }
                        else if e.value["test"].is_object() { acceptance::test(&w, &typed.ports, &e.value, &format!("{}.test", e.path), &mut errors); }
                        if e.value["trace"].is_object() {
                            if confidentiality { confidentiality::trace(&w, &typed.ports, &labels, &typed.flow, &e.value["trace"], id, &format!("{}.trace", e.path), &mut errors); }
                            else { acceptance::trace(&w, schemas, &typed.ports, &e.value["trace"], id, &format!("{}.trace", e.path), &mut errors, &mut BTreeMap::new(), Some(&labels)); }
                        }
                    },
                    Unit::Trace(i) => {
                        let e = &w.traces[*i];
                        if confidentiality { confidentiality::trace(&w, &typed.ports, &labels, &typed.flow, &e.value, "", &e.path, &mut errors); }
                        else { acceptance::trace(&w, schemas, &typed.ports, &e.value, "", &e.path, &mut errors, &mut BTreeMap::new(), Some(&labels)); }
                    }
                    Unit::Value(_) => {}
                }
                let mut reads = w.recorded(); reads.extend(labels.take_reads()); readers.add(&unit, reads);
            }
        }
        world.revision -= 1;
        errors.is_empty()
    }
}
/// Summarises the held world `held` (accepted at `revision`, with its types) as the trial of an empty change set. None
/// when that trial isn't accepted by every world-wide phase: then there is no empty result to reuse.
pub(super) fn summarise(held: &World, revision: u64, typed: &types::Typed, schemas: &Schemas) -> Option<Summary> {
    let mut w = held.clone();
    w.revision = revision + 1;
    w.selected = None;
    w.prepare_components();
    let ports = &typed.ports;
    let (mut family, mut catalogue, mut policy, mut acceptance, mut confidentiality) = (vec![], vec![], vec![], vec![], vec![]);
    let labels = OnceCell::new();
    evolution::check(&w, &mut family, &mut catalogue);
    access::check(&w, &mut policy);
    acceptance::check(&w, schemas, ports, &labels, &mut acceptance);
    confidentiality::check(&w, typed, &labels, &mut confidentiality);
    if [family, catalogue, policy, acceptance, confidentiality].iter().any(|e| !e.is_empty()) {
        return None;
    }
    drop(labels);
    let mut scratch = vec![];
    let mut summary = Summary {
        revision,
        packaged: evolution::packaged(&w),
        policy: Readers::default(),
        keymaps: BTreeMap::new(),
        used: BTreeMap::new(),
        acceptance: Readers::default(),
        confidentiality: Readers::default(),
        labels: confidentiality::LabelBase::new(&w, ports),
    };
    for (id, e) in w.table("capsule") {
        let unit = Unit::Capsule(id.clone());
        w.record();
        if let Some(keymap) = access::capsule_unit(&w, id, e, &mut scratch) {
            *summary.used.entry(keymap.clone()).or_default() += 1;
            summary.keymaps.insert(id.clone(), keymap);
        }
        if e.value["trace"].is_object() {
            access::trace_unit(&w, &e.value["trace"], id, &format!("{}.trace", e.path), &mut scratch);
        }
        summary.policy.add(&unit, w.recorded());
    }
    for (i, e) in w.values.iter().enumerate() {
        w.record();
        access::value_unit(&w, e, &mut scratch);
        summary.policy.add(&Unit::Value(i), w.recorded());
    }
    for (i, e) in w.traces.iter().enumerate() {
        w.record();
        access::trace_unit(&w, &e.value, "", &e.path, &mut scratch);
        summary.policy.add(&Unit::Trace(i), w.recorded());
    }
    let labels = summary.labels.recording();
    let recorded = |w: &World, labels: &confidentiality::Labels| {
        let mut reads = w.recorded();
        reads.extend(labels.take_reads());
        reads
    };
    let (mut accept, mut secret) = (Readers::default(), Readers::default());
    for (id, e) in w.table("capsule") {
        let unit = Unit::Capsule(id.clone());
        let trace = e.value["trace"].is_object();
        if e.value["test"].is_object() || trace {
            w.record();
            labels.take_reads();
            if e.value["test"].is_object() {
                acceptance::test(&w, ports, &e.value, &format!("{}.test", e.path), &mut scratch);
            }
            if trace {
                acceptance::trace(&w, schemas, ports, &e.value["trace"], id, &format!("{}.trace", e.path), &mut scratch, &mut BTreeMap::new(), Some(&labels));
            }
            accept.add(&unit, recorded(&w, &labels));
        }
        w.record();
        labels.take_reads();
        confidentiality::effect_unit(&w, typed, id, e, &mut scratch);
        if trace {
            confidentiality::trace(&w, ports, &labels, &typed.flow, &e.value["trace"], id, &format!("{}.trace", e.path), &mut scratch);
        }
        secret.add(&unit, recorded(&w, &labels));
    }
    for (i, e) in w.traces.iter().enumerate() {
        w.record();
        labels.take_reads();
        acceptance::trace(&w, schemas, ports, &e.value, "", &e.path, &mut scratch, &mut BTreeMap::new(), Some(&labels));
        accept.add(&Unit::Trace(i), recorded(&w, &labels));
        w.record();
        labels.take_reads();
        confidentiality::trace(&w, ports, &labels, &typed.flow, &e.value, "", &e.path, &mut scratch);
        secret.add(&Unit::Trace(i), recorded(&w, &labels));
    }
    drop(labels);
    // Each unit ran on the accepted trial; one that raised anything there has no empty result to reuse.
    if !scratch.is_empty() {
        return None;
    }
    summary.acceptance = accept;
    summary.confidentiality = secret;
    Some(summary)
}
/// A change set's trial world-wide phases, against its session's summary. Each phase method returns true when the
/// units it reran raised nothing, so the phase's result is the summary's (empty); false sends the phase to the full
/// check.
pub(super) struct Trial<'a> {
    summary: &'a Summary,
    w: &'a World,
    typed: &'a types::Typed,
    /// Every put changes only revision and text, which no world-wide check reads (but an older trace's secret handle,
    /// which a revision increment can only satisfy): every unit gives the summary's result.
    prose: bool,
    touched: BTreeSet<String>,
    /// The touched capsules and their dependency closure: the only capsules whose declarations, ports or provenance differ
    /// from the summarised world.
    changed: &'a BTreeSet<String>,
    labels: OnceCell<(confidentiality::Labels<'a>, BTreeSet<String>)>,
    loaded_from: Option<(usize,usize)>,
}
impl<'a> Trial<'a> {
    pub(super) fn new(summary: &'a Summary, w: &'a World, typed: &'a types::Typed, prose: bool, touched: &BTreeSet<&str>, changed: &'a BTreeSet<String>, loaded_from: Option<(usize,usize)>) -> Self {
        let touched = touched.iter().map(|id| id.to_string()).collect();
        Trial { summary, w, typed, prose, touched, changed, labels: OnceCell::new(), loaded_from }
    }
    fn units(&self, readers: &Readers, nodes: &BTreeSet<String>, values: bool) -> BTreeSet<Unit> {
        let mut units = readers.rerun(self.changed,nodes);
        if let Some((value,trace)) = self.loaded_from {
            if values { units.extend((value..self.w.values.len()).map(Unit::Value)); }
            units.extend((trace..self.w.traces.len()).map(Unit::Trace));
        }
        units
    }
    pub(super) fn prose(&self) -> bool {
        self.prose
    }
    /// Family reads a capsule and its type; the catalogue reads only package members. So only touched capsules can
    /// raise anything.
    pub(super) fn evolution(&self) -> bool {
        if self.prose {
            return true;
        }
        let mut errors = vec![];
        if self.loaded_from.is_some() {
            // Catalogue declarations may arrive with a load. Reuse the compiler's
            // catalogue rules, retaining its complete metadata and only the
            // capsule units the appended batch can affect.
            let mut scope = self.w.clone();
            scope.tables.get_mut("capsule").unwrap().0.retain(|id,_| self.changed.contains(id));
            let (mut family,mut catalogue) = (vec![],vec![]);
            evolution::check(&scope,&mut family,&mut catalogue);
            return family.is_empty() && catalogue.is_empty();
        }
        for id in &self.touched {
            if let Some(e) = self.w.table("capsule").get(id) {
                evolution::family_unit(self.w, id, e, &mut errors);
            }
        }
        let packages = self.touched.iter().flat_map(|id| self.summary.packaged.get(id).into_iter().flatten().copied()).collect();
        evolution::package_members(self.w, &packages, &self.touched, &mut errors);
        errors.is_empty()
    }
    /// Policy: the changed capsules' and their readers' checks, then the app-wide bindings of every keymap now used.
    pub(super) fn policy(&self) -> bool {
        if self.prose {
            return true;
        }
        let (w, mut errors, mut used) = (self.w, vec![], self.summary.used.clone());
        for unit in self.units(&self.summary.policy, &BTreeSet::new(), true) {
            match unit {
                Unit::Capsule(id) => {
                    if let Some(keymap) = self.summary.keymaps.get(&id) {
                        *used.get_mut(keymap).unwrap() -= 1;
                    }
                    let Some(e) = w.table("capsule").get(&id) else { continue };
                    if let Some(keymap) = access::capsule_unit(w, &id, e, &mut errors) {
                        *used.entry(keymap).or_default() += 1;
                    }
                    if e.value["trace"].is_object() {
                        access::trace_unit(w, &e.value["trace"], &id, &format!("{}.trace", e.path), &mut errors);
                    }
                }
                Unit::Value(i) => access::value_unit(w, &w.values[i], &mut errors),
                Unit::Trace(i) => access::trace_unit(w, &w.traces[i].value, "", &w.traces[i].path, &mut errors),
            }
        }
        if !errors.is_empty() {
            return false;
        }
        let used = used.into_iter().filter(|(_, n)| *n > 0).map(|(keymap, _)| keymap).collect();
        access::globals(w, &used, &mut errors);
        errors.is_empty()
    }
    /// The trial's labels, rebuilt only where a changed capsule contributes, and the label nodes that differ.
    fn labels(&self) -> &(confidentiality::Labels<'a>, BTreeSet<String>) {
        self.labels.get_or_init(|| self.summary.labels.trial(self.w, &self.typed.ports, self.changed))
    }
    /// Acceptance: tests and traces of changed capsules, and every test or trace that read a changed capsule or a
    /// label node that differs.
    pub(super) fn acceptance(&self, schemas: &Schemas) -> bool {
        if self.prose {
            return true;
        }
        let (w, ports) = (self.w, &self.typed.ports);
        let (labels, nodes) = self.labels();
        let (mut errors, mut values) = (vec![], BTreeMap::new());
        for unit in self.units(&self.summary.acceptance, nodes, false) {
            match unit {
                Unit::Capsule(id) => {
                    let Some(e) = w.table("capsule").get(&id) else { continue };
                    if e.value["test"].is_object() {
                        acceptance::test(w, ports, &e.value, &format!("{}.test", e.path), &mut errors);
                    }
                    if e.value["trace"].is_object() {
                        acceptance::trace(w, schemas, ports, &e.value["trace"], &id, &format!("{}.trace", e.path), &mut errors, &mut values, Some(labels));
                    }
                }
                Unit::Trace(i) => {
                    let e = &w.traces[i];
                    acceptance::trace(w, schemas, ports, &e.value, "", &e.path, &mut errors, &mut values, Some(labels));
                }
                Unit::Value(_) => {}
            }
        }
        errors.is_empty()
    }
    /// Confidentiality: effects and traces of changed capsules, and every one that read a changed capsule or a label
    /// node that differs.
    pub(super) fn confidentiality(&self) -> bool {
        if self.prose {
            return true;
        }
        let (w, typed) = (self.w, self.typed);
        let (labels, nodes) = self.labels();
        let mut errors = vec![];
        for unit in self.units(&self.summary.confidentiality, nodes, false) {
            match unit {
                Unit::Capsule(id) => {
                    let Some(e) = w.table("capsule").get(&id) else { continue };
                    confidentiality::effect_unit(w, typed, &id, e, &mut errors);
                    if e.value["trace"].is_object() {
                        confidentiality::trace(w, &typed.ports, labels, &typed.flow, &e.value["trace"], &id, &format!("{}.trace", e.path), &mut errors);
                    }
                }
                Unit::Trace(i) => {
                    let e = &w.traces[i];
                    confidentiality::trace(w, &typed.ports, labels, &typed.flow, &e.value, "", &e.path, &mut errors);
                }
                Unit::Value(_) => {}
            }
        }
        errors.is_empty()
    }
}

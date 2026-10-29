// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010
//! Native table model for the same reducer logic, including injected transaction failures.
use super::*;
#[derive(Clone, Default, Debug, PartialEq)]
pub struct MemoryStore {
    pub documents: BTreeMap<u64,Document>,
    pub capsules: BTreeMap<String,Capsule>,
    pub text: BTreeMap<String,TextEntry>,
    pub metadata: World,
    pub fail_after: Option<usize>,
    pub checked: Option<CheckedState>,
    pub cache: SessionCache,
}
impl Backend for MemoryStore {
    fn world(&self) -> World { self.metadata.clone() }
    fn document(&self, ordinal: u64) -> Option<Document> { self.documents.get(&ordinal).cloned() }
    fn rows(&self) -> Rows { Rows { documents:self.documents.values().cloned().collect(), capsules:self.capsules.values().cloned().collect(), text:self.text.values().cloned().collect() } }
    fn capsule(&self,id: &str) -> Option<Capsule> { self.capsules.get(id).cloned() }
    fn text(&self,id: &str) -> Option<TextEntry> { self.text.get(id).cloned() }
    fn checkpoint(&self) -> Option<CheckedState> { self.checked.clone() }
    fn take_cache(&mut self) -> SessionCache { std::mem::take(&mut self.cache) }
    fn put_cache(&mut self, cache: SessionCache) { self.cache = cache; }
    fn commit(&mut self, patch: Patch) -> Result<(),String> {
        if !self.metadata.ready {
            let mut caps = std::collections::BTreeSet::new();
            let mut text = std::collections::BTreeSet::new();
            if patch.rows.capsules.iter().any(|c| self.capsules.contains_key(&c.id) || !caps.insert(&c.id)) {
                return Err("duplicate capsule while loading".into());
            }
            if patch.rows.text.iter().any(|t| self.text.contains_key(&t.id) || !text.insert(&t.id)) {
                return Err("duplicate text while loading".into());
            }
        }
        // Fault injection alone needs a recovery copy; measured calls use ordinary point writes.
        let backup = self.fail_after.map(|_| self.clone());
        let mut count = 0;
        macro_rules! wrote { () => {
            count += 1;
            if self.fail_after == Some(count) {
                *self = backup.unwrap();
                return Err("injected write failure; transaction rolled back".into());
            }
        }; }
        for id in patch.delete_documents { self.documents.remove(&id); wrote!(); }
        for id in patch.delete_capsules { self.capsules.remove(&id); wrote!(); }
        for d in patch.rows.documents { self.documents.insert(d.ordinal,d); wrote!(); }
        for c in patch.rows.capsules { self.capsules.insert(c.id.clone(),c); wrote!(); }
        for t in patch.rows.text { self.text.insert(t.id.clone(),t); wrote!(); }
        if let Some(state) = patch.checkpoint { self.checked = Some(state); wrote!(); }
        self.metadata = patch.world;
        wrote!();
        Ok(())
    }
}

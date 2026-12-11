// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007
// trace: REQ-0022
//! Host-owned checked state. The checksum detects damaged storage; it is not authentication.
//! The state is deflated as it is encoded and inflated as it is decoded, so neither side holds it raw in one buffer.
use miniz_oxide::{deflate::core::{compress_to_output, create_comp_flags_from_zip_params, CompressorOxide, TDEFLFlush, TDEFLStatus},
    inflate::stream::{inflate, InflateState}, DataFormat, MZFlush, MZStatus};
use serde_json::Value;
use std::{collections::{BTreeMap, BTreeSet, HashMap}, hash::Hash, sync::Arc};

/// Format 3 includes profile-addressed person state; format 4 the catalogue's action table (ticket 2748);
/// format 6 the catalogue's signatures as written beside their resolved limits (REQ-0010 step 4). Older states
/// are refused, never misread; rebuild the cache.
const FORMAT: &[u8; 9] = b"CAPSTATE\x06";
/// Staged encoder output and inflated input, in bytes.
const CHUNK: usize = 1 << 16;
/// serde_json's own nesting limit, which every saved JSON value was parsed within.
const DEPTH: usize = 128;

/// Where encoded state goes: a deflate stream when saving, or a plain buffer.
pub(crate) trait Sink {
    fn put(&mut self, bytes: &[u8]);
}
impl Sink for Vec<u8> {
    fn put(&mut self, bytes: &[u8]) { self.extend_from_slice(bytes); }
}
/// Deflates what it is given in CHUNK-sized steps onto the compressed output.
struct Deflate { compressor: Box<CompressorOxide>, staged: Vec<u8>, out: Vec<u8> }
impl Deflate {
    fn new(out: Vec<u8>) -> Self {
        Self { compressor: Box::new(CompressorOxide::new(create_comp_flags_from_zip_params(1, -15, 0))), staged: Vec::with_capacity(CHUNK), out }
    }
    fn compress(&mut self, flush: TDEFLFlush) {
        let Self { compressor, staged, out } = self;
        let (status, used) = compress_to_output(compressor, staged, flush, |bytes| { out.extend_from_slice(bytes); true });
        assert!(used == staged.len() && matches!(status, TDEFLStatus::Okay | TDEFLStatus::Done), "deflate takes all of its input");
        staged.clear();
    }
    fn finish(mut self) -> Vec<u8> { self.compress(TDEFLFlush::Finish); self.out }
}
impl Sink for Deflate {
    fn put(&mut self, mut bytes: &[u8]) {
        while !bytes.is_empty() {
            let n = bytes.len().min(CHUNK - self.staged.len());
            self.staged.extend_from_slice(&bytes[..n]);
            bytes = &bytes[n..];
            if self.staged.len() == CHUNK { self.compress(TDEFLFlush::None); }
        }
    }
}

pub(crate) trait Codec: Sized {
    fn encode(&self, out: &mut dyn Sink);
    fn decode(input: &mut Reader<'_>) -> Result<Self, String>;
}
/// Inflates a saved state's deflate stream as its values are decoded.
pub(crate) struct Reader<'a> { input: &'a [u8], state: Box<InflateState>, buffer: Vec<u8>, at: usize, filled: usize, ended: bool }
impl<'a> Reader<'a> {
    fn new(input: &'a [u8]) -> Self {
        Self { input, state: InflateState::new_boxed(DataFormat::Raw), buffer: vec![0; CHUNK], at: 0, filled: 0, ended: false }
    }
    /// Makes inflated bytes available; false at the stream's end.
    fn more(&mut self) -> Result<bool, String> {
        while self.at == self.filled {
            if self.ended { return Ok(false); }
            let result = inflate(&mut self.state, self.input, &mut self.buffer, MZFlush::None);
            self.input = &self.input[result.bytes_consumed..];
            (self.at, self.filled) = (0, result.bytes_written);
            match result.status {
                Ok(MZStatus::StreamEnd) => self.ended = true,
                Ok(_) if result.bytes_consumed + result.bytes_written > 0 => {}
                Ok(_) | Err(miniz_oxide::MZError::Buf) => return Err("truncated checked state".into()),
                Err(_) => return Err("invalid compressed checked state".into()),
            }
        }
        Ok(true)
    }
    fn fill(&mut self, out: &mut [u8]) -> Result<(), String> {
        let mut done = 0;
        while done < out.len() {
            if !self.more()? { return Err("truncated checked state".into()); }
            let n = (out.len() - done).min(self.filled - self.at);
            out[done..done + n].copy_from_slice(&self.buffer[self.at..self.at + n]);
            (done, self.at) = (done + n, self.at + n);
        }
        Ok(())
    }
    /// A run of bytes, grown as it arrives rather than sized by an untrusted count.
    pub(crate) fn take(&mut self, count: usize) -> Result<Vec<u8>, String> {
        let mut bytes = Vec::with_capacity(count.min(CHUNK));
        while bytes.len() < count {
            if !self.more()? { return Err("truncated checked state".into()); }
            let n = (count - bytes.len()).min(self.filled - self.at);
            bytes.extend_from_slice(&self.buffer[self.at..self.at + n]);
            self.at += n;
        }
        Ok(bytes)
    }
    fn byte(&mut self) -> Result<u8, String> { let mut b = [0]; self.fill(&mut b)?; Ok(b[0]) }
    fn count(&mut self) -> Result<usize, String> { usize::decode(self) }
    /// The stream must end exactly where the state does, with nothing after it.
    fn finish(mut self) -> Result<(), String> {
        if self.more()? { return Err("trailing checked-state bytes".into()); }
        if !self.input.is_empty() { return Err("trailing checked-state bytes".into()); }
        Ok(())
    }
}
macro_rules! checkpoint_struct {
    ($name:ident { $($field:ident),* $(,)? }) => {
        impl crate::checkpoint::Codec for $name {
            fn encode(&self, out: &mut dyn crate::checkpoint::Sink) { $(crate::checkpoint::Codec::encode(&self.$field, out);)* }
            fn decode(input: &mut crate::checkpoint::Reader<'_>) -> Result<Self, String> {
                Ok(Self { $($field: crate::checkpoint::Codec::decode(input)?,)* })
            }
        }
    };
}
macro_rules! checkpoint_tuple {
    ($name:ident) => {
        impl crate::checkpoint::Codec for $name {
            fn encode(&self, out: &mut dyn crate::checkpoint::Sink) { crate::checkpoint::Codec::encode(&self.0, out); }
            fn decode(input: &mut crate::checkpoint::Reader<'_>) -> Result<Self, String> { Ok(Self(crate::checkpoint::Codec::decode(input)?)) }
        }
    };
}
macro_rules! integer_codec {
    ($($ty:ty),*) => { $(impl Codec for $ty {
        fn encode(&self, out: &mut dyn Sink) { out.put(&(*self as u64).to_le_bytes()); }
        fn decode(input: &mut Reader<'_>) -> Result<Self, String> {
            let mut bytes = [0; 8]; input.fill(&mut bytes)?;
            Self::try_from(u64::from_le_bytes(bytes)).map_err(|_| "checked-state integer overflow".into())
        }
    })* };
}
integer_codec!(u64, u32, usize);
impl Codec for bool {
    fn encode(&self, out: &mut dyn Sink) { out.put(&[u8::from(*self)]); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { match input.byte()? { 0 => Ok(false), 1 => Ok(true), _ => Err("invalid checked-state flag".into()) } }
}
impl Codec for String {
    fn encode(&self, out: &mut dyn Sink) { self.len().encode(out); out.put(self.as_bytes()); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { let n = input.count()?; String::from_utf8(input.take(n)?).map_err(|_| "invalid checked-state UTF-8".into()) }
}
impl Codec for &'static str {
    fn encode(&self, out: &mut dyn Sink) { self.to_string().encode(out); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> {
        // Only table and confidentiality node tags are archived. Never leak an
        // arbitrary restored string to manufacture a static lifetime.
        let tag = String::decode(input)?;
        Ok(match tag.as_str() {
            "setting" => "setting", "unit" => "unit", "type" => "type", "op" => "op", "trigger" => "trigger",
            "event" => "event", "effect" => "effect", "error" => "error", "action" => "action", "capsule" => "capsule", "renderer" => "renderer",
            "log level" => "log level", "port" => "port", "pc" => "pc", "decision" => "decision", "term" => "term", "state" => "state",
            "fired_event" => "fired_event", "fired_state" => "fired_state", "fired_variable" => "fired_variable",
            "machine" => "machine", "icon" => "icon", "limit.named" => "limit.named",
            _ => return Err(format!("unknown checked-state tag {tag:?}")),
        })
    }
}
/// A JSON value as a tagged tree, so a large document streams through without a serialised copy of its own size.
impl Codec for Value {
    fn encode(&self, out: &mut dyn Sink) {
        match self {
            Value::Null => out.put(&[0]),
            Value::Bool(b) => out.put(&[1 + u8::from(*b)]),
            Value::Number(n) => { out.put(&[3]); n.to_string().encode(out); }
            Value::String(s) => { out.put(&[4]); s.encode(out); }
            Value::Array(items) => { out.put(&[5]); items.encode(out); }
            Value::Object(map) => { out.put(&[6]); map.len().encode(out); for (k, v) in map { k.encode(out); v.encode(out); } }
        }
    }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { json(input, 0) }
}
fn json(input: &mut Reader<'_>, depth: usize) -> Result<Value, String> {
    let tag = input.byte()?;
    if tag >= 5 && depth == DEPTH { return Err("checked-state JSON nests too deeply".into()); }
    Ok(match tag {
        0 => Value::Null,
        1 | 2 => Value::Bool(tag == 2),
        3 => Value::Number(String::decode(input)?.parse().map_err(|_| "invalid checked-state JSON number")?),
        4 => Value::String(String::decode(input)?),
        5 => { let n = input.count()?; Value::Array((0..n).map(|_| json(input, depth + 1)).collect::<Result<_, _>>()?) }
        6 => {
            let (n, mut map) = (input.count()?, serde_json::Map::new());
            for _ in 0..n {
                let key = String::decode(input)?;
                if map.insert(key, json(input, depth + 1)?).is_some() { return Err("duplicate checked-state JSON key".into()); }
            }
            Value::Object(map)
        }
        _ => return Err("invalid checked-state JSON tag".into()),
    })
}
impl<T: Codec> Codec for Vec<T> {
    fn encode(&self, out: &mut dyn Sink) { self.len().encode(out); for v in self { v.encode(out); } }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { let n = input.count()?; (0..n).map(|_| T::decode(input)).collect() }
}
impl<T: Codec> Codec for Option<T> {
    fn encode(&self, out: &mut dyn Sink) { self.is_some().encode(out); if let Some(v) = self { v.encode(out); } }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { if bool::decode(input)? { Ok(Some(T::decode(input)?)) } else { Ok(None) } }
}
impl<T: Codec> Codec for Arc<T> {
    fn encode(&self, out: &mut dyn Sink) { (**self).encode(out); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { Ok(Arc::new(T::decode(input)?)) }
}
impl<T: Codec + Ord> Codec for BTreeSet<T> {
    fn encode(&self, out: &mut dyn Sink) { self.len().encode(out); for v in self { v.encode(out); } }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { Ok(Vec::<T>::decode(input)?.into_iter().collect()) }
}
impl<K: Codec + Ord, V: Codec> Codec for BTreeMap<K, V> {
    fn encode(&self, out: &mut dyn Sink) { self.len().encode(out); for (k,v) in self { k.encode(out); v.encode(out); } }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { let n = input.count()?; (0..n).map(|_| Ok((K::decode(input)?, V::decode(input)?))).collect() }
}
impl<K: Codec + Ord + Eq + Hash, V: Codec> Codec for HashMap<K, V> {
    fn encode(&self, out: &mut dyn Sink) { let ordered: BTreeMap<_,_> = self.iter().collect(); ordered.len().encode(out); for (k,v) in ordered { k.encode(out); v.encode(out); } }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { Ok(BTreeMap::<K,V>::decode(input)?.into_iter().collect()) }
}
impl<A: Codec, B: Codec> Codec for (A, B) {
    fn encode(&self, out: &mut dyn Sink) { self.0.encode(out); self.1.encode(out); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { Ok((A::decode(input)?, B::decode(input)?)) }
}
impl<A: Codec, B: Codec, C: Codec> Codec for (A, B, C) {
    fn encode(&self, out: &mut dyn Sink) { self.0.encode(out); self.1.encode(out); self.2.encode(out); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { Ok((A::decode(input)?, B::decode(input)?, C::decode(input)?)) }
}
impl Codec for crate::Diagnostic {
    fn encode(&self, _: &mut dyn Sink) { unreachable!("only accepted checked state is saved"); }
    fn decode(_: &mut Reader<'_>) -> Result<Self, String> { Err("checked state contains refusals".into()) }
}

/// Compatibility metadata from a trusted world/catalogue revision record.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StateBinding {
    pub world_revision: u64,
    pub schemas: String,
    pub catalogues: String,
    pub compiler: String,
}
checkpoint_struct!(StateBinding { world_revision, schemas, catalogues, compiler });

pub(crate) fn duplicate_document_name(name: &str, first: usize, second: usize) -> crate::Diagnostic {
    let mut error = crate::Diagnostic::new(crate::Phase::Resolve, "R_DOCUMENT_NAME", "", name,
        format!("source name {name:?} occurs at positions {first} and {second} (zero-based)"));
    error.fix = "Give every source document a unique name before checking or saving the world.".into();
    error
}

/// Source names are unique keys; a refusal identifies the name and both zero-based document positions.
pub fn check_document_names<'a>(names: impl IntoIterator<Item = &'a str>) -> Result<(), crate::Diagnostic> {
    let mut seen = BTreeMap::new();
    for (position, name) in names.into_iter().enumerate() {
        if let Some(first) = seen.insert(name, position) {
            return Err(duplicate_document_name(name, first, position));
        }
    }
    Ok(())
}

#[derive(Default)]
pub(crate) struct SourceEdit {
    pub(crate) replacement: Option<Value>,
    pub(crate) slots: BTreeMap<usize, Option<Value>>,
    pub(crate) text: BTreeMap<String, Value>,
}
impl SourceEdit {
    pub(crate) fn apply(&self, doc: &mut Value) {
        if let Some(value) = &self.replacement { *doc = value.clone(); }
        if !self.slots.is_empty() {
            let capsules = doc["capsules"].as_array_mut().unwrap();
            for (&slot, value) in self.slots.iter().rev() {
                if let Some(value) = value { capsules[slot] = value.clone(); } else { capsules.remove(slot); }
            }
        }
        if !self.text.is_empty() {
            let field = if doc["schema"] == "capsuleer/text@1" { "entries" } else { "text" };
            for (key, value) in &self.text { doc[field][key] = value.clone(); }
        }
    }
}
pub(crate) struct Advance {
    pub(crate) loading: bool,
    pub(crate) edits: BTreeMap<String, SourceEdit>,
    pub(crate) capsules: Vec<(String, Value)>,
    pub(crate) capsule_sources: BTreeMap<String, (String, Option<usize>)>,
    pub(crate) deleted: BTreeSet<String>,
    pub(crate) text: Value,
    pub(crate) text_sources: Vec<((String, String), String)>,
    pub(crate) removed_sources: BTreeSet<String>,
    pub(crate) sources_from: usize,
}
impl Advance {
    fn capsule(&mut self, document: &str, slot: Option<usize>, capsule: &Value) {
        self.capsule_sources.insert(crate::s(&capsule["id"]).into(), (document.into(), slot));
        let path = slot.map_or_else(|| document.to_string(), |slot| format!("{document}.capsules[{slot}]"));
        self.capsules.push((path, capsule.clone()));
    }
}

pub(crate) fn compiler() -> String {
    use std::sync::OnceLock;
    static HASH: OnceLock<String> = OnceLock::new();
    HASH.get_or_init(|| {
        let sources: &[&[u8]] = &[
            include_bytes!("lib.rs"), include_bytes!("checkpoint.rs"), include_bytes!("resolve.rs"), include_bytes!("schema.rs"),
            include_bytes!("types.rs"), include_bytes!("logic.rs"), include_bytes!("text.rs"), include_bytes!("incremental.rs"),
            // trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 ARC-0015 IMP-0019 TST-0017
            include_bytes!("contrast.rs"),
            include_bytes!("evolution.rs"), include_bytes!("policy.rs"), include_bytes!("acceptance.rs"), include_bytes!("confidentiality.rs"),
            include_bytes!("emit.rs"), include_bytes!("canonical.rs"), include_bytes!("pattern.rs"), include_bytes!("matrix.rs"),
            include_bytes!("../Cargo.toml"), include_bytes!("../../../Cargo.lock"),
        ];
        let mut bytes = env!("CARGO_PKG_VERSION").as_bytes().to_vec();
        for source in sources {
            let normalized = String::from_utf8_lossy(source).replace("\r\n", "\n");
            bytes.extend_from_slice(&crate::canonical::sha256(normalized.as_bytes()).into_bytes());
        }
        crate::canonical::sha256(&bytes)
    }).clone()
}

impl crate::Session {
    /// Held source count, for load transaction guards while the world revision stays fixed.
    pub fn document_count(&self) -> usize { self.documents.len() }

    /// Append a dependency-complete load batch at the existing world revision.
    /// Sources retain their original names and package slots. A refusal preserves
    /// the previously checked world, including its checkpoint bytes.
    pub fn load_documents(&mut self, inputs: &[(&str, &str)], revision: u64) -> crate::Report {
        let count = self.documents.len() + inputs.len();
        if let Err(error) = check_document_names(self.documents.iter().map(|(n,_)| n.as_str()).chain(inputs.iter().map(|(n,_)| *n))) {
            return crate::stop(vec![error], count);
        }
        let parsed: Vec<_> = inputs.iter().map(|(n,t)| crate::parsed(n,t)).collect();
        if self.checks_cache.revision().is_none() {
            let read = self.documents.iter().cloned().map(Ok).chain(parsed).collect();
            let mut candidate = Self::assemble(self.schemas.clone(), read, Ok(self.schema_index.clone()), self.errors.clone());
            let checked = candidate.check_documents(&[], revision);
            if checked.accepted() {
                candidate.checks_cache.index_sources(&candidate.documents);
                *self = candidate;
            }
            return checked;
        }
        if self.checks_cache.revision() != Some(revision) {
            return crate::stop(vec![crate::Diagnostic::new(crate::Phase::Resolve, "R_WORLD_REVISION", "", "",
                "checked session is bound to another world revision")], count);
        }
        self.checks_cache.loading = true;
        self.checks_cache.capture_trial = true;
        let checked = self.check_parsed(parsed.clone(), revision);
        self.checks_cache.loading = false;
        self.checks_cache.capture_trial = false;
        let accepted = self.checks_cache.pending.take();
        if !checked.accepted() {
            // The full world's baseline trial documents also report this
            // refusal. Retain capc's complete ordering and multiplicity.
            let read = self.documents.iter().cloned().map(Ok).chain(parsed).collect();
            let mut refused = Self::assemble(self.schemas.clone(),read,Ok(self.schema_index.clone()),self.errors.clone());
            let full = refused.check_documents(&[],revision);
            if full.accepted() {
                refused.checks_cache.index_sources(&refused.documents);
                *self = refused;
            }
            return full;
        }
        let from = self.documents.len();
        self.documents.extend(parsed.into_iter().map(Result::unwrap));
        let mut delta = Advance { loading: true, edits: BTreeMap::new(), capsules: vec![], capsule_sources: BTreeMap::new(),
            deleted: BTreeSet::new(), text: Value::Null, text_sources: vec![], removed_sources: BTreeSet::new(), sources_from: from };
        for (name, doc) in &self.documents[from..] {
            if doc["schema"] == "capsuleer/capsule@1" { delta.capsule(name, None, doc); }
            for (slot, capsule) in crate::list(&doc["capsules"]).iter().enumerate() { delta.capsule(name, Some(slot), capsule); }
            let locale = if doc["schema"] == "capsuleer/text@1" { crate::s(&doc["locale"]) } else { "en-GB" };
            let field = if doc["schema"] == "capsuleer/text@1" { "entries" } else { "text" };
            if doc["schema"] == "capsuleer/text@1" || doc["schema"] == "capsuleer/package@1" {
                for (key,_) in crate::entries(&doc[field]) { delta.text_sources.push(((locale.into(),key.clone()),name.clone())); }
            }
        }
        self.checks_cache.advance(accepted.expect("accepted load retained its trial"), &self.documents, &self.schemas, &delta);
        // Capsule/text appends already extend their indexes during advance. A
        // new catalogue default or type can change inherited reads of old units.
        if self.documents[from..].iter().any(|(_,d)| ["capsuleer/core@1","capsuleer/setting-catalogue@1","capsuleer/capsule-type@1"].contains(&crate::s(&d["schema"]))
            || !crate::list(&d["settings"]).is_empty() || !crate::list(&d["types"]).is_empty()) {
            self.checks_cache.index_sources(&self.documents);
        }
        // Baseline trial documents are evidence, not applied writes. Check them
        // against the newly accepted prefix using its retained checked state.
        let audited = self.check_documents(&[], revision);
        if !audited.accepted() {
            self.documents.truncate(from);
            // Recovery is a refused-load path. Rebuild the known-good prefix
            // here rather than copying every dependency and summary on success.
            let mut previous = Self::assemble(self.schemas.clone(),self.documents.iter().cloned().map(Ok).collect(),
                Ok(self.schema_index.clone()),self.errors.clone());
            assert!(previous.check_documents(&[],revision).accepted(),"previously checked load prefix must remain valid");
            self.checks_cache = previous.checks_cache;
            self.checks_cache.index_sources(&self.documents);
            return audited;
        }
        self.owner = Arc::new(());
        audited
    }
    /// Compute the expected binding from trusted inputs. Keep it with the world's
    /// revision/configuration record; do not extract an expected binding from an
    /// untrusted state blob. Package capsules/text are world data, not catalogues.
    pub fn state_binding(&self, world_revision: u64) -> StateBinding {
        let catalogues: Vec<_> = self.documents.iter().filter_map(|(name, value)| {
            let tag = crate::s(&value["schema"]);
            if !["capsuleer/core@1", "capsuleer/package@1", "capsuleer/capsule-type@1", "capsuleer/setting-catalogue@1", "capsuleer/setting-ledger@1"].contains(&tag) { return None; }
            let metadata: serde_json::Map<String,Value> = value.as_object().unwrap().iter()
                .filter(|(key,_)| !["capsules", "text"].contains(&key.as_str())).map(|(k,v)| (k.clone(),v.clone())).collect();
            Some((name, Value::Object(metadata)))
        }).collect();
        StateBinding { world_revision,
            schemas: crate::canonical::sha256(crate::canonical::json(&serde_json::json!([self.schemas.docs, self.schemas.files, self.schema_index])).as_bytes()),
            catalogues: crate::canonical::sha256(crate::canonical::json(&serde_json::json!(catalogues)).as_bytes()),
            compiler: compiler() }
    }
    /// Save an accepted baseline and its reusable checking state, without I/O.
    /// Independent refused trials do not change these bytes. The host owns and
    /// protects this cache as it protects its database's checked revision record.
    pub fn save_state(&self, revision: u64) -> Result<Vec<u8>, String> {
        check_document_names(self.documents.iter().map(|(name, _)| name.as_str())).map_err(|e| e.json().to_string())?;
        if !self.errors.is_empty() { return Err("baseline has parse/schema refusals; run a full check".into()); }
        self.write_state(revision)
    }
    /// The format tag, the binding and state through one deflate stream as they are encoded, then the SHA-256 of both.
    fn write_state(&self, revision: u64) -> Result<Vec<u8>, String> {
        let mut out = Deflate::new(FORMAT.to_vec());
        self.state_binding(revision).encode(&mut out);
        self.schema_index.encode(&mut out); self.schemas.encode(&mut out); self.documents.encode(&mut out);
        self.checks_cache.save(revision, &mut out)?;
        let mut out = out.finish();
        let digest = crate::canonical::sha256(&out); out.extend_from_slice(digest.as_bytes());
        Ok(out)
    }
    /// Restore only the exact expected revision and environment. On any error,
    /// construct a fresh session from the authoritative world and run a full check.
    pub fn restore_state(bytes: &[u8], expected: &StateBinding) -> Result<Self, String> {
        if expected.compiler != compiler() { return Err("compiler version changed; run a full check".into()); }
        let end = bytes.len().checked_sub(64).ok_or("truncated checked state")?;
        if crate::canonical::sha256(&bytes[..end]).as_bytes() != &bytes[end..] { return Err("checked-state checksum differs; run a full check".into()); }
        if end < FORMAT.len() { return Err("truncated checked state".into()); }
        let (format, stream) = bytes[..end].split_at(FORMAT.len());
        if format != FORMAT { return Err("unsupported checked-state format (an older or foreign state); run a full check".into()); }
        let mut input = Reader::new(stream);
        let binding = StateBinding::decode(&mut input)?;
        for (name, matches) in [("world revision", binding.world_revision == expected.world_revision),
            ("schema set", binding.schemas == expected.schemas), ("catalogues", binding.catalogues == expected.catalogues),
            ("compiler version", binding.compiler == expected.compiler)] {
            if !matches { return Err(format!("{name} changed; run a full check")); }
        }
        let schema_index = Codec::decode(&mut input)?; let schemas = Codec::decode(&mut input)?;
        let documents: Vec<(String, Value)> = Codec::decode(&mut input)?;
        check_document_names(documents.iter().map(|(name, _)| name.as_str())).map_err(|e| e.json().to_string())?;
        let checks_cache = crate::resolve::CheckCache::restore(&mut input, binding.world_revision)?;
        input.finish()?;
        let mut session = Self { schemas, documents, errors: vec![], checks_cache, owner: Arc::new(()), schema_index };
        if session.state_binding(binding.world_revision) != binding { return Err("saved environment does not match its binding".into()); }
        session.checks_cache.index_sources(&session.documents);
        Ok(session)
    }
    /// Hold a host's stored person-state rows, `{capsule, field, profile, value, revision}`, in a session just built
    /// from documents (which carry no state), before any change set is checked, so later revisions and stranded-row
    /// checks see them (ticket 1643). Every row is checked against the held world; any refusal holds nothing.
    /// A session restored from saved state already holds its rows; don't seed it.
    pub fn seed_person_state(&mut self, rows: &[Value], revision: u64) -> crate::Report {
        let refusals = self.checks_cache.seed_person_state(rows, revision, &self.schemas);
        if refusals.is_empty() { crate::Report { refusals, skipped: vec![], documents: self.documents.len() } }
        else { crate::stop(refusals, self.documents.len()) }
    }
    /// Hold a host's stored person and world variable values, `{variable, instance?, profile?, value, revision}`, as
    /// seed_person_state holds its state rows (decision variable_lifetimes): once, in a session just built from
    /// documents, each checked against the held world; any refusal holds nothing.
    pub fn seed_lasting(&mut self, rows: &[Value], revision: u64) -> crate::Report {
        let refusals = self.checks_cache.seed_lasting(rows, revision, &self.schemas);
        if refusals.is_empty() { crate::Report { refusals, skipped: vec![], documents: self.documents.len() } }
        else { crate::stop(refusals, self.documents.len()) }
    }
    /// Check one change set and retain its accepted trial for an explicit advance.
    /// A dry run (`check_only`) returns no token. Refusals preserve the baseline.
    pub fn check_change_set(&mut self, name: &str, text: &str, revision: u64) -> (crate::Report, Option<crate::AcceptedChange>) {
        self.checks_cache.pending = None;
        if self.checks_cache.revision().is_some_and(|r| r != revision) || revision == u64::MAX {
            return (crate::stop(vec![crate::Diagnostic::new(crate::Phase::Resolve, "R_WORLD_REVISION", "", name,
                "checked session is bound to another world revision")], self.documents.len() + 1), None);
        }
        let parsed = crate::parsed(name, text);
        let document = match &parsed {
            Ok(d) if d.1["schema"] == "capsuleer/change-set@1" => Some(d.clone()),
            Ok(_) => return (crate::stop(vec![crate::Diagnostic::new(crate::Phase::Schema, "S_DOCUMENT", "", name, "expected one change set")], self.documents.len() + 1), None),
            Err(_) => None,
        };
        self.checks_cache.capture_trial = true;
        let report = self.check_parsed(vec![parsed], revision);
        self.checks_cache.capture_trial = false;
        let accepted = self.checks_cache.pending.take().filter(|_| report.accepted())
            .zip(document.filter(|(_,v)| v["check_only"] != true))
            .map(|(trial, document)| crate::AcceptedChange { owner: self.owner.clone(), trial, document });
        (report, accepted)
    }
    /// Commit an accepted trial locally. The caller commits this state and its
    /// database writes together. A token from another session/generation refuses.
    pub fn advance(&mut self, change: crate::AcceptedChange) -> Result<u64, String> {
        if !Arc::ptr_eq(&change.owner, &self.owner) { return Err("accepted change belongs to another session generation".into()); }
        if self.checks_cache.revision() != Some(change.trial.base_revision()) { return Err("accepted change belongs to another world revision".into()); }
        // Ticket 2665: capc checks a change set's schema adoptions; saving one is the store's later ticket (the
        // world row's adopted set and the image digest), so a saving set that carries one is refused here.
        if !crate::list(&change.document.1["schemas"]).is_empty() { return Err("saving a change set's schemas isn't supported yet; check it with check_only".into()); }
        let (name, change_set) = change.document;
        let name = format!("{name}@{}", change.trial.base_revision() + 1);
        let mut delta = Advance { loading: false, edits: BTreeMap::new(), capsules: vec![], capsule_sources: BTreeMap::new(),
            deleted: crate::list(&change_set["delete"]).iter().map(|p| crate::s(&p["id"]).into()).collect(), text: change_set["text"].clone(), text_sources: vec![],
            removed_sources: BTreeSet::new(), sources_from: self.documents.len() };
        let mut removed = self.checks_cache.trial_sources();
        let mut appended = vec![];
        for (i, put) in crate::list(&change_set["put"]).iter().enumerate() {
            let id = crate::s(&put["capsule"]["id"]);
            if let Some((source, slot)) = self.checks_cache.capsule_source(id) {
                let edit = delta.edits.entry(source).or_default();
                if let Some(slot) = slot { edit.slots.insert(slot, Some(put["capsule"].clone())); }
                else { edit.replacement = Some(put["capsule"].clone()); }
            } else { appended.push((format!("{name}.put[{i}].capsule"), put["capsule"].clone())); }
        }
        for id in &delta.deleted {
            if let Some((source, slot)) = self.checks_cache.capsule_source(id) {
                if let Some(slot) = slot { delta.edits.entry(source).or_default().slots.insert(slot, None); }
                else { removed.insert(source); }
            }
        }
        for (locale, changes) in crate::entries(&change_set["text"]) {
            let mut remaining = BTreeMap::new();
            for (key, value) in crate::entries(changes) {
                if let Some(source) = self.checks_cache.text_source(locale, key) {
                    delta.edits.entry(source).or_default().text.insert(key.clone(), value.clone());
                } else { remaining.insert(key.clone(), value.clone()); }
            }
            if !remaining.is_empty() {
                let source = format!("{name}.text.{locale}");
                for key in remaining.keys() { delta.text_sources.push(((locale.clone(), key.clone()), source.clone())); }
                appended.push((source, serde_json::json!({"schema":"capsuleer/text@1","locale":locale,"entries":remaining})));
            }
        }
        // Ticket 2608: each type is written where the held world declares it, as the store writes its row: a standalone
        // type replaces its document, a package's type its slot in the package's types, and a new type is a document of
        // its own named as a new capsule is.
        let mut retyped = vec![];
        for (i, entry) in crate::list(&change_set["types"]).iter().enumerate() {
            match self.checks_cache.type_source(crate::s(&entry["type"]["id"])) {
                Some((source, slot)) => retyped.push((source, slot, entry["type"].clone())),
                None => appended.push((format!("{name}.types[{i}].type"), entry["type"].clone())),
            }
        }
        // Ticket 2697: a theme replaces the held document that declares it, as the store replaces its row, and a new theme
        // is a document of its own named as a new type is.
        let mut rethemed = vec![];
        for (i, theme) in crate::list(&change_set["themes"]).iter().enumerate() {
            match self.theme_source(crate::s(&theme["id"])) {
                Some(source) => rethemed.push((source, theme.clone())),
                None => appended.push((format!("{name}.themes[{i}].theme"), theme.clone())),
            }
        }
        // Ticket 2649: a setting catalogue revision rewrites the catalogue and ledger documents where the world holds
        // them, as the store rewrites their rows, and a carried migration is a document of its own named as a new type is.
        let mut revisions = vec![];
        for (i, entry) in crate::list(&change_set["catalogues"]).iter().enumerate() {
            let revision = self.catalogue_revision(entry)?;
            if let Some(migration) = &revision.carried { appended.push((format!("{name}.catalogues[{i}].migration"), migration.clone())); }
            revisions.push(revision);
        }
        // Decision use_revision_latest: a held revision the change set writes is a document of its own, and one it
        // drops leaves with its document, as the store writes and removes their rows.
        let (written, dropped) = change.trial.holds();
        appended.extend(written.iter().cloned());
        removed.extend(dropped.iter().cloned());
        // Check every new identity before editing any source or installing the accepted world.
        check_document_names(appended.iter().map(|(name, _)| name.as_str())).map_err(|e| e.json().to_string())?;
        for (offset, (source, _)) in appended.iter().enumerate() {
            if let Some(first) = self.checks_cache.source_position(source) {
                return Err(duplicate_document_name(source, first, self.documents.len() + offset).json().to_string());
            }
        }
        let revised = !crate::list(&change_set["types"]).is_empty() || !crate::list(&change_set["themes"]).is_empty() || !revisions.is_empty();
        let before = revised.then(|| self.documents.clone());
        for (source, slot, value) in retyped {
            let doc = &mut self.documents[self.checks_cache.document_position(&source)].1;
            match slot { Some(slot) => doc["types"][slot] = value, None => *doc = value }
        }
        for (source, value) in rethemed { self.documents[self.checks_cache.document_position(&source)].1 = value; }
        // The step's migration moves the held capsules' own values before the puts replace theirs, which stay as written,
        // as the trial checked them. Held stored values move with the trial's below.
        for revision in revisions {
            for (source, value) in [Some(revision.catalogue), revision.ledger].into_iter().flatten() {
                self.documents[self.checks_cache.document_position(&source)].1 = value;
            }
            for (_, doc) in &mut self.documents {
                let capsules: Vec<&mut Value> = match crate::s(&doc["schema"]) {
                    "capsuleer/capsule@1" => vec![doc],
                    "capsuleer/core@1" | "capsuleer/package@1" => doc["capsules"].as_array_mut().into_iter().flatten().collect(),
                    _ => vec![],
                };
                for capsule in capsules {
                    if let Some(values) = capsule.get_mut("values").and_then(Value::as_object_mut) { migrate_own_values(&revision.migration, values); }
                }
            }
        }
        for (source, edit) in &delta.edits {
            let doc = &mut self.documents[self.checks_cache.document_position(source)].1;
            edit.apply(doc);
            if let Some(value) = &edit.replacement {
                delta.capsule_sources.insert(crate::s(&value["id"]).into(), (source.clone(), None));
                delta.capsules.push((source.clone(), value.clone()));
            }
            let shifted = edit.slots.iter().find(|(_, value)| value.is_none()).map(|(&slot,_)| slot);
            if let Some(first) = shifted {
                for (i, capsule) in crate::list(&doc["capsules"]).iter().enumerate().skip(first) {
                    delta.capsules.push((format!("{source}.capsules[{i}]"), capsule.clone()));
                    delta.capsule_sources.insert(crate::s(&capsule["id"]).into(), (source.clone(), Some(i)));
                }
            }
            for (&slot, value) in &edit.slots {
                if let Some(value) = value {
                    let position = slot - edit.slots.range(..slot).filter(|(_,value)| value.is_none()).count();
                    if shifted.is_none_or(|first| position < first) {
                        delta.capsules.push((format!("{source}.capsules[{position}]"), value.clone()));
                        delta.capsule_sources.insert(crate::s(&value["id"]).into(), (source.clone(), Some(position)));
                    }
                }
            }
        }
        let mut positions: Vec<_> = removed.iter().map(|name| self.checks_cache.document_position(name)).collect();
        positions.sort_unstable();
        if let Some(&first) = positions.first() { delta.sources_from = first; }
        delta.removed_sources = removed;
        for position in positions.into_iter().rev() { self.documents.remove(position); }
        for (source, doc) in &appended {
            if doc["schema"] == "capsuleer/capsule@1" { delta.capsule(source, None, doc); }
        }
        self.documents.extend(appended);
        let revision = if let Some(before) = before {
            // A type revision changes what every capsule of the type inherits, which the incremental indexes don't
            // follow, so the held world becomes a full check of the saved documents, holding the trial's person state.
            // So does a setting catalogue revision (ticket 2649) and a theme (ticket 2697).
            let revision = change.trial.base_revision() + 1;
            // The documents hold the stored values the world was loaded with; values saved since, and this set's sets,
            // resets and migrated values, are the trial's. Each stored value document becomes the trial's value of that
            // source, or leaves with it, and each other trial value is a document named by its source, so the full
            // check holds every value the store's rows hold (ticket 2649).
            let mut values: Vec<Option<(&str, &Value)>> = change.trial.stored_values().map(Some).collect();
            let mut first: BTreeMap<&str, usize> = BTreeMap::new();
            for (i, value) in values.iter().enumerate().rev() { first.insert(value.unwrap().0, i); }
            self.documents.retain_mut(|(source, doc)| {
                if doc["schema"] != "capsuleer/setting-value@1" { return true; }
                let Some((_, value)) = first.remove(source.as_str()).and_then(|i| values[i].take()) else { return false };
                *doc = value.clone();
                true
            });
            // Two saved sets with one name can leave two values with one source; the second gets a name of this revision's.
            let mut names: BTreeSet<String> = self.documents.iter().map(|(source, _)| source.clone()).collect();
            for (i, value) in values.into_iter().enumerate() {
                let Some((source, value)) = value else { continue };
                let source = if names.contains(source) { format!("{name}.values[{i}]") } else { source.to_string() };
                names.insert(source.clone());
                self.documents.push((source, value.clone()));
            }
            let mut rebuilt = Self::assemble(self.schemas.clone(), self.documents.iter().cloned().map(Ok).collect(),
                Ok(self.schema_index.clone()), self.errors.clone());
            let report = rebuilt.check_documents(&[], revision);
            if !report.accepted() {
                self.documents = before;
                return Err(format!("the saved world's full check refused the accepted change set: {}",
                    report.refusals.iter().map(|d| d.json().to_string()).collect::<Vec<_>>().join("; ")));
            }
            rebuilt.checks_cache.index_sources(&rebuilt.documents);
            rebuilt.checks_cache.adopt_person_state(&change.trial);
            self.checks_cache = rebuilt.checks_cache;
            revision
        } else { self.checks_cache.advance(change.trial, &self.documents, &self.schemas, &delta) };
        self.owner = Arc::new(());
        Ok(revision)
    }
    /// Current named documents, for a host's full-check fallback or audit.
    pub fn world_documents(&self) -> Vec<(String, String)> { self.documents.iter().map(|(name,value)| (name.clone(),value.to_string())).collect() }
    /// The held document that declares a type and, for a type in a package or core document, its slot in that
    /// document's types; None for a type the world doesn't hold. A store writes a revised type there (ticket 2608).
    pub fn type_source(&self, id: &str) -> Option<(String, Option<usize>)> { self.checks_cache.type_source(id) }
    /// The held document that declares a theme, the last one when several do, as the world reads them; None for a theme
    /// the world doesn't hold. A store writes a saved theme there (ticket 2697).
    pub fn theme_source(&self, id: &str) -> Option<String> {
        self.documents.iter().rev().find(|(_, doc)| doc["schema"] == "capsuleer/theme@1" && crate::s(&doc["id"]) == id).map(|(name, _)| name.clone())
    }
    /// What saving one accepted `catalogues` entry writes, read from the held documents (ticket 2649): the setting
    /// catalogue's document with the added settings appended, the revised ones in their places and the new version; the
    /// ledger's with the added ids appended; and the step's migration, carried or held, whose map_value,
    /// retire_values and insert_item steps move held values. A store writes the same documents to its rows.
    pub fn catalogue_revision(&self, entry: &Value) -> Result<CatalogueRevision, String> {
        let from = crate::integer(&entry["replaces_version"]);
        let held = |tag: &str| self.documents.iter().find(|(_, doc)| doc["schema"] == tag && (tag != "capsuleer/setting-catalogue@1" || crate::integer(&doc["version"]) == from)).cloned();
        let (source, mut catalogue) = held("capsuleer/setting-catalogue@1").ok_or_else(|| format!("the world holds no setting catalogue at version {}", entry["replaces_version"]))?;
        // The checkers accept integer spellings such as 2.0; the document keeps the integer an image is checked against.
        catalogue["version"] = crate::integer(&entry["version"]).map_or_else(|| entry["version"].clone(), |v| serde_json::json!(v as u64));
        let mut ledger = held("capsuleer/setting-ledger@1");
        for def in crate::list(&entry["add"]) {
            if let Some(settings) = catalogue["settings"].as_array_mut() { settings.push(def.clone()); }
            if let Some(ids) = ledger.as_mut().and_then(|(_, l)| l["settings"].as_array_mut()) { ids.push(def["id"].clone()); }
        }
        for def in crate::list(&entry["revise"]) {
            if let Some(slot) = catalogue["settings"].as_array_mut().and_then(|all| all.iter_mut().find(|x| x["id"] == def["id"])) { *slot = def.clone(); }
        }
        let carried = entry.get("migration").filter(|m| m.is_object()).cloned();
        let migration = carried.clone().or_else(|| self.documents.iter().map(|(_, doc)| doc).find(|m| m["schema"] == "capsuleer/migration@1"
            && m["layer"] == "setting-catalogue" && crate::s(&m["subject"]).is_empty() && crate::integer(&m["from_version"]) == from).cloned())
            .unwrap_or(Value::Null);
        Ok(CatalogueRevision { catalogue: (source, catalogue), ledger, carried, migration })
    }
}

/// The documents a saved setting catalogue revision rewrites or adds, named by their held sources (ticket 2649).
#[derive(Clone, Debug, PartialEq)]
pub struct CatalogueRevision {
    pub catalogue: (String, Value),
    /// None when the world holds no ledger.
    pub ledger: Option<(String, Value)>,
    /// The entry's migration, stored as a document of its own; None when the world already holds the step's.
    pub carried: Option<Value>,
    /// The step's migration, carried or held.
    pub migration: Value,
}
/// What a setting catalogue step's migration does to one held value of a setting, in step order, as the checkers' trial
/// applies it (ticket 2625): None leaves it, Some(None) retires it, and Some(Some(v)) maps it to v (ticket 2649).
pub fn migrated_value(migration: &Value, setting: &str, value: &Value) -> Option<Option<Value>> {
    let mut moved = None;
    for step in crate::list(&migration["steps"]).iter().filter(|step| crate::s(&step["setting"]) == setting) {
        match crate::s(&step["op"]) {
            "retire_values" => return Some(None),
            "map_value" => {
                let current = moved.as_ref().unwrap_or(value);
                if let Some(to) = crate::list(&step["map"]).iter().find(|m| crate::canonical::json(&m["from"]) == crate::canonical::json(current)) {
                    moved = Some(to["to"].clone());
                }
            }
            // FAIL-0014: one item added to a list, so an edited list gains it too.
            "insert_item" => {
                let mut current = moved.clone().unwrap_or_else(|| value.clone());
                let item = crate::canonical::json(&step["item"]);
                if let Some(items) = step_list(&mut current, step).filter(|items| !items.iter().any(|x| crate::canonical::json(x) == item)) {
                    let after = step.get("after").map(crate::canonical::json);
                    let at = after.and_then(|after| items.iter().position(|x| crate::canonical::json(x) == after)).map_or(items.len(), |i| i + 1);
                    items.insert(at, step["item"].clone());
                    moved = Some(current);
                }
            }
            _ => {}
        }
    }
    moved.map(Some)
}
/// The list an insert_item step adds to in a held value: the value itself, or its field `list`; None when there is none.
pub fn step_list<'v>(value: &'v mut Value, step: &Value) -> Option<&'v mut Vec<Value>> {
    match step["list"].as_str() {
        Some(field) => value.get_mut(field)?.as_array_mut(),
        None => value.as_array_mut(),
    }
}
/// A capsule's own values after a step's migration; true when any moved.
pub fn migrate_own_values(migration: &Value, values: &mut serde_json::Map<String, Value>) -> bool {
    let moves: Vec<(String, Option<Value>)> = values.iter()
        .filter_map(|(setting, value)| migrated_value(migration, setting, value).map(|to| (setting.clone(), to))).collect();
    for (setting, to) in &moves {
        match to { Some(to) => { values.insert(setting.clone(), to.clone()); } None => { values.remove(setting); } }
    }
    !moves.is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Options, Session};
    /// FAIL-0014: an insert_item step adds its item after the first element equal to `after`, or at the end, to a held
    /// list, or the list in a held value's field; a list already holding the item, or a value with no such list, is left.
    #[test]
    fn an_insert_item_step_adds_its_item_to_an_edited_list_once() {
        let step = |after: Option<Value>| {
            let mut s = serde_json::json!({"op": "insert_item", "setting": "menu", "list": "items", "item": {"kind": "layouts"}});
            if let Some(after) = after { s["after"] = after; }
            serde_json::json!({"steps": [s]})
        };
        let (move_, close, layouts) = (serde_json::json!({"kind": "move"}), serde_json::json!({"kind": "close"}), serde_json::json!({"kind": "layouts"}));
        let held = serde_json::json!({"items": [close.clone(), move_.clone(), {"kind": "help"}]});
        assert_eq!(migrated_value(&step(Some(move_.clone())), "menu", &held),
            Some(Some(serde_json::json!({"items": [close.clone(), move_.clone(), layouts.clone(), {"kind": "help"}]}))));
        let appended = Some(Some(serde_json::json!({"items": [close.clone(), move_.clone(), {"kind": "help"}, layouts.clone()]})));
        assert_eq!(migrated_value(&step(Some(serde_json::json!({"kind": "gone"}))), "menu", &held), appended);
        assert_eq!(migrated_value(&step(None), "menu", &held), appended);
        let holding = serde_json::json!({"items": [layouts.clone(), close.clone()]});
        assert_eq!(migrated_value(&step(Some(close.clone())), "menu", &holding), None);
        assert_eq!(migrated_value(&step(None), "menu", &serde_json::json!({"rows": []})), None);
        assert_eq!(migrated_value(&step(None), "other", &held), None);
        // With no `list`, the held value is the list.
        let mut bare = step(None);
        bare["steps"][0].as_object_mut().unwrap().remove("list");
        assert_eq!(migrated_value(&bare, "menu", &serde_json::json!([close.clone()])), Some(Some(serde_json::json!([close, layouts]))));
    }
    /// Ticket 1142, done 1: a checksum-valid raw-v1 state must get a format refusal, never be decoded as deflate.
    /// Expected red before implementation: the current reader successfully restores this legacy state.
    #[test]
    fn legacy_raw_checkpoint_is_refused_with_a_format_message() {
        let mut session = Session::new(&Options::default());
        assert!(session.check_documents(&[], 0).accepted());
        let binding = session.state_binding(0);
        let mut legacy = b"CAPSTATE\x01".to_vec();
        binding.encode(&mut legacy);
        session.schema_index.encode(&mut legacy);
        session.schemas.encode(&mut legacy);
        session.documents.encode(&mut legacy);
        session.checks_cache.save(0, &mut legacy).unwrap();
        let digest = crate::canonical::sha256(&legacy);
        legacy.extend_from_slice(digest.as_bytes());
        let error = Session::restore_state(&legacy, &binding).err()
            .expect("raw-v1 checked state was accepted; bump the format before adding compression");
        assert!(error.contains("format"), "legacy state needs a clear format refusal: {error}");
    }

    /// Ticket 1142: repair the outer checksum so malformed/truncated streams and trailing data reach the decoder.
    /// This safety edge already passes for raw v1 and must keep passing after the codec changes.
    #[test]
    fn checksum_valid_malformed_streams_are_refused_without_panicking() {
        let mut session = Session::new(&Options::default());
        assert!(session.check_documents(&[], 0).accepted());
        let binding = session.state_binding(0);
        let bytes = session.save_state(0).unwrap();
        for case in ["invalid", "truncated", "trailing"] {
            let mut damaged = bytes[..bytes.len() - 64].to_vec();
            match case {
                "invalid" => damaged[9..].fill(0xff),
                "truncated" => { damaged.pop(); },
                _ => damaged.extend_from_slice(b"unexpected trailing state"),
            }
            let digest = crate::canonical::sha256(&damaged);
            damaged.extend_from_slice(digest.as_bytes());
            let result = std::panic::catch_unwind(|| Session::restore_state(&damaged, &binding));
            assert!(result.is_ok(), "{case} checkpoint panicked instead of refusing");
            assert!(result.unwrap().is_err(), "{case} checkpoint was accepted with a valid outer checksum");
        }
    }

    #[test]
    fn duplicate_document_names_in_checked_state_are_refused() {
        let mut session = Session::new(&Options::default());
        assert!(session.check_documents(&[], 0).accepted());
        let packages: Vec<_> = session.documents.iter().enumerate()
            .filter(|(_, (_, doc))| doc["schema"] == "capsuleer/package@1").map(|(i, _)| i).collect();
        let (first, second) = (packages[0], packages[1]);
        session.documents[first].0 = "duplicate-package.json".into();
        session.documents[second].0 = session.documents[first].0.clone();
        assert!(session.save_state(0).unwrap_err().contains("R_DOCUMENT_NAME"));
        // Forge a checksum-valid state past save's guard to exercise restore's own.
        let binding = session.state_binding(0);
        let bytes = session.write_state(0).unwrap();
        let error = Session::restore_state(&bytes, &binding).err().expect("duplicate saved names accepted");
        assert!(error.contains("R_DOCUMENT_NAME") && error.contains("duplicate-package.json"), "{error}");
        assert!(error.contains(&format!("positions {first} and {second}")), "{error}");
    }
    #[test]
    fn binding_changes_and_damaged_states_refuse_without_a_full_check() {
        let mut session = Session::new(&Options::default());
        assert!(session.save_state(0).is_err(), "unchecked state must not be saved");
        assert!(session.check_documents(&[], 0).accepted());
        let binding = session.state_binding(0);
        let bytes = session.save_state(0).unwrap();
        let restored = Session::restore_state(&bytes, &binding).unwrap();
        assert_eq!(restored.save_state(0).unwrap(), bytes);
        for (field, reason) in [("revision", "world revision"), ("schemas", "schema set"), ("catalogues", "catalogues"), ("compiler", "compiler version")] {
            let mut changed = binding.clone();
            match field { "revision" => changed.world_revision += 1, "schemas" => changed.schemas.push('x'), "catalogues" => changed.catalogues.push('x'), _ => changed.compiler.push('x') }
            assert!(Session::restore_state(&bytes, &changed).err().unwrap().contains(reason));
        }
        let catalogue = session.documents.iter_mut().find(|(_, v)| v["schema"] == "capsuleer/core@1").unwrap();
        catalogue.1["version"] = serde_json::json!(999);
        assert!(Session::restore_state(&bytes, &session.state_binding(0)).err().unwrap().contains("catalogues"));
        let mut session = restored;
        session.schemas.docs.get_mut("urn:capsuleer:capsule:1").unwrap()["description"] = Value::String("A changed installed schema.".into());
        assert!(Session::restore_state(&bytes, &session.state_binding(0)).err().unwrap().contains("schema set"));
        for truncated in [&bytes[..0], &bytes[..20], &bytes[..bytes.len()-1]] { assert!(Session::restore_state(truncated, &binding).is_err()); }
        let mut damaged = bytes.clone(); damaged[100] ^= 1;
        assert!(Session::restore_state(&damaged, &binding).err().unwrap().contains("checksum"));
    }
    /// Ticket 2748: a saved and restored state keeps the catalogue's action table, and a format-3 state, saved before
    /// the table existed, is refused rather than restored without it.
    #[test]
    fn checked_state_keeps_the_action_table_and_refuses_format_3() {
        let mut session = Session::new(&Options::default());
        assert!(session.check_documents(&[], 0).accepted());
        let actions = Some(["focus", "hide", "move", "press", "rename", "reset", "set", "show"].map(String::from).to_vec());
        assert_eq!(session.checks_cache.held_ids("action"), actions);
        let binding = session.state_binding(0);
        let bytes = session.save_state(0).unwrap();
        assert_eq!(&bytes[..9], b"CAPSTATE\x06");
        let restored = Session::restore_state(&bytes, &binding).unwrap();
        assert_eq!(restored.checks_cache.held_ids("action"), actions);
        let mut old = bytes[..bytes.len() - 64].to_vec();
        old[8] = 3;
        let digest = crate::canonical::sha256(&old);
        old.extend_from_slice(digest.as_bytes());
        let error = Session::restore_state(&old, &binding).err().expect("a format-3 checked state was restored");
        assert!(error.contains("format"), "{error}");
    }
}

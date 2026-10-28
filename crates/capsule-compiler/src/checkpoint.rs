// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007
//! Host-owned checked state. The checksum detects damaged storage; it is not authentication.
use serde_json::Value;
use std::{collections::{BTreeMap, BTreeSet, HashMap}, hash::Hash, sync::Arc};

pub(crate) trait Codec: Sized {
    fn encode(&self, out: &mut Vec<u8>);
    fn decode(input: &mut Reader<'_>) -> Result<Self, String>;
}
pub(crate) struct Reader<'a>(pub(crate) &'a [u8]);
impl<'a> Reader<'a> {
    pub(crate) fn take(&mut self, count: usize) -> Result<&'a [u8], String> {
        if count > self.0.len() { return Err("truncated checked state".into()); }
        let (head, tail) = self.0.split_at(count); self.0 = tail; Ok(head)
    }
    fn count(&mut self) -> Result<usize, String> {
        let count = usize::decode(self)?;
        if count > self.0.len() { return Err("invalid checked-state length".into()); }
        Ok(count)
    }
}
macro_rules! checkpoint_struct {
    ($name:ident { $($field:ident),* $(,)? }) => {
        impl crate::checkpoint::Codec for $name {
            fn encode(&self, out: &mut Vec<u8>) { $(crate::checkpoint::Codec::encode(&self.$field, out);)* }
            fn decode(input: &mut crate::checkpoint::Reader<'_>) -> Result<Self, String> {
                Ok(Self { $($field: crate::checkpoint::Codec::decode(input)?,)* })
            }
        }
    };
}
macro_rules! integer_codec {
    ($($ty:ty),*) => { $(impl Codec for $ty {
        fn encode(&self, out: &mut Vec<u8>) { out.extend_from_slice(&(*self as u64).to_le_bytes()); }
        fn decode(input: &mut Reader<'_>) -> Result<Self, String> {
            Self::try_from(u64::from_le_bytes(input.take(8)?.try_into().unwrap())).map_err(|_| "checked-state integer overflow".into())
        }
    })* };
}
integer_codec!(u64, u32, usize);
impl Codec for bool {
    fn encode(&self, out: &mut Vec<u8>) { out.push(u8::from(*self)); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { match input.take(1)?[0] { 0 => Ok(false), 1 => Ok(true), _ => Err("invalid checked-state flag".into()) } }
}
impl Codec for String {
    fn encode(&self, out: &mut Vec<u8>) { self.len().encode(out); out.extend_from_slice(self.as_bytes()); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { let n = input.count()?; String::from_utf8(input.take(n)?.to_vec()).map_err(|_| "invalid checked-state UTF-8".into()) }
}
impl Codec for &'static str {
    fn encode(&self, out: &mut Vec<u8>) { self.to_string().encode(out); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> {
        // Only table and confidentiality node tags are archived. Never leak an
        // arbitrary restored string to manufacture a static lifetime.
        Ok(match String::decode(input)?.as_str() {
            "setting" => "setting", "unit" => "unit", "type" => "type", "op" => "op", "trigger" => "trigger",
            "event" => "event", "effect" => "effect", "error" => "error", "capsule" => "capsule", "renderer" => "renderer",
            "log level" => "log level", "port" => "port", "pc" => "pc", "decision" => "decision", "term" => "term", "state" => "state",
            _ => return Err("unknown checked-state tag".into()),
        })
    }
}
impl Codec for Value {
    fn encode(&self, out: &mut Vec<u8>) {
        let start = out.len(); 0usize.encode(out);
        serde_json::to_writer(&mut *out, self).expect("JSON value serialises");
        let size = (out.len() - start - 8) as u64;
        out[start..start + 8].copy_from_slice(&size.to_le_bytes());
    }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { let n = input.count()?; serde_json::from_slice(input.take(n)?).map_err(|e| format!("invalid checked-state JSON: {e}")) }
}
impl<T: Codec> Codec for Vec<T> {
    fn encode(&self, out: &mut Vec<u8>) { self.len().encode(out); for v in self { v.encode(out); } }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { let n = input.count()?; (0..n).map(|_| T::decode(input)).collect() }
}
impl<T: Codec> Codec for Option<T> {
    fn encode(&self, out: &mut Vec<u8>) { self.is_some().encode(out); if let Some(v) = self { v.encode(out); } }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { if bool::decode(input)? { Ok(Some(T::decode(input)?)) } else { Ok(None) } }
}
impl<T: Codec> Codec for Arc<T> {
    fn encode(&self, out: &mut Vec<u8>) { (**self).encode(out); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { Ok(Arc::new(T::decode(input)?)) }
}
impl<T: Codec + Ord> Codec for BTreeSet<T> {
    fn encode(&self, out: &mut Vec<u8>) { self.len().encode(out); for v in self { v.encode(out); } }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { Ok(Vec::<T>::decode(input)?.into_iter().collect()) }
}
impl<K: Codec + Ord, V: Codec> Codec for BTreeMap<K, V> {
    fn encode(&self, out: &mut Vec<u8>) { self.len().encode(out); for (k,v) in self { k.encode(out); v.encode(out); } }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { let n = input.count()?; (0..n).map(|_| Ok((K::decode(input)?, V::decode(input)?))).collect() }
}
impl<K: Codec + Ord + Eq + Hash, V: Codec> Codec for HashMap<K, V> {
    fn encode(&self, out: &mut Vec<u8>) { let ordered: BTreeMap<_,_> = self.iter().collect(); ordered.len().encode(out); for (k,v) in ordered { k.encode(out); v.encode(out); } }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { Ok(BTreeMap::<K,V>::decode(input)?.into_iter().collect()) }
}
impl<A: Codec, B: Codec> Codec for (A, B) {
    fn encode(&self, out: &mut Vec<u8>) { self.0.encode(out); self.1.encode(out); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { Ok((A::decode(input)?, B::decode(input)?)) }
}
impl<A: Codec, B: Codec, C: Codec> Codec for (A, B, C) {
    fn encode(&self, out: &mut Vec<u8>) { self.0.encode(out); self.1.encode(out); self.2.encode(out); }
    fn decode(input: &mut Reader<'_>) -> Result<Self, String> { Ok((A::decode(input)?, B::decode(input)?, C::decode(input)?)) }
}
impl Codec for crate::Diagnostic {
    fn encode(&self, _: &mut Vec<u8>) { unreachable!("only accepted checked state is saved"); }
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

pub(crate) fn compiler() -> String {
    use std::sync::OnceLock;
    static HASH: OnceLock<String> = OnceLock::new();
    HASH.get_or_init(|| {
        let sources: &[&[u8]] = &[
            include_bytes!("lib.rs"), include_bytes!("checkpoint.rs"), include_bytes!("resolve.rs"), include_bytes!("schema.rs"),
            include_bytes!("types.rs"), include_bytes!("logic.rs"), include_bytes!("text.rs"), include_bytes!("incremental.rs"),
            include_bytes!("evolution.rs"), include_bytes!("policy.rs"), include_bytes!("acceptance.rs"), include_bytes!("confidentiality.rs"),
            include_bytes!("emit.rs"), include_bytes!("canonical.rs"), include_bytes!("pattern.rs"), include_bytes!("matrix.rs"),
            include_bytes!("../Cargo.toml"), include_bytes!("../../../Cargo.lock"),
        ];
        let mut bytes = env!("CARGO_PKG_VERSION").as_bytes().to_vec();
        for source in sources { bytes.extend_from_slice(&crate::canonical::sha256(source).into_bytes()); }
        crate::canonical::sha256(&bytes)
    }).clone()
}

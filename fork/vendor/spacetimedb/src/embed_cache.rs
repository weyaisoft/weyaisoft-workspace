//! Content-addressed caching layer for embeddings and reranking.
//!
//! ## Why content-addressing?
//!
//! The DeepInfra embedding API is non-deterministic: the same text sent twice
//! can return slightly different vectors (floating-point noise from GPU
//! parallelism). Once a vector is stored in a `#[index(vector)]` column the
//! search space is fixed, so we want **every embed call for identical text to
//! return the same vector** — killing both the non-determinism and the HTTP
//! cost for text that was already embedded.
//!
//! [`EmbedCache`] is a trait rather than a concrete type so the caller chooses
//! the backing store (e.g. a SpacetimeDB table, an in-memory `HashMap`, or a
//! cross-request persistent store). This keeps the caching layer entirely at
//! the bindings level — no system-table or schema changes required.
//!
//! ## Cache key scheme
//!
//! Version 2 keys hash length-framed exact UTF-8 request text, model and endpoint.
//! Embedding keys also include the optional dimensions and output normalization.
//! Whitespace is significant because providers receive the original text.
//! Domain tags separate embedding, model-only reranking and provider reranking.
//!
//! Existing version 1 entries become cache misses; they are never reinterpreted
//! or deleted here. Storage owners retain responsibility for tenant isolation,
//! entry/byte quotas and retirement of unreachable old entries. Credentials and
//! timeouts are not output identity and are not included in keys.
//!
//! ## Usage
//!
//! ```no_run
//! # use spacetimedb::{procedure, ProcedureContext};
//! # use spacetimedb::embed::{EmbedConfig};
//! # use spacetimedb::embed_cache::{embed_cached, EmbedCache, EmbedKey};
//! # use std::collections::HashMap;
//! struct InMemoryCache(HashMap<EmbedKey, Vec<f32>>);
//! impl EmbedCache for InMemoryCache {
//!     fn get(&self, key: &EmbedKey) -> Option<Vec<f32>> {
//!         self.0.get(key).cloned()
//!     }
//!     fn put(&mut self, key: EmbedKey, vec: Vec<f32>) {
//!         self.0.insert(key, vec);
//!     }
//! }
//!
//! #[procedure]
//! fn ingest(ctx: &mut ProcedureContext, api_key: String, texts: Vec<String>) {
//!     let cfg = EmbedConfig::deepinfra(api_key);
//!     let mut cache = InMemoryCache(HashMap::new());
//!     let text_refs: Vec<&str> = texts.iter().map(String::as_str).collect();
//!     let vectors = embed_cached(&ctx.http, &mut cache, &text_refs, &cfg)
//!         .expect("embedding failed");
//!     // identical texts reuse cached vectors; misses are batched in one HTTP call.
//!     let _ = vectors;
//! }
//! ```

use crate::embed::{embed_many, EmbedConfig, EmbedError};
use crate::http::HttpClient;
use sha2::{Digest, Sha256};

/// A content-addressed key for an embedding.
///
/// Constructed via [`EmbedKey::for_text`]. Equality and hashing are over the
/// raw 32-byte SHA-256 digest so `HashMap<EmbedKey, Vec<f32>>` works out of the
/// box.
///
/// The byte content is stable across Rust toolchain versions — SHA-256 is a
/// deterministic standard, not a per-process RNG-seeded hash.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct EmbedKey([u8; 32]);

impl EmbedKey {
    /// Compute the cache key for `text` embedded with `cfg`.
    ///
    /// Version 2 identifies the exact request and output normalization profile.
    pub fn for_text(text: &str, cfg: &EmbedConfig) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(b"fork.embed-cache/v2\0");
        for value in [text, cfg.model.as_str(), cfg.url.as_str()] {
            hash_field(&mut hasher, value);
        }
        match cfg.dimensions {
            None => hasher.update([0]),
            Some(dims) => {
                hasher.update([1]);
                hasher.update(dims.to_le_bytes());
            }
        }
        hasher.update([u8::from(cfg.normalize)]);
        EmbedKey(hasher.finalize().into())
    }

    /// Return the underlying 32-byte digest.
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

impl core::fmt::Display for EmbedKey {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        for b in &self.0 {
            write!(f, "{b:02x}")?;
        }
        Ok(())
    }
}

fn hash_field(hasher: &mut Sha256, text: &str) {
    hasher.update((text.len() as u64).to_le_bytes());
    hasher.update(text.as_bytes());
}

// ---------------------------------------------------------------------------
// Engine-owned cache contract (CAT-028): scoped keys, policy and integrity.
// ---------------------------------------------------------------------------

/// Who an engine-owned cache entry belongs to, and which model produced it.
///
/// `tenant` isolates entries between consumers: a request never hits another
/// tenant's entry. `model_revision` is the operator-declared revision of the
/// weights behind the configured model (a provider model *name* does not attest
/// immutable weights); changing it makes every earlier entry a miss.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CacheScope<'a> {
    pub tenant: [u8; 32],
    pub model_revision: &'a str,
}

impl EmbedKey {
    /// Version 3 key: the v2 exact request identity, bound to a tenant and a
    /// declared model revision. Its domain cannot collide with v2 keys.
    pub fn scoped(text: &str, cfg: &EmbedConfig, scope: &CacheScope<'_>) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(b"fork.embed-cache/v3\0");
        hasher.update(scope.tenant);
        for value in [scope.model_revision, text, cfg.model.as_str(), cfg.url.as_str()] {
            hash_field(&mut hasher, value);
        }
        match cfg.dimensions {
            None => hasher.update([0]),
            Some(dims) => {
                hasher.update([1]);
                hasher.update(dims.to_le_bytes());
            }
        }
        hasher.update([u8::from(cfg.normalize)]);
        EmbedKey(hasher.finalize().into())
    }

    /// Rebuild a key from its stored 32-byte digest.
    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        EmbedKey(bytes)
    }
}

impl RerankKey {
    /// Version 3 key: the v2 provider-aware (query, document, model, URL)
    /// identity, bound to a tenant and a declared model revision.
    pub fn scoped(query: &str, doc: &str, cfg: &crate::rerank::RerankConfig, scope: &CacheScope<'_>) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(b"fork.rerank-cache/v3\0");
        hasher.update(scope.tenant);
        for value in [scope.model_revision, query, doc, cfg.model.as_str(), cfg.url.as_str()] {
            hash_field(&mut hasher, value);
        }
        Self::from_digest(hasher.finalize())
    }

    /// Rebuild a key from its stored 32-byte digest.
    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        RerankKey(bytes)
    }
}

/// Bytes charged per entry besides its payload: the encoded entry row (hex key
/// and tenant, created time, payload framing, digest), the encoded recency row
/// (hex key, tenant, LRU position, last use) and the keys of their four indexes.
/// The qualification guest asserts these fit within the charge. Per-index row
/// references and storage page overhead are not counted, so quotas bound the
/// logical bytes of the cache, not the host's physical allocation.
pub const ENGINE_CACHE_ENTRY_OVERHEAD_BYTES: u64 = 512;

/// Bytes charged to the quotas for one entry holding `width` `f32` values
/// (the table's vector width for embeddings, 1 for a rerank score). The charge
/// depends only on the table, so a damaged stored field cannot skew accounting.
pub const fn engine_cache_entry_bytes(width: u32) -> u64 {
    ENGINE_CACHE_ENTRY_OVERHEAD_BYTES + 4 * width as u64
}

/// Declared bounds of an engine-owned embedding or rerank cache.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EngineCachePolicy {
    /// Entries across all tenants.
    pub max_entries: u32,
    /// Charged bytes across all tenants.
    pub max_bytes: u64,
    /// Entries of one tenant.
    pub max_tenant_entries: u32,
    /// Charged bytes of one tenant.
    pub max_tenant_bytes: u64,
    /// Entries older than this are never served and are swept.
    pub ttl_micros: u64,
    /// Upper bound on entries one admission may evict (bounded work per call).
    pub max_evictions_per_admission: u32,
    /// A hit rewrites its recency row at most once per interval. At 0 (the macro
    /// default) every hit rewrites it. Every cached call also writes the stats row.
    pub touch_interval_micros: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EngineCachePolicyError {
    ZeroLimit,
    TenantExceedsGlobal,
    /// One entry of this width exceeds the per-tenant byte quota.
    EntryExceedsTenantBytes,
}

impl EngineCachePolicy {
    /// Check the bounds for entries of `width` values.
    pub fn validate(&self, width: u32) -> Result<(), EngineCachePolicyError> {
        if self.max_entries == 0
            || self.max_bytes == 0
            || self.max_tenant_entries == 0
            || self.max_tenant_bytes == 0
            || self.ttl_micros == 0
            || self.max_evictions_per_admission == 0
            || width == 0
        {
            return Err(EngineCachePolicyError::ZeroLimit);
        }
        if self.max_tenant_entries > self.max_entries || self.max_tenant_bytes > self.max_bytes {
            return Err(EngineCachePolicyError::TenantExceedsGlobal);
        }
        if engine_cache_entry_bytes(width) > self.max_tenant_bytes {
            return Err(EngineCachePolicyError::EntryExceedsTenantBytes);
        }
        Ok(())
    }
}

/// Integrity digest of a stored entry: its key, owning tenant, creation time
/// and payload. An entry altered in any of these, truncated or copied under
/// another key is detected on read.
pub fn engine_cache_entry_digest(key: &[u8; 32], tenant: &[u8; 32], created_at: u64, payload: &[f32]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(b"fork.engine-cache/entry/v2\0");
    hasher.update(key);
    hasher.update(tenant);
    hasher.update(created_at.to_le_bytes());
    hasher.update((payload.len() as u64).to_le_bytes());
    for value in payload {
        hasher.update(value.to_le_bytes());
    }
    hasher.finalize().into()
}

/// A composable embedding cache. Implementations decide the backing store.
///
/// The cache is keyed on [`EmbedKey`] (a stable SHA-256 digest of exact
/// text and the output configuration). The only contract is:
///
/// - [`get`](EmbedCache::get) returns `Some(vec)` if and only if the vector was
///   previously stored with [`put`](EmbedCache::put) for the same key.
/// - [`put`](EmbedCache::put) makes the vector retrievable for that key in all
///   subsequent [`get`](EmbedCache::get) calls within the same invocation (and,
///   for persistent implementations, across invocations).
///
/// Implementations are responsible for thread-safety (a `&mut self` receiver
/// means the cache is not shared across concurrent calls without external
/// synchronisation).
pub trait EmbedCache {
    /// Look up a cached vector by key. Returns `None` on a cache miss.
    fn get(&self, key: &EmbedKey) -> Option<Vec<f32>>;

    /// Store a vector for the given key. Subsequent `get` calls with the same
    /// key must return this vector.
    fn put(&mut self, key: EmbedKey, vec: Vec<f32>);
}

/// Embed `texts`, serving hits from `cache` and batching misses into a single
/// [`embed_many`] HTTP call.
///
/// ## Behaviour
///
/// 1. Hash each text to an [`EmbedKey`].
/// 2. Split texts into hits (cached) and misses (need embedding).
/// 3. If there are any misses, call [`embed_many`] **once** with only the miss
///    texts.
/// 4. Store each new (key, vector) pair in `cache` via
///    [`EmbedCache::put`].
/// 5. Return vectors in the **original input order**.
///
/// ## Guarantees
///
/// - Identical text and output configuration always returns the same
///   vector once it is in the cache, killing DeepInfra's non-determinism for
///   repeated calls.
/// - The HTTP cost scales with novel (un-cached) text only.
/// - Input order is preserved even when hits and misses are interleaved.
/// - An empty `texts` slice returns an empty `Vec` without any network call or
///   cache lookup.
///
/// ## Phase contract
///
/// Must be called from a [`procedure`](crate::procedure) or
/// [`handler`](crate::http::handler). Never call from a reducer.
pub fn embed_cached(
    http: &HttpClient,
    cache: &mut dyn EmbedCache,
    texts: &[&str],
    cfg: &EmbedConfig,
) -> Result<Vec<Vec<f32>>, EmbedError> {
    if texts.is_empty() {
        return Ok(Vec::new());
    }

    crate::embed::validate_request(cfg, texts)?;

    // 1. Compute keys and classify each text as hit or miss.
    let keys: Vec<EmbedKey> = texts.iter().map(|t| EmbedKey::for_text(t, cfg)).collect();
    let cached: Vec<Option<Vec<f32>>> = keys.iter().map(|k| cache.get(k)).collect();

    // 2. Collect miss indices and their texts.
    let miss_indices: Vec<usize> = cached
        .iter()
        .enumerate()
        .filter_map(|(i, v)| if v.is_none() { Some(i) } else { None })
        .collect();

    // 3. One HTTP call for all misses.
    let miss_vecs: Vec<Vec<f32>> = if miss_indices.is_empty() {
        Vec::new()
    } else {
        let miss_texts: Vec<&str> = miss_indices.iter().map(|&i| texts[i]).collect();
        embed_many(http, cfg, &miss_texts)?
    };

    // 4. Store new vectors in the cache.
    for (miss_pos, &orig_idx) in miss_indices.iter().enumerate() {
        let vec = miss_vecs[miss_pos].clone();
        cache.put(keys[orig_idx], vec);
    }

    Ok(merge_cached(cached, miss_vecs))
}

// Both providers validate the complete miss count before any cache writes.
fn merge_cached<T>(cached: Vec<Option<T>>, misses: Vec<T>) -> Vec<T> {
    let mut misses = misses.into_iter();
    cached
        .into_iter()
        .map(|hit| hit.unwrap_or_else(|| misses.next().expect("validated miss count")))
        .collect()
}

// ---------------------------------------------------------------------------
// RerankCache — optional caching layer for cross-encoder scores.
// ---------------------------------------------------------------------------
//
// This is cheap to include: same trait shape as EmbedCache, different key type.
// The key covers (query, doc, model) so repeated query×doc pairs are free.

/// A content-addressed key for a reranking score pair (query × document).
///
/// Constructed via [`RerankKey::new`]. Equality and hashing are over the
/// raw 32-byte SHA-256 digest.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct RerankKey([u8; 32]);

impl RerankKey {
    /// Version 2 model-only key. Use `for_request` when caching provider results.
    /// This domain cannot collide with the provider-aware constructor's domain.
    pub fn new(query: &str, doc: &str, model: &str) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(b"fork.rerank-cache/model/v2\0");
        for value in [query, doc, model] {
            hash_field(&mut hasher, value);
        }
        Self::from_digest(hasher.finalize())
    }

    /// Version 2 provider-aware key over exact query/document bytes and profile.
    pub fn for_request(query: &str, doc: &str, cfg: &crate::rerank::RerankConfig) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(b"fork.rerank-cache/provider/v2\0");
        for value in [query, doc, cfg.model.as_str(), cfg.url.as_str()] {
            hash_field(&mut hasher, value);
        }
        Self::from_digest(hasher.finalize())
    }

    fn from_digest(digest: impl AsRef<[u8]>) -> Self {
        let mut bytes = [0u8; 32];
        bytes.copy_from_slice(digest.as_ref());
        RerankKey(bytes)
    }

    /// Return the underlying 32-byte digest.
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

impl core::fmt::Display for RerankKey {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        for b in &self.0 {
            write!(f, "{b:02x}")?;
        }
        Ok(())
    }
}

/// A composable reranking score cache. Mirrors [`EmbedCache`] for scores.
///
/// Keyed on [`RerankKey`] (a stable SHA-256 digest of exact query + doc +
/// output profile). Implementations choose the backing store — a `HashMap<RerankKey,
/// f32>`, a persistent SpacetimeDB table row, etc.
pub trait RerankCache {
    /// Look up a cached score. Returns `None` on a cache miss.
    fn get(&self, key: &RerankKey) -> Option<f32>;

    /// Store a score for the given key.
    fn put(&mut self, key: RerankKey, score: f32);
}

/// Score each document in `docs` against `query`, serving hits from `cache`
/// and calling [`crate::rerank::rerank`] for misses (as one batch).
///
/// Same partial-hit / input-order guarantees as [`embed_cached`].
///
/// ## Phase contract
///
/// Must be called from a [`procedure`](crate::procedure) or
/// [`handler`](crate::http::handler). Never call from a reducer.
pub fn rerank_cached(
    http: &HttpClient,
    cache: &mut dyn RerankCache,
    query: &str,
    docs: &[&str],
    cfg: &crate::rerank::RerankConfig,
) -> Result<Vec<f32>, crate::rerank::RerankError> {
    if docs.is_empty() {
        return Ok(Vec::new());
    }

    crate::rerank::validate_request(query, docs)?;

    let keys: Vec<RerankKey> = docs.iter().map(|d| RerankKey::for_request(query, d, cfg)).collect();
    let cached: Vec<Option<f32>> = keys.iter().map(|k| cache.get(k)).collect();

    let miss_indices: Vec<usize> = cached
        .iter()
        .enumerate()
        .filter_map(|(i, v)| if v.is_none() { Some(i) } else { None })
        .collect();

    let miss_scores: Vec<f32> = if miss_indices.is_empty() {
        Vec::new()
    } else {
        let miss_docs: Vec<&str> = miss_indices.iter().map(|&i| docs[i]).collect();
        crate::rerank::rerank(http, query, &miss_docs, cfg)?
    };

    for (miss_pos, &orig_idx) in miss_indices.iter().enumerate() {
        cache.put(keys[orig_idx], miss_scores[miss_pos]);
    }

    Ok(merge_cached(cached, miss_scores))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::embed::EmbedConfig;
    use std::collections::HashMap;

    // ---------------------------------------------------------------------------
    // Engine-owned cache contract (CAT-028)
    // ---------------------------------------------------------------------------

    fn scope(tenant: u8, revision: &str) -> CacheScope<'_> {
        CacheScope {
            tenant: [tenant; 32],
            model_revision: revision,
        }
    }

    #[test]
    fn scoped_embed_key_separates_tenant_revision_and_profile() {
        let cfg = EmbedConfig::deepinfra("sk-test");
        let base = EmbedKey::scoped("x", &cfg, &scope(1, "r1"));
        assert_eq!(base, EmbedKey::scoped("x", &cfg, &scope(1, "r1")));
        assert_ne!(base, EmbedKey::scoped("x", &cfg, &scope(2, "r1")));
        assert_ne!(base, EmbedKey::scoped("x", &cfg, &scope(1, "r2")));
        assert_ne!(
            base,
            EmbedKey::scoped("x", &cfg.clone().with_model("m2"), &scope(1, "r1"))
        );
        assert_ne!(
            base,
            EmbedKey::scoped("x", &cfg.clone().with_url("https://b"), &scope(1, "r1"))
        );
        assert_ne!(
            base,
            EmbedKey::scoped("x", &cfg.clone().with_dimensions(None), &scope(1, "r1"))
        );
        let mut flipped = cfg.clone();
        flipped.normalize = !cfg.normalize;
        assert_ne!(base, EmbedKey::scoped("x", &flipped, &scope(1, "r1")));
        // Framing: the revision and the text cannot trade bytes.
        assert_ne!(
            EmbedKey::scoped("bc", &cfg, &scope(1, "a")),
            EmbedKey::scoped("c", &cfg, &scope(1, "ab"))
        );
        // v3 never equals the unscoped v2 key.
        assert_ne!(base, EmbedKey::for_text("x", &cfg));
    }

    #[test]
    fn scoped_rerank_key_separates_tenant_revision_pair_and_profile() {
        let cfg = crate::rerank::RerankConfig::deepinfra("sk-test");
        let base = RerankKey::scoped("q", "d", &cfg, &scope(1, "r1"));
        assert_eq!(base, RerankKey::scoped("q", "d", &cfg, &scope(1, "r1")));
        assert_ne!(base, RerankKey::scoped("q", "d", &cfg, &scope(2, "r1")));
        assert_ne!(base, RerankKey::scoped("q", "d", &cfg, &scope(1, "r2")));
        assert_ne!(base, RerankKey::scoped("d", "q", &cfg, &scope(1, "r1")));
        assert_ne!(
            base,
            RerankKey::scoped("q", "d", &cfg.clone().with_model("m2"), &scope(1, "r1"))
        );
        assert_ne!(
            base,
            RerankKey::scoped("q", "d", &cfg.clone().with_url("https://b"), &scope(1, "r1"))
        );
        assert_ne!(base, RerankKey::for_request("q", "d", &cfg));
    }

    #[test]
    fn entry_digest_binds_every_field() {
        let base = engine_cache_entry_digest(&[1; 32], &[2; 32], 3, &[0.5, 0.25]);
        assert_ne!(base, engine_cache_entry_digest(&[9; 32], &[2; 32], 3, &[0.5, 0.25]));
        assert_ne!(base, engine_cache_entry_digest(&[1; 32], &[9; 32], 3, &[0.5, 0.25]));
        assert_ne!(base, engine_cache_entry_digest(&[1; 32], &[2; 32], 4, &[0.5, 0.25]));
        assert_ne!(base, engine_cache_entry_digest(&[1; 32], &[2; 32], 3, &[0.5]));
        assert_ne!(base, engine_cache_entry_digest(&[1; 32], &[2; 32], 3, &[0.5, 0.26]));
    }

    #[test]
    fn policy_validation() {
        let policy = EngineCachePolicy {
            max_entries: 10,
            max_bytes: 10 * engine_cache_entry_bytes(8),
            max_tenant_entries: 5,
            max_tenant_bytes: 5 * engine_cache_entry_bytes(8),
            ttl_micros: 1,
            max_evictions_per_admission: 1,
            touch_interval_micros: 0,
        };
        assert_eq!(policy.validate(8), Ok(()));
        assert_eq!(policy.validate(0), Err(EngineCachePolicyError::ZeroLimit));
        assert_eq!(
            policy.validate(4096),
            Err(EngineCachePolicyError::EntryExceedsTenantBytes)
        );
        let wide = EngineCachePolicy {
            max_tenant_entries: 11,
            ..policy
        };
        assert_eq!(wide.validate(8), Err(EngineCachePolicyError::TenantExceedsGlobal));
    }

    // ---------------------------------------------------------------------------
    // EmbedKey tests
    // ---------------------------------------------------------------------------

    // The same text + config always produces the same key (deterministic).
    #[test]
    fn embed_key_is_deterministic() {
        let cfg = EmbedConfig::deepinfra("sk-test");
        let k1 = EmbedKey::for_text("hello world", &cfg);
        let k2 = EmbedKey::for_text("hello world", &cfg);
        assert_eq!(k1, k2);
    }

    #[test]
    fn embed_key_preserves_all_submitted_whitespace() {
        let cfg = EmbedConfig::deepinfra("sk-test");
        let texts = [
            "hello world",
            "hello  world",
            "hello\tworld",
            "  hello world  ",
            "hello\n world",
            "",
            " ",
            "\r",
            "\u{a0}",
        ];
        for (i, text) in texts.iter().enumerate() {
            for other in &texts[i + 1..] {
                assert_ne!(EmbedKey::for_text(text, &cfg), EmbedKey::for_text(other, &cfg));
            }
        }
    }

    #[test]
    fn embedding_profile_and_framing_are_unambiguous() {
        let cfg = EmbedConfig::deepinfra("sk-test").with_model("c");
        let mut changed = cfg.clone();
        changed.normalize = !cfg.normalize;
        assert_ne!(EmbedKey::for_text("x", &cfg), EmbedKey::for_text("x", &changed));
        assert_ne!(
            EmbedKey::for_text("a|b", &cfg),
            EmbedKey::for_text("a", &cfg.clone().with_model("b|c"))
        );
        assert_ne!(
            EmbedKey::for_text("x", &cfg.clone().with_dimensions(None)),
            EmbedKey::for_text("x", &cfg.clone().with_dimensions(Some(0)))
        );
        let mut legacy = Sha256::new();
        legacy.update(format!("x|{}|{}|1536", cfg.model, cfg.url).as_bytes());
        assert_ne!(
            EmbedKey::for_text("x", &cfg).as_bytes().as_slice(),
            &legacy.finalize()[..]
        );
    }

    // Different texts produce different keys (collision-avoidance sanity check).
    #[test]
    fn embed_key_differs_for_different_text() {
        let cfg = EmbedConfig::deepinfra("sk-test");
        let k1 = EmbedKey::for_text("hello world", &cfg);
        let k2 = EmbedKey::for_text("goodbye world", &cfg);
        assert_ne!(k1, k2);
    }

    // Different models produce different keys even for identical text.
    #[test]
    fn embed_key_differs_for_different_model() {
        let cfg1 = EmbedConfig::deepinfra("sk-test").with_model("model-A");
        let cfg2 = EmbedConfig::deepinfra("sk-test").with_model("model-B");
        let k1 = EmbedKey::for_text("hello", &cfg1);
        let k2 = EmbedKey::for_text("hello", &cfg2);
        assert_ne!(k1, k2);
    }

    // Different dimensions produce different keys.
    #[test]
    fn embed_key_differs_for_different_dims() {
        let cfg1 = EmbedConfig::deepinfra("sk-test").with_dimensions(Some(768));
        let cfg2 = EmbedConfig::deepinfra("sk-test").with_dimensions(Some(1536));
        let k1 = EmbedKey::for_text("hello", &cfg1);
        let k2 = EmbedKey::for_text("hello", &cfg2);
        assert_ne!(k1, k2);
    }

    #[test]
    fn embed_key_differs_for_different_provider_url() {
        let cfg1 = EmbedConfig::deepinfra("sk-test").with_url("https://provider.example/v1/embeddings");
        let cfg2 = EmbedConfig::deepinfra("sk-test").with_url("http://127.0.0.1:18081/v1/embeddings");
        assert_ne!(EmbedKey::for_text("hello", &cfg1), EmbedKey::for_text("hello", &cfg2));
    }

    // Display is hex-encoded SHA-256 (64 chars).
    #[test]
    fn embed_key_display_is_hex() {
        let cfg = EmbedConfig::deepinfra("sk-test");
        let k = EmbedKey::for_text("hello", &cfg);
        let s = k.to_string();
        assert_eq!(s.len(), 64, "SHA-256 hex is 64 chars, got: {s}");
        assert!(s.chars().all(|c| c.is_ascii_hexdigit()), "expected hex chars: {s}");
    }

    // ---------------------------------------------------------------------------
    // EmbedCache / embed_cached tests (with an in-memory cache implementation)
    // ---------------------------------------------------------------------------

    struct MapCache(HashMap<EmbedKey, Vec<f32>>);

    impl EmbedCache for MapCache {
        fn get(&self, key: &EmbedKey) -> Option<Vec<f32>> {
            self.0.get(key).cloned()
        }
        fn put(&mut self, key: EmbedKey, vec: Vec<f32>) {
            self.0.insert(key, vec);
        }
    }

    // A cache hit returns the stored vector without any HTTP call.
    // We pre-populate the cache and verify the output matches.
    #[test]
    fn cache_hit_returns_stored_vector() {
        let cfg = EmbedConfig::deepinfra("sk-test");
        let mut cache = MapCache(HashMap::new());
        let stored = vec![1.0f32, 2.0, 3.0];
        let key = EmbedKey::for_text("hello", &cfg);
        cache.put(key, stored.clone());

        // Retrieve via the cache directly — embed_cached would normally call
        // embed_many for misses but since this is a hit it must skip HTTP.
        let hit = cache.get(&key);
        assert_eq!(hit, Some(stored), "cached vector must be returned verbatim");
    }

    // Partial hit: two texts, one cached, one not.  Verify that the miss key
    // is distinct from the hit key (i.e. the partial-miss path is reachable).
    #[test]
    fn partial_hit_has_distinct_miss_key() {
        let cfg = EmbedConfig::deepinfra("sk-test");
        let k_hello = EmbedKey::for_text("hello", &cfg);
        let k_world = EmbedKey::for_text("world", &cfg);
        // Keys must be different (if not, every partial-hit test would be vacuous).
        assert_ne!(k_hello, k_world);

        let mut cache = MapCache(HashMap::new());
        cache.put(k_hello, vec![0.1, 0.2]);
        // k_world is a miss.
        assert!(cache.get(&k_world).is_none());
        assert!(cache.get(&k_hello).is_some());
    }

    // Input order is preserved: keys computed for [a, b, c] are in [a, b, c]
    // order regardless of which are hits/misses.
    #[test]
    fn embed_key_order_matches_input_order() {
        let cfg = EmbedConfig::deepinfra("sk-test");
        let texts = ["alpha", "beta", "gamma"];
        let keys: Vec<EmbedKey> = texts.iter().map(|t| EmbedKey::for_text(t, &cfg)).collect();
        // All keys must be distinct.
        assert_ne!(keys[0], keys[1]);
        assert_ne!(keys[1], keys[2]);
        assert_ne!(keys[0], keys[2]);
        // Key order matches text order.
        assert_eq!(keys[0], EmbedKey::for_text("alpha", &cfg));
        assert_eq!(keys[1], EmbedKey::for_text("beta", &cfg));
        assert_eq!(keys[2], EmbedKey::for_text("gamma", &cfg));
    }

    // ---------------------------------------------------------------------------
    // RerankKey tests
    // ---------------------------------------------------------------------------

    // Same (query, doc, model) → same key.
    #[test]
    fn rerank_key_is_deterministic() {
        let k1 = RerankKey::new("find me", "this document", "Qwen/Qwen3-Reranker-8B");
        let k2 = RerankKey::new("find me", "this document", "Qwen/Qwen3-Reranker-8B");
        assert_eq!(k1, k2);
    }

    // Swapping query and doc should produce different keys.
    #[test]
    fn rerank_key_query_doc_not_commutative() {
        let k1 = RerankKey::new("A", "B", "model");
        let k2 = RerankKey::new("B", "A", "model");
        assert_ne!(k1, k2);
    }

    // Different docs → different keys for the same query.
    #[test]
    fn rerank_key_differs_for_different_doc() {
        let k1 = RerankKey::new("query", "doc one", "model");
        let k2 = RerankKey::new("query", "doc two", "model");
        assert_ne!(k1, k2);
    }

    #[test]
    fn rerank_key_preserves_whitespace_and_field_boundaries() {
        assert_ne!(
            RerankKey::new("find  me", "this\tdoc", "model"),
            RerankKey::new("find me", "this doc", "model")
        );
        assert_ne!(RerankKey::new("a\0b", "c", "m"), RerankKey::new("a", "b\0c", "m"));
        let cfg = crate::rerank::RerankConfig::deepinfra("key")
            .with_model("m")
            .with_url("");
        assert_ne!(RerankKey::new("q", "d", "m"), RerankKey::for_request("q", "d", &cfg));
        let mut legacy = Sha256::new();
        legacy.update(b"q\0d\0m");
        assert_ne!(
            RerankKey::new("q", "d", "m").as_bytes().as_slice(),
            &legacy.finalize()[..]
        );
    }

    #[test]
    fn rerank_key_differs_for_different_provider_url() {
        let cfg1 = crate::rerank::RerankConfig::deepinfra("sk-test").with_url("https://provider.example/rerank");
        let cfg2 = crate::rerank::RerankConfig::deepinfra("sk-test").with_url("http://127.0.0.1:18081/rerank");
        assert_ne!(
            RerankKey::for_request("query", "doc", &cfg1),
            RerankKey::for_request("query", "doc", &cfg2)
        );
    }

    #[test]
    fn actual_cache_hit_and_empty_paths_do_not_request_http() {
        let cfg = EmbedConfig::deepinfra("not-used").with_dimensions(Some(2));
        let mut cache = MapCache(HashMap::new());
        cache.put(EmbedKey::for_text("a", &cfg), vec![1.0, 0.0]);
        cache.put(EmbedKey::for_text("b", &cfg), vec![0.0, 1.0]);
        let http = HttpClient {};
        assert_eq!(
            embed_cached(&http, &mut cache, &["b", "a", "b"], &cfg).unwrap(),
            vec![vec![0.0, 1.0], vec![1.0, 0.0], vec![0.0, 1.0]]
        );
        assert!(embed_cached(&http, &mut cache, &[], &cfg).unwrap().is_empty());
        let before = cache.0.clone();
        assert!(embed_cached(&http, &mut cache, &vec!["a"; 1025], &cfg).is_err());
        assert_eq!(cache.0, before);
    }
    #[test]
    fn failed_miss_does_not_mutate_existing_cache() {
        let cfg = EmbedConfig::deepinfra("unused")
            .with_url("invalid\nuri")
            .with_dimensions(Some(2));
        let mut cache = MapCache(HashMap::new());
        cache.put(EmbedKey::for_text("cached", &cfg), vec![1.0, 0.0]);
        let before = cache.0.clone();
        // The real request builder rejects this URI before reaching the host.
        assert!(embed_cached(&HttpClient {}, &mut cache, &["new", "cached", "another"], &cfg).is_err());
        assert_eq!(cache.0, before);
    }

    #[test]
    fn interleaved_hits_and_misses_keep_input_order() {
        assert_eq!(
            merge_cached(vec![None, Some(20), None, Some(40), None], vec![10, 30, 50]),
            vec![10, 20, 30, 40, 50]
        );
        assert_eq!(merge_cached(vec![None, None], vec![10, 20]), vec![10, 20]);
        assert_eq!(merge_cached(vec![Some(10), Some(20)], vec![]), vec![10, 20]);
        assert!(merge_cached::<i32>(vec![], vec![]).is_empty());
    }

    struct ScoreCache(HashMap<RerankKey, f32>);
    impl RerankCache for ScoreCache {
        fn get(&self, key: &RerankKey) -> Option<f32> {
            self.0.get(key).copied()
        }
        fn put(&mut self, key: RerankKey, score: f32) {
            self.0.insert(key, score);
        }
    }

    #[test]
    fn rerank_cache_actual_hits_empty_and_failed_miss() {
        let cfg = crate::rerank::RerankConfig::deepinfra("unused").with_url("invalid\nuri");
        let mut cache = ScoreCache(HashMap::new());
        cache.put(RerankKey::for_request("q", "a", &cfg), 0.25);
        cache.put(RerankKey::for_request("q", "b", &cfg), 0.75);
        assert_eq!(
            rerank_cached(&HttpClient {}, &mut cache, "q", &["b", "a", "b"], &cfg).unwrap(),
            vec![0.75, 0.25, 0.75]
        );
        assert!(rerank_cached(&HttpClient {}, &mut cache, "q", &[], &cfg)
            .unwrap()
            .is_empty());
        let before = cache.0.clone();
        assert!(rerank_cached(&HttpClient {}, &mut cache, "q", &["new", "a", "another"], &cfg).is_err());
        assert_eq!(cache.0, before);
    }
}

//! Native cross-encoder reranking for modules — `rerank(query, docs) -> Vec<f32>`.
//!
//! A thin client over the DeepInfra `Qwen/Qwen3-Reranker-8B` inference endpoint
//! (or any compatible cross-encoder that accepts
//! `POST /v1/inference/{model}` with `{"queries":[…],"documents":[…]}` and
//! returns `{"scores":[…]}`).
//!
//! Reranking is complementary to [`crate::embed`]: retrieve a candidate pool
//! with vector search, then call `rerank` to score each candidate against the
//! query; sort descending and take the top-k. This two-stage pipeline keeps the
//! ANN search cheap while letting a heavier cross-encoder sharpen precision.
//!
//! Because outgoing HTTP is only permitted **outside a transaction**, `rerank`
//! must be called from a [`procedure`](crate::procedure) (via `ctx.http`), never
//! from a reducer.
//!
//! ```no_run
//! # use spacetimedb::{procedure, ProcedureContext};
//! # use spacetimedb::rerank::{rerank, RerankConfig};
//! #[procedure]
//! fn score_candidates(ctx: &mut ProcedureContext, api_key: String, query: String, docs: Vec<String>) {
//!     let cfg = RerankConfig::deepinfra(api_key);
//!     let doc_refs: Vec<&str> = docs.iter().map(String::as_str).collect();
//!     let scores = rerank(&ctx.http, &query, &doc_refs, &cfg).expect("rerank failed");
//!     // `scores[i]` is the relevance of `docs[i]` to `query`.
//!     // Sort descending to get the best candidates first.
//!     let _ = scores;
//! }
//! ```
//!
//! ## Latency ceiling
//!
//! Each call attaches an explicit request timeout (see [`RerankConfig::timeout`],
//! default ~10 s). The host applies a default of **30 s** and clamps any requested
//! timeout to a hard maximum of **180 s**. Keep batches small (≈ 1–32 docs) and
//! have the caller retry.
//!
//! ## Trust boundary
//!
//! [`RerankConfig::url`] is **trusted input**: the configured `api_key` is sent
//! as a `Authorization: Bearer` header to exactly that URL. Point it only at an
//! endpoint you trust with that key — a hostile URL receives the bearer token.
//! The host's HTTP layer blocks private/internal addresses (SSRF), but not
//! arbitrary public hosts. Prefer sourcing the key from host configuration / a
//! secret rather than a literal in module code, and never log `api_key` or a
//! fully-rendered request.

use crate::http::{Error as HttpError, HttpClient, Timeout};
use spacetimedb_lib::TimeDuration;
use std::time::Duration;

/// Default per-request timeout attached to reranking calls.
///
/// Chosen to sit comfortably under the host's 180 s clamp while still
/// tolerating a cold model or a large batch. The host applies its own 30 s
/// default when no timeout is set; we set one explicitly so a slow/cold
/// endpoint fails fast rather than tying the procedure up for the full host
/// default. The adapter retains a 10 s default; embedding has a separate 30 s
/// ceiling for the measured embedding workload.
const DEFAULT_RERANK_TIMEOUT: Duration = Duration::from_secs(10);

const MAX_BATCH_DOCUMENTS: usize = 1024;
const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;

/// Configuration for a cross-encoder reranking endpoint.
///
/// Build with [`RerankConfig::deepinfra`] for the canonical default
/// (`Qwen/Qwen3-Reranker-8B` on DeepInfra), or construct directly to point at
/// any compatible provider.
#[derive(Clone)]
pub struct RerankConfig {
    /// Full URL of the reranking endpoint.
    ///
    /// **Trusted input.** [`api_key`](Self::api_key) is sent as an
    /// `Authorization: Bearer` header to exactly this URL, so a hostile value
    /// exfiltrates the key. Set it only to an endpoint you trust with the key.
    ///
    /// For DeepInfra the pattern is
    /// `https://api.deepinfra.com/v1/inference/{model}`.
    pub url: String,
    /// Model identifier — embedded in the default DeepInfra URL.
    pub model: String,
    /// Bearer token sent as `Authorization: Bearer <api_key>` to [`url`](Self::url).
    ///
    /// Treat as a secret: never log it, and prefer sourcing it from host
    /// configuration / a secret over embedding a literal in module code.
    pub api_key: String,
    /// Per-request timeout attached via the [`Timeout`] extension.
    ///
    /// The host clamps this to its hard maximum of 180 s. Defaults to
    /// ~10 s (see [`DEFAULT_RERANK_TIMEOUT`]).
    pub timeout: Duration,
    /// The endpoint's request/response format.
    pub wire: RerankWire,
    /// Optional multi-query endpoint of a rerank sidecar (`.../rerank/groups`):
    /// `{"groups":[{"query":q,"documents":[..]}]}` -> `{"groups":[{"scores":[..]}]}`.
    /// When set, [`rerank_groups`] scores every group in one request (one GPU pass
    /// on the sidecar); otherwise it sends one [`rerank`] request per group.
    pub groups_url: Option<String>,
}

/// A reranking endpoint's wire format.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RerankWire {
    /// DeepInfra inference: `{"queries":[q],"documents":[..]}` → `{"scores":[..]}`
    /// in document order.
    DeepInfra,
    /// llama.cpp `llama-server --rerank` (`/rerank`): `{"query":q,"documents":[..]}` →
    /// `{"results":[{"index":i,"relevance_score":s},..]}` in any order. No key
    /// is sent when [`RerankConfig::api_key`] is empty.
    LlamaCpp,
}

/// Manual `Debug` that redacts [`RerankConfig::api_key`] so the bearer token
/// never reaches a log via `{:?}` / `{:#?}`. All other fields are printed
/// verbatim.
impl core::fmt::Debug for RerankConfig {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.debug_struct("RerankConfig")
            .field("url", &self.url)
            .field("model", &self.model)
            .field("api_key", &"<redacted>")
            .field("timeout", &self.timeout)
            .field("wire", &self.wire)
            .field("groups_url", &self.groups_url)
            .finish()
    }
}

impl RerankConfig {
    /// Canonical default: DeepInfra `Qwen/Qwen3-Reranker-8B`.
    ///
    /// Endpoint: `https://api.deepinfra.com/v1/inference/Qwen%2FQwen3-Reranker-8B`
    pub fn deepinfra(api_key: impl Into<String>) -> Self {
        let model = "Qwen/Qwen3-Reranker-8B".to_owned();
        // DeepInfra /v1/inference endpoints use the URL-encoded model name as
        // the path segment (slash → %2F). We encode it once here so callers
        // never have to think about it.
        let url = format!("https://api.deepinfra.com/v1/inference/{}", url_encode_model(&model));
        Self {
            url,
            model,
            api_key: api_key.into(),
            timeout: DEFAULT_RERANK_TIMEOUT,
            wire: RerankWire::DeepInfra,
            groups_url: None,
        }
    }

    /// A local llama.cpp reranker (`llama-server --rerank`), e.g.
    /// `http://127.0.0.1:18081/rerank` behind the host's local-model sidecar
    /// allowance. No key is sent.
    pub fn local(url: impl Into<String>) -> Self {
        Self {
            url: url.into(),
            model: "Qwen/Qwen3-Reranker-8B".to_owned(),
            api_key: String::new(),
            timeout: DEFAULT_RERANK_TIMEOUT,
            wire: RerankWire::LlamaCpp,
            groups_url: None,
        }
    }

    /// The prefix-shared rerank sidecar (`tools/rerank-sidecar`) at `base`, e.g.
    /// `http://127.0.0.1:18189`: `/rerank` for single queries (llama.cpp wire)
    /// and `/rerank/groups` for several queries in one request. No key is sent.
    pub fn sidecar(base: &str) -> Self {
        let base = base.trim_end_matches('/');
        Self {
            groups_url: Some(format!("{base}/rerank/groups")),
            ..Self::local(format!("{base}/rerank"))
        }
    }

    /// Set (or clear) the multi-query endpoint used by [`rerank_groups`].
    pub fn with_groups_url(mut self, url: Option<String>) -> Self {
        self.groups_url = url;
        self
    }

    /// Override the wire format.
    pub fn with_wire(mut self, wire: RerankWire) -> Self {
        self.wire = wire;
        self
    }

    /// Override the per-request timeout. The host clamps this to 180 s.
    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    /// Override the endpoint URL (for a non-DeepInfra compatible provider).
    pub fn with_url(mut self, url: impl Into<String>) -> Self {
        self.url = url.into();
        self
    }

    /// Override the model identifier (only affects Debug output when using a
    /// custom URL; the model is already baked into the default DeepInfra URL).
    pub fn with_model(mut self, model: impl Into<String>) -> Self {
        self.model = model.into();
        self
    }
}

/// URL-encode a model name for use in a path segment.
///
/// DeepInfra inference URLs embed the model identifier as the last path
/// component. The only character that appears in canonical model names and
/// requires escaping is `/` (organisation / model separator). We replace it
/// with `%2F`; everything else is alphanumeric, `-`, or `.`, which are all
/// safe in a path segment.
fn url_encode_model(model: &str) -> String {
    model.replace('/', "%2F")
}

/// An error from a reranking call.
#[derive(Clone, Debug)]
pub enum RerankError {
    /// Transport failure (connection/DNS/timeout).
    Http(String),
    /// The endpoint returned a non-200 status. Carries the code and a
    /// (truncated) body for diagnostics.
    Status(u16, String),
    /// The response body could not be parsed as the expected JSON shape.
    Decode(String),
    /// The endpoint returned a different number of scores than input documents.
    CountMismatch { expected: usize, got: usize },
}

impl core::fmt::Display for RerankError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            RerankError::Http(msg) => write!(f, "rerank HTTP request failed: {msg}"),
            RerankError::Status(code, body) => {
                write!(f, "rerank endpoint returned status {code}: {body}")
            }
            RerankError::Decode(msg) => write!(f, "rerank response decode failed: {msg}"),
            RerankError::CountMismatch { expected, got } => {
                write!(f, "rerank endpoint returned {got} scores for {expected} documents")
            }
        }
    }
}

impl std::error::Error for RerankError {}

impl From<HttpError> for RerankError {
    fn from(err: HttpError) -> Self {
        RerankError::Http(err.to_string())
    }
}

/// Score each document in `docs` against `query`.
///
/// Returns one `f32` relevance score per document, in the **same order** as
/// the input slice. Higher scores indicate higher relevance. An empty `docs`
/// slice yields an empty result without a network call.
/// Batches are limited to 1,024 documents and 8 MiB of query/document bytes
/// and serialized request bytes. Invalid batches return no partial scores.
///
/// ## Hardening
///
/// - Scores are validated: any non-finite value (`NaN`, `Inf`) is rejected as
///   [`RerankError::Decode`] rather than silently poisoning downstream sorting.
/// - The response order is validated by count: if the endpoint returns a
///   different number of scores than documents, the call fails with
///   [`RerankError::CountMismatch`].
/// - The DeepInfra inference endpoint returns scores aligned to the document
///   input order (no index field, unlike embeddings), so no reordering is
///   needed; the count check is the order defence.
///
/// ## Phase contract
///
/// Must be called from a [`procedure`](crate::procedure) or
/// [`handler`](crate::http::handler) where `ctx.http` is available. Never call
/// from a reducer (outgoing HTTP is forbidden in a transaction).
pub fn rerank(http: &HttpClient, query: &str, docs: &[&str], cfg: &RerankConfig) -> Result<Vec<f32>, RerankError> {
    if docs.is_empty() {
        return Ok(Vec::new());
    }

    validate_request(query, docs)?;

    // One query, many documents — the endpoint returns one score per document.
    let payload = match cfg.wire {
        // {"queries": ["<query>"], "documents": ["<doc1>", ...]}
        RerankWire::DeepInfra => serde_json::json!({ "queries": [query], "documents": docs }),
        // {"query": "<query>", "documents": ["<doc1>", ...]}
        RerankWire::LlamaCpp => serde_json::json!({ "query": query, "documents": docs }),
    };
    let body = serde_json::to_vec(&payload).map_err(|e| RerankError::Decode(e.to_string()))?;
    if body.len() > MAX_BODY_BYTES {
        return Err(RerankError::Decode("rerank request exceeds 8 MiB".to_owned()));
    }

    let timeout = Timeout::from(TimeDuration::from(cfg.timeout));
    let mut builder = ::http::Request::builder()
        .method(::http::Method::POST)
        .uri(&cfg.url)
        .header("Content-Type", "application/json");
    if !(cfg.wire == RerankWire::LlamaCpp && cfg.api_key.is_empty()) {
        builder = builder.header("Authorization", format!("Bearer {}", cfg.api_key));
    }
    let request = builder
        .extension(timeout)
        .body(body)
        .map_err(|e| RerankError::Http(e.to_string()))?;

    let response = http.send(request)?;
    let (parts, resp_body) = response.into_parts();
    let status = parts.status.as_u16();
    let text = resp_body.into_string_lossy();
    if status != 200 {
        return Err(RerankError::Status(status, truncate_for_error(&text)));
    }

    match cfg.wire {
        RerankWire::DeepInfra => decode_response(&text, docs.len()),
        RerankWire::LlamaCpp => decode_llama_response(&text, docs.len()),
    }
}

/// Score several `(query, documents)` groups.
///
/// Returns one score vector per group, each in its documents' input order. With
/// [`RerankConfig::groups_url`] set, all groups go to the sidecar in one request
/// (the same per-group limits apply to every group and to the whole request);
/// otherwise each non-empty group is scored with [`rerank`]. Empty groups score
/// to empty vectors without a network call.
///
/// Same phase contract as [`rerank`]: procedures and HTTP handlers only.
pub fn rerank_groups(http: &HttpClient, groups: &[(&str, Vec<&str>)], cfg: &RerankConfig) -> Result<Vec<Vec<f32>>, RerankError> {
    let Some(url) = cfg.groups_url.as_deref() else {
        return groups.iter().map(|(query, docs)| rerank(http, query, docs, cfg)).collect();
    };
    let live: Vec<usize> = (0..groups.len()).filter(|&g| !groups[g].1.is_empty()).collect();
    if live.is_empty() {
        return Ok(vec![Vec::new(); groups.len()]);
    }
    let mut total = 0usize;
    for &g in &live {
        validate_request(groups[g].0, &groups[g].1)?;
        total += groups[g].1.len();
    }
    if total > MAX_BATCH_DOCUMENTS {
        return Err(RerankError::Decode("rerank batch exceeds 1024 documents".to_owned()));
    }
    let payload = serde_json::json!({
        "groups": live.iter().map(|&g| serde_json::json!({ "query": groups[g].0, "documents": groups[g].1 })).collect::<Vec<_>>()
    });
    let body = serde_json::to_vec(&payload).map_err(|e| RerankError::Decode(e.to_string()))?;
    if body.len() > MAX_BODY_BYTES {
        return Err(RerankError::Decode("rerank request exceeds 8 MiB".to_owned()));
    }
    let mut builder = ::http::Request::builder()
        .method(::http::Method::POST)
        .uri(url)
        .header("Content-Type", "application/json");
    if !cfg.api_key.is_empty() {
        builder = builder.header("Authorization", format!("Bearer {}", cfg.api_key));
    }
    let request = builder
        .extension(Timeout::from(TimeDuration::from(cfg.timeout)))
        .body(body)
        .map_err(|e| RerankError::Http(e.to_string()))?;
    let response = http.send(request)?;
    let (parts, resp_body) = response.into_parts();
    let status = parts.status.as_u16();
    let text = resp_body.into_string_lossy();
    if status != 200 {
        return Err(RerankError::Status(status, truncate_for_error(&text)));
    }
    let expected: Vec<usize> = live.iter().map(|&g| groups[g].1.len()).collect();
    let scored = decode_groups_response(&text, &expected)?;
    let mut out = vec![Vec::new(); groups.len()];
    for (&g, scores) in live.iter().zip(scored) {
        out[g] = scores;
    }
    Ok(out)
}

/// Decode `{"groups":[{"scores":[..]},..]}`: one group per request group, each
/// with exactly its documents' count of finite scores, in document order.
fn decode_groups_response(text: &str, expected: &[usize]) -> Result<Vec<Vec<f32>>, RerankError> {
    if text.len() > MAX_BODY_BYTES {
        return Err(RerankError::Decode("rerank response exceeds batch limits".to_owned()));
    }
    let json: serde_json::Value = serde_json::from_str(text).map_err(|e| RerankError::Decode(e.to_string()))?;
    let groups = json
        .get("groups")
        .and_then(|g| g.as_array())
        .ok_or_else(|| RerankError::Decode("response has no `groups` array".to_owned()))?;
    if groups.len() != expected.len() {
        return Err(RerankError::Decode(format!("{} groups for {} requested", groups.len(), expected.len())));
    }
    groups
        .iter()
        .zip(expected)
        .enumerate()
        .map(|(g, (group, &want))| {
            let scores = group
                .get("scores")
                .and_then(|s| s.as_array())
                .ok_or_else(|| RerankError::Decode(format!("group {g} has no `scores` array")))?;
            if scores.len() != want {
                return Err(RerankError::CountMismatch { expected: want, got: scores.len() });
            }
            scores
                .iter()
                .enumerate()
                .map(|(i, s)| match s.as_f64() {
                    Some(v) if v.is_finite() && (v as f32).is_finite() => Ok(v as f32),
                    _ => Err(RerankError::Decode(format!("group {g} score {i} is not a finite number"))),
                })
                .collect()
        })
        .collect()
}

/// Decode `{"results":[{"index":i,"relevance_score":s},..]}` into document order.
/// Every document must be scored exactly once, with a finite score.
fn decode_llama_response(text: &str, expected: usize) -> Result<Vec<f32>, RerankError> {
    if text.len() > MAX_BODY_BYTES || expected > MAX_BATCH_DOCUMENTS {
        return Err(RerankError::Decode("rerank response exceeds batch limits".to_owned()));
    }
    let json: serde_json::Value = serde_json::from_str(text).map_err(|e| RerankError::Decode(e.to_string()))?;
    let results = json
        .get("results")
        .and_then(|r| r.as_array())
        .ok_or_else(|| RerankError::Decode("response has no `results` array".to_owned()))?;
    if results.len() != expected {
        return Err(RerankError::CountMismatch { expected, got: results.len() });
    }
    let mut out: Vec<Option<f32>> = vec![None; expected];
    for (i, item) in results.iter().enumerate() {
        let index = item
            .get("index")
            .and_then(|x| x.as_u64())
            .ok_or_else(|| RerankError::Decode(format!("result {i} has no index")))? as usize;
        let score = item
            .get("relevance_score")
            .and_then(|x| x.as_f64())
            .ok_or_else(|| RerankError::Decode(format!("result {i} has no relevance_score")))? as f32;
        if !score.is_finite() {
            return Err(RerankError::Decode(format!("result {i} score is not finite")));
        }
        match out.get_mut(index) {
            Some(slot @ None) => *slot = Some(score),
            Some(Some(_)) => return Err(RerankError::Decode(format!("document {index} scored twice"))),
            None => return Err(RerankError::Decode(format!("result index {index} out of range"))),
        }
    }
    Ok(out.into_iter().map(|s| s.expect("every index filled: count matched and no duplicates")).collect())
}

pub(crate) fn validate_request(query: &str, docs: &[&str]) -> Result<(), RerankError> {
    if docs.len() > MAX_BATCH_DOCUMENTS {
        return Err(RerankError::Decode("rerank batch exceeds 1024 documents".to_owned()));
    }
    let bytes = docs.iter().try_fold(query.len(), |sum, doc| sum.checked_add(doc.len()));
    if bytes.is_none_or(|bytes| bytes > MAX_BODY_BYTES) {
        return Err(RerankError::Decode("rerank input exceeds 8 MiB".to_owned()));
    }
    Ok(())
}

fn decode_response(text: &str, expected: usize) -> Result<Vec<f32>, RerankError> {
    if text.len() > MAX_BODY_BYTES || expected > MAX_BATCH_DOCUMENTS {
        return Err(RerankError::Decode("rerank response exceeds batch limits".to_owned()));
    }
    let json: serde_json::Value = serde_json::from_str(text).map_err(|e| RerankError::Decode(e.to_string()))?;

    // Response shape: {"scores": [f64, f64, ...], ...}
    let scores_arr = json
        .get("scores")
        .and_then(|s| s.as_array())
        .ok_or_else(|| RerankError::Decode("response has no `scores` array".to_owned()))?;

    if scores_arr.len() != expected {
        return Err(RerankError::CountMismatch {
            expected,
            got: scores_arr.len(),
        });
    }

    // Validate and collect. Non-finite values are rejected (same guard as
    // embed.rs `decode_embedding`) so a bad response is never silently
    // passed to the caller's sort.
    let mut out = Vec::with_capacity(scores_arr.len());
    for (i, v) in scores_arr.iter().enumerate() {
        let f = v
            .as_f64()
            .ok_or_else(|| RerankError::Decode(format!("score element {i} is not a number")))?;
        let score = f as f32;
        if !score.is_finite() {
            return Err(RerankError::Decode(format!("score element {i} is not finite")));
        }
        out.push(score);
    }

    Ok(out)
}

/// Trim an error body so a failed-status message stays log-friendly.
fn truncate_for_error(body: &str) -> String {
    const MAX: usize = 512;
    if body.len() <= MAX {
        body.to_owned()
    } else {
        let mut end = MAX;
        while !body.is_char_boundary(end) {
            end -= 1;
        }
        format!("{}…", &body[..end])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sidecar_config_targets_both_endpoints_without_a_key() {
        let cfg = RerankConfig::sidecar("http://127.0.0.1:18189/");
        assert_eq!(cfg.url, "http://127.0.0.1:18189/rerank");
        assert_eq!(cfg.groups_url.as_deref(), Some("http://127.0.0.1:18189/rerank/groups"));
        assert_eq!(cfg.wire, RerankWire::LlamaCpp);
        assert!(cfg.api_key.is_empty());
        assert_eq!(RerankConfig::local("http://x/rerank").groups_url, None);
    }

    #[test]
    fn groups_response_decodes_in_group_and_document_order() {
        let text = json!({"groups": [{"scores": [0.9, 0.1]}, {"scores": [0.5]}]}).to_string();
        let out = decode_groups_response(&text, &[2, 1]).unwrap();
        assert_eq!(out, vec![vec![0.9, 0.1], vec![0.5]]);
    }

    #[test]
    fn groups_response_rejects_wrong_counts_and_bad_scores() {
        let two = json!({"groups": [{"scores": [0.9, 0.1]}]}).to_string();
        assert!(decode_groups_response(&two, &[2, 1]).is_err(), "missing group");
        assert!(matches!(
            decode_groups_response(&two, &[3]),
            Err(RerankError::CountMismatch { expected: 3, got: 2 })
        ));
        let bad = json!({"groups": [{"scores": [0.9, "x"]}]}).to_string();
        assert!(decode_groups_response(&bad, &[2]).is_err(), "non-numeric score");
        assert!(decode_groups_response("{}", &[1]).is_err(), "no groups array");
    }

    #[test]
    fn llama_results_come_back_in_document_order() {
        let text = json!({"model": "m", "results": [
            {"index": 1, "relevance_score": 0.2},
            {"index": 0, "relevance_score": 0.9},
            {"index": 2, "relevance_score": -1.5}
        ]})
        .to_string();
        assert_eq!(decode_llama_response(&text, 3).unwrap(), vec![0.9, 0.2, -1.5]);
    }

    #[test]
    fn llama_results_reject_bad_shapes() {
        let dup = json!({"results": [{"index": 0, "relevance_score": 0.1}, {"index": 0, "relevance_score": 0.2}]}).to_string();
        assert!(decode_llama_response(&dup, 2).is_err());
        let range = json!({"results": [{"index": 5, "relevance_score": 0.1}]}).to_string();
        assert!(decode_llama_response(&range, 1).is_err());
        let count = json!({"results": [{"index": 0, "relevance_score": 0.1}]}).to_string();
        assert!(matches!(decode_llama_response(&count, 2), Err(RerankError::CountMismatch { .. })));
        let missing = json!({"scores": [0.1]}).to_string();
        assert!(decode_llama_response(&missing, 1).is_err());
    }

    #[test]
    fn local_config_uses_the_llama_wire_without_a_key() {
        let cfg = RerankConfig::local("http://127.0.0.1:18081/rerank");
        assert_eq!(cfg.wire, RerankWire::LlamaCpp);
        assert!(cfg.api_key.is_empty());
        assert_eq!(RerankConfig::deepinfra("k").wire, RerankWire::DeepInfra);
    }

    // Config carries an explicit timeout and the builder lets a caller
    // override it.
    #[test]
    fn config_has_explicit_timeout() {
        let cfg = RerankConfig::deepinfra("sk-test");
        assert_eq!(cfg.timeout, DEFAULT_RERANK_TIMEOUT);
        assert!(cfg.timeout <= Duration::from_secs(180));

        let cfg = cfg.with_timeout(Duration::from_secs(5));
        assert_eq!(cfg.timeout, Duration::from_secs(5));
    }

    // The api_key must never leak into Debug output.
    #[test]
    fn debug_redacts_api_key() {
        let cfg = RerankConfig::deepinfra("sk-super-secret").with_url("https://example.invalid/rerank");
        let rendered = format!("{cfg:?}");
        assert!(
            !rendered.contains("sk-super-secret"),
            "Debug output leaked the api_key: {rendered}"
        );
        assert!(rendered.contains("<redacted>"), "expected redaction marker: {rendered}");
        assert!(rendered.contains("https://example.invalid/rerank"));
        let pretty = format!("{cfg:#?}");
        assert!(!pretty.contains("sk-super-secret"), "pretty Debug leaked the api_key");
    }

    #[test]
    fn decode_scores_accepts_numbers() {
        assert_eq!(
            decode_response(r#"{"scores":[0.5,-1,2,0]}"#, 4).unwrap(),
            vec![0.5, -1.0, 2.0, 0.0]
        );
    }

    #[test]
    fn grouped_scores_reject_f32_overflow_and_preserve_finite_values() {
        for value in [1e100, -1e100] {
            let text = json!({"groups":[{"scores":[0.5,value]}]}).to_string();
            assert!(
                matches!(decode_groups_response(&text, &[2]), Err(RerankError::Decode(_))),
                "accepted overflowing score {value}"
            );
        }
        let values = vec![f32::MAX, -f32::MAX, 0.5, -1.0, 0.0];
        let text = json!({"groups":[{"scores":values}]}).to_string();
        assert_eq!(decode_groups_response(&text, &[values.len()]).unwrap(), vec![values]);
    }

    #[test]
    fn decode_scores_rejects_malformed_and_nonfinite_values() {
        for value in [json!("oops"), json!(null), json!(1e100), json!(-1e100), json!(f64::NAN)] {
            let text = json!({"scores":[0.5,value]}).to_string();
            assert!(decode_response(&text, 2).is_err(), "accepted {text}");
        }
        assert!(decode_response("invalid", 1).is_err());
        assert!(decode_response(r#"{"scores":null}"#, 1).is_err());
        assert!(matches!(
            decode_response(r#"{"scores":[1]}"#, 2),
            Err(RerankError::CountMismatch { expected: 2, got: 1 })
        ));
    }

    #[test]
    fn request_and_response_limits_are_enforced() {
        let http = HttpClient {};
        let cfg = RerankConfig::deepinfra("unused");
        assert!(rerank(&http, "q", &vec![""; MAX_BATCH_DOCUMENTS + 1], &cfg).is_err());
        let huge = "x".repeat(MAX_BODY_BYTES + 1);
        assert!(rerank(&http, &huge, &["d"], &cfg).is_err());
        assert!(rerank(&http, "q", &[&huge], &cfg).is_err());
        assert!(decode_response(&huge, 1).is_err());
        assert!(validate_request("q", &vec![""; MAX_BATCH_DOCUMENTS]).is_ok());
    }

    // The default DeepInfra URL encodes the slash in the model name.
    #[test]
    fn default_url_encodes_model_slash() {
        let cfg = RerankConfig::deepinfra("sk-test");
        assert!(
            cfg.url.contains("%2F"),
            "URL should percent-encode the '/' in the model name: {}",
            cfg.url
        );
        assert!(
            !cfg.url.contains("Qwen/Qwen3"),
            "URL should not contain a literal slash in the model name: {}",
            cfg.url
        );
    }

    // Count mismatch must surface as an error rather than a silent truncation.
    #[test]
    fn count_mismatch_is_representable() {
        let err = RerankError::CountMismatch { expected: 3, got: 2 };
        let msg = err.to_string();
        assert!(msg.contains("2 scores"), "mismatch message: {msg}");
        assert!(msg.contains("3 documents"), "mismatch message: {msg}");
    }

    #[test]
    fn empty_docs_early_return() {
        assert!(rerank(&HttpClient {}, "q", &[], &RerankConfig::deepinfra("unused"))
            .unwrap()
            .is_empty());
    }
}

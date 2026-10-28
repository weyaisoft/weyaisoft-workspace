//! Native text embedding for modules — `embed(text) -> Vec<f32>`.
//!
//! SpacetimeDB has no in-process embedding model (bundling one would mean a
//! multi-GB model resident in the database host, and any small model would emit
//! vectors in a *different* space than the embeddings a consumer already stored).
//! Instead, this is a thin, dependency-light client over an external,
//! OpenAI-compatible embeddings API (DeepInfra by default), so module rows stay
//! in the *same* embedding space as everything else the consumer indexes.
//!
//! Because outgoing HTTP is only permitted **outside a transaction**, `embed`
//! must be called from a [`procedure`](crate::procedure) (via `ctx.http`), never
//! from a reducer. Persist the returned vector into a `#[index(vector)]` column
//! from the procedure's transaction.
//!
//! ```no_run
//! # use spacetimedb::{procedure, ProcedureContext};
//! # use spacetimedb::embed::{embed, EmbedConfig};
//! #[procedure]
//! fn ingest(ctx: &mut ProcedureContext, api_key: String, text: String) {
//!     let cfg = EmbedConfig::deepinfra(api_key); // Qwen3-Embedding-8B @ 1536 dims
//!     let vector = embed(&ctx.http, &cfg, &text).expect("embedding failed");
//!     // ... write `vector` into a vector-indexed column via a tx ...
//!     let _ = vector;
//! }
//! ```
//!
//! ## Latency ceiling
//!
//! Each call attaches an explicit request timeout (see [`EmbedConfig::timeout`],
//! default ~30 s). The host applies a default of **30 s** and clamps any requested
//! timeout to a hard maximum of **180 s**; an embedding call that runs longer than
//! its timeout returns [`EmbedError::Http`]. Keep batches small (≈1–16 texts) and
//! have the caller retry.
//!
//! ## Trust boundary
//!
//! [`EmbedConfig::url`] is **trusted input**: the configured `api_key` is sent as a
//! `Authorization: Bearer` header to exactly that URL. Point it only at an endpoint
//! you trust with that key — a hostile URL receives the bearer token. The host's
//! HTTP layer blocks private/internal addresses (SSRF), but not arbitrary public
//! hosts. Prefer sourcing the key from host configuration / a secret rather than a
//! literal in module code, and never log `api_key` or a fully-rendered request.

use crate::http::{Error as HttpError, HttpClient, Timeout};
use spacetimedb_lib::TimeDuration;
use std::time::Duration;

/// Default per-request timeout attached to embedding calls.
///
/// Chosen to sit comfortably under the host's 180 s clamp while still tolerating a
/// cold model or a small batch. The host applies its own 30 s default when no
/// timeout is set; we set the same value explicitly to keep the adapter's
/// configured ceiling independent of future host-default changes.
// DIMS-ROLL (2026-07-10): raised 8s -> 30s. Measured live: a single
// Qwen3-Embedding-8B call at 1536 dims takes ~7.2s from this machine on a
// routine day (no cold start), so 8s sat exactly on the wire and the first
// production roll timed out on every remember. Embeds only run OUTSIDE txs
// (handlers/procedures on the streaming pool), so a longer ceiling cannot
// stall the database.
const DEFAULT_EMBED_TIMEOUT: Duration = Duration::from_secs(30);

const MAX_BATCH_INPUTS: usize = 1024;
const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;

/// Configuration for an OpenAI-compatible embeddings endpoint.
///
/// Build with [`EmbedConfig::deepinfra`] for the canonical default
/// (`Qwen/Qwen3-Embedding-8B` at 1536 Matryoshka dims), or construct directly to
/// point at any compatible provider.
#[derive(Clone)]
pub struct EmbedConfig {
    /// Full URL of the embeddings endpoint (OpenAI `/v1/embeddings` shape).
    ///
    /// **Trusted input.** [`api_key`](Self::api_key) is sent as an
    /// `Authorization: Bearer` header to exactly this URL, so a hostile value
    /// exfiltrates the key. Set it only to an endpoint you trust with the key.
    pub url: String,
    /// Model identifier passed in the request body.
    pub model: String,
    /// Bearer token sent as `Authorization: Bearer <api_key>` to [`url`](Self::url).
    ///
    /// Treat as a secret: never log it, and prefer sourcing it from host
    /// configuration / a secret over embedding a literal in module code.
    pub api_key: String,
    /// Requested Matryoshka output size. When `Some`, sent as `dimensions` so the
    /// provider truncates natively; the result is also defensively truncated to
    /// this length client-side. Shorter/empty vectors are rejected. `None`
    /// requires a nonzero, consistent native dimension throughout the batch.
    pub dimensions: Option<u32>,
    /// L2-normalize each returned vector (so cosine == dot product). Defaults on.
    pub normalize: bool,
    /// Per-request timeout attached via the [`Timeout`] extension.
    ///
    /// The host clamps this to its hard maximum of 180 s. Defaults to
    /// ~30 s (see [`DEFAULT_EMBED_TIMEOUT`]).
    pub timeout: Duration,
}

/// Manual `Debug` that redacts [`EmbedConfig::api_key`] so the bearer token never
/// reaches a log via `{:?}`/`{:#?}` (L21). All other fields are printed verbatim.
impl core::fmt::Debug for EmbedConfig {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.debug_struct("EmbedConfig")
            .field("url", &self.url)
            .field("model", &self.model)
            .field("api_key", &"<redacted>")
            .field("dimensions", &self.dimensions)
            .field("normalize", &self.normalize)
            .field("timeout", &self.timeout)
            .finish()
    }
}

impl EmbedConfig {
    /// Canonical default: DeepInfra `Qwen/Qwen3-Embedding-8B` at **1536** dims,
    /// L2-normalized. Matches the embedding space used across the project.
    pub fn deepinfra(api_key: impl Into<String>) -> Self {
        Self {
            url: "https://api.deepinfra.com/v1/openai/embeddings".to_owned(),
            model: "Qwen/Qwen3-Embedding-8B".to_owned(),
            api_key: api_key.into(),
            dimensions: Some(1536),
            normalize: true,
            timeout: DEFAULT_EMBED_TIMEOUT,
        }
    }

    /// Override the per-request timeout. The host clamps this to 180 s.
    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    /// Override the model identifier.
    pub fn with_model(mut self, model: impl Into<String>) -> Self {
        self.model = model.into();
        self
    }

    /// Override the endpoint URL (for a non-DeepInfra OpenAI-compatible provider).
    pub fn with_url(mut self, url: impl Into<String>) -> Self {
        self.url = url.into();
        self
    }

    /// Override the requested output dimension (`None` = the model's native size).
    pub fn with_dimensions(mut self, dimensions: Option<u32>) -> Self {
        self.dimensions = dimensions;
        self
    }
}

/// An error from an embedding call.
#[derive(Clone, Debug)]
pub enum EmbedError {
    /// Transport failure (connection/DNS/timeout) — see the timeout ceiling above.
    Http(String),
    /// The endpoint returned a non-200 status. Carries the code and a (truncated)
    /// body for diagnostics.
    Status(u16, String),
    /// The response body could not be parsed as the expected JSON shape.
    Decode(String),
    /// The endpoint returned a different number of vectors than inputs.
    CountMismatch { expected: usize, got: usize },
}

impl core::fmt::Display for EmbedError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            EmbedError::Http(msg) => write!(f, "embedding HTTP request failed: {msg}"),
            EmbedError::Status(code, body) => write!(f, "embedding endpoint returned status {code}: {body}"),
            EmbedError::Decode(msg) => write!(f, "embedding response decode failed: {msg}"),
            EmbedError::CountMismatch { expected, got } => {
                write!(f, "embedding endpoint returned {got} vectors for {expected} inputs")
            }
        }
    }
}

impl std::error::Error for EmbedError {}

impl From<HttpError> for EmbedError {
    fn from(err: HttpError) -> Self {
        EmbedError::Http(err.to_string())
    }
}

/// Embed a single text. Convenience wrapper over [`embed_many`].
pub fn embed(http: &HttpClient, cfg: &EmbedConfig, text: &str) -> Result<Vec<f32>, EmbedError> {
    let mut out = embed_many(http, cfg, &[text])?;
    Ok(out.pop().unwrap_or_default())
}

/// Embed a batch of texts, preserving input order.
///
/// Returns one vector per input. An empty input yields an empty result without a
/// network call.
/// Batches are limited to 1,024 inputs and 8 MiB of input/model bytes and
/// serialized request bytes. Responses require a unique integer `index` for
/// every input. Malformed batches fail without returning partial results.
pub fn embed_many(http: &HttpClient, cfg: &EmbedConfig, texts: &[&str]) -> Result<Vec<Vec<f32>>, EmbedError> {
    if texts.is_empty() {
        return Ok(Vec::new());
    }

    validate_request(cfg, texts)?;

    // OpenAI-compatible embeddings request body.
    let mut payload = serde_json::json!({
        "model": cfg.model,
        "input": texts,
        "encoding_format": "float",
    });
    if let Some(dims) = cfg.dimensions {
        payload["dimensions"] = serde_json::json!(dims);
    }
    let body = serde_json::to_vec(&payload).map_err(|e| EmbedError::Decode(e.to_string()))?;
    if body.len() > MAX_BODY_BYTES {
        return Err(EmbedError::Decode("embedding request exceeds 8 MiB".to_owned()));
    }

    let timeout = Timeout::from(TimeDuration::from(cfg.timeout));
    let request = ::http::Request::builder()
        .method(::http::Method::POST)
        .uri(&cfg.url)
        .header("Content-Type", "application/json")
        .header("Authorization", format!("Bearer {}", cfg.api_key))
        .extension(timeout)
        .body(body)
        .map_err(|e| EmbedError::Http(e.to_string()))?;

    let response = http.send(request)?;
    let (parts, resp_body) = response.into_parts();
    let status = parts.status.as_u16();
    let text = resp_body.into_string_lossy();
    if status != 200 {
        return Err(EmbedError::Status(status, truncate_for_error(&text)));
    }

    decode_response(&text, texts.len(), cfg)
}

pub(crate) fn validate_request(cfg: &EmbedConfig, texts: &[&str]) -> Result<(), EmbedError> {
    if texts.len() > MAX_BATCH_INPUTS {
        return Err(EmbedError::Decode("embedding batch exceeds 1024 inputs".to_owned()));
    }
    if cfg.dimensions == Some(0) {
        return Err(EmbedError::Decode("embedding dimensions must be nonzero".to_owned()));
    }
    let bytes = texts
        .iter()
        .try_fold(cfg.model.len(), |sum, text| sum.checked_add(text.len()));
    if bytes.is_none_or(|bytes| bytes > MAX_BODY_BYTES) {
        return Err(EmbedError::Decode("embedding input exceeds 8 MiB".to_owned()));
    }
    Ok(())
}

fn decode_response(text: &str, expected: usize, cfg: &EmbedConfig) -> Result<Vec<Vec<f32>>, EmbedError> {
    if text.len() > MAX_BODY_BYTES || expected > MAX_BATCH_INPUTS {
        return Err(EmbedError::Decode("embedding response exceeds batch limits".to_owned()));
    }
    if cfg.dimensions == Some(0) {
        return Err(EmbedError::Decode("embedding dimensions must be nonzero".to_owned()));
    }
    let json: serde_json::Value = serde_json::from_str(text).map_err(|e| EmbedError::Decode(e.to_string()))?;
    let data = json
        .get("data")
        .and_then(|d| d.as_array())
        .ok_or_else(|| EmbedError::Decode("response has no `data` array".to_owned()))?;
    if data.len() != expected {
        return Err(EmbedError::CountMismatch {
            expected,
            got: data.len(),
        });
    }
    // A complete permutation is validated before exposing any result.
    let mut indexed = vec![None; expected];
    let mut native_dims = None;
    for item in data {
        let index = item
            .get("index")
            .and_then(|i| i.as_u64())
            .and_then(|i| usize::try_from(i).ok())
            .filter(|&i| i < expected)
            .ok_or_else(|| EmbedError::Decode("embedding index is missing, invalid or out of range".to_owned()))?;
        if indexed[index].is_some() {
            return Err(EmbedError::Decode("duplicate embedding index".to_owned()));
        }
        let emb = item
            .get("embedding")
            .and_then(|e| e.as_array())
            .ok_or_else(|| EmbedError::Decode("data item has no `embedding` array".to_owned()))?;
        let mut vector = decode_embedding(emb)?;
        if vector.is_empty() {
            return Err(EmbedError::Decode("embedding vector must be nonempty".to_owned()));
        }
        if let Some(dims) = cfg.dimensions {
            let dims = dims as usize;
            if vector.len() < dims {
                return Err(EmbedError::Decode(
                    "embedding vector is shorter than requested dimensions".to_owned(),
                ));
            }
            // Preserve the explicit Matryoshka truncation contract.
            vector.truncate(dims);
        } else if native_dims.is_some_and(|dims| dims != vector.len()) {
            return Err(EmbedError::Decode(
                "inconsistent native embedding dimensions".to_owned(),
            ));
        } else {
            native_dims = Some(vector.len());
        }
        if cfg.normalize {
            l2_normalize(&mut vector);
        }
        indexed[index] = Some(vector);
    }
    indexed
        .into_iter()
        .map(|vector| vector.ok_or_else(|| EmbedError::Decode("missing embedding index".to_owned())))
        .collect()
}

/// Decode a JSON embedding array into `Vec<f32>`, failing on any non-numeric or
/// non-finite element.
///
/// The upstream code coerced a malformed element to `0.0`, which silently produced
/// a partly- or fully-zero vector that still passed downstream finite checks and
/// got indexed, degrading recall. Mirroring HARDEN-002's non-finite rejection at
/// insert, we instead surface [`EmbedError::Decode`] so a bad response is rejected
/// rather than poisoning the index.
fn decode_embedding(emb: &[serde_json::Value]) -> Result<Vec<f32>, EmbedError> {
    let mut vector = Vec::with_capacity(emb.len());
    for (i, v) in emb.iter().enumerate() {
        let f = v
            .as_f64()
            .ok_or_else(|| EmbedError::Decode(format!("embedding element {i} is not a number")))?;
        let value = f as f32;
        if !value.is_finite() {
            return Err(EmbedError::Decode(format!("embedding element {i} is not finite")));
        }
        vector.push(value);
    }
    Ok(vector)
}

/// Normalize a vector to unit L2 length in place. No-op for a zero vector.
fn l2_normalize(vector: &mut [f32]) {
    let norm = vector.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>().sqrt();
    if norm > 0.0 {
        for v in vector.iter_mut() {
            *v = (f64::from(*v) / norm) as f32;
        }
    }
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
    fn decode_embedding_rejects_f32_overflow() {
        for value in [1e100_f64, -1e100_f64] {
            assert!(value.is_finite());
            assert!(decode_embedding(&[json!(value)]).is_err());
        }
    }

    #[test]
    fn response_indices_are_a_complete_permutation() {
        let mut cfg = EmbedConfig::deepinfra("unused").with_dimensions(Some(2));
        cfg.normalize = false;
        let valid = json!({"data":[{"index":1,"embedding":[3,4,5]},{"index":0,"embedding":[1,2]}]});
        assert_eq!(
            decode_response(&valid.to_string(), 2, &cfg).unwrap(),
            vec![vec![1.0, 2.0], vec![3.0, 4.0]]
        );
        for bad_index in [
            json!(0),
            json!(2),
            json!(-1),
            json!(1.5),
            json!("1"),
            json!(null),
            json!(u64::MAX),
        ] {
            let bad = json!({"data":[{"index":0,"embedding":[1,2]},{"index":bad_index,"embedding":[3,4]}]});
            assert!(decode_response(&bad.to_string(), 2, &cfg).is_err(), "accepted {bad}");
        }
        assert!(decode_response(r#"{"data":[{"embedding":[1,2]}]}"#, 1, &cfg).is_err());
        assert!(matches!(
            decode_response(&valid.to_string(), 3, &cfg),
            Err(EmbedError::CountMismatch { expected: 3, got: 2 })
        ));
    }

    #[test]
    fn dimensions_and_complete_batch_are_validated() {
        let cfg = EmbedConfig::deepinfra("unused").with_dimensions(Some(2));
        for text in [
            r#"{"data":[{"index":0,"embedding":[] }]}"#,
            r#"{"data":[{"index":0,"embedding":[1]}]}"#,
            r#"{"data":[{"index":0,"embedding":null}]}"#,
            r#"{"data":null}"#,
            "invalid",
        ] {
            assert!(decode_response(text, 1, &cfg).is_err());
        }
        let mixed = r#"{"data":[{"index":0,"embedding":[1,2]},{"index":1,"embedding":[1]}]}"#;
        assert!(decode_response(mixed, 2, &cfg.clone().with_dimensions(None)).is_err());
        let late_invalid = r#"{"data":[{"index":0,"embedding":[1,2]},{"index":1,"embedding":[1,1e100]}]}"#;
        assert!(decode_response(late_invalid, 2, &cfg).is_err());
        assert!(decode_response(
            r#"{"data":[{"index":0,"embedding":[1,2]}]}"#,
            1,
            &cfg.with_dimensions(Some(0))
        )
        .is_err());
    }

    #[test]
    fn normalization_is_finite_for_subnormal_and_large_vectors() {
        for mut vector in [vec![f32::from_bits(1), 0.0], vec![f32::MAX, f32::MAX], vec![3.0, 4.0]] {
            l2_normalize(&mut vector);
            assert!(vector.iter().all(|value| value.is_finite()));
            let norm = vector.iter().map(|&v| f64::from(v).powi(2)).sum::<f64>();
            assert!((norm - 1.0).abs() < 1e-6);
        }
        let mut zero = [0.0, 0.0];
        l2_normalize(&mut zero);
        assert_eq!(zero, [0.0, 0.0]);
    }

    #[test]
    fn request_limits_and_empty_call_use_actual_entry_point() {
        let http = HttpClient {};
        let cfg = EmbedConfig::deepinfra("unused");
        assert!(embed_many(&http, &cfg, &[]).unwrap().is_empty());
        assert!(embed_many(&http, &cfg, &vec![""; MAX_BATCH_INPUTS + 1]).is_err());
        assert!(embed_many(&http, &cfg.clone().with_dimensions(Some(0)), &["text"]).is_err());
        let huge = "x".repeat(MAX_BODY_BYTES + 1);
        assert!(embed_many(&http, &cfg, &[&huge]).is_err());
        assert!(decode_response(&huge, 1, &cfg).is_err());
        assert!(validate_request(&cfg, &vec![""; MAX_BATCH_INPUTS]).is_ok());
    }

    // L19: a fresh config carries an explicit, non-host-default timeout, and the
    // builder lets a caller override it.
    #[test]
    fn config_has_explicit_timeout() {
        let cfg = EmbedConfig::deepinfra("sk-test");
        assert_eq!(cfg.timeout, DEFAULT_EMBED_TIMEOUT);
        // Sanity: the default sits under the host's 180 s hard maximum.
        assert!(cfg.timeout <= Duration::from_secs(180));

        let cfg = cfg.with_timeout(Duration::from_secs(3));
        assert_eq!(cfg.timeout, Duration::from_secs(3));
    }

    // L21: the api_key must never leak into Debug output (which can end up in logs).
    #[test]
    fn debug_redacts_api_key() {
        let cfg = EmbedConfig::deepinfra("sk-super-secret").with_url("https://example.invalid/v1");
        let rendered = format!("{cfg:?}");
        assert!(
            !rendered.contains("sk-super-secret"),
            "Debug output leaked the api_key: {rendered}"
        );
        assert!(rendered.contains("<redacted>"), "expected redaction marker: {rendered}");
        // Non-secret fields are still useful for diagnostics.
        assert!(rendered.contains("https://example.invalid/v1"));
        // Pretty form must also redact.
        let pretty = format!("{cfg:#?}");
        assert!(!pretty.contains("sk-super-secret"), "pretty Debug leaked the api_key");
    }

    // L20: well-formed numeric arrays (ints and floats) decode losslessly.
    #[test]
    fn decode_embedding_accepts_numbers() {
        let arr = json!([0.5, -1.0, 2, 0]);
        let arr = arr.as_array().unwrap();
        let v = decode_embedding(arr).expect("numeric array should decode");
        assert_eq!(v, vec![0.5f32, -1.0, 2.0, 0.0]);
    }

    // L20: a non-numeric element is rejected, not silently coerced to 0.0.
    #[test]
    fn decode_embedding_rejects_non_numeric() {
        let arr = json!([0.1, "oops", 0.3]);
        let arr = arr.as_array().unwrap();
        let err = decode_embedding(arr).expect_err("string element must error");
        assert!(matches!(err, EmbedError::Decode(_)), "got {err:?}");
    }

    // L20: a JSON null element is rejected (the old code mapped it to 0.0).
    #[test]
    fn decode_embedding_rejects_null() {
        let arr = json!([0.1, null, 0.3]);
        let arr = arr.as_array().unwrap();
        let err = decode_embedding(arr).expect_err("null element must error");
        assert!(matches!(err, EmbedError::Decode(_)), "got {err:?}");
    }

    // L20: non-finite f64 values (NaN/Inf) are rejected. serde_json cannot store a
    // non-finite number in a `Value`, so we exercise the guard through the parser,
    // which surfaces it as a decode error either way.
    #[test]
    fn decode_embedding_rejects_non_finite() {
        // serde_json refuses to construct a numeric Value from NaN/Inf, so such an
        // element arrives as a non-number and is rejected by the same path.
        let nan = serde_json::Value::from(f64::NAN);
        assert!(nan.is_null(), "serde_json cannot represent NaN as a number");
        let arr = vec![serde_json::Value::from(0.1f64), nan];
        let err = decode_embedding(&arr).expect_err("non-finite element must error");
        assert!(matches!(err, EmbedError::Decode(_)), "got {err:?}");
    }
}

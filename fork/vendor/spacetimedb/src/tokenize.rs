//! TR-23: deterministic BPE token counting (host syscall `spacetime_10.11`).
//!
//! Tokenization is a pure function of the text, so unlike [`crate::embed`]
//! (outbound HTTP) or `csprng_fill` (entropy) it is safe in EVERY call
//! context — reducers, procedures, handlers, including in-tx budget math.
//! The count uses `o200k_base` (the tokenizer family of current frontier
//! models), making Context-Engine token budgets exact instead of the
//! chars/4 heuristic (±2x error on code-heavy text).

use spacetimedb_bindings_sys as sys;

pub const TOKENIZER_PROFILE_ID: &str = "o200k_base/v1";
pub const TOKEN_COUNT_BATCH_MAX_ITEMS: usize = 1_024;
pub const TOKEN_COUNT_BATCH_MAX_BYTES: usize = 4 * 1024 * 1024;
pub const TOKEN_COUNT_MAX_ITEM_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BatchTokenCountError {
    TooManyItems,
    ItemBytesExceeded,
    AggregateBytesExceeded,
    Host(sys::Errno),
}

impl std::fmt::Display for BatchTokenCountError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TooManyItems => f.write_str("token count batch exceeds item cap"),
            Self::ItemBytesExceeded => f.write_str("token count batch contains an oversized item"),
            Self::AggregateBytesExceeded => f.write_str("token count batch exceeds aggregate byte cap"),
            Self::Host(error) => write!(f, "token count host error: {error}"),
        }
    }
}

impl std::error::Error for BatchTokenCountError {}

/// Count BPE tokens (`o200k_base`) in `text`.
///
/// # Panics
///
/// Panics if `text` exceeds the host's 1 MiB tokenize cap; use
/// [`try_token_count`] to handle that case.
pub fn token_count(text: &str) -> u32 {
    try_token_count(text).unwrap_or_else(|e| panic!("unexpected error from `tokenize_count`: {e}"))
}

/// Like [`token_count`], returning the host errno instead of panicking.
pub fn try_token_count(text: &str) -> Result<u32, sys::Errno> {
    sys::tokenize_count(text)
}

/// Validate bounded batch accounting before invoking the local host syscall.
pub fn validate_token_count_batch(texts: &[&str]) -> Result<(), BatchTokenCountError> {
    if texts.len() > TOKEN_COUNT_BATCH_MAX_ITEMS {
        return Err(BatchTokenCountError::TooManyItems);
    }
    let mut bytes = 0usize;
    for text in texts {
        if text.len() > TOKEN_COUNT_MAX_ITEM_BYTES {
            return Err(BatchTokenCountError::ItemBytesExceeded);
        }
        bytes = bytes
            .checked_add(text.len())
            .ok_or(BatchTokenCountError::AggregateBytesExceeded)?;
        if bytes > TOKEN_COUNT_BATCH_MAX_BYTES {
            return Err(BatchTokenCountError::AggregateBytesExceeded);
        }
    }
    Ok(())
}

/// Count a bounded batch through local deterministic hostcalls.
///
/// This performs no network round trip. Validation happens once and results
/// preserve input order.
pub fn try_token_count_batch(texts: &[&str]) -> Result<Vec<u32>, BatchTokenCountError> {
    validate_token_count_batch(texts)?;
    texts
        .iter()
        .map(|text| try_token_count(text).map_err(BatchTokenCountError::Host))
        .collect()
}

pub fn token_count_batch(texts: &[&str]) -> Vec<u32> {
    try_token_count_batch(texts).unwrap_or_else(|error| panic!("unexpected error from token count batch: {error}"))
}

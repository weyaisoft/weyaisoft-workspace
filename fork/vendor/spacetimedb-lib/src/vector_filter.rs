//! Versioned indexed-equality contract for the filtered-vector host call.

use spacetimedb_primitives::{IndexId, TableId};

pub const MAX_DIMENSIONS: usize = 4096;
pub const MAX_K: usize = 1024;
pub const MAX_KEY_BYTES: usize = 4096;
pub const MAX_ELIGIBLE_ROWS: usize = 100_000;
pub const MAX_RESULT_BYTES: usize = 8 * 1024 * 1024;
const HEADER_BYTES: usize = 16;
const MAGIC: &[u8; 4] = b"VFE1";

/// Equality on one scalar index, scoped to the table whose rows are expected.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IndexedVectorFilter<'a> {
    pub table_id: TableId,
    pub index_id: IndexId,
    pub key: &'a [u8],
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
#[error("invalid filtered vector request: {0}")]
pub struct VectorFilterError(pub &'static str);

impl IndexedVectorFilter<'_> {
    /// Encode a bounded key. The host also checks its type against the index.
    pub fn encode(&self) -> Result<Vec<u8>, VectorFilterError> {
        if self.key.len() > MAX_KEY_BYTES {
            return Err(VectorFilterError("key exceeds 4096 bytes"));
        }
        let mut bytes = Vec::with_capacity(HEADER_BYTES + self.key.len());
        bytes.extend_from_slice(MAGIC);
        bytes.extend_from_slice(&self.table_id.0.to_le_bytes());
        bytes.extend_from_slice(&self.index_id.0.to_le_bytes());
        bytes.extend_from_slice(&(self.key.len() as u32).to_le_bytes());
        bytes.extend_from_slice(self.key);
        Ok(bytes)
    }
}

impl<'a> IndexedVectorFilter<'a> {
    /// Validate framing before allocating or decoding a key value.
    pub fn decode(bytes: &'a [u8]) -> Result<Self, VectorFilterError> {
        if bytes.len() < HEADER_BYTES || bytes.len() > HEADER_BYTES + MAX_KEY_BYTES {
            return Err(VectorFilterError("invalid filter length"));
        }
        if &bytes[..4] != MAGIC {
            return Err(VectorFilterError("unsupported filter version"));
        }
        let word = |start| u32::from_le_bytes(bytes[start..start + 4].try_into().unwrap());
        let len = word(12) as usize;
        if len != bytes.len() - HEADER_BYTES {
            return Err(VectorFilterError("key length does not match payload"));
        }
        Ok(Self {
            table_id: TableId(word(4)),
            index_id: IndexId(word(8)),
            key: &bytes[HEADER_BYTES..],
        })
    }
}

/// Validate the embedding's wire length before its Vec can be allocated.
pub fn validate_query_frame(bytes: &[u8], k: usize) -> Result<(), VectorFilterError> {
    if k > MAX_K {
        return Err(VectorFilterError("k exceeds 1024"));
    }
    if bytes.len() < 4 || bytes.len() > 4 + MAX_DIMENSIONS * 4 {
        return Err(VectorFilterError("invalid embedding length"));
    }
    let dimensions = u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
    if dimensions == 0 || dimensions > MAX_DIMENSIONS || bytes.len() != 4 + dimensions * 4 {
        return Err(VectorFilterError("embedding dimensions do not match payload"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filtered_vector_framing_rejects_legacy_truncation_and_overflow() {
        let key = 7_u64.to_le_bytes();
        let filter = IndexedVectorFilter {
            table_id: TableId(12),
            index_id: IndexId(34),
            key: &key,
        };
        let encoded = filter.encode().unwrap();
        assert_eq!(IndexedVectorFilter::decode(&encoded).unwrap(), filter);
        for end in 0..encoded.len() {
            assert!(IndexedVectorFilter::decode(&encoded[..end]).is_err());
        }
        assert!(IndexedVectorFilter::decode(&[0]).is_err());
        assert!(IndexedVectorFilter::decode(&[1]).is_err());
        let mut invalid = encoded.clone();
        invalid.push(0);
        assert!(IndexedVectorFilter::decode(&invalid).is_err());
        invalid = encoded.clone();
        invalid[3] = b'2';
        assert!(IndexedVectorFilter::decode(&invalid).is_err());
        invalid = encoded;
        invalid[12..16].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(IndexedVectorFilter::decode(&invalid).is_err());
        let large = vec![0; MAX_KEY_BYTES + 1];
        assert!(IndexedVectorFilter { key: &large, ..filter }.encode().is_err());
        assert!(IndexedVectorFilter {
            key: &large[..MAX_KEY_BYTES],
            ..filter
        }
        .encode()
        .is_ok());
    }

    #[test]
    fn filtered_vector_query_checks_lengths_before_decode() {
        let mut valid = 2_u32.to_le_bytes().to_vec();
        valid.extend_from_slice(&[0; 8]);
        assert!(validate_query_frame(&valid, 0).is_ok());
        assert!(validate_query_frame(&valid, MAX_K).is_ok());
        assert!(validate_query_frame(&valid, MAX_K + 1).is_err());
        for end in 0..valid.len() {
            assert!(validate_query_frame(&valid[..end], 1).is_err());
        }
        valid[0..4].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(validate_query_frame(&valid, 1).is_err());
        assert!(validate_query_frame(&[0; 4], 1).is_err());
        let mut largest = (MAX_DIMENSIONS as u32).to_le_bytes().to_vec();
        largest.resize(4 + MAX_DIMENSIONS * 4, 0);
        assert!(validate_query_frame(&largest, 1).is_ok());
        largest.push(0);
        assert!(validate_query_frame(&largest, 1).is_err());
    }
}

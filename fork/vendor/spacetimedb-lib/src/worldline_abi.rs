//! Stable guest/host wire contract for the native Worldline ABI.
//!
//! HTTP DTOs intentionally live in `spacetimedb-client-api-messages`; this
//! module contains only the compact ABI contract shared by the host and guest
//! bindings. The fixed-width context packet is deliberately not BSATN so a
//! guest can discover its execution context without allocation or schema
//! negotiation. Mutation requests are BSATN and deny unknown/trailing data.

use crate::de::Deserialize;
use crate::ser::Serialize;

pub const WORLDLINE_ABI_FORMAT_VERSION: u16 = 1;
pub const WORLDLINE_CONTEXT_PACKET_BYTES: usize = 160;
pub const WORLDLINE_ABI_MAX_REQUEST_BYTES: usize = 64 * 1024;
pub const WORLDLINE_ABI_MAX_OBSERVATION_PAYLOAD_BYTES: usize = 60 * 1024;
pub const WORLDLINE_ABI_MAX_TEXT_BYTES: usize = 256;
pub const WORLDLINE_CHILD_EFFECT_KIND: &str = "fork-native-worldline-child";
pub const WORLDLINE_CHILD_EFFECT_RESOLVER: &str = "fork-native-worldline";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum WorldlineGuestCapability {
    Inspect = 0,
    ExecuteReducer = 1,
    ExecuteProcedure = 2,
    Query = 3,
    Fork = 4,
    Suspend = 5,
    Resume = 6,
    Discard = 7,
    CaptureObservation = 8,
    EmitEffectIntent = 9,
    Evolve = 10,
    Evaluate = 11,
    Approve = 12,
    Promote = 13,
}

impl WorldlineGuestCapability {
    pub const fn bit(self) -> u64 {
        1u64 << self as u8
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WorldlineContext {
    pub format_version: u16,
    pub lifecycle: u8,
    pub revision: u64,
    pub step_ordinal: u64,
    pub worldline: [u8; 16],
    pub execution: [u8; 16],
    pub step: [u8; 16],
    pub capability_bits: u64,
    pub capability_revision: u64,
    pub base_digest: [u8; 32],
    pub policy_digest: [u8; 32],
}

impl WorldlineContext {
    pub const fn has_capability(self, capability: WorldlineGuestCapability) -> bool {
        self.capability_bits & capability.bit() != 0
    }

    pub fn encode(self) -> [u8; WORLDLINE_CONTEXT_PACKET_BYTES] {
        let mut out = [0u8; WORLDLINE_CONTEXT_PACKET_BYTES];
        out[0..2].copy_from_slice(&self.format_version.to_le_bytes());
        out[2..4].copy_from_slice(&(WORLDLINE_CONTEXT_PACKET_BYTES as u16).to_le_bytes());
        out[4] = 1;
        out[5] = self.lifecycle;
        out[8..16].copy_from_slice(&self.revision.to_le_bytes());
        out[16..24].copy_from_slice(&self.step_ordinal.to_le_bytes());
        out[24..40].copy_from_slice(&self.worldline);
        out[40..56].copy_from_slice(&self.execution);
        out[56..72].copy_from_slice(&self.step);
        out[72..80].copy_from_slice(&self.capability_bits.to_le_bytes());
        out[80..88].copy_from_slice(&self.capability_revision.to_le_bytes());
        out[88..120].copy_from_slice(&self.base_digest);
        out[120..152].copy_from_slice(&self.policy_digest);
        out
    }

    pub fn decode(packet: &[u8]) -> Result<Self, WorldlineAbiContractError> {
        if packet.len() != WORLDLINE_CONTEXT_PACKET_BYTES {
            return Err(WorldlineAbiContractError::ContextLength);
        }
        let read_u16 = |start| u16::from_le_bytes(packet[start..start + 2].try_into().expect("fixed range"));
        let read_u64 = |start| u64::from_le_bytes(packet[start..start + 8].try_into().expect("fixed range"));
        if read_u16(0) != WORLDLINE_ABI_FORMAT_VERSION
            || usize::from(read_u16(2)) != WORLDLINE_CONTEXT_PACKET_BYTES
            || packet[4] != 1
            || packet[6..8] != [0, 0]
            || packet[152..] != [0; 8]
        {
            return Err(WorldlineAbiContractError::ContextFormat);
        }
        Ok(Self {
            format_version: read_u16(0),
            lifecycle: packet[5],
            revision: read_u64(8),
            step_ordinal: read_u64(16),
            worldline: packet[24..40].try_into().expect("fixed range"),
            execution: packet[40..56].try_into().expect("fixed range"),
            step: packet[56..72].try_into().expect("fixed range"),
            capability_bits: read_u64(72),
            capability_revision: read_u64(80),
            base_digest: packet[88..120].try_into().expect("fixed range"),
            policy_digest: packet[120..152].try_into().expect("fixed range"),
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorldlineObservationRequest {
    pub format_version: u16,
    pub provider: String,
    pub kind: String,
    pub version: String,
    pub payload: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorldlineEffectRetry {
    pub max_attempts: u32,
    pub initial_backoff_micros: u64,
    pub multiplier_basis_points: u32,
    pub max_backoff_micros: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorldlineEffectCompensation {
    pub effect: [u8; 16],
    pub idempotency_digest: [u8; 32],
    pub policy_digest: [u8; 32],
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorldlineEffectRequest {
    pub format_version: u16,
    pub kind: String,
    pub version: u16,
    pub content_resolver: String,
    pub content_reference: String,
    pub content_digest: [u8; 32],
    pub content_bytes: u64,
    pub executor: [u8; 32],
    pub logical_target_digest: [u8; 32],
    pub idempotency_digest: [u8; 32],
    pub precondition_digest: [u8; 32],
    pub expires_at_micros: i64,
    pub retry: WorldlineEffectRetry,
    pub compensation: Option<WorldlineEffectCompensation>,
    pub risk_class: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorldlineChildRequest {
    pub format_version: u16,
    pub reserved_bytes: u64,
    pub idempotency_digest: [u8; 32],
    pub expires_at_micros: i64,
    pub retry: WorldlineEffectRetry,
    pub risk_class: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorldlineChildEffectPayload {
    pub format_version: u16,
    pub parent: [u8; 16],
    pub parent_revision: u64,
    pub child: [u8; 16],
    pub reserved_bytes: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum WorldlineAbiContractError {
    #[error("Worldline context packet has the wrong length")]
    ContextLength,
    #[error("Worldline context packet has an unsupported or noncanonical format")]
    ContextFormat,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn context_packet_round_trips_and_rejects_noncanonical_bytes() {
        let context = WorldlineContext {
            format_version: WORLDLINE_ABI_FORMAT_VERSION,
            lifecycle: 2,
            revision: 41,
            step_ordinal: 7,
            worldline: [1; 16],
            execution: [2; 16],
            step: [3; 16],
            capability_bits: WorldlineGuestCapability::Fork.bit() | WorldlineGuestCapability::CaptureObservation.bit(),
            capability_revision: 9,
            base_digest: [4; 32],
            policy_digest: [5; 32],
        };
        let packet = context.encode();
        assert_eq!(WorldlineContext::decode(&packet), Ok(context));
        assert!(context.has_capability(WorldlineGuestCapability::Fork));
        assert!(!context.has_capability(WorldlineGuestCapability::Promote));

        let mut noncanonical = packet;
        noncanonical[159] = 1;
        assert_eq!(
            WorldlineContext::decode(&noncanonical),
            Err(WorldlineAbiContractError::ContextFormat)
        );
    }
}

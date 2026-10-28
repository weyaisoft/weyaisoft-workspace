//! PRED-006 deterministic access to unified host orchestration policy.

use spacetimedb_bindings_sys as sys;

pub const FABRIC_ORCHESTRATION_HOST_CONFIG_VERSION: u16 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FabricOrchestrationHostConfig {
    pub version: u16,
    pub enabled: bool,
    pub emergency_stop: bool,
    pub resource_reservations_enabled: bool,
    pub work_graphs_enabled: bool,
    pub scheduling_enabled: bool,
    pub chunked_artifacts_enabled: bool,
    pub federation_enabled: bool,
    pub max_active_reservations: u32,
    pub max_reserved_units: u64,
    pub max_reservation_lease_micros: u64,
    pub max_graph_nodes: u32,
    pub max_graph_edges: u32,
    pub max_graph_depth: u16,
    pub max_scheduling_candidates: u32,
    pub max_artifact_bytes: u64,
    pub max_chunk_bytes: u32,
    pub max_artifact_chunks: u32,
    pub max_federation_hops: u8,
    pub max_federation_body_bytes: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FabricOrchestrationHostConfigError {
    Host(sys::Errno),
    UnknownVersion,
    InvalidBoolean,
    InvalidLimits,
}

impl core::fmt::Display for FabricOrchestrationHostConfigError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            Self::Host(error) => write!(f, "Fabric orchestration host syscall failed: {error}"),
            Self::UnknownVersion => f.write_str("unknown Fabric orchestration host configuration version"),
            Self::InvalidBoolean => f.write_str("invalid Fabric orchestration host boolean encoding"),
            Self::InvalidLimits => f.write_str("invalid Fabric orchestration host limits"),
        }
    }
}

impl std::error::Error for FabricOrchestrationHostConfigError {}

fn bool_at(
    bytes: &[u8; sys::FABRIC_ORCHESTRATION_HOST_CONFIG_BYTES],
    index: usize,
) -> Result<bool, FabricOrchestrationHostConfigError> {
    match bytes[index] {
        0 => Ok(false),
        1 => Ok(true),
        _ => Err(FabricOrchestrationHostConfigError::InvalidBoolean),
    }
}

fn read<const N: usize>(bytes: &[u8; sys::FABRIC_ORCHESTRATION_HOST_CONFIG_BYTES], start: usize) -> [u8; N] {
    bytes[start..start + N]
        .try_into()
        .expect("fixed host packet offsets are in bounds")
}

fn decode(
    bytes: [u8; sys::FABRIC_ORCHESTRATION_HOST_CONFIG_BYTES],
) -> Result<FabricOrchestrationHostConfig, FabricOrchestrationHostConfigError> {
    let config = FabricOrchestrationHostConfig {
        version: u16::from_le_bytes(read(&bytes, 0)),
        enabled: bool_at(&bytes, 2)?,
        emergency_stop: bool_at(&bytes, 3)?,
        resource_reservations_enabled: bool_at(&bytes, 4)?,
        work_graphs_enabled: bool_at(&bytes, 5)?,
        scheduling_enabled: bool_at(&bytes, 6)?,
        chunked_artifacts_enabled: bool_at(&bytes, 7)?,
        federation_enabled: bool_at(&bytes, 8)?,
        max_active_reservations: u32::from_le_bytes(read(&bytes, 9)),
        max_reserved_units: u64::from_le_bytes(read(&bytes, 13)),
        max_reservation_lease_micros: u64::from_le_bytes(read(&bytes, 21)),
        max_graph_nodes: u32::from_le_bytes(read(&bytes, 29)),
        max_graph_edges: u32::from_le_bytes(read(&bytes, 33)),
        max_graph_depth: u16::from_le_bytes(read(&bytes, 37)),
        max_artifact_bytes: u64::from_le_bytes(read(&bytes, 39)),
        max_chunk_bytes: u32::from_le_bytes(read(&bytes, 47)),
        max_artifact_chunks: u32::from_le_bytes(read(&bytes, 51)),
        max_federation_hops: bytes[55],
        max_federation_body_bytes: u64::from_le_bytes(read(&bytes, 56)),
        max_scheduling_candidates: u32::from_le_bytes(read(&bytes, 64)),
    };
    if config.version != FABRIC_ORCHESTRATION_HOST_CONFIG_VERSION {
        return Err(FabricOrchestrationHostConfigError::UnknownVersion);
    }
    if config.max_active_reservations == 0
        || config.max_reserved_units == 0
        || config.max_reservation_lease_micros == 0
        || config.max_graph_nodes == 0
        || config.max_graph_edges == 0
        || config.max_graph_depth == 0
        || config.max_scheduling_candidates == 0
        || config.max_artifact_bytes == 0
        || config.max_chunk_bytes == 0
        || config.max_artifact_chunks == 0
        || config.max_federation_hops == 0
        || config.max_federation_body_bytes == 0
        || u64::from(config.max_chunk_bytes) > config.max_artifact_bytes
        || config.max_federation_body_bytes > config.max_artifact_bytes
    {
        return Err(FabricOrchestrationHostConfigError::InvalidLimits);
    }
    Ok(config)
}

pub fn try_fabric_orchestration_host_config(
) -> Result<FabricOrchestrationHostConfig, FabricOrchestrationHostConfigError> {
    decode(sys::fabric_orchestration_config().map_err(FabricOrchestrationHostConfigError::Host)?)
}

pub fn fabric_orchestration_host_config() -> FabricOrchestrationHostConfig {
    try_fabric_orchestration_host_config()
        .unwrap_or_else(|error| panic!("cannot read Fabric orchestration host policy: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_packet_decodes_and_rejects_malformed_values() {
        let mut bytes = [0_u8; sys::FABRIC_ORCHESTRATION_HOST_CONFIG_BYTES];
        bytes[0..2].copy_from_slice(&1_u16.to_le_bytes());
        bytes[2..9].fill(1);
        bytes[9..13].copy_from_slice(&2_u32.to_le_bytes());
        bytes[13..21].copy_from_slice(&3_u64.to_le_bytes());
        bytes[21..29].copy_from_slice(&4_u64.to_le_bytes());
        bytes[29..33].copy_from_slice(&5_u32.to_le_bytes());
        bytes[33..37].copy_from_slice(&6_u32.to_le_bytes());
        bytes[37..39].copy_from_slice(&7_u16.to_le_bytes());
        bytes[39..47].copy_from_slice(&10_u64.to_le_bytes());
        bytes[47..51].copy_from_slice(&8_u32.to_le_bytes());
        bytes[51..55].copy_from_slice(&9_u32.to_le_bytes());
        bytes[55] = 2;
        bytes[56..64].copy_from_slice(&10_u64.to_le_bytes());
        bytes[64..68].copy_from_slice(&11_u32.to_le_bytes());

        let decoded = decode(bytes).unwrap();
        assert_eq!(decoded.max_graph_nodes, 5);
        assert_eq!(decoded.max_federation_body_bytes, 10);
        assert_eq!(decoded.max_scheduling_candidates, 11);

        bytes[4] = 7;
        assert_eq!(decode(bytes), Err(FabricOrchestrationHostConfigError::InvalidBoolean));
    }
}

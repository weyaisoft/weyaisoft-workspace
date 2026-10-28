//! Safe Rust bindings for the current native Worldline execution.

use crate::{sys, Errno};
use core::fmt;
use spacetimedb_lib::bsatn;
pub use spacetimedb_lib::worldline_abi::{
    WorldlineChildRequest, WorldlineContext, WorldlineEffectCompensation, WorldlineEffectRequest, WorldlineEffectRetry,
    WorldlineGuestCapability, WorldlineObservationRequest,
};

#[derive(Debug)]
pub enum WorldlineBindingError {
    Host(Errno),
    InvalidContext(spacetimedb_lib::worldline_abi::WorldlineAbiContractError),
}

impl fmt::Display for WorldlineBindingError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Host(error) => write!(f, "Worldline host ABI failed: {error:?}"),
            Self::InvalidContext(error) => write!(f, "invalid Worldline context packet: {error}"),
        }
    }
}

impl std::error::Error for WorldlineBindingError {}

impl From<Errno> for WorldlineBindingError {
    fn from(value: Errno) -> Self {
        Self::Host(value)
    }
}

/// Returns the exact current Worldline context or a stable host error.
pub fn try_context() -> Result<WorldlineContext, WorldlineBindingError> {
    let packet = sys::worldline_context()?;
    WorldlineContext::decode(&packet).map_err(WorldlineBindingError::InvalidContext)
}

/// Returns the current Worldline context, or `None` outside Worldline execution.
/// Unexpected host or packet errors panic because they indicate an ABI mismatch.
pub fn context() -> Option<WorldlineContext> {
    match try_context() {
        Ok(context) => Some(context),
        Err(WorldlineBindingError::Host(error)) if error == Errno::NO_WORLDLINE_CONTEXT => None,
        Err(error) => panic!("{error}"),
    }
}

/// Returns the current Worldline context and panics when called outside one.
pub fn expect_context() -> WorldlineContext {
    context().expect("this operation requires native Worldline execution")
}

pub fn try_record_observation(request: &WorldlineObservationRequest) -> Result<[u8; 32], Errno> {
    let encoded = bsatn::to_vec(request).expect("Worldline observation request is always BSATN encodable");
    sys::worldline_record_observation_bsatn(&encoded)
}

pub fn record_observation(request: &WorldlineObservationRequest) -> [u8; 32] {
    try_record_observation(request).expect("Worldline observation staging failed")
}

pub fn try_stage_effect(request: &WorldlineEffectRequest) -> Result<[u8; 16], Errno> {
    let encoded = bsatn::to_vec(request).expect("Worldline effect request is always BSATN encodable");
    sys::worldline_stage_effect_bsatn(&encoded)
}

pub fn stage_effect(request: &WorldlineEffectRequest) -> [u8; 16] {
    try_stage_effect(request).expect("Worldline effect staging failed")
}

pub fn try_request_child(request: &WorldlineChildRequest) -> Result<[u8; 16], Errno> {
    let encoded = bsatn::to_vec(request).expect("Worldline child request is always BSATN encodable");
    sys::worldline_request_child_bsatn(&encoded)
}

pub fn request_child(request: &WorldlineChildRequest) -> [u8; 16] {
    try_request_child(request).expect("Worldline child request staging failed")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_requests_have_stable_bsatn_round_trips() {
        let observation = WorldlineObservationRequest {
            format_version: spacetimedb_lib::worldline_abi::WORLDLINE_ABI_FORMAT_VERSION,
            provider: "tool".into(),
            kind: "result".into(),
            version: "1".into(),
            payload: vec![1, 2, 3],
        };
        let encoded = bsatn::to_vec(&observation).unwrap();
        assert_eq!(
            bsatn::from_slice::<WorldlineObservationRequest>(&encoded).unwrap(),
            observation
        );
    }
}

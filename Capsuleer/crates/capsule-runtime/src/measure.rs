// trace: REQ-0010 ARC-0007
//! Measurement only (REQ-0010 point 6 step 2, evidence/BRN-0161/list-measurements.md), behind the `measure` cargo
//! feature, which no build the app, the store or the agent tool makes turns on. It lets a harness see what a run truly
//! costs past today's limits, which the shipped runtime refuses before it starts:
//!
//! - [`Image::load_past_ceilings`] loads an image whose lists and maps declare more than the app-image schema's 1,024
//!   items or entries. The image is checked against the schema as [`Image::load`] checks it, with those declared
//!   counts read as 1,024, so everything else the schema says still holds; it is refused if loading would leave
//!   anything out.
//! - [`Inputs::unbudgeted`] runs with no step, time, value or memory budget: logic.step_budget,
//!   logic.time_budget_ms, logic.value_bytes and logic.memory_bytes are not read, and nothing is refused for them.
//! - [`last`] reports what the last run's byte budget counted, at the point where ByteBudget checks it: the most live
//!   bytes any admission would have taken it to (the smallest logic.memory_bytes the run fits) and the largest single
//!   value admitted (the smallest logic.value_bytes it fits). Counted with or without a budget.
use crate::{Image, Inputs, Refusal};
use serde_json::Value as Json;
use std::cell::Cell;
use std::collections::BTreeMap;

/// What a run's byte budget counted.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Measured {
    /// The most live bytes an admission took the run to, as ByteBudget checks logic.memory_bytes.
    pub peak_bytes: u64,
    /// The encoded size of the largest single value admitted, as ByteBudget checks logic.value_bytes.
    pub largest_value: u64,
}

thread_local! {
    static LAST: Cell<Measured> = const { Cell::new(Measured { peak_bytes: 0, largest_value: 0 }) };
}

/// What the last run on this thread counted (a run's byte budget belongs to the thread that runs it).
pub fn last() -> Measured {
    LAST.with(Cell::get)
}
pub(crate) fn start() {
    LAST.with(|m| m.set(Measured::default()));
}
pub(crate) fn admitted(live: u64, size: u64) {
    LAST.with(|m| {
        let was = m.get();
        m.set(Measured { peak_bytes: was.peak_bytes.max(live), largest_value: was.largest_value.max(size) });
    });
}

/// The schema's ceiling on a list's items and a map's entries (value-types.schema.json), and on a use's each.
const CEILING: u64 = 1024;

/// The image with every declared count over the ceiling read as the ceiling, for the schema check alone.
fn within_ceilings(v: &Json) -> Json {
    match v {
        Json::Object(map) => Json::Object(map.iter().map(|(k, v)| {
            let over = matches!(k.as_str(), "max_items" | "max_entries") && v.as_u64().is_some_and(|n| n > CEILING);
            (k.clone(), if over { Json::from(CEILING) } else { within_ceilings(v) })
        }).collect()),
        Json::Array(items) => Json::Array(items.iter().map(within_ceilings).collect()),
        other => other.clone(),
    }
}

impl Image {
    /// An image whose lists, maps and uses with each may declare more than 1,024 items, checked otherwise as
    /// [`Image::load`] checks it. Measurement only.
    pub fn load_past_ceilings(bytes: &[u8]) -> Result<Self, Refusal> {
        let json: Json = serde_json::from_slice(bytes).map_err(|e| Refusal::new("R_JSON", e.to_string()))?;
        let mut checked = within_ceilings(&json);
        let mut left_out = BTreeMap::new();
        crate::shape(&mut checked, &mut left_out)?;
        let image = if left_out.is_empty() { Self::checked(json, None, left_out)? } else { Self { left_out, ..Self::checked(json, None, BTreeMap::new())? } };
        match image.left_out.iter().next() {
            Some((id, why)) => Err(Refusal::new(why.code, format!("a measured image must load whole: {id}: {}", why.message))),
            None => Ok(image),
        }
    }
}

impl Inputs {
    /// Run with no step, time, value or memory budget. Measurement only.
    pub fn unbudgeted(mut self) -> Self {
        self.unbudgeted = true;
        self
    }
}

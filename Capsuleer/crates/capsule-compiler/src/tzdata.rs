// trace: BRN-0011 BRN-0012 BRN-0013 BRN-0027 BRN-0030 BRN-0038 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 IMP-0022
//! The zone rule table (capsuleer-schemas/tzdata/zones.json, written from the vendored IANA tzdata release by
//! scripts/tzdata_table.py), compiled in so every host checks zone names against the same release (ticket 2559).
//! A zone value must name a tzdata zone or link; an app image pins the rules of each zone its documents name that
//! the runtime can't work out on its own (UTC and the fixed Etc/GMT offsets).
use serde_json::Value;
use std::sync::OnceLock;

static TABLE: &str = include_str!("../../../capsuleer-schemas/tzdata/zones.json");

fn table() -> &'static Value {
    static PARSED: OnceLock<Value> = OnceLock::new();
    PARSED.get_or_init(|| serde_json::from_str(TABLE).expect("the committed tzdata table is JSON"))
}
/// The tzdata release the table was written from, such as 2026f.
pub(crate) fn version() -> &'static str {
    table()["version"].as_str().unwrap_or_default()
}
/// Whether tzdata has a zone or link of this name.
pub(crate) fn known(name: &str) -> bool {
    table()["zones"].get(name).is_some() || table()["links"].get(name).is_some()
}
/// The zones whose offset the runtime knows without rules (capsule-runtime's time::fixed_offset): UTC and Etc/GMT
/// with an offset of at most 12 hours west or 14 east.
pub(crate) fn fixed(name: &str) -> bool {
    if matches!(name, "UTC" | "Etc/UTC" | "Etc/GMT" | "Etc/GMT0" | "Etc/GMT+0" | "Etc/GMT-0") {
        return true;
    }
    let Some(rest) = name.strip_prefix("Etc/GMT") else { return false };
    let (sign, hours) = rest.split_at(rest.len().min(1));
    if hours.is_empty() || hours.len() > 2 || !hours.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let hours: u32 = hours.parse().unwrap_or(99);
    (sign == "+" && hours <= 12) || (sign == "-" && hours <= 14)
}
/// A zone's rules from the table, through its link when the name is one.
pub(crate) fn rules(name: &str) -> Option<&'static Value> {
    let zones = &table()["zones"];
    zones.get(name).or_else(|| table()["links"][name].as_str().and_then(|target| zones.get(target)))
}

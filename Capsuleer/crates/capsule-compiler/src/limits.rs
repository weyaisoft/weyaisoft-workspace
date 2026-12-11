// trace: REQ-0010 ARC-0007 BRN-0161
//! The platform limits (REQ-0010 step 3, ARC-0007 points 1, 2 and 4). A limit is a setting whose catalogue definition
//! has `limit`. A size bound in a value type (a text's max_bytes, a list's max_items, a map's max_entries) is a whole
//! number or names a limit, `{"limit": "<setting id>"}`, which stands for that setting's value in the world.
//!
//! The world's value of a limit is platform.settings's own value (REQ-0010 step 4, ARC-0007 points 1 and 5): one capsule
//! per world, at its top level, whose values are sparse, so a limit it holds no value for is its catalogue default.
use super::World;
use crate::{entries, integer, s, Diagnostic, Phase};
use serde_json::{json, Value};

/// The value-type fields that may name a limit: the size bounds, and an int's max (a count of items, a file's size).
pub(super) const BOUNDS: [&str; 4] = ["max_bytes", "max_items", "max_entries", "max"];
/// The one capsule that holds the world's value of each limit (ARC-0007 point 1).
pub(super) const PLATFORM: &str = "platform.settings";

/// A setting's catalogue definition. A world made by hand for a unit test may hold no setting table at all.
fn definition<'a>(w: &'a World, setting: &str) -> Option<&'a Value> {
    w.tables.get("setting").and_then(|t| t.get(setting)).map(|e| &e.value)
}
/// Whether a setting is a platform limit: its catalogue definition has `limit`.
pub(super) fn is_limit(w: &World, setting: &str) -> bool {
    definition(w, setting).is_some_and(|d| d["limit"].is_object())
}

/// platform.settings's own value of a limit, when the world holds platform.settings and it holds one.
pub(super) fn held(w: &World, setting: &str) -> Option<f64> {
    // A world made by hand for a unit test may hold no capsule table at all.
    w.tables.contains_key("capsule").then(|| w.get("capsule", PLATFORM)).flatten().and_then(|c| integer(&c["values"][setting]))
}

/// The world's value of a limit setting: platform.settings's own value, else the catalogue default.
pub(super) fn world(w: &World, setting: &str) -> Option<f64> {
    held(w, setting).or_else(|| definition(w, setting).and_then(|d| integer(&d["default"])))
}

/// A size bound as a number: a whole number, or a named limit's world value. None when it names no whole-number limit.
pub(super) fn bound(w: &World, b: &Value) -> Option<f64> {
    integer(b).or_else(|| {
        let id = b["limit"].as_str()?;
        is_limit(w, id).then(|| world(w, id)).flatten()
    })
}

/// The setting that caps a declared size bound: a list's items and a map's entries by data.list_items, a text's bytes
/// by data.text_bytes.
fn capping(field: &str) -> &'static str {
    if field == "max_bytes" {
        "data.text_bytes"
    } else {
        "data.list_items"
    }
}

/// Replaces every named limit in `v`, at any depth, by its world value. A name that isn't a whole-number limit is
/// left as written, and the types phase refuses it.
fn resolve_in(w: &World, v: &mut Value) {
    match v {
        Value::Object(o) => {
            for field in BOUNDS {
                if let Some(b) = o.get(field).filter(|b| b.get("limit").is_some()) {
                    if let Some(n) = bound(w, b) {
                        o.insert(field.into(), json!(n as i64));
                    }
                }
            }
            for (_, x) in o.iter_mut() {
                resolve_in(w, x);
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|x| resolve_in(w, x)),
        _ => {}
    }
}
fn names_limit(v: &Value) -> bool {
    match v {
        Value::Object(o) => {
            BOUNDS.iter().any(|f| o.get(*f).is_some_and(|b| b.get("limit").is_some())) || o.values().any(names_limit)
        }
        Value::Array(items) => items.iter().any(names_limit),
        _ => false,
    }
}

/// `v` with every named limit replaced by its world value (a copy only when it names one).
pub(super) fn resolved(w: &World, v: &Value) -> Value {
    let mut out = v.clone();
    if names_limit(v) {
        resolve_in(w, &mut out);
    }
    out
}

/// Where resolve_catalogue keeps each catalogue signature as written, under "<kind> <id>", so a change to
/// platform.settings resolves them again from what the catalogue names. A checked state carries it with the tables.
pub(super) const NAMED: &str = "limit.named";

/// Puts back each catalogue signature as written (NAMED), so the named limits its ports carry are names again: how the
/// widening of issue 985 reads a port's bound as it must be written (widen.rs).
pub(super) fn as_written(w: &mut World) {
    let written: Vec<(String, super::Entry)> = w.tables.get(NAMED)
        .map(|t| t.iter().map(|(key, e)| (key.clone(), e.clone())).collect()).unwrap_or_default();
    for (key, e) in written {
        let (kind, id) = key.split_once(' ').expect("a NAMED key is a kind and an id");
        if let Some(table) = w.tables.get_mut(kind) {
            table.insert(id.to_string(), e);
        }
    }
}

/// The catalogue's signatures (ops, events and effects) with every named limit replaced by its world value, so the
/// ports every capsule takes from them, and the image's, carry numbers. Each is resolved from the signature as written
/// (NAMED), so it can run again whenever platform.settings changes.
pub(super) fn resolve_catalogue(w: &mut World) {
    as_written(w);
    for kind in ["op", "event", "effect"] {
        if !w.tables.contains_key(kind) {
            continue;
        }
        let changed: Vec<(String, super::Entry, Value)> = w
            .table(kind)
            .iter()
            .filter(|(_, e)| names_limit(&e.value))
            .map(|(id, e)| (id.clone(), e.clone(), resolved(w, &e.value)))
            .collect();
        for (id, entry, value) in changed {
            let path = entry.path.clone();
            w.tables.entry(NAMED).or_default().insert(format!("{kind} {id}"), entry);
            w.tables.get_mut(kind).expect("checked above").insert(id, super::Entry { value, path });
        }
    }
}

fn issue_with_fix(
    errors: &mut Vec<Diagnostic>,
    phase: Phase,
    code: &'static str,
    cap: &str,
    path: &str,
    message: String,
    fix: &str,
) {
    let mut d = Diagnostic::new(phase, code, cap, path, message);
    d.fix = fix.into();
    errors.push(d);
}
fn refuse(errors: &mut Vec<Diagnostic>, cap: &str, path: &str, message: String, fix: &str) {
    issue_with_fix(errors, Phase::Types, "T_LIMIT", cap, path, message, fix);
}

/// One value type's size bounds, at every depth. A named limit must be a whole-number limit setting. A capsule's own
/// declared number (`declared`) must not be above the world's value of the limit that caps it, which is named.
pub(super) fn check(w: &World, vt: &Value, declared: bool, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
    if !vt.is_object() {
        return;
    }
    for field in BOUNDS {
        let b = &vt[field];
        if let Some(id) = b.get("limit").map(|id| s(id)) {
            let whole = definition(w, id).is_some_and(|d| d["value_type"]["kind"] == "int");
            if !is_limit(w, id) || !whole {
                refuse(
                    errors,
                    cap,
                    &format!("{path}.{field}"),
                    format!("{field} names {id}, which is not a platform limit with a whole-number value"),
                    "Name a limit setting from the catalogue, such as data.list_items or data.text_bytes.",
                );
            }
        } else if declared && field != "max" {
            // A declared int max is its own range; only a size is capped by a limit.
            let limit = capping(field);
            if let (Some(n), Some(most)) = (integer(b), world(w, limit)) {
                if n > most {
                    refuse(
                        errors,
                        cap,
                        &format!("{path}.{field}"),
                        format!("{field} {n} is above {limit}, which is {most} in this world"),
                        &format!("Declare at most {most}, or name the limit: {{\"limit\": \"{limit}\"}}."),
                    );
                }
            }
        }
    }
    for field in ["item", "value", "of"] {
        check(w, &vt[field], declared, cap, path, errors);
    }
    for field in ["fields", "cases"] {
        for (_, t) in entries(&vt[field]) {
            check(w, t, declared, cap, path, errors);
        }
    }
}

/// A use with each runs its component once per item: its max_items is a list's, so it is capped by data.list_items.
pub(super) fn each(w: &World, op: &Value, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
    if op["name"] != "use" || op["each"] != true {
        return;
    }
    if let (Some(n), Some(most)) = (integer(&op["max_items"]), world(w, "data.list_items")) {
        if n > most {
            refuse(
                errors,
                cap,
                &format!("{path}.max_items"),
                format!("max_items {n} is above data.list_items, which is {most} in this world"),
                &format!("Run the component over at most {most} items."),
            );
        }
    }
}

/// A_LIMIT_PLACE (ARC-0007 point 1): a limit's world value has one place, platform.settings. A group other than it may
/// not hold a limit setting's value.
pub(super) fn place(w: &World, id: &str, c: &Value, path: &str, errors: &mut Vec<Diagnostic>) {
    if c["type"]["id"] != "group" || id == PLATFORM {
        return;
    }
    for (key, _) in entries(&c["values"]) {
        if is_limit(w, key) {
            issue_with_fix(
                errors,
                Phase::Policy,
                "A_LIMIT_PLACE",
                id,
                &format!("{path}.values.{key}"),
                format!("{key} is a platform limit, whose world value only {PLATFORM} holds"),
                &format!("Set {key} on {PLATFORM}, or on a program or script for a lower budget of its own."),
            );
        }
    }
}

/// A_LIMIT_PLACE (ARC-0007 points 1 and 6): a stored system value for a limit setting, the world-wide "*" row or one
/// for a single capsule, is refused. Each store's "*" rows were moved into platform.settings by one system change set
/// (the core adoption), so a limit's world value has one place. Under a core whose group type can't hold the limit
/// (before core 35) the row is still the world's only place for it: a store stepping its setting catalogue there keeps
/// the row until the core adoption that follows the step moves it.
pub(super) fn stored(w: &World, v: &Value, path: &str, errors: &mut Vec<Diagnostic>) {
    let key = s(&v["setting"]);
    if v["scope"] != "system" || !is_limit(w, key) {
        return;
    }
    let group = w.tables.contains_key("type").then(|| w.get("type", "group")).flatten();
    if group.is_some_and(|t| ["off", "locked"].contains(&super::policy(t, key))) {
        return;
    }
    issue_with_fix(
        errors,
        Phase::Policy,
        "A_LIMIT_PLACE",
        s(&v["capsule"]),
        &format!("{path}.setting"),
        format!("{key} is a platform limit, whose world value only {PLATFORM} holds, not a stored system value"),
        &format!("Set {key} on {PLATFORM}, or on a program or script for a lower budget of its own."),
    );
}

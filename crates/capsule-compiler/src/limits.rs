// trace: REQ-0010 ARC-0007 BRN-0161
//! The platform limits (REQ-0010 step 3, ARC-0007 points 1, 2 and 4). A limit is a setting whose catalogue definition
//! has `limit`. A size bound in a value type (a text's max_bytes, a list's max_items, a map's max_entries) is a whole
//! number or names a limit, `{"limit": "<setting id>"}`, which stands for that setting's value in the world.
//!
//! The world's value is read as logic.rs's limit() reads the world layer today: the newest stored system value for
//! every capsule (`"*"`), else the catalogue default. Step 4 moves it to platform.settings's own values.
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

/// The world's value of a limit setting: the newest stored system value for every capsule, else its default.
pub(super) fn world(w: &World, setting: &str) -> Option<f64> {
    let mut newest: Option<&Value> = None;
    for e in &w.values {
        let v = &e.value;
        if v["setting"] == setting
            && v["scope"] == "system"
            && v["capsule"] == "*"
            && newest.is_none_or(|old| integer(&v["revision"]) > integer(&old["revision"]))
        {
            newest = Some(v);
        }
    }
    newest
        .and_then(|v| integer(&v["value"]))
        .or_else(|| definition(w, setting).and_then(|d| integer(&d["default"])))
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

/// The catalogue's signatures (ops, events and effects) with every named limit replaced by its world value, so the
/// ports every capsule takes from them, and the image's, carry numbers.
pub(super) fn resolve_catalogue(w: &mut World) {
    for kind in ["op", "event", "effect"] {
        if !w.tables.contains_key(kind) {
            continue;
        }
        let changed: Vec<(String, Value)> = w
            .table(kind)
            .iter()
            .filter(|(_, e)| names_limit(&e.value))
            .map(|(id, e)| (id.clone(), resolved(w, &e.value)))
            .collect();
        let table = w.tables.get_mut(kind).expect("the catalogue tables are made before any document is added");
        for (id, value) in changed {
            let path = table.get(&id).map(|e| e.path.clone()).unwrap_or_default();
            table.insert(id, super::Entry { value, path });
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
/// not hold a limit setting's value. The "*" stored system rows still hold today's world values until step 4 moves
/// them into platform.settings, so they are not refused yet.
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

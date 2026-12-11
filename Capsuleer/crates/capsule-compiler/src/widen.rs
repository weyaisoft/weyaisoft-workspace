// trace: REQ-0010 ARC-0007 BRN-0161
//! Widening the documents joined to a wider port (issue 985, ARC-0007 revision 5). A core that names a limit on an output
//! port makes that port wider than the ports already wired or bound to it, and the join rule refuses wider into narrower
//! (types.rs fits). The widening reads each refused join the check found, finds where the narrower side's type is written
//! (a port a capsule declares, an op's value_type, a variable's or state field's type) and raises that type's bounds to
//! what the wider side can carry, copying the bound as the wider side writes it, so a named limit stays named. It never
//! lowers a maximum or raises a minimum, so every value the narrower type held still fits. A raised type can make other
//! joins refuse in turn (a variable read elsewhere, a record wired on); the caller checks again and widens again until
//! the world is accepted or nothing more can be raised (lib.rs widen_documents).
use super::{limits, types, World};
use crate::{entries, integer, list, s, schema::Schemas};
use serde_json::{json, Value};
use std::collections::BTreeMap;

/// One raise: the capsule whose document holds a value type, the JSON pointer to that type within the capsule, and the
/// type it becomes.
#[derive(Clone, Debug)]
pub(crate) struct Raise {
    pub(crate) capsule: String,
    pub(crate) pointer: String,
    pub(crate) value: Value,
}

/// Where a port's value type is written, and how the port's type wraps it.
enum Origin {
    /// In a capsule's document, at a JSON pointer.
    Doc { capsule: String, pointer: String, wrap: Wrap },
    /// In the catalogue or a capsule type, which no world widens.
    Fixed,
}
#[derive(Clone, Copy, PartialEq)]
enum Wrap {
    /// The port carries the written type itself.
    Same,
    /// The port carries it as an optional.
    Optional,
    /// The port carries it with min_items 0 (a filtered list).
    Filtered,
    /// The port carries a list of it (a use with each).
    Each,
}

fn escape(key: &str) -> String {
    key.replace('~', "~0").replace('/', "~1")
}

/// `t` with each bound moved as far as `from`'s, so every value `from` carries fits it: a maximum raised (or dropped
/// when `from` has none), a minimum lowered. The shape and every other field stay `t`'s, and a bound comes over as
/// `from` writes it, so a named limit stays named. A bound already as wide is kept as written.
pub(super) fn raised(w: &World, t: &Value, from: &Value) -> Value {
    let (Some(to), Some(src)) = (t.as_object(), from.as_object()) else { return t.clone() };
    if t["kind"] != from["kind"] {
        return t.clone();
    }
    let int = t["kind"] == "int";
    let bound = |v: &Value| limits::bound(w, v);
    let mut out = to.clone();
    for key in ["max_bytes", "max_items", "max_entries", "max"] {
        if key == "max" && !int {
            continue;
        }
        let Some(have) = to.get(key) else { continue };
        match src.get(key) {
            None => {
                out.remove(key);
            }
            Some(given) => {
                if matches!((bound(given), bound(have)), (Some(g), Some(h)) if g > h) {
                    out.insert(key.into(), given.clone());
                }
            }
        }
    }
    if int {
        if let Some(have) = to.get("min") {
            match src.get("min") {
                None => {
                    out.remove("min");
                }
                Some(given) => {
                    if matches!((bound(given), bound(have)), (Some(g), Some(h)) if g < h) {
                        out.insert("min".into(), given.clone());
                    }
                }
            }
        }
    }
    if let Some(have) = to.get("min_items").and_then(integer) {
        let given = src.get("min_items").and_then(integer).unwrap_or(0.0);
        if given < have {
            out.insert("min_items".into(), json!(given as i64));
        }
    }
    for key in ["item", "value", "of"] {
        if t[key].is_object() && from[key].is_object() {
            out.insert(key.into(), raised(w, &t[key], &from[key]));
        }
    }
    for key in ["fields", "cases"] {
        if let Some(fields) = out.get_mut(key).and_then(Value::as_object_mut) {
            for (name, ft) in fields.iter_mut() {
                if from[key][name].is_object() {
                    *ft = raised(w, ft, &from[key][name]);
                }
            }
        }
    }
    Value::Object(out)
}

/// The world with each catalogue signature as written, so a port's type names the limits the catalogue names.
fn written(w: &World) -> World {
    let mut x = w.clone();
    limits::as_written(&mut x);
    x
}

/// The ports a capsule has in the written world, each with its value type as written.
fn ports_of(ww: &World, schemas: &Schemas, id: &str) -> Vec<Value> {
    ww.get("capsule", id).map(|c| types::ports(ww, schemas, c, "", &mut vec![])).unwrap_or_default()
}

/// Where a capsule's port's type is written: its own declaration first, else where its op's signature takes it from.
fn origin(ww: &World, id: &str, name: &str) -> Origin {
    let Some(c) = ww.get("capsule", id) else { return Origin::Fixed };
    if let Some(j) = list(&c["ports"]).iter().position(|p| p["name"] == name) {
        return Origin::Doc { capsule: id.into(), pointer: format!("/ports/{j}/value_type"), wrap: Wrap::Same };
    }
    if declared_by_type(ww, c, name) {
        return Origin::Fixed;
    }
    signature_origin(ww, c, name, 0)
}
fn declared_by_type(ww: &World, c: &Value, name: &str) -> bool {
    ww.get("type", s(&c["type"]["id"])).is_some_and(|t| list(&t["ports"]).iter().any(|p| p["name"] == name))
}
/// Where the op's signature takes a port's type from, setting aside the capsule's own declaration of it.
fn signature_origin(ww: &World, c: &Value, name: &str, depth: usize) -> Origin {
    let id = s(&c["id"]);
    let o = ww.op(c);
    let Some(e) = ww.get("op", s(&o["name"])) else { return Origin::Fixed };
    let doc = |pointer: String, wrap: Wrap| {
        // Only a type the capsule writes in its own op can be widened there; a capsule whose op comes from its type
        // has none.
        if c["logic"]["op"].is_object() && c.pointer(&pointer).is_some_and(Value::is_object) {
            Origin::Doc { capsule: id.into(), pointer, wrap }
        } else {
            Origin::Fixed
        }
    };
    if let Some(p) = list(&e["ports"]).iter().filter(|p| types::applies(&o, p)).find(|p| p["name"] == name) {
        let t = &p["type"];
        if let Some(v) = t.as_str() {
            // A type variable takes the type of the first declared port that shares it.
            let sig: Vec<&Value> = list(&e["ports"]).iter().filter(|p| types::applies(&o, p)).collect();
            for (j, d) in list(&c["ports"]).iter().enumerate() {
                if sig.iter().any(|p| p["name"] == d["name"] && p["type"] == v) {
                    return Origin::Doc { capsule: id.into(), pointer: format!("/ports/{j}/value_type"), wrap: Wrap::Same };
                }
            }
            return Origin::Fixed;
        }
        let Some(from) = t["from"].as_str() else { return Origin::Fixed };
        let vt = "/logic/op/value_type".to_string();
        let field = |key: &str, at: &Value| format!("{vt}/{key}/{}", escape(s(at)));
        return match from {
            "value_type" => doc(vt, Wrap::Same),
            "variable" => match ww.get("capsule", s(&o["variable"])) {
                Some(v) if v["logic"]["op"]["value_type"].is_object() => Origin::Doc {
                    capsule: s(&o["variable"]).into(),
                    pointer: vt,
                    wrap: Wrap::Same,
                },
                _ => Origin::Fixed,
            },
            "state_field" => match ww.get("capsule", s(&o["capsule"])) {
                Some(owner) if owner["state_fields"][s(&o["field"])]["value_type"].is_object() => Origin::Doc {
                    capsule: s(&o["capsule"]).into(),
                    pointer: format!("/state_fields/{}/value_type", escape(s(&o["field"]))),
                    wrap: Wrap::Same,
                },
                _ => Origin::Fixed,
            },
            "inner" => doc(format!("{vt}/of"), Wrap::Same),
            "optional_inner" => doc(format!("{vt}/of"), Wrap::Optional),
            "field" => {
                let required = list(&o["value_type"]["required"]).contains(&o["field"]);
                doc(field("fields", &o["field"]), if required { Wrap::Same } else { Wrap::Optional })
            }
            "case_value" => doc(field("cases", &o["case"]), Wrap::Same),
            "optional_case" => doc(field("cases", &o["case"]), Wrap::Optional),
            "result_type" => doc("/logic/op/result_type".into(), Wrap::Same),
            "list_item" => doc(format!("{vt}/item"), Wrap::Same),
            "optional_item" => doc(format!("{vt}/item"), Wrap::Optional),
            "map_value" => doc(format!("{vt}/value"), Wrap::Same),
            "optional_map_value" => doc(format!("{vt}/value"), Wrap::Optional),
            "filtered_list" => doc(vt, Wrap::Filtered),
            _ => Origin::Fixed,
        };
    }
    let vt = &o["value_type"];
    match s(&e["ports_from"]["source"]) {
        "record_fields" => {
            let field = entries(&vt["fields"]).map(|(f, _)| f.as_str())
                .find(|f| o["field_ports"].get(*f).map_or(*f == name, |p| p == name));
            match field {
                Some(f) => doc(format!("/logic/op/value_type/fields/{}", escape(f)), Wrap::Same),
                None => Origin::Fixed,
            }
        }
        "with_fields" if list(&o["fields"]).iter().any(|f| f == name) => {
            doc(format!("/logic/op/value_type/fields/{}", escape(name)), Wrap::Same)
        }
        "component" if depth < 8 => {
            let Some(component) = ww.get("capsule", s(&o["component"])) else { return Origin::Fixed };
            let inner = match list(&component["ports"]).iter().position(|p| p["name"] == name) {
                Some(j) => Origin::Doc { capsule: s(&component["id"]).into(), pointer: format!("/ports/{j}/value_type"), wrap: Wrap::Same },
                None => return Origin::Fixed,
            };
            match (inner, o["each"] == true) {
                (Origin::Doc { capsule, pointer, wrap: Wrap::Same }, true) => Origin::Doc { capsule, pointer, wrap: Wrap::Each },
                (inner, false) => inner,
                _ => Origin::Fixed,
            }
        }
        "script_outputs" => match types::container(ww, c) {
            Some(owner) => match list(&owner["ports"]).iter().position(|p| p["name"] == name && p["direction"] == "out") {
                Some(j) => Origin::Doc { capsule: s(&owner["id"]).into(), pointer: format!("/ports/{j}/value_type"), wrap: Wrap::Same },
                None => Origin::Fixed,
            },
            None => Origin::Fixed,
        },
        _ => Origin::Fixed,
    }
}

/// How many passes plan makes over the world before it stops: each pass moves every join one step on, and the longest
/// chain in the shipped worlds is under forty.
const PASSES: usize = 256;

/// The raises that make every join in the world fit, worked out in memory: each pass reads every join the check reads
/// (a wire, L_WIRE_TYPE; a binding, T_BINDING_TYPE; a port declared other than its op's signature, T_PORT_TYPE; ports
/// sharing a type variable, T_SHARED_TYPE; a list op and its per-item program, T_COMPONENT_INTERFACE), moves the narrower
/// side's written type as far as the wider side where it is written, and applies them to its copy of the world, until a
/// pass raises nothing. A side the catalogue or a capsule type fixes is left, so the check that follows still refuses it.
/// Each raise is the final type at its place.
pub(super) fn plan(w: &World, schemas: &Schemas) -> Vec<Raise> {
    let mut ww = written(w);
    let mut all: BTreeMap<(String, String), Value> = BTreeMap::new();
    for _ in 0..PASSES {
        let pending = scan(&ww, schemas);
        if pending.is_empty() {
            break;
        }
        let table = ww.tables.get_mut("capsule").expect("a checked world has capsules");
        for ((capsule, pointer), value) in pending {
            let Some(entry) = table.get(&capsule) else { continue };
            let mut entry = entry.clone();
            if let Some(slot) = entry.value.pointer_mut(&pointer) {
                *slot = value.clone();
            }
            table.insert(capsule.clone(), entry);
            all.insert((capsule, pointer), value);
        }
    }
    all.into_iter().map(|((capsule, pointer), value)| Raise { capsule, pointer, value }).collect()
}

/// One pass: the raises every join that doesn't fit asks for, merged per place.
fn scan(ww: &World, schemas: &Schemas) -> BTreeMap<(String, String), Value> {
    let mut pending: BTreeMap<(String, String), Value> = BTreeMap::new();
    let mut cache: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    let mut ports = |id: &str| -> Vec<Value> {
        cache.entry(id.to_string()).or_insert_with(|| ports_of(ww, schemas, id)).clone()
    };
    let find = |ports: &[Value], name: &str| ports.iter().find(|p| p["name"] == name).cloned();
    let resolved = |t: &Value| limits::resolved(ww, t);
    let capsules: Vec<(String, Value)> = ww.table("capsule").iter().map(|(id, e)| (id.clone(), e.value.clone())).collect();
    for (id, c) in &capsules {
        let id = id.as_str();
        // Wires: the source's every value fits the target.
        for wire in list(&c["wires"]) {
            let (from, to) = (&wire["from"], &wire["to"]);
            let a = find(&ports(s(&from["capsule"])), s(&from["port"]));
            let b = find(&ports(s(&to["capsule"])), s(&to["port"]));
            let (Some(a), Some(b)) = (a, b) else { continue };
            if !types::fits(ww, &a["value_type"], &b["value_type"]) {
                raise(ww, &mut pending, origin(ww, s(&to["capsule"]), s(&to["port"])), &a["value_type"]);
            }
        }
        // Bindings: a variable feeds an input, an output feeds the variable, a control's or input's value goes both ways
        // (as types.rs reads them); a program's output feeds the port bound to it.
        for b in list(&c["bindings"]) {
            let name = s(&b["port"]);
            let Some(p) = find(&ports(id), name) else { continue };
            let source = &b["source"];
            if source["kind"] == "output" {
                let target = s(&source["ref"]);
                let (program, port) = target.rsplit_once('/').unwrap_or((target, ""));
                if let Some(x) = find(&ports(program), port).filter(|x| !types::fits(ww, &x["value_type"], &p["value_type"])) {
                    raise(ww, &mut pending, origin(ww, id, name), &x["value_type"]);
                }
            } else if source["kind"] == "variable" {
                let var_id = s(&source["ref"]);
                let Some(v) = ww.get("capsule", var_id) else { continue };
                let var = ww.op(v)["value_type"].clone();
                if !var.is_object() {
                    continue;
                }
                let renderer = ww.get("type", s(&c["type"]["id"])).map_or("", |t| s(&t["renderer"]));
                let both = name == "value" && ["control", "input"].contains(&renderer);
                let out = p["direction"] == "out";
                if (!out || both) && !types::fits(ww, &var, &p["value_type"]) {
                    raise(ww, &mut pending, origin(ww, id, name), &var);
                }
                if (out || both) && !types::fits(ww, &p["value_type"], &var) && v["logic"]["op"]["value_type"].is_object() {
                    let at = Origin::Doc { capsule: var_id.into(), pointer: "/logic/op/value_type".into(), wrap: Wrap::Same };
                    raise(ww, &mut pending, at, &p["value_type"]);
                }
            }
        }
        // Declared ports against the op's signature: the same type, and ports sharing a type variable the same type.
        let o = ww.op(c);
        if let Some(e) = ww.get("op", s(&o["name"])) {
            if let Some(sig) = types::signature(ww, c, &o, e) {
                let declarations = types::declared(ww, c);
                let inherited = declarations.len() - list(&c["ports"]).len();
                let own = |j: usize| if j < inherited { Origin::Fixed } else {
                    Origin::Doc { capsule: id.into(), pointer: format!("/ports/{}/value_type", j - inherited), wrap: Wrap::Same }
                };
                let mut shared: BTreeMap<String, Vec<usize>> = BTreeMap::new();
                for (j, d) in declarations.iter().enumerate() {
                    let Some(port) = sig.iter().find(|p| p["name"] == d["name"]) else { continue };
                    let t = &port["type"];
                    if let Some(v) = t.as_str() {
                        shared.entry(v.to_string()).or_default().push(j);
                    } else if t.is_object() && t["kind"].is_string() && !types::same_type(&resolved(t), &resolved(&d["value_type"])) {
                        raise(ww, &mut pending, own(j), t);
                        raise(ww, &mut pending, signature_origin(ww, c, s(&d["name"]), 0), &d["value_type"]);
                    }
                }
                for (v, sharing) in shared {
                    // Under scale_when (math's mul and div) the ports share only a kind.
                    if sharing.len() < 2 || types::scaling(e, &o, &v) {
                        continue;
                    }
                    let first = resolved(&declarations[sharing[0]]["value_type"]);
                    if sharing.iter().all(|j| types::same_type(&first, &resolved(&declarations[*j]["value_type"]))) {
                        continue;
                    }
                    let mut union = declarations[sharing[0]]["value_type"].clone();
                    for j in &sharing {
                        union = raised(ww, &union, &declarations[*j]["value_type"]);
                    }
                    for j in sharing {
                        raise(ww, &mut pending, own(j), &union);
                    }
                }
            }
        }
        // A list op and the program it runs per item: its item type and the program's item input, and for reduce its
        // result type and the program's accumulator and out.
        if super::LIST_CALLS.contains(&s(&o["name"])) && c["logic"]["op"].is_object() {
            let comp_id = s(&o["component"]);
            if let Some(comp) = ww.get("capsule", comp_id) {
                let iface = types::declared(ww, comp);
                let inherited = iface.len() - list(&comp["ports"]).len();
                let mut pairs = vec![("item", "in", "/logic/op/value_type/item")];
                if o["name"] == "reduce" {
                    pairs.push(("accumulator", "in", "/logic/op/result_type"));
                    pairs.push(("out", "out", "/logic/op/result_type"));
                }
                for (name, direction, pointer) in pairs {
                    let Some(j) = iface.iter().position(|p| p["name"] == name && p["direction"] == direction) else { continue };
                    let Some(mine) = c.pointer(pointer).filter(|t| t.is_object()) else { continue };
                    if types::same_type(&resolved(mine), &resolved(&iface[j]["value_type"])) {
                        continue;
                    }
                    if j >= inherited {
                        let at = Origin::Doc { capsule: comp_id.into(), pointer: format!("/ports/{}/value_type", j - inherited), wrap: Wrap::Same };
                        raise(ww, &mut pending, at, mine);
                    }
                    raise(ww, &mut pending, Origin::Doc { capsule: id.into(), pointer: pointer.into(), wrap: Wrap::Same }, &iface[j]["value_type"]);
                }
            }
        }
    }
    pending
}

/// Moves the type written at `origin` as far as `from` (unwrapped as the port wraps it), on top of any raise this pass
/// already made there.
fn raise(ww: &World, pending: &mut BTreeMap<(String, String), Value>, origin: Origin, from: &Value) {
    let Origin::Doc { capsule, pointer, wrap } = origin else { return };
    let given = match wrap {
        Wrap::Same | Wrap::Filtered => from.clone(),
        Wrap::Optional if from["kind"] == "optional" => from["of"].clone(),
        Wrap::Each if from["kind"] == "list" => from["item"].clone(),
        _ => return,
    };
    let key = (capsule, pointer);
    let Some(current) = pending.get(&key).cloned()
        .or_else(|| ww.get("capsule", &key.0).and_then(|c| c.pointer(&key.1)).cloned()) else { return };
    let mut next = raised(ww, &current, &given);
    if wrap == Wrap::Filtered {
        // The port reads the list with min_items 0 whatever the written type says, so the written minimum stays.
        match current.get("min_items") {
            Some(m) => next["min_items"] = m.clone(),
            None => {
                next.as_object_mut().map(|o| o.remove("min_items"));
            }
        }
    }
    if next != current {
        pending.insert(key, next);
    }
}

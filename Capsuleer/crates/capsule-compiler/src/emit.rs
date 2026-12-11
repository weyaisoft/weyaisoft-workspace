// trace: BRN-0008 BRN-0009 BRN-0020 BRN-0039 REQ-0008 REQ-0009 REQ-0015 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0022
// trace: BRN-0025 REQ-0024 ARC-0011 IMP-0009 TST-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0023
// trace: ARC-0009 ARC-0012 BRN-0023
// trace: REQ-0047 REQ-0048 REQ-0050 ARC-0022 IMP-0026 BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036
//! The app image is derived from one checked snapshot; no runtime settings cache or secret values are stored here.
use super::{access, confidentiality, held_of, policy, types, World};
use crate::{
    canonical::{json as canonical, sha256, text_order},
    entries, integer, list, s,
    schema::Schemas,
    Diagnostic, Phase,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
fn error(code: &'static str, cap: &str, path: &str, message: impl Into<String>) -> Diagnostic {
    let mut e = Diagnostic::new(Phase::Emit, code, cap, path, message);
    e.fix =
        "Provide a complete, unambiguous checked snapshot and its installed image schema.".into();
    e
}
fn esc(key: &str) -> String {
    key.replace('~', "~0").replace('/', "~1")
}
fn source(kind: &str, id: &str, path: &str) -> Value {
    let mut v = json!({"path":path});
    v[kind] = json!(id);
    v
}
fn below(src: &Value, path: &str) -> Value {
    let mut v = src.clone();
    v["path"] = json!(format!("{}{path}", s(&src["path"])));
    v
}
/// Where a capsule's entry in the image holds a value-type descriptor, as the schemas type it: a port's value_type
/// (the image's resolved ports and the declaration's), a state field's value_type, and an op's value_type and
/// result_type (the declared op and the effective one). `*` is every entry of a list or map. Values (defaults, layer
/// values, constants) are never descriptors, so nothing below them is read. descriptor_positions_follow_the_schemas
/// keeps this table in step with capsule.schema.json and app-image.schema.json.
const DESCRIPTORS: [&str; 7] = [
    "/ports/*/value_type",
    "/declaration/ports/*/value_type",
    "/declaration/state_fields/*/value_type",
    "/declaration/logic/op/value_type",
    "/declaration/logic/op/result_type",
    "/execution/op/value_type",
    "/execution/op/result_type",
];
/// Where a descriptor holds further descriptors (value-types.schema.json): a list's item, a map's value, an optional's
/// or interval's of, an object's fields and a union's cases.
const NESTED: [&str; 5] = ["/item", "/value", "/of", "/fields/*", "/cases/*"];
/// Where a capsule's entry holds an op, whose unit parameters (its type variables' unit_param) name a unit.
const OPS: [&str; 2] = ["/declaration/logic/op", "/execution/op"];

/// Calls `f` with every value at `path` below `v`, where a `*` step is every entry of a list or map.
fn each<'a>(v: &'a Value, path: &str, f: &mut dyn FnMut(&'a Value)) {
    let Some(path) = path.strip_prefix('/') else {
        return f(v);
    };
    let (step, rest) = path.split_once('/').map_or((path, ""), |(step, rest)| (step, rest));
    let next: Vec<&Value> = match (step, v) {
        ("*", Value::Object(o)) => o.values().collect(),
        ("*", Value::Array(a)) => a.iter().collect(),
        _ => v.get(step).into_iter().collect(),
    };
    for n in next {
        if rest.is_empty() {
            f(n);
        } else {
            each(n, &format!("/{rest}"), f);
        }
    }
}

/// The units a descriptor names: its own, when its kind carries one (`kinds`, from the value-types schema), and those
/// of the descriptors nested in it.
fn descriptor_units(vt: &Value, kinds: &BTreeSet<String>, units: &mut BTreeSet<String>) {
    if kinds.contains(s(&vt["kind"])) {
        if let Some(unit) = vt["unit"].as_str() {
            units.insert(unit.to_string());
        }
    }
    for at in NESTED {
        each(vt, at, &mut |t| descriptor_units(t, kinds, units));
    }
}
fn pin(w: &World, id: &str) -> Result<Value, Diagnostic> {
    let c = w.get("capsule", id).ok_or_else(|| {
        error(
            "E_EMIT_PIN",
            id,
            "$",
            format!("cannot pin unknown capsule {id}"),
        )
    })?;
    Ok(json!({"capsule":id,"revision":c["revision"]}))
}
fn port_pin(w: &World, v: &Value) -> Result<Value, Diagnostic> {
    let mut p = pin(w, s(&v["capsule"]))?;
    p["port"] = v["port"].clone();
    Ok(p)
}
fn node(w: &World, id: &str, src: Value) -> Result<Value, Diagnostic> {
    let mut p = pin(w, id)?;
    p["source"] = src;
    Ok(p)
}
fn expanded_text(w: &World, c: &Value, seen: &mut BTreeSet<String>) -> Result<Value, Diagnostic> {
    let mut text = c["text"].clone();
    if let Some(parent) = c["family"]["of"].as_str() {
        if !seen.insert(parent.into()) {
            return Err(error(
                "E_EMIT_FAMILY",
                s(&c["id"]),
                "/family",
                "family expansion contains a cycle",
            ));
        }
        let family = w.get("capsule", parent).ok_or_else(|| {
            error(
                "E_EMIT_FAMILY",
                s(&c["id"]),
                "/family",
                "family is unavailable",
            )
        })?;
        let inherited = expanded_text(w, family, seen)?;
        for field in ["intent", "description"] {
            if inherited[field].is_string() {
                text[field] = inherited[field].clone();
            }
        }
        seen.remove(parent);
    }
    Ok(text)
}
fn order_strings(values: &mut [Value]) {
    values.sort_by(|a, b| text_order(s(a), s(b)));
}

/// A typed value's capsule references (by JSON Pointer), the value kinds it holds and the zones it names.
struct Found<'a> {
    refs: &'a mut BTreeMap<String, String>,
    kinds: &'a mut BTreeSet<String>,
    zones: &'a mut BTreeSet<String>,
}
fn typed(w: &World, vt: &Value, v: &Value, at: &str, found: &mut Found) {
    if v.is_null() || !vt.is_object() {
        return;
    }
    let kind = s(&vt["kind"]);
    found.kinds.insert(kind.into());
    match kind {
        "ref" if vt["to"] == "capsule" && v.is_string() => {
            found.refs.insert(at.into(), s(v).into());
        }
        // Ticket 2559: the zones a document names, whose rules the image pins.
        "zone" if v.is_string() => {
            found.zones.insert(s(v).into());
        }
        "optional" => typed(w, &vt["of"], v, at, found),
        "list" => {
            for (i, x) in list(v).iter().enumerate() {
                typed(w, &vt["item"], x, &format!("{at}/{i}"), found)
            }
        }
        "map" | "object" => {
            for (key, x) in entries(v) {
                let t = if kind == "map" {
                    &vt["value"]
                } else {
                    &vt["fields"][key]
                };
                typed(w, t, x, &format!("{at}/{}", esc(key)), found)
            }
        }
        "union" => typed(w, &vt["cases"][s(&v["case"])], &v["value"], &format!("{at}/value"), found),
        "interval" => {
            for key in ["lo", "hi", "best"] {
                typed(w, &vt["of"], &v[key], &format!("{at}/{key}"), found)
            }
        }
        "menu" => menu_refs(&v["items"], &format!("{at}/items"), found.refs),
        "keymap" => {
            for (i, b) in list(&v["bindings"]).iter().enumerate() {
                let target = &b["target"];
                let at = format!("{at}/bindings/{i}/target");
                for key in ["capsule", "menu"] {
                    if let Some(id) = target[key].as_str() {
                        found.refs.insert(format!("{at}/{key}"), id.into());
                    }
                }
                if target["kind"] == "setting" && target.get("value").is_some() {
                    if let Some(d) = w.get("setting", s(&target["setting"])) {
                        typed(w, &d["value_type"], &target["value"], &format!("{at}/value"), found)
                    }
                }
            }
        }
        _ => {}
    }
}
fn menu_refs(rows: &Value, at: &str, refs: &mut BTreeMap<String, String>) {
    for (i, item) in list(rows).iter().enumerate() {
        let at = format!("{at}/{i}");
        if item["kind"] == "menu" {
            refs.insert(format!("{at}/menu"), s(&item["menu"]).into());
        } else if item["kind"] == "submenu" {
            menu_refs(&item["items"], &format!("{at}/items"), refs)
        }
    }
}
fn residual(
    w: &World,
    c: &Value,
    schemas: &Schemas,
    kinds: &mut BTreeSet<String>,
    zones: &mut BTreeSet<String>,
) -> BTreeMap<String, String> {
    let rules = &schemas.docs["urn:capsuleer:app-image:1"]["$defs"]["ResidualReferences"]["const"];
    let mut refs = BTreeMap::new();
    let o = &c["logic"]["op"];
    for rule in list(&rules["op_params"]) {
        let param = s(&rule["param"]);
        if list(&rule["ops"]).contains(&o["name"])
            && (rule.get("when_on").is_none() || list(&rule["when_on"]).contains(&o["on"]))
        {
            if o[param].is_string() {
                refs.insert(format!("/declaration/logic/op/{param}"), s(&o[param]).into());
            }
            // A list parameter (an event trigger's from) names a capsule at each position.
            for (i, id) in list(&o[param]).iter().enumerate() {
                refs.insert(format!("/declaration/logic/op/{param}/{i}"), s(id).into());
            }
        }
    }
    for (i, b) in list(&c["bindings"]).iter().enumerate() {
        if list(&rules["binding_kinds"]).contains(&b["source"]["kind"]) {
            refs.insert(
                format!("/declaration/bindings/{i}/source/ref"),
                s(&b["source"]["ref"]).into(),
            );
        }
    }
    let mut found = Found { refs: &mut refs, kinds, zones };
    for (key, v) in entries(&c["values"]) {
        if let Some(d) = w.get("setting", key) {
            typed(w, &d["value_type"], v, &format!("/declaration/values/{}", esc(key)), &mut found)
        }
    }
    for (key, f) in entries(&c["state_fields"]) {
        typed(w, &f["value_type"], &f["default"], &format!("/declaration/state_fields/{}/default", esc(key)), &mut found)
    }
    if o.get("value").is_some() {
        typed(w, &o["value_type"], &o["value"], "/declaration/logic/op/value", &mut found)
    }
    // A variable's as_of names the zone its starting value's dates move in (#742), whose rules the image pins.
    if let Some(zone) = o["as_of"]["zone"].as_str() {
        found.zones.insert(zone.into());
    }
    refs
}
fn digest(schemas: &Schemas, kinds: &BTreeSet<String>) -> Result<String, Diagnostic> {
    let mut pending = vec!["urn:capsuleer:app-image:1".to_string()];
    // The same schema ids used by the shared typed-value checker; these are also its literal schema lookups.
    for kind in kinds {
        if let Some(id) = value_schema(kind) {
            pending.push(id.into());
        }
    }
    fn refs(v: &Value, pending: &mut Vec<String>) {
        match v {
            Value::Array(a) => {
                for v in a {
                    refs(v, pending)
                }
            }
            Value::Object(o) => {
                if let Some(r) = o.get("$ref").and_then(Value::as_str) {
                    let uri = r.split('#').next().unwrap();
                    if !uri.is_empty() {
                        pending.push(uri.into());
                    }
                }
                for v in o.values() {
                    refs(v, pending)
                }
            }
            _ => {}
        }
    }
    let mut reached = BTreeSet::new();
    while let Some(id) = pending.pop() {
        if !reached.insert(id.clone()) {
            continue;
        }
        let doc = schemas.docs.get(&id).ok_or_else(|| {
            error(
                "E_EMIT_SCHEMA",
                "",
                "$.built_against.schema_index",
                format!("image depends on missing schema {id}"),
            )
        })?;
        refs(doc, &mut pending);
    }
    let mut ids = reached.into_iter().map(Value::String).collect::<Vec<_>>();
    order_strings(&mut ids);
    Ok(sha256(canonical(&json!(ids)).as_bytes()))
}
fn value_schema(kind: &str) -> Option<&'static str> {
    match kind {
        "menu" => Some("urn:capsuleer:menu:1"),
        "keymap" => Some("urn:capsuleer:keymap:1"),
        "style" => Some("urn:capsuleer:design:1"),
        _ => None,
    }
}
fn wires(w: &World, c: &Value) -> Result<Value, Diagnostic> {
    let id = s(&c["id"]);
    let mut rows = vec![];
    for (i, wire) in list(&c["wires"]).iter().enumerate() {
        rows.push(json!({"from":port_pin(w,&wire["from"])? ,"to":port_pin(w,&wire["to"])? ,"source":source("capsule",id,&format!("/wires/{i}"))}));
    }
    rows.sort_by(|a, b| {
        text_order(s(&a["to"]["capsule"]), s(&b["to"]["capsule"]))
            .then_with(|| text_order(s(&a["to"]["port"]), s(&b["to"]["port"])))
    });
    Ok(json!(rows))
}
fn owned(w: &World, id: &str) -> Vec<String> {
    w.table("capsule")
        .iter()
        .filter(|(_, e)| types::container(w, &e.value).is_some_and(|c| s(&c["id"]) == id))
        .map(|(id, _)| id.clone())
        .collect()
}
fn program(w: &World, c: &Value) -> Result<Value, Diagnostic> {
    let id = s(&c["id"]);
    let mut nodes = owned(w, id).into_iter().collect::<BTreeSet<_>>();
    for wire in list(&c["wires"]) {
        for end in ["from", "to"] {
            let x = s(&wire[end]["capsule"]);
            if x != id {
                nodes.insert(x.into());
            }
        }
    }
    let mut incoming = nodes
        .iter()
        .map(|n| (n.clone(), BTreeSet::new()))
        .collect::<BTreeMap<_, _>>();
    for wire in list(&c["wires"]) {
        let from = s(&wire["from"]["capsule"]);
        let to = s(&wire["to"]["capsule"]);
        // Stateful destinations consume their previous state; their update does not order this evaluation.
        let stateful = w.get("capsule", to).is_some_and(|c| {
            w.get("op", s(&w.op(c)["name"]))
                .is_some_and(|o| o["stateful"] == true)
        });
        if from != id && to != id && !stateful {
            incoming.get_mut(to).unwrap().insert(from.to_string());
        }
    }
    let mut order = vec![];
    while !incoming.is_empty() {
        let next = incoming
            .iter()
            .filter(|(_, i)| i.is_empty())
            .map(|(id, _)| id)
            .min_by(|a, b| text_order(a, b))
            .cloned()
            .ok_or_else(|| {
                error(
                    "E_EMIT_ORDER",
                    id,
                    "/wires",
                    "program has no acyclic evaluation order",
                )
            })?;
        incoming.remove(&next);
        for edges in incoming.values_mut() {
            edges.remove(&next);
        }
        order.push(node(w, &next, source("capsule", &next, ""))?);
    }
    let mut out = json!({"revision":c["revision"],"order":order,"wires":wires(w,c)?,"source":source("capsule",id,"")});
    if c["verdict"].is_object() {
        let mut p = port_pin(w, &c["verdict"])?;
        p["source"] = source("capsule", id, "/verdict");
        out["verdict"] = p;
    }
    Ok(out)
}
fn script(w: &World, c: &Value) -> Result<Value, Diagnostic> {
    let id = s(&c["id"]);
    let mut steps = owned(w, id);
    steps.sort_by(|a, b| text_order(a, b));
    let steps = steps
        .iter()
        .map(|n| node(w, n, source("capsule", n, "")))
        .collect::<Result<Vec<_>, _>>()?;
    let mut edges = vec![];
    for (i, e) in list(&c["flow"]).iter().enumerate() {
        let mut out = json!({"from":pin(w,s(&e["from"]))?,"exit":e["exit"],"to":pin(w,s(&e["to"]))?,"source":source("capsule",id,&format!("/flow/{i}"))});
        if e["codes"].is_array() {
            let mut codes = list(&e["codes"]).to_vec();
            order_strings(&mut codes);
            out["codes"] = json!(codes);
        }
        edges.push(out);
    }
    edges.sort_by(|a, b| {
        text_order(s(&a["from"]["capsule"]), s(&b["from"]["capsule"]))
            .then_with(|| text_order(s(&a["exit"]), s(&b["exit"])))
            .then_with(|| text_order(s(&a["to"]["capsule"]), s(&b["to"]["capsule"])))
            .then_with(|| text_order(&canonical(&a["codes"]), &canonical(&b["codes"])))
    });
    let mut out = json!({"revision":c["revision"],"steps":steps,"edges":edges,"wires":wires(w,c)?,"source":source("capsule",id,"")});
    if let Some(end) = c["finally"].as_str() {
        out["finally"] = node(w, end, source("capsule", id, "/finally"))?;
    }
    Ok(out)
}
fn machine(w: &World, c: &Value) -> Result<Value, Diagnostic> {
    let id = s(&c["id"]);
    let m = &c["machine"];
    let mut states = json!({});
    for (i, state) in list(&m["states"]).iter().enumerate() {
        let mut out = json!({"source":source("capsule",id,&format!("/machine/states/{i}"))});
        // BRN-0130: nesting, regions and history, as declared.
        for key in ["parent", "initial", "parallel", "history"] {
            if let Some(v) = state.get(key) {
                out[key] = v.clone();
            }
        }
        for phase in ["entry", "exit"] {
            out[phase] = json!(list(&state[phase])
                .iter()
                .enumerate()
                .map(|(j, n)| node(
                    w,
                    s(n),
                    source("capsule", id, &format!("/machine/states/{i}/{phase}/{j}"))
                ))
                .collect::<Result<Vec<_>, _>>()?);
        }
        states[s(&state["name"])] = out;
    }
    let mut transitions = vec![];
    for (i, t) in list(&m["transitions"]).iter().enumerate() {
        let mut out = t.clone();
        out["priority"] = json!(integer(&t["priority"]).unwrap_or(0.0));
        out["source"] = source("capsule", id, &format!("/machine/transitions/{i}"));
        if t["guard"].is_object() {
            out["guard"] = port_pin(w, &t["guard"])?;
        }
        transitions.push(out);
    }
    transitions.sort_by(|a, b| {
        text_order(s(&a["from"]), s(&b["from"]))
            .then_with(|| text_order(s(&a["event"]), s(&b["event"])))
            .then_with(|| {
                integer(&b["priority"])
                    .unwrap()
                    .partial_cmp(&integer(&a["priority"]).unwrap())
                    .unwrap()
            })
            .then_with(|| text_order(s(&a["to"]), s(&b["to"])))
    });
    let mut nodes = w
        .table("capsule")
        .iter()
        .filter(|(_, e)| s(&e.value["home"]["capsule"]) == id)
        .map(|(id, _)| id.clone())
        .collect::<Vec<_>>();
    nodes.sort_by(|a, b| text_order(a, b));
    let mut out = json!({"revision":c["revision"],"initial":m["initial"],"max_steps_per_event":m["max_steps_per_event"],"states":states,"transitions":transitions,"nodes":nodes.iter().map(|n|node(w,n,source("capsule",n,""))).collect::<Result<Vec<_>,_>>()?,"wires":wires(w,c)?,"source":source("capsule",id,"/machine")});
    if let Some(variable) = m["state_variable"].as_str() {
        out["state_variable"] = node(w, variable, source("capsule", id, "/machine/state_variable"))?;
    }
    Ok(out)
}
fn default_layers(definition: &Value, source: &Value) -> Value {
    let scopes = below(source, "/scopes");
    let shared = list(&definition["scopes"]).iter().find(|v| ["system","shared","locale"].contains(&s(v)));
    json!({"catalogue_default":{"value":definition["default"],"source":below(source,"/default")},
        "type_default":{"empty":true},"own":{"empty":true},
        "shared":shared.map_or_else(||json!({"closed":"scope","source":scopes}),|v|json!({"store":v,"source":scopes})),
        "personal":if list(&definition["scopes"]).iter().any(|v|v == "personal") {json!({"store":"personal","source":scopes})} else {json!({"closed":"scope","source":scopes})},
        "global_override":{"store":"override","source":scopes}})
}
/// Whether a capsule accepts a catalogue action: every argument takes one of its settings or a setting's value, and so
/// needs a setting its type's policy leaves on (`on` counts them), or another capsule or a capsule's name, which any
/// image has; an action with no arguments needs none. BRN-0135 (core 24): the action's needs hold too - each setting
/// it writes at policy on (`policy_on`), a type with a renderer (`drawn`) and a capsule a script's button trigger names
/// (`pressable`). The capability matrix lists a type's actions by the same rule (goal 16, REQ-0050).
pub(super) fn accepts(action: &Value, on: usize, policy_on: &dyn Fn(&str) -> bool, drawn: bool, pressable: bool) -> bool {
    let needs = &action["needs"];
    list(&action["arguments"]).iter().all(|arg| match s(&arg["values"]) {
        "settings_on" | "setting_value" => on > 0,
        "capsule" | "title" => true,
        _ => false,
    }) && list(&needs["settings_on"]).iter().all(|id| policy_on(s(id)))
        && (needs["drawn"] != true || drawn)
        && (needs["pressable"] != true || pressable)
}
/// The capsules a script's button trigger names (IMP-0005): each takes a press.
fn pressable(w: &World) -> BTreeSet<String> {
    w.table("capsule").values().map(|e| &e.value["logic"]["op"])
        .filter(|op| op["name"] == "trigger" && op["on"] == "button")
        .filter_map(|op| op["ref"].as_str().map(str::to_string)).collect()
}
pub(super) fn build(
    w: &World,
    documents: &[(String, Value)],
    schemas: &Schemas,
) -> Result<Value, Vec<Diagnostic>> {
    build_inner(w, documents, schemas).map_err(|e| vec![e])
}
fn build_inner(
    w: &World,
    documents: &[(String, Value)],
    schemas: &Schemas,
) -> Result<Value, Diagnostic> {
    if !schemas.docs.contains_key("urn:capsuleer:app-image:1") {
        return Err(error(
            "E_EMIT_SCHEMA",
            "",
            "$",
            "the installed app-image schema is missing",
        ));
    }
    let mut setting_sources = BTreeMap::new();
    let mut type_sources = BTreeMap::new();
    let mut op_sources = BTreeMap::new();
    let mut text = json!({});
    // Package units and effect actions by id; the image carries those it names.
    let mut package_units = BTreeMap::new();
    let mut package_effects = BTreeMap::new();
    let mut core = 0.0f64;
    let mut catalogue = 0.0f64;
    for (_, doc) in documents {
        let tag = s(&doc["schema"]);
        if tag == "capsuleer/core@1" {
            core = core.max(integer(&doc["version"]).unwrap_or(0.0));
        }
        if tag == "capsuleer/setting-catalogue@1" {
            catalogue = catalogue.max(integer(&doc["version"]).unwrap_or(0.0));
        }
        for (field, table) in [
            ("settings", &mut setting_sources),
            ("types", &mut type_sources),
            ("ops", &mut op_sources),
        ] {
            for item in list(&doc[field]) {
                let name = s(&item[if field == "ops" { "name" } else { "id" }]);
                let src = if tag == "capsuleer/package@1" {
                    source(
                        "package",
                        s(&doc["name"]),
                        &format!("/{field}/{}", esc(name)),
                    )
                } else {
                    source(
                        "catalogue",
                        if tag == "capsuleer/setting-catalogue@1" {
                            "settings"
                        } else {
                            "core"
                        },
                        &format!("/{field}/{}", esc(name)),
                    )
                };
                table.insert(name.to_string(), src);
            }
        }
        if tag == "capsuleer/capsule-type@1" {
            type_sources.insert(s(&doc["id"]).into(), source("type", s(&doc["id"]), ""));
        }
        if tag == "capsuleer/package@1" {
            for u in list(&doc["units"]) {
                let id = s(&u["id"]);
                package_units.insert(
                    id.to_string(),
                    json!({"dimension":u["dimension"],"scale":u["scale"],"source":source("package",s(&doc["name"]),&format!("/units/{}",esc(id)))}),
                );
            }
            for e in list(&doc["effects"]) {
                let id = s(&e["id"]);
                package_effects.insert(
                    id.to_string(),
                    json!({"handler":e["handler"],"moves_money":e["moves_money"],"needs_approval":e["needs_approval"],"source":source("package",s(&doc["name"]),&format!("/effects/{}",esc(id)))}),
                );
            }
        }
        let (locale, values, src) = if tag == "capsuleer/text@1" {
            (
                s(&doc["locale"]),
                &doc["entries"],
                source("text", s(&doc["locale"]), "/entries"),
            )
        } else if tag == "capsuleer/package@1" {
            (
                "en-GB",
                &doc["text"],
                source("package", s(&doc["name"]), "/text"),
            )
        } else {
            continue;
        };
        if !text[locale].is_object() {
            text[locale] = json!({});
        }
        for (key, v) in entries(values) {
            text[locale][key] = json!({"text":v,"source":below(&src,&format!("/{}",esc(key)))});
        }
    }
    let mut errors = vec![];
    let typed_world = types::typed(w, schemas, &mut errors);
    if let Some(e) = errors.into_iter().next() {
        return Err(error("E_EMIT_PORTS", &e.capsule, &e.path, e.message));
    }
    let ports = &typed_world.ports;
    // What a trace of a run must hide (REQ-0041, REQ-0051): the checker's own confidentiality labels, so a runtime
    // trace redacts exactly what capc's trace check asks of it.
    let labels = confidentiality::labels(w, ports);
    // The image carries every theme the world holds; `theme` is appearance.theme's default, so readers of one theme keep
    // working. Each theme a person can pick must be one the image carries: appearance.theme refers to a held theme,
    // which the value check holds to the world, so only its default is checked here (and a choice list's values).
    let choice = w.get("setting", "appearance.theme").ok_or_else(|| {
        error("E_EMIT_THEME", "", "$.theme", "the catalogue has no appearance.theme setting")
    })?;
    for id in list(&choice["value_type"]["values"]).iter().chain([&choice["default"]]) {
        if !w.themes.contains_key(s(id)) {
            return Err(error("E_EMIT_THEME", "", "$.themes", format!("appearance.theme offers the theme {}, which isn't shipped", s(id))));
        }
    }
    // FAIL-0015: the image carries each theme as readers see it, a based theme's missing tokens filled from its base.
    for (id, theme) in &w.themes {
        if !theme["based_on"].is_null() && w.theme_base(theme).is_none() {
            return Err(error("E_EMIT_THEME", "", &format!("$.themes.{id}.based_on"), format!(
                "the theme {id} is based on {}, which isn't a held theme other than itself with no base of its own", s(&theme["based_on"]))));
        }
    }
    let themes = w.themes_resolved();
    let theme = &themes[s(&choice["default"])];
    // A switch restyles through the same token names, so every theme declares the default theme's tokens and kinds; the
    // wallpaper, density and shape tokens are each theme's own choice (goal 22), and a theme without one draws none.
    let kinds = |t: &Value| entries(&t["tokens"]).filter(|(_, token)| !crate::resolve::OPTIONAL_TOKEN_KINDS.contains(&s(&token["kind"])))
        .map(|(name, token)| (name.clone(), token["kind"].clone())).collect::<BTreeMap<_, _>>();
    for (id, other) in &themes {
        if kinds(other) != kinds(theme) {
            return Err(error("E_EMIT_THEME", "", &format!("$.themes.{id}.tokens"), format!(
                "the theme {id} must declare the same tokens, of the same kinds, as the default theme {}", s(&choice["default"]))));
        }
    }
    let mut image = json!({"schema":"capsuleer/app-image@1","format_version":1,"built_against":{"core":core,"setting_catalogue":catalogue,"schema_index":""},"theme":theme,"themes":themes,"capsules":{},"programs":{},"scripts":{},"machines":{},"text":text});
    let mut kinds = BTreeSet::new();
    let mut zones = BTreeSet::new();
    let mut package_settings = serde_json::Map::new();
    for (id, entry) in w.table("setting") {
        if let Some(src) = setting_sources.get(id).filter(|src| src.get("package").is_some()) {
            typed(w,&entry.value["value_type"],&entry.value["default"],"",&mut Found{refs:&mut BTreeMap::new(),kinds:&mut kinds,zones:&mut zones});
            package_settings.insert(id.clone(),json!({"definition":entry.value,"layers":default_layers(&entry.value,src),"source":src}));
        }
    }
    if !package_settings.is_empty() { image["settings"] = Value::Object(package_settings); }
    let mut capsules = Vec::with_capacity(w.table("capsule").len());
    let pressed = pressable(w);
    for (id, entry) in w.table("capsule") {
        let c = &entry.value;
        let tid = s(&c["type"]["id"]);
        let t = w
            .get("type", tid)
            .ok_or_else(|| error("E_EMIT_TYPE", id, "/type", "capsule type is unavailable"))?;
        let type_src = type_sources
            .get(tid)
            .cloned()
            .unwrap_or_else(|| source("type", tid, ""));
        // A held copy and a use running one carry the ids as written in their declaration (decision
        // use_revision_latest); the compiled forms and pins name the copies, which the image keeps beside today's.
        let declaration = w.as_written(id, c);
        let held = held_of(id);
        let mut out = json!({"declaration":declaration,"renderer":t["renderer"],"text":expanded_text(w,c,&mut BTreeSet::new())?,"ports":[],"settings":{},"capabilities":[],"source":source("capsule",id,"")});
        // A type with no renderer (ticket 2536, a named layout) is never drawn: its entry names none.
        if t["renderer"].is_null() {
            out.as_object_mut().unwrap().remove("renderer");
        }
        if let Some((capsule, component, revision)) = held {
            out["held"] = json!({"capsule":capsule,"component":component,"revision":revision});
        }
        if let Some((_, component, _)) = c["logic"]["op"]["component"].as_str().and_then(held_of) {
            out["offer"] = json!({"component":component,"revision":w.get("capsule", component).map(|x| x["revision"].clone())});
        }
        let op = w.op(c);
        out["execution"] = if op.is_null() { Value::Null } else {
            let src = if c["logic"]["op"].is_object() { source("capsule", id, "/logic/op") } else { below(&type_src, "/logic") };
            json!({"op": op, "source": src})
        };
        if let Some(home) = c["home"]["capsule"].as_str() {
            let mut p = pin(w, home)?;
            p["host"] = c["home"]["host"].clone();
            out["home"] = p;
        }
        if let Some(family) = c["family"]["of"].as_str() {
            let mut provides = vec![];
            for field in ["intent", "description"] {
                if out["text"][field].is_string() {
                    provides.push(format!("/text/{field}"));
                }
            }
            provides.sort_by(|a, b| text_order(a, b));
            out["family"] =
                json!({"of":pin(w,family)?,"binding":c["family"]["binding"],"provides":provides});
        }
        let refs = residual(w, c, schemas, &mut kinds, &mut zones);
        let mut pins = json!({});
        for (at, target) in refs {
            pins[at] = pin(w, &target)?;
        }
        if !pins.as_object().unwrap().is_empty() {
            out["pins"] = pins;
        }
        let mut resolved = ports.get(id).cloned().unwrap_or_default();
        for p in &mut resolved {
            // Signatures supply types and directions; confidentiality remains the declaration's flag.
            // The types phase concatenates type ports before capsule ports when matching declarations.
            if let Some(d) = list(&t["ports"])
                .iter()
                .chain(list(&c["ports"]).iter())
                .find(|d| d["name"] == p["name"])
            {
                if let Some(secret) = d.get("secret") {
                    p["secret"] = secret.clone();
                }
            }
            let declared = list(&c["ports"])
                .iter()
                .position(|d| d["name"] == p["name"]);
            let type_port = list(&t["ports"]).iter().find(|d| d["name"] == p["name"]);
            p["source"] = if let Some(i) = declared {
                source("capsule", id, &format!("/ports/{i}"))
            } else if type_port.is_some() {
                below(&type_src, &format!("/ports/{}", esc(s(&p["name"]))))
            } else {
                op_sources
                    .get(s(&w.op(c)["name"]))
                    .cloned()
                    .unwrap_or_else(|| source("capsule", id, "/logic/op"))
            };
            for flag in ["required", "many"] {
                if p[flag].is_null() {
                    p.as_object_mut().unwrap().remove(flag);
                }
            }
        }
        resolved.sort_by(|a, b| {
            text_order(s(&a["direction"]), s(&b["direction"]))
                .then_with(|| text_order(s(&a["name"]), s(&b["name"])))
        });
        let mut confidential = json!({});
        let hidden: BTreeSet<&str> = resolved.iter().map(|p| s(&p["name"])).filter(|name| labels.port(id, name)).collect();
        let mut hidden: Vec<&str> = hidden.into_iter().collect();
        hidden.sort_by(|a, b| text_order(a, b));
        if !hidden.is_empty() {
            confidential["ports"] = json!(hidden);
        }
        for (field, on) in [("outcome", labels.outcome(id)), ("reached", labels.reached(id))] {
            if on {
                confidential[field] = json!(true);
            }
        }
        // A secret port that only one secret capsule can reach names it as a redacted record's handle; where more
        // could arrive, the record names none (types::secret_record).
        // A list of pairs, not a map keyed by port: a port named token beside a capsule id reads as a credential.
        let mut handles = vec![];
        for p in resolved.iter().filter(|p| p["value_type"]["kind"] == "secret") {
            let arriving = typed_world.flow.get(&(id.clone(), s(&p["name"]).to_string()));
            if let Some(only) = arriving.filter(|a| a.len() == 1).and_then(|a| a.iter().next()) {
                handles.push(json!({"port": p["name"], "capsule": only}));
            }
        }
        if !handles.is_empty() {
            confidential["handles"] = json!(handles);
        }
        if !confidential.as_object().unwrap().is_empty() {
            out["confidential"] = confidential;
        }
        out["ports"] = json!(resolved);
        // Bulk collection packs the sorted setting map instead of keeping the
        // half-filled B-tree nodes produced by repeated sorted insertion.
        let mut settings = Vec::new();
        let mut on = 0;
        for (key, e) in w.table("setting") {
            let pol = policy(t, key);
            on += usize::from(pol == "on");
            let own = c["values"].get(key);
            let td = t["defaults"].get(key);
            // REQ-0010 step 4 (ARC-0007 point 5): platform.settings lists every platform limit, so the image says the
            // world's value of each, its own or the catalogue default, to every reader (runtime, store, app).
            let world_layer = id == super::limits::PLATFORM && super::limits::is_limit(w, key);
            if pol == "on" && own.is_none() && td.is_none() && !world_layer {
                continue;
            }
            let ds = setting_sources.get(key).cloned().ok_or_else(|| {
                error(
                    "E_EMIT_SOURCE",
                    id,
                    &format!("/settings/{key}"),
                    "setting has no source document",
                )
            })?;
            let policy_key = if t["policy"].get(key).is_some() {
                key.clone()
            } else {
                let group = format!("group:{}", key.split('.').next().unwrap());
                if t["policy"].get(&group).is_some() {
                    group
                } else {
                    "*".into()
                }
            };
            let ps = if t["policy"].get(&policy_key).is_some() {
                below(&type_src, &format!("/policy/{}", esc(&policy_key)))
            } else {
                below(&type_src, "/policy")
            };
            let mut setting = json!({"policy":pol,"source":ps});
            if pol != "off" {
                let mut layers = default_layers(&e.value,&ds);
                if let Some(v) = td {
                    layers["type_default"] = json!({"value":v,"source":below(&type_src,&format!("/defaults/{}",esc(key)))});
                }
                if let Some(v) = own {
                    layers["own"] = json!({"value":v,"source":source("capsule",id,&format!("/values/{}",esc(key)))});
                }
                if pol == "locked" {
                    for layer in ["own", "shared", "personal", "global_override"] {
                        layers[layer] = json!({"closed":"locked","source":ps});
                    }
                }
                for v in layers.as_object().unwrap().values() {
                    if let Some(value) = v.get("value") {
                        typed(
                            w,
                            &e.value["value_type"],
                            value,
                            "",
                            &mut Found { refs: &mut BTreeMap::new(), kinds: &mut kinds, zones: &mut zones },
                        );
                    }
                }
                setting["layers"] = layers;
            }
            settings.push((key.clone(), setting));
        }
        out["settings"] = Value::Object(settings.into_iter().collect());
        // Decision 6 (ticket 2748): the sorted ids of the catalogue's actions the capsule accepts. Their allowed values
        // stay in the image's settings and the catalogue; none are copied here.
        let policy_on = |setting: &str| policy(t, setting) == "on";
        out["capabilities"] = json!(w.table("action").iter()
            .filter(|(_, a)| accepts(&a.value, on, &policy_on, !t["renderer"].is_null(), pressed.contains(id)))
            .map(|(id, _)| id).collect::<Vec<_>>());
        capsules.push((id.clone(), out));
        match s(&w.op(c)["name"]) {
            "program" => image["programs"][id] = program(w, c)?,
            "script" => image["scripts"][id] = script(w, c)?,
            "state_machine" => image["machines"][id] = machine(w, c)?,
            _ => {}
        }
        // Everything a run or evaluation started here could reach, which a trace of it names as its access (policy's
        // A_ACCESS_*).
        let table = match s(&w.op(c)["name"]) { "script" => "scripts", "state_machine" => "machines", "program" => "programs", _ => "" };
        if !table.is_empty() {
            let mut reach: Vec<String> = access::access(w, id).into_iter().collect();
            reach.sort_by(|a, b| text_order(a, b));
            image[table][id]["access"] = json!(reach);
        }
    }
    image["capsules"] = Value::Object(capsules.into_iter().collect());
    let mut hidden_settings: Vec<&String> = w.table("setting").keys().filter(|id| labels.setting(id)).collect();
    if !hidden_settings.is_empty() {
        hidden_settings.sort_by(|a, b| text_order(a, b));
        image["confidential_settings"] = json!(hidden_settings);
    }
    if w.revision > 0 {
        image["world_revision"] = json!(w.revision);
    }
    // The package units the image references; core units come with the core version the runtime ships.
    let unit_kinds: BTreeSet<String> = entries(&schemas.docs["urn:capsuleer:value-types:1"]["$defs"])
        .filter(|(_, d)| d["properties"]["unit"].is_object())
        .filter_map(|(_, d)| d["properties"]["kind"]["const"].as_str().map(String::from))
        .collect();
    let params: BTreeMap<String, Vec<String>> = w
        .table("op")
        .values()
        .map(|e| {
            let unit_params = entries(&e.value["type_vars"]).filter_map(|(_, t)| t["unit_param"].as_str().map(String::from));
            (s(&e.value["name"]).to_string(), unit_params.collect())
        })
        .collect();
    let mut referenced = BTreeSet::new();
    let mut actions = BTreeSet::new();
    for (_, entry) in entries(&image["capsules"]) {
        for at in DESCRIPTORS {
            each(entry, at, &mut |vt| descriptor_units(vt, &unit_kinds, &mut referenced));
        }
        for at in OPS {
            each(entry, at, &mut |op| {
                if s(&op["name"]) == "effect" {
                    actions.insert(s(&op["action"]).to_string());
                }
                for param in params.get(s(&op["name"])).into_iter().flatten() {
                    if let Some(unit) = op[param].as_str() {
                        referenced.insert(unit.to_string());
                    }
                }
            });
        }
    }
    let units: serde_json::Map<String, Value> = referenced
        .iter()
        .filter_map(|id| package_units.get(id).map(|u| (id.clone(), u.clone())))
        .collect();
    if !units.is_empty() {
        image["units"] = Value::Object(units);
    }
    // The package effect actions the image's effect steps take, so the runtime knows their handlers; resolve has
    // already refused an action no catalogue declares, and core actions come with the core.
    let effects: serde_json::Map<String, Value> = actions
        .iter()
        .filter_map(|id| package_effects.get(id).map(|e| (id.clone(), e.clone())))
        .collect();
    if !effects.is_empty() {
        image["effects"] = Value::Object(effects);
    }
    // Ticket 2559: the rules of each zone the image's documents name, from the pinned tzdata release. UTC and the fixed
    // Etc/GMT offsets need none; an image that names no other zone has no zone_rules.
    let pinned: serde_json::Map<String, Value> = zones
        .iter()
        .filter(|zone| !crate::tzdata::fixed(zone))
        .filter_map(|zone| crate::tzdata::rules(zone).map(|rules| (zone.clone(), rules.clone())))
        .collect();
    if !pinned.is_empty() {
        image["zone_rules"] = json!({"tzdata": crate::tzdata::version(), "zones": pinned});
    }
    image["built_against"]["schema_index"] = json!(digest(schemas, &kinds)?);
    let schema = &schemas.docs["urn:capsuleer:app-image:1"];
    let errors = schemas.check_image(schema, &image);
    if let Some(e) = errors.first() {
        return Err(error(
            "E_EMIT_SCHEMA",
            &e.capsule,
            &e.path,
            format!("emitted image violates its schema: {}", e.message),
        ));
    }
    Ok(image)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};
    fn root() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas")
    }
    fn documents(names: &[&str]) -> Vec<(String, Value)> {
        let mut paths = [
            "catalogue/settings.json",
            "catalogue/setting-ledger.json",
            "catalogue/core.json",
            "catalogue/text.en-GB.json",
        ]
        .iter()
        .map(|p| root().join(p))
        .collect::<Vec<_>>();
        paths.extend(crate::setting_migrations(&root()));
        paths.extend(
            std::fs::read_dir(root().join("themes"))
                .unwrap()
                .map(|e| e.unwrap().path())
                .filter(|p| p.extension().is_some_and(|e| e == "json")),
        );
        paths.extend(
            names
                .iter()
                .map(|p| root().join("examples/valid").join(format!("{p}.json"))),
        );
        paths
            .into_iter()
            .map(|p| {
                (
                    p.display().to_string(),
                    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap(),
                )
            })
            .collect()
    }
    fn world(docs: &[(String, Value)]) -> World {
        let mut w = World::default();
        for kind in [
            "setting",
            "unit",
            "type",
            "op",
            "trigger",
            "event",
            "effect",
            "error",
            "action",
            "capsule",
            "renderer",
            "log level",
        ] {
            w.tables.insert(kind, BTreeMap::new());
        }
        let mut errors = vec![];
        for (p, v) in docs {
            w.add(v, p, &mut errors);
        }
        assert!(errors.is_empty(), "{errors:?}");
        w
    }
    fn schemas() -> Schemas {
        let mut errors = vec![];
        let s = Schemas::load(&root(), &mut errors);
        assert!(errors.is_empty(), "{errors:?}");
        s
    }
    fn named<'a>(mut v: &'a Value, pointer: &str) -> Option<&'a Value> {
        for key in pointer
            .split('/')
            .skip(1)
            .map(|s| s.replace("~1", "/").replace("~0", "~"))
        {
            v = if v.is_array() {
                v.as_array()?
                    .iter()
                    .find(|x| x["id"] == key || x["name"] == key)?
            } else {
                v.get(&key)?
            };
        }
        Some(v)
    }
    fn verify_sources(image: &Value, w: &World, docs: &[(String, Value)]) {
        fn visit(v: &Value, w: &World, docs: &[(String, Value)]) {
            if let Some(src) = v.get("source").filter(|s| s["path"].is_string()) {
                let path = s(&src["path"]);
                let found = if let Some(id) = src["capsule"].as_str() {
                    w.get("capsule", id).and_then(|c| c.pointer(path))
                } else if let Some(id) = src["type"].as_str() {
                    w.get("type", id).and_then(|c| named(c, path))
                } else {
                    docs.iter().find_map(|(_, d)| {
                        let tag = s(&d["schema"]);
                        let matches = if let Some(cat) = src["catalogue"].as_str() {
                            tag == if cat == "core" {
                                "capsuleer/core@1"
                            } else {
                                "capsuleer/setting-catalogue@1"
                            }
                        } else if let Some(package) = src["package"].as_str() {
                            tag == "capsuleer/package@1" && d["name"] == package
                        } else {
                            tag == "capsuleer/text@1" && d["locale"] == src["text"]
                        };
                        if !matches {
                            return None;
                        }
                        if src["text"].is_string() {
                            d.pointer(path)
                        } else {
                            named(d, path)
                        }
                    })
                };
                assert!(found.is_some(), "source does not exist: {src}");
            }
            match v {
                Value::Object(o) => {
                    for (key, v) in o {
                        if key != "source" {
                            visit(v, w, docs)
                        }
                    }
                }
                Value::Array(a) => {
                    for v in a {
                        visit(v, w, docs)
                    }
                }
                _ => {}
            }
        }
        visit(image, w, docs)
    }
    #[test]
    fn image_schema_sources_graphs_and_families() {
        let schemas = schemas();
        for (fixture, names) in [
            (
                "alerts-and-errors",
                vec!["logic-script", "error-handling", "text.en-GB"],
            ),
            (
                "damp-and-loop",
                vec![
                    "program-damp",
                    "rule-gate",
                    "rule-minimum",
                    "cell-family",
                    "cell-humidity",
                    "loop-exits-effects",
                    "text.en-GB",
                ],
            ),
            ("machines", vec!["state-machines"]),
            ("package-units", vec!["package-acme", "text.en-GB"]),
        ] {
            let docs = documents(&names);
            let w = world(&docs);
            let image = build(&w, &docs, &schemas).unwrap_or_else(|e| panic!("{fixture}: {e:?}"));
            verify_sources(&image, &w, &docs);
            let expected: Value = serde_json::from_str(
                &std::fs::read_to_string(
                    root().join(format!("examples/app-image/valid/{fixture}.json")),
                )
                .unwrap(),
            )
            .unwrap();
            assert_eq!(
                canonical(&image["built_against"]),
                canonical(&expected["built_against"]),
                "{fixture}: schema dependency digest"
            );
            // Only the package units the image references; none for an image that references none.
            assert_eq!(image.get("units"), expected.get("units"), "{fixture}: package units");
            // Likewise package effect actions: these fixtures' effect steps take core actions only.
            assert_eq!(image.get("effects"), expected.get("effects"), "{fixture}: package effects");
            assert_eq!(
                image["capsules"].as_object().unwrap().len(),
                expected["capsules"].as_object().unwrap().len()
            );
            for (id, entry) in entries(&image["capsules"]) {
                assert_eq!(entry["declaration"], w.table("capsule")[id].value);
                // Ticket 2748: set and reset when the capsule's type has a setting at policy on, else neither.
                let t = w.get("type", s(&entry["declaration"]["type"]["id"])).unwrap();
                let on = w.table("setting").keys().any(|key| policy(t, key) == "on");
                let listed = |action: &str| list(&entry["capabilities"]).iter().any(|a| a == action);
                assert_eq!((listed("reset"), listed("set")), (on, on), "{fixture}: {id}");
                assert_eq!(entry["capabilities"], expected["capsules"][id]["capabilities"], "{fixture}: {id}");
                if entry["family"].is_object() {
                    for p in list(&entry["family"]["provides"]) {
                        assert_eq!(
                            entry.pointer(s(p)),
                            w.get("capsule", s(&entry["family"]["of"]["capsule"]))
                                .unwrap()
                                .pointer(s(p))
                        );
                    }
                }
            }
            for section in ["programs", "scripts", "machines"] {
                assert_eq!(
                    image[section].as_object().unwrap().len(),
                    expected[section].as_object().unwrap().len()
                );
                for (id, e) in entries(&expected[section]) {
                    for field in if section == "programs" {
                        vec!["order"]
                    } else if section == "scripts" {
                        vec!["steps"]
                    } else {
                        vec!["nodes"]
                    } {
                        assert_eq!(
                            list(&image[section][id][field])
                                .iter()
                                .map(|x| &x["capsule"])
                                .collect::<Vec<_>>(),
                            list(&e[field])
                                .iter()
                                .map(|x| &x["capsule"])
                                .collect::<Vec<_>>(),
                            "{fixture}: {id}.{field}"
                        );
                    }
                }
            }
            let mut reversed = docs.clone();
            reversed.reverse();
            let other = build(&world(&reversed), &reversed, &schemas).unwrap();
            assert_eq!(
                canonical(&image),
                canonical(&other),
                "{fixture}: document order"
            );
            assert_eq!(
                canonical(&image),
                canonical(&build(&w, &docs, &schemas).unwrap()),
                "{fixture}: repeated emission"
            );
        }
    }
    #[test]
    fn declared_port_confidentiality_survives_signature_resolution() {
        let mut docs = documents(&["observability"]);
        let package = docs.last_mut().unwrap();
        let capsules = package.1["capsules"].as_array_mut().unwrap();
        let program = capsules
            .iter_mut()
            .find(|c| c["id"] == "observability.program")
            .unwrap();
        program["ports"][0]["secret"] = json!(false);
        let invert = capsules
            .iter_mut()
            .find(|c| c["id"] == "observability.program.invert")
            .unwrap();
        invert["ports"] = json!([
            {"name":"in","direction":"in","value_type":{"kind":"bool"},"secret":false},
            {"name":"out","direction":"out","value_type":{"kind":"bool"},"secret":true}
        ]);
        let image = build(&world(&docs), &docs, &schemas()).unwrap();
        for (id, name, flag) in [
            ("observability.program", "hidden", Some(true)),
            ("observability.program", "value", Some(false)),
            ("observability.program", "out", None),
            ("observability.program.invert", "in", Some(false)),
            ("observability.program.invert", "out", Some(true)),
            ("observability.program.derived", "out", None),
        ] {
            let port = list(&image["capsules"][id]["ports"])
                .iter()
                .find(|p| p["name"] == name)
                .unwrap();
            assert_eq!(
                port.get("secret").and_then(Value::as_bool),
                flag,
                "{id}.{name}"
            );
        }
    }
    #[test]
    fn typed_pins_locks_packages_and_secret_handles() {
        let docs = documents(&["secrets", "package-acme", "text.en-GB"]);
        let mut w = world(&docs);
        let schemas = schemas();
        // A small declared typed payload distinguishes actual references from strings that look like them.
        let target = w.table("capsule").keys().next().unwrap().clone();
        let value = json!({"link":target,"prose":target,"map":{"a/b~c":target}});
        let vt = json!({"kind":"object","fields":{"link":{"kind":"ref","to":"capsule"},"prose":{"kind":"text"},"map":{"kind":"map","value":{"kind":"optional","of":{"kind":"ref","to":"capsule"}}}}});
        let mut found = BTreeMap::new();
        typed(
            &w,
            &vt,
            &value,
            "/declaration/logic/op/value",
            &mut Found { refs: &mut found, kinds: &mut BTreeSet::new(), zones: &mut BTreeSet::new() },
        );
        assert_eq!(found.len(), 2);
        assert!(found.contains_key("/declaration/logic/op/value/map/a~1b~0c"));
        assert!(!found.contains_key("/declaration/logic/op/value/prose"));
        let image = build(&w, &docs, &schemas).unwrap();
        verify_sources(&image, &w, &docs);
        let secrets = w
            .table("capsule")
            .iter()
            .filter(|(_, e)| w.op(&e.value)["name"] == "secret")
            .collect::<Vec<_>>();
        assert!(!secrets.is_empty());
        for (id, e) in secrets {
            assert_eq!(image["capsules"][id]["declaration"], e.value);
            assert!(image["capsules"][id]["declaration"]["logic"]["op"]["handle"].is_string());
            assert!(image["capsules"][id]["declaration"]["logic"]["op"]
                .get("value")
                .is_none());
        }
        let (id, e) = w.table("capsule").iter().next().unwrap();
        let id = id.clone();
        let tid = s(&e.value["type"]["id"]).to_string();
        w.tables
            .get_mut("type")
            .unwrap()
            .get_mut(&tid)
            .unwrap()
            .value["policy"]["layout.width"] = json!("locked");
        // Its source type is the original declaration amended alongside the world.
        let mut docs = docs;
        for (_, d) in &mut docs {
            for t in d["types"].as_array_mut().into_iter().flatten() {
                if t["id"] == tid {
                    t["policy"]["layout.width"] = json!("locked");
                }
            }
        }
        let image = build(&w, &docs, &schemas).unwrap();
        let setting = &image["capsules"][id]["settings"]["layout.width"];
        for layer in ["own", "shared", "personal", "global_override"] {
            assert_eq!(setting["layers"][layer]["closed"], "locked");
        }
    }
    #[test]
    fn capabilities_list_the_actions_whose_arguments_have_values() {
        // Ticket 2748, decision 6: set and reset each need a setting at policy on; a locked or off one gives them none.
        // BRN-0135 (core 24): an order needs each setting it writes at policy on (hide and show placement.shown, move
        // placement.target and placement.order, rename text.name) and a drawn type; focus needs only the latter.
        let docs = documents(&["package-acme", "text.en-GB"]);
        let mut w = world(&docs);
        let schemas = schemas();
        let (id, e) = w.table("capsule").iter().next().unwrap();
        let (id, tid) = (id.clone(), s(&e.value["type"]["id"]).to_string());
        assert!(w.get("type", &tid).unwrap()["renderer"].is_string(), "{tid} is drawn");
        for (policy, expected) in [
            (json!({"*": "on"}), json!(["focus", "hide", "move", "rename", "reset", "set", "show"])),
            (json!({"*": "off", "layout.width": "on"}), json!(["focus", "reset", "set"])),
            (json!({"*": "on", "placement.shown": "locked", "placement.order": "off"}), json!(["focus", "rename", "reset", "set"])),
            (json!({"*": "off", "placement.shown": "on"}), json!(["focus", "hide", "reset", "set", "show"])),
            (json!({"*": "off"}), json!(["focus"])),
            (json!({"*": "locked"}), json!(["focus"])),
            (json!({"*": "off", "layout.width": "locked"}), json!(["focus"])),
        ] {
            w.tables.get_mut("type").unwrap().get_mut(&tid).unwrap().value["policy"] = policy.clone();
            let image = build(&w, &docs, &schemas).unwrap_or_else(|e| panic!("{policy}: {e:?}"));
            assert_eq!(image["capsules"][&id]["capabilities"], expected, "{policy}");
        }
        // An action whose source of values is unknown has none, so no capsule lists it; one with no arguments needs none.
        let actions = w.tables.get_mut("action").unwrap();
        actions.get_mut("set").unwrap().value["arguments"][1]["values"] = json!("elsewhere");
        actions.get_mut("reset").unwrap().value["arguments"] = json!([]);
        let image = build(&w, &docs, &schemas).unwrap();
        assert_eq!(image["capsules"][&id]["capabilities"], json!(["focus", "reset"]));
        // Press needs a capsule a script's button trigger names, and a drawn one.
        let press = &w.table("action")["press"].value;
        let on = |_: &str| true;
        assert!(accepts(press, 1, &on, true, true));
        assert!(!accepts(press, 1, &on, true, false));
        assert!(!accepts(press, 1, &on, false, true));
    }
    #[test]
    fn descriptor_positions_follow_the_schemas() {
        // Every (definition, property, map entry) whose schema is a value-types descriptor (a *Type definition).
        // `local` says the schema is value-types itself, whose own references are local.
        fn positions(v: &Value, local: bool, path: &mut Vec<String>, found: &mut BTreeSet<(String, String)>) {
            let target = v["$ref"].as_str().and_then(|r| r.strip_prefix("urn:capsuleer:value-types:1").or(Some(r).filter(|_| local)));
            if let Some(r) = target.and_then(|r| r.strip_prefix("#/$defs/")) {
                let property = path.iter().rposition(|k| k == "properties").and_then(|i| path.get(i + 1));
                if let (true, Some(property)) = (r.ends_with("Type"), property) {
                    let map = path.last().is_some_and(|k| k == "additionalProperties");
                    found.insert((path[1].clone(), format!("/{property}{}", if map { "/*" } else { "" })));
                }
            }
            let children: Vec<(String, &Value)> = match v {
                Value::Object(o) => o.iter().map(|(k, c)| (k.clone(), c)).collect(),
                Value::Array(a) => a.iter().enumerate().map(|(i, c)| (i.to_string(), c)).collect(),
                _ => vec![],
            };
            for (k, child) in children {
                path.push(k);
                positions(child, local, path, found);
                path.pop();
            }
        }
        let schemas = schemas();
        let found = |id: &str| {
            let mut found = BTreeSet::new();
            positions(&schemas.docs[id], id == "urn:capsuleer:value-types:1", &mut vec![], &mut found);
            found
        };
        // In an image's capsule entry: the image's own ports, and the declaration's ports, state fields and op, whose
        // effective form is the execution's op.
        let mut image: BTreeSet<String> = BTreeSet::new();
        for (schema, at) in [("urn:capsuleer:app-image:1", vec![("Port", "/ports/*")]),
            ("urn:capsuleer:capsule:1", vec![("Port", "/declaration/ports/*"), ("StateField", "/declaration/state_fields/*"), ("Op", OPS[0]), ("Op", OPS[1])])] {
            for (definition, property) in found(schema) {
                let places: Vec<_> = at.iter().filter(|(d, _)| *d == definition).map(|(_, p)| p).collect();
                assert!(!places.is_empty(), "{schema} types {definition}{property} as a descriptor: name its image position");
                image.extend(places.into_iter().map(|p| format!("{p}{property}")));
            }
        }
        assert_eq!(image, DESCRIPTORS.iter().map(|p| p.to_string()).collect());
        // Inside a descriptor, the element, value, field and case types (value-types.schema.json).
        let nested: BTreeSet<String> = found("urn:capsuleer:value-types:1").into_iter().map(|(_, p)| p).collect();
        assert_eq!(nested, NESTED.iter().map(|p| p.to_string()).collect());
    }
    #[test]
    fn an_image_naming_no_zone_pins_no_zone_rules() {
        // Ticket 2559: none of these documents names a zone, so the image carries no zone_rules.
        let docs = documents(&["secrets", "package-acme", "text.en-GB"]);
        let image = build(&world(&docs), &docs, &schemas()).unwrap();
        assert!(image.get("zone_rules").is_none());
    }
    #[test]
    fn an_image_lists_the_package_effects_its_steps_take_and_no_other() {
        // Goal 13c: vault.report.post takes vault.post_status, which the vault package declares.
        let mut docs = documents(&["secrets", "package-acme", "text.en-GB"]);
        let image = build(&world(&docs), &docs, &schemas()).unwrap();
        assert_eq!(
            image["effects"],
            json!({"vault.post_status":{"handler":"request","moves_money":false,"needs_approval":true,"source":{"package":"vault","path":"/effects/vault.post_status"}}})
        );
        // An action the package declares but no step takes isn't listed.
        let vault = docs.iter_mut().find(|(_, d)| d["name"] == "vault").map(|(_, d)| d).unwrap();
        let mut unused = vault["effects"][0].clone();
        unused["id"] = json!("vault.post_unused");
        vault["effects"].as_array_mut().unwrap().push(unused);
        let image = build(&world(&docs), &docs, &schemas()).unwrap();
        assert_eq!(image["effects"].as_object().unwrap().keys().collect::<Vec<_>>(), ["vault.post_status"]);
        // An image whose steps take no package action has no effects table.
        let docs = documents(&["package-acme", "text.en-GB"]);
        let image = build(&world(&docs), &docs, &schemas()).unwrap();
        assert!(image.get("effects").is_none());
    }
    #[test]
    fn digest_tracks_declared_value_schemas() {
        let schemas = schemas();
        let bare = digest(&schemas, &BTreeSet::new()).unwrap();
        let menu = digest(&schemas, &BTreeSet::from(["menu".into()])).unwrap();
        assert_ne!(bare, menu);
        let mut changed = schemas.clone();
        changed
            .docs
            .insert("urn:unused:9".into(), json!({"$id":"urn:unused:9"}));
        assert_eq!(bare, digest(&changed, &BTreeSet::new()).unwrap());
        changed.docs.remove("urn:capsuleer:menu:1");
        assert_eq!(
            digest(&changed, &BTreeSet::from(["menu".into()]))
                .unwrap_err()
                .code,
            "E_EMIT_SCHEMA"
        );
    }
    #[test]
    fn family_expansion_follows_members_without_losing_their_titles() {
        let mut w = World::default();
        w.tables.insert("capsule", BTreeMap::new());
        for c in [
            json!({"id":"cells","text":{"title_key":"cells.title","intent":"Reads measurements.","description":"Presents one measured value."}}),
            json!({"id":"cells.a","family":{"of":"cells"},"text":{"title_key":"cells.a.title"}}),
            json!({"id":"cells.a.b","family":{"of":"cells.a"},"text":{"title_key":"cells.a.b.title"}}),
        ] {
            w.tables.get_mut("capsule").unwrap().insert(
                s(&c["id"]).into(),
                super::super::Entry {
                    value: c,
                    path: "fixture".into(),
                },
            );
        }
        let result = expanded_text(
            &w,
            w.get("capsule", "cells.a.b").unwrap(),
            &mut BTreeSet::new(),
        )
        .unwrap();
        assert_eq!(result["title_key"], "cells.a.b.title");
        assert_eq!(result["intent"], "Reads measurements.");
        assert_eq!(result["description"], "Presents one measured value.");
    }
    #[test]
    fn value_schema_dependencies_match_reference() {
        // The schema the reference checker checked a menu, keymap or style value against, observed when it was retired
        // (reference.json, ticket 2685).
        let expected = crate::schema::reference()["value_schemas"].clone();
        let actual = json!({"menu":[value_schema("menu").unwrap()],"keymap":[value_schema("keymap").unwrap()],"style":[value_schema("style").unwrap()]});
        assert_eq!(expected, actual);
    }

    /// The image builder's own refusals guard what the checker has already passed, so no refused example reaches them:
    /// each case breaks a checked world the way the guard names and asserts the builder refuses it with that code.
    #[test]
    fn image_builder_refuses_a_world_the_checker_would_not_pass() {
        let docs = documents(&["program-damp", "rule-gate", "rule-minimum", "cell-family", "cell-humidity", "text.en-GB"]);
        let schemas = schemas();
        let code = |w: &World, docs: &[(String, Value)]| build(w, docs, &schemas).unwrap_err()[0].code;
        fn capsule<'a>(w: &'a mut World, id: &str) -> &'a mut Value {
            &mut w.tables.get_mut("capsule").unwrap().get_mut(id).unwrap().value
        }
        let shipped = world(&docs);
        assert!(build(&shipped, &docs, &schemas).is_ok(), "the unbroken world builds");

        assert_eq!(pin(&shipped, "nowhere").unwrap_err().code, "E_EMIT_PIN");

        let mut w = world(&docs);
        capsule(&mut w, "monitor.damp.gate")["family"] = json!({"of": "monitor.damp.gate"});
        let c = w.get("capsule", "monitor.damp.gate").unwrap();
        assert_eq!(expanded_text(&w, c, &mut BTreeSet::new()).unwrap_err().code, "E_EMIT_FAMILY", "a family cycle");
        capsule(&mut w, "monitor.damp.gate")["family"] = json!({"of": "nowhere"});
        let c = w.get("capsule", "monitor.damp.gate").unwrap();
        assert_eq!(expanded_text(&w, c, &mut BTreeSet::new()).unwrap_err().code, "E_EMIT_FAMILY", "a missing family");

        let mut w = world(&docs);
        let back = json!({"from": {"capsule": "monitor.damp.gate", "port": "out"}, "to": {"capsule": "monitor.damp.minimum", "port": "a"}});
        capsule(&mut w, "monitor.damp")["wires"].as_array_mut().unwrap().push(back);
        let c = w.get("capsule", "monitor.damp").unwrap();
        assert_eq!(program(&w, c).unwrap_err().code, "E_EMIT_ORDER");

        let mut w = world(&docs);
        capsule(&mut w, "monitor.damp.gate")["ports"] = json!([{"name": "out", "direction": "in", "value_type": {"kind": "boolean"}}]);
        assert_eq!(code(&w, &docs), "E_EMIT_PORTS");

        let mut w = world(&docs);
        capsule(&mut w, "monitor.damp.gate")["type"]["id"] = json!("nowhere");
        assert_eq!(code(&w, &docs), "E_EMIT_TYPE");

        let without_settings = docs.iter().filter(|(p, _)| !p.ends_with("settings.json")).cloned().collect::<Vec<_>>();
        assert_eq!(code(&shipped, &without_settings), "E_EMIT_SOURCE");
    }
}

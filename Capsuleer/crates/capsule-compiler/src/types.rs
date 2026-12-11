// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Stored values and catalogue-derived port signatures. Execution, access and wires stay in logic.
// trace: ARC-0014 IMP-0010 BRN-0023 BRN-0039
// trace: IMP-0008 REQ-0025 REQ-0026
// trace: IMP-0015 IMP-0022 REQ-0027 REQ-0029 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 TST-0013
// trace: REQ-0030 IMP-0017
use super::{nearest, World, EVENT_WAITS, LIST_CALLS, SHOWN_PORT};
use crate::{
    entries, integer, list, s,
    schema::{same, Schemas},
    Diagnostic, Phase,
};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

pub(super) type ValueCache = BTreeMap<(String, String), Vec<Diagnostic>>;
pub(super) type Ports = BTreeMap<String, Vec<Value>>;
const ORDER: &[&str] = &["ctrl", "alt", "shift", "meta"];
const ORDERED: &[&str] = &["int", "decimal", "duration", "timestamp", "date", "time_of_day"];
/// The ops on a list of records keyed by one of their fields.
const RECORDS: &[&str] = &["records_find", "records_put", "records_remove"];
/// The ops that turn a file's content into records and records into content (goal 28e), and the field kinds a CSV cell
/// carries.
const CSV: &[&str] = &["csv_read", "csv_write"];
const CSV_KINDS: &[&str] = &["text", "int", "decimal", "date", "bool", "choice"];
const RESERVED: &[&str] = &[
    "ctrl+w", "ctrl+t", "ctrl+n", "ctrl+shift+n", "ctrl+shift+t", "ctrl+shift+w",
    "ctrl+tab", "ctrl+shift+tab", "alt+f4", "ctrl+alt+delete", "meta+l", "meta+d",
    "meta+tab", "alt+tab", "ctrl+escape", "ctrl+shift+escape",
];
const STEPPABLE_ACTIONS: &[&str] = &[
    "switch_layout", "switch_page", "switch_tab", "switch_theme", "zoom",
];
const DESIGN_TOKEN_KIND: &[(&str, &str)] = &[
    ("background", "colour"), ("text_colour", "colour"), ("border_colour", "colour"),
    ("border_width", "px"), ("radius", "px"), ("padding", "px"), ("shadow", "shadow"),
    ("font_family", "font"), ("font_size", "font_size"), ("animation", "animation"),
];
pub(super) fn value(
    w: &World,
    schemas: &Schemas,
    vt: &Value,
    v: &Value,
    cap: &str,
    path: &str,
    errors: &mut Vec<Diagnostic>,
    cache: &mut ValueCache,
) {
    let key = (vt.to_string(), v.to_string());
    if let Some(previous) = cache.get(&key) {
        errors.extend(previous.iter().cloned().map(|mut e| {
            e.capsule = cap.into();
            e.path = format!("{path}{}", e.path);
            e
        }));
        return;
    }
    let mut found = vec![];
    if let Err(message) = value_inner(w, schemas, vt, v, cap, path, &mut found, cache) {
        found.push(crate::pattern::error(Phase::Types, cap, path, message));
    }
    let relative = found
        .iter()
        .cloned()
        .map(|mut e| {
            e.path = e
                .path
                .strip_prefix(path)
                .expect("value diagnostics stay below their input path")
                .to_string();
            e
        })
        .collect();
    cache.insert(key, relative);
    errors.extend(found);
}
/// Ticket 2536: the settings a named layout records - placement, layout except its lock, and the kept fold state.
fn layout_setting(id: &str) -> bool {
    id.starts_with("placement.") || (id.starts_with("layout.") && id != "layout.locked") || id == "state.fold_kept"
}
/// Ticket 2536: a named layout (type layout) records a person's placement and layout values, as the retired
/// validate.mjs checked it: only a layout capsule declares one and it must; a capsule whose type has no renderer is
/// never drawn, so has no home; each entry names an existing capsule and a placement or layout setting, once, with a
/// value of its type.
#[allow(clippy::too_many_arguments)]
fn layout(w: &World, schemas: &Schemas, t: &Value, c: &Value, id: &str, path: &str, errors: &mut Vec<Diagnostic>, cache: &mut ValueCache) {
    let is_layout = t["id"] == "layout";
    if c["layout"].is_object() && !is_layout {
        issue(errors, "T_LAYOUT_FIELD", id, &format!("{path}.layout"), "only a layout capsule declares a layout");
    }
    if is_layout && !c["layout"].is_object() {
        issue(errors, "T_LAYOUT_FIELD", id, path, "layout capsule requires a layout");
    }
    if t["renderer"].is_null() && c["home"].is_object() {
        issue(errors, "T_LAYOUT_HOME", id, &format!("{path}.home"), "a capsule whose type has no renderer has no home");
    }
    let mut recorded = BTreeSet::new();
    for (i, entry) in list(&c["layout"]["entries"]).iter().enumerate() {
        let (capsule, setting, at) = (s(&entry["capsule"]), s(&entry["setting"]), format!("{path}.layout.entries[{i}]"));
        if w.get("capsule", capsule).is_none() {
            issue(errors, "T_LAYOUT_CAPSULE", id, &format!("{at}.capsule"), format!("layout entry {i} names unknown capsule {capsule}"));
        }
        let Some(d) = w.get("setting", setting) else {
            issue(errors, "T_LAYOUT_SETTING", id, &format!("{at}.setting"), format!("layout entry {i} names unknown setting {setting}"));
            continue;
        };
        if !layout_setting(setting) {
            issue(errors, "T_LAYOUT_SETTING", id, &format!("{at}.setting"), format!("layout entry {i}: {setting} is not a placement or layout setting"));
        } else {
            value(w, schemas, &d["value_type"], &entry["value"], id, &format!("{at}.value"), errors, cache);
        }
        if !recorded.insert((capsule, setting)) {
            issue(errors, "T_LAYOUT_DUPLICATE", id, &at, format!("layout entry {i} repeats {capsule} {setting}"));
        }
    }
}
/// The input contract a renderer declares in schemas/renderer-contracts.json, if it has one.
pub(super) fn renderer_contract<'a>(schemas: &'a Schemas, renderer: &str) -> Option<&'a Value> {
    schemas.docs.get("urn:capsuleer:renderer-contracts:1")?["const"]["renderers"].get(renderer)
}
/// Ticket 2507: props against a renderer's input contract (renderer-contracts.json, or a table in its format), as
/// the retired validate.mjs checked them: no prop the contract doesn't name, every required input given, each value
/// fitting its input's value type. Each reason names the renderer and the prop.
#[allow(clippy::too_many_arguments)]
pub(super) fn props(
    w: &World,
    schemas: &Schemas,
    renderer: &str,
    contract: &Value,
    props: &Value,
    cap: &str,
    path: &str,
    errors: &mut Vec<Diagnostic>,
    cache: &mut ValueCache,
) {
    for (name, _) in entries(props) {
        if contract["props"].get(name).is_none() {
            issue(errors, "T_PROP_UNKNOWN", cap, &format!("{path}.{name}"), format!("{renderer}: unknown prop {name}"));
        }
    }
    for (name, input) in entries(&contract["props"]) {
        if let Some(v) = props.get(name) {
            let mut found = vec![];
            value(w, schemas, &input["value_type"], v, cap, &format!("{path}.{name}"), &mut found, cache);
            errors.extend(found.into_iter().map(|mut e| {
                e.message = format!("{renderer}.{name}: {}", e.message);
                e
            }));
        } else if input["required"] == true {
            issue(errors, "T_PROP_MISSING", cap, path, format!("{renderer}: missing required prop {name}"));
        }
    }
}
/// The value kinds a port of shape value takes (goal 28b): one plain value. A duration is one too (FAIL-0123): a value
/// field shows and edits it as a time.
const PLAIN: [&str; 7] = ["bool", "int", "decimal", "duration", "text", "choice", "date"];
/// The dialog targets a capsule's placement.target can name (app/src/image.ts DIALOG_TARGETS, BRN-0124).
const DIALOG_TARGETS: [&str; 11] = ["about", "help", "rename", "hide", "save_layout", "settings", "missing", "redraw", "rollback", "file_save", "web_call"];
/// Whether a capsule sits inside a dialog capsule: one up its homes whose placement.target names a dialog.
fn in_dialog(w: &World, c: &Value) -> bool {
    let mut at = c["home"]["capsule"].as_str();
    for _ in 0..64 {
        let Some(home) = at.and_then(|id| w.get("capsule", id)) else { return false };
        if home["values"]["placement.target"].as_str().is_some_and(|t| DIALOG_TARGETS.contains(&t)) {
            return true;
        }
        at = home["home"]["capsule"].as_str();
    }
    false
}

/// Goal 28b: what a control's kind (renderer-contracts.json control v2) and an input's kind need beyond their props and
/// ports (content_ports checks the value port's shape and that it is bound). A switch, value or chip reads its value
/// port, so declares it: a switch's is a bool, a value field's a whole number, a decimal or a duration. A switch or value field sets
/// it, so it is bound to a shared variable that outlasts a run, as the host keeps only such values. Only a chip takes
/// choices (labels for its values). A choice input lists at least one choice, each value once, and no other input lists
/// any. Only a number input takes whole, min and max (the engine refuses what they rule out, app/src/entries.ts), and an
/// input's value port, which shows its current value, holds what its kind sends.
fn interaction(w: &World, renderer: &str, c: &Value, ports: &[Value], id: &str, path: &str, errors: &mut Vec<Diagnostic>) {
    let props = &c["content"]["props"];
    if renderer == "control" {
        let kind = props["kind"].as_str().unwrap_or("button");
        if kind != "chip" && !list(&props["choices"]).is_empty() {
            issue(errors, "T_CONTROL", id, &format!("{path}.content.props.choices"), format!("control: only a chip takes choices, and this is a {kind}"));
        }
        if kind == "button" {
            return;
        }
        let Some(i) = ports.iter().position(|p| p["name"] == "value" && p["direction"] == "in") else {
            issue(errors, "T_CONTROL", id, path, format!("control: a {kind} reads its value port, and it declares none"));
            errors.last_mut().unwrap().fix = "Declare an in port named value and bind it to a shared variable (bindings source kind variable).".into();
            return;
        };
        let at = format!("{path}.ports[{i}].value_type");
        let vt = s(&ports[i]["value_type"]["kind"]);
        if kind == "switch" && vt != "bool" {
            issue(errors, "T_CONTROL", id, &at, "control: a switch's value is a bool");
        } else if kind == "value" && !["int", "decimal", "duration"].contains(&vt) {
            issue(errors, "T_CONTROL", id, &at, "control: a value field's value is a whole number, a decimal or a duration");
        }
        if kind == "chip" {
            labelled(id, &format!("{path}.content.props.choices"), list(&props["choices"]), "T_CONTROL", "control", errors);
            return;
        }
        let Some((n, b)) = list(&c["bindings"]).iter().enumerate().find(|(_, b)| b["port"] == "value") else { return };
        let at = format!("{path}.bindings[{n}].source");
        // FAIL-0079: a switch inside a dialog capsule may bind its value by context to one of the dialog's ports, which the
        // dialog's platform code sets (app/src/dialog.tsx); nothing else outlasts a run there.
        if b["source"]["kind"] == "context" && in_dialog(w, c) {
            return;
        }
        if b["source"]["kind"] != "variable" {
            issue(errors, "T_CONTROL", id, &format!("{at}.kind"), format!("control: a {kind} sets its value, so its value port is bound to a shared variable"));
        } else if w.get("capsule", s(&b["source"]["ref"])).is_some_and(|v| w.op(v)["lifetime"] == "run") {
            issue(errors, "T_CONTROL", id, &format!("{at}.ref"),
                format!("control: a {kind} sets its variable, so the variable outlasts a run (lifetime session, device, person or world)"));
        }
    } else if renderer == "input" {
        let kind = props["kind"].as_str().unwrap_or("text");
        let choices = list(&props["choices"]);
        let at = format!("{path}.content.props.choices");
        if kind == "choice" && choices.is_empty() {
            issue(errors, "T_INPUT_CHOICES", id, path, "input: a choice input lists at least one choice");
        } else if kind != "choice" && !choices.is_empty() {
            issue(errors, "T_INPUT_CHOICES", id, &at, format!("input: a {kind} input takes no choices"));
        }
        labelled(id, &at, choices, "T_INPUT_CHOICES", "input", errors);
        // REQ-0013: a masked input is a text input inside a dialog capsule, so what it holds (a secret's value) goes only where
        // its dialog sends it, never to a variable it would be bound to.
        if props["masked"] == true && (kind != "text" || !in_dialog(w, c)) {
            issue(errors, "T_INPUT_MASKED", id, &format!("{path}.content.props.masked"),
                "input: a masked input is a text input inside a dialog capsule, so what it holds goes only where its dialog sends it");
        }
        // Only a number input takes whole, min and max; a whole-number input's ends are whole numbers, and min is at most max.
        let props_at = format!("{path}.content.props");
        let end = |name: &str| decimal(&props[name]).ok().flatten();
        if kind != "number" {
            for name in ["whole", "min", "max"].into_iter().filter(|name| props.get(*name).is_some_and(|v| !v.is_null())) {
                issue(errors, "T_INPUT_NUMBER", id, &format!("{props_at}.{name}"), format!("input: a {kind} input takes no {name}; only a number input does"));
            }
        } else {
            if props["whole"] == true {
                for name in ["min", "max"].into_iter().filter(|name| end(name).is_some_and(|d| d % 1_000_000_000 != 0)) {
                    issue(errors, "T_INPUT_NUMBER", id, &format!("{props_at}.{name}"),
                        format!("input: a whole-number input's {name} is a whole number, not {}", s(&props[name])));
                }
            }
            if end("min").zip(end("max")).is_some_and(|(lo, hi)| lo > hi) {
                issue(errors, "T_INPUT_NUMBER", id, &format!("{props_at}.min"),
                    format!("input: min {} is above max {}, so no number is taken", s(&props["min"]), s(&props["max"])));
            }
        }
        // The value port shows the current value, so it holds what this kind of input sends.
        let fits: &[&str] = match kind { "number" => &["int", "decimal"], "date" => &["date"], _ => &["text", "choice"] };
        if let Some(i) = ports.iter().position(|p| p["name"] == "value" && p["direction"] == "in") {
            let vt = s(&ports[i]["value_type"]["kind"]);
            if PLAIN.contains(&vt) && !fits.contains(&vt) {
                issue(errors, "T_INPUT_VALUE", id, &format!("{path}.ports[{i}].value_type"),
                    format!("input: a {kind} input's value port holds {}, not {vt}", fits.join(" or ")));
            }
        }
    }
}
/// A list of {value, label_key} choices names each value once.
fn labelled(id: &str, at: &str, choices: &[Value], code: &'static str, renderer: &str, errors: &mut Vec<Diagnostic>) {
    let mut seen = BTreeSet::new();
    for (n, choice) in choices.iter().enumerate() {
        if !seen.insert(s(&choice["value"])) {
            issue(errors, code, id, &format!("{at}[{n}].value"), format!("{renderer}: choice {} is listed twice", s(&choice["value"])));
        }
    }
}

/// The settings whose values name record fields of a content renderer's port (goal 28a): a table's columns, and the
/// column of each of its sort keys.
const FIELD_SETTINGS: &[(&str, &str)] = &[("content.table.columns", "rows"), ("content.table.sort", "rows")];
/// Goal 28a: a version 2 content renderer's input ports (renderer-contracts.json ports and placeholders). Each port the
/// contract names has its shape and the props it needs, any other input port is refused unless the contract fills
/// placeholders from them (text.rs checks those names), and every input port is bound. Props marked field_of, and the
/// capsule's own FIELD_SETTINGS values, name fields of that port's records, of the kinds field_kinds allows; the
/// fields one list prop names share one unit. A map prop marked values_of names values of its choice fields. A capsule that doesn't declare the port has no fields to check.
fn content_ports(renderer: &str, contract: &Value, c: &Value, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
    if contract.get("ports").is_none() && contract.get("placeholders").is_none() {
        return;
    }
    let inputs: Vec<(usize, &Value)> = list(&c["ports"]).iter().enumerate().filter(|(_, p)| p["direction"] == "in").collect();
    let declared = |name: &str| inputs.iter().find(|(_, p)| p["name"] == name).copied();
    for (name, port) in entries(&contract["ports"]) {
        if let Some((i, p)) = declared(name) {
            if port["shape"] == "records" && !(p["value_type"]["kind"] == "list" && p["value_type"]["item"]["kind"] == "object") {
                issue(errors, "T_PORT_SHAPE", cap, &format!("{path}.ports[{i}].value_type"), format!("{renderer}: input port {name} must be a list of records"));
            }
            if port["shape"] == "value" && !PLAIN.contains(&s(&p["value_type"]["kind"])) {
                issue(errors, "T_PORT_SHAPE", cap, &format!("{path}.ports[{i}].value_type"), format!("{renderer}: input port {name} must be a bool, whole number, decimal, duration, text, choice or date"));
            }
            for need in list(&port["needs"]).iter().map(s).filter(|need| c["content"]["props"].get(*need).is_none_or(Value::is_null)) {
                issue(errors, "T_PORT_NEEDS", cap, &format!("{path}.content.props"), format!("{renderer}: input port {name} needs prop {need}"));
            }
        }
    }
    for (i, p) in &inputs {
        let name = s(&p["name"]);
        if contract["ports"].get(name).is_none() && contract.get("placeholders").is_none() && name != SHOWN_PORT {
            issue(errors, "T_PORT_UNKNOWN", cap, &format!("{path}.ports[{i}]"), format!("{renderer}: reads no input port {name}"));
            errors.last_mut().unwrap().nearest = nearest(name, entries(&contract["ports"]).map(|(n, _)| n.as_str()));
        } else if !list(&c["bindings"]).iter().any(|b| b["port"] == p["name"]) {
            issue(errors, "T_PORT_UNBOUND", cap, &format!("{path}.ports[{i}]"), format!("{renderer}: input port {name} has no binding"));
            errors.last_mut().unwrap().fix = "Bind it to a shared variable (kind variable) or a program's output (kind output, <program id>/<port>).".into();
        }
    }
    let records = |port: &str| {
        declared(port).map(|(_, p)| &p["value_type"]["item"]["fields"]).filter(|fields| fields.is_object())
    };
    // What names fields: its label, each field with where it is named, the kinds allowed, the port, and whether it is a
    // list (whose fields share a unit).
    let mut named: Vec<(String, Vec<(String, String)>, &Value, &str, bool)> = vec![];
    for (name, input) in entries(&contract["props"]) {
        let (Some(port), Some(v)) = (input["field_of"].as_str(), c["content"]["props"].get(name)) else { continue };
        let at = format!("{path}.content.props.{name}");
        let fields = match v {
            Value::String(f) => vec![(f.clone(), at)],
            Value::Array(items) => items.iter().enumerate().map(|(i, f)| (s(f).to_string(), format!("{at}[{i}]"))).collect(),
            Value::Object(map) => map.keys().map(|f| (f.clone(), format!("{at}.{f}"))).collect(),
            _ => vec![],
        };
        named.push((format!("{renderer}.{name}"), fields, &input["field_kinds"], port, v.is_array()));
    }
    // A map prop marked values_of names values of the port's choice fields.
    for (name, input) in entries(&contract["props"]) {
        let (Some(port), Some(map)) = (input["values_of"].as_str(), c["content"]["props"][name.as_str()].as_object()) else { continue };
        let Some(record) = records(port) else { continue };
        let choices: BTreeSet<&str> = entries(record).filter(|(_, t)| t["kind"] == "choice").flat_map(|(_, t)| list(&t["values"]).iter().map(s)).collect();
        for value in map.keys().filter(|value| !choices.contains(value.as_str())) {
            issue(errors, "T_FIELD_VALUE", cap, &format!("{path}.content.props.{name}.{value}"), format!("{renderer}.{name}: {value} is not a value of a choice field of {port}'s records"));
            errors.last_mut().unwrap().nearest = nearest(value, choices.iter().copied());
        }
    }
    for (setting, port) in FIELD_SETTINGS {
        if contract["ports"].get(*port).is_none() {
            continue;
        }
        let at = format!("{path}.values.{setting}");
        let fields = list(&c["values"][*setting]).iter().enumerate()
            .map(|(i, v)| (s(if v.is_object() { &v["column"] } else { v }).to_string(), format!("{at}[{i}]"))).collect();
        named.push((setting.to_string(), fields, &Value::Null, port, false));
    }
    for (label, fields, kinds, port, many) in named {
        let Some(record) = records(port) else { continue };
        let mut units = BTreeSet::new();
        for (field, at) in fields {
            let Some(t) = record.get(&field) else {
                issue(errors, "T_FIELD_UNKNOWN", cap, &at, format!("{label}: {field} is not a field of {port}'s records"));
                errors.last_mut().unwrap().nearest = nearest(&field, entries(record).map(|(n, _)| n.as_str()));
                continue;
            };
            let kind = s(&t["kind"]);
            if kinds.is_array() && !list(kinds).iter().any(|k| k == kind) {
                let allowed: Vec<&str> = list(kinds).iter().map(s).collect();
                issue(errors, "T_FIELD_KIND", cap, &at, format!("{label}: field {field} is {kind}, not one of {}", allowed.join(", ")));
                continue;
            }
            // A value type without a unit is in none.
            units.insert(t["unit"].as_str().unwrap_or("none").to_string());
        }
        if many && units.len() > 1 {
            let units: Vec<&str> = units.iter().map(String::as_str).collect();
            issue(errors, "T_FIELD_UNIT", cap, &format!("{path}.content.props"), format!("{label}: its fields mix units {}", units.join(", ")));
        }
    }
}

// One entry: only unchanged base worlds are reused; each proposed trial is checked afresh.
#[derive(Default)]
pub(crate) struct Cache {
    previous: Option<(u64, Vec<Diagnostic>, Arc<Typed>)>,
}
impl Cache {
    pub(super) fn accepted(revision: u64, typed: Arc<Typed>) -> Self { Self { previous: Some((revision, vec![], typed)) } }
    pub(super) fn saved(&self, revision: u64) -> Option<&Arc<Typed>> { self.previous.as_ref().filter(|(r,e,_)| *r == revision && e.is_empty()).map(|(_,_,t)| t) }
}
pub(super) fn base(
    w: &World,
    schemas: &Schemas,
    errors: &mut Vec<Diagnostic>,
    cache: &mut Cache,
    unchanged: bool,
) -> Arc<Typed> {
    if !unchanged {
        return Arc::new(typed(w, schemas, errors));
    }
    // Session inputs are immutable. Queuing change sets does not alter any base declaration.
    let key = w.revision;
    if let Some((old, diagnostics, ports)) = &cache.previous {
        if *old == key {
            errors.extend(diagnostics.iter().cloned());
            return Arc::clone(ports);
        }
    }
    let mut diagnostics = vec![];
    let ports = Arc::new(typed(w, schemas, &mut diagnostics));
    errors.extend(diagnostics.iter().cloned());
    cache.previous = Some((key, diagnostics, Arc::clone(&ports)));
    ports
}

fn issue(
    errors: &mut Vec<Diagnostic>,
    code: &'static str,
    cap: &str,
    path: &str,
    message: impl Into<String>,
) {
    let mut d = Diagnostic::new(Phase::Types, code, cap, path, message);
    d.fix = "Use a value and port declaration matching the declared value type and catalogue signature.".into();
    errors.push(d);
}
fn matches(pattern: &'static str, value: &str) -> Result<bool, String> {
    // This cache has only the fixed value-format patterns; schema patterns use the same engine.
    thread_local! { static FORMATS: std::cell::RefCell<BTreeMap<&'static str, Result<crate::pattern::Pattern, String>>> = std::cell::RefCell::new(BTreeMap::new()); }
    FORMATS.with(|formats| {
        formats
            .borrow_mut()
            .entry(pattern)
            .or_insert_with(|| crate::pattern::Pattern::new(pattern))
            .as_ref()
            .map(|p| p.matches(value))
            .map_err(|e| format!("{pattern:?}: {e}"))
    })
}
fn decimal(v: &Value) -> Result<Option<i128>, String> {
    let Some(text) = v.as_str() else {
        return Ok(None);
    };
    if !matches("^-?(0|[1-9][0-9]{0,26})(\\.[0-9]{1,9})?$", text)? {
        return Ok(None);
    }
    Ok((|| {
        let negative = text.starts_with('-');
        let mut parts = text.trim_start_matches('-').split('.');
        let whole = parts.next()?.parse::<i128>().ok()?;
        let fraction = parts.next().unwrap_or("");
        let fraction = format!("{fraction:0<9}").parse::<i128>().ok()?;
        Some((whole * 1_000_000_000 + fraction) * if negative { -1 } else { 1 })
    })())
}
pub(super) fn normalise(vt: &Value) -> Value {
    let mut v = vt.clone();
    match s(&vt["kind"]) {
        "list" => {
            if vt["unique"] == false {
                v.as_object_mut().unwrap().remove("unique");
            }
            // No min_items is none: a slice, filter or distinct gives its list back with min_items 0, the same type.
            if vt["min_items"] == 0 {
                v.as_object_mut().unwrap().remove("min_items");
            }
            v["item"] = normalise(&vt["item"]);
        }
        "map" => v["value"] = normalise(&vt["value"]),
        "optional" | "interval" => {
            v["of"] = normalise(&vt["of"]);
            if vt["with_best"] == false {
                v.as_object_mut().unwrap().remove("with_best");
            }
        }
        "object" | "union" => {
            let field = if s(&vt["kind"]) == "object" {
                "fields"
            } else {
                "cases"
            };
            for (k, t) in entries(&vt[field]) {
                v[field][k] = normalise(t);
            }
        }
        _ => (),
    }
    v
}
pub(super) fn same_type(a: &Value, b: &Value) -> bool {
    same(&normalise(a), &normalise(b))
}
/// The size and range bounds a join compares by direction (the ARC-0007 point 4 ruling, REQ-0010); every other field of
/// a value type is its shape, which must be the same on both sides.
const JOIN_BOUNDS: &[&str] = &["max_bytes", "max_items", "max_entries", "min_items", "min", "max"];
/// The parts of a value type that are value types themselves, each compared by `fits` in turn.
const JOIN_CHILDREN: &[&str] = &["item", "value", "of", "fields", "cases"];
/// Whether every value a port of type `from` can carry fits a port of type `to`, so a wire or binding may join them in
/// that direction (the ARC-0007 point 4 ruling, REQ-0010). The two have the same shape: kind, unit, format, choices and
/// the rest, with their item, value, field and case types fitting in turn. Each bound of `from` lies inside `to`'s: no
/// more bytes, items or entries, no fewer items, and an int's min and max inside `to`'s. A named limit compares by its
/// world value, as T_LIMIT reads it. A bound `to` lacks takes anything; one `from` lacks fits no bound `to` has.
pub(super) fn fits(w: &World, from: &Value, to: &Value) -> bool {
    let (a, b) = (normalise(from), normalise(to));
    if a["kind"] != b["kind"] {
        return false;
    }
    let int = a["kind"] == "int";
    let bound = |v: &Value| super::limits::bound(w, v);
    for key in JOIN_BOUNDS {
        let (x, y) = (&a[*key], &b[*key]);
        let within = match *key {
            // An int's range; a decimal's min and max are exact decimals and stay part of its shape.
            "min" | "max" if !int => continue,
            "min" => y.is_null() || matches!((bound(x), bound(y)), (Some(x), Some(y)) if x >= y),
            "min_items" => integer(x).unwrap_or(0.0) >= integer(y).unwrap_or(0.0),
            _ => y.is_null() || matches!((bound(x), bound(y)), (Some(x), Some(y)) if x <= y),
        };
        if !within {
            return false;
        }
    }
    for key in JOIN_CHILDREN {
        let (x, y) = (&a[*key], &b[*key]);
        let joined = match (*key, x, y) {
            (_, Value::Null, Value::Null) => true,
            ("fields" | "cases", Value::Object(x), Value::Object(y)) => {
                x.len() == y.len() && x.iter().all(|(k, t)| y.get(k).is_some_and(|u| fits(w, t, u)))
            }
            (_, x, y) if x.is_object() && y.is_object() && x.get("kind").is_some() => fits(w, x, y),
            (_, x, y) => same(x, y),
        };
        if !joined {
            return false;
        }
    }
    let shape = |v: &Value| {
        let mut v = v.clone();
        if let Some(o) = v.as_object_mut() {
            for key in JOIN_CHILDREN {
                o.remove(*key);
            }
            for key in JOIN_BOUNDS {
                if int || !["min", "max"].contains(key) {
                    o.remove(*key);
                }
            }
        }
        v
    };
    same(&shape(&a), &shape(&b))
}
fn units(w: &World, vt: &Value, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
    // REQ-0010: a size bound names a whole-number limit, and a capsule's own number is at most the world's limit.
    super::limits::check(w, vt, !cap.is_empty(), cap, path, errors);
    units_only(w, vt, cap, path, errors);
}
fn units_only(w: &World, vt: &Value, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
    if let Some(unit) = vt["unit"].as_str() {
        if w.get("unit", unit).is_none() {
            issue(
                errors,
                "T_UNIT",
                cap,
                path,
                format!("unit {unit} is not declared"),
            );
            errors.last_mut().unwrap().nearest = nearest(unit, w.table("unit").keys().map(String::as_str));
        }
    }
    for field in ["item", "value", "of"] {
        if vt[field].is_object() {
            units_only(w, &vt[field], cap, path, errors);
        }
    }
    for field in ["fields", "cases"] {
        for (_, t) in entries(&vt[field]) {
            units_only(w, t, cap, path, errors);
        }
    }
}
fn token(w: &World, name: &str, want: &str, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
    if w.themes.is_empty() {
        return;
    }
    // FAIL-0015: a based theme declares the tokens its base gives it (as World::themes_resolved fills them).
    let kinds: Vec<_> = w
        .themes
        .values()
        .filter_map(|t| t["tokens"][name]["kind"].as_str().or_else(|| w.theme_base(t)
            .and_then(|base| base["tokens"][name]["kind"].as_str())
            .filter(|kind| !crate::resolve::OPTIONAL_TOKEN_KINDS.contains(kind))))
        .collect();
    if kinds.is_empty() || kinds.iter().any(|k| *k != want) {
        issue(
            errors,
            "T_TOKEN",
            cap,
            path,
            format!("theme token {name} must have kind {want}"),
        );
    }
}
fn chord(c: &Value) -> String {
    let mut parts: Vec<_> = ORDER.iter().copied()
        .filter(|m| list(&c["modifiers"]).contains(&json!(m)))
        .map(String::from)
        .collect();
    parts.push(s(&c["key"]).into());
    parts.join("+")
}
fn keymap(
    w: &World,
    schemas: &Schemas,
    v: &Value,
    cap: &str,
    path: &str,
    errors: &mut Vec<Diagnostic>,
    cache: &mut ValueCache,
) {
    let mut seen = BTreeSet::new();
    for (i, b) in list(&v["bindings"]).iter().enumerate() {
        let tr = &b["trigger"];
        let tg = &b["target"];
        let kind = s(&tr["kind"]);
        let at = format!("{path}.bindings[{i}]");
        let name = match kind {
            "chord" => chord(&tr["chord"]),
            "sequence" => list(&tr["steps"])
                .iter()
                .map(chord)
                .collect::<Vec<_>>()
                .join(" then "),
            "hold_wheel" | "hold_click" => {
                let mods = ORDER.iter().copied()
                    .filter(|m| list(&tr["hold"]).contains(&json!(m)))
                    .collect::<Vec<_>>()
                    .join("+");
                format!(
                    "{mods}+{}",
                    if kind == "hold_wheel" {
                        "wheel".into()
                    } else {
                        format!("{}_click", s(&tr["button"]))
                    }
                )
            }
            _ => "long_press".into(),
        };
        let first = if kind == "chord" {
            name.clone()
        } else if kind == "sequence" {
            list(&tr["steps"]).first().map(chord).unwrap_or_default()
        } else {
            String::new()
        };
        if RESERVED.contains(&first.as_str()) {
            issue(
                errors,
                "T_KEYMAP",
                cap,
                &at,
                "key chord is reserved by the browser or operating system",
            );
        }
        if b["enabled"] != false && !seen.insert(format!("{} {name}", s(&b["scope"]))) {
            issue(
                errors,
                "T_KEYMAP",
                cap,
                &at,
                "key trigger repeats in the same scope",
            );
        }
        if tg["kind"] == "setting" {
            if let Some(d) = w.get("setting", s(&tg["setting"])) {
                let k = s(&d["value_type"]["kind"]);
                let action = s(&tg["do"]);
                if (action == "toggle" && k != "bool")
                    || (action == "cycle" && k != "choice")
                    || (action == "step" && !["int", "decimal"].contains(&k))
                {
                    issue(
                        errors,
                        "T_KEYMAP",
                        cap,
                        &at,
                        "setting action has incompatible value type",
                    );
                }
                if action == "step" && tg.get("step").is_none() {
                    issue(
                        errors,
                        "T_KEYMAP",
                        cap,
                        &at,
                        "a step binding needs its step",
                    );
                }
                if action == "set" {
                    if let Some(x) = tg.get("value") {
                        value(
                            w,
                            schemas,
                            &d["value_type"],
                            x,
                            cap,
                            &format!("{at}.value"),
                            errors,
                            cache,
                        );
                    } else {
                        issue(
                            errors,
                            "T_KEYMAP",
                            cap,
                            &at,
                            "a set binding needs its value",
                        );
                    }
                }
                if tg["scope"].is_string() && !list(&d["scopes"]).contains(&tg["scope"]) {
                    issue(
                        errors,
                        "T_KEYMAP",
                        cap,
                        &at,
                        "setting does not allow this scope",
                    );
                }
            }
        }
        if tg["kind"] == "menu"
            && w.get("capsule", s(&tg["menu"]))
                .is_some_and(|m| m["type"]["id"] != "menu")
        {
            issue(
                errors,
                "T_KEYMAP",
                cap,
                &at,
                "menu target has a different capsule type",
            );
        }
        if kind == "hold_wheel"
            && !((tg["kind"] == "action"
                && STEPPABLE_ACTIONS.contains(&s(&tg["action"])))
                || (tg["kind"] == "setting" && ["step", "cycle"].contains(&s(&tg["do"]))))
        {
            issue(
                errors,
                "T_KEYMAP",
                cap,
                &at,
                "wheel requires a stepping action",
            );
        }
    }
}
fn value_inner(
    w: &World,
    schemas: &Schemas,
    vt: &Value,
    v: &Value,
    cap: &str,
    path: &str,
    errors: &mut Vec<Diagnostic>,
    cache: &mut ValueCache,
) -> Result<(), String> {
    let bad = |errors: &mut Vec<Diagnostic>, message: String| {
        issue(errors, "T_VALUE", cap, path, message)
    };
    let kind = s(&vt["kind"]);
    match kind {
        "bool" => {
            if !v.is_boolean() {
                bad(errors, "expected true/false".into());
            }
        }
        "int" => match integer(v) {
            None => bad(errors, "expected a whole number".into()),
            Some(n) => {
                if (n < integer(&vt["min"]).unwrap_or(f64::NEG_INFINITY)
                    || n > super::limits::bound(w, &vt["max"]).unwrap_or(f64::INFINITY))
                    && !list(&vt["special"]).iter().any(|s| same(&s["value"], v))
                {
                    let bounds = match (vt.get("min"), vt.get("max")) {
                        (Some(min), Some(max)) => format!("{v} is outside {min}..{max}"),
                        (Some(min), None) => format!("{v} is below {min}"),
                        (None, Some(max)) => format!("{v} is above {max}"),
                        (None, None) => unreachable!("an unbounded integer cannot be outside its bounds"),
                    };
                    bad(errors, format!("integer outside declared bounds: {bounds}"));
                }
            }
        },
        "decimal" => match decimal(v)? {
            None => bad(errors, "expected an exact decimal string".into()),
            Some(n) => {
                if decimal(&vt["min"])?.is_some_and(|m| n < m)
                    || decimal(&vt["max"])?.is_some_and(|m| n > m)
                {
                    bad(errors, "decimal outside declared bounds".into());
                }
            }
        },
        "optional" => {
            if !v.is_null() {
                value(w, schemas, &vt["of"], v, cap, path, errors, cache);
            }
        }
        "union" => {
            if !v.is_object() {
                bad(errors, "expected a tagged union record".into());
                return Ok(());
            }
            if entries(v).any(|(k, _)| !["case", "value"].contains(&k.as_str())) {
                bad(errors, "unknown union field".into());
            }
            if let Some(t) = v["case"].as_str().and_then(|k| vt["cases"].get(k)) {
                if let Some(x) = v.get("value") {
                    value(
                        w,
                        schemas,
                        t,
                        x,
                        cap,
                        &format!("{path}.value"),
                        errors,
                        cache,
                    );
                } else {
                    bad(errors, "union is missing value".into());
                }
            } else {
                bad(errors, "unknown union case".into());
            }
        }
        "interval" => {
            if !v.is_object() {
                bad(errors, "expected an interval record".into());
                return Ok(());
            }
            let before = errors.len();
            for (k, _) in entries(v) {
                if !["lo", "hi", "best", "lo_inclusive", "hi_inclusive"].contains(&k.as_str()) {
                    bad(errors, format!("unknown interval field {k}"));
                }
            }
            for k in ["lo_inclusive", "hi_inclusive"] {
                if v.get(k).is_some_and(|x| !x.is_boolean()) {
                    bad(errors, format!("{k} must be true/false"));
                }
            }
            if v.get("best").is_some() && vt["with_best"] != true {
                bad(errors, "best requires with_best: true".into());
            }
            for k in ["lo", "hi", "best"] {
                if let Some(x) = v.get(k) {
                    value(
                        w,
                        schemas,
                        &vt["of"],
                        x,
                        cap,
                        &format!("{path}.{k}"),
                        errors,
                        cache,
                    );
                }
            }
            if errors.len() != before {
                return Ok(());
            }
            let cmp = |a: &Value, b: &Value| -> Result<Option<std::cmp::Ordering>, String> {
                Ok(if s(&vt["of"]["kind"]) == "decimal" {
                    decimal(a)?.zip(decimal(b)?).map(|(a, b)| a.cmp(&b))
                } else {
                    integer(a)
                        .zip(integer(b))
                        .and_then(|(a, b)| a.partial_cmp(&b))
                })
            };
            if v.get("lo").is_some()
                && v.get("hi").is_some()
                && cmp(&v["lo"], &v["hi"])? == Some(std::cmp::Ordering::Greater)
            {
                bad(errors, "interval lo is above hi".into());
            }
            if v.get("best").is_some() {
                for (k, inclusive, wrong) in [
                    ("lo", "lo_inclusive", std::cmp::Ordering::Less),
                    ("hi", "hi_inclusive", std::cmp::Ordering::Greater),
                ] {
                    if v.get(k).is_some()
                        && cmp(&v["best"], &v[k])?
                            .is_some_and(|c| c == wrong || (c.is_eq() && v[inclusive] == false))
                    {
                        bad(errors, format!("interval best is outside {k} bound"));
                    }
                }
            }
        }
        "date" => {
            let text = s(v);
            let valid = matches("^[0-9]{4}-[0-9]{2}-[0-9]{2}$", text)?;
            if !valid {
                bad(errors, "expected date YYYY-MM-DD".into());
                return Ok(());
            }
            let y: u32 = text[..4].parse().unwrap();
            let m: usize = text[5..7].parse().unwrap();
            let d: u32 = text[8..].parse().unwrap();
            let days = [
                31,
                if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) {
                    29
                } else {
                    28
                },
                31,
                30,
                31,
                30,
                31,
                31,
                30,
                31,
                30,
                31,
            ];
            if !(1..=12).contains(&m) || d == 0 || d > days[m - 1] {
                bad(errors, "invalid calendar date".into());
            }
        }
        "time_of_day" => {
            if !integer(v).is_some_and(|n| (0.0..=86_399_999.0).contains(&n)) {
                bad(
                    errors,
                    "expected time_of_day 0..86399999 ms after midnight".into(),
                );
            }
        }
        "zone" => {
            if !v.is_string() || !matches("^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z][A-Za-z0-9_+-]*)*$", s(v))?
            {
                bad(errors, "expected an IANA-shaped zone name".into());
            } else if !crate::tzdata::known(s(v)) {
                // Ticket 2559: a zone the pinned tzdata release doesn't have has no rules to pin.
                bad(errors, format!("zone {} is not in tzdata {}", s(v), crate::tzdata::version()));
            }
        }
        "text" => {
            if let Some(text) = v.as_str() {
                if text.len() as f64 > super::limits::bound(w, &vt["max_bytes"]).unwrap_or(f64::INFINITY) {
                    bad(errors, format!("text exceeds byte limit: {} bytes, over {}", text.len(), vt["max_bytes"]));
                }
                let pattern = match s(&vt["format"]) {
                    "token" => Some("^[a-z][a-z0-9_-]{0,63}$"),
                    "text_key" => Some("^[a-z][a-z0-9_-]*(\\.[a-z0-9_-]+)*$"),
                    "uri" => Some("^https://[^\\s]+$"),
                    _ => None,
                };
                if let Some(p) = pattern {
                    if !matches(p, text)? {
                        bad(errors, "text has invalid format".into());
                    }
                }
            } else {
                bad(errors, "expected text".into());
            }
        }
        "choice" => {
            if !list(&vt["values"]).iter().any(|x| same(x, v)) {
                bad(errors, "value is not a declared choice".into());
            }
        }
        "colour" => {
            if let Some(text) = v.as_str() {
                if !matches("^#[0-9a-f]{6}([0-9a-f]{2})?$", text)? {
                    bad(errors, "invalid colour".into());
                }
            } else if v.as_object().is_some_and(|m| m.len() == 1) && v["token"].is_string() {
                token(w, s(&v["token"]), "colour", cap, path, errors);
            } else {
                bad(errors, "expected colour or token reference".into());
            }
        }
        "length" => {
            let text = s(v);
            let (digits, unit) = if text == "auto" {
                ("", "auto")
            } else if let Some(n) = text.strip_suffix("px") {
                (n, "px")
            } else if let Some(n) = text.strip_suffix('%') {
                (n, "percent")
            } else {
                bad(errors, "invalid length".into());
                return Ok(());
            };
            if unit != "auto" && (digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()))
            {
                bad(errors, "invalid length".into());
            }
            if !list(&vt["units"]).iter().any(|x| s(x) == unit) {
                bad(errors, "length unit is not allowed".into());
            }
            if unit == "px" {
                let n = digits.parse::<f64>().unwrap_or(f64::INFINITY);
                if integer(&vt["min_px"]).is_some_and(|m| n < m)
                    || integer(&vt["max_px"]).is_some_and(|m| n > m)
                {
                    bad(errors, "length outside bounds".into());
                }
            }
        }
        "duration" | "timestamp" => {
            if !integer(v).is_some_and(|n| {
                if kind == "timestamp" {
                    n >= 0.0
                } else {
                    n >= integer(&vt["min_ms"]).unwrap_or(f64::NEG_INFINITY)
                        && n <= integer(&vt["max_ms"]).unwrap_or(f64::INFINITY)
                }
            }) {
                bad(errors, format!("invalid {kind}"));
            }
        }
        "ref" => {
            if !v.is_string()
                || !matches(
                    if ["token", "part", "theme"].contains(&s(&vt["to"])) {
                        "^[a-z][a-z0-9_-]{0,63}$"
                    } else {
                        "^[a-z][a-z0-9_-]*(\\.[a-z0-9_-]+)*$"
                    },
                    s(v),
                )?
            {
                bad(errors, "invalid reference id".into());
            } else if vt["to"] == "theme" && !w.themes.contains_key(s(v)) {
                // Goal 1: a theme reference (appearance.theme's) names a theme the world holds, shipped or saved.
                bad(errors, format!("the world holds no theme {}", s(v)));
            }
        }
        "list" => {
            let Some(items) = v.as_array() else {
                bad(errors, "expected a list".into());
                return Ok(());
            };
            if items.len() as f64 > super::limits::bound(w, &vt["max_items"]).unwrap_or(f64::INFINITY)
                || (items.len() as f64) < integer(&vt["min_items"]).unwrap_or(0.0)
            {
                bad(errors, "list length outside bounds".into());
            }
            if vt["unique"] == true
                && items
                    .iter()
                    .enumerate()
                    .any(|(i, x)| items[..i].iter().any(|y| same(x, y)))
            {
                bad(errors, "items repeat".into());
            }
            for (i, x) in items.iter().enumerate() {
                value(
                    w,
                    schemas,
                    &vt["item"],
                    x,
                    cap,
                    &format!("{path}[{i}]"),
                    errors,
                    cache,
                );
            }
        }
        "map" | "object" => {
            let Some(items) = v.as_object() else {
                bad(errors, "expected a record".into());
                return Ok(());
            };
            if kind == "map" && items.len() as f64 > super::limits::bound(w, &vt["max_entries"]).unwrap_or(f64::INFINITY)
            {
                bad(errors, "too many map entries".into());
            }
            if kind == "object" {
                for r in list(&vt["required"]) {
                    if !items.contains_key(s(r)) {
                        bad(errors, format!("missing {r}"));
                    }
                }
            }
            for (k, x) in items {
                let t = if kind == "map" {
                    if !matches("^[a-z][a-z0-9_-]{0,63}$", k)? {
                        bad(errors, format!("invalid map key {k}"));
                    }
                    Some(&vt["value"])
                } else {
                    vt["fields"].get(k)
                };
                if let Some(t) = t {
                    value(w, schemas, t, x, cap, &format!("{path}.{k}"), errors, cache);
                } else {
                    bad(errors, format!("unknown field {k}"));
                }
            }
        }
        "signal" => bad(errors, "a signal has no stored value".into()),
        "secret" => bad(errors, "a secret has no value here; a record names only its handle and revision".into()),
        "style" | "menu" | "keymap" => {
            let (schema, def) = match kind {
                "style" => ("design", "PartStyle"),
                "menu" => ("menu", "Menu"),
                _ => ("keymap", "Keymap"),
            };
            // The version in force: a change set's trial may adopt the next one (ticket 2665).
            let sc = &schemas.docs[&crate::schema::in_force(&w.adopted, schema)];
            let failures = schemas.check(&sc["$defs"][def], v, path, sc, cap);
            if !failures.is_empty() {
                for mut e in failures {
                    if e.code == "C_PATTERN_INTERNAL" {
                        e.phase = Phase::Types;
                        errors.push(e);
                    } else {
                        issue(errors, "T_VALUE", cap, &e.path, e.message);
                    }
                }
                return Ok(());
            }
            if kind == "style" {
                for (state, props) in entries(v) {
                    for (prop, x) in entries(props) {
                        let want = DESIGN_TOKEN_KIND.iter()
                            .find(|(name, _)| *name == prop.as_str())
                            .map(|(_, kind)| *kind).unwrap_or("");
                        for r in x
                            .as_array()
                            .map(Vec::as_slice)
                            .unwrap_or(std::slice::from_ref(x))
                        {
                            if let Some(t) = r["token"].as_str() {
                                token(w, t, want, cap, &format!("{path}.{state}.{prop}"), errors);
                            }
                        }
                    }
                }
            }
            if kind == "keymap" {
                keymap(w, schemas, v, cap, path, errors, cache);
            }
        }
        _ => bad(errors, format!("unknown value type {kind}")),
    }
    Ok(())
}

pub(super) fn declared(w: &World, c: &Value) -> Vec<Value> {
    w.get("type", s(&c["type"]["id"]))
        .into_iter()
        .flat_map(|t| list(&t["ports"]).iter())
        .chain(list(&c["ports"]).iter())
        .cloned()
        .collect()
}
pub(super) fn container<'a>(w: &'a World, c: &Value) -> Option<&'a Value> {
    let mut p = w.get("capsule", s(&c["home"]["capsule"]));
    let mut seen = BTreeSet::new();
    while let Some(v) = p {
        if s(&v["type"]["id"]) != "group" || !seen.insert(s(&v["id"]).to_string()) {
            break;
        }
        p = w.get("capsule", s(&v["home"]["capsule"]));
    }
    p
}
fn given(ports: &[Value], direction: &Value) -> Vec<Value> {
    ports.iter().map(|p| { let dir=direction.as_str().unwrap_or(s(&p["direction"])); json!({"name":p["name"],"direction":dir,"type":p["value_type"],"required":p["required"].as_bool().unwrap_or(direction=="in"),"many":p["many"].as_bool().unwrap_or(false)}) }).collect()
}
fn derived(w: &World, o: &Value, from: &str) -> Value {
    let vt = &o["value_type"];
    let optional = |t: &Value| {
        if t.is_null() {
            Value::Null
        } else {
            json!({"kind":"optional","of":t})
        }
    };
    match from {
        "value_type" => vt.clone(),
        "variable" => w
            .get("capsule", s(&o["variable"]))
            .map(|c| w.op(c)["value_type"].clone())
            .unwrap_or(Value::Null),
        "state_field" => w
            .get("capsule", s(&o["capsule"]))
            .map(|c| c["state_fields"][s(&o["field"])]["value_type"].clone())
            .unwrap_or(Value::Null),
        "inner" => vt["of"].clone(),
        "field" => {
            let t = &vt["fields"][s(&o["field"])];
            if list(&vt["required"]).contains(&o["field"]) {
                t.clone()
            } else {
                optional(t)
            }
        }
        "case_value" => vt["cases"][s(&o["case"])].clone(),
        "optional_case" => optional(&vt["cases"][s(&o["case"])]),
        "optional_inner" => optional(&vt["of"]),
        "result_type" => o["result_type"].clone(),
        "list_result" => w
            .get("capsule", s(&o["component"]))
            .and_then(|c| {
                declared(w, c)
                    .into_iter()
                    .find(|p| p["name"] == "out" && p["direction"] == "out")
            })
            .map(|p| json!({"kind":"list","item":p["value_type"],"max_items":vt["max_items"]}))
            .unwrap_or(Value::Null),
        "filtered_list" => {
            let mut v = vt.clone();
            if v.is_object() {
                v["min_items"] = json!(0);
            }
            v
        }
        "groups" => {
            json!({"kind":"map","value":{"kind":"list","item":vt["item"],"max_items":vt["max_items"]},"max_entries":vt["max_items"]})
        }
        "list_item" => vt["item"].clone(),
        "optional_item" => optional(&vt["item"]),
        "map_value" => vt["value"].clone(),
        "optional_map_value" => optional(&vt["value"]),
        "map_keys" if vt.is_object() => {
            json!({"kind":"list","item":{"kind":"text","max_bytes":64,"format":"token"},"max_items":super::limits::bound(w, &vt["max_entries"]).map_or(json!(1024), |n| json!(n as i64)),"unique":true})
        }
        "interval_width" => optional(&width(&vt["of"])),
        _ => Value::Null,
    }
}
/// The type of hi minus lo for an interval of `of` (core 28): a number in of's unit from zero up to its span, or a
/// duration for durations and timestamps. Null for any other kind.
fn width(of: &Value) -> Value {
    let span = |lo: &Value, hi: &Value| match (lo.as_i64(), hi.as_i64()) {
        (Some(lo), Some(hi)) => json!(hi.saturating_sub(lo).max(0)),
        _ => json!(9_007_199_254_740_991_i64),
    };
    match s(&of["kind"]) {
        "int" => {
            let mut t = json!({"kind":"int","min":0,"max":span(&of["min"], &of["max"])});
            if of["unit"].is_string() {
                t["unit"] = of["unit"].clone();
            }
            t
        }
        "decimal" => json!({"kind":"decimal","unit":of["unit"],"min":"0"}),
        "duration" => json!({"kind":"duration","min_ms":0,"max_ms":span(&of["min_ms"], &of["max_ms"])}),
        "timestamp" => json!({"kind":"duration","min_ms":0,"max_ms":9_007_199_254_740_991_i64}),
        _ => Value::Null,
    }
}
/// The unit a mul or div gives from its sides' units, or None when the scale rule (V8, core 28) refuses them: one side
/// must be none or ratio (absent counts as none), and the result takes the other side's unit; div needs that side to be
/// b. Mirrors the runtime's rule in capsule-runtime ops.rs.
pub(crate) fn scaled_unit(f: &str, a: Option<&str>, b: Option<&str>) -> Option<Option<String>> {
    let free = |u: Option<&str>| matches!(u, None | Some("none" | "ratio"));
    let own = |u: Option<&str>| u.map(str::to_string);
    match f {
        "mul" if free(a) && free(b) => Some(if a == Some("ratio") || b == Some("ratio") { Some("ratio".into()) } else { own(a.or(b)) }),
        "mul" if free(a) => Some(own(b)),
        "mul" if free(b) => Some(own(a)),
        "div" if free(b) => Some(own(a)),
        _ => None,
    }
}
/// Whether a signature port applies to this capsule's op: each of its only_when params has the value it names, or one of
/// the values it lists.
pub(super) fn applies(o: &Value, p: &Value) -> bool {
    entries(&p["only_when"]).all(|(k, v)| {
        let mut at = o;
        for key in k.split('.') {
            at = &at[key];
        }
        if at.is_null() && o["name"] == "branch" && k == "kind" {
            return v == "boolean";
        }
        let text = if let Some(s) = at.as_str() {
            s.to_string()
        } else {
            at.to_string()
        };
        // One value, or any of a list of them (core 28: list's fn picks its ports).
        match v.as_array() {
            Some(any) => any.iter().any(|v| s(v) == text),
            None => s(v) == text,
        }
    })
}
pub(super) fn signature(w: &World, c: &Value, o: &Value, e: &Value) -> Option<Vec<Value>> {
    let from = &e["ports_from"];
    if from["source"] == "interface" {
        return None;
    }
    let mut own: Vec<Value> = list(&e["ports"])
        .iter()
        .filter(|p| applies(o, p))
        .map(|p| {
            let mut p = p.clone();
            if let Some(from) = p["type"]["from"].as_str() {
                p["type"] = derived(w, o, from);
            }
            p
        })
        .collect();
    let extra=match s(&from["source"]) {
        "component" => {
            let mut ps=given(&w.get("capsule",s(&o["component"])).map(|c| declared(w,c)).unwrap_or_default(),&from["direction"]);
            if o["each"]==true { for p in &mut ps { p["type"]=json!({"kind":"list","item":p["type"],"max_items":o["max_items"]}); } } ps
        },
        "record_fields" => entries(&o["value_type"]["fields"]).map(|(field,t)| json!({"name":o["field_ports"].get(field).cloned().unwrap_or(json!(field)),"direction":"in","type":t,"required":list(&o["value_type"]["required"]).contains(&json!(field))})).collect(),
        // record_with (core 28): one required input per replaced field, of that field's own type.
        "with_fields" => list(&o["fields"]).iter().filter_map(|f| o["value_type"]["fields"].get(s(f)).map(|t| json!({"name":f,"direction":"in","type":t,"required":true}))).collect(),
        "script_outputs" => given(&container(w,c).map(|c| declared(w,c).into_iter().filter(|p| p["direction"]=="out").collect::<Vec<_>>()).unwrap_or_default(),&from["direction"]),
        // REQ-0013 (core 37): an action's answers are the step's outputs, which the host's completion gives.
        "action" => w.get("effect",s(&o["action"])).map(|e| { let mut ps=given(list(&e["ports"]),&from["direction"]); ps.extend(given(list(&e["answers"]),&json!("out"))); ps }).unwrap_or_default(),
        "event" => { let event=if o["name"]=="emit" || EVENT_WAITS.contains(&s(&o["name"])) {s(&o["event"])} else if o["on"]=="button" {"gesture.press"} else if o["on"]=="change" {"state.changed"} else if o["on"]=="timer" {""} else {s(&o["ref"])}; given(w.get("event",event).map(|e| list(&e["payload"])).unwrap_or(&[]),&from["direction"]) },
        _ => vec![],
    };
    own.extend(extra);
    Some(own)
}
pub(super) fn ports(
    w: &World,
    schemas: &Schemas,
    c: &Value,
    path: &str,
    errors: &mut Vec<Diagnostic>,
) -> Vec<Value> {
    let id = s(&c["id"]);
    let declarations = declared(w, c);
    let o = w.op(c);
    // Only a capsule's own interface gives status its status-line meaning, not an op's signature.
    let own_interface = w.get("op", s(&o["name"]))
        .map_or(true, |e| e["ports_from"]["source"] == "interface");
    let ty = w.table("type").get(s(&c["type"]["id"]));
    let inherited = ty.map(|t| list(&t.value["ports"]).len()).unwrap_or(0);
    let has_part = ty.is_some_and(|t| list(&t.value["parts"]).iter().any(|p| p["name"] == "status_line"));
    let mut status_seen = false;
    for (i, p) in declarations.iter().enumerate().filter(|(_, p)| own_interface && p["name"] == "status") {
        let problem = if status_seen {
            Some(("declare at most one status output per capsule", "Remove the duplicate status port from the type or capsule."))
        } else if p["direction"] != "out" {
            Some(("status must be an output port", "Set the status port's direction to out."))
        } else if p["value_type"]["kind"] != "text" {
            Some(("status output must have value type text", "Give the status output a text value type."))
        } else if !has_part {
            Some(("status output requires a status_line part on its type", "Declare a status_line part on the type or remove the status port."))
        } else { None };
        status_seen = true;
        if let Some((message, fix)) = problem {
            let at = if i < inherited {
                format!("{}.ports[{i}]", ty.unwrap().path)
            } else { format!("{path}.ports[{}]", i - inherited) };
            issue(errors, "T_STATUS_PORT", id, &at, message);
            errors.last_mut().unwrap().fix = fix.into();
        }
    }
    if !c["logic"].is_object()
        && [
            "variable",
            "timer",
            "trigger",
            "state_get",
            "state_set",
            "debounce",
            "throttle",
            "timer_start",
            "timer_cancel",
            "secret",
        ]
        .contains(&s(&o["name"]))
    {
        let sc = &schemas.docs["urn:capsuleer:capsule:1"];
        for mut e in schemas.check(&sc["$defs"]["Op"], &o, &format!("{path}.logic.op"), sc, id) {
            if e.code == "C_PATTERN_INTERNAL" {
                e.phase = Phase::Types;
                errors.push(e);
            } else {
                issue(errors, "T_EFFECTIVE_OP", id, &e.path, e.message);
            }
        }
    }
    let Some(e) = w.get("op", s(&o["name"])) else {
        return declarations;
    };
    let Some(sig) = signature(w, c, &o, e) else {
        return declarations;
    };
    let mut bound: BTreeMap<String, Value> = BTreeMap::new();
    let mut seen = BTreeSet::new();
    for (i, d) in declarations.iter().enumerate() {
        let name = s(&d["name"]);
        let p = format!("{path}.ports[{i}]");
        if !seen.insert(name) {
            issue(errors, "T_PORT_DUPLICATE", id, &p, "port names repeat");
            continue;
        }
        let Some(port) = sig.iter().find(|p| p["name"] == d["name"]) else {
            issue(
                errors,
                "T_UNKNOWN_PORT",
                id,
                &format!("{p}.name"),
                format!("{} has no port {name}", o["name"]),
            );
            errors.last_mut().unwrap().nearest = nearest(name, sig.iter().map(|p| s(&p["name"])));
            continue;
        };
        if d["direction"] != port["direction"] {
            issue(
                errors,
                "T_PORT_DIRECTION",
                id,
                &format!("{p}.direction"),
                "port direction differs from signature",
            );
        }
        for flag in ["required", "many"] {
            if d.get(flag).is_some()
                && d[flag].as_bool() != Some(port[flag].as_bool().unwrap_or(false))
            {
                issue(
                    errors,
                    "T_PORT_FLAG",
                    id,
                    &format!("{p}.{flag}"),
                    format!("port {flag} differs from signature"),
                );
            }
        }
        let t = &port["type"];
        let variable = t.as_str().or(t["list_of"].as_str());
        if let Some(v) = variable {
            let vt = if t.is_string() {
                &d["value_type"]
            } else if d["value_type"]["kind"] == "list" {
                &d["value_type"]["item"]
            } else {
                issue(errors, "T_PORT_TYPE", id, &p, "port must be a list");
                continue;
            };
            if let Some(previous) = bound.get(v) {
                // Under scale_when (math's mul and div, V8) the ports share a kind; their units follow the scale rule,
                // checked below once every port is seen.
                let resolved = |t: &Value| super::limits::resolved(w, t);
                let shared = if scaling(e, &o, v) { previous["kind"] == vt["kind"] } else { same_type(&resolved(previous), &resolved(vt)) };
                if !shared {
                    issue(
                        errors,
                        "T_SHARED_TYPE",
                        id,
                        &format!("{p}.value_type"),
                        format!(
                            "{} ports sharing {v} must have the same value type",
                            s(&o["name"])
                        ),
                    );
                }
            } else {
                bound.insert(v.into(), vt.clone());
                let rule = &e["type_vars"][v];
                if kinds(e, &o, v).is_some_and(|k| !list(k).contains(&vt["kind"])) {
                    issue(
                        errors,
                        "T_OP_KIND",
                        id,
                        &format!("{p}.value_type"),
                        "value kind is not allowed by the op signature",
                    );
                }
                if (rule["unit"].is_string() && rule["unit"] != vt["unit"])
                    || (rule["unit_param"].is_string() && o[s(&rule["unit_param"])] != vt["unit"])
                {
                    issue(
                        errors,
                        "T_OP_UNIT",
                        id,
                        &format!("{p}.value_type.unit"),
                        "port unit differs from the op signature",
                    );
                }
            }
        // Both sides by world value: a type an op's own value_type gives (a variable's, a record's) may name a limit too.
        } else if !t.is_null() && !same_type(&super::limits::resolved(w, t), &super::limits::resolved(w, &d["value_type"])) {
            issue(
                errors,
                "T_PORT_TYPE",
                id,
                &format!("{p}.value_type"),
                format!("expected {t}, got {}", d["value_type"]),
            );
        }
    }
    // The scale rule (V8): a mul or div needs a none or ratio side and gives the other side's unit on out.
    let mut scaled_out = None;
    if let Some(v) = sig.iter().find_map(|p| p["type"].as_str().filter(|v| scaling(e, &o, v))) {
        let unit = |port: &str| {
            sig.iter().find(|p| p["name"] == port && p["type"] == v)
                .and_then(|_| declarations.iter().find(|d| d["name"] == port))
                .map(|d| d["value_type"]["unit"].as_str())
        };
        if let (Some(a), Some(b)) = (unit("a"), unit("b")) {
            let f = s(&o["fn"]);
            let none = |u: Option<&str>| u.unwrap_or("none").to_string();
            match scaled_unit(f, a, b) {
                None => {
                    issue(errors, "T_OP_UNIT", id, &format!("{path}.logic.op.fn"), format!(
                        "{f} of {} by {} has no unit: {} needs b in none or ratio{}, so out takes the other side's unit",
                        none(a), none(b), f, if f == "mul" { " (or a)" } else { "" }));
                    errors.last_mut().unwrap().fix = "Convert one side to ratio or none first, or use add, sub, min or max, which need one unit.".into();
                }
                Some(want) => {
                    scaled_out = Some(want.clone());
                    if let Some(got) = unit("out").filter(|got| got.map(str::to_string) != want) {
                        issue(errors, "T_OP_UNIT", id, &format!("{path}.logic.op.fn"), format!(
                            "{f} of {} by {} gives {}, but out is declared in {}", none(a), none(b), none(want.as_deref()), none(got)));
                    }
                }
            }
        }
    }
    let mut result = vec![];
    for p in &sig {
        let d = declarations.iter().find(|d| d["name"] == p["name"]);
        let t = &p["type"];
        let vt = if let Some(d) = d {
            d["value_type"].clone()
        } else if let Some(v) = t.as_str() {
            bound.get(v).cloned().unwrap_or(Value::Null)
        } else if t["list_of"].is_string() {
            Value::Null
        } else {
            t.clone()
        };
        // An undeclared out of a mul or div takes the unit the scale rule gives.
        let vt = match (&scaled_out, d) {
            (Some(unit), None) if p["name"] == "out" && vt.is_object() => {
                let mut vt = vt;
                match unit { Some(u) => vt["unit"] = json!(u), None => { vt.as_object_mut().map(|o| o.remove("unit")); } }
                vt
            }
            _ => vt,
        };
        if vt.is_null() {
            issue(
                errors,
                "T_UNBOUND_TYPE",
                id,
                path,
                format!("{} cannot resolve type of port {}", o["name"], p["name"]),
            );
            continue;
        }
        result.push(json!({"name":p["name"],"direction":p["direction"],"value_type":vt,"required":p["required"],"many":p["many"]}));
    }
    // A secret is opaque: an op passes one on only unchanged, through a stateless op's type variable that allows any
    // kind and reaches an output, or to a port its signature types as a secret (the retired validate.mjs's
    // matchPorts).
    for p in &result {
        if p["value_type"]["kind"] != "secret" {
            continue;
        }
        let Some(x) = sig.iter().find(|x| x["name"] == p["name"]) else {
            continue;
        };
        let t = &x["type"];
        let passes = t.as_str().is_some_and(|v| kinds(e, &o, v).is_none())
            && e["stateful"] != true
            && sig.iter().any(|y| y["direction"] != x["direction"] && &y["type"] == t);
        if !passes && t["kind"] != "secret" {
            issue(
                errors,
                "T_SECRET_READ",
                id,
                path,
                format!("{}'s {} would read a secret", s(&o["name"]), s(&p["name"])),
            );
        }
    }
    result
}
/// Whether a type variable's ports follow the scale rule on this capsule's op (its scale_when names the op's param value).
pub(super) fn scaling(e: &Value, o: &Value, v: &str) -> bool {
    let when = &e["type_vars"][v]["scale_when"];
    when.is_object() && list(&when["values"]).contains(&o[s(&when["param"])])
}
// The value kinds a type variable allows on this capsule's op; None when it allows any.
fn kinds<'a>(e: &'a Value, o: &Value, v: &str) -> Option<&'a Value> {
    let rule = &e["type_vars"][v];
    let when = &rule["kinds_when"];
    let kinds = if list(&when["values"]).contains(&o[s(&when["param"])]) {
        &when["kinds"]
    } else {
        &rule["kinds"]
    };
    kinds.is_array().then_some(kinds)
}

fn values_of(
    w: &World,
    schemas: &Schemas,
    values: &Value,
    ps: &[Value],
    direction: &str,
    required: bool,
    cap: &str,
    path: &str,
    errors: &mut Vec<Diagnostic>,
    cache: &mut ValueCache,
) {
    for (name, v) in entries(values) {
        let Some(p) = ps
            .iter()
            .find(|p| s(&p["name"]) == name && s(&p["direction"]) == direction)
        else {
            issue(
                errors,
                "T_UNKNOWN_PORT",
                cap,
                &format!("{path}.{name}"),
                format!("undeclared {direction} port {name}"),
            );
            errors.last_mut().unwrap().nearest = nearest(
                name,
                ps.iter()
                    .filter(|p| s(&p["direction"]) == direction)
                    .map(|p| s(&p["name"])),
            );
            continue;
        };
        if p["value_type"]["kind"] == "signal" {
            if !same(v, &json!({"signal":true})) {
                issue(
                    errors,
                    "T_SIGNAL",
                    cap,
                    &format!("{path}.{name}"),
                    "signal requires an occurrence, not a stored value",
                );
            }
        } else {
            value(
                w,
                schemas,
                &p["value_type"],
                v,
                cap,
                &format!("{path}.{name}"),
                errors,
                cache,
            );
        }
    }
    if required {
        for p in ps {
            if s(&p["direction"]) == direction
                && p["required"] == true
                && values.get(s(&p["name"])).is_none()
            {
                issue(
                    errors,
                    "T_MISSING_INPUT",
                    cap,
                    path,
                    format!("missing fixed input {}", p["name"]),
                );
            }
        }
    }
}

/// What the types phase hands on: every capsule's resolved ports, and the per-use secret provenance it computed from
/// them (secret_flow), which confidentiality reuses rather than rebuilding.
pub(super) struct Typed {
    pub(super) ports: Ports,
    pub(super) flow: Provenance,
}
checkpoint_struct!(Typed { ports, flow });
#[cfg(test)]
pub(super) fn check(w: &World, schemas: &Schemas, errors: &mut Vec<Diagnostic>) -> Ports {
    typed(w, schemas, errors).ports
}
pub(super) fn typed(w: &World, schemas: &Schemas, errors: &mut Vec<Diagnostic>) -> Typed {
    trial(w, schemas, errors, None)
}
pub(super) fn trial(w: &World, schemas: &Schemas, errors: &mut Vec<Diagnostic>, baseline: Option<&Typed>) -> Typed {
    // trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 ARC-0015 IMP-0019 TST-0017
    super::contrast::check(w, errors);
    let mut values = ValueCache::new();
    for (id, e) in w.table("setting") {
        let d = &e.value;
        units(
            w,
            &d["value_type"],
            "",
            &format!("{}.value_type", e.path),
            errors,
        );
        value(
            w,
            schemas,
            &d["value_type"],
            &d["default"],
            "",
            &format!("{}.default", e.path),
            errors,
            &mut values,
        );
        if d["value_type"]["kind"] == "signal" {
            issue(
                errors,
                "T_VALUE",
                "",
                &e.path,
                "a setting cannot be a signal",
            );
        }
        for (i, dep) in list(&d["depends_on"]).iter().enumerate() {
            if let Some(other) = w.get("setting", s(&dep["setting"])) {
                value(
                    w,
                    schemas,
                    &other["value_type"],
                    &dep["equals"],
                    "",
                    &format!("{}.depends_on[{i}].equals", e.path),
                    errors,
                    &mut values,
                );
            }
        }
        let _ = id;
    }
    for kind in ["type", "event", "effect"] {
        for e in w.table(kind).values() {
            let d = &e.value;
            for (i, p) in list(&d[if kind == "event" { "payload" } else { "ports" }])
                .iter()
                .enumerate()
            {
                units(
                    w,
                    &p["value_type"],
                    "",
                    &format!("{}.ports[{i}]", e.path),
                    errors,
                );
            }
            if kind == "type" {
                for (k, v) in entries(&d["defaults"]) {
                    if let Some(setting) = w.get("setting", k) {
                        value(
                            w,
                            schemas,
                            &setting["value_type"],
                            v,
                            "",
                            &format!("{}.defaults.{k}", e.path),
                            errors,
                            &mut values,
                        );
                    }
                }
            }
            if kind == "type" {
                // Ticket 2536: a type with no renderer (a named layout) is data that is never drawn: no forms and no hosts.
                if d["renderer"].is_null() {
                    if !list(&d["forms"]).is_empty() || !list(&d["hosts"]).is_empty() {
                        issue(errors, "T_TYPE_RENDERER", "", &e.path, "a type with no renderer has no forms or hosts");
                    }
                } else if list(&d["forms"]).is_empty() {
                    issue(errors, "T_TYPE_RENDERER", "", &format!("{}.forms", e.path), "a type with a renderer needs its forms");
                }
                if let Some(r) = w.get("renderer", s(&d["renderer"])) {
                    for f in list(&d["forms"]) {
                        if !list(&r["forms"]).contains(f) {
                            issue(
                                errors,
                                "T_RENDERER_FORM",
                                "",
                                &format!("{}.forms", e.path),
                                "renderer cannot draw this form",
                            );
                        }
                    }
                }
            }
        }
    }
    for e in w.table("op").values() {
        for p in list(&e.value["ports"]) {
            let t = &p["type"];
            if let Some(v) = t.as_str().or(t["list_of"].as_str()) {
                if e.value["type_vars"].get(v).is_none() {
                    issue(
                        errors,
                        "T_TYPE_VARIABLE",
                        "",
                        &e.path,
                        format!("undeclared type variable {v}"),
                    );
                }
            } else if !t["from"].is_string() {
                units(w, t, "", &e.path, errors);
            }
        }
        for (_, r) in entries(&e.value["type_vars"]) {
            units(w, r, "", &e.path, errors);
        }
    }
    let mut all = baseline.map(|b| b.ports.clone()).unwrap_or_default();
    all.retain(|id, _| w.get("capsule", id).is_some());
    for (id, e) in w.capsules() {
        // REQ-0010: a port whose type names a platform limit carries the world's value, as the image's ports do.
        let resolved = ports(w, schemas, &e.value, &e.path, errors).iter().map(|p| super::limits::resolved(w, p)).collect();
        all.insert(id.clone(), resolved);
    }
    for (id, e) in w.capsules() {
        let c = &e.value;
        let path = &e.path;
        let o = w.op(c);
        let name = s(&o["name"]);
        let ps = &all[id];
        let mut names = BTreeSet::new();
        for p in ps {
            if !names.insert(s(&p["name"])) {
                issue(errors, "T_PORT_DUPLICATE", id, path, "port names repeat");
            }
        }
        for (i, p) in list(&c["ports"]).iter().enumerate() {
            units(
                w,
                &p["value_type"],
                id,
                &format!("{path}.ports[{i}]"),
                errors,
            );
        }
        for (field, d) in entries(&c["state_fields"]) {
            units(
                w,
                &d["value_type"],
                id,
                &format!("{path}.state_fields.{field}"),
                errors,
            );
            value(
                w,
                schemas,
                &d["value_type"],
                &d["default"],
                id,
                &format!("{path}.state_fields.{field}.default"),
                errors,
                &mut values,
            );
        }
        for (k, v) in entries(&c["values"]) {
            if let Some(d) = w.get("setting", k) {
                value(
                    w,
                    schemas,
                    &d["value_type"],
                    v,
                    id,
                    &format!("{path}.values.{k}"),
                    errors,
                    &mut values,
                );
            }
        }
        // content.props against the contract the type's renderer declares; a renderer with no contract is unchecked.
        if let Some(t) = w.get("type", s(&c["type"]["id"])) {
            let renderer = s(&t["renderer"]);
            if let Some(contract) = renderer_contract(schemas, renderer) {
                props(w, schemas, renderer, contract, &c["content"]["props"], id, &format!("{path}.content.props"), errors, &mut values);
                content_ports(renderer, contract, c, id, path, errors);
            }
            interaction(w, renderer, c, ps, id, path, errors);
            layout(w, schemas, t, c, id, path, errors, &mut values);
        }
        for (i, b) in list(&c["bindings"]).iter().enumerate() {
            let p = ps.iter().find(|p| p["name"] == b["port"]);
            if p.is_none() {
                issue(
                    errors,
                    "T_UNKNOWN_PORT",
                    id,
                    &format!("{path}.bindings[{i}].port"),
                    "binding for unknown port",
                );
                errors.last_mut().unwrap().nearest =
                    nearest(s(&b["port"]), ps.iter().map(|p| s(&p["name"])));
            }
            // Goal 28a: a content capsule (a table, chart or text) reads a program's interface output by an output
            // binding, <program id>/<port>; a logic capsule takes one by wire or use instead.
            if b["source"]["kind"] == "output" {
                let at = format!("{path}.bindings[{i}]");
                let target = s(&b["source"]["ref"]);
                let (program, port) = target.rsplit_once('/').unwrap_or((target, ""));
                let out = w
                    .get("capsule", program)
                    .filter(|v| w.op(v)["name"] == "program")
                    .and_then(|_| all.get(program))
                    .and_then(|ps| ps.iter().find(|x| x["direction"] == "out" && x["name"] == port));
                if !o.is_null() {
                    issue(errors, "T_BINDING_SOURCE", id, &at, "a logic capsule takes a program's output by wire or use, not an output binding");
                } else if let Some(x) = out {
                    if p.is_some_and(|p| !fits(w, &x["value_type"], &p["value_type"])) {
                        issue(errors, "T_BINDING_TYPE", id, &at, "output binding type differs from port");
                    }
                } else {
                    issue(errors, "T_BINDING_SOURCE", id, &format!("{at}.source.ref"), format!("output binding names {target}, which is no program's output"));
                }
            }
            if b["source"]["kind"] == "variable" {
                if let (Some(p), Some(v)) = (p, w.get("capsule", s(&b["source"]["ref"]))) {
                    // The ARC-0007 point 4 ruling: a binding joins by the way its values flow. The variable feeds an
                    // input; an output feeds the variable; a control's or input's value reads the variable and writes it
                    // back as the person changes it (app/src/interact.tsx), so both ways must hold there.
                    let var = w.op(v)["value_type"].clone();
                    let renderer = w.get("type", s(&c["type"]["id"])).map_or("", |t| s(&t["renderer"]));
                    let both = b["port"] == "value" && ["control", "input"].contains(&renderer);
                    let reads = p["direction"] != "out" || both;
                    let writes = p["direction"] == "out" || both;
                    if (reads && !fits(w, &var, &p["value_type"])) || (writes && !fits(w, &p["value_type"], &var)) {
                        issue(
                            errors,
                            "T_BINDING_TYPE",
                            id,
                            &format!("{path}.bindings[{i}]"),
                            "variable binding type differs from port",
                        );
                    }
                }
            }
            // A context binding names an input of the capsule's component.
            let source = (b["source"]["kind"] == "context")
                .then(|| container(w, c))
                .flatten()
                .and_then(|owner| all.get(s(&owner["id"])))
                .and_then(|ps| ps.iter().find(|x| x["direction"] == "in" && x["name"] == b["source"]["ref"]));
            // A secret input bound to a readable port would put the secret into that value (REQ-0051).
            if let (Some(p), Some(x)) = (p, source) {
                if x["value_type"]["kind"] == "secret" && p["value_type"]["kind"] != "secret" {
                    issue(
                        errors,
                        "T_SECRET_BINDING",
                        id,
                        &format!("{path}.bindings[{i}]"),
                        format!(
                            "binding of port {} to secret input {} would put {} secret into {} value",
                            s(&p["name"]),
                            s(&x["name"]),
                            crate::resolve::logic::article(s(&x["value_type"]["purpose"])),
                            crate::resolve::logic::article(s(&p["value_type"]["kind"]))
                        ),
                    );
                    errors.last_mut().unwrap().fix = "Pass a secret only to a secret port of its purpose or to an effect input declared to take it; no binding turns a secret into text, a number or any other value.".into();
                }
            }
            // A secret port is bound only to its component's secret input of the same purpose (as in the retired
            // validate.mjs).
            if let Some(p) = p.filter(|p| p["value_type"]["kind"] == "secret") {
                if !source.is_some_and(|x| same_type(&x["value_type"], &p["value_type"])) {
                    issue(
                        errors,
                        "T_SECRET_BINDING",
                        id,
                        &format!("{path}.bindings[{i}]"),
                        "a secret port is bound only to its component's secret input of the same purpose",
                    );
                }
            }
        }
        if !o.is_null() {
            let op_path = format!("{path}.logic.op");
            units(w, &o["value_type"], id, &op_path, errors);
            units(w, &o["result_type"], id, &op_path, errors);
            super::limits::each(w, &o, id, &op_path, errors);
            if let Some(t) = w.get("type", s(&c["type"]["id"])) {
                if t["logic"]["op"].is_string() && t["logic"]["op"] != o["name"] {
                    issue(
                        errors,
                        "T_OP_TYPE",
                        id,
                        &op_path,
                        "op differs from the capsule type's op",
                    );
                }
            }
            if ["const", "variable"].contains(&name) {
                value(
                    w,
                    schemas,
                    &o["value_type"],
                    &o["value"],
                    id,
                    &format!("{op_path}.value"),
                    errors,
                    &mut values,
                );
            }
            // A variable's as_of is the day its starting value was written for, in its zone (#742): a calendar date
            // and a zone the pinned tzdata has, so the runtime can move the value's dates to today.
            if name == "variable" && o.get("as_of").is_some() {
                for (field, kind) in [("date", "date"), ("zone", "zone")] {
                    let at = format!("{op_path}.as_of.{field}");
                    value(w, schemas, &json!({ "kind": kind }), &o["as_of"][field], id, &at, errors, &mut values);
                }
            }
            let timeout = if name == "effect" {
                Some("logic.effect_timeout_ms")
            } else if EVENT_WAITS.contains(&name) {
                Some("logic.wait_timeout_ms")
            } else if name == "use"
                && w.get("capsule", s(&o["component"]))
                    .is_some_and(|c| w.op(c)["name"] == "script")
            {
                Some("logic.call_timeout_ms")
            } else {
                None
            };
            if let (Some(setting), Some(n)) = (timeout, o.get("timeout_ms")) {
                if let Some(d) = w.get("setting", setting) {
                    value(
                        w,
                        schemas,
                        &d["value_type"],
                        n,
                        id,
                        &format!("{op_path}.timeout_ms"),
                        errors,
                        &mut values,
                    );
                }
            }
            if o["unit"].is_string() {
                units(w, &json!({"unit":o["unit"]}), id, &op_path, errors);
            }
            if name == "convert" {
                if let Some(to) = w.get("unit", s(&o["unit"])) {
                    for p in ps
                        .iter()
                        .filter(|p| p["direction"] == "in" && p["value_type"]["unit"].is_string())
                    {
                        if let Some(from) = w.get("unit", s(&p["value_type"]["unit"])) {
                            if from["dimension"] != to["dimension"] {
                                issue(
                                    errors,
                                    "T_UNIT_DIMENSION",
                                    id,
                                    &op_path,
                                    "units convert only within one dimension",
                                );
                            }
                        }
                    }
                }
            }
            // Each effect action a secret lists takes a secret of its purpose.
            if name == "secret" {
                for (i, action) in list(&o["effects"]).iter().enumerate() {
                    if let Some(a) = w.get("effect", s(action)) {
                        if !list(&a["ports"]).iter().any(|p| same_type(&p["value_type"], &o["value_type"])) {
                            issue(
                                errors,
                                "T_SECRET_EFFECT",
                                id,
                                &format!("{op_path}.effects[{i}]"),
                                format!("effect action {} takes no {} secret", s(action), s(&o["value_type"]["purpose"])),
                            );
                        }
                    }
                }
            }
            if name == "record_get" && o["value_type"]["fields"].get(s(&o["field"])).is_none() {
                issue(
                    errors,
                    "T_RECORD_FIELD",
                    id,
                    &format!("{op_path}.field"),
                    "record_get names unknown field",
                );
                errors.last_mut().unwrap().nearest = nearest(
                    s(&o["field"]),
                    entries(&o["value_type"]["fields"]).map(|(k, _)| k.as_str()),
                );
            }
            if name == "record_make" {
                let fields = &o["value_type"]["fields"];
                let names: Vec<_> = entries(fields)
                    .map(|(k, _)| o["field_ports"].get(k).cloned().unwrap_or(json!(k)))
                    .collect();
                if names.contains(&json!("out"))
                    || names
                        .iter()
                        .enumerate()
                        .any(|(i, n)| names[..i].contains(n))
                    || entries(&o["field_ports"]).any(|(k, _)| fields.get(k).is_none())
                {
                    issue(errors,"T_RECORD_FIELD",id,&op_path,"record_make field ports must name declared fields, be unique and avoid output out");
                }
            }
            // record_with (core 28): each replaced field is declared, named once, and no input named record or out.
            if name == "record_with" {
                for (i, f) in list(&o["fields"]).iter().enumerate() {
                    let field = s(f);
                    let at = format!("{op_path}.fields[{i}]");
                    if o["value_type"]["fields"].get(field).is_none() {
                        issue(errors, "T_RECORD_FIELD", id, &at, format!("record_with names {field}, which is no field of its record"));
                        errors.last_mut().unwrap().nearest = nearest(field, entries(&o["value_type"]["fields"]).map(|(k, _)| k.as_str()));
                    } else if ["record", "out"].contains(&field) {
                        issue(errors, "T_RECORD_FIELD", id, &at, format!("record_with can't replace a field named {field}: its input would share the name of the record input or the out output; build the record with record_make"));
                    }
                }
            }
            if ["union_make", "union_read"].contains(&name)
                && o["value_type"]["cases"].get(s(&o["case"])).is_none()
            {
                issue(
                    errors,
                    "T_UNION_CASE",
                    id,
                    &format!("{op_path}.case"),
                    "unknown union case",
                );
            }
            if name == "interval_math"
                && o["fn"] != "intersect"
                && !["int", "decimal", "duration"].contains(&s(&o["value_type"]["of"]["kind"]))
            {
                issue(
                    errors,
                    "T_OP_KIND",
                    id,
                    &op_path,
                    "interval_math requires numeric intervals",
                );
            }
            // Goal 28e: CSV carries a flat record of plain values, one cell each.
            if CSV.contains(&name) {
                let item = &o["value_type"]["item"];
                if item["kind"] != "object" {
                    issue(errors, "T_CSV_ITEM", id, &format!("{op_path}.value_type.item"),
                        format!("{name} needs a list of records, not of {}", s(&item["kind"])));
                } else {
                    for (field, vt) in entries(&item["fields"]) {
                        if !CSV_KINDS.contains(&s(&vt["kind"])) {
                            issue(errors, "T_CSV_FIELD", id, &format!("{op_path}.value_type.item.fields.{field}"),
                                format!("{name} can't put a {} field ({field}) in a CSV cell; a field is text, int, decimal, date, bool or choice", s(&vt["kind"])));
                        }
                    }
                    // The columns csv_write writes, in order: each a field of the record, and every field written.
                    if let Some(columns) = o["csv"]["columns"].as_array() {
                        let fields: Vec<&str> = entries(&item["fields"]).map(|(field, _)| field.as_str()).collect();
                        let named: Vec<&str> = columns.iter().map(s).collect();
                        let stray = named.iter().filter(|c| !fields.contains(c)).map(|c| format!("{c} is no field of the record"));
                        let left = fields.iter().filter(|f| !named.contains(f)).map(|f| format!("it leaves out {f}"));
                        for why in stray.chain(left) {
                            issue(errors, "T_CSV_FIELD", id, &format!("{op_path}.csv.columns"),
                                format!("{name}'s columns name each field of its record once: {why}"));
                        }
                    }
                }
            }
            if RECORDS.contains(&name) {
                let item = &o["value_type"]["item"];
                if item["kind"] != "object" {
                    issue(errors, "T_RECORDS_ITEM", id, &format!("{op_path}.value_type.item"),
                        format!("{name} needs a list of records, not of {}", s(&item["kind"])));
                } else {
                    let key = s(&o["key"]);
                    let field = &item["fields"][key];
                    let reason = if field.is_null() {
                        Some(format!("{name}'s key {key} is not a field of its records"))
                    } else if !list(&item["required"]).iter().any(|f| f == key) {
                        Some(format!("{name}'s key {key} is not a required field, so an item may have none"))
                    } else if !["text", "int", "choice", "date"].contains(&s(&field["kind"])) {
                        Some(format!("{name}'s key {key} is a {} field; a key is a text, int, choice or date field, as a table's is", s(&field["kind"])))
                    } else { None };
                    if let Some(reason) = reason {
                        issue(errors, "T_RECORDS_KEY", id, &format!("{op_path}.key"), reason);
                        if field.is_null() {
                            errors.last_mut().unwrap().nearest = nearest(key, entries(&item["fields"]).map(|(k, _)| k.as_str()));
                        }
                    }
                }
            }
            // sort by (core 28): a required ordered field of the record items.
            if name == "sort" && o["by"].is_string() {
                let item = &o["value_type"]["item"];
                let by = s(&o["by"]);
                let reason = if item["kind"] != "object" {
                    Some(format!("sort by {by} needs a list of records, not of {}", s(&item["kind"])))
                } else if item["fields"].get(by).is_none() {
                    Some(format!("sort by {by}: {by} is no field of its records"))
                } else if !list(&item["required"]).iter().any(|f| f == by) {
                    Some(format!("sort by {by}: {by} is not a required field, so an item may have none"))
                } else if !ORDERED.contains(&s(&item["fields"][by]["kind"])) {
                    Some(format!("sort by {by}: {by} is a {} field, which has no order", s(&item["fields"][by]["kind"])))
                } else { None };
                if let Some(reason) = reason {
                    issue(errors, "T_OP_KIND", id, &format!("{op_path}.by"), reason);
                    if item["fields"].is_object() && item["fields"].get(by).is_none() {
                        errors.last_mut().unwrap().nearest = nearest(by, entries(&item["fields"]).map(|(k, _)| k.as_str()));
                    }
                }
            }
            // list (core 28): sum adds numbers; min and max need ordered items.
            if name == "list" {
                let kind = s(&o["value_type"]["item"]["kind"]);
                let allowed: &[&str] = match s(&o["fn"]) {
                    "sum" => &["int", "decimal", "duration"],
                    "min" | "max" => ORDERED,
                    _ => &[],
                };
                if !allowed.is_empty() && !allowed.contains(&kind) {
                    issue(errors, "T_OP_KIND", id, &format!("{op_path}.fn"), format!("list {} needs {} items, not {kind}", s(&o["fn"]), allowed.join(", ")));
                }
            }
            // join (core 28) is for ids and tokens: token or text_key text, or a choice; display text comes from format.
            if name == "join" {
                let item = &o["value_type"]["item"];
                if !(item["kind"] == "choice" || item["kind"] == "text" && ["token", "text_key"].contains(&s(&item["format"]))) {
                    let what = if item["kind"] == "text" { format!("{} text", s(&item["format"])) } else { s(&item["kind"]).to_string() };
                    issue(errors, "T_OP_KIND", id, &format!("{op_path}.value_type.item"), format!("join takes token or text_key text or a choice, not {what}"));
                    errors.last_mut().unwrap().fix = "Join ids and tokens only; build display text with format and a text key.".into();
                }
            }
            if name == "sort"
                && o["by"].is_null()
                && !ORDERED.contains(&s(&o["value_type"]["item"]["kind"]))
            {
                issue(
                    errors,
                    "T_OP_KIND",
                    id,
                    &op_path,
                    "sort requires ordered scalar items",
                );
            }
            if LIST_CALLS.contains(&name) {
                if let Some(comp) = w.get("capsule", s(&o["component"])) {
                    let iface = declared(w, comp);
                    let result = iface
                        .iter()
                        .find(|p| p["name"] == "out" && p["direction"] == "out")
                        .map(|p| p["value_type"].clone())
                        .unwrap_or(Value::Null);
                    let out = match name {
                        "filter" | "count" | "find_first" => json!({"kind":"bool"}),
                        "group" => json!({"kind":"text","max_bytes":64,"format":"token"}),
                        "reduce" => o["result_type"].clone(),
                        _ => result.clone(),
                    };
                    let mut expected = vec![
                        ("item", "in", o["value_type"]["item"].clone()),
                        ("out", "out", out),
                    ];
                    if name == "reduce" {
                        expected.push(("accumulator", "in", o["result_type"].clone()));
                    }
                    if result.is_null()
                        || iface.len() != expected.len()
                        || expected.iter().any(|(n, d, t)| {
                            !iface.iter().any(|p| {
                                s(&p["name"]) == *n
                                    && s(&p["direction"]) == *d
                                    && same_type(&super::limits::resolved(w, &p["value_type"]), &super::limits::resolved(w, t))
                                    && p["many"] != true
                            })
                        })
                    {
                        issue(
                            errors,
                            "T_COMPONENT_INTERFACE",
                            id,
                            &op_path,
                            "list component interface has mismatched types or units",
                        );
                    }
                }
            }
            if name == "branch" && o["kind"].is_string() {
                if o["kind"] == "ranges" {
                    if !["int", "decimal", "duration", "timestamp"]
                        .contains(&s(&o["value_type"]["kind"]))
                    {
                        issue(
                            errors,
                            "T_OP_KIND",
                            id,
                            &op_path,
                            "branch ranges require interval-compatible scalar types",
                        );
                    }
                    for (i, a) in list(&o["ranges"]).iter().enumerate() {
                        value(
                            w,
                            schemas,
                            &json!({"kind":"interval","of":o["value_type"]}),
                            &a["interval"],
                            id,
                            &format!("{op_path}.ranges[{i}].interval"),
                            errors,
                            &mut values,
                        );
                    }
                }
            }
        }
    }
    for e in &w.values {
        if let Some(d) = w.get("setting", s(&e.value["setting"])) {
            // A stored value's refusal names its setting, as the retired validate.mjs's refusal did.
            let before = errors.len();
            value(
                w,
                schemas,
                &d["value_type"],
                &e.value["value"],
                s(&e.value["capsule"]),
                &format!("{}.value", e.path),
                errors,
                &mut values,
            );
            for d in &mut errors[before..] {
                d.message = format!("{}: {}", s(&e.value["setting"]), d.message);
            }
        }
    }
    for (id, e) in w.capsules() {
        let t = &e.value["test"];
        if !t.is_object() {
            continue;
        }
        let nodes = w.component_nodes(s(&t["target"]["capsule"]));
        let ps = all
            .get(s(&t["target"]["capsule"]))
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let path = format!("{}.test", e.path);
        values_of(
            w,
            schemas,
            &t["inputs"],
            ps,
            "in",
            true,
            id,
            &format!("{path}.inputs"),
            errors,
            &mut values,
        );
        values_of(
            w,
            schemas,
            &t["expect"]["outputs"],
            ps,
            "out",
            false,
            id,
            &format!("{path}.expect.outputs"),
            errors,
            &mut values,
        );
        for (variable, expected) in entries(&t["expect"]["writes"]) {
            let Some(var) = w.get("capsule", variable).filter(|c| w.op(c)["name"] == "variable") else {
                continue;
            };
            value(
                w,
                schemas,
                &w.op(var)["value_type"],
                expected,
                id,
                &format!("{path}.expect.writes.{variable}"),
                errors,
                &mut values,
            );
        }
        for (i, b) in list(&t["bindings"]).iter().enumerate() {
            if !nodes.contains(s(&b["capsule"]))
                || !w.get("capsule", s(&b["capsule"])).is_some_and(|c| {
                    list(&c["bindings"])
                        .iter()
                        .any(|binding| binding["port"] == b["port"])
                })
            {
                continue;
            }
            if let Some(p) = all
                .get(s(&b["capsule"]))
                .and_then(|ps| ps.iter().find(|p| p["name"] == b["port"]))
            {
                if p["value_type"]["kind"] == "signal" {
                    if b["signal"] != true {
                        issue(
                            errors,
                            "T_SIGNAL",
                            id,
                            &format!("{path}.bindings[{i}]"),
                            "fixed signal binding requires signal: true",
                        );
                    }
                } else if b.get("signal").is_some() {
                    issue(
                        errors,
                        "T_SIGNAL",
                        id,
                        &format!("{path}.bindings[{i}]"),
                        "signal marker requires a signal port",
                    );
                } else {
                    value(
                        w,
                        schemas,
                        &p["value_type"],
                        &b["value"],
                        id,
                        &format!("{path}.bindings[{i}].value"),
                        errors,
                        &mut values,
                    );
                }
            }
        }
        for (i, input) in list(&t["triggers"]).iter().enumerate() {
            if !nodes.contains(s(&input["capsule"]))
                || !w.get("capsule", s(&input["capsule"])).is_some_and(|c| {
                    w.op(c)["name"] == "trigger"
                        && container(w, c)
                            .is_some_and(|owner| owner["id"] == t["target"]["capsule"])
                })
            {
                continue;
            }
            if let Some(ps) = all.get(s(&input["capsule"])) {
                let ps: Vec<_> = ps
                    .iter()
                    .map(|p| {
                        let mut p = p.clone();
                        p["direction"] = json!("in");
                        p["required"] = json!(true);
                        p
                    })
                    .collect();
                values_of(
                    w,
                    schemas,
                    &input["payload"],
                    &ps,
                    "in",
                    true,
                    id,
                    &format!("{path}.triggers[{i}].payload"),
                    errors,
                    &mut values,
                );
            }
        }
        if let Some(recording) = t.get("recording") {
            for (i, event) in list(&recording["events"]).iter().enumerate() {
                let Some(definition) = w.get("event", s(&event["event"])) else { continue };
                let payload_ports: Vec<_> = list(&definition["payload"])
                    .iter()
                    .map(|p| {
                        let mut p = p.clone();
                        p["direction"] = json!("in");
                        p["required"] = json!(true);
                        p
                    })
                    .collect();
                let mut payload_errors = Vec::new();
                values_of(
                    w,
                    schemas,
                    &event["payload"],
                    &payload_ports,
                    "in",
                    true,
                    id,
                    &format!("{path}.recording.events[{i}].payload"),
                    &mut payload_errors,
                    &mut values,
                );
                for mut payload_error in payload_errors {
                    payload_error.message = format!("recording event payload: {}", payload_error.message);
                    errors.push(payload_error);
                }
            }
        }
        for (i, stub) in list(&t["effects"]["responses"]).iter().enumerate() {
            if !nodes.contains(s(&stub["capsule"]))
                || !w
                    .get("capsule", s(&stub["capsule"]))
                    .is_some_and(|c| ["effect", "emit"].contains(&s(&w.op(c)["name"])))
            {
                continue;
            }
            if let Some(ps) = all.get(s(&stub["capsule"])) {
                values_of(
                    w,
                    schemas,
                    &stub["outputs"],
                    ps,
                    "out",
                    false,
                    id,
                    &format!("{path}.effects.responses[{i}].outputs"),
                    errors,
                    &mut values,
                );
            }
        }
    }
    let mut flow = baseline.map(|b| b.flow.clone()).unwrap_or_default();
    flow.retain(|(id,_),_| w.get("capsule", id).is_some() && w.selected.as_ref().is_some_and(|ids| !ids.contains(id)));
    flow.extend(secret_flow(w, &all));
    for (trace, path, cap) in w
        .traces
        .iter()
        .map(|e| (&e.value, e.path.clone(), String::new()))
        .chain(
            w.capsules()
                .filter(|(_, e)| e.value["trace"].is_object())
                .map(|(id, e)| (&e.value["trace"], format!("{}.trace", e.path), id.clone())),
        )
    {
        // An older trace's other problems stay with its acceptance (unported); only unresolved provenance near a
        // secret is refused here, as in the retired validate.mjs.
        let older = integer(&trace["world_revision"]).is_some_and(|n| n < w.revision as f64);
        for (i, step) in list(&trace["steps"]).iter().enumerate() {
            let Some(ps) = all.get(s(&step["capsule"])) else {
                continue;
            };
            let step_id = s(&step["capsule"]);
            let near_secret = ps.iter().any(|p| {
                p["value_type"]["kind"] == "secret"
                    || flow.get(&(step_id.to_string(), s(&p["name"]).to_string())).is_some_and(|c| !c.is_empty())
            });
            for (group, dir) in [("inputs", "in"), ("outputs", "out")] {
                for (name, record) in entries(&step[group]) {
                    let source = &record["source"];
                    let p = ps
                        .iter()
                        .find(|p| s(&p["name"]) == name && s(&p["direction"]) == dir);
                    let at = format!("{path}.steps[{i}].{group}.{name}");
                    let source_type = if source["kind"] == "setting" {
                        w.get("setting", s(&source["setting"]))
                            .map(|d| d["value_type"].clone())
                    } else {
                        all.get(s(&source["capsule"]))
                            .and_then(|ps| ps.iter().find(|p| p["name"] == source["port"]))
                            .map(|p| p["value_type"].clone())
                    };
                    if older {
                        // Unresolved provenance near a secret: every field, the record's key included, is the trace's
                        // word alone, so the record is refused and the trace must be rewritten or dropped.
                        let resolved = p.zip(source_type.as_ref()).is_some_and(|(p, t)| same_type(&p["value_type"], t));
                        if !resolved && near_secret {
                            issue(errors, "T_SECRET_UNRESOLVED", &cap, &at, format!("trace records {step_id}.{name} with provenance that no longer resolves, at a step a secret can reach: rewrite or drop the trace"));
                        }
                        continue;
                    }
                    // The secret-metadata rule runs on every record before any other check, as in the retired
                    // validate.mjs.
                    let arriving = flow
                        .get(&(step_id.to_string(), name.to_string()))
                        .cloned()
                        .unwrap_or_default();
                    for problem in secret_record(w, record, p, step_id, name, &arriving, false) {
                        issue(errors, "T_SECRET_RECORD", &cap, &at, problem);
                    }
                    let Some(origin) = w.get("capsule", s(&source["capsule"])) else {
                        continue;
                    };
                    if !list(&trace["access"]).contains(&source["capsule"]) {
                        continue;
                    }
                    if p.is_none()
                        || source_type.is_none()
                        || !same_type(&p.unwrap()["value_type"], &source_type.unwrap())
                    {
                        issue(
                            errors,
                            "T_TRACE_SHAPE",
                            &cap,
                            &at,
                            "trace port and source types must match",
                        );
                    } else {
                        let p = p.unwrap();
                        if record["secret"] != true
                            && (origin["secret"] != true || p["value_type"]["kind"] == "secret")
                        {
                            value(
                                w,
                                schemas,
                                &p["value_type"],
                                &record["value"],
                                &cap,
                                &format!("{at}.value"),
                                errors,
                                &mut values,
                            );
                        }
                    }
                }
            }
        }
    }
    Typed { ports: all, flow }
}
pub(super) type PortKey = (String, String);
/// Which secret capsules' handles each port can carry (secret_flow's result).
pub(super) type Provenance = BTreeMap<PortKey, BTreeSet<String>>;
/// Which secret capsules' handles each port can carry: the retired validate.mjs's secretFlow. A handle travels only
/// between secret-typed ports: along wires, through an op that passes it on, into a used component's interface inputs
/// and back out of its outputs, from a component's interface input to the members bound to it, and from a return step
/// to its script's outputs. Provenance is tracked per use of a component (ticket 326) through one summary per
/// component, computed once and reused at every use: which secret inputs reach which secret outputs inside it. A use's
/// input leaves that use's outputs by the summary and also enters the component; a component's outputs reached any
/// other way leave through every use, except the component a walk last entered. A component met again while its own
/// summary is being computed sends every input to every output. Polynomial in ports and components, whatever the uses
/// or depth.
fn secret_flow(w: &World, all: &BTreeMap<String, Vec<Value>>) -> Provenance {
    let key = |id: &str, name: &str| (id.to_string(), name.to_string());
    let secrets = |id: &str| -> Vec<&Value> {
        all.get(id)
            .map(|ps| ps.iter().filter(|p| p["value_type"]["kind"] == "secret").collect())
            .unwrap_or_default()
    };
    let mut flow = Flow::default();
    let mut seeds = vec![];
    for (id, e) in w.capsules() {
        let c = &e.value;
        let o = w.op(c);
        let owner = container(w, c);
        for wire in list(&c["wires"]) {
            flow.edges
                .entry(key(s(&wire["from"]["capsule"]), s(&wire["from"]["port"])))
                .or_default()
                .push(key(s(&wire["to"]["capsule"]), s(&wire["to"]["port"])));
        }
        for b in list(&c["bindings"]) {
            if let Some(owner) = owner {
                if b["source"]["kind"] == "context" && !s(&b["source"]["ref"]).starts_with("event.") {
                    flow.edges
                        .entry(key(s(&owner["id"]), s(&b["source"]["ref"])))
                        .or_default()
                        .push(key(id, s(&b["port"])));
                }
            }
        }
        if !o["name"].is_string() {
            continue;
        }
        if o["name"] == "secret" {
            seeds.push(id.clone());
        }
        let from = w.get("op", s(&o["name"])).map(|e| s(&e["ports_from"]["source"])).unwrap_or("");
        let ports = secrets(id);
        if let Some(component) = w.get("capsule", s(&o["component"])) {
            let cid = s(&component["id"]).to_string();
            flow.callee.insert(id.clone(), cid.clone());
            if !flow.sides.contains_key(&cid) {
                let side = |direction: &str| -> BTreeSet<String> {
                    secrets(&cid).iter().filter(|p| p["direction"] == direction).map(|p| s(&p["name"]).to_string()).collect()
                };
                flow.sides.insert(cid.clone(), (side("in"), side("out")));
            }
            flow.uses.entry(cid).or_default().push(id.clone());
        } else if from == "script_outputs" {
            if let Some(owner) = owner {
                for p in &ports {
                    flow.edges.entry(key(id, s(&p["name"]))).or_default().push(key(s(&owner["id"]), s(&p["name"])));
                }
            }
        } else if from != "interface" {
            for a in ports.iter().filter(|p| p["direction"] == "in") {
                for b in ports.iter().filter(|p| p["direction"] == "out") {
                    flow.edges.entry(key(id, s(&a["name"]))).or_default().push(key(id, s(&b["name"])));
                }
            }
        }
    }
    let mut carried: BTreeMap<PortKey, BTreeSet<String>> = BTreeMap::new();
    for seed in seeds {
        for (id, name, _) in flow.walk(&seed, "out", None, true) {
            carried.entry((id, name)).or_default().insert(seed.clone());
        }
    }
    carried
}
/// secret_flow's graph: wires, bindings, pass-through ops and returns as edges, each use's component, each component's
/// uses and secret inputs and outputs, and the summaries computed so far.
#[derive(Default)]
struct Flow {
    edges: BTreeMap<PortKey, Vec<PortKey>>,
    callee: BTreeMap<String, String>,
    uses: BTreeMap<String, Vec<String>>,
    sides: BTreeMap<String, (BTreeSet<String>, BTreeSet<String>)>,
    summaries: RefCell<BTreeMap<String, BTreeMap<String, BTreeSet<String>>>>,
}
type FlowState = (String, String, Option<String>);
impl Flow {
    /// The secret outputs of component `id` that its secret input `port` reaches, from its summary.
    fn reaches(&self, id: &str, port: &str) -> BTreeSet<String> {
        if !self.summaries.borrow().contains_key(id) {
            let (inputs, outputs) = self.sides[id].clone();
            let every = inputs.iter().map(|i| (i.clone(), outputs.clone())).collect();
            self.summaries.borrow_mut().insert(id.to_string(), every);
            let summary = inputs
                .iter()
                .map(|i| {
                    let reached = self.walk(id, i, Some(id), false);
                    (i.clone(), reached.into_iter().filter(|(at, p, _)| at == id && outputs.contains(p)).map(|(_, p, _)| p).collect())
                })
                .collect();
            self.summaries.borrow_mut().insert(id.to_string(), summary);
        }
        self.summaries.borrow()[id].get(port).cloned().unwrap_or_default()
    }
    /// Walks from a port with the component it last entered; `inner` also enters used components.
    fn walk(&self, id: &str, name: &str, entered: Option<&str>, inner: bool) -> BTreeSet<FlowState> {
        let mut pending: Vec<FlowState> = vec![(id.to_string(), name.to_string(), entered.map(str::to_string))];
        let mut seen = BTreeSet::new();
        while let Some(state) = pending.pop() {
            if !seen.insert(state.clone()) {
                continue;
            }
            let (at, port, last) = state;
            for (to, to_port) in self.edges.get(&(at.clone(), port.clone())).into_iter().flatten() {
                pending.push((to.clone(), to_port.clone(), last.clone()));
            }
            if let Some(component) = self.callee.get(&at) {
                if self.sides[component].0.contains(&port) {
                    for output in self.reaches(component, &port) {
                        pending.push((at.clone(), output, last.clone()));
                    }
                    if inner {
                        pending.push((component.clone(), port.clone(), Some(component.clone())));
                    }
                }
            }
            if last.as_deref() != Some(at.as_str()) && self.sides.get(&at).is_some_and(|(_, out)| out.contains(&port)) {
                for used in &self.uses[&at] {
                    pending.push((used.clone(), port.clone(), last.clone()));
                }
            }
        }
        seen
    }
}
/// What a record of a port may say about which secret arrived there: the retired validate.mjs's secretRecord, the one
/// rule for every field that could name or tell secrets apart (handle: whether it's there, its capsule and revision;
/// source: its kind, capsule and port). Each is accepted only where the wiring alone fixes it, as one secret alone can
/// arrive. A port that doesn't resolve fails closed, as if any secret could arrive.
/// On an older trace (`older`) a handle may name an earlier revision of its secret, never a later one; confidentiality
/// applies it to older traces' records, this phase to today's.
pub(super) fn secret_record(w: &World, record: &Value, port: Option<&Value>, id: &str, name: &str, arriving: &BTreeSet<String>, older: bool) -> Vec<String> {
    let at = format!("{id}.{name}");
    let handle = &record["handle"];
    if port.is_some_and(|port| port["value_type"]["kind"] != "secret") {
        return if handle.is_null() { vec![] } else { vec![format!("trace names a secret handle at {at}, which carries no secret")] };
    }
    let only = (port.is_some() && arriving.len() == 1).then(|| arriving.iter().next().unwrap().as_str());
    let mut problems = vec![];
    match (handle.is_null(), only) {
        (false, Some(only)) if s(&handle["capsule"]) == only => {
            let current = w.get("capsule", only).and_then(|c| integer(&c["revision"]));
            let named = integer(&handle["revision"]);
            let wrong = if older { named.zip(current).is_some_and(|(n, c)| n > c) } else { named != current };
            if wrong {
                problems.push(format!("trace names a revision of secret {only} it isn't at"));
            }
        }
        (false, Some(only)) => problems.push(format!("trace names {} as the secret at {at}; only {only} can arrive there", s(&handle["capsule"]))),
        (false, None) => problems.push(format!("trace must not name the secret handle at {at}: {} secrets could arrive there", arriving.len())),
        (true, Some(_)) if record["secret"] == true => problems.push(format!("trace must name the secret handle recorded at {at}")),
        _ => {}
    }
    let source = &record["source"];
    let own = source["capsule"] == id && source["port"] == name;
    let from_only = only.is_some_and(|only| source["capsule"] == only && source["port"] == "out");
    if source["kind"] != "port" || !(own || from_only) {
        problems.push(format!("trace names a source at {at} that the wiring doesn't fix"));
    }
    problems
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Two refusals the checked corpus can't reach: no shipped renderer contract has a required prop, and the capsule
    /// schema refuses a type-supplied op before the effective op is checked. Each is driven here directly.
    #[test]
    fn required_props_and_type_supplied_ops_are_refused() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
        let mut errors = vec![];
        let schemas = Schemas::load(&root, &mut errors);
        assert!(errors.is_empty(), "{errors:?}");
        let contract = json!({"props": {"label": {"required": true, "value_type": {"kind": "text"}}}});
        props(&World::default(), &schemas, "probe", &contract, &json!({}), "probe", "$.content.props", &mut errors,
            &mut ValueCache::new());
        assert_eq!(errors.iter().map(|e| e.code).collect::<Vec<_>>(), ["T_PROP_MISSING"]);
        errors.clear();
        props(&World::default(), &schemas, "probe", &contract, &json!({"label": "Go"}), "probe", "$.content.props",
            &mut errors, &mut ValueCache::new());
        assert!(errors.is_empty(), "a given required prop passes: {errors:?}");

        let mut w = World::default();
        for kind in ["setting", "unit", "type", "op", "trigger", "event", "effect", "error", "action", "capsule", "renderer", "log level"] {
            w.tables.insert(kind, BTreeMap::new());
        }
        let core = root.join("catalogue/core.json");
        w.add(&serde_json::from_str(&std::fs::read_to_string(&core).unwrap()).unwrap(), &core.display().to_string(), &mut errors);
        assert!(errors.is_empty(), "{errors:?}");
        // A variable with no logic of its own takes the bare op its type names, which lacks the fields a variable needs.
        let bare = json!({"id": "probe.counter", "type": {"id": "variable"}});
        ports(&w, &schemas, &bare, "$", &mut errors);
        assert!(errors.iter().any(|e| e.code == "T_EFFECTIVE_OP"), "{errors:?}");
        // An op port typed by a variable the op never declares. Ops come from the catalogue and packages, which the
        // corpus can't change, so this adds one to the world.
        errors.clear();
        w.insert("op", &json!({"name": "probe_pass", "ports": [{"name": "in", "direction": "in", "type": "T"}]}),
            "probe-op.json".into(), &mut errors);
        typed(&w, &schemas, &mut errors);
        let undeclared = errors.iter().find(|e| e.code == "T_TYPE_VARIABLE").expect("an undeclared type variable is named");
        assert_eq!((undeclared.message.as_str(), undeclared.path.as_str()), ("undeclared type variable T", "probe-op.json"));
    }
    /// Logic may show and hide any drawn capsule through its shown port (a bool variable binding, app/src/frame.tsx), a
    /// table or chart too: the port is no content input, so the contract's ports leave it alone, but it must be bound.
    #[test]
    fn the_shown_port_is_no_content_input() {
        let contract = json!({"ports": {"rows": {"shape": "records"}}});
        let table = |port: &str, bindings: Value| json!({"ports": [{"name": port, "direction": "in", "value_type": {"kind": "bool"}}], "bindings": bindings});
        let bound = |port: &str| json!([{"port": port, "source": {"kind": "variable", "ref": "probe.shown"}}]);
        let codes = |c: &Value| {
            let mut errors = vec![];
            content_ports("table", &contract, c, "probe", "$", &mut errors);
            errors.iter().map(|e| e.code).collect::<Vec<_>>()
        };
        assert!(codes(&table("shown", bound("shown"))).is_empty());
        assert_eq!(codes(&table("shown", json!([]))), ["T_PORT_UNBOUND"]);
        assert_eq!(codes(&table("records", bound("records"))), ["T_PORT_UNKNOWN"]);
    }
    #[test]
    fn cached_format_compile_errors_are_preserved() {
        for _ in 0..2 {
            assert!(matches(r"\p{Letter}", "x").is_err());
        }
        let mut schemas = Schemas::default();
        schemas.docs.insert("urn:capsuleer:keymap:1".into(),
            json!({"$defs":{"Keymap":{"patternProperties":{r"\p{Letter}":{}}}}}));
        let mut errors = vec![];
        value(&World::default(), &schemas, &json!({"kind":"keymap"}), &json!({"bindings":[]}),
            "probe", "$.value", &mut errors, &mut ValueCache::new());
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].code, "C_PATTERN_INTERNAL");
        assert_eq!(errors[0].phase, Phase::Types);
        assert_eq!(errors[0].capsule, "probe");
        assert_eq!(errors[0].path, "$.value");
    }
    #[test]
    fn mirrored_reference_tables() {
        for (name, native) in [("RESERVED", RESERVED), ("STEPPABLE_ACTIONS", STEPPABLE_ACTIONS), ("EVENT_WAITS", EVENT_WAITS), ("LIST_CALLS", LIST_CALLS), ("ordered", ORDERED)] {
            let reference = crate::schema::reference_table(name);
            let expected: BTreeSet<_> = list(&reference).iter().map(s).collect();
            assert_eq!(native.iter().copied().collect::<BTreeSet<_>>(), expected, "{name}");
            assert_eq!(native.len(), expected.len(), "{name} has duplicate entries");
        }
        assert_eq!(json!(ORDER), crate::schema::reference_table("ORDER"));
        let native: BTreeMap<_, _> = DESIGN_TOKEN_KIND.iter().copied().collect();
        assert!(same(&json!(native), &crate::schema::reference_table("DESIGN_TOKEN_KIND")));
        assert_eq!(native.len(), DESIGN_TOKEN_KIND.len());
    }
    #[test]
    fn integer_spellings_preserve_all_value_limits() {
        let w = World::default();
        let schemas = Schemas::default();
        for spelling in ["1", "1.0", "1e0"] {
            let bound: Value = serde_json::from_str(spelling).unwrap();
            assert_eq!(integer(&bound), Some(1.0));
            for (mut ty, field, good, bad) in [
                (json!({"kind":"int"}), "min", json!(1), json!(0)),
                (json!({"kind":"int"}), "max", json!(1), json!(2)),
                (json!({"kind":"text"}), "max_bytes", json!("a"), json!("é")),
                (json!({"kind":"list","item":{"kind":"bool"}}), "max_items", json!([true]), json!([true,false])),
                (json!({"kind":"list","item":{"kind":"bool"}}), "min_items", json!([true]), json!([])),
                (json!({"kind":"map","value":{"kind":"bool"}}), "max_entries", json!({"a":true}), json!({"a":true,"b":false})),
                (json!({"kind":"length","units":["px"]}), "min_px", json!("1px"), json!("0px")),
                (json!({"kind":"length","units":["px"]}), "max_px", json!("1px"), json!("2px")),
                (json!({"kind":"duration"}), "min_ms", json!(1), json!(0)),
                (json!({"kind":"duration"}), "max_ms", json!(1), json!(2)),
            ] {
                ty[field] = bound.clone();
                for (v, valid) in [(good, true), (bad, false)] {
                    let mut errors = vec![];
                    value(&w, &schemas, &ty, &v, "probe", "$", &mut errors, &mut ValueCache::new());
                    assert_eq!(errors.is_empty(), valid, "{field}={spelling}: {v}");
                    if !valid && ty["kind"] == "int" {
                        assert!(!errors[0].message.contains("null"), "{}", errors[0].message);
                        assert!(errors[0].message.contains(if field == "min" { "below" } else { "above" }), "{}", errors[0].message);
                    }
                }
            }
        }
        for invalid in [json!(1.5), json!("1"), Value::Null] {
            assert_eq!(integer(&invalid), None);
        }
    }
    #[test]
    fn memoised_values_retain_the_callers_id_and_path() {
        let w = World::default();
        let schemas = Schemas::default();
        let mut cache = ValueCache::new();
        let ty = json!({"kind":"int","min":0,"max":1});
        let mut errors = vec![];
        value(
            &w,
            &schemas,
            &ty,
            &json!(2),
            "first",
            "$.first",
            &mut errors,
            &mut cache,
        );
        value(
            &w,
            &schemas,
            &ty,
            &json!(2),
            "second",
            "$.second",
            &mut errors,
            &mut cache,
        );
        assert_eq!(errors.len(), 2);
        assert_eq!(errors[1].capsule, "second");
        assert_eq!(errors[1].path, "$.second");
        errors.clear();
        value(
            &w,
            &schemas,
            &json!({"kind":"int","min":0,"max":3}),
            &json!(2),
            "third",
            "$.third",
            &mut errors,
            &mut cache,
        );
        assert!(
            errors.is_empty(),
            "the declared type is part of the cache key"
        );
    }
    #[test]
    fn stored_value_boundaries_and_exact_decimals() {
        let w = World::default();
        let schemas = Schemas::default();
        let int = json!({"kind":"int","min":0,"max":10});
        let precise = json!({"kind":"decimal","min":"9007199254740992.000000003","max":"9007199254740992.000000003"});
        for (ty, v, valid) in [
            (int.clone(), json!(1.0), true),
            (int.clone(), json!(1.5), false),
            (precise.clone(), json!("9007199254740992.000000003"), true),
            (precise.clone(), json!("9007199254740992.000000002"), false),
            (precise.clone(), json!("9007199254740992.000000004"), false),
            (precise.clone(), json!(9007199254740992_u64), false),
            (json!({"kind":"optional","of":int}), Value::Null, true),
            (
                json!({"kind":"union","cases":{"number":int}}),
                json!({"case":"number","value":3}),
                true,
            ),
            (
                json!({"kind":"union","cases":{"number":int}}),
                json!({"case":"absent","value":3}),
                false,
            ),
            (
                json!({"kind":"object","fields":{"a":int},"required":["a"]}),
                json!({}),
                false,
            ),
            (
                json!({"kind":"list","item":int,"max_items":3,"unique":true}),
                json!([1, 1.0]),
                false,
            ),
            (
                json!({"kind":"interval","of":precise,"with_best":true}),
                json!({"lo":"9007199254740992.000000003","best":"9007199254740992.000000003","lo_inclusive":false}),
                false,
            ),
            (json!({"kind":"interval","of":int}), json!({}), true),
            (json!({"kind":"date"}), json!("1900-02-29"), false),
            (json!({"kind":"date"}), json!("2000-02-29"), true),
            (json!({"kind":"time_of_day"}), json!(86399999), true),
            (json!({"kind":"time_of_day"}), json!(86400000), false),
            (json!({"kind":"signal"}), Value::Null, false),
        ] {
            let mut errors = vec![];
            value(
                &w,
                &schemas,
                &ty,
                &v,
                "probe",
                "$.value",
                &mut errors,
                &mut ValueCache::new(),
            );
            assert_eq!(errors.is_empty(), valid, "{ty} / {v}: {errors:?}");
            for e in errors {
                assert_eq!(e.phase, Phase::Types);
                assert_eq!(e.capsule, "probe");
                assert!(e.path.starts_with("$.value"));
                assert!(!e.fix.is_empty());
            }
        }
    }
    #[test]
    fn descriptor_defaulting_does_not_normalise_data() {
        let a = json!({"kind":"list","item":{"kind":"interval","of":{"kind":"int","min":0,"max":1},"with_best":false},"max_items":2,"unique":false});
        let b = json!({"kind":"list","item":{"kind":"interval","of":{"kind":"int","min":0,"max":1}},"max_items":2});
        assert!(same_type(&a, &b));
        assert!(!same(
            &json!({"kind":"list","unique":false}),
            &json!({"kind":"list"})
        ));
    }
    #[test]
    fn a_list_with_min_items_zero_is_the_same_type_as_one_with_none() {
        // FAIL-0116: list slice (and filter, distinct) gives its list back with min_items 0, which no wire could join to
        // a port of the list's own type, such as records_put's items.
        let list = json!({"kind":"list","item":{"kind":"int","min":0,"max":9},"max_items":500});
        let sliced = json!({"kind":"list","item":{"kind":"int","min":0,"max":9},"max_items":500,"min_items":0});
        assert!(same_type(&list, &sliced));
        assert!(same_type(&json!({"kind":"optional","of":list}), &json!({"kind":"optional","of":sliced})));
        assert!(!same_type(&list, &json!({"kind":"list","item":{"kind":"int","min":0,"max":9},"max_items":500,"min_items":1})));
    }
    #[test]
    fn inherited_signature_unifies_compare_inputs_and_suggests_ports() {
        let mut w = World::default();
        for kind in ["type", "op", "unit"] {
            w.tables.insert(kind, BTreeMap::new());
        }
        let ty = json!({"id":"inherited_compare","logic":{"op":"compare"}});
        w.tables.get_mut("type").unwrap().insert(
            "inherited_compare".into(),
            super::super::Entry {
                value: ty,
                path: "type".into(),
            },
        );
        let signature = json!({"name":"compare","type_vars":{"T":{"kinds":["int"]}},"ports":[
            {"name":"a","direction":"in","type":"T"}, {"name":"b","direction":"in","type":"T"},
            {"name":"out","direction":"out","type":{"kind":"bool"}}]});
        w.tables.get_mut("op").unwrap().insert(
            "compare".into(),
            super::super::Entry {
                value: signature,
                path: "op".into(),
            },
        );
        let mut c = json!({"id":"probe.compare","type":{"id":"inherited_compare"},"ports":[
            {"name":"a","direction":"in","value_type":{"kind":"int","min":0,"max":10}},
            {"name":"b","direction":"in","value_type":{"kind":"int","min":0,"max":10}}]});
        let mut errors = vec![];
        assert_eq!(
            ports(&w, &Schemas::default(), &c, "$", &mut errors).len(),
            3
        );
        assert!(errors.is_empty());
        c["ports"][1]["value_type"]["min"] = json!(1);
        ports(&w, &Schemas::default(), &c, "$", &mut errors);
        assert!(errors
            .iter()
            .any(|e| e.code == "T_SHARED_TYPE" && e.capsule == "probe.compare"));
        // TST-0007: an unknown port name gets the op's port names, nearest first (outs is one edit from out, four from
        // a and b, which tie and keep name order).
        c["ports"][0]["name"] = json!("outs");
        errors.clear();
        ports(&w, &Schemas::default(), &c, "$", &mut errors);
        let unknown = errors.iter().find(|e| e.code == "T_UNKNOWN_PORT").expect("an unknown port is refused");
        assert_eq!(unknown.nearest, ["out", "a", "b"]);
        errors.clear();
        for unit in ["percent", "ms"] {
            w.tables.get_mut("unit").unwrap().insert(
                unit.into(),
                super::super::Entry { value: json!({"id": unit}), path: "unit".into() },
            );
        }
        units(
            &w,
            &json!({"kind":"int","unit":"percnt"}),
            "probe.compare",
            "$.unit",
            &mut errors,
        );
        assert_eq!(errors[0].code, "T_UNIT");
        // An unknown unit suggests the world's declared units, nearest first (ticket 373).
        assert_eq!(errors[0].nearest, ["percent", "ms"]);
    }
    #[test]
    fn shared_component_dag_is_summarised_once() {
        // The review of ticket 326's first round: 12 levels of programs, each using the next four times in a chain
        // (4^11 call paths to the leaf), shared by both of relayuse.report's uses. Each level is summarised once, so the
        // check stays quick, and a trace naming the first use's secret at its effect is still fixed by the wiring.
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
        let mut shape = vec![];
        let schemas = Schemas::load(&root, &mut shape);
        let mut paths = vec![
            root.join("catalogue/settings.json"),
            root.join("catalogue/setting-ledger.json"),
            root.join("catalogue/text.en-GB.json"),
            root.join("catalogue/core.json"),
        ];
        paths.extend(crate::setting_migrations(&root));
        paths.extend(crate::json_files(&root.join("themes")));
        paths.extend(crate::json_files(&root.join("examples/valid")));
        let mut docs: Vec<(String, Value)> = paths
            .iter()
            .map(|p| (p.display().to_string(), crate::read_json(p).unwrap()))
            .filter(|(_, d)| s(&d["schema"]) != "capsuleer/change-set@1" && d["run_id"] != "relayuse.report.run")
            .collect();
        let relay = docs.iter_mut().find(|(_, d)| d["name"] == "relayuse").unwrap();
        let capsules = relay.1["capsules"].as_array_mut().unwrap();
        let find = |capsules: &[Value], id: &str| capsules.iter().find(|c| c["id"] == id).unwrap().clone();
        let (pass, use_a) = (find(capsules, "relayuse.pass"), find(capsules, "relayuse.report.use_a"));
        let hop = |a: &str, ap: &str, b: &str, bp: &str| json!({"from": {"capsule": a, "port": ap}, "to": {"capsule": b, "port": bp}});
        for level in 0..12 {
            let id = format!("relayuse.dag.l{level}");
            let uses: Vec<String> = if level < 11 { (1..=4).map(|j| format!("{id}.u{j}")).collect() } else { vec![] };
            let mut chain = vec![(id.clone(), "key")];
            for u in &uses {
                chain.extend([(u.clone(), "key"), (u.clone(), "passed")]);
            }
            chain.push((id.clone(), "passed"));
            let mut program = pass.clone();
            program["id"] = json!(id);
            program["wires"] = json!(chain.chunks(2).map(|p| hop(&p[0].0, p[0].1, &p[1].0, p[1].1)).collect::<Vec<_>>());
            capsules.push(program);
            for u in &uses {
                let mut used = use_a.clone();
                used["id"] = json!(u);
                used["home"] = json!({"capsule": id, "host": "nodes"});
                used["logic"]["op"]["component"] = json!(format!("relayuse.dag.l{}", level + 1));
                capsules.push(used);
            }
        }
        for c in capsules.iter_mut() {
            if c["id"] == "relayuse.report.use_a" || c["id"] == "relayuse.report.use_b" {
                c["logic"]["op"]["component"] = json!("relayuse.dag.l0");
            }
        }
        // The trace's access names everything relayuse.report can reach: its members and every DAG level and use.
        let access: Vec<String> = capsules
            .iter()
            .map(|c| s(&c["id"]).to_string())
            .filter(|id| id == "relayuse.report" || id.starts_with("relayuse.report.") || id.starts_with("relayuse.dag."))
            .collect();
        docs.push(("dag-depth.json".into(), json!({"schema":"capsuleer/capsule@1","id":"platform.settings","type":{"id":"group","version":1},
            "revision":1,"owner":{"kind":"system","id":"capsuleer"},"text":{"title_key":"capsule.rooms.main.title",
                "intent":"The world's platform limits in this test.","description":"platform.settings holds the world's value of each platform limit; this test raises one."},
            "origin":{"made_by":{"kind":"system","id":"capsuleer"},"created_ms":0},"values":{"placement.shown":false,"logic.max_depth":16}})));
        docs.push(("dag-trace.json".into(), json!({"schema": "capsuleer/trace@1", "run_id": "relayuse.report.dag", "world_revision": 0,
            "target": {"capsule": "relayuse.report", "revision": 1}, "access": access,
            "steps": [{"capsule": "relayuse.report.post_a", "op": "effect", "outputs": {}, "exit": {"secret": true}, "error_code": {"secret": true},
                "inputs": {"token": {"secret": true, "handle": {"capsule": "relayuse.report.key_a", "revision": 1},
                    "source": {"kind": "port", "capsule": "relayuse.report.post_a", "port": "token"}}}}]})));
        let started = std::time::Instant::now();
        let diagnostics = super::super::check(&docs.iter().collect::<Vec<_>>(), docs.len(), false, true, 0, &schemas, &mut super::super::CheckCache::default());
        let elapsed = started.elapsed();
        // Every phase runs, confidentiality included, so this also times its walks over the DAG.
        let refused: Vec<_> = diagnostics
            .iter()
            .map(|d| (d.code, d.path.clone(), d.message.clone()))
            .collect();
        assert!(refused.is_empty(), "{refused:?}");
        assert!(elapsed.as_secs() < 10, "a shared 12-level DAG is checked in {elapsed:?}");
    }
}

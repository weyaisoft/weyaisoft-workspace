// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Setting policy and static trace access. Confidentiality and execution acceptance stay separate.
// trace: ARC-0014 IMP-0010 REQ-0025 BRN-0023 BRN-0039
use super::{nearest, policy, Entry, World};
use crate::{entries, list, s, Diagnostic, Phase};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

fn issue(
    errors: &mut Vec<Diagnostic>,
    code: &'static str,
    cap: &str,
    path: &str,
    message: impl Into<String>,
) {
    let message = message.into();
    // A menu or keymap two capsules share is walked once for each; its faults are said once.
    if errors.iter().any(|e| e.code == code && e.capsule == cap && e.path == path && e.message == message) {
        return;
    }
    let mut d = Diagnostic::new(Phase::Policy, code, cap, path, message);
    d.fix = match code {
        "A_LOGIC_POLICY" => "Enable logic.bypassed or group:logic for a type that supplies logic.",
        "A_MENU_CYCLE" => "Remove the menu link that returns to an ancestor menu.",
        "A_MENU_TYPE" | "A_KEYMAP_TYPE" => "Reference a capsule of the required menu or keymap type.",
        "A_MENU_SETTING_SHOW" => "Use toggle for a boolean setting and picker for a choice setting.",
        "A_SETTING_PART" => "Use a part declared by this capsule's type.",
        "A_GLOBAL_BINDING" => "Choose a distinct global trigger or disable the conflicting binding.",
        "A_VALUE_SUBJECT" => "Name the person or locale required by this value's scope.",
        "A_VALUE_ENABLED" => "Use enabled only on a value with override scope.",
        "A_ACCESS_TARGET" | "A_ACCESS_RECORD" | "A_ACCESS_SOURCE" => "Declare the target's full static reach and data reads; remove records whose sources are outside it.",
        _ => "Use an enabled, unlocked setting and a scope allowed by its declaration.",
    }.into();
    errors.push(d);
}
#[derive(Default)]
pub(super) struct Cache {
    previous: Option<(u64, Vec<Diagnostic>)>,
}
impl Cache { pub(super) fn accepted(revision: u64) -> Self { Self { previous: Some((revision, vec![])) } } }
pub(super) fn base(w: &World, errors: &mut Vec<Diagnostic>, cache: &mut Cache, unchanged: bool) {
    if let Some((_, e)) = cache
        .previous
        .as_ref()
        .filter(|(r, _)| unchanged && *r == w.revision)
    {
        errors.extend(e.iter().cloned());
        return;
    }
    let mut e = vec![];
    check(w, &mut e);
    if unchanged {
        cache.previous = Some((w.revision, e.clone()));
    }
    errors.extend(e);
}
fn value<'a>(w: &'a World, c: &'a Value, t: &'a Value, key: &str) -> &'a Value {
    c["values"]
        .get(key)
        .or_else(|| t["defaults"].get(key))
        .or_else(|| w.get("setting", key).map(|d| &d["default"]))
        .unwrap_or(&Value::Null)
}
// Canonical equality of triggers; modifier order and omitted modifiers are immaterial.
fn trigger(t: &Value) -> String {
    fn mods(v: &Value) -> String {
        let mut names = list(v).iter().map(s).collect::<Vec<_>>();
        names.sort();
        names.join("+")
    }
    fn chord(c: &Value) -> String {
        format!("{}+{}", mods(&c["modifiers"]), s(&c["key"]))
    }
    match s(&t["kind"]) {
        "chord" => chord(&t["chord"]),
        "sequence" => list(&t["steps"])
            .iter()
            .map(chord)
            .collect::<Vec<_>>()
            .join(" then "),
        "hold_wheel" => format!("{}+wheel", mods(&t["hold"])),
        "hold_click" => format!("{}+{}_click", mods(&t["hold"]), s(&t["button"])),
        _ => "long_press".into(),
    }
}
// `holder` is the capsule whose values hold `path`, which a refusal names; `t` is the type of the capsule the menu
// is for, which decides which settings and parts it may offer.
// The menus open on the current path, and the menus already walked from this holder.
type Trail = (BTreeSet<String>, BTreeSet<String>);

fn menu(
    w: &World,
    holder: &Value,
    t: &Value,
    menu_id: &str,
    trail: &mut Trail,
    path: &str,
    errors: &mut Vec<Diagnostic>,
) {
    let id = s(&holder["id"]);
    let Some(m) = w.get("capsule", menu_id) else {
        return;
    };
    if m["type"]["id"] != "menu" {
        issue(
            errors,
            "A_MENU_TYPE",
            id,
            path,
            format!("{menu_id} is not a menu"),
        );
        return;
    }
    // A menu already walked from this holder is not walked again: menus linked by two paths would otherwise be walked
    // once per path (issue 1011), and any loop through it was found the first time.
    if trail.1.contains(menu_id) {
        return;
    }
    if !trail.0.insert(menu_id.into()) {
        issue(errors, "A_MENU_CYCLE", id, path, "menu links loop");
        return;
    }
    let mt = w.get("type", "menu").unwrap_or(&Value::Null);
    let content = format!(
        "{}.values.content.menu.items",
        w.table("capsule")[menu_id].path
    );
    // The menu's items are its own values, so a fault in them names the menu.
    items(
        w,
        m,
        t,
        &value(w, m, mt, "content.menu.items")["items"],
        trail,
        &content,
        errors,
    );
    trail.0.remove(menu_id);
    trail.1.insert(menu_id.into());
}
fn items(
    w: &World,
    holder: &Value,
    t: &Value,
    rows: &Value,
    trail: &mut Trail,
    path: &str,
    errors: &mut Vec<Diagnostic>,
) {
    let id = s(&holder["id"]);
    for (i, item) in list(rows).iter().enumerate() {
        let at = format!("{path}.items[{i}]");
        match s(&item["kind"]) {
            "submenu" => items(w, holder, t, &item["items"], trail, &at, errors),
            "menu" => menu(w, holder, t, s(&item["menu"]), trail, &at, errors),
            "setting" => {
                let key = s(&item["setting"]);
                if let Some(d) = w.get("setting", key) {
                    if policy(t, key) == "off" {
                        issue(
                            errors,
                            "A_MENU_SETTING_OFF",
                            id,
                            &at,
                            format!("menu offers {key}, which is off for type {}", s(&t["id"])),
                        );
                    }
                    if (item["show"] == "toggle" && d["value_type"]["kind"] != "bool")
                        || (item["show"] == "picker" && d["value_type"]["kind"] != "choice")
                    {
                        issue(
                            errors,
                            "A_MENU_SETTING_SHOW",
                            id,
                            &at,
                            "menu display does not match the setting's value type",
                        );
                    }
                    if item["scope"].is_string() && !list(&d["scopes"]).contains(&item["scope"]) {
                        issue(
                            errors,
                            "A_MENU_SCOPE",
                            id,
                            &at,
                            "menu writes a setting in a scope it does not allow",
                        );
                    }
                }
            }
            "part_style" if !list(&t["parts"]).iter().any(|p| p["name"] == item["part"]) => {
                let mut d = Diagnostic::new(
                    Phase::Policy,
                    "A_MENU_PART",
                    id,
                    &at,
                    "menu styles an undeclared part",
                );
                d.fix = "Offer a part declared by the capsule's type.".into();
                d.nearest = nearest(
                    s(&item["part"]),
                    list(&t["parts"]).iter().map(|p| s(&p["name"])),
                );
                errors.push(d);
            }
            _ => {}
        }
    }
}
pub(super) fn access(w: &World, root: &str) -> BTreeSet<String> {
    let reach = w.component_nodes(root);
    let mut result = reach.clone();
    for id in reach {
        let Some(c) = w.get("capsule", &id) else {
            continue;
        };
        let op = w.op(c);
        for b in list(&c["bindings"]) {
            if b["source"]["kind"] == "variable" {
                result.insert(s(&b["source"]["ref"]).into());
            }
        }
        for wire in list(&c["wires"]) {
            result.insert(s(&wire["from"]["capsule"]).into());
        }
        if op["name"] == "state_get" {
            result.insert(s(&op["capsule"]).into());
        }
        if op["name"] == "trigger" && op["on"] == "change" {
            result.insert(s(&op["ref"]).into());
        }
    }
    result.retain(|id| w.get("capsule", id).is_some());
    result
}
fn trace(
    w: &World,
    doc: &Value,
    cap: &str,
    path: &str,
    readable: &BTreeSet<String>,
    errors: &mut Vec<Diagnostic>,
) {
    let root = s(&doc["target"]["capsule"]);
    let declared = list(&doc["access"]).iter().map(s).collect::<BTreeSet<_>>();
    let at = format!("{path}.access");
    if !declared.contains(root) {
        issue(
            errors,
            "A_ACCESS_TARGET",
            cap,
            &at,
            "trace access must include its target",
        );
    }
    for id in readable {
        if id != root && !declared.contains(id.as_str()) {
            let mut d = Diagnostic::new(
                Phase::Policy,
                "A_ACCESS_MISSING",
                cap,
                &at,
                format!("trace access must name everything its target could reach (missing {id})"),
            );
            d.fix = format!("Include {id} in access, regardless of which steps ran.");
            d.nearest = vec![id.clone()];
            errors.push(d);
        }
    }
    for (i, id) in list(&doc["access"]).iter().enumerate() {
        if !readable.contains(s(id)) && w.get("capsule", s(id)).is_some() {
            let mut d = Diagnostic::new(
                Phase::Policy,
                "A_ACCESS_UNREACHABLE",
                cap,
                &format!("{at}[{i}]"),
                "trace access names a capsule its target cannot reach",
            );
            d.fix = "Remove this name; access uses today's static reach and data reads.".into();
            d.nearest = nearest(s(id), readable.iter().map(String::as_str));
            errors.push(d);
        }
    }
    let nodes = w.component_nodes(root);
    for (i, step) in list(&doc["steps"]).iter().enumerate() {
        let id = s(&step["capsule"]);
        if !nodes.contains(id) || w.get("capsule", id).is_none_or(|c| w.op(c).is_null()) {
            continue;
        }
        let at = format!("{path}.steps[{i}]");
        if !declared.contains(id) {
            issue(
                errors,
                "A_ACCESS_RECORD",
                cap,
                &at,
                "trace access must include every recorded capsule",
            );
        }
        for group in ["inputs", "outputs"] {
            for (name, record) in entries(&step[group]) {
                let source = s(&record["source"]["capsule"]);
                if w.get("capsule", source).is_none() || !declared.contains(source) {
                    issue(
                        errors,
                        "A_ACCESS_SOURCE",
                        cap,
                        &format!("{at}.{group}.{name}.source.capsule"),
                        "trace access must include each value source capsule",
                    );
                }
            }
        }
    }
}
/// The types' own policies: a logic type must leave the logic group on.
fn type_policies(w: &World, errors: &mut Vec<Diagnostic>) {
    for e in w.table("type").values() {
        if e.value["logic"].is_object() && policy(&e.value, "logic.bypassed") == "off" {
            issue(
                errors,
                "A_LOGIC_POLICY",
                "",
                &format!("{}.policy", e.path),
                "a logic type must leave the logic group on",
            );
        }
    }
}
/// One capsule's own values, the menu it offers (through every linked menu) and its keymap. Returns the keymap it
/// uses, whose app-wide bindings `globals` compares with every other used keymap's.
pub(super) fn capsule_unit(w: &World, id: &str, e: &Entry, errors: &mut Vec<Diagnostic>) -> Option<String> {
    let c = &e.value;
    super::limits::place(w, id, c, &e.path, errors);
    let t = w.get("type", s(&c["type"]["id"]))?;
    for (key, v) in entries(&c["values"]) {
        if ["off", "locked"].contains(&policy(t, key)) {
            issue(
                errors,
                "A_SETTING_POLICY",
                id,
                &format!("{}.values.{key}", e.path),
                format!(
                    "setting {key} is {} for type {}",
                    policy(t, key),
                    s(&t["id"])
                ),
            );
        }
        if key == "design.parts" {
            for (part, _) in entries(v) {
                if !list(&t["parts"]).iter().any(|p| s(&p["name"]) == part) {
                    issue(
                        errors,
                        "A_SETTING_PART",
                        id,
                        &format!("{}.values.{key}.{part}", e.path),
                        "capsule type has no such style part",
                    );
                }
            }
        }
    }
    if policy(t, "interaction.menu") != "off" {
        menu(
            w,
            c,
            t,
            s(value(w, c, t, "interaction.menu")),
            &mut Trail::default(),
            &format!("{}.values.interaction.menu", e.path),
            errors,
        );
    }
    if policy(t, "interaction.keymap") == "off" {
        return None;
    }
    let km_id = s(value(w, c, t, "interaction.keymap"));
    let km = w.get("capsule", km_id)?;
    let at = format!("{}.values.interaction.keymap", e.path);
    if km["type"]["id"] != "keymap" {
        issue(
            errors,
            "A_KEYMAP_TYPE",
            id,
            &at,
            "keymap capsule has a different type",
        );
        return None;
    }
    let kt = w.get("type", "keymap").unwrap_or(&Value::Null);
    for (i, b) in list(&value(w, km, kt, "content.keymap.bindings")["bindings"])
        .iter()
        .enumerate()
    {
        let target = &b["target"];
        if b["scope"] != "global"
            && target.get("capsule").is_none()
            && target["kind"] == "setting"
            && policy(t, s(&target["setting"])) == "off"
        {
            // The binding is the keymap's own value, so the refusal names the keymap.
            issue(
                errors,
                "A_KEYMAP_SETTING_OFF",
                km_id,
                &format!(
                    "{}.values.content.keymap.bindings.bindings[{i}].target.setting",
                    w.table("capsule")[km_id].path
                ),
                format!("keymap changes {}, which is off for type {}", s(&target["setting"]), s(&t["id"])),
            );
        }
    }
    Some(km_id.to_string())
}
/// App-wide keymap bindings: each global trigger is bound by at most one used keymap.
pub(super) fn globals(w: &World, used: &BTreeSet<String>, errors: &mut Vec<Diagnostic>) {
    let mut globals = BTreeMap::new();
    for id in used {
        let e = &w.table("capsule")[id];
        for (i, b) in list(&e.value["values"]["content.keymap.bindings"]["bindings"])
            .iter()
            .enumerate()
        {
            if b["scope"] != "global" || b["enabled"] == false {
                continue;
            }
            let key = trigger(&b["trigger"]);
            if let Some(other) = globals.get(&key) {
                if other != id {
                    issue(
                        errors,
                        "A_GLOBAL_BINDING",
                        id,
                        &format!("{}.values.content.keymap.bindings.bindings[{i}]", e.path),
                        format!("{key} is bound app-wide here and in {other}"),
                    );
                }
            } else {
                globals.insert(key, id.clone());
            }
        }
    }
}
/// One stored setting value against its setting's scopes and its capsule type's policy.
pub(super) fn value_unit(w: &World, e: &Entry, errors: &mut Vec<Diagnostic>) {
    let v = &e.value;
    let id = s(&v["capsule"]);
    let key = s(&v["setting"]);
    super::limits::stored(w, v, &e.path, errors);
    if let Some(d) = w.get("setting", key) {
        if v["scope"] != "override" && !list(&d["scopes"]).contains(&v["scope"]) {
            issue(
                errors,
                "A_VALUE_SCOPE",
                id,
                &format!("{}.scope", e.path),
                "setting does not allow this value scope",
            );
        }
        for (scope, field) in [("personal", "person"), ("locale", "locale")] {
            if v["scope"] == scope && s(&v[field]).is_empty() {
                issue(
                    errors,
                    "A_VALUE_SUBJECT",
                    id,
                    &format!("{}.{field}", e.path),
                    format!("a {scope} value needs its {field}"),
                );
            }
        }
        if v["scope"] != "override" && v.get("enabled").is_some() {
            issue(
                errors,
                "A_VALUE_ENABLED",
                id,
                &format!("{}.enabled", e.path),
                "only an override has enabled",
            );
        }
    }
    if let Some(t) = w
        .get("capsule", id)
        .and_then(|c| w.get("type", s(&c["type"]["id"])))
    {
        if ["off", "locked"].contains(&policy(t, key)) {
            issue(
                errors,
                "A_VALUE_POLICY",
                id,
                &format!("{}.setting", e.path),
                format!("setting is {} for this capsule's type", policy(t, key)),
            );
        }
    }
}
/// One trace's access list against its target's static reach (computed for it alone).
pub(super) fn trace_unit(w: &World, doc: &Value, cap: &str, path: &str, errors: &mut Vec<Diagnostic>) {
    let readable = access(w, s(&doc["target"]["capsule"]));
    trace(w, doc, cap, path, &readable, errors);
}
pub(super) fn check(w: &World, errors: &mut Vec<Diagnostic>) {
    type_policies(w, errors);
    let mut used = BTreeSet::new();
    for (id, e) in w.table("capsule") {
        used.extend(capsule_unit(w, id, e, errors));
    }
    globals(w, &used, errors);
    for e in &w.values {
        value_unit(w, e, errors);
    }
    let mut reads = BTreeMap::new();
    for e in &w.traces {
        let root = s(&e.value["target"]["capsule"]);
        let readable = reads
            .entry(root.to_string())
            .or_insert_with(|| access(w, root));
        trace(w, &e.value, "", &e.path, readable, errors);
    }
    for (id, e) in w.table("capsule") {
        if e.value["trace"].is_object() {
            let doc = &e.value["trace"];
            let root = s(&doc["target"]["capsule"]);
            let readable = reads
                .entry(root.to_string())
                .or_insert_with(|| access(w, root));
            trace(w, doc, id, &format!("{}.trace", e.path), readable, errors);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn world() -> World {
        let mut w = World::default();
        for name in ["capsule", "type", "setting"] {
            w.tables.insert(name, BTreeMap::new());
        }
        put(&mut w, "type", json!({"id":"plain","policy":{"*":"on"}}));
        w
    }
    fn put(w: &mut World, kind: &'static str, v: Value) {
        let id = s(&v["id"]).to_string();
        w.tables
            .get_mut(kind)
            .unwrap()
            .insert(id.clone(), super::super::Entry { value: v, path: id });
    }
    #[test]
    fn mirrored_groups() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
        let schema: Value = serde_json::from_str(
            &std::fs::read_to_string(root.join("schemas/setting-definition.schema.json")).unwrap(),
        )
        .unwrap();
        let groups = crate::schema::reference_table("GROUPS");
        let sorted = |v: &Value| {
            let mut v = list(v).iter().map(s).collect::<Vec<_>>();
            v.sort();
            v.into_iter().map(str::to_string).collect::<Vec<_>>()
        };
        assert_eq!(sorted(&groups), sorted(&schema["$defs"]["Group"]["enum"]));
    }
    #[test]
    fn policy_precedence_scopes_and_private_caches() {
        let mut w = world();
        put(
            &mut w,
            "type",
            json!({"id":"restricted","logic":{"op":"const"},"policy":{"*":"off","group:layout":"on","layout.width":"locked"}}),
        );
        let t = w.get("type", "restricted").unwrap();
        assert_eq!(policy(t, "layout.width"), "locked");
        assert_eq!(policy(t, "layout.height"), "on");
        assert_eq!(policy(t, "logic.bypassed"), "off");
        assert_eq!(policy(&json!({}), "layout.width"), "off");
        put(
            &mut w,
            "capsule",
            json!({"id":"c","type":{"id":"restricted"},"values":{"layout.width":3}}),
        );
        put(
            &mut w,
            "setting",
            json!({"id":"layout.width","scopes":["shared"]}),
        );
        w.values.push(super::super::Entry{value:json!({"capsule":"c","setting":"layout.width","scope":"personal","enabled":true}),path:"stored".into()});
        let mut errors = vec![];
        let mut cache = Cache::default();
        base(&w, &mut errors, &mut cache, true);
        for code in [
            "A_LOGIC_POLICY",
            "A_SETTING_POLICY",
            "A_VALUE_POLICY",
            "A_VALUE_SCOPE",
            "A_VALUE_SUBJECT",
            "A_VALUE_ENABLED",
        ] {
            assert!(errors.iter().any(|e| e.code == code), "{code}");
        }
        assert!(errors
            .iter()
            .all(|e| e.phase == Phase::Policy && !e.fix.is_empty() && !e.path.is_empty()));
        let mut trial = w.clone();
        trial
            .tables
            .get_mut("type")
            .unwrap()
            .get_mut("restricted")
            .unwrap()
            .value["policy"]["*"] = json!("on");
        let mut altered = vec![];
        check(&trial, &mut altered);
        assert!(!altered.iter().any(|e| e.code == "A_LOGIC_POLICY"));
        let mut repeated = vec![];
        base(&w, &mut repeated, &mut cache, true);
        assert_eq!(format!("{errors:?}"), format!("{repeated:?}"));
    }
    #[test]
    fn trace_access_uses_whole_reach_and_external_reads_at_every_revision() {
        let mut w = world();
        for c in [
            json!({"id":"root","type":{"id":"plain"}}),
            json!({"id":"call","type":{"id":"calltype"},"home":{"capsule":"root"},"bindings":[{"source":{"kind":"variable","ref":"data"}}]}),
            json!({"id":"callee","type":{"id":"plain"},"wires":[{"from":{"capsule":"wired"}}]}),
            json!({"id":"read","type":{"id":"plain"},"home":{"capsule":"callee"},"logic":{"op":{"name":"state_get","capsule":"state"}}}),
            json!({"id":"watch","type":{"id":"plain"},"home":{"capsule":"root"},"logic":{"op":{"name":"trigger","on":"change","ref":"observed"}}}),
        ] {
            put(&mut w, "capsule", c);
        }
        put(
            &mut w,
            "type",
            json!({"id":"calltype","logic":{"op":"use"}}),
        );
        // Calls need their component parameter; effective-op fallback is separately exercised by the watcher.
        w.tables
            .get_mut("capsule")
            .unwrap()
            .get_mut("call")
            .unwrap()
            .value["logic"] = json!({"op":{"name":"use","component":"callee"}});
        for id in ["data", "wired", "state", "observed", "unrelated"] {
            put(&mut w, "capsule", json!({"id":id,"type":{"id":"plain"}}));
        }
        let readable = access(&w, "root");
        for id in [
            "root", "call", "callee", "read", "watch", "data", "wired", "state", "observed",
        ] {
            assert!(readable.contains(id), "{id}");
        }
        assert!(!readable.contains("unrelated"));
        let mut doc = json!({"target":{"capsule":"root"},"access":readable,"steps":[]});
        for revision in [0, 1, 10] {
            doc["world_revision"] = json!(revision);
            let mut e = vec![];
            trace(
                &w,
                &doc,
                "holder",
                "holder.trace",
                &access(&w, "root"),
                &mut e,
            );
            assert!(e.is_empty());
            let mut bad = doc.clone();
            bad["access"] = json!(["unrelated"]);
            bad["steps"] =
                json!([{"capsule":"read","outputs":{"out":{"source":{"capsule":"data"}}}}]);
            trace(
                &w,
                &bad,
                "holder",
                "holder.trace",
                &access(&w, "root"),
                &mut e,
            );
            for code in [
                "A_ACCESS_TARGET",
                "A_ACCESS_MISSING",
                "A_ACCESS_UNREACHABLE",
                "A_ACCESS_RECORD",
                "A_ACCESS_SOURCE",
            ] {
                assert!(e.iter().any(|e| e.code == code), "{code}");
            }
        }
    }
    #[test]
    fn menus_linked_by_two_paths_are_walked_once() {
        // Issue 1011: thirty menus, each linking twice to the next, are 2^30 paths but 30 menus; the check walks each
        // menu once and finds no loop.
        let mut w = world();
        put(
            &mut w,
            "capsule",
            json!({"id":"holder","type":{"id":"plain"},"values":{"interaction.menu":"m0"}}),
        );
        for i in 0..30 {
            let next = format!("m{}", i + 1);
            put(
                &mut w,
                "capsule",
                json!({"id":format!("m{i}"),"type":{"id":"menu"},"values":{"content.menu.items":{"items":[
                {"kind":"menu","menu":next},{"kind":"menu","menu":next}]}}}),
            );
        }
        put(
            &mut w,
            "capsule",
            json!({"id":"m30","type":{"id":"menu"},"values":{"content.menu.items":{"items":[]}}}),
        );
        let mut errors = vec![];
        check(&w, &mut errors);
        assert!(!errors.iter().any(|e| e.code.starts_with("A_MENU")), "{errors:?}");
    }
    #[test]
    fn contextual_menus_and_global_keymaps() {
        let mut w = world();
        put(
            &mut w,
            "setting",
            json!({"id":"layout.width","scopes":["shared"],"value_type":{"kind":"int"}}),
        );
        put(
            &mut w,
            "type",
            json!({"id":"restricted","policy":{"*":"on","layout.width":"off"}}),
        );
        put(
            &mut w,
            "capsule",
            json!({"id":"owner","type":{"id":"restricted"},"values":{"interaction.menu":"m","interaction.keymap":"k1"}}),
        );
        put(
            &mut w,
            "capsule",
            json!({"id":"other","type":{"id":"plain"},"values":{"interaction.keymap":"k2"}}),
        );
        put(
            &mut w,
            "capsule",
            json!({"id":"m","type":{"id":"menu"},"values":{"content.menu.items":{"items":[
            {"kind":"setting","setting":"layout.width","show":"toggle","scope":"personal"},
            {"kind":"part_style","part":"absent"},{"kind":"menu","menu":"m"}]}}}),
        );
        for (id, mods) in [
            ("k1", json!(["shift", "ctrl"])),
            ("k2", json!(["ctrl", "shift"])),
        ] {
            put(
                &mut w,
                "capsule",
                json!({"id":id,"type":{"id":"keymap"},"values":{"content.keymap.bindings":{"bindings":[
                {"scope":"global","trigger":{"kind":"chord","chord":{"modifiers":mods,"key":"k"}}},
                {"scope":"capsule","trigger":{"kind":"long_press"},"target":{"kind":"setting","setting":"layout.width"}}]}}}),
            );
        }
        let mut errors = vec![];
        check(&w, &mut errors);
        for code in [
            "A_MENU_SETTING_OFF",
            "A_MENU_SETTING_SHOW",
            "A_MENU_SCOPE",
            "A_MENU_PART",
            "A_MENU_CYCLE",
            "A_KEYMAP_SETTING_OFF",
            "A_GLOBAL_BINDING",
        ] {
            assert!(errors.iter().any(|e| e.code == code), "{code}");
        }
        // A disabled global binding has no app-wide conflict; explicit targets are not contextual.
        w.tables
            .get_mut("capsule")
            .unwrap()
            .get_mut("k2")
            .unwrap()
            .value["values"]["content.keymap.bindings"]["bindings"][0]["enabled"] = json!(false);
        w.tables
            .get_mut("capsule")
            .unwrap()
            .get_mut("k1")
            .unwrap()
            .value["values"]["content.keymap.bindings"]["bindings"][1]["target"]["capsule"] =
            json!("other");
        errors.clear();
        check(&w, &mut errors);
        assert!(!errors
            .iter()
            .any(|e| ["A_GLOBAL_BINDING", "A_KEYMAP_SETTING_OFF"].contains(&e.code)));
    }
}

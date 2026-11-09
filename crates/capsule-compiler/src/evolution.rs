// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Family binding and catalogue evolution after text. Name resolution stays in resolve.
// trace: ARC-0014 IMP-0010 REQ-0025 BRN-0023 BRN-0039
use super::{nearest, Entry, World};
use crate::{integer, list, s, Diagnostic, Phase};
use std::collections::{BTreeMap, BTreeSet};

fn issue(
    errors: &mut Vec<Diagnostic>,
    phase: Phase,
    code: &'static str,
    cap: &str,
    path: &str,
    message: impl Into<String>,
    fix: &str,
) {
    let mut d = Diagnostic::new(phase, code, cap, path, message);
    d.fix = fix.into();
    errors.push(d);
}
fn catalogue(
    errors: &mut Vec<Diagnostic>,
    code: &'static str,
    cap: &str,
    path: &str,
    message: impl Into<String>,
) {
    issue(errors, Phase::Catalogue, code, cap, path, message,
        "Keep catalogue history complete and package declarations within their declared namespace and contract.");
}
#[derive(Default)]
pub(super) struct Cache {
    previous: Option<(u64, Vec<Diagnostic>, Vec<Diagnostic>)>,
}
impl Cache { pub(super) fn accepted(revision: u64) -> Self { Self { previous: Some((revision, vec![], vec![])) } } }
pub(super) fn base(
    w: &World,
    family: &mut Vec<Diagnostic>,
    evolution: &mut Vec<Diagnostic>,
    cache: &mut Cache,
    unchanged: bool,
) {
    if let Some((_, f, c)) = cache
        .previous
        .as_ref()
        .filter(|(r, _, _)| unchanged && *r == w.revision)
    {
        family.extend(f.iter().cloned());
        evolution.extend(c.iter().cloned());
        return;
    }
    let (mut f, mut c) = (vec![], vec![]);
    check(w, &mut f, &mut c);
    if unchanged {
        cache.previous = Some((w.revision, f.clone(), c.clone()));
    }
    family.extend(f);
    evolution.extend(c);
}
pub(super) fn check(w: &World, family: &mut Vec<Diagnostic>, evolution: &mut Vec<Diagnostic>) {
    let profile = crate::Profile::new("family");
    for (id, entry) in w.table("capsule") {
        family_unit(w, id, entry, family);
    }
    drop(profile);
    crate::profiled("catalogue", || catalogue_check(w, evolution));
}
/// One capsule's family binding against its type's family declaration. It reads only the capsule and its type.
pub(super) fn family_unit(w: &World, id: &str, entry: &Entry, family: &mut Vec<Diagnostic>) {
    let c = &entry.value;
    if !c["family"].is_object() {
        return;
    }
    let Some(t) = w.get("type", s(&c["type"]["id"])) else {
        return;
    };
    {
        if !t["family"].is_object() {
            issue(
                family,
                Phase::Family,
                "F_TYPE",
                id,
                &format!("{}.type.id", entry.path),
                format!("type {} does not make family members", s(&t["id"])),
                "Use a type with a family declaration, or remove the member's family binding.",
            );
            family.last_mut().unwrap().nearest = nearest(
                s(&t["id"]),
                w.table("type")
                    .iter()
                    .filter(|(_, t)| t.value["family"].is_object())
                    .map(|(id, _)| id.as_str()),
            );
        } else if t["family"]["binds_to"] != c["family"]["binding"]["kind"] {
            issue(
                family,
                Phase::Family,
                "F_BINDING_KIND",
                id,
                &format!("{}.family.binding.kind", entry.path),
                format!(
                    "members of type {} bind to {}, not {}",
                    s(&t["id"]),
                    s(&t["family"]["binds_to"]),
                    s(&c["family"]["binding"]["kind"])
                ),
                "Choose the binding kind declared by the member's type.",
            );
            family.last_mut().unwrap().nearest = vec![s(&t["family"]["binds_to"]).into()];
        }
    }
}
/// The capsule ids package documents declare as members, each with the packages (by position) that declare it.
pub(super) fn packaged(w: &World) -> BTreeMap<String, BTreeSet<usize>> {
    let mut packaged: BTreeMap<String, BTreeSet<usize>> = BTreeMap::new();
    for (i, p) in w.packages.iter().enumerate() {
        for c in list(&p.value["capsules"]) {
            packaged.entry(s(&c["id"]).to_string()).or_default().insert(i);
        }
    }
    packaged
}
/// The package membership checks of these capsules in these packages only, in package and declaration order.
/// Everything else the catalogue phase checks reads no capsule.
pub(super) fn package_members(w: &World, packages: &BTreeSet<usize>, ids: &BTreeSet<String>, errors: &mut Vec<Diagnostic>) {
    for &i in packages {
        let entry = &w.packages[i];
        let name = s(&entry.value["name"]);
        for declared in list(&entry.value["capsules"]) {
            if ids.contains(s(&declared["id"])) {
                member(w, name, s(&declared["id"]), errors);
            }
        }
    }
}
fn catalogue_check(w: &World, errors: &mut Vec<Diagnostic>) {
    let ledger: Option<BTreeSet<&str>> = w
        .ledger
        .as_ref()
        .map(|e| list(&e.value["settings"]).iter().map(s).collect());
    let mut version = 0.0_f64;
    let mut version_path = "$".to_string();
    for entry in &w.catalogues {
        let v = integer(&entry.value["version"]).unwrap();
        if v > version {
            version = v;
            version_path = format!("{}.version", entry.path);
        }
        for (i, setting) in list(&entry.value["settings"]).iter().enumerate() {
            let id = s(&setting["id"]);
            let path = format!("{}.settings[{i}]", entry.path);
            let since = integer(&setting["since"]).unwrap();
            if since > v {
                catalogue(errors, "E_SETTING_SINCE", "", &format!("{path}.since"),
                    format!("setting {id} is since version {since}, but the catalogue is only at version {v}"));
            }
            if ledger.as_ref().is_some_and(|ids| !ids.contains(id)) {
                catalogue(
                    errors,
                    "E_LEDGER_MISSING",
                    "",
                    &format!("{path}.id"),
                    format!("setting {id} isn't in the setting ledger"),
                );
            }
        }
    }
    // Ticket 2697: the ledger records the SHA-256 of each shipped catalogue version's canonical JSON from version 2 on, so a
    // catalogue at a recorded version that hashes otherwise gained or revised a setting without a version step.
    if let Some(ledger) = &w.ledger {
        for entry in &w.catalogues {
            let v = integer(&entry.value["version"]).unwrap();
            let Some(record) = list(&ledger.value["versions"]).iter().find(|r| integer(&r["version"]) == Some(v)) else { continue };
            if s(&record["sha256"]) != crate::canonical::sha256(crate::canonical::json(&entry.value).as_bytes()) {
                catalogue(errors, "E_CATALOGUE_UNSTEPPED", "", &format!("{}.version", entry.path), format!(
                    "setting catalogue version {v} doesn't match the content the ledger records for it: a setting was added or revised without a version step; raise the version to {}, record its sha256 in the ledger and add its migration",
                    v + 1.0));
            }
        }
    }
    if let Some(entry) = &w.ledger {
        for (i, id) in list(&entry.value["settings"]).iter().map(s).enumerate() {
            if w.get("setting", id).is_none() {
                catalogue(
                    errors,
                    "E_SETTING_LOST",
                    "",
                    &format!("{}.settings[{i}]", entry.path),
                    format!("setting {id} is in the ledger but gone from the catalogue"),
                );
                errors.last_mut().unwrap().nearest =
                    nearest(id, w.table("setting").keys().map(String::as_str));
            }
        }
    }
    let mut chains: BTreeMap<String, Vec<(&Entry, f64)>> = BTreeMap::new();
    for entry in &w.migrations {
        let m = &entry.value;
        let key = if s(&m["subject"]).is_empty() {
            s(&m["layer"]).to_string()
        } else {
            format!("{} {}", s(&m["layer"]), s(&m["subject"]))
        };
        let from = integer(&m["from_version"]).unwrap();
        chains.entry(key).or_default().push((entry, from));
        if integer(&m["to_version"]) != Some(from + 1.0) {
            catalogue(
                errors,
                "E_MIGRATION_STEP",
                "",
                &format!("{}.to_version", entry.path),
                "a migration moves exactly one version",
            );
        }
        // Rename/retype targets are already resolved before this phase.
    }
    for (key, entries) in &mut chains {
        entries.sort_by(|(_, a), (_, b)| a.total_cmp(b));
        for (i, (entry, from)) in entries.iter().enumerate() {
            if *from != i as f64 + 1.0 {
                catalogue(
                    errors,
                    "E_MIGRATION_GAP",
                    "",
                    &format!("{}.from_version", entry.path),
                    format!(
                        "migrations {key}: the chain has a gap: no migration from version {}",
                        i + 1
                    ),
                );
            }
        }
    }
    // Find the first missing link using only declared migrations, even for a huge catalogue version.
    let mut next = 1.0;
    if let Some(chain) = chains.get("setting-catalogue") {
        for (_, from) in chain {
            if *from == next {
                next += 1.0;
            } else if *from > next {
                break;
            }
        }
    }
    if next < version {
        catalogue(
            errors,
            "E_CATALOGUE_MIGRATION",
            "",
            &version_path,
            format!(
                "setting catalogue is at version {version} but has no migration from {next} to {}",
                next + 1.0
            ),
        );
    }
    for entry in &w.packages {
        package(w, entry, errors);
    }
}
fn prefix(errors: &mut Vec<Diagnostic>, entry: &Entry, field: &str, separator: &str) {
    let p = &entry.value;
    let wanted = format!("{}{separator}", s(&p["name"]));
    for (i, value) in list(&p[field]).iter().enumerate() {
        let id = s(&value["id"]);
        if !id.starts_with(&wanted) {
            catalogue(
                errors,
                "E_PACKAGE_NAMESPACE",
                "",
                &format!("{}.{field}[{i}].id", entry.path),
                format!("{field} {id} must start with {wanted}"),
            );
        }
    }
}
fn package(w: &World, entry: &Entry, errors: &mut Vec<Diagnostic>) {
    let p = &entry.value;
    let name = s(&p["name"]);
    for (i, setting) in list(&p["settings"]).iter().enumerate() {
        let id = s(&setting["id"]);
        if id.split('.').nth(1) != Some(name) {
            catalogue(
                errors,
                "E_PACKAGE_SETTING_NAMESPACE",
                "",
                &format!("{}.settings[{i}].id", entry.path),
                format!("setting {id} must be namespaced as <group>.{name}.<name>"),
            );
        }
    }
    prefix(errors, entry, "units", "-");
    prefix(errors, entry, "events", ".");
    prefix(errors, entry, "effects", ".");
    prefix(errors, entry, "types", ".");
    for (i, event) in list(&p["events"]).iter().enumerate() {
        if list(&event["raised_by"]).iter().any(|kind| kind != "logic") {
            catalogue(errors, "E_PACKAGE_EVENT_SOURCE", "", &format!("{}.events[{i}].raised_by", entry.path),
                format!("event {} can't be raised by the renderer or engine; only the core lists those events", s(&event["id"])));
        }
        // Context is what the renderer gives a machine beside an event's payload, so only the core's events declare it.
        if !list(&event["context"]).is_empty() {
            catalogue(errors, "E_PACKAGE_EVENT_SOURCE", "", &format!("{}.events[{i}].context", entry.path),
                format!("event {} can't declare context: only the renderer gives a machine values beside the payload, and only the core lists its events", s(&event["id"])));
        }
    }
    for (i, t) in list(&p["types"]).iter().enumerate() {
        if !t["renderer"].is_null() && !list(&p["requires"]["renderers"])
            .iter()
            .any(|r| r == &t["renderer"])
        {
            catalogue(
                errors,
                "E_PACKAGE_RENDERER",
                "",
                &format!("{}.types[{i}].renderer", entry.path),
                format!(
                    "type {} uses renderer {} without declaring it",
                    s(&t["id"]),
                    s(&t["renderer"])
                ),
            );
            errors.last_mut().unwrap().nearest = nearest(
                s(&t["renderer"]),
                list(&p["requires"]["renderers"]).iter().map(s),
            );
        }
    }
    // checkChangeSet substitutes surviving/replaced capsules in package membership by id.
    for declared in list(&p["capsules"]) {
        member(w, name, s(&declared["id"]), errors);
    }
}
/// A package's declared capsule, as the world now holds it: in the package's namespace and owned by it.
fn member(w: &World, name: &str, id: &str, errors: &mut Vec<Diagnostic>) {
    {
        let Some(current) = w.table("capsule").get(id) else {
            return;
        };
        if !id.starts_with(&format!("{name}.")) {
            catalogue(
                errors,
                "E_PACKAGE_NAMESPACE",
                id,
                &format!("{}.id", current.path),
                format!("capsule {id} must start with {name}."),
            );
        }
        if current.value["owner"]["kind"] != "package" || s(&current.value["owner"]["id"]) != name {
            catalogue(
                errors,
                "E_PACKAGE_OWNER",
                id,
                &format!("{}.owner", current.path),
                format!("capsule {id} must be owned by package {name}"),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    fn world() -> World {
        let mut w = World::default();
        for name in ["setting", "capsule", "type", "unit", "event", "effect"] {
            w.tables.insert(name, BTreeMap::new());
        }
        w
    }
    fn add(w: &mut World, doc: Value, path: &str) {
        let mut errors = vec![];
        w.add(&doc, path, &mut errors);
        assert!(errors.is_empty(), "{errors:?}");
    }
    fn catalogue_errors(w: &World) -> Vec<Diagnostic> {
        let mut errors = vec![];
        catalogue_check(w, &mut errors);
        assert!(errors.iter().all(|e| e.phase == Phase::Catalogue
            && !e.path.is_empty()
            && !e.message.is_empty()
            && !e.fix.is_empty()));
        errors
    }
    #[test]
    fn family_types_bind_by_kind_and_members_inherit_prose() {
        let mut w = world();
        add(
            &mut w,
            json!({"schema":"capsuleer/capsule-type@1","id":"plain"}),
            "$.plain",
        );
        add(
            &mut w,
            json!({"schema":"capsuleer/capsule-type@1","id":"member","family":{"binds_to":"record"}}),
            "$.member",
        );
        let mut c = json!({"schema":"capsuleer/capsule@1","id":"family.item","type":{"id":"plain"},
            "family":{"of":"family","binding":{"kind":"cell"}},"text":{"title_key":"item"}});
        add(&mut w, c.clone(), "$.capsule");
        let (mut family, mut evolution) = (vec![], vec![]);
        check(&w, &mut family, &mut evolution);
        assert_eq!(family[0].code, "F_TYPE");
        assert_eq!(family[0].nearest, ["member"]);
        assert_eq!(family[0].capsule, "family.item");
        assert_eq!(family[0].path, "$.capsule.type.id");
        c["type"]["id"] = json!("member");
        w.tables
            .get_mut("capsule")
            .unwrap()
            .get_mut("family.item")
            .unwrap()
            .value = c.clone();
        family.clear();
        check(&w, &mut family, &mut evolution);
        assert_eq!(family[0].code, "F_BINDING_KIND");
        assert_eq!(family[0].nearest, ["record"]);
        c["family"]["binding"]["kind"] = json!("record");
        w.tables
            .get_mut("capsule")
            .unwrap()
            .get_mut("family.item")
            .unwrap()
            .value = c;
        family.clear();
        check(&w, &mut family, &mut evolution);
        assert!(
            family.is_empty(),
            "members need no duplicate intent/description"
        );
    }
    #[test]
    fn catalogue_versions_ledger_and_layer_subject_chains() {
        for spelling in ["1", "1.0", "1e0"] {
            let one: Value = serde_json::from_str(spelling).unwrap();
            let mut w = world();
            add(
                &mut w,
                json!({"schema":"capsuleer/setting-catalogue@1","version":2.0,
                "settings":[{"id":"content.kept","since":one}]}),
                "$.catalogue",
            );
            add(
                &mut w,
                json!({"schema":"capsuleer/setting-ledger@1","settings":["content.kept"]}),
                "$.ledger",
            );
            add(
                &mut w,
                json!({"schema":"capsuleer/migration@1","layer":"setting-catalogue",
                "from_version":one,"to_version":2e0,"steps":[]}),
                "$.migration",
            );
            add(
                &mut w,
                json!({"schema":"capsuleer/migration@1","layer":"theme","subject":"separate",
                "from_version":one,"to_version":2,"steps":[]}),
                "$.theme",
            );
            assert!(catalogue_errors(&w).is_empty(), "{spelling}");
            let mut cache = Cache::default();
            base(&w, &mut vec![], &mut vec![], &mut cache, true);
            let mut trial = w.clone();
            trial.catalogues[0].value["settings"][0]["since"] = json!(3.0);
            trial.ledger.as_mut().unwrap().value["settings"] = json!(["lost"]);
            trial.migrations[0].value["to_version"] = json!(4e0);
            trial.migrations[1].value["from_version"] = json!(2e0);
            trial.catalogues[0].value["version"] = json!(3);
            let codes: BTreeSet<_> = catalogue_errors(&trial).iter().map(|e| e.code).collect();
            assert!(codes.is_superset(&BTreeSet::from([
                "E_LEDGER_MISSING",
                "E_SETTING_LOST",
                "E_MIGRATION_STEP",
                "E_MIGRATION_GAP",
                "E_CATALOGUE_MIGRATION"
            ])));
            trial.catalogues[0].value["settings"][0]["since"] = json!(4);
            assert!(catalogue_errors(&trial)
                .iter()
                .any(|e| e.code == "E_SETTING_SINCE"));
            let (mut f, mut e) = (vec![], vec![]);
            base(&trial, &mut f, &mut e, &mut cache, false);
            assert!(!e.is_empty());
            e.clear();
            base(&w, &mut f, &mut e, &mut cache, true);
            assert!(
                e.is_empty(),
                "a trial must never poison cached baseline diagnostics"
            );
        }
    }
    #[test]
    fn package_contracts_use_current_capsules_and_package_settings_skip_ledger() {
        let mut w = world();
        let p = json!({"schema":"capsuleer/package@1","name":"plug","version":"1.0.0",
            "requires":{"renderers":["chart"]},"settings":[{"id":"content.plug.zoom","since":999}],
            "units":[{"id":"plug-lux"}],"events":[{"id":"plug.changed","raised_by":["logic"]}],
            "effects":[{"id":"plug.send"}],"types":[{"id":"plug.chart","renderer":"chart"}],
            "capsules":[{"id":"plug.view","owner":{"kind":"package","id":"plug"}}]});
        add(&mut w, p, "$.package");
        add(
            &mut w,
            json!({"schema":"capsuleer/setting-ledger@1","settings":[]}),
            "$.ledger",
        );
        assert!(catalogue_errors(&w).is_empty());
        let mut trial = w.clone();
        trial
            .tables
            .get_mut("capsule")
            .unwrap()
            .get_mut("plug.view")
            .unwrap()
            .value["owner"]["id"] = json!("wrong");
        let errors = catalogue_errors(&trial);
        assert_eq!(errors[0].code, "E_PACKAGE_OWNER");
        assert_eq!(errors[0].capsule, "plug.view");
        trial.tables.get_mut("capsule").unwrap().remove("plug.view");
        assert!(
            catalogue_errors(&trial).is_empty(),
            "a deleted package capsule is no longer a member"
        );
        let p = &mut trial.packages[0].value;
        p["settings"][0]["id"] = json!("content.wrong.zoom");
        p["units"][0]["id"] = json!("wrong-lux");
        p["events"][0]["id"] = json!("wrong.changed");
        p["events"][0]["raised_by"] = json!(["engine"]);
        p["effects"][0]["id"] = json!("wrong.send");
        p["types"][0]["id"] = json!("wrong.chart");
        p["types"][0]["renderer"] = json!("missing");
        let errors = catalogue_errors(&trial);
        assert_eq!(
            errors
                .iter()
                .filter(|e| e.code == "E_PACKAGE_NAMESPACE")
                .count(),
            4
        );
        assert!(errors
            .iter()
            .any(|e| e.code == "E_PACKAGE_SETTING_NAMESPACE"));
        assert!(errors.iter().any(|e| e.code == "E_PACKAGE_EVENT_SOURCE"));
        assert!(errors
            .iter()
            .any(|e| e.code == "E_PACKAGE_RENDERER" && e.nearest == ["chart"]));
        // Context is the renderer's, so a package event that declares it is refused.
        let mut with_context = w.clone();
        with_context.packages[0].value["events"][0]["context"] =
            json!([{"name": "hint", "value_type": {"kind": "bool"}, "purpose": "A value nobody renders."}]);
        let errors = catalogue_errors(&with_context);
        assert!(
            errors.iter().any(|e| e.code == "E_PACKAGE_EVENT_SOURCE" && e.path.ends_with(".events[0].context")),
            "{errors:?}"
        );
    }
}

// trace: REQ-0008 REQ-0009 REQ-0010 REQ-0015 ARC-0013 IMP-0011 TST-0022
// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0023 REQ-0024 ARC-0011 IMP-0009 TST-0007
// trace: ARC-0018 BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0023 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0039 IMP-0022 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 TST-0026
//! app-image.test.mjs, ported: the image schema on its examples. Each valid image passes the compiler's schema
//! checker, is canonical, and holds exactly its world as the compiler compiles it (built_against, pins, capsules,
//! renderers and sections from the compiler's own image of that world), with every source resolvable; each refused image
//! fails for its stated reason. Schema dependencies and residual references are checked through emission.
// trace: ARC-0009 ARC-0012
mod support;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use support::*;

const IMAGE: &str = "urn:capsuleer:app-image:1";
const CAPSULE: &str = "urn:capsuleer:capsule:1";
/// Each valid image is built from its world: the catalogue and core with these valid examples.
const WORLDS: [(&str, &[&str]); 5] = [
    ("alerts-and-errors.json", &["logic-script", "error-handling", "text.en-GB"]),
    ("damp-and-loop.json", &["program-damp", "rule-gate", "rule-minimum", "cell-family", "cell-humidity", "loop-exits-effects", "text.en-GB"]),
    ("machines.json", &["state-machines"]),
    ("confidential-ports.json", &["observability", "table-rooms", "text.en-GB", "keymap-tables", "menu-tables", "page-rooms", "menu-layout", "menu-place"]),
    ("package-units.json", &["package-acme", "text.en-GB"]),
];
fn files(image: &str) -> &'static [&'static str] {
    WORLDS.iter().find(|(n, _)| *n == image).unwrap().1
}
fn committed(name: &str) -> (String, Value) {
    let bytes = std::fs::read_to_string(root().join("examples/app-image/valid").join(name)).unwrap();
    let image = serde_json::from_str(&bytes).unwrap();
    (bytes, image)
}
/// The compiler's image of a world.
fn compiled(docs: &[(String, Value)]) -> Value {
    serde_json::from_slice(&emit(docs).unwrap_or_else(|r| panic!("{:?}", reasons(&r)))).unwrap()
}
fn keys(v: &Value) -> Vec<String> {
    let mut k: Vec<String> = v.as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
    k.sort();
    k
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn sorted_canonical(rows: &[Value]) -> Vec<String> {
    let mut out: Vec<String> = rows.iter().map(canonical).collect();
    out.sort();
    out
}
fn wire_keys(wires: &Value) -> Vec<String> {
    sorted_canonical(&list(wires).iter().map(|w| json!([w["from"]["capsule"], w["from"]["port"], w["to"]["capsule"], w["to"]["port"]])).collect::<Vec<_>>())
}
fn is_sorted(v: &[String]) -> bool {
    v.windows(2).all(|w| w[0] <= w[1])
}
/// Every capsule, type and package document of a world, as the retired validate.mjs's world held them.
struct World {
    capsules: BTreeMap<String, Value>,
    types: BTreeMap<String, Value>,
    docs: Vec<(String, Value)>,
}
fn world_of(docs: &[(String, Value)]) -> World {
    let (mut capsules, mut types) = (BTreeMap::new(), BTreeMap::new());
    for (_, d) in docs {
        match d["schema"].as_str().unwrap_or("") {
            "capsuleer/capsule@1" => { capsules.insert(d["id"].as_str().unwrap().into(), d.clone()); }
            "capsuleer/capsule-type@1" => { types.insert(d["id"].as_str().unwrap().into(), d.clone()); }
            _ => {}
        }
        for c in list(&d["capsules"]) { capsules.insert(c["id"].as_str().unwrap().into(), c.clone()); }
        for t in list(&d["types"]) { types.insert(t["id"].as_str().unwrap().into(), t.clone()); }
    }
    World { capsules, types, docs: docs.to_vec() }
}
/// The op a capsule runs: its own, else its type's (the retired validate.mjs's effectiveOp).
fn effective_op(w: &World, c: &Value) -> Value {
    if c["logic"]["op"].is_object() {
        return c["logic"]["op"].clone();
    }
    w.types.get(c["type"]["id"].as_str().unwrap_or("")).and_then(|t| t["logic"]["op"].as_str().map(|n| {
        let mut op = json!({"name": n});
        if let Some(max) = t["logic"].get("max_effects") { op["max_effects"] = max.clone(); }
        op
    })).unwrap_or(Value::Null)
}
/// A catalogue, type or package source steps into a list by an entry's name or id, which must match one entry.
fn at_named<'a>(doc: &'a Value, pointer: &str) -> Option<&'a Value> {
    steps(pointer).iter().try_fold(doc, |node, key| match node {
        Value::Array(a) => {
            let found: Vec<_> = a.iter().filter(|e| e["name"] == **key || e["id"] == **key).collect();
            assert!(found.len() <= 1, "{pointer}: {key} names {} entries", found.len());
            found.first().copied()
        }
        _ => node.get(key),
    })
}
/// pinErrors: an image's pins against the pins its own declarations need. The compiler has no check of a given image's
/// pins, so each declaration that differs from its capsule in the world `docs` is put back into that world, and the
/// compiler's emission of the edited world gives each declaration's residual references with their targets' revisions
/// (`original`, the emission of `docs`, serves when none differs). Each missing, wrong or extra pin is worded as
/// app-image.test.mjs's pinErrors words it; an edited world the compiler refuses gives its refusals instead.
fn pin_errors(image: &Value, docs: &[(String, Value)], original: &Value) -> Vec<String> {
    let mut edited = docs.to_vec();
    let mut changed = false;
    for (id, entry) in image["capsules"].as_object().unwrap() {
        let c = capsule_mut(&mut edited, id);
        if *c != entry["declaration"] {
            *c = entry["declaration"].clone();
            changed = true;
        }
    }
    let derived;
    let compiled = if changed {
        match emit(&edited) {
            Ok(bytes) => {
                derived = serde_json::from_slice::<Value>(&bytes).unwrap();
                &derived
            }
            Err(report) => return reasons(&report),
        }
    } else {
        original
    };
    let mut errs = vec![];
    for (id, entry) in image["capsules"].as_object().unwrap() {
        let (want, have) = (&compiled["capsules"][id]["pins"], &entry["pins"]);
        for (pointer, pin) in want.as_object().into_iter().flatten() {
            match have.get(pointer) {
                None => errs.push(format!("{id}: {pointer} names {} but has no pin", pin["capsule"].as_str().unwrap())),
                Some(p) if p != pin => errs.push(format!("{id}: pin {pointer} must be {} at revision {}", pin["capsule"].as_str().unwrap(), pin["revision"])),
                _ => {}
            }
        }
        for pointer in have.as_object().into_iter().flatten().map(|(k, _)| k) {
            if want.get(pointer).is_none() {
                errs.push(format!("{id}: pin {pointer} names no capsule reference"));
            }
        }
    }
    errs
}

#[test]
fn the_image_carries_the_checked_theme_without_resolving_design_values() {
    let mut docs = world(files("confidential-ports.json"));
    let id = "rooms.main";
    capsule_mut(&mut docs, id)["values"]["design.parts"] = json!({"head":{"base":{"background":{"token":"surface"},"radius":7}}});
    let image = compiled(&docs);
    assert_eq!(image["theme"], read("themes/dark.json"));
    assert_eq!(image["capsules"][id]["declaration"]["values"]["design.parts"], capsule_mut(&mut docs, id)["values"]["design.parts"]);
    assert_eq!(image_errors(&schema_set(), &image), Vec::<String>::new());
    let mut invalid = image.clone();
    invalid["theme"]["tokens"]["surface"]["kind"] = json!("unknown");
    let errors = image_errors(&schema_set(), &invalid);
    assert!(errors.iter().any(|e| e.contains("theme.tokens.surface")), "{errors:?}");
    let mut missing = image;
    missing.as_object_mut().unwrap().remove("theme");
    assert!(!image_errors(&schema_set(), &missing).is_empty());
}

#[test]
fn the_image_schema_carries_every_capsule_field() {
    let set = schema_set();
    let (image, capsule) = (&set.docs[IMAGE], &set.docs[CAPSULE]);
    // Every declared port field has a slot in the resolved image, with identical confidentiality semantics.
    assert_eq!(image["$defs"]["Port"]["properties"]["secret"], capsule["$defs"]["Port"]["properties"]["secret"]);
    assert!(keys(&capsule["$defs"]["Port"]["properties"]).iter().all(|k| image["$defs"]["Port"]["properties"].get(k).is_some()));
    // Each capsule field is named in DeclarationFields, and DeclarationFields names only capsule fields.
    assert_eq!(keys(&capsule["properties"]), keys(&image["$defs"]["DeclarationFields"]["properties"]));
    assert_eq!(image["$defs"]["Capsule"]["properties"]["declaration"]["$ref"], CAPSULE, "the declaration is checked by the capsule schema itself");
}

#[test]
fn a_future_capsule_field_is_carried_once_the_capsule_schema_has_it() {
    let (set, _) = schemas();
    let (_, mut image) = committed("damp-and-loop.json");
    let unknown = |errs: Vec<String>| errs.iter().any(|e| e.ends_with("unknown field future_field"));
    assert!(!unknown(image_errors(&schema_set(), &image)), "the unedited image has no future field to refuse");
    image["capsules"]["monitor.damp"]["declaration"]["future_field"] = json!({"level": "debug"});
    assert!(unknown(image_errors(&schema_set(), &image)), "today's capsule schema refuses the unknown future field");
    let grown: Vec<(String, String)> = set
        .into_iter()
        .map(|(n, t)| {
            if n != "capsule.schema.json" {
                return (n, t);
            }
            let mut s: Value = serde_json::from_str(&t).unwrap();
            s["properties"]["future_field"] = json!({"type": "object", "properties": {"level": {"enum": ["info", "debug"]}}});
            (n, s.to_string())
        })
        .collect();
    let grown = schema_set_from(&grown);
    assert_eq!(image_errors(&grown, &image), Vec::<String>::new(), "once the capsule schema has the field, the image carries it unchanged");
    let unlisted: Vec<_> = keys(&grown.docs[CAPSULE]["properties"]).into_iter().filter(|f| grown.docs[IMAGE]["$defs"]["DeclarationFields"]["properties"].get(f).is_none()).collect();
    assert_eq!(unlisted, ["future_field"], "and the new field is flagged until DeclarationFields names it");
}

#[test]
fn each_valid_image_holds_exactly_its_world() {
    let mut names: Vec<_> = WORLDS.iter().map(|(n, _)| n.to_string()).collect();
    names.sort();
    assert_eq!(json_in("examples/app-image/valid"), names, "every valid image names its world");
    let set = schema_set();
    for (name, examples) in WORLDS {
        let (bytes, image) = committed(name);
        assert_eq!(image_errors(&set, &image), Vec::<String>::new(), "{name} is a valid image");
        assert_eq!(bytes, canonical(&image) + "\n", "{name} is canonical JSON with one closing line feed");
        let docs = world(examples);
        assert_eq!(reasons(&check(&docs, &[])), Vec::<String>::new(), "{name}: its world is valid on its own");
        let compiled = compiled(&docs);
        // CAPSULEER_WRITE_DIGESTS=1 (app-image.test.mjs's --write-digests) refreshes a changed schema_index digest in
        // the committed image, written canonically, before the comparison below.
        let mut image = image;
        if std::env::var_os("CAPSULEER_WRITE_DIGESTS").is_some() && image["built_against"]["schema_index"] != compiled["built_against"]["schema_index"] {
            image["built_against"]["schema_index"] = compiled["built_against"]["schema_index"].clone();
            std::fs::write(root().join("examples/app-image/valid").join(name), canonical(&image) + "\n").unwrap();
            println!("Updated schema digest: {name}");
        }
        assert_eq!(image["theme"], compiled["theme"], "{name} carries the checked theme");
        assert_eq!(image["built_against"], compiled["built_against"], "{name} records the catalogue, core and schema index it was built against");
        assert_eq!(pin_errors(&image, &docs, &compiled), Vec::<String>::new(), "{name} pins every residual capsule reference");
        let w = world_of(&docs);
        assert_eq!(keys(&image["capsules"]), w.capsules.keys().cloned().collect::<Vec<_>>(), "{name}: every capsule in the world, and only those");
        for (id, entry) in image["capsules"].as_object().unwrap() {
            let c = &w.capsules[id];
            assert_eq!(&entry["declaration"], c, "{id} declaration is the capsule exactly as written");
            let op = effective_op(&w, c);
            assert_eq!(entry["execution"]["op"], op, "{id} keeps its effective operation and limits");
            assert_eq!(entry["execution"].is_null(), op.is_null(), "{id} has no execution only when it has no op");
            let ty = &w.types[c["type"]["id"].as_str().unwrap()];
            assert_eq!([&entry["declaration"]["revision"], &entry["declaration"]["type"], &entry["renderer"]], [&c["revision"], &c["type"], &ty["renderer"]], "{id} identity and renderer");
            assert_eq!(entry["renderer"], compiled["capsules"][id]["renderer"]);
            let ports: Vec<String> = list(&entry["ports"]).iter().map(|p| format!("{} {}", p["direction"].as_str().unwrap(), p["name"].as_str().unwrap())).collect();
            assert!(is_sorted(&ports), "{id} ports in order");
            let declared: Vec<&Value> = list(&ty["ports"]).iter().chain(list(&c["ports"])).collect();
            for port in list(&entry["ports"]) {
                let original = declared.iter().find(|p| p["name"] == port["name"]);
                assert_eq!(port.get("secret"), original.and_then(|o| o.get("secret")), "{id}.{} keeps declared confidentiality, absent flags absent", port["name"]);
            }
        }
        for section in ["programs", "scripts", "machines"] {
            assert_eq!(keys(&image[section]), keys(&compiled[section]), "{name}: {section} are the capsules running that op");
        }
        let by_op = |op: &str| w.capsules.iter().filter(|(_, c)| effective_op(&w, c)["name"] == op).map(|(id, _)| id.clone()).collect::<Vec<_>>();
        assert_eq!(keys(&image["programs"]), by_op("program"));
        assert_eq!(keys(&image["scripts"]), by_op("script"));
        assert_eq!(keys(&image["machines"]), by_op("state_machine"));
        for (id, program) in image["programs"].as_object().unwrap() {
            let place: BTreeMap<String, usize> = list(&program["order"]).iter().enumerate().map(|(i, n)| (n["capsule"].as_str().unwrap().to_string(), i)).collect();
            // Interface wires cross the program boundary; only internal nodes appear in its evaluation order.
            for w in list(&program["wires"]) {
                if let (Some(a), Some(b)) = (place.get(w["from"]["capsule"].as_str().unwrap()), place.get(w["to"]["capsule"].as_str().unwrap())) {
                    assert!(a < b, "{id} evaluates {} before {}", w["from"]["capsule"], w["to"]["capsule"]);
                }
            }
            let targets: Vec<String> = list(&program["wires"]).iter().map(|w| format!("{} {}", w["to"]["capsule"].as_str().unwrap(), w["to"]["port"].as_str().unwrap())).collect();
            assert!(is_sorted(&targets), "{id} wires in order");
            assert_eq!(wire_keys(&program["wires"]), wire_keys(&w.capsules[id]["wires"]), "{id} keeps every wire");
        }
        for (id, script) in image["scripts"].as_object().unwrap() {
            let c = &w.capsules[id];
            let steps: Vec<String> = list(&script["steps"]).iter().map(|s| s["capsule"].as_str().unwrap().to_string()).collect();
            assert!(is_sorted(&steps), "{id} steps in order");
            let edges: Vec<Value> = list(&script["edges"]).iter().map(|e| json!([e["from"]["capsule"], e["exit"], e["to"]["capsule"], e.get("codes").cloned().unwrap_or(json!([]))])).collect();
            let written: Vec<String> = edges.iter().map(canonical).collect();
            assert_eq!(written, sorted_canonical(&edges), "{id} edges in order");
            for e in list(&script["edges"]) {
                let codes: Vec<String> = list(&e["codes"]).iter().map(|c| c.as_str().unwrap().to_string()).collect();
                assert!(is_sorted(&codes), "{id} catch codes in order");
            }
            let flow: Vec<Value> = list(&c["flow"])
                .iter()
                .map(|e| {
                    let mut codes: Vec<String> = list(&e["codes"]).iter().map(|c| c.as_str().unwrap().to_string()).collect();
                    codes.sort();
                    json!([e["from"], e["exit"], e["to"], codes])
                })
                .collect();
            assert_eq!(sorted_canonical(&edges), sorted_canonical(&flow), "{id} keeps every flow edge and catch filter");
            let targets: Vec<String> = list(&script["wires"]).iter().map(|w| format!("{} {}", w["to"]["capsule"].as_str().unwrap(), w["to"]["port"].as_str().unwrap())).collect();
            assert!(is_sorted(&targets), "{id} wires in order");
            assert_eq!(wire_keys(&script["wires"]), wire_keys(&c["wires"]), "{id} keeps every data wire");
            assert_eq!(script["finally"].get("capsule"), c.get("finally"), "{id} keeps its finally entry");
        }
        for (id, machine) in image["machines"].as_object().unwrap() {
            // Every state with its entry and exit actions in run order, every transition with its guard, the initial
            // state, the step limit, the owned capsules and the wires survive compilation.
            let m = &w.capsules[id]["machine"];
            assert_eq!([&machine["initial"], &machine["max_steps_per_event"]], [&m["initial"], &m["max_steps_per_event"]], "{id} keeps its initial state and step limit");
            let mut states: Vec<String> = list(&m["states"]).iter().map(|s| s["name"].as_str().unwrap().to_string()).collect();
            states.sort();
            assert_eq!(keys(&machine["states"]), states, "{id} keeps every state");
            for s in list(&m["states"]) {
                for phase in ["entry", "exit"] {
                    let actions: Vec<&Value> = list(&machine["states"][s["name"].as_str().unwrap()][phase]).iter().map(|a| &a["capsule"]).collect();
                    assert_eq!(actions, list(&s[phase]).iter().collect::<Vec<_>>(), "{id} {} keeps its {phase} actions in order", s["name"]);
                }
            }
            let row = |t: &Value| json!([t["from"], t["event"], t["priority"], t["to"], if t["guard"].is_object() { format!("{} {}", t["guard"]["capsule"].as_str().unwrap(), t["guard"]["port"].as_str().unwrap()) } else { String::new() }]);
            let rows: Vec<Value> = list(&machine["transitions"]).iter().map(row).collect();
            let mut by_rule = rows.clone();
            // By state, event, priority (highest first), then target.
            by_rule.sort_by(|a, b| {
                let text = |v: &Value, i: usize| v[i].as_str().unwrap_or("").to_string();
                text(a, 0).cmp(&text(b, 0)).then(text(a, 1).cmp(&text(b, 1))).then(b[2].as_f64().unwrap_or(0.0).total_cmp(&a[2].as_f64().unwrap_or(0.0))).then(text(a, 3).cmp(&text(b, 3)))
            });
            assert_eq!(rows, by_rule, "{id} transitions by state, event, priority (highest first), target");
            assert_eq!(sorted_canonical(&rows), sorted_canonical(&list(&m["transitions"]).iter().map(row).collect::<Vec<_>>()), "{id} keeps every transition and guard");
            let nodes: Vec<String> = list(&machine["nodes"]).iter().map(|n| n["capsule"].as_str().unwrap().to_string()).collect();
            let owned: Vec<String> = w.capsules.iter().filter(|(_, c)| c["home"]["capsule"] == **id).map(|(i, _)| i.clone()).collect();
            assert_eq!(nodes, owned, "{id} keeps every owned capsule, in order");
            for s in machine["states"].as_object().unwrap().values() {
                for a in list(&s["entry"]).iter().chain(list(&s["exit"])) {
                    assert!(nodes.iter().any(|n| a["capsule"] == *n), "{id} action {} is owned", a["capsule"]);
                }
            }
            assert_eq!(wire_keys(&machine["wires"]), wire_keys(&w.capsules[id]["wires"]), "{id} keeps every wire");
        }
        // Every source points at a field that exists in the document it names.
        let sources = sources_resolve(&image, &w, name);
        assert!(sources > 0);
        for (id, entry) in image["capsules"].as_object().unwrap() {
            for p in list(&entry["family"]["provides"]) {
                let p = p.as_str().unwrap();
                assert_eq!(at(entry, p), at(&w.capsules[entry["family"]["of"]["capsule"].as_str().unwrap()], p), "{id} takes {p} from its family");
            }
        }
    }
}
fn sources_resolve(image: &Value, w: &World, name: &str) -> usize {
    let catalogue = |which: &str| w.docs.iter().map(|(_, d)| d).find(|d| d["schema"] == if which == "core" { "capsuleer/core@1" } else { "capsuleer/setting-catalogue@1" });
    let mut count = 0;
    let mut pending = vec![(image, name.to_string())];
    while let Some((node, at_path)) = pending.pop() {
        match node {
            Value::Array(a) => pending.extend(a.iter().enumerate().map(|(i, n)| (n, format!("{at_path}[{i}]")))),
            Value::Object(o) => {
                if let Some(src) = o.get("source").filter(|s| s.get("path").is_some()) {
                    let path = src["path"].as_str().unwrap();
                    let found = if let Some(c) = src["capsule"].as_str() {
                        w.capsules.get(c).and_then(|d| at(d, path))
                    } else if let Some(t) = src["type"].as_str() {
                        w.types.get(t).and_then(|d| at_named(d, path))
                    } else if let Some(c) = src["catalogue"].as_str() {
                        catalogue(c).and_then(|d| at_named(d, path))
                    } else if let Some(p) = src["package"].as_str() {
                        w.docs.iter().map(|(_, d)| d).find(|d| d["schema"] == "capsuleer/package@1" && d["name"] == p).and_then(|d| at_named(d, path))
                    } else {
                        w.docs.iter().map(|(_, d)| d).filter(|d| d["schema"] == "capsuleer/text@1" && d["locale"] == src["text"]).find_map(|d| at(d, path))
                    };
                    assert!(found.is_some(), "{at_path}: source {} does not exist in the world", canonical(src));
                    count += 1;
                }
                pending.extend(o.iter().filter(|(k, _)| *k != "source").map(|(k, v)| (v, format!("{at_path}.{k}"))));
            }
            _ => {}
        }
    }
    count
}

#[test]
fn deletion_probes_observe_only_listed_residual_references() {
    // Strings equal to capsule ids only select candidates; the compiler's change-set check decides which are references.
    let refs = schema_set().docs[IMAGE]["$defs"]["ResidualReferences"]["const"].clone();
    let mut observed = 0;
    for (_, examples) in WORLDS {
        let docs = world(examples);
        let w = world_of(&docs);
        let mut candidates: BTreeMap<String, Vec<(String, String, bool)>> = BTreeMap::new();
        for (id, c) in &w.capsules {
            let o = effective_op(&w, c);
            for (param, target) in o.as_object().into_iter().flatten() {
                if let Some(t) = target.as_str().filter(|t| w.capsules.contains_key(*t)) {
                    let covered = list(&refs["op_params"]).iter().any(|r| r["param"] == **param && list(&r["ops"]).contains(&o["name"]));
                    candidates.entry(t.into()).or_default().push((id.clone(), format!("logic.op.{param}"), covered));
                }
            }
            for (i, b) in list(&c["bindings"]).iter().enumerate() {
                if let Some(t) = b["source"]["ref"].as_str().filter(|t| w.capsules.contains_key(*t)) {
                    let covered = list(&refs["binding_kinds"]).contains(&b["source"]["kind"]);
                    candidates.entry(t.into()).or_default().push((id.clone(), format!("bindings[{i}].source.ref"), covered));
                }
            }
        }
        let mut session = session(&docs);
        for (target, uses) in candidates {
            let probe = json!({"schema":"capsuleer/change-set@1","id":"image.reference_probe","made_by":{"kind":"person","id":"probe"},
                "intent":"Check residual reference coverage through deletion.","base_world_revision":0,"check_only":true,"put":[],
                "delete":[{"id":target,"revision":w.capsules[&target]["revision"]}],"text":{}});
            let report = session.check_documents(&[("reference-probe", &probe.to_string())], 0);
            for (capsule, path, covered) in uses {
                let message = format!("capsule {target} is still used by {capsule} at {path}");
                if report.refusals.iter().any(|d| d.message == message) {
                    assert!(covered, "ResidualReferences covers {capsule}.{path}, which deletion counts");
                    observed += 1;
                }
            }
        }
    }
    assert!(observed > 0, "deletion probes observe actual residual references");
}

/// The schema set with each named file's JSON edited.
fn edited_schemas(edits: &[(&str, &dyn Fn(&mut Value))], added: &[(&str, Value)]) -> (Vec<(String, String)>, String) {
    let (set, index) = schemas();
    let mut set: Vec<(String, String)> = set
        .into_iter()
        .map(|(n, t)| match edits.iter().find(|(f, _)| *f == n) {
            Some((_, edit)) => {
                let mut v: Value = serde_json::from_str(&t).unwrap();
                edit(&mut v);
                (n, v.to_string())
            }
            None => (n, t),
        })
        .collect();
    let mut index: Value = serde_json::from_str(&index).unwrap();
    for (file, doc) in added {
        set.push((file.to_string(), doc.to_string()));
        let mut entry = list(&index["schemas"])[0].clone();
        for (k, v) in entry.as_object_mut().unwrap() {
            if k == "$id" { *v = doc["$id"].clone(); } else if k == "file" { *v = json!(file); }
        }
        index["schemas"].as_array_mut().unwrap().push(entry);
    }
    (set, index.to_string())
}
fn digest(set: &(Vec<(String, String)>, String), docs: &[(String, Value)]) -> Value {
    let bytes = session_with(set, docs).emit_documents(&[], 0).unwrap_or_else(|r| panic!("{:?}", reasons(&r)));
    serde_json::from_slice::<Value>(&bytes).unwrap()["built_against"]["schema_index"].clone()
}
/// A schema whose definition now refers to the next major version of itself, which holds the old content.
fn bumped(file: &'static str, id: &'static str, pointer: &'static str) -> ((&'static str, Box<dyn Fn(&mut Value)>), (&'static str, Value)) {
    let mut next: Value = serde_json::from_str(&std::fs::read_to_string(root().join("schemas").join(file)).unwrap()).unwrap();
    let next_id = id.replace(":1", ":2");
    next["$id"] = json!(next_id);
    let next_file: &'static str = Box::leak(file.replace(".schema.json", "-2.schema.json").into_boxed_str());
    let reference = format!("{next_id}#{pointer}");
    let edit = move |v: &mut Value| *v.pointer_mut(pointer).unwrap() = json!({"$ref": reference.clone()});
    ((file, Box::new(edit)), (next_file, next))
}
fn with_menu_items(docs: &mut [(String, Value)], items: &Value) {
    let core = docs.iter_mut().find(|(_, d)| d["schema"] == "capsuleer/core@1").unwrap();
    let menu = core.1["capsules"].as_array_mut().unwrap().iter_mut().find(|c| c["id"] == "menus.default").unwrap();
    menu["values"] = json!({"content.menu.items": items});
}

#[test]
fn the_schema_index_follows_the_schemas_an_image_uses() {
    let plain = world(files("damp-and-loop.json"));
    let base = schemas();
    let original = digest(&base, &plain);
    // menus.default also carries its own items here (the examples take the catalogue's), so the image has a menu value.
    let items = json!({"items": [{"kind": "action", "action": "settings"}, {"kind": "action", "action": "help"}]});
    assert_eq!(schema_errors(&schema_set(), "urn:capsuleer:menu:1", "/$defs/Menu", &items, "items"), Vec::<String>::new(), "the menu value is a valid menu");
    let mut menu_world = plain.clone();
    with_menu_items(&mut menu_world, &items);
    let with_menu = digest(&base, &menu_world);
    assert_ne!(with_menu, original, "a menu value adds the menu schema");
    // Adding a schema the image doesn't use leaves schema_index unchanged.
    let unused = json!({"$id": "urn:capsuleer:unused-example:1", "$schema": "https://json-schema.org/draft/2020-12/schema", "type": "object"});
    assert_eq!(digest(&edited_schemas(&[], &[("unused-example.schema.json", unused)]), &menu_world), with_menu, "adding a schema the image does not use leaves schema_index unchanged");
    // A new major version of a schema the image uses, reached through $ref, changes it.
    let ((file, edit), added) = bumped("capsule.schema.json", CAPSULE, "/properties/logic");
    assert_ne!(digest(&edited_schemas(&[(file, &*edit)], &[added]), &menu_world), with_menu, "a new major version of a schema the image uses changes it");
    // A new major version of the menu schema changes the digest of an image with a menu value, and leaves one without.
    let ((file, edit), added) = bumped("menu.schema.json", "urn:capsuleer:menu:1", "/$defs/Menu");
    let menu_bump = edited_schemas(&[(file, &*edit)], &[added]);
    assert_ne!(digest(&menu_bump, &menu_world), with_menu, "a new major version of the menu schema changes the digest of an image with a menu value");
    assert_eq!(digest(&menu_bump, &plain), original, "and leaves an image without one unchanged");
    // Every world carries keymaps.default's bindings, so a new keymap schema changes them all.
    let ((file, edit), added) = bumped("keymap.schema.json", "urn:capsuleer:keymap:1", "/$defs/Keymap");
    assert_ne!(digest(&edited_schemas(&[(file, &*edit)], &[added]), &plain), original, "a new major version of the keymap schema changes the digest of an image with a keymap value");
    // Record data shaped like a type declaration is data: a state field whose record holds a text-only
    // {value_type: {kind: menu}, value: ...} adds no menu dependency, so a new menu schema leaves the digest alone.
    let mut shaped = plain.clone();
    let text = json!({"kind": "text", "max_bytes": 64, "format": "plain"});
    capsule_mut(&mut shaped, "monitor.damp.gate")["state_fields"] = json!({"note": {"lifetime": "session", "audience": "local",
        "value_type": {"kind": "object", "fields": {"value_type": {"kind": "object", "fields": {"kind": text}}, "value": text}},
        "default": {"value_type": {"kind": "menu"}, "value": "ordinary data"}}});
    assert_eq!(digest(&menu_bump, &shaped), digest(&base, &shaped), "a record holding menu-shaped text adds no menu dependency");
}

#[test]
fn a_style_value_is_checked_against_the_design_schema() {
    // app-image.test.mjs's KIND_SCHEMAS (ticket 2685): a style value depends on the design schema, as keymap and menu
    // values depend on theirs, so a new major version of it changes the digest of an image with one.
    let plain = world(files("damp-and-loop.json"));
    let mut styled = plain.clone();
    capsule_mut(&mut styled, "monitor.damp")["values"]["design.parts"] = json!({"head": {"base": {"background": {"token": "surface"}}}});
    let base = schemas();
    let ((file, edit), added) = bumped("design.schema.json", "urn:capsuleer:design:1", "/$defs/PartStyle");
    let design_bump = edited_schemas(&[(file, &*edit)], &[added]);
    assert_ne!(digest(&design_bump, &styled), digest(&base, &styled), "a new major version of the design schema changes the digest of an image with a style value");
}

#[test]
fn missing_or_malformed_execution_metadata_is_refused() {
    let set = schema_set();
    let edits: [&dyn Fn(&mut Value); 4] = [
        &|c| { c.as_object_mut().unwrap().remove("execution"); },
        &|c| { c["execution"]["op"].as_object_mut().unwrap().remove("max_effects"); },
        &|c| c["execution"]["op"]["max_effects"] = json!(-1),
        &|c| { c["execution"].as_object_mut().unwrap().remove("source"); },
    ];
    for edit in edits {
        let mut image = committed("alerts-and-errors.json").1;
        edit(&mut image["capsules"]["alerts.on_alert"]);
        assert!(!image_errors(&set, &image).is_empty(), "missing or malformed execution metadata is refused");
    }
}

#[test]
fn count_and_find_first_pin_their_component() {
    // PR 783 review: capc refuses deleting the component a count or find_first runs, so the image pins it as it does
    // for map and filter.
    let image = compiled(&world(&["compute-ops"]));
    for id in ["computeops.p.count", "computeops.p.find_first"] {
        assert_eq!(image["capsules"][id]["pins"]["/declaration/logic/op/component"]["capsule"], "computeops.positive", "{id} pins its component");
    }
}

#[test]
fn residual_references_need_pins_by_declared_type() {
    // Each case edits a committed image's declaration, as app-image.test.mjs does, and its pins are checked against
    // that edited declaration: refused without the pin, accepted once pinned.
    let pins = |image: &Value, base: &str| {
        let docs = world(files(base));
        pin_errors(image, &docs, &compiled(&docs))
    };
    // Text that happens to equal a capsule id is prose, not a reference, and needs no pin.
    let mut prose = committed("alerts-and-errors.json").1;
    prose["capsules"]["alerts.on_alert.one"]["declaration"]["text"]["description"] = json!("errorcases.uncaught.wait");
    assert_eq!(pins(&prose, "alerts-and-errors.json"), Vec::<String>::new(), "a description equal to a capsule id needs no pin");
    let damp = "damp-and-loop.json";
    // A setting value typed as a ref to capsule needs a pin.
    let mut typed = committed(damp).1;
    typed["capsules"]["monitor.damp.gate"]["declaration"]["values"] = json!({"interaction.menu": "menus.default"});
    assert_eq!(pins(&typed, damp), ["monitor.damp.gate: /declaration/values/interaction.menu names menus.default but has no pin"], "a setting value typed as a ref to capsule needs a pin");
    typed["capsules"]["monitor.damp.gate"]["pins"] = json!({"/declaration/values/interaction.menu": {"capsule": "menus.default", "revision": 1}});
    assert_eq!(pins(&typed, damp), Vec::<String>::new(), "and passes once pinned");
    // A keymap target that sets a setting carries a value of that setting's type, so setting interaction.menu names a
    // capsule; a text setting set to a capsule-id-shaped string doesn't.
    let mut keymap = committed(damp).1;
    keymap["capsules"]["monitor.damp.gate"]["declaration"]["state_fields"] = json!({"keys": {"lifetime": "session", "audience": "local", "value_type": {"kind": "keymap"}, "default": {"bindings": [
        {"scope": "focused", "trigger": {"kind": "chord", "chord": {"key": "m"}}, "target": {"kind": "setting", "setting": "interaction.menu", "do": "set", "value": "menus.default"}},
        {"scope": "focused", "trigger": {"kind": "chord", "chord": {"key": "n"}}, "target": {"kind": "setting", "setting": "text.name", "do": "set", "value": "menus.default"}}]}}});
    let set = "/declaration/state_fields/keys/default/bindings/0/target/value";
    assert_eq!(pins(&keymap, damp), [format!("monitor.damp.gate: {set} names menus.default but has no pin")], "a keymap target setting a capsule-typed setting needs a pin; one setting text does not");
    keymap["capsules"]["monitor.damp.gate"]["pins"] = json!({set: {"capsule": "menus.default", "revision": 1}});
    assert_eq!(pins(&keymap, damp), Vec::<String>::new(), "and passes once pinned");
    // A reference nested in a list of records is found by the record field's type; a text field beside it is not.
    let mut nested = committed(damp).1;
    nested["capsules"]["monitor.damp.gate"]["declaration"]["state_fields"] = json!({"links": {"lifetime": "session", "audience": "local", "value_type": {"kind": "list", "max_items": 4, "item": {"kind": "object", "fields": {
        "target": {"kind": "ref", "to": "capsule"}, "note": {"kind": "text", "max_bytes": 64, "format": "plain"}}}}, "default": [{"target": "menus.default", "note": "menus.default"}]}});
    let item = "/declaration/state_fields/links/default/0/target";
    assert_eq!(pins(&nested, damp), [format!("monitor.damp.gate: {item} names menus.default but has no pin")], "a capsule ref inside a record inside a list needs a pin");
    nested["capsules"]["monitor.damp.gate"]["pins"] = json!({item: {"capsule": "menus.default", "revision": 1}});
    assert_eq!(pins(&nested, damp), Vec::<String>::new(), "and passes once pinned");
}

#[test]
fn each_refused_image_fails_for_its_stated_reason() {
    let refused = json_in("examples/app-image/invalid");
    assert!(refused.len() >= 5, "refused images exist");
    let set = schema_set();
    let mut worlds: BTreeMap<String, (Vec<(String, Value)>, Value)> = BTreeMap::new();
    let mut wrong = vec![];
    for name in refused {
        let spec = read(format!("examples/app-image/invalid/{name}"));
        let base = spec["base"].as_str().unwrap();
        let (docs, compiled) = &*worlds.entry(base.into()).or_insert_with(|| {
            let docs = world(files(base));
            let compiled = compiled(&docs);
            (docs, compiled)
        });
        // For unions without a unique discriminator, capc retains S_ALTERNATIVE;
        // ask the branch directly for the reference checker's closest reason.
        let refusals = |image: &Value| {
            let mut errs = [image_errors(&set, image), pin_errors(image, docs, compiled)].concat();
            for (pointer, definition) in UNIONS {
                // The checker's path: a field after a dot, a position in brackets.
                let label = steps(pointer).iter().fold("$".to_string(), |at, step| match step.parse::<usize>() {
                    Ok(i) => format!("{at}[{i}]"),
                    Err(_) => format!("{at}.{step}"),
                });
                if errs.iter().any(|e| *e == format!("{label}: matches 0 of oneOf")) {
                    errs.extend(closest_errors(&set, IMAGE, definition, at(image, pointer).unwrap(), &label));
                }
            }
            errs
        };
        let expect = rust_reason(&name, spec["expect"].as_str().unwrap());
        // The reason comes from the stated changes: the unedited image isn't refused with it.
        let unedited = committed(base).1;
        assert!(!refusals(&unedited).iter().any(|e| e.contains(&expect)), "{name}: the unedited {base} is already refused with {expect:?}");
        let mut copy = unedited;
        apply(&mut copy, &spec["changes"]);
        let errs = refusals(&copy);
        if name == "locked-own-value.json" {
            assert!(errs.iter().any(|e| e.ends_with("layers.own: unknown field value")),
                "the locked branch also refuses the own value: {errs:?}");
        }
        if !errs.iter().any(|e| e.contains(&expect)) {
            wrong.push(format!("{name} is refused with {expect:?}; got {errs:?}"));
        }
        // Ticket 1606 (app-image.test.mjs's ONE_OF_REASONS, ticket 2685): the reason each refused image's oneOf miss
        // names. policy "locked" picks the locked branch, so locked-own-value's reason is its own layer, not the off
        // branch's unknown layers; the other misses have no unique discriminator and keep their closest branch's reason.
        let (reason, not) = match name.as_str() {
            "locked-own-value.json" => (Some(".capsules.menus.default.settings.appearance.show_title.layers.own: missing \"closed\""),
                Some(".capsules.menus.default.settings.appearance.show_title: unknown field layers")),
            "positional-catalogue-source.json" => (Some(".capsules.loopboth.script.each.ports[0].source.path: does not match"), None),
            "setting-missing-layer.json" => (Some(".capsules.menus.default.settings.appearance.show_title.layers: missing \"personal\""), None),
            _ => (None, None),
        };
        if errs.iter().any(|e| e.contains(" of oneOf")) {
            assert!(reason.is_some(), "{name}: its oneOf miss's reason is listed: {errs:?}");
        }
        if let Some(reason) = reason {
            assert!(errs.iter().any(|e| e.contains(reason)), "{name} names {reason:?}; got {errs:?}");
        }
        if let Some(not) = not {
            assert!(!errs.iter().any(|e| e.contains(not)), "{name} doesn't name {not:?}; got {errs:?}");
        }
        if spec.get("fix").is_some() {
            apply(&mut copy, &spec["fix"]);
            assert_eq!(refusals(&copy), Vec::<String>::new(), "{name} passes once fixed");
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}
/// Unions a refused image's change can fail, by the pointer to the value and its definition in the image schema.
const UNIONS: [(&str, &str); 2] = [("/capsules/menus.default/settings/appearance.show_title", "/$defs/Setting"),
    ("/capsules/loopboth.script.each/ports/0/source", "/$defs/Source")];
/// A refused image's stated reason, as the compiler's schema checker words it.
fn rust_reason(name: &str, expect: &str) -> String {
    match name {
        // The checker names the pattern a value fails, not the value.
        "renderer-id-shape.json" => "capsules.monitor.damp.renderer: does not match".into(),
        "package-unit-scale.json" => "units.acme-lux.scale: does not match".into(),
        // The closest branch's failure, as the compiler's checker gives it for that branch.
        "setting-missing-layer.json" => "capsules.menus.default.settings.appearance.show_title.layers: missing \"personal\"".into(),
        // Ticket 1584: policy=locked identifies the branch; both of its own-layer errors survive.
        "locked-own-value.json" => "settings.appearance.show_title.layers.own: missing \"closed\"".into(),
        _ => expect.replace("matches none of", "matches 0 of"),
    }
}

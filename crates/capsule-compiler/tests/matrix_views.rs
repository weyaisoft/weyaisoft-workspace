// trace: ARC-0023 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0028 REQ-0050 TST-0035
// trace: REQ-0047 TST-0032
//! matrix.test.mjs, ported: the capability matrix capc generates is deterministic and complete, lists every receiver
//! the checker gives an event to, pairs only what the checker accepts, keeps probes' dependencies, follows schema
//! changes, and fails for contract errors but not for discovery gaps. Worlds a test edits are given to the compiler
//! as documents; each probe is a world the compiler checks.
mod support;
use capsule_compiler::Matrix;
use serde_json::{json, Value};
use std::sync::OnceLock;
use support::*;

fn matrix_of(docs: &[(String, Value)]) -> Result<Matrix, Vec<String>> {
    session(docs).matrix(vec![]).map_err(|r| reasons(&r))
}
fn file(m: &Matrix, name: &str) -> Value {
    serde_json::from_str(&m.files.iter().find(|(n, _)| *n == name).unwrap().1).unwrap()
}
/// A committed matrix file. generation_is_deterministic_and_complete (and tests/matrix.rs through capc) shows each is
/// byte for byte what the compiler generates, so the read-only checks read them rather than generating again.
fn committed(name: &str) -> Value {
    read(format!("matrix/{name}"))
}
/// The compiler's image of the corpus: each capsule's resolved ports.
fn image() -> &'static Value {
    static IMAGE: OnceLock<Value> = OnceLock::new();
    IMAGE.get_or_init(|| serde_json::from_slice(&emit(&corpus()).expect("the corpus emits")).unwrap())
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn ids(rows: &Value, key: &str) -> Vec<String> {
    let mut out: Vec<String> = list(rows).iter().map(|r| r[key].as_str().unwrap().to_string()).collect();
    out.sort();
    out
}
fn declared(docs: &[(String, Value)], field: &str, key: &str) -> Vec<String> {
    // A change set's types (ticket 2583) are a revision it would write, not a declaration in the world.
    let mut out: Vec<String> = docs
        .iter()
        .filter(|(_, d)| d["schema"] != "capsuleer/change-set@1")
        .flat_map(|(_, d)| list(&d[field]).iter().chain(if field == "types" && d["schema"] == "capsuleer/capsule-type@1" { Some(d) } else { None }))
        .map(|t| t[key].as_str().unwrap().to_string())
        .collect();
    out.sort();
    out
}
fn receivers(drives: &Value) -> Value {
    Value::Object(list(&drives["events"]).iter().map(|e| (e["id"].as_str().unwrap().to_string(), e["receivers"].clone())).collect())
}
fn has(list_of: &Value, id: &str) -> bool {
    list(list_of).iter().any(|x| x == id)
}
/// The probe capsules' verdict in the corpus world, each refusal as `code capsule path: message`.
fn probe(capsules: &[Value]) -> Vec<String> {
    // One session for every probe of the corpus world, so its baseline is read and shape-checked once.
    static SESSION: OnceLock<std::sync::Mutex<capsule_compiler::Session>> = OnceLock::new();
    let texts: Vec<(String, String)> = capsules.iter().enumerate().map(|(i, c)| (format!("matrix probe {i}"), c.to_string())).collect();
    let inputs: Vec<(&str, &str)> = texts.iter().map(|(n, t)| (n.as_str(), t.as_str())).collect();
    let session = SESSION.get_or_init(|| std::sync::Mutex::new(session(&corpus())));
    reasons(&session.lock().unwrap_or_else(|e| e.into_inner()).check_documents(&inputs, 0))
}
fn effective_op<'a>(docs: &'a [(String, Value)], c: &'a Value) -> Value {
    if c["logic"]["op"].is_object() {
        return c["logic"]["op"].clone();
    }
    let t = docs.iter().flat_map(|(_, d)| list(&d["types"])).find(|t| t["id"] == c["type"]["id"]);
    t.and_then(|t| t["logic"]["op"].as_str()).map_or(Value::Null, |n| json!({"name": n}))
}

#[test]
fn generation_is_deterministic_and_complete() {
    // capc matrix's run in tests/matrix.rs and this one give the committed bytes, so two generations agree.
    let docs = corpus();
    let m = &capsule_compiler::matrix(&capsule_compiler::Options::default()).map_err(|r| reasons(&r)).unwrap();
    for (name, text) in &m.files {
        assert_eq!(text, &std::fs::read_to_string(root().join("matrix").join(name)).unwrap(), "deterministic {name}");
    }
    assert_eq!(ids(&file(m, "types.json")["types"], "id"), declared(&docs, "types", "id"));
    let drives = file(m, "drives.json");
    assert_eq!(ids(&drives["events"], "id"), declared(&docs, "events", "id"));
    assert_eq!(ids(&drives["ops"], "name"), declared(&docs, "ops", "name"));
    assert_eq!(ids(&drives["effects"], "id"), declared(&docs, "effects", "id"));
    assert_eq!(file(m, "report.json")["unwitnessed_ops"], json!([]));
    // Goal 16 (REQ-0050): each type's actions are the ones every capsule of that type lists as its capabilities, but
    // press (BRN-0135), which a drawn type lists and a capsule only when a script's button trigger names it.
    let types = file(m, "types.json");
    let actions = |ty: &str| list(&types["types"]).iter().find(|row| row["id"] == ty).map(|row| row["actions_accepted"].clone());
    let unpressed = |actions: &Value| json!(list(actions).iter().filter(|a| *a != "press").collect::<Vec<_>>());
    let mut checked = std::collections::BTreeSet::new();
    for (id, capsule) in image()["capsules"].as_object().unwrap() {
        let ty = capsule["declaration"]["type"]["id"].as_str().unwrap();
        let row = actions(ty).unwrap_or_else(|| panic!("no matrix row for {ty}"));
        assert_eq!(unpressed(&row), unpressed(&capsule["capabilities"]), "{id}, a {ty}");
        if list(&capsule["capabilities"]).iter().any(|a| a == "press") {
            assert!(list(&row).iter().any(|a| a == "press"), "{id}, a {ty}, takes a press its type doesn't list");
        }
        checked.insert(capsule["capabilities"].to_string());
    }
    assert!(checked.contains(&json!(["focus", "hide", "move", "rename", "reset", "set", "show"]).to_string()), "{checked:?}");
    // --check passes on the saved matrix and rejects stale bytes.
    let dir = scratch("stale");
    save(m, &dir);
    assert_eq!(status(m, &dir), Vec::<String>::new());
    assert_eq!(std::fs::read_to_string(dir.join("types.json")).unwrap(), m.files[0].1);
    std::fs::write(dir.join("types.json"), "{}\n").unwrap();
    assert_eq!(status(m, &dir), ["matrix differs: types.json; run capc matrix"], "--check rejects stale bytes");
    std::fs::remove_dir_all(&dir).unwrap();
}
fn scratch(name: &str) -> std::path::PathBuf {
    let dir = root().join("../target").join(format!("matrix-views-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn every_op_form_the_checker_feeds_an_event_receives_it() {
    let docs = corpus();
    let receivers = receivers(&committed("drives.json"));
    let capsule = |id: &str| docs.iter().flat_map(|(_, d)| list(&d["capsules"]).iter().chain(Some(d).filter(|d| d["schema"] == "capsuleer/capsule@1"))).find(|c| c["id"] == id).unwrap().clone();
    for (id, form, event) in [
        ("lifetimes.watch_event.start", json!({"name": "trigger", "on": "event"}), "lifetimes.input"),
        ("lifetimes.watch_button.start", json!({"name": "trigger", "on": "button"}), "gesture.press"),
        ("lifetimes.watch_variable.start", json!({"name": "trigger", "on": "change", "source": "variable"}), "state.changed"),
        ("lifetimes.watch_state.start", json!({"name": "trigger", "on": "change", "source": "state"}), "state.changed"),
        ("lifetimes.run.wait", json!({"name": "wait"}), "lifetimes.input"),
        ("lifetimes.run.debounce", json!({"name": "debounce"}), "lifetimes.input"),
        ("lifetimes.run.throttle", json!({"name": "throttle"}), "lifetimes.input"),
    ] {
        let c = capsule(id);
        let op = effective_op(&docs, &c);
        for (k, v) in form.as_object().unwrap() {
            assert_eq!(&op[k], v, "{id} keeps its {k}");
        }
        assert!(has(&receivers[event], id), "{id} receives {event}");
    }
    assert_eq!(effective_op(&docs, &capsule("lifetimes.run.emit"))["name"], "emit");
    assert!(!has(&receivers["lifetimes.finished"], "lifetimes.run.emit"), "emit raises its event rather than receiving it");
    let gaps: Vec<Value> = list(&committed("report.json")["discovery_gaps"]).to_vec();
    assert!(!gaps.iter().any(|g| g["id"] == "state.changed"), "state.changed has receivers");
    // A state machine receives exactly the events its transitions name; an event nothing receives stays a gap.
    let machines: Vec<Value> = docs.iter().flat_map(|(_, d)| list(&d["capsules"]).iter().chain(Some(d).filter(|d| d["schema"] == "capsuleer/capsule@1"))).filter(|c| effective_op(&docs, c)["name"] == "state_machine").cloned().collect();
    assert!(!machines.is_empty(), "the examples include state machines");
    for m in &machines {
        // A timed transition (after_ms, core 27) names no event; the host wakes the machine for it.
        let mut named: Vec<String> = list(&m["machine"]["transitions"]).iter().filter_map(|t| t["event"].as_str()).map(str::to_string).collect();
        named.sort();
        named.dedup();
        let mut heard: Vec<String> = receivers.as_object().unwrap().iter().filter(|(_, r)| has(r, m["id"].as_str().unwrap())).map(|(e, _)| e.clone()).collect();
        heard.sort();
        assert_eq!(heard, named, "{} receives exactly its transitions' events", m["id"]);
    }
    // Ticket 2529: the pop-out machine pops out and docks on the menu's entries; a long press opens the menu instead.
    assert!(has(&receivers["gesture.drag"], "casmachines.drag") && has(&receivers["menu.pop_out"], "casmachines.popout")
        && has(&receivers["menu.dock"], "casmachines.popout"));
    let without: Vec<&Value> = gaps.iter().filter(|g| g["kind"] == "event_without_receiver").map(|g| &g["id"]).collect();
    for id in ["gesture.drag", "menu.pop_out", "menu.dock"] {
        assert!(!without.contains(&&json!(id)), "{id} is no longer a gap");
    }
    assert!(!has(&receivers["gesture.long_press"], "casmachines.popout"), "no machine pops out on a long press");
    // Core 27 (PR 777): the work machine resumes its task with deep history on a long press, so it is no longer a gap.
    assert!(has(&receivers["gesture.long_press"], "casmachines.work") && !without.contains(&&json!("gesture.long_press")),
        "the work machine receives gesture.long_press");
    assert_eq!(receivers["gesture.resize"], json!([]), "no machine or script listens for gesture.resize");
    assert!(without.contains(&&json!("gesture.resize")), "an event nothing receives stays a gap");
}

/// The corpus with an extra menu capsule that the panel type's interaction.menu default names: type defaults may depend
/// on additional capsules, including those capsules' own references.
fn with_extra_menu(docs: &mut Vec<(String, Value)>) {
    let mut menu = capsule_mut(docs, "menus.default").clone();
    menu["id"] = json!("matrix_probe.extra_menu");
    menu["schema"] = json!("capsuleer/capsule@1");
    docs.push(("extra-menu".into(), menu));
    type_mut(docs, "panel")["defaults"]["interaction.menu"] = json!("matrix_probe.extra_menu");
}
#[test]
fn a_type_with_every_setting_off_accepts_no_action() {
    // Every catalogued type leaves some setting on, so a planted type with all of them off shows the other side.
    let mut docs = corpus();
    let mut closed = type_mut(&mut docs, "text").clone();
    closed["id"] = json!("matrix_closed");
    closed["policy"] = json!({"*": "off"});
    core_mut(&mut docs)["types"].as_array_mut().unwrap().push(closed);
    let types = file(&matrix_of(&docs).unwrap(), "types.json");
    let actions = |ty: &str| list(&types["types"]).iter().find(|row| row["id"] == ty).unwrap()["actions_accepted"].clone();
    // A drawn type still takes focus and press, which write no setting (BRN-0135).
    assert_eq!(actions("matrix_closed"), json!(["focus", "press"]));
    assert_eq!(actions("text"), json!(["focus", "hide", "move", "press", "rename", "reset", "set", "show"]));
}
/// A version-2 script type beside the catalogue's.
fn with_later_script(docs: &mut [(String, Value)]) {
    let mut later = type_mut(docs, "script").clone();
    later["id"] = json!("matrix_script_v2");
    later["version"] = json!(2);
    core_mut(docs)["types"].as_array_mut().unwrap().push(later);
}

#[test]
fn an_edited_world_lists_what_the_checker_accepts() {
    // Independent edits in one world, so one generation covers them: the drag machines' transitions (the corpus's and,
    // since goal 12, core's) move from gesture.drag to gesture.resize; a declared event nothing receives is added; the
    // panel type's menu default names an extra capsule; and a version-2 script type is added. None is a contract error.
    let mut docs = corpus();
    for id in ["casmachines.drag", "machines.drag"] {
        let drag = capsule_mut(&mut docs, id);
        let t = drag["machine"]["transitions"].as_array_mut().unwrap().iter_mut().find(|t| t["event"] == "gesture.drag").unwrap();
        t["event"] = json!("gesture.resize");
    }
    core_mut(&mut docs)["events"].as_array_mut().unwrap().push(json!({"id": "matrix.unused", "purpose": "A declared unused event.", "raised_by": ["logic"], "payload": []}));
    with_extra_menu(&mut docs);
    with_later_script(&mut docs);
    let probed = matrix_of(&docs).unwrap();
    let drives = file(&probed, "drives.json");
    let receivers = receivers(&drives);
    assert!(has(&receivers["gesture.resize"], "casmachines.drag"), "a transition on gesture.resize makes the machine its receiver");
    let gaps = file(&probed, "report.json")["discovery_gaps"].clone();
    assert!(receivers["gesture.drag"] == json!([]) && list(&gaps).iter().any(|g| g["id"] == "gesture.drag"), "with no transition on gesture.drag, it is a gap again");
    // Probes keep the menu default's dependencies: every event's producers and targets are as before, apart from the
    // version-2 script type, a type like any other (its renderer raises the renderer's events, and scripts hear them).
    let later = |v: &Value| Value::Array(list(v).iter().filter(|t| *t != "matrix_script_v2").cloned().collect());
    for original in list(&committed("drives.json")["events"]) {
        let now = list(&drives["events"]).iter().find(|e| e["id"] == original["id"]).unwrap();
        assert_eq!(later(&now["producer_types"]), original["producer_types"], "{} producers retain menu dependencies", original["id"]);
        assert_eq!(later(&now["script_types"]), original["script_types"], "{} targets retain menu dependencies", original["id"]);
    }
    let drag = list(&drives["events"]).iter().find(|e| e["id"] == "gesture.drag").unwrap();
    assert!(has(&drag["script_types"], "matrix_script_v2"), "an accepted version-2 event/script pairing is listed");
    // A discovery gap is reported without failing --check.
    assert_eq!(probed.contract_errors, Vec::<String>::new());
    assert!(list(&gaps).iter().any(|g| g["kind"] == "event_without_receiver" && g["id"] == "matrix.unused"));
    let dir = scratch("gap");
    save(&probed, &dir);
    assert_eq!(status(&probed, &dir), Vec::<String>::new(), "a discovery gap does not fail --check");
    std::fs::remove_dir_all(&dir).unwrap();
}

/// Two real capsules of the corpus, copied into a probe program and wired output to input.
fn wire_probe(source: &str, out: &str, target: &str, input: &str, change: Option<&dyn Fn(&mut Value)>) -> Vec<String> {
    let docs = corpus();
    let mut parent = probe_capsule(&docs, "program", "matrix_probe.graph", Some(json!({"name": "program"})), None);
    let copies: Vec<Value> = [source, target]
        .iter()
        .enumerate()
        .map(|(i, id)| {
            let mut c = capsule_mut(&mut docs.clone(), id).clone();
            c["id"] = json!(format!("matrix_probe.node{i}"));
            c["home"] = json!({"capsule": "matrix_probe.graph", "host": "nodes"});
            let ports = list(&image()["capsules"][*id]["ports"]);
            c["ports"] = ports.iter().map(|p| json!({"name": p["name"], "direction": p["direction"], "value_type": p["value_type"]})).collect();
            c["bindings"] = ports
                .iter()
                .filter(|p| p["direction"] == "in" && p["required"] == true && !(i == 1 && p["name"] == input))
                .map(|p| json!({"port": p["name"], "source": {"kind": "context", "ref": "matrix.input"}}))
                .collect();
            if c["schema"].is_null() {
                c["schema"] = json!("capsuleer/capsule@1");
            }
            c
        })
        .collect();
    let mut copies = copies;
    if let Some(change) = change {
        change(&mut copies[0]);
    }
    parent["wires"] = json!([{"from": {"capsule": "matrix_probe.node0", "port": out}, "to": {"capsule": "matrix_probe.node1", "port": input}}]);
    probe(&[parent, copies[0].clone(), copies[1].clone()])
}

#[test]
fn port_groups_pair_only_what_the_checker_accepts() {
    let groups = committed("drives.json")["port_groups"].clone();
    let listed = |from: &str, output: &str, to: &str, input: &str| {
        list(&groups).iter().any(|g| list(&g["outputs"]).iter().any(|p| p["op"] == from && p["port"] == output) && list(&g["inputs"]).iter().any(|p| p["op"] == to && p["port"] == input))
    };
    assert!(listed("not", "out", "not", "in"));
    assert!(listed("cycle", "out", "round", "value"));
    assert!(!listed("clock", "out", "not", "in"));
    // The samples use real capsules and wires, not just the comparator that groups them.
    assert_eq!(wire_probe("matrixports.not", "out", "matrixports.not", "in", None), Vec::<String>::new());
    assert_eq!(wire_probe("matrixports.cycle", "out", "matrixports.round", "value", None), Vec::<String>::new());
    let joins = |errs: Vec<String>| errs.iter().any(|e| e.contains("joins different value types or units"));
    assert!(joins(wire_probe("matrixports.clock", "out", "matrixports.not", "in", None)));
    let to_ms = |c: &mut Value| {
        c["logic"]["op"]["unit"] = json!("ms");
        c["ports"].as_array_mut().unwrap().iter_mut().find(|p| p["name"] == "out").unwrap()["value_type"]["unit"] = json!("ms");
    };
    assert!(joins(wire_probe("matrixports.cycle", "out", "matrixports.round", "value", Some(&to_ms))));
}

#[test]
fn containment_and_event_pairings_agree_with_the_checker() {
    let docs = corpus();
    let contains = committed("contains.json")["types"].clone();
    let containment = |parent: &str, host: &str, child: &str| {
        let p = probe_capsule(&docs, parent, "matrix_probe.parent", (parent == "program").then(|| json!({"name": "program"})), None);
        let c = probe_capsule(&docs, child, "matrix_probe.child", None, Some(json!({"capsule": "matrix_probe.parent", "host": host})));
        let row = list(&contains).iter().find(|t| t["type"] == parent).unwrap();
        let declared = list(&row["hosts"]).iter().find(|h| h["name"] == host).is_some_and(|h| has(&h["accepts"], child));
        (declared, probe(&[p, c]))
    };
    assert_eq!(containment("program", "nodes", "group"), (true, vec![]));
    let (declared, errs) = containment("program", "nodes", "table");
    assert!(!declared && errs.iter().any(|e| e.contains("does not accept type table")), "{errs:?}");
    let (declared, errs) = containment("program", "nodes", "app");
    assert!(!declared && errs.iter().any(|e| e.contains("has no home")), "{errs:?}");
    // A concrete event/trigger pairing also passes complete script checking; an unknown event doesn't.
    let event = list(&committed("drives.json")["events"]).iter().find(|e| e["id"] == "gesture.drag").unwrap().clone();
    assert!(has(&event["script_types"], "script"));
    let (script, trigger, end) = pairing(&docs, "script", "gesture.drag");
    assert_eq!(probe(&[script.clone(), trigger.clone(), end.clone()]), Vec::<String>::new());
    let mut absent = trigger;
    absent["logic"]["op"]["ref"] = json!("matrix.absent");
    assert!(probe(&[script, absent, end]).iter().any(|e| e.contains("unknown event matrix.absent")));
}
fn pairing(docs: &[(String, Value)], script_type: &str, event: &str) -> (Value, Value, Value) {
    let mut script = probe_capsule(docs, script_type, "matrix_probe.script", Some(json!({"name": "script", "max_effects": 0})), None);
    let home = json!({"capsule": "matrix_probe.script", "host": "steps"});
    // The drawn probe script raises the gesture it listens to (from, issue 584).
    let trigger = probe_capsule(docs, "step", "matrix_probe.trigger",
        Some(json!({"name": "trigger", "on": "event", "ref": event, "from": ["matrix_probe.script"]})), Some(home.clone()));
    let end = probe_capsule(docs, "step", "matrix_probe.end", Some(json!({"name": "return"})), Some(home));
    script["flow"] = json!([{"from": "matrix_probe.trigger", "exit": "next", "to": "matrix_probe.end"}]);
    (script, trigger, end)
}
fn core_mut(docs: &mut [(String, Value)]) -> &mut Value {
    &mut docs.iter_mut().find(|(_, d)| d["schema"] == "capsuleer/core@1").unwrap().1
}
fn type_mut<'a>(docs: &'a mut [(String, Value)], id: &str) -> &'a mut Value {
    core_mut(docs)["types"].as_array_mut().unwrap().iter_mut().find(|t| t["id"] == id).unwrap()
}

#[test]
fn edited_worlds_check_as_the_matrix_probes_need() {
    // The world with the menu default is valid; without the menu it names, its setup fails, and the matrix is refused
    // as such rather than read as unsupported pairings.
    let mut docs = corpus();
    with_extra_menu(&mut docs);
    assert_eq!(reasons(&check(&docs, &[])), Vec::<String>::new(), "the complete world with the menu default is valid");
    docs.retain(|(n, _)| n != "extra-menu");
    // The retired validate.mjs's generator threw "invalid matrix probe setup"; the compiler refuses the world before
    // probing, for the menu the type default names.
    let refused = matrix_of(&docs).err().expect("setup failures are not unsupported pairings");
    assert!(refused.iter().any(|e| e.contains("matrix_probe.extra_menu")), "refused for the missing menu: {refused:?}");
    // A version-2 script type pairs with an event as the catalogue's does.
    let mut docs = corpus();
    with_later_script(&mut docs);
    assert_eq!(reasons(&check(&docs, &[])), Vec::<String>::new());
    let (script, trigger, end) = pairing(&docs, "matrix_script_v2", "gesture.drag");
    assert_eq!(script["type"]["version"], 2);
    assert_eq!(reasons(&check(&docs, &[("s".into(), script), ("t".into(), trigger), ("e".into(), end)])), Vec::<String>::new());
}

/// What capc matrix --check reports for a matrix against a folder: its contract errors, then each file that differs.
fn status(m: &Matrix, dir: &std::path::Path) -> Vec<String> {
    [m.contract_errors.clone(), m.differences(dir)].concat()
}
fn save(m: &Matrix, dir: &std::path::Path) {
    for (name, text) in &m.files {
        std::fs::write(dir.join(name), text).unwrap();
    }
}

#[test]
fn a_schema_change_updates_the_matrix_and_a_contract_error_fails_check() {
    // One edited world (one generation): a type loses a form, and an action loses its help.
    let mut docs = corpus();
    type_mut(&mut docs, "control")["forms"].as_array_mut().unwrap().pop();
    core_mut(&mut docs)["effects"].as_array_mut().unwrap().iter_mut().find(|e| e["id"] == "notify").unwrap()["purpose"] = json!("  ");
    let changed = matrix_of(&docs).unwrap();
    assert_ne!(file(&changed, "types.json"), committed("types.json"), "schema change updates matrix");
    assert!(changed.contract_errors.iter().any(|e| e.contains("action notify has no help")));
    let dir = scratch("help");
    save(&changed, &dir);
    assert_eq!(status(&changed, &dir), changed.contract_errors, "--check rejects a contract error even when generated bytes agree");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn an_event_no_type_can_raise_is_a_contract_error() {
    let dir = scratch("orphan");
    let mut base = base();
    core_mut(&mut base)["events"].as_array_mut().unwrap().push(json!({"id": "matrix.orphan", "purpose": "An event with no permitted producer.", "raised_by": ["logic"], "payload": []}));
    // Keep the default machine references valid while this probe disables logic on their child types.
    let defaults = ["machines.bar_show", "machines.pop_out", "machines.drag", "machines.layout_switch"];
    let capsules = core_mut(&mut base)["capsules"].as_array_mut().unwrap();
    capsules.retain(|c| !defaults.contains(&c["home"]["capsule"].as_str().unwrap_or("")));
    for machine in capsules.iter_mut().filter(|c| defaults.contains(&c["id"].as_str().unwrap_or(""))) {
        for state in machine["machine"]["states"].as_array_mut().unwrap() { state["entry"] = json!([]); state["exit"] = json!([]); }
        let states = &machine["machine"]["states"];
        machine["machine"]["transitions"] = json!([{ "from": states[0]["name"], "to": states[1]["name"], "event": "gesture.press", "priority": 10 }]);
        machine.as_object_mut().unwrap().remove("wires");
    }
    for t in core_mut(&mut base)["types"].as_array_mut().unwrap() {
        if t.get("logic").is_none() {
            t["policy"]["logic.bypassed"] = json!("off");
        }
    }
    assert_eq!(reasons(&check(&base, &[])), Vec::<String>::new());
    let orphan = matrix_of(&base).unwrap();
    assert!(orphan.contract_errors.iter().any(|e| e.contains("event matrix.orphan has no type")), "{:?}", orphan.contract_errors);
    save(&orphan, &dir);
    assert_eq!(status(&orphan, &dir), orphan.contract_errors, "--check rejects it");
    std::fs::remove_dir_all(&dir).unwrap();
}

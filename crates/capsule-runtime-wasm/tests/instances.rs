// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0025
//! Ticket 1599 boundary tests: start_machine and machine_event take an optional `instance` string, and inspect reports
//! each machine's states by instance. On main both ops refuse the field as unknown (status 2), so every test that
//! sends it fails; the default-instance shape tests pass on main and guard it.
//!
//! The contract these tests read:
//! - `{op:"start_machine", session, machine, instance?, inputs?}` and `{op:"machine_event", session, machine,
//!   instance?, event, inputs?}`. A left-out instance is the machine's default instance, exactly today's request.
//!   A present instance must be a string; no other op takes one.
//! - A run's result is today's MachineRun JSON; a result for a named instance may add an `instance` field.
//! - inspect keeps `machines[id] = {state, variables}` for the default instance. Named instances are reported at
//!   `machines[id].instances[instance] = {state, variables}`; a machine with only named instances has no default
//!   `state`, and a machine with only its default instance has no `instances` key, so today's shape is unchanged.
use capsule_runtime::{Effect, Emit, Image, Inputs, MachineRun, Runtime, Session};
use capsule_runtime_wasm::call;
use serde_json::{json, Value as Json};
use std::collections::BTreeMap;

const AT: i64 = 1_793_059_200_000;
const BAR: &str = "casmachines.bar";
const VALUE: &str = "casmachines.bar.value";

fn request(v: Json) -> (u8, Json) {
    let (status, bytes) = call(&serde_json::to_vec(&v).unwrap());
    (status, serde_json::from_slice(&bytes).unwrap())
}
fn ok(v: Json) -> Json {
    let (status, result) = request(v);
    assert_eq!(status, 0, "{result}");
    result
}
fn refused(v: Json, status: u8) -> Json {
    let (got, result) = request(v);
    assert_eq!(got, status, "{result}");
    result
}
fn image_json() -> Json { serde_json::from_slice(include_bytes!("../../../app/cas-image.json")).unwrap() }
fn open() -> u64 { ok(json!({"op":"open","image":image_json(),"locale":"en-GB"}))["session"].as_u64().unwrap() }
fn inspect(id: u64) -> Json { ok(json!({"op":"inspect","session":id})) }
fn start(id: u64, instance: Option<&str>) -> Json {
    let mut v = json!({"op":"start_machine","session":id,"machine":BAR,"inputs":{"at":AT}});
    if let Some(instance) = instance { v["instance"] = json!(instance); }
    v
}
fn press(id: u64, instance: Option<&str>, allowed: bool) -> Json {
    let mut v = json!({"op":"machine_event","session":id,"machine":BAR,"event":"gesture.press",
        "inputs":{"at":AT,"ports":[["casmachines.bar.allowed","out",allowed]]}});
    if let Some(instance) = instance { v["instance"] = json!(instance); }
    v
}
fn outs(map: &BTreeMap<String, Runtime>) -> Json {
    Json::Object(map.iter().map(|(k, v)| (k.clone(), v.to_json())).collect())
}
fn effects(effects: &[Effect]) -> Json {
    json!(effects.iter().map(|e| json!({"step":e.step,"action":e.action,"handler":e.handler,
        "ports":outs(&e.ports),"moves_money":e.moves_money,"needs_approval":e.needs_approval,"compensation_of":e.compensation_of})).collect::<Vec<_>>())
}
fn emits(emits: &[Emit]) -> Json {
    json!(emits.iter().map(|e| json!({"capsule":e.capsule,"event":e.event,"payload":outs(&e.payload)})).collect::<Vec<_>>())
}
/// Today's MachineRun JSON, as abi.rs builds it from the native run, without the lasting values: those cover every
/// instance the session holds (tests/lifetimes.rs checks them per instance).
fn machine(run: &MachineRun) -> Json {
    json!({"machine":run.machine,"event":run.event,"state":run.state,"transitions":run.transitions,
        "actions":run.actions,"effects":effects(&run.effects),"emits":emits(&run.emits),
        "failure":run.failure.as_ref().map(Runtime::to_json),"variables":outs(&run.variables),"due":run.due})
}
/// A result without the session-wide lasting values.
fn bare(mut result: Json) -> Json {
    result.as_object_mut().unwrap().remove("lasting");
    result
}
/// A named instance's result, without the instance field it may add or the session-wide lasting values.
fn run(result: Json) -> Json {
    let mut result = bare(result);
    result.as_object_mut().unwrap().remove("instance");
    result
}

/// Done 1, 3 and 5: two instances of casmachines.bar toggle independently over the boundary, each run is the machine's
/// ordinary run (the native default instance's, step for step), and inspect reports each instance's state and locals.
#[test]
fn two_instances_toggle_independently_and_inspect_reports_each() {
    let id = open();
    let image = Image::load(&serde_json::to_vec(&image_json()).unwrap()).unwrap();
    let mut native = Session::new(&image, "en-GB");
    let expected = machine(&native.start_machine(BAR, &Inputs::new().at(AT)).unwrap());
    for instance in ["cas.bar.right", "cas.bar.bottom"] {
        assert_eq!(run(ok(start(id, Some(instance)))), expected, "{instance}");
    }
    let pressed = native.machine_event(BAR, "gesture.press",
        &Inputs::new().at(AT).json("casmachines.bar.allowed", "out", json!(true))).unwrap();
    assert_eq!(run(ok(press(id, Some("cas.bar.right"), true))), machine(&pressed));
    let saved = inspect(id);
    let instances = &saved["machines"][BAR]["instances"];
    assert_eq!(instances["cas.bar.right"]["state"], "visible", "{saved}");
    assert_eq!(instances["cas.bar.bottom"]["state"], "hidden", "{saved}");
    assert_eq!(instances["cas.bar.right"]["variables"][VALUE], json!({"state":"known","value":"visible"}));
    assert_eq!(instances["cas.bar.bottom"]["variables"][VALUE], json!({"state":"known","value":"hidden"}));
    assert!(saved["machines"][BAR].get("state").is_none(), "no default instance was started: {saved}");
    assert!(saved["shared"].get(VALUE).is_none(), "locals stay out of shared");
    ok(press(id, Some("cas.bar.bottom"), true));
    ok(press(id, Some("cas.bar.right"), true));
    let saved = inspect(id);
    assert_eq!(saved["machines"][BAR]["instances"]["cas.bar.right"]["state"], "hidden");
    assert_eq!(saved["machines"][BAR]["instances"]["cas.bar.bottom"]["state"], "visible");
}

/// Done 1 and 5: the same pair started twice, and an event to an instance that never started, are refusals (status 1,
/// R_MACHINE) that leave the session as it was.
#[test]
fn the_same_pair_twice_and_an_unstarted_instance_are_refused_as_data() {
    let id = open();
    ok(start(id, Some("cas.bar.right")));
    ok(press(id, Some("cas.bar.right"), true));
    let before = inspect(id);
    assert_eq!(refused(start(id, Some("cas.bar.right")), 1)["code"], "R_MACHINE");
    assert_eq!(refused(press(id, Some("cas.bar.left"), true), 1)["code"], "R_MACHINE");
    assert_eq!(refused(press(id, None, true), 1)["code"], "R_MACHINE", "the default instance never started");
    assert_eq!(inspect(id), before);
    ok(start(id, Some("cas.bar.left")));
    ok(start(id, None));
    assert_eq!(refused(start(id, None), 1)["code"], "R_MACHINE");
}

/// Done 2 and 3: the default instance keeps today's requests, results and inspect shape, including beside named
/// instances. Its assertions on a session with no named instance already hold on main and guard that shape.
#[test]
fn the_default_instance_keeps_todays_requests_results_and_inspect_shape() {
    let id = open();
    let image = Image::load(&serde_json::to_vec(&image_json()).unwrap()).unwrap();
    let mut native = Session::new(&image, "en-GB");
    assert_eq!(bare(ok(start(id, None))), machine(&native.start_machine(BAR, &Inputs::new().at(AT)).unwrap()));
    let pressed = native.machine_event(BAR, "gesture.press",
        &Inputs::new().at(AT).json("casmachines.bar.allowed", "out", json!(true))).unwrap();
    assert_eq!(bare(ok(press(id, None, true))), machine(&pressed), "a default-instance result has exactly today's fields");
    let alone = inspect(id);
    assert_eq!(alone["machines"][BAR], json!({"state":"visible","variables":outs(&pressed.variables),"due":null}), "today's shape");
    ok(start(id, Some("cas.bar.right")));
    let beside = inspect(id);
    assert_eq!(beside["machines"][BAR]["state"], "visible");
    assert_eq!(beside["machines"][BAR]["variables"], outs(&pressed.variables));
    assert_eq!(beside["machines"][BAR]["instances"]["cas.bar.right"]["state"], "hidden", "{beside}");
}

/// Edge: an instance must be a string, and only the two machine ops take one; malformed requests (status 2) change
/// nothing.
#[test]
fn instance_is_a_string_and_only_the_machine_ops_take_it() {
    let id = open();
    ok(start(id, Some("cas.bar.right")));
    let before = inspect(id);
    for instance in [json!(5), json!(true), json!(["cas.bar.right"]), json!({"id":"cas.bar.right"})] {
        let mut bad = start(id, None);
        bad["instance"] = instance.clone();
        refused(bad, 2);
        let mut bad = press(id, None, true);
        bad["instance"] = instance;
        refused(bad, 2);
    }
    for other in [json!({"op":"inspect","session":id,"instance":"cas.bar.right"}),
        json!({"op":"run","session":id,"script":"alerts.log","trigger":"alerts.log.start","instance":"cas.bar.right"}),
        json!({"op":"evaluate","session":id,"program":"climate.guard","instance":"cas.bar.right"})] {
        refused(other, 2);
    }
    assert_eq!(inspect(id), before);
}

/// Done 4: shared variables stay one per session whichever instance runs; a script's shared write is seen once.
#[test]
fn shared_variables_stay_per_session_beside_instances() {
    let id = open();
    ok(start(id, Some("cas.bar.right")));
    ok(start(id, Some("cas.bar.bottom")));
    ok(json!({"op":"run","session":id,"script":"alerts.on_alert","trigger":"alerts.on_alert.start",
        "inputs":{"at":AT,"ports":[["alerts.on_alert.start","who",["ann"]],
            ["alerts.on_alert.tell","message","notice.alert"],["alerts.count","value","10"]]}}));
    let saved = inspect(id);
    assert!(saved["shared"].get("alerts.count").is_some(), "{saved}");
    for instance in ["cas.bar.right", "cas.bar.bottom"] {
        assert!(saved["machines"][BAR]["instances"][instance]["variables"].get("alerts.count").is_none(), "{instance}");
    }
}

/// Done 3: the boundary's README documents the instance field on both machine ops and inspect's per-instance report.
#[test]
fn the_readme_documents_the_instance_field() {
    let readme = include_str!("../README.md");
    for op in ["`start_machine`", "`machine_event`"] {
        let row = readme.lines().find(|line| line.starts_with(&format!("| {op}"))).unwrap_or_else(|| panic!("README lists {op}"));
        assert!(row.contains("instance"), "{op}'s row names its optional instance: {row}");
    }
    let row = readme.lines().find(|line| line.starts_with("| `inspect`")).unwrap();
    assert!(row.contains("instances"), "inspect's row shows the per-instance report: {row}");
}

#[test]
fn empty_and_special_instance_names_are_distinct_and_null_is_refused() {
    let id = open();
    for instance in [None, Some(""), Some("default"), Some("a/\"b"), Some("__proto__")] {
        ok(start(id, instance));
    }
    ok(press(id, Some(""), true));
    let before = inspect(id);
    assert_eq!(before["machines"][BAR]["state"], "hidden");
    assert_eq!(before["machines"][BAR]["instances"][""]["state"], "visible");
    for instance in ["default", "a/\"b", "__proto__"] {
        assert_eq!(before["machines"][BAR]["instances"][instance]["state"], "hidden");
    }
    for mut bad in [start(id, None), press(id, None, true)] {
        bad["instance"] = Json::Null;
        assert_eq!(refused(bad, 2)["code"], "R_REQUEST");
    }
    assert_eq!(inspect(id), before);
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0025
//! The ABI side of decision variable_lifetimes: `open` takes the session, device, person and world values the host kept as
//! `kept: [{variable, instance?, value}]`, and each machine or script run, and `inspect`, reports what the Session then
//! as `lasting: [{variable, instance, lifetime, value}]`. A kept entry the runtime refuses is left out and listed
//! in `kept_refused`; a malformed or repeated one refuses the open.
use capsule_runtime_wasm::call;
use serde_json::{json, Value as Json};

#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

fn request(v: Json) -> (u8, Json) {
    let (status, bytes) = call(&serde_json::to_vec(&v).unwrap());
    (status, serde_json::from_slice(&bytes).unwrap())
}
fn ok(v: Json) -> Json {
    let (status, result) = request(v);
    assert_eq!(status, 0, "{result}");
    result
}
fn image_json() -> Json { serde_json::from_slice(include_bytes!("../../../app/cas-image.json")).unwrap() }
fn open(kept: Json) -> Json {
    request(json!({"op":"open","image":image_json(),"locale":"en-GB","kept":kept})).1
}

#[test]
fn open_seeds_kept_values_and_runs_and_inspect_report_what_lasts() {
    // lifetimes.person is the CAS image's person-lifetime shared bool.
    let session = open(json!([{"variable":"lifetimes.person","value":true}]))["session"].as_u64().unwrap();
    let held = json!([{"variable":"lifetimes.person","instance":null,"lifetime":"person","value":true}]);
    let inspected = ok(json!({"op":"inspect","session":session}));
    assert_eq!(inspected["lasting"], held);
    assert_eq!(inspected["shared"]["lifetimes.person"], json!({"state":"known","value":true}));
    // Starting the bar's show machine adds its session-lifetime state, which the host carries while the app runs.
    let started = ok(json!({"op":"start_machine","session":session,"machine":"casmachines.bar","inputs":{"at":1_793_059_200_000i64}}));
    assert_eq!(started["lasting"], json!([{"variable":"casmachines.bar.value","instance":null,"lifetime":"session","value":"hidden"},
        {"variable":"lifetimes.person","instance":null,"lifetime":"person","value":true}]));
    // A session opened without kept values holds none.
    let fresh = ok(json!({"op":"open","image":image_json(),"locale":"en-GB"}))["session"].as_u64().unwrap();
    assert_eq!(ok(json!({"op":"inspect","session":fresh}))["lasting"], json!([]));
}

#[test]
fn a_kept_value_the_runtime_refuses_is_left_out_and_reported() {
    // A run-lifetime variable, a value of the wrong type, and an instance on a variable that isn't a machine's:
    // each is what a stored value looks like after the image changed, so the session opens without it.
    for (variable, instance, value) in [
        ("lifetimes.run.run", None, json!(true)),
        ("lifetimes.person", None, json!("yes")),
        ("lifetimes.person", Some("b"), json!(true)),
    ] {
        let kept = json!([{"variable":variable,"instance":instance,"value":value}, {"variable":"lifetimes.run.device","value":true}]);
        let opened = open(kept.clone());
        let refused = opened["kept_refused"].as_array().unwrap_or_else(|| panic!("{kept}: {opened}"));
        assert_eq!(refused.len(), 1, "{opened}");
        assert_eq!((&refused[0]["variable"], &refused[0]["instance"], &refused[0]["code"]), (&json!(variable), &json!(instance), &json!("R_KEPT")));
        let session = opened["session"].as_u64().unwrap();
        // The good entry beside it is still kept.
        assert_eq!(ok(json!({"op":"inspect","session":session}))["lasting"],
            json!([{"variable":"lifetimes.run.device","instance":null,"lifetime":"device","value":true}]));
    }
    assert_eq!(open(json!([]))["kept_refused"], json!([]));
}

#[test]
fn a_malformed_or_repeated_kept_entry_refuses_the_open() {
    for kept in [
        json!([{"variable":"lifetimes.person","value":true,"extra":1}]),
        json!([{"variable":"lifetimes.person"}]),
        json!({"variable":"lifetimes.person"}),
        json!([{"variable":"lifetimes.person","instance":1,"value":true}]),
        json!([{"variable":"lifetimes.person","value":true},{"variable":"lifetimes.person","instance":null,"value":false}]),
    ] {
        let (status, result) = request(json!({"op":"open","image":image_json(),"locale":"en-GB","kept":kept}));
        assert_ne!(status, 0, "{kept} opened");
        assert_eq!(result["code"], "R_REQUEST", "{kept}: {result}");
    }
}

/// state-machines.json's drag machine with its value local given the device lifetime, and no reset on entering its
/// initial state, so a start shows the value the instance starts from.
fn drag_device() -> Json {
    let mut docs = compiler_support::world(&["state-machines"]);
    compiler_support::capsule_mut(&mut docs, "casmachines.drag.value")["logic"]["op"]["lifetime"] = json!("device");
    compiler_support::capsule_mut(&mut docs, "casmachines.drag")["machine"]["states"][0]["entry"] = json!([]);
    serde_json::from_slice(&compiler_support::emit(&docs).unwrap_or_else(|r| panic!("{:?}", compiler_support::reasons(&r)))).unwrap()
}

#[test]
fn a_machine_instances_lasting_value_comes_back_in_the_reply_and_through_a_restart() {
    let image = drag_device();
    let at = 1_793_059_200_000i64;
    let start = |session: u64| ok(json!({"op":"start_machine","session":session,"machine":"casmachines.drag","instance":"b","inputs":{"at":at}}));
    let session = ok(json!({"op":"open","image":image,"locale":"en-GB"}))["session"].as_u64().unwrap();
    assert_eq!(start(session)["lasting"], json!([]));
    let dropped = ok(json!({"op":"machine_event","session":session,"machine":"casmachines.drag","instance":"b","event":"gesture.drag",
        "inputs":{"at":at,"ports":[["casmachines.drag.next","x",12],["casmachines.drag.next","y",-7]]}}));
    let held = json!([{"variable":"casmachines.drag.value","instance":"b","lifetime":"device","value":{"x":12,"y":-7}}]);
    assert_eq!(dropped["lasting"], held, "{dropped}");
    assert_eq!(ok(json!({"op":"inspect","session":session}))["lasting"], held);

    // After a restart the host hands back what it stored; instance b starts from it, the default instance doesn't.
    let kept: Vec<Json> = held.as_array().unwrap().iter()
        .map(|l| json!({"variable":l["variable"],"instance":l["instance"],"value":l["value"]})).collect();
    let reopened = ok(json!({"op":"open","image":image,"locale":"en-GB","kept":kept}));
    assert_eq!(reopened["kept_refused"], json!([]));
    let session = reopened["session"].as_u64().unwrap();
    assert_eq!(start(session)["variables"]["casmachines.drag.value"], json!({"state":"known","value":{"x":12,"y":-7}}));
    let fresh = ok(json!({"op":"start_machine","session":session,"machine":"casmachines.drag","inputs":{"at":at}}));
    assert_eq!(fresh["variables"]["casmachines.drag.value"], json!({"state":"known","value":{"x":0,"y":0}}));
}

#[test]
fn keep_after_runs_replaces_what_they_left() {
    // A host that replays a machine to the state it had on screen gives back the values it holds afterwards, so the
    // replay's actions don't count twice.
    let image = drag_device();
    let at = 1_793_059_200_000i64;
    let session = ok(json!({"op":"open","image":image,"locale":"en-GB"}))["session"].as_u64().unwrap();
    ok(json!({"op":"start_machine","session":session,"machine":"casmachines.drag","instance":"b","inputs":{"at":at}}));
    ok(json!({"op":"machine_event","session":session,"machine":"casmachines.drag","instance":"b","event":"gesture.drag",
        "inputs":{"at":at,"ports":[["casmachines.drag.next","x",12],["casmachines.drag.next","y",-7]]}}));
    let kept = ok(json!({"op":"keep","session":session,"kept":[
        {"variable":"casmachines.drag.value","instance":"b","value":{"x":1,"y":2}},
        {"variable":"lifetimes.person","value":"yes"}]}));
    assert_eq!(kept["lasting"], json!([{"variable":"casmachines.drag.value","instance":"b","lifetime":"device","value":{"x":1,"y":2}}]), "{kept}");
    assert_eq!(kept["kept_refused"].as_array().map(Vec::len), Some(1), "{kept}");
    assert_eq!(ok(json!({"op":"inspect","session":session}))["machines"]["casmachines.drag"]["instances"]["b"]["variables"]["casmachines.drag.value"],
        json!({"state":"known","value":{"x":1,"y":2}}));
    // A malformed or repeated entry refuses the request and gives nothing.
    for kept in [json!([{"variable":"casmachines.drag.value","instance":"b"}]),
        json!([{"variable":"casmachines.drag.value","instance":"b","value":{"x":5,"y":5}},{"variable":"casmachines.drag.value","instance":"b","value":{"x":6,"y":6}}])] {
        let (status, result) = request(json!({"op":"keep","session":session,"kept":kept}));
        assert_eq!((status != 0, &result["code"]), (true, &json!("R_REQUEST")), "{kept}: {result}");
    }
    assert_eq!(ok(json!({"op":"inspect","session":session}))["lasting"][0]["value"], json!({"x":1,"y":2}));
}

#[test]
fn keep_puts_a_value_the_host_no_longer_gives_back_to_its_declared_value() {
    // The host gives exactly the values it holds: one it dropped (a reset in the store, or a refused save) goes back to
    // its declared value, for a machine's local and for a shared variable alike.
    let image = drag_device();
    let at = 1_793_059_200_000i64;
    let session = ok(json!({"op":"open","image":image,"locale":"en-GB"}))["session"].as_u64().unwrap();
    ok(json!({"op":"start_machine","session":session,"machine":"casmachines.drag","instance":"b","inputs":{"at":at}}));
    ok(json!({"op":"machine_event","session":session,"machine":"casmachines.drag","instance":"b","event":"gesture.drag",
        "inputs":{"at":at,"ports":[["casmachines.drag.next","x",12],["casmachines.drag.next","y",-7]]}}));
    let kept = ok(json!({"op":"keep","session":session,"kept":[]}));
    assert_eq!(kept["lasting"], json!([]), "{kept}");
    // The instance holds no value for it, as one started without a kept value doesn't, so it reads the declared one.
    let inspected = ok(json!({"op":"inspect","session":session}));
    assert_eq!((&inspected["lasting"], &inspected["machines"]["casmachines.drag"]["instances"]["b"]["variables"]["casmachines.drag.value"]),
        (&json!([]), &Json::Null), "{inspected}");

    let world = "cas.machines.bar_count.opened_world";
    let session = open(json!([{"variable":world,"value":"5"}]))["session"].as_u64().unwrap();
    assert_eq!(ok(json!({"op":"inspect","session":session}))["lasting"], json!([{"variable":world,"instance":null,"lifetime":"world","value":"5"}]));
    assert_eq!(ok(json!({"op":"keep","session":session,"kept":[{"variable":world,"value":"6"}]}))["lasting"][0]["value"], json!("6"));
    assert_eq!(ok(json!({"op":"keep","session":session,"kept":[]}))["lasting"], json!([]));
}

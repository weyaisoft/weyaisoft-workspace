// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0025
//! The ABI side of decision variable_lifetimes: `open` takes the device, person and world values the host kept as
//! `kept: [{variable, instance?, value}]`, and each machine or script run, and `inspect`, reports what the Session then
//! holds for them as `lasting: [{variable, instance, lifetime, value}]`. A kept entry the runtime refuses refuses the
//! open, so no session starts from a value the host shouldn't have kept.
use capsule_runtime_wasm::call;
use serde_json::{json, Value as Json};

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
    let started = ok(json!({"op":"start_machine","session":session,"machine":"casmachines.bar","inputs":{"at":1_793_059_200_000i64}}));
    assert_eq!(started["lasting"], held);
    // A session opened without kept values holds none.
    let fresh = ok(json!({"op":"open","image":image_json(),"locale":"en-GB"}))["session"].as_u64().unwrap();
    assert_eq!(ok(json!({"op":"inspect","session":fresh}))["lasting"], json!([]));
}

#[test]
fn a_kept_value_the_runtime_refuses_refuses_the_open() {
    for (kept, code) in [
        (json!([{"variable":"casmachines.bar.value","value":"visible"}]), "R_KEPT"),
        (json!([{"variable":"lifetimes.person","value":"yes"}]), "R_KEPT"),
        (json!([{"variable":"lifetimes.person","instance":"b","value":true}]), "R_KEPT"),
        (json!([{"variable":"lifetimes.person","value":true,"extra":1}]), "R_REQUEST"),
        (json!([{"variable":"lifetimes.person"}]), "R_REQUEST"),
        (json!({"variable":"lifetimes.person"}), "R_REQUEST"),
    ] {
        let (status, result) = request(json!({"op":"open","image":image_json(),"locale":"en-GB","kept":kept}));
        assert_ne!(status, 0, "{kept} opened");
        assert_eq!(result["code"], code, "{kept}: {result}");
    }
}

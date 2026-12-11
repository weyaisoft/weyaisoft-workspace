// trace: ARC-0013 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0011 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 TST-0025
use capsule_runtime::{Image, Inputs, Runtime, Session};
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
fn image() -> Json { serde_json::from_slice(include_bytes!("../../../app/cas-image.json")).unwrap() }
fn open(image: &Json) -> u64 { ok(json!({"op":"open","image":image,"locale":"en-GB"}))["session"].as_u64().unwrap() }

#[test]
fn every_input_shape_is_checked_before_machine_mutation() {
    let id = open(&image());
    let before = ok(json!({"op":"inspect","session":id}));
    for inputs in [
        Json::Null, json!([]), json!({"typo":true}), json!({"at":1.5}), json!({"at":u64::MAX}),
        json!({"clock":[null]}), json!({"events":{}}),
        json!({"events":[{"event":"gesture.press","at":0}]}),
        json!({"events":[{"event":5,"at":0,"payload":{}}]}),
        json!({"events":[{"event":"gesture.press","at":0,"payload":[]}]}),
        json!({"completions":[{"step":"x","at":0,"outputs":false}]}),
        json!({"completions":[{"step":"x","at":0,"outputs":{},"extra":0}]}),
        json!({"ports":[["x","out",true,"extra"]]}), json!({"state":[["x",5,true]]}),
        json!({"stored":[["own","x","value"]]}),
        json!({"values":[["climate.guard.pick","when",{"state":"known"}]]}),
        json!({"values":[["climate.guard.pick","when",{"state":"unknown","reason":5}]]}),
        json!({"values":[["climate.guard.pick","when",{"state":"error","reason":"bad"}]]}),
        json!({"values":[["climate.guard.pick","when",{"state":"other","value":true}]]}),
        json!({"values":[["missing","out",{"state":"known","value":true}]]}),
    ] {
        let (status, error) = request(json!({"op":"start_machine","session":id,"machine":"casmachines.bar","inputs":inputs}));
        assert_eq!(status, 2, "{error}");
        assert_eq!(error["code"], "R_REQUEST");
        assert_eq!(ok(json!({"op":"inspect","session":id})), before);
    }
    for v in [json!({"op":"inspect","session":id,"extra":true}),
        json!({"op":"inspect","session":0}),json!({"op":"inspect","session":9_007_199_254_740_992u64}),
        json!({"op":"run","session":id,"script":"alerts.log"}),
        json!({"op":"machine_event","session":id,"machine":"casmachines.bar"})] {
        assert_eq!(request(v).0, 2);
    }
    assert_eq!(ok(json!({"op":"inspect","session":id})), before);
    ok(json!({"op":"close","session":id}));
}

/// An evaluation's reply with the lasting values the session holds beside it: none here.
fn lasting(mut reply: Json) -> Json {
    reply["lasting"] = json!([]);
    reply
}

#[test]
fn state_and_typed_values_use_runtime_parsing_and_validation() {
    let mut json = image();
    // Give a real emitted program a state reader; its output keeps its resolved decimal type.
    let op = json!({"name":"state_get","capsule":"lifetimes.panel","field":"reading"});
    json["capsules"]["climate.guard.tight"]["execution"]["op"] = op.clone();
    json["capsules"]["climate.guard.tight"]["declaration"]["logic"]["op"] = op;
    let image = Image::load(&serde_json::to_vec(&json).unwrap()).unwrap();
    let mut native = Session::new(&image,"en-GB");
    let id = open(&json);
    let expected = native.evaluate("climate.guard", &Inputs::new().state("lifetimes.panel","reading",json!("9"))).unwrap();
    assert_eq!(expected.value("climate.guard.tight","out").unwrap().to_json(),json!({"state":"known","value":"9"}));
    assert_eq!(ok(json!({"op":"evaluate","session":id,"program":"climate.guard",
        "inputs":{"state":[["lifetimes.panel","reading","9"]]}})),lasting(expected.to_json()));
    // Preserve unvalidated reasons until the runtime admits them; do not clip them in the wrapper. A reason past the old
    // 200 bytes passes through whole (issue 985 removed that cap; data.text_bytes bounds it now).
    let reason = "x".repeat(201);
    let expected = native.evaluate("climate.guard", &Inputs::new().value("climate.guard.check","a",Runtime::Unknown(reason.clone()))).unwrap();
    assert_eq!(expected.value("climate.guard.check","out").unwrap().to_json(),json!({"state":"unknown","reason":reason}));
    assert_eq!(ok(json!({"op":"evaluate","session":id,"program":"climate.guard",
        "inputs":{"values":[["climate.guard.check","a",{"state":"unknown","reason":reason}]]}})),lasting(expected.to_json()));
    ok(json!({"op":"close","session":id}));
}

#[test]
fn close_invalidates_only_its_handle_and_handles_are_not_reused() {
    let image = image();
    let first = open(&image);
    let other = open(&image);
    ok(json!({"op":"start_machine","session":other,"machine":"casmachines.bar"}));
    let before = ok(json!({"op":"inspect","session":other}));
    assert_eq!(ok(json!({"op":"close","session":first})),json!({"closed":first}));
    for op in ["close","inspect"] {
        let (status,error) = request(json!({"op":op,"session":first}));
        assert_eq!(status,1);
        assert_eq!(error["code"],"R_SESSION");
    }
    let next = open(&image);
    assert!(next > other);
    assert_eq!(ok(json!({"op":"inspect","session":other})),before);
    ok(json!({"op":"close","session":next}));
    ok(json!({"op":"close","session":other}));
}

/// Goal 6 (REQ-0036): open reports what loading left out, each under its capsule id, and the rest of the image runs.
#[test]
fn open_reports_left_out_capsules_and_the_rest_runs() {
    assert_eq!(ok(json!({"op":"open","image":image(),"locale":"en-GB"}))["left_out"], json!({}));
    let mut broken = image();
    broken["capsules"]["cas.pages.home.text"]["declaration"]["content"] = json!({"props":null});
    broken["capsules"]["casmachines.bar.apply"].as_object_mut().unwrap().remove("ports");
    let opened = ok(json!({"op":"open","image":broken,"locale":"en-GB"}));
    let left_out = opened["left_out"].as_object().unwrap();
    assert_eq!(left_out.keys().collect::<Vec<_>>(), ["cas.pages.home.text", "casmachines.bar", "casmachines.bar.apply"]);
    assert_eq!(left_out["cas.pages.home.text"], json!({"code":"R_SHAPE",
        "reason":"$.capsules.cas.pages.home.text.declaration.content.props expected object, got null"}));
    assert_eq!(left_out["casmachines.bar"]["code"], "R_LEFT_OUT");
    let id = opened["session"].as_u64().unwrap();
    let (status, refusal) = request(json!({"op":"start_machine","session":id,"machine":"casmachines.bar","instance":"cas.bar.bottom"}));
    assert_eq!((status, refusal), (1, left_out["casmachines.bar"].clone()), "a left-out machine refuses with its own report");
    let started = ok(json!({"op":"start_machine","session":id,"machine":"machines.bar_show","instance":"cas.bar.bottom"}));
    assert_eq!((started["state"].clone(), started["failure"].clone()), (json!("hidden"), Json::Null));
}

/// Goal 6: a refusal leaves the session (and the module) working; a later evaluate of an unrelated program runs.
#[test]
fn a_left_out_program_refuses_and_the_next_call_still_runs() {
    let mut broken = image();
    broken["capsules"]["climate.max_humidity"].as_object_mut().unwrap().remove("ports");
    let id = open(&broken);
    let (status, refusal) = request(json!({"op":"evaluate","session":id,"program":"climate.guard"}));
    assert_eq!((status, refusal["code"].clone()), (1, json!("R_LEFT_OUT")), "{refusal}");
    let damp = ok(json!({"op":"evaluate","session":id,"program":"monitor.damp","inputs":{"ports":[["cells.humidity","value","75"]]}}));
    assert_eq!(damp["verdict"], json!({"state":"known","value":true}));
    let other = open(&image());
    assert_eq!(ok(json!({"op":"evaluate","session":other,"program":"climate.guard","inputs":{"ports":[["cells.humidity","value","75"]]}}))["failure"], Json::Null);
}

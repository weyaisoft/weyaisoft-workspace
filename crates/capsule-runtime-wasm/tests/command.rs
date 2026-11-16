// trace: BRN-0026 REQ-0047 ARC-0022 TST-0032
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
//! Ticket 2785: the command call through the host boundary. One request with the command text (and the stored values
//! it reads) gives the resolved steps or the refusal as a result, in the shapes the ticket gives; nothing else in the
//! session changes.
use capsule_runtime_wasm::{call, ACCEPTED, BAD_REQUEST, REFUSED};
use serde_json::{json, Value as Json};

fn request(v: Json) -> (u8, Json) {
    let (status, bytes) = call(&serde_json::to_vec(&v).unwrap());
    (status, serde_json::from_slice(&bytes).unwrap())
}
fn open() -> u64 {
    let image: Json = serde_json::from_slice(include_bytes!("../../../app/cas-image.json")).unwrap();
    let (status, reply) = request(json!({"op": "open", "image": image, "locale": "en-GB"}));
    assert_eq!(status, ACCEPTED, "{reply}");
    reply["session"].as_u64().unwrap()
}

#[test]
fn a_command_gives_its_steps_or_its_refusal_as_a_result() {
    let session = open();
    assert_eq!(request(json!({"op": "command", "session": session, "text": "cas.floating set setting placement.order value 2"})),
        (ACCEPTED, json!({"steps": [{"capsule": "cas.floating", "action": "set", "setting": "placement.order", "value": 2}], "on": {"capsule": "cas.floating", "title": "Floating note"}})));
    assert_eq!(request(json!({"op": "command", "session": session,
        "text": "cas.floating set setting appearance.opacity value 60 : cas.header.home set setting text.name value \"Start\""})),
        (ACCEPTED, json!({"steps": [{"capsule": "cas.floating", "action": "set", "setting": "appearance.opacity", "value": 60},
            {"capsule": "cas.header.home", "action": "set", "setting": "text.name", "value": "Start"}], "on": {"capsule": "cas.header.home", "title": "Home"}})));
    // A reset needs a value of the person's own among the stored values given (goal 5).
    assert_eq!(request(json!({"op": "command", "session": session, "text": "cas.floating set setting placement.order value 2 : reset setting placement.order",
        "stored": [["personal", "cas.floating", "placement.order", 1]]})),
        (ACCEPTED, json!({"steps": [{"capsule": "cas.floating", "action": "set", "setting": "placement.order", "value": 2},
            {"capsule": "cas.floating", "action": "reset", "setting": "placement.order"}], "on": {"capsule": "cas.floating", "title": "Floating note"}})));
    assert_eq!(request(json!({"op": "command", "session": session, "text": "cas.floating set setting placement.order value 2 : reset setting placement.order"})),
        (ACCEPTED, json!({"refused": {"at": 9, "reason": "You have no value of your own of placement.order on cas.floating to reset.", "choices": []}, "on": {"capsule": "cas.floating", "title": "Floating note"}})));
    assert_eq!(request(json!({"op": "command", "session": session, "text": "\"Home\" set setting text.name value \"Start\""})),
        (ACCEPTED, json!({"refused": {"at": 0, "reason": "4 capsules are titled \"Home\": name one by its id.",
            "choices": ["cas.header.home", "cas.navigation.home", "cas.pages.home", "pair.jot.home"]}})));
    assert_eq!(request(json!({"op": "command", "session": session, "text": "cas.floating set setting appearance.opacity value loud"})),
        (ACCEPTED, json!({"refused": {"at": 5, "reason": "The value must be a whole number from 0 to 100.", "choices": []}, "on": {"capsule": "cas.floating", "title": "Floating note"}})));
}

#[test]
fn the_stored_values_given_name_capsules_by_their_titles() {
    let session = open();
    let text = "Sticky reset setting text.name";
    let (status, reply) = request(json!({"op": "command", "session": session, "text": text}));
    assert_eq!((status, reply["refused"]["at"].clone()), (ACCEPTED, json!(0)), "{reply}");
    assert_eq!(request(json!({"op": "command", "session": session, "text": text,
        "stored": [["personal", "cas.floating", "text.name", "Sticky"]]})),
        (ACCEPTED, json!({"steps": [{"capsule": "cas.floating", "action": "reset", "setting": "text.name"}], "on": {"capsule": "cas.floating", "title": "Sticky"}})));
    // A stored value is not kept between calls: the session holds none.
    let (_, again) = request(json!({"op": "command", "session": session, "text": text}));
    assert_eq!(again["refused"]["at"], json!(0), "{again}");
}

#[test]
fn a_malformed_command_request_is_refused_before_it_reads_anything() {
    let session = open();
    for (bad, status) in [
        (json!({"op": "command", "session": session}), BAD_REQUEST),
        (json!({"op": "command", "session": session, "text": 3}), BAD_REQUEST),
        (json!({"op": "command", "session": session, "text": "cas.floating", "inputs": {}}), BAD_REQUEST),
        (json!({"op": "command", "session": session, "text": "cas.floating", "stored": {}}), BAD_REQUEST),
        (json!({"op": "command", "session": session, "text": "cas.floating", "stored": [["personal", "cas.floating"]]}), BAD_REQUEST),
        (json!({"op": "command", "text": "cas.floating"}), BAD_REQUEST),
        (json!({"op": "command", "session": 999_999, "text": "cas.floating"}), REFUSED),
    ] {
        assert_eq!(request(bad.clone()).0, status, "{bad}");
    }
    // A stored value that doesn't fit its setting fails at the boundary, so the title it would give is not used.
    let (status, reply) = request(json!({"op": "command", "session": session, "text": "Sticky reset setting text.name",
        "stored": [["personal", "cas.floating", "text.name", 7]]}));
    assert_eq!((status, reply["refused"]["at"].clone()), (ACCEPTED, json!(0)), "{reply}");
}

/// Goal 25a (REQ-0048): a command may name the capsule that has focus, and a first step is then on it unnamed; the reply
/// names the capsule the text is on.
#[test]
fn a_command_may_be_on_the_focused_capsule() {
    let session = open();
    assert_eq!(request(json!({"op": "command", "session": session, "text": "set setting placement.order value 2", "focus": "cas.floating"})),
        (ACCEPTED, json!({"steps": [{"capsule": "cas.floating", "action": "set", "setting": "placement.order", "value": 2}],
            "on": {"capsule": "cas.floating", "title": "Floating note"}})));
    // Naming a capsule moves the command onto it.
    let (_, named) = request(json!({"op": "command", "session": session, "text": "cas.header.home ", "focus": "cas.floating"}));
    assert_eq!(named["on"], json!({"capsule": "cas.header.home", "title": "Home"}), "{named}");
    assert_eq!(request(json!({"op": "command", "session": session, "text": "set", "focus": "cas.nothing"})),
        (ACCEPTED, json!({"refused": {"at": 0, "reason": "The focused capsule cas.nothing isn't in the image.", "choices": []}})));
    assert_eq!(request(json!({"op": "command", "session": session, "text": "set", "focus": 3})).0, BAD_REQUEST);
}

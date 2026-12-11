// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025 TST-0029
//! Goal 15 (REQ-0044, decision capsule_signals): the token call through the host boundary. One request names capsules
//! (and the stored values they resolve with) and gets each one's token, or why it has none; a malformed request is
//! refused before the session is touched, and the session keeps nothing.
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
const TEXT: &str = "cas.pages.home.text";

#[test]
fn the_token_call_gives_each_named_capsule_its_token_or_why_it_has_none() {
    let session = open();
    let (status, reply) = request(json!({"op": "token", "session": session, "capsules": [TEXT, "cas.floating", "no.such"]}));
    assert_eq!(status, ACCEPTED, "{reply}");
    let token = reply["tokens"][TEXT].as_str().unwrap().to_string();
    assert_eq!(token.len(), 64);
    assert_ne!(reply["tokens"]["cas.floating"], json!(token));
    assert_eq!(reply["refused"]["no.such"]["code"], "R_CAPSULE");
    assert_eq!(reply["tokens"].as_object().unwrap().len(), 2);
    // The same request again, or in another session of the same image, gives the same token: nothing was kept.
    let again = request(json!({"op": "token", "session": open(), "capsules": [TEXT]})).1;
    assert_eq!(again["tokens"][TEXT], json!(token));
    // A stored value that shows changes it; one the setting's scopes don't allow doesn't.
    let shown = request(json!({"op": "token", "session": session, "capsules": [TEXT],
        "stored": [["personal", TEXT, "appearance.show_title", false]]})).1;
    assert_ne!(shown["tokens"][TEXT], json!(token));
    let unscoped = request(json!({"op": "token", "session": session, "capsules": [TEXT],
        "stored": [["system", TEXT, "appearance.show_title", false]]})).1;
    assert_eq!(unscoped["tokens"][TEXT], json!(token));
    assert_eq!(request(json!({"op": "token", "session": session, "capsules": []})), (ACCEPTED, json!({"tokens": {}, "refused": {}})));
}

#[test]
fn a_malformed_token_request_is_refused() {
    let session = open();
    for (bad, why) in [
        (json!({"op": "token", "session": session}), "capsules must be an array of capsule ids"),
        (json!({"op": "token", "session": session, "capsules": TEXT}), "capsules must be an array of capsule ids"),
        (json!({"op": "token", "session": session, "capsules": [1]}), "capsules must be an array of capsule ids"),
        (json!({"op": "token", "session": session, "capsules": [], "inputs": {}}), "unknown field inputs"),
    ] {
        assert_eq!(request(bad), (BAD_REQUEST, json!({"code": "R_REQUEST", "reason": why})));
    }
    let (status, reply) = request(json!({"op": "token", "session": session, "capsules": [], "stored": [["personal", TEXT]]}));
    assert_eq!(status, BAD_REQUEST, "{reply}");
    assert_eq!(request(json!({"op": "token", "session": 9_007_199_254_740_991u64, "capsules": []})).0, REFUSED);
}

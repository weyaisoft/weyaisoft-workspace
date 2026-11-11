// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025 TST-0029
// trace: REQ-0051 TST-0036
//! Goal 15 (REQ-0044, decision capsule_signals): a capsule's token is the runtime's hash of its canonical resolved
//! state. Equal resolved states give equal tokens; a value hidden under a higher layer that holds one leaves the token
//! alone; a change to a value that shows, or to the capsule's compiled content, changes it; an unknown capsule is
//! refused. Images are built from the damp-and-loop example image, so each passes the load checks a compiled image does.
use capsule_runtime::{Image, Inputs};
use serde_json::{json, Value as Json};
use std::path::Path;

fn fixture() -> Json {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas/examples/app-image/valid/damp-and-loop.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}
fn load(image: &Json) -> Image {
    Image::load(serde_json::to_string(image).unwrap().as_bytes()).unwrap()
}
const MENU: &str = "menus.default";
const TITLE: &str = "appearance.show_title";

#[test]
fn equal_resolved_states_give_equal_tokens_and_each_capsule_has_its_own() {
    let (one, two) = (load(&fixture()), load(&fixture()));
    let token = one.token(MENU, &Inputs::new()).unwrap();
    assert_eq!(token.len(), 64);
    assert!(token.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()), "lowercase hex: {token}");
    assert_eq!(two.token(MENU, &Inputs::new()).unwrap(), token, "the same image and stores give the same token");
    assert_eq!(one.token(MENU, &Inputs::new()).unwrap(), token, "working it out again gives the same token");
    assert_ne!(one.token("keymaps.default", &Inputs::new()).unwrap(), token);
    // A stored value equal to the one it replaces resolves the same, so the token stays.
    let same = Inputs::new().stored("personal", MENU, TITLE, json!(false));
    assert_eq!(one.token(MENU, &same).unwrap(), token);
}

#[test]
fn a_value_hidden_under_a_higher_layer_leaves_the_token_alone() {
    let mut owned = fixture();
    owned["capsules"][MENU]["settings"][TITLE]["layers"]["own"] = json!({"source": {"capsule": MENU, "path": "/values/appearance.show_title"}, "value": true});
    let (plain, owned) = (load(&fixture()), load(&owned));
    let none = Inputs::new();
    assert_ne!(plain.token(MENU, &none).unwrap(), owned.token(MENU, &none).unwrap(), "an own value that shows changes it");
    let personal = Inputs::new().stored("personal", MENU, TITLE, json!(false));
    assert_eq!(plain.token(MENU, &personal).unwrap(), owned.token(MENU, &personal).unwrap(), "the personal value hides the own write");
    // The override hides the personal store in turn.
    let hidden = |personal: bool| Inputs::new().stored("personal", MENU, TITLE, json!(personal)).stored("override", MENU, TITLE, json!(true));
    assert_eq!(plain.token(MENU, &hidden(false)).unwrap(), plain.token(MENU, &hidden(true)).unwrap());
}

#[test]
fn a_value_that_shows_or_the_compiled_content_changing_changes_the_token() {
    let image = load(&fixture());
    let base = image.token(MENU, &Inputs::new()).unwrap();
    let personal = Inputs::new().stored("personal", MENU, TITLE, json!(true));
    assert_ne!(image.token(MENU, &personal).unwrap(), base, "a listed setting's stored value");
    // A setting the capsule doesn't list resolves from the shipped catalogue and its stores, and counts too.
    let shared = Inputs::new().stored("shared", MENU, "placement.display", json!("compact"));
    assert_ne!(image.token(MENU, &shared).unwrap(), base, "an unlisted setting's stored value");
    // A store the setting's scopes don't allow resolves nothing new.
    let system = Inputs::new().stored("system", MENU, "placement.display", json!("icon"));
    assert_eq!(image.token(MENU, &system).unwrap(), base);
    let mut worded = fixture();
    worded["capsules"][MENU]["text"]["intent"] = json!("The menu a capsule offers on right-click.");
    assert_ne!(load(&worded).token(MENU, &Inputs::new()).unwrap(), base, "its compiled content");
    // Another capsule changing leaves this one's token alone.
    let mut other = fixture();
    other["capsules"]["keymaps.default"]["text"]["intent"] = json!("Another keymap.");
    assert_eq!(load(&other).token(MENU, &Inputs::new()).unwrap(), base);
}

#[test]
fn a_bad_stored_value_counts_as_its_refusal_and_an_unknown_capsule_is_refused() {
    let image = load(&fixture());
    let base = image.token(MENU, &Inputs::new()).unwrap();
    let bad = Inputs::new().stored("shared", MENU, "placement.display", json!("huge"));
    let refused = image.token(MENU, &bad).unwrap();
    assert_ne!(refused, base);
    let worse = Inputs::new().stored("shared", MENU, "placement.display", json!("enormous"));
    assert_eq!(image.token(MENU, &worse).unwrap(), refused, "a refusal counts by its code, not the value refused");
    assert_eq!(image.token("no.such", &Inputs::new()).err().map(|r| r.code), Some("R_CAPSULE"));
}

/// Goal 17 (REQ-0051): a confidential setting counts as hidden, as a trace records it, so its values (here two, so a
/// token that differed would give the value away) and even a refused one all give the same token.
#[test]
fn a_confidential_settings_value_never_reaches_the_token() {
    let mut hidden = fixture();
    hidden["confidential_settings"] = json!([TITLE]);
    let image = load(&hidden);
    let given = |value: Json| image.token(MENU, &Inputs::new().stored("personal", MENU, TITLE, value)).unwrap();
    let base = image.token(MENU, &Inputs::new()).unwrap();
    assert_eq!(given(json!(true)), base);
    assert_eq!(given(json!(false)), base);
    assert_eq!(given(json!("not a bool")), base, "a refused value shows nothing either");
    // Without the listing the same values change it (a_value_that_shows_or_the_compiled_content_changing_changes_the_token),
    // and other settings still count.
    let open = load(&fixture());
    assert_ne!(open.token(MENU, &Inputs::new().stored("personal", MENU, TITLE, json!(true))).unwrap(), open.token(MENU, &Inputs::new()).unwrap());
    let shared = Inputs::new().stored("shared", MENU, "placement.display", json!("compact"));
    assert_ne!(image.token(MENU, &shared).unwrap(), base);
}

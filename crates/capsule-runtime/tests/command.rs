// trace: BRN-0026 REQ-0047 ARC-0022 TST-0032
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
//! Ticket 2785: the strict command grammar (src/command.rs), read against the CAS image. The first table is the
//! ticket's example set, written with the grammar before the parser; the rest are its edges.
use capsule_runtime::{CommandRefusal, Image, Inputs, Session, Step};
use serde_json::{json, Value as Json};
use std::sync::OnceLock;

fn image() -> &'static Image {
    static IMAGE: OnceLock<Image> = OnceLock::new();
    IMAGE.get_or_init(|| Image::load(include_bytes!("../../../app/cas-image.json")).unwrap())
}
/// The person's own values the tables reset: a reset needs one (goal 5). cas.floating's name is its title.
fn held() -> Inputs {
    Inputs::new().stored("personal", "cas.floating", "placement.order", json!(1))
        .stored("personal", "cas.floating", "text.name", json!("Floating note"))
        .stored("personal", "cas.bar.bottom", "placement.order", json!(1))
        .stored("personal", "cas.bar.bottom.command", "placement.order", json!(1))
}
fn run(text: &str) -> Result<Vec<Step>, CommandRefusal> {
    Session::new(image(), "en-GB").command(text, &held())
}
fn step(capsule: &str, action: &str, setting: &str, value: Option<Json>) -> Step {
    Step::Setting { capsule: capsule.into(), action: action.into(), setting: setting.into(), value }
}
/// The core catalogue's effects a command can request, in its order (goal 25c): those with a request lifetime.
const EFFECTS: [&str; 4] = ["notify", "open_capsule", "save_file", "save_to_folder"];
fn effect(id: &str, ports: Json) -> Step {
    Step::Effect { effect: id.into(), ports: ports.as_object().unwrap().clone() }
}
fn refused(at: usize, reason: &str, choices: &[&str]) -> Result<Vec<Step>, CommandRefusal> {
    Err(CommandRefusal { at, reason: reason.into(), choices: choices.iter().map(|c| c.to_string()).collect() })
}
/// cas.floating's capability list (core 24): set and reset, and the orders a drawn text capsule takes.
const FLOATING: [&str; 7] = ["focus", "hide", "move", "rename", "reset", "set", "show"];
/// The choices where a step starts: the capsules that take an action, by name, then the effects (BRN-0135).
fn starts() -> Vec<String> {
    run("").unwrap_err().choices
}
fn order(capsule: &str, action: &str, arguments: Json) -> Step {
    Step::Order { capsule: capsule.into(), action: action.into(), arguments: arguments.as_object().unwrap().clone() }
}
/// The settings a command can set on cas.floating: those of a text capsule at policy on with a personal scope.
fn floating_on() -> Vec<String> {
    let Err(refusal) = run("cas.floating set setting") else { panic!("an incomplete command was accepted") };
    refusal.choices
}

#[test]
fn the_tickets_examples_are_the_table() {
    let on = floating_on();
    let on: Vec<&str> = on.iter().map(String::as_str).collect();
    assert!(on.contains(&"placement.order") && on.contains(&"appearance.opacity") && on.contains(&"text.name"), "{on:?}");
    assert!(!on.contains(&"layout.edge"), "a text capsule's type turns layout.edge off");
    let rows: Vec<(&str, Result<Vec<Step>, CommandRefusal>)> = vec![
        ("cas.floating set setting placement.order value 2", Ok(vec![step("cas.floating", "set", "placement.order", Some(json!(2)))])),
        ("cas.header.home set setting text.name value \"Start\" : cas.floating set setting appearance.opacity value 80", Ok(vec![
            step("cas.header.home", "set", "text.name", Some(json!("Start"))),
            step("cas.floating", "set", "appearance.opacity", Some(json!(80))),
        ])),
        // Issue #659 titled the Home page "Your apps"; the third capsule titled Home is the pair example's.
        ("\"Home\" set setting text.name value \"Start\"",
            refused(0, "3 capsules are titled \"Home\": name one by its id.", &["cas.header.home", "cas.navigation.home", "pair.jot.home"])),
        ("cas.floating set setting placement.order value 2 : reset setting placement.order", Ok(vec![
            step("cas.floating", "set", "placement.order", Some(json!(2))),
            step("cas.floating", "reset", "placement.order", None),
        ])),
        ("cas.nowhere set setting placement.order value 2", refused(0, "No capsule cas.nowhere, and no capsule's id or title contains \"nowhere\".", &[])),
        ("cas.floating fly value x", refused(1, "cas.floating has no action fly.", &FLOATING)),
        ("cas.floating set setting placement.colour value 2", refused(3, "No setting placement.colour on cas.floating.", &on)),
        ("cas.floating set setting appearance.opacity value loud", refused(5, "The value must be a whole number from 0 to 100.", &[])),
        ("cas.floating set setting", refused(3, "Incomplete: the next expected token is the setting's id.", &on)),
    ];
    for (text, expected) in rows {
        assert_eq!(run(text), expected, "{text}");
    }
}

/// Goal 4's own check (PRD/goals.md): one command moves the note and renames a tab, as one set of steps.
#[test]
fn a_command_moves_the_note_and_renames_a_tab() {
    assert_eq!(run("cas.floating set setting placement.float_x value 300 : set setting placement.float_y value 120 : cas.header.home set setting text.name value \"Start\""), Ok(vec![
        step("cas.floating", "set", "placement.float_x", Some(json!(300))),
        step("cas.floating", "set", "placement.float_y", Some(json!(120))),
        step("cas.header.home", "set", "text.name", Some(json!("Start"))),
    ]));
    assert_eq!(run("cas.floating set setting placement.float_x value 20000"),
        refused(5, "The value must be a whole number from 0 to 10000.", &[]));
}

#[test]
fn the_done_line_command_is_two_set_steps() {
    assert_eq!(run("cas.floating set setting appearance.opacity value 60 : cas.header.home set setting text.name value \"Start\""), Ok(vec![
        step("cas.floating", "set", "appearance.opacity", Some(json!(60))),
        step("cas.header.home", "set", "text.name", Some(json!("Start"))),
    ]));
}

#[test]
fn a_capsule_is_found_by_its_title_case_insensitively_and_by_its_stored_name() {
    assert_eq!(run("\"workspace STATUS\" reset setting placement.order"), Ok(vec![step("cas.bar.bottom", "reset", "placement.order", None)]));
    // A title is a word too, when it is one.
    assert_eq!(run("command reset setting placement.order"), Ok(vec![step("cas.bar.bottom.command", "reset", "placement.order", None)]));
    // The person's own text.name is the title the shell shows, so it names the capsule, and the old title no longer does.
    let named = Inputs::new().stored("personal", "cas.floating", "text.name", json!("Sticky"));
    let session = Session::new(image(), "en-GB");
    assert_eq!(session.command("sticky reset setting text.name", &named), Ok(vec![step("cas.floating", "reset", "text.name", None)]));
    // A stored name another capsule's title has is shared, so it is refused with both.
    let clash = Inputs::new().stored("personal", "cas.floating", "text.name", json!("Command"));
    assert_eq!(session.command("Command reset setting text.name", &clash),
        refused(0, "2 capsules are titled Command: name one by its id.", &["cas.bar.bottom.command", "cas.floating"]));
    // An id wins over a title.
    assert_eq!(run("\"cas.floating\" reset setting text.name"), Ok(vec![step("cas.floating", "reset", "text.name", None)]));
}

#[test]
fn an_unknown_capsule_offers_those_whose_id_or_title_contains_its_name() {
    let Err(refusal) = run("cas.floatin set setting placement.order value 2") else { panic!("accepted") };
    assert_eq!((refusal.at, refusal.reason.as_str()), (0, "No capsule cas.floatin. These capsules' ids or titles contain \"floatin\"."));
    assert!(refusal.choices.contains(&"cas.floating".to_string()), "{:?}", refusal.choices);
    let Err(refusal) = run("\"Hom\" reset setting text.name") else { panic!("accepted") };
    assert_eq!(refusal.reason, "No capsule \"Hom\". These capsules' ids or titles contain \"hom\".");
    assert!(["cas.header.home", "cas.navigation.home", "cas.pages.home"].iter().all(|id| refusal.choices.contains(&id.to_string())));
}

#[test]
fn an_empty_capsule_name_is_refused_at_once() {
    // Not every capsule offered as a choice, nor every capsule with an empty title counted.
    let empty = refused(0, "Name a capsule by its id or its title.", &[]);
    assert_eq!(run("\"\" set setting placement.order value 2"), empty);
    assert_eq!(run("\"  \" set setting placement.order value 2"), empty);
    assert_eq!(run("cas.floating set setting placement.order value 2 : \"\" reset setting placement.order"),
        refused(7, "Name a capsule by its id or its title.", &[]));
    // A word ending in a dot names no capsule's last part.
    assert_eq!(run("cas. set setting placement.order value 2"), refused(0, "No capsule cas.: an id doesn't end in a dot.", &[]));
    assert_eq!(run("cas.floating. reset setting placement.order"), refused(0, "No capsule cas.floating.: an id doesn't end in a dot.", &[]));
}

#[test]
fn follow_ups_and_chains() {
    // A first word that is the previous capsule's action is a follow-up; anything else names a capsule.
    assert_eq!(run("cas.floating reset setting text.name : set setting text.name value Note : cas.bar.bottom reset setting placement.order"), Ok(vec![
        step("cas.floating", "reset", "text.name", None),
        step("cas.floating", "set", "text.name", Some(json!("Note"))),
        step("cas.bar.bottom", "reset", "placement.order", None),
    ]));
    // A quoted first token is always a capsule.
    let Err(refusal) = run("cas.floating reset setting text.name : \"set\" reset setting text.name") else { panic!("accepted") };
    assert_eq!((refusal.at, &refusal.reason[..16]), (5, "No capsule \"set\""));
    // A colon needs no spaces.
    assert_eq!(run("cas.floating reset setting text.name:reset setting placement.order"), Ok(vec![
        step("cas.floating", "reset", "text.name", None),
        step("cas.floating", "reset", "placement.order", None),
    ]));
    // A trailing or leading colon is an empty step, and so is empty text; the choices are the valid next tokens: every
    // capsule that takes an action, after a step's ":" its capsule's actions first, then the core catalogue's effects
    // (goal 25c).
    let ids = starts();
    let ids: Vec<&str> = ids.iter().map(String::as_str).collect();
    let next: Vec<&str> = FLOATING.into_iter().chain(ids.iter().copied()).collect();
    assert_eq!(run("cas.floating reset setting text.name :"),
        refused(5, "Incomplete: the next expected token is a capsule, or an action of cas.floating.", &next));
    for empty in [": cas.floating reset setting text.name", "", "   "] {
        assert_eq!(run(empty), refused(0, "Incomplete: the next expected token is a capsule's id or title.", &ids), "{empty:?}");
    }
}

#[test]
fn arguments_come_in_the_catalogues_order_and_nothing_follows_them() {
    assert_eq!(run("cas.floating"), refused(1, "Incomplete: the next expected token is an action of cas.floating.", &FLOATING));
    assert_eq!(run("cas.floating set"), refused(2, "Incomplete: the next expected token is set's argument setting.", &["setting"]));
    assert_eq!(run("cas.floating set value 2 setting placement.order"), refused(2, "set takes its argument setting here, not value.", &["setting"]));
    assert_eq!(run("cas.floating set setting placement.order"), refused(4, "Incomplete: the next expected token is set's argument value.", &["value"]));
    assert_eq!(run("cas.floating set setting placement.order value"), refused(5, "Incomplete: the next expected token is the value of placement.order.", &[]));
    assert_eq!(run("cas.floating set setting placement.order value 2 value 3"),
        refused(6, "set takes no more arguments: end the command here, or chain a step with \":\".", &[]));
    assert_eq!(run("cas.floating set setting placement.order : reset"), refused(4, "set takes its argument value here, not \":\".", &["value"]));
    assert_eq!(run("cas.floating \"set\" setting placement.order"), refused(1, "An action is a word, not quoted text.", &FLOATING));
    assert_eq!(run("cas.floating set \"setting\" placement.order"), refused(2, "set takes its argument setting here, not setting.", &["setting"]));
    let on = floating_on();
    let on: Vec<&str> = on.iter().map(String::as_str).collect();
    assert_eq!(run("cas.floating set setting \"placement.order\" value 2"), refused(3, "No setting placement.order on cas.floating.", &on));
    // A setting the type turns off is no setting of the capsule's; a reset's choices are the values the person holds.
    assert_eq!(run("cas.floating reset setting layout.edge"), refused(3, "No setting layout.edge on cas.floating.", &["placement.order", "text.name"]));
}

#[test]
fn values_are_read_by_the_settings_value_type() {
    let opacity = |v: &str| run(&format!("cas.floating set setting appearance.opacity value {v}"));
    assert_eq!(opacity("0"), Ok(vec![step("cas.floating", "set", "appearance.opacity", Some(json!(0)))]));
    assert_eq!(opacity("100"), Ok(vec![step("cas.floating", "set", "appearance.opacity", Some(json!(100)))]));
    for bad in ["101", "-1", "1.0", "1e0", "080", "-0", "\"60\"", "99999999999999999999", "true"] {
        assert_eq!(opacity(bad), refused(5, "The value must be a whole number from 0 to 100.", &[]), "{bad}");
    }
    let foldable = |v: &str| run(&format!("cas.floating set setting behaviour.foldable value {v}"));
    assert_eq!(foldable("true"), Ok(vec![step("cas.floating", "set", "behaviour.foldable", Some(json!(true)))]));
    for bad in ["True", "1", "\"true\""] {
        assert_eq!(foldable(bad), refused(5, "The value must be true or false.", &["false", "true"]), "{bad}");
    }
    let display = |v: &str| run(&format!("cas.floating set setting placement.display value {v}"));
    assert_eq!(display("compact"), Ok(vec![step("cas.floating", "set", "placement.display", Some(json!("compact")))]));
    let Err(refusal) = display("tiny") else { panic!("accepted") };
    assert_eq!((refusal.at, refusal.reason.as_str()), (5, "The value must be one of placement.display's choices."));
    assert!(refusal.choices.contains(&"compact".to_string()));
    let transition = |v: &str| run(&format!("cas.floating set setting behaviour.transition_ms value {v}"));
    assert_eq!(transition("250"), Ok(vec![step("cas.floating", "set", "behaviour.transition_ms", Some(json!(250)))]));
    assert_eq!(transition("5001"), refused(5, "The value must be a duration in ms from 0 to 5000.", &[]));
    // Text as a word or quoted, with its escapes; the boundary still checks its length.
    let name = |v: &str| run(&format!("cas.floating set setting text.name value {v}"));
    assert_eq!(name(r#""Say \"hi\" \\ bye""#), Ok(vec![step("cas.floating", "set", "text.name", Some(json!(r#"Say "hi" \ bye"#)))]));
    assert_eq!(name("\"\""), Ok(vec![step("cas.floating", "set", "text.name", Some(json!("")))]));
    let Err(refusal) = name(&format!("\"{}\"", "x".repeat(41))) else { panic!("a 41-byte name was accepted") };
    assert_eq!(refusal.at, 5);
    assert!(refusal.reason.starts_with("The value doesn't fit text.name: "), "{}", refusal.reason);
    // A structured value has no spelling in the grammar, so a set doesn't offer or take its setting.
    assert!(!floating_on().contains(&"text.keywords".to_string()));
    let Err(refusal) = run("cas.floating set setting text.keywords value x") else { panic!("accepted") };
    assert_eq!((refusal.at, refusal.reason.as_str()), (3, "A list value can't be written in a command; change text.keywords in its setting field."));
    assert_eq!(refusal.choices, floating_on());
}

#[test]
fn malformed_text_is_refused_at_its_token() {
    assert_eq!(run("cas.floating set setting text.name value \"open"), refused(5, "Incomplete: the next expected token is the closing \" of the quoted text.", &[]));
    assert_eq!(run(r#"cas.floating set setting text.name value "a\nb""#), refused(5, "In quoted text a backslash comes only before \" or \\.", &[]));
    assert_eq!(run("cas.floating set setting text.name value \"a\"b"), refused(6, "Put a space between tokens.", &[]));
    assert_eq!(run("cas.floating set setting text.name value a\"b\""), refused(6, "Put a space between tokens.", &[]));
    assert_eq!(run("cas.floating set setting text.name value x!"),
        refused(6, "! can't start a token: a word is letters, digits, '.', '_' and '-', and other text goes in double quotes.", &[]));
    // Only spaces separate tokens.
    assert_eq!(run("cas.floating\tset"),
        refused(1, "\t can't start a token: a word is letters, digits, '.', '_' and '-', and other text goes in double quotes.", &[]));
}

#[test]
fn the_reply_has_the_abi_shape() {
    use capsule_runtime::command::reply;
    assert_eq!(reply(&run("cas.floating set setting placement.order value 2 : reset setting placement.order")),
        json!({"steps": [{"capsule": "cas.floating", "action": "set", "setting": "placement.order", "value": 2},
            {"capsule": "cas.floating", "action": "reset", "setting": "placement.order"}]}));
    assert_eq!(reply(&run("cas.floating fly value x")),
        json!({"refused": {"at": 1, "reason": "cas.floating has no action fly.", "choices": FLOATING}}));
    // BRN-0135: an order lists its arguments by the word each was given.
    assert_eq!(reply(&run("cas.floating move after cas.bar.bottom : rename to \"Jot\"")),
        json!({"steps": [{"capsule": "cas.floating", "action": "move", "arguments": {"after": "cas.bar.bottom"}},
            {"capsule": "cas.floating", "action": "rename", "arguments": {"to": "Jot"}}]}));
}

/// Goal 5 (REQ-0048): the command bar suggests from the parser's choices, so an incomplete command names the valid next
/// tokens: a capsule's name where a capsule comes, and a setting's allowed values where its value comes.
#[test]
fn an_incomplete_command_offers_the_valid_next_tokens() {
    let ids = starts();
    let ids: Vec<&str> = ids.iter().map(String::as_str).collect();
    assert!(ids.contains(&"\"Floating note\"") && ids.contains(&"cas.header.home"), "{ids:?}");
    assert_eq!(&ids[ids.len() - EFFECTS.len()..], &EFFECTS, "the effects come last");
    let first = "Incomplete: the next expected token is a capsule's id or title.";
    assert_eq!(run(""), refused(0, first, &ids));
    assert_eq!(run(": cas.floating reset setting text.name"), refused(0, first, &ids));
    // After a colon the previous capsule's actions come first, then any capsule.
    let mut next = FLOATING.to_vec();
    next.extend(&ids);
    assert_eq!(run("cas.floating reset setting text.name :"),
        refused(5, "Incomplete: the next expected token is a capsule, or an action of cas.floating.", &next));
    // A choice setting offers its values, a bool true and false as the parser reads them, and a number or text nothing.
    let display = "Incomplete: the next expected token is the value of placement.display.";
    let Err(refusal) = run("cas.floating set setting placement.display value") else { panic!("accepted") };
    assert_eq!((refusal.at, refusal.reason.as_str()), (5, display));
    let Err(wrong) = run("cas.floating set setting placement.display value tiny") else { panic!("accepted") };
    assert_eq!(refusal.choices, wrong.choices, "the values offered are the values the parser accepts");
    assert!(refusal.choices.contains(&"compact".to_string()), "{:?}", refusal.choices);
    for value in &refusal.choices {
        assert!(run(&format!("cas.floating set setting placement.display value {value}")).is_ok(), "{value}");
    }
    assert_eq!(run("cas.floating set setting behaviour.foldable value"),
        refused(5, "Incomplete: the next expected token is the value of behaviour.foldable.", &["false", "true"]));
    assert_eq!(run("cas.floating set setting behaviour.foldable value :"),
        refused(5, "Incomplete: the next expected token is the value of behaviour.foldable.", &["false", "true"]));
    assert_eq!(run("cas.floating set setting appearance.opacity value"),
        refused(5, "Incomplete: the next expected token is the value of appearance.opacity.", &[]));
    assert_eq!(run("cas.floating set setting text.name value"),
        refused(5, "Incomplete: the next expected token is the value of text.name.", &[]));
}

/// Goal 5, review round 1: the parser takes only the steps the store takes, so text it reads to steps is never refused
/// on Enter and its preview is what saving gives. A set needs a setting with a personal scope (the store refuses any
/// other scope, A_VALUE_SCOPE); a reset needs a value of the person's own (store.ts commandPlan). Each is refused at the
/// setting with the reason and the settings the action can change, alone or after a valid step.
#[test]
fn a_command_names_only_settings_its_action_can_change() {
    let set = floating_on();
    for system in ["lifecycle.protected", "logic.queue_policy"] {
        assert!(!set.contains(&system.to_string()), "{system} is offered to set");
    }
    let protected = "lifecycle.protected takes no value of your own (only system values), so a command can't set it.";
    let set: Vec<&str> = set.iter().map(String::as_str).collect();
    assert_eq!(run("cas.floating set setting lifecycle.protected value true"), refused(3, protected, &set));
    assert_eq!(run("cas.floating set setting appearance.opacity value 60 : set setting lifecycle.protected value true"),
        refused(9, protected, &set));
    // A reset offers and takes only the values the person holds.
    let held = ["placement.order", "text.name"];
    assert_eq!(run("cas.floating reset setting"), refused(3, "Incomplete: the next expected token is the setting's id.", &held));
    let unheld = "You have no value of your own of appearance.opacity on cas.floating to reset.";
    assert_eq!(run("cas.floating reset setting appearance.opacity"), refused(3, unheld, &held));
    assert_eq!(run("cas.floating set setting appearance.opacity value 60 : reset setting appearance.opacity"), refused(9, unheld, &held));
    assert_eq!(run("cas.floating reset setting placement.order : reset setting appearance.opacity"), refused(7, unheld, &held));
    assert_eq!(Session::new(image(), "en-GB").command("cas.floating reset setting", &Inputs::new()),
        refused(3, "You have no values of your own on cas.floating to reset.", &[]));
    // A set and a reset of the same setting, in each order: a held value takes both; an unheld one refuses the reset,
    // as the store would refuse it before sending anything.
    assert_eq!(run("cas.floating set setting placement.order value 2 : reset setting placement.order"), Ok(vec![
        step("cas.floating", "set", "placement.order", Some(json!(2))), step("cas.floating", "reset", "placement.order", None)]));
    assert_eq!(run("cas.floating reset setting placement.order : set setting placement.order value 2"), Ok(vec![
        step("cas.floating", "reset", "placement.order", None), step("cas.floating", "set", "placement.order", Some(json!(2)))]));
    assert_eq!(run("cas.floating reset setting appearance.opacity : set setting appearance.opacity value 60"), refused(3, unheld, &held));
}

#[test]
fn a_reset_with_nothing_held_says_so_at_once() {
    let none = |text: &str| Session::new(image(), "en-GB").command(text, &Inputs::new());
    assert_eq!(none("cas.header.home reset setting"),
        refused(3, "You have no values of your own on cas.header.home to reset.", &[]));
    // A named setting keeps its own reason.
    assert_eq!(none("cas.header.home reset setting text.name"),
        refused(3, "You have no value of your own of text.name on cas.header.home to reset.", &[]));
}


/// Goal 16 (REQ-0050, decision matrix_in_app_map): the command bar's suggestions come from the capability matrix. For
/// every capsule in the CAS image, the actions a command offers after its id are its type's actions_accepted in
/// capsuleer-schemas/matrix/types.json, in that order, but press (BRN-0135), which only a capsule a script's button
/// trigger names takes.
#[test]
fn the_actions_a_command_offers_are_its_types_matrix_row() {
    let matrix: Json = serde_json::from_slice(include_bytes!("../../../capsuleer-schemas/matrix/types.json")).unwrap();
    let raw: Json = serde_json::from_slice(include_bytes!("../../../app/cas-image.json")).unwrap();
    let row = |t: &str| -> Vec<String> {
        let found = matrix["types"].as_array().unwrap().iter().find(|r| r["id"] == t).unwrap_or_else(|| panic!("no matrix row for {t}"));
        found["actions_accepted"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect()
    };
    let mut offered = 0;
    for (id, entry) in raw["capsules"].as_object().unwrap() {
        let pressable = entry["capabilities"].as_array().unwrap().iter().any(|a| a == "press");
        let actions: Vec<String> = row(entry["declaration"]["type"]["id"].as_str().unwrap()).into_iter()
            .filter(|a| a != "press" || pressable).collect();
        let refusal = Session::new(image(), "en-GB").command(id, &Inputs::new()).unwrap_err();
        assert_eq!((refusal.at, &refusal.choices), (1, &actions), "{id}");
        offered += usize::from(!actions.is_empty());
    }
    assert!(offered > 0, "some capsule offers an action");
}

/// Goal 25a (REQ-0048): read with the capsule that has focus, a first step may leave it unnamed, the focused capsule's
/// actions come first where the first capsule goes, and the capsule the text is on is the last one it reached.
#[test]
fn a_focused_capsule_stands_in_for_the_first_steps() {
    use capsule_runtime::command::{reply_on, On};
    let session = Session::new(image(), "en-GB");
    let floating = || Some(On { capsule: "cas.floating".into(), title: "Floating note".into() });
    let home = || Some(On { capsule: "cas.header.home".into(), title: "Home".into() });
    let read = |text: &str, focus: Option<&str>| session.command_on(text, &held(), focus);
    assert_eq!(read("set setting placement.order value 2 : reset setting placement.order", Some("cas.floating")),
        (Ok(vec![step("cas.floating", "set", "placement.order", Some(json!(2))), step("cas.floating", "reset", "placement.order", None)]), floating()));
    // Where the first capsule goes, the focused capsule's actions come first, then every capsule, then the effects.
    let choices: Vec<String> = FLOATING.map(String::from).into_iter().chain(starts()).collect();
    assert_eq!(read("", Some("cas.floating")), (Err(CommandRefusal { at: 0,
        reason: "Incomplete: the next expected token is a capsule, or an action of cas.floating.".into(), choices }), floating()));
    // Naming a capsule moves the command onto it as soon as the name is whole; a part of a name leaves it where it was.
    assert_eq!(read("cas.header.home", Some("cas.floating")).1, home());
    assert_eq!(read("cas.header.ho", Some("cas.floating")).1, floating());
    assert_eq!(read("cas.header.home set setting text.name value \"Start\"", Some("cas.floating")),
        (Ok(vec![step("cas.header.home", "set", "text.name", Some(json!("Start")))]), home()));
    // A title names its capsule as an id does.
    assert_eq!(read("\"Floating note\" ", None).1, floating());
    // Without a focus the first step still names its capsule, and nothing is on a capsule until one is named.
    assert_eq!(read("set setting placement.order value 2", None).0.unwrap_err().at, 0);
    assert_eq!(read("", None).1, None);
    assert_eq!(read("cas.floating rename", None).1, floating());
    // A focus that isn't a capsule in the image is refused, not guessed.
    assert_eq!(read("set", Some("cas.nothing")),
        (refused(0, "The focused capsule cas.nothing isn't in the image.", &[]), None));
    assert_eq!(reply_on(&read("set setting placement.order value 2", Some("cas.floating")).0, &floating()),
        json!({"steps": [{"capsule": "cas.floating", "action": "set", "setting": "placement.order", "value": 2}],
            "on": {"capsule": "cas.floating", "title": "Floating note"}}));
}

/// Goal 25c: a step may be an effect in the core catalogue, with its ports by name in the catalogue's order. It names no
/// capsule the text is on, and a follow-up after it is on the capsule before it.
#[test]
fn an_effect_step_names_its_ports_and_leaves_the_capsule_as_it_was() {
    let session = Session::new(image(), "en-GB");
    let read = |text: &str| session.command_on(text, &held(), None);
    let notify = || effect("notify", json!({"to": "owner", "message": "cas.command.saved"}));
    let (result, on) = read("notify to owner message cas.command.saved");
    assert_eq!((result, on.map(|on| on.capsule)), (Ok(vec![notify()]), None));
    let (result, on) = read("cas.floating set setting appearance.opacity value 60 : notify to owner message cas.command.saved : reset setting placement.order");
    assert_eq!(result, Ok(vec![step("cas.floating", "set", "appearance.opacity", Some(json!(60))), notify(),
        step("cas.floating", "reset", "placement.order", None)]));
    assert_eq!(on.map(|on| on.capsule), Some("cas.floating".to_string()));
    // A capsule port takes a capsule by id or title.
    assert_eq!(read("open_capsule capsule \"Floating note\"").0, Ok(vec![effect("open_capsule", json!({"capsule": "cas.floating"}))]));
    // Each port comes by name, in order; a text key must be one the app has text for.
    assert_eq!(read("notify message cas.command.saved").0, refused(1, "notify takes its port to here, not message.", &["to"]));
    assert_eq!(read("notify to owner").0, refused(3, "Incomplete: the next expected token is notify's port message.", &["message"]));
    assert_eq!(read("notify to owner message cas.nothing").0, refused(4, "The app has no en-GB text cas.nothing.", &[]));
    assert_eq!(read("notify to owner message cas.command.saved again").0,
        refused(5, "notify takes no more ports: end the command here, or chain a step with \":\".", &[]));
    // A quoted first token is always a capsule, so a capsule may still be titled like an effect.
    assert!(read("\"notify\" set setting text.name value x").0.unwrap_err().reason.starts_with("No capsule \"notify\""));
    // The host's reply lists the effects apart from the steps.
    assert_eq!(capsule_runtime::command::reply(&read("cas.floating set setting appearance.opacity value 60 : notify to owner message cas.command.saved").0),
        json!({"steps": [{"capsule": "cas.floating", "action": "set", "setting": "appearance.opacity", "value": 60}],
            "effects": [{"effect": "notify", "ports": {"to": "owner", "message": "cas.command.saved"}}]}));
}

/// BRN-0135: where a step starts, each capsule that takes an action is offered once, by its title when that names it
/// alone and by its id otherwise, and each name offered reads back as that capsule.
#[test]
fn every_capsule_offered_where_a_step_starts_reads_back_as_itself() {
    let offered = starts();
    let names = &offered[..offered.len() - EFFECTS.len()];
    let session = Session::new(image(), "en-GB");
    let mut seen = std::collections::BTreeSet::new();
    for name in names {
        let (_, on) = session.command_on(&format!("{name} "), &held(), None);
        let on = on.unwrap_or_else(|| panic!("{name} names no capsule"));
        assert!(seen.insert(on.capsule.clone()), "{} offered twice", on.capsule);
    }
    let raw: Json = serde_json::from_slice(include_bytes!("../../../app/cas-image.json")).unwrap();
    let acting = raw["capsules"].as_object().unwrap().values().filter(|c| !c["capabilities"].as_array().unwrap().is_empty()).count();
    assert_eq!(seen.len(), acting, "each capsule that takes an action is offered");
    // Titles stand in for ids where they name a capsule alone; a shared title (Home) leaves its capsules by id.
    assert!(names.contains(&"\"Floating note\"".to_string()) && !names.contains(&"cas.floating".to_string()));
    assert!(names.contains(&"cas.header.home".to_string()) && !names.contains(&"Home".to_string()));
}

/// BRN-0135 (core 24): focus, hide, show, press, rename and move are orders on the capsule, chained and followed up as
/// set and reset are, each taken only by a capsule whose capability list has it.
#[test]
fn orders_name_their_capsule_and_arguments() {
    assert_eq!(run("\"Floating note\" focus : hide : show"), Ok(vec![order("cas.floating", "focus", json!({})),
        order("cas.floating", "hide", json!({})), order("cas.floating", "show", json!({}))]));
    // Move takes one of its words, then a capsule by id or title; rename a name of the person's own.
    for word in ["after", "before", "into", "next_to"] {
        assert_eq!(run(&format!("cas.floating move {word} \"Workspace status\"")),
            Ok(vec![order("cas.floating", "move", json!({word: "cas.bar.bottom"}))]), "{word}");
    }
    assert_eq!(run("cas.floating move beside cas.bar.bottom"),
        refused(2, "move takes one of after, before, into, next_to here, not beside.", &["after", "before", "into", "next_to"]));
    assert_eq!(run("cas.floating move"),
        refused(2, "Incomplete: the next expected token is move's argument to.", &["after", "before", "into", "next_to"]));
    let Err(missing) = run("cas.floating move next_to") else { panic!("accepted") };
    assert_eq!((missing.at, missing.reason.as_str()), (3, "Incomplete: the next expected token is the capsule cas.floating goes next to."));
    assert!(missing.choices.contains(&"\"Workspace status\"".to_string()), "{:?}", missing.choices);
    assert!(!missing.choices.contains(&"\"Floating note\"".to_string()), "a capsule isn't offered a place beside itself");
    assert!(!missing.choices.contains(&"layouts.ann.evening".to_string()), "only drawn capsules are places");
    assert!(run("cas.floating move after layouts.ann.evening").is_ok(), "an undrawn capsule still names itself; the bar refuses the place");
    assert_eq!(run("cas.floating move after \"Floating note\"").unwrap_err().reason, "cas.floating can't move after itself.");
    assert_eq!(run("cas.floating rename to \"Jot pad\""), Ok(vec![order("cas.floating", "rename", json!({"to": "Jot pad"}))]));
    assert_eq!(run("cas.floating rename to \" \""), refused(3, "A name can't be empty.", &[]));
    assert_eq!(run("cas.floating rename to"), refused(3, "Incomplete: the next expected token is the name to give cas.floating.", &[]));
    assert!(run(&format!("cas.floating rename to \"{}\"", "x".repeat(41))).unwrap_err().reason.starts_with("The value doesn't fit text.name: "));
    // Press only where a script's button trigger names the capsule (Tea's Steep button).
    assert_eq!(run("cas.pages.tea.steep press"), Ok(vec![order("cas.pages.tea.steep", "press", json!({}))]));
    assert_eq!(run("cas.floating press"), refused(1, "cas.floating has no action press.", &FLOATING));
    // Orders and setting steps chain, and the text is on the last capsule named.
    let (result, on) = Session::new(image(), "en-GB").command_on(
        "cas.floating focus : move into cas.bar.bottom : set setting appearance.opacity value 60 : cas.pages.tea.steep press", &held(), None);
    assert_eq!(result, Ok(vec![order("cas.floating", "focus", json!({})), order("cas.floating", "move", json!({"into": "cas.bar.bottom"})),
        step("cas.floating", "set", "appearance.opacity", Some(json!(60))), order("cas.pages.tea.steep", "press", json!({}))]));
    assert_eq!(on.map(|on| on.capsule), Some("cas.pages.tea.steep".to_string()));
}

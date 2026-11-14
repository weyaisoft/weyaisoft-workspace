//! Issue 584: an event trigger hears its event only from the capsules it names (from). On the CAS image, which also
//! carries the schema examples' apps, Wholesale's selection script runs for a row of Wholesale's own table and is
//! refused for any other table's (Shopping's among them); Door's guest-name script runs for Door's guest field and is
//! refused for Door's group field, Shopping's item field and the examples' own text input.
use capsule_runtime::{Image, Inputs, Session};
use serde_json::{json, Value as Json};

const IMAGE: &[u8] = include_bytes!("../../../app/cas-image.json");
const AT: i64 = 1_794_528_000_000;

/// Runs the script from its trigger with the payload: the steps it took, or the runtime's refusal as code and reason.
fn run(script: &str, trigger: &str, payload: Json) -> Result<Vec<String>, String> {
    let image = Image::load(IMAGE).expect("the CAS image loads");
    let mut session = Session::new(&image, "en-GB");
    let inputs = payload.as_object().unwrap().iter().fold(Inputs::new().at(AT), |i, (port, v)| i.json(trigger, port, v.clone()));
    session.run(script, trigger, &inputs).map(|r| {
        assert_eq!(r.failure, None, "{script} ran without failing: {:?}", r.steps);
        r.steps
    }).map_err(|r| format!("{} {}", r.code, r.message))
}

#[test]
fn a_row_selected_in_another_table_does_not_run_wholesales_script() {
    let (script, start) = ("cas.pages.wholesale.on_select", "cas.pages.wholesale.on_select.start");
    let own = run(script, start, json!({"capsule": "cas.pages.wholesale.table", "row": 1, "key": "AR-1141"}));
    assert!(own.as_ref().is_ok_and(|steps| steps.contains(&"cas.pages.wholesale.on_select.focus".to_string())), "{own:?}");
    for other in ["sales.table", "shop.pages.list.table"] {
        assert_eq!(run(script, start, json!({"capsule": other, "row": 0, "key": "A-1"})),
            Err(format!("R_TRIGGER {start} listens only to cas.pages.wholesale.table, and the event came from {other}")));
    }
}

#[test]
fn text_entered_in_another_input_does_not_run_doors_guest_script() {
    let (script, named) = ("cas.pages.tally.tally_script", "cas.pages.tally.tally_script.named");
    let own = run(script, named, json!({"capsule": "cas.pages.tally.add.guest", "value": "Ada"}));
    assert!(own.is_ok(), "{own:?}");
    for other in ["cas.pages.tally.add.group", "shop.pages.list.form.item", "tally.guest"] {
        assert_eq!(run(script, named, json!({"capsule": other, "value": "Ada"})),
            Err(format!("R_TRIGGER {named} listens only to cas.pages.tally.add.guest, and the event came from {other}")));
    }
}

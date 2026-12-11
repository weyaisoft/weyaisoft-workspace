// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0031 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0012 ARC-0013 ARC-0015 IMP-0011 IMP-0016 TST-0025
//! Goal 12 (REQ-0040, "a script that triggers itself is refused"): capc refuses a script whose writes fire another
//! script's trigger, and so on back to it, as it refuses a script that fires its own. examples/invalid/
//! state-chain-self-trigger.json pins the full check's reason; these tests cover an incremental check, which selects
//! only what a change touches, closing a loop through a script it didn't select: it refuses both scripts, as the full
//! check does. A loop through a named event or variable shares that capsule, which pulls the other script into the
//! selection; one through the engine's state.changed shares nothing, so only a check over the whole world finds it.
mod support;
use serde_json::Value;
use support::*;

const CHAIN: &str = "examples/invalid/state-chain-self-trigger.json";
const EMIT: &str = "lifetimes.run.emit";
const WATCH_VARIABLE: &str = "lifetimes.watch_variable";

/// The chain example's puts.
fn puts() -> Vec<Value> {
    read(CHAIN)["put"].as_array().unwrap().clone()
}
/// The state-and-time world with the chain example's puts applied but the emit and watch_variable's budget for it:
/// lifetimes.watch_event sets lifetimes.person, which fires lifetimes.watch_variable, which writes nothing yet, so
/// there is no loop.
/// script-tests.json is left out, since its tests bind the steps the example moves. lifetimes.run takes only the new
/// flow: the emit is still its own here, so it keeps the budget it has for it.
fn one_way() -> Vec<(String, Value)> {
    let mut docs = world(&["state-and-time"]);
    for put in puts().into_iter().filter(|p| ![EMIT, WATCH_VARIABLE].contains(&p["capsule"]["id"].as_str().unwrap())) {
        let capsule = capsule_mut(&mut docs, put["capsule"]["id"].as_str().unwrap());
        if put["capsule"]["id"] == "lifetimes.run" { capsule["flow"] = put["capsule"]["flow"].clone() } else { *capsule = put["capsule"].clone() }
    }
    docs
}

#[test]
fn the_world_with_one_way_between_the_scripts_is_accepted() {
    let report = check(&one_way(), &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
}

#[test]
fn an_incremental_check_refuses_a_loop_it_closes_through_a_script_it_did_not_select() {
    let mut session = session(&one_way());
    assert!(session.check_documents(&[], 0).accepted());
    // The change only puts the emit under lifetimes.watch_variable (and its budget for it); watch_event is unchanged.
    let mut change = read(CHAIN);
    change["put"] = Value::Array(puts().into_iter()
        .filter(|p| [EMIT, WATCH_VARIABLE].contains(&p["capsule"]["id"].as_str().unwrap())).collect());
    let text = change.to_string();
    let incremental = session.check_documents(&[("chain", &text)], 0);
    assert_eq!(reasons(&incremental), reasons(&session.check_full_documents(&[("chain", &text)], 0)), "the same report as a full check");
    for (script, other) in [("lifetimes.watch_event", "lifetimes.watch_variable"), ("lifetimes.watch_variable", "lifetimes.watch_event")] {
        let want = format!("script re-triggers itself through other scripts: {script} fires {other}, which fires {script}");
        assert!(incremental.refusals.iter().any(|d| d.code == "L_RETRIGGER" && d.capsule == script && d.message == want),
            "{want}: {:?}", reasons(&incremental));
    }
}

#[test]
fn an_incremental_check_of_a_change_that_touches_no_script_accepts_what_a_full_check_accepts() {
    let mut session = session(&one_way());
    assert!(session.check_documents(&[], 0).accepted());
    // The panel's reading starts at 2 rather than 1: a change to what it means, so the logic (and the loop pass) runs
    // again, and the one-way world still has no loop.
    let mut panel = one_way().into_iter().find_map(|(_, doc)| doc["capsules"].as_array()
        .and_then(|cs| cs.iter().find(|c| c["id"] == "lifetimes.panel").cloned())).unwrap();
    panel["revision"] = (panel["revision"].as_u64().unwrap() + 1).into();
    assert_eq!(panel["state_fields"]["reading"]["default"], "1");
    panel["state_fields"]["reading"]["default"] = "2".into();
    let mut change = read(CHAIN);
    change["put"] = serde_json::json!([{"capsule": panel, "replaces_revision": panel["revision"].as_u64().unwrap() - 1}]);
    let text = change.to_string();
    let incremental = session.check_documents(&[("panel", &text)], 0);
    assert_eq!(reasons(&incremental), reasons(&session.check_full_documents(&[("panel", &text)], 0)));
    assert!(incremental.accepted(), "{:?}", reasons(&incremental));
}

/// The state-and-time world with lifetimes.watch_clock waiting for the engine's state.changed and emitting
/// lifetimes.input (lifetimes.run.emit moved under it and pointed at that event, with lifetimes.run's budget for it): a
/// write to lifetimes.person, the capsule it listens to, fires watch_clock, which fires lifetimes.watch_event,
/// which writes nothing yet, so there is no loop.
fn through_the_engine() -> Vec<(String, Value)> {
    let mut docs = world(&["state-and-time"]);
    capsule_mut(&mut docs, "lifetimes.watch_clock.start")["logic"]["op"] =
        serde_json::json!({"name": "trigger", "on": "event", "ref": "state.changed", "from": ["lifetimes.person"]});
    let emit = capsule_mut(&mut docs, EMIT);
    emit["home"]["capsule"] = "lifetimes.watch_clock".into();
    emit["logic"]["op"]["event"] = "lifetimes.input".into();
    capsule_mut(&mut docs, "lifetimes.watch_clock")["logic"]["op"]["max_effects"] = 1.into();
    capsule_mut(&mut docs, "lifetimes.run")["logic"]["op"]["max_effects"] = 0.into();
    docs
}

#[test]
fn an_incremental_check_refuses_a_loop_it_closes_through_the_engines_state_changed_event() {
    let mut session = session(&through_the_engine());
    let base = session.check_documents(&[], 0);
    assert!(base.accepted(), "{:?}", reasons(&base));
    // The change moves lifetimes.run.set under watch_event; nothing it touches names watch_clock or state.changed.
    let mut change = read(CHAIN);
    change["put"] = Value::Array(puts().into_iter()
        .filter(|p| ["lifetimes.watch_event", "lifetimes.run.set", "lifetimes.run"].contains(&p["capsule"]["id"].as_str().unwrap())).collect());
    let text = change.to_string();
    let incremental = session.check_documents(&[("engine", &text)], 0);
    assert_eq!(reasons(&incremental), reasons(&session.check_full_documents(&[("engine", &text)], 0)), "the same report as a full check");
    for (script, other) in [("lifetimes.watch_event", "lifetimes.watch_clock"), ("lifetimes.watch_clock", "lifetimes.watch_event")] {
        let want = format!("script re-triggers itself through other scripts: {script} fires {other}, which fires {script}");
        assert!(incremental.refusals.iter().any(|d| d.code == "L_RETRIGGER" && d.capsule == script && d.message == want),
            "{want}: {:?}", reasons(&incremental));
    }
}

/// The logic-script world where alerts.log, which alerts.on_alert calls, also emits alerts.alert, the event on_alert
/// waits for: a rule alerts.log.raise (a copy of alerts.log.yes) homed under it, with budgets for the emit in both
/// scripts. A call runs in the caller's run, so on_alert fires itself through the script it calls.
fn calling_back() -> Vec<(String, Value)> {
    let mut docs = world(&["logic-script"]);
    let mut raise = capsule_mut(&mut docs, "alerts.log.yes").clone();
    raise["id"] = "alerts.log.raise".into();
    raise["logic"]["op"] = serde_json::json!({"name": "emit", "event": "alerts.alert", "needs_approval": false});
    raise.as_object_mut().unwrap().remove("ports");
    raise["bindings"] = serde_json::json!(["when", "who"].map(|port| serde_json::json!({"port": port, "source": {"kind": "context", "ref": "example.input"}})));
    docs.iter_mut().find(|(_, doc)| doc["capsules"].as_array().is_some_and(|cs| cs.iter().any(|c| c["id"] == "alerts.log")))
        .unwrap().1["capsules"].as_array_mut().unwrap().push(raise);
    capsule_mut(&mut docs, "alerts.log")["logic"]["op"]["max_effects"] = 1.into();
    capsule_mut(&mut docs, "alerts.on_alert")["logic"]["op"]["max_effects"] = 17.into();
    docs
}

#[test]
fn a_script_that_fires_itself_through_a_script_it_calls_is_refused() {
    let report = check(&calling_back(), &[]);
    let want = "script directly re-triggers itself through alerts.on_alert.start";
    assert!(report.refusals.iter().any(|d| d.code == "L_RETRIGGER" && d.capsule == "alerts.on_alert" && d.message == want),
        "{want}: {:?}", reasons(&report));
    assert_eq!(report.refusals.len(), 1, "only on_alert is refused; alerts.log waits for a call: {:?}", reasons(&report));
}

/// observability with observe-review-regressions, `script`'s start step waiting for observability.changed, which a program the
/// script runs emits.
fn waiting_for_its_program(script: &str) -> Vec<(String, Value)> {
    let mut docs = world(&["observability", "observe-review-regressions"]);
    capsule_mut(&mut docs, &format!("{script}.start"))["logic"]["op"] =
        serde_json::json!({"name": "trigger", "on": "event", "ref": "observability.changed"});
    docs
}

#[test]
fn a_script_that_fires_itself_through_a_program_it_uses_or_maps_over_is_refused() {
    // reviewchecks.script uses reviewchecks.emitter; reviewchecks.map_script maps over reviewchecks.mapper. Each
    // program emits observability.changed.
    for script in ["reviewchecks.script", "reviewchecks.map_script"] {
        let report = check(&waiting_for_its_program(script), &[]);
        let want = format!("script directly re-triggers itself through {script}.start");
        assert!(report.refusals.iter().any(|d| d.code == "L_RETRIGGER" && d.capsule == script && d.message == want),
            "{want}: {:?}", reasons(&report));
        assert_eq!(report.refusals.len(), 1, "{script}: {:?}", reasons(&report));
    }
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0025
// trace: TST-0022
//! Ticket 1268 acceptance tests: a Session runs the image's state machines (capsuleer-schemas/README.md, "State
//! machines"). Production code is unchanged; on main every test fails at the missing API below.
//!
//! Contract the runtime must supply as inherent Session methods (Rust prefers them over the test-only fallback):
//! - `start_machine(machine, &Inputs) -> Result<MachineRun, Refusal>` enters the initial state and runs its entry
//!   actions in order. `machine_event(machine, event, &Inputs) -> Result<MachineRun, Refusal>` dispatches one event.
//!   The machine's current state and local variables live in the Session between calls.
//! - Inputs carry the event's context the way host context reaches any capsule: per capsule and port (a guard's
//!   `input` rule, a record_make's bound ports, an effect's bound parameters), plus the recorded clock and settings.
//! - `MachineRun` has public fields `state: String` (the state after the call; the state before it when the call
//!   failed), `transitions: Vec<(String, String)>` (from, to) in dispatch order, `actions: Vec<String>` (entry and
//!   exit action capsules invoked, in order), `effects: Vec<Effect>` (host requests, as a script's effect steps make
//!   them), `failure: Option<Runtime>` (the coded error), and `variables: BTreeMap<String, Runtime>` (the machine's
//!   local variables after the call; their values before it when the call failed).
//! - A malformed call is a Refusal, not a run: an unknown machine, an uncatalogued event, an event before start.
//!
//! The lead's correction to done line 2 (ticket 1268): an event takes at most one transition; it is not checked again
//! from the new state. The CAS bar and layout toggle one step per gesture.press, their guard true included. With one
//! transition per event, max_steps_per_event (at least 1) can't be exceeded, so no test reaches that cap.
use capsule_runtime::{Effect, Image, Inputs, Refusal, Runtime, Session, Value};
use serde_json::{json, Value as Json};
use std::collections::BTreeMap;
use std::sync::OnceLock;
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_793_059_200_000;
const PRESS: &str = "gesture.press";
// Ticket 2529: the pop-out machine moves on the menu's Pop out and Dock entries, not on a long press or a press.
const POP_OUT: &str = "menu.pop_out";
const DOCK: &str = "menu.dock";
const DRAG: &str = "gesture.drag";

/// The test-only stand-in for the runtime's result type; field names are the contract above.
#[allow(dead_code)]
struct PendingMachineRun {
    state: String,
    transitions: Vec<(String, String)>,
    actions: Vec<String>,
    effects: Vec<Effect>,
    failure: Option<Runtime>,
    variables: BTreeMap<String, Runtime>,
}
#[allow(dead_code)]
trait MissingMachineApi {
    fn start_machine(&mut self, machine: &str, inputs: &Inputs) -> Result<PendingMachineRun, Refusal>;
    fn machine_event(&mut self, machine: &str, event: &str, inputs: &Inputs) -> Result<PendingMachineRun, Refusal>;
}
impl MissingMachineApi for Session<'_> {
    fn start_machine(&mut self, _: &str, _: &Inputs) -> Result<PendingMachineRun, Refusal> {
        panic!("ticket 1268: Session::start_machine is missing")
    }
    fn machine_event(&mut self, _: &str, _: &str, _: &Inputs) -> Result<PendingMachineRun, Refusal> {
        panic!("ticket 1268: Session::machine_event is missing")
    }
}

/// The valid corpus image, as tests/scripts.rs emits it: state-machines.json carries the four CAS machines.
fn corpus() -> &'static Image {
    static IMAGE: OnceLock<Image> = OnceLock::new();
    IMAGE.get_or_init(|| Image::load(&capsule_compiler::emit(&capsule_compiler::Options::default()).expect("the valid corpus emits")).unwrap())
}
/// state-machines.json alone, changed and compiled through the real checker.
fn machines(change: impl FnOnce(&mut Vec<(String, Json)>)) -> Image {
    let mut docs = compiler_support::world(&["state-machines"]);
    change(&mut docs);
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("invalid machine fixture: {:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}
fn machine(docs: &mut [(String, Json)], id: &str) -> Json {
    compiler_support::capsule_mut(docs, id)["machine"].clone()
}
fn set_machine(docs: &mut [(String, Json)], id: &str, m: Json) {
    compiler_support::capsule_mut(docs, id)["machine"] = m;
}
fn known(v: Json) -> Option<Json> {
    Some(json!({"state":"known","value":v}))
}
fn at() -> Inputs {
    Inputs::new().at(AT)
}
fn guard(machine: &str, allowed: bool) -> Inputs {
    at().json(&format!("{machine}.allowed"), "out", json!(allowed))
}
fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
    list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
}
fn ids(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}
// Macros, not functions: the field types are the runtime's once it exists, and the stand-in's on main.
macro_rules! var {
    ($run:expr, $id:expr) => { $run.variables.get($id).map(|r: &Runtime| r.to_json()) };
}
macro_rules! code {
    ($run:expr) => { match &$run.failure { Some(Runtime::Error { code, .. }) => code.clone(), other => format!("{other:?}") } };
}

#[test]
fn popout_starts_docked_pops_out_on_the_menu_entry_and_docks_on_a_guarded_dock() {
    let (m, value, open) = ("casmachines.popout", "casmachines.popout.value", "casmachines.popout.open");
    let mut session = Session::new(corpus(), "en-GB");
    let start = session.start_machine(m, &at()).unwrap();
    assert_eq!(start.failure, None);
    assert_eq!(start.state, "docked");
    assert_eq!(start.actions, ids(&["casmachines.popout.reset"]), "initial entry runs when the machine starts");
    assert!(start.transitions.is_empty() && start.effects.is_empty());
    assert_eq!(var!(start, value), known(json!("docked")));

    // Entry actions run in order: apply sets the local mode, then open asks the host for open_capsule.
    let open_inputs = at().json(open, "capsule", json!(m));
    let opened = session.machine_event(m, POP_OUT, &open_inputs).unwrap();
    assert_eq!(opened.failure, None);
    assert_eq!(opened.state, "floating");
    assert_eq!(opened.transitions, pairs(&[("docked", "floating")]));
    assert_eq!(opened.actions, ids(&["casmachines.popout.apply", open]));
    assert_eq!(opened.effects.len(), 1);
    assert_eq!(opened.effects[0].step, open);
    assert_eq!(opened.effects[0].action, "open_capsule");
    assert_eq!(opened.effects[0].ports["capsule"], Runtime::Known(Value::Ref(m.into())));
    assert_eq!(var!(opened, value), known(json!("floating")));
    assert_eq!(session.shared(value), None, "a machine's local variable is not a shared variable");

    // A guard selects only on a known true: unknown and false leave state, variables and the host untouched.
    for inputs in [at(), guard(m, false)] {
        let stay = session.machine_event(m, DOCK, &inputs).unwrap();
        assert_eq!(stay.failure, None);
        assert_eq!(stay.state, "floating");
        assert!(stay.transitions.is_empty() && stay.actions.is_empty() && stay.effects.is_empty());
        assert_eq!(var!(stay, value), known(json!("floating")));
    }

    // Exit actions run before the state changes, then the target's entry actions.
    let back = session.machine_event(m, DOCK, &guard(m, true)).unwrap();
    assert_eq!(back.failure, None);
    assert_eq!(back.state, "docked");
    assert_eq!(back.transitions, pairs(&[("floating", "docked")]));
    assert_eq!(back.actions, ids(&["casmachines.popout.reset", "casmachines.popout.reset"]));
    assert_eq!(var!(back, value), known(json!("docked")));
}

#[test]
fn a_guard_a_secret_decides_marks_the_instance_and_every_later_run_on_it() {
    let (m, open) = ("casmachines.popout", "casmachines.popout.open");
    // The corpus with no labels but, when asked, a secret popout guard.
    let image = |secret: bool| {
        let mut json: Json = serde_json::from_slice(&capsule_compiler::emit(&capsule_compiler::Options::default()).unwrap()).unwrap();
        for c in json["capsules"].as_object_mut().unwrap().values_mut() { c.as_object_mut().unwrap().remove("confidential"); }
        if secret { json["capsules"]["casmachines.popout.allowed"]["confidential"] = json!({"outcome": true}); }
        Image::load(&serde_json::to_vec(&json).unwrap()).unwrap()
    };
    let pop = || at().json(open, "capsule", json!(m));
    let crossed = |image: &Image| {
        let mut session = Session::new(image, "en-GB");
        vec![session.start_machine(m, &at()).unwrap().reached_secret(), session.machine_event(m, POP_OUT, &pop()).unwrap().reached_secret(),
            session.machine_event(m, DOCK, &guard(m, true)).unwrap().reached_secret(), session.machine_event(m, POP_OUT, &pop()).unwrap().reached_secret()]
    };
    assert_eq!(crossed(&image(false)), vec![false; 4]);
    // Popping out reads no guard. Docking does, so whether the popout docked is the secret, and so is every later run
    // on the instance, which starts from the state the dock left.
    assert_eq!(crossed(&image(true)), vec![false, false, true, true]);
}

#[test]
fn an_event_with_no_transition_after_a_secret_guard_reads_only_the_instance_mark() {
    let (m, open) = ("casmachines.popout", "casmachines.popout.open");
    let image = |secret: bool| {
        let mut json: Json = serde_json::from_slice(&capsule_compiler::emit(&capsule_compiler::Options::default()).unwrap()).unwrap();
        for c in json["capsules"].as_object_mut().unwrap().values_mut() { c.as_object_mut().unwrap().remove("confidential"); }
        if secret { json["capsules"]["casmachines.popout.allowed"]["confidential"] = json!({"outcome": true}); }
        Image::load(&serde_json::to_vec(&json).unwrap()).unwrap()
    };
    let crossed = |image: &Image| {
        let mut session = Session::new(image, "en-GB");
        session.start_machine(m, &at()).unwrap();
        session.machine_event(m, POP_OUT, &at().json(open, "capsule", json!(m))).unwrap();
        let docked = session.machine_event(m, DOCK, &guard(m, true)).unwrap();
        // Docked has no dock transition: the event runs no action and reads no guard, only which state the dock left.
        let again = session.machine_event(m, DOCK, &guard(m, true)).unwrap();
        assert!(again.transitions.is_empty() && again.actions.is_empty());
        vec![docked.reached_secret(), again.reached_secret()]
    };
    assert_eq!(crossed(&image(false)), vec![false, false]);
    assert_eq!(crossed(&image(true)), vec![true, true]);
}

#[test]
fn a_secret_guard_marks_what_the_next_unguarded_press_reads() {
    let m = "casmachines.bar";
    let image = |secret: bool| {
        let mut json: Json = serde_json::from_slice(&capsule_compiler::emit(&capsule_compiler::Options::default()).unwrap()).unwrap();
        for c in json["capsules"].as_object_mut().unwrap().values_mut() { c.as_object_mut().unwrap().remove("confidential"); }
        if secret { json["capsules"]["casmachines.bar.allowed"]["confidential"] = json!({"outcome": true}); }
        Image::load(&serde_json::to_vec(&json).unwrap()).unwrap()
    };
    let crossed = |image: &Image| {
        let mut session = Session::new(image, "en-GB");
        vec![session.start_machine(m, &at()).unwrap().reached_secret(), session.machine_event(m, PRESS, &at()).unwrap().reached_secret(),
            session.machine_event(m, PRESS, &guard(m, true)).unwrap().reached_secret(), session.machine_event(m, PRESS, &at()).unwrap().reached_secret()]
    };
    assert_eq!(crossed(&image(false)), vec![false; 4]);
    // The bar shows on an unguarded press and hides on a guarded one. The last press reads no guard, only the
    // instance's state and earlier values under its path, both of which the hiding run marked.
    assert_eq!(crossed(&image(true)), vec![false, false, true, true]);
}

#[test]
fn a_failed_start_a_secret_decided_marks_the_instance_it_left_unstarted() {
    // The popout's value is shared, and docking first copies it into the local seen: so a start reads what the last
    // popout to dock or pop out left, and a value size of 1 fails it at that copy.
    let (m, value, seen, copy, open) = ("casmachines.popout", "casmachines.popout.value", "casmachines.popout.seen", "casmachines.popout.copy", "casmachines.popout.open");
    let image = |secret: bool| {
        let mut docs = compiler_support::world(&["state-machines"]);
        compiler_support::capsule_mut(&mut docs, value)["logic"]["op"]["audience"] = json!("shared");
        let mut local = compiler_support::capsule_mut(&mut docs, value).clone();
        local["id"] = json!(seen);
        local["logic"]["op"]["audience"] = json!("local");
        let mut step = compiler_support::capsule_mut(&mut docs, "casmachines.popout.apply").clone();
        step["id"] = json!(copy);
        step["logic"]["op"]["variable"] = json!(seen);
        docs.extend([local, step].into_iter().map(|c| (c["id"].as_str().unwrap().to_string(), c)));
        let mut machine_json = machine(&mut docs, m);
        machine_json["states"][0]["entry"] = json!([copy, "casmachines.popout.reset"]);
        set_machine(&mut docs, m, machine_json);
        compiler_support::capsule_mut(&mut docs, m)["wires"].as_array_mut().unwrap()
            .push(json!({"from":{"capsule":value,"port":"value"},"to":{"capsule":copy,"port":"value"}}));
        let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("invalid machine fixture: {:?}", compiler_support::reasons(&r)));
        let mut json: Json = serde_json::from_slice(&bytes).unwrap();
        for c in json["capsules"].as_object_mut().unwrap().values_mut() { c.as_object_mut().unwrap().remove("confidential"); }
        if secret { json["capsules"]["casmachines.popout.allowed"]["confidential"] = json!({"outcome": true}); }
        Image::load(&serde_json::to_vec(&json).unwrap()).unwrap()
    };
    let (a, b, c) = (Some("a"), Some("b"), Some("c"));
    let pop = || at().json(open, "capsule", json!(m));
    let crossed = |image: &Image| {
        let mut session = Session::new(image, "en-GB");
        let mut runs = vec![];
        for instance in [a, c] {
            runs.push(session.start_machine_instance(m, instance, &at()).unwrap());
        }
        runs.push(session.machine_event_instance(m, a, POP_OUT, &pop()).unwrap());
        // A secret decides that a docks, so it decides the shared value too.
        runs.push(session.machine_event_instance(m, a, DOCK, &guard(m, true)).unwrap());
        // b's start reads that value, so the secret decides that the start fails.
        runs.push(session.start_machine_instance(m, b, &at().stored("override", m, "logic.value_bytes", json!(1))).unwrap());
        // c pops out on public grounds alone, so the shared value it sets is public again.
        runs.push(session.machine_event_instance(m, c, POP_OUT, &pop()).unwrap());
        // b starts again and reads that public value, but that it could start at all is what the failed start left.
        // The instance mark says so; so do the marks under b's path, as its entry actions read earlier values there
        // again, so this fails only with both taken out.
        runs.push(session.start_machine_instance(m, b, &at()).unwrap());
        assert_eq!(runs.iter().map(|run| run.failure.is_some()).collect::<Vec<_>>(), vec![false, false, false, false, true, false, false]);
        runs.iter().map(|run| run.reached_secret()).collect::<Vec<_>>()
    };
    assert_eq!(crossed(&image(false)), vec![false; 7]);
    assert_eq!(crossed(&image(true)), vec![false, false, false, true, true, false, true]);
}

#[test]
fn drag_release_applies_the_event_delta_and_a_guarded_press_resets_it() {
    let (m, value, next) = ("casmachines.drag", "casmachines.drag.value", "casmachines.drag.next");
    let mut session = Session::new(corpus(), "en-GB");
    let start = session.start_machine(m, &at()).unwrap();
    assert_eq!(start.state, "ready");
    assert_eq!(var!(start, value), known(json!({"x":0,"y":0})));

    let placed = session.machine_event(m, DRAG, &at().json(next, "x", json!(12)).json(next, "y", json!(-7))).unwrap();
    assert_eq!(placed.failure, None);
    assert_eq!(placed.state, "placed");
    assert_eq!(placed.transitions, pairs(&[("ready", "placed")]));
    assert_eq!(placed.actions, ids(&["casmachines.drag.apply"]));
    assert_eq!(var!(placed, value), known(json!({"x":12,"y":-7})));

    // gesture.drag has no transition from placed: a second release changes nothing.
    let again = session.machine_event(m, DRAG, &at().json(next, "x", json!(1)).json(next, "y", json!(1))).unwrap();
    assert_eq!(again.state, "placed");
    assert!(again.transitions.is_empty() && again.actions.is_empty());
    assert_eq!(var!(again, value), known(json!({"x":12,"y":-7})));

    let reset = session.machine_event(m, PRESS, &guard(m, true)).unwrap();
    assert_eq!(reset.failure, None);
    assert_eq!(reset.state, "ready");
    assert_eq!(reset.actions, ids(&["casmachines.drag.reset", "casmachines.drag.reset"]));
    assert_eq!(var!(reset, value), known(json!({"x":0,"y":0})));
}

/// The bar and layout machines toggle on gesture.press both ways: the unguarded transition out, and the guarded one
/// back, which qualifies only on a known true. Each press takes one transition, never more, and never fails.
fn toggle(m: &str, off: &str, on: &str) {
    let value = format!("{m}.value");
    let mut session = Session::new(corpus(), "en-GB");
    let start = session.start_machine(m, &at()).unwrap();
    assert_eq!(start.state, off);
    assert_eq!(var!(start, &value), known(json!(off)));

    let shown = session.machine_event(m, PRESS, &at()).unwrap();
    assert_eq!(shown.failure, None);
    assert_eq!(shown.state, on);
    assert_eq!(shown.transitions, pairs(&[(off, on)]));
    assert_eq!(shown.actions, ids(&[&format!("{m}.apply")]));
    assert_eq!(var!(shown, &value), known(json!(on)));

    let kept = session.machine_event(m, PRESS, &guard(m, false)).unwrap();
    assert_eq!(kept.failure, None);
    assert_eq!(kept.state, on);
    assert!(kept.transitions.is_empty() && kept.actions.is_empty());

    // With the guard true each press toggles exactly one step: back, then out again (the unguarded transition
    // ignores the guard), with no re-check of the same event from the new state.
    let mut expected = (on, off);
    for _ in 0..4 {
        let (from, to) = expected;
        let run = session.machine_event(m, PRESS, &guard(m, true)).unwrap();
        assert_eq!(run.failure, None, "{from} -> {to}");
        assert_eq!(run.state, to);
        assert_eq!(run.transitions, pairs(&[(from, to)]), "one transition per event");
        let reset = format!("{m}.reset");
        let actions = if to == off { vec![reset.clone(), reset] } else { vec![format!("{m}.apply")] };
        assert_eq!(run.actions, actions);
        assert_eq!(var!(run, &value), known(json!(to)));
        expected = (to, from);
    }
}

#[test]
fn bar_toggles_one_step_per_press_with_its_guard_true() {
    toggle("casmachines.bar", "hidden", "visible");
}

#[test]
fn layout_toggles_one_step_per_press_with_its_guard_true() {
    toggle("casmachines.layout", "compact", "full");
}

#[test]
fn the_highest_priority_eligible_transition_wins() {
    let pinned = |guarded: bool| machines(|docs| {
        let mut m = machine(docs, "casmachines.popout");
        m["states"].as_array_mut().unwrap().push(json!({"name":"pinned","entry":[],"exit":[]}));
        let mut higher = json!({"from":"docked","to":"pinned","event":POP_OUT,"priority":20});
        if guarded { higher["guard"] = json!({"capsule":"casmachines.popout.allowed","port":"out"}); }
        m["transitions"].as_array_mut().unwrap().push(higher);
        set_machine(docs, "casmachines.popout", m);
    });
    let m = "casmachines.popout";
    let open = at().json("casmachines.popout.open", "capsule", json!(m));

    // Two unguarded transitions for one state and event, differing only in priority: 20 beats 10.
    let image = pinned(false);
    let mut session = Session::new(&image, "en-GB");
    session.start_machine(m, &at()).unwrap();
    let run = session.machine_event(m, POP_OUT, &open).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(run.state, "pinned");
    assert_eq!(run.transitions, pairs(&[("docked", "pinned")]));
    assert!(run.actions.is_empty() && run.effects.is_empty(), "the lower-priority transition's entry actions never run");

    // A higher-priority transition whose guard isn't a known true is not eligible: the next one runs.
    let image = pinned(true);
    for (inputs, state) in [(open.clone(), "floating"), (open.clone().json("casmachines.popout.allowed", "out", json!(false)), "floating"),
        (open.clone().json("casmachines.popout.allowed", "out", json!(true)), "pinned")] {
        let mut session = Session::new(&image, "en-GB");
        session.start_machine(m, &at()).unwrap();
        let run = session.machine_event(m, POP_OUT, &inputs).unwrap();
        assert_eq!(run.failure, None);
        assert_eq!(run.state, state);
    }
}

#[test]
fn an_event_takes_at_most_one_transition() {
    // compact -press-> full -press-> wide: from full the guarded full -> compact (priority 20) isn't eligible without a
    // known true, so full -> wide (priority 10) runs. Two presses, one transition each, at max_steps_per_event 1; the
    // first press doesn't go on from full to wide, as a re-check of the same event would.
    let image = machines(|docs| {
        let mut m = machine(docs, "casmachines.layout");
        m["states"].as_array_mut().unwrap().push(json!({"name":"wide","entry":[],"exit":[]}));
        m["transitions"].as_array_mut().unwrap().push(json!({"from":"full","to":"wide","event":PRESS,"priority":10}));
        m["max_steps_per_event"] = json!(1);
        set_machine(docs, "casmachines.layout", m);
    });
    let (m, value) = ("casmachines.layout", "casmachines.layout.value");
    let mut session = Session::new(&image, "en-GB");
    session.start_machine(m, &at()).unwrap();
    let first = session.machine_event(m, PRESS, &at()).unwrap();
    assert_eq!(first.failure, None);
    assert_eq!(first.state, "full");
    assert_eq!(first.transitions, pairs(&[("compact", "full")]));
    assert_eq!(first.actions, ids(&["casmachines.layout.apply"]));
    assert_eq!(var!(first, value), known(json!("full")));

    let second = session.machine_event(m, PRESS, &at()).unwrap();
    assert_eq!(second.failure, None);
    assert_eq!(second.state, "wide");
    assert_eq!(second.transitions, pairs(&[("full", "wide")]));
    // Leaving full runs its exit reset; wide has no entry actions.
    assert_eq!(second.actions, ids(&["casmachines.layout.reset"]));
    assert_eq!(var!(second, value), known(json!("compact")));
}

#[test]
fn an_event_with_no_eligible_transition_changes_nothing() {
    let (m, value) = ("casmachines.popout", "casmachines.popout.value");
    let mut session = Session::new(corpus(), "en-GB");
    session.start_machine(m, &at()).unwrap();
    // gesture.drag and gesture.press are catalogued but popout has no transition for them; menu.dock from docked has none either.
    for event in [DRAG, PRESS, DOCK] {
        let run = session.machine_event(m, event, &guard(m, true)).unwrap();
        assert_eq!(run.failure, None, "{event}");
        assert_eq!(run.state, "docked", "{event}");
        assert!(run.transitions.is_empty() && run.actions.is_empty() && run.effects.is_empty(), "{event}");
        assert_eq!(var!(run, value), known(json!("docked")), "{event}");
    }
}

#[test]
fn a_failing_action_rolls_the_event_back() {
    let (m, value) = ("casmachines.popout", "casmachines.popout.value");
    let mut session = Session::new(corpus(), "en-GB");
    session.start_machine(m, &at()).unwrap();
    // apply sets "floating", then open fails: its required capsule parameter has no value.
    let failed = session.machine_event(m, POP_OUT, &at()).unwrap();
    assert_eq!(code!(failed), "unknown_input");
    assert_eq!(failed.state, "docked");
    assert_eq!(var!(failed, value), known(json!("docked")), "the earlier entry action's write is rolled back");
    // The machine is intact: the same event with its context succeeds.
    let ok = session.machine_event(m, POP_OUT, &at().json("casmachines.popout.open", "capsule", json!(m))).unwrap();
    assert_eq!(ok.failure, None);
    assert_eq!(ok.state, "floating");

    // A refused value in a set action rolls back too: x is outside the record field's limits.
    let (d, next) = ("casmachines.drag", "casmachines.drag.next");
    session.start_machine(d, &at()).unwrap();
    let bad = session.machine_event(d, DRAG, &at().json(next, "x", json!(100_001)).json(next, "y", json!(0))).unwrap();
    assert!(matches!(bad.failure, Some(Runtime::Error { .. })), "{:?}", bad.failure);
    assert_eq!(bad.state, "ready");
    assert_eq!(var!(bad, "casmachines.drag.value"), known(json!({"x":0,"y":0})));
}

/// Goal 13: capc reads a machine's event-bound inputs (event.capsule, event.target_matches) from the events its
/// transitions name, through their payload or the context the renderer gives a machine. Only when every one of those
/// events declares the value is the input public; a secret machine keeps it secret.
#[test]
fn a_machines_event_inputs_are_public_only_when_every_event_it_receives_declares_them() {
    let label = |change: &dyn Fn(&mut Vec<(String, Json)>)| {
        let mut docs = compiler_support::world(&["state-machines"]);
        change(&mut docs);
        let image: Json = serde_json::from_slice(&compiler_support::emit(&docs).unwrap()).unwrap();
        ["allowed", "open"].map(|c| image["capsules"][format!("casmachines.popout.{c}")]["confidential"].clone())
    };
    assert_eq!(label(&|_| {}), [Json::Null, Json::Null], "both menu events declare capsule and target_matches");
    let dock_without_context = |docs: &mut Vec<(String, Json)>| {
        let events = docs.iter_mut().find_map(|(_, d)| d.get_mut("events").and_then(Json::as_array_mut)).expect("the core declares events");
        let dock = events.iter_mut().find(|e| e["id"] == "menu.dock").unwrap();
        dock.as_object_mut().unwrap().remove("context");
    };
    let [allowed, _] = label(&dock_without_context);
    assert_eq!(allowed["ports"], json!(["out"]), "menu.dock no longer declares target_matches");
    let [allowed, _] = label(&|docs| compiler_support::capsule_mut(docs, "casmachines.popout")["secret"] = json!(true));
    assert_eq!(allowed["ports"], json!(["out"]), "a secret machine's context is secret");
}

/// A machine's copy of an event's payload carries what the emit put in it, as a trigger's does: a secret value emitted
/// into an event the machine hears keeps the machine's reader of it secret (review of goal 13a). The fixture's script
/// emits probe.ping with a secret value; machine probe.m's guard and script probe.hear's trigger both read it.
#[test]
fn a_secret_emitted_into_an_event_keeps_the_machine_input_that_reads_it_secret() {
    let mut docs = compiler_support::world(&["state-and-time"]);
    docs.push(("machine-secret-payload.json".into(), serde_json::from_str(include_str!("fixtures/machine-secret-payload.json")).unwrap()));
    let bytes = compiler_support::emit(&docs).unwrap_or_else(|r| panic!("invalid fixture: {:?}", compiler_support::reasons(&r)));
    let image: Json = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(image["capsules"]["probe.hear.start"]["confidential"]["ports"], json!(["value"]), "the trigger's copy is secret");
    assert_eq!(image["capsules"]["probe.m.got"]["confidential"]["ports"], json!(["out"]), "so is the machine's");
}

#[test]
fn a_failing_machine_run_is_traced_to_the_step_that_failed_and_passes_capc() {
    let docs = compiler_support::world(&["state-machines"]);
    let image = Image::load(&compiler_support::emit(&docs).unwrap()).unwrap();
    let m = "casmachines.popout";
    let mut session = Session::new(&image, "en-GB");
    let start = session.start_machine(m, &at().traced()).unwrap();
    assert_eq!(start.failure, None);
    let failed = session.machine_event(m, POP_OUT, &at().traced()).unwrap();
    assert_eq!(code!(failed), "unknown_input");
    let trace = failed.trace(&image, "qa.trace.popout").unwrap();
    assert_eq!(trace["target"]["capsule"], json!(m));
    let verdict = compiler_support::check(&docs, &[("popout.json".into(), trace.clone())]);
    assert_eq!(compiler_support::reasons(&verdict), Vec::<String>::new());
    // Where: the last step recorded is the one that failed, with its code. Why: the run's failure holds the reason.
    let steps = trace["steps"].as_array().unwrap();
    assert_eq!(steps.last().unwrap()["capsule"], json!("casmachines.popout.open"), "{trace:#}");
    assert_eq!(steps.last().unwrap()["error_code"], json!("unknown_input"));
    assert!(matches!(&failed.failure, Some(Runtime::Error { reason, .. }) if !reason.is_empty()));
    // A run the host didn't ask to trace has none, and a trace names the image its run used.
    let plain = session.machine_event(m, POP_OUT, &at()).unwrap();
    assert_eq!(plain.trace(&image, "qa.trace.plain").unwrap_err().code, "R_TRACE");
    assert_eq!(failed.trace(corpus(), "qa.trace.other").unwrap_err().code, "R_TRACE");
}

#[test]
fn dispatches_and_actions_count_against_the_run_step_budget() {
    // long_press from docked costs one dispatch and two entry actions: three steps. Guards and the rules feeding an
    // action are worked out, as a script's are, without taking steps.
    let m = "casmachines.popout";
    for (budget, ok) in [(3, true), (2, false)] {
        let mut session = Session::new(corpus(), "en-GB");
        let limit = |inputs: Inputs| inputs.stored("override", m, "logic.step_budget", json!(budget));
        let start = session.start_machine(m, &limit(at())).unwrap();
        assert_eq!(start.failure, None, "initial entry takes one step");
        let run = session.machine_event(m, POP_OUT, &limit(at().json("casmachines.popout.open", "capsule", json!(m)))).unwrap();
        if ok {
            assert_eq!(run.failure, None);
            assert_eq!(run.state, "floating");
        } else {
            assert_eq!(code!(run), "step_budget");
            assert_eq!(run.state, "docked");
            assert_eq!(var!(run, "casmachines.popout.value"), known(json!("docked")));
        }
    }
}

#[test]
fn malformed_calls_are_refused_not_run() {
    let m = "casmachines.popout";
    let mut session = Session::new(corpus(), "en-GB");
    let before_start = session.machine_event(m, PRESS, &at()).err().expect("an event before start is refused");
    assert!(before_start.code.starts_with("R_"), "{}", before_start.code);
    assert!(session.start_machine("casmachines.absent", &at()).err().is_some(), "an unknown machine is refused");
    assert!(session.start_machine("alerts.on_alert", &at()).err().is_some(), "a script is not a machine");
    session.start_machine(m, &at()).unwrap();
    let unknown = session.machine_event(m, "gesture.not_catalogued", &at()).err().expect("an uncatalogued event is refused");
    assert!(unknown.message.contains("gesture.not_catalogued"), "{}", unknown.message);
    // A refused call leaves the machine where it was.
    let run = session.machine_event(m, PRESS, &at()).unwrap();
    assert_eq!(run.state, "docked");
}

#[test]
fn each_session_keeps_its_own_machine_state() {
    let m = "casmachines.bar";
    let mut first = Session::new(corpus(), "en-GB");
    let mut second = Session::new(corpus(), "en-GB");
    first.start_machine(m, &at()).unwrap();
    second.start_machine(m, &at()).unwrap();
    assert_eq!(first.machine_event(m, PRESS, &at()).unwrap().state, "visible");
    let other = second.machine_event(m, PRESS, &guard(m, false)).unwrap();
    assert_eq!(other.state, "visible", "the second session starts from its own hidden state");
    assert_eq!(other.transitions, pairs(&[("hidden", "visible")]));
}

// Implementation regressions (ticket 1268 round 1), beside the spec's acceptance cases.

#[test]
fn unmatched_event_obeys_dispatch_time_budget() {
    let m = "casmachines.popout";
    let mut session = Session::new(corpus(), "en-GB");
    session.start_machine(m, &at()).unwrap();
    let inputs = at().clock([AT + 2]).stored("override", m, "logic.time_budget_ms", json!(1));
    let run = session.machine_event(m, PRESS, &inputs).unwrap();
    assert_eq!(code!(run), "time_budget");
    assert_eq!(run.state, "docked");
    assert_eq!(var!(run, "casmachines.popout.value"), known(json!("docked")));
}

#[test]
fn false_guard_event_obeys_dispatch_time_budget() {
    let m = "casmachines.popout";
    let mut session = Session::new(corpus(), "en-GB");
    session.start_machine(m, &at()).unwrap();
    session.machine_event(m, POP_OUT, &at().json("casmachines.popout.open", "capsule", json!(m))).unwrap();
    let inputs = guard(m, false).clock([AT + 2]).stored("override", m, "logic.time_budget_ms", json!(1));
    let run = session.machine_event(m, DOCK, &inputs).unwrap();
    assert_eq!(code!(run), "time_budget");
    assert_eq!(run.state, "floating");
    assert_eq!(var!(run, "casmachines.popout.value"), known(json!("floating")));
}

#[test]
fn a_rule_action_is_worked_out_and_takes_a_step() {
    // popout's floating entry also runs its const rule `zero`, worked out as a program node is.
    let image = machines(|docs| {
        let mut m = machine(docs, "casmachines.popout");
        m["states"][1]["entry"].as_array_mut().unwrap().push(json!("casmachines.popout.zero"));
        set_machine(docs, "casmachines.popout", m);
    });
    let m = "casmachines.popout";
    let open = |budget: u64| at().json("casmachines.popout.open", "capsule", json!(m))
        .stored("override", m, "logic.step_budget", json!(budget));
    for (budget, ok) in [(4, true), (3, false)] {
        let mut session = Session::new(&image, "en-GB");
        session.start_machine(m, &at()).unwrap();
        let run = session.machine_event(m, POP_OUT, &open(budget)).unwrap();
        if ok {
            assert_eq!(run.failure, None);
            assert_eq!(run.actions, ids(&["casmachines.popout.apply", "casmachines.popout.open", "casmachines.popout.zero"]));
        } else {
            assert_eq!(code!(run), "step_budget", "the rule action takes the fourth step");
            assert_eq!(run.state, "docked");
        }
    }
}

#[test]
fn shared_writes_commit_only_when_the_run_succeeds() {
    let image = machines(|docs| {
        compiler_support::capsule_mut(docs, "casmachines.popout.value")["logic"]["op"]["audience"] = json!("shared");
    });
    let (m, value) = ("casmachines.popout", "casmachines.popout.value");
    let mut session = Session::new(&image, "en-GB");
    assert!(session.start_machine(m, &at()).unwrap().variables.is_empty(), "a shared variable isn't one of the machine's locals");
    assert_eq!(session.shared(value).map(Runtime::to_json), known(json!("docked")));
    let failed = session.machine_event(m, POP_OUT, &at()).unwrap();
    assert_eq!(code!(failed), "unknown_input");
    assert_eq!(session.shared(value).map(Runtime::to_json), known(json!("docked")), "a failed event commits no shared write");
    let ok = session.machine_event(m, POP_OUT, &at().json("casmachines.popout.open", "capsule", json!(m))).unwrap();
    assert_eq!(ok.failure, None);
    assert_eq!(session.shared(value).map(Runtime::to_json), known(json!("floating")));
}

#[test]
fn a_machine_run_reads_shared_variables_from_its_start_snapshot() {
    // copy sets the local seen from the shared value, so seen shows what each run read (REQ-0037): the floating
    // entry reads after apply's set and still sees docked; the next event's exit sees the committed floating.
    let (m, value, seen, copy) = ("casmachines.popout", "casmachines.popout.value", "casmachines.popout.seen", "casmachines.popout.copy");
    let image = machines(|docs| {
        compiler_support::capsule_mut(docs, value)["logic"]["op"]["audience"] = json!("shared");
        let mut local = compiler_support::capsule_mut(docs, value).clone();
        local["id"] = json!(seen);
        local["logic"]["op"]["audience"] = json!("local");
        let mut step = compiler_support::capsule_mut(docs, "casmachines.popout.apply").clone();
        step["id"] = json!(copy);
        step["logic"]["op"]["variable"] = json!(seen);
        docs.extend([local, step].into_iter().map(|c| (c["id"].as_str().unwrap().to_string(), c)));
        let mut machine_json = machine(docs, m);
        machine_json["states"][1]["entry"] = json!(["casmachines.popout.apply", copy, "casmachines.popout.open"]);
        machine_json["states"][1]["exit"] = json!([copy, "casmachines.popout.reset"]);
        set_machine(docs, m, machine_json);
        compiler_support::capsule_mut(docs, m)["wires"].as_array_mut().unwrap()
            .push(json!({"from":{"capsule":value,"port":"value"},"to":{"capsule":copy,"port":"value"}}));
    });
    let mut session = Session::new(&image, "en-GB");
    session.start_machine(m, &at()).unwrap();
    let opened = session.machine_event(m, POP_OUT, &at().json("casmachines.popout.open", "capsule", json!(m))).unwrap();
    assert_eq!(opened.failure, None);
    assert_eq!(var!(opened, seen), known(json!("docked")), "the run reads its start snapshot, not apply's set");
    assert_eq!(session.shared(value).map(Runtime::to_json), known(json!("floating")), "the set applies when the run ends");
    let back = session.machine_event(m, DOCK, &guard(m, true)).unwrap();
    assert_eq!(back.failure, None);
    assert_eq!(var!(back, seen), known(json!("floating")), "the next run reads the committed write");
    assert_eq!(session.shared(value).map(Runtime::to_json), known(json!("docked")));
}


// Ticket 1571: one place decides which steps name a package event. A machine_event on a package event that only a
// debounce or throttle step names is accepted, as a recording of it already is; an event nothing names is still
// refused with R_EVENT. Expected red on main: known_event (machine.rs) counts only transitions, waits and event
// triggers, so the debounce-only and throttle-only events are refused with R_EVENT.
const PING: &str = "qaevents.ping";
const QUIET: &str = "qaevents.quiet";
const LISTEN: &str = "qa.listen";

/// state-machines.json, plus a package declaring two payload-free events, ping and quiet, and one script whose only
/// event-naming step is `step` (or, when `step` is None, a script that names no event). Nothing else names either
/// event, so ping is named exactly by `step` and quiet by nothing.
fn listening(step: Option<Json>) -> Image {
    machines(|docs| {
        let events = |id: &str| json!({"id":id,"purpose":"A declared event for the event-naming regression.",
            "raised_by":["logic"],"payload":[]});
        docs.push(("qaevents.json".into(), json!({"schema":"capsuleer/package@1","name":"qaevents","version":"1.0.0",
            "publisher":"capsuleer","requires":{"schema_versions":{},"renderers":[]},"events":[events(PING), events(QUIET)],
            "capsules":[]})));
        let home = || Some(json!({"capsule":LISTEN,"host":"steps"}));
        let (go, work, end) = ("qa.listen.go", "qa.listen.work", "qa.listen.end");
        let trigger = step.as_ref().filter(|s| s["name"] == "trigger").cloned();
        let first = if trigger.is_some() { work } else { go };
        let mut script = compiler_support::probe_capsule(docs, "script", LISTEN, Some(json!({"name":"script","max_effects":0})), None);
        let mut caps = vec![];
        if trigger.is_none() {
            caps.push(compiler_support::probe_capsule(docs, "step", go, Some(json!({"name":"trigger","on":"call"})), home()));
        }
        let middle = step.filter(|s| s["name"] != "trigger");
        script["flow"] = match &middle {
            Some(_) => json!([{"from":go,"exit":"next","to":work}, {"from":work,"exit":"next","to":end}]),
            None => json!([{"from":first,"exit":"next","to":end}]),
        };
        if let Some(op) = trigger.or(middle) {
            caps.push(compiler_support::probe_capsule(docs, "step", work, Some(op), home()));
        }
        caps.push(compiler_support::probe_capsule(docs, "step", end, Some(json!({"name":"return"})), home()));
        caps.push(script);
        docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().into(), c)));
    })
}
fn debounce_on(event: &str) -> Json { json!({"name":"debounce","event":event,"duration_ms":50,"timeout_ms":1000}) }
fn throttle_on(event: &str) -> Json { json!({"name":"throttle","event":event,"duration_ms":50,"edge":"leading","timeout_ms":1000}) }

/// The bar has no transition on a package event, so an accepted event ends with the state unchanged.
fn accepted(image: &Image, event: &str, inputs: &Inputs, what: &str) {
    let mut session = Session::new(image, "en-GB");
    session.start_machine("casmachines.bar", &at()).unwrap();
    let run = session.machine_event("casmachines.bar", event, inputs)
        .unwrap_or_else(|r| panic!("{what}: {event} is named by a loaded step, so it is accepted; got {} {}", r.code, r.message));
    assert_eq!(run.failure, None, "{what}");
    assert_eq!(run.state, "hidden", "{what}: no transition on {event}");
    assert!(run.transitions.is_empty() && run.actions.is_empty(), "{what}");
}
fn refused(image: &Image, event: &str, what: &str) {
    let mut session = Session::new(image, "en-GB");
    session.start_machine("casmachines.bar", &at()).unwrap();
    let refusal = session.machine_event("casmachines.bar", event, &at()).err()
        .unwrap_or_else(|| panic!("{what}: {event} is named by no loaded step, so it is refused"));
    assert_eq!(refusal.code, "R_EVENT", "{what}: {}", refusal.message);
    assert!(refusal.message.contains(event), "{what}: {}", refusal.message);
    // A refused call leaves the machine where it was, ready for the next event.
    assert_eq!(session.machine_event("casmachines.bar", PRESS, &at()).unwrap().state, "visible", "{what}");
}

#[test]
fn a_package_event_named_only_by_a_debounce_step_is_accepted() {
    let image = listening(Some(debounce_on(PING)));
    accepted(&image, PING, &at(), "debounce");
    // A recording of the same event was already accepted; now the event and its recording agree.
    accepted(&image, PING, &at().recorded_event(PING, AT, json!({})), "debounce, with a recording of it");
    refused(&image, QUIET, "debounce on another event");
}

#[test]
fn a_package_event_named_only_by_a_throttle_step_is_accepted() {
    let image = listening(Some(throttle_on(PING)));
    accepted(&image, PING, &at(), "throttle");
    accepted(&image, PING, &at().recorded_event(PING, AT, json!({})), "throttle, with a recording of it");
    refused(&image, QUIET, "throttle on another event");
}

/// Controls that pass on main: the steps known_event already counts stay accepted, and a declared event that no
/// step names, or an undeclared one, stays refused with R_EVENT.
#[test]
fn waits_and_event_triggers_still_name_events_and_unnamed_events_are_refused() {
    let wait = listening(Some(json!({"name":"wait","event":PING,"timeout_ms":1000})));
    accepted(&wait, PING, &at(), "wait");
    refused(&wait, QUIET, "wait on another event");
    let trigger = listening(Some(json!({"name":"trigger","on":"event","ref":PING})));
    accepted(&trigger, PING, &at(), "event trigger");
    refused(&trigger, QUIET, "event trigger on another event");
    let silent = listening(None);
    refused(&silent, PING, "declared but named by no step");
    refused(&silent, QUIET, "declared but named by no step");
    refused(&silent, "qaevents.undeclared", "undeclared");
}

// trace: REQ-0040 ARC-0013 IMP-0011 TST-0025
/// Ticket 1599: a Session runs one instance of a machine per capsule that uses it, keyed by an instance id. On main a
/// Session keeps one state per machine id, so every test below fails at the missing API's fallback.
///
/// Contract, as inherent Session methods beside today's (which keep meaning the default instance):
/// - `start_machine_instance(machine, instance: Option<&str>, &Inputs) -> Result<MachineRun, Refusal>` and
///   `machine_event_instance(machine, instance: Option<&str>, event, &Inputs) -> Result<MachineRun, Refusal>`.
///   `None` is the machine's default instance, the one `start_machine` and `machine_event` use.
/// - `machine_state(machine, instance: Option<&str>) -> Option<(state, locals)>`: a started instance's current state
///   and machine-local variables, or None for an instance not started.
mod instances {
    use super::*;

    const BAR: &str = "casmachines.bar";
    const BAR_VALUE: &str = "casmachines.bar.value";
    const POPOUT: &str = "casmachines.popout";
    const POPOUT_VALUE: &str = "casmachines.popout.value";
    const RIGHT: Option<&str> = Some("cas.bar.right");
    const BOTTOM: Option<&str> = Some("cas.bar.bottom");

    #[allow(dead_code)]
    trait MissingInstanceApi {
        fn start_machine_instance(&mut self, machine: &str, instance: Option<&str>, inputs: &Inputs) -> Result<PendingMachineRun, Refusal>;
        fn machine_event_instance(&mut self, machine: &str, instance: Option<&str>, event: &str, inputs: &Inputs)
            -> Result<PendingMachineRun, Refusal>;
        fn machine_state(&self, machine: &str, instance: Option<&str>) -> Option<(String, BTreeMap<String, Runtime>)>;
    }
    impl MissingInstanceApi for Session<'_> {
        fn start_machine_instance(&mut self, _: &str, _: Option<&str>, _: &Inputs) -> Result<PendingMachineRun, Refusal> {
            panic!("ticket 1599: Session::start_machine_instance is missing")
        }
        fn machine_event_instance(&mut self, _: &str, _: Option<&str>, _: &str, _: &Inputs) -> Result<PendingMachineRun, Refusal> {
            panic!("ticket 1599: Session::machine_event_instance is missing")
        }
        fn machine_state(&self, _: &str, _: Option<&str>) -> Option<(String, BTreeMap<String, Runtime>)> {
            panic!("ticket 1599: Session::machine_state is missing")
        }
    }

    /// An instance's current state, and one of its machine-local variables, through the state read.
    fn state(session: &Session, machine: &str, instance: Option<&str>) -> Option<String> {
        session.machine_state(machine, instance).map(|(state, _)| state.to_string())
    }
    fn local(session: &Session, machine: &str, instance: Option<&str>, variable: &str) -> Option<Json> {
        session.machine_state(machine, instance).and_then(|(_, locals)| locals.get(variable).map(|r| r.to_json()))
    }
    fn open_popout() -> Inputs {
        at().json("casmachines.popout.open", "capsule", json!(POPOUT))
    }

    /// Done 1, 4 and 5: two instances of the bar machine start hidden and each press moves only its own instance; each
    /// keeps its own machine-local value.
    #[test]
    fn two_instances_of_one_machine_toggle_independently() {
        let mut session = Session::new(corpus(), "en-GB");
        for instance in [RIGHT, BOTTOM] {
            let start = session.start_machine_instance(BAR, instance, &at()).unwrap();
            assert_eq!(start.failure, None, "{instance:?}");
            assert_eq!(start.state, "hidden", "{instance:?}");
        }
        let right = session.machine_event_instance(BAR, RIGHT, PRESS, &guard(BAR, true)).unwrap();
        assert_eq!(right.failure, None);
        assert_eq!(right.state, "visible");
        assert_eq!(right.transitions, pairs(&[("hidden", "visible")]));
        assert_eq!(var!(right, BAR_VALUE), known(json!("visible")));
        assert_eq!(state(&session, BAR, RIGHT).as_deref(), Some("visible"));
        assert_eq!(state(&session, BAR, BOTTOM).as_deref(), Some("hidden"), "the other instance didn't move");
        assert_eq!(local(&session, BAR, BOTTOM, BAR_VALUE), known(json!("hidden")));
        let bottom = session.machine_event_instance(BAR, BOTTOM, PRESS, &guard(BAR, true)).unwrap();
        assert_eq!(bottom.state, "visible");
        let back = session.machine_event_instance(BAR, RIGHT, PRESS, &guard(BAR, true)).unwrap();
        assert_eq!(back.state, "hidden");
        assert_eq!(state(&session, BAR, BOTTOM).as_deref(), Some("visible"));
        assert_eq!(local(&session, BAR, RIGHT, BAR_VALUE), known(json!("hidden")));
        assert_eq!(local(&session, BAR, BOTTOM, BAR_VALUE), known(json!("visible")));
        assert_eq!(state(&session, BAR, None), None, "no default instance was started");
    }

    /// Done 1 and 5: starting the same (machine, instance) pair twice is refused as today and leaves it as it was; a
    /// second instance of the same machine, and the default instance, still start.
    #[test]
    fn the_same_pair_started_twice_is_refused_and_another_instance_starts() {
        let mut session = Session::new(corpus(), "en-GB");
        session.start_machine_instance(BAR, RIGHT, &at()).unwrap();
        session.machine_event_instance(BAR, RIGHT, PRESS, &guard(BAR, true)).unwrap();
        let again = session.start_machine_instance(BAR, RIGHT, &at()).err().expect("the same pair can't start twice");
        assert_eq!(again.code, "R_MACHINE");
        assert!(again.message.contains(BAR), "{}", again.message);
        assert_eq!(state(&session, BAR, RIGHT).as_deref(), Some("visible"), "the refused start changed nothing");
        assert_eq!(session.start_machine_instance(BAR, BOTTOM, &at()).unwrap().state, "hidden");
        assert_eq!(session.start_machine(BAR, &at()).unwrap().state, "hidden");
        assert_eq!(session.start_machine(BAR, &at()).err().expect("the default instance can't start twice").code, "R_MACHINE");
    }

    /// Done 1 and 5: an event to an instance that hasn't started is refused with R_MACHINE, starts nothing and leaves the
    /// started instances alone.
    #[test]
    fn an_event_to_an_unstarted_instance_is_refused_with_r_machine() {
        let mut session = Session::new(corpus(), "en-GB");
        session.start_machine(BAR, &at()).unwrap();
        session.start_machine_instance(BAR, RIGHT, &at()).unwrap();
        let refused = session.machine_event_instance(BAR, BOTTOM, PRESS, &guard(BAR, true)).err().expect("bottom never started");
        assert_eq!(refused.code, "R_MACHINE");
        assert_eq!(state(&session, BAR, BOTTOM), None, "a refused event doesn't start the instance");
        assert_eq!(state(&session, BAR, None).as_deref(), Some("hidden"));
        assert_eq!(state(&session, BAR, RIGHT).as_deref(), Some("hidden"));
        let unknown = session.start_machine_instance("casmachines.absent", RIGHT, &at()).err().expect("no such machine");
        assert_eq!(unknown.code, "R_MACHINE");
    }

    /// Done 2 and 5: leaving the instance out is the default instance. start_machine and start_machine_instance(None)
    /// are one instance, and its runs match today's API in a twin session field for field.
    #[test]
    fn the_default_instance_is_todays_machine() {
        let mut session = Session::new(corpus(), "en-GB");
        let mut today = Session::new(corpus(), "en-GB");
        let started = session.start_machine(BAR, &at()).unwrap();
        assert_eq!(session.start_machine_instance(BAR, None, &at()).err().expect("None is the started default").code, "R_MACHINE");
        let expected = today.start_machine(BAR, &at()).unwrap();
        assert_eq!((started.state, started.actions, started.variables), (expected.state, expected.actions, expected.variables));
        for allowed in [true, false, true] {
            let run = session.machine_event_instance(BAR, None, PRESS, &guard(BAR, allowed)).unwrap();
            let expected = today.machine_event(BAR, PRESS, &guard(BAR, allowed)).unwrap();
            assert_eq!((run.state, run.transitions, run.actions, run.failure, run.variables),
                (expected.state, expected.transitions, expected.actions, expected.failure, expected.variables), "{allowed}");
        }
        assert_eq!(state(&session, BAR, None).as_deref(), Some("hidden"));
        // Today's API keeps reaching the same default instance.
        assert_eq!(session.machine_event(BAR, PRESS, &guard(BAR, true)).unwrap().state, "visible");
        assert_eq!(state(&session, BAR, None).as_deref(), Some("visible"));
        assert_eq!(state(&session, BAR, RIGHT), None);
    }

    /// Done 4 and 5: pop-out's machine-local mode is kept per instance, and a failing event on one instance rolls back
    /// only that instance.
    #[test]
    fn a_machine_local_variable_is_kept_per_instance() {
        let (a, b) = (Some("cas.dock.notes"), Some("cas.dock.activity"));
        let mut session = Session::new(corpus(), "en-GB");
        session.start_machine_instance(POPOUT, a, &at()).unwrap();
        session.start_machine_instance(POPOUT, b, &at()).unwrap();
        let opened = session.machine_event_instance(POPOUT, a, POP_OUT, &open_popout()).unwrap();
        assert_eq!(opened.failure, None);
        assert_eq!(opened.state, "floating");
        assert_eq!(var!(opened, POPOUT_VALUE), known(json!("floating")));
        assert_eq!(local(&session, POPOUT, a, POPOUT_VALUE), known(json!("floating")));
        assert_eq!(local(&session, POPOUT, b, POPOUT_VALUE), known(json!("docked")), "b's local is its own");
        // b's long press without the open capsule fails at its effect and rolls back b alone.
        let failed = session.machine_event_instance(POPOUT, b, POP_OUT, &at()).unwrap();
        assert_eq!(code!(failed), "unknown_input");
        assert_eq!(state(&session, POPOUT, b).as_deref(), Some("docked"));
        assert_eq!(local(&session, POPOUT, b, POPOUT_VALUE), known(json!("docked")));
        assert_eq!(state(&session, POPOUT, a).as_deref(), Some("floating"));
        assert_eq!(local(&session, POPOUT, a, POPOUT_VALUE), known(json!("floating")));
    }

    /// Done 4: a shared variable stays one per session whichever instance writes it, and isn't one of an instance's
    /// machine-local variables.
    #[test]
    fn shared_variables_stay_one_per_session_across_instances() {
        let image = machines(|docs| {
            compiler_support::capsule_mut(docs, POPOUT_VALUE)["logic"]["op"]["audience"] = json!("shared");
        });
        let (a, b) = (Some("cas.dock.notes"), Some("cas.dock.activity"));
        let mut session = Session::new(&image, "en-GB");
        assert!(session.start_machine_instance(POPOUT, a, &at()).unwrap().variables.is_empty());
        session.start_machine_instance(POPOUT, b, &at()).unwrap();
        session.machine_event_instance(POPOUT, a, POP_OUT, &open_popout()).unwrap();
        assert_eq!(session.shared(POPOUT_VALUE).map(Runtime::to_json), known(json!("floating")));
        assert_eq!(state(&session, POPOUT, b).as_deref(), Some("docked"));
        assert_eq!(local(&session, POPOUT, b, POPOUT_VALUE), None, "a shared variable isn't an instance's local");
        // b's own failed event commits no shared write; a's guarded press back writes the one shared value.
        session.machine_event_instance(POPOUT, b, POP_OUT, &at()).unwrap();
        assert_eq!(session.shared(POPOUT_VALUE).map(Runtime::to_json), known(json!("floating")));
        session.machine_event_instance(POPOUT, a, DOCK, &guard(POPOUT, true)).unwrap();
        assert_eq!(session.shared(POPOUT_VALUE).map(Runtime::to_json), known(json!("docked")));
    }

    #[test]
    fn stateful_rule_history_is_isolated_between_instances_and_the_default() {
        let image = machines(|docs| {
            let allowed = compiler_support::capsule_mut(docs, "casmachines.bar.allowed");
            allowed["logic"]["op"] = json!({"name":"latch"});
            allowed["bindings"] = json!([{"port":"set","source":{"kind":"context","ref":"event.target_matches"}}]);
        });
        let mut session = Session::new(&image, "en-GB");
        let (a, b) = (Some("bar/\"one"), Some("bar"));
        let input = |set| at().json("casmachines.bar.allowed", "set", json!(set));
        for instance in [a, b, None] {
            session.start_machine_instance(BAR, instance, &at()).unwrap();
            assert_eq!(session.machine_event_instance(BAR, instance, PRESS, &at()).unwrap().state, "visible");
        }
        assert_eq!(session.machine_event_instance(BAR, a, PRESS, &input(true)).unwrap().state, "hidden");
        for instance in [b, None] {
            let run = session.machine_event_instance(BAR, instance, PRESS, &input(false)).unwrap();
            assert_eq!(run.failure, None);
            assert_eq!(run.state, "visible", "another instance's latch must not close this bar");
        }
        session.machine_event_instance(BAR, a, PRESS, &at()).unwrap();
        assert_eq!(session.machine_event_instance(BAR, a, PRESS, &input(false)).unwrap().state, "hidden",
            "a's own latch persists between its events");
    }

    #[test]
    fn instance_run_failures_leave_other_instances_and_their_budgets_alone() {
        let mut session = Session::new(corpus(), "en-GB");
        let small = at().stored("override", BAR, "logic.value_bytes", json!(1));
        let failed = session.start_machine_instance(BAR, RIGHT, &small).unwrap();
        assert_eq!(code!(failed), "value_size");
        assert!(session.machine_state(BAR, RIGHT).is_none(), "a failed start can be retried");
        session.start_machine_instance(BAR, RIGHT, &at()).unwrap();
        for instance in [RIGHT, BOTTOM] {
            session.start_machine_instance(POPOUT, instance, &at()).unwrap();
        }
        let failed = session.machine_event_instance(POPOUT, RIGHT, POP_OUT,
            &open_popout().stored("override", POPOUT, "logic.step_budget", json!(2))).unwrap();
        assert_eq!(code!(failed), "step_budget");
        assert_eq!(state(&session, POPOUT, RIGHT).as_deref(), Some("docked"));
        let bad_clock = at().clock([AT - 1]);
        assert_eq!(session.machine_event_instance(POPOUT, RIGHT, DOCK, &bad_clock).unwrap_err().code, "R_TIME");
        for instance in [BOTTOM, RIGHT] {
            let run = session.machine_event_instance(POPOUT, instance, POP_OUT,
                &open_popout().stored("override", POPOUT, "logic.step_budget", json!(3))).unwrap();
            assert_eq!(run.failure, None, "each event gets the existing full run budget");
            assert_eq!(run.state, "floating");
        }
        assert_eq!(state(&session, BAR, RIGHT).as_deref(), Some("hidden"), "the key includes the machine too");
    }
}

/// BRN-0130: casmachines.work in state-machines.json. `idle`, or `working`, a parallel state of two regions: `task`
/// (draft, then review with reading and noting inside, then done; shallow history `resume`, deep `resume_all`) and
/// `lamp` (lit, which dims after 2000 ms; dim relights after 3000 ms or on a press). Its state variable holds the
/// current state, and the program casmachines.work_line reads it.
mod statecharts {
    use super::*;
    const WORK: &str = "casmachines.work";
    const STATE: &str = "casmachines.work.state";
    const CANCEL: &str = "gesture.cancel";
    const LONG: &str = "gesture.long_press";
    fn when(ms: i64) -> Inputs {
        Inputs::new().at(AT + ms)
    }
    fn started() -> Session<'static> {
        let mut session = Session::new(corpus(), "en-GB");
        let start = session.start_machine(WORK, &when(0)).unwrap();
        assert_eq!((start.failure, start.state.as_str(), start.due), (None, "idle", None));
        session
    }
    fn go(session: &mut Session, event: &str, ms: i64) -> capsule_runtime::MachineRun {
        let run = session.machine_event(WORK, event, &when(ms)).unwrap();
        assert_eq!(run.failure, None);
        run
    }

    #[test]
    fn entering_a_nested_parallel_state_enters_each_region_outermost_first_and_names_every_active_simple_state() {
        let mut session = started();
        // idle -> task's shallow history, which has nothing yet: working, then task, then its initial draft, and the
        // lamp region with its initial lit, outermost first.
        let run = go(&mut session, PRESS, 0);
        assert_eq!(run.transitions, pairs(&[("idle", "resume")]));
        assert_eq!(run.actions, ids(&["casmachines.work.in_working", "casmachines.work.in_task"]));
        assert_eq!(run.state, "working.lamp.lit, working.task.draft");
        // A press moves only the region with a press transition; lamp's lit has none.
        let run = go(&mut session, PRESS, 10);
        assert_eq!(run.transitions, pairs(&[("draft", "review")]));
        assert_eq!(run.state, "working.lamp.lit, working.task.review.reading");
        // Leaving working from either region's ancestor transition happens once, deepest first.
        let run = go(&mut session, CANCEL, 20);
        assert_eq!(run.transitions, pairs(&[("working", "idle")]));
        assert_eq!(run.actions, ids(&["casmachines.work.out_review", "casmachines.work.out_working"]));
        assert_eq!(run.state, "idle");
    }

    #[test]
    fn one_event_takes_a_transition_in_each_region_that_has_one() {
        let mut session = started();
        go(&mut session, PRESS, 0);
        let dimmed = session.machine_wake(WORK, &when(2000)).unwrap();
        assert_eq!(dimmed.state, "working.lamp.dim, working.task.draft");
        let run = go(&mut session, PRESS, 2100);
        assert_eq!(run.transitions, pairs(&[("dim", "lit"), ("draft", "review")]), "each region, in path order");
        assert_eq!(run.state, "working.lamp.lit, working.task.review.reading");
    }

    #[test]
    fn a_wait_fires_on_a_wake_once_its_state_has_been_active_that_long_and_leaving_the_state_cancels_it() {
        let mut session = started();
        let entered = go(&mut session, PRESS, 0);
        assert_eq!(entered.due, Some(AT + 2000), "lit dims 2000 ms after it was entered, on the recorded time");
        let early = session.machine_wake(WORK, &when(1999)).unwrap();
        assert!(early.transitions.is_empty() && early.failure.is_none());
        assert_eq!(early.due, Some(AT + 2000));
        let fired = session.machine_wake(WORK, &when(2000)).unwrap();
        assert_eq!(fired.transitions, pairs(&[("lit", "dim")]));
        assert_eq!(fired.due, Some(AT + 5000), "dim relights 3000 ms after it was entered");
        // A late wake fires what was due once; the wait it starts counts from the wake's recorded time.
        let late = session.machine_wake(WORK, &when(9000)).unwrap();
        assert_eq!(late.transitions, pairs(&[("dim", "lit")]));
        assert_eq!(late.due, Some(AT + 11000));
        let left = go(&mut session, CANCEL, 9500);
        assert_eq!(left.due, None, "leaving lamp cancels its wait");
        assert!(session.machine_wake(WORK, &when(20000)).unwrap().transitions.is_empty());
        // A machine that waits needs the recorded time on every run.
        assert_eq!(session.machine_event(WORK, PRESS, &Inputs::new()).unwrap_err().code, "R_TIME");
        assert_eq!(session.machine_wake(WORK, &Inputs::new()).unwrap_err().code, "R_TIME");
        assert_eq!(Session::new(corpus(), "en-GB").start_machine(WORK, &Inputs::new()).unwrap_err().code, "R_TIME");
    }

    #[test]
    fn a_wake_that_fails_passes_its_waits_over_so_the_host_does_not_wake_it_again_at_once() {
        let mut session = started();
        go(&mut session, PRESS, 0);
        // The state it would set is longer than the run may hold, so the wake fails.
        let failed = session.machine_wake(WORK, &when(2000).stored("override", WORK, "logic.value_bytes", json!(16))).unwrap();
        assert!(failed.failure.is_some());
        assert_eq!(failed.state, "working.lamp.lit, working.task.draft", "the failed wake changed nothing else");
        assert_eq!(failed.due, None, "the wait it reached is passed over, as a false guard's is");
    }

    #[test]
    fn shallow_history_returns_to_the_child_and_deep_history_to_every_descendant() {
        let mut session = started();
        for (i, event) in [PRESS, PRESS, PRESS].into_iter().enumerate() {
            go(&mut session, event, i as i64);
        }
        assert_eq!(session.machine_state(WORK, None).unwrap().0, "working.lamp.lit, working.task.review.noting");
        go(&mut session, CANCEL, 10);
        let deep = go(&mut session, LONG, 20);
        assert_eq!(deep.transitions, pairs(&[("idle", "resume_all")]));
        assert_eq!(deep.state, "working.lamp.lit, working.task.review.noting", "deep history restores review's child too");
        go(&mut session, CANCEL, 30);
        let shallow = go(&mut session, PRESS, 40);
        assert_eq!(shallow.transitions, pairs(&[("idle", "resume")]));
        assert_eq!(shallow.state, "working.lamp.lit, working.task.review.reading",
            "shallow history restores review, which starts again at its initial reading");
    }

    #[test]
    fn the_state_variable_holds_the_current_state_and_other_logic_reads_it() {
        let mut session = started();
        let text = |s: &str| Some(Runtime::Known(Value::Text(s.into())));
        assert_eq!(session.shared(STATE).cloned(), text("idle"), "the start sets it");
        go(&mut session, PRESS, 0);
        assert_eq!(session.shared(STATE).cloned(), text("working.lamp.lit, working.task.draft"));
        let line = session.evaluate("casmachines.work_line", &when(1)).unwrap();
        assert_eq!(line.outputs["status"], Runtime::Known(Value::Text("Work is working.lamp.lit, working.task.draft".into())));
        session.machine_wake(WORK, &when(2000)).unwrap();
        assert_eq!(session.shared(STATE).cloned(), text("working.lamp.dim, working.task.draft"), "a wake sets it too");
    }
}

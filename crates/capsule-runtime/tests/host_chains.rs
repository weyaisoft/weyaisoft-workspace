// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0037 REQ-0043 REQ-0044 REQ-0045 REQ-0046 ARC-0020 ARC-0021 IMP-0024 IMP-0025 TST-0028
//! Goal 14 (REQ-0043, decision host_raised_chains): a run the host starts because an earlier run moved something
//! continues that run's causal chain. Session::run_in_chain counts one more run against logic.chain_length and shares
//! logic.chain_steps; a chain at its run limit ends the next run with chain_budget before its first step; a run that
//! changed nothing gives back no chain; a chain handed back malformed is refused. Against the CAS image's alerts
//! script, which counts an alert into a shared variable and asks for a notice.
use capsule_runtime::{Chain, Image, Inputs, Runtime, ScriptRun, Session};
use serde_json::{json, Value as Json};

const AT: i64 = 1_793_059_200_000;
const SCRIPT: &str = "alerts.on_alert";
const START: &str = "alerts.on_alert.start";

fn image() -> Image {
    Image::load(include_bytes!("../../../app/cas-image.json")).unwrap()
}
fn alert() -> Inputs {
    Inputs::new().at(AT).json(START, "who", json!(["ann"]))
        .json("alerts.on_alert.tell", "message", json!("notice.alert")).json("alerts.count", "value", json!("10"))
}
fn code(run: &ScriptRun) -> Option<&str> {
    match &run.failure { Some(Runtime::Error { code, .. }) => Some(code.as_str()), _ => None }
}
fn spent(chain: &Option<Chain>) -> Json { chain.as_ref().expect("the run gave back its chain").to_json() }
// The layout.box payload for the CAS image's spatialbox.s, which starts on it and only reads it.
fn measured() -> Inputs {
    let point = json!({"x":"0","y":"0"});
    let payload = [("capsule", json!("spatialbox.s")), ("box", json!({"x":"0","y":"0","width":"10","height":"10"})),
        ("centre", point.clone()), ("corners", json!({"top_left":point,"top_right":point,"bottom_left":point,"bottom_right":point})),
        ("fraction", json!({"x":"0","y":"0","width":"0.1","height":"0.1"})), ("screen", json!({"width":"100","height":"100"})),
        ("relations", json!([]))];
    payload.into_iter().fold(Inputs::new().at(AT), |inputs, (port, value)| inputs.json("spatialbox.s.start", port, value))
}

#[test]
fn a_fresh_run_starts_a_chain_from_its_settings_and_gives_it_back() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    let (run, chain) = session.run_in_chain(SCRIPT, START, &alert(), None, false).unwrap();
    assert_eq!(run.failure, None);
    assert!(!run.effects.is_empty(), "the fixture asks for a notice");
    let chain = spent(&chain);
    assert_eq!(chain["runs"], 1);
    assert_eq!(chain["max_runs"], 64, "logic.chain_length's default");
    assert_eq!(chain["max_steps"], 100_000, "logic.chain_steps' default");
    assert_eq!(chain["steps"].as_u64().unwrap() as usize, run.steps.len(), "each step taken is spent from the chain");
    assert_eq!(chain["exhausted"], false);
    // A plain run is the same run.
    let mut plain = Session::new(&image, "en-GB");
    let expected = plain.run(SCRIPT, START, &alert()).unwrap();
    assert_eq!((run.steps, run.effects, run.failure), (expected.steps, expected.effects, expected.failure));
}

#[test]
fn a_chain_handed_back_counts_each_run_and_stops_at_its_run_limit() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    let limited = alert().stored("override", SCRIPT, "logic.chain_length", json!(3));
    let (_, mut chain) = session.run_in_chain(SCRIPT, START, &limited, None, false).unwrap();
    for runs in 2..=3 {
        let (run, next) = session.run_in_chain(SCRIPT, START, &limited, chain, false).unwrap();
        assert_eq!(run.failure, None, "run {runs} is within the limit");
        assert_eq!(spent(&next)["runs"], runs);
        chain = next;
    }
    let before = session.shared("alerts.count").cloned();
    let (run, next) = session.run_in_chain(SCRIPT, START, &limited, chain, false).unwrap();
    assert_eq!(code(&run), Some("chain_budget"), "the fourth run of a chain of three is refused");
    assert!(run.steps.is_empty(), "it ends before its first step");
    assert!(run.effects.is_empty());
    assert_eq!(session.shared("alerts.count").cloned(), before, "it writes nothing");
    // A failure counts as a change (the host shows it as the capsule's error status), so the spent chain comes back
    // exhausted: a run the failure causes is refused too, rather than starting afresh (decision capsule_signals).
    assert_eq!(spent(&next)["exhausted"], true, "the refused run gives back its exhausted chain");
    let (run, again) = session.run_in_chain(SCRIPT, START, &limited, next, false).unwrap();
    assert_eq!(code(&run), Some("chain_budget"), "a run it causes is refused as well");
    assert_eq!(spent(&again)["exhausted"], true);
    // An independent run starts a fresh chain.
    let (run, fresh) = session.run_in_chain(SCRIPT, START, &limited, None, false).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(spent(&fresh)["runs"], 1);
}

#[test]
fn runs_in_a_chain_share_its_step_budget() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    let (first, _) = session.run_in_chain(SCRIPT, START, &alert(), None, false).unwrap();
    let steps = first.steps.len();
    // Room for one whole run and one more step: the second run stops at its second step.
    let tight = alert().stored("override", SCRIPT, "logic.chain_steps", json!(steps + 1));
    let (run, chain) = session.run_in_chain(SCRIPT, START, &tight, None, false).unwrap();
    assert_eq!(run.failure, None);
    let (run, _) = session.run_in_chain(SCRIPT, START, &tight, chain, false).unwrap();
    assert_eq!(code(&run), Some("chain_budget"));
    assert_eq!(run.steps.len(), 1, "the step that fits is taken and the next is refused");
}

#[test]
fn a_run_that_only_reads_gives_back_no_chain() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    let (run, chain) = session.run_in_chain("spatialbox.s", "spatialbox.s.start", &measured(), None, false).unwrap();
    assert_eq!(run.failure, None);
    assert!(chain.is_none(), "it changed nothing, so nothing it could have moved follows it");
    // The same run when the host shows this script's last failure clears that failure, which the host shows: it gives
    // back its chain, so a capsule flipping between error and ready on its own runs stops at its chain budget.
    let (run, chain) = session.run_in_chain("spatialbox.s", "spatialbox.s.start", &measured(), None, true).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(spent(&chain)["runs"], 1);
}

#[test]
fn a_chain_a_secret_decided_keeps_deciding_the_runs_after_it() {
    let image = image();
    let mut session = Session::new(&image, "en-GB");
    let (run, _) = session.run_in_chain("spatialbox.s", "spatialbox.s.start", &measured(), None, false).unwrap();
    assert!(!run.reached_secret());
    let tainted = json!({"max_runs":64,"max_steps":100000,"runs":1,"steps":3,"exhausted":false,"tainted":true});
    let (run, _) = session.run_in_chain("spatialbox.s", "spatialbox.s.start", &measured(), Some(Chain::from_json(&tainted).unwrap()), false).unwrap();
    assert!(run.reached_secret(), "a run caused by one a secret decided is decided by it too");
}

#[test]
fn a_malformed_chain_is_refused() {
    let good = json!({"max_runs":3,"max_steps":100,"runs":1,"steps":5,"exhausted":false,"tainted":false});
    assert!(Chain::from_json(&good).is_ok());
    let with = |key: &str, value: Json| { let mut bad = good.clone(); bad[key] = value; bad };
    let without = |key: &str| { let mut bad = good.clone(); bad.as_object_mut().unwrap().remove(key); bad };
    for (why, bad) in [
        ("not an object", json!([1])),
        ("an unknown field", with("budget", json!(1))),
        ("a missing field", without("steps")),
        ("a fraction", with("runs", json!(1.5))),
        ("a negative count", with("steps", json!(-1))),
        ("a count as text", with("runs", json!("1"))),
        ("more runs than its limit", with("runs", json!(4))),
        ("more steps than its limit", with("steps", json!(101))),
        ("a zero limit", with("max_runs", json!(0))),
        ("a run limit past logic.chain_length's ceiling", with("max_runs", json!(1025))),
        ("a step limit past logic.chain_steps' ceiling", with("max_steps", json!(10_000_001))),
        ("a flag that isn't a bool", with("exhausted", json!(0))),
    ] {
        let refusal = Chain::from_json(&bad).expect_err(why);
        assert_eq!(refusal.code, "R_CHAIN", "{why}");
    }
}

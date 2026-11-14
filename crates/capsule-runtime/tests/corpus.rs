// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0022 TST-0024
//! The valid corpus's image, emitted by the compiler's emit (what `capc emit` runs), loads, and every program in it
//! evaluates without a panic - twice, to the same values - every setting it lists resolves, and every script runs from
//! each of its triggers. A timer trigger's run takes its timer's due (goal 28d), so timer triggers run after the others,
//! a day later, when a timer another trigger started is due; one whose timer nothing started is refused with R_TIMER.
use capsule_runtime::{Image, Inputs, Session};

#[test]
fn evaluates_every_program_of_the_valid_corpus() {
    let emission_started = std::time::Instant::now();
    let bytes = capsule_compiler::emit(&capsule_compiler::Options::default()).expect("the valid corpus emits");
    println!("corpus emission: {:.6} s", emission_started.elapsed().as_secs_f64());
    let load_started = std::time::Instant::now();
    let image = Image::load(&bytes).unwrap();
    println!("corpus image load: {:.6} s", load_started.elapsed().as_secs_f64());
    let inputs = Inputs::new().at(1_793_059_200_000);
    let run = || {
        let mut session = Session::new(&image, "en-GB");
        image.programs().map(|id| session.evaluate(id, &inputs).unwrap()).collect::<Vec<_>>()
    };
    let started = std::time::Instant::now();
    let first = run();
    println!("one corpus evaluation: {:.6} s (excludes image emission and loading)", started.elapsed().as_secs_f64());
    let second = run();
    let json = |runs: &[capsule_runtime::Evaluation]| runs.iter().map(|e| serde_json::to_string(&e.to_json()).unwrap()).collect::<Vec<_>>();
    assert_eq!(json(&first), json(&second), "the same image and inputs give the same values");
    let (nodes, wires) = first.iter().fold((0, 0), |(n, w), e| (n + e.nodes, w + e.wires));
    let declared: usize = image.programs().map(|id| image.wire_count(id)).sum();
    println!("evaluated {} programs of {} capsules: {nodes} nodes and {wires} wire reads, components included ({declared} wires in the programs)", first.len(), image.capsules().count());
    assert!(!first.is_empty());
    assert_eq!(first.len(), image.programs().count());
    assert!(wires >= declared);
    let mut settings = 0;
    for capsule in image.capsules() {
        for id in image.listed_settings(capsule) {
            image.setting(capsule, id, &inputs).unwrap_or_else(|e| panic!("{capsule} {id}: {e}"));
            settings += 1;
        }
    }
    println!("resolved {settings} listed settings");

    // Every script runs from each of its triggers, with every payload field unknown, without a panic or a refusal -
    // twice, to the same result. An event trigger that names its sources (from, issue 584) hears only them, so its
    // payload's capsule is the first it names.
    let woken = Inputs::new().at(1_793_059_200_000 + 86_400_000);
    let declared: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let source = |trigger: &str| declared["capsules"][trigger]["execution"]["op"]["from"][0].as_str().map(str::to_string);
    let scripts = || {
        let mut session = Session::new(&image, "en-GB");
        let mut runs = vec![];
        for wakes in [false, true] {
            for script in image.scripts() {
                for trigger in image.triggers(script).into_iter().filter(|t| image.wakes_on_timer(t) == wakes) {
                    let given = image.ports(trigger).iter().filter(|p| !p.input).fold(if wakes { woken.clone() } else { inputs.clone() },
                        |i, p| match source(trigger).filter(|_| p.name == "capsule") {
                            Some(from) => i.json(trigger, &p.name, serde_json::json!(from)),
                            None => i.value(trigger, &p.name, capsule_runtime::Runtime::unknown("the corpus run gives no payload")),
                        });
                    match session.run(script, trigger, &given) {
                        Ok(run) => runs.push(run),
                        Err(e) if wakes && e.code == "R_TIMER" => {}
                        Err(e) => panic!("{script} from {trigger}: {e}"),
                    }
                }
            }
        }
        runs
    };
    let started = std::time::Instant::now();
    let first = scripts();
    println!("one corpus script pass: {:.6} s", started.elapsed().as_secs_f64());
    assert_eq!(first, scripts(), "the same image and inputs give the same runs");
    let ended = first.iter().filter(|r| r.failure.is_some()).count();
    let steps: usize = first.iter().map(|r| r.steps.len()).sum();
    println!("ran {} scripts from {} triggers: {steps} steps, {} effects, {ended} ended with a coded error", image.scripts().count(), first.len(), first.iter().map(|r| r.effects.len()).sum::<usize>());
    assert_eq!(first.iter().map(|r| r.script.as_str()).collect::<std::collections::BTreeSet<_>>().len(), image.scripts().count());
}

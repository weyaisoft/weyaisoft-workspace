// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0024
//! The valid corpus's image, emitted by the compiler's emit (what `capc emit` runs), loads, and every program in it
//! evaluates without a panic - twice, to the same values - and every setting it lists resolves.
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
}

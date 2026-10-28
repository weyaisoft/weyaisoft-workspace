// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007
use capsule_compiler::{Options, Report, Session};
use serde_json::{json, Value};
use std::{collections::BTreeSet, fs, path::{Path, PathBuf}, process::Command};

fn report(r: Report) -> Value {
    json!({"accepted": r.accepted(), "refusals": r.refusals.iter().map(|d| d.json()).collect::<Vec<_>>(), "skipped":r.skipped,"documents":r.documents})
}
fn generated(size: usize) -> (PathBuf, Options) {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let output = root.join("target").join(format!("incremental-{}-{size}-{unique}", std::process::id()));
    let mut command = Command::new("node");
    command.arg(root.join("tools/worldgen/change-sets.mjs")).arg(size.to_string()).arg(&output);
    #[cfg(windows)] { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
    assert!(command.status().unwrap().success());
    let world = output.join("world");
    let manifest: Value = serde_json::from_slice(&fs::read(world.join("manifest.json")).unwrap()).unwrap();
    let options = Options { inputs: manifest["inputs"].as_array().unwrap().iter().map(|v| world.join(v.as_str().unwrap())).collect(), ..Options::default() };
    (output, options)
}

#[test]
fn generated_change_sets_match_full_reports_in_order() {
    for size in [500, 2000] {
        let (output, options) = generated(size);
        let mut session = Session::with_world(&options);
        let baseline = report(session.check_documents(&[], 0));
        assert_eq!(baseline["accepted"], true, "{baseline}");
        let trials: Vec<Value> = serde_json::from_slice(&fs::read(output.join("trials.json")).unwrap()).unwrap();
        assert!(trials.len() >= 200);
        let mut phases = BTreeSet::new();
        let mut accepted_kinds = BTreeSet::new();
        let mut codes = BTreeSet::new();
        let mut accepted = 0;
        for (i, trial) in trials.iter().enumerate() {
            let text = trial["change"].to_string();
            let inputs = [("trial", text.as_str())];
            let incremental = report(session.check_documents(&inputs, 0));
            let full = report(session.check_full_documents(&inputs, 0));
            assert_eq!(incremental, full, "N={size}, trial={i}, kind={}, change={text}", trial["kind"]);
            accepted += usize::from(incremental["accepted"] == true);
            if incremental["accepted"] == true { accepted_kinds.insert(trial["kind"].as_str().unwrap().to_string()); }
            for d in incremental["refusals"].as_array().unwrap() {
                phases.insert(d["phase"].as_str().unwrap().to_string());
                codes.insert(d["code"].as_str().unwrap().to_string());
            }
            if i == 11 {
                for phase in ["schema", "resolve", "types", "logic", "text"] { assert!(phases.contains(phase), "no {phase} probe at N={size}: {phases:?}"); }
                for kind in ["new", "replace", "delete"] { assert!(accepted_kinds.contains(kind), "no accepted {kind} at N={size}: {accepted_kinds:?}"); }
                for code in ["R_DELETE_USED", "R_DUPLICATE_TOUCH", "R_REPLACES_REVISION"] { assert!(codes.contains(code), "no {code} at N={size}"); }
            }
        }
        for phase in ["schema", "resolve", "types", "logic", "text"] { assert!(phases.contains(phase), "no {phase} probe at N={size}: {phases:?}"); }
        assert!(accepted > 0);
        assert_eq!(report(session.check_full_documents(&[], 0)), baseline, "trials must leave the held world untouched, including a fresh full audit");
        eprintln!("N={size}: {} ordered report agreements; {accepted} accepted", trials.len());
    }
}

// Run via time-changes.py so each completed trial is retained with its profile.
#[test]
#[ignore]
fn held_baseline_phase_timings() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    for size in [2000, 10000, 50000] {
        let directory = root.join("target").join(format!("held-timing-{size}"));
        if !directory.exists() {
            let mut command = Command::new("node");
            command.arg(root.join("tools/worldgen/generate.mjs")).arg(size.to_string()).arg(&directory).arg("cas-s4");
            #[cfg(windows)] { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
            assert!(command.status().unwrap().success());
        }
        let manifest: Value = serde_json::from_slice(&fs::read(directory.join("manifest.json")).unwrap()).unwrap();
        let options = Options { inputs: manifest["inputs"].as_array().unwrap().iter().map(|p| directory.join(p.as_str().unwrap())).collect(), ..Options::default() };
        let mut session = Session::with_world(&options);
        let warm = session.check_documents(&[], 0);
        assert!(warm.accepted(), "{}", report(warm));
        let change = fs::read_to_string(directory.join("change-ten.json")).unwrap();
        let mut expected = None;
        for mode in ["full", "incremental"] {
            for run in 1..=3 {
                eprintln!("incremental-run\t{size}\t{mode}\t{run}\tbegin");
                let start = std::time::Instant::now();
                let result = if mode == "full" { session.check_full_documents(&[("change-ten", &change)], 0) }
                    else { session.check_documents(&[("change-ten", &change)], 0) };
                let elapsed = start.elapsed().as_secs_f64();
                assert!(result.accepted(), "{}", report(result));
                let actual = report(result);
                if let Some(expected) = &expected { assert_eq!(expected, &actual); } else { expected = Some(actual); }
                eprintln!("incremental-run\t{size}\t{mode}\t{run}\tend\t{elapsed:.9}");
            }
        }
    }
}

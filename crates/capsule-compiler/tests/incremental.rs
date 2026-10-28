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

fn json_paths(directory: &Path) -> Vec<PathBuf> {
    let mut paths: Vec<_> = fs::read_dir(directory).unwrap().map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|s| s == "json")).collect();
    paths.sort(); paths
}
fn document_session(options: &Options, revise: bool, invalid: bool) -> (Session, Value, Value) {
    let schemas: Vec<_> = json_paths(&options.root.join("schemas")).into_iter()
        .filter(|p| p.file_name().unwrap() != "index.json")
        .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(), fs::read_to_string(p).unwrap())).collect();
    let mut paths: Vec<_> = ["settings.json", "setting-ledger.json", "text.en-GB.json", "core.json"]
        .iter().map(|p| options.root.join("catalogue").join(p)).collect();
    paths.extend(json_paths(&options.root.join("themes")));
    paths.extend(json_paths(&options.root.join("examples/valid")));
    paths.extend(options.inputs.iter().cloned());
    let mut program = Value::Null;
    let mut trace = Value::Null;
    fn revisions(v: &mut Value, revise: bool, invalid: bool) {
        match v {
            Value::Object(fields) => {
                if revise && fields.get("capsule").is_some_and(|v| v == "observability.program") && fields.contains_key("revision") {
                    fields.insert("revision".into(), json!(2));
                }
                if revise && !invalid && fields.get("id").is_some_and(|v| v == "observability.program") {
                    fields.insert("revision".into(), json!(2));
                }
                for v in fields.values_mut() { revisions(v, revise, invalid); }
            }
            Value::Array(items) => for v in items { revisions(v, revise, invalid); },
            _ => (),
        }
    }
    let mut documents = vec![];
    for path in paths {
        let mut d: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        if d["schema"] == "capsuleer/change-set@1" { continue; }
        revisions(&mut d, revise, invalid);
        for c in d["capsules"].as_array().into_iter().flatten() {
            if c["id"] == "observability.program" { program = c.clone(); }
            if c["id"] == "observability.trace" { trace = c.clone(); }
        }
        documents.push((path.display().to_string(), d.to_string()));
    }
    fn borrowed(items: &[(String, String)]) -> Vec<(&str, &str)> {
        items.iter().map(|(p,v)| (p.as_str(),v.as_str())).collect()
    }
    let session = Session::from_documents(&borrowed(&schemas), &fs::read_to_string(options.root.join("schemas/index.json")).unwrap(), &borrowed(&documents));
    (session, program, trace)
}

#[test]
fn shortcut_boundaries_preserve_full_refusals() {
    for size in [500, 2000] {
        let (output, options) = generated(size);
        let (mut session, program, trace) = document_session(&options, true, false);
        let baseline = report(session.check_documents(&[], 0));
        assert_eq!(baseline["accepted"], true, "{baseline}");
        let generated: Vec<Value> = serde_json::from_slice(&fs::read(output.join("trials.json")).unwrap()).unwrap();
        let envelope = &generated.iter().find(|c| c["kind"] == "prose-plus-envelope").unwrap()["change"];
        assert!(envelope["put"].as_array().is_some_and(|puts| !puts.is_empty()));
        let envelope = envelope.to_string();
        let refused = report(session.check_documents(&[("envelope", &envelope)], 0));
        assert_eq!(refused, report(session.check_full_documents(&[("envelope", &envelope)], 0)));
        assert_eq!(refused["accepted"], false);
        assert!(refused["refusals"].as_array().unwrap().iter().all(|d| d["phase"] == "schema"));
        let prose = |revision: u64| {
            let mut c = program.clone(); c["revision"] = json!(revision);
            c["text"]["description"] = json!("Explains the unchanged compiled program with clearer recorded provenance."); c
        };
        let change = |c: Value| json!({"schema":"capsuleer/change-set@1","id":"boundary.prose","made_by":{"kind":"agent","id":"worldgen"},
            "intent":"Probe the boundary of incremental reuse.","base_world_revision":0,"check_only":true,
            "put":[{"capsule":c,"replaces_revision":2}],"delete":[],"text":{}});
        let mut cases = vec![("valid-prose", change(prose(3))), ("review-regression", change(prose(1))),
            ("same-revision", change(prose(2))), ("skipped-revision", change(prose(4)))];
        let mut stale = change(prose(3)); stale["put"][0]["replaces_revision"] = json!(1); cases.push(("stale-replaces", stale));
        let mut world = change(prose(3)); world["base_world_revision"] = json!(1); cases.push(("wrong-world", world));
        let mut duplicate = change(prose(3)); let p = duplicate["put"][0].clone(); duplicate["put"].as_array_mut().unwrap().push(p); cases.push(("duplicate", duplicate));
        let mut shape = change(prose(3)); let mut bad = shape["put"][0].clone(); bad["capsule"]["revision"] = json!("bad"); shape["put"].as_array_mut().unwrap().push(bad); cases.push(("shape-beside-prose", shape));
        let mut stored = change(prose(3)); let mut t = trace.clone(); t["revision"] = json!(2);
        stored["put"].as_array_mut().unwrap().push(json!({"capsule":t,"replaces_revision":trace["revision"]})); cases.push(("stored-trace", stored));
        let mut future = change(prose(3)); let mut t = trace.clone(); t["revision"] = json!(2);
        t["trace"]["world_revision"] = json!(1); t["trace"]["target"]["revision"] = json!(4);
        future["put"].as_array_mut().unwrap().push(json!({"capsule":t,"replaces_revision":trace["revision"]})); cases.push(("future-target", future));
        let mut deletion = change(prose(3)); deletion["delete"] = json!([{"id":"observability.program","revision":99}]); cases.push(("delete-conflict", deletion));
        for (name, change) in cases {
            let text = change.to_string();
            let incremental = report(session.check_documents(&[("boundary", &text)], 0));
            let full = report(session.check_full_documents(&[("boundary", &text)], 0));
            assert_eq!(incremental, full, "N={size}, {name}: {change}");
            if name == "valid-prose" { assert_eq!(full["accepted"], true); }
            else { assert_eq!(full["accepted"], false, "{name}"); }
            if name == "review-regression" {
                let codes: Vec<_> = full["refusals"].as_array().unwrap().iter().map(|d| d["code"].as_str().unwrap()).collect();
                assert_eq!(codes, ["R_CAPSULE_REVISION", "R_TARGET_REVISION", "R_TARGET_REVISION", "R_TARGET_REVISION"]);
            }
        }
        // A different revision invalidates caches; switching back must not retain it.
        assert_eq!(report(session.check_documents(&[], 1)), report(session.check_full_documents(&[], 1)));
        assert_eq!(report(session.check_full_documents(&[], 0)), baseline);
        for invalid in [false, true] {
            let (mut other, program, _) = document_session(&options, true, invalid);
            let warm = report(other.check_documents(&[], 0));
            assert_eq!(warm["accepted"], !invalid);
            let mut edited = program.clone(); edited["revision"] = json!(3);
            let text = change(edited).to_string();
            assert_eq!(report(other.check_documents(&[("trial", &text)], 0)), report(other.check_full_documents(&[("trial", &text)], 0)));
            // Extra declarations cannot borrow baseline phase results.
            let extra = program.to_string();
            let incremental = report(other.check_documents(&[("extra", &extra)], 0));
            assert_eq!(incremental, report(other.check_full_documents(&[("extra", &extra)], 0)));
            assert!(incremental["refusals"].as_array().unwrap().iter().any(|d| d["code"] == "R_DUPLICATE"));
            assert_eq!(report(other.check_full_documents(&[], 0)), warm);
        }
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

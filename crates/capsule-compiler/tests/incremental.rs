// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007
use capsule_compiler::{Options, Report, Session};
use serde_json::{json, Value};
use std::{collections::BTreeSet, fs, path::{Path, PathBuf}, process::Command};

struct Allocator;
thread_local! { static ALLOCATIONS: std::cell::Cell<Option<usize>> = const { std::cell::Cell::new(None) }; }
fn allocation(p: *mut u8) -> *mut u8 {
    if !p.is_null() { let _ = ALLOCATIONS.try_with(|n| { if let Some(count) = n.get() { n.set(Some(count + 1)); } }); }
    p
}
unsafe impl std::alloc::GlobalAlloc for Allocator {
    unsafe fn alloc(&self, l: std::alloc::Layout) -> *mut u8 { allocation(std::alloc::GlobalAlloc::alloc(&std::alloc::System, l)) }
    unsafe fn alloc_zeroed(&self, l: std::alloc::Layout) -> *mut u8 { allocation(std::alloc::GlobalAlloc::alloc_zeroed(&std::alloc::System, l)) }
    unsafe fn realloc(&self, p: *mut u8, l: std::alloc::Layout, n: usize) -> *mut u8 { allocation(std::alloc::GlobalAlloc::realloc(&std::alloc::System, p, l, n)) }
    unsafe fn dealloc(&self, p: *mut u8, l: std::alloc::Layout) { std::alloc::GlobalAlloc::dealloc(&std::alloc::System, p, l); }
}
#[global_allocator] static ALLOCATOR: Allocator = Allocator;

fn report(r: Report) -> Value {
    json!({"accepted": r.accepted(), "refusals": r.refusals.iter().map(|d| d.json()).collect::<Vec<_>>(), "skipped":r.skipped,"documents":r.documents})
}
// The small generated world. Sizes include the installed baseline, and change-sets.mjs's trials need the generated part to
// reach the script bundle: the shell form, the program bundle, nine single capsules and the 17-capsule script bundle,
// 38 capsules. So the size is the baseline, counted as tools/worldgen/generate.mjs counts it (each capsule document and
// each document's capsule list), plus those 38: a fixed size stopped reaching the script bundle each time the baseline
// grew, six times, the last when the File save dialog's capsules joined it (issue 801).
fn small() -> usize {
    let baseline: usize = Session::with_world(&Options::default()).world_documents().iter().map(|(_, t)| {
        let d: Value = serde_json::from_str(t).unwrap();
        if d["schema"] == "capsuleer/capsule@1" { 1 } else { d["capsules"].as_array().map_or(0, Vec::len) }
    }).sum();
    baseline + 38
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
fn loaded_catalogue_metadata_keeps_full_refusals() {
    let mut session = Session::new(&Options::default());
    assert!(session.check_documents(&[],0).accepted());
    let before = session.save_state(0).unwrap();
    let bad = json!({"schema":"capsuleer/package@1","name":"loadprobe","version":"1.0.0","publisher":"Load regression",
        "requires":{"schema_versions":{},"renderers":[]},"units":[{"id":"outside","dimension":"count","scale":"1"}]}).to_string();
    let expected = report(rebuild_with(&session,&[("load-metadata".into(),bad.clone())]).check_documents(&[],0));
    assert_eq!(expected["accepted"],false,"{expected}");
    assert_eq!(report(session.load_documents(&[("load-metadata",&bad)],0)),expected);
    assert!(session.save_state(0).unwrap() == before);
}

#[test]
fn dependency_complete_loads_match_full_state_and_refusals() {
    for size in [small(), 2000] {
        let (_, options) = generated(size);
        let mut batched = Session::new(&options);
        assert!(batched.check_documents(&[], 0).accepted());
        for path in &options.inputs {
            let text = fs::read_to_string(path).unwrap();
            let name = path.display().to_string();
            let checked = batched.load_documents(&[(&name, &text)], 0);
            assert!(checked.accepted(), "N={size}: {}", report(checked));
            let bytes = batched.save_state(0).unwrap();
            batched = Session::restore_state(&bytes, &batched.state_binding(0)).unwrap();
        }
        let mut full = Session::with_world(&options);
        assert_eq!(report(batched.check_documents(&[],0)), report(full.check_documents(&[],0)));
        let a = batched.save_state(0).unwrap();
        let b = full.save_state(0).unwrap();
        assert!(a == b, "N={size}: state lengths {} / {}, first difference {:?}", a.len(), b.len(), a.iter().zip(&b).position(|(a,b)| a != b));
        let mut cycles = vec![];
        for (id,other) in [("loadcycle.a","loadcycle.b"),("loadcycle.b","loadcycle.a")] {
            let mut c = example("monitor.damp.minimum");
            c["id"] = json!(id);
            c["logic"]["op"] = json!({"name":"const","value_type":{"kind":"ref","to":"capsule"},"value":other});
            c["ports"][0]["value_type"] = json!({"kind":"ref","to":"capsule"});
            cycles.push((format!("{id}.json"),c.to_string()));
        }
        let checked = batched.load_documents(&document_pairs(&cycles),0);
        assert!(checked.accepted(),"{}",report(checked));
        let mut source = full.world_documents(); source.extend(cycles);
        let schemas: Vec<_> = json_paths(&options.root.join("schemas")).into_iter().filter(|p| p.file_name().unwrap() != "index.json")
            .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(),fs::read_to_string(p).unwrap())).collect();
        let index = fs::read_to_string(options.root.join("schemas/index.json")).unwrap();
        let mut rebuilt = Session::from_documents(&document_pairs(&schemas),&index,&document_pairs(&source));
        assert_eq!(report(batched.check_documents(&[],0)),report(rebuilt.check_documents(&[],0)));
        assert!(batched.save_state(0).unwrap() == rebuilt.save_state(0).unwrap());
        let mut bad: Value = serde_json::from_str(&fs::read_to_string(&options.inputs[0]).unwrap()).unwrap();
        bad["capsules"][0]["type"]["id"] = json!("absent_load_type");
        let mut prefix = Session::new(&options);
        assert!(prefix.check_documents(&[],0).accepted());
        let before = prefix.save_state(0).unwrap();
        let bad = bad.to_string();
        let expected = report(rebuild_with(&prefix,&[("bad-load".into(),bad.clone())]).check_documents(&[],0));
        let actual = report(prefix.load_documents(&[("bad-load", &bad)], 0));
        assert_eq!(actual, expected);
        assert!(prefix.save_state(0).unwrap() == before);
    }
}

fn rebuild_with(session: &Session, extra: &[(String,String)]) -> Session {
    let root = Options::default().root;
    let schemas: Vec<_> = json_paths(&root.join("schemas")).into_iter().filter(|p| p.file_name().unwrap() != "index.json")
        .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(),fs::read_to_string(p).unwrap())).collect();
    let index = fs::read_to_string(root.join("schemas/index.json")).unwrap();
    let mut docs = session.world_documents(); docs.extend_from_slice(extra);
    Session::from_documents(&document_pairs(&schemas),&index,&document_pairs(&docs))
}

#[test]
fn load_audit_refusal_rebuilds_the_previous_prefix() {
    let options = Options::default();
    let mut session = Session::new(&options);
    assert!(session.check_documents(&[],0).accepted());
    let before = session.save_state(0).unwrap();
    // This declaration is valid on its own, but collides with a baseline trial's
    // new-capsule put. Only the post-advance audit sees that trial again.
    let trial: Value = serde_json::from_str(&fs::read_to_string(options.root.join("examples/valid/change-set-title.json")).unwrap()).unwrap();
    let mut capsule = trial["put"][0]["capsule"].clone();
    capsule["text"]["title_key"] = json!("capsule.rooms.main.title");
    let text = capsule.to_string();
    let expected = report(rebuild_with(&session,&[("audit-collision".into(),text.clone())]).check_documents(&[],0));
    assert_eq!(expected["accepted"],false,"{expected}");
    assert!(expected["refusals"].as_array().unwrap().iter().any(|d| d["code"] == "R_REPLACES_REVISION"));
    assert_eq!(report(session.load_documents(&[("audit-collision",&text)],0)),expected);
    assert!(session.save_state(0).unwrap() == before);
    capsule["id"] = json!("load.after_audit");
    let text = capsule.to_string();
    let mut rebuilt = rebuild_with(&session,&[("after-audit".into(),text.clone())]);
    assert_eq!(report(session.load_documents(&[("after-audit",&text)],0)),report(rebuilt.check_documents(&[],0)));
    assert!(session.save_state(0).unwrap() == rebuilt.save_state(0).unwrap());
}

#[test]
fn contrast_loads_and_replacements_match_full_reports_and_state() {
    for size in [small(), 2000] {
        let (_,options) = generated(size);
        let mut session = Session::with_world(&options);
        assert!(session.check_documents(&[],0).accepted());
        let mut capsule: Value = serde_json::from_str(&fs::read_to_string(options.root.join("examples/valid/contrast-edges.json")).unwrap()).unwrap();
        capsule["id"] = json!("load.contrast");
        let core: Value = serde_json::from_str(&fs::read_to_string(options.root.join("catalogue/core.json")).unwrap()).unwrap();
        let mut ty = core["types"].as_array().unwrap().iter().find(|t| t["id"] == "table").unwrap().clone();
        ty["schema"] = json!("capsuleer/capsule-type@1"); ty["id"] = json!("loadcontrast");
        ty["defaults"]["design.parts"] = json!({"title":{"base":{"background":"#ffffff","text_colour":"#000000"}}});
        let mut theme: Value = serde_json::from_str(&fs::read_to_string(options.root.join("themes/dark.json")).unwrap()).unwrap();
        theme["id"] = json!("loadcontrast");
        for (name,doc) in [("type",ty),("capsule",capsule.clone()),("theme",theme)] {
            let name = format!("load-{name}.json");
            let mut bad = doc.clone();
            if name.contains("type") { bad["defaults"]["design.parts"]["title"]["base"]["text_colour"] = json!("#ffffff"); }
            else if name.contains("capsule") { bad["values"]["design.parts"]["title"]["hover"]["text_colour"] = json!("#ffffff"); }
            else { bad["tokens"]["text"]["value"] = bad["tokens"]["surface"]["value"].clone(); }
            let before = session.save_state(0).unwrap();
            let expected = report(rebuild_with(&session,&[(name.clone(),bad.to_string())]).check_documents(&[],0));
            assert_eq!(expected["accepted"],false,"N={size}, {name}: {expected}");
            assert!(expected["refusals"].as_array().unwrap().iter().any(|d| d["code"] == "T_CONTRAST"),"{expected}");
            assert_eq!(report(session.load_documents(&[(&name,&bad.to_string())],0)),expected);
            assert!(session.save_state(0).unwrap() == before);
            let text = doc.to_string();
            let mut rebuilt = rebuild_with(&session,&[(name.clone(),text.clone())]);
            assert_eq!(report(session.load_documents(&[(&name,&text)],0)),report(rebuilt.check_documents(&[],0)));
            assert!(session.save_state(0).unwrap() == rebuilt.save_state(0).unwrap(),"N={size}, {name}");
            session = Session::restore_state(&session.save_state(0).unwrap(),&session.state_binding(0)).unwrap();
        }
        // A local style edit is checked in all themes; refusing it preserves the held state.
        capsule["revision"] = json!(2);
        capsule["values"]["design.parts"]["title"]["focus"]["text_colour"] = json!("#ffffff");
        let edit = change(vec![json!({"capsule":capsule,"replaces_revision":1})],0);
        let actual = report(session.check_documents(&[("contrast-edit",&edit)],0));
        assert_eq!(actual,report(session.check_full_documents(&[("contrast-edit",&edit)],0)));
        assert_eq!(actual["accepted"],false);
        capsule["values"]["design.parts"]["title"]["focus"]["text_colour"] = json!("#000000");
        let mut edit: Value = serde_json::from_str(&change(vec![json!({"capsule":capsule,"replaces_revision":1})],0)).unwrap();
        edit["check_only"] = json!(false);
        let expected = report(session.check_full_documents(&[("contrast-edit",&edit.to_string())],0));
        let (actual,token) = session.check_change_set("contrast-edit",&edit.to_string(),0);
        assert_eq!(report(actual),expected);
        session.advance(token.unwrap()).unwrap();
        let mut rebuilt = source_session(&session.world_documents());
        assert!(rebuilt.check_documents(&[],1).accepted());
        assert!(session.save_state(1).unwrap() == rebuilt.save_state(1).unwrap());
    }
}

#[test]
fn generated_change_sets_match_full_reports_in_order() {
    for size in [small(), 2000] {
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
        // The generated trials reach the world-wide phases through both stage-two paths, and every phase's units.
        let shortcuts = session.shortcuts();
        for path in ["summary", "prose", "units", "evolution", "policy", "acceptance", "confidentiality"] {
            assert!(shortcuts.contains_key(path), "no {path} path at N={size}: {shortcuts:?}");
        }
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
    paths.extend(capsule_compiler::setting_migrations(&options.root));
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
    for size in [small(), 2000] {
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

/// An installed example capsule, as written; every generated world holds the examples under their own ids.
fn example(id: &str) -> Value {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
    json_paths(&root.join("examples/valid")).into_iter().chain([root.join("catalogue/core.json")])
        .map(|p| serde_json::from_slice::<Value>(&fs::read(p).unwrap()).unwrap())
        .flat_map(|d| if d["schema"] == "capsuleer/capsule@1" { vec![d] } else { d["capsules"].as_array().cloned().unwrap_or_default() })
        .find(|c| c["id"] == id).unwrap_or_else(|| panic!("no example capsule {id}"))
}
/// A put replacing an example capsule at its next revision, after `edit`.
fn replace(id: &str, edit: impl FnOnce(&mut Value)) -> Value {
    let mut c = example(id);
    let stored = c["revision"].clone();
    c["revision"] = json!(stored.as_i64().unwrap() + 1);
    edit(&mut c);
    json!({"capsule": c, "replaces_revision": stored})
}
fn change(puts: Vec<Value>, revision: u64) -> String {
    json!({"schema":"capsuleer/change-set@1","id":"stage_two.aim","made_by":{"kind":"agent","id":"worldgen"},
        "intent":"Aim at one world-wide shortcut.","base_world_revision":revision,"check_only":true,"put":puts,"delete":[],"text":{}}).to_string()
}

fn document_pairs(documents: &[(String, String)]) -> Vec<(&str, &str)> { documents.iter().map(|(n,v)| (n.as_str(),v.as_str())).collect() }
fn source_session(documents: &[(String, String)]) -> Session {
    let options = Options::default();
    let schemas: Vec<_> = json_paths(&options.root.join("schemas")).into_iter()
        .filter(|p| p.file_name().unwrap() != "index.json")
        .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(), fs::read_to_string(p).unwrap())).collect();
    Session::from_documents(&document_pairs(&schemas), &fs::read_to_string(options.root.join("schemas/index.json")).unwrap(), &document_pairs(documents))
}

#[test]
fn text_readers_keep_their_secret_suppliers_in_semantic_trials() {
    let mut documents = Session::new(&Options::default()).world_documents();
    for (_, text) in &mut documents {
        let mut doc: Value = serde_json::from_str(text).unwrap();
        if doc["schema"] != "capsuleer/package@1" || doc["name"] != "relayuse" { continue; }
        // Both callers supply the same secret, so the relay has exactly one possible handle.
        for capsule in doc["capsules"].as_array_mut().unwrap() {
            if capsule["id"] == "relayuse.report" {
                capsule["wires"][2]["from"]["capsule"] = json!("relayuse.report.key_a");
            }
            if capsule["id"] == "relayuse.report.key_a" {
                capsule["logic"]["op"]["effects"].as_array_mut().unwrap().push(json!("relayuse.post_b"));
            }
        }
        *text = doc.to_string();
    }
    let record = |port: &str| json!({"secret":true,"handle":{"capsule":"relayuse.report.key_a","revision":1},
        "source":{"kind":"port","capsule":"relayuse.pass","port":port}});
    documents.push(("single-secret-relay-trace".into(), json!({"schema":"capsuleer/trace@1","run_id":"relayuse.pass.run",
        "world_revision":0,"target":{"capsule":"relayuse.pass","revision":1},"access":["relayuse.pass"],
        "steps":[{"capsule":"relayuse.pass","op":"program","inputs":{"key":record("key")},"outputs":{"passed":record("passed")},
            "exit":{"secret":true},"error_code":{"secret":true}}]}).to_string()));
    let mut session = source_session(&documents);
    let baseline = report(session.check_documents(&[], 0));
    assert_eq!(baseline["accepted"], true, "{baseline}");
    let saved = session.save_state(0).unwrap();
    for (secret, text_update) in [(None, true), (Some(false), false), (Some(false), true), (Some(true), true)] {
        let puts = secret.map(|secret| replace("observability.data_program.value", |c| c["secret"] = json!(secret))).into_iter().collect();
        let mut edit: Value = serde_json::from_str(&change(puts, 0)).unwrap();
        if text_update { edit["text"] = json!({"en-GB":{"capsule.relayuse.pass.title":"Relay the service token"}}); }
        let text = edit.to_string();
        let incremental = report(session.check_documents(&[("text-scope", &text)], 0));
        let full = report(session.check_full_documents(&[("text-scope", &text)], 0));
        assert_eq!(full["accepted"], secret != Some(true), "{full}");
        assert_eq!(incremental, full, "secret={secret:?}, text_update={text_update}");
        assert_eq!(session.save_state(0).unwrap(), saved, "a trial must not change the held state");
    }
    assert_eq!(report(session.check_full_documents(&[], 0)), baseline);
}

#[test]
fn diagnostic_shaped_source_names_keep_their_actual_capsule_identity() {
    for package_name in ["package.json", "outer.capsules[7]"] {
        for alias_first in [false, true] {
            let mut documents = Session::new(&Options::default()).world_documents();
            let package = documents.iter().position(|(_, text)| {
                let doc: Value = serde_json::from_str(text).unwrap();
                doc["schema"] == "capsuleer/package@1" && doc["capsules"].as_array().unwrap().iter().any(|c| c["id"] == "climate.app")
            }).unwrap();
            let fresh = |id: &str| { let mut c = example("climate.app"); c["id"] = json!(id); c };
            let mut doc: Value = serde_json::from_str(&documents[package].1).unwrap();
            doc["capsules"].as_array_mut().unwrap().splice(0..0, [fresh("climate.identity_first"), fresh("climate.identity_second")]);
            documents[package] = (package_name.into(), doc.to_string());
            let alias_name = format!("{package_name}.capsules[0]");
            documents.push((alias_name.clone(), fresh("climate.identity_alias").to_string()));
            let alias = documents.len() - 1;
            if alias_first { documents.swap(package, alias); }
            let untouched = documents.iter().find(|(n,_)| *n == alias_name).unwrap().clone();
            let mut session = source_session(&documents);
            let checked = session.check_documents(&[], 0);
            assert!(checked.accepted(), "{}", report(checked));
            for (revision, id, remove) in [(0, "climate.identity_first", false), (1, "climate.identity_first", true), (2, "climate.identity_second", false), (3, "climate.identity_alias", false)] {
                let old = current_capsules(&session)[id].clone();
                let mut capsule = old.clone(); capsule["revision"] = json!(old["revision"].as_u64().unwrap() + 1);
                capsule["text"]["description"] = json!("Describes the independently addressed source capsule after this edit.");
                let puts = if remove { vec![] } else { vec![json!({"capsule":capsule,"replaces_revision":old["revision"]})] };
                let mut edit: Value = serde_json::from_str(&change(puts, revision)).unwrap(); edit["check_only"] = json!(false);
                if remove { edit["delete"] = json!([{"id":id,"revision":old["revision"]}]); }
                let (checked, token) = session.check_change_set("identity", &edit.to_string(), revision);
                assert!(checked.accepted(), "{}", report(checked));
                session.advance(token.unwrap()).unwrap();
                // Apply independently by capsule id, traversing the authoritative documents.
                documents.retain(|(_, text)| serde_json::from_str::<Value>(text).unwrap()["schema"] != "capsuleer/change-set@1");
                for (_, text) in &mut documents {
                    let mut doc: Value = serde_json::from_str(text).unwrap();
                    if doc["schema"] == "capsuleer/capsule@1" && doc["id"] == id { doc = capsule.clone(); }
                    if let Some(members) = doc.get_mut("capsules").and_then(Value::as_array_mut) {
                        members.retain_mut(|member| { if member["id"] != id { return true; } if remove { false } else { *member = capsule.clone(); true } });
                    }
                    *text = doc.to_string();
                }
                assert!(session.world_documents() == documents, "{package_name}, alias_first={alias_first}, revision={revision}: source documents differ");
                if revision < 3 { assert_eq!(session.world_documents().iter().find(|(n,_)| *n == alias_name).unwrap(), &untouched); }
                let mut rebuilt = source_session(&documents);
                let audit = rebuilt.check_documents(&[], revision + 1);
                assert!(audit.accepted(), "{}", report(audit));
                let saved = session.save_state(revision + 1).unwrap();
                assert!(saved == rebuilt.save_state(revision + 1).unwrap(), "incremental and rebuilt checkpoints differ");
                let binding = session.state_binding(revision + 1);
                session = Session::restore_state(&saved, &binding).unwrap();
                assert_eq!(session.save_state(revision + 1).unwrap(), saved);
                let probe = change(vec![], revision + 1);
                assert_eq!(report(session.check_change_set("next", &probe, revision + 1).0), report(rebuilt.check_change_set("next", &probe, revision + 1).0));
            }
        }
    }
}

#[test]
fn duplicate_package_source_names_refuse_before_a_replacement() {
    let mut documents = Session::new(&Options::default()).world_documents();
    let packages: Vec<_> = documents.iter().enumerate().filter_map(|(i, (_, text))| {
        let doc: Value = serde_json::from_str(text).unwrap();
        (doc["schema"] == "capsuleer/package@1" && doc["capsules"].as_array().is_some_and(|v| !v.is_empty())).then_some(i)
    }).collect();
    let (first, second) = (packages[0], packages[1]);
    documents[first].0 = "duplicate-package.json".into();
    documents[second].0 = documents[first].0.clone();
    let mut session = source_session(&documents);
    let checked = session.check_documents(&[], 0);
    assert!(!checked.accepted(), "duplicate package source names were accepted");
    let refusal = checked.refusals.iter().find(|d| d.code == "R_DOCUMENT_NAME").unwrap();
    assert_eq!(refusal.path, "duplicate-package.json");
    assert!(refusal.message.contains(&format!("positions {first} and {second}")), "{}", refusal.message);
    assert!(session.save_state(0).is_err());
    let package: Value = serde_json::from_str(&documents[first].1).unwrap();
    let mut capsule = package["capsules"][0].clone();
    let revision = capsule["revision"].clone();
    capsule["revision"] = json!(revision.as_u64().unwrap() + 1);
    let mut edit: Value = serde_json::from_str(&change(vec![json!({"capsule":capsule,"replaces_revision":revision})], 0)).unwrap();
    edit["check_only"] = json!(false);
    let (checked, token) = session.check_change_set("replacement", &edit.to_string(), 0);
    assert!(!checked.accepted()); assert!(token.is_none());
    assert_eq!(session.world_documents(), documents);
}

#[test]
fn load_documents_refuses_a_name_the_baseline_already_holds() {
    let documents = Session::new(&Options::default()).world_documents();
    let mut session = source_session(&documents);
    assert!(session.check_documents(&[], 0).accepted());
    let before = session.save_state(0).unwrap();
    let first = documents.first().unwrap();
    let checked = session.load_documents(&[(&first.0, &first.1)], 0);
    assert!(!checked.accepted(), "load_documents accepted a duplicate source name");
    let refusal = checked.refusals.iter().find(|d| d.code == "R_DOCUMENT_NAME").unwrap();
    assert_eq!(refusal.path, first.0);
    assert!(refusal.message.contains("positions 0 and "), "{}", refusal.message);
    assert_eq!(session.world_documents(), documents);
    assert_eq!(session.save_state(0).unwrap(), before);
    assert!(session.check_full_documents(&[], 0).accepted());
}

#[test]
fn generated_source_name_collisions_leave_the_checked_session_unchanged() {
    for suffix in ["put[1].capsule", "text.fr-FR"] {
        let name = format!("collision@1.{suffix}");
        let mut documents = Session::new(&Options::default()).world_documents();
        let first = documents.iter().position(|(_, text)| serde_json::from_str::<Value>(text).unwrap()["schema"] == "capsuleer/package@1").unwrap();
        documents[first].0 = name.clone();
        let mut session = source_session(&documents);
        assert!(session.check_documents(&[], 0).accepted());
        let before = session.save_state(0).unwrap();
        let mut added = example("climate.app"); added["id"] = json!("roundfour.added");
        let mut edit: Value = serde_json::from_str(&change(vec![
            replace("climate.guard", |c| c["text"]["description"] = json!("The guard retains its source if a new document would collide.")),
            json!({"capsule":added,"replaces_revision":null}),
        ], 0)).unwrap();
        edit["check_only"] = json!(false);
        edit["text"] = json!({"fr-FR":{"roundfour.title":"Titre du contrôle"}});
        let (checked, token) = session.check_change_set("collision", &edit.to_string(), 0);
        assert!(checked.accepted(), "{}", report(checked));
        let error = session.advance(token.unwrap()).unwrap_err();
        assert!(error.contains("R_DOCUMENT_NAME") && error.contains(&name), "{error}");
        assert!(error.contains(&format!("positions {first} and ")), "{error}");
        assert_eq!(session.world_documents(), documents);
        assert_eq!(session.save_state(0).unwrap(), before);
        assert!(session.check_full_documents(&[], 0).accepted());
        let (checked, token) = session.check_change_set("distinct", &edit.to_string(), 0);
        assert!(checked.accepted(), "{}", report(checked));
        assert_eq!(session.advance(token.unwrap()).unwrap(), 1);
        assert!(session.check_full_documents(&[], 1).accepted());
    }
}

fn current_capsules(session: &Session) -> std::collections::BTreeMap<String, Value> {
    let mut capsules = std::collections::BTreeMap::new();
    for (_, text) in session.world_documents() {
        let doc: Value = serde_json::from_str(&text).unwrap();
        if doc["schema"] == "capsuleer/capsule@1" { capsules.insert(doc["id"].as_str().unwrap().into(), doc); }
        else { for capsule in doc["capsules"].as_array().into_iter().flatten() { capsules.insert(capsule["id"].as_str().unwrap().into(), capsule.clone()); } }
    }
    capsules
}

#[test]
fn saving_refused_dry_runs_and_session_tokens() {
    let mut session = Session::new(&Options::default());
    assert!(session.check_documents(&[], 0).accepted());
    let bytes = session.save_state(0).unwrap();
    let binding = session.state_binding(0);
    let mut restored = Session::restore_state(&bytes, &binding).unwrap();
    let edit = replace("climate.guard", |c| c["text"]["description"] = json!("Explains the climate guard after the stored edit."));
    let dry = change(vec![edit], 0);
    let (r, token) = restored.check_change_set("edit", &dry, 0);
    assert!(r.accepted(), "{}", report(r)); assert!(token.is_none());
    assert_eq!(restored.save_state(0).unwrap(), bytes);
    let mut saving: Value = serde_json::from_str(&dry).unwrap(); saving["check_only"] = json!(false);
    let (r, token) = restored.check_change_set("edit", &saving.to_string(), 0);
    assert!(r.accepted(), "{}", report(r)); let token = token.unwrap();
    assert!(session.advance(token).is_err(), "another session cannot use the token");
    let (_, stale) = restored.check_change_set("edit", &saving.to_string(), 0);
    let (_, token) = restored.check_change_set("edit", &saving.to_string(), 0);
    assert_eq!(restored.advance(token.unwrap()).unwrap(), 1);
    assert!(restored.advance(stale.unwrap()).is_err());
    let after = restored.save_state(1).unwrap();
    let (r, token) = restored.check_change_set("stale", &saving.to_string(), 1);
    assert!(!r.accepted()); assert!(token.is_none()); assert_eq!(restored.save_state(1).unwrap(), after);
    assert!(Session::restore_state(&after, &binding).is_err());
    assert!(restored.check_full_documents(&[], 1).accepted());
}

#[test]
fn saved_restored_trials_and_accepted_chains_match_full_checks() {
    for size in [small(), 2000] {
        let (output, options) = generated(size);
        let mut original = Session::with_world(&options);
        assert!(original.check_documents(&[], 0).accepted());
        let bytes = original.save_state(0).unwrap();
        let mut restored = Session::restore_state(&bytes, &original.state_binding(0)).unwrap();
        let trials: Vec<Value> = serde_json::from_slice(&fs::read(output.join("trials.json")).unwrap()).unwrap();
        assert!(trials.len() >= 200);
        for (i, trial) in trials.iter().enumerate() {
            let mut change = trial["change"].clone(); change["check_only"] = json!(false);
            let text = change.to_string();
            let (incremental, token) = restored.check_change_set("restored", &text, 0);
            let full = original.check_full_documents(&[("restored", &text)], 0);
            assert_eq!(report(incremental), report(full), "restored N={size}, case={i}");
            drop(token);
        }
        assert_eq!(restored.save_state(0).unwrap(), bytes, "independent trials never commit");
        let schema_root = &options.root;
        let schema_text: Vec<_> = json_paths(&schema_root.join("schemas")).into_iter().filter(|p| p.file_name().unwrap() != "index.json")
            .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(), fs::read_to_string(p).unwrap())).collect();
        let index = fs::read_to_string(schema_root.join("schemas/index.json")).unwrap();
        let template: Value = serde_json::from_slice(&fs::read(output.join("world/change-ten.json")).unwrap()).unwrap();
        for revision in 0..12u64 {
            let capsules = current_capsules(&restored);
            let mut change = template.clone(); change["base_world_revision"] = json!(revision); change["check_only"] = json!(false);
            for put in change["put"].as_array_mut().unwrap() {
                let id = put["capsule"]["id"].as_str().unwrap().to_string();
                let mut value = capsules[&id].clone(); let old = value["revision"].as_u64().unwrap();
                value["revision"] = json!(old + 1);
                value["text"]["description"] = json!(format!("A checked description saved in chain revision {}.", revision + 1));
                // Semantic edits exercise reader/label summary refresh as well as prose reuse.
                if revision % 2 == 0 { value["secret"] = json!(false); } else { value.as_object_mut().unwrap().remove("secret"); }
                put["capsule"] = value; put["replaces_revision"] = json!(old);
            }
            let documents = restored.world_documents();
            let mut full = Session::from_documents(&document_pairs(&schema_text), &index, &document_pairs(&documents));
            let text = change.to_string();
            let (checked, token) = restored.check_change_set("chain", &text, revision);
            let expected = full.check_full_documents(&[("chain", &text)], revision);
            assert!(checked.accepted(), "chain N={size}, r={revision}: {}", report(checked));
            assert_eq!(report(checked), report(expected));
            assert_eq!(restored.advance(token.unwrap()).unwrap(), revision + 1);
            let bytes = restored.save_state(revision + 1).unwrap();
            restored = Session::restore_state(&bytes, &restored.state_binding(revision + 1)).unwrap();
            assert!(restored.check_full_documents(&[], revision + 1).accepted());
        }
        eprintln!("saved state N={size}: {} generated report agreements and 12 accepted chained sets", trials.len());
    }
}

#[test]
fn advanced_inserts_deletes_and_text_keep_materialised_reports() {
    let (output, options) = generated(small());
    let mut session = Session::with_world(&options);
    assert!(session.check_documents(&[], 0).accepted());
    let trials: Vec<Value> = serde_json::from_slice(&fs::read(output.join("trials.json")).unwrap()).unwrap();
    let mut insert = trials.iter().find(|t| t["kind"] == "new").unwrap()["change"].clone();
    insert["check_only"] = json!(false);
    insert["put"][0]["capsule"]["text"]["title_key"] = json!("checkpoint.extra.title");
    insert["text"] = json!({"en-GB":{"checkpoint.extra.title":"An inserted capsule"}});
    let id = insert["put"][0]["capsule"]["id"].as_str().unwrap().to_string();
    let mut edits = vec![insert];
    let mut update = edits[0].clone();
    update["base_world_revision"] = json!(1);
    update["put"][0]["replaces_revision"] = json!(1);
    update["put"][0]["capsule"]["revision"] = json!(2);
    update["text"] = json!({"en-GB":{"checkpoint.extra.title":"An updated capsule"}});
    edits.push(update);
    let mut remove = edits[0].clone();
    remove["base_world_revision"] = json!(2); remove["put"] = json!([]);
    remove["delete"] = json!([{"id":id,"revision":2}]); remove["text"] = json!({}); edits.push(remove);
    for (revision, edit) in edits.iter().enumerate() {
        let revision = revision as u64;
        let bytes = session.save_state(revision).unwrap();
        session = Session::restore_state(&bytes, &session.state_binding(revision)).unwrap();
        let text = edit.to_string();
        let expected = report(session.check_full_documents(&[("edit", &text)], revision));
        let (actual, token) = session.check_change_set("edit", &text, revision);
        assert_eq!(report(actual), expected);
        assert!(expected["accepted"] == true, "{expected}");
        assert_eq!(session.advance(token.unwrap()).unwrap(), revision + 1);
        let audit = report(session.check_full_documents(&[], revision + 1));
        assert!(audit["accepted"] == true, "{audit}");
    }
    assert!(!current_capsules(&session).contains_key(&id));
}

#[test]
fn advanced_labels_and_component_readers_match_full_reports() {
    let mut session = Session::new(&Options::default());
    assert!(session.check_documents(&[], 0).accepted());
    let fresh = json!({"schema":"capsuleer/capsule@1","id":"observability.data_program.extra","type":{"id":"rule","version":1},"revision":1,
        "owner":{"kind":"package","id":"observability"},"home":{"capsule":"observability.data_program","host":"nodes"},
        "logic":{"op":{"name":"const","value_type":{"kind":"bool"},"value":true}},
        "origin":example("observability.data_program.value")["origin"],"text":example("observability.data_program.value")["text"]});
    for revision in 0..4u64 {
        let capsules = current_capsules(&session);
        let id = if revision < 2 { "observability.data_program" } else { "observability.data_trace" };
        let mut capsule = capsules[id].clone();
        let old_revision = capsule["revision"].as_u64().unwrap(); capsule["revision"] = json!(old_revision + 1);
        if revision < 2 { capsule["ports"][0]["secret"] = json!(revision == 0); }
        else {
            capsule["trace"]["world_revision"] = json!(revision + 1);
            capsule["trace"]["target"]["revision"] = capsules["observability.data_program"]["revision"].clone();
            let access = capsule["trace"]["access"].as_array_mut().unwrap();
            if revision == 2 { access.push(json!("observability.data_program.extra")); }
            else { access.retain(|id| id != "observability.data_program.extra"); }
        }
        let mut puts = vec![json!({"capsule":capsule,"replaces_revision":old_revision})];
        if revision == 2 { puts.push(json!({"capsule":fresh,"replaces_revision":null})); }
        let mut edit: Value = serde_json::from_str(&change(puts, revision)).unwrap();
        edit["check_only"] = json!(false);
        if revision == 3 { edit["delete"] = json!([{"id":"observability.data_program.extra","revision":1}]); }
        let text = edit.to_string();
        let expected = report(session.check_full_documents(&[("graph-chain", &text)], revision));
        let (actual, token) = session.check_change_set("graph-chain", &text, revision);
        assert_eq!(report(actual), expected, "revision {revision}");
        assert_eq!(expected["accepted"], true, "{expected}");
        session.advance(token.unwrap()).unwrap();
        let bytes = session.save_state(revision + 1).unwrap();
        session = Session::restore_state(&bytes, &session.state_binding(revision + 1)).unwrap();
        let full = report(session.check_full_documents(&[], revision + 1));
        assert_eq!(full["accepted"], true, "{full}");
        assert_eq!(report(session.check_documents(&[], revision + 1)), full);
        // A new mark must still be refused after label readers have been refreshed.
        let mut marked = current_capsules(&session)["observability.data_program.value"].clone();
        let old = marked["revision"].as_u64().unwrap(); marked["revision"] = json!(old + 1); marked["secret"] = json!(true);
        let probe = json!({"capsule":marked,"replaces_revision":old});
        let probe = change(vec![probe], revision + 1);
        let expected = report(session.check_full_documents(&[("probe", &probe)], revision + 1));
        assert_eq!(expected["accepted"], false);
        let before = session.save_state(revision + 1).unwrap();
        assert_eq!(report(session.check_change_set("probe", &probe, revision + 1).0), expected);
        assert_eq!(session.save_state(revision + 1).unwrap(), before);
    }
}

#[test]
fn a_replacement_does_not_reallocate_all_standalone_source_names() {
    let (output, options) = generated(small());
    let trials: Vec<Value> = serde_json::from_slice(&fs::read(output.join("trials.json")).unwrap()).unwrap();
    let template = trials.iter().find(|t| t["kind"] == "new").unwrap()["change"]["put"][0]["capsule"].clone();
    let mut counts = vec![];
    for size in [20, 2000] {
        let mut session = Session::with_world(&options);
        assert!(session.check_documents(&[], 0).accepted());
        let fresh = |i: usize| {
            let mut capsule = template.clone(); capsule["id"] = json!(format!("allocation.extra_{i:04}")); capsule
        };
        let puts = (0..size).map(|i| json!({"capsule":fresh(i),"replaces_revision":null})).collect();
        let mut insert: Value = serde_json::from_str(&change(puts, 0)).unwrap(); insert["check_only"] = json!(false);
        let (checked, token) = session.check_change_set("standalone", &insert.to_string(), 0);
        assert!(checked.accepted(), "{}", report(checked)); session.advance(token.unwrap()).unwrap();
        let mut capsule = fresh(0); capsule["revision"] = json!(2);
        capsule["text"]["description"] = json!("Describes the one standalone capsule changed by this call.");
        let mut edit: Value = serde_json::from_str(&change(vec![json!({"capsule":capsule,"replaces_revision":1})], 1)).unwrap();
        edit["check_only"] = json!(false);
        let (checked, token) = session.check_change_set("one", &edit.to_string(), 1);
        assert!(checked.accepted(), "{}", report(checked));
        ALLOCATIONS.with(|n| n.set(Some(0)));
        let advanced = session.advance(token.unwrap());
        let count = ALLOCATIONS.with(|n| n.replace(None).unwrap());
        advanced.unwrap(); counts.push(count);
        eprintln!("standalone sources={size}, replacement advance allocations={count}");
        // Remove both ends, then replace a surviving document after its index moved.
        let mut remove: Value = serde_json::from_str(&change(vec![], 2)).unwrap(); remove["check_only"] = json!(false);
        remove["delete"] = json!([{"id":fresh(0)["id"],"revision":2},{"id":fresh(size-1)["id"],"revision":1}]);
        let (checked, token) = session.check_change_set("remove", &remove.to_string(), 2);
        assert!(checked.accepted(), "{}", report(checked)); session.advance(token.unwrap()).unwrap();
        let mut middle = fresh(size/2); middle["revision"] = json!(2);
        let mut edit: Value = serde_json::from_str(&change(vec![json!({"capsule":middle,"replaces_revision":1})], 3)).unwrap();
        edit["check_only"] = json!(false);
        let (checked, token) = session.check_change_set("shifted", &edit.to_string(), 3);
        assert!(checked.accepted(), "{}", report(checked)); session.advance(token.unwrap()).unwrap();
        assert!(session.check_full_documents(&[], 4).accepted());
    }
    assert!(counts[0] > 0);
    assert!(counts[1] < counts[0] * 2, "100x more standalone documents must not cause linear allocation growth: {counts:?}");
}

#[test]
fn advanced_state_bytes_and_next_reports_match_a_rebuilt_world() {
    let schema_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
    let schema_text: Vec<_> = json_paths(&schema_root.join("schemas")).into_iter().filter(|p| p.file_name().unwrap() != "index.json")
        .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(), fs::read_to_string(p).unwrap())).collect();
    let index = fs::read_to_string(schema_root.join("schemas/index.json")).unwrap();
    for size in [small(), 2000] {
        let (output, options) = generated(size);
        let mut session = Session::with_world(&options);
        assert!(session.check_documents(&[], 0).accepted());
        let trials: Vec<Value> = serde_json::from_slice(&fs::read(output.join("trials.json")).unwrap()).unwrap();
        let new = trials.iter().find(|trial| trial["kind"] == "new").unwrap()["change"]["put"][0]["capsule"].clone();
        let mut documents: Vec<(String, Value)> = session.world_documents().into_iter()
            .map(|(name, text)| (name, serde_json::from_str(&text).unwrap())).collect();
        for revision in 0..3u64 {
            let fresh = |suffix: &str| {
                let mut capsule = new.clone();
                capsule["id"] = json!(format!("checkpoint.{suffix}"));
                capsule["text"]["title_key"] = json!(format!("checkpoint.{suffix}.title"));
                capsule
            };
            let mut first = fresh("first");
            let mut edit: Value = serde_json::from_str(&change(vec![], revision)).unwrap();
            edit["check_only"] = json!(false);
            match revision {
                0 => {
                    edit["put"] = json!([{"capsule":first,"replaces_revision":null}, {"capsule":fresh("second"),"replaces_revision":null}]);
                    edit["text"] = json!({"en-GB":{"checkpoint.first.title":"First inserted capsule","checkpoint.second.title":"Second inserted capsule"}});
                }
                1 => {
                    first["revision"] = json!(2);
                    edit["put"] = json!([{"capsule":first,"replaces_revision":1}, {"capsule":fresh("third"),"replaces_revision":null}]);
                    edit["delete"] = json!([{"id":"checkpoint.second","revision":1}]);
                    edit["text"] = json!({"en-GB":{"checkpoint.first.title":"First replaced capsule","checkpoint.third.title":"Third inserted capsule"}});
                }
                _ => {
                    first["revision"] = json!(3);
                    first["secret"] = json!(false);
                    edit["put"] = json!([{"capsule":first,"replaces_revision":2}]);
                    edit["delete"] = json!([{"id":"checkpoint.third","revision":1}]);
                    edit["text"] = json!({"en-GB":{"checkpoint.first.title":"First remaining capsule"}});
                }
            }
            let (checked, token) = session.check_change_set("reused", &edit.to_string(), revision);
            assert!(checked.accepted(), "N={size}, r={revision}: {}", report(checked));
            session.advance(token.unwrap()).unwrap();
            // Independent, deliberately full traversal: apply to the authoritative source documents.
            documents.retain_mut(|(_, doc)| {
                if doc["schema"] == "capsuleer/change-set@1" { return false; }
                let deleted = |id: &Value| edit["delete"].as_array().unwrap().iter().any(|entry| entry["id"] == *id);
                let replace = |capsule: &mut Value| {
                    if let Some(put) = edit["put"].as_array().unwrap().iter().find(|put| put["capsule"]["id"] == capsule["id"]) { *capsule = put["capsule"].clone(); }
                };
                if doc["schema"] == "capsuleer/capsule@1" { if deleted(&doc["id"]) { return false; } replace(doc); }
                if let Some(capsules) = doc.get_mut("capsules").and_then(Value::as_array_mut) { capsules.retain_mut(|capsule| { if deleted(&capsule["id"]) { false } else { replace(capsule); true } }); }
                true
            });
            for (i, put) in edit["put"].as_array().unwrap().iter().enumerate() {
                if put["replaces_revision"].is_null() { documents.push((format!("reused@{}.put[{i}].capsule", revision + 1), put["capsule"].clone())); }
            }
            for (locale, entries) in edit["text"].as_object().unwrap() {
                let mut remaining = entries.as_object().unwrap().clone();
                for (_, doc) in &mut documents {
                    let field = if doc["schema"] == "capsuleer/text@1" && doc["locale"] == *locale { "entries" }
                        else if doc["schema"] == "capsuleer/package@1" && locale == "en-GB" { "text" } else { continue };
                    if let Some(table) = doc.get_mut(field).and_then(Value::as_object_mut) {
                        for (key, value) in table { if let Some(new) = remaining.remove(key) { *value = new; } }
                    }
                }
                if !remaining.is_empty() { documents.push((format!("reused@{}.text.{locale}", revision + 1), json!({"schema":"capsuleer/text@1","locale":locale,"entries":remaining}))); }
            }
            let source: Vec<_> = documents.iter().map(|(name, value)| (name.clone(), value.to_string())).collect();
            assert!(session.world_documents() == source, "N={size}, r={revision}: materialised sources differ");
            let mut rebuilt = Session::from_documents(&document_pairs(&schema_text), &index, &document_pairs(&source));
            assert!(rebuilt.check_documents(&[], revision + 1).accepted());
            let saved = session.save_state(revision + 1).unwrap();
            let expected = rebuilt.save_state(revision + 1).unwrap();
            let mismatch = saved.iter().zip(&expected).position(|(a,b)| a != b);
            assert!(saved == expected, "N={size}, r={revision}: saved state differs at {mismatch:?}; lengths {} vs {}", saved.len(), expected.len());
            let mut next = current_capsules(&session)["checkpoint.first"].clone();
            let old = next["revision"].as_u64().unwrap(); next["revision"] = json!(old + 1);
            next["text"]["description"] = json!("Describes the capsule after the next accepted edit.");
            let valid: Value = serde_json::from_str(&change(vec![json!({"capsule":next,"replaces_revision":old})], revision + 1)).unwrap();
            for check_only in [true, false] {
                for (mut probe, accepted) in [(valid.clone(), true), (edit.clone(), false)] {
                    probe["base_world_revision"] = json!(revision + 1); probe["check_only"] = json!(check_only);
                    let actual = report(session.check_change_set("next", &probe.to_string(), revision + 1).0);
                    assert_eq!(actual["accepted"], accepted);
                    assert_eq!(actual, report(rebuilt.check_change_set("next", &probe.to_string(), revision + 1).0));
                }
            }
        }
    }
}

/// A setting value a warm session saves is a stored value like any other: a later put-only change that makes it invalid
/// is refused as a session rebuilt from the saved world refuses it. The baseline's summary holds a unit for each value
/// it was built with; a value a set adds, or one a reset moves to another position, needs its unit too.
#[test]
fn saved_and_moved_setting_values_decide_later_puts_as_a_rebuilt_world() {
    // mia's own width on cells, a cell: the bar type turns layout.width off, so a put making cells a bar leaves it
    // refused by policy (A_VALUE_POLICY). No baseline value is on cells, so only this saved value decides the put.
    let width = |capsule: &str, value: u64| json!({"value":{"schema":"capsuleer/setting-value@1","capsule":capsule,
        "setting":"layout.width","scope":"personal","person":"mia","value":value,"revision":1,"changed_ms":1793950000000u64,
        "changed_by":"mia"},"replaces_revision":null});
    // owner's baseline width on rooms.main (capsuleer-schemas/examples/valid/value-personal-width.json).
    let baseline = json!({"capsule":"rooms.main","setting":"layout.width","scope":"personal","person":"owner","revision":1});
    let saves = [
        ("set", vec![(json!([width("cells", 900)]), json!([]))]),
        // The set appends both values; the reset then moves each down a position, so cells' value takes a position the
        // baseline's summary never held.
        ("reset", vec![(json!([width("rooms.main", 1000), width("cells", 900)]), json!([])), (json!([]), json!([baseline]))]),
    ];
    for (case, saves) in saves {
        let mut session = Session::new(&Options::default());
        assert!(session.check_documents(&[], 0).accepted());
        // The saved world, kept independently: the session's documents carry no stored values (the store keeps those as
        // rows), so each saved value is a document here, named as the session names it, and each reset removes its
        // value's document. Saving drops the baseline's trial change sets.
        let mut documents = session.world_documents();
        documents.retain(|(_, text)| serde_json::from_str::<Value>(text).unwrap()["schema"] != "capsuleer/change-set@1");
        let mut revision = 0;
        for (set, reset) in saves {
            for (i, entry) in set.as_array().unwrap().iter().enumerate() {
                documents.push((format!("settings.set[{i}].value"), entry["value"].to_string()));
            }
            for entry in reset.as_array().unwrap() {
                let address = |v: &Value| ["capsule", "setting", "scope", "person"].map(|key| v[key].clone());
                documents.retain(|(_, text)| serde_json::from_str::<Value>(text).ok()
                    .is_none_or(|v| v["schema"] != "capsuleer/setting-value@1" || address(&v) != address(entry)));
            }
            let save = json!({"schema":"capsuleer/change-set@1","id":"settings.mia","made_by":{"kind":"person","id":"mia"},
                "intent":"Save mia's widths.","base_world_revision":revision,"check_only":false,"put":[],"delete":[],"text":{},
                "set":set,"reset":reset});
            let (checked, token) = session.check_change_set("settings", &save.to_string(), revision);
            assert!(checked.accepted(), "{case}, r={revision}: {}", report(checked));
            revision = session.advance(token.unwrap()).unwrap();
        }
        let mut cells = current_capsules(&session)["cells"].clone();
        let old = cells["revision"].as_u64().unwrap();
        cells["revision"] = json!(old + 1);
        cells["type"]["id"] = json!("bar");
        let mut rebuilt = source_session(&documents);
        let saved = rebuilt.check_documents(&[], revision);
        assert!(saved.accepted(), "{case}: the saved world is accepted: {}", report(saved));
        for check_only in [true, false] {
            let mut probe: Value = serde_json::from_str(&change(vec![json!({"capsule":cells,"replaces_revision":old})], revision)).unwrap();
            probe["check_only"] = json!(check_only);
            // Reports match but for their document counts, which differ by the values held as documents only here (the
            // store reports its own count).
            let checked = |session: &mut Session| { let mut r = report(session.check_change_set("probe", &probe.to_string(), revision).0); r["documents"] = Value::Null; r };
            let full = checked(&mut rebuilt);
            assert!(full["refusals"].as_array().unwrap().iter().any(|d| d["code"] == "A_VALUE_POLICY"), "{case}: {full}");
            assert_eq!(checked(&mut session), full, "{case}, check_only={check_only}");
        }
    }
}

// Stage two: each world-wide shortcut, on the side of its condition where it holds and just outside it, where the phase
// raises something and falls back to the full check. Each case must give the full check's report exactly and take the
// path named: `prose` skips every phase; `units` reruns units, each phase either holding (its name) or falling back
// (`<phase>.full`).
#[test]
fn world_wide_shortcuts_match_full_reports() {
    const ALL: &[&str] = &["units", "evolution", "policy", "acceptance", "confidentiality"];
    let node = json!({"schema":"capsuleer/capsule@1","id":"observability.data_program.extra","type":{"id":"rule","version":1},"revision":1,
        "owner":{"kind":"package","id":"observability"},"home":{"capsule":"observability.data_program","host":"nodes"},
        "logic":{"op":{"name":"const","value_type":{"kind":"bool"},"value":true}},
        "origin":example("observability.data_program.value")["origin"],"text":example("observability.data_program.value")["text"]});
    let prose = || replace("observability.program", |c| c["text"]["description"] = json!("Explains the unchanged program more plainly."));
    let menu = || replace("menus.layout", |c| c["values"]["content.menu.items"]["items"].as_array_mut().unwrap().swap(0, 1));
    let cases: Vec<(&str, Vec<Value>, Option<&str>, &[&str])> = vec![
        ("prose only: every phase skipped", vec![prose()], None, &["prose"]),
        ("prose beside a semantic edit: units", vec![prose(), menu()], None, ALL),
        ("family member edited, binding kept", vec![replace("cells.humidity", |c| c["secret"] = json!(false))], None, ALL),
        ("family binding of the wrong kind", vec![replace("cells.humidity", |c| c["family"]["binding"] = json!({"kind":"setting","key":"rooms.main/layout.width"}))],
            Some("F_BINDING_KIND"), &["units", "evolution.full"]),
        ("package member owned elsewhere", vec![replace("observability.data_program.value", |c| c["owner"] = json!({"kind":"package","id":"alerts"}))],
            Some("E_PACKAGE_OWNER"), &["units", "evolution.full"]),
        ("menu readers rechecked and accepted", vec![menu()], None, ALL),
        ("menu readers refused", vec![replace("menus.layout", |c| c["values"]["content.menu.items"]["items"][0]["show"] = json!("picker"))],
            Some("A_MENU_SETTING_SHOW"), &["units", "evolution", "policy.full"]),
        ("a used keymap's global binding conflicts", vec![replace("keymaps.tables", |c| c["values"]["content.keymap.bindings"]["bindings"].as_array_mut().unwrap()
            .push(json!({"trigger":{"kind":"hold_wheel","hold":["alt","ctrl"]},"target":{"kind":"action","action":"switch_layout"},"scope":"global","label_key":"keys.switch_layout"})))],
            Some("A_GLOBAL_BINDING"), &["units", "evolution", "policy.full"]),
        ("stored value's capsule edited", vec![replace("rooms.main", |c| c["secret"] = json!(false))], None, ALL),
        ("new node outside a trace's access", vec![json!({"capsule": node.clone(), "replaces_revision": null})],
            Some("A_ACCESS_MISSING"), &["units", "evolution", "policy.full"]),
        ("new node inside a trace's access", vec![json!({"capsule": node.clone(), "replaces_revision": null}), replace("observability.data_trace", |c| {
            c["trace"]["access"].as_array_mut().unwrap().push(json!("observability.data_program.extra"));
            c["trace"]["world_revision"] = json!(1);
        })], None, ALL),
        ("test and trace readers rechecked and accepted", vec![replace("observability.data_program.value", |c| c["logic"]["op"]["value"]["lookup_key"] = json!("other.data"))], None, ALL),
        ("test without an expectation", vec![replace("observability.data_test", |c| c["test"]["expect"] = json!({"outputs": {}}))],
            Some("X_TEST_EXPECTATION"), &["units", "evolution", "policy", "acceptance.full"]),
        ("labels change and stay redacted", vec![replace("observability.data_program", |c| c["ports"][0]["secret"] = json!(true))], None, ALL),
        ("labels change a trace must redact", vec![replace("observability.data_program.value", |c| c["secret"] = json!(true))],
            Some("C_TRACE_VALUE"), &["units", "evolution", "policy", "acceptance", "confidentiality.full"]),
    ];
    for size in [small(), 2000] {
        let (_output, options) = generated(size);
        let mut session = Session::with_world(&options);
        let baseline = report(session.check_documents(&[], 0));
        assert_eq!(baseline["accepted"], true, "{baseline}");
        assert_eq!(session.shortcuts().get("summary"), Some(&1), "the held world is summarised once");
        for (name, puts, code, paths) in &cases {
            let text = change(puts.clone(), 0);
            let before = session.shortcuts();
            let incremental = report(session.check_documents(&[("aim", &text)], 0));
            let after = session.shortcuts();
            let full = report(session.check_full_documents(&[("aim", &text)], 0));
            assert_eq!(incremental, full, "N={size}, {name}");
            let codes: Vec<&str> = full["refusals"].as_array().unwrap().iter().map(|d| d["code"].as_str().unwrap()).collect();
            match code {
                Some(code) => assert!(codes.contains(code), "N={size}, {name}: {codes:?}"),
                None => assert_eq!(full["accepted"], true, "N={size}, {name}: {codes:?}"),
            }
            let mut taken: Vec<&str> = after.iter().filter(|(k, n)| before.get(*k) != Some(n)).map(|(k, _)| k.as_str()).collect();
            let mut expected = paths.to_vec();
            taken.sort();
            expected.sort();
            assert_eq!(taken, expected, "N={size}, {name}");
        }
        // Another world revision has its own summary; returning rebuilds the first, and the held world is untouched.
        assert_eq!(report(session.check_documents(&[], 1)), report(session.check_full_documents(&[], 1)));
        let text = change(vec![menu()], 1);
        assert_eq!(report(session.check_documents(&[("aim", &text)], 1)), report(session.check_full_documents(&[("aim", &text)], 1)));
        assert_eq!(report(session.check_documents(&[], 0)), baseline);
        assert_eq!(session.shortcuts().get("summary"), Some(&3), "a summary per revision change");
        assert_eq!(report(session.check_full_documents(&[], 0)), baseline);
    }
}

// Run via time-changes.py so each completed trial is retained with its profile.
#[test]
#[ignore]
fn held_baseline_phase_timings() {
    // Profile records are what time-changes.py reads; set here too, for hosts whose cargo doesn't pass the environment on.
    std::env::set_var("CAPC_PROFILE", "1");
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
        // change-ten changes only revisions and prose. The semantic mode gives each of its capsules a field the
        // world-wide phases read (secret: false, which changes no verdict), so every phase reruns its units.
        let mut semantic: Value = serde_json::from_str(&change).unwrap();
        for put in semantic["put"].as_array_mut().unwrap() {
            put["capsule"]["secret"] = json!(false);
        }
        let semantic = semantic.to_string();
        let mut expected = None;
        for mode in ["full", "incremental", "semantic"] {
            for run in 1..=3 {
                eprintln!("incremental-run\t{size}\t{mode}\t{run}\tbegin");
                let start = std::time::Instant::now();
                let result = match mode {
                    "full" => session.check_full_documents(&[("change-ten", &change)], 0),
                    "incremental" => session.check_documents(&[("change-ten", &change)], 0),
                    _ => session.check_documents(&[("change-ten", &semantic)], 0),
                };
                let elapsed = start.elapsed().as_secs_f64();
                assert!(result.accepted(), "{}", report(result));
                let actual = report(result);
                if let Some(expected) = &expected { assert_eq!(expected, &actual); } else { expected = Some(actual); }
                eprintln!("incremental-run\t{size}\t{mode}\t{run}\tend\t{elapsed:.9}");
            }
        }
    }
}

// Ticket 2583: a change set's types change every capsule of the type, so the session checks such a set in full. Each
// type-revision example gives the incremental session's report the full check gives, and an accepted one takes the
// full path. Saving one is ticket 2608's: type_revisions_save_as_a_full_check_of_the_saved_world.
#[test]
fn type_revisions_fall_back_to_the_full_check() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas/examples");
    let mut session = Session::with_world(&Options::default());
    assert!(session.check_documents(&[], 0).accepted());
    let examples: Vec<PathBuf> = ["valid", "invalid"].iter().flat_map(|kind| json_paths(&root.join(kind)))
        .filter(|p| p.file_name().unwrap().to_string_lossy().starts_with("change-set-type-")).collect();
    assert_eq!(examples.len(), 11, "{examples:?}");
    for path in &examples {
        let text = fs::read_to_string(path).unwrap();
        let before = session.shortcuts();
        let incremental = report(session.check_documents(&[("types-trial", &text)], 0));
        let after = session.shortcuts();
        let full = report(session.check_full_documents(&[("types-trial", &text)], 0));
        assert_eq!(incremental, full, "{}", path.display());
        let valid = path.parent().unwrap().ends_with("valid");
        assert_eq!(full["accepted"], valid, "{}: {full}", path.display());
        if valid {
            let taken: Vec<&str> = after.iter().filter(|(k, n)| before.get(*k) != Some(n)).map(|(k, _)| k.as_str()).collect();
            assert_eq!(taken, ["full"], "{}", path.display());
        }
    }
}

// Ticket 2608: saving a set with types writes each type where the world declares it (a package's type in its package's
// types, a new type as a document named as a new capsule is), and the held world is then exactly a full check of the
// saved documents: the same checked-state bytes, and a restore under the recomputed binding is accepted. A dry run
// has no token, and a refused set none either; neither changes the held world.
#[test]
fn type_revisions_save_as_a_full_check_of_the_saved_world() {
    let options = Options::default();
    let examples = options.root.join("examples");
    let schemas: Vec<_> = json_paths(&options.root.join("schemas")).into_iter()
        .filter(|p| p.file_name().unwrap() != "index.json")
        .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(), fs::read_to_string(p).unwrap())).collect();
    let index = fs::read_to_string(options.root.join("schemas/index.json")).unwrap();
    let saved_type = |session: &Session, id: &str| -> Value {
        let (source, slot) = session.type_source(id).unwrap_or_else(|| panic!("no source for {id}"));
        let docs: Vec<(String, Value)> = session.world_documents().into_iter().map(|(n, t)| (n, serde_json::from_str(&t).unwrap())).collect();
        let doc = &docs.iter().find(|(n, _)| *n == source).unwrap().1;
        slot.map_or_else(|| doc.clone(), |slot| doc["types"][slot].clone())
    };
    for (file, id, source) in [("change-set-type-revision.json", "statusline.panel", None),
        ("change-set-type-new.json", "noticeboard", Some("types-save@1.types[0].type"))] {
        let mut session = Session::with_world(&options);
        assert!(session.check_documents(&[], 0).accepted());
        let mut change: Value = serde_json::from_str(&fs::read_to_string(examples.join("valid").join(file)).unwrap()).unwrap();
        let held = session.save_state(0).unwrap();
        // A dry run and a refused set give no token and leave the held world as it was.
        assert!(session.check_change_set("types-save", &change.to_string(), 0).1.is_none(), "{file}: a dry run has no token");
        let mut stale = change.clone(); stale["types"][0]["replaces_version"] = json!(7); stale["check_only"] = json!(false);
        let (refused, token) = session.check_change_set("types-save", &stale.to_string(), 0);
        assert!(!refused.accepted() && token.is_none(), "{file}: {}", report(refused));
        assert!(session.save_state(0).unwrap() == held, "{file}: dry runs and refusals change nothing");
        change["check_only"] = json!(false);
        let (checked, token) = session.check_change_set("types-save", &change.to_string(), 0);
        assert!(checked.accepted(), "{file}: {}", report(checked));
        assert_eq!(session.advance(token.unwrap()), Ok(1), "{file}");
        assert_eq!(saved_type(&session, id), change["types"][0]["type"], "{file}: the type is saved as written");
        if let Some(source) = source { assert_eq!(session.type_source(id), Some((source.to_string(), None)), "{file}"); }
        else { assert!(session.type_source(id).unwrap().1.is_some(), "{file}: a package's type keeps its slot"); }
        // The saved world, checked from scratch, gives the same held world.
        let documents = session.world_documents();
        let borrowed: Vec<(&str, &str)> = documents.iter().map(|(n, t)| (n.as_str(), t.as_str())).collect();
        let schema_docs: Vec<(&str, &str)> = schemas.iter().map(|(n, t)| (n.as_str(), t.as_str())).collect();
        let mut fresh = Session::from_documents(&schema_docs, &index, &borrowed);
        assert!(fresh.check_documents(&[], 1).accepted(), "{file}: the saved world passes a full check");
        let saved = session.save_state(1).unwrap();
        assert!(saved == fresh.save_state(1).unwrap(), "{file}: the held world equals a full check of the saved world");
        let restored = Session::restore_state(&saved, &fresh.state_binding(1)).unwrap();
        assert_eq!(restored.world_documents(), documents, "{file}: a restore under the recomputed binding holds the saved world");
        assert!(session.state_binding(1) != Session::with_world(&options).state_binding(1), "{file}: the type is part of the binding");
    }
}

// Ticket 2625: a setting catalogue revision changes what every value of a revised setting must fit, so the session checks
// a set with catalogues in full. Each catalogue example gives the incremental session's report the full check gives, and
// an accepted one takes the full path. Saving one is ticket 2649's: catalogue_revisions_save_as_a_full_check_of_the_saved_world.
#[test]
fn catalogue_revisions_fall_back_to_the_full_check() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas/examples");
    let mut session = Session::with_world(&Options::default());
    assert!(session.check_documents(&[], 0).accepted());
    let examples: Vec<PathBuf> = ["valid", "invalid"].iter().flat_map(|kind| json_paths(&root.join(kind)))
        .filter(|p| p.file_name().unwrap().to_string_lossy().starts_with("change-set-catalogue-")).collect();
    assert_eq!(examples.len(), 16, "{examples:?}");
    for path in &examples {
        let text = fs::read_to_string(path).unwrap();
        let before = session.shortcuts();
        let incremental = report(session.check_documents(&[("catalogue-trial", &text)], 0));
        let after = session.shortcuts();
        let full = report(session.check_full_documents(&[("catalogue-trial", &text)], 0));
        assert_eq!(incremental, full, "{}", path.display());
        let valid = path.parent().unwrap().ends_with("valid");
        assert_eq!(full["accepted"], valid, "{}: {full}", path.display());
        if valid {
            let taken: Vec<&str> = after.iter().filter(|(k, n)| before.get(*k) != Some(n)).map(|(k, _)| k.as_str()).collect();
            assert_eq!(taken, ["full"], "{}", path.display());
        }
    }
}

/// Ticket 2697: the corpus as a store one setting catalogue version behind the shipped one holds it, with the shipped
/// step's migration already held: the catalogue at the version before, without the settings since the shipped version,
/// the ledger without their ids or any version record, and without the documents that use them. No older store holds
/// the shipped core: its types and ports name settings since catalogue 14 (placement.map_position, core 31, PR 892) and
/// 15 (the data limits, core 35), and a store steps its catalogue before it adopts a core that names what a step adds
/// (scripts/dev_store.py refresh_cas; issue 1013). It holds none of the shipped platform capsules either: the refresh
/// brings those in only once no catalogue step is due, as they may use what a step adds (scripts/dev_store.py
/// platform_capsules, issue 801). Nor the corpus change set, which the case takes as its step.
fn old_world(documents: Vec<(String, String)>) -> (Vec<(String, String)>, u64) {
    const STEP: &str = "examples/valid/change-set-catalogue-revision.json";
    let catalogue: Value = documents.iter().map(|(_, t)| serde_json::from_str::<Value>(t).unwrap())
        .find(|d| d["schema"] == "capsuleer/setting-catalogue@1").unwrap();
    let version = catalogue["version"].as_u64().unwrap() - 1;
    let added: Vec<Value> = catalogue["settings"].as_array().unwrap().iter()
        .filter(|s| s["since"].as_u64().unwrap() > version).map(|s| s["id"].clone()).collect();
    // A document other than the catalogue, the ledger and the core that names a setting the old catalogue lacks.
    let uses = |t: &str| {
        let doc: Value = serde_json::from_str(t).unwrap();
        let kept = ["capsuleer/setting-catalogue@1", "capsuleer/setting-ledger@1", "capsuleer/core@1"];
        !kept.iter().any(|k| doc["schema"] == *k) && added.iter().any(|id| t.contains(&id.to_string()))
    };
    let dropped = |n: &str, t: &str| {
        let n = n.replace('\\', "/");
        n.contains("capsuleer-schemas/platform/") || n.ends_with(STEP) || uses(t)
    };
    let documents = documents.into_iter().filter(|(n, t)| !dropped(n, t)).map(|(n, t)| {
        let mut doc: Value = serde_json::from_str(&t).unwrap();
        if doc["schema"] == "capsuleer/setting-catalogue@1" {
            doc["version"] = json!(version);
            doc["settings"].as_array_mut().unwrap().retain(|s| !added.contains(&s["id"]));
        } else if doc["schema"] == "capsuleer/setting-ledger@1" {
            doc["settings"].as_array_mut().unwrap().retain(|id| !added.contains(id));
            doc.as_object_mut().unwrap().remove("versions");
        } else {
            return (n, t);
        }
        (n, doc.to_string())
    }).collect();
    (documents, version)
}
/// The corpus example's step as the old store takes it: from its version to the next, under the migration the world
/// holds.
fn old_step(mut change: Value, version: u64) -> Value {
    let entry = &mut change["catalogues"][0];
    entry["replaces_version"] = json!(version); entry["version"] = json!(version + 1);
    for def in entry["add"].as_array_mut().unwrap() { def["since"] = json!(version + 1); }
    entry.as_object_mut().unwrap().remove("migration");
    change
}

// Ticket 2649: saving a set with catalogues rewrites the setting catalogue and the ledger where the world holds them, keeps
// a carried migration as a document named as a new capsule is, and moves the held values the step's migration maps or
// retires: capsules' own values and stored values alike, including values an earlier set saved, which the documents
// don't hold until the full check writes the trial's back. The held world is then exactly a full check of the saved
// documents, and a restore under the recomputed binding is accepted. A dry run and a refused set have no token.
#[test]
fn catalogue_revisions_save_as_a_full_check_of_the_saved_world() {
    let options = Options::default();
    let examples = options.root.join("examples");
    let schemas: Vec<_> = json_paths(&options.root.join("schemas")).into_iter()
        .filter(|p| p.file_name().unwrap() != "index.json")
        .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(), fs::read_to_string(p).unwrap())).collect();
    let schema_docs: Vec<(&str, &str)> = schemas.iter().map(|(n, t)| (n.as_str(), t.as_str())).collect();
    let index = fs::read_to_string(options.root.join("schemas/index.json")).unwrap();
    let parsed = |session: &Session| -> Vec<(String, Value)> {
        session.world_documents().into_iter().map(|(n, t)| (n, serde_json::from_str(&t).unwrap())).collect()
    };
    let tagged = |docs: &[(String, Value)], tag: &str| docs.iter().filter(|(_, d)| d["schema"] == tag).cloned().collect::<Vec<_>>();
    // The saved world, checked from scratch, gives the same held world, and a restore under its binding holds it.
    let full_check = |session: &Session, revision: u64, case: &str| {
        let documents = session.world_documents();
        let mut fresh = Session::from_documents(&schema_docs, &index, &document_pairs(&documents));
        assert!(fresh.check_documents(&[], revision).accepted(), "{case}: the saved world passes a full check");
        let saved = session.save_state(revision).unwrap();
        assert!(saved == fresh.save_state(revision).unwrap(), "{case}: the held world equals a full check of the saved world");
        let restored = Session::restore_state(&saved, &fresh.state_binding(revision)).unwrap();
        assert_eq!(restored.world_documents(), documents, "{case}: a restore under the recomputed binding holds the saved world");
    };
    let read = |file: &str| -> Value { serde_json::from_str(&fs::read_to_string(examples.join("valid").join(file)).unwrap()).unwrap() };

    // The corpus example adds appearance.badge. On an old store's world a version behind (ticket 2697), which already
    // holds the step's migration to the shipped version, it steps from there and carries none, so none is added.
    let (old, version) = old_world(Session::with_world(&options).world_documents());
    let mut session = Session::from_documents(&schema_docs, &index, &document_pairs(&old));
    assert!(session.check_documents(&[], 0).accepted());
    let held = session.save_state(0).unwrap();
    let mut change = old_step(read("change-set-catalogue-revision.json"), version);
    assert!(session.check_change_set("catalogue-save", &change.to_string(), 0).1.is_none(), "a dry run has no token");
    let mut stale = change.clone(); stale["catalogues"][0]["replaces_version"] = json!(7); stale["check_only"] = json!(false);
    let (refused, token) = session.check_change_set("catalogue-save", &stale.to_string(), 0);
    assert!(!refused.accepted() && token.is_none(), "{}", report(refused));
    assert!(session.save_state(0).unwrap() == held, "dry runs and refusals change nothing");
    let before = parsed(&session);
    change["check_only"] = json!(false);
    let (checked, token) = session.check_change_set("catalogue-save", &change.to_string(), 0);
    assert!(checked.accepted(), "{}", report(checked));
    assert_eq!(session.advance(token.unwrap()), Ok(1));
    let after = parsed(&session);
    let catalogue = &tagged(&after, "capsuleer/setting-catalogue@1")[0].1;
    assert_eq!(catalogue["version"], version + 1);
    assert_eq!(catalogue["settings"].as_array().unwrap().last().unwrap(), &change["catalogues"][0]["add"][0]);
    assert_eq!(tagged(&after, "capsuleer/setting-ledger@1")[0].1["settings"].as_array().unwrap().last().unwrap(), "appearance.badge");
    assert_eq!(tagged(&after, "capsuleer/migration@1"), tagged(&before, "capsuleer/migration@1"), "the held migration applies; none is added");
    full_check(&session, 1, "example");
    assert!(session.state_binding(1) != Session::with_world(&options).state_binding(1), "the catalogue is part of the binding");

    // A world without the held step: the shipped corpus at version 16, which holds no migration from 16 (ticket 2697, goals
    // 1, 12, 14, 15, 22, 24, 27 and 29). A set first saves stored values the documents don't hold, then the revision to 12 caps opacity at 50 and carries a
    // migration that maps the saved override of 90 to 50 and weight.panel's own weight of 3 to 2, and retires every
    // layout.width value.
    let held = ["change-set-catalogue-revision.json"];
    let corpus: Vec<(String, String)> = Session::with_world(&options).world_documents().into_iter()
        .filter(|(n, _)| !held.iter().any(|h| n.replace('\\', "/").ends_with(h))).collect();
    let mut session = Session::from_documents(&schema_docs, &index, &document_pairs(&corpus));
    assert!(session.check_documents(&[], 0).accepted());
    let mut scopes = read("change-set-setting-scopes.json");
    scopes["check_only"] = json!(false); scopes["state"] = json!([]); scopes["state_reset"] = json!([]);
    let (checked, token) = session.check_change_set("scopes", &scopes.to_string(), 0);
    assert!(checked.accepted(), "{}", report(checked));
    assert_eq!(session.advance(token.unwrap()), Ok(1));
    let opacity = json!({"id":"appearance.opacity","group":"appearance","value_type":{"kind":"int","min":0,"max":50,"unit":"percent"},
        "default":50,"scopes":["shared","personal"],"label_key":"setting.appearance.opacity.label","since":1,"help_key":"setting.appearance.opacity.help"});
    let migration = json!({"schema":"capsuleer/migration@1","layer":"setting-catalogue","from_version":16,"to_version":17,"steps":[
        {"op":"map_value","setting":"appearance.opacity","map":[{"from":90,"to":50}]},
        {"op":"map_value","setting":"layout.weight","map":[{"from":3,"to":2}]},
        {"op":"retire_values","setting":"layout.width","reason":"Widths are set by the layout now."}]});
    let mut change = read("change-set-catalogue-revision.json");
    change["base_world_revision"] = json!(1); change["check_only"] = json!(false);
    change["catalogues"][0]["revise"] = json!([opacity]);
    change["catalogues"][0]["migration"] = migration.clone();
    let (checked, token) = session.check_change_set("catalogue-save", &change.to_string(), 1);
    assert!(checked.accepted(), "{}", report(checked));
    assert_eq!(session.advance(token.unwrap()), Ok(2));
    let after = parsed(&session);
    let catalogue = &tagged(&after, "capsuleer/setting-catalogue@1")[0].1;
    assert_eq!(catalogue["settings"].as_array().unwrap().iter().find(|s| s["id"] == "appearance.opacity").unwrap(), &opacity);
    assert_eq!(after.iter().find(|(n, _)| n == "catalogue-save@2.catalogues[0].migration").map(|(_, d)| d), Some(&migration),
        "a carried migration is a document of its own");
    let values = tagged(&after, "capsuleer/setting-value@1");
    let override_ = values.iter().map(|(_, v)| v).find(|v| v["setting"] == "appearance.opacity" && v["scope"] == "override").unwrap();
    assert_eq!((&override_["value"], &override_["revision"]), (&json!(50), &json!(4)), "the saved override is mapped, keeping its revision");
    assert!(!values.iter().any(|(_, v)| v["setting"] == "layout.width"), "every layout.width value is retired: {values:?}");
    let weight = after.iter().map(|(_, d)| d).find(|d| d["schema"] == "capsuleer/capsule@1" && d["id"] == "weight.panel").unwrap();
    assert_eq!(weight["values"]["layout.weight"], 2, "a capsule's own value is mapped");
    full_check(&session, 2, "migration");
    // The held world holds the values the set saved: replacing the mapped override names its saved revision.
    let mut next = json!({"schema":"capsuleer/change-set@1","id":"after","made_by":{"kind":"agent","id":"builder"},"intent":"Turn the override on.",
        "base_world_revision":2,"check_only":true,"put":[],"delete":[],"text":{},
        "set":[{"replaces_revision":4,"value":override_.clone()}]});
    next["set"][0]["value"]["revision"] = json!(5); next["set"][0]["value"]["enabled"] = json!(true);
    let (checked, _) = session.check_change_set("after", &next.to_string(), 2);
    assert!(checked.accepted(), "{}", report(checked));
}

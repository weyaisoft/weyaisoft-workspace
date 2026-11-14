// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010 TST-0008
use capsule_compiler::{Options, Session};
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};
use std::{alloc::{GlobalAlloc, Layout, System}, collections::BTreeMap, fs, hash::{Hash, Hasher}, io::Write, path::{Path,PathBuf}, process::Command, sync::{Mutex, atomic::{AtomicUsize,Ordering}}, time::Instant};

struct Allocator;
static LIVE: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);
static PHASE: AtomicUsize = AtomicUsize::new(0);
fn allocated(n: usize) {
    let live = LIVE.fetch_add(n,Ordering::Relaxed)+n;
    PEAK.fetch_max(live,Ordering::Relaxed); PHASE.fetch_max(live,Ordering::Relaxed);
}
unsafe impl GlobalAlloc for Allocator {
    unsafe fn alloc(&self,l:Layout)->*mut u8 { let p=System.alloc(l); if !p.is_null() { allocated(l.size()); } p }
    unsafe fn alloc_zeroed(&self,l:Layout)->*mut u8 { let p=System.alloc_zeroed(l); if !p.is_null() { allocated(l.size()); } p }
    unsafe fn dealloc(&self,p:*mut u8,l:Layout) { System.dealloc(p,l); LIVE.fetch_sub(l.size(),Ordering::Relaxed); }
    unsafe fn realloc(&self,p:*mut u8,l:Layout,n:usize)->*mut u8 {
        let q=System.realloc(p,l,n);
        if !q.is_null() {
            if n>=l.size() { allocated(n-l.size()); } else { LIVE.fetch_sub(l.size()-n,Ordering::Relaxed); }
        }
        q
    }
}
#[global_allocator] static ALLOCATOR: Allocator = Allocator;
#[derive(Default)]
struct Timings { active: Option<(&'static str,Instant)>, phases:BTreeMap<&'static str,Value> }
impl Meter for Timings {
    fn start(&mut self,p:&'static str) {
        assert!(self.active.is_none());
        PHASE.store(LIVE.load(Ordering::Relaxed),Ordering::Relaxed);
        self.active=Some((p,Instant::now()));
    }
    fn end(&mut self) {
        let (p,start)=self.active.take().unwrap();
        let seconds=start.elapsed().as_secs_f64();
        let peak=PHASE.load(Ordering::Relaxed);
        self.phases.insert(p,json!({"seconds":seconds,"peak_live_heap_bytes":peak}));
    }
}
fn root()->PathBuf { Path::new(env!("CARGO_MANIFEST_DIR")).join("../..") }
/// The capsules the installed examples bring, which every generated world holds before its generated ones.
fn baseline()->usize {
    embedded::WITH_EXAMPLES.iter().map(|(_,t)| serde_json::from_str::<Value>(t).unwrap())
        .map(|v| if v["schema"] == "capsuleer/capsule@1" { 1 } else { v["capsules"].as_array().map_or(0,Vec::len) }).sum()
}
/// The small world: the baseline and 500 generated capsules, so the generator's ten-capsule change always has generated
/// capsules to edit however many examples are added (at a fixed 500 the baseline reached 500 with goal 14's examples).
fn small()->usize { baseline() + 500 }
fn generated(size:usize)->PathBuf {
    let baseline = baseline();
    let out=Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join(format!("s4-world-{size}-baseline-{baseline}"));
    // The tests run in parallel and share the world: one generates it while the rest wait, and it is written beside
    // its place and moved in whole, so no test reads a half-written world. A run stopped mid-way can leave a
    // `.partial-<pid>` scratch folder, which later runs ignore since their process id differs.
    static GENERATING: Mutex<()> = Mutex::new(());
    let _one = GENERATING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if !out.exists() {
        let partial = out.with_extension(format!("partial-{}", std::process::id()));
        let _ = fs::remove_dir_all(&partial);
        let mut command=Command::new("node");
        command.arg(root().join("tools/worldgen/generate.mjs")).arg(size.to_string()).arg(&partial).arg("cas-s4");
        #[cfg(windows)] { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
        assert!(command.status().unwrap().success());
        // Another test process may have moved its own copy in first; that one is as good.
        if let Err(error) = fs::rename(&partial, &out) {
            let _ = fs::remove_dir_all(&partial);
            assert!(out.exists(), "could not move the generated world into {}: {error}", out.display());
        }
    }
    out
}
fn inputs(world:&Path)->Vec<(String,String)> {
    let manifest:Value=serde_json::from_slice(&fs::read(world.join("manifest.json")).unwrap()).unwrap();
    manifest["inputs"].as_array().unwrap().iter().map(|n| {
        let p=world.join(n.as_str().unwrap()); (p.display().to_string(),fs::read_to_string(p).unwrap())
    }).collect()
}
fn loaded(world:&Path)->MemoryStore {
    let mut store=MemoryStore::default();
    let docs: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)|(n.to_string(),t.to_string())).chain(inputs(world)).collect();
    let plan = native::plan_load(&docs,4096).unwrap();
    for (sequence, batch) in plan.iter().enumerate() {
        load_world_batch(&mut store,&json!({"sequence":sequence,"total":plan.len(),"documents":batch}).to_string(),sequence+1==plan.len()).unwrap();
    }
    store
}

fn repetitive_text() -> (String, String) {
    let entries: serde_json::Map<String, Value> = (0..4096)
        .map(|i| (format!("store.streaming.e{i}"), json!("x".repeat(1024)))).collect();
    ("streaming-text.json".into(), json!({"schema":"capsuleer/text@1","locale":"en-GB","entries":entries}).to_string())
}

/// Ticket 1142, done 2-3: raw checkpoints fail the size assertion. Both load paths must keep the same compressed bytes.
#[test]
fn batched_and_full_loads_keep_only_the_same_compressed_checkpoint() {
    let mut docs: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)| (n.to_string(), t.to_string())).collect();
    let extra = repetitive_text();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!({"sequence":0,"total":2,"documents":docs}).to_string(), false).unwrap();
    store.cache = SessionCache::default();
    load_world_batch(&mut store, &json!({"sequence":1,"total":2,"documents":[extra.clone()]}).to_string(), true).unwrap();
    docs.push(extra);
    let mut full = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&docs));
    assert!(full.check_documents(&[], 0).accepted());
    let bytes = &store.checked.as_ref().unwrap().bytes;
    assert_eq!(*bytes, full.save_state(0).unwrap(), "store and compiler must use the same encoder");
    let restored = Session::restore_state(bytes, &full.state_binding(0)).unwrap();
    assert_eq!(restored.world_documents(), full.world_documents());
    assert!(bytes.len() < 4096 * 1024 / 2,
        "MemoryStore retained {} bytes for repetitive text; keep only the compressed checkpoint", bytes.len());
}

/// Ticket 1142, done 2-3: the refusal preserves every table and saved byte; raw storage still fails.
#[test]
fn a_refused_batch_preserves_the_compressed_checkpoint_and_tables() {
    let mut docs: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)| (n.to_string(), t.to_string())).collect();
    let extra = repetitive_text();
    docs.push(extra.clone());
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!({"sequence":0,"total":2,"documents":docs}).to_string(), false).unwrap();
    store.cache = SessionCache::default();
    let before = store.clone();
    let duplicate = ("duplicate-text.json", extra.1);
    assert!(load_world_batch(&mut store, &json!({"sequence":1,"total":2,"documents":[duplicate]}).to_string(), true).is_err());
    assert_eq!(store, before, "refusal must not change the tables or saved checkpoint");
    let bytes = &store.checked.as_ref().unwrap().bytes;
    assert!(bytes.len() < 4096 * 1024 / 2, "the unchanged saved checkpoint must be compressed, got {} bytes", bytes.len());
}

#[test]
fn setting_keys_pull_the_declaring_package_into_the_load_batch() {
    let mut docs: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)|(n.to_string(),t.to_string())).collect();
    let template = docs.iter().map(|(_,text)| serde_json::from_str::<Value>(text).unwrap())
        .flat_map(|d| if d["schema"] == "capsuleer/capsule@1" { vec![d] } else { d["capsules"].as_array().cloned().unwrap_or_default() })
        .find(|c| c["id"] == "monitor.damp.minimum").unwrap();
    let mut setter = template.clone(); setter["id"] = json!("loadkeys.setter");
    setter["values"]["content.loadkeys.enabled"] = json!(true);
    let mut middle = template; middle["id"] = json!("loadkeys.middle");
    let package = json!({"schema":"capsuleer/package@1","name":"loadkeys","version":"1.0.0","publisher":"test",
        "requires":{"schema_versions":{},"renderers":[]},"settings":[{
            "id":"content.loadkeys.enabled","group":"content","value_type":{"kind":"bool"},"default":false,
            "scopes":["personal","shared"],"label_key":"setting.observability.confidential.label",
            "help_key":"setting.observability.confidential.help","since":1}]});
    docs.extend([("setter.json".into(),setter.to_string()),("middle.json".into(),middle.to_string()),
        ("package.json".into(),package.to_string())]);
    let mut full = Session::from_documents(embedded::SCHEMAS,embedded::INDEX,&borrowed(&docs));
    let verdict = full.check_documents(&[],0);
    assert!(verdict.accepted(),"{}",report(&verdict));
    let plan = native::plan_load(&docs,1).unwrap();
    let mut store = MemoryStore::default();
    for (sequence,batch) in plan.iter().enumerate() {
        load_world_batch(&mut store,&json!({"sequence":sequence,"total":plan.len(),"documents":batch}).to_string(),sequence+1==plan.len())
            .expect("a full-check accepted world must load in dependency-complete batches");
    }
    assert!(plan.iter().any(|batch| ["setter.json","middle.json","package.json"].iter()
        .all(|name| batch.iter().any(|(n,_)| n == name))));
    assert!(store.metadata.ready);
    assert_eq!(store.checked.as_ref().unwrap().bytes,full.save_state(0).unwrap());
}

#[test]
fn ordered_loads_match_full_state_and_enforce_the_batch_sequence() {
    for size in [small(),2000] {
        let world = generated(size);
        let mut docs: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)|(n.to_string(),t.to_string())).chain(inputs(&world)).collect();
        let template = embedded::WITH_EXAMPLES.iter().map(|(_,text)| serde_json::from_str::<Value>(text).unwrap())
            .flat_map(|d| if d["schema"] == "capsuleer/capsule@1" { vec![d] } else { d["capsules"].as_array().cloned().unwrap_or_default() })
            .find(|c| c["id"] == "monitor.damp.minimum").unwrap();
        for (id,other) in [("loadcycle.a","loadcycle.b"),("loadcycle.b","loadcycle.a")] {
            let mut c = template.clone(); c["id"] = json!(id);
            c["logic"]["op"] = json!({"name":"const","value_type":{"kind":"ref","to":"capsule"},"value":other});
            c["ports"][0]["value_type"] = json!({"kind":"ref","to":"capsule"});
            docs.push((format!("{id}.json"),c.to_string()));
        }
        let plan = native::plan_load(&docs,400).unwrap();
        assert!(plan.len() > 1);
        assert!(plan.iter().any(|batch| batch.iter().any(|(n,_)| n == "loadcycle.a.json") && batch.iter().any(|(n,_)| n == "loadcycle.b.json")));
        let mut store = MemoryStore::default();
        for (sequence,batch) in plan.iter().enumerate() {
            let before = store.clone();
            let skipped = json!({"sequence":sequence+1,"total":plan.len(),"documents":batch}).to_string();
            assert!(load_world_batch(&mut store,&skipped,true).is_err());
            assert_eq!(store,before);
            let wire = json!({"sequence":sequence,"total":plan.len(),"documents":batch}).to_string();
            if sequence + 1 < plan.len() {
                assert!(load_world_batch(&mut store,&wire,true).is_err());
                assert_eq!(store,before);
            }
            if sequence + 1 == plan.len() {
                let mut bad_batch = batch.clone();
                let (name,text) = bad_batch.iter_mut().find(|(_,t)| {
                    let d: Value = serde_json::from_str(t).unwrap();
                    d["schema"] == "capsuleer/capsule@1" || d["capsules"].as_array().is_some_and(|caps| !caps.is_empty())
                }).unwrap();
                let mut value: Value = serde_json::from_str(text).unwrap();
                if value["schema"] == "capsuleer/capsule@1" { value["type"]["id"] = json!("missing_load_type"); }
                else { value["capsules"][0]["type"]["id"] = json!("missing_load_type"); }
                *text = value.to_string();
                let mut refused = docs.clone();
                refused.iter_mut().find(|(n,_)| n.as_str() == name.as_str()).unwrap().1 = text.clone();
                let mut full = Session::from_documents(embedded::SCHEMAS,embedded::INDEX,&borrowed(&refused));
                let expected = report(&full.check_documents(&[],0));
                let bad_wire = json!({"sequence":sequence,"total":plan.len(),"documents":bad_batch}).to_string();
                assert_eq!(load_world_batch(&mut store,&bad_wire,true).unwrap_err(),expected);
                assert!(store == before,"refused batch changed its checked prefix at N={size}");
            }
            store.fail_after = Some(1);
            let before = store.clone();
            assert!(load_world_batch(&mut store,&wire,sequence+1==plan.len()).is_err());
            assert_eq!(store,before);
            store.fail_after = None;
            load_world_batch(&mut store,&wire,sequence+1==plan.len()).unwrap();
            // The next batch must restore the checked prefix, not recheck it.
            store.cache = SessionCache::default();
        }
        assert!(store.metadata.ready);
        let mut full = Session::from_documents(embedded::SCHEMAS,embedded::INDEX,&borrowed(&docs));
        assert!(full.check_documents(&[],0).accepted());
        let a = &store.checked.as_ref().unwrap().bytes;
        let b = full.save_state(0).unwrap();
        if a != &b {
            fs::write(Path::new(env!("CARGO_MANIFEST_DIR")).join("target/load-actual.bin"), a).unwrap();
            fs::write(Path::new(env!("CARGO_MANIFEST_DIR")).join("target/load-full.bin"), &b).unwrap();
        }
        assert!(a == &b, "N={size}: batch lengths {:?}, state lengths {} / {}, first difference {:?}", plan.iter().map(Vec::len).collect::<Vec<_>>(), a.len(),b.len(),a.iter().zip(&b).position(|(a,b)|a != b));
        let actual: Vec<_> = materialize(store.rows()).unwrap().into_iter().map(|(n,t)| (n,serde_json::from_str::<Value>(&t).unwrap())).collect();
        let expected: Vec<_> = docs.iter().map(|(n,t)| (n.clone(),serde_json::from_str::<Value>(t).unwrap())).collect();
        assert!(actual == expected,"materialized source values differ at N={size}");
        let before = store.clone();
        assert!(load_world_batch(&mut store,"[]",true).is_err());
        assert_eq!(store,before);
    }
}

#[test]
fn load_cache_ahead_of_a_rolled_back_prefix_is_discarded() {
    let world = generated(small());
    let docs: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)|(n.to_string(),t.to_string())).chain(inputs(&world)).collect();
    let plan = native::plan_load(&docs,1).unwrap();
    assert!(plan.len() > 1);
    let wire = |sequence: usize| json!({"sequence":sequence,"total":plan.len(),"documents":plan[sequence]}).to_string();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store,&wire(0),false).unwrap();
    let before = store.clone();
    let finish = plan.len() == 2;
    load_world_batch(&mut store,&wire(1),finish).unwrap();
    let expected = store.clone();
    let ahead = store.take_cache();
    // The host rolls back database state after the reducer installed its memory cache.
    store = before;
    store.put_cache(ahead);
    load_world_batch(&mut store,&wire(1),finish).unwrap();
    assert!(store == expected);
}

#[test]
fn refused_ordered_batch_preserves_the_checked_prefix_and_capc_report() {
    let mut store = MemoryStore::default();
    load_world_batch(&mut store,&json!({"sequence":0,"total":2,"documents":*embedded::WITH_EXAMPLES}).to_string(),false).unwrap();
    let bad = json!({"schema":"capsuleer/package@1","name":"loadprobe","version":"1.0.0","publisher":"Load regression",
        "requires":{"schema_versions":{},"renderers":[]},"units":[{"id":"outside","dimension":"count","scale":"1"}]}).to_string();
    let docs: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)|(n.to_string(),t.to_string())).chain([("bad-metadata".into(),bad.clone())]).collect();
    let mut full = Session::from_documents(embedded::SCHEMAS,embedded::INDEX,&borrowed(&docs));
    let expected = report(&full.check_documents(&[],0));
    assert_eq!(native::plan_load(&docs,4096).unwrap_err(),expected);
    let before = store.clone();
    let error = load_world_batch(&mut store,&json!({"sequence":1,"total":2,"documents":[["bad-metadata",bad]]}).to_string(),true).unwrap_err();
    assert_eq!(error,expected);
    assert_eq!(store,before);
    let good = json!({"schema":"capsuleer/text@1","locale":"en-GB","entries":{"loadprobe.title":"A checked load prefix"}}).to_string();
    load_world_batch(&mut store,&json!({"sequence":1,"total":2,"documents":[["good-text",good]]}).to_string(),true).unwrap();
    assert!(store.metadata.ready);
}
fn reference(world:&Path,name:&str,change:&str)->String {
    let mut docs=inputs(world); docs.push((name.into(),change.into()));
    report(&Session::new(&Options::default()).check_documents(&borrowed(&docs),0))
}
fn change(world:&Path,refused:bool)->Value {
    let mut c:Value=serde_json::from_slice(&fs::read(world.join("change-ten.json")).unwrap()).unwrap();
    // Persist the generator's trial: check_only is the store's dry-run switch, not a compiler rule.
    c["check_only"]=json!(false);
    if refused { c["put"][0]["replaces_revision"]=json!(999); }
    c
}
fn fingerprint(store:&MemoryStore)->u64 {
    let mut h=std::collections::hash_map::DefaultHasher::new();
    for (name,text) in materialize(store.rows()).unwrap() { name.hash(&mut h); text.hash(&mut h); }
    store.metadata.revision.hash(&mut h); h.finish()
}
#[test]
fn diagnostic_shaped_source_names_keep_store_and_checkpoint_in_agreement() {
    for package_name in ["package.json", "outer.capsules[7]"] {
        for alias_first in [false, true] {
            let mut sources: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)| (n.to_string(),t.to_string())).collect();
            let package = sources.iter().position(|(_, text)| {
                let doc: Value = serde_json::from_str(text).unwrap();
                doc["schema"] == "capsuleer/package@1" && doc["capsules"].as_array().unwrap().iter().any(|c| c["id"] == "climate.app")
            }).unwrap();
            let mut doc: Value = serde_json::from_str(&sources[package].1).unwrap();
            let app = doc["capsules"].as_array().unwrap().iter().find(|c| c["id"] == "climate.app").unwrap().clone();
            let fresh = |id: &str| { let mut c = app.clone(); c["id"] = json!(id); c };
            doc["capsules"].as_array_mut().unwrap().splice(0..0, [fresh("climate.identity_first"), fresh("climate.identity_second")]);
            sources[package] = (package_name.into(), doc.to_string());
            let alias_name = format!("{package_name}.capsules[0]");
            sources.push((alias_name.clone(), fresh("climate.identity_alias").to_string()));
            let alias = sources.len() - 1;
            if alias_first { sources.swap(package, alias); }
            let mut store = MemoryStore::default();
            load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
            // The compiler now retains the original source values during load.
            // Compare table reconstruction semantically; checkpoint equality below
            // still requires the independent source model's exact encoded state.
            sources = sources.into_iter().map(|(n,t)| (n,serde_json::from_str::<Value>(&t).unwrap().to_string())).collect();
            let untouched = store.capsules["climate.identity_alias"].clone();
            for (revision, id, remove) in [(0, "climate.identity_first", false), (1, "climate.identity_first", true), (2, "climate.identity_second", false), (3, "climate.identity_alias", false)] {
                let old: Value = serde_json::from_str(&store.capsules[id].body).unwrap();
                let mut capsule = old.clone(); capsule["revision"] = json!(old["revision"].as_u64().unwrap() + 1);
                capsule["text"]["description"] = json!("Describes the independently addressed source capsule after this edit.");
                let edit = json!({"schema":"capsuleer/change-set@1","id":"identity.edit","made_by":{"kind":"agent","id":"worldgen"},
                    "intent":"Update only the capsule's actual source document.","base_world_revision":revision,"check_only":false,
                    "put":if remove { vec![] } else { vec![json!({"capsule":capsule,"replaces_revision":old["revision"]})] },
                    "delete":if remove { vec![json!({"id":id,"revision":old["revision"]})] } else { vec![] },"text":{}});
                apply_change_set(&mut store, "identity", &edit.to_string(), &mut NoMeter).unwrap();
                sources.retain(|(_, text)| serde_json::from_str::<Value>(text).unwrap()["schema"] != "capsuleer/change-set@1");
                for (_, text) in &mut sources {
                    let mut doc: Value = serde_json::from_str(text).unwrap();
                    if doc["schema"] == "capsuleer/capsule@1" && doc["id"] == id { doc = capsule.clone(); }
                    if let Some(members) = doc.get_mut("capsules").and_then(Value::as_array_mut) {
                        members.retain_mut(|member| { if member["id"] != id { return true; } if remove { false } else { *member = capsule.clone(); true } });
                    }
                    *text = doc.to_string();
                }
                let values = |docs: &[(String,String)]| docs.iter().map(|(n,t)| (n.clone(),serde_json::from_str::<Value>(t).unwrap())).collect::<Vec<_>>();
                assert!(values(&materialize(store.rows()).unwrap()) == values(&sources), "store sources differ after revision {revision}");
                if revision < 3 { assert_eq!(store.capsules["climate.identity_alias"], untouched); }
                persist_checked_state(&mut store).unwrap();
                let mut rebuilt = Session::from_documents(embedded::SCHEMAS, embedded::INDEX, &borrowed(&sources));
                let audit = rebuilt.check_documents(&[], revision + 1);
                assert!(audit.accepted(), "{}", report(&audit));
                let expected = rebuilt.save_state(revision + 1).unwrap();
                assert!(store.checked.as_ref().unwrap().bytes == expected, "store checkpoint differs from independent full rebuild");
                let restored = Session::restore_state(&expected, &rebuilt.state_binding(revision + 1)).unwrap();
                assert!(restored.world_documents() == sources);
                // Every following write must reconstruct its mutation index from the saved state.
                store.cache = SessionCache::default();
            }
        }
    }
}

#[test]
fn reports_match_capc_and_refusals_dry_runs_and_faults_write_nothing() {
    let world=generated(small()); let mut store=loaded(&world);
    assert_eq!(store.capsules.len(),small());
    let reconstructed=materialize(store.rows()).unwrap();
    let originals:Vec<_>=embedded::WITH_EXAMPLES.iter().map(|(n,t)|(n.to_string(),t.to_string())).chain(inputs(&world)).collect();
    assert_eq!(reconstructed.len(),originals.len());
    for ((name,body),(original,text)) in reconstructed.iter().zip(&originals) {
        assert_eq!(name,original);
        assert_eq!(serde_json::from_str::<Value>(body).unwrap(),serde_json::from_str::<Value>(text).unwrap());
    }
    let initial=store.clone();
    assert!(load_world_batch(&mut store,"[]",true).is_err());
    assert_eq!(store,initial);
    let mut dry=change(&world,false); dry["check_only"]=json!(true);
    assert_eq!(apply_change_set(&mut store,"dry",&dry.to_string(),&mut NoMeter).unwrap(),reference(&world,"dry",&dry.to_string()));
    assert_eq!(store,initial);
    for text in [change(&world,true).to_string(),"{".into()] {
        assert_eq!(apply_change_set(&mut store,"bad",&text,&mut NoMeter).unwrap_err(),reference(&world,"bad",&text));
        assert_eq!(store,initial);
    }
    let text=change(&world,false).to_string();
    for after in [1,5,11] {
        let mut failing=initial.clone(); failing.fail_after=Some(after);
        let before=failing.clone();
        assert!(apply_change_set(&mut failing,"fault",&text,&mut NoMeter).unwrap_err().contains("rolled back"));
        assert_eq!(failing,before);
    }
    assert_eq!(apply_change_set(&mut store,"save",&text,&mut NoMeter).unwrap(),reference(&world,"save",&text));
    assert_eq!(store.metadata.revision,1);
    for put in change(&world,false)["put"].as_array().unwrap() {
        assert_eq!(serde_json::from_str::<Value>(&store.capsules[put["capsule"]["id"].as_str().unwrap()].body).unwrap(),put["capsule"]);
    }
    let saved=store.clone();
    let stale=apply_change_set(&mut store,"stale",&text,&mut NoMeter).unwrap_err();
    assert!(stale.contains("R_WORLD_REVISION")); assert_eq!(store,saved);
}
#[test]
fn capsule_and_text_commit_together_and_a_new_capsule_can_be_deleted() {
    let world=generated(small()); let mut store=loaded(&world);
    let mut capsule:Value=serde_json::from_str(&store.capsules["climate.app"].body).unwrap();
    capsule["id"]=json!("spike.saved"); capsule["revision"]=json!(1);
    capsule.as_object_mut().unwrap().remove("home");
    capsule["text"]["title_key"]=json!("spike.saved.title");
    let mut change=change(&world,false);
    change["put"]=json!([{"capsule":capsule,"replaces_revision":null}]);
    change["text"]=json!({"en-GB":{"spike.saved.title":"Saved together"}});
    let original=store.clone();
    for after in [1,2,3,4,5] {
        let mut failing=original.clone(); failing.fail_after=Some(after);
        let before=failing.clone();
        assert!(apply_change_set(&mut failing,"atomic",&change.to_string(),&mut NoMeter).unwrap_err().contains("rolled back"));
        assert_eq!(failing,before);
    }
    apply_change_set(&mut store,"atomic",&change.to_string(),&mut NoMeter).unwrap();
    assert_eq!(store.text[&text_id("en-GB","spike.saved.title")].value,"Saved together");
    change["put"]=json!([]); change["text"]=json!({});
    change["delete"]=json!([{"id":"spike.saved","revision":1}]);
    change["base_world_revision"]=json!(1);
    apply_change_set(&mut store,"delete",&change.to_string(),&mut NoMeter).unwrap();
    assert!(!store.capsules.contains_key("spike.saved"));
    assert_eq!(store.metadata.revision,2);
}
#[test]
fn incomplete_and_refused_loads_cannot_be_applied() {
    let mut store=MemoryStore::default();
    assert!(apply_change_set(&mut store,"trial","{}",&mut NoMeter).is_err());
    let before=store.clone();
    assert!(load_world_batch(&mut store,&json!([["bad","{\"schema\":\"unknown\"}"]]).to_string(),true).is_err());
    assert_eq!(store,before);
}

#[test]
fn duplicate_source_names_refuse_loading_without_writes() {
    let world = generated(small());
    let mut sources: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)| (n.to_string(),t.to_string())).chain(inputs(&world)).collect();
    let packages: Vec<_> = sources.iter().enumerate().filter_map(|(i, (_, text))|
        (serde_json::from_str::<Value>(text).unwrap()["schema"] == "capsuleer/package@1").then_some(i)).collect();
    let (first, second) = (packages[0], packages[1]);
    sources[first].0 = "duplicate-package.json".into(); sources[second].0 = sources[first].0.clone();
    let mut store = MemoryStore::default(); let before = store.clone();
    let error = load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap_err();
    assert!(error.contains("R_DOCUMENT_NAME") && error.contains("duplicate-package.json"), "{error}");
    assert!(error.contains(&format!("positions {first} and {second}")), "{error}");
    assert_eq!(store, before);
    let clean: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)| (n.to_string(),t.to_string())).collect();
    load_world_batch(&mut store, &json!({"sequence":0,"total":2,"documents":clean}).to_string(), false).unwrap();
    let before = store.clone();
    let batch = json!({"sequence":1,"total":2,"documents":[clean[0]]});
    let error = load_world_batch(&mut store, &batch.to_string(), true).unwrap_err();
    assert!(error.contains("R_DOCUMENT_NAME") && error.contains(&clean[0].0.replace('\\',"\\\\")), "{error}");
    assert_eq!(store, before);
}

#[test]
fn generated_source_name_collisions_preserve_tables_and_the_warm_session() {
    let world = generated(small());
    for suffix in ["put[1].capsule", "text.fr-FR"] {
        let mut sources: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)| (n.to_string(),t.to_string())).chain(inputs(&world)).collect();
        let source = sources.iter_mut().find(|(_, text)| serde_json::from_str::<Value>(text).unwrap()["schema"] == "capsuleer/package@1").unwrap();
        source.0 = format!("collision@1.{suffix}");
        let mut store = MemoryStore::default(); load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
        let mut edit = change(&world, false);
        let mut replacement: Value = serde_json::from_str(&store.capsules["climate.guard"].body).unwrap();
        let revision = replacement["revision"].clone(); replacement["revision"] = json!(revision.as_u64().unwrap() + 1);
        replacement["text"]["description"] = json!("Keep the guard unchanged if a generated source name collides.");
        let mut added: Value = serde_json::from_str(&store.capsules["climate.app"].body).unwrap(); added["id"] = json!("roundfour.added");
        edit["put"] = json!([{"capsule":replacement,"replaces_revision":revision},{"capsule":added,"replaces_revision":null}]);
        edit["text"] = json!({"fr-FR":{"roundfour.title":"Titre du contrôle"}});
        let mut dry = edit.clone(); dry["check_only"] = json!(true);
        apply_change_set(&mut store, "prime", &dry.to_string(), &mut NoMeter).unwrap();
        assert_eq!(store.cache.revision(), Some(0)); let before = store.clone();
        let error = apply_change_set(&mut store, "collision", &edit.to_string(), &mut NoMeter).unwrap_err();
        assert!(error.contains("R_DOCUMENT_NAME") && error.contains(&format!("collision@1.{suffix}")), "{error}");
        assert_eq!(store, before); assert_eq!(store.cache.revision(), Some(0));
        apply_change_set(&mut store, "distinct", &edit.to_string(), &mut NoMeter).unwrap();
        assert_eq!(store.metadata.revision, 1); assert_eq!(store.cache.revision(), Some(1));
    }
}
#[test]
fn warm_restart_binding_fallback_and_failed_transactions_keep_the_checked_revision() {
    let world = generated(small());
    let mut store = loaded(&world);
    store.cache = SessionCache::default();
    let mut dry = change(&world,false); dry["check_only"] = json!(true);
    let mut first = Timings::default();
    let expected = apply_change_set(&mut store,"dry",&dry.to_string(),&mut first).unwrap();
    assert!(first.phases.contains_key("read"));
    assert_eq!(store.cache.revision(),Some(0));
    let saved = store.checked.clone();
    let mut warm = Timings::default();
    assert_eq!(apply_change_set(&mut store,"dry",&dry.to_string(),&mut warm).unwrap(),expected);
    assert!(!warm.phases.contains_key("read"),"warm calls must not read or restore the world");
    store.cache = SessionCache::default();
    assert_eq!(apply_change_set(&mut store,"dry",&dry.to_string(),&mut NoMeter).unwrap(),expected);
    assert_eq!(store.checked,saved,"a dry run never rewrites the checkpoint");
    for damage in ["lock", "blob", "catalogues"] {
        let mut stale = store.clone();
        match damage {
            "lock" => stale.checked.as_mut().unwrap().store_lock.push('x'),
            "blob" => stale.checked.as_mut().unwrap().bytes[100] ^= 1,
            _ => stale.metadata.catalogues.push('x'),
        }
        apply_change_set(&mut stale,"save",&change(&world,false).to_string(),&mut NoMeter).unwrap();
        persist_checked_state(&mut stale).unwrap();
        assert_eq!(stale.cache.revision(),Some(1));
        let refreshed = stale.checked.clone();
        stale.cache = SessionCache::default();
        let mut next = dry.clone(); next["base_world_revision"] = json!(1);
        // A stale capsule revision is a compiler refusal, even after checkpoint restoration.
        assert!(apply_change_set(&mut stale,"next",&next.to_string(),&mut NoMeter).unwrap_err().contains("R_REPLACES_REVISION"));
        assert_eq!(stale.checked,refreshed);
    }
    // Fail after all capsule writes: tables roll back and the next call restores revision zero.
    store.fail_after = Some(11);
    assert!(apply_change_set(&mut store,"save",&change(&world,false).to_string(),&mut NoMeter).is_err());
    assert_eq!(store.metadata.revision,0);
    assert_eq!(store.checked,saved);
    store.fail_after = None;
    assert_eq!(apply_change_set(&mut store,"dry",&dry.to_string(),&mut NoMeter).unwrap(),expected);
    apply_change_set(&mut store,"save",&change(&world,false).to_string(),&mut NoMeter).unwrap();
    store.fail_after = Some(1);
    assert!(persist_checked_state(&mut store).is_err());
    assert_eq!(store.checked,saved);
    assert!(store.metadata.checkpoint_pending);
    store.fail_after = None;
    persist_checked_state(&mut store).unwrap();
    assert!(!store.metadata.checkpoint_pending);
}

#[test]
fn reused_change_names_keep_new_capsule_and_text_documents_unique_after_restart() {
    let world = generated(small());
    let mut store = loaded(&world);
    for revision in 0..2 {
        let mut capsule: Value = serde_json::from_str(&store.capsules["climate.app"].body).unwrap();
        capsule["id"] = json!(format!("spike.new{revision}"));
        capsule["revision"] = json!(1);
        capsule.as_object_mut().unwrap().remove("home");
        let title = format!("spike.new{revision}.title");
        capsule["text"]["title_key"] = json!(title);
        let mut set = change(&world,false);
        set["base_world_revision"] = json!(revision);
        set["put"] = json!([{"capsule":capsule,"replaces_revision":null}]);
        set["text"] = json!({"en-GB":{title:"New title"}});
        apply_change_set(&mut store,"reused",&set.to_string(),&mut NoMeter).unwrap();
    }
    let docs = materialize(store.rows()).unwrap();
    let names: std::collections::BTreeSet<_> = docs.iter().map(|(name,_)| name).collect();
    assert_eq!(names.len(),docs.len());
    assert!(names.contains(&"reused@1.put[0].capsule".to_string()));
    assert!(names.contains(&"reused@2.put[0].capsule".to_string()));
    store.cache = SessionCache::default();
    let mut dry = change(&world,false); dry["base_world_revision"] = json!(2); dry["check_only"] = json!(true);
    let actual = apply_change_set(&mut store,"audit",&dry.to_string(),&mut NoMeter).unwrap();
    let expected = report(&Session::from_documents(embedded::SCHEMAS,embedded::INDEX,&borrowed(&docs)).check_documents(&[("audit",&dry.to_string())],2));
    assert_eq!(actual,expected);
}
#[test]
fn chunked_loading_preserves_named_documents_and_refuses_bad_continuations() {
    let world = generated(small());
    let mut sources: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)| (n.to_string(),t.to_string())).chain(inputs(&world)).collect();
    sources.push(("unicode-source.json".into(), json!({"schema":"capsuleer/text@1","locale":"en-GB","entries":{"spike.chunk.title":"雪🙂".repeat(500)}}).to_string()));
    let mut expected = MemoryStore::default();
    load_world_batch(&mut expected,&json!(sources).to_string(),true).unwrap();
    let mut store = MemoryStore::default();
    let text = json!(sources).to_string();
    let characters: Vec<_> = text.chars().collect();
    let chunks: Vec<String> = characters.chunks(16384).map(|c| c.iter().collect()).collect();
    let mut offset = 0;
    for (index, chunk) in chunks.iter().enumerate() {
        let last = index + 1 == chunks.len();
        let batch = json!({"sequence":0,"total":1,"offset":offset,"text":chunk,"last":last}).to_string();
        if index == 1 {
            let before = store.clone();
            for bad in [json!({"sequence":0,"total":1,"offset":offset+1,"text":chunk,"last":false}),
                        json!({"sequence":1,"total":1,"offset":offset,"text":chunk,"last":false})] {
                assert!(load_world_batch(&mut store,&bad.to_string(),false).is_err());
                assert_eq!(store,before);
            }
            assert!(load_world_batch(&mut store,"[]",true).is_err());
            assert!(apply_change_set(&mut store,"trial","{}",&mut NoMeter).is_err());
            store.fail_after = Some(1);
            let failing = store.clone();
            assert!(load_world_batch(&mut store,&batch,false).unwrap_err().contains("rolled back"));
            assert_eq!(store,failing);
            store.fail_after = None;
        }
        load_world_batch(&mut store,&batch,last).unwrap();
        offset += chunk.len();
    }
    assert!(store == expected,"chunk transport must preserve every source name, slot and reconstructed document");
    let trial = change(&world,false).to_string();
    assert_eq!(apply_change_set(&mut store,"change-ten",&trial,&mut NoMeter),
               apply_change_set(&mut expected,"change-ten",&trial,&mut NoMeter));
    assert!(store == expected);
}
/// A primed session per observation, or an explicit restart control. The driver retains completed observations.
#[test]
#[ignore]
fn measure_load_calls() {
    assert!(!cfg!(debug_assertions), "measure load calls in release mode");
    let world = PathBuf::from(std::env::var("S4_WORLD").unwrap());
    let refused = std::env::var("S4_LOAD_REFUSED").as_deref() == Ok("1");
    let batch_capsules: usize = std::env::var("S4_LOAD_BATCH_CAPSULES").unwrap_or_else(|_| "4096".into()).parse().unwrap();
    let docs: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)|(n.to_string(),t.to_string())).chain(inputs(&world)).collect();
    let plan = native::plan_load(&docs,batch_capsules).unwrap();
    drop(docs);
    let mut store = MemoryStore::default();
    for (sequence,batch) in plan.iter().enumerate() {
        let wire = json!({"sequence":sequence,"total":plan.len()+usize::from(refused),"documents":batch}).to_string();
        let prior_capsules = store.capsules.len();
        PEAK.store(LIVE.load(Ordering::Relaxed),Ordering::Relaxed);
        let started = Instant::now();
        let result = load_world_batch(&mut store,&wire,!refused && sequence+1==plan.len());
        let seconds = started.elapsed().as_secs_f64();
        let peak = PEAK.load(Ordering::Relaxed);
        let row = json!({"sequence":sequence,"total":plan.len(),"batch_capsules_target":batch_capsules,
            "capsules_in_batch":store.capsules.len()-prior_capsules,
            "loaded_capsules":store.capsules.len(),"documents_in_batch":batch.len(),"seconds":seconds,
            "peak_live_heap_bytes":peak,"compressed_state_bytes":store.checked.as_ref().map(|s|s.bytes.len()),
            "accepted":result.is_ok()});
        if !refused { println!("S4_LOAD\t{row}"); std::io::stdout().flush().unwrap(); }
        result.unwrap();
        assert!(seconds < 5.0,"load call {sequence} took {seconds}s, exceeding the 5s native target");
        // The peak is an observation, not a target (lead, ticket 1142): it counts this process's tables and input
        // batches, which the Fork keeps in the host, outside the module's 2 GiB.
    }
    if refused {
        let mut bad = serde_json::from_str::<Value>(embedded::WITH_EXAMPLES.iter()
            .find(|(name,_)| name.ends_with("contrast-edges.json")).unwrap().1).unwrap();
        bad["id"] = json!("load.refused");
        bad["values"]["design.parts"]["title"]["base"]["text_colour"] = json!("#ffffff");
        let bad = ("refused-load.json".to_string(),bad.to_string());
        let wire = json!({"sequence":plan.len(),"total":plan.len()+1,"documents":[bad]}).to_string();
        let before = fingerprint(&store);
        let state = store.checked.as_ref().unwrap().bytes.clone();
        PEAK.store(LIVE.load(Ordering::Relaxed),Ordering::Relaxed);
        let started = Instant::now();
        let result = load_world_batch(&mut store,&wire,true);
        let seconds = started.elapsed().as_secs_f64();
        let peak = PEAK.load(Ordering::Relaxed);
        println!("S4_LOAD_REFUSED\t{}",json!({"seconds":seconds,"peak_live_heap_bytes":peak,
            "loaded_capsules":store.capsules.len(),"accepted":result.is_ok(),"over_60_seconds":seconds>60.0}));
        std::io::stdout().flush().unwrap();
        let actual: Value = serde_json::from_str(&result.unwrap_err()).unwrap();
        let mut docs: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)|(n.to_string(),t.to_string())).chain(inputs(&world)).collect();
        docs.push(bad);
        let mut full = Session::from_documents(embedded::SCHEMAS,embedded::INDEX,&borrowed(&docs));
        assert_eq!(actual,serde_json::from_str::<Value>(&report(&full.check_documents(&[],0))).unwrap());
        assert_eq!(fingerprint(&store),before);
        assert!(store.checked.as_ref().unwrap().bytes == state);
        println!("S4_LOAD_VERIFIED"); std::io::stdout().flush().unwrap();
        return;
    }
    assert!(store.metadata.ready);
    let docs: Vec<_> = embedded::WITH_EXAMPLES.iter().map(|(n,t)|(n.to_string(),t.to_string())).chain(inputs(&world)).collect();
    let values = |docs: Vec<(String,String)>| docs.into_iter().map(|(n,t)| (n,serde_json::from_str::<Value>(&t).unwrap())).collect::<Vec<_>>();
    assert!(values(materialize(store.rows()).unwrap()) == values(docs.clone()));
    let mut full = Session::from_documents(embedded::SCHEMAS,embedded::INDEX,&borrowed(&docs));
    assert!(full.check_documents(&[],0).accepted());
    assert!(store.checked.as_ref().unwrap().bytes == full.save_state(0).unwrap());
    println!("S4_LOAD_VERIFIED"); std::io::stdout().flush().unwrap();
}

/// A primed session per observation, or an explicit restart control. The driver retains completed observations.
#[test]
#[ignore]
fn measure_call() {
    let world=PathBuf::from(std::env::var("S4_WORLD").unwrap());
    let refused=std::env::var("S4_KIND").unwrap()=="refused";
    let mut store=loaded(&world);
    // Prime the checked session outside the measurement; a restart control clears only module memory.
    let mut dry=change(&world,false); dry["check_only"]=json!(true);
    apply_change_set(&mut store,"warm",&dry.to_string(),&mut NoMeter).unwrap();
    if std::env::var("S4_RESTART").as_deref() == Ok("1") { store.cache=SessionCache::default(); }
    let c=change(&world,refused); let text=c.to_string();
    let before=fingerprint(&store);
    let mut meter=Timings::default();
    PEAK.store(LIVE.load(Ordering::Relaxed),Ordering::Relaxed);
    println!("S4_BEGIN"); std::io::stdout().flush().unwrap();
    let started=Instant::now();
    let result=apply_change_set(&mut store,"change-ten",&text,&mut meter);
    let wall=started.elapsed().as_secs_f64();
    let peak=PEAK.load(Ordering::Relaxed);
    let accepted=result.is_ok();
    let payload=match result { Ok(s)|Err(s)=>s };
    let phases:f64=meter.phases.values().map(|p|p["seconds"].as_f64().unwrap()).sum();
    println!("S4_END\t{}",json!({"accepted":accepted,"report":serde_json::from_str::<Value>(&payload).unwrap(),"wall_seconds":wall,"cleanup_seconds":(wall-phases).max(0.0),"phases":meter.phases,"peak_live_heap_bytes":peak,"capsules":store.capsules.len()}));
    std::io::stdout().flush().unwrap();
    if accepted {
        let started = Instant::now();
        persist_checked_state(&mut store).unwrap();
        println!("S4_CHECKPOINT\t{}",started.elapsed().as_secs_f64());
        std::io::stdout().flush().unwrap();
    }
    // Verification follows the end marker so the driver's call-only RSS samples exclude it.
    assert_eq!(payload,reference(&world,"change-ten",&text));
    assert_eq!(accepted,!refused);
    if refused { assert_eq!(fingerprint(&store),before); }
    else {
        assert_eq!(store.metadata.revision,1);
        for p in c["put"].as_array().unwrap() {
            assert_eq!(serde_json::from_str::<Value>(&store.capsules[p["capsule"]["id"].as_str().unwrap()].body).unwrap(),p["capsule"]);
        }
    }
}

/// Goal 26: the store audit on a generated world, run by run as the module schedules it, at the batch size the module
/// uses. Prints each run's seconds and peak live heap, then the verdict; the world must pass.
#[test]
#[ignore]
fn measure_audit() {
    assert!(!cfg!(debug_assertions), "measure the audit in release mode");
    let world = PathBuf::from(std::env::var("S4_WORLD").unwrap());
    let mut store = loaded(&world);
    let capsules = store.capsules.len();
    let mut runs = vec![];
    let started = Instant::now();
    while store.audit_due {
        store.audit_due = false;
        PEAK.store(LIVE.load(Ordering::Relaxed), Ordering::Relaxed);
        let run = Instant::now();
        audit_store(&mut store, AUDIT_BATCH_CAPSULES).unwrap();
        runs.push(json!({"seconds":run.elapsed().as_secs_f64(),"peak_live_heap_bytes":PEAK.load(Ordering::Relaxed)}));
    }
    let audit = store_audit(&store).unwrap();
    println!("AUDIT\t{}", json!({"capsules":capsules,"batch_capsules":AUDIT_BATCH_CAPSULES,"runs":runs,
        "total_seconds":started.elapsed().as_secs_f64(),"status":audit.status,"batches":audit.batches}));
    assert_eq!(audit.status, "passed", "{}", audit.refusals);
}

#[test]
#[ignore]
fn export_fixture() {
    let world=PathBuf::from(std::env::var("S4_WORLD").unwrap());
    let docs:Vec<_>=embedded::WITH_EXAMPLES.iter().map(|(n,t)|(n.to_string(),t.to_string())).chain(inputs(&world)).collect();
    let accepted=change(&world,false).to_string();
    let refused=change(&world,true).to_string();
    let batches = native::plan_load(&docs,4096).unwrap();
    let fixture=json!({"documents":docs,"load_batches":batches,"load_batch_capsules":4096,"accepted":accepted,"refused":refused,
        "expected":{"accepted":serde_json::from_str::<Value>(&reference(&world,"change-ten",&accepted)).unwrap(),
                    "refused":serde_json::from_str::<Value>(&reference(&world,"change-ten",&refused)).unwrap()}});
    fs::write(world.join("fixture.json"),fixture.to_string()).unwrap();
}

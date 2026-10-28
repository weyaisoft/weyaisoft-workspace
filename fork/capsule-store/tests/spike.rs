// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010 TST-0008
use capsule_compiler::{Options, Session};
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};
use std::{alloc::{GlobalAlloc, Layout, System}, collections::BTreeMap, fs, hash::{Hash, Hasher}, io::Write, path::{Path,PathBuf}, process::Command, sync::atomic::{AtomicUsize,Ordering}, time::Instant};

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
fn generated(size:usize)->PathBuf {
    let out=Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join(format!("s4-world-{size}"));
    if !out.exists() {
        let mut command=Command::new("node");
        command.arg(root().join("tools/worldgen/generate.mjs")).arg(size.to_string()).arg(&out).arg("cas-s4");
        #[cfg(windows)] { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
        assert!(command.status().unwrap().success());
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
    load_world_batch(&mut store,&json!(embedded::BASELINE).to_string(),false).unwrap();
    for (name,body) in inputs(world) {
        load_world_batch(&mut store,&json!([[name,body]]).to_string(),false).unwrap();
    }
    load_world_batch(&mut store,"[]",true).unwrap();
    store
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
fn reports_match_capc_and_refusals_dry_runs_and_faults_write_nothing() {
    let world=generated(500); let mut store=loaded(&world);
    assert_eq!(store.capsules.len(),500);
    let reconstructed=materialize(store.rows()).unwrap();
    let originals:Vec<_>=embedded::BASELINE.iter().map(|(n,t)|(n.to_string(),t.to_string())).chain(inputs(&world)).collect();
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
    let world=generated(500); let mut store=loaded(&world);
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
fn chunked_loading_preserves_named_documents_and_refuses_bad_continuations() {
    let world = generated(500);
    let mut sources: Vec<_> = embedded::BASELINE.iter().map(|(n,t)| (n.to_string(),t.to_string())).chain(inputs(&world)).collect();
    sources.push(("unicode-source.json".into(), json!({"schema":"capsuleer/text@1","locale":"en-GB","entries":{"spike.chunk.title":"雪🙂".repeat(500)}}).to_string()));
    let mut expected = MemoryStore::default();
    load_world_batch(&mut expected,&json!(sources).to_string(),true).unwrap();
    let mut store = MemoryStore::default();
    let mut probed = false;
    for (name, text) in &sources {
        let characters: Vec<_> = text.chars().collect();
        let chunks: Vec<String> = characters.chunks(1024).map(|c| c.iter().collect()).collect();
        let mut offset = 0;
        for (index, chunk) in chunks.iter().enumerate() {
            let batch = json!({"name":name,"offset":offset,"text":chunk,"last":index+1==chunks.len()}).to_string();
            if offset > 0 && !probed {
                let before = store.clone();
                for bad in [json!({"name":name,"offset":offset+1,"text":chunk,"last":false}),
                            json!({"name":"another-source","offset":offset,"text":chunk,"last":false})] {
                    assert!(load_world_batch(&mut store,&bad.to_string(),false).is_err());
                    assert_eq!(store,before);
                }
                assert!(load_world_batch(&mut store,"[]",true).is_err());
                assert_eq!(store,before);
                assert!(apply_change_set(&mut store,"trial","{}",&mut NoMeter).is_err());
                store.fail_after = Some(1);
                let failing = store.clone();
                assert!(load_world_batch(&mut store,&batch,false).unwrap_err().contains("rolled back"));
                assert_eq!(store,failing);
                store.fail_after = None;
                probed = true;
            }
            load_world_batch(&mut store,&batch,false).unwrap();
            offset += chunk.len();
        }
    }
    assert!(probed);
    load_world_batch(&mut store,"[]",true).unwrap();
    assert_eq!(store,expected,"chunk transport must preserve every source name, slot and reconstructed document");
    let trial = change(&world,false).to_string();
    assert_eq!(apply_change_set(&mut store,"change-ten",&trial,&mut NoMeter),
               apply_change_set(&mut expected,"change-ten",&trial,&mut NoMeter));
    assert_eq!(store,expected);
}
/// One fresh process and held table baseline per call. The Python driver retains every completed observation.
#[test]
#[ignore]
fn measure_call() {
    let world=PathBuf::from(std::env::var("S4_WORLD").unwrap());
    let refused=std::env::var("S4_KIND").unwrap()=="refused";
    let mut store=loaded(&world);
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

#[test]
#[ignore]
fn export_fixture() {
    let world=PathBuf::from(std::env::var("S4_WORLD").unwrap());
    let docs:Vec<_>=embedded::BASELINE.iter().map(|(n,t)|(n.to_string(),t.to_string())).chain(inputs(&world)).collect();
    let accepted=change(&world,false).to_string();
    let refused=change(&world,true).to_string();
    let fixture=json!({"documents":docs,"accepted":accepted,"refused":refused,
        "expected":{"accepted":serde_json::from_str::<Value>(&reference(&world,"change-ten",&accepted)).unwrap(),
                    "refused":serde_json::from_str::<Value>(&reference(&world,"change-ten",&refused)).unwrap()}});
    fs::write(world.join("fixture.json"),fixture.to_string()).unwrap();
}

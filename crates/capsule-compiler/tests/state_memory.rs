// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007
//! One fresh process per observation; time-state.py retains each completed phase.
use capsule_compiler::{Options, Report, Session};
use serde_json::{json, Value};
use std::{alloc::{GlobalAlloc, Layout, System}, fs, io::Write, path::Path, process::Command,
    sync::{Arc, atomic::{AtomicBool, AtomicUsize, Ordering}}, time::{Duration, Instant}};

struct Allocator;
static LIVE: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);
fn added(n: usize) { let live = LIVE.fetch_add(n, Ordering::Relaxed) + n; PEAK.fetch_max(live, Ordering::Relaxed); }
unsafe impl GlobalAlloc for Allocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let p = System.alloc(layout); if !p.is_null() { added(layout.size()); } p
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        let p = System.alloc_zeroed(layout); if !p.is_null() { added(layout.size()); } p
    }
    unsafe fn dealloc(&self, p: *mut u8, layout: Layout) { LIVE.fetch_sub(layout.size(), Ordering::Relaxed); System.dealloc(p, layout); }
    unsafe fn realloc(&self, p: *mut u8, layout: Layout, n: usize) -> *mut u8 {
        let next = System.realloc(p, layout, n);
        if !next.is_null() { LIVE.fetch_sub(layout.size(), Ordering::Relaxed); added(n); } next
    }
}
#[global_allocator]
static ALLOCATOR: Allocator = Allocator;

#[cfg(windows)]
fn resident_bytes() -> usize {
    #[repr(C)]
    struct Counters { cb: u32, faults: u32, peak: usize, working: usize, paged_peak: usize,
        paged: usize, nonpaged_peak: usize, nonpaged: usize, pagefile: usize, pagefile_peak: usize }
    #[link(name = "psapi")]
    extern "system" { fn GetProcessMemoryInfo(process: *mut std::ffi::c_void, counters: *mut Counters, size: u32) -> i32; }
    #[link(name = "kernel32")]
    extern "system" { fn GetCurrentProcess() -> *mut std::ffi::c_void; }
    let mut counters: Counters = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of::<Counters>() as u32; counters.cb = size;
    assert_ne!(unsafe { GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, size) }, 0);
    counters.working
}
#[cfg(target_os = "linux")]
fn resident_bytes() -> usize {
    let status = fs::read_to_string("/proc/self/status").unwrap();
    status.lines().find_map(|line| line.strip_prefix("VmRSS:").map(|s| s.split_whitespace().next().unwrap().parse::<usize>().unwrap() * 1024)).unwrap()
}
#[cfg(not(any(windows, target_os = "linux")))]
fn resident_bytes() -> usize { 0 }

fn measured<T>(size: usize, run: usize, phase: &str, operation: impl FnOnce() -> T) -> T {
    eprintln!("state-begin\t{size}\t{run}\t{phase}");
    let stopped = Arc::new(AtomicBool::new(false));
    let resident = Arc::new(AtomicUsize::new(resident_bytes()));
    let (signal, peak) = (stopped.clone(), resident.clone());
    let monitor = std::thread::spawn(move || {
        while !signal.load(Ordering::Relaxed) {
            peak.fetch_max(resident_bytes(), Ordering::Relaxed); std::thread::sleep(Duration::from_millis(1));
        }
    });
    let before = LIVE.load(Ordering::Relaxed); PEAK.store(before, Ordering::Relaxed);
    let start = Instant::now(); let result = operation(); let seconds = start.elapsed().as_secs_f64();
    let heap_peak = PEAK.load(Ordering::Relaxed);
    resident.fetch_max(resident_bytes(), Ordering::Relaxed);
    stopped.store(true, Ordering::Relaxed); monitor.join().unwrap();
    println!("state-phase\t{}", json!({"capsules":size,"run":run,"phase":phase,"seconds":seconds,
        "heap_before_bytes":before,"peak_heap_bytes":heap_peak,"peak_resident_bytes":resident.load(Ordering::Relaxed)}));
    std::io::stdout().flush().unwrap(); result
}
fn report(r: Report) -> Value {
    json!({"accepted":r.accepted(),"refusals":r.refusals.iter().map(|d| d.json()).collect::<Vec<_>>(),"skipped":r.skipped,"documents":r.documents})
}

#[test]
#[ignore = "release measurement: use tools/worldgen/time-state.py"]
fn state_phase_timings() {
    assert!(!cfg!(debug_assertions), "measure a release build");
    let size: usize = std::env::var("CAPC_STATE_SIZE").unwrap().parse().unwrap();
    let run: usize = std::env::var("CAPC_STATE_RUN").unwrap().parse().unwrap();
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let directory = root.join("target").join(format!("state-timing-{size}"));
    if !directory.exists() {
        let mut command = Command::new("node");
        command.arg(root.join("tools/worldgen/generate.mjs")).arg(size.to_string()).arg(&directory).arg("cas-s4");
        #[cfg(windows)] { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
        assert!(command.status().unwrap().success());
    }
    let manifest: Value = serde_json::from_slice(&fs::read(directory.join("manifest.json")).unwrap()).unwrap();
    let options = Options { inputs: manifest["inputs"].as_array().unwrap().iter().map(|p| directory.join(p.as_str().unwrap())).collect(), ..Options::default() };
    let mut original = Session::with_world(&options);
    assert!(original.check_documents(&[], 0).accepted());
    let mut change: Value = serde_json::from_slice(&fs::read(directory.join("change-ten.json")).unwrap()).unwrap();
    change["check_only"] = json!(false); let change = change.to_string();
    let expected = report(original.check_full_documents(&[("change-ten", &change)], 0));
    assert_eq!(expected["accepted"], true, "{expected}");
    let binding = original.state_binding(0);
    let bytes = original.save_state(0).unwrap();
    fs::write(directory.join("state.bin"), &bytes).unwrap();
    drop(original);
    let mut restored = measured(size, run, "restore", || Session::restore_state(&bytes, &binding).unwrap());
    let (checked, token) = measured(size, run, "check", || restored.check_change_set("change-ten", &change, 0));
    assert_eq!(report(checked), expected);
    let revision = measured(size, run, "advance", || restored.advance(token.unwrap()).unwrap());
    assert_eq!(revision, 1);
    assert!(restored.check_full_documents(&[], 1).accepted());
}

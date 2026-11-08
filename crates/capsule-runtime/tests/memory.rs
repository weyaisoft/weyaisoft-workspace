// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0039 TST-0024
//! Repeated image replacement releases historical validation data.
use capsule_runtime::Image;
use serde_json::{json, Value};
use std::{
    alloc::{GlobalAlloc, Layout, System},
    sync::atomic::{AtomicUsize, Ordering},
};

struct CountingAllocator;
static LIVE: AtomicUsize = AtomicUsize::new(0);

unsafe impl GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let pointer = System.alloc(layout);
        if !pointer.is_null() {
            LIVE.fetch_add(layout.size(), Ordering::Relaxed);
        }
        pointer
    }
    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        LIVE.fetch_sub(layout.size(), Ordering::Relaxed);
        System.dealloc(pointer, layout);
    }
    unsafe fn realloc(&self, pointer: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        let replacement = System.realloc(pointer, layout, size);
        if !replacement.is_null() {
            LIVE.fetch_sub(layout.size(), Ordering::Relaxed);
            LIVE.fetch_add(size, Ordering::Relaxed);
        }
        replacement
    }
}

#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;

#[test]
fn repeated_load_and_drop_does_not_retain_historical_images() {
    // This binary has one test so other tests cannot affect the live-byte count.
    let mut image: Value = serde_json::from_str(include_str!(
        "../../../capsuleer-schemas/examples/app-image/valid/damp-and-loop.json"
    )).unwrap();
    let load = |image: &Value| {
        drop(Image::load(&serde_json::to_vec(image).unwrap()).unwrap());
    };
    image["text"]["en-GB"]["capsule.monitor.damp.title"]["text"] = json!("x".repeat(1024 * 1024));
    load(&image);
    let warm = LIVE.load(Ordering::Relaxed);
    println!("live bytes after warming: {warm}");
    for revision in 0..4 {
        image["text"]["en-GB"]["capsule.monitor.damp.title"]["text"] = json!(format!("{revision:04}{}", "x".repeat(1024 * 1024 - 4)));
        load(&image);
        let live = LIVE.load(Ordering::Relaxed);
        println!("live bytes after replacement {revision}: {live}");
        assert!(live <= warm + 3 * 1024 * 1024, "historical image data retained: warm={warm}, live={live}");
    }
    // Eviction must not turn a previously refused capsule into an accepted one: it stays left out (goal 6), with
    // the same report, every time.
    image["text"]["en-GB"]["capsule.monitor.damp.title"]["text"] = json!("Monitor Damp");
    image["capsules"]["monitor.damp"]["renderer"] = json!("Not a renderer");
    let left_out = |image: &Value| Image::load(&serde_json::to_vec(image).unwrap()).unwrap().left_out().clone();
    let refusal = left_out(&image);
    assert_eq!(refusal["monitor.damp"].code, "R_SHAPE");
    for _ in 0..2 {
        assert_eq!(left_out(&image), refusal);
    }
}

// trace: REQ-0010
//! The module's memory grows ahead of need (issue 1004). Rust's WebAssembly allocator grows linear memory by only what
//! an allocation lacks, a 64 KiB page or a few at a time, so an image's open grew it thousands of times: 5,850 times
//! for E1's 5,000 nodes. The browser's engine (V8) answers growing memory with a full garbage collection of the page's
//! own heap, which holds the image the host parsed, so each collection costs more as the image grows and there are more
//! of them: the open grew with the square of the image (evidence/BRN-0161/budget-measurements.md, Program size (E)).
//!
//! Here, whenever an allocation grows memory, a further eighth of memory's size, at most 64 MiB, is taken and given
//! straight back, so the allocator holds it free for the allocations that follow and memory grows a few dozen times in
//! an open. What any allocation gets, and every reply, is unchanged; memory holds at most that much more than before.
use core::arch::wasm32::memory_size;
use std::alloc::{GlobalAlloc, Layout, System};

const PAGE: usize = 65_536;
/// The most taken ahead at once.
const MOST: usize = 64 << 20;

pub struct GrowAhead;

/// After a call that started with `before` pages: if memory grew, an eighth of its new size more (at most [`MOST`]) is
/// allocated and freed at once. Freed at the top of memory, it stays with the allocator as free space. When memory
/// can't grow that far the allocation fails quietly and nothing changes.
unsafe fn ahead(before: usize) {
    let now = memory_size(0);
    if now == before {
        return;
    }
    let bytes = (now / 8).saturating_mul(PAGE).min(MOST);
    let Ok(layout) = Layout::from_size_align(bytes, 16) else { return };
    if bytes == 0 {
        return;
    }
    let taken = System.alloc(layout);
    if !taken.is_null() {
        System.dealloc(taken, layout);
    }
}

unsafe impl GlobalAlloc for GrowAhead {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let before = memory_size(0);
        let p = System.alloc(layout);
        ahead(before);
        p
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        let before = memory_size(0);
        let p = System.alloc_zeroed(layout);
        ahead(before);
        p
    }
    unsafe fn dealloc(&self, p: *mut u8, layout: Layout) {
        System.dealloc(p, layout)
    }
    unsafe fn realloc(&self, p: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        let before = memory_size(0);
        let q = System.realloc(p, layout, size);
        ahead(before);
        q
    }
}

#[global_allocator]
static ALLOCATOR: GrowAhead = GrowAhead;

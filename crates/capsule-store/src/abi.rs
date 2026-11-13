// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010
//! The module's plain C ABI for the Convex functions (app/convex/wasm.ts), as capsule-compiler-wasm's: bytes in, bytes
//! out, no imports. The function calls `store_alloc(len)`, writes the request JSON there, calls `store_call(ptr, len)`,
//! reads the result buffer it returns - `[length: u32 LE][status: u8][payload]` - and frees both. Status 0: done, the
//! payload `{"result", "writes", "tables"?}`; 1: refused, the store's reason as text; 2: a malformed request, as text.
//! A panic traps; `store_panic()` then gives its message as a result buffer, for the function's error.
use crate::snapshot::{call, Outcome};
use std::sync::Mutex;

static PANIC: Mutex<String> = Mutex::new(String::new());

fn result(status: u8, payload: &[u8]) -> *mut u8 {
    let mut out = Vec::with_capacity(5 + payload.len());
    out.extend_from_slice(&(1 + payload.len() as u32).to_le_bytes());
    out.push(status);
    out.extend_from_slice(payload);
    let mut out = out.into_boxed_slice();
    let ptr = out.as_mut_ptr();
    std::mem::forget(out);
    ptr
}

#[no_mangle]
pub extern "C" fn store_alloc(len: usize) -> *mut u8 {
    let mut buffer = vec![0u8; len].into_boxed_slice();
    let ptr = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    ptr
}

/// # Safety
/// `ptr` and `len` are a buffer store_alloc gave, or a result buffer with its whole length.
#[no_mangle]
pub unsafe extern "C" fn store_free(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

/// # Safety
/// `ptr` and `len` are a buffer store_alloc gave, holding the request.
#[no_mangle]
pub unsafe extern "C" fn store_call(ptr: *const u8, len: usize) -> *mut u8 {
    std::panic::set_hook(Box::new(|info| { if let Ok(mut held) = PANIC.lock() { *held = info.to_string(); } }));
    let bytes = std::slice::from_raw_parts(ptr, len);
    let request: serde_json::Value = match serde_json::from_slice(bytes) {
        Ok(v) => v,
        Err(e) => return result(2, format!("the request isn't JSON: {e}").as_bytes()),
    };
    match call(&request) {
        Ok(Outcome::Done { result: value, writes, tables }) => {
            let mut payload = serde_json::json!({"result": value, "writes": writes});
            if let Some(tables) = tables { payload["tables"] = tables; }
            result(0, &serde_json::to_vec(&payload).expect("a result serialises"))
        }
        Ok(Outcome::Refused(reason)) => result(1, reason.as_bytes()),
        Err(error) => result(2, error.as_bytes()),
    }
}

/// The last panic's message, after a call trapped.
#[no_mangle]
pub extern "C" fn store_panic() -> *mut u8 {
    let message = PANIC.lock().map(|m| m.clone()).unwrap_or_default();
    result(0, message.as_bytes())
}

// trace: BRN-0007 REQ-0024 ARC-0009 ARC-0014 IMP-0010 TST-0007 BRN-0025 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0023 BRN-0024 BRN-0039 BRN-0012 BRN-0038 REQ-0025 BRN-0022 BRN-0028 REQ-0007 REQ-0011 REQ-0012 REQ-0014
//! The byte-in, bytes-out entry points, run natively, give what capc's own path API gives: the same report for the
//! valid corpus and a refused input, and the same image bytes. The Node harness checks the .wasm build the same way.
use capsule_compiler::{Options, Session};
use capsule_compiler_wasm::{check, emit, report, ACCEPTED, BAD_REQUEST, REFUSED};
use serde_json::json;
use std::{fs, path::{Path, PathBuf}};

fn json_files(dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
    files.sort();
    files
}
fn named(paths: &[PathBuf]) -> Vec<(String, String)> {
    paths.iter().map(|p| (p.display().to_string(), fs::read_to_string(p).unwrap())).collect()
}

/// The request for capc run with `inputs`, its documents read in capc's order under the names capc gives them.
fn request(root: &Path, inputs: &[PathBuf]) -> Vec<u8> {
    let schemas: Vec<(String, String)> = json_files(&root.join("schemas")).iter().map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(), fs::read_to_string(p).unwrap())).collect();
    let mut baseline: Vec<PathBuf> = ["settings", "setting-ledger", "text.en-GB", "core"].iter().map(|n| root.join(format!("catalogue/{n}.json"))).collect();
    baseline.extend(capsule_compiler::setting_migrations(root));
    baseline.extend(json_files(&root.join("themes")));
    // The platform's own capsules, which capc's baseline reads after the themes since PR 755.
    baseline.extend(json_files(&root.join("platform")));
    baseline.extend(json_files(&root.join("examples/valid")));
    serde_json::to_vec(&json!({
        "schemas": schemas,
        "index": fs::read_to_string(root.join("schemas/index.json")).unwrap(),
        "baseline": named(&baseline),
        "inputs": named(inputs),
    }))
    .unwrap()
}

#[test]
fn reports_match_capc() {
    let options = Options::default();
    let root = options.root.clone();
    let mut native = Session::new(&options);
    let accepted = check(&request(&root, &[]));
    assert_eq!(accepted, (ACCEPTED, report(&native.check(&[], 0))));
    let refused = root.join("examples/invalid/ops-unknown.json");
    let (status, payload) = check(&request(&root, std::slice::from_ref(&refused)));
    assert_eq!((status, payload), (REFUSED, report(&native.check(&[refused], 0))));
}

#[test]
fn image_bytes_match_capc() {
    let options = Options::default();
    let expected = capsule_compiler::emit(&options).expect("the valid corpus emits");
    let (status, image) = emit(&request(&options.root, &[]));
    assert_eq!(status, ACCEPTED);
    assert!(image == expected, "the image differs from capc's ({} bytes against {})", image.len(), expected.len());
    // A refused world emits nothing; its report says why.
    let (status, payload) = emit(&request(&options.root, &[options.root.join("examples/invalid/ops-unknown.json")]));
    assert_eq!(status, REFUSED);
    assert!(String::from_utf8(payload).unwrap().contains("\"refusals\":[{"));
}

#[test]
fn the_c_abi_round_trips_and_refuses_a_bad_request() {
    use capsule_compiler_wasm::{capc_alloc, capc_check, capc_free, capc_free_result};
    let call = |bytes: &[u8]| unsafe {
        let ptr = capc_alloc(bytes.len());
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
        let out = capc_check(ptr, bytes.len());
        let len = u32::from_le_bytes([*out, *out.add(1), *out.add(2), *out.add(3)]) as usize;
        let body = std::slice::from_raw_parts(out.add(4), len).to_vec();
        capc_free_result(out);
        capc_free(ptr, bytes.len());
        (body[0], body[1..].to_vec())
    };
    let root = Options::default().root;
    let (status, payload) = call(&request(&root, &[]));
    assert_eq!((status, payload), check(&request(&root, &[])));
    for bad in [&b"{"[..], b"[]", br#"{"schemas": [], "index": "{}", "baseline": [["a"]], "inputs": []}"#, br#"{"schemas": [], "index": "{}", "baseline": [], "inputs": [], "world_revision": -1}"#] {
        let (status, message) = call(bad);
        assert_eq!(status, BAD_REQUEST, "{}", String::from_utf8_lossy(bad));
        assert!(!message.is_empty());
    }
}

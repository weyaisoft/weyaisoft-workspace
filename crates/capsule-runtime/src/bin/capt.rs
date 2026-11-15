// trace: BRN-0026 BRN-0030 REQ-0041 TST-0026
//! capt runs an app image's test capsules (BRN-0130 O3: every build runs them). It loads the image as the app does,
//! runs each test capsule whose id starts with one of the given prefixes in a fresh session (Session::run_test: fixed
//! inputs, stubbed effects, never a real effect), prints one line per test and exits 1 when any doesn't pass or none
//! was found. The CAS build (packages/cas/emit.mjs) runs it on the image it has just emitted.
//!
//! Usage: capt IMAGE [PREFIX ...]   (no prefix runs every test capsule in the image)
use capsule_runtime::{Image, Session};
use serde_json::Value as Json;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(path) = args.first() else {
        eprintln!("Usage: capt IMAGE [PREFIX ...]");
        std::process::exit(2);
    };
    let bytes = std::fs::read(path).unwrap_or_else(|e| { eprintln!("capt: can't read {path}: {e}"); std::process::exit(2) });
    let image = Image::load(&bytes).unwrap_or_else(|r| { eprintln!("capt: {path} doesn't load: {} {}", r.code, r.message); std::process::exit(2) });
    let json: Json = serde_json::from_slice(&bytes).expect("a loaded image is JSON");
    let prefixes = &args[1..];
    let mut tests: Vec<&String> = json["capsules"].as_object().into_iter().flatten()
        .filter(|(id, c)| c["declaration"]["type"]["id"] == "test" && (prefixes.is_empty() || prefixes.iter().any(|p| id.starts_with(p.as_str()))))
        .map(|(id, _)| id).collect();
    tests.sort();
    if tests.is_empty() {
        eprintln!("FAIL capt: no test capsule in {path} starts with {prefixes:?}");
        std::process::exit(1);
    }
    let mut failed = 0;
    for id in &tests {
        let report = Session::new(&image, "en-GB").run_test(id);
        if report["status"] == "pass" {
            println!("PASS {id}");
        } else {
            failed += 1;
            println!("FAIL {id}: {report}");
        }
    }
    println!("{} of {} test capsules pass", tests.len() - failed, tests.len());
    if failed > 0 { std::process::exit(1); }
}

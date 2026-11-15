// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0041 TST-0026
//! Goal 13 (REQ-0041): every CAS script has a test capsule that passes. Every script and program in the CAS package
//! (packages/cas/frame) is named by at least one test capsule in the CAS image, and each of those tests passes when
//! the runtime runs it (Session::run_test: fixed inputs, stubbed effects). A script added without a test, or one
//! whose test stops passing, fails here by name. The image also carries the schema library's example packages (the
//! compiler's baseline); those are the examples' own fixtures, not CAS scripts, so this guard leaves them out.
use capsule_runtime::{Image, Session};
use serde_json::Value as Json;
use std::path::Path;

const IMAGE: &[u8] = include_bytes!("../../../app/cas-image.json");

/// The ids of the CAS package's scripts and programs, read from its source files.
fn cas_scripts() -> Vec<String> {
    let frame = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/cas/frame");
    let mut ids = vec![];
    for entry in std::fs::read_dir(&frame).expect("the CAS package's frame folder") {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|e| e != "json") { continue; }
        let doc: Json = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        if matches!(doc["type"]["id"].as_str(), Some("script" | "program")) {
            ids.push(doc["id"].as_str().unwrap().to_string());
        }
    }
    ids.sort();
    ids
}

#[test]
fn every_cas_script_has_a_passing_test_capsule() {
    let json: Json = serde_json::from_slice(IMAGE).unwrap();
    let image = Image::load(IMAGE).expect("the CAS image loads");
    let capsules = json["capsules"].as_object().unwrap();
    let scripts = cas_scripts();
    assert!(!scripts.is_empty(), "the CAS package has scripts or programs to test");
    let mut untested = vec![];
    let mut failing = vec![];
    for script in &scripts {
        assert!(capsules.contains_key(script), "{script} is in the CAS package but not the CAS image: rebuild it with node packages/cas/emit.mjs");
        let tests: Vec<&String> = capsules
            .iter()
            .filter(|(_, c)| c["declaration"]["type"]["id"] == "test" && c["declaration"]["test"]["target"]["capsule"] == script.as_str())
            .map(|(id, _)| id)
            .collect();
        if tests.is_empty() { untested.push(script.clone()); }
        for id in tests {
            let report = Session::new(&image, "en-GB").run_test(id);
            if report["status"] != "pass" { failing.push(format!("{id}: {report}")); }
        }
    }
    assert!(untested.is_empty(), "CAS scripts with no test capsule: {untested:?}");
    assert!(failing.is_empty(), "CAS test capsules that don't pass:\n{}", failing.join("\n"));
}

/// Issue 598: a script test's expected writes are checked, not just its path. The CAS image's own tests, changed: a
/// wrong count fails, a variable the run never sets fails as not set, and the Tea timer's wake without its later time
/// is refused, since the timer the steep started isn't due yet.
#[test]
fn script_tests_check_the_values_a_run_sets_and_when_a_trigger_runs() {
    let report = |test: &str, change: &dyn Fn(&mut Json)| {
        let mut json: Json = serde_json::from_slice(IMAGE).unwrap();
        change(&mut json["capsules"][test]["declaration"]["test"]);
        let bytes = serde_json::to_vec(&json).unwrap();
        Session::new(&Image::load(&bytes).expect("the changed CAS image loads"), "en-GB").run_test(test)
    };
    let writes = |writes: Json| move |t: &mut Json| t["expect"]["writes"] = writes.clone();
    let wrong = report("cas.tests.tally.check_in", &writes(serde_json::json!({"cas.pages.tally.tonight.count": "49"})));
    assert_eq!(wrong["status"], "fail", "{wrong}");
    assert_eq!(wrong["mismatches"], serde_json::json!([{"kind":"write","subject":"cas.pages.tally.tonight.count","expected":"49","actual":"48"}]), "{wrong}");
    let unset = report("cas.tests.tally.check_in", &writes(serde_json::json!({"cas.pages.tally.tonight.last_guest": "Ada"})));
    assert_eq!(unset["mismatches"], serde_json::json!([{"kind":"write","subject":"cas.pages.tally.tonight.last_guest","expected":"Ada","actual":"not_set"}]), "{unset}");
    let early = report("cas.tests.tea.ready", &|t: &mut Json| { t["triggers"][1].as_object_mut().unwrap().remove("at"); });
    assert_eq!(early["status"], "refused", "{early}");
    assert!(early["refusal"]["reason"].as_str().unwrap().contains("isn't due until"), "{early}");
    // The triggers run in order in one session: a check-in a minute in, then one at the start, would turn the clock back.
    let back = report("cas.tests.tally.check_in", &|t: &mut Json| {
        t["recording"] = serde_json::json!({"at": 1794668400000_i64, "events": []});
        let press = t["triggers"][0].clone();
        t["triggers"][0]["at"] = serde_json::json!(1794668460000_i64);
        t["triggers"].as_array_mut().unwrap().push(press);
    });
    assert_eq!(back["status"], "refused", "{back}");
    assert!(back["refusal"]["reason"].as_str().unwrap().contains("before the trigger before it"), "{back}");
}

/// BRN-0130 O3: the CAS build runs the image's test capsules through capt (packages/cas/emit.mjs). It passes the
/// committed image, and fails, naming the test, once a test's expectation is wrong.
#[test]
fn capt_passes_the_cas_tests_and_fails_the_build_on_a_failing_one() {
    let capt = |image: &[u8]| {
        let dir = std::env::temp_dir().join(format!("capt-{}-{}", std::process::id(), image.len()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("image.json");
        std::fs::write(&path, image).unwrap();
        let mut command = std::process::Command::new(env!("CARGO_BIN_EXE_capt"));
        command.arg(&path).arg("cas.");
        #[cfg(windows)] { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
        let out = command.output().unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        (out.status.success(), String::from_utf8_lossy(&out.stdout).into_owned())
    };
    let (passed, said) = capt(IMAGE);
    assert!(passed, "{said}");
    assert!(said.contains("PASS cas.tests.tally.check_in"), "{said}");
    let mut json: Json = serde_json::from_slice(IMAGE).unwrap();
    json["capsules"]["cas.tests.tally.check_in"]["declaration"]["test"]["expect"]["writes"] = serde_json::json!({"cas.pages.tally.tonight.count": "49"});
    let (passed, said) = capt(&serde_json::to_vec(&json).unwrap());
    assert!(!passed, "{said}");
    assert!(said.contains("FAIL cas.tests.tally.check_in"), "{said}");
}

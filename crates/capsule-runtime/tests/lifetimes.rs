// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 IMP-0011 TST-0022
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 TST-0025
//! Variable lifetimes at run time (decision variable_lifetimes): a run variable is back at its declared value after
//! every run; a session one lasts across the runs of one Session and is gone in a new one (an app restart); a device,
//! person or world one outlasts the Session only through the host, which seeds it on open from its own storage and
//! reads back what runs committed, so a different device or profile starts from what its storage holds. Script locals,
//! shared variables and machine locals follow the same rule.
use capsule_runtime::{Decimal, Image, Inputs, Runtime, Session, Value};
use serde_json::{json, Value as Json};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_793_059_200_000;
const SCRIPT: &str = "qa.keep";
const GO: &str = "qa.keep.go";
const LIFETIMES: [&str; 5] = ["run", "session", "device", "person", "world"];

fn probe(docs: &[(String, Json)], ty: &str, id: &str, op: Json, home: Option<&str>) -> Json {
    compiler_support::probe_capsule(docs, ty, id, Some(op), home.map(|h| json!({"capsule":h,"host":"steps"})))
}
fn port(name: &str, direction: &str) -> Json {
    json!({"name":name,"direction":direction,"value_type":{"kind":"decimal","unit":"count"}})
}
fn wire(from: &str, output: &str, to: &str, input: &str) -> Json {
    json!({"from":{"capsule":from,"port":output},"to":{"capsule":to,"port":input}})
}
fn edge(from: &str, to: &str) -> Json {
    json!({"from":from,"exit":"next","to":to})
}
fn count(n: &str) -> Runtime {
    Runtime::Known(Value::Decimal { value: Decimal::parse(n).unwrap(), unit: "count".into() })
}
fn compiled(docs: &[(String, Json)]) -> Image {
    let bytes = compiler_support::emit(docs).unwrap_or_else(|r| panic!("invalid lifetimes fixture: {:?}", compiler_support::reasons(&r)));
    Image::load(&bytes).unwrap()
}

/// A script that adds one to a local counter of each lifetime (qa.keep.<lifetime>) and to a shared one of each
/// (qa.shared_<lifetime>), and returns each local after its set: out_<lifetime>. When `fails`, a fail step ends it
/// after the sets. Beside it, qa.twice calls it twice in one run and returns the second call's out_<lifetime>.
fn counters(fails: bool) -> Image {
    let mut docs = compiler_support::base();
    let count = json!({"kind":"decimal","unit":"count"});
    let mut script = probe(&docs, "script", SCRIPT, json!({"name":"script","max_effects":0}), None);
    let mut caps = vec![
        probe(&docs, "step", GO, json!({"name":"trigger","on":"call"}), Some(SCRIPT)),
        probe(&docs, "step", "qa.keep.end", json!({"name":"return"}), Some(SCRIPT)),
        probe(&docs, "rule", "qa.keep.one", json!({"name":"const","value_type":count,"value":"1"}), Some(SCRIPT)),
    ];
    let (mut ports, mut wires, mut flow, mut last) = (vec![], vec![], vec![], GO.to_string());
    for lifetime in LIFETIMES {
        for (variable, audience) in [(format!("qa.keep.{lifetime}"), "local"), (format!("qa.shared_{lifetime}"), "shared")] {
            let tail = variable.replace('.', "_");
            let (add, set) = (format!("qa.keep.add_{tail}"), format!("qa.keep.set_{tail}"));
            let mut v = probe(&docs, "variable", &variable,
                json!({"name":"variable","value_type":count,"value":"0","audience":audience,"lifetime":lifetime}), Some(SCRIPT));
            v["ports"] = json!([port("value", "out")]);
            let mut a = probe(&docs, "rule", &add, json!({"name":"math","fn":"add"}), Some(SCRIPT));
            a["ports"] = json!([port("a", "in"), port("b", "in"), port("out", "out")]);
            caps.extend([v, a, probe(&docs, "step", &set, json!({"name":"set","variable":variable}), Some(SCRIPT))]);
            wires.extend([wire(&variable, "value", &add, "a"), wire("qa.keep.one", "out", &add, "b"), wire(&add, "out", &set, "value")]);
            flow.push(edge(&last, &set));
            last = set;
            if audience == "local" {
                ports.push(port(&format!("out_{lifetime}"), "out"));
                wires.push(wire(&variable, "value", "qa.keep.end", &format!("out_{lifetime}")));
            }
        }
    }
    if fails {
        caps.push(probe(&docs, "step", "qa.keep.fail", json!({"name":"fail","code":"refused","reason_key":"capsule.menus.default.title"}), Some(SCRIPT)));
        // The return stays reachable, from a second call trigger, for qa.twice's wires.
        caps.push(probe(&docs, "step", "qa.keep.pass", json!({"name":"trigger","on":"call"}), Some(SCRIPT)));
        flow.extend([edge(&last, "qa.keep.fail"), edge("qa.keep.pass", "qa.keep.end")]);
    } else {
        flow.push(edge(&last, "qa.keep.end"));
    }
    let mut twice = probe(&docs, "script", "qa.twice", json!({"name":"script","max_effects":0}), None);
    twice["ports"] = json!(ports);
    twice["flow"] = json!([edge("qa.twice.go", "qa.twice.first"), edge("qa.twice.first", "qa.twice.second"), edge("qa.twice.second", "qa.twice.end")]);
    twice["wires"] = json!(LIFETIMES.iter().map(|l| wire("qa.twice.second", &format!("out_{l}"), "qa.twice.end", &format!("out_{l}"))).collect::<Vec<_>>());
    caps.extend([twice,
        probe(&docs, "step", "qa.twice.go", json!({"name":"trigger","on":"call"}), Some("qa.twice")),
        probe(&docs, "use", "qa.twice.first", json!({"name":"use","component":SCRIPT,"revision":1}), Some("qa.twice")),
        probe(&docs, "use", "qa.twice.second", json!({"name":"use","component":SCRIPT,"revision":1}), Some("qa.twice")),
        probe(&docs, "step", "qa.twice.end", json!({"name":"return"}), Some("qa.twice"))]);
    script["ports"] = json!(ports);
    script["wires"] = json!(wires);
    script["flow"] = json!(flow);
    caps.push(script);
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().to_string(), c)));
    compiled(&docs)
}

/// One run of the counters script: each local's value after its set, by lifetime.
fn run(session: &mut Session) -> Vec<(&'static str, Runtime)> {
    run_of(session, SCRIPT, GO)
}
fn run_of(session: &mut Session, script: &str, trigger: &str) -> Vec<(&'static str, Runtime)> {
    let run = session.run(script, trigger, &Inputs::new().at(AT)).unwrap();
    assert_eq!(run.failure, None);
    LIFETIMES.iter().map(|l| (*l, run.outputs[&format!("out_{l}")].clone())).collect()
}
fn expect(pairs: &[(&'static str, &str)]) -> Vec<(&'static str, Runtime)> {
    pairs.iter().map(|(l, n)| (*l, count(n))).collect()
}
/// What the host reads back after the runs: (variable, instance, lifetime, value as JSON).
fn lasting(session: &Session) -> Vec<(String, Option<String>, String, Json)> {
    session.lasting().into_iter().map(|l| (l.variable.to_string(), l.instance.map(str::to_string), l.lifetime.to_string(), l.value.to_json())).collect()
}

#[test]
fn each_script_variable_survives_exactly_the_boundaries_its_lifetime_names() {
    let image = counters(false);
    let mut first = Session::new(&image, "en-GB");
    for n in ["1", "2", "3"] {
        // A run local is back at its declared value at every run start; every other local keeps the last run's value.
        assert_eq!(run(&mut first), expect(&[("run", "1"), ("session", n), ("device", n), ("person", n), ("world", n)]));
        // A shared run variable's write ends with its run; the rest commit.
        assert_eq!(first.shared("qa.shared_run"), None);
        assert_eq!(first.shared("qa.shared_session"), Some(&count(n)));
        assert_eq!(first.shared("qa.shared_device"), Some(&count(n)));
    }
    // The host keeps every value but a run one: session values while the app runs, the rest across a restart.
    let held = lasting(&first);
    let three = json!("3");
    assert_eq!(held, ["qa.keep.device", "qa.keep.person", "qa.keep.session", "qa.keep.world",
        "qa.shared_device", "qa.shared_person", "qa.shared_session", "qa.shared_world"].iter()
        .map(|v| (v.to_string(), None, v.rsplit(['.', '_']).next().unwrap().to_string(), three.clone())).collect::<Vec<_>>());
    let stored: Vec<_> = held.iter().filter(|(.., lifetime, _)| lifetime != "session").cloned().collect();

    // A replacement Session on the same page (the image changed): the host carries every value it holds, session ones too.
    let mut replaced = Session::new(&image, "en-GB");
    for (variable, instance, _, value) in &held {
        replaced.keep(variable, instance.as_deref(), value).unwrap();
    }
    assert_eq!(run(&mut replaced), expect(&[("run", "1"), ("session", "4"), ("device", "4"), ("person", "4"), ("world", "4")]));

    // An app restart without the host's values: everything starts from its declared value.
    let mut restarted = Session::new(&image, "en-GB");
    assert_eq!(run(&mut restarted), expect(&[("run", "1"), ("session", "1"), ("device", "1"), ("person", "1"), ("world", "1")]));

    // An app restart on the same device and profile: the host seeds what it stored, and only session values are gone.
    let mut reopened = Session::new(&image, "en-GB");
    for (variable, instance, _, value) in &stored {
        reopened.keep(variable, instance.as_deref(), value).unwrap();
    }
    assert_eq!(reopened.shared("qa.shared_device"), Some(&count("3")));
    assert_eq!(run(&mut reopened), expect(&[("run", "1"), ("session", "1"), ("device", "4"), ("person", "4"), ("world", "4")]));
    assert_eq!(reopened.shared("qa.shared_session"), Some(&count("1")));
    assert_eq!(reopened.shared("qa.shared_device"), Some(&count("4")));

    // Another profile on this device: its person values come from its own storage (none yet), device and world from
    // this device's and everyone's.
    let mut other_profile = Session::new(&image, "en-GB");
    for (variable, instance, _, value) in stored.iter().filter(|(.., lifetime, _)| lifetime != "person") {
        other_profile.keep(variable, instance.as_deref(), value).unwrap();
    }
    assert_eq!(run(&mut other_profile), expect(&[("run", "1"), ("session", "1"), ("device", "4"), ("person", "1"), ("world", "4")]));

    // The same profile on another device: device values come from that device's storage (none yet).
    let mut other_device = Session::new(&image, "en-GB");
    for (variable, instance, _, value) in stored.iter().filter(|(.., lifetime, _)| lifetime != "device") {
        other_device.keep(variable, instance.as_deref(), value).unwrap();
    }
    assert_eq!(run(&mut other_device), expect(&[("run", "1"), ("session", "1"), ("device", "1"), ("person", "4"), ("world", "4")]));
}

#[test]
fn the_host_keeps_only_session_device_person_and_world_values_of_their_own_type() {
    let image = counters(false);
    let mut session = Session::new(&image, "en-GB");
    let refused = |r: Result<(), capsule_runtime::Refusal>| format!("{:?}", r.unwrap_err());
    assert!(refused(session.keep("qa.keep.run", None, &json!("1"))).contains("only session, device, person and world"));
    assert!(refused(session.keep("qa.keep.one", None, &json!("1"))).contains("not a variable"));
    assert!(refused(session.keep("qa.keep.device", None, &json!("lots"))).contains("R_KEPT"));
    assert!(refused(session.keep("qa.keep.device", Some("b"), &json!("1"))).contains("instance"));
    // Nothing refused was kept.
    assert!(session.lasting().is_empty());
}

#[test]
fn a_called_script_keeps_its_lasting_locals_across_calls_in_one_run_and_into_the_next() {
    let image = counters(false);
    let mut session = Session::new(&image, "en-GB");
    // Two calls in one run: the second starts from what the first left; a run local starts over at each call.
    assert_eq!(run_of(&mut session, "qa.twice", "qa.twice.go"), expect(&[("run", "1"), ("session", "2"), ("device", "2"), ("person", "2"), ("world", "2")]));
    assert_eq!(run_of(&mut session, "qa.twice", "qa.twice.go"), expect(&[("run", "1"), ("session", "4"), ("device", "4"), ("person", "4"), ("world", "4")]));
    // Run directly, the script reads what its calls committed.
    assert_eq!(run(&mut session), expect(&[("run", "1"), ("session", "5"), ("device", "5"), ("person", "5"), ("world", "5")]));
}

#[test]
fn a_run_that_ends_in_an_error_commits_no_lasting_value() {
    let image = counters(true);
    let mut session = Session::new(&image, "en-GB");
    session.keep("qa.keep.device", None, &json!("7")).unwrap();
    for _ in 0..2 {
        assert!(session.run(SCRIPT, GO, &Inputs::new().at(AT)).unwrap().failure.is_some());
        assert_eq!(session.shared("qa.shared_session"), None);
        assert_eq!(lasting(&session), vec![("qa.keep.device".to_string(), None, "device".to_string(), json!("7"))]);
    }
}

/// state-machines.json's drag machine, its value local given `lifetime`, and with no reset on entering its initial
/// state, so a start shows the value the instance starts from.
fn drag(lifetime: &str) -> Image {
    let mut docs = compiler_support::world(&["state-machines"]);
    compiler_support::capsule_mut(&mut docs, "casmachines.drag.value")["logic"]["op"]["lifetime"] = json!(lifetime);
    compiler_support::capsule_mut(&mut docs, DRAG)["machine"]["states"][0]["entry"] = json!([]);
    compiled(&docs)
}
const DRAG: &str = "casmachines.drag";
const VALUE: &str = "casmachines.drag.value";
fn dropped(session: &mut Session, instance: Option<&str>, x: i64, y: i64) -> Json {
    let at = Inputs::new().at(AT);
    session.start_machine_instance(DRAG, instance, &at).unwrap();
    let next = at.json("casmachines.drag.next", "x", json!(x)).json("casmachines.drag.next", "y", json!(y));
    session.machine_event_instance(DRAG, instance, "gesture.drag", &next).unwrap().variables[VALUE].to_json()["value"].clone()
}
fn started(session: &mut Session, instance: Option<&str>) -> Json {
    session.start_machine_instance(DRAG, instance, &Inputs::new().at(AT)).unwrap().variables[VALUE].to_json()["value"].clone()
}
fn point(x: i64, y: i64) -> Json {
    json!({"x":x,"y":y})
}

#[test]
fn a_machine_local_survives_exactly_its_lifetimes_boundaries_per_instance() {
    // Run: the drop's write ends with its run.
    let image = drag("run");
    let mut session = Session::new(&image, "en-GB");
    assert_eq!(dropped(&mut session, None, 12, -7), point(0, 0));

    // Session: the instance keeps it, the host carries it into a replacement Session while the app runs, and a
    // restart (no kept values) starts over.
    let image = drag("session");
    let mut session = Session::new(&image, "en-GB");
    assert_eq!(dropped(&mut session, None, 12, -7), point(12, -7));
    let held = lasting(&session);
    assert_eq!(held, vec![(VALUE.to_string(), None, "session".to_string(), point(12, -7))]);
    let mut replaced = Session::new(&image, "en-GB");
    for (variable, instance, _, value) in &held {
        replaced.keep(variable, instance.as_deref(), value).unwrap();
    }
    assert_eq!(started(&mut replaced, None), point(12, -7));
    assert_eq!(started(&mut Session::new(&image, "en-GB"), None), point(0, 0));

    // Device: the host reads it back per instance and seeds it after a restart; an unseeded instance starts over.
    let image = drag("device");
    let mut session = Session::new(&image, "en-GB");
    assert_eq!(dropped(&mut session, None, 12, -7), point(12, -7));
    assert_eq!(dropped(&mut session, Some("b"), 3, 4), point(3, 4));
    let stored = lasting(&session);
    assert_eq!(stored, vec![(VALUE.to_string(), None, "device".to_string(), point(12, -7)),
        (VALUE.to_string(), Some("b".to_string()), "device".to_string(), point(3, 4))]);
    let mut reopened = Session::new(&image, "en-GB");
    for (variable, instance, _, value) in &stored {
        reopened.keep(variable, instance.as_deref(), value).unwrap();
    }
    assert_eq!(started(&mut reopened, None), point(12, -7));
    assert_eq!(started(&mut reopened, Some("b")), point(3, 4));
    assert_eq!(started(&mut reopened, Some("c")), point(0, 0));
    assert_eq!(started(&mut Session::new(&image, "en-GB"), None), point(0, 0));
}

/// #742: a variable whose starting value is written as of a day, in a zone, and a script that returns it unset.
fn seeded() -> Image {
    let mut docs = compiler_support::base();
    let vt = json!({"kind":"list","item":{"kind":"object","fields":{"day":{"kind":"date"},"at":{"kind":"timestamp"}},"required":["day","at"]},"max_items":4});
    let mut script = probe(&docs, "script", "qa.read", json!({"name":"script","max_effects":0}), None);
    script["ports"] = json!([{"name":"out","direction":"out","value_type":vt}]);
    script["flow"] = json!([edge("qa.read.go", "qa.read.end")]);
    script["wires"] = json!([wire("qa.seeded", "value", "qa.read.end", "out")]);
    // 12 Nov 2026 08:10 in London (GMT), written three days before 15 Nov.
    let mut v = probe(&docs, "variable", "qa.seeded", json!({"name":"variable","value_type":vt,
        "value":[{"day":"2026-11-12","at":1_794_471_000_000_i64}],"lifetime":"person","audience":"local",
        "as_of":{"date":"2026-11-15","zone":"Europe/London"}}), Some("qa.read"));
    v["ports"] = json!([{"name":"value","direction":"out","value_type":vt}]);
    let caps = [script, v, probe(&docs, "step", "qa.read.go", json!({"name":"trigger","on":"call"}), Some("qa.read")),
        probe(&docs, "step", "qa.read.end", json!({"name":"return"}), Some("qa.read"))];
    docs.extend(caps.into_iter().map(|c| (c["id"].as_str().unwrap().to_string(), c)));
    compiled(&docs)
}

#[test]
fn a_starting_value_written_as_of_a_day_moves_its_dates_to_the_day_it_is_read() {
    let image = seeded();
    let day = |ms: i64| image.starting("qa.seeded", Some(ms)).unwrap().to_json();
    // Read on the day it was written for, or with no time: as written.
    let written = json!([{"day":"2026-11-12","at":1_794_471_000_000_i64}]);
    assert_eq!(image.starting("qa.seeded", None).unwrap().to_json(), written);
    assert_eq!(day(1_794_787_199_000), written, "23:59:59 on 15 Nov is still that day");
    // 20 Nov 2026 10:00 GMT: five days on, so 17 Nov at 08:10.
    assert_eq!(day(1_795_168_800_000), json!([{"day":"2026-11-17","at":1_794_471_000_000_i64 + 5 * 86_400_000}]));
    // 1 Jul 2027 00:30 BST is still 30 Jun in UTC, but the day is London's: 228 days on, 28 Jun at 08:10 BST (07:10 UTC).
    assert_eq!(day(1_814_398_200_000), json!([{"day":"2027-06-28","at":1_814_166_600_000_i64}]));
    // A run reads it moved too, at the run's time; set, it would be the person's value as set.
    let mut session = Session::new(&image, "en-GB");
    let run = session.run("qa.read", "qa.read.go", &Inputs::new().at(1_795_168_800_000)).unwrap();
    assert_eq!(run.failure, None);
    assert_eq!(run.outputs["out"], Runtime::Known(image.starting("qa.seeded", Some(1_795_168_800_000)).unwrap()));
}

/// FAIL-0115: a variable written as of a day that moves by whole calendar months or years, not days.
fn seeded_by(by: &str, value: Json) -> Image {
    let mut docs = compiler_support::base();
    let vt = json!({"kind":"list","item":{"kind":"object","fields":{"day":{"kind":"date"},"at":{"kind":"timestamp"}},"required":["day","at"]},"max_items":4});
    let mut v = probe(&docs, "variable", "qa.monthly", json!({"name":"variable","value_type":vt,"value":value,"lifetime":"person","audience":"shared",
        "as_of":{"date":"2026-11-17","zone":"Europe/London","by":by}}), None);
    v["ports"] = json!([{"name":"value","direction":"out","value_type":vt}]);
    docs.push((v["id"].as_str().unwrap().to_string(), v));
    compiled(&docs)
}

#[test]
fn fail_0115_a_starting_value_written_as_of_a_day_moves_by_whole_months_or_years_keeping_its_day() {
    // 31 Oct and 1 Nov 2026, 09:00 in London (GMT), written on 17 Nov 2026 to move by months.
    let written = json!([{"day":"2026-10-31","at":1_793_437_200_000_i64},{"day":"2026-11-01","at":1_793_437_200_000_i64 + 86_400_000}]);
    let image = seeded_by("month", written.clone());
    let read = |ms: i64| image.starting("qa.monthly", Some(ms)).unwrap().to_json();
    // Later the same month, as written; the next day in London (1 Dec 00:30 GMT), a month on.
    assert_eq!(read(1_796_079_600_000), written, "30 Nov is still November");
    assert_eq!(read(1_796_085_000_000), json!([{"day":"2026-11-30","at":1_796_029_200_000_i64},{"day":"2026-12-01","at":1_796_029_200_000_i64 + 86_400_000}]),
        "31 Oct has no 31 Nov, so it takes November's last day; 1 Nov becomes 1 Dec");
    // 3 Feb 2027: three months on, so 31 Jan and 1 Feb at 09:00 GMT.
    assert_eq!(read(1_801_648_800_000), json!([{"day":"2027-01-31","at":1_801_386_000_000_i64},{"day":"2027-02-01","at":1_801_386_000_000_i64 + 86_400_000}]));
    // 15 Jun 2027: seven months on, into summer time: 31 May and 1 Jun at 09:00 BST (08:00 UTC).
    assert_eq!(read(1_813_057_200_000), json!([{"day":"2027-05-31","at":1_811_750_400_000_i64},{"day":"2027-06-01","at":1_811_836_800_000_i64}]));
    // By year: 5 Mar 2027 is a year on, whatever the month.
    let yearly = seeded_by("year", json!([{"day":"2026-01-01","at":1_793_437_200_000_i64}]));
    assert_eq!(yearly.starting("qa.monthly", Some(1_804_240_800_000)).unwrap().to_json(),
        json!([{"day":"2027-01-01","at":1_793_437_200_000_i64 + 365 * 86_400_000}]));
    assert_eq!(yearly.starting("qa.monthly", Some(1_796_079_600_000)).unwrap().to_json(), json!([{"day":"2026-01-01","at":1_793_437_200_000_i64}]));
}

// trace: REQ-0010 ARC-0007
//! REQ-0010 point 6 step 2: what map, filter, reduce and use each cost over long lists, natively, so data.list_items'
//! ceiling and default can be set from measurement (evidence/BRN-0161/list-measurements.md). Needs the runtime's
//! measure feature (src/measure.rs), so plain `cargo test` builds nothing here:
//!
//! - `cargo test --offline -p capsule-runtime --features measure --test list_measure` proves the harness measures what
//!   it says, on known answers (README, Measurement).
//! - The same with `--release -- --ignored --nocapture` and LIST_MEASURE_OUT=<folder> runs the full table and writes
//!   native.json, the images and the item lists there, for crates/capsule-runtime-wasm/measure.mjs to run in the
//!   browser's runtime.
//!
//! Each case is compiled by capc at 1,024 items, as an app's would be, then its declared list sizes are widened to the
//! count measured and it is loaded with Image::load_past_ceilings. The items are Lifts' set (docs/apps/lifts.md:
//! id, day, lift, weight and reps), each exactly 74 bytes as Lifts measured, or the same set padded to 1 KB.
#![cfg(feature = "measure")]
use capsule_runtime::{measure, Image, Inputs, Runtime, Session};
use serde_json::{json, Value as Json};
use std::{collections::BTreeMap, sync::OnceLock, time::Instant};
#[path = "../../capsule-compiler/tests/support/mod.rs"]
mod compiler_support;

const AT: i64 = 1_793_059_200_000;
/// The list size every case is compiled at: the schema's ceiling today.
const COMPILED: usize = 1024;
pub const COUNTS: [usize; 4] = [1024, 4096, 16_384, 65_536];
pub const SHAPES: [(&str, usize); 2] = [("set74", 74), ("item1k", 1024)];
const STEP_BUDGET: &str = "logic.step_budget";
const TIME_BUDGET: &str = "logic.time_budget_ms";
const MEMORY: &str = "logic.memory_bytes";
const VALUE: &str = "logic.value_bytes";
/// The run budgets' catalogue ceilings (capsuleer-schemas/catalogue/settings.json); their defaults apply when no value
/// is given.
const CEILINGS: [(&str, u64); 4] = [(STEP_BUDGET, 1_000_000), (TIME_BUDGET, 60_000), (MEMORY, 268_435_456), (VALUE, 16_777_216)];

/// The five cases: each an owner the host runs (a program it evaluates, or a script it runs) and the per-item work.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Op {
    /// map: each set with its weight raised by 2.5 (record_get, const, math add, record_with): a list as large as the input.
    Map,
    /// filter: the sets with reps of 9 or more, a quarter of them (record_get, const, compare).
    Filter,
    /// reduce: the total volume, weight times reps summed (record_get twice, math mul, math add).
    Reduce,
    /// A script's use each over a script component that does map's work: the path issue 978 is about.
    UseEach,
    /// A program's use each over map's component, for comparison with UseEach (issue 962's path, fixed).
    UseEachProgram,
}
pub const OPS: [Op; 5] = [Op::Map, Op::Filter, Op::Reduce, Op::UseEach, Op::UseEachProgram];
impl Op {
    pub fn name(self) -> &'static str {
        match self { Op::Map => "map", Op::Filter => "filter", Op::Reduce => "reduce", Op::UseEach => "use_each_script", Op::UseEachProgram => "use_each_program" }
    }
    /// The program or script the host runs.
    pub fn owner(self) -> &'static str {
        match self { Op::Map => "qa.p.map", Op::Filter => "qa.p.filter", Op::Reduce => "qa.p.reduce", Op::UseEach => "qa.outer", Op::UseEachProgram => "qa.p.each" }
    }
    /// The step budget a run of n items takes, worked out from the case's shape: a program counts every node it works
    /// out, its components' included (src/live.rs, the program meter); a script counts every step it takes, its
    /// callees' included.
    pub fn steps(self, n: u64) -> u64 {
        match self {
            // The list op itself, then the component's members once per item.
            Op::Map | Op::UseEachProgram => 1 + 4 * n,
            Op::Filter => 1 + 3 * n,
            // And the const that gives reduce its initial 0.
            Op::Reduce => 2 + 4 * n,
            // The caller's trigger, use and return, then each callee's trigger and return.
            Op::UseEach => 3 + 2 * n,
        }
    }
}

fn set_type() -> Json {
    json!({"kind":"object","fields":{
        "id":{"kind":"int","min":1,"max":100000,"unit":"count"},"day":{"kind":"date"},
        "lift":{"kind":"text","max_bytes":1024,"format":"plain"},
        "weight":{"kind":"decimal","unit":"none"},"reps":{"kind":"decimal","unit":"none"}},
        "required":["id","day","lift","weight","reps"]})
}
fn list_type() -> Json {
    json!({"kind":"list","item":set_type(),"max_items":COMPILED})
}
fn number() -> Json {
    json!({"kind":"decimal","unit":"none"})
}
fn port(name: &str, direction: &str, value_type: Json) -> Json {
    json!({"name":name,"direction":direction,"value_type":value_type})
}
fn wire(from: &str, output: &str, to: &str, input: &str) -> Json {
    json!({"from":{"capsule":from,"port":output},"to":{"capsule":to,"port":input}})
}
fn edge(from: &str, to: &str) -> Json {
    json!({"from":from,"exit":"next","to":to})
}

/// Capsules, each homed in the program or script named (a program's nodes, a script's steps) or in none.
struct Docs(Vec<(String, Json)>);
impl Docs {
    fn add(&mut self, ty: &str, id: &str, op: Json, home: Option<(&str, &str)>, change: impl FnOnce(&mut Json)) -> &mut Self {
        let home = home.map(|(capsule, host)| json!({"capsule":capsule,"host":host}));
        let mut c = compiler_support::probe_capsule(&self.0, ty, id, Some(op), home);
        change(&mut c);
        self.0.push((id.to_string(), c));
        self
    }
    fn rule(&mut self, id: &str, op: Json, home: (&str, &str), ports: Option<Json>) -> &mut Self {
        self.add("rule", id, op, Some(home), |c| if let Some(p) = ports { c["ports"] = p; })
    }
}

/// Map's per-item work, as a program (`qa.heavier`) or a script (`qa.callee`) with item in and the changed set out.
fn heavier(docs: &mut Docs, owner: &str, host: &str) {
    let (get, step, add, with) = (format!("{owner}.weight"), format!("{owner}.step"), format!("{owner}.add"), format!("{owner}.with"));
    let home = (owner, host);
    docs.rule(&get, json!({"name":"record_get","value_type":set_type(),"field":"weight"}), home, None)
        .rule(&step, json!({"name":"const","value_type":number(),"value":"2.5"}), home, None)
        .rule(&add, json!({"name":"math","fn":"add"}), home, Some(json!([port("a","in",number()),port("b","in",number()),port("out","out",number())])))
        .rule(&with, json!({"name":"record_with","value_type":set_type(),"fields":["weight"]}), home, None);
    let mut wires = vec![wire(owner,"item",&get,"record"), wire(owner,"item",&with,"record"), wire(&get,"out",&add,"a"),
        wire(&step,"out",&add,"b"), wire(&add,"out",&with,"weight")];
    if host == "nodes" {
        wires.push(wire(&with,"out",owner,"out"));
        docs.add("program", owner, json!({"name":"program","max_effects":0}), None, |c| {
            c["ports"] = json!([port("item","in",set_type()),port("out","out",set_type())]);
            c["wires"] = json!(wires);
        });
    } else {
        let (go, end) = (format!("{owner}.go"), format!("{owner}.end"));
        wires.push(wire(&with,"out",&end,"out"));
        docs.add("step", &go, json!({"name":"trigger","on":"call"}), Some(home), |_| {})
            .add("step", &end, json!({"name":"return"}), Some(home), |_| {})
            .add("script", owner, json!({"name":"script","max_effects":0}), None, |c| {
                c["ports"] = json!([port("item","in",set_type()),port("out","out",set_type())]);
                c["flow"] = json!([edge(&go,&end)]);
                c["wires"] = json!(wires);
            });
    }
}

/// A program with items in and the list op's result out.
fn list_program(docs: &mut Docs, program: &str, rule: &str, op: Json, out: Json, extra: impl FnOnce(&mut Docs) -> Vec<Json>) {
    let home = (program, "nodes");
    docs.rule(rule, op, home, None);
    let mut wires = extra(docs);
    wires.extend([wire(program,"items",rule,"items"), wire(rule,"out",program,"out")]);
    docs.add("program", program, json!({"name":"program","max_effects":0}), None, |c| {
        c["ports"] = json!([port("items","in",list_type()),port("out","out",out)]);
        c["wires"] = json!(wires);
    });
}

fn documents(op: Op) -> Vec<(String, Json)> {
    let mut docs = Docs(compiler_support::base());
    let d = &mut docs;
    match op {
        Op::Map => {
            heavier(d, "qa.heavier", "nodes");
            list_program(d, "qa.p.map", "qa.p.map.each", json!({"name":"map","value_type":list_type(),"component":"qa.heavier","revision":1}), list_type(), |_| vec![]);
        }
        Op::Filter => {
            let home = ("qa.many", "nodes");
            d.rule("qa.many.reps", json!({"name":"record_get","value_type":set_type(),"field":"reps"}), home, None)
                .rule("qa.many.nine", json!({"name":"const","value_type":number(),"value":"9"}), home, None)
                .rule("qa.many.ge", json!({"name":"compare","cmp":"ge"}), home, Some(json!([port("a","in",number()),port("b","in",number()),port("out","out",json!({"kind":"bool"}))])))
                .add("program", "qa.many", json!({"name":"program","max_effects":0}), None, |c| {
                    c["ports"] = json!([port("item","in",set_type()),port("out","out",json!({"kind":"bool"}))]);
                    c["wires"] = json!([wire("qa.many","item","qa.many.reps","record"), wire("qa.many.reps","out","qa.many.ge","a"),
                        wire("qa.many.nine","out","qa.many.ge","b"), wire("qa.many.ge","out","qa.many","out")]);
                });
            list_program(d, "qa.p.filter", "qa.p.filter.keep", json!({"name":"filter","value_type":list_type(),"component":"qa.many","revision":1}), list_type(), |_| vec![]);
        }
        Op::Reduce => {
            let home = ("qa.total", "nodes");
            d.rule("qa.total.weight", json!({"name":"record_get","value_type":set_type(),"field":"weight"}), home, None)
                .rule("qa.total.reps", json!({"name":"record_get","value_type":set_type(),"field":"reps"}), home, None)
                .rule("qa.total.volume", json!({"name":"math","fn":"mul"}), home, Some(json!([port("a","in",number()),port("b","in",number()),port("out","out",number())])))
                .rule("qa.total.sum", json!({"name":"math","fn":"add"}), home, Some(json!([port("a","in",number()),port("b","in",number()),port("out","out",number())])))
                .add("program", "qa.total", json!({"name":"program","max_effects":0}), None, |c| {
                    c["ports"] = json!([port("item","in",set_type()),port("accumulator","in",number()),port("out","out",number())]);
                    c["wires"] = json!([wire("qa.total","item","qa.total.weight","record"), wire("qa.total","item","qa.total.reps","record"),
                        wire("qa.total.weight","out","qa.total.volume","a"), wire("qa.total.reps","out","qa.total.volume","b"),
                        wire("qa.total.volume","out","qa.total.sum","a"), wire("qa.total","accumulator","qa.total.sum","b"),
                        wire("qa.total.sum","out","qa.total","out")]);
                });
            list_program(d, "qa.p.reduce", "qa.p.reduce.fold", json!({"name":"reduce","value_type":list_type(),"component":"qa.total","revision":1,"result_type":number()}), number(), |d| {
                d.rule("qa.p.reduce.zero", json!({"name":"const","value_type":number(),"value":"0"}), ("qa.p.reduce", "nodes"), None);
                vec![wire("qa.p.reduce.zero","out","qa.p.reduce.fold","initial")]
            });
        }
        Op::UseEach => {
            heavier(d, "qa.callee", "steps");
            let home = Some(("qa.outer", "steps"));
            d.add("step", "qa.outer.go", json!({"name":"trigger","on":"call"}), home, |_| {})
                .add("use", "qa.outer.call", json!({"name":"use","component":"qa.callee","revision":1,"each":true,"max_items":COMPILED}), home, |c| {
                    c["bindings"] = json!([{"port":"item","source":{"kind":"context","ref":"qa.item"}}]);
                })
                .add("step", "qa.outer.end", json!({"name":"return"}), home, |_| {})
                .add("script", "qa.outer", json!({"name":"script","max_effects":0}), None, |c| {
                    c["ports"] = json!([port("out","out",list_type())]);
                    c["flow"] = json!([edge("qa.outer.go","qa.outer.call"), edge("qa.outer.call","qa.outer.end")]);
                    c["wires"] = json!([wire("qa.outer.call","out","qa.outer.end","out")]);
                });
        }
        Op::UseEachProgram => {
            heavier(d, "qa.heavier", "nodes");
            let home = ("qa.p.each", "nodes");
            d.add("use", "qa.p.each.call", json!({"name":"use","component":"qa.heavier","revision":1,"each":true,"max_items":COMPILED}), Some(home), |_| {})
                .add("program", "qa.p.each", json!({"name":"program","max_effects":0}), None, |c| {
                    c["ports"] = json!([port("items","in",list_type()),port("out","out",list_type())]);
                    c["wires"] = json!([wire("qa.p.each","items","qa.p.each.call","item"), wire("qa.p.each.call","out","qa.p.each","out")]);
                });
        }
    }
    docs.0
}

/// The case's image as capc emits it, at 1,024 items.
pub fn compiled(op: Op) -> &'static [u8] {
    static IMAGES: OnceLock<std::sync::Mutex<BTreeMap<&'static str, &'static [u8]>>> = OnceLock::new();
    let images = IMAGES.get_or_init(Default::default);
    if let Some(bytes) = images.lock().unwrap().get(op.name()) {
        return bytes;
    }
    let bytes = compiler_support::emit(&documents(op)).unwrap_or_else(|r| panic!("{}: {:?}", op.name(), compiler_support::reasons(&r)));
    let bytes: &'static [u8] = Box::leak(bytes.into_boxed_slice());
    images.lock().unwrap().insert(op.name(), bytes);
    bytes
}
/// The image with every list size the case declares (1,024) widened to n.
pub fn widened(op: Op, n: usize) -> Vec<u8> {
    fn widen(v: &mut Json, n: usize) {
        match v {
            Json::Object(map) => for (k, v) in map.iter_mut() {
                if k == "max_items" && v.as_u64() == Some(COMPILED as u64) { *v = json!(n); } else { widen(v, n); }
            },
            Json::Array(items) => items.iter_mut().for_each(|v| widen(v, n)),
            _ => {}
        }
    }
    let mut image: Json = serde_json::from_slice(compiled(op)).unwrap();
    for table in ["capsules", "programs", "scripts"] {
        for (id, entry) in image[table].as_object_mut().unwrap() {
            if id.starts_with("qa.") { widen(entry, n); }
        }
    }
    serde_json::to_vec(&image).unwrap()
}

/// Lifts' set i, padded through its lift name to exactly `bytes` bytes of compact JSON (the size the byte budgets count).
pub fn item(i: usize, bytes: usize) -> Json {
    let mut set = json!({"id": i + 1, "day": "2026-10-06", "lift": "", "weight": format!("{}", 40 + i % 100), "reps": format!("{}", 3 + (i % 4) * 2)});
    let bare = serde_json::to_string(&set).unwrap().len();
    let names = "squat bench press deadlift overhead press ".repeat(32);
    set["lift"] = json!(&names[..bytes - bare]);
    debug_assert_eq!(serde_json::to_string(&set).unwrap().len(), bytes);
    set
}
pub fn items(n: usize, bytes: usize) -> Json {
    Json::Array((0..n).map(|i| item(i, bytes)).collect())
}

/// The budgets a run is given.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Budgets {
    /// None at all (measurement only): the run's true cost.
    None,
    /// Each at its catalogue ceiling.
    Ceilings,
    /// Each at its catalogue default (no value given).
    Defaults,
    /// One budget at a value, the rest at their defaults.
    One(&'static str, u64),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Outcome {
    /// None when the run finished; else the code it ended with.
    pub refused: Option<String>,
    /// Steps it took against logic.step_budget (program nodes, or script steps).
    pub steps: u64,
    pub peak_bytes: u64,
    pub largest_value: u64,
    pub nanos: u128,
    pub out: Option<Runtime>,
}

pub fn run(image: &Image, op: Op, list: &Json, budgets: Budgets) -> Outcome {
    let owner = op.owner();
    let mut inputs = Inputs::new().at(AT);
    inputs = if op == Op::UseEach { inputs.json("qa.outer.call", "item", list.clone()) } else { inputs.json(owner, "items", list.clone()) };
    match budgets {
        Budgets::None => inputs = inputs.unbudgeted(),
        Budgets::Ceilings => for (id, v) in CEILINGS { inputs = inputs.stored("override", owner, id, json!(v)); },
        Budgets::Defaults => {}
        Budgets::One(id, v) => inputs = inputs.stored("override", owner, id, json!(v)),
    }
    let mut session = Session::new(image, "en-GB");
    let code = |r: &Option<Runtime>| r.as_ref().map(|r| match r { Runtime::Error { code, .. } => code.clone(), other => format!("{other:?}") });
    let started = Instant::now();
    let (refused, steps, out) = if op == Op::UseEach {
        // As the app runs a script (src/runtime.ts through the ABI's run): in a chain, so logic.chain_steps applies too.
        let (r, _) = session.run_in_chain(owner, "qa.outer.go", &inputs, None, false).unwrap();
        (code(&r.failure), r.steps.len() as u64, r.outputs.get("out").cloned())
    } else {
        let e = session.evaluate(owner, &inputs).unwrap();
        (code(&e.failure).or_else(|| match e.outputs.get("out") { Some(Runtime::Error { code, .. }) => Some(code.clone()), _ => None }), e.nodes as u64, e.outputs.get("out").cloned())
    };
    let nanos = started.elapsed().as_nanos();
    let m = measure::last();
    Outcome { refused, steps, peak_bytes: m.peak_bytes, largest_value: m.largest_value, nanos, out }
}

fn known(out: &Option<Runtime>) -> Json {
    match out { Some(Runtime::Known(v)) => v.to_json(), other => panic!("not a known value: {other:?}") }
}

/// The harness measures what it says: per-item step counts match the cases' shapes, the outputs are right, and each
/// figure is exactly where the shipped runtime's own budget refuses (the measured value fits, one less is refused);
/// a case over a default budget is refused there, with the code the figures name.
#[test]
fn the_figures_are_the_budgets_own_thresholds() {
    let n = 64;
    for (shape, bytes) in SHAPES {
        let list = items(n, bytes);
        for op in OPS {
            let stock = Image::load(compiled(op)).unwrap();
            let measured = run(&stock, op, &list, Budgets::None);
            let case = format!("{} {shape} x{n}", op.name());
            assert_eq!(measured.refused, None, "{case}");
            assert_eq!(measured.steps, op.steps(n as u64), "{case}: steps");
            let out = known(&measured.out);
            match op {
                Op::Map | Op::UseEach | Op::UseEachProgram => {
                    let raised: Vec<Json> = list.as_array().unwrap().iter().map(|s| {
                        let mut s = s.clone();
                        s["weight"] = json!(format!("{}.5", s["weight"].as_str().unwrap().parse::<u64>().unwrap() + 2));
                        s
                    }).collect();
                    assert_eq!(out, json!(raised), "{case}");
                }
                Op::Filter => assert_eq!(out.as_array().unwrap().len(), n / 4, "{case}"),
                Op::Reduce => {
                    let total: u64 = (0..n).map(|i| (40 + i % 100) as u64 * (3 + (i % 4) * 2) as u64).sum();
                    assert_eq!(out, json!(total.to_string()), "{case}");
                }
            }
            // The largest value is at least the whole list (its compact JSON), which every case reads.
            let list_bytes = serde_json::to_string(&list).unwrap().len() as u64;
            assert!(measured.largest_value >= list_bytes, "{case}: largest {} < list {list_bytes}", measured.largest_value);
            assert!(measured.peak_bytes >= measured.largest_value, "{case}");
            // The loader past the ceilings changes nothing about the run.
            let past = run(&Image::load_past_ceilings(compiled(op)).unwrap(), op, &list, Budgets::None);
            assert_eq!((past.refused, past.steps, past.peak_bytes, past.largest_value), (None, measured.steps, measured.peak_bytes, measured.largest_value), "{case}");
            // Each figure is the budget's own threshold in the shipped runtime; a script, run in a chain as the app runs
            // it, also spends its steps from logic.chain_steps.
            let mut thresholds = vec![(MEMORY, measured.peak_bytes, "memory_budget"), (VALUE, measured.largest_value, "value_size"), (STEP_BUDGET, measured.steps, "step_budget")];
            if op == Op::UseEach { thresholds.push(("logic.chain_steps", measured.steps, "chain_budget")); }
            for (id, figure, code) in thresholds {
                let at = run(&stock, op, &list, Budgets::One(id, figure));
                assert_eq!(at.refused, None, "{case}: {id} at {figure}");
                assert_eq!(at.out, measured.out, "{case}: {id} at {figure}");
                let under = run(&stock, op, &list, Budgets::One(id, figure - 1));
                assert_eq!(under.refused.as_deref(), Some(code), "{case}: {id} at {}", figure - 1);
            }
        }
    }
    // 1,024 sets of 1 KB make a list over the 1 MiB default value size: refused there, by the shipped runtime, at 1,024
    // items and so inside today's list limit, as the figures say.
    let list = items(1024, 1024);
    let figures = run(&Image::load_past_ceilings(&widened(Op::Map, 1024)).unwrap(), Op::Map, &list, Budgets::None);
    assert!(figures.largest_value > 1_048_576);
    let stock = run(&Image::load(compiled(Op::Map)).unwrap(), Op::Map, &list, Budgets::Defaults);
    assert_eq!(stock.refused.as_deref(), Some("value_size"));
    // A list past its declared size is refused by the shipped loader's image and accepted by a widened one.
    let longer = items(COMPILED + 1, 74);
    assert!(run(&Image::load(compiled(Op::Map)).unwrap(), Op::Map, &longer, Budgets::None).refused.is_some());
    assert_eq!(run(&Image::load_past_ceilings(&widened(Op::Map, 4096)).unwrap(), Op::Map, &longer, Budgets::None).refused, None);
    // The shipped loader refuses the widened image; the measurement loader still checks the rest of the schema.
    assert!(Image::load(&widened(Op::Map, 4096)).map_or(true, |image| !image.left_out().is_empty()));
    let mut broken: Json = serde_json::from_slice(&widened(Op::Map, 4096)).unwrap();
    broken["capsules"]["qa.p.map.each"]["declaration"]["logic"]["op"]["component"] = json!(7);
    assert!(Image::load_past_ceilings(&serde_json::to_vec(&broken).unwrap()).is_err());
}

fn median(mut v: Vec<u128>) -> u128 {
    v.sort();
    v[v.len() / 2]
}

/// The full table: every case unbudgeted (its true cost, timed as the median of `LIST_MEASURE_REPEATS` runs, 3 by
/// default), then at the budgets' ceilings and at their defaults. The time budget is checked on a run's recorded clock,
/// which these runs, like the app's, don't give, so it refuses nothing here: the wall time is compared with it instead. Writes LIST_MEASURE_OUT/native.json, the widened
/// images (images/<op>-<n>.json) and the item lists (items/<shape>-<n>.json).
#[test]
#[ignore]
fn table() {
    let out = std::path::PathBuf::from(std::env::var("LIST_MEASURE_OUT").expect("LIST_MEASURE_OUT names the folder to write"));
    let repeats: usize = std::env::var("LIST_MEASURE_REPEATS").map(|r| r.parse().unwrap()).unwrap_or(3);
    std::fs::create_dir_all(out.join("images")).unwrap();
    std::fs::create_dir_all(out.join("items")).unwrap();
    // LIST_MEASURE_COUNTS=256,1024 runs fewer, smaller counts, to try the harness out.
    let counts: Vec<usize> = std::env::var("LIST_MEASURE_COUNTS").map(|c| c.split(',').map(|n| n.trim().parse().unwrap()).collect()).unwrap_or(COUNTS.to_vec());
    // LIST_MEASURE_OPS=use_each_script runs only the cases named (Op::name, comma-separated).
    let ops: Vec<Op> = match std::env::var("LIST_MEASURE_OPS") {
        Ok(names) => names.split(',').map(|name| *OPS.iter().find(|op| op.name() == name.trim()).unwrap_or_else(|| panic!("no case {name}"))).collect(),
        Err(_) => OPS.to_vec(),
    };
    let mut rows = vec![];
    for n in counts {
        let lists: Vec<(&str, Json)> = SHAPES.iter().map(|(shape, bytes)| {
            let list = items(n, *bytes);
            std::fs::write(out.join(format!("items/{shape}-{n}.json")), serde_json::to_vec(&list).unwrap()).unwrap();
            (*shape, list)
        }).collect();
        for op in ops.iter().copied() {
            let bytes = widened(op, n);
            std::fs::write(out.join(format!("images/{}-{n}.json", op.name())), &bytes).unwrap();
            let image = Image::load_past_ceilings(&bytes).unwrap();
            for (shape, list) in &lists {
                let runs: Vec<Outcome> = (0..repeats).map(|_| run(&image, op, list, Budgets::None)).collect();
                let first = &runs[0];
                assert!(runs.iter().all(|r| (r.steps, r.peak_bytes, r.largest_value) == (first.steps, first.peak_bytes, first.largest_value)));
                let ceilings = run(&image, op, list, Budgets::Ceilings);
                let defaults = run(&image, op, list, Budgets::Defaults);
                let row = json!({"op": op.name(), "shape": shape, "n": n, "refused": first.refused, "steps": first.steps,
                    "expected_steps": op.steps(n as u64), "peak_bytes": first.peak_bytes, "largest_value": first.largest_value,
                    "ms": median(runs.iter().map(|r| r.nanos).collect()) as f64 / 1e6,
                    "ms_runs": runs.iter().map(|r| r.nanos as f64 / 1e6).collect::<Vec<_>>(),
                    "at_ceilings": ceilings.refused, "at_defaults": defaults.refused});
                println!("{row}");
                rows.push(row);
            }
        }
    }
    std::fs::write(out.join("native.json"), serde_json::to_vec_pretty(&rows).unwrap()).unwrap();
}

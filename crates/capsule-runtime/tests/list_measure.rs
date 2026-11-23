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
//!
//! REQ-0010 point 6 step 6 adds the run budgets and sizes (evidence/BRN-0161/budget-measurements.md), below `Budgets:`:
//! what a step, a run in a chain, a queued trigger, a waiting run's events, a program's size and a text, file or
//! folder listing cost. `LIST_MEASURE_SET=budgets` makes the `table` test run those instead of the list cases, writing
//! budgets.json and each case's calls for measure.mjs. Beside the byte budget's own count, each case records the real
//! heap a call took, from this test binary's counting allocator (switched on for one untimed run only).
//!
//! `lifts_training_steps` counts the steps Lifts' Training program (packages/apps/lifts) takes on its example log, on a
//! full log at the example's pace and at the most the app lets in, each proved as the step budget's own threshold.
#![cfg(feature = "measure")]
use capsule_runtime::{measure, Image, Inputs, LiveReport, LiveState, Runtime, Session};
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
const CEILINGS: [(&str, u64); 4] = [(STEP_BUDGET, 198_568), (TIME_BUDGET, 10_000), (MEMORY, 79_906_987), (VALUE, 39_953_648)];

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
    let names = "squat bench press deadlift overhead press ".repeat(bytes / 42 + 1);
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
    // 1,024 sets of 1 KB make a list over 1 MiB, which catalogue 15's default value size refused; catalogue 16's default
    // (2,497,103 bytes, Rule B) holds it, so the shipped runtime runs it at its defaults, as the figures say.
    let list = items(1024, 1024);
    let figures = run(&Image::load_past_ceilings(&widened(Op::Map, 1024)).unwrap(), Op::Map, &list, Budgets::None);
    assert!(figures.largest_value > 1_048_576 && figures.largest_value <= 2_497_103, "{}", figures.largest_value);
    let stock = run(&Image::load(compiled(Op::Map)).unwrap(), Op::Map, &list, Budgets::Defaults);
    assert_ne!(stock.refused.as_deref(), Some("value_size"));
    // A list past its declared size is refused by the shipped loader's image and accepted by a widened one.
    let longer = items(COMPILED + 1, 74);
    assert!(run(&Image::load(compiled(Op::Map)).unwrap(), Op::Map, &longer, Budgets::None).refused.is_some());
    assert_eq!(run(&Image::load_past_ceilings(&widened(Op::Map, 4096)).unwrap(), Op::Map, &longer, Budgets::None).refused, None);
    // Since core 35 (PR 984) the app-image schema no longer caps a declared list at 1,024 items: capc checks a declared
    // count against the world's data.list_items (4,963 by default in catalogue 16). So the shipped loader loads the
    // widened image whole too; the measurement loader still checks the rest of the schema.
    assert!(Image::load(&widened(Op::Map, 4096)).is_ok_and(|image| image.left_out().is_empty()));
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
    if std::env::var("LIST_MEASURE_SET").as_deref() == Ok("budgets") {
        return budget_table(&out);
    }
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

// ---------------------------------------------------------------------------------------------------------------------
// Budgets: REQ-0010 point 6 step 6 (evidence/BRN-0161/budget-measurements.md). What a step, a run in a chain, a queued
// trigger, a waiting run's events, a program's size, a text, a file and a folder listing cost, so the run budgets' and
// sizes' ranges can be set from measurement.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

/// The heap each thread allocates, counted only inside [`heap_peak`]: the real memory beside the byte budget's own count.
/// Outside it an allocation pays one thread-local read.
struct Counting;
thread_local! {
    /// (counting, bytes allocated less bytes freed since counting began, the most that reached)
    static HEAP: Cell<(bool, i64, i64)> = const { Cell::new((false, 0, 0)) };
}
fn note(delta: i64) {
    let _ = HEAP.try_with(|h| {
        let (on, live, peak) = h.get();
        if on { h.set((true, live + delta, peak.max(live + delta))); }
    });
}
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let p = unsafe { System.alloc(layout) };
        if !p.is_null() { note(layout.size() as i64); }
        p
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        let p = unsafe { System.alloc_zeroed(layout) };
        if !p.is_null() { note(layout.size() as i64); }
        p
    }
    unsafe fn dealloc(&self, p: *mut u8, layout: Layout) {
        unsafe { System.dealloc(p, layout) };
        note(-(layout.size() as i64));
    }
    unsafe fn realloc(&self, p: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        let q = unsafe { System.realloc(p, layout, size) };
        if !q.is_null() { note(size as i64 - layout.size() as i64); }
        q
    }
}
#[global_allocator]
static COUNTING: Counting = Counting;

/// What `f` returns, and the most heap its thread held at once while it ran, above what was live when it began. Bytes
/// it freed that were allocated before it began count against it, so this is never more than it really took.
pub fn heap_peak<T>(f: impl FnOnce() -> T) -> (T, u64) {
    HEAP.with(|h| h.set((true, 0, 0)));
    let out = f();
    let (_, _, peak) = HEAP.with(|h| h.replace((false, 0, 0)));
    (out, peak.max(0) as u64)
}

/// A measurement world: the catalogue with each `raised` setting's range raised to at least its number (measurement
/// only, for sizes past a shipped ceiling) and, when `limits` names any, packages/platform's platform.settings holding
/// them as the world's values (their ranges raised the same way).
fn measure_world(raised: &[(&str, u64)], limits: &[(&str, u64)]) -> Vec<(String, Json)> {
    let mut docs = compiler_support::base();
    let mut edited = None;
    for (name, doc) in docs.iter_mut() {
        if name != "catalogue/settings.json" { continue }
        let version = doc["version"].as_u64();
        for setting in doc["settings"].as_array_mut().unwrap() {
            for (id, value) in raised.iter().chain(limits) {
                if setting["id"] == *id && setting["value_type"]["max"].as_u64().is_some_and(|max| max < *value) {
                    setting["value_type"]["max"] = json!(value);
                    edited = version;
                }
            }
        }
    }
    // The ledger records each catalogue version's hash, so an edited catalogue's version loses its record here: this
    // world's catalogue is the measurement's, not a release.
    if let Some(version) = edited {
        let ledger = &mut docs.iter_mut().find(|(name, _)| name == "catalogue/setting-ledger.json").unwrap().1;
        ledger["versions"].as_array_mut().unwrap().retain(|r| r["version"].as_u64() != Some(version));
    }
    if !limits.is_empty() {
        let platform = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/platform");
        for name in ["platform.settings.json", "text.en-GB.json"] {
            let mut doc: Json = serde_json::from_str(&std::fs::read_to_string(platform.join(name)).unwrap()).unwrap();
            if name == "platform.settings.json" {
                for (id, value) in limits { doc["values"][*id] = json!(value); }
            }
            docs.push((format!("packages/platform/{name}"), doc));
        }
    }
    docs
}

/// capc's check and emit of a world, as the store's save runs it: the image or the reasons it was refused, the time and
/// the most heap it took.
fn compile(docs: &[(String, Json)]) -> (Result<Vec<u8>, Vec<String>>, f64, u64) {
    let started = Instant::now();
    let (image, heap) = heap_peak(|| compiler_support::emit(docs).map_err(|r| compiler_support::reasons(&r)));
    (image, started.elapsed().as_secs_f64() * 1e3, heap)
}

/// Every bound `key` the image's qa. entries declare at `from`, set to `to`.
fn widen_bounds(image: &[u8], bounds: &[(&str, u64, u64)]) -> Vec<u8> {
    fn widen(v: &mut Json, bounds: &[(&str, u64, u64)]) {
        match v {
            Json::Object(map) => for (k, v) in map.iter_mut() {
                match bounds.iter().find(|(key, from, _)| k == key && v.as_u64() == Some(*from)) {
                    Some((_, _, to)) => *v = json!(to),
                    None => widen(v, bounds),
                }
            },
            Json::Array(items) => items.iter_mut().for_each(|v| widen(v, bounds)),
            _ => {}
        }
    }
    let mut image: Json = serde_json::from_slice(image).unwrap();
    for table in ["capsules", "programs", "scripts"] {
        for (id, entry) in image[table].as_object_mut().unwrap() {
            if id.starts_with("qa.") { widen(entry, bounds); }
        }
    }
    serde_json::to_vec(&image).unwrap()
}

fn emitted(docs: &[(String, Json)], what: &str) -> Vec<u8> {
    compiler_support::emit(docs).unwrap_or_else(|r| panic!("{what}: {:?}", compiler_support::reasons(&r)))
}
fn failure_code(r: &Option<Runtime>) -> Option<String> {
    match r { Some(Runtime::Error { code, .. }) => Some(code.clone()), Some(other) => Some(format!("{other:?}")), None => None }
}
fn bool_type() -> Json { json!({"kind":"bool"}) }

/// B: a script of three steps (trigger, set a shared variable, return), so each run commits and gives its chain back.
fn chain_docs() -> Vec<(String, Json)> {
    let mut d = Docs(compiler_support::base());
    let home = Some(("qa.chain", "steps"));
    let text = json!({"kind":"text","max_bytes":16,"format":"plain"});
    d.add("step", "qa.chain.go", json!({"name":"trigger","on":"call"}), home, |_| {})
        .add("step", "qa.chain.keep", json!({"name":"set","variable":"qa.chain.done"}), home, |_| {})
        .add("step", "qa.chain.end", json!({"name":"return"}), home, |_| {})
        .add("variable", "qa.chain.seen", json!({"name":"variable","value_type":text,"value":"one","lifetime":"session","audience":"shared"}), home, |_| {})
        .add("variable", "qa.chain.done", json!({"name":"variable","value_type":text,"value":"","lifetime":"session","audience":"shared"}), home, |_| {})
        .add("script", "qa.chain", json!({"name":"script","max_effects":0}), None, |c| {
            c["flow"] = json!([edge("qa.chain.go","qa.chain.keep"), edge("qa.chain.keep","qa.chain.end")]);
            c["wires"] = json!([wire("qa.chain.seen","value","qa.chain.keep","value")]);
        });
    d.0
}
/// n runs of the chain script, each handed the chain the last gave back, as the app's host does, with
/// logic.chain_length at `length`. What they ended with: how many finished, and the last one's failure.
pub fn chain_runs(image: &Image, n: usize, length: u64) -> Json {
    let inputs = Inputs::new().at(AT).stored("override", "qa.chain", "logic.chain_length", json!(length));
    let mut session = Session::new(image, "en-GB");
    let (mut chain, mut finished, mut last) = (None, 0, None);
    for _ in 0..n {
        let (run, spent) = session.run_in_chain("qa.chain", "qa.chain.go", &inputs, chain.take(), false).unwrap();
        last = failure_code(&run.failure);
        if last.is_none() { finished += 1; }
        chain = spent;
    }
    json!({"finished": finished, "last": last})
}

/// C: a script that waits 1 ms, then keeps the 1 KB note its trigger carried; triggers that come while it runs queue.
fn queue_docs() -> Vec<(String, Json)> {
    let mut d = Docs(compiler_support::base());
    let home = Some(("qa.queue", "steps"));
    let text = json!({"kind":"text","max_bytes":1024,"format":"plain"});
    d.add("step", "qa.queue.go", json!({"name":"trigger","on":"call"}), home, |_| {})
        .add("step", "qa.queue.hold", json!({"name":"wait","duration_ms":1}), home, |_| {})
        .add("step", "qa.queue.keep", json!({"name":"set","variable":"qa.queue.note"}), home, |c| {
            c["bindings"] = json!([{"port":"value","source":{"kind":"context","ref":"qa.note"}}]);
        })
        .add("step", "qa.queue.end", json!({"name":"return"}), home, |_| {})
        .add("variable", "qa.queue.note", json!({"name":"variable","value_type":text,"value":"","lifetime":"session","audience":"shared"}), home, |_| {})
        .add("script", "qa.queue", json!({"name":"script","max_effects":0}), None, |c| {
            c["flow"] = json!([edge("qa.queue.go","qa.queue.hold"), edge("qa.queue.hold","qa.queue.keep"),
                json!({"from":"qa.queue.hold","exit":"catch","to":"qa.queue.end"}), edge("qa.queue.keep","qa.queue.end")]);
        });
    d.0
}
/// The note every queued trigger carries: 1 KB.
pub fn queue_note() -> Json { json!("q".repeat(1024)) }
/// A trigger of the queue script, carrying the note, with logic.queue_length at `capacity`.
pub fn queue_trigger(capacity: u64) -> Inputs {
    Inputs::new().at(AT).json("qa.queue.keep", "value", queue_note()).stored("override", "qa.queue", "logic.queue_length", json!(capacity))
}
fn count(reports: &[LiveReport], state: LiveState) -> usize {
    reports.iter().filter(|r| r.state == state).count()
}
/// The first trigger starts a run that waits; n more come while it waits. Then the host's clock moves on 1 ms at a time
/// until every run has ended. Gives what happened, the time queuing took, the time the queue took to run out, and (when
/// `heap`) the most heap the queued triggers took.
pub fn queue_runs(image: &Image, n: usize, capacity: u64, heap: bool) -> (Json, f64, f64, u64) {
    let mut session = Session::new(image, "en-GB");
    let trigger = queue_trigger(capacity);
    let first = session.live_run("qa.queue", "qa.queue.go", &trigger, "qa.button", None, false).unwrap();
    let started = Instant::now();
    let queue = |session: &mut Session| {
        let mut reports = vec![];
        for _ in 0..n { reports.extend(session.live_run("qa.queue", "qa.queue.go", &trigger, "qa.button", None, false).unwrap()); }
        reports
    };
    let (reports, held) = if heap { heap_peak(|| queue(&mut session)) } else { (queue(&mut session), 0) };
    let queue_ms = started.elapsed().as_secs_f64() * 1e3;
    let started = Instant::now();
    let mut finished = 0;
    for k in 1..=(n as i64 + 1) {
        finished += count(&session.live_time(AT + k).unwrap(), LiveState::Finished);
    }
    let drain_ms = started.elapsed().as_secs_f64() * 1e3;
    let check = json!({"first": count(&first, LiveState::Waiting), "queued": count(&reports, LiveState::Queued),
        "dropped": count(&reports, LiveState::Dropped), "finished": finished, "left": session.live_runs().len()});
    (check, queue_ms, drain_ms, held)
}

/// D: a script that waits at a debounce on presses (each press restarts its quiet period), up to 300 s, in a world whose
/// data.list_items is `list_items` when given.
fn wait_docs(list_items: Option<u64>) -> Vec<(String, Json)> {
    let limits: Vec<(&str, u64)> = list_items.map(|n| ("data.list_items", n)).into_iter().collect();
    let mut d = Docs(measure_world(&[], &limits));
    let home = Some(("qa.wait", "steps"));
    d.add("step", "qa.wait.go", json!({"name":"trigger","on":"call"}), home, |_| {})
        .add("step", "qa.wait.hold", json!({"name":"debounce","event":"gesture.press","duration_ms":50,"timeout_ms":300000}), home, |_| {})
        .add("step", "qa.wait.end", json!({"name":"return"}), home, |_| {})
        .add("script", "qa.wait", json!({"name":"script","max_effects":0}), None, |c| {
            c["values"] = json!({"logic.wait_timeout_ms": 300000});
            c["flow"] = json!([edge("qa.wait.go","qa.wait.hold"), edge("qa.wait.hold","qa.wait.end"),
                json!({"from":"qa.wait.hold","exit":"catch","to":"qa.wait.end"})]);
        });
    d.0
}
pub const PRESS: &str = "gesture.press";
pub fn press() -> Json { json!({"capsule":"qa.elsewhere"}) }
/// The live run's state as the ABI names it.
fn state_name(state: &LiveState) -> String {
    format!("{state:?}").to_lowercase()
}
/// The run starts and waits; then `events` presses come 10 ms apart, each inside the 50 ms quiet period, so the run
/// records each and waits on. Gives the run's state after the last, the time all the events took, the last one's time,
/// and (when `heap`) the most heap the waiting run took while it recorded them.
pub fn wait_runs(image: &Image, events: usize, heap: bool) -> (Json, f64, f64, u64) {
    let mut session = Session::new(image, "en-GB");
    let mut state = session.live_run("qa.wait", "qa.wait.go", &Inputs::new().at(AT), "qa.button", None, false).unwrap();
    let started = Instant::now();
    let mut last_ms = 0.0;
    let mut record = |session: &mut Session, state: &mut Vec<LiveReport>| {
        for k in 1..=events as i64 {
            let one = Instant::now();
            *state = session.live_event(PRESS, AT + 10 * k, &press()).unwrap();
            last_ms = one.elapsed().as_secs_f64() * 1e3;
        }
    };
    let held = if heap { heap_peak(|| record(&mut session, &mut state)).1 } else { record(&mut session, &mut state); 0 };
    let total_ms = started.elapsed().as_secs_f64() * 1e3;
    let report = state.last().expect("each event reports the waiting run");
    let check = json!({"state": state_name(&report.state), "failure": report.run.as_ref().and_then(|r| failure_code(&r.failure)),
        "events": events});
    (check, total_ms, last_ms, held)
}

/// The most not rules one program of E1 holds in a chain.
const PART: usize = 4000;
/// What logic.max_nodes counts in E1's program of `n` not rules: the rules, and the programs they are cut into.
fn node_count(n: usize) -> u64 {
    (n + if n > PART { n.div_ceil(PART) } else { 0 }) as u64
}
/// E1: a program of `n` not rules in a chain, its own logic.max_nodes at `max_nodes`. Only a program holds wires, and it
/// lists at most 4,096 (capsule.schema.json), so past 4,000 nodes the chain is cut into programs of at most 4,000 nested
/// in it, which logic.max_nodes counts as its own nodes, wired one into the next.
fn nodes_docs(n: usize, max_nodes: u64) -> Vec<(String, Json)> {
    let mut d = Docs(measure_world(&[("logic.max_nodes", max_nodes)], &[]));
    fn chain(d: &mut Docs, program: &str, from: usize, to: usize, home: Option<(&str, &str)>, max_nodes: u64) {
        let mut wires = vec![wire(program, "in", &format!("qa.nodes.n{from}"), "in")];
        for i in from..to {
            d.rule(&format!("qa.nodes.n{i}"), json!({"name":"not"}), (program, "nodes"), None);
            if i > from { wires.push(wire(&format!("qa.nodes.n{}", i - 1), "out", &format!("qa.nodes.n{i}"), "in")); }
        }
        wires.push(wire(&format!("qa.nodes.n{}", to - 1), "out", program, "out"));
        d.add("program", program, json!({"name":"program","max_effects":0}), home, |c| {
            c["ports"] = json!([port("in","in",bool_type()),port("out","out",bool_type())]);
            c["wires"] = json!(wires);
            c["values"] = json!({"logic.max_nodes": max_nodes});
        });
    }
    if n <= PART {
        chain(&mut d, "qa.nodes", 0, n, None, max_nodes);
        return d.0;
    }
    let parts: Vec<String> = (0..n.div_ceil(PART)).map(|j| format!("qa.nodes.p{j}")).collect();
    for (j, part) in parts.iter().enumerate() {
        chain(&mut d, part, j * PART, ((j + 1) * PART).min(n), Some(("qa.nodes", "nodes")), max_nodes);
    }
    let mut wires = vec![wire("qa.nodes", "in", &parts[0], "in")];
    wires.extend(parts.windows(2).map(|w| wire(&w[0], "out", &w[1], "in")));
    wires.push(wire(parts.last().unwrap(), "out", "qa.nodes", "out"));
    d.add("program", "qa.nodes", json!({"name":"program","max_effects":0}), None, |c| {
        c["ports"] = json!([port("in","in",bool_type()),port("out","out",bool_type())]);
        c["wires"] = json!(wires);
        c["values"] = json!({"logic.max_nodes": max_nodes});
    });
    d.0
}
/// E2: programs nested `depth` uses deep: qa.d0 is one not rule, and each qa.dK uses qa.d(K-1). Each program's own
/// logic.max_depth is `max_depth`.
fn depth_docs(depth: usize, max_depth: u64) -> Vec<(String, Json)> {
    let mut d = Docs(measure_world(&[("logic.max_depth", max_depth)], &[]));
    fn program(d: &mut Docs, id: &str, wires: Vec<Json>, max_depth: u64) {
        d.add("program", id, json!({"name":"program","max_effects":0}), None, |c| {
            c["ports"] = json!([port("in","in",bool_type()),port("out","out",bool_type())]);
            c["wires"] = json!(wires);
            c["values"] = json!({"logic.max_depth": max_depth});
        });
    }
    d.rule("qa.d0.not", json!({"name":"not"}), ("qa.d0", "nodes"), None);
    program(&mut d, "qa.d0", vec![wire("qa.d0","in","qa.d0.not","in"), wire("qa.d0.not","out","qa.d0","out")], max_depth);
    for k in 1..=depth {
        let (id, inner, call) = (format!("qa.d{k}"), format!("qa.d{}", k - 1), format!("qa.d{k}.use"));
        d.add("use", &call, json!({"name":"use","component":inner,"revision":1}), Some((id.as_str(), "nodes")), |_| {});
        program(&mut d, &id, vec![wire(&id,"in",&call,"in"), wire(&call,"out",&id,"out")], max_depth);
    }
    d.0
}
/// E3: the program's input wired to `k` not rules and each of those into one all rule: `k` wires out of the input and
/// `k` into the all, its own logic.max_fan_in and logic.max_fan_out at `fan` (and logic.max_nodes at least k + 1).
fn fan_docs(k: usize, fan: u64) -> Vec<(String, Json)> {
    let nodes = (k as u64 + 1).max(500);
    let mut d = Docs(measure_world(&[("logic.max_fan_in", fan), ("logic.max_fan_out", fan), ("logic.max_nodes", nodes)], &[]));
    let home = ("qa.fan", "nodes");
    d.rule("qa.fan.all", json!({"name":"all"}), home, None);
    let mut wires = vec![];
    for i in 0..k {
        let not = format!("qa.fan.n{i}");
        d.rule(&not, json!({"name":"not"}), home, None);
        wires.extend([wire("qa.fan", "in", &not, "in"), wire(&not, "out", "qa.fan.all", "in")]);
    }
    wires.push(wire("qa.fan.all", "out", "qa.fan", "out"));
    d.add("program", "qa.fan", json!({"name":"program","max_effects":0}), None, |c| {
        c["ports"] = json!([port("in","in",bool_type()),port("out","out",bool_type())]);
        c["wires"] = json!(wires);
        c["values"] = json!({"logic.max_fan_in": fan, "logic.max_fan_out": fan, "logic.max_nodes": nodes});
    });
    d.0
}

/// F1: a variable whose starting value is a text of `bytes` bytes, in a world whose data.text_bytes is `text_bytes`.
fn text_docs(bytes: usize, text_bytes: u64) -> Vec<(String, Json)> {
    let mut d = Docs(measure_world(&[], &[("data.text_bytes", text_bytes)]));
    d.add("variable", "qa.text", json!({"name":"variable","value_type":{"kind":"text","max_bytes":bytes,"format":"plain"},
        "value":"t".repeat(bytes),"lifetime":"session","audience":"shared"}), None, |_| {});
    d.0
}

fn handle_type() -> Json {
    json!({"kind":"object","fields":{"name":{"kind":"text","max_bytes":255,"format":"plain"},
        "type":{"kind":"text","max_bytes":255,"format":"plain"},"size":{"kind":"int","min":0,"max":{"limit":"data.file_bytes"},"unit":"count"},
        "hash":{"kind":"text","max_bytes":64,"format":"plain"}},"required":["name","type","size","hash"]})
}
/// F2: a script that reads the CSV file the person picked into records of an id and a body and keeps them, as an app
/// reads one (csv_read reads only from its script's file.opened trigger), in a world whose data.file_bytes is
/// `file_bytes`.
fn csv_docs(file_bytes: u64) -> Vec<(String, Json)> {
    let mut d = Docs(measure_world(&[], &[("data.file_bytes", file_bytes)]));
    let row = json!({"kind":"object","fields":{"id":{"kind":"int","min":1,"max":1000000,"unit":"count"},
        "body":{"kind":"text","max_bytes":1024,"format":"plain"}},"required":["id","body"]});
    let rows = json!({"kind":"list","item":row,"max_items":COMPILED});
    let home = Some(("qa.csv", "steps"));
    d.add("step", "qa.csv.opened", json!({"name":"trigger","on":"event","ref":"file.opened","from":["qa.csv"]}), home, |_| {})
        .add("rule", "qa.csv.read", json!({"name":"csv_read","value_type":rows}), home, |_| {})
        .add("step", "qa.csv.keep", json!({"name":"set","variable":"qa.csv.rows"}), home, |_| {})
        .add("step", "qa.csv.end", json!({"name":"return"}), home, |_| {})
        .add("variable", "qa.csv.rows", json!({"name":"variable","value_type":rows,"value":[],"lifetime":"session","audience":"shared"}), home, |_| {})
        .add("script", "qa.csv", json!({"name":"script","max_effects":0,"files":["read"]}), None, |c| {
            c["flow"] = json!([edge("qa.csv.opened","qa.csv.keep"), edge("qa.csv.keep","qa.csv.end")]);
            c["wires"] = json!([wire("qa.csv.opened","file","qa.csv.read","file"), wire("qa.csv.read","records","qa.csv.keep","value")]);
        });
    d.0
}
/// The file.opened trigger for a CSV, with its content given as the person's pick.
pub fn csv_opened(text: &str) -> Inputs {
    Inputs::new().at(AT).json("qa.csv.opened", "capsule", json!("qa.csv")).json("qa.csv.opened", "file", file_handle(text)).file(text)
}
/// One read of a CSV with no budget, run in a chain as the app runs a script: its figures, and how many rows it kept.
pub fn csv_run(image: &Image, text: &str) -> (Outcome, usize) {
    let mut session = Session::new(image, "en-GB");
    let inputs = csv_opened(text).unbudgeted();
    let started = Instant::now();
    let run = match session.run_in_chain("qa.csv", "qa.csv.opened", &inputs, None, false) {
        Ok((run, _)) => run,
        // A file past data.file_bytes is refused at the trigger, before the run starts.
        Err(r) => return (Outcome { refused: Some(r.code.to_string()), steps: 0, peak_bytes: 0, largest_value: 0, nanos: 0, out: None }, 0),
    };
    let nanos = started.elapsed().as_nanos();
    let m = measure::last();
    let rows = session.shared("qa.csv.rows").and_then(|v| v.known()).and_then(|v| v.to_json().as_array().map(Vec::len)).unwrap_or(0);
    (Outcome { refused: failure_code(&run.failure), steps: run.steps.len() as u64, peak_bytes: m.peak_bytes, largest_value: m.largest_value, nanos, out: None }, rows)
}
/// A CSV of at most `bytes` bytes: a header, then rows of an id and a body padding each row to 1 KB. Gives the text and
/// its row count.
pub fn csv(bytes: usize) -> (String, usize) {
    let mut text = String::from("id,body\n");
    let mut rows = 0;
    while text.len() + 1024 <= bytes {
        rows += 1;
        let head = format!("{rows},");
        text.push_str(&head);
        text.push_str(&"b".repeat(1023 - head.len()));
        text.push('\n');
    }
    (text, rows)
}
pub fn file_handle(text: &str) -> Json {
    json!({"name":"rows.csv","type":"text/csv","size":text.len(),"hash":capsule_compiler::content_hash(text.as_bytes())})
}

/// F3: a program mapping a folder's listing (file handles, as folder.listed gives them) to their names, in a world whose
/// data.list_items is `list_items`.
fn folder_docs(list_items: u64) -> Vec<(String, Json)> {
    let mut d = Docs(measure_world(&[], &[("data.list_items", list_items)]));
    let name = json!({"kind":"text","max_bytes":255,"format":"plain"});
    let handles = json!({"kind":"list","item":handle_type(),"max_items":{"limit":"data.list_items"}});
    let names = json!({"kind":"list","item":name,"max_items":{"limit":"data.list_items"}});
    d.rule("qa.name.get", json!({"name":"record_get","value_type":handle_type(),"field":"name"}), ("qa.name", "nodes"), None)
        .add("program", "qa.name", json!({"name":"program","max_effects":0}), None, |c| {
            c["ports"] = json!([port("item","in",handle_type()),port("out","out",name)]);
            c["wires"] = json!([wire("qa.name","item","qa.name.get","record"), wire("qa.name.get","out","qa.name","out")]);
        });
    d.rule("qa.folder.names", json!({"name":"map","value_type":handles,"component":"qa.name","revision":1}), ("qa.folder", "nodes"), None)
        .add("program", "qa.folder", json!({"name":"program","max_effects":0}), None, |c| {
            c["ports"] = json!([port("files","in",handles),port("out","out",names)]);
            c["wires"] = json!([wire("qa.folder","files","qa.folder.names","items"), wire("qa.folder.names","out","qa.folder","out")]);
        });
    d.0
}
/// A folder's listing of `n` files, each handle as folder.listed gives it (a name, a type, a size and a 64-character hash).
pub fn listing(n: usize) -> Json {
    Json::Array((0..n).map(|i| json!({"name": format!("statement-{i:06}.csv"), "type": "text/csv", "size": 1000 + i,
        "hash": format!("{i:064x}")})).collect())
}

/// One evaluation of a program with no budget: its figures, as `run` gives them for the list cases.
pub fn evaluate(image: &Image, program: &str, inputs: &Inputs) -> Outcome {
    let mut session = Session::new(image, "en-GB");
    let inputs = inputs.clone().unbudgeted();
    let started = Instant::now();
    let e = match session.evaluate(program, &inputs) {
        Ok(e) => e,
        Err(r) => return Outcome { refused: Some(r.code.to_string()), steps: 0, peak_bytes: 0, largest_value: 0, nanos: started.elapsed().as_nanos(), out: None },
    };
    let nanos = started.elapsed().as_nanos();
    let m = measure::last();
    let refused = failure_code(&e.failure).or_else(|| match e.outputs.get("out") { Some(Runtime::Error { code, .. }) => Some(code.clone()), _ => None });
    Outcome { refused, steps: e.nodes as u64, peak_bytes: m.peak_bytes, largest_value: m.largest_value, nanos, out: e.outputs.get("out").cloned() }
}

/// The harness's budget cases measure what they say, each on a known pass and a known fail.
#[test]
fn the_budget_cases_measure_what_they_say() {
    // The counting allocator: 1 MiB allocated reads at least 1 MiB; nothing allocated reads under 4 KiB.
    let (_, big) = heap_peak(|| std::hint::black_box(vec![1u8; 1 << 20]));
    assert!(big >= 1 << 20, "{big}");
    let (_, none) = heap_peak(|| std::hint::black_box(7));
    assert!(none < 4096, "{none}");

    // A2: map over items of 4 KiB, its lift text widened past 1 KB: the steps of the 74-byte case, each figure the
    // shipped runtime's own threshold.
    let image = Image::load_past_ceilings(&widen_bounds(compiled(Op::Map), &[("max_bytes", 1024, 4096)])).unwrap();
    let list = items(8, 4096);
    let measured = run(&image, Op::Map, &list, Budgets::None);
    assert_eq!((measured.refused.clone(), measured.steps), (None, Op::Map.steps(8)));
    assert!(measured.largest_value >= serde_json::to_string(&list).unwrap().len() as u64);
    assert_eq!(run(&image, Op::Map, &list, Budgets::One(VALUE, measured.largest_value)).refused, None);
    let under = run(&image, Op::Map, &list, Budgets::One(VALUE, measured.largest_value - 1));
    assert_eq!(under.refused.as_deref(), Some("value_size"));

    // B: 8 runs fit a chain of 8; with logic.chain_length 7 the eighth is refused chain_budget.
    let image = Image::load(&emitted(&chain_docs(), "chain")).unwrap();
    assert_eq!(chain_runs(&image, 8, 8), json!({"finished": 8, "last": null}));
    assert_eq!(chain_runs(&image, 8, 7), json!({"finished": 7, "last": "chain_budget"}));

    // C: 8 triggers queue behind a waiting run with logic.queue_length 8, and all 9 runs end; with 7, one is dropped.
    let image = Image::load(&emitted(&queue_docs(), "queue")).unwrap();
    let (check, ..) = queue_runs(&image, 8, 8, false);
    assert_eq!(check, json!({"first": 1, "queued": 8, "dropped": 0, "finished": 9, "left": 0}));
    let (check, ..) = queue_runs(&image, 8, 7, false);
    assert_eq!(check["dropped"], 1, "{check}");
    // Each queued trigger's 1 KB note is held: 8 hold at least 8 KiB.
    let (.., held) = queue_runs(&image, 8, 8, true);
    assert!(held >= 8 * 1024, "{held}");

    // D: 8 presses are recorded and the run waits on; a ninth past data.list_items 8 ends it.
    let image = Image::load(&emitted(&wait_docs(Some(8)), "wait")).unwrap();
    let (check, ..) = wait_runs(&image, 8, false);
    assert_eq!(check, json!({"state": "waiting", "failure": null, "events": 8}));
    let (check, ..) = wait_runs(&image, 9, false);
    assert_ne!(check["state"], "waiting", "{check}");

    // E1: 40 nodes compile at logic.max_nodes 40 and are refused at 39; the run works out each node once.
    let image = Image::load(&compile(&nodes_docs(40, 40)).0.unwrap()).unwrap();
    let e = evaluate(&image, "qa.nodes", &Inputs::new().at(AT).json("qa.nodes", "in", json!(true)));
    assert_eq!((e.refused.clone(), e.steps), (None, 40));
    assert_eq!(known(&e.out), json!(true), "an even number of nots gives back the input");
    let refused = compile(&nodes_docs(40, 39)).0.unwrap_err();
    assert!(refused.iter().any(|r| r.contains("logic.max_nodes")), "{refused:?}");
    // Past the shipped ceiling, in a measurement world that raises it.
    if let Err(r) = compile(&nodes_docs(5001, node_count(5001))).0 { panic!("5,001 nodes: {:?}", &r[..r.len().min(5)]); }

    // E2: 6 uses deep compile at logic.max_depth 6 and are refused at 5.
    let image = Image::load(&compile(&depth_docs(6, 6)).0.unwrap()).unwrap();
    let e = evaluate(&image, "qa.d6", &Inputs::new().at(AT).json("qa.d6", "in", json!(true)));
    assert_eq!((e.refused.clone(), known(&e.out)), (None, json!(false)));
    let refused = compile(&depth_docs(6, 5)).0.unwrap_err();
    assert!(refused.iter().any(|r| r.contains("logic.max_depth")), "{refused:?}");

    // E3: 40 wires out of the input and into the all compile at fan 40 and are refused at 39.
    let image = Image::load(&compile(&fan_docs(40, 40)).0.unwrap()).unwrap();
    let e = evaluate(&image, "qa.fan", &Inputs::new().at(AT).json("qa.fan", "in", json!(true)));
    assert_eq!((e.refused.clone(), known(&e.out)), (None, json!(false)));
    let refused = compile(&fan_docs(40, 39)).0.unwrap_err();
    assert!(refused.iter().any(|r| r.contains("logic.max_fan_in")) && refused.iter().any(|r| r.contains("logic.max_fan_out")), "{refused:?}");

    // F1: a 20,000-byte starting text compiles in a world whose data.text_bytes is 20,000 and is refused at 19,999.
    assert!(compile(&text_docs(20_000, 20_000)).0.is_ok());
    let refused = compile(&text_docs(20_000, 19_999)).0.unwrap_err();
    assert!(refused.iter().any(|r| r.contains("data.text_bytes")), "{refused:?}");

    // F2: every row of a CSV becomes a record; a file one byte over data.file_bytes is refused.
    let (text, rows) = csv(8 * 1024);
    let image = Image::load(&emitted(&csv_docs(text.len() as u64), "csv")).unwrap();
    let (read, kept) = csv_run(&image, &text);
    assert_eq!((read.refused, kept), (None, rows));
    let image = Image::load(&emitted(&csv_docs(text.len() as u64 - 1), "csv")).unwrap();
    let (read, kept) = csv_run(&image, &text);
    assert!(read.refused.is_some() && kept == 0, "{:?}", read.refused);

    // F3: a listing of 40 files maps to their 40 names, each file costing the same nodes.
    let image = Image::load(&emitted(&folder_docs(2499), "folder")).unwrap();
    let e = evaluate(&image, "qa.folder", &Inputs::new().at(AT).json("qa.folder", "files", listing(40)));
    assert_eq!(e.refused, None);
    assert_eq!(known(&e.out)[39], json!("statement-000039.csv"));
    let longer = evaluate(&image, "qa.folder", &Inputs::new().at(AT).json("qa.folder", "files", listing(41)));
    assert_eq!(longer.steps - e.steps, (e.steps - 1) / 40, "{} then {}", e.steps, longer.steps);
}

/// The 1-minute load average when a case starts (Linux; none elsewhere), recorded beside it.
fn load() -> Option<f64> {
    std::fs::read_to_string("/proc/loadavg").ok().and_then(|l| l.split_whitespace().next()?.parse().ok())
}
fn ms(nanos: u128) -> f64 { nanos as f64 / 1e6 }
fn median_f(mut v: Vec<f64>) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    v[v.len() / 2]
}

/// The budget cases' table (LIST_MEASURE_SET=budgets): each case's timed runs (the median of LIST_MEASURE_REPEATS, 3),
/// one untimed run counting its heap, and the 1-minute load when it started. LIST_MEASURE_CASES picks cases and sizes,
/// for example `a1=1024 c=64,1024` (every case at its plan's sizes when unset). Writes budgets.json and, for each case
/// the browser's runtime runs, its plan in plans/ with the images and inputs it reads.
fn budget_table(out: &std::path::Path) {
    let repeats: usize = std::env::var("LIST_MEASURE_REPEATS").map(|r| r.parse().unwrap()).unwrap_or(3);
    for dir in ["images", "items", "plans"] { std::fs::create_dir_all(out.join(dir)).unwrap(); }
    let chosen: Option<BTreeMap<String, Vec<usize>>> = std::env::var("LIST_MEASURE_CASES").ok().map(|cases| cases.split_whitespace().map(|case| {
        let (name, sizes) = case.split_once('=').unwrap_or((case, ""));
        (name.to_string(), sizes.split(',').filter(|s| !s.is_empty()).map(|s| s.parse().unwrap()).collect())
    }).collect());
    let sizes = |case: &str, plan: &[usize]| -> Vec<usize> {
        match &chosen {
            None => plan.to_vec(),
            Some(cases) => match cases.get(case) { Some(s) if !s.is_empty() => s.clone(), Some(_) => plan.to_vec(), None => vec![] },
        }
    };
    let write = |path: &str, bytes: &[u8]| std::fs::write(out.join(path), bytes).unwrap();
    let mut rows: Vec<Json> = vec![];
    let mut push = |row: Json| { println!("{row}"); rows.push(row); };

    // A1: PR 982's list cases.
    for n in sizes("a1", &[1024, 4096, 16_384]) {
        for op in OPS {
            let image_path = format!("images/{}-{n}.json", op.name());
            let bytes = widened(op, n);
            write(&image_path, &bytes);
            let image = Image::load_past_ceilings(&bytes).unwrap();
            for (shape, item_bytes) in SHAPES {
                let items_path = format!("items/{shape}-{n}.json");
                let list = items(n, item_bytes);
                write(&items_path, &serde_json::to_vec(&list).unwrap());
                push(list_row(out, "a1", op, &image, &image_path, &list, &items_path, shape, n, repeats));
            }
        }
    }
    // A2: map over 64 items of growing size, its lift text widened to each.
    for size in sizes("a2", &[16_384, 65_536, 262_144]) {
        let image_path = format!("images/map-text-{size}.json");
        let bytes = widen_bounds(compiled(Op::Map), &[("max_bytes", 1024, size as u64)]);
        write(&image_path, &bytes);
        let image = Image::load_past_ceilings(&bytes).unwrap();
        let items_path = format!("items/text-{size}-64.json");
        let list = items(64, size);
        write(&items_path, &serde_json::to_vec(&list).unwrap());
        push(list_row(out, "a2", Op::Map, &image, &image_path, &list, &items_path, &format!("text{size}"), 64, repeats));
    }
    // B: runs in one chain.
    let chain_image = emitted(&chain_docs(), "chain");
    for n in sizes("b", &[64, 1024]) {
        let image = Image::load(&chain_image).unwrap();
        let at = load();
        let times: Vec<f64> = (0..repeats).map(|_| { let t = Instant::now(); chain_runs(&image, n, n as u64); t.elapsed().as_secs_f64() * 1e3 }).collect();
        let (check, heap) = heap_peak(|| chain_runs(&image, n, n as u64));
        write("images/chain.json", &chain_image);
        let plan = json!({"kind": "chain", "image": "images/chain.json", "script": "qa.chain", "trigger": "qa.chain.go", "n": n,
            "inputs": {"at": AT, "stored": [["override", "qa.chain", "logic.chain_length", n]]}, "check": check});
        write(&format!("plans/b-{n}.json"), &serde_json::to_vec(&plan).unwrap());
        push(json!({"case": "b", "size": n, "load": at, "check": check, "ms": median_f(times.clone()), "ms_runs": times,
            "per_ms": median_f(times) / n as f64, "heap_bytes": heap, "plan": format!("plans/b-{n}.json")}));
    }
    // C: queued triggers.
    let queue_image = emitted(&queue_docs(), "queue");
    for n in sizes("c", &[64, 1024, 4096]) {
        let image = Image::load(&queue_image).unwrap();
        let at = load();
        let runs: Vec<(Json, f64, f64, u64)> = (0..repeats).map(|_| queue_runs(&image, n, n as u64, false)).collect();
        let (check, .., held) = queue_runs(&image, n, n as u64, true);
        write("images/queue.json", &queue_image);
        let plan = json!({"kind": "queue", "image": "images/queue.json", "script": "qa.queue", "trigger": "qa.queue.go", "n": n,
            "inputs": {"at": AT, "ports": [["qa.queue.keep", "value", queue_note()]], "stored": [["override", "qa.queue", "logic.queue_length", n]]},
            "check": check});
        write(&format!("plans/c-{n}.json"), &serde_json::to_vec(&plan).unwrap());
        push(json!({"case": "c", "size": n, "load": at, "check": check,
            "queue_ms": median_f(runs.iter().map(|r| r.1).collect()), "drain_ms": median_f(runs.iter().map(|r| r.2).collect()),
            "queue_runs": runs.iter().map(|r| r.1).collect::<Vec<_>>(), "drain_runs": runs.iter().map(|r| r.2).collect::<Vec<_>>(),
            "heap_bytes": held, "plan": format!("plans/c-{n}.json")}));
    }
    // D: a waiting run's events.
    let wait_image = emitted(&wait_docs(None), "wait");
    for n in sizes("d", &[64, 1024, 2499]) {
        let image = Image::load(&wait_image).unwrap();
        let at = load();
        let runs: Vec<(Json, f64, f64, u64)> = (0..repeats).map(|_| wait_runs(&image, n, false)).collect();
        let (check, .., held) = wait_runs(&image, n, true);
        write("images/wait.json", &wait_image);
        let plan = json!({"kind": "wait", "image": "images/wait.json", "script": "qa.wait", "trigger": "qa.wait.go", "n": n,
            "event": PRESS, "payload": press(), "inputs": {"at": AT}, "check": check});
        write(&format!("plans/d-{n}.json"), &serde_json::to_vec(&plan).unwrap());
        push(json!({"case": "d", "size": n, "load": at, "check": check,
            "ms": median_f(runs.iter().map(|r| r.1).collect()), "last_ms": median_f(runs.iter().map(|r| r.2).collect()),
            "ms_runs": runs.iter().map(|r| r.1).collect::<Vec<_>>(), "heap_bytes": held, "plan": format!("plans/d-{n}.json")}));
    }
    // E0: the measurement world alone, compiled: what every compile below pays before its own capsules.
    for _ in sizes("e0", &[0]) {
        let docs = compiler_support::base();
        let at = load();
        let compiles: Vec<(Result<Vec<u8>, Vec<String>>, f64, u64)> = (0..repeats).map(|_| compile(&docs)).collect();
        let bytes = compiles[0].0.clone().unwrap_or_else(|r| panic!("e0: {r:?}"));
        push(json!({"case": "e0", "size": 0, "load": at, "image_bytes": bytes.len(),
            "compile_ms": median_f(compiles.iter().map(|c| c.1).collect()), "compile_runs": compiles.iter().map(|c| c.1).collect::<Vec<_>>(),
            "compile_heap_bytes": compiles[0].2}));
    }
    // E: program sizes, compiled and run.
    let program_cases: [(&str, &[usize], &dyn Fn(usize) -> Vec<(String, Json)>, &dyn Fn(usize) -> String); 3] = [
        ("e1", &[500, 2000, 5000, 8000], &|n| nodes_docs(n, node_count(n)), &|_| "qa.nodes".to_string()),
        ("e2", &[4, 16, 64], &|n| depth_docs(n, n as u64), &|n| format!("qa.d{n}")),
        ("e3", &[32, 128, 256, 512], &|n| fan_docs(n, n as u64), &|_| "qa.fan".to_string()),
    ];
    for (case, plan_sizes, docs_of, program_of) in program_cases {
        for n in sizes(case, plan_sizes) {
            let docs = docs_of(n);
            let program = program_of(n);
            let at = load();
            let compiles: Vec<(Result<Vec<u8>, Vec<String>>, f64, u64)> = (0..repeats).map(|_| compile(&docs)).collect();
            let bytes = compiles[0].0.clone().unwrap_or_else(|r| panic!("{case} {n}: {r:?}"));
            let image_path = format!("images/{case}-{n}.json");
            write(&image_path, &bytes);
            let image = Image::load(&bytes).unwrap();
            let inputs = Inputs::new().at(AT).json(&program, "in", json!(true));
            let evals: Vec<Outcome> = (0..repeats).map(|_| evaluate(&image, &program, &inputs)).collect();
            let (_, eval_heap) = heap_peak(|| evaluate(&image, &program, &inputs));
            let first = &evals[0];
            let check = json!({"refused": first.refused, "steps": first.steps, "peak_bytes": first.peak_bytes, "largest_value": first.largest_value});
            // These images need no measurement loader, so the browser's runtime opens them as the app does (Image::load),
            // and its open is timed too: an image grows with its programs' size.
            let plan = json!({"kind": "evaluate", "image": image_path, "past_ceilings": false, "program": program,
                "inputs": {"at": AT, "ports": [[program, "in", true]]}, "check": check});
            write(&format!("plans/{case}-{n}.json"), &serde_json::to_vec(&plan).unwrap());
            push(json!({"case": case, "size": n, "load": at, "check": check, "image_bytes": bytes.len(),
                "compile_ms": median_f(compiles.iter().map(|c| c.1).collect()), "compile_runs": compiles.iter().map(|c| c.1).collect::<Vec<_>>(),
                "compile_heap_bytes": compiles[0].2, "ms": median_f(evals.iter().map(|e| ms(e.nanos)).collect()),
                "ms_runs": evals.iter().map(|e| ms(e.nanos)).collect::<Vec<_>>(), "heap_bytes": eval_heap, "plan": format!("plans/{case}-{n}.json")}));
        }
    }
    // F1: a starting text, compiled.
    for size in sizes("f1", &[16_384, 65_536, 262_144]) {
        let docs = text_docs(size, size as u64);
        let at = load();
        let compiles: Vec<(Result<Vec<u8>, Vec<String>>, f64, u64)> = (0..repeats).map(|_| compile(&docs)).collect();
        let bytes = compiles[0].0.clone().unwrap_or_else(|r| panic!("f1 {size}: {r:?}"));
        push(json!({"case": "f1", "size": size, "load": at, "image_bytes": bytes.len(),
            "compile_ms": median_f(compiles.iter().map(|c| c.1).collect()), "compile_runs": compiles.iter().map(|c| c.1).collect::<Vec<_>>(),
            "compile_heap_bytes": compiles[0].2}));
    }
    // F2: a CSV read.
    for size in sizes("f2", &[1 << 20, 4 << 20, 16 << 20]) {
        let (text, rows) = csv(size);
        let bytes = widen_bounds(&emitted(&csv_docs(size as u64), "csv"), &[("max_items", COMPILED as u64, rows as u64)]);
        let image_path = format!("images/csv-{size}.json");
        write(&image_path, &bytes);
        let file_path = format!("items/csv-{size}.csv");
        write(&file_path, text.as_bytes());
        let image = Image::load_past_ceilings(&bytes).unwrap();
        let at = load();
        let reads: Vec<(Outcome, usize)> = (0..repeats).map(|_| csv_run(&image, &text)).collect();
        let (_, heap) = heap_peak(|| csv_run(&image, &text));
        let (first, kept) = &reads[0];
        assert_eq!((first.refused.clone(), *kept), (None, rows), "f2 {size}");
        let check = json!({"refused": first.refused, "steps": first.steps, "peak_bytes": first.peak_bytes, "largest_value": first.largest_value});
        let plan = json!({"kind": "run", "image": image_path, "script": "qa.csv", "trigger": "qa.csv.opened",
            "inputs": {"at": AT, "ports": [["qa.csv.opened", "capsule", "qa.csv"], ["qa.csv.opened", "file", file_handle(&text)]],
                "files": [{"$text": file_path}]}, "check": check});
        write(&format!("plans/f2-{size}.json"), &serde_json::to_vec(&plan).unwrap());
        push(json!({"case": "f2", "size": size, "file_bytes": text.len(), "rows": rows, "load": at, "check": check,
            "ms": median_f(reads.iter().map(|r| ms(r.0.nanos)).collect()), "ms_runs": reads.iter().map(|r| ms(r.0.nanos)).collect::<Vec<_>>(),
            "heap_bytes": heap, "plan": format!("plans/f2-{size}.json")}));
    }
    // F3: a folder's listing.
    let folder_image = emitted(&folder_docs(16_000), "folder");
    for n in sizes("f3", &[1000, 4000, 16_000]) {
        write("images/folder.json", &folder_image);
        let image = Image::load(&folder_image).unwrap();
        let items_path = format!("items/listing-{n}.json");
        let files = listing(n);
        write(&items_path, &serde_json::to_vec(&files).unwrap());
        let inputs = Inputs::new().at(AT).json("qa.folder", "files", files);
        let at = load();
        let evals: Vec<Outcome> = (0..repeats).map(|_| evaluate(&image, "qa.folder", &inputs)).collect();
        let (_, heap) = heap_peak(|| evaluate(&image, "qa.folder", &inputs));
        let first = &evals[0];
        let check = json!({"refused": first.refused, "steps": first.steps, "peak_bytes": first.peak_bytes, "largest_value": first.largest_value});
        let plan = json!({"kind": "evaluate", "image": "images/folder.json", "program": "qa.folder",
            "inputs": {"at": AT, "ports": [["qa.folder", "files", {"$file": items_path}]]}, "check": check});
        write(&format!("plans/f3-{n}.json"), &serde_json::to_vec(&plan).unwrap());
        push(json!({"case": "f3", "size": n, "load": at, "check": check,
            "ms": median_f(evals.iter().map(|e| ms(e.nanos)).collect()), "ms_runs": evals.iter().map(|e| ms(e.nanos)).collect::<Vec<_>>(),
            "heap_bytes": heap, "plan": format!("plans/f3-{n}.json")}));
    }
    std::fs::write(out.join("budgets.json"), serde_json::to_vec_pretty(&rows).unwrap()).unwrap();
}

/// One list case's row (A1, A2): its true cost timed, its heap counted, and the plan the browser's runtime runs.
#[allow(clippy::too_many_arguments)]
fn list_row(out: &std::path::Path, case: &str, op: Op, image: &Image, image_path: &str, list: &Json, items_path: &str, shape: &str, n: usize, repeats: usize) -> Json {
    let at = load();
    let runs: Vec<Outcome> = (0..repeats).map(|_| run(image, op, list, Budgets::None)).collect();
    let (_, heap) = heap_peak(|| run(image, op, list, Budgets::None));
    let first = &runs[0];
    assert!(runs.iter().all(|r| (r.steps, r.peak_bytes, r.largest_value) == (first.steps, first.peak_bytes, first.largest_value)));
    let check = json!({"refused": first.refused, "steps": first.steps, "peak_bytes": first.peak_bytes, "largest_value": first.largest_value});
    let owner = op.owner();
    let (kind, port) = if op == Op::UseEach { ("run", json!(["qa.outer.call", "item", {"$file": items_path}])) } else { ("evaluate", json!([owner, "items", {"$file": items_path}])) };
    let mut plan = json!({"kind": kind, "image": image_path, "inputs": {"at": AT, "ports": [port]}, "check": check});
    if op == Op::UseEach { plan["script"] = json!(owner); plan["trigger"] = json!("qa.outer.go"); } else { plan["program"] = json!(owner); }
    let plan_path = format!("plans/{case}-{}-{shape}-{n}.json", op.name());
    std::fs::write(out.join(&plan_path), serde_json::to_vec(&plan).unwrap()).unwrap();
    json!({"case": case, "op": op.name(), "shape": shape, "size": n, "load": at, "check": check,
        "ms": median_f(runs.iter().map(|r| ms(r.nanos)).collect()), "ms_runs": runs.iter().map(|r| ms(r.nanos)).collect::<Vec<_>>(),
        "heap_bytes": heap, "plan": plan_path})
}

// Lifts' step budget (REQ-0010 point 6 step 6, Rule B): packages/apps/lifts/blank.training.json declares
// logic.step_budget 200,000, over Rule B's ceiling of 198,568. How many steps does Training take on the heaviest log a
// person meets? Counted as the program meter counts them (src/live.rs, Meter::over): the nodes a program's evaluation
// works out, its components and list items included, read from the evaluation's own record (Evaluation::nodes), on the
// path the app's runtime takes (capsule-runtime-wasm's evaluate calls Session::evaluate).

/// The day `days` days after 1970-01-01, as YYYY-MM-DD (the proleptic Gregorian calendar).
fn civil(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", yoe + era * 400 + i64::from(m <= 2), m, d)
}
/// Lifts' example today, 17 Nov 2026, as days since 1970.
const LIFTS_TODAY: i64 = 20_774;
const LIFTS: &str = "blank.training";

/// The Lifts world as its store compiles it: the base, the platform's own capsules (capsuleer-schemas/platform) and
/// packages/platform, then packages/apps/lifts. packages/agent, which every world also takes in, is left out: none of
/// its capsules is Training's or one Training reads.
fn lifts_world() -> Vec<(String, Json)> {
    let mut docs = compiler_support::base();
    for folder in ["platform", "../packages/platform", "../packages/apps/lifts"] {
        for name in compiler_support::json_in(folder) {
            let path = format!("{folder}/{name}");
            docs.push((path.trim_start_matches("../").to_string(), compiler_support::read(&path)));
        }
    }
    docs
}
/// A Lifts variable's shipped starting value (the example log).
fn lifts_value(id: &str) -> Json {
    compiler_support::read(format!("../packages/apps/lifts/{id}.json"))["logic"]["op"]["value"].clone()
}
fn decimal(s: &Json) -> f64 {
    s.as_str().unwrap().parse().unwrap()
}

/// A log in Lifts' own shapes. `past` is each earlier day's sets, oldest first, as (template, count): template 0 is the
/// example log's first day (13 sets: back squat, bench press, barbell row), 1 its second (11 sets: deadlift, overhead
/// press, barbell row), each cycled to `count` sets. The open day is template 0 cycled to `open` sets. Days are two
/// apart, the last one two days before today. Gives the variables Training reads, as the host gives them.
struct Log {
    variables: Vec<(&'static str, Json)>,
    past_sets: usize,
}
fn lifts_log(past: &[(usize, usize)], open: usize, progress: &str) -> Log {
    let example = lifts_value("blank.past-days");
    let sessions = lifts_value("blank.past-sessions");
    let order: Vec<String> = lifts_value("blank.past-points").as_array().unwrap().iter().map(|p| p["lift"].as_str().unwrap().to_string()).collect();
    let mut id = 0;
    let mut sets_of = |template: usize, n: usize, day: &str| -> Vec<Json> {
        let from = example[template]["sets"].as_array().unwrap();
        (0..n).map(|i| { id += 1; let mut s = from[i % from.len()].clone(); s["id"] = json!(id); s["day"] = json!(day); s }).collect()
    };
    let (mut days, mut session_rows, mut points) = (vec![], vec![], BTreeMap::<String, Vec<Json>>::new());
    for (i, &(template, n)) in past.iter().enumerate() {
        let day = civil(LIFTS_TODAY - 2 * (past.len() - i) as i64);
        let sets = sets_of(template, n, &day);
        let volume: f64 = sets.iter().map(|s| decimal(&s["weight"]) * decimal(&s["reps"])).sum();
        let mut session = sessions[template].clone();
        session["day"] = json!(day);
        session["sets"] = json!(n);
        session["volume"] = json!(format!("{volume}"));
        session_rows.push(session);
        for lift in &order {
            let mine: Vec<&Json> = sets.iter().filter(|s| s["lift"] == json!(lift)).collect();
            let Some(top) = mine.iter().map(|s| decimal(&s["weight"])).reduce(f64::max) else { continue };
            let e1rm = mine.iter().map(|s| (decimal(&s["weight"]) * (1.0 + decimal(&s["reps"]) / 30.0)).round()).fold(0.0, f64::max);
            points.entry(lift.clone()).or_default().push(json!({"day": day, "top": format!("{top}"), "e1rm": format!("{e1rm}")}));
        }
        days.push(json!({"day": day, "sets": sets}));
    }
    let past_sets = past.iter().map(|(_, n)| n).sum::<usize>();
    let today = civil(LIFTS_TODAY);
    let open_sets = sets_of(0, open, &today);
    let points: Vec<Json> = order.iter().filter_map(|l| points.remove(l).map(|p| json!({"lift": l, "points": p}))).collect();
    let log_day = days.last().map_or(json!(today), |d| d["day"].clone());
    Log { past_sets, variables: vec![
        ("blank.past-days", json!(days)),
        ("blank.past-sessions", json!(session_rows)),
        ("blank.past-points", json!(points)),
        ("blank.past-set-count", json!(past_sets)),
        ("blank.board-before-today", lifts_value("blank.board-before-today")),
        ("blank.sets", json!(open_sets)),
        ("blank.today", json!(today)),
        ("blank.this-month", json!(format!("{}-01", &today[..7]))),
        // The Log page's default: the last session before today, the last of the earlier days, so finding it reads
        // every one of them.
        ("blank.log-day", log_day),
        ("blank.progress-lift", json!(progress)),
        ("blank.chosen-lift", json!("squat")),
    ] }
}
/// Training evaluated on the log: None for no budgets at all (its true cost), else with logic.step_budget at that
/// number and the byte budgets at the catalogue's ceilings (16: 79,906,987 and 39,953,648). Gives the code it was refused with, and its nodes.
fn training(image: &Image, log: &Log, steps: Option<u64>) -> (Option<String>, u64) {
    let mut inputs = Inputs::new().at(LIFTS_TODAY * 86_400_000 + 12 * 3_600_000);
    for (id, value) in &log.variables {
        inputs = inputs.json(id, "value", value.clone());
    }
    inputs = match steps {
        None => inputs.unbudgeted(),
        Some(n) => inputs.stored("override", LIFTS, STEP_BUDGET, json!(n))
            .stored("override", LIFTS, MEMORY, json!(79_906_987)).stored("override", LIFTS, VALUE, json!(39_953_648)),
    };
    let e = Session::new(image, "en-GB").evaluate(LIFTS, &inputs).unwrap();
    (failure_code(&e.failure), e.nodes as u64)
}
/// Training's count, proved as the step budget's own threshold: it finishes with logic.step_budget at the count and is
/// refused step_budget at one less.
fn training_steps(image: &Image, log: &Log, case: &str) -> u64 {
    let (refused, steps) = training(image, log, None);
    assert_eq!(refused, None, "{case}");
    assert_eq!(training(image, log, Some(steps)), (None, steps), "{case}: at {steps}");
    assert_eq!(training(image, log, Some(steps - 1)).0.as_deref(), Some("step_budget"), "{case}: at {}", steps - 1);
    steps
}
/// The example log's 18 earlier days: its two sessions in turn, 13 and 11 sets.
fn example_days(n: usize) -> Vec<(usize, usize)> {
    (0..n).map(|i| (i % 2, [13, 11][i % 2])).collect()
}

#[test]
fn lifts_training_steps() {
    // The counter first, on a case with a known answer: map over 64 sets works out the list op and its component's four
    // members once per set, 1 + 4 x 64 = 257 nodes; the run finishes at a budget of 257 and is refused at 256.
    let list = items(64, 74);
    let stock = Image::load(compiled(Op::Map)).unwrap();
    let known = run(&stock, Op::Map, &list, Budgets::None);
    assert_eq!((known.refused.as_deref(), known.steps), (None, 257));
    assert_eq!(run(&stock, Op::Map, &list, Budgets::One(STEP_BUDGET, 257)).refused, None);
    assert_eq!(run(&stock, Op::Map, &list, Budgets::One(STEP_BUDGET, 256)).refused.as_deref(), Some("step_budget"));

    let image = Image::load(&emitted(&lifts_world(), "lifts")).unwrap();
    // The same counter on Training: the example log as shipped (18 earlier days, 3 sets today), then with a fourth and
    // a fifth set today, each costing the same steps: the count grows with the open day, as docs/apps/lifts.md says.
    let example = lifts_log(&example_days(18), 3, "squat");
    assert_eq!(example.past_sets, 216);
    let shipped = training_steps(&image, &example, "example log");
    let four = training_steps(&image, &lifts_log(&example_days(18), 4, "squat"), "example log, 4 sets today");
    let five = training_steps(&image, &lifts_log(&example_days(18), 5, "squat"), "example log, 5 sets today");
    assert_eq!(five - four, four - shipped);

    // The heaviest log a person meets at the example's pace: the log full (12,000 sets, docs/apps/lifts.md), 999
    // earlier days alternating the example's two sessions (11,989 sets), a 13-set day today (the example's longer
    // session, which a full log still takes since the day started), Progress on barbell row (trained every session, so
    // the most points) and Log on its default day, the last before today (found after reading all 999 days).
    let full = lifts_log(&example_days(999), 13, "row");
    assert_eq!(full.past_sets, 11_989);
    let realistic = training_steps(&image, &full, "full log");

    // The most the app lets in at all: 1,024 earlier days (most-days-kept), 11,999 sets among them (one under
    // most-sets-kept, so today could still start), the picked day holding the 746 left after 1,023 days of 11, and
    // 1,024 sets today (the open log's own max_items).
    let mut most: Vec<(usize, usize)> = (0..1023).map(|_| (1, 11)).collect();
    most.push((0, 11_999 - 1023 * 11));
    let most = lifts_log(&most, 1024, "row");
    assert_eq!(most.past_sets, 11_999);
    let bound = training_steps(&image, &most, "the app's bound");

    println!("lifts training steps: example log {shipped}, per set today {}, full log {realistic}, app's bound {bound}", four - shipped);
}

mod support;
use support::*;

const WORLDS: [(&str, &[&str]); 4] = [
    ("alerts-and-errors.json", &["logic-script", "error-handling", "text.en-GB"]),
    ("damp-and-loop.json", &["program-damp", "rule-gate", "rule-minimum", "cell-family", "cell-humidity", "loop-exits-effects", "text.en-GB"]),
    ("machines.json", &["state-machines"]),
    ("confidential-ports.json", &["observability", "table-rooms", "text.en-GB", "keymap-tables", "menu-tables", "page-rooms", "menu-layout", "menu-place"]),
];

#[test]
fn experiment_emit_matches_examples() {
    for (name, files) in WORLDS {
        let committed = std::fs::read(root().join("examples/app-image/valid").join(name)).unwrap();
        match emit(&world(files)) {
            Ok(bytes) => {
                println!("{name}: emitted {} committed {} equal {}", bytes.len(), committed.len(), bytes == committed);
                let e: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                let c: serde_json::Value = serde_json::from_slice(&committed).unwrap();
                println!("  built_against equal {} ({} vs {})", e["built_against"] == c["built_against"], e["built_against"], c["built_against"]);
                for key in e.as_object().unwrap().keys() {
                    println!("  {key}: equal {}", e[key] == c[key]);
                }
                let ids = |v: &serde_json::Value| v["capsules"].as_object().unwrap().keys().cloned().collect::<Vec<_>>();
                println!("  capsule ids equal {}", ids(&e) == ids(&c));
                for id in ids(&c) {
                    let (ec, cc) = (&e["capsules"][&id], &c["capsules"][&id]);
                    if ec != cc {
                        let diff: Vec<_> = ec.as_object().unwrap().keys().filter(|k| ec[k.as_str()] != cc[k.as_str()]).cloned().collect();
                        println!("  {id} differs in {diff:?}");
                        break;
                    }
                }
            }
            Err(r) => println!("{name}: refused {:?}", reasons(&r)),
        }
    }
}

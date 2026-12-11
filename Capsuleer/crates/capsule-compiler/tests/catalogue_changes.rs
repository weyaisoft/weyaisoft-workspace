// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0008
//! Ticket 2625: setting catalogue revisions that need a world holding no migration for their step, so they can't be
//! corpus examples: a missing migration, a carried one, a value the step's migration maps or retires, and a put in the
//! same set, whose own values the migration leaves as written. Ticket 2685: the only run of these shared cases since
//! catalogue-changes.test.mjs moved here; one session checks them all, and a check changes nothing it holds. Since
//! goal 2's layouts menu item the shipped catalogue was at version 3, and since goal 1's theme reference at version 4;
//! since goal 12's drag and layout-switch machines at version 5; since goal 14's spatial setting at version 6; since goal
//! 15's signal switches and goal 22's Follow device and theme rules it is at version 8, goal 24's live-state history settings at version 9, goal 27's Layouts menu item at version 10, goal 29's layout.place_contents at version 11, its fill at version 12, BRN-0139's attention.level at version 13, IMP-0009's map position and link settings at version 14, REQ-0010's platform limits at version 15, their measured ranges at version 16, and the cases step from 16 to 17.
mod support;
use serde_json::{json, Value};

/// The corpus, which holds no migration from the shipped version 16, without the corpus change set that steps from it.
fn world() -> Vec<(String, Value)> {
    let held = ["change-set-catalogue-revision"];
    let names = support::json_in("examples/valid");
    let names: Vec<&str> = names.iter().map(|n| n.trim_end_matches(".json")).filter(|n| !held.contains(n)).collect();
    support::world(&names)
}

#[test]
fn shared_catalogue_change_cases() {
    let shared: Value = serde_json::from_str(include_str!("catalogue-change-cases.json")).unwrap();
    let docs = world();
    assert!(!docs.iter().any(|(_, d)| d["schema"] == "capsuleer/migration@1" && d["layer"] == "setting-catalogue" && d["from_version"] == 16));
    let mut session = support::session(&docs);
    let baseline = session.check_documents(&[], 0);
    assert!(baseline.accepted(), "baseline: {:?}", support::reasons(&baseline));
    let held = session.save_state(0).unwrap();
    let setting = |name: &Value| shared["settings"][name.as_str().unwrap()].clone();
    for case in shared["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let mut catalogues = case["catalogues"].clone();
        for entry in catalogues.as_array_mut().unwrap() {
            for field in ["add", "revise"] {
                entry[field] = Value::Array(entry[field].as_array().unwrap().iter().map(setting).collect());
            }
        }
        // A put is the held capsule's next revision with the given own values merged in.
        let put: Vec<Value> = case["put"].as_array().into_iter().flatten().map(|p| {
            let mut held = docs.iter().map(|(_, d)| d).find(|d| d["schema"] == "capsuleer/capsule@1" && d["id"] == p["capsule"]).unwrap().clone();
            let revision = held["revision"].as_u64().unwrap();
            held["revision"] = json!(revision + 1);
            for (key, value) in p["values"].as_object().unwrap() { held["values"][key] = value.clone(); }
            json!({"replaces_revision": revision, "capsule": held})
        }).collect();
        let change = json!({"schema":"capsuleer/change-set@1", "id":"spec.catalogue", "made_by":{"kind":"system","id":"release"},
            "intent":"Check a setting catalogue revision.", "base_world_revision":0, "check_only":true, "catalogues":catalogues,
            "put":put, "delete":[], "text":shared["text"]});
        let report = session.check_documents(&[("spec.catalogue.json", &change.to_string())], 0);
        assert!(session.save_state(0).unwrap() == held, "{name}: checking changes nothing");
        if case["reason"].is_null() {
            assert!(report.accepted(), "{name}: {:?}", support::reasons(&report));
            continue;
        }
        let reasons: Vec<&str> = match case["reason"].as_array() {
            Some(all) => all.iter().map(|r| r.as_str().unwrap()).collect(),
            None => vec![case["reason"].as_str().unwrap()],
        };
        let path = case["path"].as_str().unwrap_or("");
        assert!(report.refusals.iter().any(|d| reasons.iter().any(|r| d.message.contains(r)) && d.path.contains(path)),
            "{name}: {:?}", support::reasons(&report));
    }
}

/// Ticket 2697: the ledger records the SHA-256 of the shipped catalogue's canonical JSON at version 16, so a catalogue that
/// gains or revises a setting while staying at a recorded version is refused, naming the version and the step to take.
/// Raising the version (with its migration) steps past the record; a ledger with no record checks nothing, as an old
/// store's ledger doesn't.
#[test]
fn a_catalogue_change_without_a_version_step_is_refused() {
    let shipped = world();
    assert!(support::check(&shipped, &[]).accepted(), "the shipped catalogue matches its ledger record");
    let edited = |edit: &dyn Fn(&mut Value, &mut Value)| {
        let mut docs = shipped.clone();
        let at = |tag: &str| docs.iter().position(|(_, d)| d["schema"] == tag).unwrap();
        let (c, l) = (at("capsuleer/setting-catalogue@1"), at("capsuleer/setting-ledger@1"));
        let (mut catalogue, mut ledger) = (docs[c].1.clone(), docs[l].1.clone());
        edit(&mut catalogue, &mut ledger);
        docs[c].1 = catalogue; docs[l].1 = ledger;
        docs
    };
    let badge = |since: u64| json!({"id":"appearance.badge","group":"appearance","value_type":{"kind":"bool"},"default":false,
        "scopes":["shared","personal"],"label_key":"setting.appearance.opacity.label","since":since});
    let refused = |docs: &[(String, Value)], case: &str| {
        let report = support::check(docs, &[]);
        assert!(report.refusals.iter().any(|d| d.code == "E_CATALOGUE_UNSTEPPED" && d.path.ends_with("settings.json.version")
            && d.message.contains("setting catalogue version 16 doesn't match") && d.message.contains("raise the version to 17")),
            "{case}: {:?}", support::reasons(&report));
    };
    // Gains a setting at version 16, as layout.locked, layout.collapse_order and appearance.theme once were at version 1.
    refused(&edited(&|c, l| {
        c["settings"].as_array_mut().unwrap().push(badge(17));
        l["settings"].as_array_mut().unwrap().push(json!("appearance.badge"));
    }), "added");
    // Revises a setting at version 16 (a new default), or reorders the settings, which the canonical JSON keeps.
    refused(&edited(&|c, _| c["settings"][0]["default"] = json!(20000)), "revised default");
    refused(&edited(&|c, _| { c["settings"].as_array_mut().unwrap().swap(0, 1); }), "reordered");
    // A record that names version 16 with another hash refuses the shipped catalogue too.
    refused(&edited(&|_, l| l["versions"][14]["sha256"] = json!("0".repeat(64))), "another record");
    // The step: version 17, the added setting since 17, its id in the ledger and the migration from 16 to 17.
    let mut stepped = edited(&|c, l| {
        c["version"] = json!(17);
        c["settings"].as_array_mut().unwrap().push(badge(17));
        l["settings"].as_array_mut().unwrap().push(json!("appearance.badge"));
    });
    let report = support::check(&stepped, &[]);
    assert!(report.refusals.iter().any(|d| d.message.contains("has no migration from 16 to 17")), "a step needs its migration: {:?}", support::reasons(&report));
    stepped.push(("migration-catalogue-4.json".into(), json!({"schema":"capsuleer/migration@1","layer":"setting-catalogue",
        "from_version":16,"to_version":17,"steps":[{"op":"map_value","setting":"appearance.shape","map":[{"from":"pill","to":"rounded"}]}]})));
    let report = support::check(&stepped, &[]);
    assert!(report.accepted(), "a version step passes: {:?}", support::reasons(&report));
    // An old store's ledger records no version, so its catalogue isn't compared.
    let old = edited(&|c, l| {
        c["settings"].as_array_mut().unwrap().push(badge(17));
        l["settings"].as_array_mut().unwrap().push(json!("appearance.badge"));
        l.as_object_mut().unwrap().remove("versions");
    });
    let report = support::check(&old, &[]);
    assert!(!report.refusals.iter().any(|d| d.code == "E_CATALOGUE_UNSTEPPED"), "{:?}", support::reasons(&report));
}

/// Ticket 2697: the step from 1 to 2 ships beside the catalogue (catalogue/setting-migration-2.json) and loads with it, so
/// the catalogue files alone are a valid world; without it the version-2 catalogue is refused with E_CATALOGUE_MIGRATION.
#[test]
fn the_shipped_migration_loads_with_the_catalogue() {
    let base = support::base();
    assert!(base.iter().any(|(n, d)| n == "catalogue/setting-migration-2.json" && d["layer"] == "setting-catalogue"
        && d["from_version"] == 1 && d["to_version"] == 2), "the migration loads with the catalogue files");
    let report = support::check(&base, &[]);
    assert!(report.accepted(), "{:?}", support::reasons(&report));
    let missing: Vec<(String, Value)> = base.iter().filter(|(n, _)| n != "catalogue/setting-migration-2.json").cloned().collect();
    let report = support::check(&missing, &[]);
    assert!(report.refusals.iter().any(|d| d.code == "E_CATALOGUE_MIGRATION" && d.message.contains("has no migration from 1 to 2")),
        "{:?}", support::reasons(&report));
    // Goal 2: the step from 2 to 3 (the default menu's layouts item) ships and loads the same way.
    assert!(base.iter().any(|(n, d)| n == "catalogue/setting-migration-3.json" && d["layer"] == "setting-catalogue"
        && d["from_version"] == 2 && d["to_version"] == 3), "the migration to 3 loads with the catalogue files");
    let missing: Vec<(String, Value)> = base.iter().filter(|(n, _)| n != "catalogue/setting-migration-3.json").cloned().collect();
    let report = support::check(&missing, &[]);
    assert!(report.refusals.iter().any(|d| d.code == "E_CATALOGUE_MIGRATION" && d.message.contains("has no migration from 2 to 3")),
        "{:?}", support::reasons(&report));
    // Goal 1: the step from 3 to 4 (appearance.theme refers to a held theme) ships beside it and keeps dark and light.
    let four = base.iter().find(|(n, _)| n == "catalogue/setting-migration-4.json").map(|(_, d)| d.clone()).expect("the step from 3 to 4 loads");
    assert_eq!((&four["from_version"], &four["to_version"]), (&json!(3), &json!(4)));
    assert_eq!(four["steps"], json!([{"op":"map_value","setting":"appearance.theme","map":[{"from":"dark","to":"dark"},{"from":"light","to":"light"}]}]));
    let missing: Vec<(String, Value)> = base.iter().filter(|(n, _)| n != "catalogue/setting-migration-4.json").cloned().collect();
    let report = support::check(&missing, &[]);
    assert!(report.refusals.iter().any(|d| d.code == "E_CATALOGUE_MIGRATION" && d.message.contains("has no migration from 3 to 4")),
        "{:?}", support::reasons(&report));
    // Goal 12: the step from 4 to 5 (the drag and layout-switch machine settings) ships beside it and keeps dark and light.
    let five = base.iter().find(|(n, _)| n == "catalogue/setting-migration-5.json").map(|(_, d)| d.clone()).expect("the step from 4 to 5 loads");
    assert_eq!((&five["from_version"], &five["to_version"]), (&json!(4), &json!(5)));
    assert_eq!(five["steps"], json!([{"op":"map_value","setting":"appearance.theme","map":[{"from":"dark","to":"dark"},{"from":"light","to":"light"}]}]));
    let missing: Vec<(String, Value)> = base.iter().filter(|(n, _)| n != "catalogue/setting-migration-5.json").cloned().collect();
    let report = support::check(&missing, &[]);
    assert!(report.refusals.iter().any(|d| d.code == "E_CATALOGUE_MIGRATION" && d.message.contains("has no migration from 4 to 5")),
        "{:?}", support::reasons(&report));
    // Goal 14: the step from 5 to 6 (the spatial setting) ships beside it and keeps dark and light.
    let six = base.iter().find(|(n, _)| n == "catalogue/setting-migration-6.json").map(|(_, d)| d.clone()).expect("the step from 5 to 6 loads");
    assert_eq!((&six["from_version"], &six["to_version"]), (&json!(5), &json!(6)));
    assert_eq!(six["steps"], json!([{"op":"map_value","setting":"appearance.theme","map":[{"from":"dark","to":"dark"},{"from":"light","to":"light"}]}]));
    let missing: Vec<(String, Value)> = base.iter().filter(|(n, _)| n != "catalogue/setting-migration-6.json").cloned().collect();
    let report = support::check(&missing, &[]);
    assert!(report.refusals.iter().any(|d| d.code == "E_CATALOGUE_MIGRATION" && d.message.contains("has no migration from 5 to 6")),
        "{:?}", support::reasons(&report));
    // Goal 15: the step from 6 to 7 (the signal switches) ships beside it and keeps dark and light.
    let seven = base.iter().find(|(n, _)| n == "catalogue/setting-migration-7.json").map(|(_, d)| d.clone()).expect("the step from 6 to 7 loads");
    assert_eq!((&seven["from_version"], &seven["to_version"]), (&json!(6), &json!(7)));
    assert_eq!(seven["steps"], json!([{"op":"map_value","setting":"appearance.theme","map":[{"from":"dark","to":"dark"},{"from":"light","to":"light"}]}]));
    let missing: Vec<(String, Value)> = base.into_iter().filter(|(n, _)| n != "catalogue/setting-migration-7.json").collect();
    let report = support::check(&missing, &[]);
    assert!(report.refusals.iter().any(|d| d.code == "E_CATALOGUE_MIGRATION" && d.message.contains("has no migration from 6 to 7")),
        "{:?}", support::reasons(&report));
}

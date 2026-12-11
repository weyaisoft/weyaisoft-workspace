// trace: REQ-0010 ARC-0007 BRN-0161
//! REQ-0010 step 3 (ARC-0007 points 1 to 4): the platform limits are settings with limit (setting catalogue 15), the
//! group type turns them on so platform.settings can hold them (core 35), A_LIMIT_PLACE keeps them off every other group,
//! and a declared size above the world's data.list_items or data.text_bytes is refused naming it (T_LIMIT). Each refusal
//! has a case beside it that must pass. The world is the tx example set: a page holding the text capsule tx.note.
mod support;
use capsule_compiler::Report;
use serde_json::{json, Value};
use support::*;

fn capsule(id: &str, kind: &str, home: Option<&str>, values: Value) -> Value {
    let mut c = json!({"schema":"capsuleer/capsule@1","id":id,"type":{"id":kind,"version":1},"revision":1,
        "owner":{"kind":"system","id":"capsuleer"},
        "text":{"title_key":"capsule.tx.note.title","intent":"Example: a capsule in the limit settings tests.",
            "description":"Part of the limit settings tests: a capsule that holds or declares a platform limit."},
        "origin":{"made_by":{"kind":"system","id":"capsuleer"},"created_ms":1793059200000_i64},
        "values":values});
    if let Some(home) = home {
        c["home"] = json!({"capsule":home,"host":"main"});
    }
    c
}
/// The world's one platform.settings: a world-level group, kept off every page, with its own limit values.
fn platform(values: Value) -> Value {
    let mut all = json!({"placement.shown": false});
    all.as_object_mut().unwrap().extend(values.as_object().unwrap().clone());
    capsule("platform.settings", "group", None, all)
}
/// A text capsule on the tx page with one state field of this type.
fn declaring(vt: Value) -> Value {
    let mut c = capsule("tx.idea", "text", Some("tx.page"), json!({}));
    c["state_fields"] = json!({"picks":{"value_type":vt,"default":null,"lifetime":"session","audience":"shared"}});
    c
}
fn list(max: Value) -> Value {
    json!({"kind":"optional","of":{"kind":"list","item":{"kind":"bool"},"max_items":max}})
}
fn text(max: Value) -> Value {
    json!({"kind":"optional","of":{"kind":"text","max_bytes":max,"format":"plain"}})
}
fn change(put: Vec<Value>) -> (String, Value) {
    ("limits-change.json".into(), json!({"schema":"capsuleer/change-set@1","id":"tx.limits","made_by":{"kind":"system","id":"capsuleer"},
        "intent":"Hold or declare platform limits.","base_world_revision":0,"check_only":true,
        "put":put.into_iter().map(|c| json!({"capsule":c,"replaces_revision":null})).collect::<Vec<_>>(),
        "delete":[],"text":{}}))
}
fn docs() -> Vec<(String, Value)> {
    world(&["text-note", "text.en-GB"])
}
fn refused_at<'a>(report: &'a Report, code: &str, capsule: &str, path_end: &str) -> &'a capsule_compiler::Diagnostic {
    assert!(!report.accepted(), "expected a refusal");
    report.refusals.iter().find(|d| d.code == code && d.capsule == capsule && d.path.ends_with(path_end))
        .unwrap_or_else(|| panic!("no {code} on {capsule} at …{path_end}: {:?}", reasons(report)))
}

#[test]
fn platform_settings_holds_limits_and_any_other_group_is_refused_them() {
    // Passes: platform.settings holds a run budget and a data limit as its own values (the group type turns them on).
    let report = check(&docs(), &[change(vec![platform(json!({"logic.step_budget": 5000, "data.list_items": 2000}))])]);
    assert!(report.accepted(), "{:?}", reasons(&report));
    // Passes: another group with no limit value.
    let report = check(&docs(), &[change(vec![capsule("tx.box", "group", Some("tx.page"), json!({}))])]);
    assert!(report.accepted(), "{:?}", reasons(&report));
    // Refused: another group holding a limit, a run budget or a data limit alike, says where the limit lives.
    for (setting, value) in [("logic.step_budget", 5000), ("data.list_items", 2000)] {
        let other = capsule("tx.box", "group", Some("tx.page"), json!({setting: value}));
        let report = check(&docs(), &[change(vec![other])]);
        let refusal = refused_at(&report, "A_LIMIT_PLACE", "tx.box", &format!(".values.{setting}"));
        assert!(refusal.message.contains("platform.settings"), "{}", refusal.message);
        assert_eq!(report.refusals.len(), 1, "{:?}", reasons(&report));
    }
    // A program or script still sets a lower run budget of its own: only groups are refused (REQ-0010 point 3).
}

#[test]
fn a_second_platform_settings_is_refused() {
    // platform.settings is a capsule document of its own at the world's top level, as packages/agent's capsules are.
    let mut world = docs();
    world.push(("platform.settings.json".into(), platform(json!({"logic.step_budget": 5000}))));
    // Passes: one platform.settings.
    let report = check(&world, &[]);
    assert!(report.accepted(), "{:?}", reasons(&report));
    // Refused: a second declaration of it. Capsule ids are one per world, so it is refused as declared twice.
    let report = check(&world, &[("platform.settings-again.json".into(), platform(json!({"logic.step_budget": 4000})))]);
    let refusal = refused_at(&report, "R_DUPLICATE", "platform.settings", "");
    assert!(refusal.message.contains("platform.settings is declared twice"), "{}", refusal.message);
}

#[test]
fn a_list_or_text_declared_above_the_worlds_limit_is_refused_naming_it() {
    // Passes: at the limit's default (4,963 items, 2,497,103 bytes), and naming the limit itself.
    for vt in [list(json!(4963)), list(json!({"limit":"data.list_items"})), text(json!(2497103)), text(json!({"limit":"logic.value_bytes"}))] {
        let report = check(&docs(), &[change(vec![declaring(vt.clone())])]);
        assert!(report.accepted(), "{vt}: {:?}", reasons(&report));
    }
    // Refused: one past it, naming the limit and its value in this world.
    for (vt, field, limit, most) in [(list(json!(4964)), "max_items", "data.list_items", "4963"),
                                     (text(json!(2497104)), "max_bytes", "data.text_bytes", "2497103")] {
        let report = check(&docs(), &[change(vec![declaring(vt)])]);
        let refusal = refused_at(&report, "T_LIMIT", "tx.idea", &format!(".state_fields.picks.{field}"));
        assert!(refusal.message.contains(limit) && refusal.message.contains(most), "{}", refusal.message);
    }
    // Refused: a name that isn't a platform limit.
    let report = check(&docs(), &[change(vec![declaring(list(json!({"limit":"data.sample"})))])]);
    let refusal = refused_at(&report, "T_LIMIT", "tx.idea", ".state_fields.picks.max_items");
    assert!(refusal.message.contains("data.sample"), "{}", refusal.message);
}

#[test]
fn a_use_each_over_more_items_than_the_list_limit_is_refused() {
    // The typeops example's program runs typeops.mapper once per item, over at most 4: it passes as written.
    let each = |max: i64| {
        let mut world = world(&["new-type-ops", "text.en-GB"]);
        let (_, doc) = world.iter_mut().find(|(n, _)| n.ends_with("new-type-ops.json")).unwrap();
        let c = doc["capsules"].as_array_mut().unwrap().iter_mut().find(|c| c["id"] == "typeops.p.each").unwrap();
        c["logic"]["op"]["max_items"] = json!(max);
        check(&world, &[])
    };
    assert!(each(4).accepted(), "{:?}", reasons(&each(4)));
    // Past data.list_items, which the schema's removed ceiling of 1,024 no longer stands in for, it is refused naming it.
    let report = each(4964);
    let refusal = refused_at(&report, "T_LIMIT", "typeops.p.each", ".logic.op.max_items");
    assert!(refusal.message.contains("data.list_items, which is 4963"), "{}", refusal.message);
}

#[test]
fn catalogue_15_marks_the_limits_with_their_section_and_evidence() {
    let catalogue = read("catalogue/releases/settings-15.json");
    let settings = catalogue["settings"].as_array().unwrap();
    let limits: Vec<&Value> = settings.iter().filter(|s| s["limit"].is_object()).collect();
    assert_eq!(limits.len(), 19, "15 run budgets and 4 data limits");
    let get = |id: &str| settings.iter().find(|s| s["id"] == id).unwrap();
    let list_items = get("data.list_items");
    assert_eq!((list_items["default"].clone(), list_items["value_type"]["max"].clone()), (json!(2499), json!(249999)));
    assert_eq!(list_items["limit"]["evidence"], json!({"kind":"measured","ref":"evidence/BRN-0161/list-measurements.md",
        "checked":"2026-11-21","note_key":"setting.data.list_items.evidence"}));
    for (id, most) in [("data.text_bytes", 16384), ("data.file_bytes", 1048576), ("data.folder_files", 1000)] {
        let d = get(id);
        assert_eq!((d["default"].clone(), d["value_type"]["max"].clone(), d["scopes"].clone()), (json!(most), json!(most), json!(["system"])), "{id}");
        assert_eq!(d["limit"]["evidence"]["kind"], "unproven", "{id}");
    }
    // The run budgets keep their ranges and defaults (catalogue 14's) and are unproven.
    let old = read("catalogue/releases/settings-14.json");
    for d in limits.iter().filter(|d| d["id"].as_str().unwrap().starts_with("logic.")) {
        let before = old["settings"].as_array().unwrap().iter().find(|s| s["id"] == d["id"]).unwrap();
        assert_eq!((&d["value_type"], &d["default"], &d["scopes"]), (&before["value_type"], &before["default"], &before["scopes"]));
        assert_eq!(d["limit"]["evidence"]["kind"], "unproven");
    }
}

/// REQ-0010 point 6 step 6: catalogue 16 sets each limit from evidence/BRN-0161/budget-measurements.md under Rule B (the
/// owner's choice, 23 Nov 2026), its default and ceiling the Rule B column; data.list_items moves with logic.step_budget
/// under its own rule; the timeouts and the shortest period keep their ranges. Each minimum is catalogue 15's.
#[test]
fn catalogue_16_sets_every_limit_from_its_measurement() {
    let catalogue = read("catalogue/settings.json");
    assert_eq!(catalogue["version"], 16);
    let before = read("catalogue/releases/settings-15.json");
    let get = |c: &Value, id: &str| c["settings"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap().clone();
    let rule_b: [(&str, Option<(i64, i64)>); 19] = [
        ("logic.time_budget_ms", Some((1000, 10000))), ("logic.step_budget", Some((19856, 198568))),
        ("logic.chain_steps", Some((19856, 198568))), ("logic.chain_length", Some((6618, 66189))),
        ("logic.queue_length", Some((873, 2940))), ("logic.memory_bytes", Some((4994186, 79906987))),
        ("logic.value_bytes", Some((2497103, 39953648))), ("logic.max_nodes", Some((804, 2383))),
        ("logic.max_depth", Some((4, 64))), ("logic.max_fan_in", Some((32, 512))), ("logic.max_fan_out", Some((32, 512))),
        ("data.text_bytes", Some((2497103, 39953648))), ("data.file_bytes", Some((1120748, 16777216))),
        ("data.folder_files", Some((2717, 43487))), ("data.list_items", Some((4963, 49641))),
        ("logic.min_period_ms", None), ("logic.wait_timeout_ms", None), ("logic.effect_timeout_ms", None), ("logic.call_timeout_ms", None),
    ];
    let limits = catalogue["settings"].as_array().unwrap().iter().filter(|s| s["limit"].is_object()).count();
    assert_eq!(limits, rule_b.len());
    for (id, range) in rule_b {
        let (now, was) = (get(&catalogue, id), get(&before, id));
        let (default, most) = range.unwrap_or((was["default"].as_i64().unwrap(), was["value_type"]["max"].as_i64().unwrap()));
        assert_eq!((now["default"].as_i64(), now["value_type"]["max"].as_i64()), (Some(default), Some(most)), "{id}");
        assert_eq!(now["value_type"]["min"], was["value_type"]["min"], "{id}");
        assert_eq!(now["limit"]["evidence"], json!({"kind":"measured","ref":"evidence/BRN-0161/budget-measurements.md",
            "checked":"2026-11-23","note_key":format!("setting.{id}.evidence")}), "{id}");
        assert!(read("catalogue/text.en-GB.json")["entries"][format!("setting.{id}.evidence")].is_string(), "{id}");
    }
}

// trace: REQ-0015 TST-0009 BRN-0118 BRN-0162
//! REQ-0015: a branch of the world holds its change sets apart from the shared world, which stays as it was until a
//! person promotes the branch; promote applies each change set to the shared world as a checked change in History, each
//! still undoable; discard drops the branch and writes nothing else; a branch whose base moved is checked again, and a
//! conflict is refused naming the capsules, with nothing written.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

const SAVED_MS: u64 = 1793950000000;

fn loaded() -> MemoryStore {
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(name, text)| (name.to_string(), text.to_string())).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store.clock_ms = SAVED_MS;
    store
}
/// A capsule the agent `builder` makes: an app map, titled by `<id>.title`, with `values` of its own.
fn map(id: &str, revision: u64, values: Value) -> Value {
    json!({"schema":"capsuleer/capsule@1","id":id,"type":{"id":"app_map","version":1},"revision":revision,
        "owner":{"kind":"agent","id":"builder"},"values":values,
        "text":{"title_key":format!("{id}.title"),"intent":"Show the shell as a tree.","description":"A map for the branch test."},
        "origin":{"made_by":{"kind":"agent","id":"builder"},"created_ms":SAVED_MS}})
}
fn agent() -> Maker { Maker::agent("builder") }
/// A change set made by `maker` at `base`, with the given puts, deletes and text.
fn change(maker: &Maker, base: u64, intent: &str, put: Value, delete: Value, text: Value) -> String {
    json!({"schema":"capsuleer/change-set@1","id":format!("{}.change", maker.kind),"made_by":maker,"intent":intent,
        "base_world_revision":base,"check_only":false,"put":put,"delete":delete,"text":text}).to_string()
}
/// The revision the branch's world stands at: what a change made on it names as its base.
fn branch_at(store: &MemoryStore, id: u64) -> u64 { branch_revision(store, id).unwrap().unwrap().world_revision }
fn on_branch(store: &mut MemoryStore, id: u64, maker: &Maker, intent: &str, put: Value, delete: Value, text: Value) -> Result<String, String> {
    let at = branch_at(store, id);
    branch_apply(store, id, "change", &change(maker, at, intent, put, delete, text), &mut NoMeter)
}
fn shared(store: &mut MemoryStore, maker: &Maker, intent: &str, put: Value, delete: Value, text: Value) {
    let at = store.metadata.revision;
    apply_change_set(store, "change", &change(maker, at, intent, put, delete, text), &mut NoMeter).unwrap();
}
fn body(store: &MemoryStore, id: &str) -> Option<Value> { store.capsules.get(id).map(|row| serde_json::from_str(&row.body).unwrap()) }
fn messages(error: &str) -> Vec<String> {
    let report: Value = serde_json::from_str(error).unwrap_or_else(|_| panic!("a refusal is a report: {error}"));
    report["refusals"].as_array().unwrap().iter().map(|d| d["message"].as_str().unwrap().to_string()).collect()
}
/// The store with its branches set aside, to compare the shared world before and after.
fn world_of(store: &MemoryStore) -> MemoryStore { MemoryStore { branches: Default::default(), branch_seq: 0, cache: Default::default(), ..store.clone() } }

#[test]
fn a_branch_leaves_the_shared_world_as_it_was_and_shows_its_diff() {
    let mut store = loaded();
    let before = world_of(&store);
    let id = branch_open(&mut store, &agent()).unwrap();
    assert_eq!(id, 1);
    on_branch(&mut store, id, &agent(), "Add the map", json!([{"capsule":map("spec.branch.map", 1, json!({})),"replaces_revision":null}]), json!([]),
        json!({"en-GB":{"spec.branch.map.title":"Branch map"}})).unwrap();
    on_branch(&mut store, id, &agent(), "Hide its title", json!([{"capsule":map("spec.branch.map", 2, json!({"appearance.show_title":false})),"replaces_revision":1}]),
        json!([]), json!({})).unwrap();
    // The shared world, its log and its revision included, is exactly as it was.
    assert!(world_of(&store) == before, "a branch writes nothing to the shared world");
    assert_eq!(body(&store, "spec.branch.map"), None);
    // The branch's world has both changes, drawn by its image, and its history lists them over the shared world's.
    assert_eq!(branch_at(&store, id), 2);
    let image = branch_read(&store, id, "app_image", &json!({})).unwrap();
    assert_eq!(image["revision"], json!(2));
    assert!(image["image"].as_str().unwrap().contains("spec.branch.map"));
    let listed = branch_read(&store, id, "history", &json!({"limit": 5, "person": null})).unwrap();
    assert_eq!(listed.as_array().unwrap().iter().map(|e| e["intent"].as_str().unwrap()).collect::<Vec<_>>(), ["Hide its title", "Add the map"]);
    // The diff is the net change: the map made, its title added.
    let diff = branch_diff(&store, id, "en-GB", Some("owner")).unwrap();
    assert_eq!(diff["refused"], Value::Null);
    assert_eq!(diff["capsules"], json!([{"id":"spec.branch.map","title":"Branch map","change":"made","fields":[]}]));
    assert_eq!(diff["text"], json!([{"locale":"en-GB","key":"spec.branch.map.title","change":"added","value":"Branch map"}]));
    let summary = branches(&store).unwrap();
    assert_eq!((summary.len(), summary[0].changes, summary[0].made_by.clone()), (1, 2, agent()));
}

#[test]
fn promote_applies_each_change_to_the_shared_world_as_an_undoable_change() {
    let mut store = loaded();
    let id = branch_open(&mut store, &agent()).unwrap();
    on_branch(&mut store, id, &agent(), "Add the map", json!([{"capsule":map("spec.branch.map", 1, json!({})),"replaces_revision":null}]), json!([]),
        json!({"en-GB":{"spec.branch.map.title":"Branch map"}})).unwrap();
    on_branch(&mut store, id, &agent(), "Hide its title", json!([{"capsule":map("spec.branch.map", 2, json!({"appearance.show_title":false})),"replaces_revision":1}]),
        json!([]), json!({})).unwrap();
    // An agent never promotes, and nothing is written when it tries.
    let held = store.clone();
    let error = promote_branch(&mut store, id, &agent(), 2, &mut NoMeter).unwrap_err();
    assert!(messages(&error)[0].contains("Only a person promotes a branch"), "{error}");
    assert!(store == held);
    // A person promotes it: two revisions in History, each the agent's, and the branch is gone.
    assert_eq!(promote_branch(&mut store, id, &Maker::person("owner"), 2, &mut NoMeter).unwrap(), vec![1, 2]);
    assert!(store.branches.is_empty());
    assert_eq!(body(&store, "spec.branch.map").unwrap()["values"], json!({"appearance.show_title": false}));
    let listed = history(&store, 5, None).unwrap();
    assert_eq!(listed.iter().map(|e| (e.revision, e.intent.as_str(), e.made_by.clone())).collect::<Vec<_>>(),
        [(2, "Hide its title", agent()), (1, "Add the map", agent())]);
    // Each is still undoable from History, as any agent change is.
    undo_change_set(&mut store, 2, &Maker::person("owner"), &mut NoMeter).unwrap();
    assert_eq!(body(&store, "spec.branch.map").unwrap()["values"], json!({}));
}

#[test]
fn promote_refuses_a_branch_that_holds_more_than_the_person_was_shown() {
    let mut store = loaded();
    let id = branch_open(&mut store, &agent()).unwrap();
    on_branch(&mut store, id, &agent(), "Add the map", json!([{"capsule":map("spec.branch.map", 1, json!({})),"replaces_revision":null}]), json!([]),
        json!({"en-GB":{"spec.branch.map.title":"Branch map"}})).unwrap();
    // The person reads the diff with one change; the agent saves another before they press Promote.
    let seen = branch_diff(&store, id, "en-GB", Some("owner")).unwrap()["branch"]["changes"].as_u64().unwrap();
    on_branch(&mut store, id, &agent(), "Hide its title", json!([{"capsule":map("spec.branch.map", 2, json!({"appearance.show_title":false})),"replaces_revision":1}]),
        json!([]), json!({})).unwrap();
    let held = store.clone();
    let error = promote_branch(&mut store, id, &Maker::person("owner"), seen, &mut NoMeter).unwrap_err();
    assert!(messages(&error)[0].contains("now holds 2 changes, not the 1 shown"), "{error}");
    assert!(store == held, "a promote of more than was shown writes nothing");
}

#[test]
fn discard_drops_the_branch_and_nothing_else() {
    let mut store = loaded();
    let before = world_of(&store);
    let id = branch_open(&mut store, &agent()).unwrap();
    on_branch(&mut store, id, &agent(), "Add the map", json!([{"capsule":map("spec.branch.map", 1, json!({})),"replaces_revision":null}]), json!([]),
        json!({"en-GB":{"spec.branch.map.title":"Branch map"}})).unwrap();
    // Another agent can't discard it; a person can.
    let error = discard_branch(&mut store, id, &Maker::agent("other")).unwrap_err();
    assert!(messages(&error)[0].contains("Branch 1 is builder's"), "{error}");
    discard_branch(&mut store, id, &Maker::person("owner")).unwrap();
    assert!(store.branches.is_empty());
    assert!(world_of(&store) == before, "a discarded branch leaves the shared world as it was");
    // A discarded branch is gone: nothing more is saved on it or read from it.
    let error = on_branch_gone(&mut store, id);
    assert!(messages(&error)[0].contains("There is no branch 1"), "{error}");
}
fn on_branch_gone(store: &mut MemoryStore, id: u64) -> String {
    branch_apply(store, id, "change", &change(&agent(), 0, "Late", json!([]), json!([]), json!({"en-GB":{"spec.branch.late":"Late"}})), &mut NoMeter).unwrap_err()
}

#[test]
fn a_branch_whose_base_moved_is_checked_again_and_a_conflict_is_refused_naming_the_capsules() {
    let mut store = loaded();
    let person = Maker::person("owner");
    shared(&mut store, &person, "Add two maps", json!([{"capsule":map("spec.branch.a", 1, json!({})),"replaces_revision":null},
        {"capsule":map("spec.branch.b", 1, json!({})),"replaces_revision":null}]), json!([]), json!({"en-GB":{"spec.branch.a.title":"A","spec.branch.b.title":"B"}}));
    let id = branch_open(&mut store, &agent()).unwrap();
    on_branch(&mut store, id, &agent(), "Hide A's title", json!([{"capsule":map("spec.branch.a", 2, json!({"appearance.show_title":false})),"replaces_revision":1}]),
        json!([]), json!({})).unwrap();
    // The shared world moves on elsewhere: the branch is rebased on it and still promotes.
    shared(&mut store, &person, "Rename B", json!([]), json!([]), json!({"en-GB":{"spec.branch.b.title":"Bee"}}));
    assert_eq!(branch_at(&store, id), 3);
    // Then it changes what the branch changed: the branch is refused, naming A, wherever it is used.
    shared(&mut store, &person, "Show A as a page", json!([{"capsule":map("spec.branch.a", 2, json!({"placement.order":3})),"replaces_revision":1}]),
        json!([]), json!({}));
    let held = store.clone();
    let error = promote_branch(&mut store, id, &person, 1, &mut NoMeter).unwrap_err();
    assert_eq!(messages(&error), ["spec.branch.a changed in the shared world at revision 3, after this branch began at revision 1"]);
    let report: Value = serde_json::from_str(&error).unwrap();
    assert_eq!((report["refusals"][0]["code"].as_str(), report["refusals"][0]["capsule"].as_str()), (Some("R_BRANCH_CONFLICT"), Some("spec.branch.a")));
    assert!(store == held, "a refused promote writes nothing");
    let diff = branch_diff(&store, id, "en-GB", None).unwrap();
    assert!(diff["refused"].as_str().unwrap().contains("R_BRANCH_CONFLICT"));
    assert!(on_branch(&mut store, id, &agent(), "More", json!([]), json!([]), json!({"en-GB":{"spec.branch.more":"More"}})).unwrap_err().contains("R_BRANCH_CONFLICT"));
}

#[test]
fn a_branch_whose_base_moved_without_conflict_promotes_on_the_newer_world() {
    let mut store = loaded();
    let person = Maker::person("owner");
    let id = branch_open(&mut store, &agent()).unwrap();
    on_branch(&mut store, id, &agent(), "Add the map", json!([{"capsule":map("spec.branch.map", 1, json!({})),"replaces_revision":null}]), json!([]),
        json!({"en-GB":{"spec.branch.map.title":"Branch map"}})).unwrap();
    shared(&mut store, &person, "Another map", json!([{"capsule":map("spec.branch.other", 1, json!({})),"replaces_revision":null}]), json!([]),
        json!({"en-GB":{"spec.branch.other.title":"Other"}}));
    assert_eq!(promote_branch(&mut store, id, &person, 1, &mut NoMeter).unwrap(), vec![2]);
    assert!(body(&store, "spec.branch.map").is_some() && body(&store, "spec.branch.other").is_some());
}

#[test]
fn only_the_branchs_maker_changes_it_and_an_undo_on_it_is_kept_on_it() {
    let mut store = loaded();
    let before = world_of(&store);
    let id = branch_open(&mut store, &agent()).unwrap();
    // A person's change set isn't saved on the agent's branch.
    let error = on_branch(&mut store, id, &Maker::person("owner"), "Mine", json!([]), json!([]), json!({"en-GB":{"spec.branch.mine":"Mine"}})).unwrap_err();
    assert!(messages(&error)[0].contains("Branch 1 is builder's; only they make changes on it"), "{error}");
    // A change the compiler refuses isn't kept.
    let error = on_branch(&mut store, id, &agent(), "Bad", json!([{"capsule":map("spec.branch.map", 1, json!({})),"replaces_revision":7}]), json!([]), json!({})).unwrap_err();
    assert!(error.contains("R_REPLACES_REVISION"), "{error}");
    assert_eq!(branches(&store).unwrap()[0].changes, 0);
    on_branch(&mut store, id, &agent(), "Add the map", json!([{"capsule":map("spec.branch.map", 1, json!({})),"replaces_revision":null}]), json!([]),
        json!({"en-GB":{"spec.branch.map.title":"Branch map"}})).unwrap();
    // Undone on the branch: a new change on it, the shared world untouched; a shared revision isn't the branch's to undo.
    assert!(messages(&branch_undo(&mut store, id, 0, &agent(), &mut NoMeter).unwrap_err())[0].contains("isn't a change on branch 1"));
    branch_undo(&mut store, id, 1, &agent(), &mut NoMeter).unwrap();
    assert_eq!(branches(&store).unwrap()[0].changes, 2);
    let diff = branch_diff(&store, id, "en-GB", None).unwrap();
    assert_eq!(diff["capsules"], json!([]), "made and then undone, the map isn't in the diff");
    assert!(world_of(&store) == before);
    // A person may open a branch of their own and work on it.
    let mine = branch_open(&mut store, &Maker::person("owner")).unwrap();
    on_branch(&mut store, mine, &Maker::person("owner"), "Mine", json!([]), json!([]), json!({"en-GB":{"spec.branch.mine":"Mine"}})).unwrap();
    assert_eq!(branch_diff(&store, mine, "en-GB", None).unwrap()["text"], json!([{"locale":"en-GB","key":"spec.branch.mine","change":"added","value":"Mine"}]));
    // A personal value on it is listed for its person only, never for another reader (REQ-0022).
    let width = json!({"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width","scope":"personal","person":"mia",
        "value":1234,"revision":1,"changed_ms":SAVED_MS,"changed_by":"mia"});
    let hers = branch_open(&mut store, &Maker::person("mia")).unwrap();
    let at = branch_at(&store, hers);
    let set = json!({"schema":"capsuleer/change-set@1","id":"settings.mia","made_by":{"kind":"person","id":"mia"},"intent":"Mia's width",
        "base_world_revision":at,"check_only":false,"put":[],"delete":[],"text":{},"set":[{"value":width,"replaces_revision":null}],"reset":[]});
    branch_apply(&mut store, hers, "settings", &set.to_string(), &mut NoMeter).unwrap();
    let listed = |person| branch_diff(&store, hers, "en-GB", person).unwrap()["values"].as_array().unwrap().len();
    assert_eq!((listed(Some("mia")), listed(Some("owner")), listed(None)), (1, 0, 0));
}

/// The store call the Convex functions make, over the rows they read: opening and saving on a branch writes only the
/// branch (and its counter), never a world row.
#[test]
fn the_store_call_writes_only_the_branch() {
    let store = loaded();
    let read = |s: &MemoryStore| json!({"world": s.metadata, "documents": s.documents.values().collect::<Vec<_>>(), "capsules": s.capsules.values().collect::<Vec<_>>(),
        "text": s.text.values().collect::<Vec<_>>(), "settings": s.settings.values().collect::<Vec<_>>(), "states": [], "lasting": [], "checkpoint": s.checked,
        "notification": s.notification, "log": s.log.values().collect::<Vec<_>>(), "branches": s.branches.values().collect::<Vec<_>>(),
        "counters": {"live_seq": 0, "request_seq": 0}});
    let call = |op: &str, args: Value, tables: Value| match snapshot::call(&json!({"op": op, "args": args, "tables": tables, "now_ms": SAVED_MS})).unwrap() {
        snapshot::Outcome::Done { result, writes, .. } => (result, writes),
        snapshot::Outcome::Refused(reason) => panic!("{op} refused: {reason}"),
    };
    let (id, writes) = call("branch_open", json!({"profile": "builder", "maker": "agent"}), read(&store));
    assert_eq!(id, json!(1));
    assert_eq!(writes.len(), 1);
    assert_eq!(writes[0]["put_branch"]["id"], json!(1));
    assert_eq!(writes[0]["new"], json!(true));
    let mut opened = store.clone();
    branch_open(&mut opened, &agent()).unwrap();
    let set = change(&agent(), 0, "Add the map", json!([{"capsule":map("spec.branch.map", 1, json!({})),"replaces_revision":null}]), json!([]),
        json!({"en-GB":{"spec.branch.map.title":"Branch map"}}));
    let (_, writes) = call("branch_apply", json!({"branch": 1, "name": "change", "change_set": set}), read(&opened));
    assert_eq!(writes.len(), 1, "only the branch is written: {writes:?}");
    assert_eq!(writes[0]["new"], json!(false));
    assert!(writes[0]["put_branch"]["changes"].as_str().unwrap().contains("Add the map"));
}

/// An agent's theme, `builder_glow`, at `version`: the light theme's tokens with its accent `accent`, labelled by
/// theme.builder_glow.
fn glow(version: u64, accent: &str) -> Value {
    let mut theme: Value = serde_json::from_str(include_str!("../../../capsuleer-schemas/themes/light.json")).unwrap();
    theme["id"] = json!("builder_glow");
    theme["version"] = json!(version);
    theme["label_key"] = json!("theme.builder_glow");
    theme["tokens"]["accent"]["value"] = json!(accent);
    theme
}
fn themed(maker: &Maker, base: u64, intent: &str, theme: Value) -> String {
    let mut set: Value = serde_json::from_str(&change(maker, base, intent, json!([]), json!([]), json!({"en-GB":{"theme.builder_glow":"Glow"}}))).unwrap();
    set["themes"] = json!([theme]);
    set.to_string()
}

// Review (PR 1051): a branch that only changes a theme's tokens, its label kept, showed "No changes yet." while Promote
// would change the theme in the shared world; the diff lists the theme.
#[test]
fn a_theme_changed_on_a_branch_is_in_its_diff() {
    let mut store = loaded();
    let at = store.metadata.revision;
    apply_change_set(&mut store, "change", &themed(&agent(), at, "Add the glow theme", glow(1, "#1d5fd6")), &mut NoMeter).unwrap();
    let id = branch_open(&mut store, &agent()).unwrap();
    let at = branch_at(&store, id);
    branch_apply(&mut store, id, "change", &themed(&agent(), at, "A deeper accent", glow(2, "#174ea6")), &mut NoMeter).unwrap();
    let diff = branch_diff(&store, id, "en-GB", Some("owner")).unwrap();
    assert_eq!(diff["refused"], Value::Null);
    assert_eq!(diff["themes"], json!([{"id":"builder_glow","title":"Glow","change":"changed"}]));
    assert_eq!((diff["capsules"].clone(), diff["text"].clone()), (json!([]), json!([])));
}

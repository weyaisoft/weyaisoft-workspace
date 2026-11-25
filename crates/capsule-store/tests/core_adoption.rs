// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0035 IMP-0010 IMP-0021 TST-0008
//! A store published from a newer build adopts the core catalogue that build ships (decision revision_writes_rulings
//! Q2: the core changes only with a release, never by change set). The old world plays one loaded before the app_map
//! renderer and type joined the core (ticket 2707) and before the core's version step: core version 1 without them.
use capsule_store::{*, native::MemoryStore};
use serde_json::{json, Value};

fn shipped_core() -> Value {
    let (_, text) = embedded::WITH_EXAMPLES.iter().find(|(n, _)| n.replace('\\', "/").ends_with("catalogue/core.json")).unwrap();
    serde_json::from_str(text).unwrap()
}
/// The text keys the shipped app_map type names, which a world from before it lacks.
fn app_map_keys() -> Vec<String> {
    let core = shipped_core();
    let t = core["types"].as_array().unwrap().iter().find(|t| t["id"] == "app_map").unwrap();
    t.as_object().unwrap().iter().filter(|(k, _)| k.ends_with("_key")).map(|(_, v)| v.as_str().unwrap().to_string()).collect()
}
/// The embedded world with its core at `version`, less the app_map renderer and type and the catalogue words they name,
/// as owner's store holds it (built 2026-11-01).
fn old(version: u64) -> MemoryStore {
    let keys = app_map_keys();
    assert!(!keys.is_empty(), "the shipped app_map type names its words");
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(n, t)| {
        let path = n.replace('\\', "/");
        if path.ends_with("catalogue/text.en-GB.json") {
            let mut text: Value = serde_json::from_str(t).unwrap();
            for key in &keys { text["entries"].as_object_mut().unwrap().remove(key); }
            return (n.to_string(), text.to_string());
        }
        if !path.ends_with("catalogue/core.json") { return (n.to_string(), t.to_string()); }
        let mut core: Value = serde_json::from_str(t).unwrap();
        core["version"] = json!(version);
        for list in ["renderers", "types"] {
            core[list].as_array_mut().unwrap().retain(|entry| entry["id"] != "app_map");
        }
        (n.to_string(), core.to_string())
    }).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store
}
fn held_core(store: &MemoryStore) -> Value {
    store.documents.values().filter(|d| d.active).map(|d| serde_json::from_str::<Value>(&d.template).unwrap())
        .find(|v| v["schema"] == "capsuleer/core@1").unwrap()
}
/// A change set putting one capsule of the app_map type, at the world's current revision.
fn map_capsule(store: &MemoryStore) -> String {
    json!({"schema":"capsuleer/change-set@1","id":"spec.map","made_by":{"kind":"agent","id":"spec"},
        "intent":"Put a capsule of a type only the shipped core has","base_world_revision":store.metadata.revision,
        "check_only":false,"put":[{"replaces_revision":null,"capsule":{"schema":"capsuleer/capsule@1","id":"spec.map",
        "type":{"id":"app_map","version":1},"revision":1,"owner":{"kind":"system","id":"capsuleer"},
        "text":{"title_key":"type.app_map","intent":"Show the shell as a tree.","description":"A map of every capsule, for the adoption test."},"origin":{"made_by":{"kind":"agent","id":"spec"},"created_ms":1793854800000_u64}}}],"delete":[],"text":{}}).to_string()
}

#[test]
fn an_old_world_adopts_the_shipped_core_once_and_keeps_its_rows() {
    let mut store = old(1);
    let error = { let change = map_capsule(&store); apply_change_set(&mut store, "before", &change, &mut NoMeter) }.unwrap_err();
    assert!(error.contains("unknown type app_map"), "the old core lacks app_map: {error}");
    let (settings, states, revision) = (store.settings.clone(), store.states.clone(), store.metadata.revision);
    let outcome = adopt_shipped_core(&mut store).unwrap();
    let version = shipped_core()["version"].clone();
    assert_eq!(serde_json::from_str::<Value>(&outcome).unwrap(), json!({"adopted":true,"core":version,"replaced":1}));
    assert_eq!(store.metadata.revision, revision + 1);
    assert_eq!(held_core(&store)["version"], version);
    assert!(store.metadata.image_pending, "the next emit carries the new core");
    for key in app_map_keys() {
        assert!(store.text.contains_key(&text_id("en-GB", &key)), "the core's words come with it: {key}");
    }
    assert_eq!((store.settings.clone(), store.states.clone()), (settings, states), "saved values and person state are kept");
    // Once is enough: a second call changes nothing.
    let after = store.clone();
    assert_eq!(serde_json::from_str::<Value>(&adopt_shipped_core(&mut store).unwrap()).unwrap()["adopted"], json!(false));
    assert!(store == after, "a world at the shipped core is left alone");
    // The emitted image is built against the shipped core, which the runtime requires.
    emit_app_image(&mut store).unwrap();
    let image: Value = serde_json::from_str(&store.image.as_ref().unwrap().image).unwrap();
    assert_eq!(image["built_against"]["core"], version);
    // A restart restores from the checkpoint under the recomputed catalogue identity and takes the new type.
    store.cache = Default::default();
    { let change = map_capsule(&store); apply_change_set(&mut store, "after", &change, &mut NoMeter) }.unwrap();
}

#[test]
fn a_restart_from_the_rows_alone_sees_the_adopted_core() {
    let mut store = old(1);
    adopt_shipped_core(&mut store).unwrap();
    store.cache = Default::default();
    store.checked = None;
    { let change = map_capsule(&store); apply_change_set(&mut store, "rows", &change, &mut NoMeter) }.unwrap();
}

#[test]
fn a_world_with_a_newer_core_or_an_edited_core_capsule_is_refused_and_nothing_written() {
    let shipped = shipped_core()["version"].as_u64().unwrap();
    let mut newer = old(shipped + 1);
    let before = newer.clone();
    let error = adopt_shipped_core(&mut newer).unwrap_err();
    assert!(error.contains("newer than"), "{error}");
    assert!(newer == before, "a refused adoption writes nothing");

    let mut edited = old(1);
    let row = edited.capsules.values_mut().find(|c| c.id == "menus.default").unwrap();
    let mut body: Value = serde_json::from_str(&row.body).unwrap();
    body["revision"] = json!(body["revision"].as_u64().unwrap() + 1);
    row.body = body.to_string();
    let before = edited.clone();
    let error = adopt_shipped_core(&mut edited).unwrap_err();
    assert!(error.contains("menus.default") && error.contains("overwrite"), "{error}");
    assert!(edited == before, "a refused adoption writes nothing");
}

#[test]
fn a_world_still_loading_is_refused() {
    let mut store = MemoryStore::default();
    assert!(adopt_shipped_core(&mut store).unwrap_err().contains("loading"));
}

/// Goal 1: a store built before the core listed the frame's colour pairs, holding the dark theme as it then shipped
/// (`dark`): core version 5 without frame_pairs, the old app_map-less core as `old` plays it otherwise.
fn before_frame_pairs(dark: impl Fn(&mut Value)) -> MemoryStore {
    world(true, |path, doc| if path.ends_with("themes/dark.json") { dark(doc) })
}
/// The embedded world, each source passed through `edit` by its path; with `old_core`, its core and words as
/// before_frame_pairs plays them.
fn world(old_core: bool, edit: impl Fn(&str, &mut Value)) -> MemoryStore {
    let sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(n, t)| {
        let path = n.replace('\\', "/");
        let mut doc: Value = serde_json::from_str(t).unwrap();
        let before = doc.clone();
        if old_core && path.ends_with("catalogue/core.json") {
            doc["version"] = json!(5);
            doc.as_object_mut().unwrap().remove("frame_pairs");
            for list in ["renderers", "types"] {
                doc[list].as_array_mut().unwrap().retain(|entry| entry["id"] != "app_map");
            }
        } else if old_core && path.ends_with("catalogue/text.en-GB.json") {
            for key in app_map_keys() { doc["entries"].as_object_mut().unwrap().remove(&key); }
        }
        edit(&path, &mut doc);
        if doc == before { (n.to_string(), t.to_string()) } else { (n.to_string(), doc.to_string()) }
    }).collect();
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store
}
fn held_theme(store: &MemoryStore, id: &str) -> Value {
    store.documents.values().filter(|d| d.active).map(|d| serde_json::from_str::<Value>(&d.template).unwrap())
        .find(|v| v["schema"] == "capsuleer/theme@1" && v["id"] == id).unwrap()
}
/// The dark theme as version 1 shipped it, whose loss fails the frame's loss on surface_2 pair at 4.33:1.
fn first_dark(dark: &mut Value) {
    dark["version"] = json!(1);
    dark["tokens"]["loss"]["value"] = json!("#e74c3c");
}

/// Goal 1 (return round 1): adopting a core whose frame pairs the held dark theme fails brings in the shipped dark theme
/// in the same step, so the world is checked as the refresh leaves it: one revision, core 6 and the corrected colour.
#[test]
fn a_store_holding_the_first_dark_theme_adopts_the_core_with_the_shipped_theme() {
    let mut store = before_frame_pairs(first_dark);
    assert_eq!(held_theme(&store, "dark")["tokens"]["loss"]["value"], "#e74c3c");
    let revision = store.metadata.revision;
    let outcome = adopt_shipped_core(&mut store).unwrap_or_else(|e| panic!("{e}"));
    let version = shipped_core()["version"].clone();
    assert_eq!(serde_json::from_str::<Value>(&outcome).unwrap(), json!({"adopted":true,"core":version,"replaced":5,"themes":["dark"]}));
    assert_eq!(store.metadata.revision, revision + 1, "one revision");
    assert_eq!(held_core(&store)["version"], version);
    let shipped_dark: Value = serde_json::from_str(embedded::WITH_EXAMPLES.iter()
        .find(|(n, _)| n.replace('\\', "/").ends_with("themes/dark.json")).unwrap().1).unwrap();
    assert_eq!(held_theme(&store, "dark"), shipped_dark, "the shipped dark theme replaced the held one");
    assert_eq!(store.documents.values().filter(|d| d.active && serde_json::from_str::<Value>(&d.template).unwrap()["id"] == "dark").count(), 1);
    emit_app_image(&mut store).unwrap();
    let image: Value = serde_json::from_str(&store.image.as_ref().unwrap().image).unwrap();
    assert_eq!((image["built_against"]["core"].clone(), image["themes"]["dark"]["tokens"]["loss"]["value"].clone()), (version, json!("#e85243")));
    // A restart from the rows alone holds both.
    store.cache = Default::default();
    store.checked = None;
    { let change = map_capsule(&store); apply_change_set(&mut store, "rows", &change, &mut NoMeter) }.unwrap();
}

/// Goal 1 (return round 1): a held theme the build doesn't ship stays as it is, so one failing the new core's frame
/// pairs is still refused, naming the pair, and nothing is written. Since shipped_theme_repair every held theme at a
/// shipped id becomes the shipped one, so the failing theme here is a tried theme with an id of its own.
#[test]
fn a_held_theme_failing_the_new_frame_pairs_with_no_newer_shipped_one_is_refused() {
    let mut store = before_frame_pairs(|_| {});
    let mut sea = shipped_theme("dark");
    first_dark(&mut sea);
    sea["id"] = json!("sea"); sea["label_key"] = json!("theme.sea");
    save_theme(&mut store, &sea).unwrap_or_else(|e| panic!("the tried theme: {e}"));
    let before = store.clone();
    let error = adopt_shipped_core(&mut store).unwrap_err();
    assert!(error.contains("T_CONTRAST") && error.contains("theme sea frame pair loss on surface_2: token(loss) against token(surface_2) is 4.33:1; requires 4.5:1"), "{error}");
    assert!(store == before, "a refused adoption writes nothing");
}

/// store_trust (triage 2026-11-08, try a theme): core adoption, the way a shipped theme reaches a store with a release,
/// still replaces the held dark theme with the shipped one; afterwards a change set replacing that shipped theme with a
/// person's own is refused, and nothing is written.
/// Expected red before the fix: the person's dark replaced the shipped one for the whole world.
#[test]
fn adoption_brings_the_shipped_theme_and_no_change_set_replaces_it() {
    let mut store = before_frame_pairs(first_dark);
    adopt_shipped_core(&mut store).unwrap_or_else(|e| panic!("{e}"));
    let shipped_dark: Value = serde_json::from_str(embedded::WITH_EXAMPLES.iter()
        .find(|(n, _)| n.replace('\\', "/").ends_with("themes/dark.json")).unwrap().1).unwrap();
    assert_eq!(held_theme(&store, "dark"), shipped_dark, "adoption brought the shipped dark theme");
    let mut mine = shipped_dark.clone();
    mine["version"] = json!(shipped_dark["version"].as_u64().unwrap() + 1);
    mine["tokens"]["accent"]["value"] = json!("#5b9bff");
    let change = json!({"schema":"capsuleer/change-set@1","id":"themes.dark","made_by":{"kind":"person","id":"owner"},
        "intent":"Try the theme dark","base_world_revision":store.metadata.revision,"check_only":false,"put":[],"delete":[],
        "themes":[mine],"text":{},"state":[]});
    let before = store.clone();
    let error = apply_change_set(&mut store, "spec", &change.to_string(), &mut NoMeter).unwrap_err();
    assert!(error.contains("R_THEME_SHIPPED"), "{error}");
    assert!(store == before, "a refused theme writes nothing");
    assert_eq!(held_theme(&store, "dark"), shipped_dark);
}

fn shipped_theme(id: &str) -> Value {
    serde_json::from_str(embedded::WITH_EXAMPLES.iter().find(|(n, _)| n.replace('\\', "/").ends_with(&format!("themes/{id}.json"))).unwrap().1).unwrap()
}
/// Saves a person's theme as the app's tryTheme sends it, with the words its label names, at the world's current revision.
fn save_theme(store: &mut MemoryStore, theme: &Value) -> Result<String, String> {
    let id = theme["id"].as_str().unwrap();
    let change = json!({"schema":"capsuleer/change-set@1","id":format!("themes.{id}"),"made_by":{"kind":"person","id":"owner"},
        "intent":format!("Try the theme {id}"),"base_world_revision":store.metadata.revision,"check_only":false,"put":[],"delete":[],
        "themes":[theme],"text":{"en-GB":{theme["label_key"].as_str().unwrap():id}},"state":[]});
    apply_change_set(store, "spec", &change.to_string(), &mut NoMeter)
}
/// owner picks `theme` in appearance.theme, his own value, replacing his stored revision `replaces`.
fn pick(store: &mut MemoryStore, theme: &str, replaces: Option<u64>) -> Result<String, String> {
    let change = json!({"schema":"capsuleer/change-set@1","id":"pick.theme","made_by":{"kind":"person","id":"owner"},
        "intent":"Pick a theme.","base_world_revision":store.metadata.revision,"check_only":false,"put":[],"delete":[],"text":{},
        "set":[{"replaces_revision":replaces,"value":{"schema":"capsuleer/setting-value@1","capsule":"climate.app",
        "setting":"appearance.theme","scope":"personal","person":"owner","value":theme,"revision":replaces.unwrap_or(0) + 1,
        "changed_ms":1793010000000u64,"changed_by":"owner"}}]});
    apply_change_set(store, "pick", &change.to_string(), &mut NoMeter)
}
fn picked(store: &MemoryStore) -> Option<Value> {
    setting_values(store, Some("climate.app"), Some("owner")).into_iter().find(|v| v.setting == "appearance.theme")
        .map(|v| serde_json::from_str::<Value>(&v.body).unwrap()["value"].clone())
}
fn theme_rows(store: &MemoryStore, id: &str) -> Vec<Document> {
    store.documents.values().filter(|d| d.active && serde_json::from_str::<Value>(&d.template).unwrap()["id"] == id).cloned().collect()
}
/// A person's light at version 999: saved before a release shipped light, or under its id before store_trust.
fn persons_light() -> Value {
    let mut light = shipped_theme("light");
    light["version"] = json!(999);
    light
}
/// A person's dark at a version above the shipped one, as a change set saved it before store_trust.
fn persons_dark() -> Value {
    let mut dark = shipped_theme("dark");
    dark["version"] = json!(dark["version"].as_u64().unwrap() + 1);
    dark["tokens"]["accent"]["value"] = json!("#5b9bff");
    dark
}
/// The embedded world with the shipped theme `id` replaced by `theme`; with `old_core`, as before_frame_pairs plays it.
fn taken(id: &str, theme: &Value, old_core: bool) -> MemoryStore {
    let file = format!("themes/{id}.json");
    world(old_core, |path, doc| if path.ends_with(&file) { *doc = theme.clone(); })
}

/// shipped_theme_repair (triage 2026-11-08, store trust): a person's light at version 999, which no change set can lower,
/// gives way to the shipped light when the store adopts what this build ships, at the core it already holds: one
/// revision, by the system, and nothing else written. owner's pick of light still holds, since it names the id; the
/// image carries the shipped light, a restart from the rows alone holds it, and the person still can't put theirs back.
/// Expected red before the fix: the person's light stayed as everyone's light.
#[test]
fn a_persons_light_at_version_999_gives_way_to_the_shipped_light_and_their_pick_holds() {
    let mut store = taken("light", &persons_light(), false);
    pick(&mut store, "light", None).unwrap_or_else(|e| panic!("owner picks light: {e}"));
    let (settings, states, revision) = (store.settings.clone(), store.states.clone(), store.metadata.revision);
    let outcome = adopt_shipped_core(&mut store).unwrap_or_else(|e| panic!("{e}"));
    let version = shipped_core()["version"].clone();
    assert_eq!(serde_json::from_str::<Value>(&outcome).unwrap(), json!({"adopted":false,"repaired":true,"core":version,"themes":["light"]}));
    assert_eq!(store.metadata.revision, revision + 1, "one revision");
    assert_eq!(held_core(&store)["version"], version);
    assert_eq!(held_theme(&store, "light"), shipped_theme("light"), "the shipped light replaced the person's");
    assert_eq!(theme_rows(&store, "light").len(), 1);
    assert_eq!((store.settings.clone(), store.states.clone()), (settings, states), "saved values and person state are kept");
    assert_eq!(picked(&store), Some(json!("light")), "the pick names a theme the world still holds");
    let log = history(&store, 1, None).unwrap();
    assert_eq!((log[0].name.as_str(), log[0].made_by.kind.as_str()), ("core adoption", "system"));
    assert!(store.metadata.image_pending, "the next emit carries the shipped light");
    emit_app_image(&mut store).unwrap();
    let image: Value = serde_json::from_str(&store.image.as_ref().unwrap().image).unwrap();
    assert_eq!(image["themes"]["light"], shipped_theme("light"));
    // A restart from the rows alone holds the shipped light and takes owner's next pick.
    store.cache = Default::default();
    store.checked = None;
    pick(&mut store, "dark", Some(1)).unwrap_or_else(|e| panic!("a pick after a restart: {e}"));
    // The person can't put theirs back: a change set saves no theme at a shipped id but the shipped one.
    let mut again = persons_light();
    again["version"] = json!(1000);
    let before = store.clone();
    let error = save_theme(&mut store, &again).unwrap_err();
    assert!(error.contains("R_THEME_SHIPPED"), "{error}");
    assert!(store == before, "a refused theme writes nothing");
}

/// shipped_theme_repair: a store whose dark a person replaced before store_trust, at a version above the shipped one, is
/// repaired the same way.
/// Expected red before the fix: the person's dark stayed.
#[test]
fn a_dark_replaced_before_store_trust_is_repaired() {
    let mut store = taken("dark", &persons_dark(), false);
    assert_eq!(held_theme(&store, "dark")["tokens"]["accent"]["value"], "#5b9bff");
    let revision = store.metadata.revision;
    let outcome = adopt_shipped_core(&mut store).unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(serde_json::from_str::<Value>(&outcome).unwrap()["themes"], json!(["dark"]));
    assert_eq!(store.metadata.revision, revision + 1);
    assert_eq!(held_theme(&store, "dark"), shipped_theme("dark"));
    assert_eq!(theme_rows(&store, "dark").len(), 1);
}

/// shipped_theme_repair: adopting a newer core brings back a taken shipped theme too, whatever its version, in the same
/// one revision as the core.
/// Expected red before the fix: the light at 999 was kept, since only an older held theme was replaced.
#[test]
fn adopting_a_newer_core_also_brings_back_a_taken_shipped_theme() {
    let mut store = taken("light", &persons_light(), true);
    let revision = store.metadata.revision;
    let outcome = adopt_shipped_core(&mut store).unwrap_or_else(|e| panic!("{e}"));
    let version = shipped_core()["version"].clone();
    assert_eq!(serde_json::from_str::<Value>(&outcome).unwrap(), json!({"adopted":true,"core":version,"replaced":5,"themes":["light"]}));
    assert_eq!(store.metadata.revision, revision + 1, "one revision");
    assert_eq!(held_core(&store)["version"], version);
    assert_eq!(held_theme(&store, "light"), shipped_theme("light"));
}

/// shipped_theme_repair: an exact shipped theme isn't rewritten and a tried theme with an id of its own is kept, row for
/// row; a store holding nothing to repair is left alone, with no revision.
/// Expected red before the fix: the taken light stayed.
#[test]
fn exact_shipped_themes_and_tried_themes_are_left_alone() {
    let mut untouched = world(false, |_, _| {});
    let before = untouched.clone();
    assert_eq!(serde_json::from_str::<Value>(&adopt_shipped_core(&mut untouched).unwrap()).unwrap()["adopted"], json!(false));
    assert!(untouched == before, "a world holding the shipped themes is left alone");

    let mut store = taken("light", &persons_light(), false);
    let mut sea = shipped_theme("light");
    sea["id"] = json!("sea"); sea["label_key"] = json!("theme.sea");
    save_theme(&mut store, &sea).unwrap_or_else(|e| panic!("the tried theme: {e}"));
    let (dark, tried) = (theme_rows(&store, "dark"), theme_rows(&store, "sea"));
    adopt_shipped_core(&mut store).unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(held_theme(&store, "light"), shipped_theme("light"));
    assert_eq!(theme_rows(&store, "dark"), dark, "the exact shipped dark keeps its row as it was");
    assert_eq!(theme_rows(&store, "sea"), tried, "the tried theme keeps its row as it was");
    // Once is enough: a second call changes nothing.
    let after = store.clone();
    assert_eq!(serde_json::from_str::<Value>(&adopt_shipped_core(&mut store).unwrap()).unwrap(), json!({"adopted":false,"core":shipped_core()["version"]}));
    assert!(store == after, "a repaired world is left alone");
}

/// The shipped setting catalogue's settings a version added.
fn settings_since(version: u64) -> Vec<Value> {
    let (_, text) = embedded::BASELINE.iter().find(|(n, _)| n.replace('\\', "/").ends_with("catalogue/settings.json")).unwrap();
    let catalogue: Value = serde_json::from_str(text).unwrap();
    catalogue["settings"].as_array().unwrap().iter().filter(|s| s["since"] == version).cloned().collect()
}
/// The catalogue text keys setting catalogue 15 added: the new settings' words and each limit's evidence words.
fn words_since_15() -> Vec<String> {
    let (_, text) = embedded::BASELINE.iter().find(|(n, _)| n.replace('\\', "/").ends_with("catalogue/settings.json")).unwrap();
    let catalogue: Value = serde_json::from_str(text).unwrap();
    let added: Vec<String> = settings_since(15).iter().map(|s| format!("setting.{}.", s["id"].as_str().unwrap())).collect();
    let (_, words) = embedded::BASELINE.iter().find(|(n, _)| n.replace('\\', "/").ends_with("catalogue/text.en-GB.json")).unwrap();
    let words: Value = serde_json::from_str(words).unwrap();
    let mut keys: Vec<String> = words["entries"].as_object().unwrap().keys().filter(|k| added.iter().any(|a| k.starts_with(a.as_str()))).cloned().collect();
    for setting in catalogue["settings"].as_array().unwrap() {
        for key in ["note_key", "measure_key"] {
            if let Some(key) = setting["limit"]["evidence"][key].as_str() { keys.push(key.to_string()); }
        }
    }
    keys
}
/// A document as a store from before core 37 (REQ-0013) held it, or None when it came with core 37: the outside call
/// example, the agent's add_secret and add_call tools (with their words and agent-tools.json's harness for them),
/// error-handling.json's call_failed rule and the cas.web_call dialog all name what core 37 (or, for the dialog's
/// data.text_bytes ports, a later setting catalogue) added, so an older store refuses them. Likewise the agent harness's
/// documents, which came with core 38 (REQ-0014): the agent loop example and the Agent's loop, chat and chat skill name
/// its agent_prompt and agent_reply effects and agent.continued event, or the loop's variables, and error-handling.json's
/// agent_failed rule names its error.
fn before_37(path: &str, text: &str) -> Option<String> {
    let tool = |p: &str| p.contains("agent.claude.tools.add_secret") || p.contains("agent.claude.tools.add_call")
        || p.contains("agent.claude.loop") || p.contains("agent.claude.chat") || p.contains("agent.claude.skills.chat");
    let dialog = path.rsplit('/').next().is_some_and(|f| f.starts_with("web_call")) && path.contains("platform/");
    let harness = path.ends_with("examples/valid/harness-loop.json");
    if path.ends_with("examples/valid/outside-call.json") || harness || tool(path) || dialog { return None }
    if path.ends_with("examples/valid/error-handling.json") {
        let mut doc: Value = serde_json::from_str(text).unwrap();
        let newer = |id: &str| id.contains("call_failed") || id.contains("agent_failed");
        doc["capsules"].as_array_mut().unwrap().retain(|c| !newer(c["id"].as_str().unwrap_or_default()));
        doc["text"].as_object_mut().unwrap().retain(|k, _| !newer(k));
        return Some(doc.to_string());
    }
    if path.ends_with("examples/valid/agent-tools.json") {
        let harness = |id: &str| id.starts_with("harness.add_secret") || id.starts_with("harness.add_call")
            || id.starts_with("capsule.harness.add_secret") || id.starts_with("capsule.harness.add_call");
        let mut doc: Value = serde_json::from_str(text).unwrap();
        doc["capsules"].as_array_mut().unwrap().retain(|c| !harness(c["id"].as_str().unwrap_or_default()));
        doc["text"].as_object_mut().unwrap().retain(|k, _| !harness(k));
        return Some(doc.to_string());
    }
    if path.ends_with("packages/agent/text.en-GB.json") {
        let mut doc: Value = serde_json::from_str(text).unwrap();
        doc["entries"].as_object_mut().unwrap().retain(|k, _| !tool(k));
        return Some(doc.to_string());
    }
    Some(text.to_string())
}
/// packages/agent's documents as main shipped them before core 35 (8b59af7f): change_variable's own value input 16,384
/// bytes, where the shipped package names logic.value_bytes.
fn agent_before_35() -> Vec<(String, String)> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/agent");
    let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
    names.sort();
    names.into_iter().map(|p| {
        let name = format!("packages/agent/{}", p.file_name().unwrap().to_string_lossy());
        let mut doc: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
        if name.ends_with("agent.claude.tools.change_variable.json") {
            assert_eq!(doc["ports"][1]["value_type"]["of"]["max_bytes"], json!({"limit": "logic.value_bytes"}));
            doc["ports"][1]["value_type"]["of"]["max_bytes"] = json!(16384);
        }
        before_37(&name, &doc.to_string()).map(|text| (name, text))
    }).flatten().collect()
}
/// A store as main left it before REQ-0010 step 3 (8b59af7f): core 34 (tests/fixtures/core-34.json, main's core.json),
/// setting catalogue 14 (the release, its ledger and words, no migration to 15), the schema examples and the agent
/// package as main shipped them. This build's capsule-type schema no longer has a family's max_members, which core 34's
/// types carry, so a fresh load of core 34 is refused; a store loaded by an older build holds it in its core document's
/// row, which adoption replaces without checking it (adopt_shipped_core checks the world with the shipped core). The
/// world is loaded with those fields left out and the row then holds core 34 exactly, as such a store's does.
fn before_35() -> MemoryStore { before_35_with(vec![]) }
/// before_35, also holding `held`: documents main's examples held that this build's no longer do.
fn before_35_with(held: Vec<(String, String)>) -> MemoryStore {
    let added: Vec<Value> = settings_since(15).iter().map(|s| s["id"].clone()).collect();
    assert!(!added.is_empty(), "catalogue 15 adds settings");
    let words = words_since_15();
    let quoted: Vec<String> = added.iter().map(|id| id.to_string()).collect();
    let mut sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().filter(|(n, t)| {
        let n = n.replace('\\', "/");
        // The step's own migration (and catalogue 16's), the corpus set that steps from 16, and an example naming a
        // catalogue 15 setting came with the steps; main held none of them.
        !n.ends_with("catalogue/setting-migration-15.json") && !n.ends_with("catalogue/setting-migration-16.json")
            && !n.ends_with("examples/valid/change-set-catalogue-revision.json")
            && !(n.contains("examples/valid/") && quoted.iter().any(|id| t.contains(id.as_str())))
    }).map(|(n, t)| {
        let path = n.replace('\\', "/");
        let text = if path.ends_with("catalogue/core.json") {
            let mut core: Value = serde_json::from_str(include_str!("fixtures/core-34.json")).unwrap();
            for t in core["types"].as_array_mut().unwrap() {
                if let Some(family) = t.get_mut("family").and_then(Value::as_object_mut) { family.remove("max_members"); }
            }
            core.to_string()
        } else if path.ends_with("catalogue/settings.json") {
            embedded::RELEASES.iter().find(|(r, _)| r.ends_with("settings-14.json")).unwrap().1.to_string()
        } else if path.ends_with("catalogue/setting-ledger.json") {
            let mut ledger: Value = serde_json::from_str(t).unwrap();
            ledger["settings"].as_array_mut().unwrap().retain(|id| !added.contains(id));
            ledger["versions"].as_array_mut().unwrap().retain(|v| v["version"].as_u64().unwrap() < 15);
            ledger.to_string()
        } else if path.ends_with("catalogue/text.en-GB.json") {
            let mut text: Value = serde_json::from_str(t).unwrap();
            for key in &words { text["entries"].as_object_mut().unwrap().remove(key); }
            text.to_string()
        } else {
            t.to_string()
        };
        before_37(&path, &text).map(|text| (n.to_string(), text))
    }).flatten().collect();
    sources.extend(agent_before_35());
    sources.extend(held);
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    let core = store.documents.values_mut().filter(|d| d.active)
        .find(|d| serde_json::from_str::<Value>(&d.template).unwrap()["schema"] == "capsuleer/core@1").unwrap();
    core.template = include_str!("fixtures/core-34.json").to_string();
    assert!(core.template.contains("\"max_members\""), "the held core 34 keeps its family max_members");
    store
}
/// The refresh's catalogue step from 14 to 15 (scripts/dev_store.py catalogue_step): the settings 15 adds, the ones it
/// revises (the run budgets gain limit), its migration and the words the store lacks.
fn step_to_15(store: &MemoryStore) -> String {
    let released = released_catalogue(15).unwrap();
    let held = released_catalogue(14).unwrap().catalogue;
    let old: std::collections::BTreeMap<&str, &Value> = held["settings"].as_array().unwrap().iter().map(|s| (s["id"].as_str().unwrap(), s)).collect();
    let settings = released.catalogue["settings"].as_array().unwrap();
    let add: Vec<&Value> = settings.iter().filter(|s| !old.contains_key(s["id"].as_str().unwrap())).collect();
    let revise: Vec<Value> = settings.iter().filter_map(|s| {
        let held = old.get(s["id"].as_str().unwrap())?;
        let mut s = s.clone();
        s["since"] = held["since"].clone();
        (&s != *held).then_some(s)
    }).collect();
    assert!(revise.iter().any(|s| s["id"] == "logic.step_budget"), "the run budgets gain limit");
    let (_, words) = embedded::BASELINE.iter().find(|(n, _)| n.replace('\\', "/").ends_with("catalogue/text.en-GB.json")).unwrap();
    let words: Value = serde_json::from_str(words).unwrap();
    let text: serde_json::Map<String, Value> = words_since_15().into_iter().map(|k| { let v = words["entries"][&k].clone(); (k, v) }).collect();
    json!({"schema":"capsuleer/change-set@1","id":"cas.catalogue","made_by":{"kind":"system","id":"capsuleer"},
        "intent":"Step the setting catalogue from 14 to 15 without resetting saved values or person state",
        "base_world_revision":store.metadata.revision,"check_only":false,
        "catalogues":[{"catalogue":"setting_catalogue","replaces_version":14,"version":15,"add":add,"revise":revise,"migration":released.migration.unwrap()}],
        "put":[],"delete":[],"text":{"en-GB":text}}).to_string()
}

/// REQ-0010 step 3, the ARC-0007 point 4 ruling: a store made before core 35 (core 34, setting catalogue 14, its examples
/// and main's agent package, whose change_variable input is 16,384 bytes) adopts core 35. Core 35's group policy names
/// the catalogue 15 settings, so the store takes the catalogue step first; its documents then join the named ports.
#[test]
fn a_store_from_before_core_35_adopts_it_after_its_catalogue_step() {
    let mut store = before_35();
    assert_eq!(held_core(&store)["version"], json!(34));
    let (settings, states) = (store.settings.clone(), store.states.clone());
    // Before the step the store's catalogue lacks the settings core 35's group policy names: refused, nothing written.
    let held = store.clone();
    let error = adopt_shipped_core(&mut store).unwrap_err();
    for id in ["data.list_items", "data.text_bytes", "data.file_bytes", "data.folder_files"] {
        assert!(error.contains(&format!("unknown setting {id}")), "{error}");
    }
    assert!(store == held, "a refused adoption writes nothing");
    // The catalogue step under core 34, then the adoption.
    { let change = step_to_15(&store); apply_change_set(&mut store, "step", &change, &mut NoMeter) }.unwrap();
    let outcome = adopt_shipped_core(&mut store).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&outcome).unwrap()["adopted"], json!(true));
    assert_eq!(held_core(&store)["version"], shipped_core()["version"]);
    assert_eq!((store.settings.clone(), store.states.clone()), (settings, states), "saved values and person state are kept");
    emit_app_image(&mut store).unwrap();
    let image: Value = serde_json::from_str(&store.image.as_ref().unwrap().image).unwrap();
    assert_eq!((image["built_against"]["core"].clone(), image["built_against"]["setting_catalogue"].clone()), (shipped_core()["version"].clone(), json!(15)));
}

/// REQ-0010 step 4: a CAS store made before core 35 holds the schema examples main shipped, among them
/// examples/valid/value-system-limit.json, a "*" system row for logic.max_nodes. Catalogue 15 makes logic.max_nodes a
/// limit, so the row must still let the catalogue step through, and the adoption after it moves the value into
/// platform.settings.
#[test]
fn a_store_from_before_core_35_holding_a_world_limit_row_steps_and_moves_it() {
    let doc = include_str!("../../../capsuleer-schemas/examples/invalid/value-system-limit.json");
    let mut store = before_35_with(vec![("capsuleer-schemas/examples/valid/value-system-limit.json".into(), doc.into())]);
    assert!(store.settings.values().any(|row| row.capsule == "*" && row.setting == "logic.max_nodes"));
    { let change = step_to_15(&store); apply_change_set(&mut store, "step", &change, &mut NoMeter) }.unwrap();
    let outcome: Value = serde_json::from_str(&adopt_shipped_core(&mut store).unwrap()).unwrap();
    assert_eq!(outcome["adopted"], json!(true), "{outcome}");
    let settings: Value = serde_json::from_str(&store.capsules["platform.settings"].body).unwrap();
    assert_eq!(settings["values"]["logic.max_nodes"], json!(800));
    assert!(!store.settings.values().any(|row| row.setting == "logic.max_nodes"));
}

/// Main's documents as REQ-0010 step 4 left them (0eb416bb, core 35), where core 36 widens them: the three schema
/// examples and the four demo documents joined to a named output (tests/fixtures/before-36/).
const BEFORE_36: &[(&str, &str)] = &[
    ("capsuleer-schemas/examples/valid/content-display.json", include_str!("fixtures/before-36/content-display.json")),
    ("capsuleer-schemas/examples/valid/files.json", include_str!("fixtures/before-36/files.json")),
    ("capsuleer-schemas/examples/valid/spatial-layout-box.json", include_str!("fixtures/before-36/spatial-layout-box.json")),
    ("packages/demo/blank.journal.list.json", include_str!("fixtures/before-36/blank.journal.list.json")),
    ("packages/demo/blank.notes.json", include_str!("fixtures/before-36/blank.notes.json")),
    ("packages/demo/blank.save-note.note.json", include_str!("fixtures/before-36/blank.save-note.note.json")),
    ("packages/demo/blank.save-note.notes.json", include_str!("fixtures/before-36/blank.save-note.notes.json")),
];
/// A demo store as main left it: core 35 (tests/fixtures/core-35.json, main's core.json), setting catalogue 15, the
/// schema examples, then packages/demo, packages/agent and packages/platform (so it holds platform.settings), each
/// document as main shipped it.
fn demo_at_35() -> MemoryStore {
    let main = |name: &str| BEFORE_36.iter().find(|(n, _)| name.ends_with(n)).map(|(_, t)| t.to_string());
    let mut sources: Vec<(String, String)> = embedded::WITH_EXAMPLES.iter().map(|(n, t)| {
        let path = n.replace('\\', "/");
        let text = if path.ends_with("catalogue/core.json") { include_str!("fixtures/core-35.json").to_string() }
            else { main(&path).unwrap_or_else(|| t.to_string()) };
        before_37(&path, &text).map(|text| (n.to_string(), text))
    }).flatten().collect();
    for folder in ["packages/demo", "packages/agent", "packages/platform"] {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(folder);
        let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
        names.sort();
        for p in names {
            let name = format!("{folder}/{}", p.file_name().unwrap().to_string_lossy());
            let text = main(&name).unwrap_or_else(|| std::fs::read_to_string(&p).unwrap());
            if let Some(text) = before_37(&name, &text) { sources.push((name, text)); }
        }
    }
    let mut store = MemoryStore::default();
    load_world_batch(&mut store, &json!(sources).to_string(), true).unwrap();
    store
}
/// A person's own value of the demo's journal notes (blank.notes), one note `bytes` long, replacing `replaces`.
fn notes(store: &mut MemoryStore, bytes: usize, replaces: Option<u64>) -> Result<String, String> {
    let value = json!([{"id":1,"when":1794385200000_u64,"note":"x".repeat(bytes)}]);
    let change = json!({"schema":"capsuleer/change-set@1","id":"spec.notes","made_by":{"kind":"person","id":"ann"},
        "intent":"Keep a journal note.","base_world_revision":store.metadata.revision,"check_only":false,"put":[],"delete":[],"text":{},
        "lasting":[{"variable":"blank.notes","profile":"ann","value":value,"replaces_revision":replaces}],"lasting_reset":[]});
    apply_change_set(store, "spec", &change.to_string(), &mut NoMeter)
}
/// Every capsule's starting value (a variable's value), by id.
fn starting_values(store: &MemoryStore) -> std::collections::BTreeMap<String, Value> {
    store.capsules.values().filter_map(|c| {
        let body: Value = serde_json::from_str(&c.body).unwrap();
        body["logic"]["op"].get("value").map(|v| (c.id.clone(), v.clone()))
    }).collect()
}

/// Issue 985 (ARC-0007 revision 5): a store at main's state (core 35, platform.settings held) adopts core 36, whose
/// output ports name the limits they copied, in one system revision that also widens the documents its world holds
/// joined to them: a typed note's 1,024 bytes become data.text_bytes on the record it is wired into, the list that
/// keeps the records and the person variable that holds them. Nothing kept changes, and the widened world takes what the
/// narrower one refused.
#[test]
fn a_store_at_core_35_adopts_core_36_widening_its_joined_documents_and_keeping_its_values() {
    let mut store = demo_at_35();
    assert_eq!(held_core(&store)["version"], json!(35));
    assert!(store.capsules.contains_key("platform.settings"), "main's store holds platform.settings");
    notes(&mut store, 1024, None).unwrap();
    let held = lasting_values(&store, Some("ann")).into_iter().find(|r| r.variable == "blank.notes").unwrap().revision;
    assert!(notes(&mut store, 1025, Some(held)).is_err(), "main's note is 1,024 bytes at most");
    let note_type = |store: &MemoryStore| {
        let body: Value = serde_json::from_str(&store.capsules["blank.notes"].body).unwrap();
        (body["logic"]["op"]["value_type"]["item"]["fields"]["note"]["max_bytes"].clone(), body["revision"].clone())
    };
    let (before_type, before_revision) = note_type(&store);
    assert_eq!(before_type, json!(1024));
    let kept = (store.settings.clone(), store.states.clone(), lasting_values(&store, Some("ann")), starting_values(&store));
    let revision = store.metadata.revision;

    let outcome: Value = serde_json::from_str(&adopt_shipped_core(&mut store).unwrap()).unwrap();
    assert_eq!((outcome["adopted"].clone(), outcome["core"].clone(), outcome["replaced"].clone()), (json!(true), shipped_core()["version"].clone(), json!(35)), "{outcome}");
    let widened: Vec<&str> = outcome["widened"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    for id in ["blank.notes", "blank.save-note.note", "blank.save-note.notes", "blank.journal.list", "spatialbox.s.start"] {
        assert!(widened.contains(&id), "{id} is widened: {widened:?}");
    }
    assert_eq!(store.metadata.revision, revision + 1, "one system revision adopts the core and widens");
    assert_eq!(held_core(&store)["version"], shipped_core()["version"]);
    assert_eq!(note_type(&store), (json!({"limit": "data.text_bytes"}), before_revision), "the note names the limit, at its own revision");
    let after = (store.settings.clone(), store.states.clone(), lasting_values(&store, Some("ann")), starting_values(&store));
    assert!(after == kept, "saved values, person state, lasting values and starting values are kept");

    // The widened world takes a note the narrower one refused, and emits against the new core.
    let held = lasting_values(&store, Some("ann")).into_iter().find(|r| r.variable == "blank.notes").unwrap().revision;
    notes(&mut store, 2000, Some(held)).unwrap();
    emit_app_image(&mut store).unwrap();
    let image: Value = serde_json::from_str(&store.image.as_ref().unwrap().image).unwrap();
    assert_eq!(image["built_against"]["core"], shipped_core()["version"]);
    // Once is enough.
    assert_eq!(serde_json::from_str::<Value>(&adopt_shipped_core(&mut store).unwrap()).unwrap()["adopted"], json!(false));
}

/// An agent's change to `id` that rewords its intent: the revision it makes.
fn reword(store: &mut MemoryStore, id: &str, intent: &str) -> u64 {
    let mut body: Value = serde_json::from_str(&store.capsules[id].body).unwrap();
    let held = body["revision"].as_u64().unwrap();
    body["revision"] = json!(held + 1);
    body["text"]["intent"] = json!(intent);
    let change = json!({"schema":"capsuleer/change-set@1","id":"spec.reword","made_by":{"kind":"agent","id":"claude"},
        "intent":"Reword a capsule.","base_world_revision":store.metadata.revision,"check_only":false,
        "put":[{"capsule":body,"replaces_revision":held}],"delete":[],"text":{}});
    apply_change_set(store, "spec", &change.to_string(), &mut NoMeter).unwrap_or_else(|e| panic!("{e}"));
    store.metadata.revision
}

/// PR 991 review: the adoption logs each body it widens, so undoing a later change to a widened capsule puts back the
/// widened body, not the narrower one a change set before the adoption logged (which core 36 refuses).
#[test]
fn an_undo_after_core_36_puts_back_the_widened_capsule() {
    let mut store = demo_at_35();
    reword(&mut store, "blank.notes", "Keep the journal's notes (core 35).");
    adopt_shipped_core(&mut store).unwrap();
    let max_bytes = |store: &MemoryStore| {
        let body: Value = serde_json::from_str(&store.capsules["blank.notes"].body).unwrap();
        (body["logic"]["op"]["value_type"]["item"]["fields"]["note"]["max_bytes"].clone(), body["text"]["intent"].clone())
    };
    assert_eq!(max_bytes(&store), (json!({"limit": "data.text_bytes"}), json!("Keep the journal's notes (core 35).")));
    let revision = reword(&mut store, "blank.notes", "Keep the journal's notes (core 36).");
    undo_change_set(&mut store, revision, &Maker::person("ann"), &mut NoMeter).unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(max_bytes(&store), (json!({"limit": "data.text_bytes"}), json!("Keep the journal's notes (core 35).")));
}

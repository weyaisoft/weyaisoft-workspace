// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! Base-locale references and capsule intent/description checks.
// trace: ARC-0014 IMP-0010 BRN-0023 BRN-0039
// trace: IMP-0008 REQ-0025 REQ-0026
use super::{nearest, World, SHOWN_PORT};
use crate::{entries, list, pattern::whitespace, s, Diagnostic, Phase};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

const BASE_LOCALE: &str = "en-GB";
const TEXT_KEYS: &[&str] = &[
    "title_key",
    "purpose_key",
    "help_key",
    "label_key",
    "locked_reason_key",
    "reason_key",
    "text_key",
    "message_key",
    // A limit setting's evidence (setting catalogue 15, REQ-0010): its note and how it will be measured.
    "note_key",
    "measure_key",
];
const MENU_SETTINGS: &[&str] = &["content.menu.items", "content.keymap.bindings"];
// The text renderer's placeholders prop (renderer-contracts.json): its text's {name}s are the capsule's input ports.
const BODY_KEY: &str = "body_key";
const WHOLE_WORDS: &[&str] = &[
    "todo",
    "tbd",
    "tba",
    "test",
    "testing",
    "placeholder",
    "n/a",
    "none",
];
const WHOLE_RUNS: &[char] = &['x', '-', '.', '?'];
const UPPER_MARKERS: &[&str] = &["TODO", "TBD", "FIXME"];
const LOWER_PHRASES: &[&str] = &["lorem ipsum", "fill this in", "fill me in"];

#[derive(Clone)]
struct Reference {
    key: String,
    capsule: String,
    path: String,
}
checkpoint_struct!(Reference { key, capsule, path });
// Stable source-order groups let an accepted edit replace one capsule's references
// without walking the other capsules. The checkpoint keeps the original flat order.
#[derive(Clone, Default)]
struct References {
    groups: BTreeMap<usize, Vec<Reference>>,
    capsules: BTreeMap<String, usize>,
    next: usize,
}
impl References {
    fn reserve(&mut self, id: &str) -> usize {
        if let Some(&at) = self.capsules.get(id) { return at; }
        let at = self.next; self.next += 1;
        self.capsules.insert(id.into(), at); at
    }
    fn push(&mut self, reference: Reference) {
        let at = if reference.capsule.is_empty() { let at = self.next; self.next += 1; at }
            else { self.reserve(&reference.capsule) };
        self.groups.entry(at).or_default().push(reference);
    }
    fn remove(&mut self, id: &str, keep_position: bool) {
        if let Some(&at) = self.capsules.get(id) { self.groups.remove(&at); }
        if !keep_position { self.capsules.remove(id); }
    }
    fn iter(&self) -> impl Iterator<Item = &Reference> { self.groups.values().flatten() }
    #[cfg(test)]
    fn len(&self) -> usize { self.iter().count() }
}
impl crate::checkpoint::Codec for References {
    fn encode(&self, out: &mut dyn crate::checkpoint::Sink) {
        self.iter().count().encode(out);
        for reference in self.iter() { reference.encode(out); }
    }
    fn decode(input: &mut crate::checkpoint::Reader<'_>) -> Result<Self, String> {
        let mut refs = Self::default();
        for reference in Vec::<Reference>::decode(input)? { refs.push(reference); }
        Ok(refs)
    }
}
#[derive(Clone, Default)]
pub(super) struct State {
    locales: BTreeMap<String, BTreeMap<String, String>>,
    keys: References,
    errors: Vec<Diagnostic>,
}
checkpoint_struct!(State { locales, keys, errors });
fn issue(
    errors: &mut Vec<Diagnostic>,
    code: &'static str,
    cap: &str,
    path: &str,
    message: impl Into<String>,
) {
    let mut d = Diagnostic::new(Phase::Text, code, cap, path, message);
    d.fix = "Provide the declared base-locale text and meaningful capsule intent and description."
        .into();
    errors.push(d);
}
impl State {
    pub(super) fn affected(&self, change: &Value) -> BTreeSet<String> {
        let Some(keys) = change["text"][BASE_LOCALE].as_object() else { return BTreeSet::new(); };
        self.keys.iter().filter(|r| keys.contains_key(&r.key) && !r.capsule.is_empty()).map(|r| r.capsule.clone()).collect()
    }
    pub(super) fn add(&mut self, doc: &Value, path: &str) {
        let tag = s(&doc["schema"]);
        if tag == "capsuleer/change-set@1" {
            return;
        }
        if tag != "capsuleer/text@1" {
            self.collect(doc, path, "");
        }
        match tag {
            "capsuleer/text@1" => self.declare(
                s(&doc["locale"]),
                &doc["entries"],
                &format!("{path}.entries"),
            ),
            "capsuleer/package@1" => {
                self.declare(BASE_LOCALE, &doc["text"], &format!("{path}.text"))
            }
            _ => {}
        }
    }
    fn declare(&mut self, locale: &str, values: &Value, path: &str) {
        let table = self.locales.entry(locale.into()).or_default();
        for (key, value) in entries(values) {
            if table.contains_key(key) {
                issue(
                    &mut self.errors,
                    "TXT_DUPLICATE_KEY",
                    "",
                    &format!("{path}.{key}"),
                    format!("text key {key} defined twice for {locale}"),
                );
            } else {
                table.insert(key.clone(), s(value).into());
            }
        }
    }
    fn reference(&mut self, value: &Value, path: &str, cap: &str) {
        if let Some(key) = value.as_str() {
            self.keys.push(Reference {
                key: key.into(),
                capsule: cap.into(),
                path: path.into(),
            });
        }
    }
    fn field(&mut self, key: &str, value: &Value, path: &str, cap: &str) {
        let at = format!("{path}.{key}");
        if TEXT_KEYS.contains(&key) && value.is_string() {
            self.reference(value, &at, cap);
        } else {
            self.collect(value, &at, cap);
        }
    }
    fn collect(&mut self, node: &Value, path: &str, cap: &str) {
        if let Some(items) = node.as_array() {
            for (i, item) in items.iter().enumerate() {
                self.collect(item, &format!("{path}[{i}]"), cap);
            }
            return;
        }
        if !node.is_object() {
            return;
        }
        match s(&node["schema"]) {
            "capsuleer/trace@1" => {
                for (i, step) in list(&node["steps"]).iter().enumerate() {
                    if let Some(log) = step.get("log") {
                        self.collect(log, &format!("{path}.steps[{i}].log"), cap);
                    }
                }
            }
            "capsuleer/capsule@1" => {
                let cap = s(&node["id"]);
                self.keys.reserve(cap);
                self.collect(&node["text"], &format!("{path}.text"), cap);
                let op = &node["logic"]["op"];
                let field = match s(&op["name"]) {
                    "fail" => Some("reason_key"),
                    "format" => Some("text_key"),
                    "log" => Some("message_key"),
                    _ => None,
                };
                if let Some(field) = field {
                    self.reference(&op[field], &format!("{path}.logic.op.{field}"), cap);
                }
                // Goal 28a: the text keys a version 2 table, chart or text names in its props (renderer-contracts.json).
                let props = &node["content"]["props"];
                self.reference(&props[BODY_KEY], &format!("{path}.content.props.{BODY_KEY}"), cap);
                for (field, key) in entries(&props["label_keys"]) {
                    self.reference(key, &format!("{path}.content.props.label_keys.{field}"), cap);
                }
                // FAIL-0163: a table's value_keys name the words its choice values draw in.
                for (value, key) in entries(&props["value_keys"]) {
                    self.reference(key, &format!("{path}.content.props.value_keys.{value}"), cap);
                }
                for setting in MENU_SETTINGS {
                    self.collect(
                        &node["values"][*setting],
                        &format!("{path}.values.{setting}"),
                        cap,
                    );
                }
                if let Some(trace) = node.get("trace") {
                    self.collect(trace, &format!("{path}.trace"), cap);
                }
            }
            "capsuleer/core@1" => {
                for (key, value) in entries(node) {
                    if key == "ops" {
                        for (i, op) in list(value).iter().enumerate() {
                            for (field, value) in
                                entries(op).filter(|(field, _)| field.as_str() != "params")
                            {
                                self.field(field, value, &format!("{path}.ops[{i}]"), cap);
                            }
                        }
                    } else {
                        self.field(key, value, path, cap);
                    }
                }
            }
            _ => {
                for (key, value) in entries(node) {
                    self.field(key, value, path, cap);
                }
            }
        }
    }
    /// A change set's text in its trial world: the touched capsules' keys go, the sound puts' keys come in, and its
    /// text entries replace the trial's.
    pub(super) fn apply(&mut self, doc: &Value, puts: &[(usize, &Value)], path: &str, touched: &BTreeSet<&str>) {
        for id in touched { self.keys.remove(id, false); }
        // A type a change set adds or revises names its keys too (ticket 2583).
        for (i, entry) in crate::list(&doc["types"]).iter().enumerate() {
            self.collect(&entry["type"], &format!("{path}.types[{i}].type"), "");
        }
        // So does a setting a catalogue revision adds or revises (ticket 2625).
        for (i, entry) in crate::list(&doc["catalogues"]).iter().enumerate() {
            if entry["catalogue"] == "core" || entry["replaces_version"].is_null() { continue; }
            for field in ["add", "revise"] {
                for (j, def) in crate::list(&entry[field]).iter().enumerate() {
                    self.collect(def, &format!("{path}.catalogues[{i}].{field}[{j}]"), "");
                }
            }
            // And the migration it carries, whose map values can name keys as a menu item's label_key (triage
            // 2026-11-08, review of the stored value text keys).
            if entry["migration"].is_object() {
                self.collect(&entry["migration"], &format!("{path}.catalogues[{i}].migration"), "");
            }
        }
        // And a theme it adds or replaces, whose label_key the save checks (triage 2026-11-08, try a theme).
        for (i, theme) in crate::list(&doc["themes"]).iter().enumerate() {
            self.collect(theme, &format!("{path}.themes[{i}]"), "");
        }
        // And a stored value it sets, as a menu item's label_key, which the saved world's full check reads from the value
        // document (triage 2026-11-08, review of the dry-run text check).
        for (i, entry) in crate::list(&doc["set"]).iter().enumerate() {
            self.collect(&entry["value"], &format!("{path}.set[{i}].value"), "");
        }
        for &(i, entry) in puts {
            self.collect(&entry["capsule"], &format!("{path}.put[{i}].capsule"), "");
        }
        // Trial text replaces entries; declarations refuse duplicates.
        for (locale, values) in entries(&doc["text"]) {
            let table = self.locales.entry(locale.clone()).or_default();
            for (key, value) in entries(values) {
                table.insert(key.clone(), s(value).into());
            }
        }
    }
    /// Recreate only the source-position index after restoring a flat checkpoint.
    pub(super) fn index_sources<'a>(&mut self, documents: impl IntoIterator<Item = &'a (String, Value)>) {
        let mut indexed = Self::default();
        for (name, doc) in documents { indexed.add(doc, name); }
        self.keys = indexed.keys;
    }
    pub(super) fn advance(&mut self, capsules: &[(String, Value)], deleted: &BTreeSet<String>, changes: &Value) {
        for id in deleted { self.keys.remove(id, false); }
        for (path, capsule) in capsules {
            self.keys.remove(s(&capsule["id"]), true);
            self.collect(capsule, path, "");
        }
        for (locale, entries) in entries(changes) {
            let table = self.locales.entry(locale.clone()).or_default();
            for (key, value) in crate::entries(entries) { table.insert(key.clone(), s(value).into()); }
        }
    }
}
fn trim(text: &str) -> &str {
    text.trim_matches(whitespace)
}
fn words(text: &str, word: &str) -> bool {
    let word_char = |b: u8| b.is_ascii_alphanumeric() || b == b'_';
    text.match_indices(word).any(|(at, _)| {
        (at == 0 || !word_char(text.as_bytes()[at - 1]))
            && (at + word.len() == text.len() || !word_char(text.as_bytes()[at + word.len()]))
    })
}
fn placeholder(text: &str) -> bool {
    // The reference's placeholder regexes omit u: case folding and word boundaries are ASCII.
    let lower = text.to_ascii_lowercase();
    let whole = |v: &str| {
        WHOLE_WORDS.contains(&v)
            || WHOLE_RUNS
                .iter()
                .any(|c| !v.is_empty() && v.chars().all(|x| x == *c))
    };
    let token = trim(&lower);
    whole(token)
        || token.strip_suffix('.').is_some_and(|v| whole(trim(v)))
        || UPPER_MARKERS.iter().any(|word| words(text, word))
        || LOWER_PHRASES.iter().any(|word| words(&lower, word))
}
#[derive(Default)]
pub(super) struct Cache {
    previous: Option<(u64, Vec<Diagnostic>)>,
}
impl Cache { pub(super) fn accepted(revision: u64) -> Self { Self { previous: Some((revision, vec![])) } } }
pub(super) fn base(w: &World, errors: &mut Vec<Diagnostic>, cache: &mut Cache, unchanged: bool) {
    if let Some((_, previous)) = cache
        .previous
        .as_ref()
        .filter(|(r, _)| unchanged && *r == w.revision)
    {
        errors.extend(previous.iter().cloned());
        return;
    }
    let mut found = vec![];
    check(w, &mut found);
    if unchanged {
        cache.previous = Some((w.revision, found.clone()));
    }
    errors.extend(found);
}
pub(super) fn check(w: &World, errors: &mut Vec<Diagnostic>) {
    errors.extend(w.text.errors.iter().cloned());
    let empty = BTreeMap::new();
    let base = w.text.locales.get(BASE_LOCALE).unwrap_or(&empty);
    let mut suggestions: BTreeMap<&str, Vec<String>> = BTreeMap::new();
    for reference in w.text.keys.iter() {
        if w.selected.as_ref().is_some_and(|ids| !reference.capsule.is_empty() && !ids.contains(&reference.capsule)) { continue; }
        if !base.contains_key(&reference.key) {
            issue(
                errors,
                "TXT_MISSING_KEY",
                &reference.capsule,
                &reference.path,
                format!("text key {} has no {BASE_LOCALE} text", reference.key),
            );
            errors.last_mut().unwrap().nearest = suggestions
                .entry(&reference.key)
                .or_insert_with(|| nearest(&reference.key, base.keys().map(String::as_str)))
                .clone();
        }
    }
    for (id, entry) in w.capsules() {
        let c = &entry.value;
        let path = &entry.path;
        if c.get("family").is_none() {
            let intent = s(&c["text"]["intent"]);
            let description = s(&c["text"]["description"]);
            for (field, value, required) in [
                ("intent", intent, "TXT_INTENT_REQUIRED"),
                ("description", description, "TXT_DESCRIPTION_REQUIRED"),
            ] {
                let at = format!("{path}.text.{field}");
                if value.is_empty() {
                    issue(
                        errors,
                        required,
                        id,
                        &at,
                        format!("needs a non-empty {field}"),
                    );
                } else if placeholder(value) {
                    issue(
                        errors,
                        "TXT_PLACEHOLDER",
                        id,
                        &at,
                        format!("its {field} is a placeholder"),
                    );
                }
            }
            if !intent.is_empty() {
                if base.get(s(&c["text"]["title_key"])).is_some_and(|label| {
                    !label.is_empty() && trim(intent).to_lowercase() == trim(label).to_lowercase()
                }) {
                    issue(
                        errors,
                        "TXT_INTENT_TITLE",
                        id,
                        &format!("{path}.text.intent"),
                        "its intent only repeats its label",
                    );
                }
                if !description.is_empty()
                    && trim(intent).to_lowercase() == trim(description).to_lowercase()
                {
                    issue(
                        errors,
                        "TXT_DESCRIPTION_INTENT",
                        id,
                        &format!("{path}.text.description"),
                        "its description only repeats its intent",
                    );
                }
            }
        }
        placeholders(w, id, c, path, errors);
        let op = w.op(c);
        // A format op's template, in every locale that has it, names only fields of its args record and closes every
        // placeholder (core 28): refused here rather than when it runs. A field the template leaves out is allowed.
        if op["name"] == "format" {
            let key = s(&op["text_key"]);
            let at = format!("{path}.logic.op.text_key");
            for (locale, table) in &w.text.locales {
                let Some(text) = table.get(key) else { continue };
                match names(text) {
                    Err(()) => issue(errors, "TXT_FORMAT_PLACEHOLDER", id, &at, format!("format's text key {key} has an unclosed placeholder in {locale}")),
                    Ok(named) => {
                        for name in named.iter().filter(|n| op["value_type"]["fields"].get(**n).is_none()) {
                            issue(errors, "TXT_FORMAT_PLACEHOLDER", id, &at, format!("format's text key {key} names {{{name}}} in {locale}, which is no field of its args"));
                            errors.last_mut().unwrap().nearest = nearest(name, entries(&op["value_type"]["fields"]).map(|(k, _)| k.as_str()));
                        }
                    }
                }
            }
        }
        if op["name"] == "log" && !base.contains_key(s(&op["message_key"])) {
            issue(
                errors,
                "TXT_LOG_KEY",
                id,
                &format!("{path}.logic.op.message_key"),
                "log needs a resolving message_key",
            );
            errors.last_mut().unwrap().nearest =
                nearest(s(&op["message_key"]), base.keys().map(String::as_str));
        }
        if c.get("logic").is_some()
            && op["name"] == "fail"
            && base
                .get(s(&op["reason_key"]))
                .is_some_and(|reason| trim(reason).is_empty())
        {
            issue(
                errors,
                "TXT_EMPTY_REASON",
                id,
                &format!("{path}.logic.op.reason_key"),
                "fail needs a non-empty reason",
            );
        }
    }
}

/// The {name}s in a text, or why it has none: an unclosed brace.
fn names(text: &str) -> Result<BTreeSet<&str>, ()> {
    let (mut found, mut rest) = (BTreeSet::new(), text);
    while let Some(open) = rest.find('{') {
        let close = rest[open..].find('}').ok_or(())? + open;
        found.insert(&rest[open + 1..close]);
        rest = &rest[close + 1..];
    }
    Ok(found)
}
/// Goal 28a: a text capsule's body_key text, in every locale that has it, names exactly its input ports as {name}s, so
/// each placeholder is filled and each input is shown; the shown port says whether the capsule is drawn, not what it says.
fn placeholders(w: &World, id: &str, c: &Value, path: &str, errors: &mut Vec<Diagnostic>) {
    let Some(key) = c["content"]["props"][BODY_KEY].as_str() else { return };
    let inputs: BTreeSet<&str> = list(&c["ports"]).iter().filter(|p| p["direction"] == "in").map(|p| s(&p["name"])).filter(|n| *n != SHOWN_PORT).collect();
    let at = format!("{path}.content.props.{BODY_KEY}");
    for (locale, table) in &w.text.locales {
        let Some(text) = table.get(key) else { continue };
        let Ok(named) = names(text) else {
            issue(errors, "TXT_PLACEHOLDER_PORT", id, &at, format!("text key {key} has an unclosed placeholder in {locale}"));
            continue;
        };
        for name in named.difference(&inputs) {
            issue(errors, "TXT_PLACEHOLDER_PORT", id, &at, format!("text key {key} names {{{name}}} in {locale}, which is not an input port"));
        }
        for name in inputs.difference(&named) {
            issue(errors, "TXT_PLACEHOLDER_PORT", id, &at, format!("input port {name} is not named in text key {key} in {locale}"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn capsule(id: &str) -> Value {
        json!({"schema":"capsuleer/capsule@1","id":id,"type":{"id":"rule"},
            "text":{"title_key":"capsule.title","intent":"Shows the current value.",
                "description":"A field connected to the current source."}})
    }
    /// A text whose shown port logic binds still names exactly its other input ports: the shown port says whether it
    /// is drawn, not what it says.
    #[test]
    fn a_text_body_leaves_the_shown_port_out() {
        let mut w = World::default();
        w.text.locales.insert("en-GB".into(), BTreeMap::from([("probe.body".into(), "{count} plants need water".into())]));
        let port = |name: &str| json!({"name": name, "direction": "in", "value_type": {"kind": "bool"}});
        let codes = |ports: Value| {
            let c = json!({"content": {"props": {"body_key": "probe.body"}}, "ports": ports});
            let mut errors = vec![];
            placeholders(&w, "probe", &c, "$", &mut errors);
            errors.iter().map(|e| e.message.clone()).collect::<Vec<_>>()
        };
        assert!(codes(json!([port("count"), port("shown")])).is_empty());
        assert_eq!(codes(json!([port("count"), port("other")])), ["input port other is not named in text key probe.body in en-GB"]);
    }
    #[test]
    fn collection_preserves_declared_reference_boundaries() {
        let mut state = State::default();
        let mut c = capsule("sample");
        c["logic"] = json!({"op":{"name":"const","value":{"reason_key":"data.reason"}}});
        c["state_fields"] = json!({"payload":{"default":{"title_key":"data.title"}}});
        c["test"] = json!({"inputs":{"message_key":"data.input"}});
        c["values"] = json!({"ordinary":{"help_key":"data.setting"},
            "content.menu.items":{"items":[{"label_key":"menu.label"}]},
            "content.keymap.bindings":{"bindings":[{"help_key":"keymap.help"}]}});
        c["trace"] = json!({"schema":"capsuleer/trace@1","steps":[
            {"inputs":{"message_key":"data.trace"},"log":{"message_key":"trace.message"}}]});
        state.add(&c, "$.capsule");
        state.add(
            &json!({"schema":"capsuleer/core@1","ops":[{"params":{"reason_key":"documentation"},
            "ports":[{"help_key":"port.help"}]}],"errors":[{"reason_key":"error.reason"}]}),
            "$.core",
        );
        state.add(&json!({"schema":"capsuleer/setting-catalogue@1","settings":[{"help_key":"setting.help"}]}), "$.settings");
        for (kind, field) in [
            ("fail", "reason_key"),
            ("log", "message_key"),
            ("format", "text_key"),
        ] {
            c["logic"]["op"] = json!({"name":kind,field:format!("op.{kind}")});
            state.add(&c, &format!("$.{kind}"));
        }
        assert_eq!(
            state
                .keys
                .iter()
                .map(|r| r.key.as_str())
                .collect::<BTreeSet<_>>(),
            BTreeSet::from([
                "capsule.title",
                "menu.label",
                "keymap.help",
                "trace.message",
                "port.help",
                "error.reason",
                "setting.help",
                "op.fail",
                "op.log",
                "op.format"
            ])
        );
        assert!(state
            .keys
            .iter()
            .filter(|r| r.key == "trace.message")
            .all(|r| r.capsule == "sample" && r.path.ends_with(".trace.steps[0].log.message_key")));
    }
    #[test]
    fn declarations_and_private_trial_updates() {
        let mut state = State::default();
        state.add(
            &json!({"schema":"capsuleer/text@1","locale":"en-GB","entries":{"key":"first"}}),
            "$.one",
        );
        state.add(
            &json!({"schema":"capsuleer/package@1","text":{"key":"second"}}),
            "$.two",
        );
        state.add(
            &json!({"schema":"capsuleer/text@1","locale":"fr","entries":{"key":"translated"}}),
            "$.fr",
        );
        assert_eq!(state.errors.len(), 1);
        assert_eq!(state.errors[0].code, "TXT_DUPLICATE_KEY");
        assert_eq!(state.locales[BASE_LOCALE]["key"], "first");
        let mut c = capsule("sample");
        c["text"]["title_key"] = json!("old");
        state.add(&c, "$.old");
        let mut deleted = c.clone();
        deleted["id"] = json!("deleted");
        state.add(&deleted, "$.deleted");
        c["text"]["title_key"] = json!("new");
        let mut trial = state.clone();
        let change = json!({"put":[{"capsule":c}],"text":{"en-GB":{"key":"updated","new":"New title"}}});
        trial.apply(
            &change,
            &[(0, &change["put"][0])],
            "$.change",
            &BTreeSet::from(["sample", "deleted"]),
        );
        assert_eq!(trial.errors.len(), 1);
        assert_eq!(trial.locales[BASE_LOCALE]["key"], "updated");
        assert_eq!(state.locales[BASE_LOCALE]["key"], "first");
        assert_eq!(trial.keys.len(), 1);
        assert_eq!(trial.keys.iter().next().unwrap().key, "new");
        assert!(trial.keys.iter().next().unwrap()
            .path
            .contains(".put[0].capsule.text.title_key"));
        assert_eq!(state.keys.len(), 2);
    }
    #[test]
    fn base_locale_and_capsule_metadata_diagnostics() {
        let mut w = World::default();
        for kind in ["capsule", "type"] {
            w.tables.insert(kind, BTreeMap::new());
        }
        let mut c = capsule("sample");
        c["text"]["intent"] = json!("\u{feff}TODO .");
        w.text.add(&c, "$.capsule");
        w.text.add(&json!({"schema":"capsuleer/text@1","locale":"fr","entries":{"capsule.title":"Translated"}}), "$.fr");
        w.text.add(&json!({"schema":"capsuleer/text@1","locale":"en-GB","entries":{"capsule.titles":"Near"}}), "$.base");
        w.insert("capsule", &c, "$.capsule".into(), &mut vec![]);
        let mut errors = vec![];
        check(&w, &mut errors);
        let missing = errors.iter().find(|e| e.code == "TXT_MISSING_KEY").unwrap();
        assert_eq!(missing.capsule, "sample");
        assert_eq!(missing.path, "$.capsule.text.title_key");
        assert_eq!(missing.nearest, ["capsule.titles"]);
        assert!(errors.iter().any(|e| e.code == "TXT_PLACEHOLDER"));
        let c = &mut w
            .tables
            .get_mut("capsule")
            .unwrap()
            .get_mut("sample")
            .unwrap()
            .value;
        c["family"] = json!({"of":"family"});
        errors.clear();
        check(&w, &mut errors);
        assert!(!errors.iter().any(|e| e.code == "TXT_PLACEHOLDER"));
        let c = &mut w
            .tables
            .get_mut("capsule")
            .unwrap()
            .get_mut("sample")
            .unwrap()
            .value;
        c.as_object_mut().unwrap().remove("family");
        c["text"] = json!({"title_key":"capsule.titles","intent":" NEAR ","description":"near"});
        errors.clear();
        check(&w, &mut errors);
        assert!(errors.iter().any(|e| e.code == "TXT_INTENT_TITLE"));
        assert!(errors.iter().any(|e| e.code == "TXT_DESCRIPTION_INTENT"));
        let c = &mut w.tables.get_mut("capsule").unwrap().get_mut("sample").unwrap().value;
        c["logic"] = json!({"op":{"name":"log","message_key":"capsule.titlez"}});
        errors.clear();
        check(&w, &mut errors);
        let log = errors.iter().find(|e| e.code == "TXT_LOG_KEY").expect("a log op's unresolved message_key is named");
        assert_eq!((log.path.as_str(), log.nearest.clone()), ("$.capsule.logic.op.message_key", vec!["capsule.titles".to_string()]));
    }
    #[test]
    fn mirrored_tables_and_placeholder_rules_match_reference() {
        let cases = [
            "TODO",
            " todo . ",
            "TODO . .",
            "tbd",
            "test",
            "Test fixture",
            "Uses TODO later",
            "Uses ToDo later",
            "x",
            "xxx .",
            ".",
            "...",
            ". .",
            "?.",
            "???",
            "-",
            "--",
            "n/a",
            "none",
            "None available",
            "FIXME",
            "FIXMEs",
            "_TODO",
            "TODO_",
            "lorem ipsum",
            "A LOREM IPSUM passage",
            "fill this in",
            "Fill me in later",
            "fulfill me in",
            "\u{feff}TODO\u{00a0}.",
            "\u{0085}todo",
            "étodo",
            "éTODOé",
            "A real description.",
        ];
        // The reference checker's text tables and its placeholder verdict on each case (reference.json, ticket 2685).
        let reference = crate::schema::reference()["text"].clone();
        assert_eq!(reference["cases"], serde_json::json!(cases.to_vec()), "the pinned verdicts are for these cases");
        assert_eq!(reference["locale"], BASE_LOCALE);
        for (field, native) in [
            ("keys", TEXT_KEYS),
            ("settings", MENU_SETTINGS),
            ("words", WHOLE_WORDS),
            ("upper", UPPER_MARKERS),
            ("lower", LOWER_PHRASES),
        ] {
            assert_eq!(
                native.iter().copied().collect::<BTreeSet<_>>(),
                list(&reference[field]).iter().map(s).collect(),
                "{field}"
            );
            assert_eq!(
                native.len(),
                list(&reference[field]).len(),
                "{field} duplicates"
            );
        }
        assert_eq!(
            WHOLE_RUNS
                .iter()
                .map(char::to_string)
                .collect::<BTreeSet<_>>(),
            list(&reference["runs"])
                .iter()
                .map(|v| s(v).to_string())
                .collect()
        );
        for (text, expected) in cases.iter().zip(list(&reference["results"])) {
            assert_eq!(placeholder(text), expected.as_bool().unwrap(), "{text:?}");
        }
    }
}

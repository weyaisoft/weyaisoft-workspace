// trace: BRN-0026 REQ-0047 ARC-0022 IMP-0026
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0048 REQ-0050
//! Strict commands (REQ-0047, ARC-0022, ticket 2785): command text read against the session's image into the steps of
//! one draft change set. It reads only the image and the stored values it is given, and saves nothing.
//!
//! ```text
//! command  = step *( ":" step )
//! step     = [ capsule ] action *( argument ) / effect *( port )
//! capsule  = word / quoted          ; a capsule id, or its title in the session's locale
//! action   = word                   ; an id in that capsule's capability list
//! argument = word ( word / quoted ) ; the argument's name (or one of its words), then its value
//! effect   = word                   ; an effect id in the core catalogue (goal 25c)
//! port     = word ( word / quoted ) ; the port's name, then its value
//! word     = 1*( ALPHA / DIGIT / "." / "_" / "-" )
//! quoted   = DQUOTE *( any but DQUOTE and "\" / "\" DQUOTE / "\\" ) DQUOTE
//! ```
//!
//! Spaces separate tokens; a ":" needs none. A capsule is matched by exact id, else by its resolved title (its own
//! text.name, else its title key's text) case-insensitively; a title two capsules share is refused with their ids. A
//! step whose first word is an action of the previous step's capsule is a follow-up on that capsule; a quoted first
//! token is always a capsule; the first step names one, unless the command is read with a focused capsule (goal 25a,
//! REQ-0048): then a first step whose first word is an action of the focused capsule is on it, as a follow-up is on the
//! previous step's capsule, and where the first capsule comes its actions are offered first. An action's arguments come in the core catalogue's order, each
//! once. A setting is one of the capsule's settings at policy on that the action can change, as the store would take
//! it: a set's setting has a personal scope and a value type a command can write, and a reset's is one the person holds
//! a value of their own of (a personal value in the stores given). Its value is read by the setting's value type: bool
//! true or false, int and duration (ms) in decimal, a choice by its value id, text, ref and colour as a word or quoted
//! text, then checked at the value boundary. Anything else is refused with the token's index, the reason and the
//! valid choices. A missing token's choices are the valid next tokens, which the command bar suggests (REQ-0048): every
//! capsule's id where a capsule comes (after a ":", the previous capsule's actions first), and where a value comes, the
//! values the setting's value type reads from a word: a choice's value ids, a bool's false and true, and none for a
//! number or text. The capsule the text is on is the last one it reached: the capsule of the step being read, else the
//! focused one; the host's reply names it with its title, so the command bar can show and focus it as its name is typed.
//!
//! Goal 25c (REQ-0048): a step whose first word is an effect in the core catalogue that can be requested (it has a request
//! lifetime), and neither a capsule's id nor an
//! action of the previous step's capsule, is that effect: its ports follow in the catalogue's order, each by name, then
//! its value, read by the port's value type (a capsule ref by id or title, text checked at the value boundary, and a
//! text key only one the image has text for in the session's locale). An effect leaves the shell: it never runs in a
//! preview, and once the command is saved it waits for approval. It names no capsule the text is on, and a follow-up
//! after it is on the capsule before it. Where a step starts, the effects are offered after the capsules.
//!
//! BRN-0135 (core 24): besides set and reset a capsule's capability list may hold focus, hide, show, press, rename and
//! move, which change no setting the command names: their step is an order, {capsule, action, arguments}, which the
//! command bar turns into the writes its menus make (app/src/orders.ts). An argument whose catalogue entry lists words
//! is introduced by one of them instead of its name, and the step keeps it under the word given: move's after, before,
//! into and next_to, each then a capsule by id or title, never the moving one. Rename's to takes a name, read and
//! checked as a text.name value, not empty. Where a capsule comes, a capsule is offered by the name the shell shows:
//! its title when no other capsule has it (quoted unless it is one word), else its id; where a step starts only the
//! capsules that take some action are offered, and where move's capsule comes only the drawn ones.
use crate::{admit, entries, list, s, Image, Input, Resolved, Runtime, Session, Stores, CORE};
use serde_json::{json, Value as Json};
use std::collections::BTreeSet;

/// One resolved step: an action on a capsule's setting, with the value a set stores, or an effect with its ports'
/// values (goal 25c).
#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    Setting { capsule: String, action: String, setting: String, value: Option<Json> },
    Effect { effect: String, ports: serde_json::Map<String, Json> },
    /// BRN-0135: an order that names no setting (focus, hide, show, press, rename, move), with its arguments by the word
    /// each was given.
    Order { capsule: String, action: String, arguments: serde_json::Map<String, Json> },
}
/// Why a command was refused: the index of the token at fault (the token count when one is missing), the reason and
/// the valid choices there.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CommandRefusal {
    pub at: usize,
    pub reason: String,
    pub choices: Vec<String>,
}
/// The host's reply: {"steps": [{capsule, action, setting, value?}], "effects"?: [{effect, ports}]} - the effects in
/// the command's order, only when it has some - or {"refused": {at, reason, choices}}.
pub fn reply(result: &Result<Vec<Step>, CommandRefusal>) -> Json {
    match result {
        Ok(steps) => {
            let mut out = json!({"steps": steps.iter().filter_map(|step| match step {
                Step::Setting { capsule, action, setting, value } => {
                    let mut out = json!({"capsule": capsule, "action": action, "setting": setting});
                    if let Some(value) = value { out["value"] = value.clone(); }
                    Some(out)
                }
                Step::Order { capsule, action, arguments } =>
                    Some(json!({"capsule": capsule, "action": action, "arguments": arguments})),
                Step::Effect { .. } => None,
            }).collect::<Vec<_>>()});
            let effects: Vec<Json> = steps.iter().filter_map(|step| match step {
                Step::Effect { effect, ports } => Some(json!({"effect": effect, "ports": ports})),
                Step::Setting { .. } | Step::Order { .. } => None,
            }).collect();
            if !effects.is_empty() { out["effects"] = json!(effects); }
            out
        }
        Err(r) => json!({"refused": {"at": r.at, "reason": r.reason, "choices": r.choices}}),
    }
}

/// The capsule a command's text is on (goal 25a): the last capsule it reached, with its title in the session's locale.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct On {
    pub capsule: String,
    pub title: String,
}
/// The host's reply with the capsule the text is on: reply()'s, with "on": {capsule, title} when it reached one.
pub fn reply_on(result: &Result<Vec<Step>, CommandRefusal>, on: &Option<On>) -> Json {
    let mut out = reply(result);
    if let Some(on) = on {
        out["on"] = json!({"capsule": on.capsule, "title": on.title});
    }
    out
}

impl Session<'_> {
    /// Reads command text against the session's image, its locale's titles and the stored values given.
    pub fn command(&self, text: &str, stores: &dyn Stores) -> Result<Vec<Step>, CommandRefusal> {
        parse(self.image, &self.locale, text, stores)
    }
    /// Reads command text as command() does, with the capsule that has focus (goal 25a): a first step may leave it
    /// unnamed. Also gives the capsule the text is on. A focus that isn't a capsule in the image is refused.
    pub fn command_on(&self, text: &str, stores: &dyn Stores, focus: Option<&str>) -> (Result<Vec<Step>, CommandRefusal>, Option<On>) {
        read(self.image, &self.locale, text, stores, focus)
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Word,
    Quoted,
    Colon,
}
struct Token {
    kind: Kind,
    text: String,
}
fn refuse<T>(at: usize, reason: impl Into<String>, choices: Vec<String>) -> Result<T, CommandRefusal> {
    Err(CommandRefusal { at, reason: reason.into(), choices })
}
fn incomplete<T>(at: usize, expected: &str, choices: Vec<String>) -> Result<T, CommandRefusal> {
    refuse(at, format!("Incomplete: the next expected token is {expected}."), choices)
}
fn word_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')
}

fn tokens(text: &str) -> Result<Vec<Token>, CommandRefusal> {
    let mut out = vec![];
    let mut chars = text.chars().peekable();
    while let Some(&c) = chars.peek() {
        let at = out.len();
        let token = match c {
            ' ' => {
                chars.next();
                continue;
            }
            ':' => {
                chars.next();
                Token { kind: Kind::Colon, text: ":".into() }
            }
            '"' => {
                chars.next();
                let mut quoted = String::new();
                loop {
                    match chars.next() {
                        None => return incomplete(at, "the closing \" of the quoted text", vec![]),
                        Some('"') => break,
                        Some('\\') => match chars.next() {
                            Some(e @ ('"' | '\\')) => quoted.push(e),
                            _ => return refuse(at, "In quoted text a backslash comes only before \" or \\.", vec![]),
                        },
                        Some(other) => quoted.push(other),
                    }
                }
                Token { kind: Kind::Quoted, text: quoted }
            }
            c if word_char(c) => {
                let mut word = String::new();
                while let Some(&c) = chars.peek().filter(|c| word_char(**c)) {
                    word.push(c);
                    chars.next();
                }
                Token { kind: Kind::Word, text: word }
            }
            other => return refuse(at, format!("{other} can't start a token: a word is letters, digits, '.', '_' and '-', and other text goes in double quotes."), vec![]),
        };
        // A word or quoted text running straight into the next one; any other character is refused as it is read.
        if token.kind != Kind::Colon && chars.peek().is_some_and(|c| word_char(*c) || *c == '"') {
            return refuse(at + 1, "Put a space between tokens.", vec![]);
        }
        out.push(token);
    }
    Ok(out)
}

fn core() -> &'static Json {
    static PARSED: std::sync::OnceLock<Json> = std::sync::OnceLock::new();
    PARSED.get_or_init(|| serde_json::from_str(CORE).expect("the shipped core catalogue is JSON"))
}
/// The core catalogue's effects a command can request (goal 25c): those with a request lifetime, which is how long the
/// request waits for approval, and no answer, which only a script's step can take (REQ-0013).
fn requestable() -> impl Iterator<Item = &'static Json> {
    list(&core()["effects"]).iter().filter(|e| e["request_lifetime_ms"].as_u64().is_some() && e.get("answers").is_none())
}
/// The capsules that take some action, by the names the shell shows, then the effects a command can request (goal
/// 25c): the choices where a step starts.
fn step_choices(image: &Image, locale: &str, stores: &dyn Stores) -> Vec<String> {
    let mut choices = names(image, locale, stores, |id| !capabilities(image, id).is_empty());
    choices.extend(requestable().map(|e| s(&e["id"]).to_string()));
    choices
}
/// Whether the capsule is drawn: its type has a renderer.
fn drawn(image: &Image, capsule: &str) -> bool {
    image.json["capsules"][capsule].get("renderer").is_some()
}
/// BRN-0135: each capsule kept, by the name a command can give it: its title when that names it alone (no other
/// capsule has the title or the title as its id, and it doesn't read as an effect), a word when it is one and quoted
/// otherwise; else its id. Sorted by the name as shown, case-insensitively, ties by id.
fn names(image: &Image, locale: &str, stores: &dyn Stores, keep: impl Fn(&str) -> bool) -> Vec<String> {
    let titled: Vec<(&str, String)> = image.capsules().map(|id| (id, title(image, locale, stores, id).unwrap_or_default())).collect();
    let mut count = std::collections::HashMap::<String, usize>::new();
    for (_, t) in &titled {
        *count.entry(t.to_lowercase()).or_default() += 1;
    }
    let mut out: Vec<(String, String, &str)> = titled.iter().filter(|(id, _)| keep(id)).map(|(id, t)| {
        let alone = !t.trim().is_empty() && count[&t.to_lowercase()] == 1 && image.json["capsules"].get(t).is_none();
        let word = t.chars().all(word_char) && !requestable().any(|e| e["id"] == t.as_str());
        let name = if !alone { id.to_string() } else if word { t.clone() }
            else { format!("\"{}\"", t.replace('\\', "\\\\").replace('"', "\\\"")) };
        (if alone { t.to_lowercase() } else { id.to_lowercase() }, name, *id)
    }).collect();
    out.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.2.cmp(b.2)));
    out.into_iter().map(|(_, name, _)| name).collect()
}
/// The effect a command can request with this id, unless a capsule has it as its id.
fn effect_named(image: &Image, word: &str) -> Option<Json> {
    if image.json["capsules"].get(word).is_some() { return None; }
    requestable().find(|e| e["id"] == word).cloned()
}
/// An effect step's ports (goal 25c), from the token after its id: each port by name in the catalogue's order, then its
/// value by the port's value type.
fn effect_ports(image: &Image, locale: &str, stores: &dyn Stores, tokens: &[Token], at: &mut usize, effect: &Json)
    -> Result<serde_json::Map<String, Json>, CommandRefusal> {
    let id = s(&effect["id"]);
    let mut ports = serde_json::Map::new();
    for port in list(&effect["ports"]) {
        let name = s(&port["name"]);
        match tokens.get(*at) {
            None => return incomplete(*at, &format!("{id}'s port {name}"), vec![name.into()]),
            Some(t) if t.kind != Kind::Word || t.text != name => {
                let what = if t.kind == Kind::Colon { "\":\"".to_string() } else { t.text.clone() };
                return refuse(*at, format!("{id} takes its port {name} here, not {what}."), vec![name.into()]);
            }
            Some(_) => *at += 1,
        }
        let vt = &port["value_type"];
        let refs_capsule = s(&vt["kind"]) == "ref" && s(&vt["to"]) == "capsule";
        let token = match tokens.get(*at) {
            None | Some(Token { kind: Kind::Colon, .. }) =>
                return incomplete(*at, &format!("the value of {id}'s {name}"), if refs_capsule { capsule_list(image) } else { vec![] }),
            Some(t) => t,
        };
        let value = match s(&vt["kind"]) {
            _ if refs_capsule => json!(capsule(image, locale, stores, token, *at)?),
            "text" => {
                if s(&vt["format"]) == "text_key" && image.text(locale, &token.text).is_none() {
                    return refuse(*at, format!("The app has no {locale} text {}.", token.text), vec![]);
                }
                let value = json!(token.text);
                match admit(vt, &Input::Json(value.clone())) {
                    Runtime::Known(_) => value,
                    Runtime::Error { reason, .. } | Runtime::Unknown(reason) => return refuse(*at, format!("The value doesn't fit {id}'s {name}: {reason}."), vec![]),
                }
            }
            kind => return refuse(*at, format!("{id}'s {name} takes a {kind} value, which a command can't write."), vec![]),
        };
        ports.insert(name.into(), value);
        *at += 1;
    }
    Ok(ports)
}
/// Every capsule's id, sorted: the choices where a capsule ref comes.
fn capsule_list(image: &Image) -> Vec<String> {
    let mut ids: Vec<String> = image.capsules().map(str::to_string).collect();
    ids.sort();
    ids
}
fn capabilities(image: &Image, capsule: &str) -> Vec<String> {
    list(&image.json["capsules"][capsule]["capabilities"]).iter().map(|a| s(a).to_string()).collect()
}
/// The settings the capsule has at policy on, as capc counts them for its capability list: every setting the image
/// knows (the shipped catalogue's and its own package settings) that the capsule doesn't list at another policy.
fn settings_on(image: &Image, capsule: &str) -> Vec<String> {
    let listed = &image.json["capsules"][capsule]["settings"];
    let known: BTreeSet<&str> = image.settings.keys().map(String::as_str).chain(entries(&image.json["settings"]).map(|(id, _)| id.as_str())).collect();
    known.into_iter().filter(|id| listed.get(*id).is_none_or(|entry| entry["policy"] == "on")).map(str::to_string).collect()
}
/// A capsule's title as the shell shows it: its own resolved text.name when not empty, else its title key's text.
fn title(image: &Image, locale: &str, stores: &dyn Stores, capsule: &str) -> Option<String> {
    if let Ok(Resolved::Value { value: Json::String(name), .. }) = image.setting(capsule, "text.name", stores) {
        if !name.is_empty() {
            return Some(name);
        }
    }
    image.text(locale, s(&image.json["capsules"][capsule]["text"]["title_key"])).map(str::to_string)
}

fn capsule(image: &Image, locale: &str, stores: &dyn Stores, token: &Token, at: usize) -> Result<String, CommandRefusal> {
    let name = &token.text;
    if image.json["capsules"].get(name).is_some() {
        return Ok(name.clone());
    }
    // An empty name would match every capsule's id, or count every capsule without a title.
    if name.trim().is_empty() {
        return refuse(at, "Name a capsule by its id or its title.", vec![]);
    }
    let shown = if token.kind == Kind::Quoted { format!("\"{name}\"") } else { name.clone() };
    let titles: Vec<(String, String)> = image.capsules().map(|id| (id.to_string(), title(image, locale, stores, id).unwrap_or_default().to_lowercase())).collect();
    let wanted = name.to_lowercase();
    let mut titled: Vec<String> = titles.iter().filter(|(_, t)| *t == wanted).map(|(id, _)| id.clone()).collect();
    titled.sort();
    match titled.len() {
        1 => Ok(titled.remove(0)),
        0 => {
            // A dotted id is searched for by its last part, so cas.nothing doesn't list every cas capsule.
            let needle = if token.kind == Kind::Word { wanted.rsplit('.').next().unwrap_or(&wanted).to_string() } else { wanted.clone() };
            if needle.is_empty() {
                return refuse(at, format!("No capsule {shown}: an id doesn't end in a dot."), vec![]);
            }
            let mut near: Vec<String> = titles.iter().filter(|(id, t)| id.to_lowercase().contains(&needle) || t.contains(&needle)).map(|(id, _)| id.clone()).collect();
            near.sort();
            let reason = if near.is_empty() {
                format!("No capsule {shown}, and no capsule's id or title contains \"{needle}\".")
            } else {
                format!("No capsule {shown}. These capsules' ids or titles contain \"{needle}\".")
            };
            refuse(at, reason, near)
        }
        n => refuse(at, format!("{n} capsules are titled {shown}: name one by its id."), titled),
    }
}

fn whole(text: &str) -> Option<i64> {
    let digits = text.strip_prefix('-').unwrap_or(text);
    let decimal = !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) && (digits == "0" || !digits.starts_with('0'));
    if decimal && text != "-0" { text.parse().ok() } else { None }
}
fn range(min: &Json, max: &Json) -> String {
    match (min.as_i64(), max.as_i64()) {
        (Some(a), Some(b)) => format!(" from {a} to {b}"),
        (Some(a), None) => format!(" of at least {a}"),
        (None, Some(b)) => format!(" of at most {b}"),
        (None, None) => String::new(),
    }
}
fn definition<'a>(image: &'a Image, setting: &str) -> Option<&'a Json> {
    image.json["settings"].get(setting).map(|entry| &entry["definition"]).or_else(|| image.settings.get(setting))
}
fn value_type<'a>(image: &'a Image, setting: &str) -> Option<&'a Json> {
    definition(image, setting).map(|d| &d["value_type"])
}
/// The value types value() reads from a word or quoted text.
const WRITTEN: [&str; 7] = ["bool", "int", "duration", "choice", "text", "ref", "colour"];
/// Why an action can't change a setting the capsule has at policy on, or None when it can: a set stores the person's
/// own value, so its setting needs a personal scope and a value type a command can write (the store refuses a value
/// outside the setting's scopes); a reset removes the person's own value, so they must hold one (store.ts commandPlan).
fn unchangeable(image: &Image, stores: &dyn Stores, action: &str, capsule: &str, setting: &str) -> Option<String> {
    match action {
        "set" => {
            let scopes = definition(image, setting).map(|d| list(&d["scopes"])).unwrap_or_default();
            let kind = value_type(image, setting).map_or("", |vt| s(&vt["kind"]));
            if !scopes.iter().any(|scope| *scope == "personal") {
                let scopes: Vec<&str> = scopes.iter().map(|scope| s(scope)).collect();
                Some(format!("{setting} takes no value of your own (only {} values), so a command can't set it.", scopes.join(" and ")))
            } else if !WRITTEN.contains(&kind) {
                Some(format!("A {kind} value can't be written in a command; change {setting} in its setting field."))
            } else {
                None
            }
        }
        "reset" => stores.value("personal", capsule, setting).is_none()
            .then(|| format!("You have no value of your own of {setting} on {capsule} to reset.")),
        _ => None,
    }
}
/// The words a setting's value can be, as value() reads them: a choice's value ids and a bool's false and true. A number
/// or text has no fixed list, so it offers none.
fn value_choices(image: &Image, setting: &str) -> Vec<String> {
    let Some(vt) = value_type(image, setting) else { return vec![] };
    match s(&vt["kind"]) {
        "bool" => vec!["false".into(), "true".into()],
        "choice" => list(&vt["values"]).iter().map(|v| s(v).to_string()).collect(),
        _ => vec![],
    }
}
/// A setting's value from its token, by the setting's value type, then checked at the value boundary.
fn value(image: &Image, setting: &str, token: &Token, at: usize) -> Result<Json, CommandRefusal> {
    let Some(vt) = value_type(image, setting) else {
        return refuse(at, format!("{setting} has no value type in the image."), vec![]);
    };
    let word = (token.kind == Kind::Word).then_some(token.text.as_str());
    let value = match s(&vt["kind"]) {
        "bool" => match word {
            Some("true") => json!(true),
            Some("false") => json!(false),
            _ => return refuse(at, "The value must be true or false.", value_choices(image, setting)),
        },
        kind @ ("int" | "duration") => {
            let (min, max) = if kind == "int" { (&vt["min"], &vt["max"]) } else { (&vt["min_ms"], &vt["max_ms"]) };
            let n = word.and_then(whole).filter(|n| min.as_i64().is_none_or(|m| *n >= m) && max.as_i64().is_none_or(|m| *n <= m));
            match n {
                Some(n) => json!(n),
                None if kind == "int" => return refuse(at, format!("The value must be a whole number{}.", range(min, max)), vec![]),
                None => return refuse(at, format!("The value must be a duration in ms{}.", range(min, max)), vec![]),
            }
        }
        "choice" => {
            let choices = value_choices(image, setting);
            match word.filter(|w| choices.iter().any(|c| c == w)) {
                Some(w) => json!(w),
                None => return refuse(at, format!("The value must be one of {setting}'s choices."), choices),
            }
        }
        "text" | "ref" | "colour" => json!(token.text),
        kind => return refuse(at, format!("A {kind} value can't be written in a command; change {setting} in its setting field."), vec![]),
    };
    match admit(vt, &Input::Json(value.clone())) {
        Runtime::Known(_) => Ok(value),
        Runtime::Error { reason, .. } | Runtime::Unknown(reason) => refuse(at, format!("The value doesn't fit {setting}: {reason}."), vec![]),
    }
}

/// Reads command text into its steps against the image, in the locale's titles and with the stored values given.
pub fn parse(image: &Image, locale: &str, text: &str, stores: &dyn Stores) -> Result<Vec<Step>, CommandRefusal> {
    read(image, locale, text, stores, None).0
}
/// parse() with the capsule that has focus, also giving the capsule the text is on (goal 25a).
pub fn read(image: &Image, locale: &str, text: &str, stores: &dyn Stores, focus: Option<&str>) -> (Result<Vec<Step>, CommandRefusal>, Option<On>) {
    if let Some(focus) = focus.filter(|f| image.json["capsules"].get(*f).is_none()) {
        return (refuse(0, format!("The focused capsule {focus} isn't in the image."), vec![]), None);
    }
    let mut on = focus.map(str::to_string);
    let result = steps(image, locale, text, stores, &mut on);
    let on = on.map(|capsule| On { title: title(image, locale, stores, &capsule).unwrap_or_else(|| capsule.clone()), capsule });
    (result, on)
}
fn steps(image: &Image, locale: &str, text: &str, stores: &dyn Stores, on: &mut Option<String>) -> Result<Vec<Step>, CommandRefusal> {
    let tokens = tokens(text)?;
    let kind = |at: usize| tokens.get(at).map(|t| t.kind);
    let mut steps = vec![];
    let mut at = 0;
    // The focused capsule stands in for a previous step's: a first step may be on it without naming it.
    let mut previous: Option<String> = on.clone();
    loop {
        let follow_up = previous.as_ref().filter(|p| kind(at) == Some(Kind::Word) && capabilities(image, p).contains(&tokens[at].text));
        // An effect step (goal 25c) leaves the capsule the text is on, and the previous step's, as they were.
        if let Some(effect) = follow_up.is_none().then(|| tokens.get(at).filter(|t| t.kind == Kind::Word)).flatten()
            .and_then(|t| effect_named(image, &t.text)) {
            at += 1;
            let ports = effect_ports(image, locale, stores, &tokens, &mut at, &effect)?;
            let id = s(&effect["id"]).to_string();
            steps.push(Step::Effect { effect: id.clone(), ports });
            match kind(at) {
                None => return Ok(steps),
                Some(Kind::Colon) => { at += 1; continue; }
                Some(_) => return refuse(at, format!("{id} takes no more ports: end the command here, or chain a step with \":\"."), vec![]),
            }
        }
        let capsule = match (follow_up, kind(at)) {
            (Some(p), _) => p.clone(),
            (None, None | Some(Kind::Colon)) => match &previous {
                None => return incomplete(at, "a capsule's id or title", step_choices(image, locale, stores)),
                Some(p) => return incomplete(at, &format!("a capsule, or an action of {p}"),
                    [capabilities(image, p), step_choices(image, locale, stores)].concat()),
            },
            (None, Some(_)) => {
                at += 1;
                capsule(image, locale, stores, &tokens[at - 1], at - 1)?
            }
        };
        *on = Some(capsule.clone());
        let actions = capabilities(image, &capsule);
        let action = match tokens.get(at) {
            None => return incomplete(at, &format!("an action of {capsule}"), actions),
            Some(t) if t.kind == Kind::Colon => return incomplete(at, &format!("an action of {capsule}"), actions),
            Some(t) if t.kind == Kind::Quoted => return refuse(at, "An action is a word, not quoted text.", actions),
            Some(t) if !actions.contains(&t.text) => {
                let reason = if actions.is_empty() { format!("{capsule} has no actions.") } else { format!("{capsule} has no action {}.", t.text) };
                return refuse(at, reason, actions);
            }
            Some(t) => t.text.clone(),
        };
        at += 1;
        let definition = list(&core()["actions"]).iter().find(|a| a["id"] == action.as_str()).cloned().unwrap_or(Json::Null);
        let (mut setting, mut stored) = (None::<String>, None);
        let mut arguments = serde_json::Map::new();
        for argument in list(&definition["arguments"]) {
            let name = s(&argument["name"]);
            // An argument with words is introduced by one of them (BRN-0135), else by its name.
            let words: Vec<String> = match argument.get("words") {
                Some(words) => list(words).iter().map(|w| s(w).to_string()).collect(),
                None => vec![name.to_string()],
            };
            let word = match tokens.get(at) {
                None => return incomplete(at, &format!("{action}'s argument {name}"), words),
                Some(t) if t.kind != Kind::Word || !words.contains(&t.text) => {
                    let what = if t.kind == Kind::Colon { "\":\"".to_string() } else { t.text.clone() };
                    let wanted = if words.len() == 1 { format!("its argument {name}") } else { format!("one of {}", words.join(", ")) };
                    return refuse(at, format!("{action} takes {wanted} here, not {what}."), words);
                }
                Some(t) => { at += 1; t.text.clone() }
            };
            match s(&argument["values"]) {
                "settings_on" => {
                    let on = settings_on(image, &capsule);
                    let changeable: Vec<String> = on.iter().filter(|id| unchangeable(image, stores, &action, &capsule, id).is_none()).cloned().collect();
                    // With nothing the action can change, the next token has no choices: a dead end, so say why at once.
                    let none_left = || refuse(at, if action == "reset" { format!("You have no values of your own on {capsule} to reset.") }
                        else { format!("{capsule} has no setting {action} can change.") }, vec![]);
                    match tokens.get(at) {
                        None | Some(Token { kind: Kind::Colon, .. }) if changeable.is_empty() => return none_left(),
                        None => return incomplete(at, "the setting's id", changeable),
                        Some(t) if t.kind == Kind::Colon => return incomplete(at, "the setting's id", changeable),
                        Some(t) if t.kind == Kind::Word && changeable.contains(&t.text) => setting = Some(t.text.clone()),
                        Some(t) if t.kind == Kind::Word && on.contains(&t.text) => {
                            let why = unchangeable(image, stores, &action, &capsule, &t.text).unwrap_or_default();
                            return refuse(at, why, changeable);
                        }
                        Some(t) => return refuse(at, format!("No setting {} on {capsule}.", t.text), changeable),
                    }
                }
                "setting_value" => {
                    let Some(id) = &setting else { return refuse(at, format!("{action} names no setting before its {name}."), vec![]) };
                    match tokens.get(at) {
                        None => return incomplete(at, &format!("the value of {id}"), value_choices(image, id)),
                        Some(t) if t.kind == Kind::Colon => return incomplete(at, &format!("the value of {id}"), value_choices(image, id)),
                        Some(t) => stored = Some(value(image, id, t, at)?),
                    }
                }
                // BRN-0135: another capsule, by id or title; never the one the step is on.
                "capsule" => {
                    let others = || names(image, locale, stores, |id| id != capsule && drawn(image, id));
                    let other = match tokens.get(at) {
                        None | Some(Token { kind: Kind::Colon, .. }) =>
                            return incomplete(at, &format!("the capsule {capsule} goes {}", word.replace('_', " ")), others()),
                        Some(t) => self::capsule(image, locale, stores, t, at)?,
                    };
                    if other == capsule {
                        return refuse(at, format!("{capsule} can't {action} {} itself.", word.replace('_', " ")), others());
                    }
                    arguments.insert(word, json!(other));
                }
                // A name of the person's own, read and checked as text.name's value; an empty one names nothing.
                "title" => {
                    let given = match tokens.get(at) {
                        None | Some(Token { kind: Kind::Colon, .. }) => return incomplete(at, &format!("the name to give {capsule}"), vec![]),
                        Some(t) => value(image, "text.name", t, at)?,
                    };
                    if given.as_str().is_none_or(|n| n.trim().is_empty()) {
                        return refuse(at, "A name can't be empty.", vec![]);
                    }
                    arguments.insert(word, given);
                }
                other => return refuse(at, format!("{action}'s argument {name} takes {other}, which a command can't read."), vec![]),
            }
            at += 1;
        }
        let names_setting = list(&definition["arguments"]).iter().any(|a| a["values"] == "settings_on");
        if names_setting {
            let Some(setting) = setting else { return refuse(at, format!("{action} names no setting."), vec![]) };
            steps.push(Step::Setting { capsule: capsule.clone(), action: action.clone(), setting, value: stored });
        } else {
            steps.push(Step::Order { capsule: capsule.clone(), action: action.clone(), arguments });
        }
        match kind(at) {
            None => return Ok(steps),
            Some(Kind::Colon) => {
                at += 1;
                previous = Some(capsule);
            }
            Some(_) => return refuse(at, format!("{action} takes no more arguments: end the command here, or chain a step with \":\"."), vec![]),
        }
    }
}

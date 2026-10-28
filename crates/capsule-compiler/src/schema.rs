// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028 ARC-0011 IMP-0009
use crate::pattern;
use crate::{entries, integer, list, s, Diagnostic, Phase};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};

#[derive(Clone, Default)]
pub struct Schemas {
    pub docs: BTreeMap<String, Value>,
    pub files: BTreeMap<String, String>,
}
pub const DOCUMENT_TYPES: &[&str] = &[
    "capsuleer/setting-catalogue@1",
    "capsuleer/setting-value@1",
    "capsuleer/capsule-type@1",
    "capsuleer/capsule@1",
    "capsuleer/theme@1",
    "capsuleer/package@1",
    "capsuleer/migration@1",
    "capsuleer/core@1",
    "capsuleer/text@1",
    "capsuleer/setting-ledger@1",
    "capsuleer/change-set@1",
    "capsuleer/trace@1",
];
/// The schema of schemas/index.json, listed in the index like every other schema.
pub const INDEX_SCHEMA: &str = "urn:capsuleer:schema-index:1";
// An image repeats source paths and flat records across capsules. This cache lives
// for one image check; diagnostics always belong to the current path and capsule.
#[derive(Default)]
struct ImageCache {
    patterns: BTreeMap<String, (Result<pattern::Pattern, String>, BTreeMap<String, bool>)>,
    valid_objects: BTreeMap<(usize, usize), BTreeSet<String>>,
}
type PatternCache = Option<ImageCache>;
fn matches(pattern: &str, text: &str, cache: &mut PatternCache) -> Result<bool, String> {
    let Some(cache) = cache else {
        return pattern::matches(pattern, text);
    };
    if !cache.patterns.contains_key(pattern) {
        cache.patterns.insert(
            pattern.into(),
            (
                pattern::Pattern::new(pattern).map_err(|e| format!("{pattern:?}: {e}")),
                BTreeMap::new(),
            ),
        );
    }
    let (compiled, values) = cache.patterns.get_mut(pattern).unwrap();
    let compiled = compiled.as_ref().map_err(Clone::clone)?;
    if let Some(result) = values.get(text) {
        return Ok(*result);
    }
    let result = compiled.matches(text);
    values.insert(text.into(), result);
    Ok(result)
}
const KEYWORDS: &[&str] = &[
    "$schema",
    "$id",
    "$defs",
    "$ref",
    "$comment",
    "title",
    "description",
    "type",
    "properties",
    "required",
    "additionalProperties",
    "propertyNames",
    "patternProperties",
    "enum",
    "const",
    "minimum",
    "maximum",
    "minLength",
    "maxLength",
    "pattern",
    "items",
    "minItems",
    "maxItems",
    "uniqueItems",
    "oneOf",
    "anyOf",
    "allOf",
    "not",
    "minProperties",
    "maxProperties",
];
impl Schemas {
    pub fn load(root: &Path, errors: &mut Vec<Diagnostic>) -> Self {
        let mut out = Self::default();
        for path in crate::json_files(&root.join("schemas")) {
            if path.file_name().is_some_and(|n| n == "index.json") {
                continue;
            }
            let doc = match crate::read_json(&path) {
                Ok(d) => d,
                Err(e) => {
                    errors.push(e);
                    continue;
                }
            };
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            let id = s(&doc["$id"]).to_owned();
            if id.is_empty() {
                errors.push(Diagnostic::new(
                    Phase::Schema,
                    "S_ID",
                    "",
                    &name,
                    "schema has no $id",
                ));
                continue;
            }
            out.audit(&doc, &name, errors);
            out.files.insert(name, id.clone());
            if out.docs.insert(id.clone(), doc).is_some() {
                errors.push(Diagnostic::new(
                    Phase::Schema,
                    "S_ID",
                    "",
                    &id,
                    "duplicate schema id",
                ))
            }
        }
        out
    }
    fn audit(&self, node: &Value, path: &str, errors: &mut Vec<Diagnostic>) {
        for (key, value) in entries(node) {
            if !KEYWORDS.contains(&key.as_str()) {
                errors.push(Diagnostic::new(
                    Phase::Schema,
                    "S_KEYWORD",
                    "",
                    path,
                    format!("unsupported schema keyword {key}"),
                ));
            }
            match key.as_str() {
                "properties" | "$defs" | "patternProperties" => {
                    for (k, v) in entries(value) {
                        if key == "patternProperties" {
                            if let Err(e) = pattern::matches(k, "") {
                                errors.push(pattern::error(Phase::Schema, "", path, e))
                            }
                        }
                        self.audit(v, &format!("{path}/{key}/{k}"), errors)
                    }
                }
                "additionalProperties" | "items" | "not" | "propertyNames" if value.is_object() => {
                    self.audit(value, &format!("{path}/{key}"), errors)
                }
                "oneOf" | "anyOf" | "allOf" => {
                    for (i, v) in list(value).iter().enumerate() {
                        self.audit(v, &format!("{path}/{key}/{i}"), errors)
                    }
                }
                "pattern" => {
                    if let Err(e) = pattern::matches(s(value), "") {
                        errors.push(pattern::error(Phase::Schema, "", path, e))
                    }
                }
                _ => {}
            }
        }
    }
    /// The index's shape is its own schema's; only what needs the installed files or several entries is checked here.
    /// Every problem is reported, as validate.mjs's checkIndex does.
    pub fn index(&self, doc: &Value, path: &str) -> Vec<Diagnostic> {
        let mut e = match self.docs.get(INDEX_SCHEMA) {
            Some(schema) => self.check(schema, doc, path, schema, ""),
            None => vec![Diagnostic::new(
                Phase::Schema,
                "S_INDEX",
                "",
                path,
                format!("no installed schema has $id {INDEX_SCHEMA}"),
            )],
        };
        if !doc["schemas"].is_array() {
            return e;
        }
        let mut seen = BTreeSet::new();
        let mut bad =
            |message: String| e.push(Diagnostic::new(Phase::Schema, "S_INDEX", "", path, message));
        for x in list(&doc["schemas"]) {
            let Some(name) = x["file"].as_str() else {
                continue;
            };
            if !seen.insert(name) {
                bad(format!("duplicate file {name}"));
            }
            match self.files.get(name) {
                None => bad(format!("lists nonexistent schema {name}")),
                Some(id) if x["$id"].as_str() != Some(id.as_str()) => {
                    bad(format!("wrong $id for {name}"))
                }
                Some(_) => {}
            }
        }
        for name in self.files.keys() {
            if !seen.contains(name.as_str()) {
                bad(format!("missing schema {name}"));
            }
        }
        e
    }
    pub fn structure(&self, doc: &Value, path: &str) -> Vec<Diagnostic> {
        if s(&doc["schema"]) == "capsuleer/schema-index@1" {
            return self.index(doc, path);
        }
        let schema = s(&doc["schema"]);
        // This is validate.mjs's BY_SCHEMA contract, not every installed document schema.
        let world_document = DOCUMENT_TYPES.contains(&schema);
        if let Some(d) = self.docs.values().find(|d| {
            world_document
                && d["properties"]["schema"]["const"].as_str() == Some(schema)
                && !schema.is_empty()
        }) {
            self.check(d, doc, path, d, s(&doc["id"]))
        } else {
            vec![Diagnostic::new(
                Phase::Schema,
                "S_DOCUMENT",
                s(&doc["id"]),
                path,
                format!("unknown schema {schema}"),
            )]
        }
    }
    pub fn check(
        &self,
        schema: &Value,
        value: &Value,
        path: &str,
        base: &Value,
        cap: &str,
    ) -> Vec<Diagnostic> {
        self.check_patterns(schema, value, path, base, cap, &mut None)
    }
    pub(crate) fn check_image(&self, schema: &Value, value: &Value) -> Vec<Diagnostic> {
        self.check_patterns(
            schema,
            value,
            "$",
            schema,
            "",
            &mut Some(ImageCache::default()),
        )
    }
    fn check_patterns(
        &self,
        schema: &Value,
        value: &Value,
        path: &str,
        base: &Value,
        cap: &str,
        patterns: &mut PatternCache,
    ) -> Vec<Diagnostic> {
        let mut e = vec![];
        self.visit(schema, value, path, base, cap, &mut e, patterns);
        e
    }
    fn visit(
        &self,
        sc: &Value,
        v: &Value,
        path: &str,
        base: &Value,
        cap: &str,
        e: &mut Vec<Diagnostic>,
        patterns: &mut PatternCache,
    ) {
        // Flat referenced records include the many identical catalogue/type source
        // entries. Cache successes only; refusals must retain their own location.
        let key = if patterns.is_some()
            && sc.get("$ref").is_some()
            && v.as_object()
                .is_some_and(|o| o.values().all(|v| !v.is_object() && !v.is_array()))
        {
            Some((
                (sc as *const Value as usize, base as *const Value as usize),
                v.to_string(),
            ))
        } else {
            None
        };
        if let (Some(cache), Some((schema, value))) = (patterns.as_ref(), key.as_ref()) {
            if cache
                .valid_objects
                .get(schema)
                .is_some_and(|values| values.contains(value))
            {
                return;
            }
        }
        let before = e.len();
        self.visit_inner(sc, v, path, base, cap, e, patterns);
        if e.len() == before {
            if let (Some(cache), Some((schema, value))) = (patterns.as_mut(), key) {
                cache.valid_objects.entry(schema).or_default().insert(value);
            }
        }
    }
    fn visit_inner(
        &self,
        sc: &Value,
        v: &Value,
        path: &str,
        base: &Value,
        cap: &str,
        e: &mut Vec<Diagnostic>,
        patterns: &mut PatternCache,
    ) {
        let cap = if s(&v["schema"]) == "capsuleer/capsule@1" {
            s(&v["id"])
        } else {
            cap
        };
        if sc == &Value::Bool(true) || sc.is_null() {
            return;
        }
        if sc == &Value::Bool(false) {
            e.push(Diagnostic::new(
                Phase::Schema,
                "S_FORBIDDEN",
                cap,
                path,
                "not allowed",
            ));
            return;
        }
        let add = |e: &mut Vec<Diagnostic>, code: &'static str, msg: String| {
            e.push(Diagnostic::new(Phase::Schema, code, cap, path, msg))
        };
        if let Some(reference) = sc["$ref"].as_str() {
            let (uri, fragment) = reference.split_once('#').unwrap_or((reference, ""));
            let doc = if uri.is_empty() {
                Some(base)
            } else {
                self.docs.get(uri)
            };
            if let Some(doc) = doc {
                let target = if fragment.is_empty() {
                    Some(doc)
                } else {
                    doc.pointer(fragment)
                };
                if let Some(target) = target {
                    self.visit(target, v, path, doc, cap, e, patterns)
                } else {
                    add(e, "S_REF", format!("unresolved reference {reference}"))
                }
            } else {
                add(e, "S_REF", format!("unknown schema {uri}"))
            }
        }
        if !sc["type"].is_null() {
            let want: Vec<_> = if sc["type"].is_array() {
                list(&sc["type"]).iter().map(s).collect()
            } else {
                vec![s(&sc["type"])]
            };
            let kind = kind(v);
            if !want
                .iter()
                .any(|w| *w == kind || *w == "number" && kind == "integer")
            {
                add(
                    e,
                    "S_TYPE",
                    format!("expected {}, got {kind}", want.join("|")),
                );
                return;
            }
        }
        if sc.get("const").is_some_and(|x| !same(x, v)) {
            add(e, "S_CONST", format!("must be {}", sc["const"]))
        }
        if sc["enum"].is_array() && !list(&sc["enum"]).iter().any(|x| same(x, v)) {
            add(e, "S_ENUM", format!("value is not in {}", sc["enum"]))
        }
        // JSON Schema numeric ranges also apply to fractional numbers; these are not integer reads.
        if let Some(n) = v.as_f64() {
            for (key, fail) in [
                ("minimum", sc["minimum"].as_f64().is_some_and(|x| n < x)),
                ("maximum", sc["maximum"].as_f64().is_some_and(|x| n > x)),
            ] {
                if fail {
                    add(e, "S_RANGE", format!("outside {key} {}", sc[key]))
                }
            }
        }
        if let Some(text) = v.as_str() {
            let n = text.chars().count() as f64;
            for (key, fail) in [
                (
                    "minLength",
                    integer(&sc["minLength"]).is_some_and(|x| n < x),
                ),
                (
                    "maxLength",
                    integer(&sc["maxLength"]).is_some_and(|x| n > x),
                ),
            ] {
                if fail {
                    add(e, "S_LENGTH", format!("violates {key}"))
                }
            }
            if let Some(p) = sc["pattern"].as_str() {
                match matches(p, text, patterns) {
                    Ok(true) => {}
                    Ok(false) => add(e, "S_PATTERN", format!("does not match {p}")),
                    Err(err) => e.push(pattern::error(Phase::Schema, cap, path, err)),
                }
            }
        }
        if let Some(xs) = v.as_array() {
            for (key, fail) in [
                (
                    "minItems",
                    integer(&sc["minItems"])
                        .is_some_and(|n| (xs.len() as f64) < n),
                ),
                (
                    "maxItems",
                    integer(&sc["maxItems"])
                        .is_some_and(|n| xs.len() as f64 > n),
                ),
            ] {
                if fail {
                    add(e, "S_LENGTH", format!("violates {key}"))
                }
            }
            if sc["uniqueItems"] == true
                && (0..xs.len()).any(|i| xs[..i].iter().any(|x| same(x, &xs[i])))
            {
                add(e, "S_UNIQUE", "items repeat".into())
            }
            if let Some(item) = sc.get("items") {
                for (i, x) in xs.iter().enumerate() {
                    self.visit(item, x, &format!("{path}[{i}]"), base, cap, e, patterns)
                }
            }
        }
        if let Some(map) = v.as_object() {
            for (key, fail) in [
                (
                    "minProperties",
                    integer(&sc["minProperties"])
                        .is_some_and(|n| (map.len() as f64) < n),
                ),
                (
                    "maxProperties",
                    integer(&sc["maxProperties"])
                        .is_some_and(|n| map.len() as f64 > n),
                ),
            ] {
                if fail {
                    add(e, "S_LENGTH", format!("violates {key}"))
                }
            }
            for r in list(&sc["required"]) {
                if !map.contains_key(s(r)) {
                    add(e, "S_REQUIRED", format!("missing {r}"))
                }
            }
            for (k, x) in map {
                if let Some(names) = sc.get("propertyNames") {
                    self.visit(
                        names,
                        &Value::String(k.clone()),
                        &format!("{path}{{{k}}}"),
                        base,
                        cap,
                        e,
                        patterns,
                    )
                }
                let mut sub = sc["properties"].get(k);
                for (p, schema) in entries(&sc["patternProperties"]) {
                    match matches(p, k, patterns) {
                        Ok(true) if sub.is_none() => sub = Some(schema),
                        Ok(_) => {}
                        Err(message) => e.push(pattern::error(Phase::Schema, cap, path, message)),
                    }
                }
                if let Some(sub) = sub {
                    self.visit(sub, x, &format!("{path}.{k}"), base, cap, e, patterns)
                } else if sc["additionalProperties"] == false {
                    add(e, "S_FIELD", format!("unknown field {k}"))
                } else if sc["additionalProperties"].is_object() {
                    self.visit(
                        &sc["additionalProperties"],
                        x,
                        &format!("{path}.{k}"),
                        base,
                        cap,
                        e,
                        patterns,
                    )
                }
            }
        }
        for sub in list(&sc["allOf"]) {
            self.visit(sub, v, path, base, cap, e, patterns)
        }
        for key in ["anyOf", "oneOf"] {
            if sc[key].is_array() {
                let results: Vec<_> = list(&sc[key])
                    .iter()
                    .map(|sub| self.check_patterns(sub, v, path, base, cap, patterns))
                    .collect();
                let count = results.iter().filter(|x| x.is_empty()).count();
                e.extend(
                    results
                        .into_iter()
                        .flatten()
                        .filter(|d| d.code == "C_PATTERN_INTERNAL"),
                );
                if count == 0 || (key == "oneOf" && count != 1) {
                    add(e, "S_ALTERNATIVE", format!("matches {count} of {key}"))
                }
            }
        }
        if let Some(sub) = sc.get("not") {
            let results = self.check_patterns(sub, v, path, base, cap, patterns);
            if results.is_empty() {
                add(e, "S_NOT", "must not match".into())
            }
            e.extend(
                results
                    .into_iter()
                    .filter(|d| d.code == "C_PATTERN_INTERNAL"),
            );
        }
    }
}
// JSON.parse uses IEEE-754 numbers: 1, 1.0 and 1e0 have the same canonical value.
// Preserve every ordinary object field; value-type defaulting belongs to a later phase.
pub(crate) fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(key, a)| b.get(key).is_some_and(|b| same(a, b)))
        }
        _ => a == b,
    }
}
fn kind(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
        Value::Number(_) if integer(v).is_some() => "integer",
        _ => "number",
    }
}

#[cfg(test)]
pub(crate) fn reference_table(name: &str) -> Value {
    let mut command = std::process::Command::new("node");
    command.args(["-e", r#"
const fs = require('node:fs')
const text = fs.readFileSync(process.argv[1], 'utf8').split('const ' + process.argv[2] + ' = ')[1]
const literal = /^(?:new Set\()?([\[][\s\S]*?\]|\{[\s\S]*?\})/.exec(text)?.[1]
if (!literal) throw Error('Missing reference table ' + process.argv[2])
process.stdout.write(JSON.stringify(Function('return (' + literal + ')')()))
"#,
        ])
        .arg(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../capsuleer-schemas/validate.mjs"),
        )
        .arg(name);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let result = command.output().expect("Node is required for reference table checks");
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    serde_json::from_slice(&result.stdout).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    #[test]
    fn image_pattern_cache_preserves_diagnostics_and_schema_changes() {
        let schemas = Schemas::default();
        let input = json!([
            {"schema":"capsuleer/capsule@1","id":"first","field":"bad"},
            {"schema":"capsuleer/capsule@1","id":"second","field":"bad"}
        ]);
        for rule in [
            json!({"pattern":"^good$"}),
            json!({"anyOf":[{"pattern":"^good$"},{"pattern":"^bad$"}]}),
            json!({"oneOf":[{"pattern":"^bad$"},{"pattern":"bad"}]}),
            json!({"allOf":[{"not":{"pattern":"^bad$"}},{"minLength":4}]}),
            json!({"anyOf":[{"pattern":r"\p{Letter}"},{"type":"string"}]}),
        ] {
            let sc = json!({"items":{"properties":{"field":rule},
                "propertyNames":{"pattern":"^[a-z]+$"},
                "patternProperties":{r"\p{Letter}":{}}}});
            let plain = schemas.check(&sc, &input, "$", &sc, "");
            let cached = schemas.check_image(&sc, &input);
            assert_eq!(format!("{plain:?}"), format!("{cached:?}"));
            assert!(cached.iter().any(|d| d.capsule == "first"));
            assert!(cached.iter().any(|d| d.capsule == "second"));
        }
        let mut schemas = Schemas::default();
        let sc = json!({"items":{"$ref":"urn:probe"}});
        schemas
            .docs
            .insert("urn:probe".into(), json!({"pattern":"^bad$"}));
        assert!(schemas.check_image(&sc, &json!(["bad", "bad"])).is_empty());
        schemas
            .docs
            .insert("urn:probe".into(), json!({"pattern":"^good$"}));
        assert_eq!(schemas.check_image(&sc, &json!(["bad", "bad"])).len(), 2);
        let records = json!([{"field":"bad"},{"field":"bad"}]);
        schemas.docs.insert("urn:probe".into(), json!({"properties":{"field":{"pattern":"^bad$"}}}));
        assert!(schemas.check_image(&sc, &records).is_empty());
        schemas.docs.insert("urn:probe".into(), json!({"properties":{"field":{"pattern":"^good$"}}}));
        let cached = schemas.check_image(&sc, &records);
        assert_eq!(cached.len(), 2);
        assert_eq!(cached[0].path, "$[0].field");
        assert_eq!(cached[1].path, "$[1].field");
        let different_rules = json!({"$defs":{
            "allow":{"properties":{"field":{"pattern":"^bad$"}}},
            "deny":{"properties":{"field":{"pattern":"^good$"}}}
        },"items":{"allOf":[{"$ref":"#/$defs/allow"},{"$ref":"#/$defs/deny"}]}});
        assert_eq!(schemas.check_image(&different_rules, &records).len(), 2);
    }

    #[test]
    fn image_pattern_cache_agrees_on_every_image_fixture() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
        let mut errors = vec![];
        let schemas = Schemas::load(&root, &mut errors);
        assert!(errors.is_empty(), "{errors:?}");
        let sc = &schemas.docs["urn:capsuleer:app-image:1"];
        for kind in ["valid", "invalid"] {
            for path in crate::json_files(&root.join("examples/app-image").join(kind)) {
                let value = crate::read_json(&path).unwrap();
                let plain = schemas.check(sc, &value, "$", sc, "");
                let cached = schemas.check_image(sc, &value);
                assert_eq!(
                    format!("{plain:?}"),
                    format!("{cached:?}"),
                    "{}",
                    path.display()
                );
                assert_eq!(cached.is_empty(), kind == "valid", "{}", path.display());
            }
        }
    }

    #[test]
    fn unsupported_patterns_stay_internal_errors() {
        let schemas = Schemas::default();
        let unsupported = json!({"pattern":r"\p{Letter}"});
        for sc in [
            unsupported.clone(),
            json!({"anyOf":[{"type":"string"},unsupported]}),
            json!({"oneOf":[{"type":"string"},unsupported]}),
            json!({"not":unsupported}),
            json!({"patternProperties":{r"\p{Letter}":{}}}),
            json!({"properties":{"field":{}},"patternProperties":{r"\p{Letter}":{}}}),
        ] {
            let input = if sc.get("patternProperties").is_some() { json!({"field":"x"}) } else { json!("x") };
            let errors = schemas.check(&sc, &input, "$.probe", &sc, "probe");
            let error = errors.iter().find(|d| d.code == "C_PATTERN_INTERNAL").expect("compile failure must survive alternatives");
            assert_eq!(error.capsule, "probe");
            assert_eq!(error.path, "$.probe");
            assert!(!error.fix.is_empty());
            let mut audit = vec![];
            schemas.audit(&sc, "$", &mut audit);
            assert!(audit.iter().any(|d| d.code == "C_PATTERN_INTERNAL"));
        }
        assert!(schemas.check(&json!({"pattern":"^a$"}), &json!("b"), "$", &json!({}), "")
            .iter().any(|d| d.code == "S_PATTERN"));
    }

    #[test]
    fn mirrored_keywords_and_integer_constraint_spellings() {
        let reference = reference_table("KEYWORDS");
        assert_eq!(KEYWORDS.iter().copied().collect::<BTreeSet<_>>(),
            list(&reference).iter().map(s).collect::<BTreeSet<_>>());
        let schemas = Schemas::default();
        for spelling in ["1", "1.0", "1e0"] {
            let bound: Value = serde_json::from_str(spelling).unwrap();
            for (key, good, bad) in [
                ("minLength", json!("a"), json!("")),
                ("maxLength", json!("a"), json!("ab")),
                ("minItems", json!([true]), json!([])),
                ("maxItems", json!([true]), json!([true,false])),
                ("minProperties", json!({"a":true}), json!({})),
                (
                    "maxProperties",
                    json!({"a":true}),
                    json!({"a":true,"b":false}),
                ),
            ] {
                let sc = json!({key:bound});
                assert!(schemas.check(&sc, &good, "$", &sc, "").is_empty(), "{key}={spelling}");
                assert!(!schemas.check(&sc, &bad, "$", &sc, "").is_empty(), "{key}={spelling}");
            }
        }
    }

    #[test]
    fn shipped_valid_documents_satisfy_the_native_schema_subset() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
        let mut errors = vec![];
        let schemas = Schemas::load(&root, &mut errors);
        assert!(errors.is_empty(), "{errors:?}");
        let index: Value =
            serde_json::from_slice(&fs::read(root.join("schemas/index.json")).unwrap()).unwrap();
        assert!(schemas.index(&index, "index").is_empty());
        assert!(list(&index["schemas"]).iter().any(|x| s(&x["$id"]) == INDEX_SCHEMA));
        let broken: Value = serde_json::from_slice(
            &fs::read(root.join("examples/invalid/schema-index-every-problem.json")).unwrap(),
        )
        .unwrap();
        let errors = schemas.index(&broken, "index");
        let files: Vec<&str> = errors
            .iter()
            .filter(|e| e.code == "S_INDEX")
            .map(|e| e.message.as_str())
            .collect();
        assert_eq!(
            files,
            [
                "wrong $id for test.schema.json",
                "duplicate file core.schema.json",
                "lists nonexistent schema missing.schema.json",
                "missing schema value-types.schema.json"
            ]
        );
        assert_eq!(errors.len(), 10, "every structural problem too: {errors:?}");
        for directory in ["catalogue", "themes", "examples/valid"] {
            for path in crate::json_files(&root.join(directory)) {
                let doc: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
                let errors = schemas.structure(&doc, &path.display().to_string());
                assert!(errors.is_empty(), "{errors:?}");
            }
        }
    }

    #[test]
    fn schema_constraints_and_references() {
        let sc = json!({
            "$defs": {"positive": {"type": "integer", "minimum": 1, "maximum": 9}},
            "type": "object", "required": ["count", "items", "label"],
            "properties": {
                "count": {"$ref": "#/$defs/positive"},
                "items": {"type": "array", "minItems": 1, "maxItems": 2, "uniqueItems": true, "items": {"enum": [1, 2]}},
                "label": {"type": "string", "minLength": 1, "maxLength": 2, "pattern": "^[^\\n\\r]+$"}
            },
            "patternProperties": {"^x_": {"type": "boolean"}},
            "propertyNames": {"maxLength": 9}, "additionalProperties": false,
            "minProperties": 3, "maxProperties": 4
        });
        let schemas = Schemas::default();
        let good = json!({"count": 2, "items": [1, 2], "label": "😀", "x_flag": true});
        assert!(schemas.check(&sc, &good, "$", &sc, "sample").is_empty());
        for (pointer, value) in [
            ("/count", json!(0)),
            ("/count", json!(10)),
            ("/count", json!(1.5)),
            ("/items", json!([])),
            ("/items", json!([1, 2, 1])),
            ("/items", json!([1, 1])),
            ("/items", json!([3])),
            ("/label", json!("")),
            ("/label", json!("abc")),
            ("/label", json!("a\nb")),
            ("/x_flag", json!(1)),
        ] {
            let mut bad = good.clone();
            *bad.pointer_mut(pointer).unwrap() = value;
            assert!(
                !schemas.check(&sc, &bad, "$", &sc, "sample").is_empty(),
                "{bad}"
            );
        }
        let errors = schemas.check(
            &sc,
            &json!({"items": [1], "label": "x", "extra": 0}),
            "$",
            &sc,
            "sample",
        );
        assert!(errors.iter().any(|e| e.code == "S_REQUIRED"));
        assert!(errors.iter().any(|e| e.code == "S_FIELD"));
        assert!(errors
            .iter()
            .all(|e| e.capsule == "sample" && e.phase == Phase::Schema));
    }

    #[test]
    fn alternatives_and_unsupported_contracts() {
        let schemas = Schemas::default();
        for (sc, good, bad) in [
            (
                json!({"anyOf": [{"const": 1}, {"const": 2}]}),
                json!(2),
                json!(3),
            ),
            (
                json!({"oneOf": [{"type": "integer"}, {"const": 1}]}),
                json!(2),
                json!(1),
            ),
            (
                json!({"allOf": [{"minimum": 1}, {"maximum": 2}]}),
                json!(2),
                json!(3),
            ),
            (json!({"not": {"type": "string"}}), json!(2), json!("2")),
            (
                json!({"additionalProperties": {"type": "boolean"}}),
                json!({"x": true}),
                json!({"x": 1}),
            ),
        ] {
            assert!(schemas.check(&sc, &good, "$", &sc, "").is_empty());
            assert!(!schemas.check(&sc, &bad, "$", &sc, "").is_empty());
        }
        let mut errors = vec![];
        schemas.audit(&json!({"format": "date"}), "$", &mut errors);
        assert_eq!(errors[0].code, "S_KEYWORD");
        assert_eq!(
            schemas.check(
                &json!({"$ref": "urn:missing"}),
                &json!(0),
                "$",
                &json!({}),
                ""
            )[0]
            .code,
            "S_REF"
        );
    }

    #[test]
    fn canonical_json_number_equality() {
        let schemas = Schemas::default();
        for sc in [json!({"const": 1}), json!({"enum": [1]})] {
            assert!(schemas.check(&sc, &json!(1.0), "$", &sc, "").is_empty());
        }
        let sc = json!({"uniqueItems": true});
        let values: Value = serde_json::from_str(r#"[{"x":1,"y":-0.0},{"y":0,"x":1.0}]"#).unwrap();
        assert!(!schemas.check(&sc, &values, "$", &sc, "").is_empty());
    }
}

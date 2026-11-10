// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028 ARC-0011 IMP-0009
// trace: IMP-0008 REQ-0025 REQ-0026
// trace: ARC-0014 IMP-0010 BRN-0023 BRN-0039
// trace: ARC-0013 IMP-0011 BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0026
// trace: REQ-0008 REQ-0009 REQ-0015 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041
use crate::pattern;
use crate::{entries, integer, list, s, Diagnostic, Phase};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    sync::{Arc, Mutex},
};

#[derive(Clone, Default)]
pub struct Schemas {
    pub docs: BTreeMap<String, Value>,
    pub files: BTreeMap<String, String>,
    compiled_patterns: Option<Arc<CompiledPatterns>>,
}
impl crate::checkpoint::Codec for Schemas {
    fn encode(&self, out: &mut dyn crate::checkpoint::Sink) {
        crate::checkpoint::Codec::encode(&self.docs, out);
        crate::checkpoint::Codec::encode(&self.files, out);
    }
    fn decode(input: &mut crate::checkpoint::Reader<'_>) -> Result<Self, String> {
        let mut schemas = Self { docs: crate::checkpoint::Codec::decode(input)?, files: crate::checkpoint::Codec::decode(input)?, ..Self::default() };
        schemas.prepare_patterns();
        Ok(schemas)
    }
}
/// The world document tags of the held schema set, every name at version 1 (the retired validate.mjs's BY_SCHEMA, as
/// `capc document-types` prints them). Checking reads the tags in force through `document_types` (ticket 2665).
pub const DOCUMENT_TYPES: &[&str] = &[
    "capsuleer/setting-catalogue@1",
    "capsuleer/setting-value@1",
    "capsuleer/capsule-type@1",
    "capsuleer/capsule@1",
    "capsuleer/theme@1",
    "capsuleer/package@1",
    "capsuleer/migration@1",
    "capsuleer/held-revision@1",
    "capsuleer/core@1",
    "capsuleer/text@1",
    "capsuleer/setting-ledger@1",
    "capsuleer/change-set@1",
    "capsuleer/trace@1",
];
/// Ticket 2665: the world document schema names. A document's tag `capsuleer/<name>@<v>` names the installed
/// `urn:capsuleer:<name>:<v>`, and which version of each name is in force is the world's adopted set, not a constant
/// table (the retired validate.mjs's DOCUMENT_NAMES and documentTags).
pub fn document_names() -> impl Iterator<Item = &'static str> {
    DOCUMENT_TYPES.iter().filter_map(|tag| tag.strip_prefix("capsuleer/")?.strip_suffix("@1"))
}
/// The schema versions a change set's `schemas` adopt in its trial, by schema name. A name it doesn't hold is at its
/// held version: in file mode every document carries a version-1 tag, so that is 1 (the lead's ruling for ticket 2665),
/// as it is for a name no document uses.
pub type Adopted = BTreeMap<String, u64>;
pub fn held_version(adopted: &Adopted, name: &str) -> u64 {
    adopted.get(name).copied().unwrap_or(1)
}
/// The $id of a schema name's version in force.
pub fn in_force(adopted: &Adopted, name: &str) -> String {
    format!("urn:capsuleer:{name}:{}", held_version(adopted, name))
}
/// The world document tags in force under an adopted set; the held set's are DOCUMENT_TYPES.
pub fn document_types(adopted: &Adopted) -> Vec<String> {
    document_names().map(|name| format!("capsuleer/{name}@{}", held_version(adopted, name))).collect()
}
/// The schema of schemas/index.json, listed in the index like every other schema.
pub const INDEX_SCHEMA: &str = "urn:capsuleer:schema-index:1";
// An image repeats values across capsules. A cache is local to one check, or
// bounded when kept by a prepared checker; diagnostics keep their current path.
#[derive(Default)]
struct ImageCache {
    referenced_values: bool,
    compiled: Option<Arc<CompiledPatterns>>,
    prepared_values: BTreeMap<String, BTreeMap<String, bool>>,
    patterns: BTreeMap<String, (Result<pattern::Pattern, String>, BTreeMap<String, bool>)>,
    valid_objects: BTreeMap<(usize, usize), BTreeSet<String>>,
}
type PatternCache = Option<ImageCache>;
type CompiledPatterns = BTreeMap<String, Result<pattern::Pattern, String>>;
type Discriminators = BTreeMap<Vec<String>, Vec<Value>>;
fn matches(pattern: &str, text: &str, cache: &mut PatternCache) -> Result<bool, String> {
    let Some(cache) = cache else {
        return pattern::matches(pattern, text);
    };
    if let Some(compiled) = cache.compiled.as_ref().and_then(|p| p.get(pattern)) {
        // Looked up by borrowed text, so a repeated match allocates nothing.
        if let Some(result) = cache.prepared_values.get(pattern).and_then(|texts| texts.get(text)) { return Ok(*result); }
        let result = compiled.as_ref().map(|p| p.matches(text)).map_err(Clone::clone)?;
        cache.prepared_values.entry(pattern.to_string()).or_default().insert(text.to_string(), result);
        return Ok(result);
    }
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
    /// A checker bound to this immutable schema set. Successful referenced values
    /// are reused by exact JSON and rule identity; refusals retain each call's path.
    /// Retained value strings and entry allowances have a 4 MiB eviction budget;
    /// oversized checks still run in full, then release their value cache. The
    /// borrow prevents changing rules while their successes remain cached.
    pub fn prepared_checker(&self) -> impl Fn(&str, &str, &Value) -> Option<Vec<Diagnostic>> + Send + Sync + '_ {
        let cache = Mutex::new(Some(ImageCache {
            referenced_values: true,
            compiled: self.compiled_patterns.clone(),
            ..ImageCache::default()
        }));
        move |id, pointer, value| {
            let base = self.docs.get(id)?;
            let schema = base.pointer(pointer)?;
            let mut cache = cache.lock().unwrap_or_else(|e| e.into_inner());
            let diagnostics = self.check_patterns(schema, value, "$", base, "", &mut cache);
            let cached = cache.as_ref().unwrap();
            // Account for entries as well as payloads, so tiny distinct values
            // cannot accumulate indefinitely either. This controls reuse only,
            // never whether an image is admitted or how much of it is checked.
            let string_cost = |text: &String| text.capacity().saturating_add(128);
            let objects = cached.valid_objects.values().flatten().map(string_cost);
            let prepared = cached.prepared_values.iter().flat_map(|(pattern, values)| {
                std::iter::once(string_cost(pattern)).chain(values.keys().map(string_cost))
            });
            let patterns = cached.patterns.iter().flat_map(|(pattern, (_, values))| {
                std::iter::once(string_cost(pattern)).chain(values.keys().map(string_cost))
            });
            let retained = objects.chain(prepared).chain(patterns).fold(0usize, usize::saturating_add);
            if retained > 4 * 1024 * 1024 {
                *cache = Some(ImageCache {
                    referenced_values: true,
                    compiled: self.compiled_patterns.clone(),
                    ..ImageCache::default()
                });
            }
            Some(diagnostics)
        }
    }
    /// Compile the shipped pattern rules once. Only pattern text is cached across
    /// checks; values, successful records and diagnostics remain local to a call.
    /// Mutating a schema later is safe: a new pattern uses the ordinary compiler.
    pub fn prepare_patterns(&mut self) {
        fn collect(node: &Value, patterns: &mut CompiledPatterns) {
            if let Some(p) = node.get("pattern").and_then(Value::as_str) {
                patterns.entry(p.into()).or_insert_with(|| pattern::Pattern::new(p).map_err(|e| format!("{p:?}: {e}")));
            }
            for (p, _) in entries(&node["patternProperties"]) {
                patterns.entry(p.clone()).or_insert_with(|| pattern::Pattern::new(p).map_err(|e| format!("{p:?}: {e}")));
            }
            match node {
                Value::Object(o) => { for child in o.values() { collect(child, patterns); } }
                Value::Array(a) => { for child in a { collect(child, patterns); } }
                _ => {}
            }
        }
        let mut patterns = BTreeMap::new();
        for doc in self.docs.values() { collect(doc, &mut patterns); }
        self.compiled_patterns = Some(Arc::new(patterns));
    }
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
            out.add(path.file_name().unwrap().to_string_lossy().to_string(), doc, errors);
        }
        out
    }
    /// As load, from schema documents given as (file name, JSON text) rather than read from a directory: for a host
    /// without a file system, such as the runtime in WebAssembly, which embeds the schema files when it is built.
    pub fn from_documents(documents: &[(&str, &str)], errors: &mut Vec<Diagnostic>) -> Self {
        let mut out = Self::default();
        for (name, text) in documents {
            if *name == "index.json" {
                continue;
            }
            match crate::parse_json(text.as_bytes(), name) {
                Ok(doc) => out.add(name.to_string(), doc, errors),
                Err(e) => errors.push(e),
            }
        }
        out
    }
    fn add(&mut self, name: String, doc: Value, errors: &mut Vec<Diagnostic>) {
        let id = s(&doc["$id"]).to_owned();
        if id.is_empty() {
            errors.push(Diagnostic::new(
                Phase::Schema,
                "S_ID",
                "",
                &name,
                "schema has no $id",
            ));
            return;
        }
        self.audit(&doc, &name, errors);
        self.files.insert(name, id.clone());
        if self.docs.insert(id.clone(), doc).is_some() {
            errors.push(Diagnostic::new(
                Phase::Schema,
                "S_ID",
                "",
                &id,
                "duplicate schema id",
            ))
        }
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
    /// Every problem is reported, as the retired validate.mjs's checkIndex did.
    pub fn index(&self, doc: &Value, path: &str) -> Vec<Diagnostic> {
        let _profile = crate::Profile::new("schema");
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
    /// Whether a change set's envelope is sound, each put's capsule taken only as an object (the retired
    /// validate.mjs's checkChangeSet): then a put whose capsule fails its shape doesn't stop the sound puts being
    /// checked.
    pub fn envelope_sound(&self, doc: &Value, path: &str) -> bool {
        let Some(mut envelope) = self.docs.get("urn:capsuleer:change-set:1").cloned() else {
            return false;
        };
        envelope["properties"]["put"]["items"]["properties"]["capsule"] = serde_json::json!({"type": "object"});
        self.check(&envelope, doc, path, &envelope, "").is_empty()
    }
    /// A logic op name a document's shape refuses suggests the ops in force, nearest first. The places an op can sit
    /// come from the schemas, not a list: the document is walked alongside its schema, and every value the capsule
    /// schema's Op or OpName types is one. Today that is a capsule's and a type's logic op, a core catalogue's and a
    /// package's types and capsules, a core op signature's name, a change set's puts and a trace step's op. The ops in
    /// force are the loaded core catalogue's (`catalogue`) that the installed capsule schema allows; a core
    /// catalogue's own sites rank every op the schema allows, since its signatures are what is being checked. An op
    /// name the schema doesn't list at all is refused as `unknown op NAME` (goal 11's unlisted ops, REQ-0039), in
    /// place of the bare `S_ALTERNATIVE` or `S_ENUM` wording, which never said which name was wrong.
    pub fn suggest_ops(&self, doc: &Value, path: &str, catalogue: &BTreeSet<&str>, errors: &mut [Diagnostic]) {
        let Some(schema) = self.document_schema(doc).filter(|_| !errors.is_empty()) else {
            return;
        };
        let mut sites = BTreeMap::new();
        self.op_sites(schema, doc, path.to_string(), schema, &mut BTreeSet::new(), &mut sites);
        let allowed = list(&self.docs.get("urn:capsuleer:capsule:1").unwrap_or(&Value::Null)["$defs"]["OpName"]["enum"]);
        let core = s(&doc["schema"]) == "capsuleer/core@1";
        let in_force: BTreeSet<&str> = allowed.iter().map(s).filter(|name| core || catalogue.contains(name)).collect();
        for (at, name) in sites {
            let Some(name) = name.as_str().filter(|name| !in_force.contains(name)) else {
                continue;
            };
            let unlisted = !allowed.iter().any(|a| s(a) == name);
            for d in errors.iter_mut().filter(|d| d.path == at || d.path == format!("{at}.name")) {
                d.nearest = crate::resolve::nearest(name, in_force.iter().copied());
                if unlisted && matches!(d.code, "S_ALTERNATIVE" | "S_ENUM") {
                    d.message = format!("unknown op {name}");
                }
            }
        }
    }
    /// Collects, by path, the op name at every value the schema types as the capsule schema's Op (its name) or
    /// OpName, following the same keywords and paths as `visit`.
    fn op_sites<'v>(
        &self,
        sc: &Value,
        v: &'v Value,
        path: String,
        base: &Value,
        seen: &mut BTreeSet<(usize, String)>,
        sites: &mut BTreeMap<String, &'v Value>,
    ) {
        // A schema reached again at the same path adds nothing, and a $ref cycle ends here.
        if !sc.is_object() || !seen.insert((sc as *const Value as usize, path.clone())) {
            return;
        }
        if let Some(reference) = sc["$ref"].as_str() {
            let (uri, fragment) = reference.split_once('#').unwrap_or((reference, ""));
            let doc = if uri.is_empty() { Some(base) } else { self.docs.get(uri) };
            if let Some(doc) = doc {
                if doc["$id"] == "urn:capsuleer:capsule:1" && ["/$defs/Op", "/$defs/OpName"].contains(&fragment) {
                    sites.insert(path, if fragment == "/$defs/Op" { &v["name"] } else { v });
                    return;
                }
                if let Some(target) = if fragment.is_empty() { Some(doc) } else { doc.pointer(fragment) } {
                    self.op_sites(target, v, path.clone(), doc, seen, sites);
                }
            }
        }
        if let (Some(xs), Some(item)) = (v.as_array(), sc.get("items")) {
            for (i, x) in xs.iter().enumerate() {
                self.op_sites(item, x, format!("{path}[{i}]"), base, seen, sites)
            }
        }
        for (k, x) in v.as_object().into_iter().flatten() {
            let mut sub = sc["properties"].get(k);
            for (p, schema) in entries(&sc["patternProperties"]) {
                if sub.is_none() && matches!(pattern::matches(p, k), Ok(true)) {
                    sub = Some(schema)
                }
            }
            if let Some(sub) = sub.or_else(|| sc.get("additionalProperties").filter(|a| a.is_object())) {
                self.op_sites(sub, x, format!("{path}.{k}"), base, seen, sites)
            }
        }
        for key in ["allOf", "anyOf", "oneOf"] {
            for sub in list(&sc[key]) {
                self.op_sites(sub, v, path.clone(), base, seen, sites)
            }
        }
    }
    /// The installed schema of a world document, by its schema tag under the held set (the retired
    /// validate.mjs's BY_SCHEMA contract, not every installed document schema).
    fn document_schema(&self, doc: &Value) -> Option<&Value> {
        self.document_schema_in(&Adopted::new(), doc)
    }
    /// As document_schema, under an adopted set: a tag in force names its $id (the retired validate.mjs's
    /// documentTags).
    fn document_schema_in(&self, adopted: &Adopted, doc: &Value) -> Option<&Value> {
        let tag = s(&doc["schema"]);
        let name = document_names().find(|name| format!("capsuleer/{name}@{}", held_version(adopted, name)) == tag)?;
        self.docs.get(&in_force(adopted, name))
    }
    pub fn structure(&self, doc: &Value, path: &str) -> Vec<Diagnostic> {
        self.structure_in(&Adopted::new(), doc, path)
    }
    /// As structure, with the document tags and their schemas read through an adopted set (a change set's trial).
    pub fn structure_in(&self, adopted: &Adopted, doc: &Value, path: &str) -> Vec<Diagnostic> {
        if s(&doc["schema"]) == "capsuleer/schema-index@1" {
            return self.index(doc, path);
        }
        let _profile = crate::Profile::new("schema");
        let schema = s(&doc["schema"]);
        if let Some(d) = self.document_schema_in(adopted, doc) {
            self.check(d, doc, path, d, s(&doc["id"]))
        } else {
            // Suggest the world document tags in force that the installed schema index provides.
            let mut d = Diagnostic::new(Phase::Schema, "S_DOCUMENT", s(&doc["id"]), path, format!("unknown schema {schema}"));
            let tags = document_types(adopted);
            let installed = self.docs.values().filter_map(|d| d["properties"]["schema"]["const"].as_str());
            d.nearest = crate::resolve::nearest(schema, installed.filter(|tag| tags.iter().any(|t| t == tag)));
            vec![d]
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
        let mut cache = self.compiled_patterns.as_ref().map(|compiled| ImageCache {
            compiled: Some(compiled.clone()),
            ..ImageCache::default()
        });
        self.check_patterns(schema, value, path, base, cap, &mut cache)
    }
    /// As check, for a whole app image, sharing referenced-value successes and
    /// compiled patterns as the prepared checker does. This cache is local to
    /// the call, so the compiler's image check retains no historical values.
    pub fn check_image(&self, schema: &Value, value: &Value) -> Vec<Diagnostic> {
        self.check_patterns(
            schema,
            value,
            "$",
            schema,
            "",
            &mut Some(ImageCache {
                referenced_values: true,
                compiled: self.compiled_patterns.clone(),
                ..ImageCache::default()
            }),
        )
    }
    fn discriminators(
        &self,
        sc: &Value,
        base: &Value,
        path: &mut Vec<String>,
        visiting: &mut BTreeSet<usize>,
        fields: &mut Discriminators,
    ) {
        let key = sc as *const Value as usize;
        if !visiting.insert(key) {
            return;
        }
        if !path.is_empty() {
            if let Some(constant) = sc.get("const") {
                fields.entry(path.clone()).or_default().push(constant.clone());
            }
            if let [constant] = list(&sc["enum"]) {
                fields.entry(path.clone()).or_default().push(constant.clone());
            }
        }
        if let Some(reference) = sc["$ref"].as_str() {
            let (uri, fragment) = reference.split_once('#').unwrap_or((reference, ""));
            let doc = if uri.is_empty() { Some(base) } else { self.docs.get(uri) };
            let target = doc.and_then(|doc| {
                let target = if fragment.is_empty() { Some(doc) } else { doc.pointer(fragment) }?;
                Some((target, doc))
            });
            if let Some((target, doc)) = target {
                self.discriminators(target, doc, path, visiting, fields);
            }
        }
        for (name, sub) in entries(&sc["properties"]) {
            path.push(name.clone());
            self.discriminators(sub, base, path, visiting, fields);
            path.pop();
        }
        for sub in list(&sc["allOf"]) {
            self.discriminators(sub, base, path, visiting, fields);
        }
        visiting.remove(&key);
    }
    fn intended_alternative(&self, branches: &[Value], v: &Value, base: &Value) -> Option<usize> {
        let fields: Vec<_> = branches.iter().map(|sub| {
            let mut fields = Discriminators::new();
            self.discriminators(sub, base, &mut vec![], &mut BTreeSet::new(), &mut fields);
            fields
        }).collect();
        // A shared constant (such as schema) cannot distinguish alternatives.
        let paths: BTreeSet<_> = fields.iter().flat_map(|f| f.keys()).filter(|path| {
            let first = fields[0].get(*path);
            fields.len() == 1 || !fields.iter().all(|f| match (first, f.get(*path)) {
                (Some(a), Some(b)) => a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b)),
                (None, None) => true,
                _ => false,
            })
        }).collect();
        // Prefer op.name to a constant inside its data, e.g. op.value_type.kind.
        let depth = paths.iter().map(|p| p.len()).min()?;
        let mut candidates = fields.iter().enumerate().filter(|(_, fields)| {
            let mut matched = false;
            for path in paths.iter().filter(|p| p.len() == depth) {
                if let (Some(constants), Some(value)) = (
                    fields.get(*path), path.iter().try_fold(v, |v, name| v.get(name)),
                ) {
                    if constants.iter().any(|constant| !same(constant, value)) {
                        return false;
                    }
                    matched = true;
                }
            }
            matched
        });
        match (candidates.next(), candidates.next()) {
            (Some((index, _)), None) => Some(index),
            _ => None,
        }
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
            && (patterns.as_ref().is_some_and(|c| c.referenced_values)
                || v.as_object().is_some_and(|o| o.values().all(|v| !v.is_object() && !v.is_array())))
        {
            // A bare reference has exactly its target's rules. Sharing that
            // identity avoids retaining and checking the same value once per
            // reference site. References with sibling constraints stay distinct.
            let identity = if patterns.as_ref().is_some_and(|c| c.referenced_values)
                && sc.as_object().is_some_and(|o| o.len() == 1)
            {
                sc["$ref"].as_str().and_then(|reference| {
                    let (uri, fragment) = reference.split_once('#').unwrap_or((reference, ""));
                    let doc = if uri.is_empty() { Some(base) } else { self.docs.get(uri) }?;
                    let target = if fragment.is_empty() { Some(doc) } else { doc.pointer(fragment) }?;
                    Some((target, doc))
                })
            } else {
                None
            }.unwrap_or((sc, base));
            Some((
                (identity.0 as *const Value as usize, identity.1 as *const Value as usize),
                v.to_string(),
            ))
        } else {
            None
        };
        if let (Some(cache), Some((schema, value))) = (patterns.as_ref(), key.as_ref()) {
            if cache.valid_objects.get(schema).is_some_and(|values| values.contains(value))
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
            // A bare reference has no sibling rules to interpret. Prepared
            // checks have already resolved and checked its target above.
            if patterns.is_some() && sc.as_object().is_some_and(|o| o.len() == 1) {
                return;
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
                let intended = if count == 0 {
                    self.intended_alternative(list(&sc[key]), v, base)
                } else {
                    None
                };
                for (index, diagnostics) in results.into_iter().enumerate() {
                    e.extend(diagnostics.into_iter().filter(|d| {
                        intended == Some(index) || d.code == "C_PATTERN_INTERNAL"
                    }));
                }
                if (count == 0 && intended.is_none()) || (key == "oneOf" && count > 1) {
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

/// The reference checker's tables and constants as they stood when capc became the only checker (reference.json,
/// ticket 2685), which the mirrored unit tests compare their native tables with.
#[cfg(test)]
pub(crate) fn reference() -> Value {
    serde_json::from_str(include_str!("reference.json")).unwrap()
}
#[cfg(test)]
pub(crate) fn reference_table(name: &str) -> Value {
    let table = reference()["tables"][name].clone();
    assert!(!table.is_null(), "Missing reference table {name}");
    table
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    /// Goal 19: the subset's refusals no example document reaches (no shipped schema is `false`, and each shipped `not`
    /// sits in a oneOf or anyOf branch, whose failure is reported for the branch), and the loader's own, each named by
    /// its code.
    #[test]
    fn every_subset_refusal_is_named_by_its_code() {
        let codes = |sc: Value, value: Value| {
            Schemas::default().check(&sc, &value, "$", &sc, "").into_iter().map(|e| e.code).collect::<Vec<_>>()
        };
        assert_eq!(codes(json!({"properties": {"x": false}}), json!({"x": 1})), ["S_FORBIDDEN"]);
        assert_eq!(codes(json!({"not": {"required": ["a"]}}), json!({"a": 1})), ["S_NOT"]);
        let (mut schemas, mut errors) = (Schemas::default(), vec![]);
        schemas.add("none.json".into(), json!({"type": "object"}), &mut errors);
        schemas.add("one.json".into(), json!({"$id": "urn:scratch:1"}), &mut errors);
        schemas.add("two.json".into(), json!({"$id": "urn:scratch:1"}), &mut errors);
        let loaded: Vec<_> = errors.iter().map(|e| (e.code, e.message.as_str())).collect();
        assert_eq!(loaded, [("S_ID", "schema has no $id"), ("S_ID", "duplicate schema id")]);
    }

    #[test]
    fn prepared_patterns_keep_refusals_paths_and_changed_rules() {
        let mut schemas = Schemas::default();
        schemas.docs.insert("probe".into(), json!({"type":"object","properties":{"name":{"pattern":"^good$"}},"additionalProperties":false}));
        schemas.prepare_patterns();
        for _ in 0..3 {
            for value in [json!({"name":"good"}), json!({"name":"bad"}), json!({"extra":true})] {
                let sc = &schemas.docs["probe"];
                let plain = Schemas::default();
                let cached = schemas.check(sc, &value, "$.second", sc, "second");
                let expected = plain.check(sc, &value, "$.second", sc, "second");
                assert_eq!(cached.iter().map(Diagnostic::json).collect::<Vec<_>>(), expected.iter().map(Diagnostic::json).collect::<Vec<_>>());
            }
        }
        // A different rule at the same address must not reuse a prior success.
        schemas.docs.get_mut("probe").unwrap()["properties"]["name"]["pattern"] = json!("^other$");
        let sc = &schemas.docs["probe"];
        assert!(!schemas.check(sc, &json!({"name":"good"}), "$", sc, "").is_empty());
        assert!(schemas.check(sc, &json!({"name":"other"}), "$", sc, "").is_empty());
        schemas.docs.insert("refs".into(), json!({"$defs": {
            "good":{"pattern":"^good$"}, "bad":{"pattern":"^bad$"},
            "allow":{"$ref":"#/$defs/good"}, "deny":{"$ref":"#/$defs/bad"},
            "alias":{"$ref":"#/$defs/good"},
            "constrained":{"$ref":"#/$defs/good","minLength":5},
            "nested":{"type":"object","properties":{"value":{"$ref":"#/$defs/good"}}}
        }}));
        let checker = schemas.prepared_checker();
        for _ in 0..3 {
            for (pointer, value) in [("/$defs/allow", json!("good")), ("/$defs/deny", json!("good")),
                ("/$defs/alias", json!("good")), ("/$defs/constrained", json!("good")),
                ("/$defs/nested", json!({"value":"good"})), ("/$defs/nested", json!({"value":"bad"}))] {
                let base = &schemas.docs["refs"];
                let expected = Schemas::default().check(base.pointer(pointer).unwrap(), &value, "$", base, "");
                let cached = checker("refs", pointer, &value).unwrap();
                assert_eq!(cached.iter().map(Diagnostic::json).collect::<Vec<_>>(), expected.iter().map(Diagnostic::json).collect::<Vec<_>>());
            }
        }
    }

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
        // Bare references can stop after their target; siblings and unresolved
        // targets must still give every diagnostic at the current value's path.
        for reference in [
            json!({"$ref":"#/$defs/record"}),
            json!({"$ref":"#/$defs/record","required":["extra"]}),
            json!({"$ref":"#/$defs/missing"}),
            json!({"$ref":"urn:missing"}),
        ] {
            let sc = json!({"$defs":{"record":{"properties":{"field":{"pattern":"^bad$"}}}},"items":reference});
            for values in [records.clone(), json!([{"field":"good"},{"field":"good"}])] {
                let plain = schemas.check(&sc, &values, "$", &sc, "");
                let cached = schemas.check_image(&sc, &values);
                assert_eq!(cached.iter().map(Diagnostic::json).collect::<Vec<_>>(), plain.iter().map(Diagnostic::json).collect::<Vec<_>>());
            }
        }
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
        // An unknown document tag suggests the installed world document tags, nearest first (ticket 373).
        let unknown = schemas.structure(&serde_json::json!({"schema": "capsuleer/capsul@1"}), "doc");
        assert_eq!(unknown[0].code, "S_DOCUMENT");
        assert_eq!(unknown[0].nearest[0], "capsuleer/capsule@1");
        assert!(unknown[0].nearest.iter().all(|tag| document_types(&Adopted::new()).contains(tag)));
        // A misspelt op fails the shape and suggests the ops in force, at every place the schemas let an op sit: the
        // loaded catalogue's ops the schema allows, or in a core catalogue every op the schema allows ("mth" ranks
        // math, map, all among them, where this four-op catalogue has no map or all).
        let catalogue = BTreeSet::from(["compare", "clamp", "const", "math"]);
        let near = ["compare", "clamp", "const"];
        let core = ["math", "map", "all"];
        let capsule = serde_json::json!({"logic": {"op": {"name": "compar"}}});
        let traced = serde_json::json!({"trace": {"steps": [{"op": "compar"}]}});
        for (doc, at, expected) in [
            (serde_json::json!({"schema": "capsuleer/capsule@1", "logic": {"op": {"name": "compar"}}}), "doc.logic.op", near),
            (serde_json::json!({"schema": "capsuleer/capsule-type@1", "logic": {"op": "compar"}}), "doc.logic.op", near),
            (serde_json::json!({"schema": "capsuleer/package@1", "types": [{"logic": {"op": "compar"}}]}), "doc.types[0].logic.op", near),
            (serde_json::json!({"schema": "capsuleer/package@1", "capsules": [{}, capsule]}), "doc.capsules[1].logic.op", near),
            (serde_json::json!({"schema": "capsuleer/change-set@1", "put": [{"capsule": capsule}]}), "doc.put[0].capsule.logic.op", near),
            (serde_json::json!({"schema": "capsuleer/change-set@1", "types": [{"type": {"logic": {"op": "compar"}}}]}), "doc.types[0].type.logic.op", near),
            (serde_json::json!({"schema": "capsuleer/trace@1", "steps": [{"op": "compar"}]}), "doc.steps[0].op", near),
            // A capsule's trace field holds a recorded run, wherever the capsule sits.
            (serde_json::json!({"schema": "capsuleer/capsule@1", "trace": traced["trace"]}), "doc.trace.steps[0].op", near),
            (serde_json::json!({"schema": "capsuleer/change-set@1", "put": [{"capsule": traced}]}), "doc.put[0].capsule.trace.steps[0].op", near),
            (serde_json::json!({"schema": "capsuleer/package@1", "capsules": [traced]}), "doc.capsules[0].trace.steps[0].op", near),
            (serde_json::json!({"schema": "capsuleer/core@1", "capsules": [{"trace": {"steps": [{"op": "mth"}]}}]}), "doc.capsules[0].trace.steps[0].op", core),
            (serde_json::json!({"schema": "capsuleer/core@1", "types": [{"logic": {"op": "mth"}}]}), "doc.types[0].logic.op", core),
            (serde_json::json!({"schema": "capsuleer/core@1", "capsules": [{"logic": {"op": {"name": "mth"}}}]}), "doc.capsules[0].logic.op", core),
            (serde_json::json!({"schema": "capsuleer/core@1", "ops": [{"name": "mth"}]}), "doc.ops[0].name", core),
        ] {
            let mut errors = schemas.structure(&doc, "doc");
            schemas.suggest_ops(&doc, "doc", &catalogue, &mut errors);
            let op = errors.iter().find(|e| e.path == at || e.path == format!("{at}.name")).unwrap_or_else(|| panic!("{at}: {errors:?}"));
            assert_eq!(op.nearest, expected, "{at}");
            // It names the op it doesn't know (goal 11, REQ-0039), whichever shape code refused it.
            let name = if expected == core { "mth" } else { "compar" };
            assert_eq!(op.message, format!("unknown op {name}"), "{at}");
            assert!(["S_ALTERNATIVE", "S_ENUM"].contains(&op.code), "{at}: {}", op.code);
        }
        // An op the schema lists but this catalogue lacks keeps its branch's own reasons: it isn't unknown to the shape.
        let listed = serde_json::json!({"schema": "capsuleer/capsule@1", "logic": {"op": {"name": "map", "each": 5}}});
        let mut errors = schemas.structure(&listed, "doc");
        schemas.suggest_ops(&listed, "doc", &catalogue, &mut errors);
        assert!(!errors.is_empty() && errors.iter().all(|e| !e.message.starts_with("unknown op")), "{errors:?}");
        // Those are every place the installed world document schemas let an op sit, so a schema that gains one
        // fails here until it has a regression above.
        fn reach<'a>(schemas: &'a Schemas, sc: &'a Value, base: &'a Value, at: String, stack: &mut Vec<*const Value>, out: &mut BTreeSet<String>) {
            if !sc.is_object() || stack.contains(&(sc as *const Value)) {
                return;
            }
            stack.push(sc);
            if let Some(reference) = sc["$ref"].as_str() {
                let (uri, fragment) = reference.split_once('#').unwrap_or((reference, ""));
                if let Some(doc) = if uri.is_empty() { Some(base) } else { schemas.docs.get(uri) } {
                    if doc["$id"] == "urn:capsuleer:capsule:1" && ["/$defs/Op", "/$defs/OpName"].contains(&fragment) {
                        out.insert(at.clone());
                    } else if let Some(target) = if fragment.is_empty() { Some(doc) } else { doc.pointer(fragment) } {
                        reach(schemas, target, doc, at.clone(), stack, out);
                    }
                }
            }
            if let Some(item) = sc.get("items") {
                reach(schemas, item, base, format!("{at}[]"), stack, out);
            }
            for (k, sub) in entries(&sc["properties"]) {
                reach(schemas, sub, base, format!("{at}.{k}"), stack, out);
            }
            for (_, sub) in entries(&sc["patternProperties"]) {
                reach(schemas, sub, base, format!("{at}.*"), stack, out);
            }
            if sc["additionalProperties"].is_object() {
                reach(schemas, &sc["additionalProperties"], base, format!("{at}.*"), stack, out);
            }
            for key in ["allOf", "anyOf", "oneOf"] {
                for sub in list(&sc[key]) {
                    reach(schemas, sub, base, at.clone(), stack, out);
                }
            }
            stack.pop();
        }
        let mut found = BTreeSet::new();
        for tag in document_types(&Adopted::new()) {
            let doc = serde_json::json!({ "schema": tag });
            let schema = schemas.document_schema(&doc).unwrap_or_else(|| panic!("{tag} has an installed schema"));
            reach(&schemas, schema, schema, tag.to_string(), &mut vec![], &mut found);
        }
        assert_eq!(
            found,
            BTreeSet::from([
                "capsuleer/capsule@1.logic.op", "capsuleer/capsule@1.trace.steps[].op", "capsuleer/capsule-type@1.logic.op",
                "capsuleer/change-set@1.put[].capsule.logic.op", "capsuleer/change-set@1.put[].capsule.trace.steps[].op",
                "capsuleer/change-set@1.types[].type.logic.op", "capsuleer/core@1.capsules[].logic.op", "capsuleer/core@1.capsules[].trace.steps[].op",
                "capsuleer/core@1.ops[].name", "capsuleer/core@1.types[].logic.op",
                "capsuleer/held-revision@1.capsules[].logic.op", "capsuleer/held-revision@1.capsules[].trace.steps[].op",
                "capsuleer/package@1.capsules[].logic.op", "capsuleer/package@1.capsules[].trace.steps[].op",
                "capsuleer/package@1.types[].logic.op", "capsuleer/trace@1.steps[].op",
            ].map(String::from))
        );
        // A change set is one unit: a put whose capsule fails its shape leaves a sound envelope, a put without
        // replaces_revision doesn't.
        let mut change = serde_json::json!({"schema": "capsuleer/change-set@1", "id": "probe.edit",
            "made_by": {"kind": "person", "id": "probe"}, "intent": "Probe the envelope.", "base_world_revision": 0,
            "check_only": true, "put": [{"capsule": {"schema": "capsuleer/capsule@1"}, "replaces_revision": null}],
            "delete": [], "text": {}});
        assert!(!schemas.structure(&change, "change").is_empty());
        assert!(schemas.envelope_sound(&change, "change"));
        change["put"][0].as_object_mut().unwrap().remove("replaces_revision");
        assert!(!schemas.envelope_sound(&change, "change"));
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

    // trace: REQ-0037 TST-0022
    // Ticket 1584: an op-like oneOf whose branches are told apart by a `const` or single-value `enum` on `name` or
    // `kind`, one reached through a $ref as the value types' branches are, and one holding a nested discriminated oneOf.
    fn discriminated() -> Value {
        json!({
            "type": "object", "properties": {"op": {"$ref": "#/$defs/Op"}},
            "$defs": {
                "Op": {"oneOf": [
                    {"type": "object", "additionalProperties": false, "required": ["name", "count"], "properties": {
                        "name": {"const": "loop"}, "count": {"type": "integer", "maximum": 5}, "of": {"$ref": "#/$defs/Of"}}},
                    {"type": "object", "additionalProperties": false, "required": ["name", "text"], "properties": {
                        "name": {"enum": ["log"]}, "text": {"type": "string", "pattern": "^[a-z]+$"}}},
                    {"$ref": "#/$defs/Use"}
                ]},
                "Use": {"type": "object", "additionalProperties": false, "required": ["kind"], "properties": {
                    "kind": {"const": "use"}, "max": {"type": "integer", "maximum": 2}}},
                "Of": {"oneOf": [
                    {"type": "object", "additionalProperties": false, "required": ["kind"], "properties": {
                        "kind": {"const": "int"}, "max": {"type": "integer", "maximum": 9}}},
                    {"type": "object", "additionalProperties": false, "required": ["kind"], "properties": {
                        "kind": {"const": "text"}, "max_bytes": {"type": "integer", "minimum": 1}}}
                ]}
            }
        })
    }
    fn found(errors: &[Diagnostic]) -> Vec<(&'static str, String, String)> {
        errors.iter().map(|d| (d.code, d.path.clone(), d.message.clone())).collect()
    }

    #[test]
    fn a_discriminated_oneof_miss_reports_its_branchs_own_reason() {
        let schemas = Schemas::default();
        let sc = discriminated();
        let branches = list(&sc["$defs"]["Op"]["oneOf"]);
        for (op, branch, want) in [
            (json!({"name": "loop", "count": 6}), 0, vec![("S_RANGE", "$.op.count")]),
            (json!({"name": "loop"}), 0, vec![("S_REQUIRED", "$.op")]),
            (json!({"name": "loop", "count": 1, "extra": true}), 0, vec![("S_FIELD", "$.op")]),
            (json!({"name": "loop", "count": 6, "extra": true}), 0, vec![("S_RANGE", "$.op.count"), ("S_FIELD", "$.op")]),
            (json!({"name": "log", "text": "Not a key"}), 1, vec![("S_PATTERN", "$.op.text")]),
            (json!({"kind": "use", "max": 3}), 2, vec![("S_RANGE", "$.op.max")]),
            // The chosen branch's own nested oneOf picks its branch too: the reason is the innermost one.
            (json!({"name": "loop", "count": 1, "of": {"kind": "int", "max": 10}}), 0, vec![("S_RANGE", "$.op.of.max")]),
        ] {
            let doc = json!({"op": op});
            for errors in [schemas.check(&sc, &doc, "$", &sc, "sample"), schemas.check_image(&sc, &doc)] {
                let codes: Vec<_> = errors.iter().map(|d| (d.code, d.path.as_str())).collect();
                assert_eq!(codes, want, "{doc}: the intended branch's refusals, not S_ALTERNATIVE");
                // Code, path and reason are exactly the branch's own, as if the value were checked against it alone.
                let own = schemas.check(&branches[branch], &doc["op"], "$.op", &sc, "sample");
                assert_eq!(found(&errors), found(&own), "{doc}");
            }
            assert!(schemas.check(&sc, &doc, "$", &sc, "sample").iter().all(|d| d.capsule == "sample" && d.phase == Phase::Schema));
        }
        let errors = schemas.check(&sc, &json!({"op": {"name": "loop", "count": 6}}), "$", &sc, "");
        assert!(errors[0].message.contains('5'), "the range reason names its bound: {:?}", errors[0].message);
    }

    #[test]
    fn an_undiscriminated_oneof_miss_stays_s_alternative() {
        let schemas = Schemas::default();
        let sc = discriminated();
        let twins = json!({"properties": {"op": {"oneOf": [
            {"type": "object", "additionalProperties": false, "required": ["name", "a"], "properties": {"name": {"const": "twin"}, "a": {}}},
            {"type": "object", "additionalProperties": false, "required": ["name", "b"], "properties": {"name": {"const": "twin"}, "b": {}}}
        ]}}});
        let plain = json!({"properties": {"op": {"oneOf": [{"type": "string", "maxLength": 2}, {"type": "integer", "maximum": 5}]}}});
        for (sc, op) in [
            // No branch's discriminator matches: an unknown name, none at all, or not an object.
            (&sc, json!({"name": "spin", "count": 6})),
            (&sc, json!({"count": 6})),
            (&sc, json!(7)),
            (&sc, json!({"name": 7, "count": 6})),
            // More than one branch's discriminator matches.
            (&twins, json!({"name": "twin"})),
            // The branches have no discriminator.
            (&plain, json!("abc")),
            (&plain, json!(6)),
        ] {
            let doc = json!({"op": op});
            for errors in [schemas.check(sc, &doc, "$", sc, ""), schemas.check_image(sc, &doc)] {
                let codes: Vec<_> = errors.iter().map(|d| (d.code, d.path.as_str(), d.message.as_str())).collect();
                assert_eq!(codes, [("S_ALTERNATIVE", "$.op", "matches 0 of oneOf")], "{doc}");
            }
        }
    }

    #[test]
    fn a_double_oneof_match_stays_s_alternative() {
        let schemas = Schemas::default();
        for (sc, good, double) in [
            // Two branches the value's discriminator names, both satisfied.
            (
                json!({"oneOf": [{"type": "object", "properties": {"name": {"const": "x"}}}, {"type": "object", "properties": {"name": {"enum": ["x"]}, "n": {"maximum": 1}}}]}),
                json!({"name": "x", "n": 2}),
                json!({"name": "x", "n": 1}),
            ),
            // A discriminated branch and an open one, both satisfied.
            (
                json!({"oneOf": [{"type": "object", "required": ["name"], "properties": {"name": {"const": "x"}}}, {"type": "object", "required": ["n"]}]}),
                json!({"name": "x"}),
                json!({"name": "x", "n": 1}),
            ),
        ] {
            assert!(schemas.check(&sc, &good, "$", &sc, "").is_empty(), "{good} matches one branch");
            for errors in [schemas.check(&sc, &double, "$", &sc, ""), schemas.check_image(&sc, &double)] {
                let codes: Vec<_> = errors.iter().map(|d| (d.code, d.path.as_str(), d.message.as_str())).collect();
                assert_eq!(codes, [("S_ALTERNATIVE", "$", "matches 2 of oneOf")], "{double}");
            }
        }
    }

    #[test]
    fn alternative_discriminators_follow_nested_properties_and_references() {
        let mut schemas = Schemas::default();
        schemas.docs.insert("urn:tags".into(), json!({"$defs": {"Name": {"enum": [1]}}}));
        for key in ["oneOf", "anyOf"] {
            let sc = json!({
                "$defs": {"Shape": {"type": "object"}},
                key: [
                    {"$ref": "#/$defs/Shape", "properties": {"schema": {"const": "demo"}}, "allOf": [{"properties": {"op": {"properties": {
                        "name": {"$ref": "urn:tags#/$defs/Name"}, "count": {"maximum": 5}
                    }}}}]},
                    {"properties": {"schema": {"const": "demo"}, "op": {"properties": {"name": {"const": 2}, "count": {"maximum": 5}}}}}
                ]
            });
            for spelling in ["1", "1.0", "1e0"] {
                let name: Value = serde_json::from_str(spelling).unwrap();
                let doc = json!({"schema": "demo", "op": {"name": name, "count": 6}});
                for errors in [schemas.check(&sc, &doc, "$", &sc, ""), schemas.check_image(&sc, &doc)] {
                    assert_eq!(found(&errors), [("S_RANGE", "$.op.count".into(), "outside maximum 5".into())]);
                }
            }
            assert!(schemas.check_image(&sc, &json!({"op": {"name": 1, "count": 5}})).is_empty());
            let missing = schemas.check_image(&sc, &json!({"op": {"count": 6}}));
            assert_eq!(found(&missing), [("S_ALTERNATIVE", "$".into(), format!("matches 0 of {key}"))]);
        }
    }

    #[test]
    fn alternative_selection_preserves_ambiguity_and_internal_errors() {
        let schemas = Schemas::default();
        for key in ["oneOf", "anyOf"] {
            let single = json!({key: [{"properties": {"name": {"const": "loop"}, "count": {"maximum": 5}}}]});
            assert_eq!(found(&schemas.check_image(&single, &json!({"name": "loop", "count": 6}))),
                [("S_RANGE", "$.count".into(), "outside maximum 5".into())]);
            for branches in [
                // A matching name cannot override a conflicting kind.
                json!([
                    {"properties": {"name": {"const": "loop"}, "kind": {"const": "use"}, "count": {"maximum": 5}}},
                    {"properties": {"name": {"const": "log"}}}
                ]),
                // A multi-value enum does not identify a single intended branch.
                json!([
                    {"properties": {"name": {"enum": ["loop", "log"]}, "count": {"maximum": 5}}},
                    {"properties": {"name": {"const": "use"}}}
                ]),
                // Data's kind must not select an op whose name is unknown.
                json!([
                    {"properties": {"name": {"enum": ["use", "log"]}, "value_type": {"properties": {"kind": {"const": "list"}}}}},
                    {"properties": {"name": {"const": "use"}}}
                ]),
            ] {
                let sc = json!({key: branches});
                let doc = json!({"name": "loop", "kind": "other", "count": 6, "value_type": {"kind": "list"}});
                assert_eq!(found(&schemas.check_image(&sc, &doc)),
                    [("S_ALTERNATIVE", "$".into(), format!("matches 0 of {key}"))]);
            }
            let sc = json!({key: [
                {"properties": {"name": {"const": "loop"}, "count": {"maximum": 5}}},
                {"properties": {"name": {"const": "log"}, "text": {"pattern": r"\p{Letter}"}}}
            ]});
            let doc = json!({"name": "loop", "count": 6, "text": "x"});
            for errors in [schemas.check(&sc, &doc, "$", &sc, ""), schemas.check_image(&sc, &doc)] {
                assert_eq!(errors.iter().map(|d| (d.code, d.path.as_str())).collect::<Vec<_>>(),
                    [("S_RANGE", "$.count"), ("C_PATTERN_INTERNAL", "$.text")]);
            }
        }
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

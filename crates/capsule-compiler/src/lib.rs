// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0024 REQ-0044 REQ-0045 REQ-0046 ARC-0009 ARC-0021 IMP-0007 IMP-0025
// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014
//! Native checks for every rule of a world (each the retired validate.mjs made), through confidentiality; a world
//! passing them all is accepted.
// trace: TST-0007 BRN-0022 BRN-0024 BRN-0028
mod pattern;
// trace: ARC-0014 IMP-0010 REQ-0025 BRN-0023 BRN-0039
#[macro_use]
mod checkpoint;
pub use checkpoint::{check_document_names, migrate_own_values, migrated_value, step_list, CatalogueRevision, StateBinding};
// trace: ARC-0011 IMP-0009 REQ-0023
// trace: IMP-0008 REQ-0025 REQ-0026
// trace: IMP-0022 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051
mod resolve;
mod schema;
mod canonical;
mod tzdata;
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0034 ARC-0015 IMP-0020
pub mod manual;
// The native schema checker, shared with the runtime for the structured values a host gives it.
pub use schema::{Schemas, DOCUMENT_TYPES};
pub use resolve::capsule_references;
/// The SHA-256, in lowercase hex, of a value's canonical JSON: shared with the runtime, which fingerprints a capsule's
/// resolved state with it (goal 15, decision capsule_signals).
pub fn canonical_digest(v: &serde_json::Value) -> String {
    canonical::sha256(canonical::json(v).as_bytes())
}
/// The SHA-256, in lowercase hex, of a file's bytes: the hash a file's content is kept and read by (goal 28e).
pub fn content_hash(bytes: &[u8]) -> String {
    canonical::sha256(bytes)
}
use serde_json::{json, Value};
use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};
pub(crate) fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
/// JSON integers follow JavaScript Number semantics, independent of their source spelling.
pub(crate) fn integer(v: &Value) -> Option<f64> {
    v.as_f64().filter(|n| n.is_finite() && n.fract() == 0.0)
}
pub(crate) fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
pub(crate) fn entries(v: &Value) -> impl Iterator<Item = (&String, &Value)> {
    v.as_object().into_iter().flat_map(|m| m.iter())
}
/// Every setting-catalogue migration shipped beside the catalogue (catalogue/setting-migration-<version>.json under the
/// schemas root), in version order. A world at catalogue version N needs each step's migration up to N, so each release
/// adds one and every baseline loads them all from here (capsuleer-schemas/README.md, "Adding a setting catalogue
/// release").
pub fn setting_migrations(root: &Path) -> Vec<PathBuf> {
    let mut found: Vec<(u64, PathBuf)> = json_files(&root.join("catalogue")).into_iter().filter_map(|p| {
        let name = p.file_name()?.to_str()?;
        let version = name.strip_prefix("setting-migration-")?.strip_suffix(".json")?.parse().ok()?;
        Some((version, p))
    }).collect();
    found.sort();
    found.into_iter().map(|(_, p)| p).collect()
}
pub(crate) fn json_files(path: &Path) -> Vec<PathBuf> {
    let mut files: Vec<_> = fs::read_dir(path)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|x| x.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    files.sort();
    files
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Phase {
    Parse,
    Schema,
    Resolve,
    Types,
    Logic,
    Text,
    Family,
    Catalogue,
    Policy,
    Acceptance,
    Confidentiality,
    Emit,
}
impl Phase {
    pub fn name(self) -> &'static str {
        match self {
            Self::Parse => "parse",
            Self::Schema => "schema",
            Self::Resolve => "resolve",
            Self::Types => "types",
            Self::Logic => "logic",
            Self::Text => "text",
            Self::Family => "family",
            Self::Catalogue => "catalogue",
            Self::Policy => "policy",
            Self::Acceptance => "acceptance",
            Self::Confidentiality => "confidentiality",
            Self::Emit => "emit",
        }
    }
}
#[derive(Clone, Debug)]
pub struct Diagnostic {
    pub phase: Phase,
    pub code: &'static str,
    pub capsule: String,
    pub path: String,
    pub message: String,
    pub fix: String,
    pub nearest: Vec<String>,
}
impl Diagnostic {
    pub fn new(
        phase: Phase,
        code: &'static str,
        capsule: &str,
        path: &str,
        message: impl Into<String>,
    ) -> Self {
        Self {
            phase,
            code,
            capsule: capsule.into(),
            path: path.into(),
            message: message.into(),
            fix: "Correct the named field to satisfy the schema and catalogue.".into(),
            nearest: vec![],
        }
    }
    pub fn json(&self) -> Value {
        json!({"phase":self.phase.name(),"code":self.code,"capsule":self.capsule,"path":self.path,"message":self.message,"fix":self.fix,"nearest":self.nearest})
    }
}
#[derive(Debug)]
pub struct Report {
    pub refusals: Vec<Diagnostic>,
    pub skipped: Vec<&'static str>,
    pub documents: usize,
}
impl Report {
    pub fn accepted(&self) -> bool {
        self.refusals.is_empty()
    }
}
pub struct Options {
    pub root: PathBuf,
    pub inputs: Vec<PathBuf>,
    pub world_revision: u64,
    pub corpus_entry: Option<PathBuf>,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            root: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas"),
            inputs: vec![],
            world_revision: 0,
            corpus_entry: None,
        }
    }
}
/// A report for checking that stopped at the first refusing phase; every later phase is unchecked.
fn stop(errors: Vec<Diagnostic>, documents: usize) -> Report {
    let phase = errors.iter().map(|d| d.phase).min();
    stop_after(errors, documents, phase)
}
/// A report whose phases after `last` went unchecked (none when `last` is None).
fn stop_after(errors: Vec<Diagnostic>, documents: usize, phase: Option<Phase>) -> Report {
    Report {
        skipped: [
            Phase::Schema,
            Phase::Resolve,
            Phase::Types,
            Phase::Logic,
            Phase::Text,
            Phase::Family,
            Phase::Catalogue,
            Phase::Policy,
            Phase::Acceptance,
            Phase::Confidentiality,
            Phase::Emit,
        ]
        .into_iter()
        .filter(|p| phase.is_some_and(|f| *p > f))
        .map(Phase::name)
        .collect(),
        refusals: errors,
        documents,
    }
}
// Scan a complete JSON number; malformed numeric tokens remain ordinary syntax failures.
fn json_number_end(bytes: &[u8], start: usize) -> Option<usize> {
    let mut end = start;
    if bytes.get(end) == Some(&b'-') {
        end += 1;
    }
    match bytes.get(end)? {
        b'0' => end += 1,
        b'1'..=b'9' => {
            while bytes.get(end).is_some_and(u8::is_ascii_digit) {
                end += 1;
            }
        }
        _ => return None,
    }
    if bytes.get(end) == Some(&b'.') {
        end += 1;
        let digits = end;
        while bytes.get(end).is_some_and(u8::is_ascii_digit) {
            end += 1;
        }
        if end == digits {
            return None;
        }
    }
    if matches!(bytes.get(end), Some(b'e' | b'E')) {
        end += 1;
        if matches!(bytes.get(end), Some(b'+' | b'-')) {
            end += 1;
        }
        let digits = end;
        while bytes.get(end).is_some_and(u8::is_ascii_digit) {
            end += 1;
        }
        if end == digits {
            return None;
        }
    }
    (end == bytes.len()
        || matches!(
            bytes[end],
            b' ' | b'\t' | b'\r' | b'\n' | b',' | b']' | b'}'
        ))
    .then_some(end)
}
// Apply the shared parse contract before serde_json's own syntax checks and recursion limit.
fn parse_json(bytes: &[u8], path: &str) -> Result<Value, Diagnostic> {
    let _profile = Profile::new("parse");
    let refuse =
        |code: &'static str, message: &str| Diagnostic::new(Phase::Parse, code, "", path, message);
    let hex = |at: usize| -> Option<u16> {
        let digits = bytes.get(at..at + 4)?;
        if !digits.iter().all(u8::is_ascii_hexdigit) {
            return None;
        }
        u16::from_str_radix(std::str::from_utf8(digits).ok()?, 16).ok()
    };
    let (mut depth, mut string, mut i) = (0usize, false, 0usize);
    while i < bytes.len() {
        let c = bytes[i];
        if string {
            if c == b'"' {
                string = false;
            } else if c == b'\\' {
                if bytes.get(i + 1) == Some(&b'u') {
                    if let Some(unit) = hex(i + 2) {
                        if (0xD800..=0xDBFF).contains(&unit) {
                            let low = if bytes.get(i + 6..i + 8) == Some(b"\\u") {
                                hex(i + 8)
                            } else {
                                None
                            };
                            if !low.is_some_and(|n| (0xDC00..=0xDFFF).contains(&n)) {
                                return Err(refuse(
                                    "P_JSON_SURROGATE",
                                    "unpaired UTF-16 surrogate escape",
                                ));
                            }
                            i += 6;
                        } else if (0xDC00..=0xDFFF).contains(&unit) {
                            return Err(refuse(
                                "P_JSON_SURROGATE",
                                "unpaired UTF-16 surrogate escape",
                            ));
                        }
                        i += 4;
                    }
                }
                i += 1;
            }
        } else if c == b'"' {
            string = true;
        } else if c == b'{' || c == b'[' {
            depth += 1;
            if depth > 64 {
                return Err(refuse(
                    "P_JSON_DEPTH",
                    "JSON nesting exceeds 64 container levels",
                ));
            }
        } else if c == b'}' || c == b']' {
            depth = depth.saturating_sub(1);
        } else if (c == b'-' || c.is_ascii_digit())
            && (i == 0
                || matches!(
                    bytes[i - 1],
                    b' ' | b'\t' | b'\r' | b'\n' | b'[' | b':' | b','
                ))
        {
            if let Some(end) = json_number_end(bytes, i) {
                let number = std::str::from_utf8(&bytes[i..end])
                    .unwrap()
                    .parse::<f64>()
                    .unwrap();
                if !number.is_finite() {
                    return Err(refuse(
                        "P_JSON_NUMBER_RANGE",
                        "JSON number exceeds finite double range",
                    ));
                }
                i = end - 1;
            }
        }
        i += 1;
    }
    serde_json::from_slice(bytes).map_err(|e| refuse("P_JSON", &e.to_string()))
}
#[cfg(test)]
mod parse_tests {
    use super::*;
    #[test]
    fn finite_double_number_range() {
        for number in [
            "1e400",
            "-1e400",
            "1e309",
            "1.7976931348623159e308",
            "-1.7976931348623159e308",
            "9".repeat(400).as_str(),
        ] {
            for input in [
                number.to_string(),
                format!(r#"{{"value":[{number}]}}"#),
                format!(r#"{{"value":{number},"value":0}}"#),
            ] {
                let error = parse_json(input.as_bytes(), "$").unwrap_err();
                assert_eq!(error.phase, Phase::Parse);
                assert_eq!(error.code, "P_JSON_NUMBER_RANGE");
                assert_eq!(error.message, "JSON number exceeds finite double range");
            }
        }
        for number in [
            "1.7976931348623157e308",
            "1.7976931348623158e308",
            "-1.7976931348623158e308",
            "1e-400",
            "-1e-400",
            "5e-324",
            "0e400",
            "-0",
        ] {
            let parsed = parse_json(number.as_bytes(), "$").unwrap();
            assert_eq!(
                parsed.as_f64().unwrap().to_bits(),
                number.parse::<f64>().unwrap().to_bits(),
                "{number}"
            );
        }
        assert!(parse_json(br#"{"1e400":"-1e400","escaped":"\"1e309\""}"#, "$").is_ok());
        for malformed in ["01e400", "1e400oops", "1.e400", "--1e400", "1e+", "+1e400"] {
            assert_eq!(
                parse_json(malformed.as_bytes(), "$").unwrap_err().code,
                "P_JSON",
                "{malformed}"
            );
        }
    }
}
fn read_json(path: &Path) -> Result<Value, Diagnostic> {
    let label = path.display().to_string();
    let bytes = fs::read(path)
        .map_err(|e| Diagnostic::new(Phase::Parse, "P_JSON", "", &label, e.to_string()))?;
    parse_json(&bytes, &label)
}
pub fn check(options: &Options) -> Report {
    Session::new(options).check(&options.inputs, options.world_revision)
}

// trace: ARC-0014 IMP-0010 BRN-0023 BRN-0039
// Native-only, opt-in phase measurements; no clock or environment access in Wasm.
struct Profile {
    #[cfg(not(target_arch = "wasm32"))]
    start: Option<std::time::Instant>,
    #[cfg(not(target_arch = "wasm32"))]
    name: &'static str,
}
impl Profile {
    fn new(name: &'static str) -> Self {
        #[cfg(not(target_arch = "wasm32"))]
        { Self { start: std::env::var_os("CAPC_PROFILE").map(|_| std::time::Instant::now()), name } }
        #[cfg(target_arch = "wasm32")]
        { let _ = name; Self {} }
    }
}
impl Drop for Profile {
    fn drop(&mut self) {
        #[cfg(not(target_arch = "wasm32"))]
        if let Some(start) = self.start {
            eprintln!("capc-profile\t{}\t{:.9}", self.name, start.elapsed().as_secs_f64());
        }
    }
}
fn profiled<T>(name: &'static str, run: impl FnOnce() -> T) -> T {
    let _profile = Profile::new(name);
    run()
}

/// Emit only after the complete checker accepts. The image includes its source map.
pub fn emit(options: &Options) -> Result<Vec<u8>, Report> {
    Session::new(options).emit(&options.inputs, options.world_revision)
}

/// An emitted image as a committed file holds it (app/cas-image.json, app/demo-image.json): the same canonical JSON,
/// with the objects of its first three levels written one entry per line (the image's sections, each capsule, program
/// and locale, and each text key), so tickets that change different capsules or text keys merge cleanly in Git. Every
/// deeper value stays canonical on its entry's line, so the file is about 1% larger than the canonical image.
pub fn image_file(bytes: &[u8]) -> Result<Vec<u8>, String> {
    fn write(value: &serde_json::Value, depth: usize, out: &mut String) {
        match value {
            serde_json::Value::Object(map) if depth < 3 && !map.is_empty() => {
                out.push_str("{\n");
                for (index, (key, entry)) in map.iter().enumerate() {
                    if index > 0 { out.push_str(",\n") }
                    out.push_str(&" ".repeat(depth + 1));
                    out.push_str(&canonical::json(&serde_json::Value::String(key.clone())));
                    out.push_str(": ");
                    write(entry, depth + 1, out);
                }
                out.push('\n');
                out.push_str(&" ".repeat(depth));
                out.push('}');
            }
            _ => out.push_str(&canonical::json(value)),
        }
    }
    let value: serde_json::Value = serde_json::from_slice(bytes).map_err(|error| format!("an image is JSON: {error}"))?;
    let mut out = String::new();
    write(&value, 0, &mut out);
    out.push('\n');
    Ok(out.into_bytes())
}

#[cfg(test)]
mod image_file_tests {
    use serde_json::json;

    #[test]
    fn each_capsule_and_text_key_takes_a_line_and_the_value_is_unchanged() {
        let image = json!({"capsules": {"a": {"ports": [{"name": "x"}]}, "b": {}}, "format_version": 1,
            "text": {"en-GB": {"k.one": {"text": "One"}, "k.two": {"text": "Two"}}}});
        let file = String::from_utf8(super::image_file(super::canonical::json(&image).as_bytes()).unwrap()).unwrap();
        assert_eq!(serde_json::from_str::<serde_json::Value>(&file).unwrap(), image);
        assert!(file.ends_with("}\n"));
        // Below the third level a value stays canonical on its entry's line.
        assert!(file.lines().any(|line| line == "  \"a\": {" ));
        assert!(file.lines().any(|line| line == "   \"ports\": [{\"name\":\"x\"}]"));
        assert!(file.lines().any(|line| line == "   \"k.one\": {\"text\":\"One\"},"));
        assert!(file.lines().any(|line| line == "   \"k.two\": {\"text\":\"Two\"}"));
        assert!(file.lines().any(|line| line == "  \"b\": {}"));
        assert!(super::image_file(b"not json").is_err());
    }
}

// trace: BRN-0017 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0050 ARC-0023 IMP-0028
/// The capability matrix's four files as canonical JSON, with the contract errors that fail it and how many discovery
/// gaps it reports (capsuleer-schemas/matrix).
pub struct Matrix {
    pub files: Vec<(&'static str, String)>,
    pub contract_errors: Vec<String>,
    pub discovery_gaps: usize,
}
impl Matrix {
    /// Why a matrix directory isn't this matrix: a JSON file that isn't one of its files, or one of its files missing
    /// or different, each named.
    pub fn differences(&self, directory: &Path) -> Vec<String> {
        let mut errors = vec![];
        for path in json_files(directory) {
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if !self.files.iter().any(|(file, _)| *file == name) {
                errors.push(format!("unexpected matrix file: {name}"));
            }
        }
        for (name, text) in &self.files {
            if fs::read(directory.join(name)).ok().as_deref() != Some(text.as_bytes()) {
                errors.push(format!("matrix differs: {name}; run capc matrix"));
            }
        }
        errors
    }
}
/// The capability matrix of the schemas root's baseline, generated only after the complete checker accepts it.
pub fn matrix(options: &Options) -> Result<Matrix, Report> {
    let root = &options.root;
    let mut sources: Vec<String> = ["catalogue/settings.json", "catalogue/setting-ledger.json", "catalogue/text.en-GB.json", "catalogue/core.json"]
        .map(String::from)
        .into();
    sources.extend(setting_migrations(root).iter().filter_map(|p| p.file_name()).map(|n| format!("catalogue/{}", n.to_string_lossy())));
    for folder in ["themes", "platform", "examples/valid", "schemas"] {
        sources.extend(json_files(&root.join(folder)).iter().filter_map(|p| p.file_name()).map(|n| format!("{folder}/{}", n.to_string_lossy())));
    }
    sources.sort_by(|a, b| canonical::text_order(a, b));
    Session::new(options).matrix(sources)
}

/// The documents every world holds, in the order a session reads them: the catalogue files with the shipped migrations,
/// the themes, the platform's own capsules, then the valid examples (or all but the corpus entry, which comes last).
pub fn baseline_paths(options: &Options) -> Vec<PathBuf> {
    let mut paths = vec![
        options.root.join("catalogue/settings.json"),
        options.root.join("catalogue/setting-ledger.json"),
        options.root.join("catalogue/text.en-GB.json"),
        options.root.join("catalogue/core.json"),
    ];
    paths.extend(setting_migrations(&options.root));
    paths.extend(json_files(&options.root.join("themes")));
    // The platform's own capsules (the About and Help dialogs, BRN-0124), which every world holds, as the store's
    // embedded baseline does (crates/capsule-store/build.rs).
    paths.extend(json_files(&options.root.join("platform")));
    let valid = json_files(&options.root.join("examples/valid"));
    let selected = options
        .corpus_entry
        .as_ref()
        .and_then(|p| p.canonicalize().ok());
    for p in valid {
        if selected
            .as_ref()
            .is_none_or(|x| Some(x) != p.canonicalize().ok().as_ref())
        {
            paths.push(p)
        }
    }
    if let Some(p) = &options.corpus_entry {
        paths.push(p.clone())
    }
    paths
}
/// Check independent worlds against one immutable, parsed and schema-checked baseline.
/// Files and schemas are a snapshot for this batch; trial worlds never share mutations.
pub struct Session {
    schemas: schema::Schemas,
    documents: Vec<(String, Value)>,
    errors: Vec<Diagnostic>,
    checks_cache: resolve::CheckCache,
    owner: std::sync::Arc<()>,
    schema_index: Value,
}
/// An accepted, saving trial bound to the exact session generation that checked it.
/// Its private state cannot be constructed by a caller or used after another advance.
pub struct AcceptedChange {
    owner: std::sync::Arc<()>,
    trial: resolve::Accepted,
    document: (String, Value),
}
impl AcceptedChange {
    /// The held revisions saving this change writes (decision use_revision_latest), each a held-revision document under
    /// its source name, and the source names of the held-revision documents it removes. A store writes and removes
    /// the same documents, as Session::advance does.
    pub fn held_revisions(&self) -> (&[(String, Value)], &[String]) { self.trial.holds() }
}
/// A document read with the compiler's JSON checks, under the name its refusals use, or why it couldn't be.
type Parsed = Result<(String, Value), Diagnostic>;
fn parsed(name: &str, text: &str) -> Parsed {
    parse_json(text.as_bytes(), name).map(|v| (name.to_string(), v))
}
fn read_all(paths: &[PathBuf]) -> Vec<Parsed> {
    paths.iter().map(|p| read_json(p).map(|v| (p.display().to_string(), v))).collect()
}
impl Session {
    pub fn emit(&mut self, inputs: &[PathBuf], revision: u64) -> Result<Vec<u8>, Report> {
        self.emit_parsed(read_all(inputs), revision)
    }
    /// As emit, with each input given as (name, JSON text) instead of a path, for a host without a file system.
    pub fn emit_documents(&mut self, inputs: &[(&str, &str)], revision: u64) -> Result<Vec<u8>, Report> {
        self.emit_parsed(inputs.iter().map(|(name, text)| parsed(name, text)).collect(), revision)
    }
    fn emit_parsed(&mut self, inputs: Vec<Parsed>, revision: u64) -> Result<Vec<u8>, Report> {
        self.checks_cache.capture_image(true);
        let report = self.check_parsed(inputs, revision);
        self.checks_cache.capture_image(false);
        if !report.accepted() { return Err(report); }
        self.checks_cache.image(&self.schemas).map_err(|errors| stop(errors, report.documents))
    }
    /// The capability matrix of this session's baseline, after the complete checker accepts it; `sources` are the
    /// files it was read from, relative to the schemas root, as report.json lists them.
    pub fn matrix(&mut self, sources: Vec<String>) -> Result<Matrix, Report> {
        self.checks_cache.capture_image(true);
        let report = self.check_parsed(vec![], 0);
        self.checks_cache.capture_image(false);
        if !report.accepted() {
            return Err(report);
        }
        resolve::matrix(&mut self.checks_cache, &self.schemas, sources).map_err(|errors| stop(errors, report.documents))
    }
    /// A renderer's props against an input contract (one of schemas/renderer-contracts.json's, or a table in its
    /// format), by the check every capsule's content.props takes: each refusal's message is `renderer: unknown prop
    /// name`, `renderer: missing required prop name` or `renderer.name: why the value doesn't fit`.
    pub fn renderer_props(&self, renderer: &str, contract: &Value, props: &Value) -> Vec<Diagnostic> {
        resolve::renderer_props(&self.schemas, renderer, contract, props)
    }
    /// As new, from documents instead of a schemas root, for a host without a file system (the compiler in
    /// WebAssembly): the schema set as (file name, JSON text), schemas/index.json's text, and the baseline documents as
    /// (name, JSON text) in the order new reads them - the catalogue files with the shipped migration, the themes, then
    /// the valid examples.
    pub fn from_documents(schemas: &[(&str, &str)], index: &str, baseline: &[(&str, &str)]) -> Self {
        let mut errors = vec![];
        let schemas = schema::Schemas::from_documents(schemas, &mut errors);
        let documents = baseline.iter().map(|(name, text)| parsed(name, text)).collect();
        Self::assemble(schemas, documents, parse_json(index.as_bytes(), "schemas/index.json"), errors)
    }
    pub fn new(options: &Options) -> Self {
        Self::baseline(options, false)
    }
    /// Hold the supplied world documents alongside the installed baseline. Check it
    /// once before submitting change sets; inputs and schema data remain immutable.
    pub fn with_world(options: &Options) -> Self {
        Self::baseline(options, true)
    }
    fn baseline(options: &Options, hold_inputs: bool) -> Self {
        let mut errors = vec![];
        let schemas = schema::Schemas::load(&options.root, &mut errors);
        let mut paths = baseline_paths(options);
        if hold_inputs { paths.extend(options.inputs.iter().cloned()); }
        let index = read_json(&options.root.join("schemas/index.json"));
        Self::assemble(schemas, read_all(&paths), index, errors)
    }

    /// The shared start of new and from_documents: the baseline documents and the index, read, then checked.
    fn assemble(schemas: schema::Schemas, read: Vec<Parsed>, index: Result<Value, Diagnostic>, mut errors: Vec<Diagnostic>) -> Self {
        if let Err(error) = check_document_names(read.iter().map(|document| match document {
            Ok((name, _)) => name.as_str(), Err(error) => error.path.as_str(),
        })) { errors.push(error); }
        let mut documents = vec![];
        for document in read {
            match document {
                Ok(d) => documents.push(d),
                Err(e) => errors.push(e),
            }
        }
        let index = match index {
            Ok(v) => Some(v),
            Err(e) => {
                errors.push(e);
                None
            }
        };
        if !errors.iter().any(|e| e.phase == Phase::Parse) {
            if let Some(index) = &index {
                errors.extend(schemas.index(index, "schemas/index.json"));
            }
            let ops = catalogue_ops(documents.iter());
            for (path, doc) in &documents {
                let mut shape = schemas.structure(doc, path);
                schemas.suggest_ops(doc, path, &ops, &mut shape);
                errors.extend(shape);
            }
        }
        Self {
            schemas,
            documents,
            errors,
            checks_cache: resolve::CheckCache::default(),
            owner: std::sync::Arc::new(()),
            schema_index: index.unwrap_or(Value::Null),
        }
    }
    pub fn check(&mut self, inputs: &[PathBuf], revision: u64) -> Report {
        self.check_parsed(read_all(inputs), revision)
    }
    /// As check, with each input given as (name, JSON text) instead of a path, for a host without a file system.
    pub fn check_documents(&mut self, inputs: &[(&str, &str)], revision: u64) -> Report {
        self.check_parsed(inputs.iter().map(|(name, text)| parsed(name, text)).collect(), revision)
    }
    /// Independent full trial checking for equivalence tests and after-commit audits.
    pub fn check_full_documents(&mut self, inputs: &[(&str, &str)], revision: u64) -> Report {
        self.checks_cache.full = true;
        let result = self.check_documents(inputs, revision);
        self.checks_cache.full = false;
        result
    }
    /// How often each incremental world-wide path was taken in this session, for tests and profiling: `summary` (or
    /// `summary.refused`) when the held world was summarised; per trial `prose`, `units` or `full`; and per phase run
    /// by units, its name when its shortcut held or `<phase>.full` when it fell back.
    pub fn shortcuts(&self) -> std::collections::BTreeMap<String, usize> {
        self.checks_cache.shortcuts.iter().map(|(k, v)| (k.to_string(), *v)).collect()
    }
    pub fn check_full(&mut self, inputs: &[PathBuf], revision: u64) -> Report {
        self.checks_cache.full = true;
        let result = self.check(inputs, revision);
        self.checks_cache.full = false;
        result
    }
    fn check_parsed(&mut self, inputs: Vec<Parsed>, revision: u64) -> Report {
        let mut errors = self.errors.clone();
        let baseline_count = self.documents.len();
        let any_inputs = !inputs.is_empty();
        let mut extra = vec![];
        for input in inputs {
            match input {
                Ok(d) => extra.push(d),
                Err(e) => errors.push(e),
            }
        }
        // Both sets of parsed documents stay immutable; only the resolver's private worlds own trial changes.
        let documents: Vec<_> = self.documents.iter().chain(&extra).collect();
        let count = documents.len();
        if errors.iter().any(|e| e.phase == Phase::Parse) {
            errors.retain(|e| e.phase == Phase::Parse);
            return stop(errors, count);
        }
        // A change set whose envelope is sound is checked as one unit even when a put's capsule fails its shape: the
        // shape is refused and the sound puts still go through every later check (the retired validate.mjs's
        // checkChangeSet). A malformed envelope, or any other document that fails its shape, stops here.
        let mut fatal = !errors.is_empty();
        let ops = catalogue_ops(documents.iter().copied());
        for (path, doc) in &documents[baseline_count..] {
            let mut shape = self.schemas.structure(doc, path);
            self.schemas.suggest_ops(doc, path, &ops, &mut shape);
            fatal |= !shape.is_empty()
                && !(s(&doc["schema"]) == "capsuleer/change-set@1" && self.schemas.envelope_sound(doc, path));
            errors.extend(shape);
        }
        if fatal {
            return stop(errors, count);
        }
        errors.extend(resolve::check(
            &documents,
            baseline_count,
            any_inputs,
            errors.is_empty(),
            revision,
            &self.schemas,
            &mut self.checks_cache,
        ));
        // Every phase ran up to the first semantic phase that refused, beside any put's shape refusals; a world none
        // of them refuses is accepted.
        let last = errors.iter().map(|d| d.phase).filter(|p| *p > Phase::Schema).max();
        stop_after(errors, count, last)
    }
}
/// Issue 985 (ARC-0007 revision 5): a world whose core names a limit on an output port, wider than the ports already
/// joined to it, with each joined document widened. The widened documents, each capsule widened with its widened body,
/// the checks made, and the last check: the widened world accepted, or the refusals nothing more could answer, with the
/// session that made it.
pub struct Widening {
    pub documents: Vec<(String, Value)>,
    pub widened: Vec<(String, Value)>,
    pub checks: usize,
    pub report: Report,
    pub session: Session,
}
/// How many times widen_documents checks and widens before it gives up: a raise moves one join, and a chain of joins
/// in the shipped worlds is a few long.
const WIDEN_ROUNDS: usize = 64;
/// Checks `documents` as a world (each in `session`, built from them every round) and, while it refuses a join that a
/// raise can answer (widen.rs plan), raises the narrower side's written type in place and checks again: the fixed point
/// of the compiler's own join check. A raise only moves a maximum up or a minimum down, so every value a widened type held
/// still fits it. A capsule keeps its revision, as a core adoption keeps the core capsules' (an exact pin on a revision
/// raised here would be refused).
pub fn widen_documents(mut documents: Vec<(String, Value)>, revision: u64, session: impl Fn(&[(&str, &str)]) -> Session) -> Widening {
    let mut widened = BTreeSet::new();
    let mut rounds = 0;
    loop {
        let texts: Vec<(String, String)> = documents.iter().map(|(n, v)| (n.clone(), v.to_string())).collect();
        let borrowed: Vec<(&str, &str)> = texts.iter().map(|(n, t)| (n.as_str(), t.as_str())).collect();
        let mut checking = session(&borrowed);
        checking.checks_cache.widen = Some(vec![]);
        let report = checking.check_documents(&[], revision);
        let raises = checking.checks_cache.widen.take().unwrap_or_default();
        rounds += 1;
        let mut moved = false;
        if !report.accepted() && rounds <= WIDEN_ROUNDS {
            for r in raises {
                let Some(slot) = capsule_mut(&mut documents, &r.capsule).and_then(|c| c.pointer_mut(&r.pointer)) else { continue };
                if *slot != r.value {
                    *slot = r.value;
                    moved = true;
                    widened.insert(r.capsule);
                }
            }
        }
        if !moved {
            let widened = widened.into_iter().filter_map(|id| capsule_mut(&mut documents, &id).map(|c| c.clone()).map(|c| (id, c))).collect();
            return Widening { documents, widened, checks: rounds, report, session: checking };
        }
    }
}
/// Issue 985: the world the baseline and `options.inputs` make, widened (widen_documents), as `capc widen` runs it on the
/// shipped worlds; with `write`, each file holding a widened capsule is written again in its own layout. The capsules
/// widened and the files written, or the refusals nothing more could answer.
pub fn widen_files(options: &Options, write: bool) -> Result<(Vec<String>, Vec<PathBuf>, usize), Report> {
    let mut errors = vec![];
    let mut schemas = vec![];
    for path in json_files(&options.root.join("schemas")) {
        match fs::read_to_string(&path) {
            Ok(text) => schemas.push((path.file_name().unwrap_or_default().to_string_lossy().to_string(), text)),
            Err(e) => errors.push(Diagnostic::new(Phase::Parse, "P_JSON", "", &path.display().to_string(), e.to_string())),
        }
    }
    let index = fs::read_to_string(options.root.join("schemas/index.json")).unwrap_or_default();
    let mut documents = vec![];
    for path in baseline_paths(options).into_iter().chain(options.inputs.iter().cloned()) {
        match read_json(&path) {
            Ok(v) => documents.push((path.display().to_string(), v)),
            Err(e) => errors.push(e),
        }
    }
    if !errors.is_empty() {
        return Err(stop(errors, documents.len()));
    }
    let schemas: Vec<(&str, &str)> = schemas.iter().map(|(n, t)| (n.as_str(), t.as_str())).collect();
    let widening = widen_documents(documents.clone(), options.world_revision, |docs| Session::from_documents(&schemas, &index, docs));
    if !widening.report.accepted() {
        return Err(widening.report);
    }
    let mut written = vec![];
    if write {
        for ((name, before), (_, after)) in documents.iter().zip(&widening.documents) {
            if before == after {
                continue;
            }
            let path = PathBuf::from(name);
            let original = fs::read_to_string(&path).unwrap_or_default();
            if let Err(e) = fs::write(&path, laid_out(&original, after)) {
                return Err(stop(vec![Diagnostic::new(Phase::Parse, "P_JSON", "", name, e.to_string())], documents.len()));
            }
            written.push(path);
        }
    }
    Ok((widening.widened.into_iter().map(|(id, _)| id).collect(), written, widening.checks))
}
/// `value` as JSON text in the layout of `original`: its indent (the second line's), its line ends and its final newline.
fn laid_out(original: &str, value: &Value) -> String {
    let indent = original.lines().nth(1).map(|l| l.len() - l.trim_start_matches(' ').len()).filter(|n| *n > 0).unwrap_or(2);
    let pretty = serde_json::to_string_pretty(value).unwrap_or_default();
    let mut text: String = pretty.lines().map(|line| {
        let depth = (line.len() - line.trim_start_matches(' ').len()) / 2;
        format!("{}{}", " ".repeat(depth * indent), line.trim_start_matches(' '))
    }).collect::<Vec<_>>().join("\n");
    if original.ends_with('\n') {
        text.push('\n');
    }
    if original.contains("\r\n") {
        text = text.replace('\n', "\r\n");
    }
    text
}
/// A capsule in a world's documents: a capsule document of its own, or one in a package's or catalogue's capsules.
fn capsule_mut<'a>(documents: &'a mut [(String, Value)], id: &str) -> Option<&'a mut Value> {
    let (at, slot) = documents.iter().enumerate().find_map(|(at, (_, doc))| {
        if doc["schema"] == "capsuleer/capsule@1" && doc["id"] == id {
            return Some((at, None));
        }
        list(&doc["capsules"]).iter().position(|c| c["id"] == id).map(|slot| (at, Some(slot)))
    })?;
    let doc = &mut documents[at].1;
    match slot {
        None => Some(doc),
        Some(slot) => doc["capsules"].get_mut(slot),
    }
}
/// The op names the loaded core catalogues sign.
fn catalogue_ops<'a>(documents: impl Iterator<Item = &'a (String, Value)>) -> BTreeSet<&'a str> {
    documents
        .filter(|(_, doc)| s(&doc["schema"]) == "capsuleer/core@1")
        .flat_map(|(_, doc)| list(&doc["ops"]).iter().map(|o| s(&o["name"])))
        .collect()
}

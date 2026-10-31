// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
//! Ticket 1685 module contract checks run on native too: module.rs is wasm-only, so native
//! behavioral tests alone cannot detect an accidentally public data or scheduled-job table.
use std::{fs, path::Path};

// Read attribute tokens, ignoring comments and string literals (including Rust raw strings).
// No parser dependency is needed for the table macro's `accessor = name, public` arguments.
fn tokens(source: &str) -> Vec<String> {
    let bytes = source.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i..].starts_with(b"//") {
            while i < bytes.len() && bytes[i] != b'\n' { i += 1; }
        } else if bytes[i..].starts_with(b"/*") {
            i += 2;
            let mut depth = 1;
            while i < bytes.len() && depth > 0 {
                if bytes[i..].starts_with(b"/*") { depth += 1; i += 2; }
                else if bytes[i..].starts_with(b"*/") { depth -= 1; i += 2; }
                else { i += 1; }
            }
        } else if (bytes[i] == b'r' || bytes[i..].starts_with(b"br")) && {
            let mut end = i + if bytes[i] == b'b' { 2 } else { 1 };
            while end < bytes.len() && bytes[end] == b'#' { end += 1; }
            end < bytes.len() && bytes[end] == b'"'
        } {
            let start = i;
            i += if bytes[i] == b'b' { 2 } else { 1 };
            while bytes[i] == b'#' { i += 1; }
            let hashes = i - start - if bytes[start] == b'b' { 2 } else { 1 };
            i += 1;
            let end = format!("\"{}", "#".repeat(hashes));
            i = source[i..].find(&end).map_or(bytes.len(), |offset| i + offset + end.len());
        } else if bytes[i] == b'\'' && {
            // A char literal, unlike a lifetime such as 'a, has a closing quote.
            let end = if bytes.get(i + 1) == Some(&b'\\') { i + 3 }
                else { i + 1 + source[i + 1..].chars().next().map_or(0, char::len_utf8) };
            bytes.get(end) == Some(&b'\'')
        } {
            i += if bytes.get(i + 1) == Some(&b'\\') { 4 }
                else { 2 + source[i + 1..].chars().next().unwrap().len_utf8() };
        } else if bytes[i] == b'"' {
            i += 1;
            while i < bytes.len() {
                if bytes[i] == b'\\' { i = (i + 2).min(bytes.len()); }
                else if bytes[i] == b'"' { i += 1; break; }
                else { i += 1; }
            }
        } else if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
            let start = i;
            i += 1;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') { i += 1; }
            out.push(source[start..i].into());
        } else {
            if !bytes[i].is_ascii_whitespace() { out.push((bytes[i] as char).to_string()); }
            i += 1;
        }
    }
    out
}
fn public_tables(source: &str) -> Vec<String> {
    let tokens = tokens(source);
    let mut public = vec![];
    let mut i = 0;
    while i + 1 < tokens.len() {
        if tokens[i] != "#" || tokens[i + 1] != "[" { i += 1; continue; }
        let start = i + 2;
        i = start;
        let mut depth = 1;
        while i < tokens.len() && depth > 0 {
            if tokens[i] == "[" { depth += 1; }
            if tokens[i] == "]" { depth -= 1; }
            i += 1;
        }
        let attribute = &tokens[start..i - 1];
        if attribute.iter().any(|t| t == "table") && attribute.iter().any(|t| t == "public") {
            public.push(attribute.windows(3).find(|w| w[0] == "accessor" && w[1] == "=")
                .map_or("<unnamed>", |w| w[2].as_str()).to_string());
        }
    }
    public
}
fn scan(path: &Path, found: &mut Vec<String>) {
    for entry in fs::read_dir(path).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() { scan(&path, found); }
        else if path.extension().is_some_and(|extension| extension == "rs") {
            found.extend(public_tables(&fs::read_to_string(&path).unwrap()));
        }
    }
}

/// Done 1/3: scans every source file, including wasm-only jobs and future tables. Extra public
/// tables fail even if the existing private-table names change. Base fails: there is none.
#[test]
fn the_revision_notification_is_the_only_public_table() {
    let mut public = vec![];
    scan(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut public);
    public.sort();
    assert_eq!(public, ["world_revision"], "all data and job tables must remain private");
}

#[test]
fn privacy_guard_handles_macro_spelling_order_comments_and_strings() {
    let source = r###"
        // #[table(accessor = comment, public)]
        /* outer /* nested */ #[table(accessor = comment, public)] */
        const DECOY: &str = r##"quoted \" #[table(accessor = literal, public)]"##;
        const NORMAL: &str = "#[table(accessor = literal, public)]";
        const BYTE_RAW: &[u8] = br##"quoted " #[table(accessor = literal, public)]"##;
        const QUOTE: char = '"';
        #[table(accessor = private, scheduled(job))]
        #[table(public, accessor = world_revision)]
        #[spacetimedb::table(accessor = leaked_values, public)]
        #[cfg_attr(target_arch = "wasm32", table(public, accessor = leaked_job, scheduled(job)))]
    "###;
    assert_eq!(public_tables(source), ["world_revision", "leaked_values", "leaked_job"]);
}

/// Done 4: calling a database accessor directly is not the shared native read path.
/// Base fails: no module call to the proposed shared helper exists.
#[test]
fn module_uses_the_same_revision_read_function_as_the_native_tests() {
    let module = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/module.rs")).unwrap();
    let tokens = tokens(&module);
    assert!(tokens.windows(3).any(|w| w[1] == "world_revision" && w[2] == "(" && w[0] != "." && w[0] != "fn"),
        "the module must call the shared world_revision(&store) read function");
}

/// Done 5: describe the subscription surface and forbid private payloads. Base lacks it.
#[test]
fn readme_documents_the_public_row_and_its_privacy_boundary() {
    let readme = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("README.md")).unwrap().to_lowercase();
    let start = readme.find("`world_revision`").expect("document the public world_revision table");
    let section = &readme[start..];
    for required in ["public", "subscrib", "image_revision", "capsule", "setting", "person", "profile", "text"] {
        assert!(section.contains(required), "the table documentation must explain {required}");
    }
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0034 ARC-0015 IMP-0020
//! Generate the catalogue and supplied capsules' manual after checking the world.
use crate::{list, read_json, s, stop, Diagnostic, Options, Phase, Report, Session};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

fn refusal(capsule: &str, path: &str, message: String) -> Report {
    stop(vec![Diagnostic::new(Phase::Text, "T_MANUAL", capsule, path, message)], 0)
}

/// Render deterministically; return refusals before the caller writes anything.
pub fn generate(options: &Options) -> Result<String, Report> {
    let core_path = options.root.join("catalogue/core.json");
    let text_path = options.root.join("catalogue/text.en-GB.json");
    let core = read_json(&core_path).map_err(|e| stop(vec![e], 0))?;
    let catalogue = read_json(&text_path).map_err(|e| stop(vec![e], 0))?;
    let mut inputs = Vec::new();
    let mut tables = BTreeMap::new();
    for path in &options.inputs {
        let value = read_json(path).map_err(|e| stop(vec![e], 0))?;
        if value["schema"] != "capsuleer/capsule@1" {
            return Err(refusal("", &path.display().to_string(), "manual inputs must be capsule files".into()));
        }
        let table_path = path.parent().unwrap_or(std::path::Path::new(".")).join("text.en-GB.json");
        if table_path.exists() && !tables.contains_key(&table_path) {
            tables.insert(table_path.clone(), read_json(&table_path).map_err(|e| stop(vec![e], 0))?);
        }
        inputs.push((path, value, table_path));
    }
    let mut checked = Options { root: options.root.clone(), inputs: options.inputs.clone(),
        world_revision: options.world_revision, corpus_entry: options.corpus_entry.clone() };
    let extra: BTreeSet<_> = tables.keys().cloned().collect();
    checked.inputs.extend(extra);
    let mut session = Session::new(&checked);
    // Ticket 2484: every capsule type the checked world declares, core and package alike, sorted by id. A package's types
    // come from its package document; the check below refuses one that clashes with a core type or another package's.
    let mut types: BTreeMap<String, (&Value, bool)> = list(&core["types"]).iter().map(|ty| (s(&ty["id"]).to_owned(), (ty, true))).collect();
    let packages: Vec<Value> = session.documents.iter().filter(|(_, doc)| doc["schema"] == "capsuleer/package@1")
        .flat_map(|(_, doc)| list(&doc["types"]).iter().cloned()).collect();
    for ty in &packages { types.entry(s(&ty["id"]).to_owned()).or_insert((ty, false)); }
    let image = session.emit(&checked.inputs, checked.world_revision)?;
    let image: Value = serde_json::from_slice(&image).map_err(|e| refusal("", "image", e.to_string()))?;
    let lookup = |table: Option<&Value>, key: &str, id: &str| -> Result<String, Report> {
        table.and_then(|t| t["entries"][key].as_str()).or_else(|| catalogue["entries"][key].as_str())
            .map(str::to_owned).ok_or_else(|| refusal(id, "text.title_key", format!("unresolved en-GB text key: {key}")))
    };
    let mut out = String::from("# Capsule manual\n\n## Capsule types\n\n");
    for (id, (ty, core)) in &types {
        let key = s(&ty["label_key"]);
        // A package type's label may be its package's own text, which the image's table carries; a core type's is the catalogue's.
        let label = if *core { lookup(None, key, id)? } else {
            image["text"]["en-GB"][key]["text"].as_str().or_else(|| catalogue["entries"][key].as_str()).map(str::to_owned)
                .ok_or_else(|| refusal(id, "label_key", format!("unresolved en-GB text key: {key}")))?
        };
        out.push_str(&format!("### {id}\n\n- Version: {}\n- Label: {label}\n- Purpose: {}\n\n", ty["version"], s(&ty["purpose"])));
    }
    inputs.sort_by(|a,b| s(&a.1["id"]).cmp(s(&b.1["id"])));
    out.push_str("## Capsules\n\n");
    for (_, capsule, table_path) in &inputs {
        let id = s(&capsule["id"]);
        let title = lookup(tables.get(table_path), s(&capsule["text"]["title_key"]), id)?;
        let expanded = &image["capsules"][id]["text"];
        let field = |name: &str| capsule["text"][name].as_str().or_else(|| expanded[name].as_str())
            .ok_or_else(|| refusal(id, &format!("text.{name}"), format!("missing {name} and family value")));
        out.push_str(&format!("### {id}\n\n- Type: {}\n- Title: {title}\n- Intent: {}\n- Description: {}\n\n", s(&capsule["type"]["id"]), field("intent")?, field("description")?));
    }
    if out.ends_with("\n\n") { out.pop(); }
    Ok(out)
}

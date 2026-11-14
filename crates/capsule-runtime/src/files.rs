// trace: BRN-0011 BRN-0012 BRN-0013 BRN-0016 BRN-0022 BRN-0024 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0035 BRN-0038 BRN-0041 REQ-0041
//! Goal 28e (BRN-0041): a file's content reaches logic only through csv_read, and leaves it only through csv_write.
//! Logic holds a file as a handle - its name, type, size and the SHA-256 of its content - never the content. The host
//! gives a run the content of each file the person picked, keyed by that hash ([`crate::Inputs::file`]); a run records
//! it with its other inputs, so a replay or a run made again reads the same bytes. csv_read checks the content against
//! the handle before it parses a byte, so a forged or stale handle reads nothing. csv_write makes content and its
//! handle; the run hands the content to the host by hash ([`crate::ScriptRun::files`]) for save_file to write.
use crate::{value, Runtime, Value};
use serde_json::{json, Value as Json};
use std::collections::BTreeMap;

/// The most bytes a file's content may hold: the handle's size type allows no more.
pub const MAX_BYTES: usize = 1_048_576;
/// The most rows csv_read lists as refused.
const MAX_REFUSED: usize = 1000;

fn unavailable(reason: impl Into<String>) -> Runtime {
    Runtime::error("file_unavailable", reason)
}

/// A file handle's fields, as logic holds them.
pub(crate) fn handle(name: &str, kind: &str, content: &str) -> Value {
    Value::Record(BTreeMap::from([
        ("name".into(), Value::Text(name.into())),
        ("type".into(), Value::Text(kind.into())),
        ("size".into(), Value::Int { value: content.len() as i64, unit: Some("count".into()) }),
        ("hash".into(), Value::Text(capsule_compiler::content_hash(content.as_bytes()))),
    ]))
}

/// The content the run was given for a handle: only when its hash and size match the bytes given.
pub(crate) fn content<'a>(files: &'a BTreeMap<String, String>, file: &Value) -> Result<&'a str, Runtime> {
    let Value::Record(fields) = file else { return Err(unavailable("a file is a handle record")) };
    let (Some(Value::Text(hash)), Some(Value::Int { value: size, .. })) = (fields.get("hash"), fields.get("size")) else {
        return Err(unavailable("a file handle needs its hash and size"));
    };
    let text = files.get(hash).ok_or_else(|| unavailable(format!("the run was given no content for file {hash}: only a file the person picked is read")))?;
    if text.len() as i64 != *size || capsule_compiler::content_hash(text.as_bytes()) != *hash {
        return Err(unavailable(format!("the content given for file {hash} doesn't match its hash and size")));
    }
    Ok(text)
}

/// RFC 4180 rows: commas between cells, double quotes around a cell that holds a comma, quote or line break (a quote
/// inside doubled), and CRLF, LF or CR between rows. Each row comes with the line it starts on, from 1.
fn rows(text: &str) -> Result<Vec<(usize, Vec<String>)>, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut out = vec![];
    let (mut row, mut cell) = (vec![], String::new());
    let (mut line, mut start, mut quoted, mut was_quoted) = (1usize, 1usize, false, false);
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            match c {
                '"' if chars.peek() == Some(&'"') => { chars.next(); cell.push('"'); }
                '"' => quoted = false,
                '\n' => { line += 1; cell.push(c); }
                '\r' => { if chars.peek() != Some(&'\n') { line += 1; } cell.push(c); }
                _ => cell.push(c),
            }
            continue;
        }
        match c {
            '"' if cell.is_empty() && !was_quoted => { quoted = true; was_quoted = true; }
            '"' => return Err(format!("line {line} has a quote inside a cell that doesn't start with one")),
            ',' => { row.push(std::mem::take(&mut cell)); was_quoted = false; }
            '\r' | '\n' => {
                if c == '\r' && chars.peek() == Some(&'\n') { chars.next(); }
                row.push(std::mem::take(&mut cell));
                was_quoted = false;
                out.push((start, std::mem::take(&mut row)));
                line += 1;
                start = line;
            }
            _ if was_quoted => return Err(format!("line {line} has text after a quoted cell's closing quote")),
            _ => cell.push(c),
        }
    }
    if quoted { return Err(format!("line {start} opens a quote that never closes")); }
    if !cell.is_empty() || !row.is_empty() || was_quoted {
        row.push(cell);
        out.push((start, row));
    }
    Ok(out)
}

/// A header cell as a field name: trimmed, lower case, spaces and hyphens as underscores, so Date, Amount and
/// Paid-on name date, amount and paid_on.
fn field_name(cell: &str) -> String {
    cell.trim().to_lowercase().chars().map(|c| if c == ' ' || c == '-' { '_' } else { c }).collect()
}

/// One cell as the field's value, by its declared type, or why it doesn't fit.
fn cell_value(field: &str, vt: &Json, cell: &str) -> Result<Value, String> {
    let written = match vt["kind"].as_str() {
        Some("int") => cell.trim().parse::<i64>().map(|n| json!(n)).map_err(|_| format!("{field} {cell:?} is not a whole number"))?,
        Some("bool") => match cell.trim().to_lowercase().as_str() {
            "true" => json!(true),
            "false" => json!(false),
            _ => return Err(format!("{field} {cell:?} is not true or false")),
        },
        Some("text") => json!(cell),
        _ => json!(cell.trim()),
    };
    // Say what a cell should look like in a person's words, not the value checker's pattern.
    Value::parse(vt, &written).map_err(|e| match vt["kind"].as_str() {
        Some("decimal") if crate::Decimal::parse(cell.trim()).is_none() => format!("{field} {cell:?} is not a number like -12.50"),
        Some("date") => format!("{field} {cell:?} is not a date written 2026-11-01"),
        Some("choice") => format!("{field} {cell:?} is not one of {}", vt["values"].as_array().map(|v| v.iter().filter_map(Json::as_str).collect::<Vec<_>>().join(", ")).unwrap_or_default()),
        _ => format!("{field} {cell:?}: {e}"),
    })
}

/// csv_read: the records each row makes, the rows refused with why, and how many rows were read. A file whose header
/// lacks a required field, names a field twice, or isn't CSV at all is refused whole.
pub(crate) fn read(vt: &Json, text: &str) -> Result<(Vec<Value>, Vec<Value>, i64), Runtime> {
    let item = &vt["item"];
    let refused_whole = |reason: String| Runtime::error(value::REFUSED, reason);
    let mut rows = rows(text).map_err(|e| refused_whole(format!("the file isn't CSV: {e}")))?.into_iter();
    let Some((_, header)) = rows.next() else { return Err(refused_whole("the file is empty: it has no header row".into())) };
    let fields = item["fields"].as_object().cloned().unwrap_or_default();
    let required: Vec<&str> = item["required"].as_array().map(|r| r.iter().filter_map(Json::as_str).collect()).unwrap_or_default();
    let mut columns: Vec<Option<String>> = vec![];
    for cell in &header {
        let name = field_name(cell);
        if fields.contains_key(&name) {
            if columns.iter().any(|c| c.as_deref() == Some(name.as_str())) {
                return Err(refused_whole(format!("the header names {name} twice")));
            }
            columns.push(Some(name));
        } else {
            columns.push(None);
        }
    }
    for field in &required {
        if !columns.iter().any(|c| c.as_deref() == Some(*field)) {
            return Err(refused_whole(format!("the header has no {field} column, which every row needs")));
        }
    }
    let max = vt["max_items"].as_u64().unwrap_or(u64::MAX) as usize;
    let (mut records, mut refused, mut read) = (vec![], vec![], 0i64);
    for (line, cells) in rows {
        if cells.iter().all(|c| c.trim().is_empty()) { continue; }
        read += 1;
        let made = if cells.len() != header.len() {
            Err(format!("it has {} cells and the header {}", cells.len(), header.len()))
        } else {
            let mut record = BTreeMap::new();
            let mut problem = None;
            for (cell, column) in cells.iter().zip(&columns) {
                let Some(field) = column else { continue };
                if cell.trim().is_empty() { continue; }
                match cell_value(field, &fields[field], cell) {
                    Ok(v) => { record.insert(field.clone(), v); }
                    Err(e) => { problem = Some(e); break; }
                }
            }
            match problem.or_else(|| required.iter().find(|f| !record.contains_key(**f)).map(|f| format!("{f} is empty"))) {
                Some(e) => Err(e),
                None if records.len() >= max => Err(format!("the list holds at most {max} items")),
                None => Ok(Value::Record(record)),
            }
        };
        match made {
            Ok(record) => records.push(record),
            Err(reason) => {
                if refused.len() == MAX_REFUSED {
                    return Err(refused_whole(format!("more than {MAX_REFUSED} rows don't fit its records")));
                }
                // A reason fits its port's 200 bytes, cut at a character's edge.
                let mut end = reason.len().min(200);
                while !reason.is_char_boundary(end) { end -= 1; }
                let reason = reason[..end].to_string();
                refused.push(Value::Record(BTreeMap::from([
                    ("row".into(), Value::Int { value: line as i64, unit: Some("count".into()) }),
                    ("reason".into(), Value::Text(reason)),
                ])));
            }
        }
    }
    if let Some(min) = vt["min_items"].as_u64().filter(|min| (records.len() as u64) < *min) {
        return Err(refused_whole(format!("only {} rows fit, and the list needs at least {min}", records.len())));
    }
    Ok((records, refused, read))
}

/// One value as a CSV cell, quoted when it holds a comma, quote or line break, or starts or ends with a space.
fn cell(v: Option<&Value>) -> String {
    let text = match v.map(Value::to_json) {
        None | Some(Json::Null) => String::new(),
        Some(Json::String(s)) => s,
        Some(other) => other.to_string(),
    };
    if text.contains([',', '"', '\n', '\r']) || text.starts_with(' ') || text.ends_with(' ') {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text
    }
}

/// csv_write: a header row of the record's field names in the order the image keeps them (name order, since the compiled
/// image is canonical JSON), then one row per item, each ending CRLF.
pub(crate) fn write(vt: &Json, items: &[Value]) -> Result<String, Runtime> {
    let names: Vec<&String> = vt["item"]["fields"].as_object().map(|f| f.keys().collect()).unwrap_or_default();
    let mut out = names.iter().map(|n| cell(Some(&Value::Text((*n).clone())))).collect::<Vec<_>>().join(",") + "\r\n";
    for item in items {
        let Value::Record(fields) = item else { return Err(Runtime::error(value::REFUSED, format!("an item is a {}, not a record", item.kind()))) };
        out += &(names.iter().map(|n| cell(fields.get(*n))).collect::<Vec<_>>().join(",") + "\r\n");
        if out.len() > MAX_BYTES {
            return Err(Runtime::error("value_size", format!("the CSV would be more than {MAX_BYTES} bytes")));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vt() -> Json {
        json!({"kind":"list","max_items":3,"item":{"kind":"object","fields":{
            "date":{"kind":"date"},"payee":{"kind":"text","max_bytes":20,"format":"plain"},
            "amount":{"kind":"decimal","unit":"none"},"note":{"kind":"text","max_bytes":40,"format":"plain"}},
            "required":["date","payee","amount"]}})
    }

    #[test]
    fn rows_follow_rfc_4180_quotes_and_line_ends() {
        let got = rows("a,\"b,c\",\"say \"\"hi\"\"\"\r\n\"two\nlines\",x,\n").unwrap();
        assert_eq!(got, vec![(1, vec!["a".into(), "b,c".into(), "say \"hi\"".into()]), (2, vec!["two\nlines".into(), "x".into(), "".into()])]);
        assert!(rows("a,\"b\nc").unwrap_err().contains("never closes"));
        assert!(rows("a,b\"c\n").unwrap_err().contains("doesn't start"));
    }

    #[test]
    fn a_row_that_doesnt_fit_is_refused_with_its_line_and_why() {
        let text = "\u{feff}Date,Payee,Amount,Balance\n2026-11-01,Grocer,-12.50,100\n2026-11-02,,3,1\n02/11/2026,Bus,-2,1\n\n2026-11-03,Rent,£5,1\n2026-11-04,Pay,1200.00,1\n";
        let (records, refused, read) = read(&vt(), text).unwrap();
        assert_eq!(read, 5);
        assert_eq!(records.len(), 2);
        let why: Vec<(i64, String)> = refused.iter().map(|r| match r { Value::Record(f) => (match &f["row"] { Value::Int { value, .. } => *value, _ => 0 }, match &f["reason"] { Value::Text(t) => t.clone(), _ => String::new() }), _ => (0, String::new()) }).collect();
        assert_eq!(why.iter().map(|w| w.0).collect::<Vec<_>>(), vec![3, 4, 6]);
        assert!(why[0].1.contains("payee is empty"), "{why:?}");
        assert!(why[1].1.starts_with("date"), "{why:?}");
        assert_eq!(why[1].1, "date \"02/11/2026\" is not a date written 2026-11-01");
        assert_eq!(why[2].1, "amount \"£5\" is not a number like -12.50");
    }

    #[test]
    fn a_file_without_a_required_column_or_past_the_list_is_refused() {
        assert!(matches!(read(&vt(), "date,amount\n2026-11-01,1\n"), Err(Runtime::Error { reason, .. }) if reason.contains("no payee column")));
        let many = "date,payee,amount\n".to_string() + &"2026-11-01,a,1\n".repeat(4);
        let (records, refused, _) = read(&vt(), &many).unwrap();
        assert_eq!((records.len(), refused.len()), (3, 1));
    }

    #[test]
    fn written_content_reads_back_as_the_same_records() {
        let (records, _, _) = read(&vt(), "date,payee,amount,note\n2026-11-01,\"Smith, J\",-12.50,\"said \"\"ok\"\"\"\n2026-11-02,Bus,2,\n").unwrap();
        let text = write(&vt(), &records).unwrap();
        assert_eq!(text, "date,payee,amount,note\r\n2026-11-01,\"Smith, J\",-12.50,\"said \"\"ok\"\"\"\r\n2026-11-02,Bus,2,\r\n");
        assert_eq!(read(&vt(), &text).unwrap().0, records);
    }

    #[test]
    fn content_is_read_only_for_a_handle_whose_hash_and_size_match() {
        let text = "date,payee,amount\n";
        let file = handle("a.csv", "text/csv", text);
        let files = BTreeMap::from([(capsule_compiler::content_hash(text.as_bytes()), text.to_string())]);
        assert_eq!(content(&files, &file).unwrap(), text);
        assert!(matches!(content(&BTreeMap::new(), &file), Err(Runtime::Error { code, .. }) if code == "file_unavailable"));
        let wrong = BTreeMap::from([(capsule_compiler::content_hash(text.as_bytes()), "other".to_string())]);
        assert!(content(&wrong, &file).is_err());
    }
}

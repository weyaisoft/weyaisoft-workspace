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

/// What a file's content and a CSV read are held to: the world's data.file_bytes (REQ-0010 step 4, ARC-0007 point 5,
/// platform.settings's value else the catalogue default), and the refused rows and their reasons to the csv_read step's
/// own refused port as the image resolved it, never a copy of its numbers.
pub(crate) struct Limits { pub file_bytes: usize, pub refused_items: usize, pub reason_bytes: usize }
impl Limits {
    pub(crate) fn of(image: &crate::Image, step: &str) -> Self {
        let most = |n: Option<u64>| n.map_or(usize::MAX, |n| n as usize);
        let refused = image.ports(step).iter().find(|p| p.name == "refused").map(|p| &p.value_type);
        Self { file_bytes: most(image.world_limit("data.file_bytes")),
            refused_items: most(refused.and_then(|vt| value::size_bound(vt, "max_items"))),
            reason_bytes: most(refused.and_then(|vt| value::size_bound(&vt["item"]["fields"]["reason"], "max_bytes"))) }
    }
}

/// A reason as long as its port allows: one longer is cut at a character's edge and says so, never silently.
pub(crate) fn reason_within(reason: String, most: usize) -> String {
    if reason.len() <= most { return reason; }
    let note = format!(" … (cut at {most} bytes)");
    let mut end = most.saturating_sub(note.len());
    while !reason.is_char_boundary(end) { end -= 1; }
    let cut = format!("{}{note}", &reason[..end]);
    if cut.len() <= most { cut } else { reason[..end].to_string() }
}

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

/// What an exported text cell may start with that a spreadsheet would run as a formula: = + - @, a tab or a carriage
/// return. csv_write puts a ' before such a cell and csv_read takes one off again, so the content round-trips; a text
/// that already starts with 's before such a character gets one more, so it keeps its own.
const FORMULA_START: &[char] = &['=', '+', '-', '@', '\t', '\r'];
fn formula_like(text: &str) -> bool { text.trim_start_matches('\'').starts_with(FORMULA_START) }

/// A cell written dd/mm/yyyy (a day and month of one or two digits) as yyyy-mm-dd, or None when it isn't one.
fn iso_date(cell: &str) -> Option<String> {
    let parts: Vec<&str> = cell.split('/').collect();
    let [d, m, y] = parts[..] else { return None };
    let digits = |p: &str, sizes: &[usize]| sizes.contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit());
    (digits(d, &[1, 2]) && digits(m, &[1, 2]) && digits(y, &[4])).then(|| format!("{y}-{m:0>2}-{d:0>2}"))
}

/// An amount as the op's csv lets it be written, as a plain number: a minus before or after the currency symbol, and
/// commas between thousands, grouped by three, when thousands is true (1,100.00). None when it isn't written so.
fn plain_amount(csv: &Json, cell: &str) -> Option<String> {
    let (mut minus, mut rest) = match cell.strip_prefix('-') { Some(r) => (true, r), None => (false, cell) };
    if let Some(r) = csv["currency"].as_str().and_then(|symbol| rest.strip_prefix(symbol)) {
        rest = r;
        if !minus { if let Some(r) = rest.strip_prefix('-') { minus = true; rest = r; } }
    }
    let (whole, fraction) = rest.split_once('.').map_or((rest, None), |(w, f)| (w, Some(f)));
    let whole = if csv["thousands"] == true && whole.contains(',') {
        let groups: Vec<&str> = whole.split(',').collect();
        let fits = (1..=3).contains(&groups[0].len()) && groups[1..].iter().all(|g| g.len() == 3);
        if !fits || !groups.iter().all(|g| g.bytes().all(|b| b.is_ascii_digit())) { return None; }
        groups.concat()
    } else { whole.to_string() };
    Some(format!("{}{whole}{}", if minus { "-" } else { "" }, fraction.map(|f| format!(".{f}")).unwrap_or_default()))
}

/// One cell as the field's value, by its declared type and the op's csv (how dates and amounts are written), or why it
/// doesn't fit.
fn cell_value(field: &str, vt: &Json, csv: &Json, cell: &str) -> Result<Value, String> {
    let dmy = csv["date_format"] == "dd/mm/yyyy";
    let written = match vt["kind"].as_str() {
        Some("int") => cell.trim().parse::<i64>().map(|n| json!(n)).map_err(|_| format!("{field} {cell:?} is not a whole number"))?,
        Some("bool") => match cell.trim().to_lowercase().as_str() {
            "true" => json!(true),
            "false" => json!(false),
            _ => return Err(format!("{field} {cell:?} is not true or false")),
        },
        Some("text") => json!(cell.strip_prefix('\'').filter(|rest| formula_like(rest)).unwrap_or(cell)),
        Some("date") if dmy => json!(iso_date(cell.trim()).unwrap_or_default()),
        Some("decimal") => json!(plain_amount(csv, cell.trim()).unwrap_or_default()),
        _ => json!(cell.trim()),
    };
    // Say what a cell should look like in a person's words, not the value checker's pattern.
    Value::parse(vt, &written).map_err(|e| match vt["kind"].as_str() {
        Some("decimal") if written.as_str().is_none_or(|w| crate::Decimal::parse(w).is_none()) => {
            let number = if csv["thousands"] == true { "1,234.50" } else { "12.50" };
            format!("{field} {cell:?} is not an amount like -{}{number}", csv["currency"].as_str().unwrap_or_default())
        }
        Some("date") => format!("{field} {cell:?} is not a date written {}", if dmy { "01/11/2026" } else { "2026-11-01" }),
        Some("choice") => format!("{field} {cell:?} is not one of {}", vt["values"].as_array().map(|v| v.iter().filter_map(Json::as_str).collect::<Vec<_>>().join(", ")).unwrap_or_default()),
        _ => format!("{field} {cell:?}: {e}"),
    })
}

/// csv_read: the records each row makes, the rows refused with why, and how many rows were read. csv is the op's csv:
/// how the file writes dates and amounts. A file whose header lacks a required field, names a field twice, or isn't CSV
/// at all is refused whole.
pub(crate) fn read(vt: &Json, csv: &Json, text: &str, limits: &Limits) -> Result<(Vec<Value>, Vec<Value>, i64), Runtime> {
    let item = &vt["item"];
    let refused_whole = |reason: String| Runtime::error(value::REFUSED, reason);
    let mut rows = rows(text).map_err(|e| refused_whole(format!("The file isn't CSV: {e}.")))?.into_iter();
    let Some((_, header)) = rows.next() else { return Err(refused_whole("The file is empty: it has no header row.".into())) };
    let fields = item["fields"].as_object().cloned().unwrap_or_default();
    let required: Vec<&str> = item["required"].as_array().map(|r| r.iter().filter_map(Json::as_str).collect()).unwrap_or_default();
    let mut columns: Vec<Option<String>> = vec![];
    for cell in &header {
        let name = field_name(cell);
        if fields.contains_key(&name) {
            if columns.iter().any(|c| c.as_deref() == Some(name.as_str())) {
                return Err(refused_whole(format!("Its header names {name} twice.")));
            }
            columns.push(Some(name));
        } else {
            columns.push(None);
        }
    }
    for field in &required {
        if !columns.iter().any(|c| c.as_deref() == Some(*field)) {
            return Err(refused_whole(format!("Its header has no {field} column, which every row needs.")));
        }
    }
    let max = crate::value::size_bound(vt, "max_items").unwrap_or(u64::MAX) as usize;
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
                match cell_value(field, &fields[field], csv, cell) {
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
                // The refused rows and their reasons are held to the refused port's bounds; a reason past its bound is
                // cut and says so (REQ-0010 point 4), and one row past the list's is refused whole, as before.
                if refused.len() == limits.refused_items {
                    return Err(refused_whole(format!("more than {} rows don't fit its records", limits.refused_items)));
                }
                let reason = reason_within(reason, limits.reason_bytes);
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

/// One value as a CSV cell: a text one that a spreadsheet would run as a formula after a ', a date as csv's date_format
/// says, and any cell quoted when it holds a comma, quote or line break, or starts or ends with a space.
fn cell(vt: &Json, csv: &Json, v: Option<&Value>) -> String {
    let mut text = match v.map(Value::to_json) {
        None | Some(Json::Null) => String::new(),
        Some(Json::String(s)) => s,
        Some(other) => other.to_string(),
    };
    if vt["kind"] == "text" && formula_like(&text) {
        text.insert(0, '\'');
    } else if vt["kind"] == "date" && csv["date_format"] == "dd/mm/yyyy" {
        if let [y, m, d] = text.split('-').collect::<Vec<_>>()[..] { text = format!("{d}/{m}/{y}"); }
    }
    if text.contains([',', '"', '\n', '\r']) || text.starts_with(' ') || text.ends_with(' ') {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text
    }
}

/// csv_write: a header row naming the columns in the order csv's columns lists them (else the record's field names in the
/// order the image keeps them, name order), then one row per item, each ending CRLF.
pub(crate) fn write(vt: &Json, csv: &Json, items: &[Value], limits: &Limits) -> Result<String, Runtime> {
    let fields = &vt["item"]["fields"];
    let names: Vec<String> = match csv["columns"].as_array() {
        Some(columns) => columns.iter().filter_map(Json::as_str).map(String::from).collect(),
        None => fields.as_object().map(|f| f.keys().cloned().collect()).unwrap_or_default(),
    };
    let heading = json!({"kind": "text"});
    let mut out = names.iter().map(|n| cell(&heading, csv, Some(&Value::Text(n.clone())))).collect::<Vec<_>>().join(",") + "\r\n";
    for item in items {
        let Value::Record(record) = item else { return Err(Runtime::error(value::REFUSED, format!("an item is a {}, not a record", item.kind()))) };
        out += &(names.iter().map(|n| cell(&fields[n], csv, record.get(n))).collect::<Vec<_>>().join(",") + "\r\n");
        if out.len() > limits.file_bytes {
            return Err(Runtime::error("value_size", format!("the CSV would be more than data.file_bytes ({} bytes)", limits.file_bytes)));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    /// The catalogue defaults, as a world holding no platform.settings values reads them.
    const LIMITS: Limits = Limits { file_bytes: 1_048_576, refused_items: 1000, reason_bytes: 200 };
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
        let (records, refused, read) = read(&vt(), &Json::Null, text, &LIMITS).unwrap();
        assert_eq!(read, 5);
        assert_eq!(records.len(), 2);
        let why: Vec<(i64, String)> = refused.iter().map(|r| match r { Value::Record(f) => (match &f["row"] { Value::Int { value, .. } => *value, _ => 0 }, match &f["reason"] { Value::Text(t) => t.clone(), _ => String::new() }), _ => (0, String::new()) }).collect();
        assert_eq!(why.iter().map(|w| w.0).collect::<Vec<_>>(), vec![3, 4, 6]);
        assert!(why[0].1.contains("payee is empty"), "{why:?}");
        assert!(why[1].1.starts_with("date"), "{why:?}");
        assert_eq!(why[1].1, "date \"02/11/2026\" is not a date written 2026-11-01");
        assert_eq!(why[2].1, "amount \"£5\" is not an amount like -12.50");
    }

    #[test]
    fn a_file_without_a_required_column_or_past_the_list_is_refused() {
        assert!(matches!(read(&vt(), &Json::Null, "date,amount\n2026-11-01,1\n", &LIMITS), Err(Runtime::Error { reason, .. }) if reason.contains("no payee column")));
        let many = "date,payee,amount\n".to_string() + &"2026-11-01,a,1\n".repeat(4);
        let (records, refused, _) = read(&vt(), &Json::Null, &many, &LIMITS).unwrap();
        assert_eq!((records.len(), refused.len()), (3, 1));
    }

    #[test]
    fn written_content_reads_back_as_the_same_records() {
        let (records, _, _) = read(&vt(), &Json::Null, "date,payee,amount,note\n2026-11-01,\"Smith, J\",-12.50,\"said \"\"ok\"\"\"\n2026-11-02,Bus,2,\n", &LIMITS).unwrap();
        let text = write(&vt(), &Json::Null, &records, &LIMITS).unwrap();
        assert_eq!(text, "date,payee,amount,note\r\n2026-11-01,\"Smith, J\",-12.50,\"said \"\"ok\"\"\"\r\n2026-11-02,Bus,2,\r\n");
        assert_eq!(read(&vt(), &Json::Null, &text, &LIMITS).unwrap().0, records);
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

    fn field(r: &Value, f: &str) -> Json {
        match r { Value::Record(m) => m.get(f).map(Value::to_json).unwrap_or_default(), _ => Json::Null }
    }

    #[test]
    fn a_text_cell_a_spreadsheet_would_run_is_written_as_text_and_reads_back() {
        let file = "date,payee,amount,note\n2026-11-01,\"=HYPERLINK(\"\"x\"\")\",-1,@SUM(A1)\n2026-11-02,+44 20,2,-refund\n";
        let (records, refused, _) = read(&vt(), &Json::Null, file, &LIMITS).unwrap();
        assert!(refused.is_empty(), "{refused:?}");
        let text = write(&vt(), &Json::Null, &records, &LIMITS).unwrap();
        assert_eq!(text, "date,payee,amount,note\r\n2026-11-01,\"'=HYPERLINK(\"\"x\"\")\",-1,'@SUM(A1)\r\n2026-11-02,'+44 20,2,'-refund\r\n");
        assert_eq!(read(&vt(), &Json::Null, &text, &LIMITS).unwrap().0, records);
        // A text that already starts with ' before such a character (typed in, not read) keeps it, however many there are.
        let (mut records, _, _) = read(&vt(), &Json::Null, "date,payee,amount,note\n2026-11-01,x,1,\n", &LIMITS).unwrap();
        let Value::Record(fields) = &mut records[0] else { unreachable!() };
        fields.insert("payee".into(), Value::Text("'-5 refund".into()));
        fields.insert("note".into(), Value::Text("''=x".into()));
        let text = write(&vt(), &Json::Null, &records, &LIMITS).unwrap();
        assert_eq!(read(&vt(), &Json::Null, &text, &LIMITS).unwrap().0, records, "{text}");
    }

    #[test]
    fn a_uk_statement_reads_by_the_formats_its_csv_declares_and_writes_its_columns_in_order() {
        let csv = json!({"date_format":"dd/mm/yyyy","currency":"£","thousands":true});
        let file = "Date,Payee,Amount\n04/11/2026,Rent,\"-£1,100.00\"\n4/1/2026,Pay,£2500\n05/11/2026,Bus,£-2.10\n06/11/2026,Odd,\"£1,10.00\"\n2026-11-07,Iso,1\n";
        let (records, refused, _) = read(&vt(), &csv, file, &LIMITS).unwrap();
        assert_eq!(records.iter().map(|r| (field(r, "date"), field(r, "amount"))).collect::<Vec<_>>(),
            vec![(json!("2026-11-04"), json!("-1100.00")), (json!("2026-01-04"), json!("2500")), (json!("2026-11-05"), json!("-2.10"))]);
        let why: Vec<Json> = refused.iter().map(|r| field(r, "reason")).collect();
        assert_eq!(why, vec![json!("amount \"£1,10.00\" is not an amount like -£1,234.50"), json!("date \"2026-11-07\" is not a date written 01/11/2026")]);
        let out = json!({"date_format":"dd/mm/yyyy","columns":["date","payee","amount","note"]});
        let text = write(&vt(), &out, &records, &LIMITS).unwrap();
        assert!(text.starts_with("date,payee,amount,note\r\n04/11/2026,Rent,-1100.00,\r\n"), "{text}");
        assert_eq!(read(&vt(), &csv, &text, &LIMITS).unwrap().0, records);
    }
}

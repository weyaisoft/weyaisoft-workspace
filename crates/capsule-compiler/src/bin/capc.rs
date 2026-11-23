// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014
use capsule_compiler::{check, Options};
// trace: ARC-0011 IMP-0009 REQ-0023 BRN-0022 BRN-0024 BRN-0028
use std::io::{BufRead, Write};

fn argument(args: &mut impl Iterator<Item = String>, flag: &str) -> String {
    args.next()
        .filter(|s| !s.starts_with("--"))
        .unwrap_or_else(|| {
            eprintln!("missing argument for {flag}");
            std::process::exit(2)
        })
}
fn main() {
    let mut options = Options::default();
    let mut args = std::env::args().skip(1);
    let command = args.next();
    if command.as_deref() == Some("document-types") && args.next().is_none() {
        println!(
            "{}",
            serde_json::to_string(capsule_compiler::DOCUMENT_TYPES).unwrap()
        );
        return;
    }
    let batch = command.as_deref() == Some("check-batch");
    let emit = command.as_deref() == Some("emit");
    // trace: BRN-0017 BRN-0023 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0050 ARC-0023 IMP-0028
    let matrix = command.as_deref() == Some("matrix");
    // trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0034 ARC-0015 IMP-0020
    let manual = command.as_deref() == Some("manual");
    // trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 IMP-0008 REQ-0025 REQ-0026
    let corpus = command.as_deref() == Some("corpus");
    // trace: REQ-0010 ARC-0007
    let widen = command.as_deref() == Some("widen");
    let mut write = false;
    let mut matrix_check = false;
    let mut output = None;
    if command.as_deref() != Some("check") && !batch && !emit && !matrix && !manual && !corpus && !widen {
        eprintln!("Usage: capc check [--schemas DIR] [--world-revision N] [--corpus-entry FILE] [FILE ...]\n       capc emit --output FILE [--schemas DIR] [--world-revision N] [FILE ...]\n       capc manual [--check] --output FILE [--schemas DIR] [FILE ...]\n       capc check-batch [--schemas DIR] (JSON [inputs, world_revision] lines on stdin)\n       capc matrix [--check] [--schemas DIR] [--output DIR] (DIR defaults to the schemas' matrix folder)\n       capc corpus [--schemas DIR] (the valid examples pass; each refused one gives the refusal examples/expect-capc.json pins)\n       capc widen [--write] [--schemas DIR] [FILE ...] (widens the documents joined to a wider port, issue 985; --write rewrites their files)");
        std::process::exit(2)
    }
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--output" if emit || matrix || manual => output = Some(std::path::PathBuf::from(argument(&mut args, "--output"))),
            "--check" if matrix || manual => matrix_check = true,
            "--write" if widen => write = true,
            "--schemas" => options.root = argument(&mut args, "--schemas").into(),
            "--world-revision" => {
                let value = argument(&mut args, "--world-revision");
                options.world_revision = value
                    .chars()
                    .all(|c| c.is_ascii_digit())
                    .then(|| value.parse::<u64>().ok())
                    .flatten()
                    .filter(|n| *n <= 9_007_199_254_740_991)
                    .unwrap_or_else(|| {
                        eprintln!("invalid --world-revision");
                        std::process::exit(2)
                    })
            }
            "--corpus-entry" => {
                options.corpus_entry = Some(argument(&mut args, "--corpus-entry").into())
            }
            x if x.starts_with('-') => {
                eprintln!("unknown option {x}");
                std::process::exit(2)
            }
            _ => options.inputs.push(arg.into()),
        }
    }
    if widen {
        match capsule_compiler::widen_files(&options, write) {
            Ok((widened, written, checks)) => {
                for id in &widened {
                    println!("widened {id}");
                }
                for path in &written {
                    println!("wrote {}", path.display());
                }
                println!("PASS widen: {} capsules widened in {checks} checks, {} files written", widened.len(), written.len());
                return;
            }
            Err(report) => {
                for refusal in &report.refusals {
                    println!("{}", refusal.json());
                }
                eprintln!("unchecked phases: {}", report.skipped.join(", "));
                std::process::exit(1)
            }
        }
    }
    if manual {
        let path = output.unwrap_or_else(|| { eprintln!("manual requires --output FILE"); std::process::exit(2) });
        let generated = match capsule_compiler::manual::generate(&options) {
            Ok(text) => text,
            Err(report) => {
                for refusal in &report.refusals { println!("{}", refusal.json()); }
                eprintln!("unchecked phases: {}", report.skipped.join(", "));
                std::process::exit(1)
            }
        };
        if matrix_check {
            if std::fs::read(&path).ok().as_deref() != Some(generated.as_bytes()) {
                eprintln!("manual differs: {}; run capc manual", path.display());
                std::process::exit(1)
            }
        } else if let Err(error) = std::fs::write(&path, generated) {
            eprintln!("cannot write {}: {error}", path.display());
            std::process::exit(2)
        }
        println!("PASS manual {}", if matrix_check { "current" } else { "generated" });
        return;
    }
    if matrix {
        if !options.inputs.is_empty() || options.corpus_entry.is_some() || options.world_revision != 0 {
            eprintln!("matrix generates from the schemas' baseline; it takes no inputs or world revision");
            std::process::exit(2);
        }
        let directory = output.unwrap_or_else(|| options.root.join("matrix"));
        let generated = match capsule_compiler::matrix(&options) {
            Ok(generated) => generated,
            Err(report) => {
                for refusal in &report.refusals {
                    println!("{}", refusal.json())
                }
                eprintln!("unchecked phases: {}", report.skipped.join(", "));
                std::process::exit(1)
            }
        };
        let mut errors = generated.contract_errors.clone();
        if matrix_check {
            errors.extend(generated.differences(&directory));
        }
        if !errors.is_empty() {
            for error in errors {
                eprintln!("{error}")
            }
            std::process::exit(1)
        }
        if !matrix_check {
            let written = std::fs::create_dir_all(&directory).and_then(|_| generated.files.iter().try_for_each(|(name, text)| std::fs::write(directory.join(name), text)));
            if let Err(error) = written {
                eprintln!("cannot write {}: {error}", directory.display());
                std::process::exit(2)
            }
        }
        println!("PASS matrix {}; {} discovery gaps (report.json)", if matrix_check { "current" } else { "generated" }, generated.discovery_gaps);
        return;
    }
    if corpus {
        if !options.inputs.is_empty() || options.corpus_entry.is_some() || options.world_revision != 0 {
            eprintln!("corpus checks the schemas' examples; it takes no inputs or world revision");
            std::process::exit(2);
        }
        std::process::exit(check_corpus(&options));
    }
    if batch {
        if !options.inputs.is_empty() || options.corpus_entry.is_some() || options.world_revision != 0 {
            eprintln!("check-batch takes trial input lists on stdin, not positional inputs");
            std::process::exit(2);
        }
        let mut session = capsule_compiler::Session::new(&options);
        for line in std::io::stdin().lock().lines() {
            let (inputs, world_revision): (Vec<std::path::PathBuf>, u64) = line
                .map_err(|e| e.to_string())
                .and_then(|line| serde_json::from_str(&line).map_err(|e| e.to_string()))
                .unwrap_or_else(|e| {
                    eprintln!("invalid batch trial: {e}");
                    std::process::exit(2)
                });
            if world_revision > 9_007_199_254_740_991 {
                eprintln!("invalid batch world_revision");
                std::process::exit(2);
            }
            let report = session.check(&inputs, world_revision);
            println!(
                "{}",
                serde_json::json!({"refusals": report.refusals.iter().map(|d| d.json()).collect::<Vec<_>>(),
                "skipped": report.skipped, "documents": report.documents})
            );
            std::io::stdout().flush().expect("write batch report");
        }
        return;
    }
    let report = if emit {
        let path = output.unwrap_or_else(|| { eprintln!("emit requires --output FILE (image with embedded source map)"); std::process::exit(2) });
        match capsule_compiler::emit(&options) {
            Ok(bytes) => {
                // The committed images are written one entry per line (capsule_compiler::image_file), so they merge.
                let bytes = capsule_compiler::image_file(&bytes).expect("emit writes JSON");
                if let Err(error) = std::fs::write(&path, bytes) {
                    eprintln!("cannot write {}: {error}", path.display()); std::process::exit(2);
                }
                return;
            }
            Err(report) => report,
        }
    } else { check(&options) };
    for refusal in &report.refusals {
        println!("{}", refusal.json())
    }
    if report.accepted() {
        println!("PASS {} documents", report.documents)
    } else {
        eprintln!("unchecked phases: {}", report.skipped.join(", "));
        std::process::exit(1)
    }
}

/// A refusal's path as examples/expect-capc.json writes it: the refused example's own fields from `.`, any other
/// document's from its path under the schemas folder, with `/` between folders.
fn pinned_path(path: &str, example: &std::path::Path, root: &std::path::Path) -> String {
    let own = example.display().to_string();
    if let Some(rest) = path.strip_prefix(&own) {
        return rest.to_string();
    }
    let under = path.strip_prefix(&root.display().to_string()).map_or(path, |p| p.trim_start_matches(['/', '\\']));
    match under.find(".json") {
        Some(end) => format!("{}{}", under[..end + 5].replace('\\', "/"), &under[end + 5..]),
        None => under.to_string(),
    }
}

/// Ticket 2685: the schemas' example corpus, checked by capc alone. The valid examples (capc's baseline) pass; each
/// examples/invalid file is refused with the refusal examples/expect-capc.json pins for it (its code, path and
/// message), and the pins name exactly the refused examples. Prints a line per failure and returns the exit code.
fn check_corpus(options: &Options) -> i32 {
    let root = &options.root;
    let mut session = capsule_compiler::Session::new(options);
    let baseline = session.check(&[], 0);
    for refusal in &baseline.refusals {
        println!("{}", refusal.json())
    }
    if !baseline.accepted() {
        eprintln!("FAIL valid examples: unchecked phases: {}", baseline.skipped.join(", "));
        return 1;
    }
    let pins_path = root.join("examples/expect-capc.json");
    let pins: serde_json::Map<String, serde_json::Value> = match std::fs::read_to_string(&pins_path).map_err(|e| e.to_string())
        .and_then(|text| serde_json::from_str(&text).map_err(|e| e.to_string())) {
        Ok(pins) => pins,
        Err(error) => { eprintln!("cannot read {}: {error}", pins_path.display()); return 2 }
    };
    let directory = root.join("examples/invalid");
    let mut names: Vec<String> = match std::fs::read_dir(&directory) {
        Ok(entries) => entries.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".json") && n != "expect.json").collect(),
        Err(error) => { eprintln!("cannot read {}: {error}", directory.display()); return 2 }
    };
    names.sort();
    let mut failed = 0;
    for name in &names {
        let example = directory.join(name);
        let report = session.check(std::slice::from_ref(&example), 0);
        let Some(pin) = pins.get(name) else {
            eprintln!("FAIL {name}: no refusal pinned in examples/expect-capc.json");
            failed += 1;
            continue;
        };
        let found = report.refusals.iter().any(|d| pin["code"] == d.code && pin["path"] == pinned_path(&d.path, &example, root).as_str()
            && pin["message"] == d.message.as_str());
        if !found {
            let got: Vec<String> = report.refusals.iter().map(|d| format!("{} {}: {}", d.code, pinned_path(&d.path, &example, root), d.message)).collect();
            eprintln!("FAIL {name}: expected {} {}: {}, got {}", pin["code"], pin["path"], pin["message"],
                if got.is_empty() { "no refusal".into() } else { got.join(" | ") });
            failed += 1;
        }
    }
    for name in pins.keys().filter(|n| !names.contains(n)) {
        eprintln!("FAIL examples/expect-capc.json names missing file {name}");
        failed += 1;
    }
    if failed > 0 {
        eprintln!("{failed} of {} refused examples fail their pinned refusal", names.len());
        return 1;
    }
    println!("PASS corpus: {} valid documents together; {} refused examples, each with its pinned refusal", baseline.documents, names.len());
    0
}

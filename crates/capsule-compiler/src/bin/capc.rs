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
    let mut matrix_check = false;
    let mut output = None;
    if command.as_deref() != Some("check") && !batch && !emit && !matrix && !manual {
        eprintln!("Usage: capc check [--schemas DIR] [--world-revision N] [--corpus-entry FILE] [FILE ...]\n       capc emit --output FILE [--schemas DIR] [--world-revision N] [FILE ...]\n       capc manual [--check] --output FILE [--schemas DIR] [FILE ...]\n       capc check-batch [--schemas DIR] (JSON [inputs, world_revision] lines on stdin)\n       capc matrix [--check] [--schemas DIR] [--output DIR] (DIR defaults to the schemas' matrix folder)");
        std::process::exit(2)
    }
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--output" if emit || matrix || manual => output = Some(std::path::PathBuf::from(argument(&mut args, "--output"))),
            "--check" if matrix || manual => matrix_check = true,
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

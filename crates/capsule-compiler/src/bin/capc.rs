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
    let mut output = None;
    if command.as_deref() != Some("check") && !batch && !emit {
        eprintln!("Usage: capc check [--schemas DIR] [--world-revision N] [--corpus-entry FILE] [FILE ...]\n       capc emit --output FILE [--schemas DIR] [--world-revision N] [FILE ...]\n       capc check-batch [--schemas DIR] (JSON [inputs, world_revision] lines on stdin)");
        std::process::exit(2)
    }
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--output" if emit => output = Some(std::path::PathBuf::from(argument(&mut args, "--output"))),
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

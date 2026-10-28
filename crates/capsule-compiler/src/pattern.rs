// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! The regular-expression subset used by the schema data. Unsupported syntax is an error.
use std::collections::BTreeSet;

pub(crate) fn whitespace(c: char) -> bool {
    matches!(c, '\u{0009}'..='\u{000d}' | ' ' | '\u{00a0}' |
        '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' |
        '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

#[derive(Clone, Debug)]
enum ClassItem {
    Range(char, char),
    Space(bool),
    Digit(bool),
    Word(bool),
}
impl ClassItem {
    fn matches(&self, c: char) -> bool {
        match self {
            Self::Range(a, b) => *a <= c && c <= *b,
            // ECMAScript WhiteSpace and LineTerminator, not Rust's Unicode White_Space.
            Self::Space(neg) => {
                whitespace(c) != *neg
            }
            Self::Digit(neg) => c.is_ascii_digit() != *neg,
            Self::Word(neg) => (c.is_ascii_alphanumeric() || c == '_') != *neg,
        }
    }
}

#[derive(Clone, Debug)]
enum Expr {
    Empty,
    Char(Vec<ClassItem>, bool),
    Any,
    Start,
    End,
    Seq(Vec<Expr>),
    Alt(Vec<Expr>),
    Repeat(Box<Expr>, usize, Option<usize>),
    Ahead(Box<Expr>, bool),
}
struct Parser {
    chars: Vec<char>,
    at: usize,
}
impl Parser {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.at).copied()
    }
    fn take(&mut self) -> Result<char, String> {
        let c = self.peek().ok_or("incomplete pattern")?;
        self.at += 1;
        Ok(c)
    }
    fn escape(&mut self, in_class: bool) -> Result<ClassItem, String> {
        let c = match self.take()? {
            's' => return Ok(ClassItem::Space(false)),
            'S' => return Ok(ClassItem::Space(true)),
            'd' => return Ok(ClassItem::Digit(false)),
            'D' => return Ok(ClassItem::Digit(true)),
            'w' => return Ok(ClassItem::Word(false)),
            'W' => return Ok(ClassItem::Word(true)),
            'n' => '\n',
            'r' => '\r',
            't' => '\t',
            'f' => '\u{000c}',
            'v' => '\u{000b}',
            'b' if in_class => '\u{0008}',
            c if "^$\\.*+?()[]{}|/".contains(c) || (in_class && c == '-') => c,
            c => return Err(format!("unsupported escape \\{c}")),
        };
        Ok(ClassItem::Range(c, c))
    }
    fn number(&mut self) -> Result<usize, String> {
        let start = self.at;
        while self.peek().is_some_and(|c| c.is_ascii_digit()) {
            self.at += 1
        }
        self.chars[start..self.at]
            .iter()
            .collect::<String>()
            .parse()
            .map_err(|_| "invalid repetition".into())
    }
    fn expression(&mut self) -> Result<Expr, String> {
        let mut choices = vec![self.sequence()?];
        while self.peek() == Some('|') {
            self.at += 1;
            choices.push(self.sequence()?)
        }
        Ok(if choices.len() == 1 {
            choices.remove(0)
        } else {
            Expr::Alt(choices)
        })
    }
    fn sequence(&mut self) -> Result<Expr, String> {
        let mut out = vec![];
        while self.peek().is_some_and(|c| c != ')' && c != '|') {
            let mut e = match self.take()? {
                '^' => Expr::Start,
                '$' => Expr::End,
                '.' => Expr::Any,
                '(' => {
                    let mut ahead = None;
                    if self.peek() == Some('?') {
                        self.at += 1;
                        match self.take()? {
                            ':' => {}
                            '=' => ahead = Some(true),
                            '!' => ahead = Some(false),
                            _ => return Err("unsupported group".into()),
                        }
                    }
                    let inner = self.expression()?;
                    if self.take()? != ')' {
                        return Err("unclosed group".into());
                    }
                    if let Some(positive) = ahead {
                        Expr::Ahead(Box::new(inner), positive)
                    } else {
                        inner
                    }
                }
                '[' => {
                    let neg = self.peek() == Some('^');
                    if neg {
                        self.at += 1
                    }
                    let mut ranges = vec![];
                    while self.peek() != Some(']') {
                        let a = if self.peek() == Some('\\') {
                            self.at += 1;
                            self.escape(true)?
                        } else {
                            let c = self.take()?;
                            ClassItem::Range(c, c)
                        };
                        let b = if self.peek() == Some('-')
                            && self.chars.get(self.at + 1) != Some(&']')
                        {
                            self.at += 1;
                            if self.peek() == Some('\\') {
                                self.at += 1;
                                self.escape(true)?
                            } else {
                                let c = self.take()?;
                                ClassItem::Range(c, c)
                            }
                        } else {
                            ranges.push(a);
                            continue;
                        };
                        match (a, b) {
                            (ClassItem::Range(a, _), ClassItem::Range(b, _)) if a <= b => {
                                ranges.push(ClassItem::Range(a, b))
                            }
                            _ => return Err("invalid character class range".into()),
                        }
                    }
                    self.take()?;
                    Expr::Char(ranges, neg)
                }
                '\\' => Expr::Char(vec![self.escape(false)?], false),
                c if "*+?{}]".contains(c) => return Err(format!("unexpected pattern token {c}")),
                c => Expr::Char(vec![ClassItem::Range(c, c)], false),
            };
            let repeat = match self.peek() {
                Some('*') => {
                    self.at += 1;
                    Some((0, None))
                }
                Some('+') => {
                    self.at += 1;
                    Some((1, None))
                }
                Some('?') => {
                    self.at += 1;
                    Some((0, Some(1)))
                }
                Some('{') => {
                    self.at += 1;
                    let lo = self.number()?;
                    let hi = if self.peek() == Some(',') {
                        self.at += 1;
                        if self.peek() == Some('}') {
                            None
                        } else {
                            Some(self.number()?)
                        }
                    } else {
                        Some(lo)
                    };
                    if self.take()? != '}' || hi.is_some_and(|n| n < lo) {
                        return Err("invalid repetition bounds".into());
                    }
                    Some((lo, hi))
                }
                _ => None,
            };
            if let Some((lo, hi)) = repeat {
                e = Expr::Repeat(Box::new(e), lo, hi)
            }
            out.push(e);
        }
        Ok(if out.is_empty() {
            Expr::Empty
        } else {
            Expr::Seq(out)
        })
    }
}
impl Expr {
    fn ends(&self, text: &[char], at: usize) -> BTreeSet<usize> {
        let one = |yes: bool, n: usize| {
            if yes {
                BTreeSet::from([n])
            } else {
                BTreeSet::new()
            }
        };
        match self {
            Self::Empty => one(true, at),
            Self::Start => one(at == 0, at),
            Self::End => one(at == text.len(), at),
            Self::Any => one(
                text.get(at)
                    .is_some_and(|c| !matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')),
                at + 1,
            ),
            Self::Char(ranges, neg) => one(
                text.get(at)
                    .is_some_and(|c| ranges.iter().any(|item| item.matches(*c)) != *neg),
                at + 1,
            ),
            Self::Ahead(e, positive) => one(!e.ends(text, at).is_empty() == *positive, at),
            Self::Alt(xs) => xs.iter().flat_map(|e| e.ends(text, at)).collect(),
            Self::Seq(xs) => {
                let mut positions = one(true, at);
                for e in xs {
                    positions = positions
                        .into_iter()
                        .flat_map(|p| e.ends(text, p))
                        .collect();
                }
                positions
            }
            Self::Repeat(e, lo, hi) => {
                let mut positions = one(true, at);
                let mut out = if *lo == 0 {
                    positions.clone()
                } else {
                    BTreeSet::new()
                };
                for n in 1..=hi.unwrap_or(text.len() + lo + 1) {
                    let next: BTreeSet<_> =
                        positions.iter().flat_map(|p| e.ends(text, *p)).collect();
                    if n >= *lo {
                        out.extend(&next);
                    }
                    if next.is_empty() || (next == positions && n >= *lo) {
                        break;
                    }
                    positions = next;
                }
                out
            }
        }
    }
}
pub(crate) struct Pattern(Expr);
impl Pattern {
    pub(crate) fn new(pattern: &str) -> Result<Self, String> {
        let mut p = Parser {
            chars: pattern.chars().collect(),
            at: 0,
        };
        let e = p.expression()?;
        if p.peek().is_some() {
            return Err("unmatched closing group".into());
        }
        Ok(Self(e))
    }
    pub(crate) fn matches(&self, text: &str) -> bool {
        let chars: Vec<_> = text.chars().collect();
        (0..=chars.len()).any(|at| !self.0.ends(&chars, at).is_empty())
    }
}
pub fn matches(pattern: &str, text: &str) -> Result<bool, String> {
    Ok(Pattern::new(pattern)
        .map_err(|e| format!("{pattern:?}: {e}"))?
        .matches(text))
}

pub(crate) fn error(
    phase: crate::Phase,
    cap: &str,
    path: &str,
    message: String,
) -> crate::Diagnostic {
    let mut diagnostic = crate::Diagnostic::new(
        phase,
        "C_PATTERN_INTERNAL",
        cap,
        path,
        format!("cannot compile compiler pattern: {message}"),
    );
    diagnostic.fix =
        "Report the unsupported pattern so the compiler can implement the schema contract.".into();
    diagnostic
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn javascript_character_classes() {
        for c in [
            '\t', '\n', '\u{000b}', '\u{000c}', '\r', ' ', '\u{00a0}', '\u{1680}', '\u{2000}',
            '\u{200a}', '\u{2028}', '\u{2029}', '\u{202f}', '\u{205f}', '\u{3000}', '\u{feff}',
        ] {
            for pattern in [r"^\s$", r"^[\s]$", r"^[^\S]$"] {
                assert!(
                    matches(pattern, &c.to_string()).unwrap(),
                    "{pattern}: {c:?}"
                );
            }
            assert!(!matches(r"^\S$", &c.to_string()).unwrap());
        }
        for c in ['a', '\u{0085}', '\u{180e}', '\u{200b}', '😀'] {
            assert!(!matches(r"^\s$", &c.to_string()).unwrap(), "{c:?}");
            assert!(matches(r"^[\S]$", &c.to_string()).unwrap(), "{c:?}");
        }
        for (pattern, text, valid) in [
            (r"^\d+$", "0123456789", true),
            (r"^\d$", "١", false),
            (r"^[\D]$", "١", true),
            (r"^\w+$", "Az_09", true),
            (r"^\w$", "é", false),
            (r"^[\W]$", "é", true),
            (r"^[a\s\d]+$", "a 2", true),
            (r"^[^\s]+$", "a b", false),
            (r"^[\f\v\b]$", "\u{0008}", true),
        ] {
            assert_eq!(
                matches(pattern, text).unwrap(),
                valid,
                "{pattern}: {text:?}"
            );
        }
    }

    #[test]
    fn class_escapes_agree_with_javascript_unicode_mode() {
        let mut cases = vec![];
        for pattern in [
            r"^\s$",
            r"^\S$",
            r"^\d$",
            r"^\D$",
            r"^\w$",
            r"^\W$",
            r"^[\s\d]$",
            r"^[^\S]$",
            r"^[\f\v\b]$",
        ] {
            for text in [
                "", " ", "\t", "\n", "\r", "\u{000b}", "\u{000c}", "\u{0008}", "\u{0085}",
                "\u{00a0}", "\u{1680}", "\u{180e}", "\u{2000}", "\u{200a}", "\u{200b}", "\u{2028}",
                "\u{2029}", "\u{202f}", "\u{205f}", "\u{3000}", "\u{feff}", "0", "9", "١", "a",
                "_", "é", "😀", "aa",
            ] {
                cases.push((pattern, text));
            }
        }
        let mut command = std::process::Command::new("node");
        command.args(["-e",
            "process.stdout.write(JSON.stringify(JSON.parse(process.argv[1]).map(([p,t])=>new RegExp(p,'u').test(t))))"])
            .arg(serde_json::to_string(&cases).unwrap());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let output = command
            .output()
            .expect("Node is required for the reference checker");
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let expected: Vec<bool> = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(expected.len(), cases.len());
        for ((pattern, text), expected) in cases.into_iter().zip(expected) {
            assert_eq!(
                matches(pattern, text).unwrap(),
                expected,
                "{pattern}: {text:?}"
            );
        }
    }

    #[test]
    fn every_installed_pattern_compiles() {
        fn collect(value: &serde_json::Value, patterns: &mut BTreeSet<String>) {
            match value {
                serde_json::Value::Object(map) => {
                    if let Some(pattern) = map.get("pattern").and_then(|v| v.as_str()) {
                        patterns.insert(pattern.into());
                    }
                    if let Some(properties) =
                        map.get("patternProperties").and_then(|v| v.as_object())
                    {
                        patterns.extend(properties.keys().cloned());
                    }
                    for child in map.values() {
                        collect(child, patterns);
                    }
                }
                serde_json::Value::Array(items) => {
                    for child in items {
                        collect(child, patterns);
                    }
                }
                _ => {}
            }
        }
        fn directory(path: &std::path::Path, patterns: &mut BTreeSet<String>) {
            for entry in std::fs::read_dir(path).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    directory(&path, patterns);
                } else if path
                    .extension()
                    .is_some_and(|extension| extension == "json")
                {
                    collect(&crate::read_json(&path).unwrap(), patterns);
                }
            }
        }
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../capsuleer-schemas");
        let mut patterns = BTreeSet::new();
        for name in ["schemas", "catalogue", "themes"] {
            directory(&root.join(name), &mut patterns);
        }
        // Value-format regex literals live between TOKEN and MENU_DEPTH in the reference.
        // Skip quoted JS strings and comments; keep escaped slashes and slashes inside classes.
        let reference = std::fs::read_to_string(root.join("validate.mjs")).unwrap();
        let formats = reference
            .split_once("const TOKEN = ")
            .unwrap()
            .1
            .split_once("const MENU_DEPTH = ")
            .unwrap()
            .0;
        let chars: Vec<_> = formats.chars().collect();
        let mut at = 0;
        while at < chars.len() {
            let c = chars[at];
            at += 1;
            if ['\'', '"', '`'].contains(&c) {
                while at < chars.len() {
                    let next = chars[at];
                    at += 1;
                    if next == '\\' {
                        at += 1;
                    } else if next == c {
                        break;
                    }
                }
            } else if c == '/' {
                if chars.get(at) == Some(&'/') {
                    while at < chars.len() && chars[at] != '\n' {
                        at += 1;
                    }
                    continue;
                }
                if chars.get(at) == Some(&'*') {
                    at += 1;
                    while at + 1 < chars.len() && !(chars[at] == '*' && chars[at + 1] == '/') {
                        at += 1;
                    }
                    at += 2;
                    continue;
                }
                let start = at;
                let mut class = false;
                loop {
                    let next = *chars.get(at).expect("unclosed reference regex");
                    at += 1;
                    match next {
                        '\\' => at += 1,
                        '[' => class = true,
                        ']' => class = false,
                        '/' if !class => break,
                        _ => {}
                    }
                }
                patterns.insert(chars[start..at - 1].iter().collect());
                let flags = at;
                while chars.get(at).is_some_and(|c| c.is_ascii_alphabetic()) {
                    at += 1;
                }
                let flags: String = chars[flags..at].iter().collect();
                assert!(flags.is_empty() || flags == "u", "unsupported regex flags: {flags}");
            }
        }
        assert!(patterns.contains(r"^https:\/\/[^\s]+$"));
        assert!(patterns.contains(r"^(\d{4})-(\d{2})-(\d{2})$"));
        for pattern in patterns {
            assert!(
                Pattern::new(&pattern).is_ok(),
                "unsupported installed pattern: {pattern:?}"
            );
        }
    }

    #[test]
    fn patterns() {
        for (p, s, want) in [
            ("^[a-z][a-z0-9_-]*(\\.[a-z0-9_-]+)*$", "a.b-c", true),
            ("^[a-z]+$", "bad.UPPER", false),
            ("^(?:0\\.(?=[0-9]*[1-9])[0-9]{1,9})$", "0.000", false),
            ("^(?:0\\.(?=[0-9]*[1-9])[0-9]{1,9})$", "0.001", true),
            ("^[^\\n\\r]+$", "a\nb", false),
        ] {
            assert_eq!(matches(p, s).unwrap(), want, "{p} {s}");
        }
        for unsupported in [
            "(?<x>a)", "(?<=a)b", "(?<!a)b", r"\p{L}", r"(a)\1", r"\_", r"[\s-a]",
        ] {
            assert!(matches(unsupported, "a").is_err(), "{unsupported}");
        }
        for newline in ["\n", "\r", "\u{2028}", "\u{2029}"] {
            assert!(!matches("^.$", newline).unwrap());
        }
    }

    #[test]
    fn named_pointer_negative_lookahead() {
        let pattern = "^(/(?![0-9]+(?:/|$))([^~/]|~[01])*)*$";
        for value in [
            "", "/", "//", "/name", "/01x", "/x/1x", "/~0", "/~1", "/~01", "/a//b", "/😀", "/a\n",
            "/0\n", "/000a",
        ] {
            assert!(matches(pattern, value).unwrap(), "accept {value:?}");
        }
        for value in [
            "name",
            "0",
            "/0",
            "/00",
            "/01",
            "/12/field",
            "/a/1",
            "/~2",
            "/~",
            "/a/~x",
            "/0/",
            "/~1/000",
        ] {
            assert!(!matches(pattern, value).unwrap(), "refuse {value:?}");
        }
        for (pattern, value, want) in [
            ("^(?!a)a$", "a", false),
            ("^(?!a)b$", "b", true),
            ("a(?!b)c", "ac", true),
            ("a(?!b)c", "abc", false),
            ("^(?!(?:a|b)$)[a-z]+$", "ab", true),
            ("^(?!(?:a|b)$)[a-z]+$", "b", false),
        ] {
            assert_eq!(matches(pattern, value).unwrap(), want, "{pattern} {value}");
        }
    }
}

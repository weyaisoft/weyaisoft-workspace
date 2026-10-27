// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
//! The regular-expression subset used by the schema data. Unsupported syntax is an error.
use std::collections::BTreeSet;

#[derive(Clone, Debug)]
enum Expr {
    Empty,
    Char(Vec<(char, char)>, bool),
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
    fn escape(&mut self) -> Result<char, String> {
        match self.take()? {
            'n' => Ok('\n'),
            'r' => Ok('\r'),
            't' => Ok('\t'),
            c if !c.is_ascii_alphanumeric() => Ok(c),
            c => Err(format!("unsupported escape \\{c}")),
        }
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
                            self.escape()?
                        } else {
                            self.take()?
                        };
                        let b = if self.peek() == Some('-')
                            && self.chars.get(self.at + 1) != Some(&']')
                        {
                            self.at += 1;
                            if self.peek() == Some('\\') {
                                self.at += 1;
                                self.escape()?
                            } else {
                                self.take()?
                            }
                        } else {
                            a
                        };
                        ranges.push((a, b));
                    }
                    self.take()?;
                    Expr::Char(ranges, neg)
                }
                '\\' => {
                    let c = self.escape()?;
                    Expr::Char(vec![(c, c)], false)
                }
                c if "*+?{}]".contains(c) => return Err(format!("unexpected pattern token {c}")),
                c => Expr::Char(vec![(c, c)], false),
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
                    .is_some_and(|c| ranges.iter().any(|(a, b)| a <= c && c <= b) != *neg),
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
    Ok(Pattern::new(pattern)?.matches(text))
}

#[cfg(test)]
mod tests {
    use super::*;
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
        for unsupported in ["(?<x>a)", "(?<=a)b", "(?<!a)b", r"\d", r"(a)\1"] {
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

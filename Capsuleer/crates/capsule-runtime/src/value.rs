// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011
//! Run-time values: every value type of REQ-0039, read from JSON by its descriptor and checked against it, plus the
//! unknown and error states. Numbers are exact - decimals are a 9-place fixed point, never a float.
use serde_json::{json, Map, Value as Json};
use std::{cmp::Ordering, collections::BTreeMap};

/// Catalogued error codes (core.json errors) that evaluation raises.
pub const DIV_BY_ZERO: &str = "div_by_zero";
pub const OVERFLOW: &str = "overflow";
pub const REFUSED: &str = "refused";
/// An effect action taken more often than its rate_limit allows (J5).
pub const RATE_LIMITED: &str = "rate_limited";
pub const PARSE_FAILED: &str = "parse_failed";

const SCALE: u128 = 1_000_000_000;
/// 27 whole digits and 9 decimal places, as the Decimal pattern allows.
const LIMIT: u128 = 1_000_000_000_000_000_000_000_000_000_000_000_000;

/// Length of compact canonical JSON, without allocating an encoded buffer. Object order cannot change its size;
/// numbers use the image contract's JavaScript spelling (including integral floats, negative zero and exponents).
pub(crate) fn encoded_len(value: &Value) -> u64 {
    fn string(s: &str) -> u64 {
        2 + s.bytes().map(|b| match b {
            b'"' | b'\\' | 8 | 9 | 10 | 12 | 13 => 2,
            0..=31 => 6,
            _ => 1,
        }).sum::<u64>()
    }
    fn number(n: f64) -> u64 {
        if n == 0.0 { return 1; }
        let raw = serde_json::to_string(&n.abs()).expect("a value's JSON numbers are finite");
        let (mantissa, exponent) = raw.split_once('e').map(|(m,e)| (m,e.parse::<i32>().unwrap())).unwrap_or((&raw,0));
        let point = mantissa.find('.').unwrap_or(mantissa.len()) as i32;
        let digits = mantissa.replace('.', "");
        let leading = digits.bytes().take_while(|b| *b == b'0').count();
        let len = digits[leading..].trim_end_matches('0').len() as i32;
        let k = point + exponent - leading as i32;
        let size = if k > 0 && k <= 21 { k.max(len + i32::from(k < len)) }
            else if k <= 0 && k > -6 { 2 - k + len }
            else { len + i32::from(len > 1) + 2 + (k - 1).abs().to_string().len() as i32 };
        size as u64 + u64::from(n < 0.0)
    }
    fn json(v: &Json) -> u64 {
        match v {
            Json::Null => 4,
            Json::Bool(b) => if *b { 4 } else { 5 },
            Json::Number(n) => number(n.as_f64().expect("a value's JSON numbers are finite")),
            Json::String(s) => string(s),
            Json::Array(items) => 2 + items.len().saturating_sub(1) as u64 + items.iter().map(json).sum::<u64>(),
            Json::Object(fields) => 2 + fields.len().saturating_sub(1) as u64
                + fields.iter().map(|(k,v)| string(k) + 1 + json(v)).sum::<u64>(),
        }
    }
    json(&value.to_json())
}
/// JSON integers are JavaScript numbers; beyond this they stop being exact.
pub(crate) const MAX_SAFE: i64 = 9_007_199_254_740_991;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rounding {
    Floor,
    Ceil,
    TowardZero,
    HalfEven,
}
impl Rounding {
    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "floor" => Self::Floor,
            "ceil" => Self::Ceil,
            "toward_zero" => Self::TowardZero,
            "half_even" => Self::HalfEven,
            _ => return None,
        })
    }
    /// The magnitude q + r/d (r below d) rounded to a whole number, None past u128; negative says the true value is
    /// below zero.
    pub(crate) fn apply(self, q: u128, r: u128, d: u128, negative: bool) -> Option<u128> {
        let up = r > 0
            && match self {
                Self::TowardZero => false,
                Self::Floor => negative,
                Self::Ceil => !negative,
                // r against d - r is 2r against d without doubling r.
                Self::HalfEven => r.cmp(&(d - r)).then((q & 1 == 1).cmp(&false)) == Ordering::Greater,
            };
        q.checked_add(up as u128)
    }
}

/// a * b / d on magnitudes with a 256-bit product, so no intermediate overflows: (quotient, remainder).
fn mul_div(a: u128, b: u128, d: u128) -> Option<(u128, u128)> {
    const LOW: u128 = u64::MAX as u128;
    let (a1, a0, b1, b0) = (a >> 64, a & LOW, b >> 64, b & LOW);
    let (p00, p01, p10, p11) = (a0 * b0, a0 * b1, a1 * b0, a1 * b1);
    let mid = (p00 >> 64) + (p01 & LOW) + (p10 & LOW);
    let lo = (p00 & LOW) | (mid << 64);
    let hi = p11.checked_add(p01 >> 64)?.checked_add(p10 >> 64)?.checked_add(mid >> 64)?;
    let (mut q, mut r) = (0u128, 0u128);
    for i in (0..256).rev() {
        let bit = if i >= 128 { (hi >> (i - 128)) & 1 } else { (lo >> i) & 1 };
        r = r.checked_mul(2)? | bit;
        let take = r >= d;
        if take {
            r -= d;
        }
        if i >= 128 && take {
            return None;
        }
        if i < 128 {
            q |= (take as u128) << i;
        }
    }
    Some((q, r))
}

/// An exact decimal: the value times 10^9, and how a parsed one was written (its decimal places and a minus on zero),
/// so it writes back as it was read, and a built list of parsed decimals ["1", "1.0"] stays unique, as the written one
/// is. Equality and order are by value; a computed decimal writes in its shortest form.
#[derive(Clone, Copy, Debug)]
pub struct Decimal(i128, Written);
#[derive(Clone, Copy, Debug, Default)]
struct Written {
    places: u8,
    minus: bool,
}
impl PartialEq for Decimal {
    fn eq(&self, other: &Self) -> bool {
        self.0 == other.0
    }
}
impl Eq for Decimal {}
impl PartialOrd for Decimal {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Decimal {
    fn cmp(&self, other: &Self) -> Ordering {
        self.0.cmp(&other.0)
    }
}
impl std::hash::Hash for Decimal {
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        self.0.hash(state);
    }
}
impl Decimal {
    pub fn parse(text: &str) -> Option<Self> {
        let (negative, body) = match text.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, text),
        };
        let (whole, fraction) = body.split_once('.').unwrap_or((body, ""));
        let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
        if !digits(whole)
            || (whole.len() > 1 && whole.starts_with('0'))
            || whole.len() > 27
            || (body.contains('.') && (!digits(fraction) || fraction.len() > 9))
        {
            return None;
        }
        let raw = whole.parse::<i128>().ok()?.checked_mul(SCALE as i128)?.checked_add(format!("{fraction:0<9}").parse::<i128>().ok()?)?;
        // At most nine places, checked above.
        Some(Self(if negative { -raw } else { raw }, Written { places: fraction.len() as u8, minus: negative && raw == 0 }))
    }
    pub fn from_int(n: i64) -> Self {
        // |i64| * 10^9 is below 10^28, far inside i128.
        Self(i128::from(n) * SCALE as i128, Written::default())
    }
    fn checked(raw: i128) -> Option<Self> {
        (raw.unsigned_abs() < LIMIT).then_some(Self(raw, Written::default()))
    }
    fn signed(magnitude: u128, negative: bool) -> Option<Self> {
        let raw = i128::try_from(magnitude).ok()?;
        Self::checked(if negative { -raw } else { raw })
    }
    pub fn add(self, other: Self) -> Option<Self> {
        Self::checked(self.0.checked_add(other.0)?)
    }
    pub fn sub(self, other: Self) -> Option<Self> {
        Self::checked(self.0.checked_sub(other.0)?)
    }
    pub fn mul(self, other: Self, mode: Rounding) -> Option<Self> {
        let negative = (self.0 < 0) != (other.0 < 0);
        let (q, r) = mul_div(self.0.unsigned_abs(), other.0.unsigned_abs(), SCALE)?;
        Self::signed(mode.apply(q, r, SCALE, negative)?, negative)
    }
    /// The caller refuses a zero divisor; None here is overflow.
    pub fn div(self, other: Self, mode: Rounding) -> Option<Self> {
        let negative = (self.0 < 0) != (other.0 < 0);
        let d = other.0.unsigned_abs();
        let (q, r) = mul_div(self.0.unsigned_abs(), SCALE, d)?;
        Self::signed(mode.apply(q, r, d, negative)?, negative)
    }
    /// self * num / den in one exact step, rounded once.
    pub fn scale(self, num: Self, den: Self, mode: Rounding) -> Option<Self> {
        let negative = (self.0 < 0) ^ (num.0 < 0) ^ (den.0 < 0);
        let d = den.0.unsigned_abs();
        let (q, r) = mul_div(self.0.unsigned_abs(), num.0.unsigned_abs(), d)?;
        Self::signed(mode.apply(q, r, d, negative)?, negative)
    }
    /// The nearest multiple of quantum (above zero) by mode.
    pub fn round_to(self, quantum: Self, mode: Rounding) -> Option<Self> {
        let q = quantum.0.unsigned_abs();
        let m = self.0.unsigned_abs();
        let n = mode.apply(m.checked_div(q)?, m.checked_rem(q)?, q, self.0 < 0)?;
        Self::signed(n.checked_mul(q)?, self.0 < 0)
    }
    /// Self written to quantum's decimal places, as the round op gives it (FAIL-0113): rounded to 0.01, 12.5 writes as
    /// 12.50, so money worked out by logic shows its pence. The value is unchanged.
    pub fn written_to(self, quantum: Self) -> Self {
        Self(self.0, Written { places: quantum.1.places, ..self.1 })
    }
    /// The remainder of self / other with self's sign (exact: both share the nine-place scale). The caller refuses a zero
    /// divisor.
    pub fn rem(self, other: Self) -> Option<Self> {
        Self::checked(self.0.checked_rem(other.0)?)
    }
    pub fn neg(self) -> Option<Self> {
        Self::checked(self.0.checked_neg()?)
    }
    pub fn is_zero(self) -> bool {
        self.0 == 0
    }
    /// The whole number this is, if it is one.
    pub fn whole(self) -> Option<i64> {
        (self.0 % SCALE as i128 == 0).then(|| i64::try_from(self.0 / SCALE as i128).ok()).flatten()
    }
}
impl std::fmt::Display for Decimal {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        let m = self.0.unsigned_abs();
        let sign = if self.0 < 0 || self.1.minus { "-" } else { "" };
        let fraction = format!("{:09}", m % SCALE);
        let shortest = fraction.trim_end_matches('0').len();
        let fraction = &fraction[..shortest.max(usize::from(self.1.places))];
        if fraction.is_empty() {
            write!(f, "{sign}{}", m / SCALE)
        } else {
            write!(f, "{sign}{}.{fraction}", m / SCALE)
        }
    }
}

/// A Gregorian calendar date, as days since 1970-01-01.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Date(pub i64);
impl Date {
    pub fn parse(text: &str) -> Option<Self> {
        let b = text.as_bytes();
        if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
            return None;
        }
        let number = |s: &str| s.bytes().all(|c| c.is_ascii_digit()).then(|| s.parse::<i64>().ok()).flatten();
        let (y, m, d) = (number(&text[..4])?, number(&text[5..7])?, number(&text[8..])?);
        ((1..=12).contains(&m) && d >= 1 && d <= crate::time::month_days(y, m)).then(|| Self(crate::time::days_from_civil(y, m, d)))
    }
    /// The date, if its year has four digits: 0000-01-01 to 9999-12-31, checked as a day count so no calendar sum
    /// runs on a day count past them.
    pub fn checked(days: i64) -> Option<Self> {
        let (first, last) = (crate::time::days_from_civil(0, 1, 1), crate::time::days_from_civil(9999, 12, 31));
        (first..=last).contains(&days).then_some(Self(days))
    }
}
impl std::fmt::Display for Date {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        let (y, m, d) = crate::time::civil_from_days(self.0);
        write!(f, "{y:04}-{m:02}-{d:02}")
    }
}

/// An interval over one numeric type; an absent bound is an open end.
#[derive(Clone, Debug, PartialEq)]
pub struct Interval {
    pub lo: Option<Value>,
    pub hi: Option<Value>,
    pub lo_inclusive: bool,
    pub hi_inclusive: bool,
    pub best: Option<Value>,
}

/// A known value. Records and maps are keyed, so two values with the same fields in any order are equal.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Bool(bool),
    Int { value: i64, unit: Option<String> },
    Decimal { value: Decimal, unit: String },
    Duration(i64),
    Timestamp(i64),
    Date(Date),
    TimeOfDay(i64),
    Zone(String),
    Text(String),
    Choice(String),
    /// "#rrggbb", "#rrggbbaa" or a theme token reference {"token": name}.
    Colour(Json),
    Length(String),
    Ref(String),
    List(Vec<Value>),
    Map(BTreeMap<String, Value>),
    Record(BTreeMap<String, Value>),
    Optional(Option<Box<Value>>),
    Union { case: String, value: Box<Value> },
    Interval(Box<Interval>),
    /// A signal that fired in this evaluation.
    Signal,
    /// A design part style, menu or keymap, as written.
    Data { kind: String, value: Json },
    /// A secret capsule's handle, never its value.
    Secret { capsule: String, revision: i64 },
}

/// A value on a port: known, unknown (with why) or an error (with a catalogued code and why).
#[derive(Clone, Debug, PartialEq)]
pub enum Runtime {
    Known(Value),
    Unknown(String),
    Error { code: String, reason: String },
}
impl Runtime {
    pub fn unknown(reason: impl Into<String>) -> Self {
        Self::Unknown(clip(reason.into()))
    }
    pub fn error(code: &str, reason: impl Into<String>) -> Self {
        Self::Error { code: code.into(), reason: clip(reason.into()) }
    }
    pub fn known(&self) -> Option<&Value> {
        match self {
            Self::Known(v) => Some(v),
            _ => None,
        }
    }
    pub fn is_true(&self) -> bool {
        self == &Self::Known(Value::Bool(true))
    }
    /// The value-types Runtime form: {state, value} or {state, reason} or {state, code, reason}.
    pub fn to_json(&self) -> Json {
        match self {
            Self::Known(v) => json!({"state": "known", "value": v.to_json()}),
            Self::Unknown(reason) => json!({"state": "unknown", "reason": reason}),
            Self::Error { code, reason } => json!({"state": "error", "code": code, "reason": reason}),
        }
    }
}
/// Why a value doesn't conform to its descriptor, with the catalogued code a run gives it.
#[derive(Clone, Debug, PartialEq)]
pub struct Fault {
    pub code: &'static str,
    pub reason: String,
}
impl Fault {
    /// A structured value whose shape doesn't hold together: parse_failed.
    fn malformed(reason: impl Into<String>) -> Self {
        Self { code: PARSE_FAILED, reason: reason.into() }
    }
}
/// Any other fault is a mismatch with the declared type: refused.
impl From<String> for Fault {
    fn from(reason: String) -> Self {
        Self { code: REFUSED, reason }
    }
}
impl From<&str> for Fault {
    fn from(reason: &str) -> Self {
        reason.to_string().into()
    }
}

/// A menu, keymap or style value, checked against the definition its kind names (menu.schema.json's Menu,
/// keymap.schema.json's Keymap, design.schema.json's PartStyle) by the compiler's own schema checker over the schemas
/// this runtime ships, as the compiler checks a stored value of that kind: every constraint the schemas state -
/// fields, array limits, patterns, ranges and enums - with no copy of them here.
fn structured(kind: &str, v: &Json) -> Result<(), String> {
    let (schema, def) = match kind {
        "style" => ("design", "PartStyle"),
        "menu" => ("menu", "Menu"),
        _ => ("keymap", "Keymap"),
    };
    owned(&format!("urn:capsuleer:{schema}:1"), def, v).map_err(|e| format!("not a {kind}: {e}"))
}
const VALUE_TYPES: &str = "urn:capsuleer:value-types:1";
/// Checks a value against a definition one of the shipped schemas owns (its $id and $defs name), with the compiler's
/// own schema checker: every constraint the definition states - patterns, lengths, enums, ranges - and no copy here.
fn owned(schema: &str, def: &str, v: &Json) -> Result<(), String> {
    match crate::digest::check(schema, &format!("/$defs/{def}"), v)?.first() {
        Some(e) => Err(format!("{} {}", e.path, e.message)),
        None => Ok(()),
    }
}
/// Whether a list's items, as written, are distinct by the compiler's own uniqueItems check: its plain canonical
/// same(), the comparison its types phase uses for a list's unique, so every written field and spelling counts.
fn distinct(items: Vec<Json>) -> Result<bool, Fault> {
    let schemas = crate::digest::schemas().map_err(Fault::malformed)?;
    let schema = json!({"uniqueItems": true});
    Ok(schemas.check(&schema, &Json::Array(items), "$", &schema, "").is_empty())
}
/// Every unique list in a value written as JSON, its items compared as written, before reading fills in defaults (an
/// interval's omitted inclusive flags) that would make distinct items look alike; nested lists included.
fn written_unique(vt: &Json, v: &Json) -> Result<(), Fault> {
    match (kind(vt), v) {
        ("list", Json::Array(items)) => {
            if vt["unique"] == true && !distinct(items.clone())? {
                return Err("the list's items repeat".into());
            }
            items.iter().try_for_each(|x| written_unique(&vt["item"], x))
        }
        ("map", Json::Object(o)) => o.values().try_for_each(|x| written_unique(&vt["value"], x)),
        ("object", Json::Object(o)) => o.iter().try_for_each(|(key, x)| written_unique(&vt["fields"][key], x)),
        ("optional", x) => written_unique(&vt["of"], x),
        ("union", Json::Object(o)) => written_unique(&vt["cases"][o.get("case").and_then(Json::as_str).unwrap_or("")], &o["value"]),
        ("interval", Json::Object(o)) => ["lo", "hi", "best"].into_iter().filter_map(|key| o.get(key)).try_for_each(|x| written_unique(&vt["of"], x)),
        _ => Ok(()),
    }
}
/// A run-time value checked against value-types' Runtime definition, through the shared checker.
pub(crate) fn runtime_shape(r: &Runtime) -> Result<(), String> {
    owned(VALUE_TYPES, "Runtime", &r.to_json())
}
/// A string checked against a value-types definition (Token, DottedId or Decimal), as a malformed-value fault.
pub(crate) fn owned_text(def: &str, what: &str, text: &str) -> Result<(), Fault> {
    owned(VALUE_TYPES, def, &Json::String(text.into())).map_err(|e| Fault::malformed(format!("{what} {text:?} is not a {def}: {e}")))
}
/// A run-time value's reason within the top of data.text_bytes's range in the shipped setting catalogue, which no
/// world's value is above (survey D12, issue 985: the reason's own 200 is gone). One longer is cut at a character and
/// says so (REQ-0010 point 4), never cut silently. An error_reason port then carries it within the world's value
/// (reason_on).
fn clip(text: String) -> String {
    match crate::ceiling("data.text_bytes") {
        Some(most) => crate::files::reason_within(text, most as usize),
        None => text,
    }
}
/// A reason as an error_reason port carries it: within the port's max_bytes, which names data.text_bytes (core 36), so
/// the world's value.
pub(crate) fn reason_on(ports: &[crate::Port], reason: String) -> String {
    match ports.iter().find(|p| p.name == "error_reason").and_then(|p| size_bound(&p.value_type, "max_bytes")) {
        Some(most) => crate::files::reason_within(reason, most as usize),
        None => reason,
    }
}

fn kind(vt: &Json) -> &str {
    vt["kind"].as_str().unwrap_or("")
}
/// A JSON integer as JavaScript reads it, within the safe range: 3 and 3.0 alike, never 3.5. Every whole number the
/// runtime reads from an image - a port value, a setting or an op's limit - is read through this.
pub(crate) fn integer(v: &Json) -> Option<i64> {
    // A range comparison, not abs(): i64::MIN has no absolute value in i64.
    v.as_i64().or_else(|| v.as_f64().filter(|n| n.fract() == 0.0 && n.abs() <= MAX_SAFE as f64).map(|n| n as i64)).filter(|n| (-MAX_SAFE..=MAX_SAFE).contains(n))
}
/// A descriptor's integer bound at its real size: one past the safe range still bounds (a min of 2^53 admits no value
/// this runtime holds). A bound that isn't a whole number is refused rather than ignored.
fn bound(vt: &Json, key: &str) -> Result<Option<i128>, Fault> {
    match &vt[key] {
        Json::Null => Ok(None),
        // A size bound naming a platform limit (core 35, REQ-0010). Image::load gives every bound in the image the
        // world's value, platform.settings's own (step 4); a type from outside an image (the shipped catalogue's) takes
        // the catalogue's default.
        Json::Object(o) if o.contains_key("limit") => {
            let id = o["limit"].as_str().unwrap_or("");
            crate::limit_default(id).map(|n| Some(i128::from(n))).ok_or_else(|| format!("the descriptor's {key} names {id}, which is no platform limit").into())
        }
        // Exact for every JSON integer serde_json reads as one; a larger one is read as a float, which as i128 is its
        // whole value, saturating far past any length or value here.
        v => v.as_i64().map(i128::from).or_else(|| v.as_u64().map(i128::from)).or_else(|| v.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i128)).map(Some).ok_or_else(|| format!("the descriptor's {key} {v} is not a whole number").into()),
    }
}
/// A size bound as a whole number, a named platform limit's included, or None when there is none or it isn't one.
pub(crate) fn size_bound(vt: &Json, key: &str) -> Option<u64> {
    bound(vt, key).ok().flatten().and_then(|n| u64::try_from(n).ok())
}
/// ZoneType describes the zone's shape only in prose (no schema definition owns it), so it stays here, matching the
/// compiler's types phase.
pub(crate) fn zone_shape(s: &str) -> bool {
    s.split('/').all(|p| {
        p.as_bytes().first().is_some_and(u8::is_ascii_alphabetic) && p.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'+' || c == b'-')
    })
}

impl Value {
    /// Reads a value written as JSON by its descriptor, refusing anything that doesn't conform.
    pub fn parse(vt: &Json, v: &Json) -> Result<Self, String> {
        let value = Self::read(vt, v)?;
        written_unique(vt, v).map_err(|f| f.reason)?;
        value.conforms(vt)?;
        Ok(value)
    }
    fn read(vt: &Json, v: &Json) -> Result<Self, String> {
        let k = kind(vt);
        let text = || v.as_str().map(str::to_string).ok_or_else(|| format!("expected {k} text"));
        let whole = || integer(v).ok_or_else(|| format!("expected {k} as a whole number"));
        Ok(match k {
            "bool" => Self::Bool(v.as_bool().ok_or("expected true or false")?),
            "int" => Self::Int { value: whole()?, unit: vt["unit"].as_str().map(str::to_string) },
            // The spelling is value-types' Decimal definition; Decimal::parse then reads the checked string.
            "decimal" => Self::Decimal {
                value: v
                    .as_str()
                    .ok_or("expected an exact decimal string".to_string())
                    .and_then(|t| owned_text("Decimal", "decimal", t).map_err(|f| f.reason))
                    .and_then(|_| v.as_str().and_then(Decimal::parse).ok_or("expected an exact decimal string".to_string()))?,
                unit: vt["unit"].as_str().unwrap_or("").into(),
            },
            "duration" => Self::Duration(whole()?),
            "timestamp" => Self::Timestamp(whole()?),
            "time_of_day" => Self::TimeOfDay(whole()?),
            "date" => Self::Date(v.as_str().and_then(Date::parse).ok_or("expected a calendar date YYYY-MM-DD")?),
            "zone" => Self::Zone(text()?),
            "text" => Self::Text(text()?),
            "choice" => Self::Choice(text()?),
            "length" => Self::Length(text()?),
            "ref" => Self::Ref(text()?),
            "colour" => Self::Colour(v.clone()),
            "style" | "menu" | "keymap" => Self::Data { kind: k.into(), value: v.as_object().map(|_| v.clone()).ok_or_else(|| format!("expected a {k} record"))? },
            "list" => Self::List(v.as_array().ok_or("expected a list")?.iter().map(|x| Self::read(&vt["item"], x)).collect::<Result<_, _>>()?),
            "map" | "object" => {
                let fields = v.as_object().ok_or("expected a record")?;
                let mut out = BTreeMap::new();
                for (key, x) in fields {
                    let t = if k == "map" { &vt["value"] } else { vt["fields"].get(key).ok_or_else(|| format!("unknown field {key}"))? };
                    out.insert(key.clone(), Self::read(t, x)?);
                }
                if k == "map" {
                    Self::Map(out)
                } else {
                    Self::Record(out)
                }
            }
            "optional" => Self::Optional(if v.is_null() { None } else { Some(Box::new(Self::read(&vt["of"], v)?)) }),
            "union" => {
                let o = v.as_object().filter(|o| o.keys().all(|k| k == "case" || k == "value")).ok_or("expected a tagged union {case, value}")?;
                let case = o.get("case").and_then(Json::as_str).ok_or("union is missing its case")?;
                let t = vt["cases"].get(case).ok_or_else(|| format!("unknown union case {case}"))?;
                Self::Union { case: case.into(), value: Box::new(Self::read(t, o.get("value").ok_or("union is missing its value")?)?) }
            }
            "interval" => {
                let o = v.as_object().ok_or("expected an interval record")?;
                if let Some(k) = o.keys().find(|k| !["lo", "hi", "best", "lo_inclusive", "hi_inclusive"].contains(&k.as_str())) {
                    return Err(format!("unknown interval field {k}"));
                }
                let bound = |key: &str| o.get(key).map(|x| Self::read(&vt["of"], x)).transpose();
                let flag = |key: &str| o.get(key).map_or(Ok(true), |x| x.as_bool().ok_or(format!("{key} must be true or false")));
                Self::Interval(Box::new(Interval { lo: bound("lo")?, hi: bound("hi")?, lo_inclusive: flag("lo_inclusive")?, hi_inclusive: flag("hi_inclusive")?, best: bound("best")? }))
            }
            "signal" => return Err("a signal has no written value".into()),
            "secret" => return Err("a secret has no written value; only its capsule gives its handle".into()),
            other => return Err(format!("unknown value type {other}")),
        })
    }

    /// Checks a value the runtime holds against a descriptor: kind, unit, bounds, formats and every nested value. A
    /// unique list's repeats aren't checked again: they were checked on the JSON as written when the list entered, and
    /// no op makes a unique list of new items (sort and filter keep a checked list's items; map's list isn't unique).
    pub fn conforms(&self, vt: &Json) -> Result<(), String> {
        self.held(vt).map_err(|f| f.reason)
    }
    pub(crate) fn held(&self, vt: &Json) -> Result<(), Fault> {
        self.checked(vt, false)
    }
    /// Checks a value a host built, with the fault's code: parse_failed when a structured value's shape doesn't hold
    /// together, refused when a value doesn't match its declared kind, unit or bounds. A built value has no written
    /// form, so a unique list compares its items in the form the value writes (to_json, where a decimal keeps the
    /// spelling it was parsed from): two built values that are the same value repeat.
    pub fn check(&self, vt: &Json) -> Result<(), Fault> {
        self.checked(vt, true)
    }
    fn checked(&self, vt: &Json, built: bool) -> Result<(), Fault> {
        let k = kind(vt);
        let int_bound = |key: &str| bound(vt, key);
        let dec_bound = |key: &str| vt[key].as_str().and_then(Decimal::parse);
        match (k, self) {
            ("bool", Self::Bool(_)) | ("signal", Self::Signal) => Ok(()),
            ("int", Self::Int { value, unit }) => {
                if !(-MAX_SAFE..=MAX_SAFE).contains(value) {
                    return Err(format!("{value} is outside the safe integer range").into());
                }
                if unit.as_deref() != vt["unit"].as_str() {
                    return Err(format!("unit {} where {} is declared", unit.as_deref().unwrap_or("none"), vt["unit"].as_str().unwrap_or("none")).into());
                }
                let special = vt["special"].as_array().is_some_and(|s| s.iter().any(|x| integer(&x["value"]) == Some(*value)));
                let (lo, hi) = (int_bound("min")?, int_bound("max")?);
                if !special && (lo.is_some_and(|m| i128::from(*value) < m) || hi.is_some_and(|m| i128::from(*value) > m)) {
                    return Err(format!("{value} is outside the declared bounds").into());
                }
                Ok(())
            }
            ("decimal", Self::Decimal { value, unit }) => {
                if Some(unit.as_str()) != vt["unit"].as_str() {
                    return Err(format!("unit {unit} where {} is declared", vt["unit"].as_str().unwrap_or("none")).into());
                }
                if dec_bound("min").is_some_and(|m| *value < m) || dec_bound("max").is_some_and(|m| *value > m) {
                    return Err(format!("{value} is outside the declared bounds").into());
                }
                Ok(())
            }
            ("duration", Self::Duration(ms)) => {
                if !(-MAX_SAFE..=MAX_SAFE).contains(ms) {
                    return Err(format!("{ms} ms is outside the safe integer range").into());
                }
                let (lo, hi) = (int_bound("min_ms")?, int_bound("max_ms")?);
                if lo.is_some_and(|m| i128::from(*ms) < m) || hi.is_some_and(|m| i128::from(*ms) > m) {
                    return Err(format!("{ms} ms is outside the declared bounds").into());
                }
                Ok(())
            }
            ("timestamp", Self::Timestamp(ms)) => {
                if (0..=MAX_SAFE).contains(ms) {
                    Ok(())
                } else {
                    Err("a timestamp is milliseconds since 1970".into())
                }
            }
            ("time_of_day", Self::TimeOfDay(ms)) => {
                if (0..=86_399_999).contains(ms) {
                    Ok(())
                } else {
                    Err("a time of day is 0 to 86399999 ms".into())
                }
            }
            ("date", Self::Date(d)) => Date::checked(d.0).map(|_| ()).ok_or("a date's year has four digits".into()),
            ("zone", Self::Zone(z)) => {
                if zone_shape(z) {
                    Ok(())
                } else {
                    Err(format!("{z} is not an IANA-shaped zone name").into())
                }
            }
            ("text", Self::Text(t)) => {
                if int_bound("max_bytes")?.is_some_and(|m| t.len() as i128 > m) {
                    return Err("text exceeds its byte limit".into());
                }
                match vt["format"].as_str() {
                    // TextType says a token text is a Token and a text_key a dotted key: value-types' own definitions.
                    Some("token") => owned_text("Token", "text", t),
                    Some("text_key") => owned_text("DottedId", "text key", t),
                    // An https URL is stated only in TextType's prose, with no definition to check against.
                    Some("uri") if !t.strip_prefix("https://").is_some_and(|r| !r.is_empty() && !r.chars().any(|c| c.is_whitespace() || c == '\u{feff}')) => {
                        Err(Fault::malformed(format!("{t:?} is not an https address")))
                    }
                    _ => Ok(()),
                }
            }
            ("choice", Self::Choice(c)) => {
                if vt["values"].as_array().is_some_and(|v| v.iter().any(|x| x == c.as_str())) {
                    Ok(())
                } else {
                    Err(format!("{c} is not a declared choice").into())
                }
            }
            // design.schema.json's Colour: #rrggbb, #rrggbbaa, or a theme token reference whose name is a Token.
            ("colour", Self::Colour(c)) => owned("urn:capsuleer:design:1", "Colour", c).map_err(|e| Fault::malformed(format!("not a colour: {e}"))),
            ("length", Self::Length(l)) => {
                let (digits, unit) = if l == "auto" {
                    ("0", "auto")
                } else if let Some(n) = l.strip_suffix("px") {
                    (n, "px")
                } else if let Some(n) = l.strip_suffix('%') {
                    (n, "percent")
                } else {
                    ("", "")
                };
                if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) || !vt["units"].as_array().is_some_and(|u| u.iter().any(|x| x == unit)) {
                    return Err(format!("{l} is not an allowed length").into());
                }
                let px = digits.parse::<i128>().unwrap_or(i128::MAX);
                if unit == "px" && (int_bound("min_px")?.is_some_and(|m| px < m) || int_bound("max_px")?.is_some_and(|m| px > m)) {
                    return Err(format!("{l} is outside the declared bounds").into());
                }
                Ok(())
            }
            // RefType: a DottedId, or a Token for tokens and parts.
            ("ref", Self::Ref(r)) => owned_text(if matches!(vt["to"].as_str(), Some("token" | "part")) { "Token" } else { "DottedId" }, "reference", r),
            ("list", Self::List(items)) => {
                if int_bound("max_items")?.is_some_and(|m| items.len() as i128 > m) || (items.len() as i128) < int_bound("min_items")?.unwrap_or(0) {
                    return Err(format!("{} items is outside the list's bounds", items.len()).into());
                }
                if built && vt["unique"] == true && !distinct(items.iter().map(Self::to_json).collect())? {
                    return Err("the list's items repeat".into());
                }
                items.iter().try_for_each(|x| x.checked(&vt["item"], built))
            }
            ("map", Self::Map(entries)) => {
                if int_bound("max_entries")?.is_some_and(|m| entries.len() as i128 > m) {
                    return Err("too many map entries".to_string().into());
                }
                // MapType's keys are Tokens.
                entries.iter().try_for_each(|(key, x)| owned_text("Token", "map key", key).and_then(|_| x.checked(&vt["value"], built)))
            }
            ("object", Self::Record(fields)) => {
                if let Some(r) = vt["required"].as_array().and_then(|r| r.iter().filter_map(Json::as_str).find(|r| !fields.contains_key(*r))) {
                    return Err(Fault::malformed(format!("missing {r}")));
                }
                fields.iter().try_for_each(|(key, x)| x.checked(vt["fields"].get(key).ok_or_else(|| Fault::malformed(format!("unknown field {key}")))?, built))
            }
            ("optional", Self::Optional(inner)) => inner.as_ref().map_or(Ok(()), |x| x.checked(&vt["of"], built)),
            ("union", Self::Union { case, value }) => value.checked(vt["cases"].get(case).ok_or_else(|| Fault::malformed(format!("unknown union case {case}")))?, built),
            ("interval", Self::Interval(i)) => {
                for x in [&i.lo, &i.hi, &i.best].into_iter().flatten() {
                    x.checked(&vt["of"], built)?;
                }
                if i.best.is_some() && vt["with_best"] != true {
                    return Err(Fault::malformed("best needs with_best"));
                }
                if let (Some(lo), Some(hi)) = (&i.lo, &i.hi) {
                    if lo.order(hi)? == Ordering::Greater {
                        return Err("the interval's lo is above its hi".into());
                    }
                }
                if let Some(best) = &i.best {
                    if i.lo.as_ref().map_or(Ok(false), |lo| best.order(lo).map(|o| o == Ordering::Less || (o.is_eq() && !i.lo_inclusive)))?
                        || i.hi.as_ref().map_or(Ok(false), |hi| best.order(hi).map(|o| o == Ordering::Greater || (o.is_eq() && !i.hi_inclusive)))?
                    {
                        return Err("the interval's best is outside its bounds".into());
                    }
                }
                Ok(())
            }
            ("style" | "menu" | "keymap", Self::Data { kind: d, value }) if d == k => structured(k, value).map_err(Fault::malformed),
            ("secret", Self::Secret { .. }) => Ok(()),
            _ => Err(format!("a {} value where {k} is declared", self.kind()).into()),
        }
    }

    pub fn kind(&self) -> &str {
        match self {
            Self::Bool(_) => "bool",
            Self::Int { .. } => "int",
            Self::Decimal { .. } => "decimal",
            Self::Duration(_) => "duration",
            Self::Timestamp(_) => "timestamp",
            Self::Date(_) => "date",
            Self::TimeOfDay(_) => "time_of_day",
            Self::Zone(_) => "zone",
            Self::Text(_) => "text",
            Self::Choice(_) => "choice",
            Self::Colour(_) => "colour",
            Self::Length(_) => "length",
            Self::Ref(_) => "ref",
            Self::List(_) => "list",
            Self::Map(_) => "map",
            Self::Record(_) => "object",
            Self::Optional(_) => "optional",
            Self::Union { .. } => "union",
            Self::Interval(_) => "interval",
            Self::Signal => "signal",
            Self::Data { kind, .. } => kind,
            Self::Secret { .. } => "secret",
        }
    }

    /// The order of two values of one ordered kind and unit; anything else is a mismatch.
    pub fn order(&self, other: &Self) -> Result<Ordering, String> {
        match (self, other) {
            (Self::Int { value: a, unit: u }, Self::Int { value: b, unit: v }) if u == v => Ok(a.cmp(b)),
            (Self::Decimal { value: a, unit: u }, Self::Decimal { value: b, unit: v }) if u == v => Ok(a.cmp(b)),
            (Self::Duration(a), Self::Duration(b)) | (Self::Timestamp(a), Self::Timestamp(b)) | (Self::TimeOfDay(a), Self::TimeOfDay(b)) => Ok(a.cmp(b)),
            (Self::Date(a), Self::Date(b)) => Ok(a.cmp(b)),
            _ => Err(format!("{} and {} can't be ordered together", self.described(), other.described())),
        }
    }
    /// The kind, with its unit where it has one, for mismatch reasons.
    pub fn described(&self) -> String {
        match self {
            Self::Int { unit: Some(u), .. } | Self::Decimal { unit: u, .. } => format!("{} in {u}", self.kind()),
            _ => self.kind().into(),
        }
    }

    pub fn to_json(&self) -> Json {
        match self {
            Self::Bool(b) => json!(b),
            Self::Int { value, .. } | Self::Duration(value) | Self::Timestamp(value) | Self::TimeOfDay(value) => json!(value),
            Self::Decimal { value, .. } => json!(value.to_string()),
            Self::Date(d) => json!(d.to_string()),
            Self::Zone(s) | Self::Text(s) | Self::Choice(s) | Self::Length(s) | Self::Ref(s) => json!(s),
            Self::Colour(j) | Self::Data { value: j, .. } => j.clone(),
            Self::List(items) => Json::Array(items.iter().map(Self::to_json).collect()),
            Self::Map(m) | Self::Record(m) => Json::Object(m.iter().map(|(k, v)| (k.clone(), v.to_json())).collect::<Map<_, _>>()),
            Self::Optional(inner) => inner.as_ref().map_or(Json::Null, |v| v.to_json()),
            Self::Union { case, value } => json!({"case": case, "value": value.to_json()}),
            Self::Interval(i) => {
                let mut o = Map::new();
                for (key, bound) in [("lo", &i.lo), ("hi", &i.hi), ("best", &i.best)] {
                    if let Some(b) = bound {
                        o.insert(key.into(), b.to_json());
                    }
                }
                for (key, flag) in [("lo_inclusive", i.lo_inclusive), ("hi_inclusive", i.hi_inclusive)] {
                    if !flag {
                        o.insert(key.into(), json!(false));
                    }
                }
                Json::Object(o)
            }
            Self::Signal => json!({"signal": true}),
            Self::Secret { capsule, revision } => json!({"secret": {"capsule": capsule, "revision": revision}}),
        }
    }
}

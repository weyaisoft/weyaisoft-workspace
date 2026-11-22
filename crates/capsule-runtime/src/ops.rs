// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011
//! The catalogue's program ops. An op given an error yields that error and one given an unknown yields unknown on
//! every output, unless the op is defined over them: select, fallback, all, any, emit and the stateful ops.
use crate::{
    time::{fixed_offset, DAY_MS},
    value::{integer, Date, Decimal, Interval, Rounding, Runtime, Value, DIV_BY_ZERO, MAX_SAFE, OVERFLOW, PARSE_FAILED, REFUSED},
    natural, Emit, Image, Port,
};
use serde_json::Value as Json;
use std::{cmp::Ordering, collections::BTreeMap};

pub(crate) type Ins = BTreeMap<String, Vec<Runtime>>;
pub(crate) type Outs = BTreeMap<String, Runtime>;

pub(crate) struct Node<'a> {
    pub id: &'a str,
    pub revision: i64,
    pub op: &'a Json,
    pub ports: &'a [Port],
}
pub(crate) struct Ctx<'a> {
    pub image: &'a Image,
    pub locale: &'a str,
    /// The run's recorded time in ms since 1970, when the host gives one.
    pub at: Option<i64>,
    /// The content of the files the person picked, by hash, as the host gave them with the run (goal 28e).
    pub files: &'a BTreeMap<String, String>,
}
#[derive(Default)]
pub(crate) struct Effects {
    pub emit: Option<Emit>,
    pub failure: Option<(String, String)>,
    /// Content csv_write made, by hash, for the host to keep (goal 28e).
    pub made: Vec<(String, String)>,
}
/// What a stateful node remembers between evaluations.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum State {
    Latch(bool),
    Sample(Runtime),
    Peak(Value),
    Cache(Value, Option<i64>),
    Window(Vec<i64>),
    /// When a running timer is next due.
    Timer(Option<i64>),
    /// When the cycle started, how many levels it has once a walk has found its last, and the last level walked (its
    /// index and value), which the next evaluation walks on from.
    Cycle { start: i64, levels: Option<u64>, walked: Option<(u64, Decimal)> },
}

fn refused(reason: impl Into<String>) -> Runtime {
    Runtime::error(REFUSED, reason)
}
fn one<'a>(ins: &'a Ins, port: &str) -> Option<&'a Runtime> {
    ins.get(port).and_then(|v| v.first())
}
fn fired(ins: &Ins, port: &str) -> bool {
    one(ins, port).is_some_and(|r| r.known() == Some(&Value::Signal))
}
fn need(ins: &Ins, port: &str) -> Runtime {
    one(ins, port).cloned().unwrap_or_else(|| Runtime::unknown(format!("input {port} has no writer")))
}
fn get<'a>(ins: &'a Ins, port: &str) -> Result<&'a Value, Runtime> {
    match one(ins, port) {
        Some(Runtime::Known(v)) => Ok(v),
        Some(other) => Err(other.clone()),
        None => Err(Runtime::unknown(format!("input {port} has no writer"))),
    }
}
/// The first error among the inputs, else the first unknown.
fn blocked<'a>(values: impl Iterator<Item = &'a Runtime> + Clone) -> Option<Runtime> {
    values.clone().find(|r| matches!(r, Runtime::Error { .. })).or_else(|| values.into_iter().find(|r| matches!(r, Runtime::Unknown(_)))).cloned()
}
fn out(port: &str, r: Runtime) -> Outs {
    BTreeMap::from([(port.to_string(), r)])
}
fn known(port: &str, v: Value) -> Result<Outs, Runtime> {
    Ok(out(port, Runtime::Known(v)))
}
fn every(node: &Node, r: Runtime) -> Outs {
    node.ports.iter().filter(|p| !p.input).map(|p| (p.name.clone(), r.clone())).collect()
}
fn param<'a>(node: &'a Node, key: &str) -> &'a str {
    node.op[key].as_str().unwrap_or("")
}
fn flag(node: &Node, key: &str) -> bool {
    node.op[key].as_bool().unwrap_or(true)
}

pub(crate) fn apply(node: &Node, ins: &Ins, state: &mut Option<State>, cx: &Ctx, fx: &mut Effects) -> Outs {
    let name = param(node, "name");
    match name {
        "select" => return out("out", need(ins, if one(ins, "when").is_some_and(Runtime::is_true) { "then" } else { "else" })),
        "fallback" => {
            let v = need(ins, "value");
            return out("out", if v.known().is_some() { v } else { need(ins, "otherwise") });
        }
        "all" | "any" => {
            let values = ins.get("in").map(Vec::as_slice).unwrap_or(&[]);
            let decisive = Runtime::Known(Value::Bool(name == "any"));
            let r = if values.is_empty() {
                Runtime::unknown("input in has no writer")
            } else if values.iter().any(|r| r == &decisive) {
                decisive
            } else {
                blocked(values.iter()).unwrap_or(Runtime::Known(Value::Bool(name == "all")))
            };
            return out("out", r);
        }
        "disabled" => return every(node, Runtime::unknown("the node is switched off")),
        // The one op that reads an unknown or an error as a value (V1, core 28).
        "is_known" => return out("out", Runtime::Known(Value::Bool(one(ins, "value").is_some_and(|r| r.known().is_some())))),
        "clock" => return out("out", cx.at.map_or_else(|| Runtime::unknown("the run has no recorded clock time"), |t| Runtime::Known(Value::Timestamp(t)))),
        "emit" => {
            if ins.get("when").is_some_and(|w| w.iter().any(Runtime::is_true)) {
                let payload = ins.iter().filter(|(p, _)| p.as_str() != "when").filter_map(|(p, v)| Some((p.clone(), v.first()?.clone()))).collect();
                fx.emit = Some(Emit { capsule: node.id.into(), event: param(node, "event").into(), payload });
            }
            return Outs::new();
        }
        "latch" => {
            let was = matches!(state, Some(State::Latch(true)));
            let now = if one(ins, "reset").is_some_and(Runtime::is_true) { false } else { was || one(ins, "set").is_some_and(Runtime::is_true) };
            *state = Some(State::Latch(now));
            return out("out", Runtime::Known(Value::Bool(now)));
        }
        "sample" => {
            if fired(ins, "take") {
                *state = Some(State::Sample(need(ins, "value")));
            }
            return out("out", match state {
                Some(State::Sample(r)) => r.clone(),
                _ => Runtime::unknown("no take signal yet"),
            });
        }
        "peak" => {
            if fired(ins, "reset") {
                *state = None;
            }
            let v = match get(ins, "value") {
                Ok(v) => v,
                Err(r) => return out("out", r),
            };
            let high = match state {
                Some(State::Peak(p)) => match v.order(p) {
                    Ok(o) => {
                        if o == Ordering::Greater {
                            v.clone()
                        } else {
                            p.clone()
                        }
                    }
                    Err(e) => return out("out", refused(e)),
                },
                _ => v.clone(),
            };
            *state = Some(State::Peak(high.clone()));
            return out("out", Runtime::Known(high));
        }
        "cache" => {
            let v = need(ins, "value");
            if let Runtime::Known(x) = &v {
                *state = Some(State::Cache(x.clone(), cx.at));
                return out("out", v);
            }
            return out("out", match state {
                Some(State::Cache(x, Some(t))) if cx.at.and_then(|now| now.checked_sub(*t)).is_some_and(|age| age <= node.op["max_age_ms"].as_i64().or_else(|| integer(&node.op["max_age_ms"])).unwrap_or(0)) => Runtime::Known(x.clone()),
                Some(State::Cache(..)) => Runtime::unknown("the cached value is older than max_age_ms"),
                _ => v,
            });
        }
        "count_in_window" => {
            if let Some(e @ Runtime::Error { .. }) = one(ins, "in") {
                return out("out", e.clone());
            }
            let Some(now) = cx.at else { return out("out", Runtime::unknown("the run has no recorded clock time")) };
            let mut times = match state.take() {
                Some(State::Window(t)) => t,
                _ => vec![],
            };
            if fired(ins, "in") {
                times.push(now);
            }
            // A window past i64 holds every signal.
            let window = natural(&node.op["window_ms"]).map_or(0, |w| i64::try_from(w).unwrap_or(i64::MAX));
            times.retain(|t| now.checked_sub(*t).is_some_and(|age| age < window));
            let count = Value::Decimal { value: Decimal::from_int(times.len() as i64), unit: "count".into() };
            *state = Some(State::Window(times));
            return out("out", Runtime::Known(count));
        }
        "timer" => {
            if let Some(e) = ["start", "stop", "reset"].iter().filter_map(|p| one(ins, p)).find(|r| matches!(r, Runtime::Error { .. })) {
                return out("due", e.clone());
            }
            let Some(now) = cx.at else { return out("due", Runtime::unknown("the run has no recorded clock time")) };
            let Some(every) = natural(&node.op["duration_ms"]).filter(|d| *d >= 1) else {
                return out("due", refused("the timer's duration_ms is not a whole number of ms above zero"));
            };
            // A due time `periods` durations after `base`, or None past the timestamp range (an overflow).
            let due_at = |base: i64, periods: u64| {
                every.checked_mul(periods).and_then(|ms| i64::try_from(ms).ok()).and_then(|ms| base.checked_add(ms)).filter(|t| *t <= MAX_SAFE)
            };
            // stop wins: a timer stopped in this evaluation doesn't fire, even at its due time, and start or reset beside
            // it don't run it again.
            if fired(ins, "stop") {
                *state = Some(State::Timer(None));
                return out("due", Runtime::unknown("the timer is stopped"));
            }
            let mut next = match state.take() {
                Some(State::Timer(next)) => next,
                _ => None,
            };
            let running = next.is_some();
            let mut overflowed = false;
            // Due when the recorded time reaches the due time; a repeating timer is next due one period after the last
            // due time it passed, so a late evaluation fires once rather than once per missed period.
            let due = match next {
                Some(t) if now >= t => {
                    next = None;
                    if node.op["repeat"] == true {
                        // now is at or after t, so the difference is a whole number of ms from 0 up.
                        let late = now.checked_sub(t).and_then(|ms| u64::try_from(ms).ok());
                        next = late.and_then(|ms| (ms / every).checked_add(1)).and_then(|periods| due_at(t, periods));
                        overflowed |= next.is_none();
                    }
                    Runtime::Known(Value::Signal)
                }
                _ => Runtime::unknown("the timer isn't due"),
            };
            // start runs a stopped timer, and reset starts a running one's count again.
            if fired(ins, "start") && next.is_none() || fired(ins, "reset") && running {
                next = due_at(now, 1);
                overflowed |= next.is_none();
            }
            *state = Some(State::Timer(next));
            // A due time past the timestamp range stops the timer with a coded overflow.
            return out("due", if overflowed { overflow() } else { due });
        }
        "cycle" => {
            let Some(now) = cx.at else { return out("out", Runtime::unknown("the run has no recorded clock time")) };
            let (start, levels, walked) = match state.take() {
                Some(State::Cycle { start, levels, walked }) => (start, levels, walked),
                _ => (now, None, None),
            };
            let r = cycle(node, now.checked_sub(start).map_or(0, |ms| ms.max(0)), levels, walked);
            let (levels, walked) = r.as_ref().map_or((levels, walked), |(_, n, w)| (*n, Some(*w)));
            *state = Some(State::Cycle { start, levels, walked });
            return out("out", r.map_or_else(|e| e, |(v, ..)| Runtime::Known(v)));
        }
        _ => {}
    }
    if let Some(r) = blocked(ins.values().flatten()) {
        return every(node, r);
    }
    if ins.values().flatten().any(|r| matches!(r, Runtime::Known(Value::Secret { .. }))) {
        return every(node, refused("no op may read a secret"));
    }
    pure(name, node, ins, cx, fx).unwrap_or_else(|r| every(node, r))
}

fn pure(name: &str, node: &Node, ins: &Ins, cx: &Ctx, fx: &mut Effects) -> Result<Outs, Runtime> {
    let op = node.op;
    match name {
        "const" => known("out", Value::parse(&op["value_type"], &op["value"]).map_err(|e| Runtime::error(PARSE_FAILED, e))?),
        "secret" => known("out", Value::Secret { capsule: node.id.into(), revision: node.revision }),
        "fail" => {
            let (code, key) = (param(node, "code"), param(node, "reason_key"));
            let reason = cx.image.text(cx.locale, key).unwrap_or(key).to_string();
            fx.failure = Some((code.into(), reason.clone()));
            // error_reason is held to data.text_bytes (core 36): a longer reason is cut and says so.
            let reason = crate::files::reason_within(reason, crate::files::Limits::of(cx.image).text_bytes);
            Ok(BTreeMap::from([("error_code".into(), Runtime::Known(Value::Text(code.into()))), ("error_reason".into(), Runtime::Known(Value::Text(reason)))]))
        }
        "not" => match get(ins, "in")? {
            Value::Bool(b) => known("out", Value::Bool(!b)),
            v => Err(refused(format!("not needs a bool, not {}", v.kind()))),
        },
        "compare" => {
            let (a, b) = (get(ins, "a")?, get(ins, "b")?);
            let r = match param(node, "cmp") {
                cmp @ ("eq" | "ne") if a.described() == b.described() => (a == b) == (cmp == "eq"),
                "eq" | "ne" => return Err(refused(format!("{} and {} can't be compared", a.described(), b.described()))),
                cmp => {
                    let o = a.order(b).map_err(refused)?;
                    match cmp {
                        "lt" => o.is_lt(),
                        "le" => o.is_le(),
                        "gt" => o.is_gt(),
                        "ge" => o.is_ge(),
                        _ => return Err(refused(format!("unknown comparison {cmp}"))),
                    }
                }
            };
            known("out", Value::Bool(r))
        }
        "range" => {
            let (v, lo, hi) = (get(ins, "value")?, get(ins, "lo")?, get(ins, "hi")?);
            let (above, below) = (v.order(lo).map_err(refused)?, v.order(hi).map_err(refused)?);
            known("out", Value::Bool((above.is_gt() || (above.is_eq() && flag(node, "lo_inclusive"))) && (below.is_lt() || (below.is_eq() && flag(node, "hi_inclusive")))))
        }
        "member" => match get(ins, "value")? {
            Value::Text(t) | Value::Choice(t) => known("out", Value::Bool(op["values"].as_array().is_some_and(|v| v.iter().any(|x| x == t.as_str())))),
            v => Err(refused(format!("member needs text or a choice, not {}", v.kind()))),
        },
        "math" => match param(node, "fn") {
            f @ ("abs" | "neg") => known("out", unary(f, get(ins, "a")?)?),
            f => known("out", arith(f, get(ins, "a")?, get(ins, "b")?)?),
        },
        "clamp" => {
            let (v, lo, hi) = (get(ins, "value")?, get(ins, "lo")?, get(ins, "hi")?);
            if lo.order(hi).map_err(refused)?.is_gt() {
                return Err(refused("clamp's lo is above its hi"));
            }
            let v = if v.order(lo).map_err(refused)?.is_lt() {
                lo
            } else if v.order(hi).map_err(refused)?.is_gt() {
                hi
            } else {
                v
            };
            known("out", v.clone())
        }
        "round" => match get(ins, "value")? {
            Value::Decimal { value, unit } => {
                let quantum = Decimal::parse(param(node, "quantum")).filter(|q| *q > Decimal::from_int(0)).ok_or_else(|| refused("round's quantum is not a decimal above zero"))?;
                let mode = Rounding::parse(param(node, "mode")).ok_or_else(|| refused("unknown rounding mode"))?;
                known("out", Value::Decimal { value: value.round_to(quantum, mode).ok_or_else(overflow)?.written_to(quantum), unit: unit.clone() })
            }
            v => Err(refused(format!("round needs a decimal, not {}", v.kind()))),
        },
        "convert" => convert(node, cx.image, get(ins, "value")?),
        "record_get" => match get(ins, "record")? {
            Value::Record(fields) => {
                let field = param(node, "field");
                let required = op["value_type"]["required"].as_array().is_some_and(|r| r.iter().any(|x| x == field));
                if required {
                    known("out", fields.get(field).cloned().ok_or_else(|| refused(format!("the record has no {field}")))?)
                } else {
                    known("out", Value::Optional(fields.get(field).cloned().map(Box::new)))
                }
            }
            v => Err(refused(format!("record_get needs a record, not {}", v.kind()))),
        },
        "record_make" => {
            let mut fields = BTreeMap::new();
            for (field, _) in op["value_type"]["fields"].as_object().into_iter().flatten() {
                let port = op["field_ports"][field].as_str().unwrap_or(field);
                if one(ins, port).is_some() {
                    fields.insert(field.clone(), get(ins, port)?.clone());
                }
            }
            known("out", Value::Record(fields))
        }
        // A copy of record with each named field replaced by its input (V3, core 28).
        "record_with" => match get(ins, "record")? {
            Value::Record(fields) => {
                let mut fields = fields.clone();
                for field in op["fields"].as_array().into_iter().flatten().filter_map(Json::as_str) {
                    fields.insert(field.to_string(), get(ins, field)?.clone());
                }
                known("out", Value::Record(fields))
            }
            v => Err(refused(format!("record_with needs a record, not {}", v.kind()))),
        },
        "list" => match get(ins, "items")? {
            Value::List(items) => list(node, ins, items),
            v => Err(refused(format!("list needs a list, not {}", v.kind()))),
        },
        "map_get" | "map_put" | "map_keys" => {
            let Value::Map(map) = get(ins, "map")? else { return Err(refused(format!("{} needs a map", op["name"]))) };
            let key = || match get(ins, "key")? {
                Value::Text(t) => Ok(t.clone()),
                v => Err(refused(format!("key is a {}, not text", v.kind()))),
            };
            match op["name"].as_str() {
                Some("map_get") => {
                    let found = map.get(&key()?);
                    Ok(BTreeMap::from([
                        ("found".into(), Runtime::Known(Value::Bool(found.is_some()))),
                        ("out".into(), Runtime::Known(Value::Optional(found.cloned().map(Box::new)))),
                    ]))
                }
                // A new entry past max_entries is refused when out is checked against value_type.
                Some("map_put") => {
                    let mut map = map.clone();
                    map.insert(key()?, get(ins, "value")?.clone());
                    known("out", Value::Map(map))
                }
                _ => known("out", Value::List(map.keys().map(|k| Value::Text(k.clone())).collect())),
            }
        }
        "optional_make" => known("out", Value::Optional(Some(Box::new(get(ins, "value")?.clone())))),
        "optional_read" => match get(ins, "value")? {
            Value::Optional(inner) => Ok(BTreeMap::from([
                ("present".into(), Runtime::Known(Value::Bool(inner.is_some()))),
                (
                    "out".into(),
                    Runtime::Known(match inner {
                        Some(v) => (**v).clone(),
                        None => get(ins, "fallback")?.clone(),
                    }),
                ),
            ])),
            v => Err(refused(format!("optional_read needs an optional, not {}", v.kind()))),
        },
        "union_make" => known("out", Value::Union { case: param(node, "case").into(), value: Box::new(get(ins, "value")?.clone()) }),
        "union_read" => match get(ins, "value")? {
            Value::Union { case, value } => {
                let matched = case == param(node, "case");
                Ok(BTreeMap::from([("matched".into(), Runtime::Known(Value::Bool(matched))), ("out".into(), Runtime::Known(Value::Optional(matched.then(|| value.clone()))))]))
            }
            v => Err(refused(format!("union_read needs a union, not {}", v.kind()))),
        },
        "interval_make" => {
            let bound = |port: &str| one(ins, port).map(|_| get(ins, port).cloned()).transpose();
            known("out", Value::Interval(Box::new(Interval { lo: bound("lo")?, hi: bound("hi")?, lo_inclusive: flag(node, "lo_inclusive"), hi_inclusive: flag(node, "hi_inclusive"), best: bound("best")? })))
        }
        "interval_read" => match get(ins, "value")? {
            Value::Interval(i) => {
                let opt = |b: &Option<Value>| Runtime::Known(Value::Optional(b.clone().map(Box::new)));
                Ok(BTreeMap::from([
                    ("lo".into(), opt(&i.lo)),
                    ("hi".into(), opt(&i.hi)),
                    ("best".into(), opt(&i.best)),
                    ("lo_inclusive".into(), Runtime::Known(Value::Bool(i.lo_inclusive))),
                    ("hi_inclusive".into(), Runtime::Known(Value::Bool(i.hi_inclusive))),
                    ("width".into(), Runtime::Known(Value::Optional(match (&i.lo, &i.hi) {
                        (Some(Value::Timestamp(lo)), Some(Value::Timestamp(hi))) => Some(Box::new(Value::Duration(hi.checked_sub(*lo).ok_or_else(overflow)?))),
                        (Some(lo), Some(hi)) => Some(Box::new(arith("sub", hi, lo)?)),
                        _ => None,
                    }))),
                ]))
            }
            v => Err(refused(format!("interval_read needs an interval, not {}", v.kind()))),
        },
        "interval_math" => match (get(ins, "a")?, get(ins, "b")?) {
            (Value::Interval(a), Value::Interval(b)) if param(node, "fn") == "intersect" => match intersection(a, b)? {
                Some(i) => known("out", Value::Interval(Box::new(i))),
                None => Err(Runtime::unknown("the intervals share no value")),
            },
            (Value::Interval(a), Value::Interval(b)) => known("out", Value::Interval(Box::new(interval_math(param(node, "fn"), a, b)?))),
            (a, b) => Err(refused(format!("interval_math needs two intervals, not {} and {}", a.kind(), b.kind()))),
        },
        "interval_contains" => match (get(ins, "interval")?, get(ins, "value")?) {
            (Value::Interval(i), v) => known("out", Value::Bool(holds(i, v).map_err(refused)?)),
            (v, _) => Err(refused(format!("interval_contains needs an interval, not {}", v.kind()))),
        },
        "interval_overlaps" => match (get(ins, "a")?, get(ins, "b")?) {
            (Value::Interval(a), Value::Interval(b)) => known("out", Value::Bool(intersection(a, b)?.is_some())),
            (a, b) => Err(refused(format!("interval_overlaps needs two intervals, not {} and {}", a.kind(), b.kind()))),
        },
        // Below lo gives lo, above hi gives hi; past an exclusive bound there is no nearest value, so it is refused.
        "interval_clamp" => match (get(ins, "interval")?, get(ins, "value")?) {
            (Value::Interval(i), v) => {
                let below = i.lo.as_ref().map_or(Ok(false), |lo| v.order(lo).map(|o| o.is_lt() || (o.is_eq() && !i.lo_inclusive))).map_err(refused)?;
                let above = i.hi.as_ref().map_or(Ok(false), |hi| v.order(hi).map(|o| o.is_gt() || (o.is_eq() && !i.hi_inclusive))).map_err(refused)?;
                let (edge, inclusive) = match (below, above) {
                    (true, _) => (i.lo.as_ref(), i.lo_inclusive),
                    (_, true) => (i.hi.as_ref(), i.hi_inclusive),
                    _ => (Some(v), true),
                };
                match edge {
                    Some(edge) if inclusive && holds(i, edge).map_err(refused)? => known("out", edge.clone()),
                    _ => Err(refused(format!("{} lies past an exclusive bound of the interval, which holds no nearest value", v.described()))),
                }
            }
            (v, _) => Err(refused(format!("interval_clamp needs an interval, not {}", v.kind()))),
        },
        "date_add" => match (get(ins, "date")?, get(ins, "days")?, get(ins, "zone")?) {
            // Civil days don't depend on the zone's offset, so no zone rules are needed here.
            (Value::Date(d), Value::Int { value, .. }, Value::Zone(_)) => known("out", Value::Date(d.0.checked_add(*value).and_then(Date::checked).ok_or_else(overflow)?)),
            _ => Err(refused("date_add needs a date, whole days and a zone")),
        },
        "time_add" => match (get(ins, "at")?, get(ins, "duration")?, get(ins, "zone")?) {
            (Value::Timestamp(t), Value::Duration(d), Value::Zone(_)) => {
                let r = if param(node, "fn") == "sub" { t.checked_sub(*d) } else { t.checked_add(*d) };
                known("out", Value::Timestamp(r.ok_or_else(overflow)?))
            }
            _ => Err(refused("time_add needs a timestamp, a duration and a zone")),
        },
        // A duration is never negative, so a to at or before from gives zero. Timestamps are safe integers from 0 up, so the
        // difference of two always fits a duration's safe range.
        "time_between" => match (get(ins, "from")?, get(ins, "to")?) {
            (Value::Timestamp(from), Value::Timestamp(to)) => known("out", Value::Duration(to.checked_sub(*from).filter(|d| *d <= MAX_SAFE).ok_or_else(overflow)?.max(0))),
            _ => Err(refused("time_between needs two timestamps")),
        },
        "time_at" => match (get(ins, "date")?, get(ins, "time")?, get(ins, "zone")?) {
            (Value::Date(d), Value::TimeOfDay(ms), Value::Zone(z)) => {
                let local = d.0.checked_mul(DAY_MS).and_then(|x| x.checked_add(*ms)).ok_or_else(overflow)?;
                let at = match (fixed_offset(z), cx.image.zones.get(z.as_str())) {
                    (Some(offset), _) => local.checked_sub(offset).ok_or_else(overflow)?,
                    // A local time the clocks skip or repeat names no one instant, so it is refused rather than guessed.
                    (None, Some(rules)) => match rules.instants(local)[..] {
                        [at] => at,
                        [] => return Err(refused(format!("{d} {} doesn't happen in {z}: the clocks skip it", clock(*ms)))),
                        _ => return Err(refused(format!("{d} {} happens twice in {z}: the clocks repeat it", clock(*ms)))),
                    },
                    (None, None) => return Err(unpinned(z)),
                };
                known("out", Value::Timestamp(at))
            }
            _ => Err(refused("time_at needs a date, a time of day and a zone")),
        },
        "time_parts" => match (get(ins, "at")?, get(ins, "zone")?) {
            (Value::Timestamp(t), Value::Zone(z)) => {
                let offset = match (fixed_offset(z), cx.image.zones.get(z.as_str())) {
                    (Some(offset), _) => offset,
                    (None, Some(rules)) => rules.offset_at(*t),
                    (None, None) => return Err(unpinned(z)),
                };
                let local = t.checked_add(offset).ok_or_else(overflow)?;
                let date = Date::checked(local.div_euclid(DAY_MS)).ok_or_else(overflow)?;
                Ok(BTreeMap::from([("date".into(), Runtime::Known(Value::Date(date))), ("time".into(), Runtime::Known(Value::TimeOfDay(local.rem_euclid(DAY_MS))))]))
            }
            _ => Err(refused("time_parts needs a timestamp and a zone")),
        },
        "format" => match get(ins, "args")? {
            Value::Record(args) => known("out", Value::Text(format(node, cx, args)?)),
            v => Err(refused(format!("format needs a record of args, not {}", v.kind()))),
        },
        // Tokens, text keys and choices joined by a catalogued separator (V10, core 28).
        "join" => match get(ins, "items")? {
            Value::List(items) => {
                let separator = match param(node, "separator") {
                    "none" => "",
                    "space" => " ",
                    "comma" => ",",
                    "comma_space" => ", ",
                    "dot" => ".",
                    "slash" => "/",
                    "colon" => ":",
                    "dash" => "-",
                    "underscore" => "_",
                    "pipe" => "|",
                    other => return Err(refused(format!("unknown separator {other}"))),
                };
                let parts = items.iter().map(|v| match v {
                    Value::Text(t) | Value::Choice(t) => Ok(t.as_str()),
                    v => Err(refused(format!("join takes text or choices, not {}", v.kind()))),
                }).collect::<Result<Vec<_>, _>>()?;
                // The text's byte limit is checked against the out port, like any output.
                known("out", Value::Text(parts.join(separator)))
            }
            v => Err(refused(format!("join needs a list, not {}", v.kind()))),
        },
        // Goal 28e: a picked file's content as records, and records as content (src/files.rs).
        "csv_read" => {
            let text = crate::files::content(cx.files, get(ins, "file")?)?;
            let (records, refused, rows) = crate::files::read(&op["value_type"], &op["csv"], text, &crate::files::Limits::of(cx.image))?;
            Ok(BTreeMap::from([
                ("records".into(), Runtime::Known(Value::List(records))),
                ("refused".into(), Runtime::Known(Value::List(refused))),
                ("rows".into(), Runtime::Known(Value::Int { value: rows, unit: Some("count".into()) })),
            ]))
        }
        "csv_write" => {
            let Value::List(items) = get(ins, "items")? else { return Err(refused("csv_write needs a list")) };
            let Value::Text(name) = get(ins, "name")? else { return Err(refused("csv_write needs a name")) };
            let text = crate::files::write(&op["value_type"], &op["csv"], items, &crate::files::Limits::of(cx.image))?;
            let file = crate::files::handle(name, "text/csv", &text);
            fx.made.push((capsule_compiler::content_hash(text.as_bytes()), text));
            known("file", file)
        }
        // A list of records keyed by one of their fields, matched by its value as text, as a table's key is.
        "records_find" | "records_put" | "records_remove" => {
            let Value::List(items) = get(ins, "items")? else { return Err(refused(format!("{} needs a list", op["name"]))) };
            let field = param(node, "key");
            let key_of = |item: &Value| -> Result<String, Runtime> {
                match item {
                    Value::Record(fields) => match fields.get(field) {
                        Some(Value::Text(s) | Value::Choice(s)) => Ok(s.clone()),
                        Some(Value::Int { value, .. }) => Ok(value.to_string()),
                        Some(Value::Date(d)) => Ok(d.to_string()),
                        Some(v) => Err(refused(format!("key {field} is a {}, not text, an int, a choice or a date", v.kind()))),
                        None => Err(refused(format!("an item has no key {field}"))),
                    },
                    v => Err(refused(format!("an item is a {}, not a record", v.kind()))),
                }
            };
            let key = match op["name"].as_str() {
                Some("records_put") => key_of(get(ins, "record")?)?,
                _ => match get(ins, "key")? { Value::Text(t) => t.clone(), v => return Err(refused(format!("key is a {}, not text", v.kind()))) },
            };
            let mut place = None;
            for (i, item) in items.iter().enumerate() {
                if key_of(item)? == key { place = Some(i); break; }
            }
            match op["name"].as_str() {
                Some("records_find") => Ok(BTreeMap::from([
                    ("found".into(), Runtime::Known(Value::Bool(place.is_some()))),
                    ("out".into(), Runtime::Known(Value::Optional(place.map(|i| Box::new(items[i].clone()))))),
                ])),
                Some("records_put") => {
                    let mut out = items.clone();
                    let record = get(ins, "record")?.clone();
                    match place { Some(i) => out[i] = record, None => out.push(record) }
                    known("out", Value::List(out))
                }
                _ => {
                    let mut out = Vec::with_capacity(items.len());
                    for item in items { if key_of(item)? != key { out.push(item.clone()); } }
                    known("out", Value::List(out))
                }
            }
        }
        "sort" => match get(ins, "items")? {
            Value::List(items) => {
                // sort by (core 28): records ordered by one required field.
                let by = op["by"].as_str();
                let key = |x: &Value| -> Result<Value, Runtime> {
                    match (by, x) {
                        (None, x) => Ok(x.clone()),
                        (Some(field), Value::Record(fields)) => fields.get(field).cloned().ok_or_else(|| refused(format!("an item has no {field}"))),
                        (Some(_), x) => Err(refused(format!("sort by needs records, not {}", x.kind()))),
                    }
                };
                let keys = items.iter().map(key).collect::<Result<Vec<_>, _>>()?;
                if let Some(first) = keys.first() {
                    keys.iter().try_for_each(|x| x.order(first).map(|_| ())).map_err(refused)?;
                }
                let mut sorted: Vec<(Value, Value)> = keys.into_iter().zip(items.iter().cloned()).collect();
                let desc = param(node, "order") == "desc";
                sorted.sort_by(|(a, _), (b, _)| {
                    let o = a.order(b).unwrap_or(Ordering::Equal);
                    if desc {
                        o.reverse()
                    } else {
                        o
                    }
                });
                known("out", Value::List(sorted.into_iter().map(|(_, x)| x).collect()))
            }
            v => Err(refused(format!("sort needs a list, not {}", v.kind()))),
        },
        other => Err(refused(format!("op {other} doesn't run in a program evaluation"))),
    }
}

fn overflow() -> Runtime {
    Runtime::error(OVERFLOW, "the exact result is outside the supported range")
}

fn unpinned(zone: &str) -> Runtime {
    refused(format!("the image pins no rules for zone {zone}; only UTC and fixed Etc/GMT offsets are known"))
}
/// A time of day in ms as hh:mm:ss, with the ms when there are any.
fn clock(ms: i64) -> String {
    let hms = format!("{:02}:{:02}:{:02}", ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60);
    if ms % 1000 == 0 {
        hms
    } else {
        format!("{hms}.{:03}", ms % 1000)
    }
}

/// x / y rounded half to even, None for a zero divisor or a quotient past i64 (i64::MIN / -1).
fn int_div(x: i64, y: i64) -> Option<i64> {
    let (n, d) = (x.unsigned_abs(), y.unsigned_abs());
    let negative = (x < 0) != (y < 0);
    let m = Rounding::HalfEven.apply(u128::from(n.checked_div(d)?), u128::from(n % d), u128::from(d), negative)?;
    let m = i128::try_from(m).ok()?;
    i64::try_from(if negative { -m } else { m }).ok()
}

/// add, sub, mul, div, min or max of two values of one numeric kind and unit. An inexact mul or div rounds half to
/// even at the type's precision (whole numbers, or nine decimal places).
pub(crate) fn arith(f: &str, a: &Value, b: &Value) -> Result<Value, Runtime> {
    let whole = |x: i64, y: i64| -> Result<i64, Runtime> {
        let r = match f {
            "add" => x.checked_add(y),
            "sub" => x.checked_sub(y),
            "mul" => x.checked_mul(y),
            "div" | "mod" if y == 0 => return Err(Runtime::error(DIV_BY_ZERO, "division by zero")),
            "div" => int_div(x, y),
            "mod" => x.checked_rem(y),
            "min" => Some(x.min(y)),
            "max" => Some(x.max(y)),
            _ => return Err(refused(format!("unknown arithmetic {f}"))),
        };
        r.filter(|r| (-MAX_SAFE..=MAX_SAFE).contains(r)).ok_or_else(overflow)
    };
    let scaling = matches!(f, "mul" | "div");
    // The unit of the result: one shared unit, or for mul and div the scale rule (V8).
    let unit = |u: Option<&str>, v: Option<&str>| -> Option<Option<String>> {
        if scaling { scaled_unit(f, u, v) } else { (u == v).then(|| u.map(str::to_string)) }
    };
    let mismatch = || refused(if scaling {
        format!("{f} of {} by {} has no unit: one side must be in none or ratio", a.described(), b.described())
    } else {
        format!("{} and {} don't share one numeric type and unit", a.described(), b.described())
    });
    match (a, b) {
        (Value::Int { value: x, unit: u }, Value::Int { value: y, unit: v }) => {
            let unit = unit(u.as_deref(), v.as_deref()).ok_or_else(mismatch)?;
            Ok(Value::Int { value: whole(*x, *y)?, unit })
        }
        // Milliseconds by milliseconds has no unit (V8): durations and times only add, subtract and compare.
        (Value::Duration(_), Value::Duration(_)) | (Value::Timestamp(_), Value::Timestamp(_)) if scaling => Err(mismatch()),
        (Value::Duration(x), Value::Duration(y)) => Ok(Value::Duration(whole(*x, *y)?)),
        (Value::Timestamp(x), Value::Timestamp(y)) => Ok(Value::Timestamp(whole(*x, *y)?)),
        (Value::Decimal { value: x, unit: u }, Value::Decimal { value: y, unit: v }) => {
            let unit = unit(Some(u), Some(v)).flatten().ok_or_else(mismatch)?;
            let r = match f {
                "add" => x.add(*y),
                "sub" => x.sub(*y),
                "mul" => x.mul(*y, Rounding::HalfEven),
                "div" | "mod" if y.is_zero() => return Err(Runtime::error(DIV_BY_ZERO, "division by zero")),
                "div" => x.div(*y, Rounding::HalfEven),
                "mod" => x.rem(*y),
                "min" => Some(*x.min(y)),
                "max" => Some(*x.max(y)),
                _ => return Err(refused(format!("unknown arithmetic {f}"))),
            };
            Ok(Value::Decimal { value: r.ok_or_else(overflow)?, unit })
        }
        _ => Err(refused(format!("{} and {} don't share one numeric type and unit", a.described(), b.described()))),
    }
}

/// The unit a mul or div gives (V8): one side in none or ratio (an int's absent unit counts as none) and the result in
/// the other side's unit; div needs that side to be b. None when neither side is. capc applies the same rule
/// (capsule-compiler types.rs scaled_unit).
fn scaled_unit(f: &str, a: Option<&str>, b: Option<&str>) -> Option<Option<String>> {
    let free = |u: Option<&str>| matches!(u, None | Some("none" | "ratio"));
    let own = |u: Option<&str>| u.map(str::to_string);
    match f {
        "mul" if free(a) && free(b) => Some(if a == Some("ratio") || b == Some("ratio") { Some("ratio".into()) } else { own(a.or(b)) }),
        "mul" if free(a) => Some(own(b)),
        "mul" if free(b) => Some(own(a)),
        "div" if free(b) => Some(own(a)),
        _ => None,
    }
}

/// abs or neg of one number in its own unit (V12). A duration is never negative, so neg refuses any but zero.
fn unary(f: &str, a: &Value) -> Result<Value, Runtime> {
    let whole = |x: i64| -> Result<i64, Runtime> {
        match f {
            "abs" => x.checked_abs(),
            _ => x.checked_neg(),
        }
        .filter(|r| (-MAX_SAFE..=MAX_SAFE).contains(r))
        .ok_or_else(overflow)
    };
    match a {
        Value::Int { value, unit } => Ok(Value::Int { value: whole(*value)?, unit: unit.clone() }),
        Value::Decimal { value, unit } => {
            let r = if f == "abs" && *value >= Decimal::from_int(0) { Some(*value) } else { value.neg() };
            Ok(Value::Decimal { value: r.ok_or_else(overflow)?, unit: unit.clone() })
        }
        Value::Duration(ms) if f == "abs" || *ms == 0 => Ok(Value::Duration(*ms)),
        v => Err(refused(format!("{f} needs an int or a decimal, not {}", v.described()))),
    }
}

/// The ten list functions (V4, core 28): each a pass over at most the list's declared max_items (distinct compares
/// pairs, so at most max_items squared comparisons). A result past value_type's bounds is refused when out is checked.
fn list(node: &Node, ins: &Ins, items: &[Value]) -> Result<Outs, Runtime> {
    let index = |port: &str| match get(ins, port)? {
        Value::Int { value, .. } => usize::try_from(*value).map_err(|_| refused(format!("{port} {value} is below zero"))),
        v => Err(refused(format!("{port} is a {}, not an int", v.kind()))),
    };
    let count = |n: usize| Value::Int { value: n as i64, unit: Some("count".into()) };
    match param(node, "fn") {
        "length" => known("out", count(items.len())),
        "at" => {
            let at = items.get(index("index")?);
            Ok(BTreeMap::from([
                ("found".into(), Runtime::Known(Value::Bool(at.is_some()))),
                ("out".into(), Runtime::Known(Value::Optional(at.cloned().map(Box::new)))),
            ]))
        }
        "contains" => {
            let v = get(ins, "value")?;
            known("out", Value::Bool(items.iter().any(|x| x == v)))
        }
        // start up to, not including, end; a bound past the end stops there, and an end before start gives no items.
        "slice" => {
            let (start, end) = (index("start")?.min(items.len()), index("end")?.min(items.len()));
            known("out", Value::List(items[start..end.max(start)].to_vec()))
        }
        "append" => {
            let mut out = items.to_vec();
            out.push(get(ins, "item")?.clone());
            known("out", Value::List(out))
        }
        "concat" => match get(ins, "other")? {
            Value::List(other) => known("out", Value::List(items.iter().chain(other).cloned().collect())),
            v => Err(refused(format!("concat needs a list, not {}", v.kind()))),
        },
        "distinct" => {
            let mut out: Vec<Value> = Vec::with_capacity(items.len());
            for x in items {
                if !out.contains(x) {
                    out.push(x.clone());
                }
            }
            known("out", Value::List(out))
        }
        // The sum of no items is zero in the item type's unit.
        "sum" => {
            let vt = node.ports.iter().find(|p| !p.input && p.name == "out").map_or(Json::Null, |p| p.value_type.clone());
            let zero = match vt["kind"].as_str() {
                Some("int") => Value::Int { value: 0, unit: vt["unit"].as_str().map(str::to_string) },
                Some("decimal") => Value::Decimal { value: Decimal::from_int(0), unit: vt["unit"].as_str().unwrap_or("none").into() },
                Some("duration") => Value::Duration(0),
                _ => return Err(refused("sum needs int, decimal or duration items")),
            };
            known("out", items.iter().try_fold(zero, |acc, x| arith("add", &acc, x))?)
        }
        // The first of the least (or greatest) items; no items have none, so the result is unknown.
        f @ ("min" | "max") => {
            let mut best: Option<&Value> = None;
            for x in items {
                let better = match best {
                    None => true,
                    Some(b) => x.order(b).map_err(refused)? == if f == "min" { Ordering::Less } else { Ordering::Greater },
                };
                if better {
                    best = Some(x);
                }
            }
            best.map_or_else(|| Err(Runtime::unknown(format!("the list is empty, so it has no {f}"))), |b| known("out", b.clone()))
        }
        other => Err(refused(format!("unknown list function {other}"))),
    }
}

/// The values two intervals share, or None when they share none. An open end reaches every value its way; a bound
/// shared by both is held only when both hold it. Values are whole numbers or nine-place decimals, so two exclusive
/// bounds one step apart hold nothing.
fn intersection(a: &Interval, b: &Interval) -> Result<Option<Interval>, Runtime> {
    // The tighter of two bounds: the greater lo or the lesser hi.
    let tighter = |x: &Option<Value>, y: &Option<Value>, xi: bool, yi: bool, want: Ordering| -> Result<(Option<Value>, bool), Runtime> {
        Ok(match (x, y) {
            (None, None) => (None, true),
            (Some(v), None) => (Some(v.clone()), xi),
            (None, Some(v)) => (Some(v.clone()), yi),
            (Some(x), Some(y)) => match x.order(y).map_err(refused)? {
                Ordering::Equal => (Some(x.clone()), xi && yi),
                o if o == want => (Some(x.clone()), xi),
                _ => (Some(y.clone()), yi),
            },
        })
    };
    let (lo, lo_inclusive) = tighter(&a.lo, &b.lo, a.lo_inclusive, b.lo_inclusive, Ordering::Greater)?;
    let (hi, hi_inclusive) = tighter(&a.hi, &b.hi, a.hi_inclusive, b.hi_inclusive, Ordering::Less)?;
    if let (Some(l), Some(h)) = (&lo, &hi) {
        let empty = match l.order(h).map_err(refused)? {
            Ordering::Greater => true,
            Ordering::Equal => !(lo_inclusive && hi_inclusive),
            Ordering::Less => !lo_inclusive && !hi_inclusive && one_step(l, h),
        };
        if empty {
            return Ok(None);
        }
    }
    Ok(Some(Interval { lo, hi, lo_inclusive, hi_inclusive, best: None }))
}
/// Whether hi is the next value after lo: one for whole numbers, one billionth for decimals.
fn one_step(lo: &Value, hi: &Value) -> bool {
    match (lo, hi) {
        (Value::Int { value: l, .. }, Value::Int { value: h, .. }) | (Value::Duration(l), Value::Duration(h)) | (Value::Timestamp(l), Value::Timestamp(h)) => h.checked_sub(*l) == Some(1),
        (Value::Decimal { value: l, .. }, Value::Decimal { value: h, .. }) => h.sub(*l) == Decimal::parse("0.000000001"),
        _ => false,
    }
}

/// Whether an interval holds v; an absent bound is an open end. Ranges branches use it too.
pub(crate) fn holds(i: &Interval, v: &Value) -> Result<bool, String> {
    let above = i.lo.as_ref().map_or(Ok(true), |lo| v.order(lo).map(|o| o.is_gt() || (o.is_eq() && i.lo_inclusive)))?;
    let below = i.hi.as_ref().map_or(Ok(true), |hi| v.order(hi).map(|o| o.is_lt() || (o.is_eq() && i.hi_inclusive)))?;
    Ok(above && below)
}

/// Bounds of a op b for every a and b inside two intervals; an open end stays open.
fn interval_math(f: &str, a: &Interval, b: &Interval) -> Result<Interval, Runtime> {
    type Bound = (Option<Value>, bool);
    let pair = |x: &Option<Value>, y: &Option<Value>, xi: bool, yi: bool| -> Result<Bound, Runtime> {
        Ok(match (x, y) {
            (Some(x), Some(y)) => (Some(arith(f, x, y)?), xi && yi),
            _ => (None, true),
        })
    };
    // min and max of bounds: an open end is -inf for a lower bound and +inf for an upper one.
    let pick = |x: &Option<Value>, y: &Option<Value>, xi: bool, yi: bool, want: Ordering, open_wins: bool| -> Result<Bound, Runtime> {
        Ok(match (x, y) {
            (None, _) | (_, None) if open_wins => (None, true),
            (None, None) => (None, true),
            (Some(v), None) => (Some(v.clone()), xi),
            (None, Some(v)) => (Some(v.clone()), yi),
            (Some(x), Some(y)) => match x.order(y).map_err(refused)? {
                Ordering::Equal => (Some(x.clone()), if open_wins { xi || yi } else { xi && yi }),
                o if o == want => (Some(x.clone()), xi),
                _ => (Some(y.clone()), yi),
            },
        })
    };
    let ((lo, lo_inclusive), (hi, hi_inclusive)) = match f {
        "add" => (pair(&a.lo, &b.lo, a.lo_inclusive, b.lo_inclusive)?, pair(&a.hi, &b.hi, a.hi_inclusive, b.hi_inclusive)?),
        "sub" => (pair(&a.lo, &b.hi, a.lo_inclusive, b.hi_inclusive)?, pair(&a.hi, &b.lo, a.hi_inclusive, b.lo_inclusive)?),
        "min" => (
            pick(&a.lo, &b.lo, a.lo_inclusive, b.lo_inclusive, Ordering::Less, true)?,
            pick(&a.hi, &b.hi, a.hi_inclusive, b.hi_inclusive, Ordering::Less, false)?,
        ),
        "max" => (
            pick(&a.lo, &b.lo, a.lo_inclusive, b.lo_inclusive, Ordering::Greater, false)?,
            pick(&a.hi, &b.hi, a.hi_inclusive, b.hi_inclusive, Ordering::Greater, true)?,
        ),
        _ => return Err(refused(format!("unknown interval arithmetic {f}"))),
    };
    let best = match (&a.best, &b.best) {
        (Some(x), Some(y)) => Some(arith(f, x, y)?),
        _ => None,
    };
    Ok(Interval { lo, hi, lo_inclusive, hi_inclusive, best })
}

/// The level a cycle shows `elapsed` ms after it started, with its level count once known. Levels run from initial,
/// one step (add or mul by) every duration_ms, each rounded to quantum by rounding (a mul to nine places by rounding
/// too), while they stay within min..max, change, and number at most max_levels. After the last level, reset starts
/// again from the first; bounce walks back towards it without repeating either end. `levels` saves finding the end, and
/// `walked` (the last level walked, by index) lets a later evaluation walk on from there rather than from the first, so
/// each elapsed step is walked once; only a level before it (bounce walking back, or a clock set back) walks again
/// from the first.
fn cycle(node: &Node, elapsed: i64, levels: Option<u64>, walked: Option<(u64, Decimal)>) -> Result<(Value, Option<u64>, (u64, Decimal)), Runtime> {
    let op = node.op;
    let dec = |v: &Json, what: &str| Decimal::parse(v.as_str().unwrap_or("")).ok_or_else(|| refused(format!("cycle's {what} is not an exact decimal")));
    let (initial, min, max, by) = (dec(&op["initial"], "initial")?, dec(&op["min"], "min")?, dec(&op["max"], "max")?, dec(&op["step"]["by"], "step")?);
    let mode = Rounding::parse(param(node, "rounding")).ok_or_else(|| refused("unknown rounding mode"))?;
    let quantum = op.get("quantum").map(|q| dec(q, "quantum")).transpose()?;
    if quantum.is_some_and(|q| q <= Decimal::from_int(0)) {
        return Err(refused("cycle's quantum is not above zero"));
    }
    let round = |x: Decimal| quantum.map_or(Some(x), |q: Decimal| x.round_to(q, mode)).ok_or_else(overflow);
    let within = |x: Decimal| min <= x && x <= max;
    let first = round(initial)?;
    if !within(first) {
        return Err(refused("cycle's first level is outside min..max"));
    }
    let (cap, kind) = (natural(&op["max_levels"]),op["step"]["kind"].as_str());
    // The level after x, or None when x is the last.
    let next = |x: Decimal, i: u64| -> Result<Option<Decimal>, Runtime> {
        if cap.is_some_and(|cap| i + 1 >= cap) {
            return Ok(None);
        }
        let y = match kind {
            Some("add") => x.add(by),
            Some("mul") => x.mul(by, mode),
            _ => return Err(refused("cycle's step is neither add nor mul")),
        };
        let y = round(y.ok_or_else(overflow)?)?;
        Ok((within(y) && y != x).then_some(y))
    };
    // Walks to index `to` from `from` (index, level) when that isn't past it, else from the first level, stopping at the
    // last level if that comes first; gives the index and level reached, and whether it is the last.
    let walk = |from: (u64, Decimal), to: u64| -> Result<(u64, Decimal, bool), Runtime> {
        let (mut i, mut level) = if from.0 <= to { from } else { (0, first) };
        while i < to {
            match next(level, i)? {
                Some(y) => (level, i) = (y, i + 1),
                None => return Ok((i, level, true)),
            }
        }
        Ok((i, level, false))
    };
    let every = natural(&op["duration_ms"]).filter(|d| *d >= 1).ok_or_else(|| refused("cycle's duration_ms is not a whole number of ms above zero"))?;
    let step = elapsed as u64 / every;
    let index = |n: u64| match (param(node, "end"), n) {
        ("bounce", 2..) => {
            // n counts walked levels, so 2n - 2 stays far inside u64; it is still checked.
            let period = n.checked_mul(2).map_or(u64::MAX, |p| p - 2);
            let i = step % period;
            if i < n { i } else { period - i }
        }
        _ => step % n,
    };
    let level = |value: Decimal| Value::Decimal { value, unit: param(node, "unit").into() };
    let mut from = walked.unwrap_or((0, first));
    let n = match levels {
        Some(n) => n,
        None => match walk(from, step)? {
            // The walk reached this step before any end, so this is the level whichever way the cycle ends.
            (i, y, false) => return Ok((level(y), None, (i, y))),
            (i, y, true) => {
                from = (i, y);
                i + 1
            }
        },
    };
    let (i, y, _) = walk(from, index(n))?;
    Ok((level(y), Some(n), (i, y)))
}

/// A value in another unit of its dimension, by the units' exact scales, rounded half to even at nine places.
fn convert(node: &Node, image: &Image, v: &Value) -> Result<Outs, Runtime> {
    let to = param(node, "unit");
    let (amount, from) = match v {
        Value::Int { value, unit: Some(u) } => (Decimal::from_int(*value), u.as_str()),
        Value::Decimal { value, unit } => (*value, unit.as_str()),
        v => return Err(refused(format!("convert needs a number with a unit, not {}", v.described()))),
    };
    let unit = |id: &str| image.units.get(id).ok_or_else(|| refused(format!("unit {id} isn't in the core catalogue this runtime ships or the image's units")));
    let ((from_dim, from_scale), (to_dim, to_scale)) = (unit(from)?, unit(to)?);
    if from_dim != to_dim {
        return Err(refused(format!("{from} ({from_dim}) and {to} ({to_dim}) measure different dimensions")));
    }
    let r = amount.scale(*from_scale, *to_scale, Rounding::HalfEven).ok_or_else(overflow)?;
    let out_kind = node.ports.iter().find(|p| !p.input && p.name == "out").map_or("", |p| p.value_type["kind"].as_str().unwrap_or(""));
    if out_kind == "int" {
        let value = r.whole().ok_or_else(|| refused(format!("{r} {to} is not a whole number")))?;
        return known("out", Value::Int { value, unit: Some(to.into()) });
    }
    known("out", Value::Decimal { value: r, unit: to.into() })
}

/// Fills {field} placeholders in the text_key's template; a field the args don't hold fills as empty.
fn format(node: &Node, cx: &Ctx, args: &BTreeMap<String, Value>) -> Result<String, Runtime> {
    let key = param(node, "text_key");
    let template = cx.image.text(cx.locale, key).ok_or_else(|| refused(format!("text key {key} has no {} entry in the image", cx.locale)))?;
    let fields = &node.op["value_type"]["fields"];
    let mut text = String::new();
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        text.push_str(&rest[..open]);
        let close = rest[open..].find('}').map(|c| open + c).ok_or_else(|| refused(format!("template {key} has an unclosed placeholder")))?;
        let name = &rest[open + 1..close];
        if fields.get(name).is_none() {
            return Err(refused(format!("template {key} names {name}, which args doesn't declare")));
        }
        if let Some(v) = args.get(name) {
            text.push_str(&scalar(v).ok_or_else(|| refused(format!("format can't put a {} into text", v.kind())))?);
        }
        rest = &rest[close + 1..];
    }
    text.push_str(rest);
    Ok(text)
}
fn scalar(v: &Value) -> Option<String> {
    Some(match v {
        Value::Bool(b) => b.to_string(),
        Value::Int { value, .. } | Value::Duration(value) | Value::Timestamp(value) | Value::TimeOfDay(value) => value.to_string(),
        Value::Decimal { value, .. } => value.to_string(),
        Value::Date(d) => d.to_string(),
        Value::Zone(s) | Value::Text(s) | Value::Choice(s) | Value::Length(s) | Value::Ref(s) => s.clone(),
        Value::Optional(inner) => inner.as_ref().map_or(Some(String::new()), |v| scalar(v))?,
        _ => return None,
    })
}

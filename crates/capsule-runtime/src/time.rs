// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011
//! Civil dates and zone offsets in whole numbers; no host clock or host time-zone database is read.

pub const DAY_MS: i64 = 86_400_000;

pub fn month_days(y: i64, m: i64) -> i64 {
    match m {
        2 if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's days_from_civil).
pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

pub fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// A zone's offset from UTC in ms, for the zones whose rules never change: UTC and the fixed Etc/GMT offsets
/// (whose sign is POSIX's, so Etc/GMT+5 is five hours behind UTC). Other zones need rules pinned in the image.
pub fn fixed_offset(zone: &str) -> Option<i64> {
    match zone {
        "UTC" | "Etc/UTC" | "Etc/GMT" | "Etc/GMT0" | "Etc/GMT+0" | "Etc/GMT-0" => Some(0),
        _ => {
            let rest = zone.strip_prefix("Etc/GMT")?;
            let (sign, hours) = (rest.get(..1)?, &rest[1..]);
            let hours: i64 = (!hours.is_empty() && hours.len() <= 2 && hours.bytes().all(|b| b.is_ascii_digit()))
                .then(|| hours.parse().ok())
                .flatten()?;
            match sign {
                "+" if hours <= 12 => Some(-hours * 3_600_000),
                "-" if hours <= 14 => Some(hours * 3_600_000),
                _ => None,
            }
        }
    }
}

/// A zone's rules as the image pins them (zone_rules), from the tzdata release the image was built with; offsets and
/// instants in seconds. The offset in force at an instant is that of the last listed transition at or before it (the
/// initial one before the first); from the last transition on, the zone's ongoing yearly rule, when it has one.
pub struct ZoneRules {
    initial: i64,
    transitions: Vec<(i64, i64)>,
    rule: Option<(i64, Vec<Change>)>,
}
/// One of a zone's yearly changes: month, day, local time of day in seconds read as wall (w), standard (s) or UTC (u)
/// time, and the daylight saving it sets.
struct Change {
    month: i64,
    on: Day,
    at: i64,
    at_kind: u8,
    save: i64,
}
enum Day {
    Of(i64),
    Last(i64),
    OnOrAfter(i64, i64),
    OnOrBefore(i64, i64),
}

const DAY_S: i64 = 86_400;

fn weekday(days: i64) -> i64 {
    (days + 4).rem_euclid(7) // 1970-01-01 was a Thursday; 0 is Sunday
}
/// The day (since 1970) a change falls on in a year; it may fall into the next or previous month.
fn day_of(y: i64, m: i64, on: &Day) -> i64 {
    match *on {
        Day::Of(d) => days_from_civil(y, m, d),
        Day::Last(w) => {
            let last = days_from_civil(y, m, month_days(y, m));
            last - (weekday(last) - w).rem_euclid(7)
        }
        Day::OnOrAfter(w, d) => {
            let start = days_from_civil(y, m, d);
            start + (w - weekday(start)).rem_euclid(7)
        }
        Day::OnOrBefore(w, d) => {
            let end = days_from_civil(y, m, d);
            end - (weekday(end) - w).rem_euclid(7)
        }
    }
}

impl ZoneRules {
    /// Reads one zone of the image's zone_rules, which the app-image schema has checked: every offset and saving within a
    /// day, change times within two days, instants within the years 0000 to 9999, so no reading below overflows. The
    /// schema can't type a transition's offset apart from its instant, so that bound is checked here.
    pub fn read(v: &serde_json::Value) -> Result<Self, String> {
        let n = |v: &serde_json::Value| v.as_i64().unwrap_or(0);
        let transitions: Vec<(i64, i64)> = v["transitions"].as_array().into_iter().flatten().map(|t| (n(&t[0]), n(&t[1]))).collect();
        if let Some((at, offset)) = transitions.iter().find(|(_, offset)| offset.abs() >= DAY_S) {
            return Err(format!("its transition at {at} has offset {offset}, not within a day"));
        }
        let rule = v["rule"].as_object().map(|r| {
            let changes = r["rules"].as_array().into_iter().flatten().map(|c| {
                let on = &c["on"];
                let on = match (on.get("day"), on.get("last"), on.get("on_or_after"), on.get("on_or_before")) {
                    (Some(d), ..) => Day::Of(n(d)),
                    (_, Some(w), ..) => Day::Last(n(w)),
                    (_, _, Some(d), _) => Day::OnOrAfter(n(&on["weekday"]), n(d)),
                    (.., d) => Day::OnOrBefore(n(&on["weekday"]), d.map_or(1, n)),
                };
                let at_kind = c["at_kind"].as_str().and_then(|k| k.bytes().next()).unwrap_or(b'w');
                Change { month: n(&c["month"]), on, at: n(&c["at"]), at_kind, save: n(&c["save"]) }
            });
            (n(&r["std"]), changes.collect())
        });
        Ok(Self { initial: n(&v["initial"]), transitions, rule })
    }

    /// The offset from UTC in ms in force at t ms since 1970.
    pub fn offset_at(&self, t: i64) -> i64 {
        let t = t.div_euclid(1000);
        let offset = match &self.rule {
            Some((std, changes)) if self.transitions.last().is_none_or(|&(at, _)| t >= at) => ongoing(*std, changes, t),
            _ => match self.transitions.partition_point(|&(at, _)| at <= t) {
                0 => self.initial,
                i => self.transitions[i - 1].1,
            },
        };
        offset * 1000
    }

    /// The instants (ms since 1970) that read as local time `local` (ms since 1970 on the zone's clock): one, none
    /// when the clocks skip it, two when they repeat it. A zone's offset changes at most once in two days, so the
    /// offsets in force a day either side are the only ones the local time can have been read in.
    pub fn instants(&self, local: i64) -> Vec<i64> {
        let mut offsets = vec![self.offset_at(local.saturating_sub(DAY_MS)), self.offset_at(local.saturating_add(DAY_MS))];
        offsets.dedup();
        offsets.into_iter().map(|o| local - o).filter(|&t| local - self.offset_at(t) == t).collect()
    }
}

/// The offset in seconds a zone's ongoing rule gives at UTC second t: each change of the years either side, read in
/// the daylight saving in force before it (the previous change's; the last change of the year before, for the first).
fn ongoing(std: i64, changes: &[Change], t: i64) -> i64 {
    let year = civil_from_days(t.div_euclid(DAY_S)).0;
    let mut dated: Vec<(i64, &Change)> = (year - 1..=year + 1).flat_map(|y| changes.iter().map(move |c| (day_of(y, c.month, &c.on) * DAY_S + c.at, c))).collect();
    dated.sort_by_key(|&(local, _)| local);
    let mut save = dated.last().map_or(0, |(_, c)| c.save);
    let mut offset = std + save;
    for (local, c) in dated {
        let utc = match c.at_kind {
            b'u' => local,
            b's' => local - std,
            _ => local - std - save,
        };
        if utc > t {
            break;
        }
        (offset, save) = (std + c.save, c.save);
    }
    offset
}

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

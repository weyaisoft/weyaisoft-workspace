#!/usr/bin/env python3
# trace: BRN-0011 BRN-0012 BRN-0013 BRN-0027 BRN-0030 BRN-0038 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 IMP-0022
"""Write capsuleer-schemas/tzdata/zones.json, the zone rule table, from a vendored IANA tzdata release.

Usage: python scripts/tzdata_table.py [--release vendor/tzdata/tzdata2026f.tar.gz] [--output PATH] [--check]

Reads the release's source files (africa, antarctica, asia, australasia, europe, northamerica, southamerica,
etcetera and backward) straight from the tarball, offline, and compiles them as zic does: for every zone, its
offset before any transition, each change of its UTC offset as [UTC seconds, offset seconds] through the end of
TRANSITIONS_UNTIL, and the rule in force after that (its standard offset and the tzdata rules that continue to
"max"), or null when the offset no longer changes. Links name their target zone. The table records the release
version from the tarball's version file. --check compares instead of writing and exits 1 when the committed table
differs. Running it again on the same release writes the same bytes. Standard library only; writes only --output.

capc pins the rules of every zone an app image's documents name into that image (ticket 2559); the runtime reads
the offset in force at an instant from them (crates/capsule-runtime/src/time.rs).
"""
import argparse
import io
import json
import re
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RELEASE = ROOT / "vendor/tzdata/tzdata2026f.tar.gz"
OUTPUT = ROOT / "capsuleer-schemas/tzdata/zones.json"
FILES = ["africa", "antarctica", "asia", "australasia", "europe", "northamerica", "southamerica", "etcetera", "backward"]
TRANSITIONS_UNTIL = 2037
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
DAY = 86400


def days_from_civil(y, m, d):
    """Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's algorithm)."""
    y -= m <= 2
    era = (y if y >= 0 else y - 399) // 400
    yoe = y - era * 400
    doy = (153 * (m + (-3 if m > 2 else 9)) + 2) // 5 + d - 1
    doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
    return era * 146097 + doe - 719468


def month_days(y, m):
    return [31, 29 if (y % 4 == 0 and y % 100 != 0) or y % 400 == 0 else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]


def weekday(days):
    return (days + 4) % 7  # 1970-01-01 was a Thursday; 0 is Sunday


def word(text, names):
    text = text.lower()
    for i, name in enumerate(names):
        if name.startswith(text[:3]) and name[:len(text)] == text[:len(name)]:
            return i
    raise ValueError(f"unknown name {text}")


def seconds(text):
    """A tzdata time or offset, [-]h[:mm[:ss]] with an optional w, s, u, g or z suffix: (seconds, kind)."""
    kind = "w"
    if text and text[-1] in "wsugzd":
        kind = {"w": "w", "s": "s", "u": "u", "g": "u", "z": "u", "d": "w"}[text[-1]]
        text = text[:-1]
    if text == "-" or text == "":
        return 0, kind
    sign = -1 if text.startswith("-") else 1
    parts = [float(p) for p in text.lstrip("-").split(":")]
    value = parts[0] * 3600 + (parts[1] * 60 if len(parts) > 1 else 0) + (parts[2] if len(parts) > 2 else 0)
    return sign * int(round(value)), kind


def day_rule(text):
    """An ON field: a day number, lastSun, Sun>=8 or Sun<=25."""
    if text.isdigit():
        return {"day": int(text)}
    if text.lower().startswith("last"):
        return {"last": word(text[4:], DAYS)}
    match = re.fullmatch(r"([A-Za-z]+)(>=|<=)(\d+)", text)
    if not match:
        raise ValueError(f"unknown day {text}")
    key = "on_or_after" if match.group(2) == ">=" else "on_or_before"
    return {"weekday": word(match.group(1), DAYS), key: int(match.group(3))}


def day_of(y, m, rule):
    """The day (since 1970) a day rule names in a month; it may fall into the next or previous month."""
    if "day" in rule:
        return days_from_civil(y, m, rule["day"])
    if "last" in rule:
        last = days_from_civil(y, m, month_days(y, m))
        return last - (weekday(last) - rule["last"]) % 7
    if "on_or_after" in rule:
        start = days_from_civil(y, m, rule["on_or_after"])
        return start + (rule["weekday"] - weekday(start)) % 7
    end = days_from_civil(y, m, rule["on_or_before"])
    return end - (weekday(end) - rule["weekday"]) % 7


def read_release(path):
    with tarfile.open(path, "r:gz") as tar:
        def text(name):
            return tar.extractfile(name).read().decode("utf-8")
        return text("version").strip(), {name: text(name) for name in FILES}


def parse(sources):
    rules, zones, links = {}, {}, {}
    current = None
    for name in FILES:
        for raw in sources[name].splitlines():
            line = raw.split("#", 1)[0]
            if not line.strip():
                continue
            fields = line.split()
            if current is not None and raw[0] in " \t":
                zones[current].append(zone_line(fields))
                if len(fields) < 4:
                    current = None
                continue
            current = None
            head = fields[0].lower()
            if head in ("rule", "r"):
                _, rule_name, start, end, _type, month, on, at, save = fields[:9]
                start_year = -10**6 if start.lower().startswith("mi") else int(start)
                if end.lower().startswith("o"):
                    end_year = start_year
                elif end.lower().startswith("ma"):
                    end_year = None
                else:
                    end_year = int(end)
                at_seconds, at_kind = seconds(at)
                rules.setdefault(rule_name, []).append({"from": start_year, "to": end_year, "month": word(month, MONTHS) + 1,
                    "on": day_rule(on), "at": at_seconds, "at_kind": at_kind, "save": seconds(save)[0]})
            elif head in ("zone", "z"):
                current = fields[1]
                zones[current] = [zone_line(fields[2:])]
                if len(fields) < 6:
                    current = None
            elif head in ("link", "l"):
                links[fields[2]] = fields[1]
            else:
                raise ValueError(f"unknown line {raw!r}")
    return rules, zones, links


def zone_line(fields):
    std = seconds(fields[0])[0]
    rule = fields[1]
    until = None
    if len(fields) > 3:
        year = int(fields[3])
        month = word(fields[4], MONTHS) + 1 if len(fields) > 4 else 1
        on = day_rule(fields[5]) if len(fields) > 5 else {"day": 1}
        at, kind = seconds(fields[6]) if len(fields) > 6 else (0, "w")
        until = (day_of(year, month, on) * DAY + at, kind)
    return {"std": std, "rule": rule, "until": until}


def events(rules, std, first_year, last_year):
    """Each rule transition of a rule set in years first_year..last_year, in time order: (utc, save)."""
    local = []
    for year in range(first_year, last_year + 1):
        for r in rules:
            if r["from"] <= year and (r["to"] is None or year <= r["to"]):
                local.append((day_of(year, r["month"], r["on"]) * DAY + r["at"], r))
    local.sort(key=lambda e: (e[0], e[1]["month"]))
    out, save = [], 0
    for when, r in local:
        utc = when if r["at_kind"] == "u" else when - std if r["at_kind"] == "s" else when - std - save
        out.append((utc, r["save"], when, r["at_kind"]))
        save = r["save"]
    return out


def at_or_before(event, start, std, save):
    """Whether a rule change takes effect at a zone line's start or earlier. Its local time is read as clocks read
    it when the line began - the previous line's standard offset and save - so a change at the very local moment a
    line starts is already in force, as zic has it (Argentina's 1999 Oct 3 and Russia's 1991 Mar 31 lines)."""
    _, _, when, kind = event
    utc = when if kind == "u" else when - std if kind == "s" else when - std - save
    return start is not None and min(event[0], utc) <= start


def first_year(rules):
    return max(1800, min(r["from"] for r in rules)) - 1


def until_utc(line, std, save):
    """A zone line's UNTIL as a UTC instant, given the save in force just before it."""
    local, kind = line["until"]
    return local if kind == "u" else local - std if kind == "s" else local - std - save


def compile_zone(lines, rules):
    """As zic: each zone line starts where the previous one ends, in the save its rules give at that instant, then
    follows its rules' changes until its own UNTIL. Only changes of the total UTC offset are listed."""
    state = {"offset": None, "initial": None, "transitions": []}

    def record(offset, at):
        if state["offset"] is None:
            state["initial"] = offset
        elif offset != state["offset"]:
            state["transitions"].append([at, offset])
        state["offset"] = offset

    # Listed through TRANSITIONS_UNTIL, or one year past the last year the final line's rules name one by one (Palestine
    # lists its Ramadan changes decades ahead), so the ongoing rule alone decides every later year.
    last_rules = rules.get(lines[-1]["rule"], [])
    until_year = max([TRANSITIONS_UNTIL] + [(r["to"] if r["to"] is not None else r["from"]) + 1 for r in last_rules])
    limit = days_from_civil(until_year + 1, 1, 1) * DAY
    start, final, prev_std, prev_save = None, None, 0, 0
    for line in lines:
        std, name = line["std"], line["rule"]
        last = line["until"] is None
        if name == "-" or re.match(r"^-?\d", name):
            save = 0 if name == "-" else seconds(name)[0]
            changes = []
        else:
            rule_set = rules[name]
            end_year = until_year if last else min(until_year, line_year(line) + 1)
            changes = events(rule_set, std, first_year(rule_set), end_year)
            before = [e[1] for e in changes if at_or_before(e, start, prev_std, prev_save)]
            save = before[-1] if before else 0
            if last:
                ongoing = sorted((r for r in rule_set if r["to"] is None), key=lambda r: r["month"])
                if ongoing:
                    final = {"std": std, "rules": [{k: r[k] for k in ("month", "on", "at", "at_kind", "save")} for r in ongoing]}
        record(std + save, start)
        for event in changes:
            utc, change = event[0], event[1]
            if at_or_before(event, start, prev_std, prev_save):
                continue
            if utc >= limit or (not last and utc >= until_utc(line, std, save)):
                break
            record(std + change, utc)
            save = change
        if not last:
            start = until_utc(line, std, save)
        prev_std, prev_save = std, save
    return {"initial": state["initial"], "transitions": state["transitions"], "rule": final}


def line_year(line):
    local = line["until"][0]
    days = local // DAY
    year = 1970 + days // 366
    while days_from_civil(year + 1, 1, 1) <= days:
        year += 1
    while days_from_civil(year, 1, 1) > days:
        year -= 1
    return year


def offset_at(zone, t):
    """The UTC offset in seconds in force at UTC second t, as the runtime reads the table: the last listed transition
    at or before t, else the zone's initial offset; after the last listed transition, its rule, when it has one."""
    transitions = zone["transitions"]
    if zone["rule"] is None or (transitions and t < transitions[-1][0]):
        offset = zone["initial"]
        for at, value in transitions:
            if at > t:
                break
            offset = value
        return offset
    rule = zone["rule"]
    year = civil_year(t // DAY)
    changes = []
    for y in (year - 1, year, year + 1):
        for r in rule["rules"]:
            changes.append((day_of(y, r["month"], r["on"]) * DAY + r["at"], r))
    changes.sort(key=lambda c: c[0])
    # A change's local time is read in the save in force before it: the previous change's (the last one of the year
    # before, for the first).
    offset, save = None, changes[-1][1]["save"]
    for local, r in changes:
        utc = local if r["at_kind"] == "u" else local - rule["std"] if r["at_kind"] == "s" else local - rule["std"] - save
        if utc > t:
            break
        offset, save = rule["std"] + r["save"], r["save"]
    return offset if offset is not None else rule["std"] + changes[-1][1]["save"]


def civil_year(days):
    year = 1970 + days // 366
    while days_from_civil(year + 1, 1, 1) <= days:
        year += 1
    while days_from_civil(year, 1, 1) > days:
        year -= 1
    return year


def table(path):
    version, sources = read_release(path)
    rules, zones, links = parse(sources)
    compiled = {name: compile_zone(lines, rules) for name, lines in sorted(zones.items())}
    return {"version": version, "source": f"vendor/tzdata/{Path(path).name}", "transitions_until": TRANSITIONS_UNTIL,
            "zones": compiled, "links": {name: target for name, target in sorted(links.items()) if target in compiled}}


def render(data):
    """One zone per line, so a release's changes read zone by zone."""
    head = {k: data[k] for k in ("version", "source", "transitions_until")}
    lines = ["{"] + [f"{json.dumps(k)}: {json.dumps(v)}," for k, v in head.items()]
    lines.append('"links": ' + json.dumps(data["links"], sort_keys=True) + ",")
    lines.append('"zones": {')
    names = list(data["zones"])
    for i, name in enumerate(names):
        lines.append(f"{json.dumps(name)}: {json.dumps(data['zones'][name], sort_keys=True, separators=(',', ':'))}" + ("," if i < len(names) - 1 else ""))
    lines += ["}", "}"]
    return "\n".join(lines) + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--release", type=Path, default=RELEASE)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    text = render(table(args.release))
    if args.check:
        current = args.output.read_text(encoding="utf-8") if args.output.exists() else None
        if current != text:
            print(f"tzdata table differs: {args.output}; run python scripts/tzdata_table.py", file=sys.stderr)
            return 1
        print(f"PASS tzdata table current ({json.loads(text)['version']})")
        return 0
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(text.encode("utf-8"))
    print(f"wrote {args.output} ({json.loads(text)['version']}, {len(json.loads(text)['zones'])} zones)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

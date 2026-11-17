"""What is read aloud and how it is said (REQ-0044; docs/reference/overlay-buttons/voice.md, Speech rules), ported from
Synapse_Overlay's voice/rules.py over the speech_rules record in store.speech_rules.

compile_rules(record) checks what the store's schema cannot: each skip pattern and the line-marks pattern compile. A
missing record or one that fails is a RulesError, so the voice says why and reads nothing rather than read code aloud.

words(text, rules, ...) splits the text into its displayed words (each run of non-space characters, with its index and
offsets in the text: what karaoke lights) and gives each its spoken form, one word at a time: a word inside something
never read out (the skip kinds voice_reading names, found by the rules' patterns over the whole text) is silent,
except that the first word of a block whose pattern says it was left out speaks that instead; Markdown's marks and a
line's opening mark are silent; an abbreviation, a sum of money, a date, a time, a percentage, a multiplier, an
ordinal, a range, a number with its unit, a year, a number or a lone symbol becomes its UK spoken form. So a date or
a sum is one displayed word however many words it is said as.

sentences(words, rules) groups the words into sentences: one ends at a word ending with . ! ? or … (not an
abbreviation) when the next starts a new one (a capital, a digit, a quote or bracket, or nothing follows) and no
bracket is open, or at a line break with no bracket open. A sentence with fewer than MIN_WORDS spoken words joins the
next. Each sentence is (first word index, last word index + 1).
"""
from __future__ import annotations

import re

from num2words import num2words

STORE = "store.speech_rules"
KINDS = ("code", "links", "paths", "tables", "ids", "emoji")  # voice_reading's skip kinds.
LEAD = "([{\"'“‘"
TRAIL = ".,;:!?…)]}\"'”’"
ENDS = ".!?…"
MIN_WORDS = 2  # A sentence with fewer spoken words joins the next (no two-character fragments).
SAY_MOST = 2000  # Characters of one word's spoken form.


class RulesError(Exception):
    pass


def record(store):
    """The speech rules record in use: the first speech_rules node in store.speech_rules. RulesError when none."""
    found = [n for n in store.children(STORE) if n["kind"] == "speech_rules"] if store.get(STORE) else []
    if not found:
        raise RulesError(f"no speech rules in {STORE}")
    return found[0]


_compiled = {}


def compile_rules(rec):
    """{"doc", "skip": {kind: [(regex, say)]}, "line"} for a speech_rules record, kept per (id, revision)."""
    key = (rec["id"], rec.get("revision"))
    if key in _compiled:
        return _compiled[key]
    doc = rec["fields"]
    try:
        skip = {kind: [(re.compile(p["pattern"]), p.get("say", "")) for p in doc["skip"].get(kind, [])]
                for kind in KINDS}
        line = re.compile(doc["edges"]["line_marks"])
    except re.error as e:
        raise RulesError(f"speech rules refused: a pattern does not compile ({e})") from None
    except (KeyError, TypeError) as e:
        raise RulesError(f"speech rules refused: {type(e).__name__} {e}") from None
    out = {"doc": doc, "skip": skip, "line": line}
    _compiled.clear()  # One record is in use at a time.
    _compiled[key] = out
    return out


def load(store):
    return compile_rules(record(store))


# Numbers in words ------------------------------------------------------------------------------------------------------
def _int(digits):
    return num2words(int(digits.replace(",", "")), lang="en")


def _number(text, doc):
    """A plain number as written (1,234.50, -3, 0.5) in words; decimals digit by digit."""
    n = doc["numbers"]
    minus = text.startswith("-")
    whole, _, frac = text.lstrip("-").partition(".")
    said = _int(whole or "0")
    if frac:
        said += f" {n['point']} " + " ".join(num2words(int(d), lang="en") for d in frac)
    return f"{n['minus']} {said}" if minus else said


def _money(symbol, whole, frac, scale, doc):
    words = doc["money"][symbol]
    if scale:
        amount = _number(whole + (f".{frac}" if frac else ""), doc)
        return f"{amount} {doc['scales'][scale]} {words['many']}"
    major = int(whole.replace(",", ""))
    minor = int((frac + "0")[:2]) if frac else 0
    if major and minor:
        return f"{_int(whole)} {words['one'] if major == 1 else words['many']} {_int(str(minor))}"
    if minor:
        return f"{_int(str(minor))} {words['minor_one'] if minor == 1 else words['minor_many']}"
    return f"{_int(whole)} {words['one'] if major == 1 else words['many']}"


def _date(day, month, year, doc):
    day, month = int(day), int(month)
    if not (1 <= month <= 12 and 1 <= day <= 31):
        return None
    year = int(year) + (2000 if len(year) == 2 else 0)
    return doc["dates"]["say"].format(day=num2words(day, to="ordinal", lang="en"), month=doc["months"][month - 1],
                                      year=num2words(year, to="year", lang="en"))


def _time(hours, minutes, half):
    h, m = int(hours), int(minutes)
    if h > 23 or m > 59:
        return None
    said = num2words(h, lang="en")
    if m:
        said += " " + ("oh " if m < 10 else "") + num2words(m, lang="en")
    elif not half:
        said += " hundred" if h > 12 or hours.startswith("0") else " o'clock"
    return said + (f" {half[0]} {half[1]}" if half else "")


MONEY = re.compile(r"(?P<sym>[£$€])(?P<whole>\d{1,3}(?:,\d{3})+|\d+)(?:\.(?P<frac>\d{1,2}))?(?P<scale>k|m|bn)?")
DMY = re.compile(r"(\d{1,2})/(\d{1,2})/(\d{4}|\d{2})")
ISO = re.compile(r"(\d{4})-(\d{2})-(\d{2})")
TIME = re.compile(r"(\d{1,2}):(\d{2})(?:\s?([ap])\.?(m)\.?)?", re.IGNORECASE)
PERCENT = re.compile(r"(-?\d[\d,]*(?:\.\d+)?)%")
TIMES = re.compile(r"(\d+(?:\.\d+)?)[x×]")
ORDINAL = re.compile(r"(\d+)(?:st|nd|rd|th)")
RANGE = re.compile(r"(\d+(?:\.\d+)?)[-–](\d+(?:\.\d+)?)")
NUMBER = re.compile(r"-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?")
UNIT = re.compile(r"(\d+(?:\.\d+)?)([A-Za-z°]{1,4})")


def say(core, doc, after_number=False):
    """The spoken form of one word's core (no leading brackets or trailing punctuation), or None to say it as written."""
    if core in doc["abbreviations"]:
        return doc["abbreviations"][core]
    if after_number and core in doc["units"]:
        return doc["units"][core][1]
    if (m := MONEY.fullmatch(core)) and m["sym"] in doc["money"]:
        if m["scale"] and m["scale"] not in (doc.get("scales") or {}):
            return None
        return _money(m["sym"], m["whole"], m["frac"] or "", m["scale"], doc)
    if m := DMY.fullmatch(core):
        day, month = (m[1], m[2]) if doc["dates"]["order"] == "dmy" else (m[2], m[1])
        return _date(day, month, m[3], doc)
    if m := ISO.fullmatch(core):
        return _date(m[3], m[2], m[1], doc)
    if m := TIME.fullmatch(core):
        return _time(m[1], m[2], (m[3].lower(), m[4].lower()) if m[3] else None)
    if m := PERCENT.fullmatch(core):
        return f"{_number(m[1], doc)} {doc['numbers']['percent']}"
    if m := TIMES.fullmatch(core):
        return f"{_number(m[1], doc)} {doc['numbers']['times']}"
    if m := ORDINAL.fullmatch(core):
        return num2words(int(m[1]), to="ordinal", lang="en")
    if m := RANGE.fullmatch(core):
        return f"{_number(m[1], doc)} {doc['numbers']['to']} {_number(m[2], doc)}"
    if (m := UNIT.fullmatch(core)) and m[2] in doc["units"]:
        one, many = doc["units"][m[2]]
        return f"{_number(m[1], doc)} {one if m[1] == '1' else many}"
    if NUMBER.fullmatch(core):
        low, high = doc["numbers"]["years"]
        if re.fullmatch(r"\d{4}", core) and low <= int(core) <= high:
            return num2words(int(core), to="year", lang="en")
        return _number(core, doc)
    if core in doc["symbols"]:
        return doc["symbols"][core]
    return None


# Words and sentences ---------------------------------------------------------------------------------------------------
def _spans(text, rules, skip):
    """[(start, end, say)] of what is never read out, for the kinds in skip, in text order."""
    found = []
    for kind in KINDS:
        if kind in skip:
            for regex, said in rules["skip"][kind]:
                found += [(m.start(), m.end(), said) for m in regex.finditer(text) if m.end() > m.start()]
    return sorted(found)


def _split(word):
    """(leading marks, core, trailing marks) of a displayed word."""
    lead = len(word) - len(word.lstrip(LEAD))
    trail = len(word) - len(word.rstrip(TRAIL))
    core = word[lead:len(word) - trail] if trail else word[lead:]
    return word[:lead], core, word[len(word) - trail:] if trail else ""


def words(text, rules, skip=KINDS, say_skipped=True, normalise=True):
    """[{"i", "text", "start", "end", "say", "line"}] for each displayed word of text: its index, the word, its offsets,
    its spoken form ("" when it is not spoken) and whether a line break comes before it."""
    doc = rules["doc"]
    strip = doc["edges"]["strip"]
    spans, out, said_at, previous_number = _spans(text, rules, skip), [], set(), False
    for i, m in enumerate(re.finditer(r"\S+", text)):
        start, end, word = m.start(), m.end(), m.group()
        line = not out or "\n" in text[out[-1]["end"]:start]
        over = [(s, e, said) for s, e, said in spans if s < end and e > start]  # Never read out.
        announce = next(((s, e, said) for s, e, said in over if said and say_skipped and (s, e) not in said_at), None)
        if announce is not None:  # The first word of a block that says it was left out says so instead.
            said_at.add(announce[:2])
            out.append({"i": i, "text": word, "start": start, "end": end, "say": announce[2], "line": line})
            previous_number = False
            continue
        spoken = "".join(c for k, c in enumerate(word, start) if not any(s <= k < e for s, e, _ in over))
        if line and rules["line"].fullmatch(spoken):  # A heading's # or a list's mark.
            spoken = ""
        lead, core, trail = _split(spoken)
        core = core.strip(strip)
        lead = "".join(c for c in lead if c in "([{")
        trail = "".join(c for c in trail if c not in "\"'”’")
        for k in range(len(trail), 0, -1):  # An abbreviation ending in a full stop: e.g. is "e" "g" and "." alone.
            if normalise and core + trail[:k] in doc["abbreviations"]:
                core, trail = core + trail[:k], trail[k:]
                break
        said = say(core, doc, previous_number) if normalise and core else None
        previous_number = bool(NUMBER.fullmatch(core)) if core else False
        if said is None:
            said = core if re.search(r"\w", core) else ""
        spoken = (lead + said + trail).strip() if said else ""
        if not said and trail.strip(")]}\"'”’") and out and out[-1]["say"]:  # Its punctuation joins the word before.
            out[-1]["say"] += trail.strip(")]}\"'”’")
        out.append({"i": i, "text": word, "start": start, "end": end, "say": spoken[:SAY_MOST], "line": line})
    return out


def _abbreviation(word, doc):
    lead, core, trail = _split(word["text"])
    return (core + trail.rstrip(")]}\"'”’")) in doc["abbreviations"] or core in doc["abbreviations"]


def sentences(ws, rules):
    """[(first, end)] word-index ranges, one per sentence of the words ws (as words() gives them)."""
    doc, out, start, depth = rules["doc"], [], 0, 0
    for n, w in enumerate(ws):
        depth = max(0, depth + w["text"].count("(") + w["text"].count("[") - w["text"].count(")") - w["text"].count("]"))
        nxt = ws[n + 1] if n + 1 < len(ws) else None
        if nxt is None:
            break
        end_mark = w["text"].rstrip(")]}\"'”’*_")[-1:] in ENDS and not _abbreviation(w, doc)
        starts = nxt["text"].lstrip("\"'“‘([*_")[:1]
        if depth == 0 and (nxt["line"] or (end_mark and (not starts or starts.isupper() or starts.isdigit()
                                                         or nxt["text"][:1] in "\"'“‘(["))):
            out.append((start, n + 1))
            start = n + 1
    if ws:
        out.append((start, len(ws)))
    merged = []
    for first, end in out:  # A sentence of fewer than MIN_WORDS spoken words joins the next.
        if merged and sum(1 for w in ws[merged[-1][0]:merged[-1][1]] if w["say"]) < MIN_WORDS:
            merged[-1] = (merged[-1][0], end)
        else:
            merged.append((first, end))
    if len(merged) > 1 and sum(1 for w in ws[merged[-1][0]:merged[-1][1]] if w["say"]) < MIN_WORDS:
        last = merged.pop()
        merged[-1] = (merged[-1][0], last[1])
    return [s for s in merged if any(w["say"] for w in ws[s[0]:s[1]])]

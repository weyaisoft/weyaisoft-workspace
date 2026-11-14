"""Fleet prose check at Stop: send a final reply back once when it holds an unambiguous AI-writing tell.

It scans only the turn's last assistant message, skips code and quoted text, and blocks only on the short
BLOCK list below: phrases a careful writer almost never uses on purpose. unslop's broader lists
(.claude/skills/unslop/references/taboo-phrases.md and scripts/banned_phrase_scan.py) stay advisory; a
pattern that is sometimes fine is left out here rather than warned about. The masking follows unslop's
banned_phrase_scan.mask_ignored_spans.

A block exits 2 with the matched phrases and advice on stderr; Claude Code and Codex both feed that back to
the agent as the continuation. Like the completion and hard-line checks it blocks at most once per turn: a
Stop that a hook already continued (stop_hook_active) is allowed. No model is called. Any failure allows
the reply. Every check appends one line to the Fleet event log (bootstrap/EVENTS.md): the outcome and pattern
ids only, never the reply.
"""

import json
import os
import re
import sys
import time


APOSTROPHE = "['’]"
# (id, pattern, advice). Case-insensitive. Keep each one something a careful writer almost never does on purpose.
# Single stock words (delve, tapestry) are left out: replies that discuss slop list them unquoted.
BLOCK = (
    ('absolutely-right', r"\byou" + APOSTROPHE + r"re (?:absolutely|completely|totally) right\b",
     'chatbot agreement; drop it and give the answer'),
    ('great-question', r'\bgreat question\b', 'chatbot flattery; cut it'),
    ('hope-this-helps', r'\b(?:I )?hope this helps\b', 'chatbot sign-off; cut it'),
    ('apology-confusion', r'\bapologi[sz]e for (?:the|any) confusion\b', 'chatbot apology; say what was wrong instead'),
    ('ai-disclaimer', r'\bas an AI (?:language model|assistant)\b|\bas of my last (?:training|knowledge) (?:update|cutoff)\b',
     'chatbot boilerplate; cut it'),
    ('chat-opener', r'\A\s*(?:Certainly|Absolutely|Of course|Sure thing)!', 'chatbot opener; start with the answer'),
    ('heres-the-thing', r'\bhere' + APOSTROPHE + r's the thing\b', 'staged run-up; start with the point'),
    ('dive-in', r'\blet' + APOSTROPHE + r's dive in(?:to)?\b|\bwithout further ado\b', 'staged run-up; start with the point'),
    ('sink-in', r'\blet that sink in\b|(?:^|[.!?]\s+)read that again\b', 'one-line emphasis; cut it'),
    ('honestly', r'(?:^|[.!?]\s+)honestly\?', 'staged candour; cut it and state the point'),
    ('real-talk', r'\breal talk\b', 'staged candour; cut it'),
    ('not-just', r"\b(?:it" + APOSTROPHE + r"?s not|it is not|this is not|that" + APOSTROPHE + r"?s not|isn" + APOSTROPHE
     + r"?t|is not)\s+(?:just|merely|only)\b[^.;!?\n]{1,60}[,;—–-]\s*(?:it" + APOSTROPHE + r"?s|it is|it was|"
     r"they" + APOSTROPHE + r"?re|that" + APOSTROPHE + r"?s)\b"
     # An additive sentence ("isn't only X, it's also Y", "... it is read by Z too") is ordinary prose, not a contrast.
     r"(?!\s+(?:also|even)\b)(?![^.;!?\n]*\b(?:too|as well)\b)",
     'not-X-but-Y contrast; state what it is directly'),
    ('not-because', r'\bnot because\b[^.!?\n]{1,80}\.\s+because\b', 'split contrast; give the reason in one sentence'),
    ('testament', r'\b(?:a|stands as a|serves as a) testament to\b', 'inflated claim; state the fact'),
    ('treasure-trove', r'\btreasure trove\b', 'stock AI phrase; say what it holds'),
    ('unlock-potential', r'\b(?:unlock|harness)(?:es|s|ed|ing)? the (?:full )?(?:power|potential)\b',
     'sales language; say what it does'),
    ('landscape', r"\bin today" + APOSTROPHE + r"s (?:fast-paced|digital|ever-changing|rapidly)|\bever-evolving landscape\b",
     'filler; cut it'),
)
COMPILED = tuple((code, re.compile(pattern, re.I | re.M), advice) for code, pattern, advice in BLOCK)


def _blank(match):
    return re.sub(r'[^\n]', ' ', match.group(0))


def mask(text):
    """Blank out code and quoted text, keeping offsets: fences, inline code, indented code, blockquotes,
    double-quoted spans. Single quotes are left alone, as in unslop: they collide with apostrophes."""
    text = re.sub(r'(?ms)^[ \t]*(```|~~~).*?(?:^[ \t]*\1[^\n]*$|\Z)', _blank, text)
    text = re.sub(r'`[^`\n]+`', _blank, text)
    text = re.sub(r'(?m)^(?: {4}|\t).*$', _blank, text)
    text = re.sub(r'(?m)^[ \t]*>.*$', _blank, text)
    text = re.sub(r'"[^"\n]*"|“[^”\n]*”', _blank, text)
    return text


def findings(reply):
    """[(code, matched phrase, advice)] for the BLOCK patterns in a reply, one per pattern, in reply order."""
    scanned = mask(reply)
    found = []
    for code, pattern, advice in COMPILED:
        match = pattern.search(scanned)
        if match:
            phrase = ' '.join(reply[match.start():match.end()].split()).strip(' .!?')
            found.append((match.start(), code, phrase, advice))
    return [(code, phrase, advice) for _, code, phrase, advice in sorted(found)]


def message(found):
    lines = ['Fleet prose check: the final reply has clear AI-writing tells. Rewrite those sentences plainly and '
             'send the reply again; this check does not block twice in a turn.']
    lines += ['- "%s": %s.' % (phrase[:80], advice) for _, phrase, advice in found]
    return '\n'.join(lines) + '\n'


_EVENTS = None


def log_event(*args, **kwargs):
    """Append one line to the Fleet event log (fleet_events.py beside this file, else the PC's installed copy under
    ~/.fleet/memory). Never raises: a failure to log changes nothing."""
    global _EVENTS
    try:
        if _EVENTS is None:
            _EVENTS = sys.modules.get('fleet_events') or False
            folders = (os.path.dirname(os.path.abspath(__file__)),
                       os.environ.get('FLEET_MEMORY_HOME') or os.path.join(os.path.expanduser('~'), '.fleet', 'memory'))
            for folder in folders if not _EVENTS else ():
                candidate = os.path.join(folder, 'fleet_events.py')
                if os.path.isfile(candidate):
                    import importlib.util
                    spec = importlib.util.spec_from_file_location('fleet_events', candidate)
                    module = importlib.util.module_from_spec(spec)
                    spec.loader.exec_module(module)
                    _EVENTS = sys.modules['fleet_events'] = module
                    break
        return _EVENTS.record(*args, **kwargs) if _EVENTS else None
    except Exception:
        return None


OUTCOMES = {'pass': ('allowed', None, None), 'block': ('blocked', None, 'Sent the reply back once for AI-writing tells'),
            'skip': ('skipped', 'already-continued', 'A stop hook already continued this turn'),
            'empty': ('nothing', 'no-reply', None), 'error': ('failed', 'hook-error', 'The check broke; the reply stands')}


def log(event, outcome, codes=(), started=None):
    """One event-log line for this check: the outcome and pattern ids, never the reply."""
    decision, code, reason = OUTCOMES[outcome]
    codes = list(codes)
    log_event('prose-check', 'Stop', decision, (codes[0] if codes and outcome == 'block' else code), reason,
              hook_input=event, started=started, detail={'patterns': codes} if codes else None)


def check(event):
    """(exit code, stderr text) for one hook event."""
    started = time.perf_counter()
    if event.get('hook_event_name') != 'Stop':
        return 0, ''
    if event.get('stop_hook_active'):
        log(event, 'skip', started=started)
        return 0, ''
    reply = event.get('last_assistant_message')
    if not isinstance(reply, str) or not reply.strip():
        log(event, 'empty', started=started)
        return 0, ''
    found = findings(reply)
    if not found:
        log(event, 'pass', started=started)
        return 0, ''
    log(event, 'block', [code for code, _, _ in found], started)
    return 2, message(found)


def main():
    event = {}
    try:
        if hasattr(sys.stdin, 'reconfigure'):
            sys.stdin.reconfigure(encoding='utf-8-sig', errors='replace')
        event = json.loads(sys.stdin.read().lstrip('﻿') or '{}')
        if not isinstance(event, dict):
            raise ValueError('The event is not a JSON object')
        code, text = check(event)
    except Exception as error:  # Fail open: a broken check never holds the agent.
        log_event('prose-check', 'Stop', 'failed', 'hook-error', OUTCOMES['error'][2],
                  hook_input=event if isinstance(event, dict) else {}, detail={'errors': [type(error).__name__]})
        return 0
    if text:
        if hasattr(sys.stderr, 'reconfigure'):
            sys.stderr.reconfigure(encoding='utf-8')
        sys.stderr.write(text)
    return code


if __name__ == '__main__':
    sys.exit(main())

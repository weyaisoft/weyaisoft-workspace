# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002
"""UK local time without tzdata (Windows Python here has none): BST from 01:00 UTC on the last Sunday of March
to 01:00 UTC on the last Sunday of October, GMT otherwise."""
import datetime as dt

def _last_sunday(year, month):
    d = dt.date(year, month + 1, 1) - dt.timedelta(days=1)
    return d - dt.timedelta(days=(d.weekday() + 1) % 7)

def uk(t):
    u = dt.datetime.fromtimestamp(t, dt.timezone.utc)
    start = dt.datetime.combine(_last_sunday(u.year, 3), dt.time(1), dt.timezone.utc)
    end = dt.datetime.combine(_last_sunday(u.year, 10), dt.time(1), dt.timezone.utc)
    off = 1 if start <= u < end else 0
    return (u + dt.timedelta(hours=off)).replace(tzinfo=None), ("BST" if off else "GMT")

def ukday(t):
    return uk(t)[0].strftime("%Y-%m-%d")

def ukstr(t):
    d, z = uk(t)
    return d.strftime("%Y-%m-%d %H:%M ") + z

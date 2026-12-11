"""Read UTC visit logs and build dispatch reports."""

from __future__ import annotations

import csv
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Iterable, TextIO


@dataclass(frozen=True)
class Visit:
    technician: str
    site: str
    ticket: str
    arrived: datetime
    departed: datetime

    def __post_init__(self) -> None:
        for stamp in (self.arrived, self.departed):
            if stamp.tzinfo != timezone.utc:
                raise ValueError("visit times must be UTC")
        if self.departed <= self.arrived:
            raise ValueError("departure must follow arrival")


def load_visits(source: TextIO) -> list[Visit]:
    reader = csv.DictReader(source)
    required = {"technician", "site", "ticket", "arrived", "departed"}
    if not required.issubset(reader.fieldnames or ()):
        raise ValueError("missing visit columns")

    visits = []
    for row in reader:
        visits.append(
            Visit(
                technician=row["technician"],
                site=row["site"],
                ticket=row["ticket"],
                arrived=datetime.fromisoformat(row["arrived"]),
                departed=datetime.fromisoformat(row["departed"]),
            )
        )
    return visits


def day_bounds(day: date) -> tuple[datetime, datetime]:
    start = datetime.combine(day, time.min, tzinfo=timezone.utc)
    return start, start + timedelta(days=1)


def visits_on(visits: Iterable[Visit], day: date) -> list[Visit]:
    start, stop = day_bounds(day)
    return [
        visit
        for visit in visits
        if visit.arrived < stop and visit.departed > start
    ]


def write_detail(visits: Iterable[Visit], target: TextIO) -> None:
    writer = csv.writer(target)
    writer.writerow(("ticket", "technician", "site", "arrived", "departed"))
    ordered = sorted(visits, key=lambda v: (v.arrived, v.ticket))
    for visit in ordered:
        writer.writerow(
            (
                visit.ticket,
                visit.technician,
                visit.site,
                visit.arrived.isoformat(),
                visit.departed.isoformat(),
            )
        )


def sites_served(visits: Iterable[Visit], day: date) -> dict[str, set[str]]:
    sites: dict[str, set[str]] = {}
    for visit in visits_on(visits, day):
        sites.setdefault(visit.technician, set()).add(visit.site)
    return sites

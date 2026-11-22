"""Ingest sensor readings from the CSV exports produced by the field gateways."""

from __future__ import annotations

import csv
import logging
import math
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Iterator

log = logging.getLogger(__name__)

REQUIRED_COLUMNS = ("sensor_id", "timestamp", "metric", "value")
KNOWN_METRICS = {"temperature_c", "humidity_pct", "pressure_hpa"}


@dataclass(frozen=True)
class Reading:
    sensor_id: str
    timestamp: datetime
    metric: str
    value: float


class IngestError(ValueError):
    pass


def parse_timestamp(raw: str) -> datetime:
    """Parse an ISO-8601 timestamp and normalise it to UTC."""
    ts = datetime.fromisoformat(raw.strip())
    if ts.tzinfo is None:
        raise IngestError(f"timestamp without timezone: {raw!r}")
    return ts.astimezone(timezone.utc)


def parse_row(row: dict[str, str], line_no: int) -> Reading | None:
    """Turn one CSV row into a Reading, or None if the row should be skipped.

    Gateways write ``NaN`` when a sensor was online but produced no sample.
    Those rows are kept so that gaps remain visible downstream.
    """
    metric = row["metric"].strip()
    if metric not in KNOWN_METRICS:
        log.warning("line %d: unknown metric %r, skipping", line_no, metric)
        return None
    try:
        value = float(row["value"])
    except ValueError:
        log.warning("line %d: non-numeric value %r, skipping", line_no, row["value"])
        return None
    if math.isnan(value):
        return Reading(row["sensor_id"].strip(), parse_timestamp(row["timestamp"]), metric, value)
    if metric == "humidity_pct" and not 0.0 <= value <= 100.0:
        log.warning("line %d: humidity out of range %r, skipping", line_no, value)
        return None
    if metric == "pressure_hpa" and value <= 0:
        log.warning("line %d: non-positive pressure %r, skipping", line_no, value)
        return None
    return Reading(
        sensor_id=row["sensor_id"].strip(),
        timestamp=parse_timestamp(row["timestamp"]),
        metric=metric,
        value=value,
    )


def read_csv(path: Path) -> Iterator[Reading]:
    with path.open(newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        missing = [c for c in REQUIRED_COLUMNS if c not in (reader.fieldnames or [])]
        if missing:
            raise IngestError(f"{path}: missing columns {missing}")
        for line_no, row in enumerate(reader, start=2):
            reading = parse_row(row, line_no)
            if reading is not None:
                yield reading


def ingest_files(paths: Iterable[Path]) -> list[Reading]:
    """Read every export and return readings ordered by sensor, metric and time."""
    readings: list[Reading] = []
    for path in paths:
        count_before = len(readings)
        readings.extend(read_csv(path))
        log.info("%s: %d readings", path, len(readings) - count_before)
    readings.sort(key=lambda r: (r.sensor_id, r.metric, r.timestamp))
    return readings

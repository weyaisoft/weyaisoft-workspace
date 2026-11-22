from __future__ import annotations

import sqlite3
from dataclasses import dataclass


@dataclass(frozen=True)
class DeskCard:
    hold_id: int
    label: str
    created_at: int
    expires_at: int


def desk_label(counter_ref: str | None, contact_email: str) -> str:
    return counter_ref or contact_email


def reserve(
    db: sqlite3.Connection,
    *,
    office: str,
    contact_email: str,
    counter_ref: str | None,
    created_at: int,
    expires_at: int,
) -> int:
    if not office or not contact_email:
        raise ValueError("office and contact are required")
    if expires_at <= created_at:
        raise ValueError("hold must expire after creation")
    with db:
        cursor = db.execute(
            """
            INSERT INTO pickup_hold
                (office, contact_email, counter_ref, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (office, contact_email, counter_ref, created_at, expires_at),
        )
        return int(cursor.lastrowid)


def desk_cards(db: sqlite3.Connection, office: str) -> list[DeskCard]:
    rows = db.execute(
        """
        SELECT id, counter_ref, contact_email, created_at, expires_at
        FROM pickup_hold
        WHERE office = ?
        ORDER BY created_at, id
        """,
        (office,),
    )
    return [
        DeskCard(hold_id, desk_label(ref, email), created, expires)
        for hold_id, ref, email, created, expires in rows
    ]


def extend(
    db: sqlite3.Connection,
    hold_id: int,
    *,
    expected_expiry: int,
    new_expiry: int,
) -> bool:
    if new_expiry <= expected_expiry:
        raise ValueError("new expiry must follow current expiry")
    with db:
        cursor = db.execute(
            """
            UPDATE pickup_hold
            SET expires_at = ?
            WHERE id = ? AND expires_at = ?
            """,
            (new_expiry, hold_id, expected_expiry),
        )
        return cursor.rowcount == 1

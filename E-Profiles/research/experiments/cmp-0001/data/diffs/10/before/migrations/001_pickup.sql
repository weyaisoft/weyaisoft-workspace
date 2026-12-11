CREATE TABLE pickup_hold (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    office TEXT NOT NULL,
    counter_ref TEXT,
    contact_email TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    CHECK (expires_at > created_at)
);

CREATE INDEX pickup_hold_office ON pickup_hold (office, expires_at, id);

CREATE TABLE IF NOT EXISTS holder_snapshots (
  mint TEXT NOT NULL,
  day TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  supply_raw TEXT NOT NULL,
  accounts_json TEXT NOT NULL,
  PRIMARY KEY (mint, day)
);

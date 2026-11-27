CREATE TABLE trips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL
);

ALTER TABLE positions
ADD COLUMN trip_id INTEGER REFERENCES trips(id);

CREATE INDEX idx_positions_trip_id
ON positions(trip_id);
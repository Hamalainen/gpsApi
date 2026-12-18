-- The trip_id index also orders rows by rowid (positions.id INTEGER PRIMARY KEY).
-- It supports both the incremental counter and cursor pagination.
CREATE INDEX IF NOT EXISTS idx_positions_trip_id ON positions(trip_id);

ALTER TABLE trips ADD COLUMN position_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE trips ADD COLUMN last_position_id INTEGER NOT NULL DEFAULT 0;

-- One-time backfill. No existing GPS positions are modified.
UPDATE trips
SET position_count = (
  SELECT COUNT(*) FROM positions WHERE trip_id = trips.id
),
last_position_id = COALESCE((
  SELECT MAX(id) FROM positions WHERE trip_id = trips.id
), 0);

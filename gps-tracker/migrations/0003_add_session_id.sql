ALTER TABLE trips ADD COLUMN session_id TEXT;

CREATE UNIQUE INDEX idx_trips_session_id
ON trips (session_id);
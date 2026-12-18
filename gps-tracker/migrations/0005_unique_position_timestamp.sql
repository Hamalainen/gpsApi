CREATE UNIQUE INDEX idx_positions_trip_recorded_at
ON positions (trip_id, recorded_at);
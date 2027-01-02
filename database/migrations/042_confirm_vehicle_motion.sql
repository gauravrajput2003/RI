-- Per-tracker evidence survives worker restarts. A heartbeat is never a GPS fix.
ALTER TABLE device_status
  ADD COLUMN motion_origin geography(Point,4326),
  ADD COLUMN motion_sample_at timestamptz;

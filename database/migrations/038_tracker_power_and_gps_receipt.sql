CREATE INDEX locations_valid_gps_receipt_idx
  ON locations (device_id, vehicle_id, server_received_at DESC)
  WHERE gps_valid = true AND latitude BETWEEN -90 AND 90
    AND longitude BETWEEN -180 AND 180 AND NOT (latitude = 0 AND longitude = 0);

CREATE TABLE tracker_external_power (
  assignment_id uuid PRIMARY KEY REFERENCES vehicle_device_assignments(id) ON DELETE CASCADE,
  connected boolean NOT NULL,
  observed_at timestamptz NOT NULL
);

CREATE TABLE tracker_power_cut_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id uuid NOT NULL REFERENCES vehicle_device_assignments(id) ON DELETE CASCADE,
  occurred_at timestamptz NOT NULL,
  processed_at timestamptz
);

CREATE INDEX tracker_power_cut_pending_idx ON tracker_power_cut_events(id) WHERE processed_at IS NULL;

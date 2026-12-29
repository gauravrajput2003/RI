CREATE TABLE live_vehicle_status_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id uuid NOT NULL REFERENCES vehicle_device_assignments(id) ON DELETE CASCADE,
  previous_state device_connection_state NOT NULL,
  state device_connection_state NOT NULL,
  current_speed double precision,
  current_ignition boolean,
  occurred_at timestamptz NOT NULL,
  processed_at timestamptz
);

CREATE INDEX live_vehicle_status_pending_idx ON live_vehicle_status_events(id) WHERE processed_at IS NULL;
CREATE INDEX live_vehicle_status_processed_idx ON live_vehicle_status_events(processed_at) WHERE processed_at IS NOT NULL;

CREATE FUNCTION record_live_vehicle_status_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO live_vehicle_status_events(assignment_id,previous_state,state,current_speed,current_ignition,occurred_at)
  SELECT a.id,OLD.state,NEW.state,NEW.current_speed,NEW.current_ignition,clock_timestamp()
  FROM vehicle_device_assignments a
  WHERE a.device_id=NEW.device_id AND a.unassigned_at IS NULL AND a.assigned_at<=clock_timestamp();
  RETURN NULL;
END;
$$;

CREATE TRIGGER live_vehicle_status_event AFTER UPDATE OF state ON device_status
FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.state IN ('MOVING','IDLE','STOPPED'))
EXECUTE FUNCTION record_live_vehicle_status_event();

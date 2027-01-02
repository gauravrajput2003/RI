-- The position state still drives the map. Only ACC edges and an uninterrupted
-- idle period produce voice alerts. Future rows survive service restarts.
ALTER TABLE live_vehicle_status_events ADD COLUMN alert_kind text
  CHECK (alert_kind IN ('STARTED','STOPPED','IDLE'));
CREATE INDEX one_pending_idle_per_assignment ON live_vehicle_status_events(assignment_id)
  WHERE processed_at IS NULL AND alert_kind='IDLE';

DROP TRIGGER live_vehicle_status_event ON device_status;
CREATE OR REPLACE FUNCTION record_live_vehicle_status_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  assignment uuid;
  previous_acc boolean;
  previous_motion device_connection_state := 'OFFLINE';
  observed timestamptz := clock_timestamp();
  kind text;
BEGIN
  IF TG_OP='UPDATE' THEN
    previous_acc:=OLD.current_ignition;
    previous_motion:=OLD.state;
    IF OLD.state=NEW.state AND previous_acc IS NOT DISTINCT FROM NEW.current_ignition THEN RETURN NULL; END IF;
  END IF;
  SELECT id INTO assignment FROM vehicle_device_assignments
    WHERE device_id=NEW.device_id AND unassigned_at IS NULL AND assigned_at<=observed;
  IF assignment IS NULL THEN RETURN NULL; END IF;
  UPDATE live_vehicle_status_events SET processed_at=observed
    WHERE assignment_id=assignment AND processed_at IS NULL AND alert_kind='IDLE' AND occurred_at>observed;
  IF NEW.current_ignition IS TRUE AND previous_acc IS NOT TRUE THEN kind:='STARTED';
  ELSIF NEW.current_ignition IS FALSE AND previous_acc IS TRUE THEN kind:='STOPPED';
  END IF;
  INSERT INTO live_vehicle_status_events(assignment_id,previous_state,state,current_speed,current_ignition,occurred_at,alert_kind)
    VALUES(assignment,previous_motion,NEW.state,NEW.current_speed,NEW.current_ignition,observed,kind);
  IF NEW.state='IDLE' AND NEW.current_ignition IS TRUE THEN
    INSERT INTO live_vehicle_status_events(assignment_id,previous_state,state,current_speed,current_ignition,occurred_at,alert_kind)
      VALUES(assignment,NEW.state,NEW.state,NEW.current_speed,true,observed+interval '3 minutes','IDLE');
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER live_vehicle_status_event AFTER INSERT OR UPDATE OF state,current_ignition ON device_status
FOR EACH ROW EXECUTE FUNCTION record_live_vehicle_status_event();

ALTER TABLE tracker_external_power ADD COLUMN alarm_active boolean NOT NULL DEFAULT false;
-- An old flag-only observation is not evidence of a GT06 alarm.
ALTER TABLE tracker_power_cut_events ADD COLUMN alarm_confirmed boolean NOT NULL DEFAULT false;
ALTER TABLE mobile_push_devices ADD COLUMN power_voice_channel boolean NOT NULL DEFAULT false;

import type {PoolClient} from 'pg';

/** The caller holds the device row lock, serializing reports across reconnects. */
export async function recordExternalPower(client:PoolClient,deviceId:string,at:Date,metadata:Record<string,unknown>) {
 const alarm=metadata.powerFailure===true;
 const connected=alarm?false:metadata.externalPower;
 if(typeof connected!=='boolean')return;
 const assignment=(await client.query<{id:string}>(`
  SELECT a.id FROM vehicle_device_assignments a JOIN vehicles v ON v.id=a.vehicle_id
  WHERE a.device_id=$1 AND a.unassigned_at IS NULL AND a.assigned_at<=$2
    AND v.active AND v.deleted_at IS NULL`,[deviceId,at])).rows[0];
 if(!assignment)return;
 const change=await client.query(`
  INSERT INTO tracker_external_power(assignment_id,connected,observed_at,alarm_active) VALUES($1,$2,$3,$4)
  ON CONFLICT(assignment_id) DO UPDATE SET connected=EXCLUDED.connected,observed_at=EXCLUDED.observed_at,
    alarm_active=EXCLUDED.alarm_active
  WHERE (tracker_external_power.observed_at<EXCLUDED.observed_at AND tracker_external_power.connected<>EXCLUDED.connected)
    OR (EXCLUDED.alarm_active AND NOT tracker_external_power.alarm_active AND tracker_external_power.observed_at<=EXCLUDED.observed_at)
  RETURNING assignment_id`,[assignment.id,connected,at,alarm]);
 if(alarm&&change.rowCount)await client.query(
  'INSERT INTO tracker_power_cut_events(assignment_id,occurred_at,alarm_confirmed) VALUES($1,$2,true)',[assignment.id,at]);
 // Keep the receipt watermark even on repeats, so a late packet cannot undo a newer report.
 if(!change.rowCount)await client.query(
  'UPDATE tracker_external_power SET observed_at=$2 WHERE assignment_id=$1 AND connected=$3 AND observed_at<$2',
  [assignment.id,at,connected]);
}

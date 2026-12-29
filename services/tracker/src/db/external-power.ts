import type {PoolClient} from 'pg';

/** The caller holds the device row lock, serializing reports across reconnects. */
export async function recordExternalPower(client:PoolClient,deviceId:string,at:Date,metadata:Record<string,unknown>) {
 const connected=metadata.powerFailure===true?false:metadata.externalPower;
 if(typeof connected!=='boolean')return;
 const assignment=(await client.query<{id:string}>(`
  SELECT a.id FROM vehicle_device_assignments a JOIN vehicles v ON v.id=a.vehicle_id
  WHERE a.device_id=$1 AND a.unassigned_at IS NULL AND a.assigned_at<=$2
    AND v.active AND v.deleted_at IS NULL`,[deviceId,at])).rows[0];
 if(!assignment)return;
 const change=await client.query(`
  INSERT INTO tracker_external_power(assignment_id,connected,observed_at) VALUES($1,$2,$3)
  ON CONFLICT(assignment_id) DO UPDATE SET connected=EXCLUDED.connected,observed_at=EXCLUDED.observed_at
  WHERE tracker_external_power.observed_at<EXCLUDED.observed_at
    AND tracker_external_power.connected<>EXCLUDED.connected
  RETURNING assignment_id`,[assignment.id,connected,at]);
 if(!connected&&change.rowCount)await client.query(
  'INSERT INTO tracker_power_cut_events(assignment_id,occurred_at) VALUES($1,$2)',[assignment.id,at]);
 // Keep the receipt watermark even on repeats, so a late packet cannot undo a newer report.
 if(!change.rowCount)await client.query(
  'UPDATE tracker_external_power SET observed_at=$2 WHERE assignment_id=$1 AND connected=$3 AND observed_at<$2',
  [assignment.id,at,connected]);
}

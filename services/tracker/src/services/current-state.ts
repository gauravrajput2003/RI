import type {PoolClient} from 'pg';
import type {NormalizedLocation,DeviceState} from '@fleet/shared-types';
type StateDatabase=Pick<PoolClient,'query'>;

export function heartbeatState(metadata:Record<string,unknown>):{ignition:boolean|null;gsmSignal:number|null;speed:number|null;state:DeviceState} {
  const ignition=typeof metadata.ignition==='boolean'?metadata.ignition:null;
  const gsmSignal=typeof metadata.gsmSignal==='number'?metadata.gsmSignal:null;
  return {ignition,gsmSignal,speed:ignition===false?0:null,state:ignition===false?'STOPPED':ignition===true?'IDLE':'ONLINE'};
}

/** GT06 terminal status (bit2 charge, bit6 GPS on, bit7 relay cut). Only values a decoder actually reported
 * are returned; anything else stays null so a missing field never becomes 'not charging'. */
export function terminalStatusFields(metadata:Record<string,unknown>){
  const flag=(value:unknown)=>typeof value==='boolean'?value:null;
  const level=(value:unknown,max:number)=>typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=max?value:null;
  const terminal=(metadata.terminal&&typeof metadata.terminal==='object'?metadata.terminal:{}) as Record<string,unknown>;
  const oil=flag(metadata.oilElectricityConnected);
  return {charging:flag(metadata.charging)??flag(terminal.charging),voltageLevel:level(metadata.voltageLevel,6)??level(terminal.voltageLevel,6),
    gpsOn:flag(metadata.gpsPositioned)??flag(terminal.gpsOn),relayCut:(oil===null?null:!oil)??flag(terminal.relayCut)};
}
/** Ordinary GT06 locations omit ACC. Derive state from merged values so a
 * stationary fix retains the heartbeat's ACC. Invalid GPS cannot prove motion. */
export async function mergeCurrentLocation(client:StateDatabase,deviceId:string,location:NormalizedLocation,assignedAt:Date|null):Promise<DeviceState> {
  const sampleAt=location.trackerTimestamp==null?null:+new Date(location.trackerTimestamp);
  const age=sampleAt==null?null:+new Date(location.serverReceivedAt)-sampleAt;
  // Keep delayed positions in history, but never use their old speed/ACC as
  // evidence of current motion. A recent live fix still takes precedence.
  if(age!==null&&(!Number.isFinite(age)||age>120000||age< -60000)){
    const result=await client.query<{state:DeviceState}>(`INSERT INTO device_status(device_id,state,updated_at)
      VALUES($1,'ONLINE',now()) ON CONFLICT(device_id) DO UPDATE SET
      state=CASE WHEN device_status.last_location_at IS NULL OR device_status.last_location_at<$2::timestamptz-interval '2 minutes'
        THEN CASE WHEN device_status.current_ignition=true THEN 'IDLE' WHEN device_status.current_ignition=false THEN 'STOPPED' ELSE 'ONLINE' END::device_connection_state ELSE device_status.state END,
      current_speed=CASE WHEN device_status.last_location_at IS NULL OR device_status.last_location_at<$2::timestamptz-interval '2 minutes' THEN NULL ELSE device_status.current_speed END,
      current_gps_valid=CASE WHEN device_status.last_location_at IS NULL OR device_status.last_location_at<$2::timestamptz-interval '2 minutes' THEN false ELSE device_status.current_gps_valid END,
      updated_at=now() RETURNING state`,[deviceId,location.serverReceivedAt]);
    return result.rows[0].state;
  }
  const state=heartbeatState({ignition:location.ignition}).state;
  const valid=location.gpsValid && location.latitude!=null && location.longitude!=null
    && Math.abs(location.latitude)<=90 && Math.abs(location.longitude)<=180 && !!(location.latitude||location.longitude);
  // Both fixes must lie outside the stationary origin's jitter radius. A
  // single excursion and return, or replay of the first sample, cannot start a trip.
  const acc='COALESCE(EXCLUDED.current_ignition,device_status.current_ignition)';
  const consecutive=`device_status.current_ignition IS TRUE AND device_status.current_gps_valid
    AND device_status.motion_sample_at >= $12::timestamptz
    AND EXCLUDED.motion_sample_at - device_status.motion_sample_at <= interval '2 minutes'`;
  // Retain the stationary reference across small steps, so slow movement
  // accumulates instead of restarting the distance check on every packet.
  const origin='COALESCE(device_status.motion_origin,device_status.current_position)';
  const beyond=(point:string)=>`NOT ST_DWithin(${origin},${point},3)`;
  const confirmed=`${beyond('device_status.current_position')} AND ${beyond('EXCLUDED.current_position')}`;
  const result=await client.query<{state:DeviceState}>(`INSERT INTO device_status(device_id,state,last_location_at,connected_at,current_position,current_speed,current_ignition,current_gps_valid,current_satellites,current_battery_percent,current_gsm_signal,updated_at,motion_sample_at)
    VALUES($1,$2,$3,now(),CASE WHEN $4::double precision IS NULL OR $5::double precision IS NULL OR NOT $8 THEN NULL ELSE ST_SetSRID(ST_MakePoint($5,$4),4326)::geography END,$6,$7,$8,$9,$10,$11,now(),$13)
    ON CONFLICT(device_id) DO UPDATE SET
    state=CASE WHEN ${acc} IS FALSE THEN 'STOPPED' WHEN ${acc} IS NULL THEN 'ONLINE'
      WHEN NOT EXCLUDED.current_gps_valid AND device_status.state='MOVING' THEN 'MOVING'
      WHEN ${consecutive} AND EXCLUDED.current_gps_valid AND (
        (device_status.state='MOVING' AND NOT ST_DWithin(device_status.current_position,EXCLUDED.current_position,3)) OR
        (device_status.state='IDLE' AND ${confirmed})
      ) THEN 'MOVING' ELSE 'IDLE' END::device_connection_state,
    motion_origin=CASE WHEN ${acc} IS TRUE AND EXCLUDED.current_gps_valid AND ${consecutive}
      AND device_status.state='IDLE' AND NOT (${confirmed})
      THEN ${origin} END,
    motion_sample_at=EXCLUDED.motion_sample_at,
    last_location_at=EXCLUDED.last_location_at,current_position=COALESCE(EXCLUDED.current_position,device_status.current_position),
    current_speed=EXCLUDED.current_speed,current_ignition=COALESCE(EXCLUDED.current_ignition,device_status.current_ignition),
    current_gps_valid=EXCLUDED.current_gps_valid,current_satellites=COALESCE(EXCLUDED.current_satellites,device_status.current_satellites),
    current_battery_percent=COALESCE(EXCLUDED.current_battery_percent,device_status.current_battery_percent),
    current_gsm_signal=COALESCE(EXCLUDED.current_gsm_signal,device_status.current_gsm_signal),updated_at=now()
    WHERE device_status.motion_sample_at IS NULL OR EXCLUDED.motion_sample_at>device_status.motion_sample_at
      OR (EXCLUDED.current_ignition IS FALSE AND EXCLUDED.motion_sample_at=device_status.motion_sample_at)
    RETURNING state`,
  [deviceId,state,location.serverReceivedAt,location.latitude,location.longitude,valid?location.speed:null,location.ignition,valid,location.satellites,location.batteryPercent,location.gsmSignal,assignedAt,location.trackerTimestamp??location.serverReceivedAt]);
  if(!result.rows.length)return (await client.query<{state:DeviceState}>('SELECT state FROM device_status WHERE device_id=$1',[deviceId])).rows[0].state;
  // Alarm (0x16) packets carry terminal status; 0x12 packets do not and never touch these columns.
  const terminal=terminalStatusFields(location.metadata??{});
  if(location.metadata?.terminal&&(terminal.charging!==null||terminal.voltageLevel!==null||terminal.gpsOn!==null||terminal.relayCut!==null))
    await client.query(`UPDATE device_status SET current_charging=COALESCE($2,current_charging),current_voltage_level=COALESCE($3,current_voltage_level),
      current_gps_on=COALESCE($4,current_gps_on),current_relay_cut=COALESCE($5,current_relay_cut),status_reported_at=$6 WHERE device_id=$1`,
    [deviceId,terminal.charging,terminal.voltageLevel,terminal.gpsOn,terminal.relayCut,location.serverReceivedAt]);
  return result.rows[0].state;
}

export async function mergeHeartbeat(client:StateDatabase,identity:string,at:Date,metadata:Record<string,unknown>) {
  const update=heartbeatState(metadata),terminal=terminalStatusFields(metadata);
  await client.query('UPDATE devices SET last_seen_at=GREATEST(last_seen_at,$2),last_heartbeat_at=GREATEST(last_heartbeat_at,$2),updated_at=now() WHERE identity_type=$1 AND identity_value=$3 AND active=true AND deleted_at IS NULL',['IMEI',at,identity]);
  return client.query(`INSERT INTO device_status(device_id,state,last_heartbeat_at,current_ignition,current_speed,current_gsm_signal,current_charging,current_voltage_level,current_gps_on,current_relay_cut,status_reported_at,updated_at,heartbeat_ignition,heartbeat_ignition_at)
    SELECT id,$4,$2::timestamptz,$5,$6,$7,$8::boolean,$9::smallint,$10::boolean,$11::boolean,$2::timestamptz,now(),$5,CASE WHEN $5::boolean IS NOT NULL THEN $2::timestamptz END FROM devices WHERE identity_type=$1 AND identity_value=$3 AND active=true AND deleted_at IS NULL
    ON CONFLICT(device_id) DO UPDATE SET state=CASE
      WHEN EXCLUDED.current_ignition IS NULL THEN device_status.state
      WHEN EXCLUDED.current_ignition=false THEN 'STOPPED'
      WHEN device_status.state='MOVING' AND device_status.last_location_at >= $2::timestamptz-interval '2 minutes' THEN 'MOVING'
      ELSE 'IDLE' END,
    last_heartbeat_at=EXCLUDED.last_heartbeat_at,current_ignition=COALESCE(EXCLUDED.current_ignition,device_status.current_ignition),
    motion_origin=CASE WHEN EXCLUDED.current_ignition IS NULL OR
      (EXCLUDED.current_ignition AND device_status.current_ignition) THEN device_status.motion_origin END,
    motion_sample_at=CASE WHEN EXCLUDED.current_ignition IS NULL OR
      (EXCLUDED.current_ignition AND device_status.current_ignition) THEN device_status.motion_sample_at END,
    current_speed=COALESCE(EXCLUDED.current_speed,device_status.current_speed),
    current_gsm_signal=COALESCE(EXCLUDED.current_gsm_signal,device_status.current_gsm_signal),
    current_charging=COALESCE(EXCLUDED.current_charging,device_status.current_charging),current_voltage_level=COALESCE(EXCLUDED.current_voltage_level,device_status.current_voltage_level),
    current_gps_on=COALESCE(EXCLUDED.current_gps_on,device_status.current_gps_on),current_relay_cut=COALESCE(EXCLUDED.current_relay_cut,device_status.current_relay_cut),
    heartbeat_ignition=CASE WHEN EXCLUDED.heartbeat_ignition_at IS NOT NULL
      AND (device_status.heartbeat_ignition_at IS NULL OR EXCLUDED.heartbeat_ignition_at>device_status.heartbeat_ignition_at) THEN EXCLUDED.heartbeat_ignition ELSE device_status.heartbeat_ignition END,
    heartbeat_ignition_at=GREATEST(device_status.heartbeat_ignition_at,EXCLUDED.heartbeat_ignition_at),
    status_reported_at=EXCLUDED.status_reported_at,updated_at=now()`,
  ['IMEI',at,identity,update.state,update.ignition,update.speed,update.gsmSignal,terminal.charging,terminal.voltageLevel,terminal.gpsOn,terminal.relayCut]);
}

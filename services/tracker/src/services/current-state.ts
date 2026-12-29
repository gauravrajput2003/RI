import type {PoolClient} from 'pg';
import type {NormalizedLocation,DeviceState} from '@fleet/shared-types';
type StateDatabase=Pick<PoolClient,'query'>;

export function derivedState(location:Pick<NormalizedLocation,'speed'|'ignition'|'gpsValid'>,threshold:number):DeviceState {
  return location.gpsValid && location.speed!==null && location.speed>threshold ? 'MOVING'
    : location.ignition===true ? 'IDLE' : location.ignition===false ? 'STOPPED' : 'ONLINE';
}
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
export async function mergeCurrentLocation(client:StateDatabase,deviceId:string,location:NormalizedLocation,threshold:number):Promise<DeviceState> {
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
  const state=derivedState(location,threshold);
  const result=await client.query<{state:DeviceState}>(`INSERT INTO device_status(device_id,state,last_location_at,connected_at,current_position,current_speed,current_ignition,current_gps_valid,current_satellites,current_battery_percent,current_gsm_signal,updated_at)
    VALUES($1,$2,$3,now(),CASE WHEN $4::double precision IS NULL OR $5::double precision IS NULL OR NOT $8 THEN NULL ELSE ST_SetSRID(ST_MakePoint($5,$4),4326)::geography END,$6,$7,$8,$9,$10,$11,now())
    ON CONFLICT(device_id) DO UPDATE SET
    state=CASE WHEN EXCLUDED.current_gps_valid AND EXCLUDED.current_speed>$12 THEN 'MOVING'
      WHEN COALESCE(EXCLUDED.current_ignition,device_status.current_ignition)=true THEN 'IDLE'
      WHEN COALESCE(EXCLUDED.current_ignition,device_status.current_ignition)=false THEN 'STOPPED' ELSE 'ONLINE' END::device_connection_state,
    last_location_at=EXCLUDED.last_location_at,current_position=COALESCE(EXCLUDED.current_position,device_status.current_position),
    current_speed=EXCLUDED.current_speed,current_ignition=COALESCE(EXCLUDED.current_ignition,device_status.current_ignition),
    current_gps_valid=EXCLUDED.current_gps_valid,current_satellites=COALESCE(EXCLUDED.current_satellites,device_status.current_satellites),
    current_battery_percent=COALESCE(EXCLUDED.current_battery_percent,device_status.current_battery_percent),
    current_gsm_signal=COALESCE(EXCLUDED.current_gsm_signal,device_status.current_gsm_signal),updated_at=now() RETURNING state`,
  [deviceId,state,location.serverReceivedAt,location.latitude,location.longitude,location.gpsValid?location.speed:null,location.ignition,location.gpsValid,location.satellites,location.batteryPercent,location.gsmSignal,threshold]);
  // Alarm (0x16) packets carry terminal status; 0x12 packets do not and never touch these columns.
  const terminal=terminalStatusFields(location.metadata??{});
  if(location.metadata?.terminal&&(terminal.charging!==null||terminal.voltageLevel!==null||terminal.gpsOn!==null||terminal.relayCut!==null))
    await client.query(`UPDATE device_status SET current_charging=COALESCE($2,current_charging),current_voltage_level=COALESCE($3,current_voltage_level),
      current_gps_on=COALESCE($4,current_gps_on),current_relay_cut=COALESCE($5,current_relay_cut),status_reported_at=$6 WHERE device_id=$1`,
    [deviceId,terminal.charging,terminal.voltageLevel,terminal.gpsOn,terminal.relayCut,location.serverReceivedAt]);
  return result.rows[0].state;
}

export async function mergeHeartbeat(client:StateDatabase,identity:string,at:Date,metadata:Record<string,unknown>,threshold:number) {
  const update=heartbeatState(metadata),terminal=terminalStatusFields(metadata);
  await client.query('UPDATE devices SET last_seen_at=GREATEST(last_seen_at,$2),last_heartbeat_at=GREATEST(last_heartbeat_at,$2),updated_at=now() WHERE identity_type=$1 AND identity_value=$3 AND active=true AND deleted_at IS NULL',['IMEI',at,identity]);
  return client.query(`INSERT INTO device_status(device_id,state,last_heartbeat_at,current_ignition,current_speed,current_gsm_signal,current_charging,current_voltage_level,current_gps_on,current_relay_cut,status_reported_at,updated_at,heartbeat_ignition,heartbeat_ignition_at)
    SELECT id,$4,$2::timestamptz,$5,$6,$7,$9::boolean,$10::smallint,$11::boolean,$12::boolean,$2::timestamptz,now(),$5,CASE WHEN $5::boolean IS NOT NULL THEN $2::timestamptz END FROM devices WHERE identity_type=$1 AND identity_value=$3 AND active=true AND deleted_at IS NULL
    ON CONFLICT(device_id) DO UPDATE SET state=CASE
      WHEN EXCLUDED.current_ignition IS NULL THEN device_status.state
      WHEN EXCLUDED.current_ignition=false THEN 'STOPPED'
      WHEN device_status.last_location_at IS NULL OR device_status.last_location_at<$2::timestamptz-interval '2 minutes' THEN 'IDLE'
      WHEN device_status.current_gps_valid AND device_status.current_speed>$8 THEN 'MOVING'
      ELSE 'IDLE' END,
    last_heartbeat_at=EXCLUDED.last_heartbeat_at,current_ignition=COALESCE(EXCLUDED.current_ignition,device_status.current_ignition),
    current_speed=COALESCE(EXCLUDED.current_speed,device_status.current_speed),
    current_gsm_signal=COALESCE(EXCLUDED.current_gsm_signal,device_status.current_gsm_signal),
    current_charging=COALESCE(EXCLUDED.current_charging,device_status.current_charging),current_voltage_level=COALESCE(EXCLUDED.current_voltage_level,device_status.current_voltage_level),
    current_gps_on=COALESCE(EXCLUDED.current_gps_on,device_status.current_gps_on),current_relay_cut=COALESCE(EXCLUDED.current_relay_cut,device_status.current_relay_cut),
    heartbeat_ignition=CASE WHEN EXCLUDED.heartbeat_ignition_at IS NOT NULL
      AND (device_status.heartbeat_ignition_at IS NULL OR EXCLUDED.heartbeat_ignition_at>device_status.heartbeat_ignition_at) THEN EXCLUDED.heartbeat_ignition ELSE device_status.heartbeat_ignition END,
    heartbeat_ignition_at=GREATEST(device_status.heartbeat_ignition_at,EXCLUDED.heartbeat_ignition_at),
    status_reported_at=EXCLUDED.status_reported_at,updated_at=now()`,
  ['IMEI',at,identity,update.state,update.ignition,update.speed,update.gsmSignal,threshold,terminal.charging,terminal.voltageLevel,terminal.gpsOn,terminal.relayCut]);
}

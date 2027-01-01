import {Pool}from 'pg';import {env}from '../config/env.js';import type {NormalizedLocation}from '@fleet/shared-types';import {mergeHeartbeat,mergeCurrentLocation}from '../services/current-state.js';
import {recordExternalPower} from './external-power.js';
export const pool=new Pool({connectionString:env.DATABASE_URL,max:20,query_timeout:10000,application_name:'fleet-tracker'});
export async function markPacketSeen(deviceId:string,receivedAt:Date){
 await pool.query('UPDATE devices SET last_seen_at=GREATEST(last_seen_at,$2),updated_at=now() WHERE id=$1 AND active AND deleted_at IS NULL',[deviceId,receivedAt]);
}
export async function persist(location:NormalizedLocation){
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const device=(await client.query<{id:string}>(`
   UPDATE devices SET last_seen_at=GREATEST(last_seen_at,$2),last_location_at=GREATEST(last_location_at,$2),updated_at=now()
   WHERE identity_type='IMEI' AND identity_value=$1 AND active AND deleted_at IS NULL RETURNING id`,[location.imei,location.serverReceivedAt])).rows[0];
  if(!device){
   await client.query('ROLLBACK');
   return null;
  }
  const deviceId=device.id;
  const assignment=await client.query<{vehicle_id:string;assigned_at:Date}>(`
   SELECT vehicle_id,assigned_at FROM vehicle_device_assignments WHERE device_id=$1
     AND assigned_at<=$2 AND (unassigned_at IS NULL OR unassigned_at>$2)
     AND ($3::timestamptz IS NULL OR assigned_at<=$3)
   ORDER BY assigned_at DESC LIMIT 2`,[deviceId,location.serverReceivedAt,location.trackerTimestamp]);
  const vehicleId=assignment.rows.length===1?assignment.rows[0].vehicle_id:null;
  let metadata=location.metadata;
  if(vehicleId&&location.protocol==='GT06'&&location.ignition==null&&location.trackerTimestamp){
   const ignition=(await client.query<{heartbeat_ignition:boolean}>(`
    SELECT heartbeat_ignition FROM device_status WHERE device_id=$1 AND heartbeat_ignition IS NOT NULL
      AND heartbeat_ignition_at BETWEEN $2::timestamptz-interval '4 minutes' AND $2
      AND heartbeat_ignition_at>=$3 AND current_ignition=heartbeat_ignition
    `,[deviceId,location.trackerTimestamp,assignment.rows[0].assigned_at])).rows[0];
   if(ignition)metadata={...metadata,observedIgnition:ignition.heartbeat_ignition};
  }
  await client.query('INSERT INTO locations(device_id,vehicle_id,tracker_timestamp,server_received_at,latitude,longitude,position,speed,course,ignition,satellites,gps_valid,battery_percent,battery_voltage,gsm_signal,odometer,ac,door,relay,protocol,metadata) VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $5::double precision IS NULL OR $6::double precision IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($6,$5),4326)::geography END,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)',[deviceId,vehicleId,location.trackerTimestamp,location.serverReceivedAt,location.latitude,location.longitude,location.speed,location.course,location.ignition,location.satellites,location.gpsValid,location.batteryPercent,location.batteryVoltage,location.gsmSignal,location.odometer,location.ac,location.door,location.relay,location.protocol,metadata]);
  const state=await mergeCurrentLocation(client,deviceId,location,env.MOVEMENT_THRESHOLD_KPH);
  const {trackerTimestamp,serverReceivedAt}=location;
  if(location.protocol==='GT06'&&(!trackerTimestamp||Math.abs(+serverReceivedAt-+trackerTimestamp)<=120000)){
   // Use the alarm's sample time so a retransmission cannot undo a newer reconnection report.
   const observedAt=trackerTimestamp&&+trackerTimestamp<+serverReceivedAt?trackerTimestamp:serverReceivedAt;
   await recordExternalPower(client,deviceId,observedAt,location.metadata);
  }
  await client.query('COMMIT');
  return {deviceId,vehicleId,state};
 }catch(error){await client.query('ROLLBACK');throw error;}
 finally{client.release();}
}
export async function markHeartbeat(identity:string,at:Date,metadata:Record<string,unknown>={}){
 if(typeof metadata.externalPower!=='boolean')return mergeHeartbeat(pool,identity,at,metadata,env.MOVEMENT_THRESHOLD_KPH);
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const result=await mergeHeartbeat(client,identity,at,metadata,env.MOVEMENT_THRESHOLD_KPH);
  const device=(await client.query<{id:string}>("SELECT id FROM devices WHERE identity_type='IMEI' AND identity_value=$1 AND active AND deleted_at IS NULL",[identity])).rows[0];
  if(device)await recordExternalPower(client,device.id,at,metadata);
  await client.query('COMMIT');
  return result;
 }catch(error){await client.query('ROLLBACK');throw error;}
 finally{client.release();}
}

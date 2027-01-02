import type {PoolClient} from 'pg';
import {withParkingDelivery} from '../parking/delivery.js';
import {randomUUID,createHash} from 'node:crypto';
import {query,transaction} from '../../db/pool.js';
import {hasPermissionForUser} from '../authorization/permissions.js';
import {PERMISSIONS} from '@fleet/shared-types';
import {logger} from '../../lib/logger.js';
import {env} from '../../config/env.js';
import {packetDeadline,unreachableEventKey,vehicleActivityJoin} from '../vehicles/activity.js';

export function stateAlert(state:string,vehicleNumber:string) {
 const messages:Record<string,string>={STARTED:`Vehicle ${vehicleNumber} has been started.`,IDLE:`Vehicle ${vehicleNumber} is idle.`,STOPPED:`Vehicle ${vehicleNumber} has stopped.`};
 const eventTypes:Record<string,string>={STARTED:'VEHICLE_RUNNING',IDLE:'VEHICLE_IDLE',STOPPED:'VEHICLE_STOPPED'};
 return messages[state]?{message:messages[state],eventType:eventTypes[state]}:null;
}
export const refreshHash=(token:string)=>createHash('sha256').update(token).digest('hex');

// Recheck ownership, active login and notification permission at delivery time.
export async function recipients(vehicleId:string) {
 // A registration belongs to the login session even when its refresh token rotates.
 const result=await query<{id:string;user_id:string;expo_token:string|null;platform:string;sound:boolean;vibration:boolean;voice:boolean;voice_vehicles:string[];power_voice_channel:boolean;enabled_at:Date|string}>(`
 WITH RECURSIVE owners AS (SELECT owner_id id FROM vehicles WHERE id=$1
 UNION ALL SELECT u.owner_id FROM users u JOIN owners o ON u.id=o.id WHERE u.owner_id IS NOT NULL)
 SELECT d.*,GREATEST(d.updated_at,COALESCE((SELECT p.updated_at FROM mobile_vehicle_notification_preferences p WHERE p.user_id=d.user_id AND p.vehicle_id=$1),d.updated_at)) enabled_at FROM mobile_push_devices d JOIN users u ON u.id=d.user_id
 WHERE d.enabled AND u.active AND d.user_id IN (SELECT id FROM owners)
 AND EXISTS(SELECT 1 FROM refresh_tokens registered JOIN refresh_tokens current_login
   ON current_login.user_id=registered.user_id AND current_login.session_id=registered.session_id
   WHERE registered.user_id=d.user_id AND registered.token_hash=d.refresh_token_hash
   AND current_login.revoked_at IS NULL AND current_login.expires_at>now())
 AND NOT EXISTS(SELECT 1 FROM mobile_vehicle_notification_preferences p WHERE p.user_id=d.user_id AND p.vehicle_id=$1 AND p.muted)`,[vehicleId]);
 const allowed=[];
 for(const device of result.rows)if(await hasPermissionForUser(device.user_id,PERMISSIONS.notificationsView))allowed.push(device);
 return allowed;
}

export async function collectTransitions(emit:(userId:string,payload:Record<string,unknown>)=>void,
 publishState:(vehicleId:string,payload:Record<string,unknown>)=>Promise<void>=async()=>{},
 refreshStatus:(vehicleId:string)=>Promise<void>=async()=>{}) {
 const vehicles=await query<{id:string;vehicle_number:string;state:string;state_since_at:Date|null;last_seen_at:Date|null;assignment_id:string}>(`
 WITH current_states AS (
  SELECT v.id,v.vehicle_number,activity.last_seen_at,activity.active_assignment_id AS assignment_id,
    CASE WHEN now()>=clock.deadline THEN 'UNREACHABLE' ELSE COALESCE(activity.activity_state::text,'ONLINE') END state,
    CASE WHEN now()>=clock.deadline THEN clock.deadline ELSE activity.status_since_at END state_since_at
  FROM vehicles v ${vehicleActivityJoin}
  CROSS JOIN LATERAL (SELECT ${packetDeadline('activity.packet_clock_at','$1')} AS deadline) clock
  WHERE v.active AND v.deleted_at IS NULL AND clock.deadline IS NOT NULL
 )
 SELECT c.* FROM current_states c LEFT JOIN mobile_vehicle_transitions t ON t.vehicle_id=c.id
 WHERE (c.state='UNREACHABLE' AND t.state IS DISTINCT FROM c.state)
    OR (c.state<>'UNREACHABLE' AND c.last_seen_at IS NOT NULL AND t.state='UNREACHABLE' AND NOT EXISTS(
      SELECT 1 FROM live_vehicle_status_events e JOIN vehicle_device_assignments a ON a.id=e.assignment_id
      WHERE a.vehicle_id=c.id AND e.processed_at IS NULL AND e.occurred_at<=now()
    ))`,[env.PACKET_UNREACHABLE_TIMEOUT_SECONDS]);
 for(const vehicle of vehicles.rows){
  const unreachable=vehicle.state==='UNREACHABLE';
  const devices=await recipients(vehicle.id);
  const result=await transaction(async client=>{
   await client.query('INSERT INTO mobile_vehicle_transitions(vehicle_id,state) VALUES($1,$2) ON CONFLICT DO NOTHING',[vehicle.id,vehicle.state==='UNREACHABLE'?'ONLINE':vehicle.state]);
   const prior=(await client.query<{state:string;sequence:string}>('SELECT state,sequence FROM mobile_vehicle_transitions WHERE vehicle_id=$1 FOR UPDATE',[vehicle.id])).rows[0];
   if(prior.state===vehicle.state||(!unreachable&&prior.state!=='UNREACHABLE'))return null;
   const sequence=Number(prior.sequence)+1;
   await client.query('UPDATE mobile_vehicle_transitions SET state=$2,sequence=$3,updated_at=now() WHERE vehicle_id=$1',[vehicle.id,vehicle.state,sequence]);
   if(!unreachable)return {users:[],payload:null};
   const targets=devices.filter(device=>vehicle.state_since_at&&+new Date(device.enabled_at)<=+vehicle.state_since_at);
   const payload={id:randomUUID(),vehicleId:vehicle.id,vehicleNumber:vehicle.vehicle_number,eventType:'VEHICLE_UNREACHABLE',
    message:`Vehicle ${vehicle.vehicle_number} is unreachable.`,occurredAt:new Date().toISOString()};
   return queueVehicleAlert(client,'state',sequence,payload,targets,new Date(vehicle.state_since_at!));
  });
  if(result)await refreshStatus(vehicle.id).catch(error=>logger.warn({err:error},'Live status refresh failed'));
  if(result?.payload){
   for(const userId of result.users)emit(userId,result.payload);
   await publishState(vehicle.id,result.payload).catch(error=>logger.warn({err:error},'Live tracker state notification delivery failed'));
  }
 }
}

type MotionEvent = {
 id:string; assignment_id:string; vehicle_id:string; vehicle_number:string; deliver:boolean;
 alert_kind:string|null; state:string; previous_state:string; current_speed:number|null; current_ignition:boolean|null; occurred_at:Date; last_seen_at:Date|null;
};
export async function collectMotionTransitions(
 emit:(userId:string,payload:Record<string,unknown>)=>void,
 publishStatus:(vehicleId:string,payload:Record<string,unknown>)=>Promise<void>=async()=>{},
 publishNotification:(vehicleId:string,payload:Record<string,unknown>)=>Promise<void>=async()=>{},
) {
 const pending=await query<{id:string}>('SELECT id FROM live_vehicle_status_events WHERE processed_at IS NULL AND occurred_at<=now() ORDER BY occurred_at,id LIMIT 50');
 for(const {id} of pending.rows){
  const result=await transaction(async client=>{
   const event=(await client.query<MotionEvent>(`
    SELECT e.*,v.id AS vehicle_id,v.vehicle_number,activity.last_seen_at,
      a.id=activity.active_assignment_id AND a.unassigned_at IS NULL AND activity.activity_active
      AND v.deleted_at IS NULL AND now()<${packetDeadline('activity.packet_clock_at','$2')} AS deliver
    FROM live_vehicle_status_events e JOIN vehicle_device_assignments a ON a.id=e.assignment_id
    JOIN vehicles v ON v.id=a.vehicle_id ${vehicleActivityJoin}
    WHERE e.id=$1 AND e.processed_at IS NULL AND e.occurred_at<=now() FOR UPDATE OF e SKIP LOCKED`,[id,env.PACKET_UNREACHABLE_TIMEOUT_SECONDS])).rows[0];
   if(!event)return null;
   await client.query('UPDATE live_vehicle_status_events SET processed_at=now() WHERE id=$1',[id]);
   if(!event.deliver||Date.now()-+event.occurred_at>300000)return null;
   const at=event.occurred_at.toISOString();
   const status={vehicle_id:event.vehicle_id,state:event.state,ignition:event.current_ignition,current_speed:event.current_speed,
    status_since_at:at,status_checked_at:at,server_received_at:at,last_seen_at:event.last_seen_at?.toISOString()??null,unreachable:false};
   const alert=stateAlert(event.alert_kind??"",event.vehicle_number);
   await client.query(`UPDATE mobile_vehicle_transitions SET state=$2,updated_at=now()
     WHERE vehicle_id=$1 AND state='UNREACHABLE'`,[event.vehicle_id,event.state]);
   if(!alert)return {status,notification:null};
   const targets=(await recipients(event.vehicle_id)).filter(device=>+new Date(device.enabled_at)<=+event.occurred_at);
   const payload={id:randomUUID(),vehicleId:event.vehicle_id,vehicleNumber:event.vehicle_number,assignmentId:event.assignment_id,...alert,occurredAt:at};
   return {status:event.alert_kind==='IDLE'?null:status,notification:await queueVehicleAlert(client,'motion',event.id,payload,targets)};
  });
  if(!result)continue;
  if(result.status)await publishStatus(result.status.vehicle_id,result.status).catch(error=>logger.warn({err:error},'Live status delivery failed'));
  if(result.notification){
   for(const userId of result.notification.users)emit(userId,result.notification.payload);
   await publishNotification(result.notification.payload.vehicleId,result.notification.payload).catch(error=>logger.warn({err:error},'Live motion notification delivery failed'));
  }
 }
}

async function queueVehicleAlert(client:PoolClient,source:string,sequence:number|string,payload:{id:string;vehicleId:string;eventType:string;message:string;occurredAt:string},targets:Awaited<ReturnType<typeof recipients>>,deadline:Date|null=null){
 const key=deadline?unreachableEventKey(payload.vehicleId,deadline):`mobile:${source==='state'?'':source+':'}${payload.vehicleId}:${sequence}`;
 await client.query(`INSERT INTO notification_history(id,vehicle_id,event_type,message,occurred_at,dedup_key,metadata) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[payload.id,payload.vehicleId,payload.eventType,payload.message,deadline??payload.occurredAt,key,JSON.stringify({source:source==='power'?'tracker-external-power':'mobile-state-transition'})]);
 if(deadline){
  const recorded=(await client.query<{id:string}>('SELECT id FROM notification_history WHERE dedup_key=$1',[key])).rows[0];
  if(recorded)payload.id=recorded.id;
 }
 return enqueueVehiclePush(client,source,sequence,payload,targets);
}

async function enqueueVehiclePush(client:PoolClient,source:string,sequence:number|string,payload:{id:string;vehicleId:string},targets:Awaited<ReturnType<typeof recipients>>){
 for(const device of targets.filter(device=>device.expo_token))await client.query(`
  INSERT INTO mobile_push_outbox(event_id,device_id,vehicle_id,source,sequence,payload)
  VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[payload.id,device.id,payload.vehicleId,source,sequence,JSON.stringify(payload)]);
 return {payload,users:[...new Set(targets.map(device=>device.user_id))]};
}

export async function enqueueOverspeedAlert(client:PoolClient,sequence:number,payload:{id:string;vehicleId:string;vehicleNumber:string;assignmentId:string;eventType:string;message:string;occurredAt:string},alreadyRecorded:boolean){
 const targets=(await recipients(payload.vehicleId)).filter(device=>+new Date(device.enabled_at)<=+new Date(payload.occurredAt));
 if(alreadyRecorded)return enqueueVehiclePush(client,'overspeed',sequence,payload,targets);
 return queueVehicleAlert(client,'overspeed',sequence,payload,targets);
}

export async function collectPowerCuts(emit:(userId:string,payload:Record<string,unknown>)=>void,publish:(vehicleId:string,payload:Record<string,unknown>)=>Promise<void>=async()=>{}){
 const events=(await query<{id:string}>('SELECT id FROM tracker_power_cut_events WHERE alarm_confirmed AND processed_at IS NULL ORDER BY id LIMIT 50')).rows;
 for(const pending of events){
  const result=await transaction(async client=>{
   const event=(await client.query<{id:string;vehicle_id:string;vehicle_number:string;occurred_at:Date;deliver:boolean}>(`
    SELECT e.id,v.id AS vehicle_id,v.vehicle_number,e.occurred_at,
      a.unassigned_at IS NULL AND v.active AND v.deleted_at IS NULL AND d.active AND d.deleted_at IS NULL AS deliver
    FROM tracker_power_cut_events e JOIN vehicle_device_assignments a ON a.id=e.assignment_id
    JOIN vehicles v ON v.id=a.vehicle_id JOIN devices d ON d.id=a.device_id
    WHERE e.id=$1 AND e.processed_at IS NULL FOR UPDATE OF e SKIP LOCKED`,[pending.id])).rows[0];
   if(!event)return null;
   await client.query('UPDATE tracker_power_cut_events SET processed_at=now() WHERE id=$1',[event.id]);
   if(!event.deliver)return null;
   const at=+event.occurred_at;
   const targets=Date.now()-at<=300000?(await recipients(event.vehicle_id)).filter(d=>+new Date(d.enabled_at)<=at):[];
   const payload={id:randomUUID(),vehicleId:event.vehicle_id,vehicleNumber:event.vehicle_number,eventType:'BATTERY_DISCONNECTED',
    message:`Vehicle ${event.vehicle_number} main power has been disconnected.`,occurredAt:event.occurred_at.toISOString()};
   return queueVehicleAlert(client,'power',event.id,payload,targets);
  });
  if(result){
   for(const userId of result.users)emit(userId,result.payload);
   await publish(result.payload.vehicleId,result.payload).catch(error=>logger.warn({err:error},'Live power notification delivery failed'));
  }
 }
}

async function parkingReadPermission(userId:string){return await hasPermissionForUser(userId,PERMISSIONS.dashboardView)||await hasPermissionForUser(userId,PERMISSIONS.vehicleView)||await hasPermissionForUser(userId,PERMISSIONS.vehicleEdit);}
export async function enqueueParkingPush(client:PoolClient,vehicleId:string,sequence:number,payload:Record<string,unknown>){
 for(const device of (await recipients(vehicleId)).filter(device=>device.expo_token))if(await parkingReadPermission(device.user_id))await client.query(`INSERT INTO mobile_push_outbox(event_id,device_id,vehicle_id,source,sequence,payload) VALUES($1,$2,$3,'parking',$4,$5) ON CONFLICT DO NOTHING`,[payload.id,device.id,vehicleId,sequence,JSON.stringify(payload)]);
}

export function pushMessages(device:{expo_token:string|null;platform:string;sound:boolean;vibration:boolean;voice:boolean;user_id:string;power_voice_channel?:boolean;voice_vehicles?:string[]},payload:Record<string,unknown>) {
 const androidVoice=device.platform==='android'&&device.voice;
 const recorded=androidVoice&&device.sound&&device.power_voice_channel&&payload.eventType==='BATTERY_DISCONNECTED';
 const data={...payload,...(recorded?{recordedPower:true}:{}),userId:device.user_id,...(androidVoice?{speakVehicle:true}:{})};
 if(String(payload.eventType).startsWith('PARKING_'))return [{to:device.expo_token,title:'Parking Movement Alert',body:payload.message,data,sound:device.sound||device.voice?'default':undefined,channelId:`vehicle-alerts-${device.sound||device.voice?'sound':'silent'}-${device.vibration?'vibrate':'quiet'}`,priority:'high',ttl:120}];
 const kind=String(payload.eventType??'VEHICLE_RUNNING').replace('VEHICLE_','').toLowerCase();
 const genericSound=`vehicle_${kind}.wav`;
 const plate=String(payload.vehicleNumber??'').replace(/[^A-Za-z0-9]/g,'').slice(0,16).toLowerCase();
 const iosSound=`vehicle-${payload.vehicleId}-${plate}-${String(payload.eventType).toLowerCase()}.caf`;
 // Android's bundled clips cannot name the vehicle. Use the regular channel
 // for the notification tone and let the app speak the plate from the payload.
 const prepared=device.platform==='ios'&&device.voice&&device.voice_vehicles?.includes(String(payload.vehicleId));
 const bundledVoice=device.platform==='ios'&&device.voice&&(['running','idle','stopped'].includes(kind)||(kind==='unreachable'&&prepared));
 const sound=recorded?'vehicle_power_disconnected.wav':bundledVoice?(prepared?iosSound:genericSound):device.sound?'default':undefined;
 const channelId=recorded?`vehicle-power-voice-v1-${device.vibration?'vibrate':'quiet'}`:bundledVoice?`vehicle-voice-${kind}-${device.vibration?'vibrate':'quiet'}`:`vehicle-alerts-${device.sound?'sound':'silent'}-${device.vibration?'vibrate':'quiet'}`;
 const title=payload.eventType==='VEHICLE_OVERSPEED'?'Vehicle Overspeed':payload.eventType==='BATTERY_DISCONNECTED'?'Main power disconnected':payload.eventType==='VEHICLE_UNREACHABLE'?'Vehicle Unreachable':'Vehicle alert';
 const messages:Record<string,unknown>[]=[{to:device.expo_token,title,body:payload.message,
  data,sound,channelId,priority:'high',ttl:300}];
 // Separate silent headless event enables best-effort Android TTS without
 // sacrificing OS-rendered notification delivery if background JS is delayed.
 // The recorded channel starts with the visible push. Its own task starts TTS
 // after the clip, so an earlier data-only delivery cannot talk over it.
 if(androidVoice&&!recorded)messages.push({to:device.expo_token,data:{...data,voiceOnly:true},priority:'high',ttl:300});
 return messages;
}

let busy=false;
function pushErrorCode(value:unknown){
 return typeof value==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value)?value:'Unknown';
}
export async function flushPushOutbox(fetcher:typeof fetch=fetch){
 if(busy)return;busy=true;
 try{
  const pending=await query<{id:string;vehicle_id:string;device_id:string;payload:Record<string,unknown>;source:string;attempts:number}>(`WITH claimed AS (
    UPDATE mobile_push_outbox SET next_attempt_at=now()+interval '90 seconds'
    WHERE id IN (SELECT id FROM mobile_push_outbox WHERE sent_at IS NULL AND cancelled_at IS NULL AND expires_at>now() AND next_attempt_at<=now()
      ORDER BY next_attempt_at,sequence LIMIT 5 FOR UPDATE SKIP LOCKED) RETURNING *)
    SELECT * FROM claimed ORDER BY payload->>'occurredAt',sequence,id`);
  for(const row of pending.rows){
   const device=(await recipients(row.vehicle_id)).find(item=>item.id===row.device_id);
   if(!device||(row.source==='parking'&&!await parkingReadPermission(device.user_id))){await query('UPDATE mobile_push_outbox SET sent_at=now(),receipt_checked=true WHERE id=$1',[row.id]);continue;}
   try{
    const deliver=async()=>{
    const response=await fetcher('https://exp.host/--/api/v2/push/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pushMessages(device,row.payload)),signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw new Error(`Expo push HTTP ${response.status}`);
    const body=await response.json() as {data?:{status:string;id?:string;details?:{error?:string}}[]};
    const tickets=body.data;
    if(!tickets?.length)throw new Error('Expo push ticket missing');
    if(tickets[0].details?.error==='DeviceNotRegistered')await query('UPDATE mobile_push_devices SET expo_token=NULL WHERE id=$1 AND expo_token=$2',[device.id,device.expo_token]);
    if(tickets[0].status!=='ok')throw new Error(`Expo push ticket: ${pushErrorCode(tickets[0].details?.error)}`);
    if(tickets[1]?.status==='error')logger.warn({eventId:row.payload.id,code:pushErrorCode(tickets[1].details?.error)},'Android voice push ticket rejected');
    await query('UPDATE mobile_push_outbox SET sent_at=now(),ticket_id=$2,last_error=NULL WHERE id=$1',[row.id,tickets[0].id??null]);
    };
    if(row.source==='parking'){if(!await withParkingDelivery(row.payload,deliver))await query("UPDATE mobile_push_outbox SET cancelled_at=now(),last_error='Parking disabled, changed, stale, reassigned or returned inside' WHERE id=$1",[row.id]);}
    else if(['motion','overspeed','recovery'].includes(row.source)&&!(await query(`SELECT 1 FROM vehicle_device_assignments a JOIN devices d ON d.id=a.device_id
      JOIN vehicles v ON v.id=a.vehicle_id WHERE a.id=$1 AND a.vehicle_id=$2 AND a.unassigned_at IS NULL
      AND v.active AND v.deleted_at IS NULL AND d.active AND d.deleted_at IS NULL`,[row.payload.assignmentId,row.vehicle_id])).rows.length)
     await query("UPDATE mobile_push_outbox SET cancelled_at=now(),last_error='Vehicle tracker assignment changed' WHERE id=$1",[row.id]);
    else await deliver();
   }catch(error){
    const reason=error instanceof Error&&/^Expo push (HTTP \d{3}|ticket missing|ticket: [A-Za-z0-9_]+)$/.test(error.message)?error.message:'Push transport failed';
    await query(`UPDATE mobile_push_outbox SET attempts=attempts+1,last_error=$3,next_attempt_at=now()+($2::int*interval '1 second') WHERE id=$1`,[row.id,Math.min(120,5*2**Math.min(row.attempts,5)),reason]);
    logger.warn({eventId:row.payload.id,reason},'Vehicle push delivery deferred');
   }
  }
 }finally{busy=false;}
}

export async function checkPushReceipts(fetcher:typeof fetch=fetch){
  const receipts=await query<{id:string;ticket_id:string;device_id:string}>(`SELECT id,ticket_id,device_id FROM mobile_push_outbox WHERE sent_at<now()-interval '15 minutes' AND NOT receipt_checked AND ticket_id IS NOT NULL LIMIT 100`);
  if(receipts.rows.length){
   const response=await fetcher('https://exp.host/--/api/v2/push/getReceipts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:receipts.rows.map(row=>row.ticket_id)}),signal:AbortSignal.timeout(10000)});
   if(response.ok){const body=await response.json() as {data?:Record<string,{status:string;details?:{error?:string}}>};
    for(const row of receipts.rows){const receipt=body.data?.[row.ticket_id];if(!receipt)continue;
     if(receipt.details?.error==='DeviceNotRegistered')await query(`UPDATE mobile_push_devices d SET expo_token=NULL FROM mobile_push_outbox o
       WHERE o.id=$1 AND d.id=o.device_id AND d.updated_at<=o.sent_at`,[row.id]);
     if(receipt.status==='error'){const code=pushErrorCode(receipt.details?.error);logger.warn({outboxId:row.id,code},'Vehicle push receipt reports delivery failure');await query('UPDATE mobile_push_outbox SET last_error=$2 WHERE id=$1',[row.id,`Expo push receipt: ${code}`]);}
     await query('UPDATE mobile_push_outbox SET receipt_checked=true WHERE id=$1',[row.id]);
    }
   }
  }
}

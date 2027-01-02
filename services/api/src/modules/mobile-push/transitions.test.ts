import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {beforeAll,afterAll,beforeEach,it,expect,vi} from 'vitest';
const state=vi.hoisted(()=>({db:undefined as PGlite|undefined,allow:true}));
vi.mock('../../db/pool.js',()=>{const query=async(sql:string,values?:unknown[])=>{const r=await state.db!.query(sql,values);return{rows:r.rows,rowCount:r.affectedRows};};return{query,transaction:async<T>(fn:(client:{query:typeof query})=>Promise<T>)=>{await state.db!.exec('BEGIN');try{const result=await fn({query});await state.db!.exec('COMMIT');return result;}catch(error){await state.db!.exec('ROLLBACK');throw error;}}};});
vi.mock('../authorization/permissions.js',()=>({hasPermissionForUser:async()=>state.allow}));
vi.mock('../../config/env.js',()=>({env:{PACKET_UNREACHABLE_TIMEOUT_SECONDS:600}}));
vi.mock('../../lib/logger.js',()=>({logger:{warn:vi.fn()}}));
import {collectMotionTransitions,collectPowerCuts,collectTransitions,flushPushOutbox} from './service.js';
import {activityQuery,vehicleActivityJoin} from '../vehicles/activity.js';
import {processVehicleTelemetry} from '../alerts/engine.js';
const user=randomUUID(),vehicle=randomUUID(),device=randomUUID(),phone=randomUUID();
beforeAll(async()=>{
 state.db=new PGlite();
 await state.db.exec(`CREATE TABLE users(id uuid PRIMARY KEY,owner_id uuid,active boolean DEFAULT true);
 CREATE TABLE vehicles(id uuid PRIMARY KEY,owner_id uuid,vehicle_number text,active boolean DEFAULT true,deleted_at timestamptz,overspeed_limit numeric,door_configured boolean DEFAULT false);
 CREATE TABLE devices(id uuid PRIMARY KEY,last_seen_at timestamptz DEFAULT now(),active boolean DEFAULT true,deleted_at timestamptz,capabilities jsonb);
 CREATE TYPE device_connection_state AS ENUM('ONLINE','OFFLINE','MOVING','IDLE','STOPPED','UNKNOWN');
 CREATE TABLE device_status(device_id uuid,state device_connection_state,updated_at timestamptz DEFAULT now(),state_since_at timestamptz,current_ignition boolean,current_speed real,current_gps_valid boolean,current_charging boolean,current_voltage_level integer,current_gsm_signal integer,current_gps_on boolean,status_reported_at timestamptz);
 CREATE TABLE vehicle_device_assignments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),vehicle_id uuid,device_id uuid,assigned_at timestamptz,unassigned_at timestamptz);
 CREATE TABLE locations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),vehicle_id uuid,device_id uuid,tracker_timestamp timestamptz,server_received_at timestamptz,gps_valid boolean,latitude double precision,longitude double precision,metadata jsonb);
 CREATE TABLE refresh_tokens(user_id uuid,session_id uuid NOT NULL DEFAULT gen_random_uuid(),token_hash text,revoked_at timestamptz,expires_at timestamptz);
 CREATE TABLE mobile_vehicle_notification_preferences(user_id uuid,vehicle_id uuid,muted boolean,updated_at timestamptz DEFAULT now());
 CREATE TABLE geofences(id uuid PRIMARY KEY);`);
 for(const name of ['007_alerts_and_announcements.sql','025_mobile_voice_push.sql','026_mobile_cached_voice.sql','029_parking_mode.sql','030_parking_reference_accuracy.sql','038_tracker_power_and_gps_receipt.sql','040_live_vehicle_status_events.sql','043_ignition_and_idle_alerts.sql'])await state.db.exec(await readFile(new URL(`../../../../../database/migrations/${name}`,import.meta.url),'utf8'));
},30000);
afterAll(async()=>state.db?.close());
beforeEach(async()=>{
 state.allow=true;await state.db!.exec('TRUNCATE users,vehicles,devices,device_status,vehicle_device_assignments,refresh_tokens,mobile_vehicle_notification_preferences,notification_history CASCADE');
 await state.db!.query('INSERT INTO users(id) VALUES($1)',[user]);
 await state.db!.query("INSERT INTO vehicles(id,owner_id,vehicle_number) VALUES($1,$2,'TEST-42')",[vehicle,user]);
 await state.db!.query('INSERT INTO devices(id) VALUES($1)',[device]);
 await state.db!.query("INSERT INTO device_status(device_id,state,state_since_at) VALUES($1,'STOPPED',now()-interval '1 minute')",[device]);
 await state.db!.query("INSERT INTO vehicle_device_assignments(vehicle_id,device_id,assigned_at) VALUES($1,$2,now()-interval '1 day')",[vehicle,device]);
 await state.db!.query("INSERT INTO locations(vehicle_id,device_id,server_received_at,gps_valid,latitude,longitude) VALUES($1,$2,now(),true,28,76)",[vehicle,device]);
 await state.db!.query("INSERT INTO refresh_tokens(user_id,token_hash,expires_at) VALUES($1,'session',now()+interval '1 day')",[user]);
 await state.db!.query("INSERT INTO mobile_push_devices(id,user_id,expo_token,platform,refresh_token_hash,voice,updated_at) VALUES($1,$2,'ExpoPushToken[test]','android','session',true,now()-interval '1 hour')",[phone,user]);
});
it('publishes every committed transition from a burst in order and ignores repeated states',async()=>{
 const emit=vi.fn(),publish=vi.fn().mockResolvedValue(undefined);
 await collectMotionTransitions(emit,publish);expect(emit).not.toHaveBeenCalled();
 for(const status of ['IDLE','IDLE','MOVING','STOPPED']){
  await state.db!.query('UPDATE device_status SET state=$1,current_ignition=$2,state_since_at=clock_timestamp()', [status,status!=='STOPPED']);
 }
 await collectTransitions(emit);expect(emit).not.toHaveBeenCalled();
 await collectMotionTransitions(emit,publish);await collectMotionTransitions(emit,publish);
 expect(emit).toHaveBeenCalledTimes(2);
 expect(emit.mock.calls.map(call=>call[1].eventType)).toEqual(['VEHICLE_RUNNING','VEHICLE_STOPPED']);
 expect(publish.mock.calls.map(call=>call[1].state)).toEqual(['IDLE','MOVING','STOPPED']);
 expect((await state.db!.query('SELECT * FROM mobile_push_outbox')).rows).toHaveLength(2);
 expect((await state.db!.query('SELECT * FROM notification_history')).rows).toHaveLength(2);
});
it('publishes status and browser alerts without mobile registration and skips events from a released assignment',async()=>{
 const emit=vi.fn(),publish=vi.fn().mockResolvedValue(undefined),notify=vi.fn().mockResolvedValue(undefined);
 await state.db!.query('DELETE FROM mobile_push_devices');
 await state.db!.query("UPDATE device_status SET state='IDLE',current_ignition=true");
 await collectMotionTransitions(emit,publish,notify);
 expect(publish).toHaveBeenCalledWith(vehicle,expect.objectContaining({state:'IDLE',ignition:true}));
 expect(notify).toHaveBeenCalledWith(vehicle,expect.objectContaining({eventType:'VEHICLE_RUNNING',message:'Vehicle TEST-42 has been started.'}));
 expect((await state.db!.query('SELECT event_type FROM notification_history')).rows).toEqual([{event_type:'VEHICLE_RUNNING'}]);
 expect((await state.db!.query('SELECT id FROM mobile_push_outbox')).rows).toHaveLength(0);
 expect(emit).not.toHaveBeenCalled();
 await state.db!.query("UPDATE device_status SET state='MOVING'");
 await state.db!.query('UPDATE vehicle_device_assignments SET unassigned_at=now()');
 await collectMotionTransitions(emit,publish,notify);
 expect(publish).toHaveBeenCalledOnce();
 expect(notify).toHaveBeenCalledOnce();
});
it('rechecks logout before sending queued pushes',async()=>{
 await collectTransitions(()=>{});
 await state.db!.query("UPDATE device_status SET state='MOVING',current_ignition=true,state_since_at=clock_timestamp()");await collectMotionTransitions(()=>{});
 const fetcher=vi.fn();
 await state.db!.query('UPDATE refresh_tokens SET revoked_at=now()');
 await state.db!.query("INSERT INTO refresh_tokens(user_id,token_hash,expires_at) VALUES($1,'different-login',now()+interval '1 day')",[user]);
 await flushPushOutbox(fetcher);expect(fetcher).not.toHaveBeenCalled();
 expect((await state.db!.query('SELECT sent_at FROM mobile_push_outbox')).rows[0]).toMatchObject({sent_at:expect.any(Date)});
});
it('delivers a real motion event through socket and push after the same session rotates its refresh token',async()=>{
 await state.db!.query("UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash='session'");
 await state.db!.query("INSERT INTO refresh_tokens(user_id,session_id,token_hash,expires_at) SELECT user_id,session_id,'rotated',now()+interval '1 day' FROM refresh_tokens WHERE token_hash='session'");
 await state.db!.query("UPDATE device_status SET state='MOVING',current_ignition=true,state_since_at=clock_timestamp()");
 const emit=vi.fn();
 await collectMotionTransitions(emit);
 expect(emit).toHaveBeenCalledWith(user,expect.objectContaining({eventType:'VEHICLE_RUNNING',vehicleNumber:'TEST-42'}));
 const fetcher=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({data:[{status:'ok',id:'ticket'}]}),{status:200}));
 await flushPushOutbox(fetcher);
 expect(fetcher).toHaveBeenCalledOnce();
});
it('keeps live alerts enabled when Expo reports an unregistered Android token',async()=>{
 await state.db!.query("UPDATE device_status SET state='MOVING',current_ignition=true,state_since_at=clock_timestamp()");
 await collectMotionTransitions(()=>{});
 const fetcher=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({data:[{status:'error',details:{error:'DeviceNotRegistered'}}]}),{status:200}));
 await flushPushOutbox(fetcher);
 expect((await state.db!.query('SELECT enabled,expo_token FROM mobile_push_devices')).rows).toEqual([{enabled:true,expo_token:null}]);
 expect((await state.db!.query('SELECT last_error FROM mobile_push_outbox')).rows[0]).toMatchObject({last_error:'Expo push ticket: DeviceNotRegistered'});
 await state.db!.query("UPDATE device_status SET state='STOPPED',current_ignition=false,state_since_at=clock_timestamp()");
 const emit=vi.fn();await collectMotionTransitions(emit);
 expect(emit).toHaveBeenCalledWith(user,expect.objectContaining({eventType:'VEHICLE_STOPPED'}));
});
it('honors notification permission and per-vehicle mute',async()=>{
 const emit=vi.fn();state.allow=false;await collectTransitions(emit);
 state.allow=true;await state.db!.query('INSERT INTO mobile_vehicle_notification_preferences(user_id,vehicle_id,muted) VALUES($1,$2,true)',[user,vehicle]);
 await state.db!.query("UPDATE device_status SET state='IDLE',current_ignition=true");
 await collectMotionTransitions(emit);expect(emit).not.toHaveBeenCalled();
 expect((await state.db!.query('SELECT * FROM mobile_push_outbox')).rows).toHaveLength(0);
});
it('records successful transport once and never resends already accepted tickets',async()=>{
 await state.db!.query("UPDATE device_status SET state='MOVING',current_ignition=true,state_since_at=clock_timestamp()");await collectMotionTransitions(()=>{});
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:[{status:'ok',id:'ticket'},{status:'ok',id:'voice-ticket'}]}),{status:200}));
 await flushPushOutbox(fetcher);await flushPushOutbox(fetcher);expect(fetcher).toHaveBeenCalledOnce();
 const request=JSON.parse(fetcher.mock.calls[0][1]!.body as string);expect(request).toHaveLength(2);expect(request[0].body).toBe('Vehicle TEST-42 has been started.');
});
it('does not replay a transition that happened before alerts were enabled',async()=>{
 await collectTransitions(()=>{});
 await state.db!.query("UPDATE device_status SET state='MOVING',current_ignition=true,state_since_at=now()-interval '10 minutes'");
 await state.db!.query('UPDATE mobile_push_devices SET updated_at=clock_timestamp()');
 const emit=vi.fn();await collectMotionTransitions(emit);expect(emit).not.toHaveBeenCalled();
});

it('waits three minutes, cancels on movement and rearms only after a new stop with ACC on',async()=>{
 const emit=vi.fn();
 const set=async(stateName:string)=>{
  await state.db!.query('UPDATE device_status SET state=$1,current_ignition=$2',[stateName,stateName!=='STOPPED']);
  await collectMotionTransitions(emit);
 };
 const due=async()=>{
  await state.db!.query("UPDATE live_vehicle_status_events SET occurred_at=now()-interval '1 second' WHERE alert_kind='IDLE' AND processed_at IS NULL");
  await collectMotionTransitions(emit);await collectMotionTransitions(emit);
 };
 await set('IDLE');await set('IDLE');
 expect(emit.mock.calls.map(c=>c[1].message)).toEqual(['Vehicle TEST-42 has been started.']);
 expect((await state.db!.query("SELECT occurred_at=(SELECT occurred_at FROM live_vehicle_status_events WHERE alert_kind='STARTED')+interval '3 minutes' AS correct FROM live_vehicle_status_events WHERE alert_kind='IDLE'")).rows).toEqual([{correct:true}]);
 await set('MOVING');await due();expect(emit).toHaveBeenCalledOnce();
 await set('IDLE');await due();await set('IDLE');await due();
 await set('MOVING');await set('IDLE');await due();
 await set('MOVING');await set('IDLE');await set('STOPPED');await due();
 expect(emit.mock.calls.map(c=>c[1].message)).toEqual([
  'Vehicle TEST-42 has been started.','Vehicle TEST-42 is idle.','Vehicle TEST-42 is idle.','Vehicle TEST-42 has stopped.'
 ]);
});
it('clears an outage without inventing an ignition or power alert on recovery',async()=>{
 const emit=vi.fn();
 await state.db!.query("UPDATE devices SET last_seen_at=now()-interval '11 minutes'");
 await collectTransitions(emit);await collectTransitions(emit);
 await state.db!.query('UPDATE devices SET last_seen_at=now()');
 await collectTransitions(emit);await collectMotionTransitions(emit);
 expect(emit.mock.calls.map(c=>c[1].message)).toEqual(['Vehicle TEST-42 is unreachable.']);
});
it('uses the saved speed limit without a web alert rule, ignores stale or invalid fixes, and rearms below the limit',async()=>{
 await state.db!.query('UPDATE vehicles SET overspeed_limit=40 WHERE id=$1',[vehicle]);
 const emit=vi.fn();
 const base=Date.now()-30_000;
 const packet=(speed:number,seconds:number,gpsValid=true)=>processVehicleTelemetry(vehicle,{deviceId:device,gpsValid,speed,serverReceivedAt:new Date(base+seconds*1000)},emit);
 await packet(40,1);
 await packet(48,2);
 await packet(49,3);
 await packet(30,2);
 await packet(10,4,false);
 await packet(50,5);
 expect(emit).toHaveBeenCalledTimes(1);
 await packet(39,6);
 await packet(51,7);
 expect(emit.mock.calls.map(call=>call[1].message)).toEqual([
  'Vehicle TEST-42 is overspeeding at 48 km/h.','Vehicle TEST-42 is overspeeding at 51 km/h.',
 ]);
 const fetcher=vi.fn<typeof fetch>().mockImplementation(async()=>new Response(JSON.stringify({data:[{status:'ok'}]})));
 await flushPushOutbox(fetcher);
 expect(fetcher).toHaveBeenCalledTimes(2);
 expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))[0]).toMatchObject({
  title:'Vehicle Overspeed',sound:'default',channelId:'vehicle-alerts-sound-vibrate',data:{eventType:'VEHICLE_OVERSPEED'},
 });
});

it('keeps old GPS parked through a 170-second heartbeat gap, alerts once after an 11-minute silence, and rearms on heartbeat recovery',async()=>{
 const emit=vi.fn(),otherVehicle=randomUUID(),otherDevice=randomUUID();
 await state.db!.query("INSERT INTO vehicles(id,owner_id,vehicle_number) VALUES($1,$2,'TEST-43')",[otherVehicle,user]);
 await state.db!.query("INSERT INTO devices(id) VALUES($1)",[otherDevice]);
 await state.db!.query("INSERT INTO vehicle_device_assignments(vehicle_id,device_id,assigned_at) VALUES($1,$2,now()-interval '1 day')",[otherVehicle,otherDevice]);
 await state.db!.query("INSERT INTO locations(vehicle_id,device_id,server_received_at,gps_valid,latitude,longitude) VALUES($1,$2,now(),true,28,76)",[otherVehicle,otherDevice]);
 await collectTransitions(emit);
 const oldGps=new Date(Date.now()-40*60_000);
 await state.db!.query('UPDATE locations SET server_received_at=$1',[oldGps]);
 await state.db!.query("UPDATE devices SET last_seen_at=now()-interval '170 seconds'");
 const readStatus=async()=>(await activityQuery(`SELECT activity.* FROM vehicles v ${vehicleActivityJoin} WHERE v.id=$1`,[vehicle])).rows[0];
 const parked=await readStatus();
 expect(parked).toMatchObject({state:'STOPPED',unreachable:false,gps_stale:true,last_gps_at:oldGps});
 await collectTransitions(emit);
 expect(emit).not.toHaveBeenCalled();
 await state.db!.query("UPDATE devices SET last_seen_at=now()-interval '11 minutes'");
 const web=vi.fn().mockResolvedValue(undefined);
 await collectTransitions(emit,web);
 expect(web).toHaveBeenCalledWith(vehicle,expect.objectContaining({message:'Vehicle TEST-42 is unreachable.'}));
 vi.resetModules();
 const restarted=await import('./service.js');
 await restarted.collectTransitions(emit,web);
 expect(web).toHaveBeenCalledTimes(2);
 expect(emit.mock.calls.map(call=>call[1].vehicleNumber).sort()).toEqual(['TEST-42','TEST-43']);
 expect(emit.mock.calls.every(call=>call[1].eventType==='VEHICLE_UNREACHABLE')).toBe(true);
 expect((await state.db!.query("SELECT id FROM notification_history WHERE event_type='VEHICLE_UNREACHABLE'")).rows).toHaveLength(2);
 expect(await readStatus()).toMatchObject({state:'OFFLINE',unreachable:true});
 await state.db!.query("UPDATE devices SET last_seen_at=now() WHERE id=$1",[device]);
 await collectTransitions(emit);
 expect(await readStatus()).toMatchObject({state:'STOPPED',unreachable:false,gps_stale:true,last_gps_at:oldGps});
 expect((await state.db!.query('SELECT state FROM mobile_vehicle_transitions WHERE vehicle_id=$1',[vehicle])).rows[0]).toMatchObject({state:'STOPPED'});
 await state.db!.query("UPDATE devices SET last_seen_at=now()-interval '11 minutes' WHERE id=$1",[device]);
 await collectTransitions(emit);
 await collectTransitions(emit);
 expect(emit).toHaveBeenCalledTimes(3);
 const fetcher=vi.fn(async(_url:RequestInfo|URL,_options?:RequestInit)=>new Response(JSON.stringify({data:[{status:'ok'}]}),{status:200}));
 await flushPushOutbox(fetcher);
 const data=JSON.parse(fetcher.mock.calls[0][1]!.body as string);
 expect(data[0]).toMatchObject({title:'Vehicle Unreachable',channelId:'vehicle-alerts-sound-vibrate'});
});

it('distinguishes power cuts from motion and sends each stored event once',async()=>{
 const emit=vi.fn();
 await state.db!.query("INSERT INTO tracker_power_cut_events(assignment_id,occurred_at,alarm_confirmed) SELECT id,now(),true FROM vehicle_device_assignments");
 const web=vi.fn().mockResolvedValue(undefined);
 await collectPowerCuts(emit,web);await collectPowerCuts(emit,web);
 expect(web).toHaveBeenCalledOnce();
 expect(web.mock.calls[0][1].message).toBe('Vehicle TEST-42 main power has been disconnected.');
 expect(emit).toHaveBeenCalledOnce();
 expect(emit.mock.calls[0][1]).toMatchObject({eventType:'BATTERY_DISCONNECTED',vehicleNumber:'TEST-42'});
 expect((await state.db!.query('SELECT source FROM mobile_push_outbox')).rows).toEqual([{source:'power'}]);
 const fetcher=vi.fn(async(_url:RequestInfo|URL,_options?:RequestInit)=>new Response(JSON.stringify({data:[{status:'ok'}]}),{status:200}));
 await flushPushOutbox(fetcher);
 const [push,voice]=JSON.parse(fetcher.mock.calls[0][1]!.body as string);
 expect(push).toMatchObject({title:'Main power disconnected',body:'Vehicle TEST-42 main power has been disconnected.'});
 expect(voice.data).toMatchObject({voiceOnly:true,vehicleNumber:'TEST-42'});
});

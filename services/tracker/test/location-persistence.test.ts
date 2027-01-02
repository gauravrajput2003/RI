import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {expect,it,vi} from 'vitest';
import {Gt06Decoder} from '../src/protocols/gt06/decoder.js';

it('stores repeated receptions and keeps delayed positions outside a new assignment',async()=>{
 const db=new PGlite();
 vi.stubEnv('DATABASE_URL','postgresql://unused@localhost/unused');
 vi.stubEnv('INTERNAL_TRACKER_SECRET','fixture-only-secret-for-tracker-tests');
 const {pool,persist,markHeartbeat}=await import('../src/db/repository.js');
 const client={query:(sql:string,values?:unknown[])=>db.query(sql.replaceAll('::geography','::point'),values),release:()=>{}};
 const connect=vi.spyOn(pool,'connect').mockImplementation(async()=>client as never);
 try{
  for(const file of ['001_initial','002_current_device_state','023_device_state_since','035_device_terminal_status','036_vehicle_soft_delete','038_tracker_power_and_gps_receipt','042_confirm_vehicle_motion']){
   const sql=await readFile(new URL('../../../database/migrations/'+file+'.sql',import.meta.url),'utf8');
   await db.exec(sql.replace(/CREATE EXTENSION IF NOT EXISTS \w+;/g,'').replace(/geography\(Point,\s*4326\)/gi,'point').replace(/CREATE INDEX locations_position_gist[^;]+;/g,''));
  }
  await db.exec(`CREATE FUNCTION ST_MakePoint(double precision,double precision) RETURNS point LANGUAGE SQL AS 'SELECT point($1,$2)';
    CREATE FUNCTION ST_SetSRID(point,integer) RETURNS point LANGUAGE SQL AS 'SELECT $1';
    CREATE FUNCTION ST_DWithin(point,point,double precision) RETURNS boolean LANGUAGE SQL AS 'SELECT ($1 <-> $2)*111000 <= $3';`);
  await db.exec(await readFile(new URL('../../../database/migrations/039_tracker_ignition_observation.sql',import.meta.url),'utf8').then(sql=>sql.split('CREATE OR REPLACE FUNCTION')[0]));
  await db.exec('CREATE TABLE mobile_push_devices(id uuid PRIMARY KEY)');
  for(const file of ['040_live_vehicle_status_events','043_ignition_and_idle_alerts'])await db.exec(await readFile(new URL('../../../database/migrations/'+file+'.sql',import.meta.url),'utf8'));
  const owner=(await db.query<{id:string}>("INSERT INTO users(email,password_hash,role) VALUES('test@example.invalid','fixture','SUPER_ADMIN') RETURNING id")).rows[0].id;
  const vehicle=(await db.query<{id:string}>("INSERT INTO vehicles(owner_id,vehicle_number) VALUES($1,'TEST') RETURNING id",[owner])).rows[0].id;
  const device=(await db.query<{id:string}>("INSERT INTO devices(imei,identity_value,protocol) VALUES('864943046906604','864943046906604','GT06') RETURNING id")).rows[0].id;
  const locationHex=await readFile(new URL('./fixtures/gt06/location.hex',import.meta.url),'utf8');
  const point=new Gt06Decoder().decode(Buffer.from(locationHex.trim(),'hex'),new Date('2006-12-28T16:42:15Z')).location!;
  point.imei='864943046906604';
  await db.query("INSERT INTO vehicle_device_assignments(vehicle_id,device_id,assigned_at) VALUES($1,$2,'2006-12-28T16:00Z')",[vehicle,device]);
  expect(await persist(point)).toMatchObject({deviceId:device,vehicleId:vehicle});
  await persist(point);
  expect((await db.query('SELECT count(*)::int AS n FROM locations WHERE vehicle_id=$1',[vehicle])).rows[0]).toEqual({n:2});
  expect(await persist({...point,trackerTimestamp:new Date('2006-12-28T15:00Z')})).toMatchObject({vehicleId:null});
  expect(await persist({...point,imei:'unknown'})).toBeNull();

  const at=(offset:number)=>new Date(+point.serverReceivedAt+offset*1000);
  await markHeartbeat(point.imei,at(1),{externalPower:true,ignition:false});
  await persist({...point,trackerTimestamp:at(2),serverReceivedAt:at(2)});
  expect((await db.query("SELECT ignition,metadata->>'observedIgnition' AS observed FROM locations WHERE tracker_timestamp=$1",[at(2)])).rows[0]).toEqual({ignition:null,observed:'false'});
  await persist({...point,trackerTimestamp:at(2),serverReceivedAt:at(2),gpsValid:false,metadata:{powerFailure:true,externalPower:false}});
  await markHeartbeat(point.imei,at(3),{externalPower:false});
  await markHeartbeat(point.imei,at(2),{externalPower:true});
  expect((await db.query('SELECT connected FROM tracker_external_power')).rows).toEqual([{connected:false}]);
  await markHeartbeat(point.imei,at(4),{externalPower:true});
  await persist({...point,trackerTimestamp:at(2),serverReceivedAt:at(5),gpsValid:false,metadata:{powerFailure:true,externalPower:false}});
  expect((await db.query('SELECT connected FROM tracker_external_power')).rows).toEqual([{connected:true}]);
  await markHeartbeat(point.imei,at(6),{externalPower:false});
  expect((await db.query('SELECT occurred_at FROM tracker_power_cut_events ORDER BY id')).rows).toEqual([{occurred_at:at(2)}]);
  await markHeartbeat(point.imei,at(7),{externalPower:false,powerFailure:true,ignition:false});
  await markHeartbeat(point.imei,at(8),{externalPower:false,powerFailure:true,ignition:false});
  expect((await db.query('SELECT occurred_at FROM tracker_power_cut_events WHERE alarm_confirmed ORDER BY id')).rows).toEqual([{occurred_at:at(2)},{occurred_at:at(7)}]);
  const locationsBeforeHeartbeats=(await db.query('SELECT count(*)::int AS count FROM locations')).rows;
  for(const elapsed of [176,346,516])await markHeartbeat(point.imei,at(elapsed),{externalPower:false,ignition:false,gpsPositioned:true});
  expect((await db.query('SELECT last_seen_at,last_location_at FROM devices WHERE id=$1',[device])).rows)
   .toEqual([{last_seen_at:at(516),last_location_at:at(5)}]);
  expect((await db.query('SELECT state,current_ignition FROM device_status WHERE device_id=$1',[device])).rows)
   .toEqual([{state:'STOPPED',current_ignition:false}]);
  expect((await db.query('SELECT count(*)::int AS count FROM locations')).rows).toEqual(locationsBeforeHeartbeats);
  const fix=(t:number,latitude:number,speed:number)=>persist({...point,latitude,longitude:76,gpsValid:true,speed,ignition:null,serverReceivedAt:at(t),trackerTimestamp:at(t)});
  const readState=async()=> (await db.query<{state:string}>('SELECT state FROM device_status WHERE device_id=$1',[device])).rows[0].state;
  await markHeartbeat(point.imei,at(517),{externalPower:true,ignition:true});
  expect(await readState()).toBe('IDLE');
  expect(await fix(518,28,0)).toMatchObject({state:'IDLE'});
  expect(await fix(519,28,80)).toMatchObject({state:'IDLE'});
  expect(await fix(520,28.000001,0)).toMatchObject({state:'IDLE'});
  expect(await fix(521,28.0001,0)).toMatchObject({state:'IDLE'});
  expect(await fix(521,28.0001,0)).toMatchObject({state:'IDLE'});
  expect(await fix(522,28,0)).toMatchObject({state:'IDLE'});
  expect(await fix(523,28.00005,0)).toMatchObject({state:'IDLE'});
  await markHeartbeat(point.imei,at(524),{externalPower:true,ignition:true});
  expect(await fix(525,28.00010,0)).toMatchObject({state:'MOVING'});
  expect(await fix(526,28.00010,9)).toMatchObject({state:'IDLE'});
  expect(await fix(527,28.00015,1)).toMatchObject({state:'IDLE'});
  expect(await fix(528,28.00020,1)).toMatchObject({state:'MOVING'});
  await markHeartbeat(point.imei,at(529),{externalPower:true,ignition:false});
  expect(await readState()).toBe('STOPPED');
  expect(await fix(530,28.001,50)).toMatchObject({state:'STOPPED'});
  expect(await fix(531,28.002,50)).toMatchObject({state:'STOPPED'});
  expect(await fix(532,28.003,50)).toMatchObject({state:'STOPPED'});
  await markHeartbeat(point.imei,at(533),{externalPower:true,ignition:true});
  expect(await fix(534,28,0)).toMatchObject({state:'IDLE'});
  expect(await fix(535,28.00001,0)).toMatchObject({state:'IDLE'});
  expect(await fix(536,28.00002,0)).toMatchObject({state:'IDLE'});
  expect(await fix(537,28.00003,0)).toMatchObject({state:'IDLE'});
  expect(await fix(538,28.00004,0)).toMatchObject({state:'MOVING'});
  expect(await fix(539,28.00004,0)).toMatchObject({state:'IDLE'});
  expect(await fix(540,28.0001,0)).toMatchObject({state:'IDLE'});
  await persist({...point,serverReceivedAt:at(541),trackerTimestamp:at(541),gpsValid:false});
  expect(await fix(542,28.0002,0)).toMatchObject({state:'IDLE'});
 }finally{connect.mockRestore();await pool.end();await db.close();vi.unstubAllEnvs();}
},30000);

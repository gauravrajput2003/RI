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
  for(const file of ['001_initial','002_current_device_state','023_device_state_since','035_device_terminal_status','036_vehicle_soft_delete','038_tracker_power_and_gps_receipt']){
   const sql=await readFile(new URL('../../../database/migrations/'+file+'.sql',import.meta.url),'utf8');
   await db.exec(sql.replace(/CREATE EXTENSION IF NOT EXISTS \w+;/g,'').replace(/geography\(Point,\s*4326\)/gi,'point').replace(/CREATE INDEX locations_position_gist[^;]+;/g,''));
  }
  await db.exec(`CREATE FUNCTION ST_MakePoint(double precision,double precision) RETURNS point LANGUAGE SQL AS 'SELECT point($1,$2)';
    CREATE FUNCTION ST_SetSRID(point,integer) RETURNS point LANGUAGE SQL AS 'SELECT $1';`);
  await db.exec(await readFile(new URL('../../../database/migrations/039_tracker_ignition_observation.sql',import.meta.url),'utf8').then(sql=>sql.split('CREATE OR REPLACE FUNCTION')[0]));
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
  expect((await db.query('SELECT occurred_at FROM tracker_power_cut_events ORDER BY id')).rows).toEqual([{occurred_at:at(2)},{occurred_at:at(6)}]);
  const locationsBeforeHeartbeats=(await db.query('SELECT count(*)::int AS count FROM locations')).rows;
  for(const elapsed of [176,346,516])await markHeartbeat(point.imei,at(elapsed),{externalPower:false,ignition:false,gpsPositioned:true});
  expect((await db.query('SELECT last_seen_at,last_location_at FROM devices WHERE id=$1',[device])).rows)
   .toEqual([{last_seen_at:at(516),last_location_at:at(5)}]);
  expect((await db.query('SELECT state,current_ignition FROM device_status WHERE device_id=$1',[device])).rows)
   .toEqual([{state:'STOPPED',current_ignition:false}]);
  expect((await db.query('SELECT count(*)::int AS count FROM locations')).rows).toEqual(locationsBeforeHeartbeats);
 }finally{connect.mockRestore();await pool.end();await db.close();vi.unstubAllEnvs();}
},30000);

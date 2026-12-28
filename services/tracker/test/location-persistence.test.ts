import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {expect,it,vi} from 'vitest';
import {Gt06Decoder} from '../src/protocols/gt06/decoder.js';

it('stores repeated receptions and keeps delayed positions outside a new assignment',async()=>{
 const db=new PGlite();
 vi.stubEnv('DATABASE_URL','postgresql://unused@localhost/unused');
 vi.stubEnv('INTERNAL_TRACKER_SECRET','fixture-only-secret-for-tracker-tests');
 const {pool,persist}=await import('../src/db/repository.js');
 const client={query:(sql:string,values?:unknown[])=>db.query(sql.replaceAll('::geography','::point'),values),release:()=>{}};
 const connect=vi.spyOn(pool,'connect').mockImplementation(async()=>client as never);
 try{
  for(const file of ['001_initial','002_current_device_state','023_device_state_since','035_device_terminal_status']){
   const sql=await readFile(new URL('../../../database/migrations/'+file+'.sql',import.meta.url),'utf8');
   await db.exec(sql.replace(/CREATE EXTENSION IF NOT EXISTS \w+;/g,'').replace(/geography\(Point,\s*4326\)/gi,'point').replace(/CREATE INDEX locations_position_gist[^;]+;/g,''));
  }
  await db.exec(`ALTER TABLE devices ADD COLUMN deleted_at timestamptz;
    CREATE FUNCTION ST_MakePoint(double precision,double precision) RETURNS point LANGUAGE SQL AS 'SELECT point($1,$2)';
    CREATE FUNCTION ST_SetSRID(point,integer) RETURNS point LANGUAGE SQL AS 'SELECT $1';`);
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
 }finally{connect.mockRestore();await pool.end();await db.close();vi.unstubAllEnvs();}
},30000);

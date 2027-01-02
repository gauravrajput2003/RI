// Operator-only smoke test. No tracker commands, status writes or fleet broadcasts.
import {randomUUID} from 'node:crypto';
import {pool,query} from '../src/db/pool.js';
import {pushMessages,recipients} from '../src/modules/mobile-push/service.js';

async function main(){
 const [number,username,action,suffix,...extra]=process.argv.slice(2);
 if(!number||!username||extra.length||(action!==undefined&&(action!=='--send'||!suffix||!(/^[a-f0-9]{8}$/i.test(suffix))))){
  throw new Error('Usage: test-power-alert.ts VEHICLE USERNAME [--send DEVICE_SUFFIX]');
 }
 const vehicles=await query<{id:string;vehicle_number:string}>(
  'SELECT id,vehicle_number FROM vehicles WHERE vehicle_number=$1 AND active AND deleted_at IS NULL',[number]);
 const users=await query<{id:string}>('SELECT id FROM users WHERE lower(username)=lower($1) AND active',[username]);
 if(vehicles.rows.length!==1||users.rows.length!==1)throw new Error('Expected one active vehicle and one active user.');
 const vehicle=vehicles.rows[0];
 const devices=(await recipients(vehicle.id)).filter(d=>d.user_id===users.rows[0].id&&d.platform==='android'&&d.expo_token);
 if(!action){
  console.table(devices.map(d=>({suffix:d.id.slice(-8),recordingSupported:d.power_voice_channel,sound:d.sound,voice:d.voice})));
  return;
 }
 const matches=devices.filter(d=>d.id.endsWith(suffix.toLowerCase()));
 if(matches.length!==1)throw new Error('No unique eligible registration for that device.');
 const device=matches[0];
 if(!device.power_voice_channel)throw new Error('Open the updated Android app and register notifications first.');
 const messages=pushMessages(device,{id:randomUUID(),vehicleId:vehicle.id,vehicleNumber:vehicle.vehicle_number,
  eventType:'BATTERY_DISCONNECTED',occurredAt:new Date().toISOString(),
  message:`Test. Vehicle ${vehicle.vehicle_number} main power has been disconnected.`});
 messages[0].title='TEST ONLY — Main power alert';
 const response=await fetch('https://exp.host/--/api/v2/push/send',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify(messages),signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw new Error(`Expo HTTP ${response.status}`);
 const {data}=await response.json() as {data?:{status:string;details?:{error?:string}}[]};
 if(!Array.isArray(data)||data.length!==messages.length)throw new Error('Incomplete Expo response.');
 console.table(data.map(ticket=>({status:ticket.status,error:ticket.details?.error})));
 if(data.some(t=>t.status!=='ok'))process.exitCode=1;
}
main().catch(error=>{console.error(error.code??error.message);process.exitCode=1;}).finally(()=>pool.end());

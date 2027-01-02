import {describe,it,expect,vi} from 'vitest';
vi.mock('../../db/pool.js',()=>({query:vi.fn(),transaction:vi.fn()}));
vi.mock('../authorization/permissions.js',()=>({hasPermissionForUser:vi.fn()}));
vi.mock('../../lib/logger.js',()=>({logger:{warn:vi.fn()}}));
import {stateAlert,pushMessages} from './service.js';
describe('mobile vehicle push messages',()=>{
 it('uses actual registration numbers and only supported state transitions',()=>{
  expect(stateAlert('STARTED','AB12CD3456')).toEqual({message:'Vehicle AB12CD3456 has been started.',eventType:'VEHICLE_RUNNING'});
  expect(stateAlert('IDLE','XY01')).toMatchObject({message:'Vehicle XY01 is idle.'});
  expect(stateAlert('STOPPED','XY01')).toMatchObject({message:'Vehicle XY01 has stopped.'});
  expect(stateAlert('UNREACHABLE','XY01')).toBeNull();
 });
 it('keeps OS push reliable and separates Android headless voice without iOS background promises',()=>{
  const device={expo_token:'ExponentPushToken[test]',platform:'android',sound:false,vibration:false,voice:true,user_id:'owner'};
  const payload={id:'event',vehicleNumber:'HY12AY1010',...stateAlert('STOPPED','HY12AY1010')};
  const messages=pushMessages(device,payload);
  expect(messages).toHaveLength(2);
  expect(messages[0]).toMatchObject({body:'Vehicle HY12AY1010 has stopped.',channelId:'vehicle-alerts-silent-quiet',sound:undefined,ttl:300,data:{...payload,userId:'owner',speakVehicle:true}});
  expect(messages[1]).toMatchObject({data:{...payload,voiceOnly:true}});
  for(const state of ['STARTED','IDLE','STOPPED']){
   const [push]=pushMessages({...device,sound:true,vibration:true},{...payload,...stateAlert(state,'HY12AY1010')});
   expect(push).toMatchObject({channelId:'vehicle-alerts-sound-vibrate',sound:'default'});
  }
  expect(messages[1]).not.toHaveProperty('body');
  expect(pushMessages({...device,platform:'ios'},{id:'event'})).toHaveLength(1);
  expect(pushMessages({...device,voice:false},{id:'event'})).toHaveLength(1);
 });
 it('selects the power recording only for supported Android clients with both settings on',()=>{
  const device={platform:'android',voice:true,sound:true,vibration:true,user_id:'owner',expo_token:'test',power_voice_channel:true};
  const payload={eventType:'BATTERY_DISCONNECTED',vehicleNumber:'AB12',message:'Vehicle AB12 main power has been disconnected.'};
  expect(stateAlert('MOVING','AB12')).toBeNull();
  expect(pushMessages(device,payload)).toEqual([expect.objectContaining({body:payload.message,sound:'vehicle_power_disconnected.wav',priority:'high',channelId:'vehicle-power-voice-v1-vibrate',data:expect.objectContaining({recordedPower:true,speakVehicle:true})})]);
  expect(pushMessages({...device,vibration:false},payload)[0].channelId).toBe('vehicle-power-voice-v1-quiet');
  expect(pushMessages({...device,power_voice_channel:false},payload)[0].sound).toBe('default');
  expect(pushMessages({...device,voice:false},payload)).toEqual([expect.objectContaining({sound:'default'})]);
  expect(pushMessages({...device,sound:false},payload)[0].sound).toBeUndefined();
  expect(pushMessages({...device,sound:false,voice:false},payload)).toHaveLength(1);
 });
 it('uses an actual prepared iPhone vehicle sound without substituting another registration',()=>{
  const device={expo_token:'ExpoPushToken[test]',platform:'ios',sound:true,vibration:true,voice:true,user_id:'owner',voice_vehicles:['bike-id']};
  const payload={vehicleId:'bike-id',vehicleNumber:'AB12 CD3456',eventType:'VEHICLE_STOPPED'};
  expect(pushMessages(device,payload)[0].sound).toBe('vehicle-bike-id-ab12cd3456-vehicle_stopped.caf');
  expect(pushMessages(device,{...payload,eventType:'VEHICLE_UNREACHABLE'})[0].sound).toBe('vehicle-bike-id-ab12cd3456-vehicle_unreachable.caf');
  expect(pushMessages({...device,voice_vehicles:[]},payload)[0].sound).toBe('vehicle_stopped.wav');
 });
});

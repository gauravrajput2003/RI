import {beforeEach,describe,it,expect}from 'vitest';import {useLiveVehicleStore}from './liveVehicleStore';describe('live vehicle state',()=>{beforeEach(()=>useLiveVehicleStore.getState().clear());it('updates only the affected vehicle record',()=>{const store=useLiveVehicleStore.getState();store.upsert('a',{tracker_timestamp:null,server_received_at:'2026-01-01T00:00:00Z',latitude:1,longitude:1,speed:2,course:null,ignition:null,satellites:null,gps_valid:true,battery_percent:null,gsm_signal:null});const first=useLiveVehicleStore.getState().byVehicleId.a;useLiveVehicleStore.getState().upsert('b',{tracker_timestamp:null,server_received_at:'2026-01-01T00:00:00Z',latitude:3,longitude:3,speed:4,course:null,ignition:null,satellites:null,gps_valid:true,battery_percent:null,gsm_signal:null});expect(useLiveVehicleStore.getState().byVehicleId.a).toBe(first);expect(useLiveVehicleStore.getState().byVehicleId.b.speed).toBe(4)})});

it('clears historical speed when the server explicitly reports no live speed, while retaining partial updates',()=>{
  const store=useLiveVehicleStore.getState();store.clear();
  store.upsert('a',{server_received_at:'2026-10-09T04:00:00Z',speed:22,state:'MOVING'});
  store.upsert('a',{server_received_at:'2026-10-09T04:01:00Z',speed:22,current_speed:null,state:'IDLE'});
  expect(useLiveVehicleStore.getState().byVehicleId.a).toMatchObject({speed:null,state:'IDLE'});
  store.upsert('a',{server_received_at:'2026-10-09T04:02:00Z',current_speed:0,state:'IDLE'});
  expect(useLiveVehicleStore.getState().byVehicleId.a.speed).toBe(0);
  store.upsert('a',{server_received_at:'2026-10-09T04:03:00Z',ignition:true});
  expect(useLiveVehicleStore.getState().byVehicleId.a.speed).toBe(0);
});
it('merges status independently from GPS receipt time and preserves the latest coordinates',()=>{
 const store=useLiveVehicleStore.getState();
 store.clear();
 const time=(second:number)=>`2026-12-29T01:00:0${second}Z`;
 store.upsert('a',{server_received_at:time(2),status_checked_at:time(2),latitude:28,longitude:76,state:'STOPPED',current_speed:0});
 store.upsert('a',{server_received_at:time(1),status_checked_at:time(3),latitude:29,state:'IDLE',current_speed:null});
 expect(useLiveVehicleStore.getState().byVehicleId.a).toMatchObject({state:'IDLE',latitude:28,server_received_at:time(2),current_speed:null});
 store.upsert('a',{server_received_at:time(5),status_checked_at:time(5),state:'MOVING',current_speed:8},true);
 store.upsert('a',{server_received_at:time(4),status_checked_at:time(4),latitude:28.1,state:'IDLE',current_speed:0});
 expect(useLiveVehicleStore.getState().byVehicleId.a).toMatchObject({state:'MOVING',latitude:28.1,server_received_at:time(4),current_speed:8});
});

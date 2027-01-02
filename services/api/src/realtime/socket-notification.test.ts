import {afterEach,describe,expect,it,vi} from 'vitest';
import {createServer,type Server as HttpServer} from 'node:http';
import {Server} from 'socket.io';
import {io,type Socket} from 'socket.io-client';
import {configureSockets,publishVehicleNotification,publishUserNotification,publishVehicleLocation,publishVehicleParking} from './socket-server.js';

let http:HttpServer|undefined,server:Server|undefined,sockets:Socket[]=[];
afterEach(async()=>{for(const socket of sockets)socket.close();sockets=[];await server?.close();await new Promise<void>(resolve=>http?.close(()=>resolve()))});
describe('realtime alert isolation',()=>{
 it('delivers motion alerts to authorized browser sessions without using the mobile vehicle mute',async()=>{
  http=createServer();server=new Server(http);
  configureSockets(server,{
   canAccessVehicle:async user=>user!=='outsider',
   authorizedVehicleIds:async()=>[],
   vehicleRecipientIds:async()=>['owner','outsider','without-notifications'],
   canReceiveNotifications:async(user,vehicleId)=>user==='owner'&&vehicleId===undefined,
  },socket=>({id:String(socket.handshake.auth.id),role:'CLIENT'}));
  await new Promise<void>(resolve=>http!.listen(0,resolve));
  const {port}=http.address() as {port:number};
  const received:string[]=[];
  await Promise.all(['owner','outsider','without-notifications'].map(id=>{
   const socket=io(`http://127.0.0.1:${port}`,{auth:{id}});sockets.push(socket);
   socket.on('notification:new',payload=>received.push(`${id}:${payload.message}`));
   return new Promise<void>(resolve=>socket.once('connect',resolve));
  }));
  await expect.poll(async()=> (await server!.in(['user:owner','user:outsider','user:without-notifications']).fetchSockets()).length).toBe(3);
  await publishVehicleNotification(server,'bike',{id:'one',eventType:'VEHICLE_RUNNING',message:'Vehicle HRTY6789 has started.'});
  await expect.poll(()=>received).toEqual(['owner:Vehicle HRTY6789 has started.']);
  await publishVehicleNotification(server,'bike',{id:'two',eventType:'VEHICLE_UNREACHABLE',message:'Vehicle HRTY6789 is unreachable.'});
  await expect.poll(()=>received).toEqual(['owner:Vehicle HRTY6789 has started.','owner:Vehicle HRTY6789 is unreachable.']);
 });
 it('delivers parking movement and repeated reminders to sessions connected before vehicle registration',async()=>{
  let vehicleRegistered=false,notificationsAllowed=true;
  http=createServer();server=new Server(http);
  configureSockets(server,{
   canAccessVehicle:async(user,vehicle)=>vehicleRegistered&&user==='allowed'&&vehicle==='new-bike',
   authorizedVehicleIds:async()=>[],
   // Include a denied candidate deliberately to verify the per-socket check.
   vehicleRecipientIds:async()=>['allowed','denied'],
   canReceiveNotifications:async user=>user==='allowed'&&notificationsAllowed,
  },socket=>({id:String(socket.handshake.auth.id),role:'USER'}));
  await new Promise<void>(resolve=>http!.listen(0,resolve));const port=(http.address() as {port:number}).port;
  const allowed=io(`http://127.0.0.1:${port}`,{auth:{id:'allowed'}}),denied=io(`http://127.0.0.1:${port}`,{auth:{id:'denied'}});sockets.push(allowed,denied);
  await Promise.all(sockets.map(socket=>new Promise<void>(resolve=>socket.on('connect',resolve))));
  const received:unknown[]=[];allowed.on('notification:new',event=>received.push(event));denied.on('notification:new',()=>received.push('leaked'));
  vehicleRegistered=true;
  await publishVehicleNotification(server,'new-bike',{id:'movement',eventType:'PARKING_MOVEMENT'});
  await expect.poll(()=>received).toEqual([{id:'movement',eventType:'PARKING_MOVEMENT'}]);
  await publishVehicleNotification(server,'new-bike',{id:'reminder',eventType:'PARKING_REMINDER'});
  await expect.poll(()=>received).toHaveLength(2);
  const changed:unknown[]=[];allowed.on('parking:changed',event=>changed.push(event));
  await publishVehicleParking(server,'new-bike',{enabled:true});await expect.poll(()=>changed).toEqual([{enabled:true}]);
  notificationsAllowed=false;await publishVehicleNotification(server,'new-bike',{id:'muted',eventType:'PARKING_REMINDER'});
  vehicleRegistered=false;await publishVehicleNotification(server,'new-bike',{id:'revoked',eventType:'PARKING_REMINDER'});
  expect(received).toHaveLength(2);
 });
 it('checks current vehicle and notification access at delivery while retaining telemetry access',async()=>{
  let notificationsAllowed=true;
  http=createServer();server=new Server(http);
  configureSockets(server,{
   canAccessVehicle:async(user,vehicle)=>user==='allowed'&&vehicle==='vehicle-a',
   authorizedVehicleIds:async user=>user==='allowed'?['vehicle-a']:[],
   canReceiveNotifications:async user=>user==='allowed'&&notificationsAllowed,
  },socket=>({id:String(socket.handshake.auth.id),role:'USER'}));
  await new Promise<void>(resolve=>http!.listen(0,resolve));
  const port=(http.address() as {port:number}).port;
  const allowed=io(`http://127.0.0.1:${port}`,{auth:{id:'allowed'}}),denied=io(`http://127.0.0.1:${port}`,{auth:{id:'denied'}});
  sockets.push(allowed,denied);
  await Promise.all(sockets.map(socket=>new Promise<void>(resolve=>socket.on('connect',resolve))));
  // Connection acknowledgement precedes asynchronous room initialization.
  await new Promise<void>(resolve=>allowed.emit('vehicle:subscribe','vehicle-a',(result:{ok:boolean})=>{expect(result.ok).toBe(true);resolve()}));
  const received:string[]=[];
  allowed.on('notification:new',payload=>received.push(`allowed:${payload.message}`));
  denied.on('notification:new',payload=>received.push(`denied:${payload.message}`));
  await publishVehicleNotification(server,'vehicle-a',{message:'private'});
  await expect.poll(()=>received).toEqual(['allowed:private']);
  const socket=(await server.in('vehicle:vehicle-a').fetchSockets())[0];
  const emit=vi.spyOn(socket,'emit');notificationsAllowed=false;
  await publishVehicleNotification(server,'vehicle-a',{message:'revoked'});
  await publishUserNotification(server,'allowed',{message:'revoked'});
  expect(emit).not.toHaveBeenCalled();
  const telemetry:unknown[]=[];allowed.on('vehicle:location',payload=>telemetry.push(payload));
  await publishVehicleLocation(server,'vehicle-a',{speed:20});
  await expect.poll(()=>telemetry).toEqual([{speed:20}]);
  const statuses:unknown[]=[];allowed.on('vehicle:status',payload=>statuses.push(payload));denied.on('vehicle:status',()=>statuses.push('leaked'));
  await publishVehicleLocation(server,'vehicle-a',{state:'IDLE'},'vehicle:status');
  await expect.poll(()=>statuses).toEqual([{state:'IDLE'}]);
  expect(received).toEqual(['allowed:private']);
  const parking:unknown[]=[];allowed.on('parking:changed',payload=>parking.push(payload));denied.on('parking:changed',()=>parking.push('leaked'));
  await publishVehicleParking(server,'vehicle-a',{vehicleId:'vehicle-a',enabled:true});
  await expect.poll(()=>parking).toEqual([{vehicleId:'vehicle-a',enabled:true}]);
 });
});

it('stops telemetry and notifications on an already connected revoked login session',async()=>{
 let active=true;
 http=createServer();server=new Server(http);
 configureSockets(server,{isActiveUser:async()=>true,isActiveSession:async()=>active,canAccessVehicle:async()=>true,authorizedVehicleIds:async()=>['bus'],vehicleRecipientIds:async()=>['client']},()=>({id:'client',role:'CLIENT',sid:'login-session'}));
 await new Promise<void>(resolve=>http!.listen(0,resolve));
 const port=(http.address() as {port:number}).port;
 const client=io(`http://127.0.0.1:${port}`);sockets.push(client);
 await new Promise<void>(resolve=>client.on('connect',resolve));
 await new Promise<void>(resolve=>client.emit('vehicle:subscribe','bus',()=>resolve()));
 const connected=[...server.sockets.sockets.values()][0];const emit=vi.spyOn(connected,'emit');
 active=false;
 await publishVehicleLocation(server,'bus',{speed:20});
 await publishVehicleNotification(server,'bus',{eventType:'PARKING_MOVEMENT'});
 await publishUserNotification(server,'client',{message:'private'});
 await publishVehicleParking(server,'bus',{enabled:true});
 expect(emit).not.toHaveBeenCalled();
 await new Promise<void>(resolve=>client.emit('vehicle:subscribe','bus',(result:{ok:boolean})=>{expect(result.ok).toBe(false);resolve()}));
});

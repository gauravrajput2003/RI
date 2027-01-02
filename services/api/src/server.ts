import {processParkingModes} from './modules/parking/service.js';
import {withParkingDelivery} from './modules/parking/delivery.js';
import {publishVehicleParking} from './realtime/socket-server.js';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { app } from './app.js';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { logger } from './lib/logger.js';
import { configureSockets } from './realtime/socket-server.js';
import { vehicleAuthorizer } from './realtime/vehicle-authorizer.js';
import { publishVehicleLocation,publishVehicleNotification,publishUserNotification } from './realtime/socket-server.js';
import { publishedVehicleActivity } from './modules/vehicles/repository.js';
import {processVehicleTelemetry,type TelemetryAlertInput} from './modules/alerts/engine.js';
import {processSubscriptionAlerts} from './modules/alerts/subscriptions.js';
import {displayedAddresses} from './modules/cellular/service.js';
import {checkPushReceipts,collectMotionTransitions,collectPowerCuts,collectTransitions,flushPushOutbox} from './modules/mobile-push/service.js';

const server=createServer(app); export const io=new Server(server,{cors:{origin:env.CORS_ORIGINS.split(',')}});
configureSockets(io,vehicleAuthorizer);
const emitMobileAlert=(userId:string,payload:Record<string,unknown>)=>io.to(`user:${userId}`).emit('mobile:vehicle-alert',payload);
app.locals.publishVehicleLocation=async(vehicleId:string,payload:Record<string,unknown>)=>{
  const activity=(await publishedVehicleActivity(vehicleId)).rows[0];
  if(activity){const combined:Record<string,unknown>={...payload,...activity,ignition:payload.ignition??(activity as typeof activity & {current_ignition?:boolean|null}).current_ignition??null,fleet_status:activity.state==='MOVING'?'RUNNING':activity.state};const published=env.ADDRESS_SOURCE==='cell'?(await displayedAddresses([combined]))[0]:combined;await publishVehicleLocation(io,vehicleId,published);
   const telemetry={...combined,speed:payload.speed} as TelemetryAlertInput;
   for(const notification of await processVehicleTelemetry(vehicleId,telemetry,emitMobileAlert))await publishVehicleNotification(io,vehicleId,notification as unknown as Record<string,unknown>)}
};
app.locals.publishParkingState=(vehicleId:string,payload:Record<string,unknown>)=>publishVehicleParking(io,vehicleId,payload);
const subscriptionSweep=setInterval(()=>{void processSubscriptionAlerts().then(async notifications=>{for(const notification of notifications)await publishUserNotification(io,notification.recipientUserId,notification as unknown as Record<string,unknown>)}).catch(error=>logger.error({err:error},'subscription alert sweep failed'))},60_000);subscriptionSweep.unref();
let motionBusy=false;
const motionSweep=setInterval(()=>{
 if(motionBusy)return;
 motionBusy=true;
 void collectMotionTransitions(emitMobileAlert,(id,payload)=>publishVehicleLocation(io,id,payload,'vehicle:status'),(id,payload)=>publishVehicleNotification(io,id,payload))
  .catch(error=>logger.error({err:error},'live motion collection failed')).finally(()=>{motionBusy=false});
},500);motionSweep.unref();
const pushSweep=setInterval(()=>{void flushPushOutbox().catch(error=>logger.error({err:error},'mobile push delivery failed'));},1000);pushSweep.unref();
const pushReceiptSweep=setInterval(()=>{void checkPushReceipts().catch(error=>logger.error({err:error},'mobile push receipt check failed'));},60_000);pushReceiptSweep.unref();
const motionCleanup=setInterval(()=>{void pool.query("DELETE FROM live_vehicle_status_events WHERE processed_at<now()-interval '1 day'")
 .catch(error=>logger.error({err:error},'live motion cleanup failed'));},60*60*1000);motionCleanup.unref();
// One publisher for both outage and recovery. The motion worker handles
// pending state changes first, using the same event ID for web and push.
let reachabilityBusy=false;
const reachabilitySweep=setInterval(()=>{
 if(reachabilityBusy)return;
 reachabilityBusy=true;
 void collectTransitions(emitMobileAlert,(id,payload)=>publishVehicleNotification(io,id,payload),async id=>{
  const activity=(await publishedVehicleActivity(id)).rows[0];
  if(activity)await publishVehicleLocation(io,id,{...activity,vehicle_id:id,server_received_at:activity.status_checked_at},'vehicle:status');
 })
  .catch(error=>logger.error({err:error},'state transition collection failed')).finally(()=>{reachabilityBusy=false});
},1000);reachabilitySweep.unref();
let powerBusy=false;
const powerSweep=setInterval(()=>{
 if(powerBusy)return;
 powerBusy=true;
 void collectPowerCuts(emitMobileAlert,(id,payload)=>publishVehicleNotification(io,id,payload))
  .catch(error=>logger.error({err:error},'power alert collection failed')).finally(()=>{powerBusy=false});
},500);powerSweep.unref();
let mobileAlertBusy=false;
const mobileAlertSweep=setInterval(()=>{if(mobileAlertBusy)return;mobileAlertBusy=true;
 void (async()=>{for(const notification of await processParkingModes().catch(error=>{logger.error({err:error},'parking sweep failed');return [];})){await withParkingDelivery(notification as unknown as Record<string,unknown>,()=>publishVehicleNotification(io,notification.vehicleId,notification as unknown as Record<string,unknown>));await publishVehicleParking(io,notification.vehicleId,{vehicleId:notification.vehicleId});}})()
 .catch(error=>logger.error({err:error},'mobile push sweep failed')).finally(()=>{mobileAlertBusy=false});
},5000);mobileAlertSweep.unref();
const port=env.PORT??env.API_PORT;
const host=env.API_HOST||undefined;
server.listen(port,...(host?[host]:[]),()=>logger.info({port,host:host??'all interfaces'},'api listening'));
const shutdown=()=>{clearInterval(powerSweep);clearInterval(motionSweep);clearInterval(pushSweep);clearInterval(pushReceiptSweep);clearInterval(motionCleanup);clearInterval(mobileAlertSweep);clearInterval(reachabilitySweep);clearInterval(subscriptionSweep);server.close(()=>pool.end().finally(()=>process.exit(0)))};process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);

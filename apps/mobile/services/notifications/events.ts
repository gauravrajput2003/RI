export interface VehicleAlert {id:string;vehicleId:string;vehicleNumber:string;eventType:string;message:string;occurredAt:string;userId?:string;voiceOnly?:boolean;speakVehicle?:boolean;recordedPower?:boolean;radius?:number}
export const isParkingWarning=(alert:VehicleAlert)=>alert.eventType==='PARKING_MOVEMENT'||alert.eventType==='PARKING_REMINDER';
export function alertMessage(alert:VehicleAlert){
 if(isParkingWarning(alert)){const distance=typeof alert.radius==='number'&&Number.isFinite(alert.radius)&&alert.radius>0?`more than ${alert.radius} metres from`:'away from';return `Warning! Vehicle ${alert.vehicleNumber} has moved ${distance} its parking place. Please check your vehicle now.`;}
 if(alert.eventType==='PARKING_RETURNED')return `Vehicle ${alert.vehicleNumber} is back at its parking place.`;
 return alert.message;
}
export function spokenAlert(alert:VehicleAlert){
 const message=alertMessage(alert);
 const plate=alert.vehicleNumber.replace(/\s/g,'').split('').join(' ');
 if(message.includes(alert.vehicleNumber))return message.replace(alert.vehicleNumber,plate);
 if(/^vehicle\b/i.test(message))return message.replace(/^vehicle\b/i,`Vehicle ${plate}`);
 return `Vehicle ${plate}. ${message}`;
}
export function parseVehicleAlert(value:unknown):VehicleAlert|null {
 if(!value||typeof value!=='object')return null;
 const row=value as Record<string,unknown>;
 if(!['VEHICLE_RUNNING','VEHICLE_IDLE','VEHICLE_STOPPED','VEHICLE_UNREACHABLE','VEHICLE_ONLINE','VEHICLE_OVERSPEED','BATTERY_DISCONNECTED','PARKING_MOVEMENT','PARKING_REMINDER','PARKING_RETURNED'].includes(String(row.eventType)))return null;
 for(const key of ['id','vehicleId','vehicleNumber','message','occurredAt'])if(typeof row[key]!=='string'||!row[key])return null;
 const age=Date.now()-new Date(row.occurredAt as string).getTime();
 if(!Number.isFinite(age)||age< -60000||age>300000)return null;
 return row as unknown as VehicleAlert;
}
export function parsePushVehicleAlert(value:unknown):VehicleAlert|null {
 const direct=parseVehicleAlert(value);
 if(direct)return direct;
 if(!value||typeof value!=='object')return null;
 const {dataString,body}=value as {dataString?:unknown;body?:unknown};
 const serialized=typeof dataString==='string'?dataString:body;
 if(typeof serialized!=='string')return null;
 try{return parseVehicleAlert(JSON.parse(serialized));}catch{return null;}
}
const listeners=new Set<(payload:unknown)=>void>();
export function publishMobileAlert(payload:unknown){for(const listener of listeners)listener(payload);}
export function subscribeMobileAlerts(listener:(payload:unknown)=>void){listeners.add(listener);return()=>{listeners.delete(listener);};}

export function createVoiceQueue(speak:(text:string,done:()=>void)=>void){
 let queue:string[]=[],busy=false,generation=0;
 const advance=()=>{if(busy||!queue.length)return;busy=true;const current=generation;
  speak(queue.shift()!,()=>{if(current!==generation)return;busy=false;advance();});};
 return {add:(text:string)=>{if(queue.length<20){queue.push(text);advance();}},clear:()=>{generation++;queue=[];busy=false;}};
}

export const dateTime=(value?:string|null)=>value?new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(value)):'Unavailable';
export function elapsedSince(timestamp:string|null,now:number):string {
  const start=timestamp?Date.parse(timestamp):NaN;
  if(!Number.isFinite(start))return 'Unavailable';
  const minutes=Math.max(0,Math.floor((now-start)/60000));
  if(minutes===0)return '<1 min';
  const days=Math.floor(minutes/1440),hours=Math.floor(minutes/60)%24;
  const hourLabel=`${hours} hour${hours===1?'':'s'}`;
  if(days)return `${days} day${days===1?'':'s'}${hours?` ${hourLabel}`:''}`;
  const remainingMinutes=minutes%60;
  if(hours)return `${hourLabel}${remainingMinutes?` ${remainingMinutes} min`:''}`;
  return `${minutes} min`;
}
export const speed=(value?:number|null)=>value==null?'0 km/h':`${Math.round(value)} km/h`;
export function fleetStatusLabel(status?:string|null):string {
  if(status==='UNREACHABLE')return 'No signal';
  if(status==='OVERSPEED')return 'Over speed limit';
  return status?status.charAt(0)+status.slice(1).toLowerCase():'Unavailable';
}
export const coordinates=(lat?:number|null,lng?:number|null)=>lat==null||lng==null?'Unavailable':`${lat.toFixed(5)}, ${lng.toFixed(5)}`;
export function distanceKm(a:{latitude:number|null;longitude:number|null},b:{latitude:number|null;longitude:number|null}){if(a.latitude==null||a.longitude==null||b.latitude==null||b.longitude==null)return 0;const r=6371,toRad=(v:number)=>v*Math.PI/180;const dLat=toRad(b.latitude-a.latitude),dLon=toRad(b.longitude-a.longitude);const q=Math.sin(dLat/2)**2+Math.cos(toRad(a.latitude))*Math.cos(toRad(b.latitude))*Math.sin(dLon/2)**2;return 2*r*Math.asin(Math.sqrt(q))}
/** A position older than this when the server received it is not live (same rule as the tracker). */
export const DELAYED_DATA_SECONDS=120;
export const isStaleGpsFix=(gpsAt:number,now:number)=>Number.isFinite(gpsAt)&&now-gpsAt>=DELAYED_DATA_SECONDS*1000;
export function delayText(seconds:number){const total=Math.max(0,Math.round(seconds));if(total<60)return `${total} s`;const minutes=Math.floor(total/60);if(minutes<60)return `${minutes} min`;const hours=Math.floor(minutes/60),rest=minutes%60;return rest?`${hours} h ${rest} min`:`${hours} h`}
/** Seconds the newest GPS point was late when the server received it, or null when it is on time / unknown. Uses server time only, so the viewer's clock does not matter. */
export function dataDelaySeconds(row:{tracker_timestamp?:string|null;server_received_at?:string|null}){const gps=row.tracker_timestamp?Date.parse(row.tracker_timestamp):NaN,received=row.server_received_at?Date.parse(row.server_received_at):NaN;if(!Number.isFinite(gps)||!Number.isFinite(received))return null;const seconds=Math.round((received-gps)/1000);return seconds>=DELAYED_DATA_SECONDS?seconds:null}

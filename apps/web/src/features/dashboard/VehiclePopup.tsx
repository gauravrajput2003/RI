import {AddressAttribution,AddressCaption} from './AddressAttribution';
import {addressCaption} from '../../lib/address';
import {X} from 'lucide-react';
import type {FleetVehicle} from '../../types';
import {coordinates,dateTime,elapsedSince,fleetStatusLabel,isStaleGpsFix,speed} from '../../lib/format';
const km=(value:number|null)=>value==null?'0.0 km':`${Number(value).toFixed(1)} km`;
export function VehiclePopup({vehicle,now,onClose}:{vehicle:FleetVehicle;now:number;onClose?:()=>void}){
 const gpsTime=vehicle.tracker_timestamp;
 const gpsAt=gpsTime?Date.parse(gpsTime):NaN;
 const stale=isStaleGpsFix(gpsAt,now);
 const gpsAge=elapsedSince(gpsTime,now);
 const statusAge=elapsedSince(vehicle.status_since_at,now);
 const fields=[
  {label:'Speed',icon:'speed.png',value:speed(vehicle.speed)},
  {label:'Distance today',icon:'km.png',value:km(vehicle.today_distance_km)},
  {label:'Vehicle status',icon:'status.png',value:fleetStatusLabel(vehicle.fleet_status)},
  {label:'Since',icon:'since.png',value:statusAge},
  {label:stale?'Last known location':'Location',icon:'location.png',value:coordinates(vehicle.latitude,vehicle.longitude)},
  {label:'Last Update',icon:'time.png',value:gpsTime&&Number.isFinite(gpsAt)?<>
   <time dateTime={gpsTime}>{dateTime(gpsTime)}</time>
   <small className="map-popup-gps-time">{gpsAge==='<1 min'?'Just now':`${gpsAge} ago`}</small>
  </>:'Location time unavailable'},
 ];
 return <article className="map-popup" aria-label={`${vehicle.vehicle_number} map details`} onClick={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()} onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onClose?.()}}}>
  <header><strong>{vehicle.vehicle_number}</strong>{onClose&&<button type="button" onClick={onClose} aria-label="Close vehicle details"><X/></button>}</header>
  <div className="map-popup-fields">
   {fields.map(({label,icon,value})=><div className="map-popup-field" key={icon}>
    <img src={`/assets/Map/${icon}`} alt=""/><span>{label}</span><b>{value}</b>
   </div>)}
   <div className="map-popup-field wide">
    <img src="/assets/Map/address.png" alt=""/><span>Address</span>
    <b>{vehicle.address?.trim()||'Street address unavailable'}<AddressCaption value={addressCaption(vehicle)}/><AddressAttribution value={vehicle.address_attribution}/></b>
   </div>
  </div>
 </article>;
}

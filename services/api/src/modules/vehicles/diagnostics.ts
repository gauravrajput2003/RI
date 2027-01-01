import {query} from '../../db/pool.js';
import {userScopeCte} from '../authorization/scope.js';
import {deviceActivity,packetActivity,usablePosition} from './activity.js';

/** Same rule the tracker uses: a position older than this when it arrived is not treated as live. */
export const DELAYED_GPS_SECONDS=120;
/** How late the newest GPS point was when the server received it. Independent of the viewer's clock. */
export function gpsDataDelay(gpsAt:Date|string|null|undefined,receivedAt:Date|string|null|undefined){
  const gps=gpsAt?new Date(gpsAt).getTime():NaN,received=receivedAt?new Date(receivedAt).getTime():NaN;
  if(!Number.isFinite(gps)||!Number.isFinite(received))return {gps_data_delay_seconds:null,gps_data_delayed:false};
  const seconds=Math.max(0,Math.round((received-gps)/1000));
  return {gps_data_delay_seconds:seconds,gps_data_delayed:seconds>=DELAYED_GPS_SECONDS};
}

export async function deviceLookup(actorId:string,search:string,page:number,pageSize:number){
  const result=await query(`${userScopeCte}
    SELECT d.id,d.imei,d.sim_number,d.protocol,d.active,d.last_seen_at,a.assigned_at,v.active AS vehicle_active,
      gps.last_gps_at,gps.last_gps_received_at,packet.server_received_at AS last_stored_location_at,packet.fix_valid,
      v.id AS vehicle_id,v.vehicle_number,v.sim_info,v.gps_location,
      owner.id AS client_id,owner.name AS client_name,owner.username AS client_username,owner.email AS client_email,
      admin.id AS admin_id,admin.name AS admin_name,admin.username AS admin_username,admin.email AS admin_email,
      count(*) OVER()::int AS total_count
    FROM devices d
    LEFT JOIN vehicle_device_assignments a ON a.device_id=d.id AND a.unassigned_at IS NULL
    LEFT JOIN vehicles v ON v.id=a.vehicle_id
    LEFT JOIN LATERAL (SELECT l.tracker_timestamp AS last_gps_at,l.server_received_at AS last_gps_received_at FROM locations l WHERE l.device_id=d.id AND l.vehicle_id=a.vehicle_id AND l.server_received_at>=a.assigned_at AND l.tracker_timestamp IS NOT NULL AND ${usablePosition} ORDER BY l.tracker_timestamp DESC,l.server_received_at DESC,l.id DESC LIMIT 1) gps ON true
    LEFT JOIN LATERAL (SELECT l.server_received_at,COALESCE(${usablePosition},false) AS fix_valid FROM locations l WHERE l.device_id=d.id AND l.vehicle_id=a.vehicle_id AND l.server_received_at>=a.assigned_at ORDER BY l.server_received_at DESC,l.id DESC LIMIT 1) packet ON true
    LEFT JOIN users owner ON owner.id=COALESCE(v.owner_id,d.owner_id)
    LEFT JOIN users admin ON admin.id=owner.owner_id
    WHERE d.deleted_at IS NULL AND (owner.id IN (SELECT id FROM user_scope) OR
      (owner.id IS NULL AND EXISTS(SELECT 1 FROM users WHERE id=$1 AND role='SUPER_ADMIN')))
      AND ($2='%%' OR d.imei ILIKE $2 OR COALESCE(d.sim_number,'') ILIKE $2 OR COALESCE(v.vehicle_number,'') ILIKE $2)
    ORDER BY d.imei,d.id LIMIT $3 OFFSET $4`,[actorId,`%${search}%`,pageSize,(page-1)*pageSize]);
  return {rows:result.rows.map(row=>{const copy={...row};delete copy.total_count;return copy}),total:Number(result.rows[0]?.total_count??0)};
}

export function gpsStatus(lastGps:Date|string|null,fixValid:boolean|null,now:Date){
  if(fixValid==null)return 'No stored location';
  if(!fixValid)return 'No GPS fix';
  if(!lastGps)return 'Unknown';
  const age=(+now-new Date(lastGps).getTime())/1000;
  if(!Number.isFinite(age)||age < -60)return 'Unknown';
  return age>=DELAYED_GPS_SECONDS?'Stale GPS':'Fresh GPS';
}

export async function packetHealth(actorId:string,search:string,page:number,pageSize:number){
  const result=await deviceLookup(actorId,search,page,pageSize),now=new Date();
  return {...result,rows:result.rows.map(row=>{
    const clock=row.assigned_at&&(!row.last_seen_at||+row.assigned_at>+row.last_seen_at)?row.assigned_at:row.last_seen_at;
    const {unreachable}=deviceActivity(clock,null,row.active&&row.vehicle_active!==false,now);
    return {...row,unreachable,gps_status:gpsStatus(row.last_gps_at,row.fix_valid,now),...packetActivity(row.last_seen_at,now),...gpsDataDelay(row.last_gps_at,row.last_gps_received_at)};
  })};
}

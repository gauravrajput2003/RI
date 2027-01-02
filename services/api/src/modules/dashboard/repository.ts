import {dailyMetricsSql} from '../vehicles/daily-metrics.js';
import {GPS_STALE_SECONDS,packetClock,packetDeadline,usableLocationOrder,usablePosition} from '../vehicles/activity.js';
import {query} from '../../db/pool.js';
import {displayedAddresses} from '../cellular/service.js';
import {env} from '../../config/env.js';
import {userScopeCte} from '../authorization/scope.js';
const withoutTotal=(row:Record<string,unknown>)=>{const copy={...row};delete copy.total_count;return copy};

export type FleetStatus='ALL'|'OVERSPEED'|'RUNNING'|'IDLE'|'STOPPED'|'UNREACHABLE'|'NEW'|'INACTIVE';

const fleetCte=`${userScopeCte}, fleet AS (
  SELECT v.id,v.vehicle_number,v.alias,v.vehicle_type,v.active,v.overspeed_limit,v.owner_id,
    owner.email AS owner_email,owner.name AS client_name,owner.username AS client_username,d.id AS device_id,d.last_seen_at,ds.state,CASE WHEN ds.updated_at>=d.current_assigned_at THEN ds.current_gps_valid END AS current_gps_valid,
    latest.tracker_timestamp,latest.server_received_at,latest.latitude,latest.longitude,latest.course,CASE WHEN ds.updated_at>=d.current_assigned_at THEN ds.current_speed ELSE latest.speed END AS speed,COALESCE(CASE WHEN ds.updated_at>=d.current_assigned_at THEN ds.current_ignition END,latest.ignition) AS ignition,latest.gps_valid,
    COALESCE(latest.tracker_timestamp,CASE WHEN latest.latitude IS NOT NULL THEN latest.server_received_at END) AS last_gps_at,
    COALESCE(latest.latitude IS NOT NULL AND COALESCE(latest.tracker_timestamp,latest.server_received_at)<=now()-interval '${GPS_STALE_SECONDS} seconds',false) AS gps_stale,
    latest.address,latest.address_attribution,cell_latest.metadata AS cellular_metadata,cell_latest.protocol AS cell_protocol,cell_latest.server_received_at AS cell_observed_at,
    CASE WHEN now()>=${packetDeadline('d.packet_clock_at','$2')} THEN ${packetDeadline('d.packet_clock_at','$2')} WHEN ds.state_since_at>=d.current_assigned_at THEN ds.state_since_at END AS status_since_at,
    today.today_distance_km,today.today_running_seconds,today.today_stopped_seconds,today.today_avg_speed,today.today_max_speed,
    CASE WHEN last_stop.observed_at IS NULL OR latest.observed_at IS NULL THEN NULL ELSE EXTRACT(EPOCH FROM (latest.observed_at-last_stop.observed_at)) END AS duration_from_last_stop_seconds,
    CASE WHEN last_stop.position IS NULL OR latest.position IS NULL THEN NULL ELSE ST_Distance(last_stop.position,latest.position)/1000.0 END AS distance_from_last_stop_km,
    NULL::double precision AS duration_at_last_stop_seconds,
    CASE
      WHEN NOT v.active THEN 'INACTIVE'
      WHEN d.id IS NULL THEN 'NEW'
      WHEN now()>=${packetDeadline('d.packet_clock_at','$2')} THEN 'UNREACHABLE'
      WHEN ds.updated_at>=d.current_assigned_at AND ds.state='STOPPED' THEN 'STOPPED'
      WHEN ds.state='MOVING' AND v.overspeed_limit IS NOT NULL AND COALESCE(CASE WHEN ds.updated_at>=d.current_assigned_at THEN ds.current_speed ELSE latest.speed END,0)>v.overspeed_limit THEN 'OVERSPEED'
      WHEN ds.updated_at>=d.current_assigned_at AND ds.state='MOVING' THEN 'RUNNING'
      WHEN ds.updated_at>=d.current_assigned_at AND ds.state='IDLE' THEN 'IDLE'
      ELSE 'NEW'
    END AS fleet_status
  FROM vehicles v
  JOIN user_scope scope ON scope.id=v.owner_id AND v.deleted_at IS NULL
  JOIN users owner ON owner.id=v.owner_id
  LEFT JOIN LATERAL (
    SELECT device.*,assignment.assigned_at AS current_assigned_at,${packetClock('device.last_seen_at','assignment.assigned_at')} AS packet_clock_at FROM vehicle_device_assignments assignment
    JOIN devices device ON device.id=assignment.device_id
    WHERE assignment.vehicle_id=v.id AND assignment.unassigned_at IS NULL AND device.active AND device.deleted_at IS NULL
    ORDER BY packet_clock_at DESC,device.last_seen_at DESC NULLS LAST,device.id LIMIT 1
  ) d ON true
  LEFT JOIN device_status ds ON ds.device_id=d.id
  LEFT JOIN LATERAL (
    SELECT CASE WHEN ${usablePosition} THEN l.tracker_timestamp END AS tracker_timestamp,l.server_received_at,
      CASE WHEN ${usablePosition} THEN l.latitude END AS latitude,CASE WHEN ${usablePosition} THEN l.longitude END AS longitude,
      l.course,l.speed,l.ignition,l.gps_valid,CASE WHEN ${usablePosition} THEN l.position END AS position,
      COALESCE(l.tracker_timestamp,l.server_received_at) AS observed_at,NULLIF(l.metadata->>'address','') AS address,l.metadata->>'address_attribution' AS address_attribution
    FROM locations l WHERE l.vehicle_id=v.id AND l.device_id=d.id AND l.server_received_at>=d.current_assigned_at
    ORDER BY ${usableLocationOrder} LIMIT 1
  ) latest ON true
  LEFT JOIN LATERAL (
    SELECT l.metadata,l.protocol,l.server_received_at FROM locations l
    WHERE l.vehicle_id=v.id AND l.device_id=d.id AND l.server_received_at>=d.current_assigned_at
      AND (l.metadata ? 'cell' OR l.metadata ? 'cellId')
    ORDER BY l.server_received_at DESC,l.id DESC LIMIT 1
  ) cell_latest ON true
  LEFT JOIN LATERAL (${dailyMetricsSql}) today ON true
  LEFT JOIN LATERAL (
    SELECT l.position,COALESCE(l.tracker_timestamp,l.server_received_at) AS observed_at
    FROM locations l WHERE l.vehicle_id=v.id AND l.ignition=false AND COALESCE(l.speed,0)<=$3
    ORDER BY COALESCE(l.tracker_timestamp,l.server_received_at) DESC,l.id DESC LIMIT 1
  ) last_stop ON true
)`;

export async function dashboardFleet(actorId:string,status:FleetStatus,search:string,page:number,pageSize:number,clientId?:string){
  const base=[actorId,env.PACKET_UNREACHABLE_TIMEOUT_SECONDS,env.MOVEMENT_THRESHOLD_KPH];
  const values=[...base,status,`%${search}%`,clientId??null,pageSize,(page-1)*pageSize];
  const rows=await query(`${fleetCte}
    SELECT *,count(*) OVER()::int AS total_count FROM fleet
    WHERE ($4='ALL' OR fleet_status=$4) AND ($5='%%' OR vehicle_number ILIKE $5 OR COALESCE(alias,'') ILIKE $5)
      AND ($6::uuid IS NULL OR owner_id=$6)
    ORDER BY vehicle_number,id LIMIT $7 OFFSET $8`,values);
  const counts=await query(`${fleetCte} SELECT fleet_status,count(*)::int AS count FROM fleet WHERE ($4::uuid IS NULL OR owner_id=$4) GROUP BY fleet_status`,[...base,clientId??null]);
  const mapped:Record<string,number>={ALL:0,OVERSPEED:0,RUNNING:0,IDLE:0,STOPPED:0,UNREACHABLE:0,NEW:0,INACTIVE:0};
  for(const row of counts.rows){mapped[String(row.fleet_status)]=Number(row.count);mapped.ALL+=Number(row.count)}
  return{rows:await displayedAddresses(rows.rows.map(withoutTotal)),total:Number(rows.rows[0]?.total_count??0),counts:mapped};
}

import type { DeviceState } from '@fleet/shared-types';
import { env } from '../../config/env.js';
import { query } from '../../db/pool.js';

// Callers retain vehicle/device assignment scope when choosing a last good fix.
export const usablePosition = `l.gps_valid=true AND l.latitude BETWEEN -90 AND 90
  AND l.longitude BETWEEN -180 AND 180 AND NOT(l.latitude=0 AND l.longitude=0)`;
export const usableLocationOrder = `CASE WHEN ${usablePosition}
  THEN 0 ELSE 1 END,l.tracker_timestamp DESC NULLS LAST,l.server_received_at DESC,l.id DESC`;

export const packetClock = (lastSeen:string, assignedAt:string) => `GREATEST(${lastSeen},${assignedAt})`;
export const packetDeadline = (clock:string, timeout:string) => `(${clock}+(${timeout}::int*interval '1 second'))`;
export const GPS_STALE_SECONDS = 120;

// Location freshness is independent of recent tracker traffic.
export const gpsReceiptJoin=(device:string,vehicle:string,assignedAt:string)=>`LEFT JOIN LATERAL (
  SELECT COALESCE(l.tracker_timestamp,l.server_received_at) AS fix_at FROM locations l WHERE l.device_id=${device} AND l.vehicle_id=${vehicle}
    AND l.server_received_at>=${assignedAt} AND ${usablePosition}
  ORDER BY ${usableLocationOrder} LIMIT 1
) gps_receipt ON true`;
export const unreachableEventKey=(vehicleId:string,deadline:Date)=>`gps-unreachable:${vehicleId}:${deadline.toISOString()}`;

const lastPacketTime=(lastSeen:Date|string|null)=>lastSeen==null?NaN:new Date(lastSeen).getTime();

/** Diagnostic cadence only; does not change vehicle/dashboard status. */
export function packetActivity(lastSeen:Date|string|null,now=new Date()){
  const seen=lastPacketTime(lastSeen),seconds=Number.isFinite(seen)?Math.max(0,(+now-seen)/1000):null;
  return {seconds_since_last_packet:seconds,packet_health:seconds===null||seconds>=env.PACKET_UNREACHABLE_TIMEOUT_SECONDS?'silent':seconds<=env.EXPECTED_PACKET_INTERVAL_SECONDS*2?'on-time':'delayed',expected_packet_interval_seconds:env.EXPECTED_PACKET_INTERVAL_SECONDS,status_checked_at:now.toISOString()};
}

/** Read-time status only: never updates current-state merges or location history. */
export function deviceActivity(packetClockAt: Date | string | null, storedState: DeviceState | null, active = true, now = new Date()) {
  const seen = lastPacketTime(packetClockAt);
  const offlineAt = seen + env.PACKET_UNREACHABLE_TIMEOUT_SECONDS * 1000;
  const offline = !active || !Number.isFinite(seen) || now.getTime() >= offlineAt;
  return {
    state: (offline ? 'OFFLINE' : storedState && storedState !== 'OFFLINE' && storedState !== 'UNKNOWN' ? storedState : 'ONLINE') as DeviceState,
    unreachable: offline,
    status_checked_at: now.toISOString(),
    offline_at: Number.isFinite(offlineAt) && active ? new Date(offlineAt).toISOString() : null,
    unreachable_at: Number.isFinite(offlineAt) && active ? new Date(offlineAt).toISOString() : null,
  };
}

export async function activityQuery(sql: string, values: unknown[]) {
  const result = await query(sql, values);
  const now = new Date();
  return { ...result, rows: result.rows.map(row => {
    const { activity_state, activity_active, active_assignment_id: _assignment, packet_clock_at, ...record } = row;
    // An explicit null current speed must clear old GPS speed, not fall back to history.
    return { ...record, ...deviceActivity(packet_clock_at ?? null, activity_state ?? null, activity_active ?? false, now),
      ...(Object.hasOwn(record, 'current_speed') ? {speed:record.current_speed} : {}) };
  }) };
}

// A vehicle may have multiple devices: use the most recent packet on an active
// device in a current assignment. Pre-assignment activity grants no fresh state.
export const vehicleActivityJoin = `LEFT JOIN LATERAL (
  SELECT assign.id AS active_assignment_id,${packetClock('device.last_seen_at','assign.assigned_at')} AS packet_clock_at,
    gps_receipt.fix_at AS last_gps_at,
    COALESCE(gps_receipt.fix_at<=now()-interval '${GPS_STALE_SECONDS} seconds',false) AS gps_stale,
    CASE WHEN device.last_seen_at>=assign.assigned_at THEN device.last_seen_at END AS last_seen_at,
    CASE WHEN status.updated_at>=assign.assigned_at THEN status.state END AS activity_state,
    CASE WHEN status.updated_at>=assign.assigned_at THEN status.current_ignition END AS current_ignition,
    CASE WHEN status.updated_at>=assign.assigned_at THEN status.current_speed END AS current_speed,
    CASE WHEN status.state_since_at>=assign.assigned_at THEN status.state_since_at END AS status_since_at,
    CASE WHEN status.updated_at>=assign.assigned_at THEN status.current_gps_valid END AS current_gps_valid,
    CASE WHEN status.updated_at>=assign.assigned_at THEN status.current_charging END AS current_charging,
    CASE WHEN status.updated_at>=assign.assigned_at THEN status.current_voltage_level END AS current_voltage_level,
    CASE WHEN status.updated_at>=assign.assigned_at THEN status.current_gsm_signal END AS current_gsm_signal,
    CASE WHEN status.updated_at>=assign.assigned_at THEN status.current_gps_on END AS current_gps_on,
    CASE WHEN status.updated_at>=assign.assigned_at THEN status.status_reported_at END AS status_reported_at,
    device.active AND v.active AS activity_active
  FROM vehicle_device_assignments assign JOIN devices device ON device.id=assign.device_id
  LEFT JOIN device_status status ON status.device_id=device.id
  ${gpsReceiptJoin('device.id','v.id','assign.assigned_at')}
  WHERE assign.vehicle_id=v.id AND assign.unassigned_at IS NULL AND device.active=true AND device.deleted_at IS NULL
  ORDER BY packet_clock_at DESC,device.last_seen_at DESC NULLS LAST,device.id LIMIT 1
) activity ON true`;

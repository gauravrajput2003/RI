import type { DeviceState } from '@fleet/shared-types';
import { env } from '../../config/env.js';
import { query } from '../../db/pool.js';

// Callers retain vehicle/device assignment scope when choosing a last good fix.
export const usablePosition = `l.gps_valid=true AND l.latitude BETWEEN -90 AND 90
  AND l.longitude BETWEEN -180 AND 180 AND NOT(l.latitude=0 AND l.longitude=0)`;
export const usableLocationOrder = `CASE WHEN ${usablePosition}
  THEN 0 ELSE 1 END,l.tracker_timestamp DESC NULLS LAST,l.server_received_at DESC,l.id DESC`;

const lastPacketTime=(lastSeen:Date|string|null)=>lastSeen==null?NaN:new Date(lastSeen).getTime();

/** Diagnostic cadence only; does not change vehicle/dashboard status. */
export function packetActivity(lastSeen:Date|string|null,now=new Date()){
  const seen=lastPacketTime(lastSeen),seconds=Number.isFinite(seen)?Math.max(0,(+now-seen)/1000):null;
  return {seconds_since_last_packet:seconds,packet_health:seconds===null?'silent':seconds<=env.EXPECTED_PACKET_INTERVAL_SECONDS*2?'on-time':seconds<=env.NO_SIGNAL_TIMEOUT_MINUTES*60?'delayed':'silent',expected_packet_interval_seconds:env.EXPECTED_PACKET_INTERVAL_SECONDS,status_checked_at:now.toISOString()};
}

/** Read-time status only: never updates current-state merges or location history. */
export function deviceActivity(lastSeen: Date | string | null, storedState: DeviceState | null, active = true, now = new Date()) {
  const seen = lastPacketTime(lastSeen);
  // Dashboard blue/no-signal uses the same 30-minute packet deadline as the web fleet.
  const offlineAt = seen + env.NO_SIGNAL_TIMEOUT_MINUTES * 60_000;
  const unreachableAt = seen + env.NO_SIGNAL_TIMEOUT_MINUTES * 60_000;
  const offline = !active || !Number.isFinite(seen) || now.getTime() >= offlineAt;
  return {
    state: (offline ? 'OFFLINE' : storedState && storedState !== 'OFFLINE' && storedState !== 'UNKNOWN' ? storedState : 'ONLINE') as DeviceState,
    unreachable: !active || !Number.isFinite(seen) || now.getTime() >= unreachableAt,
    status_checked_at: now.toISOString(),
    offline_at: Number.isFinite(offlineAt) && active ? new Date(offlineAt).toISOString() : null,
    unreachable_at: Number.isFinite(unreachableAt) && active ? new Date(unreachableAt).toISOString() : null,
  };
}

export async function activityQuery(sql: string, values: unknown[]) {
  const result = await query(sql, values);
  const now = new Date();
  return { ...result, rows: result.rows.map(row => {
    const { activity_state, activity_active, ...record } = row;
    // An explicit null current speed must clear old GPS speed, not fall back to history.
    return { ...record, ...deviceActivity(row.last_seen_at ?? null, activity_state ?? null, activity_active ?? false, now),
      ...(Object.hasOwn(record, 'current_speed') ? {speed:record.current_speed} : {}) };
  }) };
}

// A vehicle may have multiple devices: use the most recent activity on an active
// device in a current assignment. Pre-assignment activity grants no fresh state.
export const vehicleActivityJoin = `LEFT JOIN LATERAL (
  SELECT CASE WHEN device.last_seen_at>=assign.assigned_at THEN device.last_seen_at END AS last_seen_at,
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
  WHERE assign.vehicle_id=v.id AND assign.unassigned_at IS NULL AND device.active=true
  ORDER BY device.last_seen_at DESC NULLS LAST LIMIT 1
) activity ON true`;

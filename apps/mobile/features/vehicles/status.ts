import type { ActivityStatus, Location, Vehicle } from '../../types/models';

// Use the newest server observation. When disconnected this remains last-known
// state; a client clock cannot determine whether the server received heartbeats.
export function stateForVehicle(vehicle: Vehicle, live?: Location) {
  const observedAt = (value: ActivityStatus) => Date.parse(value.status_checked_at ?? ('server_received_at' in value ? String(value.server_received_at) : '')) || 0;
  const source = live?.state && observedAt(live) >= observedAt(vehicle) ? live : vehicle;
  return source.state;
}

/** Use the newest server activity even when its last usable GPS fix is older. */
export function currentSpeedForVehicle(vehicle: Vehicle, live?: Location): number | null | undefined {
  const checked = (value: ActivityStatus) => Date.parse(value.status_checked_at ?? '') || 0;
  const source = live && checked(live) >= checked(vehicle) ? live : vehicle;
  return source.current_speed !== undefined ? source.current_speed : live?.speed;
}

export const BATTERY_GREEN = '#23ad12', INDICATOR_GREY = '#c5c8ca';
/** Offline uses the server's existing no-signal rule (NO_SIGNAL_TIMEOUT_MINUTES, default 30 min):
 * `state === 'OFFLINE'` / `unreachable`. The phone clock is never used to decide this. */
export function isOfflineVehicle(vehicle: Vehicle, live?: Location): boolean {
  return stateForVehicle(vehicle, live) === 'OFFLINE' || (live?.unreachable ?? vehicle.unreachable) === true;
}
/** Green only when the device reported external power (GT06 terminalInfo bit 2) and is online. */
export function batteryColor(charging: boolean | null | undefined, offline: boolean): string {
  return charging === true && !offline ? BATTERY_GREEN : INDICATOR_GREY;
}
/** GT06 gsmSignal 0..4: 0 none, 1-2 weak (red/orange), 3-4 good (green). Unknown/offline: grey. */
export function signalIndicator(level: number | null | undefined, offline: boolean): { name: 'signal' | 'signal-cellular-outline' | 'signal-cellular-1' | 'signal-cellular-2' | 'signal-cellular-3'; color: string } {
  if (offline || level == null || !Number.isInteger(level) || level < 0 || level > 4) return { name: 'signal', color: INDICATOR_GREY };
  if (level === 0) return { name: 'signal-cellular-outline', color: INDICATOR_GREY };
  if (level === 1) return { name: 'signal-cellular-1', color: '#e53935' };
  if (level === 2) return { name: 'signal-cellular-2', color: '#fb8c00' };
  return { name: 'signal-cellular-3', color: '#1ab400' };
}
export function terminalIndicators(vehicle: Vehicle, live?: Location) {
  const offline = isOfflineVehicle(vehicle, live);
  const charging = live?.current_charging ?? vehicle.current_charging ?? null;
  const gsm = live?.current_gsm_signal ?? live?.gsm_signal ?? vehicle.current_gsm_signal ?? null;
  return { battery: batteryColor(charging, offline), signal: signalIndicator(gsm, offline) };
}

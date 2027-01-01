import { create } from 'zustand';
import type { Location } from '../types/models';

const activityFields = new Set([
  'state','current_speed','ignition','last_seen_at','last_gps_at','gps_stale','status_checked_at','status_since_at','offline_at',
  'unreachable','unreachable_at','current_charging','current_voltage_level','current_gsm_signal',
  'current_gps_on','status_reported_at',
]);

export function createLiveVehicleStore() {
  return create<{
    byVehicleId: Record<string, Location>; updatedAt: Record<string, number>;
    upsert(id: string, location: Location, statusOnly?: boolean): void; clear(): void;
  }>(set => ({
    byVehicleId: {}, updatedAt: {},
    upsert: (id, location, statusOnly=false) => set(state => {
      const previous = state.byVehicleId[id];
      const received = Date.parse(location.server_received_at);
      if (!Number.isFinite(received)) return state;
      const positionTime = state.updatedAt[id] ?? -Infinity;
      const activityTime = Date.parse(location.status_checked_at ?? location.server_received_at);
      const previousActivityTime = previous ? Date.parse(previous.status_checked_at ?? previous.server_received_at) : -Infinity;
      const positionIsCurrent = !statusOnly && received >= positionTime;
      const activityIsCurrent = activityTime >= previousActivityTime;
      if (!positionIsCurrent && !activityIsCurrent) return state;
      // Partial/status packets must not erase the last usable position and metrics.
      const present = Object.fromEntries(Object.entries(location).filter(([key, value]) =>
        (activityFields.has(key) ? activityIsCurrent : positionIsCurrent) && value !== null && value !== undefined
        && !(location.gps_valid === false && ['latitude','longitude','tracker_timestamp',...(location.address_source?[]:['address','address_attribution'])].includes(key))));
      const next = { ...previous, ...present,
        server_received_at:positionIsCurrent?location.server_received_at:previous?.server_received_at??location.server_received_at,
      } as Location;
      if(statusOnly && positionTime===-Infinity)next.status_only=true;
      else if(positionIsCurrent && previous?.status_only)next.status_only=false;
      if (activityIsCurrent && ['state','current_speed','ignition'].some(key => key in present)) {
        next.status_checked_at = location.status_checked_at ?? location.server_received_at;
      }
      // A server current-speed null is authoritative; partial packets without it still preserve speed.
      if (activityIsCurrent && location.current_speed !== undefined) { next.current_speed=location.current_speed; next.speed=location.current_speed; }
      else if (!activityIsCurrent && next.current_speed !== undefined)next.speed=next.current_speed;
      // A server-authored address block is authoritative: null label/time must clear a previous 'Last known'/'Approx.' label,
      // and an explicitly unavailable address must not keep the previous vehicle address.
      if (positionIsCurrent && location.address_source !== undefined) { next.address_label = location.address_label ?? null; next.address_at = location.address_at ?? null; if (location.address_source === 'unavailable') { next.address = location.address ?? null; next.address_attribution = location.address_attribution ?? null; } }
      if (positionIsCurrent && previous && previous.address_source !== 'cell' && previous.address_source !== 'unavailable' && location.gps_valid !== false && !location.address && ((location.latitude != null && location.latitude !== previous.latitude)
        || (location.longitude != null && location.longitude !== previous.longitude))) {
        next.address = null; next.address_attribution = null;
      }
      if (previous && Object.keys(next).every(key => previous[key as keyof Location] === next[key as keyof Location])) return state;
      return { byVehicleId: { ...state.byVehicleId, [id]: next }, updatedAt: positionIsCurrent ? { ...state.updatedAt, [id]: received } : state.updatedAt };
    }),
    clear: () => set({ byVehicleId: {}, updatedAt: {} }),
  }));
}
export const useLiveVehicleStore = createLiveVehicleStore();

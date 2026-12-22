import { describe, expect, it } from 'vitest';
import { createLiveVehicleStore } from './liveVehicleStore';
const base = { latitude: 28, longitude: 76, gps_valid: true };
describe('address labels in the live store', () => {
  it('a later normal GPS address clears the previous "Last known" label', () => {
    const store = createLiveVehicleStore();
    store.getState().upsert('v', { ...base, server_received_at: '2026-10-14T05:00:00Z', address: 'Old road', address_source: 'last_known', address_label: 'Last known location', address_at: '2026-10-14T04:00:00Z' });
    store.getState().upsert('v', { ...base, server_received_at: '2026-10-14T05:01:00Z', address: 'New road', address_source: 'gps', address_label: null, address_at: null });
    expect(store.getState().byVehicleId.v).toMatchObject({ address: 'New road', address_label: null, address_at: null, address_source: 'gps' });
  });
  it('an unavailable address replaces the previous address instead of keeping it', () => {
    const store = createLiveVehicleStore();
    store.getState().upsert('v', { ...base, server_received_at: '2026-10-14T05:00:00Z', address: 'Old road', address_source: 'gps' });
    store.getState().upsert('v', { server_received_at: '2026-10-14T05:01:00Z', gps_valid: false, address: null, address_source: 'unavailable' });
    expect(store.getState().byVehicleId.v.address).toBeNull();
  });
});
import { describe, expect, it } from 'vitest';
import { normalizeLocation, normalizeVehicles } from './normalize';
it('preserves resolved addresses and provider attribution',()=>{
  expect(normalizeLocation({server_received_at:'2026-10-08T15:00:00Z',latitude:28,longitude:76,address:'Rohtak',address_attribution:'Geoapify'}))
    .toMatchObject({address:'Rohtak',address_attribution:'Geoapify'});
});
describe('real REST and realtime boundaries', () => {
  it('accepts PostgreSQL numeric strings and nullable unsupported metrics', () => {
    expect(normalizeVehicles([{ id: 'a', vehicle_number: 'A', active: true, odometer: '123.5' }])[0].odometer).toBe(123.5);
    expect(normalizeLocation({ server_received_at: '2026-09-11T00:00:00Z', speed: '0.00', gps_valid: null })?.speed).toBe(0);
  });
  it('maps camelCase events and rejects malformed coordinates or missing timestamps', () => {
    expect(normalizeLocation({ vehicleId: 'a', serverReceivedAt: '2026-09-11T00:00:00Z', gpsValid: false, batteryPercent: 0 })?.battery_percent).toBe(0);
    expect(normalizeLocation({ latitude: 1, longitude: 1 })).toBeNull();
    expect(normalizeLocation({ latitude: 100, longitude: 1, serverReceivedAt: '2026-09-11T00:00:00Z' })).toBeNull();
  });
});

it('preserves daily metrics and the state transition timestamp from PostgreSQL',()=>{
  expect(normalizeLocation({server_received_at:'2026-10-09T04:00:00Z',today_distance_km:'1.25',today_max_speed:'67',status_since_at:'2026-10-09T03:50:00Z'}))
    .toMatchObject({today_distance_km:1.25,today_max_speed:67,status_since_at:'2026-10-09T03:50:00Z'});
});

it('keeps the relay flag from the vehicle API so Lock can be gated',()=>{
  const base={id:'v',vehicle_number:'HR1',active:true};
  expect(normalizeVehicles([{...base,relay_configured:true}])[0].relay_configured).toBe(true);
  expect(normalizeVehicles([{...base,relay_configured:false}])[0].relay_configured).toBe(false);
  expect(normalizeVehicles([base])[0].relay_configured).toBeUndefined();
});

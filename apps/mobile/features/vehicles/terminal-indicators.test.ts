import { describe, expect, it } from 'vitest';
import { batteryColor, signalIndicator, terminalIndicators, BATTERY_GREEN, INDICATOR_GREY } from './status';
import { normalizeLocation, normalizeVehicles } from './normalize';
import type { Vehicle } from '../../types/models';
const vehicle = (extra: Partial<Vehicle> = {}): Vehicle => ({ id: 'v', vehicle_number: 'HR1', alias: null, vehicle_type: null, odometer: null, active: true, ...extra });
describe('battery indicator', () => {
  it('is green only when charging and online', () => {
    expect(batteryColor(true, false)).toBe(BATTERY_GREEN);
    expect(batteryColor(false, false)).toBe(INDICATOR_GREY);
    expect(batteryColor(null, false)).toBe(INDICATOR_GREY);
    expect(batteryColor(undefined, false)).toBe(INDICATOR_GREY);
    expect(batteryColor(true, true)).toBe(INDICATOR_GREY);
  });
});
describe('signal indicator', () => {
  it('maps gsm 0..4 to bars and colours', () => {
    expect(signalIndicator(0, false)).toEqual({ name: 'signal-cellular-outline', color: INDICATOR_GREY });
    expect(signalIndicator(1, false)).toEqual({ name: 'signal-cellular-1', color: '#e53935' });
    expect(signalIndicator(2, false)).toEqual({ name: 'signal-cellular-2', color: '#fb8c00' });
    expect(signalIndicator(3, false)).toEqual({ name: 'signal-cellular-3', color: '#1ab400' });
    expect(signalIndicator(4, false)).toEqual({ name: 'signal-cellular-3', color: '#1ab400' });
  });
  it('is grey for unknown, invalid or offline', () => {
    for (const value of [null, undefined, 5, -1, 2.5]) expect(signalIndicator(value as never, false).color).toBe(INDICATOR_GREY);
    expect(signalIndicator(4, true).color).toBe(INDICATOR_GREY);
  });
});
describe('terminalIndicators', () => {
  it('uses live status over the list value and goes grey when the server marks the vehicle OFFLINE or unreachable', () => {
    const online = { server_received_at: '2026-10-14T05:00:00Z', state: 'IDLE' as const, status_checked_at: '2026-10-14T05:00:00Z', current_charging: true, current_gsm_signal: 4 };
    expect(terminalIndicators(vehicle(), online)).toMatchObject({ battery: BATTERY_GREEN, signal: { color: '#1ab400' } });
    expect(terminalIndicators(vehicle({ current_charging: false }), { ...online, current_charging: undefined }).battery).toBe(INDICATOR_GREY);
    expect(terminalIndicators(vehicle(), { ...online, state: 'OFFLINE' }).battery).toBe(INDICATOR_GREY);
    expect(terminalIndicators(vehicle(), { ...online, unreachable: true })).toMatchObject({ battery: INDICATOR_GREY, signal: { color: INDICATOR_GREY } });
  });
  it('old records without the new fields are grey, not green', () => {
    expect(terminalIndicators(vehicle(), undefined)).toMatchObject({ battery: INDICATOR_GREY, signal: { name: 'signal', color: INDICATOR_GREY } });
  });
});
describe('API payload boundary', () => {
  it('keeps the status fields from REST and from the socket payload', () => {
    const rest = normalizeLocation({ server_received_at: '2026-10-14T05:00:00Z', current_charging: true, current_voltage_level: 1, current_gsm_signal: 4, unreachable: false });
    expect(rest).toMatchObject({ current_charging: true, current_voltage_level: 1, current_gsm_signal: 4, unreachable: false });
    expect(normalizeLocation({ serverReceivedAt: '2026-10-14T05:00:00Z', gsmSignal: 3 })).toMatchObject({ gsm_signal: 3 });
    expect(normalizeVehicles([{ id: 'v', vehicle_number: 'A', active: true, current_charging: false, current_gsm_signal: 0 }])[0]).toMatchObject({ current_charging: false, current_gsm_signal: 0 });
  });
});

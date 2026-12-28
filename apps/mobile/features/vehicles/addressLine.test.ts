import { describe, expect, it } from 'vitest';
import { addressCaption, addressLine, vehicleAddress } from './addressLine';

it('shows the saved street address even when a live update has no address', () => {
  const saved = { address: 'Rohtak road', server_received_at: '2026-10-14T05:00:00Z' };
  expect(vehicleAddress(saved, { address: null, server_received_at: '2026-10-14T05:01:00Z' })).toBe(saved);
});
describe('addressLine', () => {
  it('is always the plain street address, whatever the source', () => {
    expect(addressLine({ address: 'Rohtak road' })).toBe('Rohtak road');
    expect(addressLine({ address: 'Rohtak road', address_label: 'Last known location', address_at: '2026-10-14T05:00:00Z' })).toBe('Rohtak road');
    expect(addressLine({ address: 'Tower road', address_label: 'Approx. (cell tower)' })).toBe('Tower road');
  });
  it('null when nothing is available', () => { expect(addressLine({ address: null })).toBeNull(); expect(addressLine({ address: '  ' })).toBeNull(); expect(addressLine(undefined)).toBeNull(); });
});
describe('addressCaption', () => {
  it('no caption for a normal GPS address', () => expect(addressCaption({ address: 'Rohtak road' })).toBeNull());
  it('last known location with a short date and time', () => expect(addressCaption({ address: 'Rohtak road', address_label: 'Last known location', address_at: '2026-10-14T05:00:00Z' })).toMatch(/^Last known location · .+/));
  it('cell tower estimate without a time', () => expect(addressCaption({ address: 'Tower road', address_label: 'Approx. (cell tower)', address_at: null })).toBe('Approx. (cell tower)'));
  it('no caption when there is no address', () => expect(addressCaption({ address: null, address_label: 'Last known location' })).toBeNull());
});

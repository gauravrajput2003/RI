import { describe, expect, it } from 'vitest';
import { addressLine } from './addressLine';
describe('addressLine', () => {
  it('plain GPS address', () => expect(addressLine({ address: 'Rohtak road' })).toBe('Rohtak road'));
  it('last known location with time', () => expect(addressLine({ address: 'Rohtak road', address_label: 'Last known location', address_at: '2026-10-14T05:00:00Z' })).toMatch(/^Last known location \(.+\): Rohtak road$/));
  it('cell tower estimate', () => expect(addressLine({ address: 'Tower road', address_label: 'Approx. (cell tower)' })).toBe('Approx. (cell tower): Tower road'));
  it('null when nothing is available', () => { expect(addressLine({ address: null })).toBeNull(); expect(addressLine(undefined)).toBeNull(); });
});
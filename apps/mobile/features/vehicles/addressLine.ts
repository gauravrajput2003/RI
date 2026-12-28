import type { Location } from '../../types/models';
import { hasPosition } from '../map/viewport';

type AddressFields = { address?: string | null; address_label?: string | null; address_at?: string | null; address_attribution?: string | null };
/** The street address only, so the card line looks the same for every source. Null when nothing is available. */
export function addressLine(location?: AddressFields | null): string | null {
  return location?.address?.trim() || null;
}

export function vehicleAddress(saved?: Location | null, live?: Location): AddressFields | null {
  const candidates = [saved, live];
  const address = candidates.find(point => addressLine(point));
  if (address) return address;

  for (const point of candidates) {
    if (!point || point.gps_valid === false || !hasPosition(point)) continue;
    if (Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180 || (point.latitude === 0 && point.longitude === 0)) continue;
    return { address: `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`, address_label: 'Last known location' };
  }
  return null;
}
/** Small muted caption shown under the address for fallbacks: "Last known location · 22 Dec, 11:44 PM" / "Approx. (cell tower)". */
export function addressCaption(location?: AddressFields | null): string | null {
  if (!location?.address?.trim() || !location.address_label) return null;
  const time = location.address_at ? new Date(location.address_at) : null;
  const when = time && Number.isFinite(time.getTime()) ? time.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '';
  return when ? `${location.address_label} · ${when}` : location.address_label;
}

type AddressFields = { address?: string | null; address_label?: string | null; address_at?: string | null };
/** The street address only, so the card line looks the same for every source. Null when nothing is available. */
export function addressLine(location?: AddressFields | null): string | null {
  return location?.address?.trim() || null;
}
/** Small muted caption shown under the address for fallbacks: "Last known location · 22 Dec, 11:44 PM" / "Approx. (cell tower)". */
export function addressCaption(location?: AddressFields | null): string | null {
  if (!location?.address?.trim() || !location.address_label) return null;
  const time = location.address_at ? new Date(location.address_at) : null;
  const when = time && Number.isFinite(time.getTime()) ? time.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '';
  return when ? `${location.address_label} · ${when}` : location.address_label;
}
/** Address text for a card: plain, or labelled ("Last known location (time): ...", "Approx. (cell tower): ..."). Null when nothing is available. */
export function addressLine(location?: { address?: string | null; address_label?: string | null; address_at?: string | null } | null): string | null {
  const address = location?.address?.trim();
  if (!address) return null;
  if (!location?.address_label) return address;
  const time = location.address_at ? new Date(location.address_at) : null;
  const when = time && Number.isFinite(time.getTime()) ? ` (${time.toLocaleString()})` : '';
  return `${location.address_label}${when}: ${address}`;
}
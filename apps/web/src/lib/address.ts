/** Address text for a vehicle: plain, or labelled ("Last known location (time): ...", "Approx. (cell tower): ..."). */
export function addressText(vehicle:{address?:string|null;address_label?:string|null;address_at?:string|null}):string {
  const address=vehicle.address?.trim();
  if(!address)return 'Address unavailable';
  if(!vehicle.address_label)return address;
  const time=vehicle.address_at?new Date(vehicle.address_at):null;
  const when=time&&Number.isFinite(time.getTime())?` (${time.toLocaleString()})`:'';
  return `${vehicle.address_label}${when}: ${address}`;
}
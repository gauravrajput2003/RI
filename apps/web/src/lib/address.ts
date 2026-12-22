type AddressFields={address?:string|null;address_label?:string|null;address_at?:string|null};
/** The street address only, or "Address unavailable". The fallback label is shown separately by addressCaption. */
export function addressText(vehicle:AddressFields):string {
  return vehicle.address?.trim()||'Address unavailable';
}
/** Small caption for fallbacks: "Last known location · 22 Dec, 11:44 PM" / "Approx. (cell tower)". */
export function addressCaption(vehicle:AddressFields):string|null {
  if(!vehicle.address?.trim()||!vehicle.address_label)return null;
  const time=vehicle.address_at?new Date(vehicle.address_at):null;
  const when=time&&Number.isFinite(time.getTime())?time.toLocaleString('en-GB',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true}):'';
  return when?`${vehicle.address_label} · ${when}`:vehicle.address_label;
}
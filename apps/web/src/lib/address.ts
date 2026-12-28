type AddressFields={address?:string|null;address_label?:string|null;address_at?:string|null;latitude?:number|null;longitude?:number|null;gps_valid?:boolean|null};
/** Prefer the saved address and show the GPS position when a street name is missing. */
export function addressText(vehicle:AddressFields):string {
  const address=vehicle.address?.trim();
  if(address)return address;
  const {latitude,longitude,gps_valid}=vehicle;
  if(gps_valid!==false&&typeof latitude==='number'&&typeof longitude==='number'&&
    Math.abs(latitude)<=90&&Math.abs(longitude)<=180&&(latitude!==0||longitude!==0)){
    return `Last known location · ${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
  }
  return 'Address unavailable';
}
/** Small caption for fallbacks: "Last known location · 22 Dec, 11:44 PM" / "Approx. (cell tower)". */
export function addressCaption(vehicle:AddressFields):string|null {
  if(!vehicle.address?.trim()||!vehicle.address_label)return null;
  const time=vehicle.address_at?new Date(vehicle.address_at):null;
  const when=time&&Number.isFinite(time.getTime())?time.toLocaleString('en-GB',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true}):'';
  return when?`${vehicle.address_label} · ${when}`:vehicle.address_label;
}

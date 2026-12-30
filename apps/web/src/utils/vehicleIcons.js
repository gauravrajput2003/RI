import {STATUS_COLORS,getVehicleStatus,getVehicleSvg,ICON_SIZE,normalizeType} from '../../../../packages/shared-utils/src/vehicleIcons';
import {getMotorcycleSvg} from '../../../../packages/shared-utils/src/motorcycle-marker';
export {STATUS_COLORS,getVehicleStatus,getVehicleSvg};

const WEB_MOTORCYCLE_ICON_SIZE = [66,88];

export function normalizeVehicleHeading(heading) {
  const numericHeading=Number(heading);
  return Number.isFinite(numericHeading)?((numericHeading%360)+360)%360:0;
}

export function getVehicleIcon(L,type,status,heading=0) {
  const kind=normalizeType(type);
  const motorcycle=kind==='bike';
  const size=motorcycle?WEB_MOTORCYCLE_ICON_SIZE:ICON_SIZE[kind];
  const svg=motorcycle?getMotorcycleSvg(getVehicleStatus({state:status})):getVehicleSvg(kind,status);
  const angle=normalizeVehicleHeading(heading);
  return L.divIcon({className:'',iconSize:size,iconAnchor:[size[0]/2,size[1]/2],
    html:`<div style="width:100%;height:100%;transform:rotate(${angle}deg);transform-origin:50% 50%;">${svg}</div>`});
}

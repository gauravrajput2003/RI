import type { IconStatus } from './vehicleIcons.js';
import { motorcyclePaintImages } from './motorcycle-png';

export const motorcycleIconSize = [39, 52] as const;

export const motorcyclePaintColors: Record<IconStatus, string> = {
  running: '#16A34A',
  stopped: '#DC2626',
  idle: '#EAB308',
  unreachable: '#2563EB',
  unknown: '#64748B',
};

export function getMotorcycleSvg(status: IconStatus) {
  return motorcycleSvgs[status] ?? motorcycleSvgs.unknown;
}

function wrapMotorcycle(status: IconStatus) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 1086 1448" data-paint="${motorcyclePaintColors[status]}" style="filter:drop-shadow(0 0 1px white) drop-shadow(0 1px 1px #0008)"><image width="1086" height="1448" href="${motorcyclePaintImages[status]}"/></svg>`;
}

export const motorcycleSvgs = {
  running: wrapMotorcycle('running'),
  stopped: wrapMotorcycle('stopped'),
  idle: wrapMotorcycle('idle'),
  unreachable: wrapMotorcycle('unreachable'),
  unknown: wrapMotorcycle('unknown'),
};

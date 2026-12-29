import {dateTime, isStaleGpsFix} from '../../lib/format';
import type {FleetVehicle} from '../../types';

export function LastKnownLocationNote({vehicle, now}: {
  vehicle: Pick<FleetVehicle, 'latitude' | 'longitude' | 'tracker_timestamp'>;
  now: number;
}) {
  const {latitude, longitude, tracker_timestamp: gpsTime} = vehicle;
  if (latitude == null || longitude == null || !gpsTime) return null;
  if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) || (latitude === 0 && longitude === 0)) return null;

  const gpsAt = Date.parse(gpsTime);
  if (!isStaleGpsFix(gpsAt, now)) return null;

  return <p className="last-known-location-note" role="note">
    <strong>Last known location</strong>
    {' · GPS '}
    <time dateTime={gpsTime}>{dateTime(gpsTime)}</time>
  </p>;
}

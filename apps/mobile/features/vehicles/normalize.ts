import { z } from 'zod';
import type { Location, Vehicle } from '../../types/models';

const timestamp = z.string().refine(value => Number.isFinite(Date.parse(value)));
const numeric = z.union([z.number().finite(), z.string().regex(/^-?\d+(\.\d+)?$/).transform(Number)]);
const nullableNumber = numeric.nullable().optional();
const activity = { current_charging:z.boolean().nullable().optional(), current_voltage_level:nullableNumber, current_gsm_signal:nullableNumber, current_gps_on:z.boolean().nullable().optional(), status_reported_at:timestamp.nullable().optional(), current_speed:nullableNumber, state: z.enum(['ONLINE','OFFLINE','MOVING','IDLE','STOPPED']).optional(), last_seen_at: timestamp.nullable().optional(), last_gps_at:timestamp.nullable().optional(),gps_stale:z.boolean().optional(),status_checked_at: timestamp.optional(), status_since_at: timestamp.nullable().optional(), offline_at: timestamp.nullable().optional(), unreachable: z.boolean().optional() };
const locationSchema = z.object({
  ...activity,
  vehicle_id: z.string().optional(), status_only:z.boolean().optional(), tracker_timestamp: timestamp.nullable().optional(),
  server_received_at: timestamp, latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  speed: nullableNumber, course: nullableNumber, ignition: z.boolean().nullable().optional(),
  satellites: nullableNumber, gps_valid: z.boolean().nullable().optional(), battery_percent: nullableNumber,
  gsm_signal: nullableNumber,today_distance_km:nullableNumber,today_max_speed:nullableNumber,
  address_source:z.enum(['gps','last_known','cell','unavailable']).optional(),address_label:z.string().nullable().optional(),address_at:z.string().nullable().optional(),tower_status:z.string().optional(),address:z.string().nullable().optional(),address_attribution:z.string().nullable().optional(),
});
export function normalizeLocation(input: unknown): Location | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const mapped = { ...raw };
  for (const [camel, snake] of Object.entries({ vehicleId:'vehicle_id', trackerTimestamp:'tracker_timestamp', serverReceivedAt:'server_received_at', gpsValid:'gps_valid', batteryPercent:'battery_percent', gsmSignal:'gsm_signal' })) {
    if (raw[camel] !== undefined) mapped[snake] = raw[camel];
  }
  const parsed = locationSchema.safeParse(mapped);
  return parsed.success ? parsed.data as Location : null;
}
export const vehicleSchema = z.object({
  parking_enabled:z.boolean().optional(),
  ...activity,
  id: z.string(), vehicle_number: z.string(), alias: z.string().nullable().default(null),
  vehicle_type: z.string().nullable().default(null), odometer: numeric.nullable().default(null),
  active: z.boolean(), protocol: z.string().optional(),
  remark:z.string().nullable().optional(),mileage:nullableNumber,overspeed_limit:nullableNumber,
  billing_start:z.string().nullable().optional(),billing_due:z.string().nullable().optional(),relay_configured:z.boolean().nullable().optional(),
});
export function normalizeVehicles(input: unknown): Vehicle[] {
  return z.array(vehicleSchema).parse(input);
}
export function normalizeHistory(input: unknown): Location[] {
  if (!Array.isArray(input)) return [];
  return input.map(normalizeLocation).filter((loc): loc is Location => loc !== null);
}

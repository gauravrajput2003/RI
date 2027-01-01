import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {parseRelayModels} from '@fleet/shared-types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(3000),
  // Interface to listen on. Empty = all interfaces (local development, phones on the LAN). Use 127.0.0.1 behind Nginx so port 3000 is not reachable from outside.
  API_HOST: z.string().trim().default(''),
  PORT: z.coerce.number().int().positive().optional(),
  DATABASE_URL: z.string().url(),
  ACCOUNT_PASSWORD_ENCRYPTION_KEY: z.preprocess(value=>value===''?undefined:value,z.string().regex(/^[0-9a-fA-F]{64}$/).optional()),
  JWT_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  INTERNAL_TRACKER_SECRET: z.string().min(32),
  GT06_RELAY_MODELS:z.string().default('{}'),
  OFFLINE_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(600),
  PARKING_GPS_MAX_AGE_SECONDS:z.coerce.number().int().min(30).max(600).default(120),
  PARKING_CONSECUTIVE_READINGS:z.coerce.number().int().min(2).max(10).default(3),
  PARKING_HYSTERESIS_METERS:z.coerce.number().min(2).max(10).default(5),
  NO_SIGNAL_TIMEOUT_MINUTES: z.coerce.number().int().positive().default(30),
  PACKET_UNREACHABLE_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(600),
  EXPECTED_PACKET_INTERVAL_SECONDS: z.coerce.number().int().positive().default(10),
  MOVEMENT_THRESHOLD_KPH: z.coerce.number().nonnegative().default(5),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  // Number of reverse proxies in front of the API (Nginx = 1). 0 = none. Needed so rate limits use the real client IP.
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  GEOAPIFY_API_KEY: z.string().trim().default(''),
  // auto: GPS fix -> last known valid fix -> cell tower. gps / cell keep their previous behaviour.
  ADDRESS_SOURCE: z.enum(['auto','gps','cell']).default('auto'),
  // At most one GPS reverse-geocode provider request per vehicle per this many seconds.
  ADDRESS_LOOKUP_MIN_INTERVAL_SECONDS: z.coerce.number().int().min(0).default(60),
  OPENCELLID_API_KEY: z.string().trim().default(''),
  // Only configure after confirming the installed GT06 hardware's radio.
  GT06_CELL_RADIO: z.enum(['','GSM','UMTS','LTE']).default(''),
});

export const env = schema.parse(process.env);
export const relayModels=parseRelayModels(env.GT06_RELAY_MODELS);

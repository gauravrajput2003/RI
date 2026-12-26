import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {parseRelayModels} from '@fleet/shared-types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

export const env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  TCP_PORT: z.coerce.number().int().positive().default(5001),
  DATABASE_URL: z.string().url(),
  INTERNAL_API_URL: z.string().url().default('http://localhost:3000/internal/v1/telemetry/location'),
  INTERNAL_TRACKER_SECRET: z.string().min(32),
  TRACKER_SOCKET_TIMEOUT_MS: z.coerce.number().positive().default(300000),
  // Off by default (GT06 spec: no reply to 0x12 location packets). Turn on only for firmware that keeps resending/batching locations until it gets an answer.
  GT06_ACK_LOCATION: z.string().default('false').transform(value=>value.trim().toLowerCase()==='true'),
  GT06_RELAY_MODELS: z.string().default('{}'),
  MOVEMENT_THRESHOLD_KPH: z.coerce.number().nonnegative().default(5),
}).parse(process.env);
export const relayModels=parseRelayModels(env.GT06_RELAY_MODELS);


import { beforeAll, expect, it, vi } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import type { AuthRequest } from './auth.js';

const secret = 'rate-limit-test-refresh-secret-with-32-characters';
const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../db/pool.js', () => ({ query: db.query, pool: { query: db.query } }));
vi.mock('../routes/api.js', () => ({ api: express.Router() }));
vi.mock('../realtime/internal-telemetry-route.js', () => ({
  internalTelemetry: express.Router().use((_req, res) => res.sendStatus(202)),
}));
let createRateLimits: typeof import('./rate-limits.js').createRateLimits;

beforeAll(async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.JWT_SECRET = secret;
  process.env.JWT_REFRESH_SECRET = secret;
  process.env.INTERNAL_TRACKER_SECRET = secret;
  ({ createRateLimits } = await import('./rate-limits.js'));
});

it('counts failed sign-ins without charging refresh or successful sign-ins to the login limit', async () => {
  const app = express().use(express.json());
  const limits = createRateLimits();
  app.post('/login', limits.loginIpRateLimit, limits.loginRateLimit, (req, res) => res.sendStatus(req.body.valid ? 200 : 401));
  app.post('/refresh', limits.refreshRateLimit, (_req, res) => res.sendStatus(200));
  for (let i = 0; i < 25; i++) await request(app).post('/login').send({ valid: true }).expect(200);
  for (let i = 0; i < 20; i++) await request(app).post('/login').send({ identifier: 'driver@example.com' }).expect(401);
  const result = await request(app).post('/login').send({ email: 'Driver@Example.com' }).expect(429);
  expect(result.headers['retry-after']).toBeDefined();
  expect(result.body.error.code).toBe('RATE_LIMITED');
  await request(app).post('/login').send({ identifier: 'another-driver', valid: true }).expect(200);
  for (let i = 0; i < 80; i++) await request(app).post('/login').send({ identifier: `other-${i}` }).expect(401);
  await request(app).post('/login').send({ identifier: 'more-traffic' }).expect(429);
  await request(app).post('/refresh').send({ refreshToken: jwt.sign({ id: 'a' }, secret) }).expect(200);
});

it('isolates authenticated accounts behind the same proxy and keeps session reads available', async () => {
  const app = express();
  const limits = createRateLimits();
  // Simulate the verified account that authentication sets before limiting.
  app.use((req: AuthRequest, _res, next) => {
    req.user = { id: req.header('x-test-account') ?? 'a', role: 'CLIENT' };
    next();
  });
  app.get('/permissions', limits.sessionReadRateLimit, (_req, res) => res.sendStatus(200));
  app.use(limits.apiRateLimit);
  app.get('/history', limits.historyRateLimit, (_req, res) => res.sendStatus(200));
  app.get('/vehicles', (_req, res) => res.sendStatus(200));
  for (let i = 0; i < 30; i++) await request(app).get('/history').expect(200);
  await request(app).get('/history').expect(429);
  await request(app).get('/history').set('x-test-account', 'b').expect(200);
  for (let i = 0; i < 269; i++) await request(app).get('/vehicles').expect(200);
  await request(app).get('/vehicles').expect(429);
  await request(app).get('/vehicles').set('x-test-account', 'b').expect(200);
  await request(app).get('/permissions').expect(200);
});

it('isolates valid refresh identities and puts unverified tokens in the same IP bucket', async () => {
  const app = express().use(express.json());
  app.post('/refresh', createRateLimits().refreshRateLimit, (_req, res) => res.sendStatus(200));
  const call = (token: string) => request(app).post('/refresh').send({ refreshToken: token });
  const signed = (id: string) => jwt.sign({ id }, secret);
  for (let i = 0; i < 20; i++) {
    await call(signed('a')).expect(200);
    await call(jwt.sign({ id: `forged-${i}` }, 'fixture-wrong-key')).expect(200);
  }
  await call(signed('a')).expect(429);
  await call('invalid').expect(429);
  await call(signed('b')).expect(200);
});

it('returns a server error for an authentication database outage and keeps health and telemetry separate', async () => {
  const { authenticate } = await import('./auth.js');
  const { errorHandler } = await import('../lib/errors.js');
  const app = express();
  app.get('/private', authenticate, (_req, res) => res.sendStatus(200));
  app.use(errorHandler);
  db.query.mockRejectedValueOnce(new Error('Database unavailable'));
  await request(app).get('/private').set('Authorization', `Bearer ${jwt.sign({ id: 'a', sid: 'session' }, secret)}`).expect(500);
  await request(app).get('/private').set('Authorization', 'Bearer invalid').expect(401);
  const productionApp = (await import('../app.js')).app;
  await request(productionApp).post('/internal/v1/telemetry/location').expect(202);
  await request(productionApp).get('/health/live').expect(200);
});

import rateLimit, { type Options, type Store } from 'express-rate-limit';
import type { AuthRequest } from './auth.js';
import { refreshTokenUserId } from '../modules/auth/service.js';

type Kind = 'login' | 'refresh' | 'public' | 'auth' | 'api' | 'session-read' | 'history';
const ipKey = (req:AuthRequest) => `ip:${req.ip ?? req.socket.remoteAddress ?? 'unknown'}`;
const accountKey = (req:AuthRequest) => req.user ? `user:${req.user.id}` : ipKey(req);
function refreshKey(req:AuthRequest){
  const token = req.body?.refreshToken;
  const id = typeof token === 'string' ? refreshTokenUserId(token) : null;
  return id ? `user:${id}` : ipKey(req);
}
/** One limiter family. Inject a fresh store per kind when deploying distributed instances. */
export function createRateLimits(storeFor?: (kind: Kind) => Store) {
  const make = (kind: Kind, windowMs: number, max: number, options?: Partial<Options>) => rateLimit({
    windowMs, max, store: storeFor?.(kind), standardHeaders: true, legacyHeaders: false, ...options,
    message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests; try again later' } },
  });
  return {
    loginRateLimit: make('login', 15 * 60_000, 20, {
      skipSuccessfulRequests: true,
      requestWasSuccessful: (_req, res) => res.statusCode !== 400 && res.statusCode !== 401,
    }),
    refreshRateLimit: make('refresh', 60_000, 20, { keyGenerator: refreshKey }),
    publicRateLimit: make('public', 60_000, 300),
    authRateLimit: make('auth', 15 * 60_000, 20, { keyGenerator: accountKey }),
    apiRateLimit: make('api', 60_000, 300, { keyGenerator: accountKey }),
    sessionReadRateLimit: make('session-read', 60_000, 60, { keyGenerator: accountKey }),
    historyRateLimit: make('history', 60_000, 30, { keyGenerator: accountKey }),
  };
}
export const { loginRateLimit, refreshRateLimit, publicRateLimit, authRateLimit, apiRateLimit, sessionReadRateLimit, historyRateLimit } = createRateLimits();

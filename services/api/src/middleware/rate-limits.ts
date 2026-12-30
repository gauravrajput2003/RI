import rateLimit, { type Options, type Store } from 'express-rate-limit';
import type { Response } from 'express';
import type { AuthRequest } from './auth.js';
import { refreshTokenUserId } from '../modules/auth/service.js';

type Kind = 'login-ip' | 'login' | 'refresh' | 'public' | 'auth' | 'api' | 'session-read' | 'history';
const ipKey = (req:AuthRequest) => `ip:${req.ip ?? req.socket.remoteAddress ?? 'unknown'}`;
const accountKey = (req:AuthRequest) => req.user ? `user:${req.user.id}` : ipKey(req);
const didNotRejectCredentials = (_req:AuthRequest, res:Response) => res.statusCode !== 400 && res.statusCode !== 401;
// 409 (device limit) is not a credential guess, so only 400/401 count toward the login limit.
function loginKey(req:AuthRequest) {
  const identifier = req.body?.identifier ?? req.body?.email;
  const normalized = typeof identifier === 'string' ? identifier.trim().toLowerCase() : '';
  return JSON.stringify([ipKey(req), normalized.length <= 254 ? normalized : '']);
}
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
    loginIpRateLimit: make('login-ip', 15 * 60_000, 100, {
      skipSuccessfulRequests: true,
      requestWasSuccessful: didNotRejectCredentials,
    }),
    loginRateLimit: make('login', 15 * 60_000, 20, {
      keyGenerator: loginKey,
      skipSuccessfulRequests: true,
      requestWasSuccessful: didNotRejectCredentials,
    }),
    refreshRateLimit: make('refresh', 60_000, 20, { keyGenerator: refreshKey }),
    publicRateLimit: make('public', 60_000, 300),
    authRateLimit: make('auth', 15 * 60_000, 20, { keyGenerator: accountKey }),
    apiRateLimit: make('api', 60_000, 300, { keyGenerator: accountKey }),
    sessionReadRateLimit: make('session-read', 60_000, 60, { keyGenerator: accountKey }),
    historyRateLimit: make('history', 60_000, 30, { keyGenerator: accountKey }),
  };
}
export const { loginIpRateLimit, loginRateLimit, refreshRateLimit, publicRateLimit, authRateLimit, apiRateLimit, sessionReadRateLimit, historyRateLimit } = createRateLimits();

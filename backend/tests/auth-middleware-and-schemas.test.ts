import express, { Request, Response } from 'express';
import { SignJWT } from 'jose';
import request from 'supertest';
import { describe, it, expect, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { AppError } from '../src/errors/AppError.js';
import { requireAuth } from '../src/middleware/auth.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import {
  DEFAULT_API_RATE_LIMIT,
  DEFAULT_AUTH_RATE_LIMIT,
  createRateLimiter,
} from '../src/middleware/rateLimit.js';
import { validate } from '../src/middleware/validate.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  updateProfileSchema,
} from '../src/modules/auth/auth.schema.js';
import * as jwtUtils from '../src/utils/jwt.js';
import { signAccessToken } from '../src/utils/jwt.js';

function createAuthTestApp() {
  const testApp = express();
  testApp.use(express.json());

  const protectedHandler = vi.fn((req: Request, res: Response) => {
    res.status(200).json({ user: req.user });
  });

  testApp.get('/private', requireAuth, protectedHandler);
  testApp.post('/register', validate({ body: registerSchema }), (req: Request, res: Response) => {
    res.status(200).json({ body: req.body });
  });

  testApp.use(errorHandler);
  return { testApp, protectedHandler };
}

describe('requireAuth middleware', () => {
  it('returns 401 when Authorization header is missing', async () => {
    const { testApp, protectedHandler } = createAuthTestApp();

    const res = await request(testApp).get('/private');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(protectedHandler).not.toHaveBeenCalled();
  });

  it.each([
    '',
    '   ',
    'Basic dXNlcjpwYXNz',
    'Token some-token',
    'Bearer',
    'Bearer ',
    'Bearer   ',
    'Bearer part1 part2',
    'Bearer  double-space-token',
    'raw-jwt-without-scheme',
    'bearer lowercase-scheme',
  ])('returns 401 for malformed Authorization header: %j', async (header) => {
    const { testApp, protectedHandler } = createAuthTestApp();

    const res = await request(testApp).get('/private').set('Authorization', header);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(protectedHandler).not.toHaveBeenCalled();
  });

  it('returns 401 INVALID_TOKEN for tampered or malformed JWT tokens', async () => {
    const { testApp, protectedHandler } = createAuthTestApp();

    const res = await request(testApp)
      .get('/private')
      .set('Authorization', 'Bearer not.a.valid.jwt');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
    expect(protectedHandler).not.toHaveBeenCalled();
  });

  it('returns 401 INVALID_TOKEN for tokens signed with a different secret', async () => {
    const { testApp, protectedHandler } = createAuthTestApp();
    const wrongSecret = new TextEncoder().encode('another-secret-with-at-least-32-characters');
    const token = await new SignJWT({ email: 'user@spendwise.local' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('550e8400-e29b-41d4-a716-446655440000')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(wrongSecret);

    const res = await request(testApp)
      .get('/private')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
    expect(protectedHandler).not.toHaveBeenCalled();
  });

  it('returns 401 TOKEN_EXPIRED for expired JWT tokens', async () => {
    const { testApp, protectedHandler } = createAuthTestApp();
    const secretKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
    const expiredToken = await new SignJWT({ email: 'user@spendwise.local' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('550e8400-e29b-41d4-a716-446655440000')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(secretKey);

    const res = await request(testApp)
      .get('/private')
      .set('Authorization', `Bearer ${expiredToken}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    expect(protectedHandler).not.toHaveBeenCalled();
  });

  it('returns 401 INVALID_TOKEN when token is missing required sub or email claims', async () => {
    const { testApp, protectedHandler } = createAuthTestApp();
    const secretKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
    const missingEmail = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('550e8400-e29b-41d4-a716-446655440000')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(secretKey);

    const res = await request(testApp)
      .get('/private')
      .set('Authorization', `Bearer ${missingEmail}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
    expect(protectedHandler).not.toHaveBeenCalled();
  });

  it('attaches exact { id, email } to req.user for valid Bearer tokens', async () => {
    const { testApp, protectedHandler } = createAuthTestApp();
    const identity = {
      sub: '550e8400-e29b-41d4-a716-446655440000',
      email: 'alice@spendwise.local',
    };
    const token = await signAccessToken(identity);

    const res = await request(testApp)
      .get('/private')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(protectedHandler).toHaveBeenCalledTimes(1);
    expect(res.body).toEqual({
      user: {
        id: identity.sub,
        email: identity.email,
      },
    });
    expect(Object.keys(res.body.user).sort()).toEqual(['email', 'id']);
  });

  it('preserves AppError instances thrown by verifyAccessToken', async () => {
    const { testApp } = createAuthTestApp();
    const spy = vi
      .spyOn(jwtUtils, 'verifyAccessToken')
      .mockRejectedValueOnce(new AppError(403, 'TOKEN_REVOKED', 'Token has been revoked'));

    try {
      const res = await request(testApp)
        .get('/private')
        .set('Authorization', 'Bearer some-token');

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('TOKEN_REVOKED');
      expect(res.body.error.message).toBe('Token has been revoked');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('rateLimit middleware', () => {
  it('configures auth rate limits stricter than general API rate limits', () => {
    expect(DEFAULT_AUTH_RATE_LIMIT.max).toBeLessThan(DEFAULT_API_RATE_LIMIT.max);
    expect(DEFAULT_AUTH_RATE_LIMIT.windowMs).toBeGreaterThan(0);
  });

  it('bypasses rate limiting by default in test mode', async () => {
    const testApp = express();
    testApp.get('/limited', createRateLimiter({ windowMs: 60_000, max: 1 }), (_req, res) => {
      res.status(200).json({ ok: true });
    });
    testApp.use(errorHandler);

    const res1 = await request(testApp).get('/limited');
    const res2 = await request(testApp).get('/limited');

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
  });

  it('enforces limit when enabled and resets after windowMs elapses', async () => {
    let currentTime = 1_000_000;
    const testApp = express();
    testApp.get(
      '/limited',
      createRateLimiter({
        windowMs: 60_000,
        max: 2,
        enabled: true,
        now: () => currentTime,
      }),
      (_req, res) => {
        res.status(200).json({ ok: true });
      },
    );
    testApp.use(errorHandler);

    const first = await request(testApp).get('/limited');
    expect(first.status).toBe(200);
    expect(first.headers['x-ratelimit-limit']).toBe('2');
    expect(first.headers['x-ratelimit-remaining']).toBe('1');

    const second = await request(testApp).get('/limited');
    expect(second.status).toBe(200);
    expect(second.headers['x-ratelimit-remaining']).toBe('0');

    const blocked = await request(testApp).get('/limited');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    currentTime += 60_001;
    const afterReset = await request(testApp).get('/limited');
    expect(afterReset.status).toBe(200);
    expect(afterReset.headers['x-ratelimit-remaining']).toBe('1');
  });

  it('isolates rate-limit buckets per client key and respects skip', async () => {
    const testApp = express();
    testApp.get(
      '/limited',
      createRateLimiter({
        windowMs: 60_000,
        max: 1,
        enabled: true,
        keyGenerator: (req) => String(req.headers['x-client-id'] || 'default'),
        skip: (req) => req.headers['x-skip'] === 'true',
      }),
      (_req, res) => {
        res.status(200).json({ ok: true });
      },
    );
    testApp.use(errorHandler);

    expect((await request(testApp).get('/limited').set('x-client-id', 'a')).status).toBe(200);
    expect((await request(testApp).get('/limited').set('x-client-id', 'a')).status).toBe(429);
    expect((await request(testApp).get('/limited').set('x-client-id', 'b')).status).toBe(200);
    expect(
      (await request(testApp).get('/limited').set('x-client-id', 'a').set('x-skip', 'true')).status,
    ).toBe(200);
  });

  it('validates configuration bounds eagerly', () => {
    expect(() => createRateLimiter({ windowMs: 0, max: 10 })).toThrow();
    expect(() => createRateLimiter({ windowMs: 1000, max: -1 })).toThrow();
    expect(() => createRateLimiter({ windowMs: 1000, max: 10, maxEntries: 0 })).toThrow();
  });

  it('falls back safely when req.ip and req.socket are undefined', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 1, enabled: true });
    const req = {} as Request;
    const res = { setHeader: vi.fn() } as unknown as Response;
    const next = vi.fn();

    expect(() => limiter(req, res, next)).not.toThrow();
    expect(next).toHaveBeenCalledWith();
  });

  it('evicts the oldest bucket when maxEntries is reached', () => {
    const limiter = createRateLimiter({
      windowMs: 60_000,
      max: 1,
      maxEntries: 2,
      enabled: true,
      keyGenerator: (req) => String(req.headers['x-client-id']),
    });
    const res = { setHeader: vi.fn() } as unknown as Response;

    const callFor = (id: string) => {
      const next = vi.fn();
      limiter({ headers: { 'x-client-id': id } } as unknown as Request, res, next);
      return next;
    };

    expect(callFor('a')).toHaveBeenCalledWith();
    expect(callFor('b')).toHaveBeenCalledWith();
    // Adding 'c' exceeds maxEntries (2), evicting oldest ('a')
    expect(callFor('c')).toHaveBeenCalledWith();
    // 'a' was evicted so it gets a fresh bucket instead of 429
    expect(callFor('a')).toHaveBeenCalledWith();
    // 'a' is now tracked again and hits the limit
    const blocked = callFor('a');
    expect(blocked.mock.calls[0]?.[0]).toBeInstanceOf(AppError);
    expect((blocked.mock.calls[0]?.[0] as AppError).statusCode).toBe(429);
  });
});

describe('auth Zod validation schemas', () => {
  describe('registerSchema', () => {
    it('trims and lowercases email, trims name, uppercases currency, and defaults currency to USD', () => {
      const parsed = registerSchema.parse({
        name: '  Alice Example  ',
        email: '  Alice.Example@SpendWise.COM  ',
        password: 'StrongPassword1',
      });

      expect(parsed).toEqual({
        name: 'Alice Example',
        email: 'alice.example@spendwise.com',
        password: 'StrongPassword1',
        currency: 'USD',
      });

      const withCurrency = registerSchema.parse({
        name: 'Alice',
        email: 'alice@spendwise.com',
        password: 'StrongPassword1',
        currency: ' eur ',
      });
      expect(withCurrency.currency).toBe('EUR');
    });

    it('rejects invalid email, empty name, invalid currency, and weak passwords', () => {
      expect(
        registerSchema.safeParse({ name: 'Alice', email: 'not-an-email', password: 'StrongPassword1' })
          .success,
      ).toBe(false);
      expect(
        registerSchema.safeParse({ name: '   ', email: 'alice@spendwise.com', password: 'StrongPassword1' })
          .success,
      ).toBe(false);
      expect(
        registerSchema.safeParse({
          name: 'Alice',
          email: 'alice@spendwise.com',
          password: 'StrongPassword1',
          currency: 'US',
        }).success,
      ).toBe(false);

      const weakPasswords = [
        'Short1',
        'alllowercase1',
        'ALLUPPERCASE1',
        'NoDigitsHere',
        'A1a'.repeat(50),
      ];
      for (const password of weakPasswords) {
        expect(
          registerSchema.safeParse({ name: 'Alice', email: 'alice@spendwise.com', password }).success,
        ).toBe(false);
      }
    });

    it('integrates with validate middleware returning 400 on invalid registration payload', async () => {
      const { testApp } = createAuthTestApp();

      const badRes = await request(testApp)
        .post('/register')
        .send({ name: '', email: 'invalid', password: 'weak' });
      expect(badRes.status).toBe(400);
      expect(badRes.body.error.code).toBe('VALIDATION_ERROR');

      const goodRes = await request(testApp)
        .post('/register')
        .send({ name: 'Bob', email: '  BOB@Example.COM ', password: 'StrongPassword1' });
      expect(goodRes.status).toBe(200);
      expect(goodRes.body.body.email).toBe('bob@example.com');
    });
  });

  describe('loginSchema', () => {
    it('trims and lowercases email and allows non-empty password without strength check', () => {
      const parsed = loginSchema.parse({
        email: '  USER@Example.COM ',
        password: 'legacy-password',
      });

      expect(parsed).toEqual({
        email: 'user@example.com',
        password: 'legacy-password',
      });
    });

    it('rejects invalid email or empty password', () => {
      expect(loginSchema.safeParse({ email: 'bad', password: 'secret' }).success).toBe(false);
      expect(loginSchema.safeParse({ email: 'user@example.com', password: '' }).success).toBe(false);
    });
  });

  describe('forgotPasswordSchema', () => {
    it('trims and lowercases valid email and rejects invalid email', () => {
      expect(forgotPasswordSchema.parse({ email: '  Reset@Example.COM ' })).toEqual({
        email: 'reset@example.com',
      });
      expect(forgotPasswordSchema.safeParse({ email: 'not-email' }).success).toBe(false);
    });
  });

  describe('resetPasswordSchema', () => {
    it('trims valid token and accepts strong password', () => {
      expect(
        resetPasswordSchema.parse({ token: '  abc123token  ', password: 'NewStrongPassword1' }),
      ).toEqual({
        token: 'abc123token',
        password: 'NewStrongPassword1',
      });
    });

    it('rejects empty token or weak password', () => {
      expect(
        resetPasswordSchema.safeParse({ token: '   ', password: 'NewStrongPassword1' }).success,
      ).toBe(false);
      expect(resetPasswordSchema.safeParse({ token: 'abc123', password: 'weak' }).success).toBe(
        false,
      );
    });
  });

  describe('updateProfileSchema', () => {
    it('accepts name only, currency only, or both, and strips unknown fields', () => {
      expect(updateProfileSchema.parse({ name: '  Updated Name  ' })).toEqual({
        name: 'Updated Name',
      });
      expect(updateProfileSchema.parse({ currency: 'gbp' })).toEqual({ currency: 'GBP' });
      expect(
        updateProfileSchema.parse({
          name: 'Updated',
          currency: 'cad',
          isVerified: true,
          email: 'evil@attacker.com',
        }),
      ).toEqual({
        name: 'Updated',
        currency: 'CAD',
      });
    });

    it('rejects empty object, blank name, and invalid currency', () => {
      expect(updateProfileSchema.safeParse({}).success).toBe(false);
      expect(updateProfileSchema.safeParse({ name: '   ' }).success).toBe(false);
      expect(updateProfileSchema.safeParse({ currency: 'USDX' }).success).toBe(false);
    });
  });

  describe('changePasswordSchema', () => {
    it('accepts valid different passwords', () => {
      const parsed = changePasswordSchema.parse({
        currentPassword: 'OldPassword1',
        newPassword: 'NewPassword2',
      });

      expect(parsed).toEqual({
        currentPassword: 'OldPassword1',
        newPassword: 'NewPassword2',
      });
    });

    it('rejects empty currentPassword, weak newPassword, and identical passwords', () => {
      expect(
        changePasswordSchema.safeParse({ currentPassword: '', newPassword: 'NewPassword2' }).success,
      ).toBe(false);
      expect(
        changePasswordSchema.safeParse({ currentPassword: 'OldPassword1', newPassword: 'weak' })
          .success,
      ).toBe(false);
      expect(
        changePasswordSchema.safeParse({
          currentPassword: 'SamePassword1',
          newPassword: 'SamePassword1',
        }).success,
      ).toBe(false);
    });
  });
});

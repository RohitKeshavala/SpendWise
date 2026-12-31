import express from 'express';
import request from 'supertest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import cookieParser from 'cookie-parser';
import app from '../src/app.js';
import { authRepo } from '../src/modules/auth/auth.repo.js';
import { hashPassword, hashToken } from '../src/utils/crypto.js';
import * as dbPool from '../src/db/pool.js';

vi.mock('../src/modules/auth/auth.repo.ts', () => ({
  authRepo: {
    findUserByEmail: vi.fn(),
    findUserById: vi.fn(),
    createUser: vi.fn(),
    seedStarterCategories: vi.fn(),
    createRefreshToken: vi.fn(),
    findRefreshTokenWithUser: vi.fn(),
    revokeRefreshToken: vi.fn(),
    revokeRefreshTokenByHash: vi.fn(),
    revokeAllUserRefreshTokens: vi.fn(),
  },
}));

vi.mock('../src/db/pool.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof dbPool>();
  return {
    ...actual,
    withTransaction: vi.fn(async (fn) => {
      const mockClient = { query: vi.fn().mockResolvedValue({ rows: [] }) };
      return fn(mockClient as any);
    }),
  };
});

describe('Auth Module Integration & Unit Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('POST /api/auth/register', () => {
    it('registers user, hashes password, seeds categories in transaction, returns user + accessToken and sets refreshToken cookie', async () => {
      vi.mocked(authRepo.findUserByEmail).mockResolvedValueOnce(null);
      const mockUser = {
        id: 'user-uuid-123',
        name: 'Alice Smith',
        email: 'alice@spendwise.com',
        password_hash: 'hashed',
        currency: 'USD',
        is_verified: false,
        created_at: new Date(),
        updated_at: new Date(),
      };
      vi.mocked(authRepo.createUser).mockResolvedValueOnce(mockUser);
      vi.mocked(authRepo.seedStarterCategories).mockResolvedValueOnce(undefined);
      vi.mocked(authRepo.createRefreshToken).mockResolvedValueOnce({
        id: 'token-uuid-1',
        user_id: mockUser.id,
        token_hash: 'hash',
        expires_at: new Date(Date.now() + 7 * 86400000),
        revoked_at: null,
        user_agent: 'vitest',
        created_at: new Date(),
      });

      const res = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Alice Smith',
          email: 'alice@spendwise.com',
          password: 'StrongPassword1',
          currency: 'USD',
        });

      expect(res.status).toBe(201);
      expect(res.body.user).toBeDefined();
      expect(res.body.user.email).toBe('alice@spendwise.com');
      expect(res.body.accessToken).toBeDefined();
      expect(res.headers['set-cookie']).toBeDefined();
      expect(authRepo.seedStarterCategories).toHaveBeenCalledWith(mockUser.id, expect.any(Object));
    });

    it('rejects duplicate email with 409 status code', async () => {
      vi.mocked(authRepo.findUserByEmail).mockResolvedValueOnce({
        id: 'existing-id',
        name: 'Existing',
        email: 'alice@spendwise.com',
        password_hash: 'hash',
        currency: 'USD',
        is_verified: true,
        created_at: new Date(),
        updated_at: new Date(),
      });

      const res = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Alice Smith',
          email: 'alice@spendwise.com',
          password: 'StrongPassword1',
        });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
      expect(authRepo.createUser).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/auth/login', () => {
    it('verifies password and returns 200 with user, access token and refresh cookie', async () => {
      const password = 'StrongPassword1';
      const passwordHash = await hashPassword(password);
      const mockUser = {
        id: 'user-uuid-123',
        name: 'Alice Smith',
        email: 'alice@spendwise.com',
        password_hash: passwordHash,
        currency: 'USD',
        is_verified: false,
        created_at: new Date(),
        updated_at: new Date(),
      };
      vi.mocked(authRepo.findUserByEmail).mockResolvedValueOnce(mockUser);
      vi.mocked(authRepo.createRefreshToken).mockResolvedValueOnce({
        id: 'token-uuid-1',
        user_id: mockUser.id,
        token_hash: 'hash',
        expires_at: new Date(Date.now() + 7 * 86400000),
        revoked_at: null,
        user_agent: 'vitest',
        created_at: new Date(),
      });

      const res = await request(app)
        .post('/api/auth/login')
        .send({
          email: 'alice@spendwise.com',
          password,
        });

      expect(res.status).toBe(200);
      expect(res.body.user).toBeDefined();
      expect(res.body.accessToken).toBeDefined();
      expect(res.headers['set-cookie']).toBeDefined();
    });

    it('returns uniform 401 for unknown email or wrong password', async () => {
      vi.mocked(authRepo.findUserByEmail).mockResolvedValueOnce(null);

      const res = await request(app)
        .post('/api/auth/login')
        .send({
          email: 'unknown@spendwise.com',
          password: 'WrongPassword1',
        });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    });
  });

  describe('POST /api/auth/refresh', () => {
    it('rotates valid refresh token and issues new access + refresh pair', async () => {
      const rawToken = 'test-opaque-refresh-token';
      const tokenHash = hashToken(rawToken);
      const mockRecord = {
        id: 'token-uuid-1',
        user_id: 'user-uuid-123',
        token_hash: tokenHash,
        expires_at: new Date(Date.now() + 86400000),
        revoked_at: null,
        user_agent: 'vitest',
        created_at: new Date(),
        u_id: 'user-uuid-123',
        u_name: 'Alice',
        u_email: 'alice@spendwise.com',
        u_currency: 'USD',
        u_is_verified: true,
        u_created_at: new Date(),
        u_updated_at: new Date(),
      };
      vi.mocked(authRepo.findRefreshTokenWithUser).mockResolvedValueOnce(mockRecord);
      vi.mocked(authRepo.revokeRefreshToken).mockResolvedValueOnce(true);

      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', [`refreshToken=${rawToken}`]);

      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeDefined();
      expect(res.headers['set-cookie']).toBeDefined();
      expect(authRepo.revokeRefreshToken).toHaveBeenCalledWith(
        mockRecord.id,
        mockRecord.user_id,
        expect.any(Object),
      );
    });

    it('detects concurrent refresh race condition when revokeRefreshToken returns false', async () => {
      const rawToken = 'raced-token';
      const mockRecord = {
        id: 'token-uuid-1',
        user_id: 'user-uuid-123',
        token_hash: hashToken(rawToken),
        expires_at: new Date(Date.now() + 86400000),
        revoked_at: null,
        user_agent: 'vitest',
        created_at: new Date(),
        u_id: 'user-uuid-123',
        u_name: 'Alice',
        u_email: 'alice@spendwise.com',
        u_currency: 'USD',
        u_is_verified: true,
        u_created_at: new Date(),
        u_updated_at: new Date(),
      };
      vi.mocked(authRepo.findRefreshTokenWithUser).mockResolvedValueOnce(mockRecord);
      vi.mocked(authRepo.revokeRefreshToken).mockResolvedValueOnce(false);

      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', [`refreshToken=${rawToken}`]);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('REFRESH_TOKEN_REUSED');
      expect(authRepo.revokeAllUserRefreshTokens).toHaveBeenCalledWith(
        'user-uuid-123',
        expect.any(Object),
      );
      expect(authRepo.createRefreshToken).not.toHaveBeenCalled();
    });

    it('rejects unknown or expired refresh token with 401', async () => {
      vi.mocked(authRepo.findRefreshTokenWithUser).mockResolvedValueOnce(null);

      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', ['refreshToken=unknown-token']);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_REFRESH_TOKEN');
    });

    it('detects revoked token reuse, revokes all user active sessions, and returns 401', async () => {
      const rawToken = 'revoked-token';
      const tokenHash = hashToken(rawToken);
      const mockRecord = {
        id: 'token-uuid-1',
        user_id: 'user-uuid-123',
        token_hash: tokenHash,
        expires_at: new Date(Date.now() + 86400000),
        revoked_at: new Date(), // already revoked!
        user_agent: 'vitest',
        created_at: new Date(),
        u_id: 'user-uuid-123',
        u_name: 'Alice',
        u_email: 'alice@spendwise.com',
        u_currency: 'USD',
        u_is_verified: true,
        u_created_at: new Date(),
        u_updated_at: new Date(),
      };
      vi.mocked(authRepo.findRefreshTokenWithUser).mockResolvedValueOnce(mockRecord);

      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', [`refreshToken=${rawToken}`]);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('REFRESH_TOKEN_REUSED');
      expect(authRepo.revokeAllUserRefreshTokens).toHaveBeenCalledWith('user-uuid-123');
    });
  });

  describe('Logout & Logout All', () => {
    it('revokes current refresh token on logout', async () => {
      const rawToken = 'logout-token';
      const res = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', [`refreshToken=${rawToken}`]);

      expect(res.status).toBe(200);
      expect(authRepo.revokeRefreshTokenByHash).toHaveBeenCalledWith(hashToken(rawToken));
    });

    it('revokes all active refresh tokens scoped to user_id on logout-all', async () => {
      const token = await import('../src/utils/jwt.js').then((m) =>
        m.signAccessToken({ sub: 'user-uuid-123', email: 'alice@spendwise.com' }),
      );

      const res = await request(app)
        .post('/api/auth/logout-all')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(authRepo.revokeAllUserRefreshTokens).toHaveBeenCalledWith('user-uuid-123');
    });
  });
});

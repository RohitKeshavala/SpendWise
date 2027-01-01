import express from 'express';
import request from 'supertest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import cookieParser from 'cookie-parser';
import app from '../src/app.js';
import { authRepo } from '../src/modules/auth/auth.repo.js';
import { mailService } from '../src/utils/mail.js';
import { hashPassword, hashToken } from '../src/utils/crypto.js';
import * as dbPool from '../src/db/pool.js';

vi.mock('../src/utils/mail.js', () => ({
  mailService: {
    sendMail: vi.fn().mockResolvedValue(undefined),
  },
}));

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
    updateUserProfile: vi.fn(),
    updateUserPassword: vi.fn(),
    createPasswordResetToken: vi.fn(),
    findPasswordResetTokenByHash: vi.fn(),
    markPasswordResetTokenUsed: vi.fn(),
    invalidateUserPasswordResetTokens: vi.fn(),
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

  describe('GET /api/auth/me & PATCH /api/auth/me', () => {
    it('returns 401 on unauthenticated /me', async () => {
      const res = await request(app).get('/api/auth/me');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('returns user profile for authenticated /me', async () => {
      const token = await import('../src/utils/jwt.js').then((m) =>
        m.signAccessToken({ sub: 'user-uuid-123', email: 'alice@spendwise.com' }),
      );
      const mockUser = {
        id: 'user-uuid-123',
        name: 'Alice Smith',
        email: 'alice@spendwise.com',
        password_hash: 'hash',
        currency: 'USD',
        is_verified: true,
        created_at: new Date(),
        updated_at: new Date(),
      };
      vi.mocked(authRepo.findUserById).mockResolvedValueOnce(mockUser);

      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.user.id).toBe('user-uuid-123');
      expect(res.body.user.email).toBe('alice@spendwise.com');
      expect(authRepo.findUserById).toHaveBeenCalledWith('user-uuid-123');
    });

    it('updates profile fields on PATCH /me', async () => {
      const token = await import('../src/utils/jwt.js').then((m) =>
        m.signAccessToken({ sub: 'user-uuid-123', email: 'alice@spendwise.com' }),
      );
      const updatedUser = {
        id: 'user-uuid-123',
        name: 'Alice Updated',
        email: 'alice@spendwise.com',
        password_hash: 'hash',
        currency: 'EUR',
        is_verified: true,
        created_at: new Date(),
        updated_at: new Date(),
      };
      vi.mocked(authRepo.updateUserProfile).mockResolvedValueOnce(updatedUser);

      const res = await request(app)
        .patch('/api/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Alice Updated', currency: 'EUR' });

      expect(res.status).toBe(200);
      expect(res.body.user.name).toBe('Alice Updated');
      expect(res.body.user.currency).toBe('EUR');
      expect(authRepo.updateUserProfile).toHaveBeenCalledWith('user-uuid-123', {
        name: 'Alice Updated',
        currency: 'EUR',
      });
    });
  });

  describe('POST /api/auth/change-password', () => {
    it('requires current password, updates hash, revokes refresh tokens and clears cookie', async () => {
      const currentPassword = 'OldPassword1';
      const currentHash = await hashPassword(currentPassword);
      const token = await import('../src/utils/jwt.js').then((m) =>
        m.signAccessToken({ sub: 'user-uuid-123', email: 'alice@spendwise.com' }),
      );
      const mockUser = {
        id: 'user-uuid-123',
        name: 'Alice Smith',
        email: 'alice@spendwise.com',
        password_hash: currentHash,
        currency: 'USD',
        is_verified: true,
        created_at: new Date(),
        updated_at: new Date(),
      };
      vi.mocked(authRepo.findUserById).mockResolvedValueOnce(mockUser);

      const res = await request(app)
        .post('/api/auth/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          currentPassword,
          newPassword: 'NewPassword2',
        });

      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Password changed successfully');
      expect(authRepo.updateUserPassword).toHaveBeenCalledWith(
        'user-uuid-123',
        expect.any(String),
        expect.any(Object),
      );
      expect(authRepo.revokeAllUserRefreshTokens).toHaveBeenCalledWith(
        'user-uuid-123',
        expect.any(Object),
      );
    });

    it('rejects incorrect current password with 401', async () => {
      const currentHash = await hashPassword('CorrectPassword1');
      const token = await import('../src/utils/jwt.js').then((m) =>
        m.signAccessToken({ sub: 'user-uuid-123', email: 'alice@spendwise.com' }),
      );
      const mockUser = {
        id: 'user-uuid-123',
        name: 'Alice Smith',
        email: 'alice@spendwise.com',
        password_hash: currentHash,
        currency: 'USD',
        is_verified: true,
        created_at: new Date(),
        updated_at: new Date(),
      };
      vi.mocked(authRepo.findUserById).mockResolvedValueOnce(mockUser);

      const res = await request(app)
        .post('/api/auth/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({
          currentPassword: 'WrongPassword1',
          newPassword: 'NewPassword2',
        });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CURRENT_PASSWORD');
    });
  });

  describe('POST /api/auth/forgot-password', () => {
    it('always returns 200 regardless of whether the email exists (non-enumerating)', async () => {
      vi.mocked(authRepo.findUserByEmail).mockResolvedValueOnce(null);

      const res = await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: 'nonexistent@spendwise.com' });

      expect(res.status).toBe(200);
      expect(res.body.message).toContain('password reset link has been sent');
      expect(mailService.sendMail).not.toHaveBeenCalled();
    });

    it('stores token hash with 30m expiry and sends link via mailService when email exists', async () => {
      const mockUser = {
        id: 'user-uuid-123',
        name: 'Alice Smith',
        email: 'alice@spendwise.com',
        password_hash: 'hash',
        currency: 'USD',
        is_verified: true,
        created_at: new Date(),
        updated_at: new Date(),
      };
      vi.mocked(authRepo.findUserByEmail).mockResolvedValueOnce(mockUser);

      const res = await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: 'alice@spendwise.com' });

      expect(res.status).toBe(200);
      expect(authRepo.invalidateUserPasswordResetTokens).toHaveBeenCalledWith(
        'user-uuid-123',
        expect.any(Object),
      );
      expect(authRepo.createPasswordResetToken).toHaveBeenCalledWith(
        {
          userId: 'user-uuid-123',
          tokenHash: expect.any(String),
          expiresAt: expect.any(Date),
        },
        expect.any(Object),
      );
      expect(mailService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'alice@spendwise.com',
          subject: 'Reset your SpendWise password',
        }),
      );
    });
  });

  describe('POST /api/auth/reset-password', () => {
    it('resets password, marks token used, and revokes all active refresh tokens in a single transaction', async () => {
      const rawToken = 'valid-reset-token';
      const tokenHash = hashToken(rawToken);
      const mockRecord = {
        id: 'reset-token-uuid',
        user_id: 'user-uuid-123',
        token_hash: tokenHash,
        expires_at: new Date(Date.now() + 1800000),
        used_at: null,
        created_at: new Date(),
      };
      vi.mocked(authRepo.findPasswordResetTokenByHash).mockResolvedValueOnce(mockRecord);
      vi.mocked(authRepo.markPasswordResetTokenUsed).mockResolvedValueOnce(true);

      const res = await request(app)
        .post('/api/auth/reset-password')
        .send({
          token: rawToken,
          password: 'NewStrongPassword1',
        });

      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Password has been reset successfully');
      expect(authRepo.markPasswordResetTokenUsed).toHaveBeenCalledWith(
        'reset-token-uuid',
        'user-uuid-123',
        expect.any(Object),
      );
      expect(authRepo.updateUserPassword).toHaveBeenCalledWith(
        'user-uuid-123',
        expect.any(String),
        expect.any(Object),
      );
      expect(authRepo.revokeAllUserRefreshTokens).toHaveBeenCalledWith(
        'user-uuid-123',
        expect.any(Object),
      );
    });

    it('rejects expired reset token', async () => {
      const rawToken = 'expired-token';
      const mockRecord = {
        id: 'reset-token-uuid',
        user_id: 'user-uuid-123',
        token_hash: hashToken(rawToken),
        expires_at: new Date(Date.now() - 1000), // expired!
        used_at: null,
        created_at: new Date(),
      };
      vi.mocked(authRepo.findPasswordResetTokenByHash).mockResolvedValueOnce(mockRecord);

      const res = await request(app)
        .post('/api/auth/reset-password')
        .send({
          token: rawToken,
          password: 'NewStrongPassword1',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('RESET_TOKEN_EXPIRED');
    });

    it('rejects reused reset token', async () => {
      const rawToken = 'reused-token';
      const mockRecord = {
        id: 'reset-token-uuid',
        user_id: 'user-uuid-123',
        token_hash: hashToken(rawToken),
        expires_at: new Date(Date.now() + 1800000),
        used_at: new Date(), // already used!
        created_at: new Date(),
      };
      vi.mocked(authRepo.findPasswordResetTokenByHash).mockResolvedValueOnce(mockRecord);

      const res = await request(app)
        .post('/api/auth/reset-password')
        .send({
          token: rawToken,
          password: 'NewStrongPassword1',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('RESET_TOKEN_USED');
    });
  });
});

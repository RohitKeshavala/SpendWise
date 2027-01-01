import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SignJWT, errors as joseErrors } from 'jose';
import nodemailer from 'nodemailer';
import { env } from '../src/config/env.js';
import {
  hashPassword,
  verifyPassword,
  generateOpaqueToken,
  hashToken,
  safeCompareTokens,
} from '../src/utils/crypto.js';
import { signAccessToken, verifyAccessToken } from '../src/utils/jwt.js';
import {
  DevLoggingMailService,
  SmtpMailService,
  createMailService,
} from '../src/utils/mail.js';

describe('Auth Security Utilities & Mail Abstraction', () => {
  describe('Password Hashing & Verification', () => {
    it('successfully hashes and verifies correct passwords', async () => {
      const password = 'SuperSecretPassword123!';
      const hash = await hashPassword(password);
      expect(hash).toBeDefined();
      expect(hash).not.toBe(password);

      const isValid = await verifyPassword(password, hash);
      expect(isValid).toBe(true);
    });

    it('rejects incorrect passwords', async () => {
      const password = 'SuperSecretPassword123!';
      const hash = await hashPassword(password);

      const isValid = await verifyPassword('WrongPassword123!', hash);
      expect(isValid).toBe(false);
    });

    it('handles invalid or malformed hash strings gracefully without throwing', async () => {
      const isValid = await verifyPassword('password123', 'not-a-valid-argon2-hash');
      expect(isValid).toBe(false);
    });
  });

  describe('Opaque Token Generation & SHA-256 Hashing', () => {
    it('generates secure opaque tokens and hashes them deterministically with SHA-256', () => {
      const token1 = generateOpaqueToken(32);
      const token2 = generateOpaqueToken(32);

      expect(token1).toHaveLength(64); // 32 bytes hex = 64 chars
      expect(token1).not.toBe(token2);

      const hashed1 = hashToken(token1);
      const hashed2 = hashToken(token1);

      expect(hashed1).toHaveLength(64); // SHA-256 hex = 64 chars
      expect(hashed1).toBe(hashed2);
    });

    it('safely compares token hex strings with timingSafeEqual', () => {
      const hex1 = hashToken('token-abc');
      const hex2 = hashToken('token-abc');
      const hex3 = hashToken('token-xyz');

      expect(safeCompareTokens(hex1, hex2)).toBe(true);
      expect(safeCompareTokens(hex1.toUpperCase(), hex2)).toBe(true);
      expect(safeCompareTokens(hex1, hex3)).toBe(false);
      expect(safeCompareTokens(hex1, 'short')).toBe(false);
    });

    it('rejects empty, non-hex, odd-length, and trailing-garbage token inputs', () => {
      expect(safeCompareTokens('', '')).toBe(false);
      expect(safeCompareTokens('invalid', 'other')).toBe(false);
      expect(safeCompareTokens('invalid', 'invalid')).toBe(false);
      expect(safeCompareTokens('abc', 'abc')).toBe(false);
      expect(safeCompareTokens('abZZ', 'abYY')).toBe(false);
      expect(safeCompareTokens('abZZ', 'abZZ')).toBe(false);
    });
  });

  describe('JWT Signing & Verification', () => {
    it('performs round-trip signing and verification returning typed { sub, email }', async () => {
      const user = { sub: '550e8400-e29b-41d4-a716-446655440000', email: 'test@spendwise.local' };
      const token = await signAccessToken(user);

      expect(typeof token).toBe('string');
      expect(token.split('.')).toHaveLength(3);

      const verified = await verifyAccessToken(token);
      expect(verified.sub).toBe(user.sub);
      expect(verified.email).toBe(user.email);
    });

    it('rejects tampered or malformed JWT tokens', async () => {
      const user = { sub: '550e8400-e29b-41d4-a716-446655440000', email: 'test@spendwise.local' };
      const token = await signAccessToken(user);

      const parts = token.split('.');
      parts[1] = Buffer.from(JSON.stringify({ sub: user.sub, email: 'attacker@evil.com' })).toString('base64url');
      const tamperedToken = parts.join('.');

      await expect(verifyAccessToken(tamperedToken)).rejects.toThrow();
    });

    it('rejects expired tokens with JWTExpired error', async () => {
      const encoder = new TextEncoder();
      const secretKey = encoder.encode(env.JWT_ACCESS_SECRET);

      const expiredToken = await new SignJWT({ email: 'test@spendwise.local' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('550e8400-e29b-41d4-a716-446655440000')
        .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 1800)
        .sign(secretKey);

      await expect(verifyAccessToken(expiredToken)).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof joseErrors.JWTExpired && err.code === 'ERR_JWT_EXPIRED',
      );
    });

    it('rejects tokens signed with a different secret', async () => {
      const encoder = new TextEncoder();
      const wrongSecret = encoder.encode('a-completely-different-secret-minimum-32-chars');

      const token = await new SignJWT({ email: 'test@spendwise.local' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('550e8400-e29b-41d4-a716-446655440000')
        .setIssuedAt()
        .setExpirationTime('15m')
        .sign(wrongSecret);

      await expect(verifyAccessToken(token)).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof joseErrors.JWSSignatureVerificationFailed,
      );
    });

    it('rejects tokens missing sub or email claims', async () => {
      const encoder = new TextEncoder();
      const secretKey = encoder.encode(env.JWT_ACCESS_SECRET);

      const missingSub = await new SignJWT({ email: 'test@spendwise.local' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('15m')
        .sign(secretKey);
      await expect(verifyAccessToken(missingSub)).rejects.toThrow('Invalid token subject');

      const missingEmail = await new SignJWT({})
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('550e8400-e29b-41d4-a716-446655440000')
        .setIssuedAt()
        .setExpirationTime('15m')
        .sign(secretKey);
      await expect(verifyAccessToken(missingEmail)).rejects.toThrow('Invalid token email');
    });
  });

  describe('Mail Service Abstraction', () => {
    const mockSendMail = vi.fn().mockResolvedValue({ messageId: 'mock-id' });
    const mockCreateTransport = vi
      .spyOn(nodemailer, 'createTransport')
      .mockReturnValue({ sendMail: mockSendMail } as never);

    beforeEach(() => {
      mockSendMail.mockClear();
      mockCreateTransport.mockClear();
    });

    it('logs email details without throwing in dev/CI logging implementation', async () => {
      const service = new DevLoggingMailService();
      const spy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await expect(
        service.sendMail({
          to: 'user@spendwise.local',
          subject: 'Password Reset',
          text: 'Click here to reset password: token_xyz',
        }),
      ).resolves.toBeUndefined();

      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });

    it('sends emails via nodemailer in SmtpMailService without logging sensitive content', async () => {
      const spy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const service = new SmtpMailService({
        host: 'smtp.gmail.com',
        port: 465,
        user: 'sender@gmail.com',
        pass: 'app-password-1234',
        from: 'sender@gmail.com',
      });

      await service.sendMail({
        to: 'user@yopmail.com',
        subject: 'Password Reset',
        text: 'Sensitive reset link',
        html: '<p>Sensitive reset link</p>',
      });

      expect(mockCreateTransport).toHaveBeenCalledWith({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: {
          user: 'sender@gmail.com',
          pass: 'app-password-1234',
        },
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        from: 'sender@gmail.com',
        to: 'user@yopmail.com',
        subject: 'Password Reset',
        text: 'Sensitive reset link',
        html: '<p>Sensitive reset link</p>',
      });
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('uses secure=false for non-465 SMTP ports like 587', () => {
      new SmtpMailService({
        host: 'smtp.example.com',
        port: 587,
        from: 'no-reply@spendwise.local',
      });

      expect(mockCreateTransport).toHaveBeenCalledWith({
        host: 'smtp.example.com',
        port: 587,
        secure: false,
      });
    });

    it('throws when SmtpMailService is created without a host', () => {
      expect(() => new SmtpMailService({ host: '' })).toThrow(
        'SMTP_HOST is required for SmtpMailService',
      );
    });

    it('returns SmtpMailService in both development and production when smtpHost is configured', () => {
      const devService = createMailService({ nodeEnv: 'development', smtpHost: 'smtp.gmail.com' });
      const prodService = createMailService({ nodeEnv: 'production', smtpHost: 'smtp.gmail.com' });
      expect(devService).toBeInstanceOf(SmtpMailService);
      expect(prodService).toBeInstanceOf(SmtpMailService);
    });

    it('returns DevLoggingMailService in development when smtpHost is unset', () => {
      const devService = createMailService({ nodeEnv: 'development', smtpHost: '' });
      expect(devService).toBeInstanceOf(DevLoggingMailService);
    });

    it('throws in production when smtpHost is unset', () => {
      expect(() => createMailService({ nodeEnv: 'production', smtpHost: '' })).toThrow(
        'SMTP_HOST must be configured in production',
      );
      expect(() => createMailService({ nodeEnv: 'production', smtpHost: undefined })).toThrow(
        'SMTP_HOST must be configured in production',
      );
    });

    it('refuses to log emails via DevLoggingMailService when NODE_ENV is production', async () => {
      const previousNodeEnv = env.NODE_ENV;
      env.NODE_ENV = 'production';
      const spy = vi.spyOn(console, 'log').mockImplementation(() => {});

      try {
        const service = new DevLoggingMailService();
        await expect(
          service.sendMail({
            to: 'user@spendwise.local',
            subject: 'Password Reset',
            text: 'Sensitive reset link',
          }),
        ).rejects.toThrow('DevLoggingMailService must not be used in production');
        expect(spy).not.toHaveBeenCalled();
      } finally {
        env.NODE_ENV = previousNodeEnv;
        spy.mockRestore();
      }
    });
  });
});

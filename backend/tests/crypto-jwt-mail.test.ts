import { describe, it, expect, vi } from 'vitest';
import {
  hashPassword,
  verifyPassword,
  generateOpaqueToken,
  hashToken,
  safeCompareTokens,
} from '../src/utils/crypto.js';
import { signAccessToken, verifyAccessToken } from '../src/utils/jwt.js';
import { DevLoggingMailService } from '../src/utils/mail.js';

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
      expect(safeCompareTokens(hex1, hex3)).toBe(false);
      expect(safeCompareTokens(hex1, 'short')).toBe(false);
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

    it('rejects expired tokens', async () => {
      const { SignJWT } = await import('jose');
      const encoder = new TextEncoder();
      const secretKey = encoder.encode(process.env.JWT_ACCESS_SECRET || 'test-jwt-access-secret-minimum-32-characters');
      
      const expiredToken = await new SignJWT({ email: 'test@spendwise.local' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('550e8400-e29b-41d4-a716-446655440000')
        .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 1800)
        .sign(secretKey);

      await expect(verifyAccessToken(expiredToken)).rejects.toThrow();
    });
  });

  describe('Mail Service Abstraction', () => {
    it('logs email details without throwing in dev/CI logging implementation', async () => {
      const mailService = new DevLoggingMailService();
      const spy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await expect(
        mailService.sendMail({
          to: 'user@spendwise.local',
          subject: 'Password Reset',
          text: 'Click here to reset password: token_xyz',
        }),
      ).resolves.toBeUndefined();

      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });
  });
});

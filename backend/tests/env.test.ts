import { describe, it, expect } from 'vitest';
import { parseEnv } from '../src/config/env.js';

describe('parseEnv', () => {
  const validEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'development',
    PORT: '3000',
    CORS_ORIGIN: 'http://localhost:4200',
    DATABASE_URL: 'postgres://postgres:MyPASS@localhost:5432/SpendWise',
    JWT_ACCESS_SECRET: 'replace-with-a-strong-random-access-secret-min-32-chars',
    JWT_ACCESS_EXPIRES_IN: '15m',
    REFRESH_TOKEN_TTL_DAYS: '7',
    COOKIE_SECRET: 'replace-with-a-strong-random-cookie-secret-min-32-chars',
    PASSWORD_RESET_TTL_MINUTES: '30',
    APP_BASE_URL: 'http://localhost:4200',
    SMTP_HOST: '',
    SMTP_PORT: '',
    SMTP_USER: '',
    SMTP_PASS: '',
    SMTP_FROM: 'no-reply@spendwise.local',
  };

  it('parses a complete valid configuration from .env.example', () => {
    const parsed = parseEnv(validEnv);

    expect(parsed.NODE_ENV).toBe('development');
    expect(parsed.PORT).toBe(3000);
    expect(parsed.CORS_ORIGIN).toBe('http://localhost:4200');
    expect(parsed.DATABASE_URL).toBe('postgres://postgres:MyPASS@localhost:5432/SpendWise');
    expect(parsed.REFRESH_TOKEN_TTL_DAYS).toBe(7);
    expect(parsed.PASSWORD_RESET_TTL_MINUTES).toBe(30);
    expect(parsed.SMTP_HOST).toBeUndefined();
    expect(parsed.SMTP_PORT).toBeUndefined();
    expect(parsed.SMTP_FROM).toBe('no-reply@spendwise.local');
  });

  it('provides safe defaults when NODE_ENV=test', () => {
    const parsed = parseEnv({ NODE_ENV: 'test' });

    expect(parsed.NODE_ENV).toBe('test');
    expect(parsed.PORT).toBe(3000);
    expect(parsed.CORS_ORIGIN).toBe('http://localhost:4200');
    expect(parsed.DATABASE_URL).toContain('postgres://');
    expect(parsed.JWT_ACCESS_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(parsed.COOKIE_SECRET.length).toBeGreaterThanOrEqual(32);
  });

  it('fails fast with clear error messages on missing required variables in production', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
      }),
    ).toThrowError(/Invalid environment configuration:[\s\S]*DATABASE_URL[\s\S]*JWT_ACCESS_SECRET/);
  });

  it('fails fast on invalid values even in test mode', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'test',
        PORT: 'not-a-number',
        JWT_ACCESS_SECRET: 'too-short',
      }),
    ).toThrowError(/Invalid environment configuration:[\s\S]*PORT[\s\S]*JWT_ACCESS_SECRET/);
  });

  it('trims valid http and https CORS_ORIGIN URLs', () => {
    const parsedHttp = parseEnv({
      ...validEnv,
      CORS_ORIGIN: '  http://localhost:4200  ',
    });
    expect(parsedHttp.CORS_ORIGIN).toBe('http://localhost:4200');

    const parsedHttps = parseEnv({
      ...validEnv,
      CORS_ORIGIN: 'https://app.spendwise.com:8443',
    });
    expect(parsedHttps.CORS_ORIGIN).toBe('https://app.spendwise.com:8443');
  });

  it('rejects wildcard, non-HTTP(S), malformed, or path-containing CORS_ORIGIN values', () => {
    const invalidOrigins = [
      '   ',
      '*',
      'https://*.spendwise.com',
      'ftp://localhost:4200',
      'not-a-url',
      'http://localhost:4200/',
      'http://localhost:4200/app',
      'http://localhost:4200?foo=bar',
      'http://user:pass@localhost:4200',
    ];

    for (const origin of invalidOrigins) {
      expect(() =>
        parseEnv({
          ...validEnv,
          CORS_ORIGIN: origin,
        }),
      ).toThrowError(/Invalid environment configuration:[\s\S]*CORS_ORIGIN/);
    }
  });
});

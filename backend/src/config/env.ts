import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((val) => (val === undefined || val.trim() === '' ? undefined : val));

const optionalPort = z.preprocess(
  (val) => (val === undefined || val === '' ? undefined : val),
  z.coerce.number().int().min(1).max(65535).optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  CORS_ORIGIN: z
    .string()
    .trim()
    .min(1, 'CORS_ORIGIN is required')
    .refine((val) => {
      if (val.includes('*')) {
        return false;
      }
      try {
        const url = new URL(val);
        return (
          (url.protocol === 'http:' || url.protocol === 'https:') &&
          url.origin === val
        );
      } catch {
        return false;
      }
    }, 'CORS_ORIGIN must be a valid non-wildcard http:// or https:// origin URL'),
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine(
      (val) => val.startsWith('postgres://') || val.startsWith('postgresql://'),
      'DATABASE_URL must start with postgres:// or postgresql://',
    ),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().min(1).default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  COOKIE_SECRET: z
    .string()
    .min(32, 'COOKIE_SECRET must be at least 32 characters'),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().positive().default(30),
  APP_BASE_URL: z.string().url('APP_BASE_URL must be a valid URL'),
  SMTP_HOST: optionalString,
  SMTP_PORT: optionalPort,
  SMTP_USER: optionalString,
  SMTP_PASS: optionalString,
  SMTP_FROM: z.preprocess(
    (val) => (val === undefined || val === '' ? undefined : val),
    z.string().email('SMTP_FROM must be a valid email').default('no-reply@spendwise.local'),
  ),
});

export type Env = z.infer<typeof envSchema>;

const TEST_DEFAULTS: Partial<Record<keyof Env, string>> = {
  CORS_ORIGIN: 'http://localhost:4200',
  DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/spendwise_test',
  JWT_ACCESS_SECRET: 'test-jwt-access-secret-minimum-32-characters',
  COOKIE_SECRET: 'test-cookie-secret-minimum-32-characters-long',
  APP_BASE_URL: 'http://localhost:4200',
};

export function parseEnv(rawEnv: NodeJS.ProcessEnv = process.env): Env {
  const nodeEnv = rawEnv.NODE_ENV ?? 'development';
  const input: Record<string, string | undefined> = { ...rawEnv };

  if (nodeEnv === 'test') {
    for (const [key, fallback] of Object.entries(TEST_DEFAULTS)) {
      if (input[key] === undefined) {
        input[key] = fallback;
      }
    }
  }

  const result = envSchema.safeParse(input);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'ENV'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${formatted}`);
  }

  return result.data;
}

export const env: Env = parseEnv();

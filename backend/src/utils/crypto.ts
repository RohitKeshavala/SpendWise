import argon2 from 'argon2';
import crypto from 'crypto';

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const HEX_TOKEN_REGEX = /^[0-9a-f]+$/i;

export function safeCompareTokens(tokenA: string, tokenB: string): boolean {
  if (
    tokenA.length === 0 ||
    tokenB.length === 0 ||
    tokenA.length !== tokenB.length ||
    tokenA.length % 2 !== 0 ||
    !HEX_TOKEN_REGEX.test(tokenA) ||
    !HEX_TOKEN_REGEX.test(tokenB)
  ) {
    return false;
  }

  const bufA = Buffer.from(tokenA, 'hex');
  const bufB = Buffer.from(tokenB, 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }

  return crypto.timingSafeEqual(bufA, bufB);
}

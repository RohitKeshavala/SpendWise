import { SignJWT, jwtVerify } from 'jose';
import { env } from '../config/env.js';

export interface JwtPayload {
  sub: string;
  email: string;
  [key: string]: unknown;
}

const encoder = new TextEncoder();

export async function signAccessToken(payload: { sub: string; email: string }): Promise<string> {
  const secretKey = encoder.encode(env.JWT_ACCESS_SECRET);
  return new SignJWT({ email: payload.email })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime(env.JWT_ACCESS_EXPIRES_IN)
    .sign(secretKey);
}

export async function verifyAccessToken(token: string): Promise<JwtPayload> {
  const secretKey = encoder.encode(env.JWT_ACCESS_SECRET);
  const { payload } = await jwtVerify(token, secretKey, {
    algorithms: ['HS256'],
  });

  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Invalid token subject');
  }
  if (!payload.email || typeof payload.email !== 'string') {
    throw new Error('Invalid token email');
  }

  return {
    ...payload,
    sub: payload.sub,
    email: payload.email,
  };
}

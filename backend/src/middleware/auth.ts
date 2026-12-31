import { NextFunction, Request, Response } from 'express';
import { errors as joseErrors } from 'jose';
import { AppError } from '../errors/AppError.js';
import { verifyAccessToken } from '../utils/jwt.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

function extractBearerToken(authHeader: unknown): string {
  if (typeof authHeader !== 'string' || authHeader.length === 0) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authorization header is required');
  }

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid authorization header format');
  }

  return parts[1];
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  let token: string;
  try {
    token = extractBearerToken(req.headers.authorization);
  } catch (err) {
    next(err);
    return;
  }

  try {
    const payload = await verifyAccessToken(token);
    req.user = {
      id: payload.sub,
      email: payload.email,
    };
    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    if (err instanceof joseErrors.JWTExpired) {
      next(new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired'));
      return;
    }
    next(new AppError(401, 'INVALID_TOKEN', 'Invalid access token'));
  }
}

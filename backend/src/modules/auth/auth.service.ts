import { Response } from 'express';
import { env } from '../../config/env.js';
import { AppError } from '../../errors/AppError.js';
import { withTransaction } from '../../db/pool.js';
import { hashPassword, verifyPassword, generateOpaqueToken, hashToken } from '../../utils/crypto.js';
import { signAccessToken } from '../../utils/jwt.js';
import { authRepo, UserRow } from './auth.repo.js';
import { RegisterInput, LoginInput } from './auth.schema.js';

export class AuthService {
  private getRefreshTokenTtlMs(): number {
    return env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;
  }

  private setRefreshTokenCookie(res: Response, token: string): void {
    const isProd = env.NODE_ENV === 'production';
    res.cookie('refreshToken', token, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      path: '/',
      maxAge: this.getRefreshTokenTtlMs(),
    });
  }

  private clearRefreshTokenCookie(res: Response): void {
    res.clearCookie('refreshToken', {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
    });
  }

  private formatUser(user: UserRow) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      currency: user.currency,
      isVerified: user.is_verified,
      createdAt: user.created_at,
      updatedAt: user.updated_at,
    };
  }

  async register(
    input: RegisterInput,
    userAgent: string | undefined,
    res: Response,
  ): Promise<{ user: ReturnType<AuthService['formatUser']>; accessToken: string }> {
    const existing = await authRepo.findUserByEmail(input.email);
    if (existing) {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Email address is already registered');
    }

    const passwordHash = await hashPassword(input.password);

    const { user, rawOpaqueToken } = await withTransaction(async (client) => {
      const newUser = await authRepo.createUser(
        {
          name: input.name,
          email: input.email,
          passwordHash,
          currency: input.currency,
        },
        client,
      );

      await authRepo.seedStarterCategories(newUser.id, client);

      const rawToken = generateOpaqueToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + this.getRefreshTokenTtlMs());

      await authRepo.createRefreshToken(
        {
          userId: newUser.id,
          tokenHash,
          expiresAt,
          userAgent: userAgent || null,
        },
        client,
      );

      return { user: newUser, rawOpaqueToken: rawToken };
    });

    this.setRefreshTokenCookie(res, rawOpaqueToken);
    const accessToken = await signAccessToken({ sub: user.id, email: user.email });

    return {
      user: this.formatUser(user),
      accessToken,
    };
  }

  async login(
    input: LoginInput,
    userAgent: string | undefined,
    res: Response,
  ): Promise<{ user: ReturnType<AuthService['formatUser']>; accessToken: string }> {
    const user = await authRepo.findUserByEmail(input.email);
    const dummyHash = '$argon2id$v=19$m=65536,t=3,p=4$dummyhashdummyhashdummyhashdummyhashdummyhashdummyhash';

    const isValid = await verifyPassword(input.password, user ? user.password_hash : dummyHash);

    if (!user || !isValid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const rawToken = generateOpaqueToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + this.getRefreshTokenTtlMs());

    await authRepo.createRefreshToken({
      userId: user.id,
      tokenHash,
      expiresAt,
      userAgent: userAgent || null,
    });

    this.setRefreshTokenCookie(res, rawToken);
    const accessToken = await signAccessToken({ sub: user.id, email: user.email });

    return {
      user: this.formatUser(user),
      accessToken,
    };
  }

  async refresh(
    rawCookieToken: unknown,
    userAgent: string | undefined,
    res: Response,
  ): Promise<{ accessToken: string }> {
    if (typeof rawCookieToken !== 'string' || rawCookieToken.length === 0) {
      throw new AppError(401, 'UNAUTHORIZED', 'Refresh token cookie is missing');
    }

    const tokenHash = hashToken(rawCookieToken);
    const record = await authRepo.findRefreshTokenWithUser(tokenHash);

    if (!record) {
      this.clearRefreshTokenCookie(res);
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
    }

    // Check if expired
    const expiresAt = new Date(record.expires_at);
    if (expiresAt.getTime() <= Date.now()) {
      await authRepo.revokeRefreshToken(record.id);
      this.clearRefreshTokenCookie(res);
      throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Refresh token has expired');
    }

    // Check if revoked (reuse detected)
    if (record.revoked_at !== null) {
      await authRepo.revokeAllUserRefreshTokens(record.user_id);
      this.clearRefreshTokenCookie(res);
      throw new AppError(
        401,
        'REFRESH_TOKEN_REUSED',
        'Revoked refresh token reuse detected. All sessions terminated for security.',
      );
    }

    const newRawToken = generateOpaqueToken();
    const newTokenHash = hashToken(newRawToken);
    const newExpiresAt = new Date(Date.now() + this.getRefreshTokenTtlMs());

    await withTransaction(async (client) => {
      await authRepo.revokeRefreshToken(record.id, client);
      await authRepo.createRefreshToken(
        {
          userId: record.user_id,
          tokenHash: newTokenHash,
          expiresAt: newExpiresAt,
          userAgent: userAgent || null,
        },
        client,
      );
    });

    this.setRefreshTokenCookie(res, newRawToken);
    const accessToken = await signAccessToken({ sub: record.user_id, email: record.u_email });

    return { accessToken };
  }

  async logout(rawCookieToken: unknown, res: Response): Promise<void> {
    this.clearRefreshTokenCookie(res);
    if (typeof rawCookieToken === 'string' && rawCookieToken.length > 0) {
      const tokenHash = hashToken(rawCookieToken);
      await authRepo.revokeRefreshTokenByHash(tokenHash);
    }
  }

  async logoutAll(userId: string, res: Response): Promise<void> {
    this.clearRefreshTokenCookie(res);
    await authRepo.revokeAllUserRefreshTokens(userId);
  }

  async getMe(userId: string): Promise<{ user: ReturnType<AuthService['formatUser']> }> {
    const user = await authRepo.findUserById(userId);
    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    }
    return { user: this.formatUser(user) };
  }
}

export const authService = new AuthService();

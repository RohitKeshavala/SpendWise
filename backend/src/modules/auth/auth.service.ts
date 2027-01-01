import { Response } from 'express';
import { env } from '../../config/env.js';
import { AppError } from '../../errors/AppError.js';
import { withTransaction } from '../../db/pool.js';
import { hashPassword, verifyPassword, generateOpaqueToken, hashToken } from '../../utils/crypto.js';
import { signAccessToken } from '../../utils/jwt.js';
import { authRepo, UserRow } from './auth.repo.js';
import { mailService } from '../../utils/mail.js';
import {
  RegisterInput,
  LoginInput,
  UpdateProfileInput,
  ChangePasswordInput,
  ForgotPasswordInput,
  ResetPasswordInput,
} from './auth.schema.js';

// Valid Argon2id hash (m=65536, t=3, p=4) used to equalize login timing when an email is not found.
const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$397WrJa+ZVuAKD8Tt4/uDQ$BKuQKRodpVV6j0i261y6x8bPJCuXGg2msjST6e3+QFo';

export class AuthService {
  private getRefreshTokenTtlMs(): number {
    return env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;
  }

  private getPasswordResetTtlMs(): number {
    return env.PASSWORD_RESET_TTL_MINUTES * 60 * 1000;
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
    }).catch((err: unknown) => {
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as { code?: unknown }).code === '23505'
      ) {
        throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Email address is already registered');
      }
      throw err;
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
    const isValid = await verifyPassword(
      input.password,
      user ? user.password_hash : DUMMY_PASSWORD_HASH,
    );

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
      await authRepo.revokeRefreshToken(record.id, record.user_id);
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

    const rotated = await withTransaction(async (client) => {
      const revoked = await authRepo.revokeRefreshToken(record.id, record.user_id, client);
      if (!revoked) {
        await authRepo.revokeAllUserRefreshTokens(record.user_id, client);
        return false;
      }
      await authRepo.createRefreshToken(
        {
          userId: record.user_id,
          tokenHash: newTokenHash,
          expiresAt: newExpiresAt,
          userAgent: userAgent || null,
        },
        client,
      );
      return true;
    });

    if (!rotated) {
      this.clearRefreshTokenCookie(res);
      throw new AppError(
        401,
        'REFRESH_TOKEN_REUSED',
        'Revoked refresh token reuse detected. All sessions terminated for security.',
      );
    }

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

  async updateMe(
    userId: string,
    input: UpdateProfileInput,
  ): Promise<{ user: ReturnType<AuthService['formatUser']> }> {
    const user = await authRepo.updateUserProfile(userId, input);
    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    }
    return { user: this.formatUser(user) };
  }

  async changePassword(userId: string, input: ChangePasswordInput, res: Response): Promise<void> {
    const user = await authRepo.findUserById(userId);
    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    }

    const isValid = await verifyPassword(input.currentPassword, user.password_hash);
    if (!isValid) {
      throw new AppError(401, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
    }

    const newPasswordHash = await hashPassword(input.newPassword);

    await withTransaction(async (client) => {
      await authRepo.updateUserPassword(userId, newPasswordHash, client);
      await authRepo.revokeAllUserRefreshTokens(userId, client);
    });

    this.clearRefreshTokenCookie(res);
  }

  async forgotPassword(input: ForgotPasswordInput): Promise<void> {
    const user = await authRepo.findUserByEmail(input.email);
    if (!user) {
      return;
    }

    const rawToken = generateOpaqueToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + this.getPasswordResetTtlMs());

    await withTransaction(async (client) => {
      await authRepo.invalidateUserPasswordResetTokens(user.id, client);
      await authRepo.createPasswordResetToken(
        {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
        client,
      );
    });

    const baseUrl = env.APP_BASE_URL.endsWith('/') ? env.APP_BASE_URL : `${env.APP_BASE_URL}/`;
    const resetUrl = new URL('reset-password', baseUrl);
    resetUrl.searchParams.set('token', rawToken);

    await mailService.sendMail({
      to: user.email,
      subject: 'Reset your SpendWise password',
      text: `You requested a password reset. Open this link within ${env.PASSWORD_RESET_TTL_MINUTES} minutes to set a new password:\n\n${resetUrl.toString()}\n\nIf you did not request this, you can safely ignore this email.`,
    });
  }

  async resetPassword(input: ResetPasswordInput, res: Response): Promise<void> {
    const tokenHash = hashToken(input.token);
    const record = await authRepo.findPasswordResetTokenByHash(tokenHash);

    if (!record) {
      throw new AppError(400, 'INVALID_RESET_TOKEN', 'Invalid password reset token');
    }

    if (record.used_at !== null) {
      throw new AppError(400, 'RESET_TOKEN_USED', 'Password reset token has already been used');
    }

    const expiresAt = new Date(record.expires_at);
    if (expiresAt.getTime() <= Date.now()) {
      throw new AppError(400, 'RESET_TOKEN_EXPIRED', 'Password reset token has expired');
    }

    const newPasswordHash = await hashPassword(input.password);

    const updated = await withTransaction(async (client) => {
      const marked = await authRepo.markPasswordResetTokenUsed(record.id, record.user_id, client);
      if (!marked) {
        return false;
      }
      await authRepo.updateUserPassword(record.user_id, newPasswordHash, client);
      await authRepo.revokeAllUserRefreshTokens(record.user_id, client);
      return true;
    });

    if (!updated) {
      throw new AppError(
        400,
        'INVALID_RESET_TOKEN',
        'Password reset token is invalid, already used, or expired',
      );
    }

    this.clearRefreshTokenCookie(res);
  }
}

export const authService = new AuthService();

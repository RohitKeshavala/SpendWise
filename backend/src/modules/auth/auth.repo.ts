import { QueryResult, QueryResultRow } from 'pg';
import { pool } from '../../db/pool.js';

export interface Queryable {
  query: <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ) => Promise<QueryResult<T>>;
}

export interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  currency: string;
  is_verified: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface RefreshTokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: Date | string;
  revoked_at: Date | string | null;
  user_agent: string | null;
  created_at: Date | string;
}

export interface RefreshTokenWithUserRow extends RefreshTokenRow {
  u_id: string;
  u_name: string;
  u_email: string;
  u_currency: string;
  u_is_verified: boolean;
  u_created_at: Date | string;
  u_updated_at: Date | string;
}

export interface CreateUserData {
  name: string;
  email: string;
  passwordHash: string;
  currency: string;
}

export interface CreateRefreshTokenData {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  userAgent?: string | null;
}

export interface PasswordResetTokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: Date | string;
  used_at: Date | string | null;
  created_at: Date | string;
}

export interface CreatePasswordResetTokenData {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface UpdateUserProfileData {
  name?: string;
  currency?: string;
}

export const DEFAULT_STARTER_CATEGORIES = [
  { name: 'Salary', type: 'income', icon: 'payments', color: '#2e7d32' },
  { name: 'Freelance', type: 'income', icon: 'work', color: '#1565c0' },
  { name: 'Investments', type: 'income', icon: 'trending_up', color: '#6a1b9a' },
  { name: 'Other Income', type: 'income', icon: 'attach_money', color: '#00838f' },
  { name: 'Housing & Rent', type: 'expense', icon: 'home', color: '#c62828' },
  { name: 'Groceries & Food', type: 'expense', icon: 'shopping_cart', color: '#e65100' },
  { name: 'Transportation', type: 'expense', icon: 'directions_car', color: '#f57f17' },
  { name: 'Utilities', type: 'expense', icon: 'bolt', color: '#fbc02d' },
  { name: 'Entertainment', type: 'expense', icon: 'movie', color: '#8e24aa' },
  { name: 'Healthcare', type: 'expense', icon: 'medical_services', color: '#d81b60' },
  { name: 'Shopping', type: 'expense', icon: 'shopping_bag', color: '#0097a7' },
  { name: 'Personal Care', type: 'expense', icon: 'spa', color: '#5d4037' },
] as const;

export class AuthRepository {
  async findUserByEmail(email: string, db: Queryable = pool): Promise<UserRow | null> {
    const res = await db.query<UserRow>(
      `SELECT id, name, email, password_hash, currency, is_verified, created_at, updated_at
       FROM users
       WHERE email = LOWER($1)`,
      [email],
    );
    return res.rows[0] || null;
  }

  async findUserById(id: string, db: Queryable = pool): Promise<UserRow | null> {
    const res = await db.query<UserRow>(
      `SELECT id, name, email, password_hash, currency, is_verified, created_at, updated_at
       FROM users
       WHERE id = $1`,
      [id],
    );
    return res.rows[0] || null;
  }

  async createUser(data: CreateUserData, db: Queryable = pool): Promise<UserRow> {
    const res = await db.query<UserRow>(
      `INSERT INTO users (name, email, password_hash, currency)
       VALUES ($1, LOWER($2), $3, UPPER($4))
       RETURNING id, name, email, password_hash, currency, is_verified, created_at, updated_at`,
      [data.name, data.email, data.passwordHash, data.currency],
    );
    return res.rows[0];
  }

  async seedStarterCategories(userId: string, db: Queryable = pool): Promise<void> {
    for (const cat of DEFAULT_STARTER_CATEGORIES) {
      await db.query(
        `INSERT INTO categories (user_id, name, type, color, icon)
         VALUES ($1, $2, $3, $4, $5)`,
        [userId, cat.name, cat.type, cat.color, cat.icon],
      );
    }
  }

  async createRefreshToken(
    data: CreateRefreshTokenData,
    db: Queryable = pool,
  ): Promise<RefreshTokenRow> {
    const res = await db.query<RefreshTokenRow>(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent)
       VALUES ($1, $2, $3, $4)
       RETURNING id, user_id, token_hash, expires_at, revoked_at, user_agent, created_at`,
      [data.userId, data.tokenHash, data.expiresAt, data.userAgent || null],
    );
    return res.rows[0];
  }

  async findRefreshTokenWithUser(
    tokenHash: string,
    db: Queryable = pool,
  ): Promise<RefreshTokenWithUserRow | null> {
    const res = await db.query<RefreshTokenWithUserRow>(
      `SELECT 
         rt.id,
         rt.user_id,
         rt.token_hash,
         rt.expires_at,
         rt.revoked_at,
         rt.user_agent,
         rt.created_at,
         u.id AS u_id,
         u.name AS u_name,
         u.email AS u_email,
         u.currency AS u_currency,
         u.is_verified AS u_is_verified,
         u.created_at AS u_created_at,
         u.updated_at AS u_updated_at
       FROM refresh_tokens rt
       JOIN users u ON rt.user_id = u.id
       WHERE rt.token_hash = $1`,
      [tokenHash],
    );
    return res.rows[0] || null;
  }

  async revokeRefreshToken(
    tokenId: string,
    userId: string,
    db: Queryable = pool,
  ): Promise<boolean> {
    const res = await db.query(
      `UPDATE refresh_tokens
       SET revoked_at = NOW()
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [tokenId, userId],
    );
    return (res.rowCount ?? 0) === 1;
  }

  async revokeRefreshTokenByHash(tokenHash: string, db: Queryable = pool): Promise<void> {
    await db.query(
      `UPDATE refresh_tokens
       SET revoked_at = NOW()
       WHERE token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash],
    );
  }

  async revokeAllUserRefreshTokens(userId: string, db: Queryable = pool): Promise<void> {
    await db.query(
      `UPDATE refresh_tokens
       SET revoked_at = NOW()
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
  }

  async updateUserProfile(
    userId: string,
    data: UpdateUserProfileData,
    db: Queryable = pool,
  ): Promise<UserRow | null> {
    const res = await db.query<UserRow>(
      `UPDATE users
       SET name = COALESCE($2, name),
           currency = COALESCE(UPPER($3), currency),
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, name, email, password_hash, currency, is_verified, created_at, updated_at`,
      [userId, data.name ?? null, data.currency ?? null],
    );
    return res.rows[0] || null;
  }

  async updateUserPassword(
    userId: string,
    passwordHash: string,
    db: Queryable = pool,
  ): Promise<void> {
    await db.query(
      `UPDATE users
       SET password_hash = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [userId, passwordHash],
    );
  }

  async createPasswordResetToken(
    data: CreatePasswordResetTokenData,
    db: Queryable = pool,
  ): Promise<PasswordResetTokenRow> {
    const res = await db.query<PasswordResetTokenRow>(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)
       RETURNING id, user_id, token_hash, expires_at, used_at, created_at`,
      [data.userId, data.tokenHash, data.expiresAt],
    );
    return res.rows[0];
  }

  async findPasswordResetTokenByHash(
    tokenHash: string,
    db: Queryable = pool,
  ): Promise<PasswordResetTokenRow | null> {
    const res = await db.query<PasswordResetTokenRow>(
      `SELECT id, user_id, token_hash, expires_at, used_at, created_at
       FROM password_reset_tokens
       WHERE token_hash = $1`,
      [tokenHash],
    );
    return res.rows[0] || null;
  }

  async markPasswordResetTokenUsed(
    tokenId: string,
    userId: string,
    db: Queryable = pool,
  ): Promise<boolean> {
    const res = await db.query(
      `UPDATE password_reset_tokens
       SET used_at = NOW()
       WHERE id = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > NOW()`,
      [tokenId, userId],
    );
    return (res.rowCount ?? 0) === 1;
  }

  async invalidateUserPasswordResetTokens(
    userId: string,
    db: Queryable = pool,
  ): Promise<void> {
    await db.query(
      `UPDATE password_reset_tokens
       SET used_at = NOW()
       WHERE user_id = $1 AND used_at IS NULL`,
      [userId],
    );
  }
}

export const authRepo = new AuthRepository();

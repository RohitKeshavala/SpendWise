# AGENTS.md — SpendWise Engineering Rules

These rules apply to every task and pull request in this repository.

## Architecture & Scope
- Backend lives in `backend/src/modules/<feature>/` with small, cohesive files: `*.routes.ts`, `*.controller.ts`, `*.service.ts`, `*.repo.ts`, `*.schema.ts`.
- Frontend lives in `frontend/src/app/features/<feature>/` using standalone Angular components, **Angular Material** (`@angular/material`), signals, and typed DTOs from `core/models/`.
- Keep every PR small and focused (target 2–5 files per issue when practical).

## Database & Security (PostgreSQL 16)
- Use `UUID` primary keys, `TIMESTAMPTZ` timestamps, and `BIGINT amount_cents` for all monetary values. **Never use floating-point math for money.**
- Always use parameterized SQL queries (`$1`, `$2`, ...). Never interpolate user input into SQL.
- Scope every user-owned table query (`SELECT`, `UPDATE`, `DELETE`) by `WHERE user_id = $1` (with `user_id` indexed).
- Wrap multi-step balance, transfer, and goal contribution updates in explicit database transactions (`BEGIN` / `COMMIT` / `ROLLBACK`).
- Validate all request `body`, `query`, and `params` with **Zod** before reaching service/repo logic.
- Auth tokens: short-lived access JWT (15m) in `Authorization: Bearer` header; opaque rotating refresh token (7d) stored SHA-256 hashed in `refresh_tokens` and sent via `httpOnly; SameSite=Lax` cookie (`Secure` in production).
- Hash passwords with `bcrypt` or `argon2` and verify in constant time. Never log secrets, passwords, or raw tokens.
- CSV exports must neutralize formula injection (prefix cells starting with `=`, `+`, `-`, `@`, tab, or CR with `'`).
**Database Migrations:** For database schema changes, add a new migration file following the repository's naming convention instead of editing already-committed migrations (unless explicitly fixing a new unmerged migration).

## Testing & Verification
- Write backend tests with mocked database queries (mock the `pg` pool/query layer so tests run fast without a live PostgreSQL server).
- Verify all changed builds, lint checks, and tests pass before finishing.

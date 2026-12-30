# SpendWise

Personal Finance & Budget Tracker built with **Angular**, **Node.js / Express**, **TypeScript**, and **PostgreSQL 16**.

## Features

- **Full Authentication**: Registration, login, rotating refresh tokens (`httpOnly` cookies), logout / logout-all, forgot & reset password, profile & password change.
- **Accounts**: Cash, Bank, Credit Card, and Wallet balance tracking.
- **Categories**: Default starter categories plus custom income & expense categories.
- **Transactions**: Unified Income, Expense, and Transfer records with search, filtering, and pagination.
- **Dashboard**: KPI cards, 6-month income vs. expense trend, category breakdown, active budget alerts, and recent transactions.
- **Budgets**: Monthly category limits with warning (80%) and exceeded (100%) indicators.
- **Recurring Rules**: Daily, weekly, and monthly auto-scheduled transactions.
- **Savings Goals**: Target tracking with transactional contributions.
- **Reports**: Formula-injection-safe CSV export and validated CSV import.

## Repository Structure

```text
spendwise/
├── package.json                       # Root scripts (build, test, lint, db:migrate)
├── .env.example                       # Environment variable template (never commit .env)
├── docker-compose.yml                 # Local PostgreSQL 16 (optional for local dev)
├── .github/
│   └── workflows/
│       ├── ci.yml                     # Build + test with postgres:16 service
│       └── ai-review.yml              # PR_Review_Bot (pr-review + issue-to-pr)
│
├── backend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── src/
│   │   ├── server.ts                  # Bootstraps DB check & HTTP server
│   │   ├── app.ts                     # Express setup (helmet, cors, cookies, routes, error handler)
│   │   ├── config/
│   │   │   └── env.ts                 # Zod-validated env config
│   │   ├── db/
│   │   │   ├── pool.ts                # pg Pool + query/transaction helpers
│   │   │   ├── migrate.ts             # Simple SQL migration runner
│   │   │   └── migrations/
│   │   │       ├── 001_auth_and_users.sql
│   │   │       ├── 002_accounts_categories.sql
│   │   │       ├── 003_transactions_budgets.sql
│   │   │       └── 004_recurring_goals.sql
│   │   ├── middleware/
│   │   │   ├── auth.ts                # Verify access JWT -> req.user
│   │   │   ├── validate.ts            # Zod request body/query/params validator
│   │   │   ├── rateLimit.ts           # Stricter limits on /auth/* endpoints
│   │   │   └── errorHandler.ts        # Central error class + JSON responses
│   │   ├── modules/                   # 1 small self-contained folder per feature
│   │   │   ├── auth/                  # routes, controller, service, repo, schema
│   │   │   ├── accounts/              # Cash, Bank, Credit Card, Wallet
│   │   │   ├── categories/            # Income & Expense categories (defaults + custom)
│   │   │   ├── transactions/          # Unified Income, Expense & Transfer records
│   │   │   ├── budgets/               # Monthly limits per category + alert %
│   │   │   ├── recurring/             # Daily/weekly/monthly scheduled rules
│   │   │   ├── goals/                 # Savings goals & contributions
│   │   │   ├── dashboard/             # Summary KPIs, trends, breakdowns, alerts
│   │   │   └── reports/               # Safe CSV export & validated CSV import
│   │   └── utils/
│   │       ├── crypto.ts              # Password hashing & token hashing
│   │       ├── jwt.ts                 # Sign/verify access & refresh tokens
│   │       ├── money.ts               # Integer-cents helpers (no float math)
│   │       └── csv.ts                 # Safe CSV escaping (neutralize = + - @)
│   └── tests/
│       ├── helpers/
│       │   └── testDb.ts              # Isolated test DB setup/cleanup
│       ├── auth.test.ts
│       ├── transactions.test.ts
│       ├── budgets.test.ts
│       ├── dashboard.test.ts
│       └── reports.test.ts
│
└── frontend/
    ├── package.json
    ├── angular.json
    └── src/
        ├── environments/
        │   ├── environment.ts
        │   └── environment.prod.ts
        └── app/
            ├── app.config.ts
            ├── app.routes.ts
            ├── core/
            │   ├── auth/              # auth.service, auth.guard, guest.guard, auth.interceptor
            │   ├── models/            # Shared TS interfaces matching API DTOs
            │   └── services/          # api-error.service, theme.service, toast.service
            ├── shared/
            │   ├── layout/            # Navbar, sidebar, mobile menu shell
            │   ├── components/        # Confirm modal, pagination, empty state, currency pipe
            │   └── utils/             # Date & money formatters
            └── features/
                ├── auth/              # Login, Register, Forgot/Reset Password, Profile
                ├── dashboard/         # KPI cards, income vs expense chart, budget alerts, recent list
                ├── transactions/      # Unified table, filters, search, add/edit modal
                ├── accounts/          # Wallets/bank accounts list + balance cards
                ├── categories/        # Income & expense category manager
                ├── budgets/           # Monthly budget cards + 80%/100% progress bars
                ├── recurring/         # Recurring rules CRUD
                ├── goals/             # Savings goals + deposit tracker
                └── reports/           # Monthly breakdown, CSV export/import
```

## Phased Roadmap

1. **Phase 1 — Foundation**: Root scripts, Express + Angular scaffold, health endpoint, PostgreSQL pool, migration runner, and SQL schemas (`001`–`004`).
2. **Phase 2 — Full Auth**: Backend auth module + tests, Angular auth pages, `auth.interceptor.ts` (auto-refresh), guards, and profile page.
3. **Phase 3 — Core Finance**: Accounts, Categories, and unified Transactions (Income, Expense, Transfer with filters/pagination).
4. **Phase 4 — Dashboard & Planning**: Dashboard KPIs/charts, monthly Budgets with alerts, Recurring Rules, and Savings Goals.
5. **Phase 5 — Reports & Polish**: Safe CSV export/import, dark/light theme, mobile responsiveness, and integration tests.

## Getting Started

1. Copy `.env.example` to `.env` and fill in your local values.
2. Start PostgreSQL 16 (locally or via `docker-compose.yml` once added).
3. Install dependencies, run migrations, and start the backend and frontend dev servers (added in Phase 1).

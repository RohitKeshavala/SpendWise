// Shared TypeScript DTO interfaces matching backend API contracts

export type CurrencyCode = string; // e.g. 'USD', 'EUR', 'GBP'
export type UserRole = 'user' | 'admin';

export interface UserDto {
  id: string;
  name: string;
  email: string;
  currency: CurrencyCode;
  isVerified: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
  currency?: CurrencyCode;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface UpdateProfileRequest {
  name?: string;
  currency?: CurrencyCode;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface ForgotPasswordRequest {
  email: string;
}

export interface ResetPasswordRequest {
  token: string;
  password: string;
}

export interface AuthResponse {
  user: UserDto;
  accessToken: string;
}

export interface RefreshResponse {
  accessToken: string;
}

export interface UserResponse {
  user: UserDto;
}

export interface MessageResponse {
  message: string;
}

export type AccountType = 'cash' | 'bank' | 'card' | 'wallet';

export interface AccountDto {
  id: string;
  userId: string;
  name: string;
  type: AccountType;
  openingBalanceCents: number;
  currentBalanceCents?: number;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CategoryType = 'income' | 'expense';

export interface CategoryDto {
  id: string;
  userId: string | null;
  name: string;
  type: CategoryType;
  color?: string | null;
  icon?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TransactionType = 'income' | 'expense' | 'transfer';

export interface TransactionDto {
  id: string;
  userId: string;
  accountId: string;
  transferAccountId?: string | null;
  categoryId?: string | null;
  type: TransactionType;
  amountCents: number;
  occurredOn: string;
  note?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BudgetDto {
  id: string;
  userId: string;
  categoryId: string;
  month: string; // YYYY-MM
  limitCents: number;
  alertPercent: number;
  spentCents?: number;
  createdAt: string;
  updatedAt: string;
}

export type RecurringFrequency = 'daily' | 'weekly' | 'monthly';

export interface RecurringRuleDto {
  id: string;
  userId: string;
  accountId: string;
  categoryId?: string | null;
  type: 'income' | 'expense';
  amountCents: number;
  frequency: RecurringFrequency;
  nextRunOn: string;
  lastRunOn?: string | null;
  note?: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SavingsGoalStatus = 'active' | 'completed' | 'archived';

export interface SavingsGoalDto {
  id: string;
  userId: string;
  name: string;
  targetCents: number;
  currentCents: number;
  deadline?: string | null;
  status: SavingsGoalStatus;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardSummaryDto {
  totalBalanceCents: number;
  monthlyIncomeCents: number;
  monthlyExpenseCents: number;
  savingsProgressPercent: number;
  recentTransactions: TransactionDto[];
  activeBudgets: BudgetDto[];
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

import { HttpErrorResponse } from '@angular/common/http';
import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { ApiErrorResponse } from '../../core/models/dto.model';

export interface CurrencyOption {
  code: string;
  label: string;
}

export const SUPPORTED_CURRENCIES: readonly CurrencyOption[] = [
  { code: 'USD', label: 'USD — US Dollar ($)' },
  { code: 'EUR', label: 'EUR — Euro (€)' },
  { code: 'GBP', label: 'GBP — British Pound (£)' },
  { code: 'CAD', label: 'CAD — Canadian Dollar (C$)' },
  { code: 'AUD', label: 'AUD — Australian Dollar (A$)' },
  { code: 'JPY', label: 'JPY — Japanese Yen (¥)' },
  { code: 'CHF', label: 'CHF — Swiss Franc (CHF)' },
  { code: 'INR', label: 'INR — Indian Rupee (₹)' },
  { code: 'NZD', label: 'NZD — New Zealand Dollar (NZ$)' },
  { code: 'SGD', label: 'SGD — Singapore Dollar (S$)' },
];

export const strongPasswordValidator: ValidatorFn = (
  control: AbstractControl,
): ValidationErrors | null => {
  const value = control.value;
  if (typeof value !== 'string' || value.length === 0) {
    return null;
  }

  const errors: ValidationErrors = {};
  if (value.length < 8) {
    errors['minlength'] = { requiredLength: 8, actualLength: value.length };
  }
  if (value.length > 128) {
    errors['maxlength'] = { requiredLength: 128, actualLength: value.length };
  }
  if (!/[a-z]/.test(value)) {
    errors['lowercase'] = true;
  }
  if (!/[A-Z]/.test(value)) {
    errors['uppercase'] = true;
  }
  if (!/\d/.test(value)) {
    errors['digit'] = true;
  }

  return Object.keys(errors).length > 0 ? errors : null;
};

export function passwordMatchValidator(
  passwordControlName: string,
  confirmControlName: string,
): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null => {
    const password = group.get(passwordControlName)?.value as string | null | undefined;
    const confirm = group.get(confirmControlName)?.value as string | null | undefined;

    if (!password || !confirm) {
      return null;
    }

    return password === confirm ? null : { passwordMismatch: true };
  };
}

export function passwordDifferentValidator(
  currentControlName: string,
  newControlName: string,
): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null => {
    const current = group.get(currentControlName)?.value as string | null | undefined;
    const next = group.get(newControlName)?.value as string | null | undefined;

    if (!current || !next) {
      return null;
    }

    return current === next ? { passwordSame: true } : null;
  };
}

export function extractApiErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as Partial<ApiErrorResponse> | { message?: string } | null;
    if (body && typeof body === 'object') {
      if ('error' in body && body.error && typeof body.error.message === 'string') {
        return body.error.message;
      }
      if ('message' in body && typeof body.message === 'string') {
        return body.message;
      }
    }
    if (err.status === 0) {
      return 'Unable to reach the server. Please check your connection and try again.';
    }
  }
  return fallback;
}

export function getInitials(name: string | null | undefined): string {
  if (!name) {
    return 'SW';
  }
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return 'SW';
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

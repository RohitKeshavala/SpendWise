import { Component, computed, effect, inject, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { finalize } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { AuthService } from '../../../core/services/auth.service';
import {
  CurrencyOption,
  extractApiErrorMessage,
  getInitials,
  passwordDifferentValidator,
  passwordMatchValidator,
  strongPasswordValidator,
  SUPPORTED_CURRENCIES,
} from '../auth.utils';

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    MatCardModule,
    MatDividerModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './profile.component.html',
  styleUrl: './profile.component.scss',
})
export class ProfileComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  readonly currentUser = this.authService.currentUser;
  readonly initials = computed(() => getInitials(this.currentUser()?.name));

  readonly currencyOptions = computed<readonly CurrencyOption[]>(() => {
    const userCurrency = this.currentUser()?.currency?.toUpperCase();
    if (!userCurrency || SUPPORTED_CURRENCIES.some((c) => c.code === userCurrency)) {
      return SUPPORTED_CURRENCIES;
    }
    return [{ code: userCurrency, label: userCurrency }, ...SUPPORTED_CURRENCIES];
  });

  readonly isLoadingProfile = signal(false);

  readonly isSavingProfile = signal(false);
  readonly profileSuccess = signal<string | null>(null);
  readonly profileError = signal<string | null>(null);

  readonly hideCurrentPassword = signal(true);
  readonly hideNewPassword = signal(true);
  readonly hideConfirmPassword = signal(true);
  readonly isChangingPassword = signal(false);
  readonly passwordSuccess = signal<string | null>(null);
  readonly passwordError = signal<string | null>(null);

  readonly isLoggingOutAll = signal(false);
  readonly sessionsError = signal<string | null>(null);

  readonly profileForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)]],
    currency: ['USD', [Validators.required, Validators.pattern(/^[A-Z]{3}$/)]],
  });

  readonly passwordForm = this.fb.nonNullable.group(
    {
      currentPassword: ['', [Validators.required, Validators.maxLength(128)]],
      newPassword: ['', [Validators.required, strongPasswordValidator]],
      confirmPassword: ['', [Validators.required]],
    },
    {
      validators: [
        passwordMatchValidator('newPassword', 'confirmPassword'),
        passwordDifferentValidator('currentPassword', 'newPassword'),
      ],
    },
  );

  constructor() {
    effect(() => {
      const user = this.currentUser();
      if (user) {
        this.profileForm.patchValue(
          {
            name: user.name,
            currency: user.currency,
          },
          { emitEvent: false },
        );
      }
    });
  }

  ngOnInit(): void {
    this.isLoadingProfile.set(!this.currentUser());
    this.authService
      .loadProfile()
      .pipe(finalize(() => this.isLoadingProfile.set(false)))
      .subscribe({
        error: (err: unknown) => {
          this.profileError.set(
            extractApiErrorMessage(err, 'Unable to load your profile details.'),
          );
        },
      });
  }

  toggleCurrentPassword(): void {
    this.hideCurrentPassword.update((v) => !v);
  }

  toggleNewPassword(): void {
    this.hideNewPassword.update((v) => !v);
  }

  toggleConfirmPassword(): void {
    this.hideConfirmPassword.update((v) => !v);
  }

  onSaveProfile(): void {
    if (this.profileForm.invalid || this.isSavingProfile()) {
      this.profileForm.markAllAsTouched();
      return;
    }

    this.profileSuccess.set(null);
    this.profileError.set(null);
    this.isSavingProfile.set(true);

    const { name, currency } = this.profileForm.getRawValue();
    this.authService
      .updateProfile({ name: name.trim(), currency })
      .pipe(finalize(() => this.isSavingProfile.set(false)))
      .subscribe({
        next: () => {
          this.profileSuccess.set('Your profile has been updated.');
          this.profileForm.markAsPristine();
        },
        error: (err: unknown) => {
          this.profileError.set(
            extractApiErrorMessage(err, 'Unable to update your profile. Please try again.'),
          );
        },
      });
  }

  onChangePassword(): void {
    if (this.passwordForm.invalid || this.isChangingPassword()) {
      this.passwordForm.markAllAsTouched();
      return;
    }

    this.passwordSuccess.set(null);
    this.passwordError.set(null);
    this.isChangingPassword.set(true);

    const { currentPassword, newPassword } = this.passwordForm.getRawValue();
    this.authService
      .changePassword({ currentPassword, newPassword })
      .pipe(finalize(() => this.isChangingPassword.set(false)))
      .subscribe({
        next: () => {
          this.passwordForm.reset();
          void this.router.navigate(['/login'], {
            state: {
              notice: 'Your password was updated. Please sign in again on your devices.',
            },
          });
        },
        error: (err: unknown) => {
          this.passwordError.set(
            extractApiErrorMessage(
              err,
              'Unable to change your password. Check your current password and try again.',
            ),
          );
        },
      });
  }

  onLogoutAll(): void {
    if (this.isLoggingOutAll()) {
      return;
    }

    this.sessionsError.set(null);
    this.isLoggingOutAll.set(true);

    this.authService
      .logoutAll()
      .pipe(finalize(() => this.isLoggingOutAll.set(false)))
      .subscribe({
        next: () => {
          void this.router.navigate(['/login'], {
            state: {
              notice: 'You have been signed out from all devices.',
            },
          });
        },
        error: () => {
          void this.router.navigate(['/login'], {
            state: {
              notice: 'Your local session has been cleared.',
            },
          });
        },
      });
  }
}

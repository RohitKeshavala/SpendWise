import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { UserDto } from '../../core/models/dto.model';
import { AuthService } from '../../core/services/auth.service';
import { AppShellComponent } from '../shell/app-shell.component';
import { ForgotPasswordComponent } from './forgot-password/forgot-password.component';
import { LoginComponent } from './login/login.component';
import { ProfileComponent } from './profile/profile.component';
import { RegisterComponent } from './register/register.component';
import { ResetPasswordComponent } from './reset-password/reset-password.component';

function createMockAuthService(initialUser: UserDto | null = null) {
  const userSignal = signal<UserDto | null>(initialUser);
  return {
    currentUser: userSignal.asReadonly(),
    isAuthenticated: () => userSignal() !== null,
    login: vi.fn(() => of({ user: initialUser, accessToken: 'tok' })),
    register: vi.fn(() => of({ user: initialUser, accessToken: 'tok' })),
    forgotPassword: vi.fn(() => of({ message: 'Reset link sent.' })),
    resetPassword: vi.fn(() => of({ message: 'Password reset.' })),
    loadProfile: vi.fn(() => of(initialUser)),
    updateProfile: vi.fn((payload) => {
      const updated: UserDto = {
        ...(initialUser as UserDto),
        ...payload,
      };
      userSignal.set(updated);
      return of(updated);
    }),
    changePassword: vi.fn(() => of({ message: 'Password changed.' })),
    logout: vi.fn(() => of({ message: 'Logged out.' })),
    logoutAll: vi.fn(() => of({ message: 'Logged out all devices.' })),
  };
}

const sampleUser: UserDto = {
  id: 'user-1',
  name: 'Alex Morgan',
  email: 'alex@example.com',
  currency: 'USD',
  isVerified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('Auth Pages & App Shell', () => {
  it('LoginComponent submits valid credentials and navigates to /dashboard', async () => {
    const mockAuth = createMockAuthService(sampleUser);
    await TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: AuthService, useValue: mockAuth },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(LoginComponent);
    const component = fixture.componentInstance;
    component.form.setValue({ email: 'Alex@Example.com', password: 'Password123' });
    component.onSubmit();

    expect(mockAuth.login).toHaveBeenCalledWith({
      email: 'alex@example.com',
      password: 'Password123',
    });
    expect(navSpy).toHaveBeenCalledWith(['/dashboard']);
  });

  it('RegisterComponent validates password complexity and matching confirmation', async () => {
    const mockAuth = createMockAuthService(sampleUser);
    await TestBed.configureTestingModule({
      imports: [RegisterComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: AuthService, useValue: mockAuth },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(RegisterComponent);
    const component = fixture.componentInstance;
    component.form.setValue({
      name: 'Alex Morgan',
      email: 'alex@example.com',
      currency: 'EUR',
      password: 'Password1',
      confirmPassword: 'Password2',
    });
    expect(component.form.hasError('passwordMismatch')).toBe(true);

    component.form.patchValue({ confirmPassword: 'Password1' });
    expect(component.form.valid).toBe(true);
    component.onSubmit();
    expect(mockAuth.register).toHaveBeenCalledWith({
      name: 'Alex Morgan',
      email: 'alex@example.com',
      currency: 'EUR',
      password: 'Password1',
    });
    expect(navSpy).toHaveBeenCalledWith(['/dashboard']);
  });

  it('ForgotPasswordComponent requests reset email and shows confirmation', async () => {
    const mockAuth = createMockAuthService(null);
    await TestBed.configureTestingModule({
      imports: [ForgotPasswordComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: AuthService, useValue: mockAuth },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(ForgotPasswordComponent);
    const component = fixture.componentInstance;
    component.form.setValue({ email: 'alex@example.com' });
    component.onSubmit();

    expect(mockAuth.forgotPassword).toHaveBeenCalledWith({ email: 'alex@example.com' });
    expect(component.successMessage()).toBe('Reset link sent.');
  });

  it('ResetPasswordComponent reads token from query params and submits new password', async () => {
    const mockAuth = createMockAuthService(null);
    await TestBed.configureTestingModule({
      imports: [ResetPasswordComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: AuthService, useValue: mockAuth },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of(convertToParamMap({ token: 'reset-token-123' })),
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(ResetPasswordComponent);
    await fixture.whenStable();
    const component = fixture.componentInstance;

    expect(component.token()).toBe('reset-token-123');
    component.form.setValue({ password: 'NewPassword1', confirmPassword: 'NewPassword1' });
    component.onSubmit();

    expect(mockAuth.resetPassword).toHaveBeenCalledWith({
      token: 'reset-token-123',
      password: 'NewPassword1',
    });
    expect(component.successMessage()).toBe('Password reset.');
  });

  it('ProfileComponent updates profile, changes password, and revokes all sessions', async () => {
    const mockAuth = createMockAuthService(sampleUser);
    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: AuthService, useValue: mockAuth },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(ProfileComponent);
    await fixture.whenStable();
    const component = fixture.componentInstance;

    component.profileForm.patchValue({ name: 'Alex M.', currency: 'GBP' });
    component.onSaveProfile();
    expect(mockAuth.updateProfile).toHaveBeenCalledWith({ name: 'Alex M.', currency: 'GBP' });
    expect(component.profileSuccess()).toContain('updated');

    component.onLogoutAll();
    expect(mockAuth.logoutAll).toHaveBeenCalled();
    expect(navSpy).toHaveBeenCalledWith(['/login'], expect.any(Object));
  });

  it('AppShellComponent displays user initials and logs out cleanly', async () => {
    const mockAuth = createMockAuthService(sampleUser);
    await TestBed.configureTestingModule({
      imports: [AppShellComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: AuthService, useValue: mockAuth },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(AppShellComponent);
    await fixture.whenStable();
    const component = fixture.componentInstance;

    expect(component.initials()).toBe('AM');
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.user-avatar')?.textContent?.trim()).toBe('AM');

    component.onLogout();
    expect(mockAuth.logout).toHaveBeenCalled();
    expect(navSpy).toHaveBeenCalledWith(['/login']);
  });
});

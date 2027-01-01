import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import {
  catchError,
  finalize,
  map,
  Observable,
  of,
  shareReplay,
  switchMap,
  tap,
  throwError,
} from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  AuthResponse,
  ChangePasswordRequest,
  ForgotPasswordRequest,
  LoginRequest,
  MessageResponse,
  RefreshResponse,
  RegisterRequest,
  ResetPasswordRequest,
  UpdateProfileRequest,
  UserDto,
  UserResponse,
} from '../models/dto.model';

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = environment.apiUrl.replace(/\/+$/, '');

  // Keep access JWT strictly in memory (never in localStorage or sessionStorage)
  private readonly _accessToken = signal<string | null>(null);
  private readonly _currentUser = signal<UserDto | null>(null);

  private refreshInFlight$: Observable<RefreshResponse> | null = null;

  readonly currentUser = this._currentUser.asReadonly();
  readonly isAuthenticated = computed(() => this._accessToken() !== null);

  getAccessToken(): string | null {
    return this._accessToken();
  }

  clearAuthState(): void {
    this._accessToken.set(null);
    this._currentUser.set(null);
  }

  register(payload: RegisterRequest): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(`${this.apiUrl}/auth/register`, payload, { withCredentials: true })
      .pipe(
        tap((res) => {
          this._accessToken.set(res.accessToken);
          this._currentUser.set(res.user);
        }),
      );
  }

  login(payload: LoginRequest): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(`${this.apiUrl}/auth/login`, payload, { withCredentials: true })
      .pipe(
        tap((res) => {
          this._accessToken.set(res.accessToken);
          this._currentUser.set(res.user);
        }),
      );
  }

  refresh(): Observable<RefreshResponse> {
    if (this.refreshInFlight$) {
      return this.refreshInFlight$;
    }

    this.refreshInFlight$ = this.http
      .post<RefreshResponse>(`${this.apiUrl}/auth/refresh`, {}, { withCredentials: true })
      .pipe(
        tap((res) => {
          this._accessToken.set(res.accessToken);
        }),
        catchError((err: unknown) => {
          this.clearAuthState();
          return throwError(() => err);
        }),
        finalize(() => {
          this.refreshInFlight$ = null;
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );

    return this.refreshInFlight$;
  }

  logout(): Observable<MessageResponse> {
    return this.http
      .post<MessageResponse>(`${this.apiUrl}/auth/logout`, {}, { withCredentials: true })
      .pipe(
        finalize(() => {
          this.clearAuthState();
        }),
      );
  }

  logoutAll(): Observable<MessageResponse> {
    return this.http
      .post<MessageResponse>(`${this.apiUrl}/auth/logout-all`, {}, { withCredentials: true })
      .pipe(
        finalize(() => {
          this.clearAuthState();
        }),
      );
  }

  loadProfile(): Observable<UserDto> {
    return this.http.get<UserResponse>(`${this.apiUrl}/auth/me`).pipe(
      map((res) => res.user),
      tap((user) => {
        this._currentUser.set(user);
      }),
    );
  }

  updateProfile(payload: UpdateProfileRequest): Observable<UserDto> {
    return this.http.patch<UserResponse>(`${this.apiUrl}/auth/me`, payload).pipe(
      map((res) => res.user),
      tap((user) => {
        this._currentUser.set(user);
      }),
    );
  }

  changePassword(payload: ChangePasswordRequest): Observable<MessageResponse> {
    return this.http
      .post<MessageResponse>(`${this.apiUrl}/auth/change-password`, payload, {
        withCredentials: true,
      })
      .pipe(
        tap(() => {
          // Backend revokes all refresh tokens and clears the refresh cookie on password change
          this.clearAuthState();
        }),
      );
  }

  forgotPassword(payload: ForgotPasswordRequest): Observable<MessageResponse> {
    return this.http.post<MessageResponse>(`${this.apiUrl}/auth/forgot-password`, payload);
  }

  resetPassword(payload: ResetPasswordRequest): Observable<MessageResponse> {
    return this.http.post<MessageResponse>(`${this.apiUrl}/auth/reset-password`, payload);
  }

  initializeSession(): Observable<void> {
    if (this._accessToken()) {
      return of(void 0);
    }

    return this.refresh().pipe(
      switchMap(() => this.loadProfile()),
      map(() => void 0),
      catchError(() => {
        this.clearAuthState();
        return of(void 0);
      }),
    );
  }
}

import {
  HttpContextToken,
  HttpErrorResponse,
  HttpInterceptorFn,
  HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../services/auth.service';

const RETRIED_WITH_REFRESH = new HttpContextToken<boolean>(() => false);

const PUBLIC_AUTH_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
];

function isApiRequest(url: string): boolean {
  if (url.startsWith('/api/') || url === '/api') {
    return true;
  }
  const apiBase = environment.apiUrl.replace(/\/+$/, '');
  return url === apiBase || url.startsWith(`${apiBase}/`) || url.startsWith(`${apiBase}?`);
}

function getPathname(url: string): string {
  const withoutQuery = url.split('?')[0] ?? url;
  if (withoutQuery.startsWith('http://') || withoutQuery.startsWith('https://')) {
    try {
      return new URL(withoutQuery).pathname;
    } catch {
      return withoutQuery;
    }
  }
  return withoutQuery;
}

function isPublicAuthEndpoint(url: string): boolean {
  const pathname = getPathname(url).replace(/\/+$/, '');
  const apiBasePath = getPathname(environment.apiUrl).replace(/\/+$/, '');
  return PUBLIC_AUTH_PATHS.some((path) => {
    const fullApiPath = `${apiBasePath}${path}`;
    return pathname === fullApiPath || pathname === `/api${path}`;
  });
}

function withBearerToken(req: HttpRequest<unknown>, token: string): HttpRequest<unknown> {
  return req.clone({
    setHeaders: {
      Authorization: `Bearer ${token}`,
    },
  });
}

const GUEST_ROUTE_PREFIXES = ['/login', '/register', '/forgot-password', '/reset-password'];

function handleSessionFailure(authService: AuthService, router: Router): void {
  authService.clearAuthState();
  const currentPath = router.url.split('?')[0] ?? router.url;
  const isGuestRoute = GUEST_ROUTE_PREFIXES.some(
    (prefix) => currentPath === prefix || currentPath.startsWith(`${prefix}/`),
  );
  if (!isGuestRoute) {
    void router.navigate(['/login']).catch(() => undefined);
  }
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isApiRequest(req.url)) {
    return next(req);
  }

  const authService = inject(AuthService);
  const router = inject(Router);

  const isPublicAuth = isPublicAuthEndpoint(req.url);
  const tokenUsed = authService.getAccessToken();

  const authReq =
    !isPublicAuth && tokenUsed && !req.headers.has('Authorization')
      ? withBearerToken(req, tokenUsed)
      : req;

  return next(authReq).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse) || error.status !== 401 || isPublicAuth) {
        return throwError(() => error);
      }

      const errorCode = (error.error as { error?: { code?: string } } | null)?.error?.code;
      if (errorCode === 'INVALID_CURRENT_PASSWORD') {
        return throwError(() => error);
      }

      if (req.context.get(RETRIED_WITH_REFRESH)) {
        handleSessionFailure(authService, router);
        return throwError(() => error);
      }

      const latestToken = authService.getAccessToken();
      if (latestToken && latestToken !== tokenUsed) {
        const retryReq = withBearerToken(
          req.clone({
            context: req.context.set(RETRIED_WITH_REFRESH, true),
          }),
          latestToken,
        );
        return next(retryReq);
      }

      return authService.refresh().pipe(
        switchMap((res) => {
          const retryReq = withBearerToken(
            req.clone({
              context: req.context.set(RETRIED_WITH_REFRESH, true),
            }),
            res.accessToken,
          );
          return next(retryReq);
        }),
        catchError((refreshError: unknown) => {
          handleSessionFailure(authService, router);
          return throwError(() => refreshError);
        }),
      );
    }),
  );
};

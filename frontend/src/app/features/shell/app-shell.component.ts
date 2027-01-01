import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { filter, finalize, map, startWith } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { AuthService } from '../../core/services/auth.service';
import { getInitials } from '../auth/auth.utils';

interface NavItem {
  label: string;
  route: string;
  icon: string;
}

@Component({
  selector: 'app-shell',
  standalone: true,
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatSidenavModule,
    MatToolbarModule,
    MatListModule,
    MatButtonModule,
    MatIconModule,
    MatDividerModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './app-shell.component.html',
  styleUrl: './app-shell.component.scss',
})
export class AppShellComponent {
  private readonly breakpointObserver = inject(BreakpointObserver);
  private readonly router = inject(Router);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  readonly navItems: readonly NavItem[] = [
    { label: 'Dashboard', route: '/dashboard', icon: 'dashboard' },
    { label: 'Profile & Settings', route: '/profile', icon: 'manage_accounts' },
  ];

  readonly currentUser = this.authService.currentUser;
  readonly initials = computed(() => getInitials(this.currentUser()?.name));
  readonly isMobile = signal(false);
  readonly sidenavOpened = signal(true);
  readonly pageTitle = signal('Dashboard');
  readonly isLoggingOut = signal(false);

  constructor() {
    this.breakpointObserver
      .observe(['(max-width: 959.98px)'])
      .pipe(
        map((result) => result.matches),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((mobile) => {
        this.isMobile.set(mobile);
        this.sidenavOpened.set(!mobile);
      });

    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        startWith(null),
        map(() => this.readActiveRouteTitle()),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((title) => {
        this.pageTitle.set(title);
      });
  }

  private readActiveRouteTitle(): string {
    let route: ActivatedRoute | null = this.activatedRoute;
    while (route?.firstChild) {
      route = route.firstChild;
    }
    return (route?.snapshot.data['title'] as string | undefined) ?? 'SpendWise';
  }

  onNavItemSelected(): void {
    if (this.isMobile()) {
      this.sidenavOpened.set(false);
    }
  }

  toggleSidenav(): void {
    this.sidenavOpened.update((open) => !open);
  }

  onLogout(): void {
    if (this.isLoggingOut()) {
      return;
    }
    this.isLoggingOut.set(true);
    this.authService
      .logout()
      .pipe(finalize(() => this.isLoggingOut.set(false)))
      .subscribe({
        next: () => {
          void this.router.navigate(['/login']);
        },
        error: () => {
          void this.router.navigate(['/login']);
        },
      });
  }
}

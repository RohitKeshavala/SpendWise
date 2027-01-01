import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [RouterLink, MatCardModule, MatButtonModule, MatIconModule],
  template: `
    <div class="dashboard-welcome">
      <mat-card appearance="outlined" class="welcome-card">
        <div class="welcome-header">
          <div class="welcome-icon">
            <mat-icon>waving_hand</mat-icon>
          </div>
          <div>
            <h1>Welcome back, {{ firstName() }}</h1>
            <p>Your SpendWise workspace is ready. Manage your account details and security settings anytime.</p>
          </div>
        </div>
        <div class="welcome-actions">
          <a mat-flat-button color="primary" routerLink="/profile">
            <mat-icon>manage_accounts</mat-icon>
            Profile &amp; Settings
          </a>
        </div>
      </mat-card>
    </div>
  `,
  styles: `
    .dashboard-welcome {
      max-width: 760px;
    }

    .welcome-card {
      padding: 28px;
      border: 1px solid var(--color-neutral-200) !important;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }

    .welcome-header {
      display: flex;
      align-items: flex-start;
      gap: 16px;
    }

    .welcome-icon {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: var(--color-primary-50);
      color: var(--color-primary-600);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    h1 {
      margin: 0 0 6px;
      font-size: 1.375rem;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--color-neutral-900);
    }

    p {
      margin: 0;
      color: var(--color-neutral-700);
      line-height: 1.5;
    }

    .welcome-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
    }
  `,
})
export class DashboardComponent {
  private readonly authService = inject(AuthService);

  readonly firstName = computed(() => {
    const fullName = this.authService.currentUser()?.name?.trim();
    if (!fullName) {
      return 'there';
    }
    return fullName.split(/\s+/)[0];
  });
}

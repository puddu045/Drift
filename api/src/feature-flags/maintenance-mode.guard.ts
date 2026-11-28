import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Request } from 'express';

import type { AuthenticatedUser } from '../auth/current-user.js';
import { FeatureFlagsService } from './feature-flags.service.js';

/**
 * Requests that must keep working during maintenance even for a signed-in
 * non-admin user — "preserve access to reporting, safety information and
 * account recovery wherever possible during restrictions or maintenance."
 */
const ALLOWLIST: { method: string; path: string }[] = [
  { method: 'POST', path: '/reports' },
  { method: 'DELETE', path: '/profiles/me' },
];

/**
 * Global guard (registered in FeatureFlagsModule) — runs after
 * AuthenticationModule's guard, so `request.user` is already populated.
 * Admins always pass, regardless of the allowlist above, so there's always
 * a way to turn maintenance mode back off from the admin portal.
 */
@Injectable()
export class MaintenanceModeGuard implements CanActivate {
  constructor(private readonly flags: FeatureFlagsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    if (req.user?.role === 'admin') return true;
    if (ALLOWLIST.some((r) => r.method === req.method && req.path === r.path)) return true;
    if (!(await this.flags.isEnabled('maintenance_mode'))) return true;
    throw new ServiceUnavailableException('Unwritten is temporarily down for maintenance. Please try again shortly.');
  }
}

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtBearerProviderOptions,
  type JwtClaims,
} from '@nestjs/authentication';

import { UsersService } from '../users/users.service.js';
import { AdminRole, AuthenticatedUser } from './current-user.js';

const ADMIN_ROLES: readonly AdminRole[] = ['super_admin', 'moderator', 'support', 'security_admin', 'readonly_admin'];

function buildOptions(config: ConfigService): JwtBearerProviderOptions {
  const supabaseUrl = config.getOrThrow<string>('SUPABASE_URL');
  const jwks = config.get<string>('SUPABASE_JWKS_URL');
  const sharedSecret = config.get<string>('SUPABASE_JWT_SECRET');

  return {
    issuer: `${supabaseUrl}/auth/v1`,
    audience: 'authenticated',
    // Prefer the modern JWKS (asymmetric signing keys); fall back to the
    // legacy shared secret for projects that haven't migrated yet.
    ...(jwks ? { jwks } : { key: sharedSecret, allowShortSecret: true }),
  };
}

/**
 * Verifies Supabase-issued access tokens. Supabase itself owns sign-up/
 * sign-in; this only checks who is calling and provisions the local User
 * row the first time we see a valid token for that id (see UsersService).
 */
@Injectable()
export class SupabaseAuthProvider extends JwtBearerProvider<AuthenticatedUser> {
  constructor(
    config: ConfigService,
    private readonly users: UsersService,
    registry: AuthenticationRegistry,
  ) {
    super(buildOptions(config));
    registry.registerProvider(this);
  }

  async validate(claims: JwtClaims): Promise<AuthenticatedUser | null> {
    if (!claims.sub) return null;
    const appMetadata = claims.app_metadata as { role?: string; adminRole?: string } | undefined;
    const user = await this.users.ensureUser(claims.sub);
    if (user.status !== 'active') return null;
    const isAdmin = appMetadata?.role === 'admin';
    return {
      id: user.id,
      role: isAdmin ? 'admin' : 'user',
      // No adminRole claim set (every admin account configured before these
      // tiers existed) defaults to the highest tier, not the lowest — an
      // unrecognized value is never silently granted a different tier.
      adminRole: isAdmin
        ? ADMIN_ROLES.includes(appMetadata?.adminRole as AdminRole)
          ? (appMetadata!.adminRole as AdminRole)
          : 'super_admin'
        : null,
      aal: typeof claims.aal === 'string' ? claims.aal : null,
    };
  }
}

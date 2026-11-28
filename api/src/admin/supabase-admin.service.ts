import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

import { AdminRole } from '../auth/current-user.js';
import { PrismaService } from '../prisma/prisma.service.js';

export type SupabaseAdminUser = {
  id: string;
  email: string | null;
  role: 'user' | 'admin';
  adminRole: AdminRole | null;
};

export type EnrichedAdminUser = SupabaseAdminUser & { displayName: string | null; username: string | null };

/** Adds this app's own profile data (display name/username) to a list of
 * Supabase accounts — shared by anything that needs to show an admin's name
 * rather than a bare email, e.g. the Admin Roles page and the Support
 * page's assignee picker. */
export async function enrichAdminUsers(
  prisma: PrismaService,
  users: SupabaseAdminUser[],
): Promise<EnrichedAdminUser[]> {
  if (users.length === 0) return [];
  const profiles = await prisma.userProfile.findMany({
    where: { userId: { in: users.map((u) => u.id) } },
    select: { userId: true, displayName: true, username: true },
  });
  const byId = new Map(profiles.map((p) => [p.userId, p]));
  return users.map((u) => ({
    ...u,
    displayName: byId.get(u.id)?.displayName ?? null,
    username: byId.get(u.id)?.username ?? null,
  }));
}

function toAdminUser(user: { id: string; email?: string; app_metadata?: Record<string, unknown> }): SupabaseAdminUser {
  const isAdmin = user.app_metadata?.role === 'admin';
  return {
    id: user.id,
    email: user.email ?? null,
    role: isAdmin ? 'admin' : 'user',
    adminRole: isAdmin ? ((user.app_metadata?.adminRole as AdminRole) ?? 'super_admin') : null,
  };
}

/**
 * Thin wrapper around Supabase's Admin API (`service_role` key) — the only
 * way to list every user's email, create a pre-confirmed account, or change
 * `app_metadata.role`/`adminRole` on an existing one, since none of that
 * lives in this app's own database (see DECISIONS.md: Supabase owns
 * identity, this app only mirrors a bare User row).
 *
 * Unconfigured (no SUPABASE_SERVICE_ROLE_KEY) is a deliberate, safe default
 * — Admin Roles is disabled with a clear error rather than the app failing
 * to start, since every other feature works fine without this key.
 */
@Injectable()
export class SupabaseAdminService {
  private readonly logger = new Logger(SupabaseAdminService.name);
  private readonly client: SupabaseClient | null;

  constructor(config: ConfigService) {
    const url = config.get<string>('SUPABASE_URL');
    const serviceRoleKey = config.get<string>('SUPABASE_SERVICE_ROLE_KEY');
    this.client =
      url && serviceRoleKey
        ? createClient(url, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } })
        : null;
    if (!this.client) {
      this.logger.warn('SUPABASE_SERVICE_ROLE_KEY not set — Admin Roles is disabled.');
    }
  }

  private requireClient(): SupabaseClient {
    if (!this.client) {
      throw new ServiceUnavailableException(
        'Admin account management is not configured (SUPABASE_SERVICE_ROLE_KEY is not set).',
      );
    }
    return this.client;
  }

  /** Every account with app_metadata.role === 'admin'. A single page is
   * enough for a project this size; revisit with real pagination if the
   * admin team ever approaches Supabase's page size. */
  async listAdmins(): Promise<SupabaseAdminUser[]> {
    const client = this.requireClient();
    const { data, error } = await client.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (error) throw new ServiceUnavailableException(error.message);
    return data.users.map(toAdminUser).filter((u) => u.role === 'admin');
  }

  /** Users whose email contains `query` (case-insensitive) — for the "Grant
   * admin access" search. Not a Supabase-native filter (the Admin API has
   * none for email), so this fetches a page and filters here; fine at this
   * project's scale, not infinitely scalable. */
  async searchUsersByEmail(query: string): Promise<SupabaseAdminUser[]> {
    const client = this.requireClient();
    const { data, error } = await client.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (error) throw new ServiceUnavailableException(error.message);
    const needle = query.trim().toLowerCase();
    return data.users
      .filter((u) => u.email?.toLowerCase().includes(needle))
      .map(toAdminUser)
      .slice(0, 20);
  }

  async getUser(userId: string): Promise<SupabaseAdminUser | null> {
    const client = this.requireClient();
    const { data, error } = await client.auth.admin.getUserById(userId);
    if (error || !data.user) return null;
    return toAdminUser(data.user);
  }

  /** Creates a brand-new, pre-confirmed admin account — for someone who
   * doesn't have a Drift account yet. */
  async createAdmin(email: string, password: string, adminRole: AdminRole): Promise<SupabaseAdminUser> {
    const client = this.requireClient();
    const { data, error } = await client.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) throw new ServiceUnavailableException(error?.message ?? 'Could not create the account.');
    return this.setAdminRole(data.user.id, adminRole);
  }

  /** Grants admin access (at the given tier) to an existing user, or changes
   * an existing admin's tier — same operation either way. Always re-fetches
   * the current app_metadata first and merges into it, rather than
   * overwriting wholesale, so fields Supabase itself manages (e.g.
   * `provider`/`providers`) are never clobbered. */
  async setAdminRole(userId: string, adminRole: AdminRole): Promise<SupabaseAdminUser> {
    const client = this.requireClient();
    const current = await this.getRawUser(userId);
    const { data, error } = await client.auth.admin.updateUserById(userId, {
      app_metadata: { ...current?.app_metadata, role: 'admin', adminRole },
    });
    if (error || !data.user) throw new ServiceUnavailableException(error?.message ?? 'Could not update the account.');
    return toAdminUser(data.user);
  }

  /** Strips admin access without touching the underlying account — they go
   * back to being an ordinary signed-in user, not deleted or banned. */
  async revokeAdmin(userId: string): Promise<SupabaseAdminUser> {
    const client = this.requireClient();
    const current = await this.getRawUser(userId);
    const { data, error } = await client.auth.admin.updateUserById(userId, {
      app_metadata: { ...current?.app_metadata, role: 'user', adminRole: null },
    });
    if (error || !data.user) throw new ServiceUnavailableException(error?.message ?? 'Could not update the account.');
    return toAdminUser(data.user);
  }

  private async getRawUser(userId: string) {
    const client = this.requireClient();
    const { data } = await client.auth.admin.getUserById(userId);
    return data.user;
  }
}

import { Policy, type PolicyBefore } from '@nestjs/authorization';

import type { AdminRole, AuthenticatedUser } from '../auth/current-user.js';

type Ability =
  | 'viewUsers'
  | 'manageUserStatus'
  | 'viewReports'
  | 'resolveReports'
  | 'viewMessageEvidence'
  | 'viewAuditLog'
  | 'viewFeatureFlags'
  | 'manageFeatureFlags'
  | 'viewDashboard'
  | 'manageAdminRoles';

/**
 * Which of the 5 admin tiers (AdminRole) can do what. Deliberately a plain
 * table, not scattered across each ability method, so the whole permission
 * model reads in one place:
 * - Super Admin: everything.
 * - Moderator: day-to-day content moderation (user status, report
 *   resolution) — not the most sensitive data (message evidence, audit log,
 *   emergency feature flags).
 * - Customer Support: read access to help with user inquiries — no
 *   moderation actions, no sensitive data.
 * - Security Administrator: the sensitive/security-relevant actions —
 *   message evidence, audit log, emergency feature flags — plus moderation.
 * - Read-only Administrator: can view everything, can change nothing.
 */
const PERMISSIONS: Record<Ability, readonly AdminRole[]> = {
  viewUsers: ['super_admin', 'moderator', 'support', 'security_admin', 'readonly_admin'],
  manageUserStatus: ['super_admin', 'moderator', 'security_admin'],
  viewReports: ['super_admin', 'moderator', 'support', 'security_admin', 'readonly_admin'],
  resolveReports: ['super_admin', 'moderator', 'security_admin'],
  viewMessageEvidence: ['super_admin', 'security_admin'],
  viewAuditLog: ['super_admin', 'security_admin', 'readonly_admin'],
  viewFeatureFlags: ['super_admin', 'support', 'security_admin', 'readonly_admin'],
  manageFeatureFlags: ['super_admin', 'security_admin'],
  viewDashboard: ['super_admin', 'moderator', 'support', 'security_admin', 'readonly_admin'],
  // Managing who else is an admin, and at what tier, is Super Admin only —
  // granting this to any other tier would let it grant itself (or anyone)
  // a higher tier, defeating the whole point of having tiers.
  manageAdminRoles: ['super_admin'],
};

/**
 * Gates every admin route. `role`/`adminRole` come from the Supabase JWT's
 * `app_metadata` (server-only-writable — see SupabaseAuthProvider), never
 * from anything the user themselves can set.
 *
 * `before()` only decides whether this is a valid, MFA'd admin session at
 * all — it deliberately does NOT return true/false for the ability itself
 * (returning nothing lets the named ability below actually run); that's
 * what makes the 5 tiers mean something, instead of every admin bypassing
 * every check the way a single flat role did before this existed.
 *
 * REQUIRE_ADMIN_MFA=false skips the aal2 check — a temporary, explicit
 * opt-out for local setup, not a default. Unset (or anything else) keeps MFA
 * required, matching what the admin portal's own UI enforces.
 */
@Policy()
export class AdminPolicy implements PolicyBefore<AuthenticatedUser> {
  before(user: AuthenticatedUser | null) {
    if (user?.role !== 'admin' || !user.adminRole) return false;
    if (process.env.REQUIRE_ADMIN_MFA === 'false') return undefined;
    if (user.aal !== 'aal2') return false;
    return undefined;
  }

  viewUsers(user: AuthenticatedUser | null) {
    return this.allows(user, 'viewUsers');
  }

  manageUserStatus(user: AuthenticatedUser | null) {
    return this.allows(user, 'manageUserStatus');
  }

  viewReports(user: AuthenticatedUser | null) {
    return this.allows(user, 'viewReports');
  }

  resolveReports(user: AuthenticatedUser | null) {
    return this.allows(user, 'resolveReports');
  }

  viewMessageEvidence(user: AuthenticatedUser | null) {
    return this.allows(user, 'viewMessageEvidence');
  }

  viewAuditLog(user: AuthenticatedUser | null) {
    return this.allows(user, 'viewAuditLog');
  }

  viewFeatureFlags(user: AuthenticatedUser | null) {
    return this.allows(user, 'viewFeatureFlags');
  }

  manageFeatureFlags(user: AuthenticatedUser | null) {
    return this.allows(user, 'manageFeatureFlags');
  }

  viewDashboard(user: AuthenticatedUser | null) {
    return this.allows(user, 'viewDashboard');
  }

  manageAdminRoles(user: AuthenticatedUser | null) {
    return this.allows(user, 'manageAdminRoles');
  }

  private allows(user: AuthenticatedUser | null, ability: Ability) {
    return !!user?.adminRole && PERMISSIONS[ability].includes(user.adminRole);
  }
}

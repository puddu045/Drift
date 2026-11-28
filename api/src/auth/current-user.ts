// The 5 admin permission tiers — see AdminPolicy for what each can do.
// Assigned via Supabase app_metadata.adminRole (server-only writable, set
// manually per admin account; see ADMIN_PORTAL_GUIDE.md). An admin with no
// adminRole claim set defaults to 'super_admin' (see SupabaseAuthProvider) so
// existing admin accounts configured before these tiers existed keep full
// access without needing to be reconfigured.
export type AdminRole = 'super_admin' | 'moderator' | 'support' | 'security_admin' | 'readonly_admin';

// The shape @CurrentUser() resolves to for every authenticated request, once
// SupabaseAuthProvider has verified the token and (if needed) provisioned the
// local User row. `role` comes from Supabase's `app_metadata` (server-only
// writable), never `user_metadata` (user-writable) — see DECISIONS.md.
// `aal` is the token's Authenticator Assurance Level ('aal2' only once the
// session has passed an MFA challenge) — AdminPolicy requires it alongside
// role so a leaked/replayed admin token without MFA still can't reach
// /admin/*, matching what the admin portal's UI already enforces.
export type AuthenticatedUser = {
  id: string;
  role: 'user' | 'admin';
  adminRole: AdminRole | null;
  aal: string | null;
};

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthenticatedUser;
  }
}

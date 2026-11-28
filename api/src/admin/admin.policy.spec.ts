import type { AdminRole } from '../auth/current-user.js';
import { AdminPolicy } from './admin.policy.js';

describe('AdminPolicy', () => {
  const policy = new AdminPolicy();

  describe('before()', () => {
    it('lets an admin at aal2 fall through to the named ability', () => {
      expect(policy.before({ id: 'u1', role: 'admin', adminRole: 'super_admin', aal: 'aal2' })).toBeUndefined();
    });

    it("denies an admin who hasn't completed MFA (aal1)", () => {
      expect(policy.before({ id: 'u1', role: 'admin', adminRole: 'super_admin', aal: 'aal1' })).toBe(false);
    });

    it('denies a regular user even at aal2', () => {
      expect(policy.before({ id: 'u1', role: 'user', adminRole: null, aal: 'aal2' })).toBe(false);
    });

    it('denies a guest', () => {
      expect(policy.before(null)).toBe(false);
    });

    describe('REQUIRE_ADMIN_MFA=false', () => {
      const originalEnv = process.env.REQUIRE_ADMIN_MFA;
      beforeEach(() => {
        process.env.REQUIRE_ADMIN_MFA = 'false';
      });
      afterEach(() => {
        process.env.REQUIRE_ADMIN_MFA = originalEnv;
      });

      it('falls through for an admin even at aal1', () => {
        expect(policy.before({ id: 'u1', role: 'admin', adminRole: 'super_admin', aal: 'aal1' })).toBeUndefined();
      });

      it('still denies a non-admin', () => {
        expect(policy.before({ id: 'u1', role: 'user', adminRole: null, aal: 'aal2' })).toBe(false);
      });
    });
  });

  function admin(adminRole: AdminRole) {
    return { id: 'u1', role: 'admin' as const, adminRole, aal: 'aal2' };
  }

  it('super_admin can do everything', () => {
    const user = admin('super_admin');
    expect(policy.viewUsers(user)).toBe(true);
    expect(policy.manageUserStatus(user)).toBe(true);
    expect(policy.viewReports(user)).toBe(true);
    expect(policy.resolveReports(user)).toBe(true);
    expect(policy.viewMessageEvidence(user)).toBe(true);
    expect(policy.viewAuditLog(user)).toBe(true);
    expect(policy.viewFeatureFlags(user)).toBe(true);
    expect(policy.manageFeatureFlags(user)).toBe(true);
    expect(policy.viewDashboard(user)).toBe(true);
  });

  it('moderator can moderate but not see message evidence, audit log, or manage flags', () => {
    const user = admin('moderator');
    expect(policy.viewUsers(user)).toBe(true);
    expect(policy.manageUserStatus(user)).toBe(true);
    expect(policy.resolveReports(user)).toBe(true);
    expect(policy.viewMessageEvidence(user)).toBe(false);
    expect(policy.viewAuditLog(user)).toBe(false);
    expect(policy.viewFeatureFlags(user)).toBe(false);
    expect(policy.manageFeatureFlags(user)).toBe(false);
  });

  it('support can view but not moderate or see sensitive data', () => {
    const user = admin('support');
    expect(policy.viewUsers(user)).toBe(true);
    expect(policy.viewReports(user)).toBe(true);
    expect(policy.viewDashboard(user)).toBe(true);
    expect(policy.viewFeatureFlags(user)).toBe(true);
    expect(policy.manageUserStatus(user)).toBe(false);
    expect(policy.resolveReports(user)).toBe(false);
    expect(policy.viewMessageEvidence(user)).toBe(false);
    expect(policy.viewAuditLog(user)).toBe(false);
    expect(policy.manageFeatureFlags(user)).toBe(false);
  });

  it('security_admin can see sensitive data and manage flags, same as super_admin minus nothing restricted', () => {
    const user = admin('security_admin');
    expect(policy.viewMessageEvidence(user)).toBe(true);
    expect(policy.viewAuditLog(user)).toBe(true);
    expect(policy.manageFeatureFlags(user)).toBe(true);
    expect(policy.manageUserStatus(user)).toBe(true);
    expect(policy.resolveReports(user)).toBe(true);
  });

  it('readonly_admin can view everything and change nothing', () => {
    const user = admin('readonly_admin');
    expect(policy.viewUsers(user)).toBe(true);
    expect(policy.viewReports(user)).toBe(true);
    expect(policy.viewAuditLog(user)).toBe(true);
    expect(policy.viewFeatureFlags(user)).toBe(true);
    expect(policy.viewDashboard(user)).toBe(true);
    expect(policy.manageUserStatus(user)).toBe(false);
    expect(policy.resolveReports(user)).toBe(false);
    expect(policy.viewMessageEvidence(user)).toBe(false);
    expect(policy.manageFeatureFlags(user)).toBe(false);
  });

  it('only super_admin can manage admin roles', () => {
    expect(policy.manageAdminRoles(admin('super_admin'))).toBe(true);
    expect(policy.manageAdminRoles(admin('security_admin'))).toBe(false);
    expect(policy.manageAdminRoles(admin('moderator'))).toBe(false);
    expect(policy.manageAdminRoles(admin('support'))).toBe(false);
    expect(policy.manageAdminRoles(admin('readonly_admin'))).toBe(false);
  });
});

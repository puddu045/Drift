import { BadRequestException, Injectable } from '@nestjs/common';

import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateAdminAccount, SetAdminRole } from './admin.schemas.js';
import { EnrichedAdminUser, enrichAdminUsers, SupabaseAdminService } from './supabase-admin.service.js';

@Injectable()
export class AdminRolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly supabaseAdmin: SupabaseAdminService,
  ) {}

  async list(): Promise<EnrichedAdminUser[]> {
    const admins = await this.supabaseAdmin.listAdmins();
    return enrichAdminUsers(this.prisma, admins);
  }

  /** Candidates for "Grant admin access" — existing accounts that aren't
   * already admins (an existing admin's role is changed from the list
   * above instead). */
  async searchCandidates(query: string): Promise<EnrichedAdminUser[]> {
    const matches = await this.supabaseAdmin.searchUsersByEmail(query);
    const nonAdmins = matches.filter((u) => u.role !== 'admin');
    return enrichAdminUsers(this.prisma, nonAdmins);
  }

  async createAccount(actorId: string, data: CreateAdminAccount) {
    const created = await this.supabaseAdmin.createAdmin(data.email, data.password, data.adminRole);
    await this.audit(actorId, 'admin_role.account_created', created.id, { email: data.email, adminRole: data.adminRole });
    return created;
  }

  async grant(actorId: string, userId: string, data: SetAdminRole) {
    const updated = await this.supabaseAdmin.setAdminRole(userId, data.adminRole);
    await this.audit(actorId, 'admin_role.granted', userId, { adminRole: data.adminRole });
    return updated;
  }

  async changeRole(actorId: string, userId: string, data: SetAdminRole) {
    this.assertNotSelf(actorId, userId, "You can't change your own role — ask another Super Admin to do it.");
    const updated = await this.supabaseAdmin.setAdminRole(userId, data.adminRole);
    await this.audit(actorId, 'admin_role.changed', userId, { adminRole: data.adminRole });
    return updated;
  }

  async revoke(actorId: string, userId: string) {
    this.assertNotSelf(actorId, userId, "You can't revoke your own admin access — ask another Super Admin to do it.");
    const updated = await this.supabaseAdmin.revokeAdmin(userId);
    await this.audit(actorId, 'admin_role.revoked', userId, {});
    return updated;
  }

  /** Changing or revoking your own admin role/access through this feature is
   * blocked outright — the risk of a Super Admin accidentally locking
   * everyone (including themselves) out of Admin Roles outweighs the
   * inconvenience of needing a second Super Admin for it. */
  private assertNotSelf(actorId: string, targetUserId: string, message: string) {
    if (actorId === targetUserId) throw new BadRequestException(message);
  }

  private async audit(actorId: string, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    await this.prisma.auditLog.create({
      data: { actorId, action, targetType: 'admin_role', targetId, metadata },
    });
  }
}

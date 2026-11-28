import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';

import { PrismaService } from '../prisma/prisma.service.js';
import { AdminRolesService } from './admin-roles.service.js';
import { SupabaseAdminService } from './supabase-admin.service.js';

describe('AdminRolesService', () => {
  const prisma = {
    userProfile: { findMany: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  const supabaseAdmin = {
    listAdmins: vi.fn(),
    searchUsersByEmail: vi.fn(),
    createAdmin: vi.fn(),
    setAdminRole: vi.fn(),
    revokeAdmin: vi.fn(),
  };
  let service: AdminRolesService;

  beforeEach(async () => {
    vi.resetAllMocks();
    prisma.userProfile.findMany.mockResolvedValue([]);
    const moduleRef = await Test.createTestingModule({
      providers: [
        AdminRolesService,
        { provide: PrismaService, useValue: prisma },
        { provide: SupabaseAdminService, useValue: supabaseAdmin },
      ],
    }).compile();
    service = moduleRef.get(AdminRolesService);
  });

  describe('list', () => {
    it('enriches Supabase admins with our own profile data', async () => {
      supabaseAdmin.listAdmins.mockResolvedValue([
        { id: 'u1', email: 'admin@layo.uk', role: 'admin', adminRole: 'super_admin' },
      ]);
      prisma.userProfile.findMany.mockResolvedValue([{ userId: 'u1', displayName: 'Admin', username: 'admin1' }]);

      const result = await service.list();

      expect(result).toEqual([
        { id: 'u1', email: 'admin@layo.uk', role: 'admin', adminRole: 'super_admin', displayName: 'Admin', username: 'admin1' },
      ]);
    });

    it('returns an empty list without querying profiles when there are no admins', async () => {
      supabaseAdmin.listAdmins.mockResolvedValue([]);
      await expect(service.list()).resolves.toEqual([]);
      expect(prisma.userProfile.findMany).not.toHaveBeenCalled();
    });
  });

  describe('searchCandidates', () => {
    it('excludes existing admins from search results', async () => {
      supabaseAdmin.searchUsersByEmail.mockResolvedValue([
        { id: 'u1', email: 'already@admin.com', role: 'admin', adminRole: 'moderator' },
        { id: 'u2', email: 'candidate@user.com', role: 'user', adminRole: null },
      ]);

      const result = await service.searchCandidates('a');

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('u2');
    });
  });

  describe('createAccount', () => {
    it('creates the account and writes an audit log entry', async () => {
      supabaseAdmin.createAdmin.mockResolvedValue({ id: 'new-1', email: 'new@admin.com', role: 'admin', adminRole: 'support' });

      await service.createAccount('actor-1', { email: 'new@admin.com', password: 'longpassword123', adminRole: 'support' });

      expect(supabaseAdmin.createAdmin).toHaveBeenCalledWith('new@admin.com', 'longpassword123', 'support');
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          actorId: 'actor-1',
          action: 'admin_role.account_created',
          targetId: 'new-1',
        }),
      });
    });
  });

  describe('changeRole', () => {
    it('rejects changing your own role', async () => {
      await expect(service.changeRole('actor-1', 'actor-1', { adminRole: 'moderator' })).rejects.toThrow(
        BadRequestException,
      );
      expect(supabaseAdmin.setAdminRole).not.toHaveBeenCalled();
    });

    it('allows changing someone else\'s role and audit-logs it', async () => {
      supabaseAdmin.setAdminRole.mockResolvedValue({ id: 'u2', email: 'u2@x.com', role: 'admin', adminRole: 'security_admin' });
      await service.changeRole('actor-1', 'u2', { adminRole: 'security_admin' });
      expect(supabaseAdmin.setAdminRole).toHaveBeenCalledWith('u2', 'security_admin');
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ actorId: 'actor-1', action: 'admin_role.changed', targetId: 'u2' }),
      });
    });
  });

  describe('revoke', () => {
    it('rejects revoking your own access', async () => {
      await expect(service.revoke('actor-1', 'actor-1')).rejects.toThrow(BadRequestException);
      expect(supabaseAdmin.revokeAdmin).not.toHaveBeenCalled();
    });

    it('allows revoking someone else and audit-logs it', async () => {
      supabaseAdmin.revokeAdmin.mockResolvedValue({ id: 'u2', email: 'u2@x.com', role: 'user', adminRole: null });
      await service.revoke('actor-1', 'u2');
      expect(supabaseAdmin.revokeAdmin).toHaveBeenCalledWith('u2');
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ actorId: 'actor-1', action: 'admin_role.revoked', targetId: 'u2' }),
      });
    });
  });

  describe('grant', () => {
    it('grants a role to an existing user and audit-logs it', async () => {
      supabaseAdmin.setAdminRole.mockResolvedValue({ id: 'u3', email: 'u3@x.com', role: 'admin', adminRole: 'support' });
      await service.grant('actor-1', 'u3', { adminRole: 'support' });
      expect(supabaseAdmin.setAdminRole).toHaveBeenCalledWith('u3', 'support');
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ actorId: 'actor-1', action: 'admin_role.granted', targetId: 'u3' }),
      });
    });
  });
});

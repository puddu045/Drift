import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';

import { SupabaseAdminService } from './supabase-admin.service.js';

const mockAuthAdmin = {
  listUsers: vi.fn(),
  getUserById: vi.fn(),
  createUser: vi.fn(),
  updateUserById: vi.fn(),
};

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ auth: { admin: mockAuthAdmin } })),
}));

describe('SupabaseAdminService', () => {
  async function buildService(config: Record<string, string | undefined>) {
    const configService = { get: (key: string) => config[key] };
    const moduleRef = await Test.createTestingModule({
      providers: [SupabaseAdminService, { provide: ConfigService, useValue: configService }],
    }).compile();
    return moduleRef.get(SupabaseAdminService);
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('when SUPABASE_SERVICE_ROLE_KEY is not set', () => {
    it('throws a clear error instead of calling Supabase', async () => {
      const service = await buildService({ SUPABASE_URL: 'https://x.supabase.co' });
      await expect(service.listAdmins()).rejects.toThrow(ServiceUnavailableException);
      expect(mockAuthAdmin.listUsers).not.toHaveBeenCalled();
    });
  });

  describe('when configured', () => {
    async function configuredService() {
      return buildService({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key' });
    }

    it('listAdmins returns only users with app_metadata.role === admin', async () => {
      mockAuthAdmin.listUsers.mockResolvedValue({
        data: {
          users: [
            { id: 'u1', email: 'admin@x.com', app_metadata: { role: 'admin', adminRole: 'moderator' } },
            { id: 'u2', email: 'user@x.com', app_metadata: {} },
          ],
        },
        error: null,
      });
      const service = await configuredService();

      await expect(service.listAdmins()).resolves.toEqual([
        { id: 'u1', email: 'admin@x.com', role: 'admin', adminRole: 'moderator' },
      ]);
    });

    it('listAdmins defaults adminRole to super_admin when the claim is missing', async () => {
      mockAuthAdmin.listUsers.mockResolvedValue({
        data: { users: [{ id: 'u1', email: 'admin@x.com', app_metadata: { role: 'admin' } }] },
        error: null,
      });
      const service = await configuredService();

      const [admin] = await service.listAdmins();
      expect(admin.adminRole).toBe('super_admin');
    });

    it('searchUsersByEmail filters case-insensitively and excludes non-matches', async () => {
      mockAuthAdmin.listUsers.mockResolvedValue({
        data: {
          users: [
            { id: 'u1', email: 'Alice@Example.com', app_metadata: {} },
            { id: 'u2', email: 'bob@example.com', app_metadata: {} },
          ],
        },
        error: null,
      });
      const service = await configuredService();

      const result = await service.searchUsersByEmail('ALICE');
      expect(result.map((u) => u.id)).toEqual(['u1']);
    });

    it('createAdmin creates the account then sets app_metadata via updateUserById', async () => {
      mockAuthAdmin.createUser.mockResolvedValue({ data: { user: { id: 'new-1' } }, error: null });
      mockAuthAdmin.getUserById.mockResolvedValue({ data: { user: { app_metadata: { provider: 'email' } } }, error: null });
      mockAuthAdmin.updateUserById.mockResolvedValue({
        data: { user: { id: 'new-1', email: 'new@x.com', app_metadata: { role: 'admin', adminRole: 'support' } } },
        error: null,
      });
      const service = await configuredService();

      const result = await service.createAdmin('new@x.com', 'password123', 'support');

      expect(mockAuthAdmin.createUser).toHaveBeenCalledWith({
        email: 'new@x.com',
        password: 'password123',
        email_confirm: true,
      });
      expect(mockAuthAdmin.updateUserById).toHaveBeenCalledWith('new-1', {
        app_metadata: { provider: 'email', role: 'admin', adminRole: 'support' },
      });
      expect(result).toEqual({ id: 'new-1', email: 'new@x.com', role: 'admin', adminRole: 'support' });
    });

    it('revokeAdmin merges role:user and adminRole:null into existing app_metadata', async () => {
      mockAuthAdmin.getUserById.mockResolvedValue({
        data: { user: { app_metadata: { provider: 'email', role: 'admin', adminRole: 'moderator' } } },
        error: null,
      });
      mockAuthAdmin.updateUserById.mockResolvedValue({
        data: { user: { id: 'u1', email: 'u1@x.com', app_metadata: { provider: 'email', role: 'user', adminRole: null } } },
        error: null,
      });
      const service = await configuredService();

      await service.revokeAdmin('u1');

      expect(mockAuthAdmin.updateUserById).toHaveBeenCalledWith('u1', {
        app_metadata: { provider: 'email', role: 'user', adminRole: null },
      });
    });

    it('throws when the Supabase call returns an error', async () => {
      mockAuthAdmin.listUsers.mockResolvedValue({ data: null, error: { message: 'boom' } });
      const service = await configuredService();
      await expect(service.listAdmins()).rejects.toThrow(ServiceUnavailableException);
    });
  });
});

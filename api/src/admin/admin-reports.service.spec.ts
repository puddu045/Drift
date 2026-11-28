import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';

import { PrismaService } from '../prisma/prisma.service.js';
import { AdminReportsService } from './admin-reports.service.js';
import { SupabaseAdminService } from './supabase-admin.service.js';

describe('AdminReportsService', () => {
  const prisma = {
    report: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    moderationAction: { create: vi.fn() },
    thought: { update: vi.fn() },
    thoughtReply: { update: vi.fn() },
    message: { update: vi.fn() },
    user: { update: vi.fn() },
    userProfile: { findMany: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  };
  const supabaseAdmin = { listAdmins: vi.fn() };
  let service: AdminReportsService;

  beforeEach(async () => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (ops: unknown[]) => ops);
    prisma.userProfile.findMany.mockResolvedValue([]);
    const moduleRef = await Test.createTestingModule({
      providers: [
        AdminReportsService,
        { provide: PrismaService, useValue: prisma },
        { provide: SupabaseAdminService, useValue: supabaseAdmin },
      ],
    }).compile();
    service = moduleRef.get(AdminReportsService);
  });

  describe('listAssignableAdmins', () => {
    it('enriches Supabase admins with our own profile data', async () => {
      supabaseAdmin.listAdmins.mockResolvedValue([
        { id: 'mod-1', email: 'mod@x.com', role: 'admin', adminRole: 'moderator' },
      ]);
      prisma.userProfile.findMany.mockResolvedValue([{ userId: 'mod-1', displayName: 'Mod', username: 'mod1' }]);

      await expect(service.listAssignableAdmins()).resolves.toEqual([
        { id: 'mod-1', email: 'mod@x.com', role: 'admin', adminRole: 'moderator', displayName: 'Mod', username: 'mod1' },
      ]);
    });
  });

  describe('list', () => {
    it('filters by targetType, letting the age-investigation queue pull up only suspected-underage reports', async () => {
      prisma.report.findMany.mockResolvedValue([]);

      await service.list({ targetType: 'underage_suspected', limit: 20 });

      expect(prisma.report.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { targetType: 'underage_suspected' } }),
      );
    });

    it('combines status and targetType filters', async () => {
      prisma.report.findMany.mockResolvedValue([]);

      await service.list({ status: 'open', targetType: 'underage_suspected', limit: 20 });

      expect(prisma.report.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { status: 'open', targetType: 'underage_suspected' } }),
      );
    });
  });

  describe('assign', () => {
    it('404s for a missing report', async () => {
      prisma.report.findUnique.mockResolvedValue(null);
      await expect(service.assign('actor-1', 'missing', { adminId: 'mod-1' })).rejects.toThrow(NotFoundException);
      expect(prisma.report.update).not.toHaveBeenCalled();
    });

    it('assigns a report to a moderator and audit-logs it', async () => {
      prisma.report.findUnique.mockResolvedValue({ id: 'r1' });
      prisma.report.update.mockResolvedValue({ id: 'r1', assignedAdminId: 'mod-1' });

      const result = await service.assign('actor-1', 'r1', { adminId: 'mod-1' });

      expect(result).toEqual({ id: 'r1', assignedAdminId: 'mod-1' });
      expect(prisma.report.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { assignedAdminId: 'mod-1' } });
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ actorId: 'actor-1', action: 'report.assigned', targetId: 'r1' }),
      });
    });

    it('unassigns when adminId is null and audit-logs it distinctly', async () => {
      prisma.report.findUnique.mockResolvedValue({ id: 'r1' });
      prisma.report.update.mockResolvedValue({ id: 'r1', assignedAdminId: null });

      await service.assign('actor-1', 'r1', { adminId: null });

      expect(prisma.report.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { assignedAdminId: null } });
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: 'report.unassigned', targetId: 'r1' }),
      });
    });
  });

  describe('resolve', () => {
    it('404s for a missing report', async () => {
      prisma.report.findUnique.mockResolvedValue(null);
      await expect(service.resolve('admin-1', 'missing', { action: 'dismissed' })).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('dismissing a report does not touch the content or the target user', async () => {
      prisma.report.findUnique.mockResolvedValue({
        id: 'r1',
        targetType: 'thought',
        reportedUserId: null,
        thought: { id: 't1', authorId: 'author-1', deletedAt: null },
        reply: null,
        message: null,
      });

      await service.resolve('admin-1', 'r1', { action: 'dismissed' });

      expect(prisma.report.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { status: 'dismissed' } });
      expect(prisma.thought.update).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('content_removed soft-deletes the reported thought and resolves the report', async () => {
      prisma.report.findUnique.mockResolvedValue({
        id: 'r1',
        targetType: 'thought',
        reportedUserId: null,
        thought: { id: 't1', authorId: 'author-1', deletedAt: null },
        reply: null,
        message: null,
      });

      await service.resolve('admin-1', 'r1', { action: 'content_removed' });

      expect(prisma.report.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { status: 'resolved' } });
      expect(prisma.thought.update).toHaveBeenCalledWith({
        where: { id: 't1' },
        data: { deletedAt: expect.any(Date) },
      });
    });

    it('does not re-soft-delete content that is already deleted', async () => {
      prisma.report.findUnique.mockResolvedValue({
        id: 'r1',
        targetType: 'thought',
        reportedUserId: null,
        thought: { id: 't1', authorId: 'author-1', deletedAt: new Date() },
        reply: null,
        message: null,
      });

      await service.resolve('admin-1', 'r1', { action: 'content_removed' });

      expect(prisma.thought.update).not.toHaveBeenCalled();
    });

    it('suspending via a report updates the reported user\'s status', async () => {
      prisma.report.findUnique.mockResolvedValue({
        id: 'r1',
        targetType: 'profile',
        reportedUserId: 'author-1',
        thought: null,
        reply: null,
        message: null,
      });

      await service.resolve('admin-1', 'r1', { action: 'suspended' });

      expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'author-1' }, data: { status: 'suspended' } });
    });

    it('always writes an audit log entry', async () => {
      prisma.report.findUnique.mockResolvedValue({
        id: 'r1',
        targetType: 'thought',
        reportedUserId: null,
        thought: { id: 't1', authorId: 'author-1', deletedAt: null },
        reply: null,
        message: null,
      });

      await service.resolve('admin-1', 'r1', { action: 'warning', notes: 'be nice' });

      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          actorId: 'admin-1',
          action: 'report.warning',
          targetId: 'author-1',
        }),
      });
    });
  });

  describe('getMessageEvidence', () => {
    it('404s for a report with no message', async () => {
      prisma.report.findUnique.mockResolvedValue({ id: 'r1', message: null });
      await expect(
        service.getMessageEvidence('admin-1', 'r1', { reason: 'checking harassment claim' }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('404s for a missing report', async () => {
      prisma.report.findUnique.mockResolvedValue(null);
      await expect(
        service.getMessageEvidence('admin-1', 'missing', { reason: 'checking harassment claim' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns the message and writes an audit entry with the reason', async () => {
      prisma.report.findUnique.mockResolvedValue({
        id: 'r1',
        message: { id: 'm1', text: 'hey there', senderId: 'sender-1', deletedAt: null },
      });

      const result = await service.getMessageEvidence('admin-1', 'r1', { reason: 'checking harassment claim' });

      expect(result).toEqual({ id: 'm1', text: 'hey there', senderId: 'sender-1', deletedAt: null });
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          actorId: 'admin-1',
          action: 'report.message_evidence_viewed',
          targetType: 'message',
          targetId: 'm1',
          metadata: { reportId: 'r1', reason: 'checking harassment claim' },
        }),
      });
    });
  });
});

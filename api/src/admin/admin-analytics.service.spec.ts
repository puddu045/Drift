import { Test } from '@nestjs/testing';
import { vi } from 'vitest';

import { PrismaService } from '../prisma/prisma.service.js';
import { AdminAnalyticsService } from './admin-analytics.service.js';

describe('AdminAnalyticsService', () => {
  const prisma = {
    user: { count: vi.fn() },
    thought: { count: vi.fn() },
    message: { count: vi.fn() },
    connection: { count: vi.fn() },
    report: { groupBy: vi.fn(), count: vi.fn() },
    auditLog: { count: vi.fn() },
    translationUsage: { findUnique: vi.fn() },
  };
  let service: AdminAnalyticsService;

  beforeEach(async () => {
    vi.resetAllMocks();
    prisma.user.count.mockResolvedValue(0);
    prisma.thought.count.mockResolvedValue(0);
    prisma.message.count.mockResolvedValue(0);
    prisma.connection.count.mockResolvedValue(0);
    prisma.report.groupBy.mockResolvedValue([]);
    prisma.report.count.mockResolvedValue(0);
    prisma.auditLog.count.mockResolvedValue(0);
    prisma.translationUsage.findUnique.mockResolvedValue(null);
    const moduleRef = await Test.createTestingModule({
      providers: [AdminAnalyticsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(AdminAnalyticsService);
  });

  it('shapes report groupBy results into byStatus/byTargetType maps', async () => {
    prisma.report.groupBy.mockImplementation(async ({ by }: { by: string[] }) => {
      if (by[0] === 'status') {
        return [
          { status: 'open', _count: { _all: 3 } },
          { status: 'resolved', _count: { _all: 7 } },
        ];
      }
      return [{ targetType: 'thought', _count: { _all: 2 } }];
    });

    const result = await service.stats();

    expect(result.reports.byStatus).toEqual({ open: 3, resolved: 7 });
    expect(result.reports.byTargetType).toEqual({ thought: 2 });
  });

  it('defaults translation usage to 0 when no row exists for the current month', async () => {
    const result = await service.stats();
    expect(result.translation.charactersThisMonth).toBe(0);
    expect(result.translation.monthlyLimit).toBeGreaterThan(0);
  });

  it('passes through real counts for users/content/connections/moderation', async () => {
    prisma.user.count.mockImplementation(async (args?: { where?: { status?: string } }) => {
      if (args?.where?.status === 'active') return 10;
      if (args?.where?.status === 'suspended') return 2;
      if (args?.where?.status === 'banned') return 1;
      return 13;
    });
    prisma.thought.count.mockResolvedValue(42);
    prisma.message.count.mockResolvedValue(99);
    prisma.connection.count.mockResolvedValue(5);
    prisma.auditLog.count.mockResolvedValue(8);

    const result = await service.stats();

    expect(result.users.total).toBe(13);
    expect(result.users.active).toBe(10);
    expect(result.users.suspended).toBe(2);
    expect(result.users.banned).toBe(1);
    expect(result.connections.active).toBe(5);
    expect(result.moderation.adminActions7d).toBe(8);
  });
});

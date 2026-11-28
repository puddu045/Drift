import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';
import { currentMonthKey, monthlyCharLimit } from '../translation/translation.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class AdminAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async stats() {
    const now = new Date();
    const last7d = new Date(now.getTime() - 7 * DAY_MS);
    const last30d = new Date(now.getTime() - 30 * DAY_MS);

    const [
      totalUsers,
      activeUsers,
      suspendedUsers,
      bannedUsers,
      newUsers7d,
      newUsers30d,
      totalThoughts,
      newThoughts7d,
      newThoughts30d,
      messages7d,
      activeConnections,
      reportsByStatusRaw,
      reportsByTargetTypeRaw,
      newReports7d,
      adminActions7d,
      translationUsage,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { status: 'active' } }),
      this.prisma.user.count({ where: { status: 'suspended' } }),
      this.prisma.user.count({ where: { status: 'banned' } }),
      this.prisma.user.count({ where: { createdAt: { gte: last7d } } }),
      this.prisma.user.count({ where: { createdAt: { gte: last30d } } }),
      this.prisma.thought.count({ where: { deletedAt: null } }),
      this.prisma.thought.count({ where: { deletedAt: null, createdAt: { gte: last7d } } }),
      this.prisma.thought.count({ where: { deletedAt: null, createdAt: { gte: last30d } } }),
      this.prisma.message.count({ where: { createdAt: { gte: last7d } } }),
      this.prisma.connection.count({ where: { removedAt: null } }),
      this.prisma.report.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.report.groupBy({ by: ['targetType'], _count: { _all: true } }),
      this.prisma.report.count({ where: { createdAt: { gte: last7d } } }),
      this.prisma.auditLog.count({ where: { createdAt: { gte: last7d } } }),
      this.prisma.translationUsage.findUnique({ where: { month: currentMonthKey() } }),
    ]);

    const reportsByStatus = Object.fromEntries(reportsByStatusRaw.map((r) => [r.status, r._count._all]));
    const reportsByTargetType = Object.fromEntries(reportsByTargetTypeRaw.map((r) => [r.targetType, r._count._all]));

    return {
      users: { total: totalUsers, active: activeUsers, suspended: suspendedUsers, banned: bannedUsers, new7d: newUsers7d, new30d: newUsers30d },
      content: { totalThoughts, new7d: newThoughts7d, new30d: newThoughts30d, messages7d },
      connections: { active: activeConnections },
      reports: { byStatus: reportsByStatus, byTargetType: reportsByTargetType, new7d: newReports7d },
      moderation: { adminActions7d },
      translation: { charactersThisMonth: translationUsage?.characterCount ?? 0, monthlyLimit: monthlyCharLimit() },
    };
  }
}

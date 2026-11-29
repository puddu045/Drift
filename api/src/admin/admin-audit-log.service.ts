import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';
import { ListAuditLogQuery } from './admin.schemas.js';

@Injectable()
export class AdminAuditLogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListAuditLogQuery) {
    const entries = await this.prisma.auditLog.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const nextCursor = entries.length === query.limit ? entries[entries.length - 1].id : null;
    const people = [...new Set(entries.flatMap(entry => [
      entry.actorId,
      ...(entry.targetType === 'user' || entry.targetType === 'admin_role' ? [entry.targetId] : []),
    ]).filter((id): id is string => !!id))];
    const profiles = people.length ? await this.prisma.userProfile.findMany({
      where: { userId: { in: people } }, select: { userId: true, displayName: true },
    }) : [];
    const names = new Map(profiles.map(profile => [profile.userId, profile.displayName]));
    return { entries: entries.map(entry => ({
      ...entry,
      actorName: names.get(entry.actorId) ?? null,
      targetName: (entry.targetType === 'user' || entry.targetType === 'admin_role') && entry.targetId
        ? names.get(entry.targetId) ?? null : null,
    })), nextCursor };
  }
}

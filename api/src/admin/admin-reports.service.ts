import { Injectable, NotFoundException } from '@nestjs/common';

import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AssignReport, ListReportsQuery, ResolveReport, ViewMessageEvidence } from './admin.schemas.js';
import { enrichAdminUsers, SupabaseAdminService } from './supabase-admin.service.js';

/** Actions that both close out a report and warrant a status change on its target. */
const STATUS_BY_ACTION: Partial<Record<ResolveReport['action'], 'suspended' | 'banned'>> = {
  suspended: 'suspended',
  banned: 'banned',
};

@Injectable()
export class AdminReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly supabaseAdmin: SupabaseAdminService,
  ) {}

  /** Who a report/ticket can be assigned to — anyone who can resolve
   * reports needs this list, not just a Super Admin (unlike the Admin
   * Roles page itself), so it's deliberately not gated the same way. */
  async listAssignableAdmins() {
    const admins = await this.supabaseAdmin.listAdmins();
    return enrichAdminUsers(this.prisma, admins);
  }

  /**
   * Thought/reply text is already content the author chose to publish (even
   * if anonymously) and was already visible to whoever reported it, so it's
   * safe to list directly. Private message text is not — unlike a public
   * thought, nobody but the two participants was ever meant to read it, so
   * it's deliberately left out here; see getMessageEvidence() for the
   * reason-gated, audited path to it.
   */
  async list(query: ListReportsQuery) {
    const reports = await this.prisma.report.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.targetType ? { targetType: query.targetType } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        thought: { select: { id: true, text: true, authorId: true, deletedAt: true } },
        reply: { select: { id: true, text: true, authorId: true, deletedAt: true } },
        message: { select: { id: true, deletedAt: true } },
      },
    });

    const nextCursor = reports.length === query.limit ? reports[reports.length - 1].id : null;
    const profileIds = [...new Set(reports.map(report => report.reportedUserId).filter((id): id is string => !!id))];
    const profiles = profileIds.length ? await this.prisma.userProfile.findMany({
      where: { userId: { in: profileIds } }, select: { userId: true, displayName: true },
    }) : [];
    const names = new Map(profiles.map(profile => [profile.userId, profile.displayName]));
    return { reports: reports.map(report => ({
      ...report, reportedUserName: report.reportedUserId ? names.get(report.reportedUserId) ?? null : null,
    })), nextCursor };
  }

  /**
   * Reads a reported message's content — the one place in the admin portal
   * that can see private message text. Requires a stated investigation
   * reason and writes a tamper-evident audit entry on every access, per the
   * "admins must not have unrestricted access to private conversations"
   * requirement — viewing is itself the sensitive action, not just acting
   * on what's found.
   */
  async getMessageEvidence(adminId: string, reportId: string, { reason }: ViewMessageEvidence) {
    const report = await this.prisma.report.findUnique({
      where: { id: reportId },
      select: { id: true, message: { select: { id: true, text: true, senderId: true, deletedAt: true } } },
    });
    if (!report?.message) {
      const destiny = await this.prisma.report.findUnique({
        where: { id: reportId, targetType: 'destiny_answer' },
        select: { destinyAnswer: { select: { id: true, text: true, userId: true, hiddenAt: true } } },
      });
      if (destiny?.destinyAnswer) {
        const answer = destiny.destinyAnswer;
        await this.prisma.auditLog.create({ data: {
          actorId: adminId, action: 'report.destiny_evidence_viewed', targetType: 'destiny_answer',
          targetId: answer.id, metadata: { reportId, reason },
        } });
        return { id: answer.id, text: answer.text, senderId: answer.userId, deletedAt: answer.hiddenAt };
      }
    }
    if (!report?.message) throw new NotFoundException('Report has no associated message');

    await this.prisma.auditLog.create({
      data: {
        actorId: adminId,
        action: 'report.message_evidence_viewed',
        targetType: 'message',
        targetId: report.message.id,
        metadata: { reportId, reason },
      },
    });

    return report.message;
  }

  /** Assigns (or, with adminId: null, unassigns) a report — the admin
   * portal's Support page treats this as claiming/reassigning a ticket.
   * Audit-logged like every other report action; not restricted to
   * assigning only yourself, so a lead moderator can hand work to someone
   * else on the team. */
  async assign(actorId: string, reportId: string, { adminId }: AssignReport) {
    const report = await this.prisma.report.findUnique({ where: { id: reportId }, select: { id: true } });
    if (!report) throw new NotFoundException('Report not found');

    const updated = await this.prisma.report.update({
      where: { id: reportId },
      data: { assignedAdminId: adminId },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId,
        action: adminId ? 'report.assigned' : 'report.unassigned',
        targetType: 'report',
        targetId: reportId,
        metadata: { adminId },
      },
    });
    return updated;
  }

  /** The user the report is actually about, regardless of which content type it targets. */
  private targetUserId(report: {
    targetType: string;
    reportedUserId: string | null;
    thought: { authorId: string } | null;
    reply: { authorId: string } | null;
    message: { senderId: string } | null;
    destinyAnswer?: { userId: string } | null;
  }) {
    return report.reportedUserId ?? report.thought?.authorId ?? report.reply?.authorId ?? report.message?.senderId ?? report.destinyAnswer?.userId ?? null;
  }

  async resolve(adminId: string, reportId: string, data: ResolveReport) {
    const report = await this.prisma.report.findUnique({
      where: { id: reportId },
      include: { thought: true, reply: true, message: true, destinyAnswer: { select: { id: true, userId: true, hiddenAt: true } } },
    });
    if (!report) throw new NotFoundException('Report not found');

    const operations: Prisma.PrismaPromise<unknown>[] = [
      this.prisma.report.update({
        where: { id: reportId },
        data: { status: data.action === 'dismissed' ? 'dismissed' : 'resolved' },
      }),
      this.prisma.moderationAction.create({
        data: { reportId, adminId, action: data.action, notes: data.notes },
      }),
    ];

    if (data.action === 'content_removed') {
      if (report.destinyAnswer && !report.destinyAnswer.hiddenAt) {
        operations.push(this.prisma.destinyAnswer.update({ where: { id: report.destinyAnswer.id }, data: { hiddenAt: new Date() } }));
      }
      if (report.thought && !report.thought.deletedAt) {
        operations.push(this.prisma.thought.update({ where: { id: report.thought.id }, data: { deletedAt: new Date() } }));
      }
      if (report.reply && !report.reply.deletedAt) {
        operations.push(this.prisma.thoughtReply.update({ where: { id: report.reply.id }, data: { deletedAt: new Date() } }));
      }
      if (report.message && !report.message.deletedAt) {
        operations.push(this.prisma.message.update({ where: { id: report.message.id }, data: { deletedAt: new Date() } }));
      }
    }

    const newStatus = STATUS_BY_ACTION[data.action];
    const targetUserId = this.targetUserId(report);
    if (newStatus && targetUserId) {
      operations.push(this.prisma.user.update({ where: { id: targetUserId }, data: { status: newStatus } }));
    }

    operations.push(
      this.prisma.auditLog.create({
        data: {
          actorId: adminId,
          action: `report.${data.action}`,
          targetType: report.targetType,
          targetId: targetUserId ?? reportId,
          metadata: { reportId, notes: data.notes ?? null },
        },
      }),
    );

    await this.prisma.$transaction(operations);
  }
}

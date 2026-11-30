import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { DAY_MS, DestinyService, FEELINGS_QUESTION_ID, utcDay } from '../destiny/destiny.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { destinyTestAccounts } from '../destiny/test-accounts.js';

@Injectable()
export class AdminDestinyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly destiny: DestinyService,
  ) {}

  async overview() {
    const now = new Date();
    const today = utcDay(now);
    const [
      questions,
      schedule,
      settings,
      daily,
      pending,
      expired,
      completed,
      connected,
    ] = await Promise.all([
      this.prisma.destinyQuestion.findMany({
        where: { id: { not: FEELINGS_QUESTION_ID } },
        orderBy: [{ category: 'asc' }, { text: 'asc' }],
      }),
      this.prisma.destinySchedule.findMany({
        where: { day: { gte: today } },
        orderBy: { day: 'asc' },
      }),
      this.prisma.destinySettings.findUnique({ where: { id: 1 } }),
      this.prisma.destinyAnswer.groupBy({
        by: ['day'],
        where: { day: { gte: new Date(+today - 29 * DAY_MS) } },
        _count: { _all: true },
        orderBy: { day: 'desc' },
      }),
      this.prisma.destinyAnswer.count({
        where: { encounterId: null, expiresAt: { gt: now } },
      }),
      this.prisma.destinyAnswer.count({
        where: { encounterId: null, expiresAt: { lte: now } },
      }),
      this.prisma.destinyEncounter.count({
        where: { closedAt: { not: null } },
      }),
      this.prisma.destinyEncounter.count({
        where: { connectionId: { not: null } },
      }),
    ]);
    return {
      testAccounts: destinyTestAccounts().length ? await this.prisma.userProfile.findMany({
        where: { userId: { in: destinyTestAccounts() }, user: { status: 'active', deletedAt: null } },
        select: { userId: true, displayName: true },
      }) : [],
      questions,
      schedule,
      settings: settings ?? {
        enabled: true,
        expiryDays: 7,
        semantic: true,
        budget: 100,
        minutes: [30, 360, 1440],
        thresholds: [0.9, 0.84, 0.75, 0.71],
      },
      daily: daily.map((item) => ({
        day: item.day,
        participants: item._count._all,
      })),
      semanticMetrics: (
        await this.prisma.$queryRaw<Record<string, number | null>[]>`SELECT
        (SELECT count(*)::int FROM destiny_answers a LEFT JOIN destiny_embeddings e ON e.answer_id=a.id WHERE a."expiresAt">now() AND a."encounterId" IS NULL AND coalesce(e.status,'pending') IN ('pending','retry','limited','working')) AS pending,
        (SELECT count(*)::int FROM destiny_embeddings WHERE status='ready') AS ready,
        (SELECT count(*)::int FROM destiny_embeddings WHERE status='failed') AS failed,
        (SELECT coalesce(sum(inputs),0)::int FROM destiny_ai_usage WHERE day=(now() at time zone 'UTC')::date) AS "inputsToday",
        (SELECT coalesce(sum(failures),0)::int FROM destiny_ai_usage WHERE day=(now() at time zone 'UTC')::date) AS "failuresToday",
        (SELECT count(*)::int FROM destiny_encounters) AS matched,
        (SELECT avg(similarity) FROM destiny_encounters) AS "averageSimilarity",
        (SELECT avg(extract(epoch from ((e."createdAt" at time zone 'UTC')-a."submittedAt"))/60)::float8 FROM destiny_encounters e JOIN destiny_answers a ON a."encounterId"=e.id WHERE e.similarity IS NOT NULL) AS "averageWaitMinutes"`
      )[0],
      counts: {
        pending,
        expired,
        completed,
        connected,
        mutualRate: completed ? connected / completed : 0,
      },
    };
  }

  private audit(
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    targetId: string,
  ) {
    return tx.auditLog.create({
      data: {
        actorId,
        action: 'destiny.' + action,
        targetType: 'destiny',
        targetId,
      },
    });
  }

  startTestRound(actorId: string, userIds: string[], questionId: string) {
    const allowed = destinyTestAccounts();
    if (!userIds.length || userIds.some(id => !allowed.includes(id)))
      throw new NotFoundException('Select configured Destiny test accounts.');
    return this.destiny.transaction(async tx => {
      const day = utcDay(new Date());
      const active = await tx.userProfile.count({
        where: { userId: { in: userIds }, user: { status: 'active', deletedAt: null } },
      });
      if (active !== userIds.length) throw new ConflictException('A selected test account is unavailable.');
      const question = await tx.destinyQuestion.findFirst({ where: { id: questionId, enabled: true } });
      if (!question) throw new NotFoundException('Select an enabled question.');
      const encounters = await tx.destinyEncounter.findMany({
        where: { answers: { some: { userId: { in: userIds } } }, OR: [
          { createdAt: { gte: day } }, { answers: { some: { day, userId: { in: userIds } } } },
        ] },
        include: { answers: { select: { userId: true, day: true } } },
      });
      if (encounters.some(e => e.answers.some(a => !userIds.includes(a.userId) || +a.day !== +day)))
        throw new ConflictException('Reset requires both participants from a same-day test match. Earlier answers are protected.');
      const scoped = { userId: { in: userIds }, day };
      if (await tx.destinyAnswer.count({ where: { ...scoped, OR: [
        { hiddenAt: { not: null } }, { reports: { some: {} } },
      ] } })) throw new ConflictException('A selected answer is under moderation.');
      for (const encounter of encounters) {
        await tx.notification.deleteMany({ where: {
          userId: { in: userIds }, type: 'destiny_ready',
          payload: { path: ['encounterId'], equals: encounter.id },
        } });
        await tx.destinyEncounter.delete({ where: { id: encounter.id } });
      }
      await tx.destinyAnswer.deleteMany({ where: scoped });
      let slot = await tx.destinyDay.findFirst({ where: { day, questionId, text: question.text } });
      if (!slot) {
        const lowest = await tx.destinyDay.aggregate({ where: { day }, _min: { questionSlot: true } });
        slot = await tx.destinyDay.create({ data: {
          day, questionId, text: question.text, questionSlot: Math.min(0, lowest._min.questionSlot ?? 0) - 1,
        } });
      }
      const assignment = { day, questionSlot: slot.questionSlot };
      for (const userId of userIds) {
        await tx.destinyTestRound.upsert({ where: { userId }, create: { userId, ...assignment }, update: assignment });
        await this.audit(tx, actorId, 'started_test_round', userId);
        await tx.destinyEvent.create({ data: { userId, event: 'test_reset' } });
      }
      return { accounts: userIds.length };
    });
  }

  saveQuestion(
    actorId: string,
    data: { text: string; category: string; enabled: boolean },
    id?: string,
  ) {
    return this.destiny.transaction(async (tx) => {
      if (id && (id === FEELINGS_QUESTION_ID || !(await tx.destinyQuestion.findUnique({ where: { id } }))))
        throw new NotFoundException('Question unavailable.');
      const question = id
        ? await tx.destinyQuestion.update({ where: { id }, data })
        : await tx.destinyQuestion.create({ data });
      await this.audit(
        tx,
        actorId,
        id ? 'updated_question' : 'created_question',
        question.id,
      );
      return question;
    });
  }

  renameCategory(actorId: string, from: string, to: string) {
    return this.destiny.transaction(async (tx) => {
      const result = await tx.destinyQuestion.updateMany({
        where: { category: from },
        data: { category: to },
      });
      await this.audit(tx, actorId, 'renamed_category', from + ' ? ' + to);
      return result;
    });
  }

  schedule(actorId: string, day: Date, questionId: string | null) {
    return this.destiny.transaction(async (tx) => {
      if (+day <= +utcDay(new Date()))
        throw new ConflictException('Schedule a future UTC date.');
      if (questionId) {
        if (
          !(await tx.destinyQuestion.findFirst({
            where: { id: questionId, enabled: true },
          }))
        )
          throw new NotFoundException('Select an enabled question.');
        await tx.destinySchedule.upsert({
          where: { day },
          update: { questionId },
          create: { day, questionId },
        });
      } else {
        await tx.destinySchedule.deleteMany({ where: { day } });
      }
      await this.audit(tx, actorId, 'updated_schedule', day.toISOString());
    });
  }

  settings(actorId: string, data: { enabled: boolean; expiryDays: number }) {
    return this.destiny.transaction(async (tx) => {
      const settings = await tx.destinySettings.upsert({
        where: { id: 1 },
        update: data,
        create: data,
      });
      await this.audit(tx, actorId, 'updated_settings', '1');
      return settings;
    });
  }
}

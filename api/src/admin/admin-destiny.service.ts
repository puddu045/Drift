import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { DAY_MS, DestinyService, utcDay } from '../destiny/destiny.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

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

  saveQuestion(
    actorId: string,
    data: { text: string; category: string; enabled: boolean },
    id?: string,
  ) {
    return this.destiny.transaction(async (tx) => {
      if (id && !(await tx.destinyQuestion.findUnique({ where: { id } })))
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

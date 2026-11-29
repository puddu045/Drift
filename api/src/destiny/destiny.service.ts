import {
  connectParticipants,
  lockConnectionPair,
} from '../connections/connect-participants.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TranslationService } from '../translation/translation.service.js';

export const DAY_MS = 86_400_000;
export function utcDay(now: Date) {
  return new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
}
const includeAnswer = {
  daily: true,
  encounter: {
    include: { answers: { include: { user: { include: { profile: true } } } } },
  },
} satisfies Prisma.DestinyAnswerInclude;
type Answer = Prisma.DestinyAnswerGetPayload<{ include: typeof includeAnswer }>;

@Injectable()
export class DestinyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly translation: TranslationService,
  ) {}

  // Serializes assignment, matching, and decisions across API instances.
  transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(61704, 1)`;
        return run(tx);
      },
      { timeout: 15_000, maxWait: 10_000 },
    );
  }

  async question(tx: Prisma.TransactionClient, day: Date) {
    const assigned = await tx.destinyDay.findUnique({ where: { day } });
    if (assigned) return assigned;
    const scheduled = await tx.destinySchedule.findUnique({ where: { day } });
    const question = scheduled
      ? await tx.destinyQuestion.findFirst({
          where: { id: scheduled.questionId, enabled: true },
        })
      : null;
    const next =
      question ??
      (
        await tx.$queryRaw<{ id: string; text: string }[]>`
      SELECT q.id, q.text FROM destiny_questions q
      LEFT JOIN destiny_days d ON d."questionId" = q.id
      WHERE q.enabled GROUP BY q.id ORDER BY MAX(d.day) NULLS FIRST, md5(q.id::text), q.id LIMIT 1
    `
      )[0];
    if (!next)
      throw new ServiceUnavailableException(
        'There is no Destiny question available today.',
      );
    return tx.destinyDay.create({
      data: { day, questionId: next.id, text: next.text },
    });
  }

  private adultProfile() {
    const today = utcDay(new Date());
    const cutoff = new Date(today);
    cutoff.setUTCFullYear(today.getUTCFullYear() - 18);
    if (cutoff.getUTCMonth() !== today.getUTCMonth()) cutoff.setUTCDate(0);
    // Legacy profiles without a recorded date remain eligible under the app's existing rules.
    return {
      is: { OR: [{ dateOfBirth: null }, { dateOfBirth: { lte: cutoff } }] },
    };
  }

  private async eligibility(tx: Prisma.TransactionClient, userId: string) {
    return tx.user.findFirst({
      where: {
        id: userId,
        status: 'active',
        deletedAt: null,
        profile: this.adultProfile(),
      },
      select: { id: true },
    });
  }

  private async exclusions(tx: Prisma.TransactionClient, userId: string) {
    const [blocks, mutes, connections] = await Promise.all([
      tx.block.findMany({
        where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      }),
      tx.mute.findMany({
        where: { OR: [{ muterId: userId }, { mutedId: userId }] },
      }),
      tx.connection.findMany({
        where: {
          removedAt: null,
          OR: [{ userAId: userId }, { userBId: userId }],
        },
      }),
    ]);
    return new Set([
      userId,
      ...blocks.map((item) =>
        item.blockerId === userId ? item.blockedId : item.blockerId,
      ),
      ...mutes.map((item) =>
        item.muterId === userId ? item.mutedId : item.muterId,
      ),
      ...connections.map((item) =>
        item.userAId === userId ? item.userBId : item.userAId,
      ),
    ]);
  }

  async today(userId: string) {
    await this.flags.assertNotDisabled(
      'destiny_disabled',
      'Destiny is temporarily disabled.',
    );
    const day = utcDay(new Date());
    const assigned =
      (await this.prisma.destinyDay.findUnique({ where: { day } })) ??
      (await this.transaction((tx) => this.question(tx, day)));
    const own = await this.prisma.destinyAnswer.findUnique({
      where: { userId_day: { userId, day } },
      include: includeAnswer,
    });
    const [settings, preferences] = await Promise.all([
      this.prisma.destinySettings.findUnique({ where: { id: 1 } }),
      this.prisma.userPreferences.findUnique({
        where: { userId },
        select: { notifyDestiny: true },
      }),
    ]);
    return {
      day: day.toISOString(),
      question: assigned.text,
      nextQuestionAt: new Date(day.getTime() + DAY_MS).toISOString(),
      notifyDestiny: preferences?.notifyDestiny ?? false,
      acceptingAnswers: settings?.enabled ?? true,
      entry: own ? await this.present(userId, own) : null,
    };
  }

  async submit(userId: string, day: Date, text: string) {
    await this.flags.assertNotDisabled(
      'destiny_disabled',
      'Destiny is temporarily disabled.',
    );
    await this.flags.assertNotDisabled(
      'posting_disabled',
      'Posting is temporarily disabled.',
    );
    await this.flags.assertNoDisallowedLink(text);
    await this.transaction(async (tx) => {
      const now = new Date();
      if (+day !== +utcDay(now))
        throw new ConflictException('A new daily question is available.');
      if (!(await this.eligibility(tx, userId)))
        throw new ForbiddenException('Set up your profile to join Destiny.');
      const previous = await tx.destinyAnswer.findUnique({
        where: { userId_day: { userId, day } },
      });
      if (previous) return;
      const settings = await tx.destinySettings.findUnique({
        where: { id: 1 },
      });
      if (settings?.enabled === false)
        throw new ForbiddenException('Destiny participation is paused.');
      const question = await this.question(tx, day);
      const own = await tx.destinyAnswer.create({
        data: {
          day,
          userId,
          text,
          expiresAt: new Date(+now + (settings?.expiryDays ?? 7) * DAY_MS),
        },
      });
      const matchedToday = { encounter: { createdAt: { gte: day } } };
      if (
        await tx.destinyAnswer.findFirst({
          where: { userId, ...matchedToday },
          select: { id: true },
        })
      )
        return;
      const excluded = await this.exclusions(tx, userId);
      const previousPairs = await tx.destinyAnswer.findMany({
        where: { encounter: { answers: { some: { userId } } } },
        select: { userId: true },
        distinct: ['userId'],
      });
      const prior = new Set(previousPairs.map((pair) => pair.userId));
      const candidates = await tx.destinyAnswer.findMany({
        where: {
          encounterId: null,
          hiddenAt: null,
          expiresAt: { gt: now },
          daily: { questionId: question.questionId, text: question.text },
          userId: { notIn: [...excluded] },
          user: {
            status: 'active',
            deletedAt: null,
            profile: this.adultProfile(),
            destinyAnswers: { none: matchedToday },
          },
        },
        select: { id: true, userId: true, day: true },
      });
      const current = candidates.filter((candidate) => +candidate.day === +day);
      const pool = current.length ? current : candidates;
      const newPeople = pool.filter(
        (candidate) => !prior.has(candidate.userId),
      );
      const eligible = newPeople.length ? newPeople : pool;
      if (!eligible.length) return;
      const match = eligible[randomInt(eligible.length)];
      const encounter = await tx.destinyEncounter.create({ data: {} });
      await tx.destinyAnswer.update({
        where: { id: own.id },
        data: { encounterId: encounter.id, slot: 1 },
      });
      await tx.destinyAnswer.update({
        where: { id: match.id },
        data: { encounterId: encounter.id, slot: 2 },
      });
      await this.event(tx, encounter.id, [userId, match.userId], 'matched');
    });
    return this.today(userId);
  }

  private event(
    tx: Prisma.TransactionClient,
    encounterId: string,
    users: string[],
    event: string,
  ) {
    return tx.destinyEvent.createMany({
      data: users.map((userId) => ({ userId, encounterId, event })),
    });
  }

  private async present(userId: string, own: Answer) {
    const encounter = own.encounter;
    const peer = encounter?.answers.find((answer) => answer.userId !== userId);
    const available =
      peer &&
      !peer.hiddenAt &&
      peer.user.status === 'active' &&
      !peer.user.deletedAt &&
      !(await this.prisma.block.findFirst({
        where: {
          OR: [
            { blockerId: userId, blockedId: peer.userId },
            { blockerId: peer.userId, blockedId: userId },
          ],
        },
      }));
    const connection =
      available && encounter?.connectionId
        ? await this.prisma.connection.findFirst({
            where: { id: encounter.connectionId, removedAt: null },
            select: { conversation: { select: { id: true } } },
          })
        : null;
    const status = encounter
      ? connection
        ? 'connected'
        : !available || encounter.closedAt
          ? 'completed'
          : 'matched'
      : +own.expiresAt <= Date.now()
        ? 'expired'
        : 'waiting';
    return {
      expiresAt: own.expiresAt,
      day: own.day,
      question: own.daily.text,
      answer: own.text,
      status,
      encounterId: encounter?.id ?? null,
      strangerAnswer: available ? peer.text : null,
      choseConnect: own.decision === true,
      profile:
        connection && peer?.user.profile
          ? {
              id: peer.userId,
              name: peer.user.profile.displayName,
              photoUrl: peer.user.profile.photoUrl,
              conversationId: connection.conversation?.id ?? null,
            }
          : null,
    };
  }

  async encounter(userId: string, encounterId: string) {
    const own = await this.prisma.destinyAnswer.findFirst({
      where: { userId, encounterId },
      include: includeAnswer,
    });
    if (!own) throw new NotFoundException('Encounter unavailable.');
    return this.present(userId, own);
  }

  async history(userId: string, before?: Date) {
    const rows = await this.prisma.destinyAnswer.findMany({
      where: { userId, ...(before ? { day: { lt: before } } : {}) },
      include: includeAnswer,
      orderBy: { day: 'desc' },
      take: 20,
    });
    return {
      entries: await Promise.all(rows.map((row) => this.present(userId, row))),
      nextBefore: rows.length === 20 ? rows[19].day : null,
    };
  }

  private async participant(
    tx: Prisma.TransactionClient,
    userId: string,
    encounterId: string,
  ) {
    const own = await tx.destinyAnswer.findFirst({
      where: { userId, encounterId },
      include: includeAnswer,
    });
    const peer = own?.encounter?.answers.find(
      (answer) => answer.userId !== userId,
    );
    if (
      !own?.encounter ||
      !peer ||
      own.hiddenAt ||
      peer.hiddenAt ||
      peer.user.status !== 'active' ||
      peer.user.deletedAt ||
      (await tx.block.findFirst({
        where: {
          OR: [
            { blockerId: userId, blockedId: peer.userId },
            { blockerId: peer.userId, blockedId: userId },
          ],
        },
      }))
    )
      throw new NotFoundException('Encounter unavailable.');
    return { own, peer, encounter: own.encounter };
  }

  async decide(userId: string, encounterId: string, connect: boolean) {
    await this.flags.assertNotDisabled(
      'destiny_disabled',
      'Destiny is temporarily disabled.',
    );
    if (connect)
      await this.flags.assertNotDisabled(
        'connections_disabled',
        'Connections are temporarily disabled.',
      );
    const answerId = await this.transaction(async (tx) => {
      let { own, peer, encounter } = await this.participant(
        tx,
        userId,
        encounterId,
      );
      await lockConnectionPair(tx, userId, peer.userId);
      ({ own, peer, encounter } = await this.participant(
        tx,
        userId,
        encounterId,
      ));
      if (encounter.closedAt || own.decision !== null) return own.id;
      await tx.destinyAnswer.update({
        where: { id: own.id },
        data: { decision: connect },
      });
      if (!connect) {
        await tx.destinyEncounter.update({
          where: { id: encounterId },
          data: { closedAt: new Date() },
        });
        await this.event(tx, encounterId, [peer.userId], 'closed');
      } else if (peer.decision === true) {
        const users = [userId, peer.userId].sort();
        const { connection } = await connectParticipants(
          tx,
          userId,
          peer.userId,
        );
        await tx.connectionRequest.updateMany({
          where: {
            status: 'pending',
            OR: users.map((id, index) => ({
              senderId: id,
              recipientId: users[1 - index],
            })),
          },
          data: { status: 'accepted', respondedAt: new Date() },
        });
        await tx.destinyEncounter.update({
          where: { id: encounterId },
          data: { closedAt: new Date(), connectionId: connection.id },
        });
        await this.event(tx, encounterId, users, 'connected');
      }
      return own.id;
    });
    return this.present(
      userId,
      await this.prisma.destinyAnswer.findUniqueOrThrow({
        where: { id: answerId },
        include: includeAnswer,
      }),
    );
  }

  async report(userId: string, encounterId: string, reason: string) {
    await this.transaction(async (tx) => {
      const { peer } = await this.participant(tx, userId, encounterId);
      const prior = await tx.report.findFirst({
        where: { reporterId: userId, destinyAnswerId: peer.id },
      });
      if (!prior)
        await tx.report.create({
          data: {
            reporterId: userId,
            targetType: 'destiny_answer',
            destinyAnswerId: peer.id,
            reason,
          },
        });
    });
  }

  async translate(
    userId: string,
    input: { field: 'question' | 'own' | 'stranger'; encounterId?: string },
  ) {
    const language = await this.translation.getPreferredLanguage(userId);
    await this.flags.assertNotDisabled(
      'translation_disabled',
      'Translation is temporarily disabled.',
    );
    if (!language)
      throw new BadRequestException(
        'Set your preferred language before translating.',
      );
    const entry = input.encounterId
      ? await this.participant(this.prisma, userId, input.encounterId)
      : null;
    const day = entry
      ? entry.own.daily
      : await this.transaction((tx) => this.question(tx, utcDay(new Date())));
    const answer = input.field === 'stranger' ? entry?.peer : entry?.own;
    if (input.field !== 'question' && !answer)
      throw new BadRequestException('Answer unavailable.');
    const source =
      input.field === 'question'
        ? {
            id: day.questionId,
            text: day.text,
            type: 'destiny_question' as const,
          }
        : {
            id: answer!.id,
            text: answer!.text,
            type: 'destiny_answer' as const,
          };
    if (
      !(await this.translation.reserveDailyQuota(
        userId,
        source.type,
        source.id,
      ))
    ) {
      throw new ForbiddenException('Daily translation limit reached.');
    }
    const [translatedText] = await this.translation.translateBatch(
      [source.text],
      language,
      [{ type: source.type, id: source.id }],
    );
    return { translatedText, language };
  }
}

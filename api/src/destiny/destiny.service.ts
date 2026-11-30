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
import {
  cosine,
  embeddingModel,
  embeddingVersion,
  threshold,
} from './embeddings.js';
import { createHash } from 'node:crypto';
import { destinyTestAccounts } from './test-accounts.js';
import { oppositeStances } from './answer-context.js';
import { Prisma } from '../generated/prisma/client.js';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TranslationService } from '../translation/translation.service.js';

export const DAY_MS = 86_400_000;
const DAILY_QUESTION_COUNT = 3;
export const FEELINGS_QUESTION_ID = '2c81bdb5-c33e-44ce-b9b9-d8fcedfeec72';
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

  private dailyPool(db: Prisma.TransactionClient, day: Date) {
    return db.destinyDay.findMany({
      where: { day, questionSlot: { gte: 0 } },
      orderBy: { questionSlot: 'asc' },
    });
  }

  async ensureDailyPool(tx: Prisma.TransactionClient, day: Date) {
    const assigned = await this.dailyPool(tx, day);
    if (assigned.length) return assigned;
    const scheduled = await tx.destinySchedule.findUnique({ where: { day } });
    const question = scheduled
      ? await tx.destinyQuestion.findFirst({
          where: { id: scheduled.questionId, enabled: true },
        })
      : null;
    const next = question
      ? [question]
      : await tx.$queryRaw<{ id: string; text: string }[]>`
      SELECT q.id, q.text FROM destiny_questions q
      LEFT JOIN destiny_days d ON d."questionId" = q.id AND d."questionSlot" >= 0
      WHERE q.enabled GROUP BY q.id
      ORDER BY MAX(d.day) NULLS FIRST, random()
      LIMIT ${DAILY_QUESTION_COUNT}
    `;
    if (!next.length)
      throw new ServiceUnavailableException(
        'There is no Destiny question available today.',
      );
    const rows = await tx.destinyDay.createManyAndReturn({
      data: next.map(({ id, text }, questionSlot) => ({
        day,
        questionSlot,
        questionId: id,
        text,
      })),
    });
    return rows.sort(
      (first, second) => first.questionSlot - second.questionSlot,
    );
  }

  private pickQuestion<T>(pool: T[], userId: string, day: Date): T {
    // The shared pool and the account's slot stay fixed for the entire UTC day.
    const hash = createHash('sha256')
      .update(`${day.toISOString()}:${userId}`)
      .digest();
    return pool[hash.readUInt32BE(0) % pool.length];
  }

  private async testQuestion(tx: Prisma.TransactionClient, day: Date, userId: string) {
    if (!destinyTestAccounts().includes(userId)) return;
    const round = await tx.destinyTestRound.findUnique({ where: { userId }, include: { question: true } });
    if (round && +round.day === +day) return round.question;
  }

  async question(tx: Prisma.TransactionClient, day: Date, userId: string) {
    const override = await this.testQuestion(tx, day, userId);
    if (override) return override;
    return this.pickQuestion(await this.ensureDailyPool(tx, day), userId, day);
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

  private async previousQuestions(
    tx: Prisma.TransactionClient,
    userId: string,
    day: Date,
  ) {
    const excluded = await this.exclusions(tx, userId);
    const candidates = this.candidateUsers(userId, excluded);
    const since = new Date(+day - 7 * DAY_MS);
    const answered = await tx.destinyAnswer.findMany({
      where: { userId, day: { gte: since } },
      select: { daily: { select: { questionId: true } } },
    });
    const rows = await tx.destinyDay.findMany({
      where: {
        day: { gte: since, lte: day },
        questionId: { notIn: answered.map(answer => answer.daily.questionId) },
        question: { enabled: true, days: { some: {
          day: { gte: since, lt: day }, questionSlot: { gte: 0 },
        } } },
        answers: {
          some: {
            userId: candidates,
            encounterId: null,
            hiddenAt: null,
            expiresAt: { gt: new Date() },
            user: {
              status: 'active',
              deletedAt: null,
              profile: this.adultProfile(),
              destinyAnswers: {
                none: { encounter: { createdAt: { gte: day } } },
              },
            },
          },
        },
      },
      orderBy: { day: 'desc' },
      distinct: ['questionId'],
      select: { questionId: true, text: true },
    });
    return rows;
  }

  private candidateUsers(userId: string, excluded: Set<string>) {
    const testers = destinyTestAccounts();
    return testers.includes(userId)
      ? { in: testers, notIn: [...excluded] }
      : { notIn: [...excluded, ...testers] };
  }

  async today(userId: string) {
    await this.flags.assertNotDisabled(
      'destiny_disabled',
      'Destiny is temporarily disabled.',
    );
    const day = utcDay(new Date());
    const own = await this.prisma.destinyAnswer.findUnique({
      where: { userId_day: { userId, day } },
      include: includeAnswer,
    });
    const pool = own ? [] : await this.dailyPool(this.prisma, day);
    const assigned =
      own?.daily ??
      await this.testQuestion(this.prisma, day, userId) ??
      (pool.length
        ? this.pickQuestion(pool, userId, day)
        : await this.transaction((tx) => this.question(tx, day, userId)));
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
      previousQuestions: own
        ? []
        : (await this.previousQuestions(this.prisma, userId, day)).filter(
            (q) => q.questionId !== assigned.questionId,
          ),
      nextQuestionAt: new Date(day.getTime() + DAY_MS).toISOString(),
      notifyDestiny: preferences?.notifyDestiny ?? false,
      acceptingAnswers: settings?.enabled ?? true,
      supportsFeelings: true,
      entry: own ? await this.present(userId, own) : null,
    };
  }

  async submit(
    userId: string,
    day: Date,
    text: string,
    previousQuestionId?: string,
    mode: 'question' | 'feeling' = 'question',
  ) {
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
      let selected: { questionId: string; text: string } | undefined;
      if (mode === 'feeling') {
        if (previousQuestionId) throw new BadRequestException('Choose a question or a feeling.');
        const prompt = await tx.destinyQuestion.findUniqueOrThrow({ where: { id: FEELINGS_QUESTION_ID } });
        selected = { questionId: prompt.id, text: prompt.text };
      } else if (previousQuestionId) {
        selected = (await this.previousQuestions(tx, userId, day)).find(
          (q) => q.questionId === previousQuestionId,
        );
        if (!selected)
          throw new ConflictException(
            'That earlier question is no longer available.',
          );
      }
      let question;
      if (selected) {
        const existing = await tx.destinyDay.findFirst({
          where: { day, questionId: selected.questionId, text: selected.text },
        });
        const lowest = await tx.destinyDay.aggregate({
          where: { day },
          _min: { questionSlot: true },
        });
        question =
          existing ??
          (await tx.destinyDay.create({
            data: {
              day,
              ...selected,
              questionSlot: Math.min(0, lowest._min.questionSlot ?? 0) - 1,
            },
          }));
      } else question = await this.question(tx, day, userId);
      await tx.destinyAnswer.create({
        data: {
          day,
          questionSlot: question.questionSlot,
          userId,
          text,
          expiresAt: new Date(+now + (settings?.expiryDays ?? 7) * DAY_MS),
        },
      });
    });
    return this.today(userId);
  }

  async matchReady(answerId: string) {
    await this.transaction(async (tx) => {
      const now = new Date();
      const day = utcDay(now);
      const settings = await tx.destinySettings.findUnique({
        where: { id: 1 },
      });
      if (
        process.env.DESTINY_SEMANTIC_MATCHING_ENABLED !== 'true' ||
        settings?.semantic === false ||
        settings?.enabled === false
      )
        return;
      const own = await tx.destinyAnswer.findFirst({
        where: {
          id: answerId,
          encounterId: null,
          hiddenAt: null,
          expiresAt: { gt: now },
        },
        include: { daily: true },
      });
      if (!own || !(await this.eligibility(tx, own.userId))) return;
      const { userId, daily: question } = own;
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
          userId: this.candidateUsers(userId, excluded),
          user: {
            status: 'active',
            deletedAt: null,
            profile: this.adultProfile(),
            destinyAnswers: { none: matchedToday },
          },
        },
        select: { id: true, userId: true, submittedAt: true },
      });
      if (!candidates.length) return;
      const [extension] = await tx.$queryRaw<
        { enabled: boolean }[]
      >`SELECT to_regprocedure('destiny_vector_score(destiny_embeddings,destiny_embeddings)') IS NOT NULL AS enabled`;
      const scores = new Map<string, number>();
      const valid = Prisma.sql`e.status='ready' AND e.model=${embeddingModel()} AND e.version=${embeddingVersion()} AND e.digest=md5(jsonb_build_array(${question.text}::text,a.text)::text)`;
      const sourceRows = await tx.$queryRaw<
        { embedding: number[]; stance: string | null }[]
      >`SELECT e.embedding,e.stance FROM destiny_embeddings e JOIN destiny_answers a ON a.id=e.answer_id WHERE e.answer_id=${own.id}::uuid AND ${valid}`;
      if (!sourceRows.length) return;
      const ownStance = sourceRows[0].stance;
      for (let offset = 0; offset < candidates.length; offset += 64) {
        const ids = candidates
          .slice(offset, offset + 64)
          .map((c) => Prisma.sql`${c.id}::uuid`);
        const from = Prisma.sql`FROM destiny_embeddings e JOIN destiny_answers a ON a.id=e.answer_id WHERE e.answer_id IN (${Prisma.join(ids)}) AND ${valid}`;
        if (extension.enabled) {
          const rows = await tx.$queryRaw<
            { id: string; score: number; stance: string | null }[]
          >`SELECT e.answer_id AS id,e.stance,destiny_vector_score(e,(SELECT src FROM destiny_embeddings src WHERE src.answer_id=${own.id}::uuid)) AS score ${from}`;
          for (const row of rows) {
            if (!oppositeStances(ownStance, row.stance)) scores.set(row.id, row.score);
          }
        } else {
          const rows = await tx.$queryRaw<
            { id: string; embedding: number[]; stance: string | null }[]
          >`SELECT e.answer_id AS id,e.embedding,e.stance ${from}`;
          for (const row of rows) {
            if (!oppositeStances(ownStance, row.stance)) {
              scores.set(row.id, cosine(sourceRows[0].embedding, row.embedding));
            }
          }
        }
      }
      const minutes = settings?.minutes ?? [30, 360, 1440];
      const thresholds = settings?.thresholds ?? [0.9, 0.84, 0.75, 0.71];
      const ranked = candidates
        .flatMap((candidate) => {
          const score = scores.get(candidate.id);
          if (score === undefined) return [];
          const minimum = Math.max(
            threshold(own.submittedAt, now, minutes, thresholds),
            threshold(candidate.submittedAt, now, minutes, thresholds),
          );
          return score >= minimum ? [{ ...candidate, score }] : [];
        })
        .sort(
          (a, b) =>
            Number(prior.has(a.userId)) - Number(prior.has(b.userId)) ||
            b.score - a.score,
        );
      const match = ranked[0];
      if (!match) return;
      await lockConnectionPair(tx, userId, match.userId);
      // Lock both answer rows against moderation while committing this encounter.
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM destiny_answers
        WHERE id IN (${own.id}::uuid,${match.id}::uuid) AND "encounterId" IS NULL
        AND "hiddenAt" IS NULL AND "expiresAt">clock_timestamp() ORDER BY id FOR UPDATE`;
      if (
        locked.length !== 2 ||
        (await this.exclusions(tx, userId)).has(match.userId)
      )
        return;
      const participants = await tx.user.count({
        where: {
          id: { in: [userId, match.userId] },
          status: 'active',
          deletedAt: null,
          profile: this.adultProfile(),
          destinyAnswers: { none: matchedToday },
        },
      });
      if (participants !== 2) return;
      const encounter = await tx.destinyEncounter.create({
        data: { similarity: match.score },
      });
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
      mode: own.daily.questionId === FEELINGS_QUESTION_ID ? 'feeling' : 'question',
      similarity: available && !own.hiddenAt && (status === 'matched' || status === 'connected')
        ? encounter?.similarity ?? null : null,
      answer: own.text,
      status,
      encounterId: encounter?.id ?? null,
      strangerAnswer: available ? peer.text : null,
      choseConnect: own.decision === true,
      receivedRequest: status === 'matched' && !own.hiddenAt && peer?.decision === true,
      profile:
        (connection || status === 'matched') && !own.hiddenAt && peer?.user.profile
          ? {
              id: peer.userId,
              name: peer.user.profile.displayName,
              photoUrl: peer.user.profile.photoUrl,
              conversationId: connection?.conversation?.id ?? null,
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
      } else {
        await this.event(tx, encounterId, [peer.userId], 'requested');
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
    input: { confirmedTarget?: string; field: 'question' | 'own' | 'stranger'; encounterId?: string;previousQuestionId?:string },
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
    const previous = input.previousQuestionId
      ? (await this.previousQuestions(this.prisma,userId,utcDay(new Date()))).find(q=>q.questionId===input.previousQuestionId) : undefined;
    if (input.previousQuestionId && !previous) throw new NotFoundException('Question unavailable.');
    const day = entry
      ? entry.own.daily
      : previous ?? await this.transaction((tx) =>
          this.question(tx, utcDay(new Date()), userId),
        );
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
    const original = await this.translation.checkOriginal(source.text, language, input.confirmedTarget);
    if (original) return original;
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

import { SemanticJobs } from './semantic-jobs.js';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { DestinyService, utcDay } from './destiny.service.js';

@Injectable()
export class DestinyWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private nextSemanticRun = 0;
  private readonly logger = new Logger(DestinyWorker.name);

  constructor(
    private readonly destiny: DestinyService,
    private readonly semantic: SemanticJobs,
    private readonly notifications: NotificationsService,
    private readonly flags: FeatureFlagsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.run(), 3_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async recover() {
    if (!(await this.flags.isEnabled('destiny_disabled')))
      await this.semantic.run();
    this.wake();
  }

  wake() {
    void this.run();
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      const day = utcDay(new Date());
      const isDisabled = await this.flags.isEnabled('destiny_disabled');
      if (!isDisabled && Date.now() >= this.nextSemanticRun) {
        this.nextSemanticRun = Date.now() + 15000;
        await this.semantic.run();
      }
      const notifications = await this.destiny.transaction(async (tx) => {
        // Claim a small batch of daily reminders without sending during the transaction.
        const settings = await tx.destinySettings.findUnique({
          where: { id: 1 },
        });
        if (settings?.enabled !== false && !isDisabled) {
          const hasQuestion =
            (await tx.destinyDay.findFirst({
              where: { day },
              select: { day: true },
            })) ??
            (await tx.destinyQuestion.findFirst({
              where: { enabled: true },
              select: { id: true },
            }));
          if (hasQuestion) await this.destiny.ensureDailyPool(tx, day);
          const recipients = !hasQuestion
            ? []
            : await tx.$queryRaw<{ userId: string }[]>`
            UPDATE user_preferences SET "destinyReminderDay" = ${day}::date
            WHERE "userId" IN (
              SELECT p."userId" FROM user_preferences p
              JOIN users u ON u.id = p."userId" JOIN user_profiles pr ON pr."userId" = u.id
              WHERE p."notifyDestiny" AND u.status = 'active'
              AND (p."destinyReminderDay" IS NULL OR p."destinyReminderDay" < ${day}::date)
              ORDER BY p."userId" LIMIT 50
            ) RETURNING "userId"
          `;
          if (recipients.length)
            await tx.destinyEvent.createMany({
              data: recipients.map(({ userId }) => ({
                userId,
                event: 'daily',
              })),
            });
        }
        const events = await tx.destinyEvent.findMany({
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: 100,
        });
        const delivered = [];
        for (const event of events) {
          if (event.event === 'closed' || event.event === 'test_reset') {
            delivered.push({
              userId: event.userId,
              type: 'closed' as const,
              payload: { event: event.event, encounterId: event.encounterId },
            });
          } else {
            delivered.push(
              await tx.notification.create({
                data: {
                  userId: event.userId,
                  type: 'destiny_ready',
                  payload: {
                    event: event.event,
                    encounterId: event.encounterId,
                  },
                },
              }),
            );
          }
        }
        if (events.length)
          await tx.destinyEvent.deleteMany({
            where: { id: { in: events.map((event) => event.id) } },
          });
        return delivered;
      });
      // In-app notifications are durable even if best-effort socket/push delivery fails.
      void Promise.allSettled(
        notifications.map(async (item) =>
          item.type === 'closed'
            ? this.notifications.publishDestinyChange(item.userId, item.payload)
            : this.notifications.publish(item),
        ),
      );
    } catch (error) {
      this.logger.warn(
        error instanceof Error ? error.message : 'Destiny delivery failed',
      );
    } finally {
      this.running = false;
    }
  }
}

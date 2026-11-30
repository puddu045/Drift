import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';

import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { REALTIME_EVENTS } from '../realtime/realtime-events.js';

type NotificationType =
  | 'reaction'
  | 'reply'
  | 'connection_request'
  | 'connection_accepted'
  | 'message'
  | 'destiny_ready';

// Types whose rows sharing the same thoughtId get collapsed into one
// "<name> and others reacted/replied to your thought" item in the tray,
// rather than one row per event.
const GROUPABLE_TYPES = new Set<NotificationType>(['reaction', 'reply']);

function truncate(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length > max ? trimmed.slice(0, max - 1).trimEnd() + '…' : trimmed;
}

const PUSH_BODY: Record<NotificationType, string> = {
  reaction: 'Someone reacted to your thought.',
  reply: 'Someone replied to your thought.',
  connection_request: 'You have a new connection request.',
  connection_accepted: 'Your connection request was accepted.',
  message: 'You have a new message.',
  destiny_ready: 'Your daily Destiny question is ready.',
};

export type NotificationGroup = {
  id: string;
  type: NotificationType;
  // Every raw notification row folded into this group — marking the group
  // read marks all of them.
  groupIds: string[];
  // Most recent actor's display name for a grouped reaction/reply, if their
  // identity is visible to this viewer (same reveal rule as thought/reply
  // authorship) — null if anonymous or not applicable to this type.
  lastActorName: string | null;
  // How many more distinct events are folded into this group beyond the
  // most recent one (0 for a single, ungrouped notification).
  extraCount: number;
  payload: Prisma.JsonValue;
  readAt: Date | null;
  createdAt: Date;
};

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  /** Internal helper other services call — never exposed directly as a route. */
  async create(userId: string, type: NotificationType, payload: Prisma.InputJsonValue) {
    const notification = await this.prisma.notification.create({ data: { userId, type, payload } });
    await this.publish({ id: notification.id, createdAt: notification.createdAt, userId, type, payload });
  }

  publishDestinyChange(userId: string, payload: Record<string, unknown>) {
    this.realtime.emitToUser(userId, REALTIME_EVENTS.destinyChanged, payload);
  }

  async publish(notification: { userId: string; id: string; type: NotificationType; createdAt: Date; payload: Prisma.JsonValue | Prisma.InputJsonValue }) {
    const { userId, type, payload } = notification;
    if (type === 'destiny_ready') this.publishDestinyChange(userId, (payload ?? {}) as Record<string, unknown>);
    this.realtime.emitToUser(userId, REALTIME_EVENTS.notificationCreated, {
      id: notification.id,
      type,
      payload,
      createdAt: notification.createdAt.toISOString(),
    });
    // A live socket already got the event above — only worth an OS push if
    // they wouldn't otherwise see it. For a message, that specifically
    // means "do they have this exact conversation open"; for everything
    // else, "are they connected at all" (they'll see their badge update).
    if (!this.hasLiveDelivery(userId, type, payload)) {
      await this.sendPushBestEffort(userId, type, payload);
    }
  }

  private hasLiveDelivery(userId: string, type: NotificationType, payload: Prisma.JsonValue | Prisma.InputJsonValue): boolean {
    const data = (payload ?? {}) as Record<string, unknown>;
    if (type === 'message' && typeof data.conversationId === 'string') {
      return this.realtime.isUserInConversation(data.conversationId, userId);
    }
    return this.realtime.isUserConnected(userId);
  }

  /**
   * Fire-and-forget push via Expo's push service — delivered by APNs/FCM
   * regardless of whether the app is foregrounded, backgrounded, or killed,
   * same as any other remote push. Never throws — a failed or slow push
   * should never break the action that triggered the notification.
   */
  private async sendPushBestEffort(userId: string, type: NotificationType, data: Prisma.JsonValue | Prisma.InputJsonValue) {
    try {
      const tokens = await this.prisma.deviceToken.findMany({ where: { userId }, select: { token: true } });
      if (tokens.length === 0) return;
      const content = await this.buildPushContent(userId, type, data);
      const navigationData = this.pushNavigationData(type, (data ?? {}) as Record<string, unknown>);
      await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tokens.map((t) => ({ to: t.token, data: navigationData, ...content }))),
      });
    } catch {
      // Best-effort only.
    }
  }

  /**
   * The push's `data` field is delivered to the device as-is — unlike the
   * title/body, it's never anonymized, so it must never carry an actor's or
   * sender's real id (that would deanonymize an "anonymous" reaction/reply,
   * or let anyone extract a real user id from a push regardless of what the
   * title shows). Only opaque content ids a future client could navigate on
   * are included; the client doesn't currently read this field at all.
   */
  private pushNavigationData(type: NotificationType, data: Record<string, unknown>): Record<string, unknown> {
    if ((type === 'reaction' || type === 'reply') && typeof data.thoughtId === 'string') {
      return { type, thoughtId: data.thoughtId };
    }
    if (type === 'message' && typeof data.conversationId === 'string') {
      return { type, conversationId: data.conversationId };
    }
    if (type === 'destiny_ready' && typeof data.encounterId === 'string') return { type, encounterId: data.encounterId };
    return { type };
  }

  /**
   * Builds the title/body (and, for messages, the collapseId/tag that make a
   * burst of messages update one notification instead of stacking new ones)
   * for a single push. Keeps all push copy in one place rather than
   * scattering per-type formatting across the services that call create().
   */
  private async buildPushContent(
    recipientId: string,
    type: NotificationType,
    payload: Prisma.JsonValue | Prisma.InputJsonValue,
  ): Promise<{ title: string; body: string; collapseId?: string; tag?: string }> {
    const data = (payload ?? {}) as Record<string, unknown>;
    const fallback = { title: 'Unwritten', body: PUSH_BODY[type] };

    if (type === 'destiny_ready') {
      if (data.event === 'requested') return { ...fallback, body: 'Your Destiny match would like to connect.' };
      if (data.event === 'matched') return { ...fallback, body: 'Two paths have crossed in Destiny.' };
      if (data.event === 'connected') return { ...fallback, body: 'You both chose to connect in Destiny.' };
    }
    if (type === 'reaction' || type === 'reply') {
      const thoughtId = typeof data.thoughtId === 'string' ? data.thoughtId : undefined;
      const actorId = typeof data.actorId === 'string' ? data.actorId : undefined;
      const [thought, actorNames] = await Promise.all([
        thoughtId
          ? this.prisma.thought.findUnique({ where: { id: thoughtId }, select: { text: true } })
          : Promise.resolve(null),
        actorId ? this.resolveActorNames([actorId]) : Promise.resolve(new Map<string, string>()),
      ]);
      const who = actorId ? (actorNames.get(actorId) ?? 'Someone') : 'Someone';
      const snippet = thought?.text ? truncate(thought.text, 60) : 'your thought';
      return {
        title: who,
        body: type === 'reaction' ? `reacted to: “${snippet}”` : `replied to: “${snippet}”`,
      };
    }

    if (type === 'connection_request') {
      const senderId = typeof data.senderId === 'string' ? data.senderId : undefined;
      const profile = senderId
        ? await this.prisma.userProfile.findUnique({ where: { userId: senderId }, select: { displayName: true } })
        : null;
      return { title: profile?.displayName ?? 'Someone', body: 'sent you a connection request' };
    }

    if (type === 'message') {
      const conversationId = typeof data.conversationId === 'string' ? data.conversationId : undefined;
      if (!conversationId) return fallback;

      // Every still-unread message notification for this conversation
      // (including the one just created) — this is what lets a burst of
      // messages replace/update a single notification with all of them
      // visible, instead of a new one appearing per message.
      const unread = await this.prisma.notification.findMany({
        where: {
          userId: recipientId,
          type: 'message',
          readAt: null,
          payload: { path: ['conversationId'], equals: conversationId },
        },
        orderBy: { createdAt: 'asc' },
        take: 20,
      });
      const messageIds = unread
        .map((n) => (n.payload as Record<string, unknown>).messageId)
        .filter((id): id is string => typeof id === 'string');

      const [messages, otherParticipant] = await Promise.all([
        messageIds.length
          ? this.prisma.message.findMany({
              where: { id: { in: messageIds } },
              orderBy: { createdAt: 'asc' },
              select: { text: true },
            })
          : Promise.resolve([]),
        this.prisma.conversationParticipant.findFirst({
          where: { conversationId, userId: { not: recipientId } },
          select: { userId: true },
        }),
      ]);
      const senderProfile = otherParticipant
        ? await this.prisma.userProfile.findUnique({
            where: { userId: otherParticipant.userId },
            select: { displayName: true },
          })
        : null;

      const body = messages.length > 0 ? truncate(messages.map((m) => m.text).join('\n'), 1000) : fallback.body;
      const collapseKey = `message:${conversationId}`;
      return {
        title: senderProfile?.displayName ?? 'Someone',
        body,
        collapseId: collapseKey,
        // Android needs `tag` (not just `collapseId`) to replace a
        // notification that's already showing, not just coalesce ones
        // still in transit — see Expo's sending-notifications docs.
        tag: collapseKey,
      };
    }

    return fallback;
  }

  /**
   * Who reacted/replied, resolved the same way thought/reply authorship is —
   * only surfaced once the actor has opted to reveal their identity
   * (UserPreferences.showIdentityOnContent), otherwise they stay anonymous
   * here too. One query for every actor across the whole page, not per row.
   */
  private async resolveActorNames(actorIds: string[]): Promise<Map<string, string>> {
    const uniqueIds = [...new Set(actorIds)];
    if (uniqueIds.length === 0) return new Map();
    const revealed = await this.prisma.userPreferences.findMany({
      where: { userId: { in: uniqueIds }, showIdentityOnContent: true },
      select: { userId: true },
    });
    if (revealed.length === 0) return new Map();
    const profiles = await this.prisma.userProfile.findMany({
      where: { userId: { in: revealed.map((r) => r.userId) } },
      select: { userId: true, displayName: true },
    });
    return new Map(profiles.map((p) => [p.userId, p.displayName]));
  }

  async list(userId: string): Promise<NotificationGroup[]> {
    const rows = await this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    const actorIds = rows
      .filter((row) => GROUPABLE_TYPES.has(row.type as NotificationType))
      .map((row) => (row.payload as Record<string, unknown> | null)?.actorId)
      .filter((id): id is string => typeof id === 'string');
    const actorNames = await this.resolveActorNames(actorIds);

    const groups = new Map<string, NotificationGroup>();
    const ordered: NotificationGroup[] = [];

    for (const row of rows) {
      const type = row.type as NotificationType;
      const payload = row.payload as Record<string, unknown> | null;
      const thoughtId = payload?.thoughtId;
      const groupKey =
        GROUPABLE_TYPES.has(type) && typeof thoughtId === 'string' ? `${type}:${thoughtId}` : `solo:${row.id}`;

      const existing = groups.get(groupKey);
      if (existing) {
        existing.groupIds.push(row.id);
        existing.extraCount += 1;
        if (!row.readAt) existing.readAt = null;
        continue;
      }

      const actorId = typeof payload?.actorId === 'string' ? payload.actorId : undefined;
      const group: NotificationGroup = {
        id: row.id,
        type,
        groupIds: [row.id],
        lastActorName: actorId ? (actorNames.get(actorId) ?? null) : null,
        extraCount: 0,
        payload: row.payload,
        readAt: row.readAt,
        createdAt: row.createdAt,
      };
      groups.set(groupKey, group);
      ordered.push(group);
    }

    return ordered;
  }

  async markRead(userId: string, notificationIds: string[]) {
    if (notificationIds.length === 0) return;
    await this.prisma.notification.updateMany({
      where: { id: { in: notificationIds }, userId },
      data: { readAt: new Date() },
    });
  }

  /** Clears the per-conversation unread badge once its messages are viewed —
   * 'message' notifications never show in the tray, but still back that
   * badge, so they still need their own readAt cleared. */
  async markConversationRead(userId: string, conversationId: string) {
    await this.prisma.notification.updateMany({
      where: {
        userId,
        type: 'message',
        readAt: null,
        payload: { path: ['conversationId'], equals: conversationId },
      },
      data: { readAt: new Date() },
    });
  }
}

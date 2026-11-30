import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { BlocksService } from '../blocks/blocks.service.js';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { REALTIME_EVENTS } from '../realtime/realtime-events.js';
import { dailyTranslateLimit, TranslationService } from '../translation/translation.service.js';
import { MessagesQuery } from './messages.schemas.js';

type ReplyToRow = { id: string; senderId: string; text: string; deletedAt: Date | null } | null;

@Injectable()
export class MessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly translation: TranslationService,
    private readonly blocks: BlocksService,
    private readonly featureFlags: FeatureFlagsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  // No placeholder text invented here — null just means "quote unavailable",
  // and the client decides how to render that (e.g. "Original message
  // deleted"), consistent with how every other client-facing string in
  // this service stays out of business logic.
  private mapReplyTo(replyTo: ReplyToRow) {
    if (!replyTo) return null;
    return { id: replyTo.id, senderId: replyTo.senderId, text: replyTo.deletedAt ? null : replyTo.text };
  }

  private withReplyPreview<T extends { replyTo: ReplyToRow }>(message: T) {
    const { replyTo, ...rest } = message;
    return { ...rest, replyTo: this.mapReplyTo(replyTo) };
  }

  private async requireActiveParticipant(userId: string, conversationId: string) {
    const participant = await this.prisma.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
      include: { conversation: { include: { connection: true } } },
    });
    if (!participant) throw new NotFoundException('Conversation not found');
    if (participant.conversation.connection.removedAt) {
      throw new ForbiddenException('This connection has been removed');
    }
    return participant;
  }

  async listConversations(userId: string) {
    const participations = await this.prisma.conversationParticipant.findMany({
      where: { userId, conversation: { connection: { removedAt: null } } },
      include: {
        conversation: {
          include: {
            participants: { where: { userId: { not: userId } }, select: { userId: true } },
            messages: {
              where: { deletedAt: null },
              orderBy: { createdAt: 'desc' },
              take: 1,
              include: { replyTo: { select: { id: true, senderId: true, text: true, deletedAt: true } } },
            },
          },
        },
      },
    });
    return participations.map((p) => ({
      conversationId: p.conversationId,
      otherUserId: p.conversation.participants[0]?.userId ?? null,
      lastMessage: p.conversation.messages[0] ? this.withReplyPreview(p.conversation.messages[0]) : null,
    }));
  }

  async listMessages(userId: string, conversationId: string, query: MessagesQuery) {
    await this.requireActiveParticipant(userId, conversationId);
    const rows = await this.prisma.message.findMany({
      where: { conversationId, deletedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
      include: { replyTo: { select: { id: true, senderId: true, text: true, deletedAt: true } } },
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const messages = rows.map((m) => this.withReplyPreview(m));
    const nextCursor = messages.length === query.limit ? messages[messages.length - 1].id : null;
    return { messages, nextCursor };
  }

  /** Clears this conversation's unread-messages badge — called once the
   * viewer has actually opened it, not on every poll/refresh. Also marks
   * every not-yet-read message the other participant sent as read, and
   * tells their live socket (if any) so their UI can show "Read". */
  async markRead(userId: string, conversationId: string) {
    await this.requireActiveParticipant(userId, conversationId);
    await this.notifications.markConversationRead(userId, conversationId);

    const readAt = new Date();
    const { count } = await this.prisma.message.updateMany({
      where: { conversationId, senderId: { not: userId }, readAt: null },
      data: { readAt },
    });
    if (count > 0) {
      this.realtime.emitToConversation(conversationId, REALTIME_EVENTS.messageRead, {
        conversationId,
        readAt: readAt.toISOString(),
        readerId: userId,
      });
    }
  }

  async sendMessage(userId: string, conversationId: string, text: string, clientId?: string, replyToId?: string) {
    await this.featureFlags.assertNotDisabled('messaging_disabled', 'Messaging is temporarily disabled.');
    await this.featureFlags.assertNoDisallowedLink(text);
    await this.requireActiveParticipant(userId, conversationId);
    const other = await this.prisma.conversationParticipant.findFirst({
      where: { conversationId, userId: { not: userId } },
      select: { userId: true },
    });
    if (other && (await this.blocks.isBlockedEitherWay(userId, other.userId))) {
      throw new ForbiddenException("You can't message this person right now.");
    }

    let replyTo: ReplyToRow = null;
    if (replyToId) {
      const target = await this.prisma.message.findUnique({
        where: { id: replyToId },
        select: { id: true, conversationId: true, senderId: true, text: true, deletedAt: true },
      });
      // Same conversation only — Zod can confirm replyToId is *a* message
      // id, but not that it belongs here, which would otherwise let a
      // participant quote (and so read back the text of) a message from a
      // conversation they aren't part of.
      if (!target || target.conversationId !== conversationId || target.deletedAt) {
        throw new NotFoundException('Message to reply to was not found');
      }
      replyTo = target;
    }

    // Only ever set from a real signal that the recipient's device actually
    // has a live connection — never optimistically (see schema comment).
    const delivered = other ? this.realtime.isUserConnected(other.userId) : false;
    const message = await this.prisma.message.create({
      data: { conversationId, senderId: userId, text, deliveredAt: delivered ? new Date() : null, replyToId: replyToId ?? null },
    });
    const replyToPreview = this.mapReplyTo(replyTo);

    const messageCreatedPayload = {
      id: message.id,
      conversationId,
      senderId: userId,
      text: message.text,
      createdAt: message.createdAt.toISOString(),
      // Echoed back, not persisted — lets the sender's own listener match
      // this broadcast to the optimistic entry it already rendered,
      // regardless of whether the REST response or this event arrives first.
      clientId,
      replyTo: replyToPreview,
    };
    this.realtime.emitToConversation(conversationId, REALTIME_EVENTS.messageCreated, messageCreatedPayload);
    // Also to each participant's own user room — the conversation room
    // only has members who've called conversation.join (i.e. that chat is
    // currently open), so a screen that only shows a conversation preview
    // (the Connections list) would otherwise never see this and would be
    // stuck showing whatever REST last fetched, no matter how many new
    // messages arrived while it wasn't open.
    this.realtime.emitToUser(userId, REALTIME_EVENTS.messageCreated, messageCreatedPayload);
    if (other) this.realtime.emitToUser(other.userId, REALTIME_EVENTS.messageCreated, messageCreatedPayload);
    if (delivered) {
      this.realtime.emitToConversation(conversationId, REALTIME_EVENTS.messageDelivered, {
        conversationId,
        messageId: message.id,
        deliveredAt: message.deliveredAt!.toISOString(),
      });
    }

    if (other) {
      await this.notifications.create(other.userId, 'message', { conversationId, messageId: message.id });
    }
    return { ...message, replyTo: replyToPreview };
  }

  /** On-demand only — never called automatically, just from a "Translate" tap. */
  async translateMessage(viewerId: string, conversationId: string, messageId: string, confirmedTarget?: string) {
    await this.requireActiveParticipant(viewerId, conversationId);
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { id: true, conversationId: true, text: true, deletedAt: true },
    });
    if (!message || message.deletedAt || message.conversationId !== conversationId) {
      throw new NotFoundException('Message not found');
    }

    const preferredLanguage = await this.translation.getPreferredLanguage(viewerId);
    if (!preferredLanguage) {
      throw new BadRequestException('Set a preferred language in your profile before translating.');
    }

    const original = await this.translation.checkOriginal(message.text, preferredLanguage, confirmedTarget);
    if (original) return original;
    if (!(await this.translation.reserveDailyQuota(viewerId, 'message', message.id))) {
      throw new ForbiddenException(
        `You can translate up to ${dailyTranslateLimit()} items per day. Try again tomorrow.`,
      );
    }

    const [translatedText] = await this.translation.translateBatch([message.text], preferredLanguage, [
      { type: 'message', id: message.id },
    ]);
    return { translatedText, language: preferredLanguage };
  }
}

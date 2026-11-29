import { Logger } from '@nestjs/common';
import { CurrentUser, type JwtClaims, WsAuthenticator } from '@nestjs/authentication';
import { seconds, Throttle } from '@nestjs/throttler';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
  type OnGatewayConnection,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';

import { corsOrigins } from '../configure-app.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PresenceService } from './presence.service.js';
import { REALTIME_EVENTS } from './realtime-events.js';
import { conversationRefSchema, typingSchema, type ConversationRef, type Typing } from './realtime.schemas.js';

/** The socket.io room every socket of a user joins on connect — the
 * "secure user-specific room" (spec §2). */
const userChannel = (userId: string) => `user:${userId}`;
/** Joined only after a membership check, by conversation.join below —
 * mirrors MessagesService's own authorization exactly rather than
 * reimplementing it as a separate rule. */
const conversationChannel = (conversationId: string) => `conversation:${conversationId}`;

/**
 * The one centralized real-time gateway — every event in realtime-events.ts
 * flows through here, over one socket.io connection per client. Other
 * services (NotificationsService, MessagesService, ConnectionsService) call
 * its emitToUser/emitToConversation methods after their own writes commit;
 * this class never writes to the database on their behalf — see
 * REALTIME_MIGRATION_REPORT.md for the full design rationale.
 */
@WebSocketGateway({ cors: { origin: corsOrigins() } })
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  private readonly server!: Server;

  constructor(
    private readonly wsAuth: WsAuthenticator,
    private readonly prisma: PrismaService,
    private readonly presence: PresenceService,
  ) {}

  async handleConnection(client: Socket) {
    // Nest runs no guards on handleConnection — WsAuthenticator is what
    // actually gates the handshake; it closes the connection itself when
    // the token is missing/invalid, so there's nothing else to do here.
    const auth = await this.wsAuth.authenticateConnection(client);
    if (!auth) return;

    const userId = (auth.user as { id: string }).id;
    client.data.userId = userId;
    this.presence.addSocket(userId, client.id);
    await client.join(userChannel(userId));

    // A connection lasts as long as its access token — same pattern as
    // every REST request, which re-verifies the token on every call. The
    // client reconnects with a fresh token, same as it would retry a 401.
    const { exp } = (auth.session ?? {}) as JwtClaims;
    if (typeof exp === 'number') {
      const timer = setTimeout(() => client.disconnect(true), exp * 1000 - Date.now());
      client.on('disconnect', () => clearTimeout(timer));
    }
  }

  handleDisconnect(client: Socket) {
    this.presence.removeSocket(client.id);
  }

  @SubscribeMessage('conversation.join')
  async joinConversation(
    @CurrentUser('id') userId: string,
    @ConnectedSocket() client: Socket,
    @MessageBody({ schema: conversationRefSchema }) { conversationId }: ConversationRef,
  ) {
    await this.assertParticipant(userId, conversationId);
    await client.join(conversationChannel(conversationId));
    this.presence.joinConversation(conversationId, userId, client.id);
    return { conversationId, online: this.presence.onlineInConversation(conversationId) };
  }

  @SubscribeMessage('conversation.leave')
  async leaveConversation(
    @CurrentUser('id') userId: string,
    @ConnectedSocket() client: Socket,
    @MessageBody({ schema: conversationRefSchema }) { conversationId }: ConversationRef,
  ) {
    await client.leave(conversationChannel(conversationId));
    this.presence.leaveConversation(conversationId, userId, client.id);
    return { conversationId };
  }

  @Throttle({ default: { limit: 20, ttl: seconds(10) } })
  @SubscribeMessage('typing')
  typing(
    @CurrentUser('id') userId: string,
    @ConnectedSocket() client: Socket,
    @MessageBody({ schema: typingSchema }) { conversationId, isTyping }: Typing,
  ) {
    // Only relayed from a socket that already passed conversation.join's
    // membership check — never trust the conversationId in the payload
    // alone, the same rule REST applies to every conversation-scoped route.
    if (!client.rooms.has(conversationChannel(conversationId))) return;
    const event = isTyping ? REALTIME_EVENTS.typingStarted : REALTIME_EVENTS.typingStopped;
    client.to(conversationChannel(conversationId)).emit(event, { conversationId, userId });
  }

  // ---- Called by other services after their own writes commit ----

  emitToUser(userId: string, event: string, payload: unknown): void {
    this.server.to(userChannel(userId)).emit(event, payload);
  }

  emitToConversation(conversationId: string, event: string, payload: unknown): void {
    this.server.to(conversationChannel(conversationId)).emit(event, payload);
  }

  isUserConnected(userId: string): boolean {
    return this.presence.isUserConnected(userId);
  }

  isUserInConversation(conversationId: string, userId: string): boolean {
    return this.presence.isUserInConversation(conversationId, userId);
  }

  /** A conversation's active participant check, independent of
   * MessagesService so this module never depends on a feature module
   * (it's global — see realtime.module.ts). Mirrors
   * MessagesService.requireActiveParticipant exactly. */
  private async assertParticipant(userId: string, conversationId: string): Promise<void> {
    const participant = await this.prisma.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
      include: { conversation: { include: { connection: true } } },
    });
    if (!participant || participant.conversation.connection.removedAt) {
      this.logger.debug(`Refused conversation.join: ${userId} is not an active participant of ${conversationId}`);
      throw new WsException('Conversation not found');
    }
  }
}

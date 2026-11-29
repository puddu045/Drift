import { Injectable } from '@nestjs/common';

/**
 * Who is connected right now, and which conversation rooms they have open —
 * in-memory, per-instance (this deployment is single-instance; see
 * REALTIME_MIGRATION_REPORT.md for why that means no Redis adapter is
 * needed). Used for two things: deciding whether a push notification would
 * be redundant (NotificationsService), and reporting "online" acks back to
 * a client that just joined a conversation.
 *
 * Keyed by socket id, not just user id, because one account can have
 * several sockets open at once (multiple devices/tabs) — a user stays
 * "connected" until their *last* socket disconnects.
 */
@Injectable()
export class PresenceService {
  private readonly userSockets = new Map<string, Set<string>>();
  // conversationId -> userId -> socket ids that user has that conversation open on
  private readonly conversationMembers = new Map<string, Map<string, Set<string>>>();
  // Reverse index for cleanup on disconnect, since a socket doesn't otherwise
  // know which conversations it joined.
  private readonly socketConversations = new Map<string, Set<string>>();
  private readonly socketUser = new Map<string, string>();

  addSocket(userId: string, socketId: string): void {
    this.socketUser.set(socketId, userId);
    const sockets = this.userSockets.get(userId) ?? new Set();
    sockets.add(socketId);
    this.userSockets.set(userId, sockets);
  }

  /** Call on disconnect. Leaves every conversation room the socket was in too. */
  removeSocket(socketId: string): void {
    const userId = this.socketUser.get(socketId);
    if (userId) {
      const sockets = this.userSockets.get(userId);
      sockets?.delete(socketId);
      if (sockets && sockets.size === 0) this.userSockets.delete(userId);
    }
    this.socketUser.delete(socketId);

    const conversations = this.socketConversations.get(socketId);
    if (conversations && userId) {
      for (const conversationId of conversations) this.leaveConversation(conversationId, userId, socketId);
    }
    this.socketConversations.delete(socketId);
  }

  isUserConnected(userId: string): boolean {
    return (this.userSockets.get(userId)?.size ?? 0) > 0;
  }

  joinConversation(conversationId: string, userId: string, socketId: string): void {
    const members = this.conversationMembers.get(conversationId) ?? new Map<string, Set<string>>();
    const userSocketsInRoom = members.get(userId) ?? new Set<string>();
    userSocketsInRoom.add(socketId);
    members.set(userId, userSocketsInRoom);
    this.conversationMembers.set(conversationId, members);

    const conversations = this.socketConversations.get(socketId) ?? new Set<string>();
    conversations.add(conversationId);
    this.socketConversations.set(socketId, conversations);
  }

  leaveConversation(conversationId: string, userId: string, socketId: string): void {
    const members = this.conversationMembers.get(conversationId);
    const userSocketsInRoom = members?.get(userId);
    userSocketsInRoom?.delete(socketId);
    if (userSocketsInRoom && userSocketsInRoom.size === 0) members?.delete(userId);
    if (members && members.size === 0) this.conversationMembers.delete(conversationId);

    this.socketConversations.get(socketId)?.delete(conversationId);
  }

  isUserInConversation(conversationId: string, userId: string): boolean {
    return (this.conversationMembers.get(conversationId)?.get(userId)?.size ?? 0) > 0;
  }

  /** Every userId with the conversation currently open — used for the
   * "online" list returned when a client joins. */
  onlineInConversation(conversationId: string): string[] {
    return [...(this.conversationMembers.get(conversationId)?.keys() ?? [])];
  }
}

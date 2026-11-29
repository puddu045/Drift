/**
 * The real-time event contract — every event this app emits over the
 * WebSocket gateway, typed. Adding a new event means adding it here first.
 *
 * Every payload carries the entity's own id and a server timestamp; there's
 * no separate "event id" or sequence number because every event type here
 * has a durable, authoritative row behind it (Message.id, Notification.id,
 * ConnectionRequest.id, ...) that the existing REST endpoints can already
 * page through by createdAt+id — that pair *is* the recovery cursor (see
 * REALTIME_MIGRATION_REPORT.md), so this file doesn't need to invent one.
 */

export type MessageCreatedEvent = {
  id: string;
  conversationId: string;
  senderId: string;
  text: string;
  createdAt: string;
  // Echoed back for the sender only (whoever set it on the request) — see
  // messages.service.ts#sendMessage.
  clientId?: string;
  // Swipe-to-reply — null if this message doesn't reply to anything, or
  // {..., text: null} if it does but that original message was since
  // deleted (the client decides how to render that case).
  replyTo?: { id: string; senderId: string; text: string | null } | null;
};

export type MessageDeliveredEvent = {
  conversationId: string;
  messageId: string;
  deliveredAt: string;
};

export type MessageReadEvent = {
  conversationId: string;
  readAt: string;
  // Who read it — so the sender's UI can show "Read" specifically, not just
  // "someone in this 1:1 conversation read something".
  readerId: string;
};

export type TypingEvent = {
  conversationId: string;
  userId: string;
};

export type ConnectionRequestCreatedEvent = {
  id: string;
  senderId: string;
  introMessage: string | null;
  createdAt: string;
};

export type ConnectionRequestAcceptedEvent = {
  requestId: string;
  connectionId: string;
  conversationId: string;
  otherUserId: string;
};

export type ConnectionRequestDeclinedEvent = { requestId: string };
export type ConnectionRequestCancelledEvent = { requestId: string };
export type ConnectionRemovedEvent = { connectionId: string };

export type NotificationCreatedEvent = {
  id: string;
  type: string;
  payload: unknown;
  createdAt: string;
};

/** Keys match the client's own call to `assign`/`socket.emit`-triggered
 * ability — kept intentionally small and stable so this file is the one
 * place every event name is spelled. */
export const REALTIME_EVENTS = {
  messageCreated: 'message.created',
  messageDelivered: 'message.delivered',
  messageRead: 'message.read',
  typingStarted: 'typing.started',
  typingStopped: 'typing.stopped',
  connectionRequestCreated: 'connection.request.created',
  connectionRequestAccepted: 'connection.request.accepted',
  connectionRequestDeclined: 'connection.request.declined',
  connectionRequestCancelled: 'connection.request.cancelled',
  connectionRemoved: 'connection.removed',
  destinyChanged: 'destiny.changed',
  notificationCreated: 'notification.created',
} as const;

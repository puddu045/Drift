// Mirrors api/src/realtime/realtime-events.ts — the two can't literally share
// code across separate npm projects (no monorepo package here), so this is
// kept in sync by hand, the same way a few other backend/mobile type pairs
// already are in this codebase (e.g. ReportTargetType).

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

export type MessageCreatedEvent = {
  id: string;
  conversationId: string;
  senderId: string;
  text: string;
  createdAt: string;
  clientId?: string;
  replyTo?: { id: string; senderId: string; text: string | null } | null;
};

export type MessageDeliveredEvent = { conversationId: string; messageId: string; deliveredAt: string };
export type MessageReadEvent = { conversationId: string; readAt: string; readerId: string };
export type TypingEvent = { conversationId: string; userId: string };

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

export type NotificationCreatedEvent = { id: string; type: string; payload: unknown; createdAt: string };

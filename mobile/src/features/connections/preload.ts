import { useEffect } from 'react';
import { Image } from 'react-native';
import { listConversations } from '@/features/messages/api';
import { getActiveConversation } from '@/features/messages/activeConversation';
import { appendCachedMessage } from '@/features/messages/preload';
import { listNotifications } from '@/features/notifications/api';
import { getPublicProfile, PublicProfile } from '@/features/profile/api';
import type {
  ConnectionRemovedEvent,
  ConnectionRequestAcceptedEvent,
  ConnectionRequestCancelledEvent,
  ConnectionRequestCreatedEvent,
  MessageCreatedEvent,
  NotificationCreatedEvent,
} from '@/features/realtime/events';
import { REALTIME_EVENTS } from '@/features/realtime/events';
import { onReconnect, onRealtimeEvent } from '@/features/realtime/socket';
import { getCached, setCached } from '@/lib/prefetchCache';
import { listConnections, listIncomingRequests } from './api';

function warmPhoto(url?: string | null) {
  if (url) void Image.prefetch(url).catch(() => {});
}

// Lets the tab bar's unread-messages badge (see (tabs)/_layout.tsx) react to
// a freshly fetched inbox without polling — the same small external-store
// pattern as i18n/localeStore.ts.
type Listener = () => void;
const listeners = new Set<Listener>();
export function subscribeInbox(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function fetchInbox(userId: string) {
  const previous = cachedInbox(userId);
  const [requests, people, conversations, notifications] = await Promise.all([
    listIncomingRequests().then(items => {
      items.forEach(item => warmPhoto(item.senderProfile?.photoUrl));
      return items;
    }),
    listConnections().then(async connections => {
      const profiles: Record<string, PublicProfile> = { ...previous?.profiles };
      await Promise.all(connections.map(async connection => {
        const profile = await getPublicProfile(connection.otherUserId).catch(() => undefined);
        if (profile) {
          profiles[connection.otherUserId] = profile;
          warmPhoto(profile.photoUrl);
        }
      }));
      return { connections, profiles };
    }),
    listConversations().catch(() => undefined),
    listNotifications().catch(() => undefined),
  ]);
  const summaries = conversations ? Object.fromEntries(conversations.map(c => [c.conversationId, c])) : previous?.summaries ?? {};
  const badges: Record<string, number> = notifications ? {} : previous?.badges ?? {};
  for (const item of notifications ?? []) {
    const id = item.payload.conversationId;
    if (item.type === 'message' && !item.readAt && typeof id === 'string') badges[id] = (badges[id] ?? 0) + 1;
  }
  return { ...people, requests, summaries, badges, notifications: notifications ?? previous?.notifications ?? [] };
}

type Inbox = {
  notifications: Awaited<ReturnType<typeof listNotifications>>;
  requests: Awaited<ReturnType<typeof listIncomingRequests>>;
  connections: Awaited<ReturnType<typeof listConnections>>;
  profiles: Record<string, PublicProfile>;
  summaries: Record<string, Awaited<ReturnType<typeof listConversations>>[number]>;
  badges: Record<string, number>;
};
const pending = new Map<string, Promise<Inbox>>();
export function cachedInbox(userId: string): Inbox | undefined {
  return getCached<Inbox>('inbox:' + userId);
}

export function preloadInbox(userId: string, force = false): Promise<Inbox> {
  const running = pending.get(userId);
  if (running && !force) return running;
  const request = fetchInbox(userId).then(data => {
    if (pending.get(userId) === request) {
      setCached('inbox:' + userId, data);
      listeners.forEach(listener => listener());
    }
    return data;
  }).finally(() => {
    if (pending.get(userId) === request) pending.delete(userId);
  });
  pending.set(userId, request);
  return request;
}

function patchInbox(userId: string, updater: (inbox: Inbox) => Inbox): void {
  // Nothing cached yet (e.g. a socket event arrived before the first
  // preloadInbox() resolved) — there's nothing to patch; the fetch already
  // in flight will land the full, correct state shortly.
  const current = cachedInbox(userId);
  if (!current) return;
  setCached('inbox:' + userId, updater(current));
  listeners.forEach(listener => listener());
}

/** Optimistically zeroes a conversation's unread badge the instant the
 * viewer opens/reads it, instead of waiting on the markRead REST round
 * trip (markConversationRead → preloadInbox(force)) to land — that round
 * trip is still what the server/other devices rely on, this just removes
 * the visible lag on this one screen. Call it alongside, not instead of,
 * the REST markRead call. */
export function clearBadge(userId: string, conversationId: string): void {
  patchInbox(userId, inbox => {
    if (!(conversationId in inbox.badges)) return inbox;
    const badges = { ...inbox.badges };
    delete badges[conversationId];
    return { ...inbox, badges };
  });
}

/** Marks a tray notification group read in the shared cache the instant
 * the user taps it, instead of waiting on the server round trip (already
 * fired alongside this, as the source of truth) or the next incoming
 * event to refresh it — otherwise the bell badge it backs can outlive the
 * screen that's showing the item as already read. */
export function markNotificationRead(userId: string, notificationIds: string[]): void {
  patchInbox(userId, inbox => ({
    ...inbox,
    notifications: inbox.notifications.map(n => (notificationIds.includes(n.id) ? { ...n, readAt: new Date().toISOString() } : n)),
  }));
}

/** Keeps the cached inbox current from live socket events — connection
 * requests, acceptances/cancellations, removals, and new-message badges —
 * instead of the Connections screen/tab badge/bell needing a refetch (or a
 * reopen) to see them. Call once, for the lifetime of the session (see
 * RootNavigator). A dropped/absent socket is never fatal: the next
 * preloadInbox() (on focus or pull-to-refresh) still catches up from REST. */
export function useInboxRealtimeSync(userId: string | undefined): void {
  useEffect(() => {
    if (!userId) return;

    const resolveProfile = (otherUserId: string) => {
      if (cachedInbox(userId)?.profiles[otherUserId]) return;
      getPublicProfile(otherUserId)
        .then(profile => {
          warmPhoto(profile.photoUrl);
          patchInbox(userId, inbox => ({ ...inbox, profiles: { ...inbox.profiles, [otherUserId]: profile } }));
        })
        .catch(() => {});
    };

    const unsubscribers = [
      onRealtimeEvent<ConnectionRequestCreatedEvent>(REALTIME_EVENTS.connectionRequestCreated, event => {
        patchInbox(userId, inbox => ({
          ...inbox,
          requests: [
            {
              id: event.id,
              senderId: event.senderId,
              recipientId: userId,
              status: 'pending',
              introMessage: event.introMessage,
              createdAt: event.createdAt,
              senderProfile: inbox.profiles[event.senderId]
                ? { displayName: inbox.profiles[event.senderId].displayName, photoUrl: inbox.profiles[event.senderId].photoUrl }
                : null,
            },
            ...inbox.requests.filter(r => r.id !== event.id),
          ],
        }));
        resolveProfile(event.senderId);
      }),
      onRealtimeEvent<ConnectionRequestAcceptedEvent>(REALTIME_EVENTS.connectionRequestAccepted, event => {
        patchInbox(userId, inbox => ({
          ...inbox,
          requests: inbox.requests.filter(r => r.id !== event.requestId),
          connections: [
            {
              id: event.connectionId,
              otherUserId: event.otherUserId,
              conversationId: event.conversationId,
              createdAt: new Date().toISOString(),
              isBlocked: false,
            },
            ...inbox.connections.filter(c => c.id !== event.connectionId),
          ],
        }));
        resolveProfile(event.otherUserId);
      }),
      // Declined has no mobile UI surface to update — the app tracks no
      // state for a request's *own* sender once it's sent (only the
      // recipient-side incoming list is cached here), so there's nothing to
      // patch; cancelled removes it from the recipient's incoming list.
      onRealtimeEvent<ConnectionRequestCancelledEvent>(REALTIME_EVENTS.connectionRequestCancelled, event => {
        patchInbox(userId, inbox => ({ ...inbox, requests: inbox.requests.filter(r => r.id !== event.requestId) }));
      }),
      onRealtimeEvent<ConnectionRemovedEvent>(REALTIME_EVENTS.connectionRemoved, event => {
        patchInbox(userId, inbox => ({ ...inbox, connections: inbox.connections.filter(c => c.id !== event.connectionId) }));
      }),
      // Reaches us via our own user room regardless of whether this
      // conversation's chat screen is open (see
      // MessagesService.sendMessage) — notification.created below only
      // carries a badge-worthy signal, not the message text, so this is
      // the one that keeps the Chats-list preview line current live.
      onRealtimeEvent<MessageCreatedEvent>(REALTIME_EVENTS.messageCreated, event => {
        appendCachedMessage(userId, event.conversationId, {
          id: event.id,
          conversationId: event.conversationId,
          senderId: event.senderId,
          text: event.text,
          createdAt: event.createdAt,
          deliveredAt: null,
          readAt: null,
          replyTo: event.replyTo ?? null,
        });
        patchInbox(userId, inbox => {
          const otherUserId =
            inbox.summaries[event.conversationId]?.otherUserId
            ?? inbox.connections.find(c => c.conversationId === event.conversationId)?.otherUserId
            ?? null;
          return {
            ...inbox,
            summaries: {
              ...inbox.summaries,
              [event.conversationId]: {
                conversationId: event.conversationId,
                otherUserId,
                lastMessage: {
                  id: event.id,
                  conversationId: event.conversationId,
                  senderId: event.senderId,
                  text: event.text,
                  createdAt: event.createdAt,
                  deliveredAt: null,
                  readAt: null,
                  replyTo: event.replyTo ?? null,
                },
              },
            },
          };
        });
      }),
      onRealtimeEvent<NotificationCreatedEvent>(REALTIME_EVENTS.notificationCreated, event => {
        const conversationId = (event.payload as Record<string, unknown> | null)?.conversationId;
        if (event.type === 'message' && typeof conversationId === 'string') {
          // This conversation's ChatScreen is open right now — it already
          // calls clearBadge() for exactly this message (see its own
          // message.created handler), and notification.created for it
          // typically lands a beat *after* that broadcast, since the server
          // emits it only once sendMessage's three socket emits have gone
          // out. Incrementing here regardless would silently undo that
          // clear a moment later.
          if (getActiveConversation() === conversationId) return;
          patchInbox(userId, inbox => ({
            ...inbox,
            badges: { ...inbox.badges, [conversationId]: (inbox.badges[conversationId] ?? 0) + 1 },
          }));
          return;
        }
        // Every other type (reaction/reply/connection_request/
        // connection_accepted/destiny_ready) is what the bell badge
        // counts — it needs the server's grouping logic (folding several
        // reactions on one thought into one row), which isn't worth
        // re-deriving client-side, so a targeted refetch keeps
        // inbox.notifications correct instead.
        preloadInbox(userId, true).catch(() => {});
      }),
    ];

    // The database is the source of truth, not the socket connection — a
    // reconnect means some window of events could have been missed (the
    // app backgrounded, the network dropped), so a full, authoritative
    // resync is simpler and safer here than trying to replay individual
    // events for a gap of unknown size.
    const unsubscribeReconnect = onReconnect(() => {
      preloadInbox(userId, true).catch(() => {});
    });

    return () => {
      unsubscribeReconnect();
      unsubscribers.forEach(unsubscribe => unsubscribe());
    };
  }, [userId]);
}

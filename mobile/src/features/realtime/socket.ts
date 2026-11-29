import { io, Socket } from 'socket.io-client';

import { API_URL } from '@/lib/api';
import { supabase } from '@/lib/supabase';

// One connection for the whole app, not one per screen — screens subscribe
// to events on this shared socket instead of opening their own. Created
// once a session exists (see useRealtimeConnection, called once from
// RootNavigator) and torn down on sign-out.
let socket: Socket | null = null;

// React fires a child's mount effect before its parent's (the opposite of
// what you'd expect), so a screen's own onRealtimeEvent() call can run
// before RootNavigator's connectSocket() call has executed. Subscriptions
// are kept here and (re)applied to whatever socket exists now or is
// created later, so subscribing never depends on call order, and a brand
// new socket after a sign-out/sign-in cycle picks up everything still
// active automatically.
// Matches socket.io's own .on()/.off() handler signature.
type Subscription = { event: string; handler: (...args: any[]) => void };
const subscriptions = new Set<Subscription>();

// Conversation rooms a screen currently wants to be in. The server doesn't
// remember room membership across a reconnect — a dropped/reconnected
// socket gets a new socket.id and starts in no rooms — so without this,
// a chat screen that stays open across a network blip would silently stop
// receiving message.created/delivered/read/typing for that conversation
// until it was reopened. Replayed on every 'connect' (initial and
// reconnects alike); re-sending a join the server already granted is a
// harmless no-op.
const desiredRooms = new Set<string>();

type ReconnectHandler = () => void;
const reconnectHandlers = new Set<ReconnectHandler>();
let hasConnectedOnce = false;

export function connectSocket(): Socket {
  if (socket) return socket;
  socket = io(API_URL, {
    transports: ['websocket'],
    // Re-evaluated on every (re)connection attempt, so a token refreshed
    // since the last attempt — or expired, per the server's own
    // disconnect-at-exp timer — is picked up without the app doing
    // anything itself; reconnection with exponential backoff + jitter is
    // socket.io's own default behavior, not configured here.
    auth: (cb) => {
      supabase.auth
        .getSession()
        .then(({ data }) => cb({ token: data.session?.access_token }))
        .catch(() => cb({}));
    },
  });
  for (const sub of subscriptions) socket.on(sub.event, sub.handler);
  socket.on('connect', () => {
    for (const conversationId of desiredRooms) socket?.emit('conversation.join', { conversationId });
    // The very first connect of a session already gets fresh data from
    // each screen's own mount-time fetch — only a *re*connect (meaning the
    // app was live and then lost the socket) needs a missed-event recovery
    // pass, since that's the only window anything could have been missed.
    if (hasConnectedOnce) reconnectHandlers.forEach((handler) => handler());
    hasConnectedOnce = true;
  });
  return socket;
}

export function disconnectSocket(): void {
  socket?.disconnect();
  socket = null;
  desiredRooms.clear();
  hasConnectedOnce = false;
}

export function getSocket(): Socket | null {
  return socket;
}

/** Subscribes to an event on the shared socket — safe to call whether or
 * not a socket exists yet, and survives a later disconnect/reconnect or a
 * sign-out/sign-in cycle that replaces the underlying socket. */
export function onRealtimeEvent<T>(event: string, handler: (payload: T) => void): () => void {
  const sub: Subscription = { event, handler: handler as Subscription['handler'] };
  subscriptions.add(sub);
  socket?.on(event, sub.handler);
  return () => {
    subscriptions.delete(sub);
    socket?.off(event, sub.handler);
  };
}

/** Fires on every reconnect (not the initial connect) — the signal to redo
 * a REST catch-up fetch for whatever missed events the DB might hold,
 * since the database (not the socket) is the source of truth. Room
 * rejoining for `joinConversation` callers happens automatically and
 * doesn't need this. */
export function onReconnect(handler: ReconnectHandler): () => void {
  reconnectHandlers.add(handler);
  return () => reconnectHandlers.delete(handler);
}

/** Resolves with the join ack ({conversationId, online}), or undefined if
 * there's no socket, the ack times out, or the join is refused (not an
 * active participant) — callers fall back to the REST history fetch
 * either way, so a join failing here is never fatal to opening the chat. */
export async function joinConversation(conversationId: string) {
  desiredRooms.add(conversationId);
  if (!socket) return undefined;
  try {
    return await socket.timeout(5000).emitWithAck('conversation.join', { conversationId });
  } catch {
    return undefined;
  }
}

export function leaveConversation(conversationId: string): void {
  desiredRooms.delete(conversationId);
  socket?.emit('conversation.leave', { conversationId });
}

export function emitTyping(conversationId: string, isTyping: boolean): void {
  socket?.emit('typing', { conversationId, isTyping });
}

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
  return socket;
}

export function disconnectSocket(): void {
  socket?.disconnect();
  socket = null;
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

/** Resolves with the join ack ({conversationId, online}), or undefined if
 * there's no socket, the ack times out, or the join is refused (not an
 * active participant) — callers fall back to the REST history fetch
 * either way, so a join failing here is never fatal to opening the chat. */
export async function joinConversation(conversationId: string) {
  if (!socket) return undefined;
  try {
    return await socket.timeout(5000).emitWithAck('conversation.join', { conversationId });
  } catch {
    return undefined;
  }
}

export function leaveConversation(conversationId: string): void {
  socket?.emit('conversation.leave', { conversationId });
}

export function emitTyping(conversationId: string, isTyping: boolean): void {
  socket?.emit('typing', { conversationId, isTyping });
}

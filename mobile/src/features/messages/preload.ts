import { getCached, setCached } from '@/lib/prefetchCache';
import { listMessages, Message } from './api';

const pending = new Map<string, Promise<Message[]>>();

export function cachedMessages(userId: string, conversationId: string) {
  return getCached<Message[]>(`messages:${userId}:${conversationId}`);
}

/** Appends a live message.created event straight into this conversation's
 * cache, so the next time ChatScreen mounts for it — seeding its initial
 * state from cachedMessages() — it doesn't paint stale content and then
 * visibly "pop in" the real data once its own refetch lands. No-ops if
 * nothing's cached yet for this conversation (the first loadMessages()
 * call will fetch it fresh, this one included, regardless). */
export function appendCachedMessage(userId: string, conversationId: string, message: Message): void {
  const key = `messages:${userId}:${conversationId}`;
  const current = getCached<Message[]>(key);
  if (!current || current.some(m => m.id === message.id)) return;
  setCached(key, [...current, message]);
}

export function loadMessages(userId: string, conversationId: string, force = false) {
  const key = `messages:${userId}:${conversationId}`;
  const running = pending.get(key);
  if (running && !force) return running;
  const request: Promise<Message[]> = listMessages(conversationId).then(result => {
    const messages = result.messages.slice().reverse();
    if (pending.get(key) === request) setCached(key, messages);
    return messages;
  }).finally(() => {
    if (pending.get(key) === request) pending.delete(key);
  });
  pending.set(key, request);
  return request;
}

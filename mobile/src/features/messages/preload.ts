import { getCached, setCached } from '@/lib/prefetchCache';
import { listMessages, Message } from './api';

const pending = new Map<string, Promise<Message[]>>();

export function cachedMessages(userId: string, conversationId: string) {
  return getCached<Message[]>(`messages:${userId}:${conversationId}`);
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

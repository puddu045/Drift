import { listNotifications } from '@/features/notifications/api';
import { listInteractions, listMyThoughts, listThoughts, Thought } from '@/features/thoughts/api';
export type Mode = 'world' | 'mine' | 'interactions';
export type ModeData = { thoughts: Thought[]; notifiedIds: Set<string> };

// Each feed is warmed at launch and refreshed when focused.
export const MODE_CACHE_KEYS: Record<Mode, string> = {
  world: 'universe:world',
  mine: 'universe:mine',
  interactions: 'universe:interactions',
};

async function fetchFeed(mode: Mode): Promise<ModeData> {
  if (mode === 'world') {
    const result = await listThoughts();
    return { thoughts: result.thoughts, notifiedIds: new Set<string>() };
  }
  if (mode === 'interactions') {
    const result = await listInteractions();
    return { thoughts: result, notifiedIds: new Set<string>() };
  }
  const [mine, notifications] = await Promise.all([listMyThoughts(), listNotifications()]);
  const ids = new Set<string>();
  for (const n of notifications) {
    if (
      (n.type === 'reaction' || n.type === 'reply') &&
      !n.readAt &&
      typeof n.payload.thoughtId === 'string'
    ) {
      ids.add(n.payload.thoughtId);
    }
  }
  return { thoughts: mine, notifiedIds: ids };
}

const pending = new Map<string, Promise<ModeData>>();
export function loadFeed(mode: Mode, userId: string) {
  const key = userId + ':' + mode;
  const running = pending.get(key);
  if (running) return running;
  const request = fetchFeed(mode).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

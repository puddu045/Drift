import { loadMessages } from '@/features/messages/preload';
import { useEffect } from 'react';

import { preloadInbox } from '@/features/connections/preload';
import { preloadDestiny } from '@/features/destiny/preload';
import { getTranslationUsage } from '@/features/profile/api';
import { loadFeed, MODE_CACHE_KEYS } from '@/features/universe/feed';

import { setCached } from './prefetchCache';


/**
 * Warms each tab's first-load data right after sign-in, so switching to a
 * tab you haven't visited yet this session can render immediately from
 * cache instead of a blank/spinner state — each screen still does its own
 * normal fetch afterward (on mount or focus, as it already did) to keep
 * data fresh; this only seeds the first paint. Best-effort: a failure here
 * is silently ignored, since the screen's own fetch will show its own
 * error state if something's genuinely wrong.
 */
export function usePrefetchTabs(userId?: string) {
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;

    for (const mode of ['world', 'mine', 'interactions'] as const) {
      loadFeed(mode, userId).then(result => {
        if (!cancelled) setCached(MODE_CACHE_KEYS[mode] + ':' + userId, result);
      }).catch(() => {});
    }

    void preloadDestiny(userId).catch(() => {});

    getTranslationUsage().then(usage => {
      if (!cancelled) setCached('translationUsage:' + userId, usage);
    }).catch(() => {});

    void preloadInbox(userId).then(async inbox => {
      const chats = inbox.connections.slice();
      async function warmChats(id: string) {
        while (!cancelled && chats.length) {
          const conversation = chats.shift()?.conversationId;
          if (conversation) await loadMessages(id, conversation).catch(() => {});
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, chats.length) }, () => warmChats(userId)));
    }).catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [userId]);
}

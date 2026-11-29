import { Image } from 'react-native';
import { getCached, setCached } from '@/lib/prefetchCache';
import { DailyDestiny, getTodayDestiny } from './api';

const pending = new Map<string, Promise<DailyDestiny>>();
const keyFor = (userId: string) => 'destiny-encounter:' + userId;

export function cachedDestiny(userId: string) {
  return getCached<DailyDestiny>(keyFor(userId));
}

export function cacheDestiny(userId: string, value: DailyDestiny) {
  setCached(keyFor(userId), value);
  if (value.entry?.profile?.photoUrl) void Image.prefetch(value.entry.profile.photoUrl).catch(() => {});
}

export function preloadDestiny(userId: string, force = false) {
  const running = pending.get(userId);
  if (running && !force) return running;
  const request = getTodayDestiny().then(value => {
    if (pending.get(userId) === request) cacheDestiny(userId, value);
    return value;
  }).finally(() => {
    if (pending.get(userId) === request) pending.delete(userId);
  });
  pending.set(userId, request);
  return request;
}

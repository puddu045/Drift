import { requestTranslation } from '@/lib/requestTranslation';
import { setAppLanguage } from '@/i18n/localeStore';
import { getCached, setCached } from '@/lib/prefetchCache';
import { api } from '@/lib/api';
import { MoodId } from '@/theme';

export type RelationshipIntent = 'friendship' | 'romance' | 'open' | 'just_sharing';

export type Profile = {
  userId: string;
  displayName: string;
  photoUrl: string | null;
  bio: string | null;
  country: string | null;
  relationshipIntent: RelationshipIntent;
  createdAt: string;
  updatedAt: string;
  showIdentityOnContent: boolean;
  preferredLanguage: string | null;
  appLanguage: string | null;
};

export type UpsertProfileInput = {
  displayName: string;
  bio?: string;
  country?: string;
  relationshipIntent?: RelationshipIntent;
  photoUrl?: string;
  /** ISO "YYYY-MM-DD". Optional — only sent once, at first-time setup. */
  dateOfBirth?: string;
};

export function getOwnProfile() {
  return api.get<Profile>('/profiles/me?identity=name').then(profile => {
    setCached('profile:' + profile.userId, profile);
    return profile;
  });
}

export function completeOwnProfile(input: {
  displayName: string;
  dateOfBirth: string;
  appLanguage: string;
  preferredLanguage: string;
}) {
  return api.post<Profile>('/profiles/me/setup', input).then(profile => {
    setCached('profile:' + profile.userId, profile);
    return profile;
  });
}

export function upsertOwnProfile(input: UpsertProfileInput) {
  return api.patch<Profile>('/profiles/me?identity=name', input).then(profile => {
    const key = 'profile:' + profile.userId;
    const cached = getCached<Profile>(key);
    if (cached) setCached(key, { ...cached, ...profile });
    return profile;
  });
}

export type PublicProfile = {
  userId: string;
  displayName: string;
  photoUrl: string | null;
  bio: string | null;
  relationshipIntent: RelationshipIntent;
  country: string | null;
  interests: string[];
};

export function getPublicProfile(userId: string) {
  return api.get<PublicProfile>(`/profiles/${userId}?identity=name`);
}

export type ProfileStats = { thoughts: number; replies: number; connections: number };

export function getProfileStats() {
  return api.get<ProfileStats>('/profiles/me/stats');
}

export type AuthoredThought = { id: string; text: string; mood: MoodId; createdAt: string };

export function getPublicThoughtsByAuthor(userId: string) {
  return api.get<AuthoredThought[]>(`/profiles/${userId}/thoughts`);
}

export type UpdatePreferencesInput = {
  showIdentityOnContent?: boolean;
  showCountry?: boolean;
  showActivity?: boolean;
  discoverable?: boolean;
  allowConnectionRequests?: boolean;
  notifyDestiny?: boolean;
  /** A language code (e.g. "en", "pt") to translate thoughts, replies and
   * bios into, or null to turn translation off. */
  preferredLanguage?: string | null;
  appLanguage?: string;
};

export function updatePreferences(input: UpdatePreferencesInput) {
  return api.patch<void>('/profiles/me/preferences', input).then(() => {
    if (input.appLanguage !== undefined) setAppLanguage(input.appLanguage);
  });
}

export type Interest = { id: string; name: string };

export function listInterests() {
  return api.get<Interest[]>('/interests');
}

export function getMyInterestIds() {
  return api.get<string[]>('/profiles/me/interests');
}

export function setMyInterests(interestIds: string[]) {
  return api.put<void>('/profiles/me/interests', { interestIds });
}

export type Translation = { translatedText: string; language: string };

/** On-demand only — a "Translate" tap on a profile's bio, never automatic. */
export function translateBio(userId: string) {
  return requestTranslation(`/profiles/${userId}/translate-bio`);
}

export type TranslationUsage = { used: number; limit: number };

/** How much of today's shared translate quota (thoughts, replies, bios —
 * one pool) the current user has used. */
export function getTranslationUsage() {
  return api.get<TranslationUsage>('/profiles/me/translation-usage');
}

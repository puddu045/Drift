import { z } from 'zod';

export const relationshipIntentSchema = z.enum(['friendship', 'romance', 'open', 'just_sharing']);

const appLanguage = z.enum(["en","es","pt","fr","de","it","nl","pl","sv","el","tr","ru","uk","hi","bn","pa","gu","mr","ta","te","kn","ml","th","vi","id","ms","tl","ko","ja","zh-CN","zh-TW","sw"]);
const translationLanguage = z.string().trim().min(2).max(10).regex(/^[a-zA-Z-]+$/);

export const profileSetupSchema = z.object({
  displayName: z.string().trim().min(1).max(60),
  dateOfBirth: z.iso.date(),
  appLanguage,
  preferredLanguage: translationLanguage,
});
export type ProfileSetup = z.infer<typeof profileSetupSchema>;

export const upsertProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(60),
  bio: z.string().trim().max(280).optional(),
  country: z.string().trim().length(2).optional(),
  relationshipIntent: relationshipIntentSchema.optional(),
  photoUrl: z.url().optional(),
  // Optional for backward compatibility with clients that don't collect
  // this yet — see UsersService.upsertProfile for the 18+ enforcement this
  // feeds, and UserProfile.dateOfBirth in the schema for why it's optional.
  dateOfBirth: z.iso.date().optional(),
});
export type UpsertProfile = z.infer<typeof upsertProfileSchema>;

export const userIdParamSchema = z.uuid();

export const updatePreferencesSchema = z.object({
  showIdentityOnContent: z.boolean().optional(),
  showCountry: z.boolean().optional(),
  notifyDestiny: z.boolean().optional(),
  showActivity: z.boolean().optional(),
  discoverable: z.boolean().optional(),
  allowConnectionRequests: z.boolean().optional(),
  // A language code (e.g. "en", "es", "pt-BR") to translate thoughts,
  // replies and bios into, or null to turn translation off and see content
  // exactly as written. Omitted (not sent) leaves it unchanged.
  preferredLanguage: translationLanguage.nullable().optional(),
  appLanguage: appLanguage.optional(),
});
export type UpdatePreferences = z.infer<typeof updatePreferencesSchema>;

export const setInterestsSchema = z.object({
  interestIds: z.array(z.uuid()).max(20),
});
export type SetInterests = z.infer<typeof setInterestsSchema>;

import { Injectable, ServiceUnavailableException } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';

/**
 * The fixed set of flags the app actually reads (see each key's call site).
 * A `FeatureFlag` row with any other key can still exist in the admin portal
 * (useful for a rollout the app doesn't check yet) but only these do
 * anything — keeping this list explicit, rather than accepting any string
 * anywhere a flag is checked, is what stops a renamed/misspelled key from
 * silently becoming a no-op switch.
 */
export const FEATURE_FLAG_KEYS = [
  'registration_disabled',
  'posting_disabled',
  'universe_disabled',
  'destiny_disabled',
  'connections_disabled',
  'messaging_disabled',
  'anonymous_posting_disabled',
  'uploads_disabled',
  'external_links_disabled',
  'translation_disabled',
  'maintenance_mode',
] as const;
export type FeatureFlagKey = (typeof FEATURE_FLAG_KEYS)[number];

const CACHE_TTL_MS = 5_000;

// A plain `https://...`/`http://...`/`www....` prefix — intentionally broad
// (it'll also catch a bare "www.example.com"), since the point of this flag
// is to buy time during an active spam/phishing spree, not to be a precise
// URL parser.
const URL_PATTERN = /\b((https?:\/\/)|(www\.))\S+/i;

@Injectable()
export class FeatureFlagsService {
  // A short TTL, not request-scoped: every gated action would otherwise hit
  // the database on every single call. 5s means a flag an admin just
  // flipped takes effect for the next request almost immediately, without
  // needing a redeploy — invalidate() (called by AdminFeatureFlagsService on
  // every write) makes it effectively instant for whoever made the change.
  private readonly cache = new Map<string, { enabled: boolean; expiresAt: number }>();

  constructor(private readonly prisma: PrismaService) {}

  async isEnabled(key: FeatureFlagKey): Promise<boolean> {
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.enabled;
    const flag = await this.prisma.featureFlag.findUnique({ where: { key } });
    const enabled = flag?.enabled ?? false;
    this.cache.set(key, { enabled, expiresAt: Date.now() + CACHE_TTL_MS });
    return enabled;
  }

  /** The single point every gated action calls through — a disabled flag
   * always throws the same clear, consistent 503. */
  async assertNotDisabled(key: FeatureFlagKey, message: string): Promise<void> {
    if (await this.isEnabled(key)) {
      throw new ServiceUnavailableException(message);
    }
  }

  /** Shared by every text-content entry point (thoughts, replies, messages)
   * so the link pattern and the flag it's gated by live in exactly one
   * place. */
  async assertNoDisallowedLink(text: string): Promise<void> {
    if (!(await this.isEnabled('external_links_disabled'))) return;
    if (URL_PATTERN.test(text)) {
      throw new ServiceUnavailableException('Links aren\'t allowed right now — please remove the link and try again.');
    }
  }

  invalidate(key: string) {
    this.cache.delete(key);
  }
}

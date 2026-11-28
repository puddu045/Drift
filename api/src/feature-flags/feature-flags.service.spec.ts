import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';

import { PrismaService } from '../prisma/prisma.service.js';
import { FeatureFlagsService } from './feature-flags.service.js';

describe('FeatureFlagsService', () => {
  const prisma = { featureFlag: { findUnique: vi.fn() } };
  let service: FeatureFlagsService;

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    const moduleRef = await Test.createTestingModule({
      providers: [FeatureFlagsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(FeatureFlagsService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('isEnabled', () => {
    it('returns false when the flag does not exist', async () => {
      prisma.featureFlag.findUnique.mockResolvedValue(null);
      await expect(service.isEnabled('posting_disabled')).resolves.toBe(false);
    });

    it('returns the stored value', async () => {
      prisma.featureFlag.findUnique.mockResolvedValue({ key: 'posting_disabled', enabled: true });
      await expect(service.isEnabled('posting_disabled')).resolves.toBe(true);
    });

    it('caches the result — a second call within the TTL does not hit the database again', async () => {
      prisma.featureFlag.findUnique.mockResolvedValue({ key: 'posting_disabled', enabled: true });
      await service.isEnabled('posting_disabled');
      await service.isEnabled('posting_disabled');
      expect(prisma.featureFlag.findUnique).toHaveBeenCalledTimes(1);
    });

    it('re-queries once the cache entry expires', async () => {
      prisma.featureFlag.findUnique.mockResolvedValue({ key: 'posting_disabled', enabled: true });
      await service.isEnabled('posting_disabled');
      vi.advanceTimersByTime(6_000);
      await service.isEnabled('posting_disabled');
      expect(prisma.featureFlag.findUnique).toHaveBeenCalledTimes(2);
    });

    it('invalidate() forces a fresh read on the next call', async () => {
      prisma.featureFlag.findUnique.mockResolvedValue({ key: 'posting_disabled', enabled: true });
      await service.isEnabled('posting_disabled');
      service.invalidate('posting_disabled');
      await service.isEnabled('posting_disabled');
      expect(prisma.featureFlag.findUnique).toHaveBeenCalledTimes(2);
    });
  });

  describe('assertNotDisabled', () => {
    it('throws when the flag is enabled', async () => {
      prisma.featureFlag.findUnique.mockResolvedValue({ key: 'posting_disabled', enabled: true });
      await expect(service.assertNotDisabled('posting_disabled', 'Posting is off.')).rejects.toThrow(
        ServiceUnavailableException,
      );
    });

    it('does nothing when the flag is disabled or missing', async () => {
      prisma.featureFlag.findUnique.mockResolvedValue(null);
      await expect(service.assertNotDisabled('posting_disabled', 'Posting is off.')).resolves.toBeUndefined();
    });
  });

  describe('assertNoDisallowedLink', () => {
    it('does nothing when external_links_disabled is off, even with a link in the text', async () => {
      prisma.featureFlag.findUnique.mockResolvedValue(null);
      await expect(service.assertNoDisallowedLink('visit https://example.com')).resolves.toBeUndefined();
    });

    it('throws for an http(s) link when the flag is on', async () => {
      prisma.featureFlag.findUnique.mockResolvedValue({ key: 'external_links_disabled', enabled: true });
      await expect(service.assertNoDisallowedLink('visit https://example.com')).rejects.toThrow(
        ServiceUnavailableException,
      );
    });

    it('throws for a bare www. link when the flag is on', async () => {
      prisma.featureFlag.findUnique.mockResolvedValue({ key: 'external_links_disabled', enabled: true });
      await expect(service.assertNoDisallowedLink('visit www.example.com')).rejects.toThrow(
        ServiceUnavailableException,
      );
    });

    it('allows plain text with no link when the flag is on', async () => {
      prisma.featureFlag.findUnique.mockResolvedValue({ key: 'external_links_disabled', enabled: true });
      await expect(service.assertNoDisallowedLink('just a normal thought, no links here')).resolves.toBeUndefined();
    });
  });
});

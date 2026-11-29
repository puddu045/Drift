import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';

import { BlocksService } from '../blocks/blocks.service.js';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TranslationService } from '../translation/translation.service.js';
import { UsersService } from './users.service.js';

function uniqueConstraintError() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the constraint: `users_pkey`', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

describe('UsersService', () => {
  const prisma = {
    user: { upsert: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
    userProfile: { findUnique: vi.fn(), upsert: vi.fn(), updateMany: vi.fn() },
    userPreferences: { findUnique: vi.fn() },
    userInterest: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
    interest: { count: vi.fn() },
    destinyEvent: { deleteMany: vi.fn() },
    destinyAnswer: { deleteMany: vi.fn() },
    $executeRaw: vi.fn(),
    deviceToken: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
  };
  const translation = {
    getPreferredLanguage: vi.fn().mockResolvedValue(null),
    translateBatch: vi.fn(),
    reserveDailyQuota: vi.fn().mockResolvedValue(true),
    getDailyUsage: vi.fn(),
  };
  const blocks = {
    isBlockedEitherWay: vi.fn().mockResolvedValue(false),
  };
  const featureFlags = { isEnabled: vi.fn(), assertNotDisabled: vi.fn(), assertNoDisallowedLink: vi.fn() };
  let service: UsersService;

  beforeEach(async () => {
    vi.resetAllMocks();
    translation.getPreferredLanguage.mockResolvedValue(null);
    translation.reserveDailyQuota.mockResolvedValue(true);
    blocks.isBlockedEitherWay.mockResolvedValue(false);
    featureFlags.isEnabled.mockResolvedValue(false);
    featureFlags.assertNotDisabled.mockResolvedValue(undefined);
    featureFlags.assertNoDisallowedLink.mockResolvedValue(undefined);
    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prisma },
        { provide: TranslationService, useValue: translation },
        { provide: BlocksService, useValue: blocks },
        { provide: FeatureFlagsService, useValue: featureFlags },
      ],
    }).compile();
    service = moduleRef.get(UsersService);
  });

  describe('ensureUser', () => {
    it('upserts a bare user row by id, creating nothing extra on update', async () => {
      prisma.user.upsert.mockResolvedValue({ id: 'u1', status: 'active' });
      await service.ensureUser('u1');
      expect(prisma.user.upsert).toHaveBeenCalledWith({
        where: { id: 'u1' },
        update: {},
        create: { id: 'u1' },
      });
    });

    it('falls back to a plain fetch when a concurrent request wins the create race', async () => {
      prisma.user.upsert.mockRejectedValue(uniqueConstraintError());
      prisma.user.findUniqueOrThrow.mockResolvedValue({ id: 'u1', status: 'active' });

      await expect(service.ensureUser('u1')).resolves.toMatchObject({ id: 'u1' });
      expect(prisma.user.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: 'u1' } });
    });

    it('rethrows any other error from the upsert', async () => {
      prisma.user.upsert.mockRejectedValue(new Error('boom'));
      await expect(service.ensureUser('u1')).rejects.toThrow('boom');
      expect(prisma.user.findUniqueOrThrow).not.toHaveBeenCalled();
    });
  });

  describe('upsertProfile', () => {
    const data = { displayName: 'Alice', username: 'alice' } as const;

    it('rejects a username already taken by someone else', async () => {
      prisma.userProfile.findUnique.mockResolvedValue({ userId: 'other-user' });
      await expect(service.upsertProfile('u1', data)).rejects.toThrow(ConflictException);
      expect(prisma.userProfile.upsert).not.toHaveBeenCalled();
    });

    it('allows the same user to keep their own username', async () => {
      prisma.userProfile.findUnique.mockResolvedValue({ userId: 'u1' });
      prisma.userProfile.upsert.mockResolvedValue({ userId: 'u1', ...data });
      await expect(service.upsertProfile('u1', data)).resolves.toMatchObject({ userId: 'u1' });
    });

    it('rejects creating a brand-new profile when registration_disabled is on', async () => {
      prisma.userProfile.findUnique.mockResolvedValue(null);
      featureFlags.assertNotDisabled.mockRejectedValue(
        new ServiceUnavailableException('New account setup is temporarily disabled.'),
      );
      await expect(service.upsertProfile('u1', data)).rejects.toThrow(ServiceUnavailableException);
      expect(prisma.userProfile.upsert).not.toHaveBeenCalled();
    });

    it('does not check registration_disabled when editing an existing profile', async () => {
      prisma.userProfile.findUnique.mockResolvedValue({ userId: 'u1', photoUrl: null });
      prisma.userProfile.upsert.mockResolvedValue({ userId: 'u1', ...data });
      featureFlags.assertNotDisabled.mockRejectedValue(
        new ServiceUnavailableException('New account setup is temporarily disabled.'),
      );
      await expect(service.upsertProfile('u1', data)).resolves.toMatchObject({ userId: 'u1' });
    });

    it('rejects changing the profile photo when uploads_disabled is on', async () => {
      prisma.userProfile.findUnique.mockResolvedValue({ userId: 'u1', photoUrl: 'https://old.example/photo.jpg' });
      featureFlags.assertNotDisabled.mockImplementation(async (key: string) => {
        if (key === 'uploads_disabled') throw new ServiceUnavailableException('Profile photo uploads are temporarily disabled.');
      });
      await expect(
        service.upsertProfile('u1', { ...data, photoUrl: 'https://new.example/photo.jpg' }),
      ).rejects.toThrow(ServiceUnavailableException);
      expect(prisma.userProfile.upsert).not.toHaveBeenCalled();
    });

    it('allows resaving the same photoUrl when uploads_disabled is on', async () => {
      prisma.userProfile.findUnique.mockResolvedValue({ userId: 'u1', photoUrl: 'https://same.example/photo.jpg' });
      prisma.userProfile.upsert.mockResolvedValue({ userId: 'u1', ...data });
      featureFlags.assertNotDisabled.mockImplementation(async (key: string) => {
        if (key === 'uploads_disabled') throw new ServiceUnavailableException('Profile photo uploads are temporarily disabled.');
      });
      await expect(
        service.upsertProfile('u1', { ...data, photoUrl: 'https://same.example/photo.jpg' }),
      ).resolves.toMatchObject({ userId: 'u1' });
    });

    it('allows a free username', async () => {
      prisma.userProfile.findUnique.mockResolvedValue(null);
      prisma.userProfile.upsert.mockResolvedValue({ userId: 'u1', ...data });
      await expect(service.upsertProfile('u1', data)).resolves.toMatchObject({ userId: 'u1' });
    });

    it('allows no dateOfBirth at all (backward compatible with clients that don\'t send it yet)', async () => {
      prisma.userProfile.findUnique.mockResolvedValue(null);
      prisma.userProfile.upsert.mockResolvedValue({ userId: 'u1', ...data });
      await expect(service.upsertProfile('u1', data)).resolves.toMatchObject({ userId: 'u1' });
      expect(prisma.userProfile.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ update: expect.not.objectContaining({ dateOfBirth: expect.anything() }) }),
      );
    });

    it('rejects a date of birth under 18 years ago, without writing anything', async () => {
      const under18 = new Date();
      under18.setUTCFullYear(under18.getUTCFullYear() - 17);
      const dateOfBirth = under18.toISOString().slice(0, 10);

      await expect(service.upsertProfile('u1', { ...data, dateOfBirth })).rejects.toThrow(BadRequestException);
      expect(prisma.userProfile.findUnique).not.toHaveBeenCalled();
      expect(prisma.userProfile.upsert).not.toHaveBeenCalled();
    });

    it('accepts a date of birth exactly 18 years ago today', async () => {
      const exactly18 = new Date();
      exactly18.setUTCFullYear(exactly18.getUTCFullYear() - 18);
      const dateOfBirth = exactly18.toISOString().slice(0, 10);
      prisma.userProfile.findUnique.mockResolvedValue(null);
      prisma.userProfile.upsert.mockResolvedValue({ userId: 'u1', ...data, dateOfBirth });

      await expect(service.upsertProfile('u1', { ...data, dateOfBirth })).resolves.toMatchObject({ userId: 'u1' });
      expect(prisma.userProfile.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ update: expect.objectContaining({ dateOfBirth: new Date(dateOfBirth) }) }),
      );
    });

    it('rejects someone turning 18 later this year (18th birthday not yet reached)', async () => {
      const notYet18 = new Date();
      notYet18.setUTCFullYear(notYet18.getUTCFullYear() - 18);
      notYet18.setUTCDate(notYet18.getUTCDate() + 1);
      const dateOfBirth = notYet18.toISOString().slice(0, 10);

      await expect(service.upsertProfile('u1', { ...data, dateOfBirth })).rejects.toThrow(BadRequestException);
    });
  });

  describe('deleteOwnAccount', () => {
    it('marks the user deleted, scrubs profile PII, and removes device tokens, all in one transaction', async () => {
      prisma.$transaction.mockResolvedValue(undefined);

      await service.deleteOwnAccount('u1');

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const ops = prisma.$transaction.mock.calls[0][0];
      expect(ops).toHaveLength(6);
      expect(prisma.destinyAnswer.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
      expect(prisma.destinyEvent.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { status: 'deleted', deletedAt: expect.any(Date) },
      });
      expect(prisma.userProfile.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1' },
        data: expect.objectContaining({
          displayName: 'Deleted user',
          username: 'deleted_u1',
          photoUrl: null,
          bio: null,
          country: null,
          dateOfBirth: null,
        }),
      });
      expect(prisma.deviceToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    });
  });

  describe('getPublicProfile', () => {
    it('hides country when the owner has showCountry off', async () => {
      prisma.userProfile.findUnique.mockResolvedValue({
        userId: 'u1',
        displayName: 'Alice',
        username: 'alice',
        photoUrl: null,
        bio: null,
        relationshipIntent: 'just_sharing',
        country: 'US',
      });
      prisma.userPreferences.findUnique.mockResolvedValue({ showCountry: false });
      prisma.userInterest.findMany.mockResolvedValue([]);

      const result = await service.getPublicProfile('viewer', 'u1');
      expect(result.country).toBeNull();
    });

    it('shows country when the owner has showCountry on', async () => {
      prisma.userProfile.findUnique.mockResolvedValue({
        userId: 'u1',
        displayName: 'Alice',
        username: 'alice',
        photoUrl: null,
        bio: null,
        relationshipIntent: 'just_sharing',
        country: 'US',
      });
      prisma.userPreferences.findUnique.mockResolvedValue({ showCountry: true });
      prisma.userInterest.findMany.mockResolvedValue([]);

      const result = await service.getPublicProfile('viewer', 'u1');
      expect(result.country).toBe('US');
    });

    it('includes the owner\'s interest names', async () => {
      prisma.userProfile.findUnique.mockResolvedValue({
        userId: 'u1',
        displayName: 'Alice',
        username: 'alice',
        photoUrl: null,
        bio: null,
        relationshipIntent: 'just_sharing',
        country: 'US',
      });
      prisma.userPreferences.findUnique.mockResolvedValue({ showCountry: false });
      prisma.userInterest.findMany.mockResolvedValue([
        { interest: { name: 'Music' } },
        { interest: { name: 'Travel' } },
      ]);

      const result = await service.getPublicProfile('viewer', 'u1');
      expect(result.interests).toEqual(['Music', 'Travel']);
    });

    // Security regression: blocking must stop a user from seeing the
    // other's profile via a direct API call, not just hide it in the UI.
    it('refuses when the viewer and the profile owner have blocked each other', async () => {
      blocks.isBlockedEitherWay.mockResolvedValue(true);
      await expect(service.getPublicProfile('viewer', 'u1')).rejects.toThrow(ForbiddenException);
      expect(prisma.userProfile.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('translateBio', () => {
    it('404s when the profile does not exist', async () => {
      prisma.userProfile.findUnique.mockResolvedValue(null);
      await expect(service.translateBio('viewer1', 'u1')).rejects.toThrow('Profile not found');
    });

    it('refuses when the viewer and the profile owner have blocked each other', async () => {
      blocks.isBlockedEitherWay.mockResolvedValue(true);
      await expect(service.translateBio('viewer1', 'u1')).rejects.toThrow(ForbiddenException);
      expect(prisma.userProfile.findUnique).not.toHaveBeenCalled();
    });

    it('rejects when the profile has no bio', async () => {
      prisma.userProfile.findUnique.mockResolvedValue({ bio: null });
      await expect(service.translateBio('viewer1', 'u1')).rejects.toThrow(BadRequestException);
      expect(translation.getPreferredLanguage).not.toHaveBeenCalled();
    });

    it('requires a preferred language before translating', async () => {
      prisma.userProfile.findUnique.mockResolvedValue({ bio: 'hola' });
      translation.getPreferredLanguage.mockResolvedValue(null);
      await expect(service.translateBio('viewer1', 'u1')).rejects.toThrow(BadRequestException);
      expect(translation.translateBatch).not.toHaveBeenCalled();
    });

    it("translates into the viewer's preferred language, tagging the profile as the source", async () => {
      prisma.userProfile.findUnique.mockResolvedValue({ bio: 'hola' });
      translation.getPreferredLanguage.mockResolvedValue('en');
      translation.translateBatch.mockResolvedValue(['hello']);

      await expect(service.translateBio('viewer1', 'u1')).resolves.toEqual({
        translatedText: 'hello',
        language: 'en',
      });
      expect(translation.translateBatch).toHaveBeenCalledWith(['hola'], 'en', [
        { type: 'profile_bio', id: 'u1' },
      ]);
      expect(translation.reserveDailyQuota).toHaveBeenCalledWith('viewer1', 'profile_bio', 'u1');
    });

    it('refuses once the shared daily translate quota is used up', async () => {
      prisma.userProfile.findUnique.mockResolvedValue({ bio: 'hola' });
      translation.getPreferredLanguage.mockResolvedValue('en');
      translation.reserveDailyQuota.mockResolvedValue(false);

      await expect(service.translateBio('viewer1', 'u1')).rejects.toThrow(ForbiddenException);
      expect(translation.translateBatch).not.toHaveBeenCalled();
    });
  });

  describe('getTranslationUsage', () => {
    it("delegates to TranslationService's daily usage for the given user", async () => {
      translation.getDailyUsage.mockResolvedValue({ used: 3, limit: 5 });
      await expect(service.getTranslationUsage('u1')).resolves.toEqual({ used: 3, limit: 5 });
      expect(translation.getDailyUsage).toHaveBeenCalledWith('u1');
    });
  });

  describe('setMyInterests', () => {
    it('rejects an interest id that does not exist', async () => {
      prisma.interest.count.mockResolvedValue(1);
      await expect(
        service.setMyInterests('u1', { interestIds: ['a', 'b'] }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('replaces the user\'s interests in a transaction', async () => {
      prisma.interest.count.mockResolvedValue(2);
      prisma.$transaction.mockResolvedValue(undefined);

      await service.setMyInterests('u1', { interestIds: ['a', 'b'] });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.userInterest.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
      expect(prisma.userInterest.createMany).toHaveBeenCalledWith({
        data: [
          { userId: 'u1', interestId: 'a' },
          { userId: 'u1', interestId: 'b' },
        ],
      });
    });
  });
});

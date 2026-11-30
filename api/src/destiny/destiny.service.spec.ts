import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { FeatureFlagsService } from '../feature-flags/feature-flags.service.js';
import type { TranslationService } from '../translation/translation.service.js';
import { DestinyService, utcDay } from './destiny.service.js';

function setup() {
  const tx = {
    destinyDay: { findMany: vi.fn(), createManyAndReturn: vi.fn() },
    destinySchedule: { findUnique: vi.fn() },
    destinyQuestion: { findFirst: vi.fn() },
    destinyAnswer: { findFirst: vi.fn() },
    block: { findFirst: vi.fn() },
    connection: { findFirst: vi.fn() },
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
  };
  const prisma = { ...tx, $transaction: vi.fn((run) => run(tx)) };
  const flags = { assertNotDisabled: vi.fn() };
  const translation = {
    getPreferredLanguage: vi.fn().mockResolvedValue('es'),
    checkOriginal: vi.fn().mockResolvedValue(null),
    reserveDailyQuota: vi.fn().mockResolvedValue(true),
    translateBatch: vi.fn().mockResolvedValue(['Una pregunta']),
  };
  const service = new DestinyService(
    prisma as unknown as PrismaService,
    flags as unknown as FeatureFlagsService,
    translation as unknown as TranslationService,
  );
  return { service, tx, translation };
}

describe('Destiny', () => {
  it('rotates on UTC dates, independent of the client offset', () => {
    expect(utcDay(new Date('2026-11-30T00:10:00+02:00')).toISOString()).toBe(
      '2026-11-29T00:00:00.000Z',
    );
  });

  it('reuses the assigned snapshot; translation uses the existing quota and cache service', async () => {
    const { service, tx, translation } = setup();
    tx.destinyDay.findMany.mockResolvedValue([{
      questionId: 'question',
      text: 'A question',
    }]);
    await expect(
      service.translate('viewer', { field: 'question' }),
    ).resolves.toEqual({
      translatedText: 'Una pregunta',
      language: 'es',
    });
    expect(tx.destinyDay.createManyAndReturn).not.toHaveBeenCalled();
    expect(translation.reserveDailyQuota).toHaveBeenCalledWith(
      'viewer',
      'destiny_question',
      'question',
    );
    expect(translation.translateBatch).toHaveBeenCalledWith(
      ['A question'],
      'es',
      [{ id: 'question', type: 'destiny_question' }],
    );
  });

  it('uses an explicitly scheduled question for all accounts on that day', async () => {
    const { service, tx } = setup();
    tx.destinyDay.findMany.mockResolvedValue([]);
    tx.destinySchedule.findUnique.mockResolvedValue({ questionId: 'scheduled' });
    tx.destinyQuestion.findFirst.mockResolvedValue({ id: 'scheduled', text: 'A scheduled question' });
    tx.destinyDay.createManyAndReturn.mockImplementation(({ data }) => data);
    const day = utcDay(new Date());
    await expect(service.transaction(db => service.question(db, day, 'viewer'))).resolves.toEqual({
      day, questionSlot: 0, questionId: 'scheduled', text: 'A scheduled question',
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('requires participation before accessing or translating a private encounter', async () => {
    const { service, tx, translation } = setup();
    tx.destinyAnswer.findFirst.mockResolvedValue(null);
    await expect(service.encounter('outsider', 'encounter')).rejects.toThrow(
      'Encounter unavailable',
    );
    await expect(
      service.translate('outsider', {
        field: 'stranger',
        encounterId: 'encounter',
      }),
    ).rejects.toThrow('Encounter unavailable');
    expect(translation.translateBatch).not.toHaveBeenCalled();
  });

  it('shows the matched public profile and hides it after a block', async () => {
    const { service, tx } = setup();
    const peer = {
      userId: 'peer',
      text: 'Their answer',
      decision: true,
      user: {
        status: 'active',
        profile: { displayName: 'Private Name', photoUrl: 'private-photo' },
      },
    };
    tx.destinyAnswer.findFirst.mockResolvedValue({
      day: new Date(),
      expiresAt: new Date(),
      daily: { text: 'Prompt' },
      text: 'Own answer',
      decision: null,
      encounter: { id: 'encounter', answers: [peer] },
    });
    const result = await service.encounter('viewer', 'encounter');
    expect(result).toMatchObject({
      status: 'matched',
      profile: { id: 'peer', name: 'Private Name', photoUrl: 'private-photo', conversationId: null },
      choseConnect: false,
      strangerAnswer: 'Their answer',
    });
    tx.block.findFirst.mockResolvedValue({ id: 'block' });
    await expect(
      service.encounter('viewer', 'encounter'),
    ).resolves.toMatchObject({
      status: 'completed',
      strangerAnswer: null,
      profile: null,
    });
  });

  it('expires an old unmatched answer without disclosing any peer information', async () => {
    const { service, tx } = setup();
    tx.destinyAnswer.findFirst.mockResolvedValue({
      day: new Date(),
      daily: { text: 'Prompt' },
      text: 'Own answer',
      expiresAt: new Date(0),
      encounter: null,
    });
    await expect(
      service.encounter('viewer', 'encounter'),
    ).resolves.toMatchObject({
      status: 'expired',
      profile: null,
      strangerAnswer: null,
    });
  });
});

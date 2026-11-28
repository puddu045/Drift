import { Injectable, NotFoundException } from '@nestjs/common';

import { FeatureFlagsService } from '../feature-flags/feature-flags.service.js';
import { MutesService } from '../mutes/mutes.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

function startOfToday() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

@Injectable()
export class DestinyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mutes: MutesService,
    private readonly featureFlags: FeatureFlagsService,
  ) {}

  async getToday(userId: string) {
    await this.featureFlags.assertNotDisabled('destiny_disabled', 'Destiny is temporarily disabled.');

    const today = startOfToday();

    const existing = await this.prisma.destinyAssignment.findUnique({
      where: { userId_assignedDate: { userId, assignedDate: today } },
      include: { thought: true },
    });
    if (existing) return existing.thought;

    const [blocks, mutedIds] = await Promise.all([
      this.prisma.block.findMany({
        where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
        select: { blockerId: true, blockedId: true },
      }),
      this.mutes.mutedAuthorIds(userId),
    ]);
    const excludedAuthorIds = new Set<string>([userId, ...mutedIds]);
    for (const block of blocks) {
      excludedAuthorIds.add(block.blockerId === userId ? block.blockedId : block.blockerId);
    }

    const previouslyAssigned = await this.prisma.destinyAssignment.findMany({
      where: { userId },
      select: { thoughtId: true },
    });

    const candidates = await this.prisma.thought.findMany({
      where: {
        isPublic: true,
        deletedAt: null,
        authorId: { notIn: [...excludedAuthorIds] },
        id: { notIn: previouslyAssigned.map((a) => a.thoughtId) },
        // A banned/suspended author's older public thoughts must never
        // surface through Destiny — being removed from the rest of the app
        // shouldn't still leave someone able to reach other users this way.
        author: { status: 'active' },
      },
      select: { id: true },
      take: 200,
    });
    if (candidates.length === 0) throw new NotFoundException('No thought available for Destiny today');

    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    const assignment = await this.prisma.destinyAssignment.create({
      data: { userId, thoughtId: chosen.id, assignedDate: today },
      include: { thought: true },
    });
    return assignment.thought;
  }
}

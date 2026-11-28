import { Test } from '@nestjs/testing';
import { vi } from 'vitest';

import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationsService } from './notifications.service.js';

describe('NotificationsService', () => {
  const prisma = {
    notification: { create: vi.fn(), findMany: vi.fn() },
    deviceToken: { findMany: vi.fn() },
    thought: { findUnique: vi.fn() },
    userPreferences: { findMany: vi.fn() },
    userProfile: { findMany: vi.fn(), findUnique: vi.fn() },
    message: { findMany: vi.fn() },
    conversationParticipant: { findFirst: vi.fn() },
  };
  let service: NotificationsService;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetAllMocks();
    fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    prisma.notification.create.mockResolvedValue({});
    prisma.deviceToken.findMany.mockResolvedValue([{ token: 'ExponentPushToken[test]' }]);

    const moduleRef = await Test.createTestingModule({
      providers: [NotificationsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(NotificationsService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function sentPushData() {
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    return body[0].data;
  }

  it('never includes the real actorId in a reaction push, even when the actor is revealed', async () => {
    prisma.thought.findUnique.mockResolvedValue({ text: 'a thought' });
    prisma.userPreferences.findMany.mockResolvedValue([{ userId: 'actor-1' }]);
    prisma.userProfile.findMany.mockResolvedValue([{ userId: 'actor-1', displayName: 'Bob' }]);

    await service.create('recipient-1', 'reaction', { thoughtId: 'thought-1', actorId: 'actor-1', type: 'heart' });

    const data = sentPushData();
    expect(data).toEqual({ type: 'reaction', thoughtId: 'thought-1' });
    expect(JSON.stringify(data)).not.toContain('actor-1');
  });

  it('never includes the real senderId in a connection_request push', async () => {
    prisma.userProfile.findUnique.mockResolvedValue({ displayName: 'Bob' });

    await service.create('recipient-1', 'connection_request', { requestId: 'req-1', senderId: 'sender-1' });

    const data = sentPushData();
    expect(data).toEqual({ type: 'connection_request' });
    expect(JSON.stringify(data)).not.toContain('sender-1');
  });

  it('keeps only conversationId (not messageId) in a message push', async () => {
    prisma.notification.findMany.mockResolvedValue([{ payload: { conversationId: 'convo-1', messageId: 'msg-1' } }]);
    prisma.message.findMany.mockResolvedValue([{ text: 'hi' }]);
    prisma.conversationParticipant.findFirst.mockResolvedValue({ userId: 'sender-1' });
    prisma.userProfile.findUnique.mockResolvedValue({ displayName: 'Bob' });

    await service.create('recipient-1', 'message', { conversationId: 'convo-1', messageId: 'msg-1' });

    const data = sentPushData();
    expect(data).toEqual({ type: 'message', conversationId: 'convo-1' });
  });
});

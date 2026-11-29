import type { Prisma } from '../generated/prisma/client.js';

export async function lockConnectionPair(
  tx: Prisma.TransactionClient,
  first: string,
  second: string,
) {
  const pair = [first, second].sort().join(':');
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${pair}, 61704))`;
}

// The caller owns the transaction and has validated consent for both participants.
export async function connectParticipants(
  tx: Prisma.TransactionClient,
  first: string,
  second: string,
) {
  const [userAId, userBId] = [first, second].sort();
  const existing = await tx.connection.findFirst({
    where: {
      OR: [
        { userAId, userBId },
        { userAId: userBId, userBId: userAId },
      ],
    },
    orderBy: { removedAt: { sort: 'asc', nulls: 'first' } },
  });
  const connection = existing
    ? await tx.connection.update({
        where: { id: existing.id },
        data: { removedAt: null },
      })
    : await tx.connection.create({ data: { userAId, userBId } });
  const conversation = await tx.conversation.upsert({
    where: { connectionId: connection.id },
    update: {},
    create: { connectionId: connection.id },
  });
  await tx.conversationParticipant.createMany({
    skipDuplicates: true,
    data: [
      { conversationId: conversation.id, userId: first },
      { conversationId: conversation.id, userId: second },
    ],
  });
  return { connection, conversation };
}

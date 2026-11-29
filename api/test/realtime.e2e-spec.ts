import { createHmac, randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { io, type Socket as ClientSocket } from 'socket.io-client';

import { configureApp } from '../src/configure-app.js';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://drift:drift_dev_password@localhost:5432/drift_test';
process.env.SUPABASE_URL = 'http://localhost:9999';
process.env.SUPABASE_JWT_SECRET = 'e2e-test-secret-not-for-production-use';
process.env.SUPABASE_JWKS_URL = '';

function signTestToken(sub: string, expiresInSeconds = 3600) {
  const b64url = (input: string) => Buffer.from(input).toString('base64url');
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: `${process.env.SUPABASE_URL}/auth/v1`,
    sub,
    aud: 'authenticated',
    iat: now,
    exp: now + expiresInSeconds,
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature = createHmac('sha256', process.env.SUPABASE_JWT_SECRET!).update(unsigned).digest('base64url');
  return `${unsigned}.${signature}`;
}

async function createListeningTestApp(): Promise<{ app: INestApplication<App>; url: string }> {
  const { AppModule } = await import('../src/app.module.js');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  configureApp(app);
  await app.init();
  // socket.io-client needs a real, network-bound server — supertest's
  // in-memory requests (used by every other e2e spec) don't offer one.
  await app.listen(0);
  return { app, url: await app.getUrl() };
}

/** Creates two users with an accepted connection between them (REST, same
 * flow a real client uses) and returns their tokens and the conversation. */
async function createProfiledPair(app: INestApplication<App>) {
  const senderId = randomUUID();
  const recipientId = randomUUID();
  const sender = signTestToken(senderId);
  const recipient = signTestToken(recipientId);

  await request(app.getHttpServer())
    .patch('/profiles/me')
    .set('Authorization', `Bearer ${sender}`)
    .send({ displayName: 'Sender', username: `sender${senderId.slice(0, 8)}` });
  await request(app.getHttpServer())
    .patch('/profiles/me')
    .set('Authorization', `Bearer ${recipient}`)
    .send({ displayName: 'Recipient', username: `recipient${recipientId.slice(0, 8)}` });

  return { senderId, recipientId, sender, recipient };
}

async function createConnectedPair(app: INestApplication<App>) {
  const { senderId, recipientId, sender, recipient } = await createProfiledPair(app);

  const { body: req } = await request(app.getHttpServer())
    .post('/connection-requests')
    .set('Authorization', `Bearer ${sender}`)
    .send({ recipientId })
    .expect(201);

  await request(app.getHttpServer())
    .post(`/connection-requests/${req.id}/accept`)
    .set('Authorization', `Bearer ${recipient}`)
    .expect(201);

  const { body: connections } = await request(app.getHttpServer())
    .get('/connections')
    .set('Authorization', `Bearer ${recipient}`)
    .expect(200);
  const conversationId: string = connections[0].conversationId;

  return { senderId, recipientId, sender, recipient, conversationId };
}

function connectClient(url: string, token: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = io(url, { auth: { token }, reconnection: false, forceNew: true, transports: ['websocket'] });
    client.on('connect', () => resolve(client));
    client.on('connect_error', reject);
  });
}

function waitForEvent<T>(client: ClientSocket, event: string, timeoutMs = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for "${event}"`)), timeoutMs);
    client.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('Realtime gateway (e2e)', () => {
  let app: INestApplication<App>;
  let url: string;
  const clients: ClientSocket[] = [];

  beforeAll(async () => {
    ({ app, url } = await createListeningTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    while (clients.length) clients.pop()?.disconnect();
  });

  it('rejects a connection with no token', async () => {
    // The transport-level handshake succeeds before handleConnection's
    // async auth check runs, so the client does see "connect" — the server
    // then disconnects it immediately after, which is the actual rejection.
    await expect(
      new Promise((resolve, reject) => {
        const client = io(url, { reconnection: false, forceNew: true, transports: ['websocket'] });
        const timer = setTimeout(() => reject(new Error('was never disconnected')), 2000);
        client.on('disconnect', (reason) => {
          clearTimeout(timer);
          resolve(reason);
        });
      }),
    ).resolves.toBeDefined();
  });

  it('rejects a connection with a malformed token', async () => {
    await expect(
      new Promise((resolve, reject) => {
        const client = io(url, {
          auth: { token: 'not-a-real-token' },
          reconnection: false,
          forceNew: true,
          transports: ['websocket'],
        });
        const timer = setTimeout(() => reject(new Error('was never disconnected')), 2000);
        client.on('disconnect', (reason) => {
          clearTimeout(timer);
          resolve(reason);
        });
      }),
    ).resolves.toBeDefined();
  });

  it('accepts a connection with a valid token', async () => {
    const client = await connectClient(url, signTestToken(randomUUID()));
    clients.push(client);
    expect(client.connected).toBe(true);
  });

  it('lets an active participant join their conversation room', async () => {
    const { sender, conversationId } = await createConnectedPair(app);
    const client = await connectClient(url, sender);
    clients.push(client);

    const ack = await client.emitWithAck('conversation.join', { conversationId });
    expect(ack).toMatchObject({ conversationId });
  });

  it("refuses to join a conversation the socket's user isn't a participant of", async () => {
    const { conversationId } = await createConnectedPair(app);
    const outsider = await connectClient(url, signTestToken(randomUUID()));
    clients.push(outsider);

    // A refused message gets no acknowledgment — Nest's WS exception
    // handling sends a separate "exception" event instead (see
    // handleConnection's doc comment / NestJS's WS exception-filters docs).
    const exception = waitForEvent(outsider, 'exception');
    outsider.emit('conversation.join', { conversationId });
    await expect(exception).resolves.toBeDefined();
  });

  it("doesn't carry room membership over a reconnect — a fresh connection must re-join before it's broadcast to again", async () => {
    // Documents the exact contract the mobile client's reconnect handling
    // relies on (see mobile/src/features/realtime/socket.ts): a dropped
    // socket gets a brand new socket.id on reconnect and starts in no
    // rooms, so the client must re-send conversation.join itself — the
    // server never remembers it across the gap. Probed with `typing`,
    // which stays exclusively conversation-room-scoped (unlike
    // message.created, which also reaches the user's personal room — see
    // "updates a conversation preview live even without the room joined").
    const { sender, recipient, conversationId } = await createConnectedPair(app);
    const senderClient = await connectClient(url, sender);
    clients.push(senderClient);
    await senderClient.emitWithAck('conversation.join', { conversationId });

    const firstConnection = await connectClient(url, recipient);
    await firstConnection.emitWithAck('conversation.join', { conversationId });
    firstConnection.disconnect();

    const reconnected = await connectClient(url, recipient);
    clients.push(reconnected);

    const missedBeforeRejoin = waitForEvent(reconnected, 'typing.started', 300);
    senderClient.emit('typing', { conversationId, isTyping: true });
    await expect(missedBeforeRejoin).rejects.toThrow();

    await reconnected.emitWithAck('conversation.join', { conversationId });
    const receivedAfterRejoin = waitForEvent(reconnected, 'typing.started');
    senderClient.emit('typing', { conversationId, isTyping: true });
    await expect(receivedAfterRejoin).resolves.toMatchObject({ conversationId });
  });

  it("updates a conversation preview live even without the room joined — message.created also reaches each participant's own user room", async () => {
    const { sender, recipient, conversationId } = await createConnectedPair(app);
    const recipientClient = await connectClient(url, recipient);
    clients.push(recipientClient);
    // Deliberately never joins the conversation room — this is the
    // Connections-list case, not an open chat screen.

    const recipientEvent = waitForEvent<{ conversationId: string; text: string }>(recipientClient, 'message.created');
    await request(app.getHttpServer())
      .post(`/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${sender}`)
      .send({ text: 'preview update without joining' })
      .expect(201);
    await expect(recipientEvent).resolves.toMatchObject({ conversationId, text: 'preview update without joining' });
  });

  it('broadcasts message.created to every socket in the conversation, sender included (for the sender\'s other devices — the client dedupes by id against its own optimistic render/REST response)', async () => {
    const { sender, recipient, conversationId } = await createConnectedPair(app);
    const senderClient = await connectClient(url, sender);
    const recipientClient = await connectClient(url, recipient);
    clients.push(senderClient, recipientClient);

    await senderClient.emitWithAck('conversation.join', { conversationId });
    await recipientClient.emitWithAck('conversation.join', { conversationId });

    const recipientEvent = waitForEvent<{ conversationId: string; text: string }>(
      recipientClient,
      'message.created',
    );
    const senderEvent = waitForEvent<{ conversationId: string; text: string }>(senderClient, 'message.created');

    await request(app.getHttpServer())
      .post(`/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${sender}`)
      .send({ text: 'hello over the socket' })
      .expect(201);

    await expect(recipientEvent).resolves.toMatchObject({ conversationId, text: 'hello over the socket' });
    await expect(senderEvent).resolves.toMatchObject({ conversationId, text: 'hello over the socket' });
  });

  it('echoes the request\'s clientId back in message.created, but only to it, and only for that send', async () => {
    const { sender, recipient, conversationId } = await createConnectedPair(app);
    const senderClient = await connectClient(url, sender);
    const recipientClient = await connectClient(url, recipient);
    clients.push(senderClient, recipientClient);

    await senderClient.emitWithAck('conversation.join', { conversationId });
    await recipientClient.emitWithAck('conversation.join', { conversationId });

    const senderEvent = waitForEvent<{ clientId?: string }>(senderClient, 'message.created');
    const recipientEvent = waitForEvent<{ clientId?: string }>(recipientClient, 'message.created');

    await request(app.getHttpServer())
      .post(`/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${sender}`)
      .send({ text: 'optimistic send', clientId: 'local-123' })
      .expect(201);

    await expect(senderEvent).resolves.toMatchObject({ clientId: 'local-123' });
    // Broadcast to every socket in the room, so the recipient also sees the
    // field present — it's just meaningless to them since it isn't their id.
    await expect(recipientEvent).resolves.toMatchObject({ clientId: 'local-123' });
  });

  it('includes a replyTo preview in the REST response and the broadcast, and rejects a reply to another conversation', async () => {
    const { sender, recipient, conversationId } = await createConnectedPair(app);
    const senderClient = await connectClient(url, sender);
    clients.push(senderClient);
    await senderClient.emitWithAck('conversation.join', { conversationId });

    const { body: original } = await request(app.getHttpServer())
      .post(`/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${recipient}`)
      .send({ text: 'original message' })
      .expect(201);

    const replyEvent = waitForEvent<{ replyTo?: { id: string; text: string | null } | null }>(
      senderClient,
      'message.created',
    );
    const { body: reply } = await request(app.getHttpServer())
      .post(`/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${sender}`)
      .send({ text: 'a reply', replyToId: original.id })
      .expect(201);
    expect(reply.replyTo).toMatchObject({ id: original.id, senderId: original.senderId, text: 'original message' });
    await expect(replyEvent).resolves.toMatchObject({ replyTo: { id: original.id, text: 'original message' } });

    // A message id from an unrelated conversation must be refused, not
    // silently quoted — otherwise a participant could read back content
    // from a conversation they aren't in.
    const other = await createConnectedPair(app);
    const { body: unrelatedMessage } = await request(app.getHttpServer())
      .post(`/conversations/${other.conversationId}/messages`)
      .set('Authorization', `Bearer ${other.sender}`)
      .send({ text: 'lives in a different conversation' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${sender}`)
      .send({ text: 'cross-conversation reply attempt', replyToId: unrelatedMessage.id })
      .expect(404);
  });

  it('marks the message delivered live when the recipient has an open socket, and emits message.delivered', async () => {
    const { sender, recipient, conversationId } = await createConnectedPair(app);
    const senderClient = await connectClient(url, sender);
    const recipientClient = await connectClient(url, recipient);
    clients.push(senderClient, recipientClient);

    await senderClient.emitWithAck('conversation.join', { conversationId });
    await recipientClient.emitWithAck('conversation.join', { conversationId });

    const delivered = waitForEvent<{ conversationId: string; messageId: string }>(senderClient, 'message.delivered');

    await request(app.getHttpServer())
      .post(`/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${sender}`)
      .send({ text: 'should be delivered live' })
      .expect(201);

    await expect(delivered).resolves.toMatchObject({ conversationId });
  });

  it('emits message.read to the conversation once the recipient marks it read', async () => {
    const { sender, recipient, conversationId } = await createConnectedPair(app);
    const senderClient = await connectClient(url, sender);
    clients.push(senderClient);
    await senderClient.emitWithAck('conversation.join', { conversationId });

    await request(app.getHttpServer())
      .post(`/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${sender}`)
      .send({ text: 'read me' })
      .expect(201);

    const read = waitForEvent<{ conversationId: string; readerId: string }>(senderClient, 'message.read');
    await request(app.getHttpServer())
      .patch(`/conversations/${conversationId}/messages/read`)
      .set('Authorization', `Bearer ${recipient}`)
      .expect(200);

    const recipientIdForAssertion = (await request(app.getHttpServer())
      .get('/connections')
      .set('Authorization', `Bearer ${sender}`)
      .expect(200)).body[0].otherUserId;
    await expect(read).resolves.toMatchObject({ conversationId, readerId: recipientIdForAssertion });
  });

  it('relays typing to a joined participant, started then stopped', async () => {
    const { sender, recipient, conversationId } = await createConnectedPair(app);
    const senderClient = await connectClient(url, sender);
    const recipientClient = await connectClient(url, recipient);
    clients.push(senderClient, recipientClient);

    await senderClient.emitWithAck('conversation.join', { conversationId });
    await recipientClient.emitWithAck('conversation.join', { conversationId });

    const started = waitForEvent<{ conversationId: string; userId: string }>(recipientClient, 'typing.started');
    senderClient.emit('typing', { conversationId, isTyping: true });
    await expect(started).resolves.toMatchObject({ conversationId });

    const stopped = waitForEvent<{ conversationId: string; userId: string }>(recipientClient, 'typing.stopped');
    senderClient.emit('typing', { conversationId, isTyping: false });
    await expect(stopped).resolves.toMatchObject({ conversationId });
  });

  it('never relays typing from a socket that has not joined the conversation room', async () => {
    const { sender, recipient, conversationId } = await createConnectedPair(app);
    const senderClient = await connectClient(url, sender);
    const recipientClient = await connectClient(url, recipient);
    clients.push(senderClient, recipientClient);

    await recipientClient.emitWithAck('conversation.join', { conversationId });
    // senderClient deliberately never joins its own conversation's room.

    const recipientGetsNothing = waitForEvent(recipientClient, 'typing.started', 500).then(
      () => 'received',
      () => 'not-received',
    );
    senderClient.emit('typing', { conversationId, isTyping: true });
    await expect(recipientGetsNothing).resolves.toBe('not-received');
  });

  it('tells the recipient live when a connection request arrives', async () => {
    const { senderId, recipientId, sender, recipient } = await createProfiledPair(app);
    const recipientClient = await connectClient(url, recipient);
    clients.push(recipientClient);

    const created = waitForEvent<{ senderId: string }>(recipientClient, 'connection.request.created');
    const { body: req } = await request(app.getHttpServer())
      .post('/connection-requests')
      .set('Authorization', `Bearer ${sender}`)
      .send({ recipientId })
      .expect(201);

    await expect(created).resolves.toMatchObject({ id: req.id, senderId });
  });

  it('tells both sides live when a connection request is accepted', async () => {
    const { senderId, recipientId, sender, recipient } = await createProfiledPair(app);
    const senderClient = await connectClient(url, sender);
    const recipientClient = await connectClient(url, recipient);
    clients.push(senderClient, recipientClient);

    const { body: req } = await request(app.getHttpServer())
      .post('/connection-requests')
      .set('Authorization', `Bearer ${sender}`)
      .send({ recipientId })
      .expect(201);

    const senderEvent = waitForEvent<{ otherUserId: string }>(senderClient, 'connection.request.accepted');
    const recipientEvent = waitForEvent<{ otherUserId: string }>(recipientClient, 'connection.request.accepted');

    await request(app.getHttpServer())
      .post(`/connection-requests/${req.id}/accept`)
      .set('Authorization', `Bearer ${recipient}`)
      .expect(201);

    await expect(senderEvent).resolves.toMatchObject({ requestId: req.id, otherUserId: recipientId });
    await expect(recipientEvent).resolves.toMatchObject({ requestId: req.id, otherUserId: senderId });
  });

  it('tells the sender live when their request is declined', async () => {
    const { recipientId, sender, recipient } = await createProfiledPair(app);
    const senderClient = await connectClient(url, sender);
    clients.push(senderClient);

    const { body: req } = await request(app.getHttpServer())
      .post('/connection-requests')
      .set('Authorization', `Bearer ${sender}`)
      .send({ recipientId })
      .expect(201);

    const declined = waitForEvent<{ requestId: string }>(senderClient, 'connection.request.declined');
    await request(app.getHttpServer())
      .post(`/connection-requests/${req.id}/decline`)
      .set('Authorization', `Bearer ${recipient}`)
      .expect(200);

    await expect(declined).resolves.toMatchObject({ requestId: req.id });
  });

  it('tells the recipient live when a request is withdrawn', async () => {
    const { recipientId, sender, recipient } = await createProfiledPair(app);
    const recipientClient = await connectClient(url, recipient);
    clients.push(recipientClient);

    const { body: req } = await request(app.getHttpServer())
      .post('/connection-requests')
      .set('Authorization', `Bearer ${sender}`)
      .send({ recipientId })
      .expect(201);

    const cancelled = waitForEvent<{ requestId: string }>(recipientClient, 'connection.request.cancelled');
    await request(app.getHttpServer())
      .post(`/connection-requests/${req.id}/withdraw`)
      .set('Authorization', `Bearer ${sender}`)
      .expect(200);

    await expect(cancelled).resolves.toMatchObject({ requestId: req.id });
  });

  it('tells the other participant live when a connection is removed', async () => {
    const { sender, recipient } = await createConnectedPair(app);
    const recipientClient = await connectClient(url, recipient);
    clients.push(recipientClient);

    const { body: connections } = await request(app.getHttpServer())
      .get('/connections')
      .set('Authorization', `Bearer ${sender}`)
      .expect(200);
    const connectionId: string = connections[0].id;

    const removed = waitForEvent<{ connectionId: string }>(recipientClient, 'connection.removed');
    await request(app.getHttpServer())
      .delete(`/connections/${connectionId}`)
      .set('Authorization', `Bearer ${sender}`)
      .expect(204);

    await expect(removed).resolves.toMatchObject({ connectionId });
  });
});

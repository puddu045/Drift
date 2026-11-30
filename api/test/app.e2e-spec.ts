import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import { createHmac, randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import type { App } from 'supertest/types.js';

import { configureApp } from '../src/configure-app.js';

// Forced, not `??=`: a real .env (pointing at a live Supabase project with
// JWKS signing keys) would otherwise take precedence and these HS256 test
// tokens would fail verification against a JWKS instead of a shared secret.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://drift:drift_dev_password@localhost:5432/drift_test';
process.env.SUPABASE_URL = 'http://localhost:9999';
process.env.SUPABASE_JWT_SECRET = 'e2e-test-secret-not-for-production-use';
// Empty, not deleted: dotenv only fills in *missing* keys, so an empty
// string here (still "set") stops it refilling this from a real .env.
process.env.SUPABASE_JWKS_URL = '';

function signTestToken(sub: string, options?: { role?: 'admin'; aal?: 'aal1' | 'aal2' }) {
  const b64url = (input: string) => Buffer.from(input).toString('base64url');
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: `${process.env.SUPABASE_URL}/auth/v1`,
    sub,
    aud: 'authenticated',
    iat: now,
    exp: now + 3600,
    ...(options?.role ? { app_metadata: { role: options.role } } : {}),
    // Real admin sessions reach aal2 by the time they call anything — default
    // to that whenever a role is given, so tests that don't care about MFA
    // specifically don't need to pass it; override with `aal` to test it.
    ...(options?.role ? { aal: options.aal ?? 'aal2' } : options?.aal ? { aal: options.aal } : {}),
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature = createHmac('sha256', process.env.SUPABASE_JWT_SECRET!)
    .update(unsigned)
    .digest('base64url');
  return `${unsigned}.${signature}`;
}

// Shared by every describe block below so each one runs the exact same app
// setup main.ts does (CORS included) rather than a hand-rolled subset that
// quietly drifts from it.
async function createTestApp(): Promise<INestApplication<App>> {
  const { AppModule } = await import('../src/app.module.js');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  configureApp(app);
  await app.init();
  return app;
}

describe('Name-only profiles (e2e)', () => {
  let app: INestApplication<App>;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });

  it('creates two authenticated accounts with the same Unicode name and allows one to change it', async () => {
    const ids = [randomUUID(), randomUUID()];
    const [first, second] = ids.map(id => 'Bearer ' + signTestToken(id));
    const profile = (token: string, displayName: string) => request(app.getHttpServer())
      .patch('/profiles/me?identity=name').set('Authorization', token).send({ displayName }).expect(200);
    const [alice, bob] = await Promise.all([profile(first, '山田 花 🪷'), profile(second, '山田 花 🪷')]);
    expect(alice.body).toMatchObject({ userId: ids[0], displayName: '山田 花 🪷' });
    expect(bob.body).toMatchObject({ userId: ids[1], displayName: '山田 花 🪷' });
    expect(alice.body).not.toHaveProperty('username');
    const search = await request(app.getHttpServer()).get('/admin/users').query({ search: '山田 花 🪷' })
      .set('Authorization', 'Bearer ' + signTestToken(randomUUID(), { role: 'admin' })).expect(200);
    expect(search.body.users.map((user: { id: string }) => user.id)).toEqual(expect.arrayContaining(ids));
    const rename = await profile(first, 'ليلى نور');
    expect(rename.body).toMatchObject({ userId: ids[0], displayName: 'ليلى نور' });
    const other = await request(app.getHttpServer()).get('/profiles/' + ids[1] + '?identity=name')
      .set('Authorization', first).expect(200);
    expect(other.body).toMatchObject({ userId: ids[1], displayName: '山田 花 🪷' });
    expect(other.body).not.toHaveProperty('username');
    await request(app.getHttpServer()).get('/profiles/me?identity=name').expect(401);
    const own = await request(app.getHttpServer()).get('/profiles/me?identity=name').set('Authorization', first).expect(200);
    expect(own.body).toMatchObject({ userId: ids[0], displayName: 'ليلى نور' });
    const stats = await request(app.getHttpServer()).get('/profiles/me/stats').set('Authorization', first).expect(200);
    expect(stats.body).toEqual({ thoughts: 0, replies: 0, connections: 0 });
    const post = await request(app.getHttpServer()).post('/thoughts').set('Authorization', first)
      .send({ text: 'An anonymous thought after changing my name.', mood: 'curious' }).expect(201);
    const thought = await request(app.getHttpServer()).get('/thoughts/' + post.body.id)
      .set('Authorization', second).expect(200);
    expect(thought.body.author).toBeNull();
    expect(thought.body).not.toHaveProperty('authorId');
  });

  it('accepts the old mobile request without persisting its handle', async () => {
    const token = 'Bearer ' + signTestToken(randomUUID());
    const legacy = await request(app.getHttpServer()).patch('/profiles/me').set('Authorization', token)
      .send({ displayName: 'Legacy mobile', username: 'old_mobile_handle' }).expect(200);
    expect(legacy.body.username).toBe('');
    const own = await request(app.getHttpServer()).get('/profiles/me?identity=name').set('Authorization', token).expect(200);
    expect(own.body.displayName).toBe('Legacy mobile');
    expect(own.body).not.toHaveProperty('username');
  });
});

describe('Required profile setup (e2e)', () => {
  let app: INestApplication<App>;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app.close(); });

  it('requires all setup fields and rejects underage users before writing a profile', async () => {
    const auth = 'Bearer ' + signTestToken(randomUUID());
    const path = '/profiles/me/setup';
    const input = {
      displayName: 'New person', dateOfBirth: '2000-06-30', appLanguage: 'en', preferredLanguage: 'te',
    };
    await request(app.getHttpServer()).post(path).send(input).expect(401);
    await request(app.getHttpServer()).post(path).set('Authorization', auth)
      .send({ ...input, preferredLanguage: undefined }).expect(400);
    await request(app.getHttpServer()).post(path).set('Authorization', auth)
      .send({ ...input, appLanguage: 'ar' }).expect(400);
    await request(app.getHttpServer()).post(path).set('Authorization', auth)
      .send({ ...input, dateOfBirth: new Date().toISOString().slice(0, 10) }).expect(400);
    await request(app.getHttpServer()).get('/profiles/me?identity=name').set('Authorization', auth).expect(404);
  });

  it('sets up once without a username and persists independent language preferences', async () => {
    const id = randomUUID();
    const auth = 'Bearer ' + signTestToken(id);
    const path = '/profiles/me/setup';
    const input = { displayName: 'New person', dateOfBirth: '2000-06-30', appLanguage: 'en', preferredLanguage: 'te' };
    const send = () => request(app.getHttpServer()).post(path).set('Authorization', auth).send(input).expect(200);
    const responses = await Promise.all([send(), send()]);
    for (const { body } of responses) {
      expect(body).toMatchObject({ ...input, dateOfBirth: '2000-06-30T00:00:00.000Z', userId: id });
      expect(body).not.toHaveProperty('username');
    }
    await request(app.getHttpServer()).post(path).set('Authorization', auth)
      .send({ ...input, displayName: 'A replaced name', appLanguage: 'ja' }).expect(200);
    const update = (patch: object) => request(app.getHttpServer()).patch('/profiles/me/preferences')
      .set('Authorization', auth).send(patch).expect(200);
    const own = () => request(app.getHttpServer()).get('/profiles/me?identity=name').set('Authorization', auth).expect(200);
    await update({ preferredLanguage: 'ar' });
    expect((await own()).body).toMatchObject({ displayName: input.displayName, appLanguage: 'en', preferredLanguage: 'ar' });
    await update({ appLanguage: 'es' });
    expect((await own()).body).toMatchObject({ appLanguage: 'es', preferredLanguage: 'ar' });
    const publicProfile = await request(app.getHttpServer()).get('/profiles/' + id + '?identity=name')
      .set('Authorization', 'Bearer ' + signTestToken(randomUUID())).expect(200);
    expect(publicProfile.body).not.toHaveProperty('dateOfBirth');
  });
});

describe('Thoughts (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects requests with no token', async () => {
    await request(app.getHttpServer()).get('/thoughts').expect(401);
  });

  it('rejects a malformed token', async () => {
    await request(app.getHttpServer())
      .get('/thoughts')
      .set('Authorization', 'Bearer not-a-real-token')
      .expect(401);
  });

  it('rejects an invalid body', async () => {
    const token = signTestToken(randomUUID());
    await request(app.getHttpServer())
      .post('/thoughts')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: '', mood: 'deep' })
      .expect(400);
  });

  it('creates a thought that a different viewer finds in discovery', async () => {
    const author = signTestToken(randomUUID());
    const viewer = signTestToken(randomUUID());

    const created = await request(app.getHttpServer())
      .post('/thoughts')
      .set('Authorization', `Bearer ${author}`)
      .send({ text: 'A thought from the e2e suite.', mood: 'curious' })
      .expect(201);

    const discovered = await request(app.getHttpServer())
      .get('/thoughts')
      .set('Authorization', `Bearer ${viewer}`)
      .expect(200);

    expect(discovered.body.thoughts.map((t: { id: string }) => t.id)).toContain(created.body.id);
  });

  it('never shows the viewer their own thoughts in discovery', async () => {
    const token = signTestToken(randomUUID());

    const created = await request(app.getHttpServer())
      .post('/thoughts')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Mine, not for my own Universe feed.', mood: 'curious' })
      .expect(201);

    const discovered = await request(app.getHttpServer())
      .get('/thoughts')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(discovered.body.thoughts.map((t: { id: string }) => t.id)).not.toContain(created.body.id);
  });

  it('lists a user\'s own thoughts via /thoughts/mine', async () => {
    const token = signTestToken(randomUUID());

    const created = await request(app.getHttpServer())
      .post('/thoughts')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Findable in My Thoughts.', mood: 'happy' })
      .expect(201);

    const mine = await request(app.getHttpServer())
      .get('/thoughts/mine')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(mine.body.map((t: { id: string }) => t.id)).toContain(created.body.id);
  });

  it('forbids deleting a thought that belongs to someone else', async () => {
    const owner = signTestToken(randomUUID());
    const stranger = signTestToken(randomUUID());

    const created = await request(app.getHttpServer())
      .post('/thoughts')
      .set('Authorization', `Bearer ${owner}`)
      .send({ text: 'Only I can delete this.', mood: 'reflective' })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/thoughts/${created.body.id}`)
      .set('Authorization', `Bearer ${stranger}`)
      .expect(403);
  });
});

describe('Interests (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists the curated interests', async () => {
    const token = signTestToken(randomUUID());
    const { body } = await request(app.getHttpServer())
      .get('/interests')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThan(0);
    expect(body[0]).toHaveProperty('id');
    expect(body[0]).toHaveProperty('name');
  });

  it('saves and returns a user\'s chosen interests', async () => {
    const token = signTestToken(randomUUID());

    const { body: all } = await request(app.getHttpServer())
      .get('/interests')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const chosenIds = all.slice(0, 2).map((i: { id: string }) => i.id);

    await request(app.getHttpServer())
      .put('/profiles/me/interests')
      .set('Authorization', `Bearer ${token}`)
      .send({ interestIds: chosenIds })
      .expect(200);

    const { body: mine } = await request(app.getHttpServer())
      .get('/profiles/me/interests')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(new Set(mine)).toEqual(new Set(chosenIds));
  });

  it('rejects an interest id that does not exist', async () => {
    const token = signTestToken(randomUUID());
    await request(app.getHttpServer())
      .put('/profiles/me/interests')
      .set('Authorization', `Bearer ${token}`)
      .send({ interestIds: [randomUUID()] })
      .expect(400);
  });
});

describe('Destiny (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  async function processEmbeddings() {
    const { SemanticJobs } = await import('../src/destiny/semantic-jobs.js');
    const jobs = app.get(SemanticJobs);
    jobs.interpret = async (_question, text) => ({ statement: text, stance: 'other' });
    jobs.provider = { embed: async texts => texts.map(text => {
      const v = Array<number>(1024).fill(0);
      v[text.startsWith('Older answer') && !text.endsWith('0') ? 1 : 0] = 1;
      return v;
    }) };
    process.env.DESTINY_SEMANTIC_MATCHING_ENABLED = 'true';
    try { await jobs.run(); } finally { delete process.env.DESTINY_SEMANTIC_MATCHING_ENABLED; }
  }

  it('lets an admin restart selected testers on a shared question and protects other participants', async () => {
    const ids = [randomUUID(), randomUUID()];
    const admin = signTestToken(randomUUID(), { role: 'admin' });
    const server = app.getHttpServer();
    const prisma = app.get((await import('../src/prisma/prisma.service.js')).PrismaService);
    const questions = await prisma.destinyQuestion.findMany({ where: { enabled: true }, take: 2 });
    const reset = (token: string, users = ids, question = questions[0]) =>
      request(server).post('/admin/destiny/test-round').set('Authorization', 'Bearer ' + token)
        .send({ userIds: users, questionId: question.id });
    const prior = process.env.DESTINY_TEST_USER_IDS;
    try {
      delete process.env.DESTINY_TEST_USER_IDS;
      await reset(admin).expect(404);
      process.env.DESTINY_TEST_USER_IDS = ids.join(',');
      await reset(signTestToken(ids[0])).expect(403);
      await reset(admin, [randomUUID()]).expect(404);
      for (const id of ids) await request(server).patch('/profiles/me').set('Authorization', 'Bearer ' + signTestToken(id))
        .send({ displayName: 'Destiny tester' }).expect(200);
      await reset(admin).expect(201);
      const daily = (id: string) => request(server).get('/destiny/today').set('Authorization', 'Bearer ' + signTestToken(id)).expect(200);
      const answer = async (id: string, question: string, mode: 'question' | 'feeling' = 'question') => {
        const { body } = await daily(id);
        expect(body).toMatchObject({ entry: null, question });
        return request(server).post('/destiny/answers').set('Authorization', 'Bearer ' + signTestToken(id))
          .send({ day: body.day.slice(0, 10), answer: 'Taking a quiet walk.', mode }).expect(201);
      };
      for (const id of ids) await answer(id, questions[0].text);
      await processEmbeddings();
      expect((await daily(ids[0])).body.entry.status).toBe('matched');
      await reset(admin, [ids[0]], questions[1]).expect(409);
      await reset(admin, ids, questions[1]).expect(201);
      for (const id of ids) await answer(id, questions[1].text);
      await processEmbeddings();
      expect((await daily(ids[1])).body.entry.status).toBe('matched');
      await reset(admin).expect(201);
      await answer(ids[0], questions[0].text, 'feeling');
      await answer(ids[1], questions[0].text);
      await processEmbeddings();
      expect((await daily(ids[0])).body.entry).toMatchObject({ mode: 'feeling', status: 'waiting', similarity: null });
      expect((await daily(ids[1])).body.entry).toMatchObject({ mode: 'question', status: 'waiting' });
      await reset(admin, [ids[1]]).expect(201);
      await answer(ids[1], questions[0].text, 'feeling');
      await processEmbeddings();
      expect((await daily(ids[0])).body.entry).toMatchObject({
        mode: 'feeling', status: 'matched', similarity: 1, profile: { id: ids[1] },
      });
    } finally {
      if (prior === undefined) delete process.env.DESTINY_TEST_USER_IDS;
      else process.env.DESTINY_TEST_USER_IDS = prior;
    }
  });

  it('matches users with a shared prompt, deduplicates simultaneous answers and shows the matched profile and unlocks chat after mutual consent', async () => {
    const getDaily = (token: string) => request(app.getHttpServer()).get('/destiny/today').set('Authorization', `Bearer ${token}`).expect(200);
    const candidates = await Promise.all(Array.from({ length: 4 }, async () => {
      const id = randomUUID();
      const token = signTestToken(id);
      const { body } = await getDaily(token);
      return { id, token, question: body.question as string };
    }));
    const aliceIndex = candidates.findIndex((candidate, index) =>
      candidates.slice(index + 1).some(other => other.question === candidate.question));
    const first = candidates[aliceIndex];
    const second = candidates.slice(aliceIndex + 1).find(candidate => candidate.question === first.question)!;
    const [alice, bob, outsider] = [first.token, second.token, signTestToken(randomUUID())];
    const ids = [first.id, second.id];
    for (const token of [alice, bob]) {
      await request(app.getHttpServer()).patch('/profiles/me').set('Authorization', `Bearer ${token}`)
        .send({ displayName: 'Same Destiny Name' }).expect(200);
    }
    const current = await getDaily(alice);
    expect((await getDaily(bob)).body.question).toBe(current.body.question);
    const day = current.body.day.slice(0, 10);
    const submit = (token: string, answer: string) => request(app.getHttpServer()).post('/destiny/answers')
      .set('Authorization', `Bearer ${token}`).send({ day, answer }).expect(201);
    await Promise.all([submit(alice, 'Quiet mornings.'), submit(alice, 'A second attempt.'), submit(bob, 'Going for a walk.')]);
    await processEmbeddings();
    const { entry } = (await getDaily(alice)).body;
    expect(entry).toMatchObject({ status: 'matched', profile: { id: ids[1], name: 'Same Destiny Name', conversationId: null }, strangerAnswer: 'Going for a walk.' });
    const url = '/destiny/encounters/' + entry.encounterId;
    const matched = await request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${alice}`).expect(200);
    const profile = await request(app.getHttpServer()).get('/profiles/' + matched.body.profile.id + '?identity=name')
      .set('Authorization', `Bearer ${alice}`).expect(200);
    expect(profile.body).toMatchObject({ userId: ids[1], displayName: 'Same Destiny Name' });
    await request(app.getHttpServer()).get(url).expect(401);
    await request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${outsider}`).expect(404);
    const decide = (token: string) => request(app.getHttpServer()).post(url + '/decision')
      .set('Authorization', `Bearer ${token}`).send({ connect: true }).expect(201);
    expect((await decide(alice)).body.profile.conversationId).toBeNull();
    expect((await decide(alice)).body.receivedRequest).toBe(false);
    await vi.waitFor(async () => {
      const { body } = await request(app.getHttpServer()).get('/notifications').set('Authorization', 'Bearer ' + bob).expect(200);
      expect(body.filter((n: { payload: { event?: string; encounterId?: string } }) =>
        n.payload?.event === 'requested' && n.payload.encounterId === entry.encounterId)).toHaveLength(1);
    }, { timeout: 5000 });
    expect((await getDaily(bob)).body.entry).toMatchObject({ status: 'matched', choseConnect: false, receivedRequest: true, profile: { id: ids[0], conversationId: null } });
    const accepted = (await decide(bob)).body;
    expect(accepted.profile.id).toBe(ids[0]);
    expect((await decide(bob)).body.profile.conversationId).toBe(accepted.profile.conversationId);
    await request(app.getHttpServer()).get('/conversations/' + accepted.profile.conversationId + '/messages')
      .set('Authorization', `Bearer ${alice}`).expect(200);
    const prisma = app.get((await import('../src/prisma/prisma.service.js')).PrismaService);
    expect(await prisma.destinyAnswer.count({ where: { userId: { in: ids } } })).toBe(2);
  });

  it('recovers a previous question, retries within budget, and matches English and Hindi only after their threshold opens', async () => {
    const {SemanticJobs} = await import('../src/destiny/semantic-jobs.js');
    const {DestinyService,DAY_MS,utcDay} = await import('../src/destiny/destiny.service.js');
    const {PrismaService} = await import('../src/prisma/prisma.service.js');
    const prisma = app.get(PrismaService), destiny = app.get(DestinyService), jobs = app.get(SemanticJobs);
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/destiny-reference-vectors.json',import.meta.url),'utf8')) as {text:string;vector:string}[];
    const today = utcDay(new Date()), yesterday = new Date(+today-DAY_MS);
    const [first, second] = [randomUUID(),randomUUID()];
    const prompt = await prisma.destinyQuestion.create({data:{category:'Test',text:'What makes you happy?'}});
    const row = await prisma.destinyDay.create({data:{day:yesterday,questionSlot:1000,questionId:prompt.id,text:prompt.text}});
    const settings = await prisma.destinySettings.findUnique({where:{id:1}});
    let calls=0;
    try {
      for (const id of [first,second]) await prisma.user.create({data:{id,profile:{create:{displayName:'Test'}}}});
      await prisma.destinyAnswer.create({data:{day:yesterday,questionSlot:row.questionSlot,userId:first,text:fixture[0].text,expiresAt:new Date(+today+DAY_MS)}});
      expect((await destiny.today(second)).previousQuestions).toContainEqual({questionId:prompt.id,text:prompt.text});
      await destiny.submit(second,today,fixture[1].text,prompt.id);
      await destiny.submit(second,today,'Duplicate');
      expect(await prisma.destinyAnswer.count({where:{userId:second}})).toBe(1);
      jobs.interpret = async (_question, text) => ({ statement: text, stance: 'other' });
      jobs.provider ={embed:async texts=>{
        calls++;
        if(calls===1) throw new Error('429');
        return texts.map(text=>{
          const bytes=Buffer.from(fixture.find(item=>item.text===text)!.vector,'base64');
          return Array.from({length:1024},(_,i)=>bytes.readFloatLE(4*i));
        });
      }};
      await prisma.destinySettings.upsert({where:{id:1},create:{id:1,budget:0},update:{budget:0}});
      process.env.DESTINY_SEMANTIC_MATCHING_ENABLED='true';
      await jobs.run();
      expect(calls).toBe(0);
      await prisma.destinySettings.update({where:{id:1},data:{budget:10000}});
      await jobs.run();
      expect(calls).toBe(1);
      const ids=(await prisma.destinyAnswer.findMany({where:{userId:{in:[first,second]}},select:{id:true}})).map(a=>a.id);
      await prisma.destinyEmbedding.updateMany({where:{answerId:{in:ids}},data:{due:new Date(0)}});
      await jobs.run();
      expect((await destiny.today(second)).entry?.status).toBe('waiting');
      await prisma.destinyAnswer.updateMany({where:{id:{in:ids}},data:{submittedAt:new Date(Date.now()-25*3600000)}});
      await Promise.all(ids.map(id=>destiny.matchReady(id)));
      expect((await destiny.today(second)).entry).toMatchObject({
        status: 'matched', strangerAnswer: fixture[0].text, profile: { id: first, conversationId: null },
      });
      expect(calls).toBe(2);
    } finally {
      delete process.env.DESTINY_SEMANTIC_MATCHING_ENABLED;
      await prisma.user.deleteMany({where:{id:{in:[first,second]}}});
      await prisma.destinyDay.deleteMany({where:{questionId:prompt.id}});
      await prisma.destinyQuestion.delete({where:{id:prompt.id}});
      await prisma.destinySettings.updateMany({where:{id:1},data:{budget:settings?.budget??100}});
    }
  });

  it('uses the assigned question and rejects opposite or ambiguous meanings even with identical vectors', async () => {
    const prisma = app.get((await import('../src/prisma/prisma.service.js')).PrismaService);
    const jobs = app.get((await import('../src/destiny/semantic-jobs.js')).SemanticJobs);
    const { utcDay, DAY_MS } = await import('../src/destiny/destiny.service.js');
    const day = utcDay(new Date());
    const prompt = await prisma.destinyQuestion.create({ data: { text: 'Would you return to that place?', category: 'Test' } });
    const ids = Array.from({ length: 4 }, () => randomUUID());
    const prev = jobs.interpret, prevProvider = jobs.provider;
    const replies = ['ぜひ', 'Nunca', '…', 'Absolutely'];
    try {
      await prisma.destinyDay.create({ data: { day, questionSlot: 1001, text: prompt.text, questionId: prompt.id } });
      for (const [index, id] of ids.entries()) {
        await prisma.user.create({ data: { id, profile: { create: { displayName: 'Test' } } } });
        await prisma.destinyAnswer.create({ data: { userId: id, day, questionSlot: 1001, text: replies[index], expiresAt: new Date(+day + DAY_MS) } });
      }
      jobs.interpret = async (question, answer) => {
        expect(question).toBe(prompt.text);
        return { statement: answer === '…' ? '' : answer, stance: answer === 'Nunca' ? 'no' : 'yes' };
      };
      jobs.provider = { embed: async texts => texts.map(() => Array<number>(1024).fill(1)) };
      process.env.DESTINY_SEMANTIC_MATCHING_ENABLED = 'true';
      await jobs.run();
      const answers = await prisma.destinyAnswer.findMany({ where: { userId: { in: ids } } });
      const encounter = (id: string) => answers.find(a => a.userId === id)!.encounterId;
      expect(encounter(ids[0])).toBeTruthy();
      expect(encounter(ids[3])).toBe(encounter(ids[0]));
      expect(encounter(ids[1])).toBeNull();
      expect(encounter(ids[2])).toBeNull();
    } finally {
      delete process.env.DESTINY_SEMANTIC_MATCHING_ENABLED;
      jobs.interpret = prev;
      jobs.provider = prevProvider;
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await prisma.destinyDay.deleteMany({ where: { questionId: prompt.id } });
      await prisma.destinyQuestion.delete({ where: { id: prompt.id } });
    }
  });

  it('matches an older eligible answer for a repeated question and excludes blocked, connected and expired candidates', async () => {
    const prisma = app.get((await import('../src/prisma/prisma.service.js')).PrismaService);
    const { DestinyService, utcDay, DAY_MS } = await import('../src/destiny/destiny.service.js');
    const destiny = app.get(DestinyService);
    const ids = Array.from({ length: 6 }, () => randomUUID());
    const [viewer, eligible, blocked, connected, expired, muted] = ids;
    const today = utcDay(new Date());
    const yesterday = new Date(+today - DAY_MS);
    const question = await destiny.transaction(tx => destiny.question(tx, today, viewer));
    const otherDay = await prisma.destinyDay.upsert({
      where: { day_questionSlot: { day: yesterday, questionSlot: 0 } },
      update: { questionId: question.questionId, text: question.text },
      create: { day: yesterday, questionId: question.questionId, text: question.text },
    });
    await Promise.all(ids.map(id => prisma.user.create({ data: {
      id, profile: { create: { displayName: 'Test user' } },
    } })));
    await prisma.mute.create({data:{muterId:muted,mutedId:viewer}});
    await prisma.block.create({ data: { blockerId: blocked, blockedId: viewer } });
    await prisma.connection.create({ data: { userAId: connected, userBId: viewer } });
    await prisma.destinyAnswer.createMany({
      data: [eligible, blocked, connected, expired, muted].map((userId, index) => ({
        userId, day: otherDay.day, text: 'Older answer ' + index,
        expiresAt: new Date(Date.now() + (userId === expired ? -1 : DAY_MS)),
      })),
    });
    const previousQuestions = (await destiny.today(viewer)).previousQuestions;
    await destiny.submit(viewer,today,'Today?s answer',previousQuestions[0]?.questionId);
    await processEmbeddings();
    const result = await destiny.today(viewer);
    expect(result.entry).toMatchObject({ status: 'matched', strangerAnswer: 'Older answer 0' });
    expect((await destiny.history(expired)).entries[0].status).toBe('expired');
    const latest = await prisma.destinyDay.findFirstOrThrow({ orderBy: { day: 'desc' } });
    const nextDay = new Date(+latest.day + DAY_MS);
    const pool = await destiny.transaction(tx => destiny.ensureDailyPool(tx, nextDay));
    expect(new Set(pool.map(item => item.questionId)).size).toBe(3);
    expect(pool.map(item => item.questionId)).not.toContain(question.questionId);
    const assignments = await destiny.transaction(async tx =>
      Promise.all(Array.from({ length: 30 }, (_, index) => destiny.question(tx, nextDay, 'viewer-' + index))));
    expect(new Set(assignments.map(item => item.questionId)).size).toBeGreaterThan(1);
    expect(await destiny.transaction(tx => destiny.question(tx, nextDay, 'viewer-0'))).toEqual(assignments[0]);
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  });

});

describe('Mutes (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('hides a muted author\'s public thought from discovery, and un-hides it after unmuting', async () => {
    const viewerId = randomUUID();
    const mutedAuthorId = randomUUID();
    const viewer = signTestToken(viewerId);
    const mutedAuthor = signTestToken(mutedAuthorId);

    const created = await request(app.getHttpServer())
      .post('/thoughts')
      .set('Authorization', `Bearer ${mutedAuthor}`)
      .send({ text: 'Should disappear once muted.', mood: 'curious' })
      .expect(201);

    const beforeMute = await request(app.getHttpServer())
      .get('/thoughts')
      .set('Authorization', `Bearer ${viewer}`)
      .expect(200);
    expect(beforeMute.body.thoughts.map((t: { id: string }) => t.id)).toContain(created.body.id);

    await request(app.getHttpServer())
      .post('/mutes')
      .set('Authorization', `Bearer ${viewer}`)
      .send({ userId: mutedAuthorId })
      .expect(200);

    const whileMuted = await request(app.getHttpServer())
      .get('/thoughts')
      .set('Authorization', `Bearer ${viewer}`)
      .expect(200);
    expect(whileMuted.body.thoughts.map((t: { id: string }) => t.id)).not.toContain(created.body.id);

    await request(app.getHttpServer())
      .delete(`/mutes/${mutedAuthorId}`)
      .set('Authorization', `Bearer ${viewer}`)
      .expect(204);

    const afterUnmute = await request(app.getHttpServer())
      .get('/thoughts')
      .set('Authorization', `Bearer ${viewer}`)
      .expect(200);
    expect(afterUnmute.body.thoughts.map((t: { id: string }) => t.id)).toContain(created.body.id);
  });

  it('rejects muting yourself', async () => {
    const userId = randomUUID();
    const token = signTestToken(userId);
    await request(app.getHttpServer())
      .post('/mutes')
      .set('Authorization', `Bearer ${token}`)
      .send({ userId })
      .expect(400);
  });
});

describe('Admin (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('forbids a regular signed-in user from every admin route', async () => {
    const token = signTestToken(randomUUID());
    await request(app.getHttpServer()).get('/admin/users').set('Authorization', `Bearer ${token}`).expect(403);
    await request(app.getHttpServer()).get('/admin/reports').set('Authorization', `Bearer ${token}`).expect(403);
    await request(app.getHttpServer()).get('/admin/audit-log').set('Authorization', `Bearer ${token}`).expect(403);
    await request(app.getHttpServer()).get('/admin/feature-flags').set('Authorization', `Bearer ${token}`).expect(403);
  });

  it('401s a guest on every admin route', async () => {
    await request(app.getHttpServer()).get('/admin/users').expect(401);
  });

  it('forbids an admin-role token that hasn\'t cleared MFA (aal1)', async () => {
    const token = signTestToken(randomUUID(), { role: 'admin', aal: 'aal1' });
    await request(app.getHttpServer()).get('/admin/users').set('Authorization', `Bearer ${token}`).expect(403);
  });

  it('lets an admin list and search users', async () => {
    const admin = signTestToken(randomUUID(), { role: 'admin' });
    const targetId = randomUUID();
    const targetToken = signTestToken(targetId);
    await request(app.getHttpServer())
      .patch('/profiles/me')
      .set('Authorization', `Bearer ${targetToken}`)
      .send({ displayName: 'Admin Target' })
      .expect(200);

    const { body } = await request(app.getHttpServer())
      .get('/admin/users')
      .query({ search: 'Admin Target' })
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);

    expect(body.users.map((u: { id: string }) => u.id)).toContain(targetId);
  });

  it('lets an admin suspend a user, and writes an audit log entry', async () => {
    const admin = signTestToken(randomUUID(), { role: 'admin' });
    const targetId = randomUUID();
    await request(app.getHttpServer())
      .post('/thoughts')
      .set('Authorization', `Bearer ${signTestToken(targetId)}`)
      .send({ text: 'A thought from a soon-to-be-suspended user.', mood: 'curious' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/admin/users/${targetId}/status`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ status: 'suspended' })
      .expect(200);

    const { body: auditLog } = await request(app.getHttpServer())
      .get('/admin/audit-log')
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    expect(
      auditLog.entries.some(
        (e: { action: string; targetId: string | null }) => e.action === 'user.status_changed' && e.targetId === targetId,
      ),
    ).toBe(true);
  });

  it('lets an admin resolve a report by dismissing it', async () => {
    const admin = signTestToken(randomUUID(), { role: 'admin' });
    const reporter = signTestToken(randomUUID());
    const author = signTestToken(randomUUID());

    const thought = await request(app.getHttpServer())
      .post('/thoughts')
      .set('Authorization', `Bearer ${author}`)
      .send({ text: 'Reported, then dismissed.', mood: 'curious' })
      .expect(201);

    await request(app.getHttpServer())
      .post('/reports')
      .set('Authorization', `Bearer ${reporter}`)
      .send({ targetType: 'thought', targetId: thought.body.id, reason: 'Not actually a problem' })
      .expect(201);

    const { body: openReports } = await request(app.getHttpServer())
      .get('/admin/reports')
      .query({ status: 'open' })
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    const report = openReports.reports.find((r: { thoughtId: string | null }) => r.thoughtId === thought.body.id);
    expect(report).toBeTruthy();

    await request(app.getHttpServer())
      .post(`/admin/reports/${report.id}/resolve`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ action: 'dismissed' })
      .expect(200);

    const { body: dismissedReports } = await request(app.getHttpServer())
      .get('/admin/reports')
      .query({ status: 'dismissed' })
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    expect(dismissedReports.reports.map((r: { id: string }) => r.id)).toContain(report.id);
  });

  it('lets an admin create, list and delete a feature flag', async () => {
    const admin = signTestToken(randomUUID(), { role: 'admin' });
    const key = `test_flag_${randomUUID().slice(0, 8)}`;

    await request(app.getHttpServer())
      .put(`/admin/feature-flags/${key}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ enabled: true })
      .expect(200);

    const { body: flags } = await request(app.getHttpServer())
      .get('/admin/feature-flags')
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    expect(flags.some((f: { key: string; enabled: boolean }) => f.key === key && f.enabled)).toBe(true);

    await request(app.getHttpServer())
      .delete(`/admin/feature-flags/${key}`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(204);
  });

  it('serves dashboard stats only to an admin', async () => {
    const admin = signTestToken(randomUUID(), { role: 'admin' });
    const user = signTestToken(randomUUID());

    await request(app.getHttpServer()).get('/admin/dashboard').set('Authorization', `Bearer ${user}`).expect(403);

    const { body } = await request(app.getHttpServer())
      .get('/admin/dashboard')
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    expect(body).toHaveProperty('totalUsers');
    expect(body).toHaveProperty('openReports');
  });
});

describe('CORS (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('allows the admin portal\'s origin (the default allowed origin)', async () => {
    const response = await request(app.getHttpServer())
      .options('/admin/users')
      .set('Origin', 'http://localhost:3001')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization');
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3001');
  });

  it('does not reflect an arbitrary, unlisted origin', async () => {
    const response = await request(app.getHttpServer())
      .options('/admin/users')
      .set('Origin', 'https://evil.example.com')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});

import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { DestinyService } from './destiny.service.js';
import { interpretAnswer } from './answer-context.js';
import { EmbeddingRateLimit } from './workers-ai.js';
import {
  CloudflareEmbeddings,
  embeddingModel,
  embeddingVersion,
  type EmbeddingProvider,
} from './embeddings.js';

type Job = { id: string; text: string; question: string; digest: string; attempts: number };
@Injectable()
export class SemanticJobs {
  provider: EmbeddingProvider = new CloudflareEmbeddings();
  interpret = interpretAnswer;
  constructor(private readonly destiny: DestinyService) {}

  async run() {
    if (process.env.DESTINY_SEMANTIC_MATCHING_ENABLED !== 'true') return;
    const model = embeddingModel(),
      version = embeddingVersion();
    const batch = await this.destiny.transaction(async (tx) => {
      const settings = await tx.destinySettings.findUnique({
        where: { id: 1 },
      });
      if (settings?.semantic === false || settings?.enabled === false) return;
      await tx.$executeRaw`UPDATE destiny_embeddings SET status='failed'
        WHERE status='working' AND attempts>=5 AND due<=now()`;
      await tx.$executeRaw`INSERT INTO destiny_embeddings(answer_id,model,version,digest)
        SELECT a.id,${model},${version},md5(jsonb_build_array(d.text,a.text)::text) FROM destiny_answers a
        JOIN destiny_days d ON d.day=a.day AND d."questionSlot"=a."questionSlot"
        LEFT JOIN destiny_embeddings e ON e.answer_id=a.id
        WHERE a."encounterId" IS NULL AND a."hiddenAt" IS NULL AND a."expiresAt">now()
        AND (e.answer_id IS NULL OR e.model<>${model} OR e.version<>${version} OR e.digest<>md5(jsonb_build_array(d.text,a.text)::text))
        ORDER BY a."submittedAt" LIMIT 32 ON CONFLICT(answer_id) DO UPDATE SET
        model=excluded.model,version=excluded.version,digest=excluded.digest,status='pending',attempts=0,due=now(),embedding=NULL,stance=NULL`;
      const [usage] = await tx.$queryRaw<
        { inputs: number }[]
      >`SELECT inputs FROM destiny_ai_usage WHERE day=(now() at time zone 'UTC')::date`;
      const configured = !(this.provider instanceof CloudflareEmbeddings) ||
        Boolean(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN);
      const available = !configured ? 0 : Math.max(
        0,
        Math.min(8, (settings?.budget ?? 100) - (usage?.inputs ?? 0)),
      );
      const jobs = await tx.$queryRaw<
        Job[]
      >`SELECT a.id,a.text,d.text AS question,e.digest,e.attempts FROM destiny_embeddings e
        JOIN destiny_answers a ON a.id=e.answer_id JOIN users u ON u.id=a."userId"
        JOIN destiny_days d ON d.day=a.day AND d."questionSlot"=a."questionSlot"
        WHERE u.status='active' AND u."deletedAt" IS NULL AND a."hiddenAt" IS NULL AND a."encounterId" IS NULL AND a."expiresAt">now()
        AND NOT EXISTS (SELECT 1 FROM destiny_embeddings l WHERE l.status='limited' AND l.due>now())
        AND e.model=${model} AND e.version=${version}
        AND e.status IN ('pending','retry','limited','working') AND e.due<=now() AND e.attempts<5
        ORDER BY e.due LIMIT ${available}`;
      if (jobs.length) {
        await tx.$executeRaw`UPDATE destiny_embeddings SET status='working', attempts=attempts+1,due=now()+interval '2 minutes'
          WHERE answer_id IN (${Prisma.join(jobs.map((j) => Prisma.sql`${j.id}::uuid`))})`;
        await tx.$executeRaw`INSERT INTO destiny_ai_usage(day,inputs) VALUES ((now() at time zone 'UTC')::date,${jobs.length})
          ON CONFLICT(day) DO UPDATE SET inputs=destiny_ai_usage.inputs+excluded.inputs`;
      }
      const ready = await tx.$queryRaw<
        { id: string }[]
      >`SELECT a.id FROM destiny_embeddings e JOIN destiny_answers a ON a.id=e.answer_id
        WHERE e.status='ready' AND e.due<=now() AND a."encounterId" IS NULL AND a."hiddenAt" IS NULL AND a."expiresAt">now()
        ORDER BY e.due LIMIT 12`;
      for (const { id } of ready)
        await tx.$executeRaw`UPDATE destiny_embeddings SET due=now()+interval '5 minutes' WHERE answer_id=${id}::uuid`;
      return { jobs, ready };
    });
    if (!batch) return;
    if (batch.jobs.length) {
      const meanings = await Promise.allSettled(batch.jobs.map(job => this.interpret(job.question, job.text)));
      const inputs = meanings.flatMap((item, index) => item.status === 'fulfilled' && item.value.statement
        ? [{ index, text: item.value.statement }] : []);
      const vectors = new Map<number, number[]>();
      let rateLimit: Date | undefined;
      try {
        if (inputs.length) {
          const result = await this.provider.embed(inputs.map(item => item.text));
          inputs.forEach((item, index) => vectors.set(item.index, result[index]));
        }
      } catch (error) {
        if (error instanceof EmbeddingRateLimit) rateLimit = error.retryAt;
      }
      await this.destiny.transaction(async (tx) => {
        for (const [i, job] of batch.jobs.entries()) {
          const vector = vectors.get(i);
          const meaning = meanings[i];
          const limited = meaning.status === 'rejected' && meaning.reason instanceof EmbeddingRateLimit
            ? meaning.reason.retryAt : meaning.status === 'fulfilled' ? rateLimit : undefined;
          const guard = Prisma.sql`answer_id=${job.id}::uuid AND model=${model} AND version=${version} AND digest=${job.digest} AND attempts=${job.attempts + 1}`;
          if (meaning.status === 'fulfilled' && !meaning.value.statement) {
            await tx.$executeRaw`UPDATE destiny_embeddings SET status='ambiguous' WHERE ${guard}`;
          } else if (vector && meaning.status === 'fulfilled') {
            await tx.$executeRaw`UPDATE destiny_embeddings SET embedding=${'{' + vector.join(',') + '}'}::real[],
              status='ready',stance=${meaning.value.stance},due=now() WHERE ${guard}`;
            batch.ready.push({ id: job.id });
          } else if (limited) {
            await tx.$executeRaw`UPDATE destiny_embeddings SET status='limited',due=${limited},attempts=attempts-1 WHERE ${guard}`;
          } else {
            await tx.$executeRaw`UPDATE destiny_embeddings SET status=CASE WHEN attempts>=5 THEN 'failed' ELSE 'retry' END,
              due=now()+make_interval(secs=>60*power(2,attempts)::int) WHERE ${guard}`;
          }
        }
        const failures = batch.jobs.length - vectors.size - meanings.filter(m => m.status === 'fulfilled' && !m.value.statement).length;
        if (failures)
          await tx.$executeRaw`UPDATE destiny_ai_usage SET failures=failures+${failures} WHERE day=(now() at time zone 'UTC')::date`;
      });
    }
    for (const { id } of batch.ready) await this.destiny.matchReady(id);
  }
}

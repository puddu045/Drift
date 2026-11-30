import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { DestinyService } from './destiny.service.js';
import {
  CloudflareEmbeddings,
  EmbeddingRateLimit,
  embeddingModel,
  embeddingVersion,
  type EmbeddingProvider,
} from './embeddings.js';

type Job = { id: string; text: string; digest: string; attempts: number };
@Injectable()
export class SemanticJobs {
  provider: EmbeddingProvider = new CloudflareEmbeddings();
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
        SELECT a.id,${model},${version},md5(a.text) FROM destiny_answers a
        LEFT JOIN destiny_embeddings e ON e.answer_id=a.id
        WHERE a."encounterId" IS NULL AND a."hiddenAt" IS NULL AND a."expiresAt">now()
        AND (e.answer_id IS NULL OR e.model<>${model} OR e.version<>${version} OR e.digest<>md5(a.text))
        ORDER BY a."submittedAt" LIMIT 32 ON CONFLICT(answer_id) DO UPDATE SET
        model=excluded.model,version=excluded.version,digest=excluded.digest,status='pending',attempts=0,due=now(),embedding=NULL`;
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
      >`SELECT a.id,a.text,e.digest,e.attempts FROM destiny_embeddings e
        JOIN destiny_answers a ON a.id=e.answer_id JOIN users u ON u.id=a."userId"
        WHERE u.status='active' AND u."deletedAt" IS NULL AND a."hiddenAt" IS NULL AND a."encounterId" IS NULL AND a."expiresAt">now()
        AND NOT EXISTS (SELECT 1 FROM destiny_embeddings l WHERE l.status='limited' AND l.due>now())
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
      let vectors: number[][] = [];
      let rateLimit: Date | undefined;
      try {
        vectors = await this.provider.embed(batch.jobs.map((job) => job.text));
      } catch (error) {
        if (error instanceof EmbeddingRateLimit) rateLimit = error.retryAt;
      }
      await this.destiny.transaction(async (tx) => {
        for (const [i, job] of batch.jobs.entries()) {
          const vector = vectors[i];
          const guard = Prisma.sql`answer_id=${job.id}::uuid AND model=${model} AND version=${version} AND digest=${job.digest} AND attempts=${job.attempts + 1}`;
          if (vector) {
            await tx.$executeRaw`UPDATE destiny_embeddings SET embedding=${'{' + vector.join(',') + '}'}::real[],
              status='ready',due=now() WHERE ${guard}`;
            batch.ready.push({ id: job.id });
          } else if (rateLimit) {
            await tx.$executeRaw`UPDATE destiny_embeddings SET status='limited',due=${rateLimit},attempts=attempts-1 WHERE ${guard}`;
          } else {
            await tx.$executeRaw`UPDATE destiny_embeddings SET status=CASE WHEN attempts>=5 THEN 'failed' ELSE 'retry' END,
              due=now()+make_interval(secs=>60*power(2,attempts)::int) WHERE ${guard}`;
          }
        }
        if (!vectors.length)
          await tx.$executeRaw`UPDATE destiny_ai_usage SET failures=failures+${batch.jobs.length} WHERE day=(now() at time zone 'UTC')::date`;
      });
    }
    for (const { id } of batch.ready) await this.destiny.matchReady(id);
  }
}

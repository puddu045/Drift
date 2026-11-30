export interface EmbeddingProvider {
  embed(text: string[]): Promise<number[][]>;
}

export const embeddingModel = () =>
  process.env.DESTINY_EMBEDDING_MODEL || '@cf/baai/bge-m3';
export const embeddingVersion = () =>
  process.env.DESTINY_EMBEDDING_VERSION || '1';

export class EmbeddingRateLimit extends Error {
  constructor(readonly retryAt: Date) { super('Embedding HTTP 429'); }
}

export class CloudflareEmbeddings implements EmbeddingProvider {
  async embed(text: string[]) {
    const account = process.env.CLOUDFLARE_ACCOUNT_ID;
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!account || !token)
      throw new Error('Embedding credentials unavailable');
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/v1/embeddings`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          input: text,
          model: embeddingModel(),
          encoding_format: 'float',
        }),
        signal: AbortSignal.timeout(20000),
      },
    );
    if (response.status === 429) {
      const header = response.headers.get('Retry-After');
      const now = Date.now();
      const retry = header && /^\d+$/.test(header) ? now + Number(header)*1000 : Date.parse(header ?? '');
      const nextUtcDay = (Math.floor(now/86400000)+1)*86400000;
      throw new EmbeddingRateLimit(new Date(Number.isFinite(retry) ? Math.min(nextUtcDay,Math.max(now+60000,retry)) : nextUtcDay));
    }
    if (!response.ok) throw new Error('Embedding HTTP ' + response.status);
    const payload = (await response.json()) as {
      data?: { index: number; embedding: number[] }[];
    };
    const ordered = Array.isArray(payload.data)
      ? payload.data.sort((a, b) => a.index - b.index)
      : [];
    const vectors = ordered.map((row) => row.embedding);
    if (
      ordered.some((row, index) => row.index !== index) ||
      !Array.isArray(vectors) ||
      vectors.length !== text.length ||
      vectors.some(
        (v) =>
          !Array.isArray(v) ||
          v.length !== 1024 ||
          !v.every(Number.isFinite) ||
          !v.some((n) => n !== 0),
      )
    ) {
      throw new Error('Invalid embedding response');
    }
    return vectors;
  }
}

export function cosine(a: number[], b: number[]) {
  let dot = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] ** 2;
    bb += b[i] ** 2;
  }
  return dot / Math.sqrt(aa * bb);
}

export function threshold(
  submitted: Date,
  now: Date,
  minutes: number[],
  thresholds: number[],
) {
  const elapsed = (+now - +submitted) / 60000;
  const stage = minutes.findIndex((boundary) => elapsed < boundary);
  return thresholds[stage < 0 ? minutes.length : stage];
}

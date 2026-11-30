import { workersAI } from './workers-ai.js';
export interface EmbeddingProvider {
  embed(text: string[]): Promise<number[][]>;
}

export const embeddingModel = () =>
  process.env.DESTINY_EMBEDDING_MODEL || '@cf/baai/bge-m3';
export const embeddingVersion = () =>
  (process.env.DESTINY_EMBEDDING_VERSION || '1') + ':gemma4-context-v2';

export class CloudflareEmbeddings implements EmbeddingProvider {
  async embed(text: string[]) {
    const response = await workersAI('embeddings', { input: text, model: embeddingModel(), encoding_format: 'float' });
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

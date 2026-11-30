import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudflareEmbeddings, cosine, threshold } from './embeddings.js';

describe('semantic matching', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it('uses the stricter threshold until each waiting boundary', () => {
    const start = new Date(0);
    expect(
      [0, 29, 30, 359, 360, 1439, 1440, 10079].map((m) =>
        threshold(
          start,
          new Date(m * 60000),
          [30, 360, 1440],
          [0.9, 0.84, 0.75, 0.71],
        ),
      ),
    ).toEqual([0.9, 0.9, 0.84, 0.84, 0.75, 0.75, 0.71, 0.71]);
  });
  it('compares meaning vectors locally', () => {
    expect(cosine([1, 2], [2, 4])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([1, 0], [-1, 0])).toBe(-1);
  });
  it('batches original UTF-8 text and rejects invalid vectors and rate limits', async () => {
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'test');
    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'test-token');
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const provider = new CloudflareEmbeddings();
    const text = ['मेरे दोस्त', 'నా స్నేహితులు', 'என் நண்பர்கள்', 'Mis amigos'];
    fetcher.mockResolvedValueOnce(
      Response.json({
        data: text.map((_, index) => ({
          index,
          embedding: Array(1024).fill(1),
        })),
      }),
    );
    expect(await provider.embed(text)).toHaveLength(4);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      input: text,
      model: '@cf/baai/bge-m3',
      encoding_format: 'float',
    });
    fetcher.mockResolvedValueOnce(
      Response.json({ success: true, result: { data: [[1]] } }),
    );
    await expect(provider.embed(['hi'])).rejects.toThrow('Invalid embedding');
    fetcher.mockResolvedValueOnce(new Response(null, { status: 429 }));
    await expect(provider.embed(['hi'])).rejects.toThrow('429');
  });
});

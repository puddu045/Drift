export class EmbeddingRateLimit extends Error {
  constructor(readonly retryAt: Date) { super('Embedding HTTP 429'); }
}

export async function workersAI(endpoint: string, body: object) {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) throw new Error('Embedding credentials unavailable');
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/v1/${endpoint}`,
    { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(30000) },
  );
  if (response.status === 429) {
    const header = response.headers.get('Retry-After');
    const now = Date.now();
    const retry = header && /^\d+$/.test(header) ? now + Number(header)*1000 : Date.parse(header ?? '');
    const nextDay = (Math.floor(now / 86400000) + 1) * 86400000;
    throw new EmbeddingRateLimit(new Date(Number.isFinite(retry) ? Math.min(nextDay, Math.max(now + 60000, retry)) : nextDay));
  }
  if (!response.ok) throw new Error('Workers AI HTTP ' + response.status);
  return response;
}

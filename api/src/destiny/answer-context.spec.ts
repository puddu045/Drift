import { afterEach, expect, it, vi } from 'vitest';
import { interpretAnswer, oppositeStances } from './answer-context.js';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it('sends a single question and answer as separate data and validates the interpretation', async () => {
  vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'account');
  vi.stubEnv('CLOUDFLARE_API_TOKEN', 'token');
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const completion = (value: object) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
  const value = { statement: 'I am with my family.', stance: 'other' };
  fetcher.mockResolvedValueOnce(completion({ ...value, scope: 'question_target' }));
  await expect(interpretAnswer('With whom?', '家族と')).resolves.toEqual(value);
  expect(JSON.parse(JSON.parse(fetcher.mock.calls[0][1].body).messages[1].content))
    .toEqual({ question: 'With whom?', answer: '家族と' });
  fetcher.mockResolvedValueOnce(completion({ statement: '', stance: 'other', scope: 'unclear' }));
  await expect(interpretAnswer('With whom?', '…')).resolves.toEqual({ statement: '', stance: 'other' });
  for (const scope of ['different_target', 'qualified', 'unclear', 'question_target']) {
    fetcher.mockResolvedValueOnce(completion({ statement: 'A statement', stance: 'high', scope }));
    const result = await interpretAnswer('A question', 'A reply');
    expect(result.stance).toBe(scope === 'question_target' ? 'high' : 'other');
  }
  fetcher.mockResolvedValueOnce(completion({ statement: 'abc', stance: 'invalid', scope: 'question_target' }));
  await expect(interpretAnswer('With whom?', '…')).rejects.toThrow('Invalid Destiny');
});

it('excludes explicitly opposite stances in either direction', () => {
  for (const [first, second] of [['low', 'high'], ['yes', 'no']]) {
    expect(oppositeStances(first, second)).toBe(true);
    expect(oppositeStances(second, first)).toBe(true);
    expect(oppositeStances(first, first)).toBe(false);
    expect(oppositeStances(first, 'other')).toBe(false);
  }
});

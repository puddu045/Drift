import { readFileSync } from 'node:fs';
import { CloudflareEmbeddings, cosine } from '../src/destiny/embeddings.js';
const groups = JSON.parse(
  readFileSync(
    new URL('../test/fixtures/destiny-languages.json', import.meta.url),
    'utf8',
  ),
) as { question: string; answers: string[] }[];
const provider = new CloudflareEmbeddings();
const checks = [
  { similar: [1, 2, 3, 4, 9], other: [5, 6, 7, 8] },
  { similar: [1, 4, 5], other: [2, 3] },
];
for (const [i, group] of groups.entries()) {
  const vectors = await provider.embed(group.answers);
  const scores = vectors.map(v => cosine(vectors[0],v));
  console.table(
    group.answers.map((answer, i) => ({
      question: group.question,
      answer,
      similarity: scores[i],
    })),
  );
  const {similar,other} = checks[i];
  if (Math.min(...similar.map(index=>scores[index])) <= Math.max(...other.map(index=>scores[index]))) {
    console.error('Review semantic ordering for', group.question);
    process.exitCode = 1;
  }
}

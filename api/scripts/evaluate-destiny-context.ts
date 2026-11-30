import { interpretAnswer, oppositeStances } from '../src/destiny/answer-context.js';
import { CloudflareEmbeddings, cosine } from '../src/destiny/embeddings.js';

// Synthetic replies only. Keep language coverage aligned with the mobile locales.
const family = {
  bn: 'আমার পরিবারের সঙ্গে', de: 'Mit meiner Familie', el: 'Με την οικογένειά μου',
  en: 'With my family', es: 'Con mi familia', fr: 'Avec ma famille', gu: 'મારા પરિવાર સાથે',
  hi: 'अपने परिवार के साथ', id: 'Bersama keluarga saya', it: 'Con la mia famiglia',
  ja: '家族と', kn: 'ನನ್ನ ಕುಟುಂಬದೊಂದಿಗೆ', ko: '가족과 함께', ml: 'എന്റെ കുടുംബത്തോടൊപ്പം',
  mr: 'माझ्या कुटुंबासोबत', ms: 'Bersama keluarga saya', nl: 'Met mijn familie',
  pa: 'ਆਪਣੇ ਪਰਿਵਾਰ ਨਾਲ', pl: 'Z moją rodziną', pt: 'Com a minha família', ru: 'С семьёй',
  sv: 'Med min familj', sw: 'Na familia yangu', ta: 'என் குடும்பத்துடன்',
  te: 'నా కుటుంబంతో', th: 'กับครอบครัว', tl: 'Kasama ang pamilya ko', tr: 'Ailemle',
  uk: 'З моєю родиною', vi: 'Với gia đình tôi', 'zh-CN': '和家人一起', 'zh-TW': '和家人一起',
};
const provider = new CloudflareEmbeddings();
const question = 'Who would you like to spend a quiet evening with?';
const control = await interpretAnswer(question, 'Alone');
const anchor = await interpretAnswer(question, 'I would spend it with my family.');
const [reference, alone] = await provider.embed([anchor.statement, control.statement]);
const samples = Object.entries(family);
for (let i = 0; i < samples.length; i += 4) {
  await Promise.all(samples.slice(i, i + 4).map(async ([language, answer]) => {
    const meaning = await interpretAnswer(question, answer);
    if (!meaning.statement) throw new Error('Ambiguous family fixture: ' + language);
    const [v] = await provider.embed([meaning.statement]);
    const score = cosine(reference, v);
    console.log(language, score.toFixed(4), meaning.statement);
    if (score <= cosine(alone, v) || !/family|relatives|kinfolk/i.test(meaning.statement)) process.exitCode = 1;
  }));
}
const prompt = 'When do you feel most like yourself?';
const meanings = await Promise.all(['I never feel like myself', 'almost never', 'casi siempre']
  .map(answer => interpretAnswer(prompt, answer)));
const [base, short, opposite] = await provider.embed(meanings.map(item => item.statement));
const excluded = oppositeStances(meanings[0].stance, meanings[2].stance);
console.log({ short: cosine(base, short), opposite: cosine(base, opposite), oppositeExcluded: excluded });
if (!excluded || oppositeStances(meanings[0].stance, meanings[1].stance) || cosine(base, short) <= cosine(base, opposite)) process.exitCode = 1;

const regretPair = await Promise.all([
  'I am always happy with the decisions I take.', 'I have no regrets in my life.',
].map(answer => interpretAnswer('What the worst regret you ever had?', answer)));
const [decisions, regrets] = await provider.embed(regretPair.map(item => item.statement));
const regretScore = cosine(decisions, regrets);
console.log({ regretScore, decisionStance: regretPair[0].stance });
if (regretPair[0].stance !== 'other' || regretScore < 0.71) process.exitCode = 1;

const callReplies = await Promise.all(['Almost always.', 'Almost never.', 'I always enjoy it when they call me.']
  .map(answer => interpretAnswer('How often do you call your friends?', answer)));
if (!oppositeStances(callReplies[0].stance, callReplies[1].stance) || callReplies[2].stance !== 'other') process.exitCode = 1;

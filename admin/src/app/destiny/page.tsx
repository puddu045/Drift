'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

type Question = { id: string; text: string; category: string; enabled: boolean };
type Overview = {
  testAccounts?: { userId: string; displayName: string }[];
  questions: Question[];
  schedule: { day: string; questionId: string }[];
  settings: { enabled:boolean;expiryDays:number;semantic:boolean;budget:number;minutes:number[];thresholds:number[] };
  semanticMetrics:Record<string,number|null>;
  daily: { day: string; participants: number }[];
  counts: { pending: number; completed: number; expired: number; connected: number; mutualRate: number };
};

const field = 'rounded border border-slate-300 px-3 py-2';
const action = 'rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50';
const panel = 'space-y-3 rounded-xl border border-slate-200 bg-white p-5';
const metricLabels: Record<string,string> = {
  pending:'Pending embeddings', ready:'Completed embeddings', failed:'Failed embeddings',
  matched:'Matched encounters',inputsToday:'Embedding inputs attempted today',failuresToday:'Failed inputs today',
  averageSimilarity:'Average matched cosine similarity',averageWaitMinutes:'Average wait in minutes',
};
const emptyQuestion = { id: '', text: '', category: '', enabled: true };

export default function DestinyPage() {
  const [data, setData] = useState<Overview>();
  const [question, setQuestion] = useState<Question>(emptyQuestion);
  const [schedule, setSchedule] = useState({ day: '', questionId: '' });
  const [settings, setSettings] = useState({ enabled:true, expiryDays:7, semantic:true,budget:100,minutes:[30,360,1440],thresholds:[0.90,0.84,0.75,0.71] });
  const [category, setCategory] = useState('');
  const [categoryName, setCategoryName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [testUsers, setTestUsers] = useState<string[]>([]);
  const [testQuestion, setTestQuestion] = useState('');
  const [testResult, setTestResult] = useState('');

  const load = useCallback(async () => {
    const result = await api.get<Overview>('/admin/destiny');
    setData(result);
    setSettings(result.settings);
  }, []);
  useEffect(() => {
    let active = true;
    void api.get<Overview>('/admin/destiny').then(result => {
      if (active) { setData(result); setSettings(result.settings); }
    }).catch(err => {
      if (active) setError(err instanceof Error ? err.message : 'Could not load Destiny.');
    });
    return () => { active = false; };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>, mutation: () => Promise<unknown>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try { await mutation(); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not save the change.'); }
    finally { setSaving(false); }
  }

  const categories = [...new Set(data?.questions.map(item => item.category))];
  return <main className="space-y-5">
    <h1 className="text-xl font-semibold">Destiny</h1>
    <Link className="text-sm underline" href="/reports?target=destiny_answer">Review reported answers</Link>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!data ? <p>{error ? 'Destiny is unavailable.' : 'Loading…'}</p> : <>
      {!!data.testAccounts?.length && <form className={panel} onSubmit={event => void save(event, async () => {
        setTestResult('');
        if (!window.confirm("Replace today's answers and test matches for the selected accounts?")) return;
        await api.post('/admin/destiny/test-round', { userIds: testUsers, questionId: testQuestion });
        setTestResult('The selected accounts can answer the question now.');
      })}>
        <h2 className="font-semibold">Start a Destiny test round</h2>
        <p className="text-sm text-slate-600">Choose testers and a shared question. Starting a round clears their answers for today. Select both people to reset an existing test match. Connections and chats are kept.</p>
        <fieldset><legend>Test accounts</legend>{data.testAccounts.map(user =>
          <label key={user.userId} className="block"><input type="checkbox" checked={testUsers.includes(user.userId)}
            onChange={e => { setTestResult(''); setTestUsers(e.target.checked ? [...testUsers, user.userId] : testUsers.filter(id => id !== user.userId)); }} /> {user.displayName} <small>({user.userId.slice(-8)})</small></label>
        )}</fieldset>
        <label className="block">Question <select className={field + ' max-w-full'} required value={testQuestion}
          onChange={e => { setTestQuestion(e.target.value); setTestResult(''); }}>
          <option value="">Choose a question</option>
          {data.questions.filter(q => q.enabled).map(q => <option key={q.id} value={q.id}>{q.text}</option>)}
        </select></label>
        <button className={action} disabled={saving || !testUsers.length || !testQuestion}>Start test round</button>
        {testResult && <p role="status">{testResult}</p>}
      </form>}
      <section className={panel}>
        <h2 className="font-semibold">Participation</h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {Object.entries(data.counts).map(([label, value]) => <div key={label}>
            <dt className="text-sm text-slate-600">{label === 'mutualRate' ? 'Mutual connection rate' : label}</dt>
            <dd className="text-lg font-semibold">{label === 'mutualRate' ? `${(value * 100).toFixed(1)}%` : value}</dd>
          </div>)}
        </dl>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Object.entries(data.semanticMetrics ?? {}).map(([key,value])=><div key={key}>
            <dt className="text-sm text-slate-600">{metricLabels[key] ?? key}</dt>
            <dd>{value == null ? 'No data yet' : Number(value.toFixed(3))}</dd>
          </div>)}
        </dl>
        <details>
          <summary>Daily participation · Last 30 days</summary>
          {data.daily.map(day => <p key={day.day}>{day.day.slice(0, 10)} UTC · {day.participants} answers</p>)}
        </details>
      </section>
      <form className={panel} onSubmit={event => void save(event, () => api.patch('/admin/destiny/settings', settings))}>
        <h2 className="font-semibold">Encounter settings</h2>
        <p className="text-sm text-slate-600">Each person can submit one answer per UTC day.</p>
        <label className="block"><input type="checkbox" checked={settings.enabled}
          onChange={event => setSettings({ ...settings, enabled: event.target.checked })} /> Allow daily participation</label>
        <label className="block"><input type="checkbox" checked={settings.semantic} onChange={e=>setSettings({...settings,semantic:e.target.checked})}/> Enable semantic matching</label>
        <label className="block">Daily embedding input limit <input className={field} type="number" min="0" max="10000" value={settings.budget} onChange={e=>setSettings({...settings,budget:Number(e.target.value)})}/></label>
        {(['thresholds','minutes'] as const).map(key=><fieldset key={key}><legend>{key==='minutes'?'Waiting boundaries in minutes':'Minimum cosine similarity for each stage'}</legend>{settings[key].map((value,i)=><label key={i}>Stage {i+1} <input className={field} type="number" step={key==='minutes'?1:0.01} value={value} onChange={e=>setSettings({...settings,[key]:settings[key].map((v,j)=>j===i?Number(e.target.value):v)})}/></label>)}</fieldset>)}
        <label className="block">Matching window in days <input className={field} type="number" min={1} max={7} required value={settings.expiryDays}
          onChange={event => setSettings({ ...settings, expiryDays: Number(event.target.value) })} /></label>
        <button className={action} disabled={saving}>Save settings</button>
      </form>
      <form className={panel} onSubmit={event => void save(event, () =>
        api.post('/admin/destiny/schedule', { day: schedule.day, questionId: schedule.questionId || null }))}>
        <h2 className="font-semibold">Schedule a question</h2>
        <label className="block">UTC date <input className={field} required type="date" value={schedule.day}
          onChange={event => setSchedule({ ...schedule, day: event.target.value })} /></label>
        <label className="block">Question <select className={field + ' max-w-full'} value={schedule.questionId}
          onChange={event => setSchedule({ ...schedule, questionId: event.target.value })}>
          <option value="">Use automatic rotation</option>
          {data.questions.filter(item => item.enabled).map(item => <option key={item.id} value={item.id}>{item.text}</option>)}
        </select></label>
        {data.schedule.map(item => <button type="button" key={item.day} className="block text-left text-sm underline"
          onClick={() => setSchedule({ day: item.day.slice(0, 10), questionId: item.questionId })}>
          {item.day.slice(0, 10)} · {data.questions.find(q => q.id === item.questionId)?.text}
        </button>)}
        <button className={action} disabled={saving}>Save schedule</button>
      </form>
      <form className={panel} onSubmit={event => void save(event, async () => {
        const values = { text: question.text, category: question.category, enabled: question.enabled };
        if (question.id) await api.patch(`/admin/destiny/questions/${question.id}`, values);
        else await api.post('/admin/destiny/questions', values);
        setQuestion(emptyQuestion);
      })}>
        <h2 className="font-semibold">{question.id ? 'Edit question' : 'Add a question'}</h2>
        <label className="block">Question <textarea className={field + ' block w-full'} required minLength={8} maxLength={300} value={question.text}
          onChange={event => setQuestion({ ...question, text: event.target.value })} /></label>
        <label className="block">Category <input className={field} list="destiny-categories" required maxLength={60} value={question.category}
          onChange={event => setQuestion({ ...question, category: event.target.value })} /></label>
        <datalist id="destiny-categories">{categories.map(item => <option key={item} value={item} />)}</datalist>
        <label className="block"><input type="checkbox" checked={question.enabled}
          onChange={event => setQuestion({ ...question, enabled: event.target.checked })} /> Enabled</label>
        <button className={action} disabled={saving}>Save question</button>{' '}
        {!!question.id && <button type="button" onClick={() => setQuestion(emptyQuestion)}>Cancel</button>}
      </form>
      <section className={panel}>
        <h2 className="font-semibold">Question bank</h2>
        <label>Category <select className={field} value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">All categories</option>{categories.map(item => <option key={item}>{item}</option>)}
        </select></label>
        {category && <form className="flex flex-wrap items-end gap-2" onSubmit={event => void save(event, async () => {
          await api.patch('/admin/destiny/categories', { from: category, to: categoryName });
          setCategory(categoryName);
          setCategoryName('');
        })}>
          <label>New category name <input className={field} required maxLength={60}
            value={categoryName} onChange={event => setCategoryName(event.target.value)} /></label>
          <button className={action} disabled={saving}>Rename category</button>
        </form>}
        <ul className="divide-y">{data.questions.filter(item => !category || item.category === category).map(item =>
          <li key={item.id} className="flex items-center justify-between gap-4 py-2">
            <span>{item.text} <small className="text-slate-600">{item.category}{item.enabled ? '' : ' · Disabled'}</small></span>
            <button type="button" className="underline" onClick={() => { setQuestion(item); document.querySelector('textarea')?.focus(); }}>Edit</button>
          </li>)}</ul>
      </section>
    </>}
  </main>;
}


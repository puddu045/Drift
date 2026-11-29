'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';

import { ApiError } from '@/lib/api';
import { AdminReport, getMessageEvidence, listReports, ModerationActionType, resolveReport } from '@/lib/admin-api';

const STATUS_TABS: { value: 'open' | 'resolved' | 'dismissed'; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'dismissed', label: 'Dismissed' },
];

const ACTIONS: { value: ModerationActionType; label: string }[] = [
  { value: 'dismissed', label: 'Dismiss' },
  { value: 'warning', label: 'Warn' },
  { value: 'content_removed', label: 'Remove content' },
  { value: 'suspended', label: 'Suspend user' },
  { value: 'banned', label: 'Ban user' },
];

function reportContent(report: AdminReport) {
  if (report.targetType === 'destiny_answer') return { label: 'Destiny answer', text: null, deleted: false };
  if (report.thought) return { label: 'Thought', text: report.thought.text, deleted: !!report.thought.deletedAt };
  if (report.reply) return { label: 'Reply', text: report.reply.text, deleted: !!report.reply.deletedAt };
  if (report.message) return { label: 'Message', text: null, deleted: !!report.message.deletedAt };
  const label = report.targetType === 'underage_suspected' ? 'Suspected underage' : 'Profile';
  return { label, text: report.reportedUserName ?? '—', deleted: false };
}

export default function ReportsPage() {
  return <Suspense fallback={<p>Loading reports?</p>}><Reports /></Suspense>;
}

function Reports() {
  const [status, setStatus] = useState<'open' | 'resolved' | 'dismissed'>('open');
  const target = useSearchParams().get('target');
  const [queue, setQueue] = useState(target === 'destiny_answer' ? 'destiny_answer' : '');
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [evidenceReasons, setEvidenceReasons] = useState<Record<string, string>>({});
  const [evidence, setEvidence] = useState<Record<string, { text: string } | 'loading' | 'error'>>({});

  useEffect(() => {
    let cancelled = false;
    listReports({ status, targetType: queue || undefined })
      .then((result) => {
        if (!cancelled) setReports(result.reports);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Could not load reports.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [status, queue]);

  const onResolve = async (reportId: string, action: ModerationActionType) => {
    await resolveReport(reportId, action, notes[reportId]?.trim() || undefined);
    setReports((prev) => prev.filter((r) => r.id !== reportId));
  };

  const onViewEvidence = async (reportId: string) => {
    const reason = evidenceReasons[reportId]?.trim();
    if (!reason || reason.length < 10) return;
    setEvidence((prev) => ({ ...prev, [reportId]: 'loading' }));
    try {
      const message = await getMessageEvidence(reportId, reason);
      setEvidence((prev) => ({ ...prev, [reportId]: { text: message.text } }));
    } catch {
      setEvidence((prev) => ({ ...prev, [reportId]: 'error' }));
    }
  };

  return (
    <div>
      <h1 className="mb-6 text-xl font-semibold text-slate-900">Reports & Safety</h1>
      <label className="mb-4 flex items-center gap-2 text-sm text-slate-600">
        Queue
        <select value={queue} onChange={e => setQueue(e.target.value)}>
          <option value="">All reports</option>
          <option value="underage_suspected">Age investigations</option>
          <option value="destiny_answer">Destiny answers</option>
        </select>
      </label>
      <div className="mb-4 flex gap-2">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.value}
            onClick={() => setStatus(tab.value)}
            className={`rounded px-3 py-1 text-sm ${
              status === tab.value ? 'bg-slate-900 text-white' : 'border border-slate-300 text-slate-600'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}
      {loading ? (
        <p className="text-slate-500">Loading…</p>
      ) : reports.length === 0 ? (
        <p className="text-slate-500">No {status} reports.</p>
      ) : (
        <div className="space-y-4">
          {reports.map((report) => {
            const content = reportContent(report);
            return (
              <div key={report.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-xs text-slate-500">
                  {content.label} {content.deleted && '(already removed)'} — reported for: {report.reason}
                </p>
                {content.text !== null ? (
                  <p className="mt-1 text-sm">{content.text}</p>
                ) : (
                  <div className="mt-1 text-sm">
                    {evidence[report.id] && evidence[report.id] !== 'loading' && evidence[report.id] !== 'error' ? (
                      <p>{(evidence[report.id] as { text: string }).text}</p>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          placeholder="Investigation reason (required, min 10 chars)"
                          value={evidenceReasons[report.id] ?? ''}
                          onChange={(e) => setEvidenceReasons((prev) => ({ ...prev, [report.id]: e.target.value }))}
                          className="min-w-64 flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                        <button
                          onClick={() => onViewEvidence(report.id)}
                          disabled={(evidenceReasons[report.id]?.trim().length ?? 0) < 10}
                          className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-50"
                        >
                          {report.targetType === 'destiny_answer' ? 'View answer (logged)' : 'View message (logged)'}
                        </button>
                        {evidence[report.id] === 'loading' && <span className="text-slate-500">Loading…</span>}
                        {evidence[report.id] === 'error' && <span className="text-red-600">Could not load.</span>}
                      </div>
                    )}
                  </div>
                )}
                {status === 'open' && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input
                      placeholder="Notes (optional)"
                      value={notes[report.id] ?? ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [report.id]: e.target.value }))}
                      className="min-w-48 flex-1 rounded border border-slate-300 px-2 py-1 text-sm"
                    />
                    {ACTIONS.map((action) => (
                      <button
                        key={action.value}
                        onClick={() => onResolve(report.id, action.value)}
                        className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50"
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

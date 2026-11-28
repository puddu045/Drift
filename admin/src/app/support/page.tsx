'use client';

import { useEffect, useState } from 'react';

import { ApiError } from '@/lib/api';
import {
  AdminReport,
  assignReport,
  AssignableAdmin,
  getMessageEvidence,
  listAssignableAdmins,
  listReports,
  ModerationActionType,
  resolveReport,
} from '@/lib/admin-api';

const STATUS_TABS: { value: 'open' | 'resolved' | 'dismissed'; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'dismissed', label: 'Dismissed' },
];

const ACTIONS: { value: ModerationActionType; label: string }[] = [
  { value: 'dismissed', label: 'Dismiss' },
  { value: 'warning', label: 'Warn' },
  { value: 'content_removed', label: 'Remove message' },
  { value: 'suspended', label: 'Suspend user' },
  { value: 'banned', label: 'Ban user' },
];

function describeError(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

/**
 * Support is the Reports data filtered to reported chats/messages, shown as
 * assignable tickets — not a separate ticket system (see commit history:
 * reusing Reports + assignment was the deliberate choice over building a
 * second, parallel model).
 */
export default function SupportPage() {
  const [status, setStatus] = useState<'open' | 'resolved' | 'dismissed'>('open');
  const [tickets, setTickets] = useState<AdminReport[]>([]);
  const [admins, setAdmins] = useState<AssignableAdmin[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [evidenceReasons, setEvidenceReasons] = useState<Record<string, string>>({});
  const [evidence, setEvidence] = useState<Record<string, { text: string } | 'loading' | 'error'>>({});
  const [assigning, setAssigning] = useState<string | null>(null);

  useEffect(() => {
    listAssignableAdmins()
      .then(setAdmins)
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listReports({ status, targetType: 'message' })
      .then((result) => {
        if (!cancelled) setTickets(result.reports);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describeError(err, 'Could not load support tickets.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [status]);

  const adminLabel = (adminId: string) => {
    const admin = admins.find((a) => a.id === adminId);
    return admin?.displayName ?? admin?.email ?? adminId;
  };

  const onAssign = async (reportId: string, adminId: string | null) => {
    setAssigning(reportId);
    setError(null);
    try {
      const updated = await assignReport(reportId, adminId);
      setTickets((prev) => prev.map((t) => (t.id === reportId ? { ...t, assignedAdminId: updated.assignedAdminId } : t)));
    } catch (err) {
      setError(describeError(err, 'Could not assign that ticket.'));
    } finally {
      setAssigning(null);
    }
  };

  const onResolve = async (reportId: string, action: ModerationActionType) => {
    await resolveReport(reportId, action, notes[reportId]?.trim() || undefined);
    setTickets((prev) => prev.filter((t) => t.id !== reportId));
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
      <h1 className="mb-2 text-xl font-semibold text-slate-900">Support</h1>
      <p className="mb-6 text-sm text-slate-500">
        Reported chats, shown as tickets. Viewing a message still requires a stated investigation reason and is
        audit-logged — see Reports & Safety for every other report type.
      </p>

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
      ) : tickets.length === 0 ? (
        <p className="text-slate-500">No {status} support tickets.</p>
      ) : (
        <div className="space-y-4">
          {tickets.map((ticket) => (
            <div key={ticket.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs text-slate-500">
                  Chat {ticket.message?.deletedAt && '(already removed)'} — reported for: {ticket.reason}
                </p>
                <div className="flex items-center gap-2">
                  <select
                    value={ticket.assignedAdminId ?? ''}
                    disabled={assigning === ticket.id}
                    onChange={(e) => onAssign(ticket.id, e.target.value || null)}
                    className="rounded border border-slate-300 px-2 py-1 text-xs"
                  >
                    <option value="">Unassigned</option>
                    {admins.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.displayName ?? a.email ?? a.id}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {ticket.assignedAdminId && (
                <p className="mb-2 text-xs text-slate-500">
                  Assigned to <span className="font-medium text-slate-700">{adminLabel(ticket.assignedAdminId)}</span>
                </p>
              )}

              <div className="text-sm">
                {evidence[ticket.id] && evidence[ticket.id] !== 'loading' && evidence[ticket.id] !== 'error' ? (
                  <p>{(evidence[ticket.id] as { text: string }).text}</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      placeholder="Investigation reason (required, min 10 chars)"
                      value={evidenceReasons[ticket.id] ?? ''}
                      onChange={(e) => setEvidenceReasons((prev) => ({ ...prev, [ticket.id]: e.target.value }))}
                      className="min-w-64 flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
                    />
                    <button
                      onClick={() => onViewEvidence(ticket.id)}
                      disabled={(evidenceReasons[ticket.id]?.trim().length ?? 0) < 10}
                      className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-50"
                    >
                      View chat (logged)
                    </button>
                    {evidence[ticket.id] === 'loading' && <span className="text-slate-500">Loading…</span>}
                    {evidence[ticket.id] === 'error' && <span className="text-red-600">Could not load.</span>}
                  </div>
                )}
              </div>

              {status === 'open' && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    placeholder="Notes (optional)"
                    value={notes[ticket.id] ?? ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [ticket.id]: e.target.value }))}
                    className="min-w-48 flex-1 rounded border border-slate-300 px-2 py-1 text-sm"
                  />
                  {ACTIONS.map((action) => (
                    <button
                      key={action.value}
                      onClick={() => onResolve(ticket.id, action.value)}
                      className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50"
                    >
                      {action.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

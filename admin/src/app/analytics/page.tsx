'use client';

import { useEffect, useState } from 'react';

import { ApiError } from '@/lib/api';
import { AnalyticsStats, getAnalytics } from '@/lib/admin-api';

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="text-2xl font-semibold text-slate-900">{value}</p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-6">
      <h2 className="mb-3 text-sm font-medium tracking-wide text-slate-500 uppercase">{title}</h2>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">{children}</div>
    </div>
  );
}

export default function AnalyticsPage() {
  const [stats, setStats] = useState<AnalyticsStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getAnalytics()
      .then(setStats)
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : 'Could not load analytics.'));
  }, []);

  return (
    <div>
      <h1 className="mb-6 text-xl font-semibold text-slate-900">Analytics</h1>
      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}
      {!stats ? (
        <p className="text-slate-500">{error ? '' : 'Loading…'}</p>
      ) : (
        <>
          <Section title="Users">
            <Stat label="Total" value={stats.users.total} />
            <Stat label="Active" value={stats.users.active} />
            <Stat label="Suspended" value={stats.users.suspended} />
            <Stat label="Banned" value={stats.users.banned} />
            <Stat label="New (7d)" value={stats.users.new7d} />
            <Stat label="New (30d)" value={stats.users.new30d} />
          </Section>

          <Section title="Content & engagement">
            <Stat label="Live thoughts" value={stats.content.totalThoughts} />
            <Stat label="New thoughts (7d)" value={stats.content.new7d} />
            <Stat label="New thoughts (30d)" value={stats.content.new30d} />
            <Stat label="Messages sent (7d)" value={stats.content.messages7d} />
            <Stat label="Active connections" value={stats.connections.active} />
          </Section>

          <Section title="Reports">
            <Stat label="New (7d)" value={stats.reports.new7d} />
            {Object.entries(stats.reports.byStatus).map(([status, count]) => (
              <Stat key={status} label={`Status: ${status}`} value={count} />
            ))}
            {Object.entries(stats.reports.byTargetType).map(([type, count]) => (
              <Stat key={type} label={`Type: ${type}`} value={count} />
            ))}
          </Section>

          <Section title="Moderation & translation">
            <Stat label="Admin actions (7d)" value={stats.moderation.adminActions7d} />
            <Stat
              label="Translation usage this month"
              value={`${stats.translation.charactersThisMonth.toLocaleString()} / ${stats.translation.monthlyLimit.toLocaleString()}`}
            />
          </Section>
        </>
      )}
    </div>
  );
}

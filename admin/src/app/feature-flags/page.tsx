'use client';

import { FormEvent, useEffect, useState } from 'react';

import { ApiError } from '@/lib/api';
import { deleteFeatureFlag, FeatureFlag, listFeatureFlags, setFeatureFlag } from '@/lib/admin-api';

// The only keys the app actually reads (api/src/feature-flags/feature-flags.service.ts,
// FEATURE_FLAG_KEYS) — any other key can still be created here, but won't do
// anything. Kept in sync by hand; shown as quick-add buttons so a typo
// doesn't silently create a no-op flag.
const KNOWN_FLAG_KEYS = [
  'registration_disabled',
  'posting_disabled',
  'universe_disabled',
  'destiny_disabled',
  'connections_disabled',
  'messaging_disabled',
  'anonymous_posting_disabled',
  'uploads_disabled',
  'external_links_disabled',
  'translation_disabled',
  'maintenance_mode',
];

export default function FeatureFlagsPage() {
  const [flags, setFlags] = useState<FeatureFlag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newKey, setNewKey] = useState('');

  useEffect(() => {
    let cancelled = false;
    listFeatureFlags()
      .then((result) => {
        if (!cancelled) setFlags(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Could not load feature flags.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const onToggle = async (key: string, enabled: boolean) => {
    const updated = await setFeatureFlag(key, enabled);
    setFlags((prev) => prev.map((f) => (f.key === key ? updated : f)));
  };

  const onCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newKey.trim()) return;
    const created = await setFeatureFlag(newKey.trim(), false);
    setFlags((prev) => [...prev, created].sort((a, b) => a.key.localeCompare(b.key)));
    setNewKey('');
  };

  const onDelete = async (key: string) => {
    await deleteFeatureFlag(key);
    setFlags((prev) => prev.filter((f) => f.key !== key));
  };

  return (
    <div>
      <h1 className="mb-6 text-xl font-semibold text-slate-900">Feature Flags</h1>

      <div className="mb-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <p className="mb-2 text-sm text-slate-500">
          Known keys the app actually reads — click to add one, already-added keys are hidden below:
        </p>
        <div className="flex flex-wrap gap-2">
          {KNOWN_FLAG_KEYS.filter((key) => !flags.some((f) => f.key === key)).map((key) => (
            <button
              key={key}
              onClick={async () => {
                const created = await setFeatureFlag(key, false);
                setFlags((prev) => [...prev, created].sort((a, b) => a.key.localeCompare(b.key)));
              }}
              className="rounded border border-slate-300 px-2 py-1 font-mono text-xs hover:bg-slate-50"
            >
              + {key}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <form onSubmit={onCreate} className="mb-6 flex gap-2">
          <input
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            placeholder="other_flag_key"
            className="w-64 rounded border border-slate-300 px-3 py-2"
          />
          <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">
            Create
          </button>
        </form>

        {error && <p className="mb-4 text-sm text-red-600">{error}</p>}
        {loading ? (
          <p className="text-slate-500">Loading…</p>
        ) : (
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2">Key</th>
                <th className="py-2">Enabled</th>
                <th className="py-2">Updated</th>
                <th className="py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {flags.map((flag) => (
                <tr key={flag.key} className="border-b border-slate-100">
                  <td className="py-2 font-mono text-xs">{flag.key}</td>
                  <td className="py-2">
                    <input
                      type="checkbox"
                      checked={flag.enabled}
                      onChange={(e) => onToggle(flag.key, e.target.checked)}
                    />
                  </td>
                  <td className="py-2">{new Date(flag.updatedAt).toLocaleString()}</td>
                  <td className="py-2">
                    <button
                      onClick={() => onDelete(flag.key)}
                      className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {flags.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-500">
                    No feature flags yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

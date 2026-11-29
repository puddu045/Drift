'use client';

import { FormEvent, useEffect, useState } from 'react';

import { ApiError } from '@/lib/api';
import {
  AdminRole,
  AdminRoleUser,
  changeAdminRole,
  createAdminAccount,
  grantAdminAccess,
  listAdminRoles,
  revokeAdminAccess,
  searchAdminCandidates,
} from '@/lib/admin-api';

const ROLE_OPTIONS: { value: AdminRole; label: string }[] = [
  { value: 'super_admin', label: 'SUPER_ADMIN' },
  { value: 'moderator', label: 'MODERATOR' },
  { value: 'support', label: 'SUPPORT' },
  { value: 'security_admin', label: 'SECURITY_ADMIN' },
  { value: 'readonly_admin', label: 'READONLY_ADMIN' },
];

function describeError(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

export default function AdminRolesPage() {
  const [admins, setAdmins] = useState<AdminRoleUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<AdminRole>('moderator');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchRole, setSearchRole] = useState<AdminRole>('moderator');
  const [candidates, setCandidates] = useState<AdminRoleUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const load = () => {
    listAdminRoles()
      .then(setAdmins)
      .catch((err: unknown) => setError(describeError(err, 'Could not load admins.')))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const onChangeRole = async (userId: string, adminRole: AdminRole) => {
    setBusyId(userId);
    setError(null);
    try {
      const updated = await changeAdminRole(userId, adminRole);
      setAdmins((prev) => prev.map((a) => (a.id === userId ? { ...a, ...updated } : a)));
    } catch (err) {
      setError(describeError(err, 'Could not change that role.'));
    } finally {
      setBusyId(null);
    }
  };

  const onRevoke = async (userId: string) => {
    if (!confirm('Revoke admin access for this account? They will become an ordinary user.')) return;
    setBusyId(userId);
    setError(null);
    try {
      await revokeAdminAccess(userId);
      setAdmins((prev) => prev.filter((a) => a.id !== userId));
    } catch (err) {
      setError(describeError(err, 'Could not revoke access.'));
    } finally {
      setBusyId(null);
    }
  };

  const onCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      await createAdminAccount(newEmail.trim(), newPassword, newRole);
      setNewEmail('');
      setNewPassword('');
      load();
    } catch (err) {
      setCreateError(describeError(err, 'Could not create the account.'));
    } finally {
      setCreating(false);
    }
  };

  const onSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      setCandidates(await searchAdminCandidates(searchQuery.trim()));
    } catch (err) {
      setSearchError(describeError(err, 'Search failed.'));
    } finally {
      setSearching(false);
    }
  };

  const onGrant = async (userId: string) => {
    setBusyId(userId);
    setError(null);
    try {
      await grantAdminAccess(userId, searchRole);
      setCandidates((prev) => prev.filter((c) => c.id !== userId));
      load();
    } catch (err) {
      setError(describeError(err, 'Could not grant admin access.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <h1 className="mb-2 text-xl font-semibold text-slate-900">Admin Roles</h1>
      <p className="mb-6 text-sm text-slate-500">
        Super Admin has full access. Moderator covers users, reports, and support tickets. Security Administrator
        covers audit logs, message evidence, and feature flags. Customer Support and Read-only Administrator can view
        but not act. Only a Super Admin can change roles.
      </p>

      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}

      <div className="mb-6 space-y-3">
        {loading ? (
          <p className="text-slate-500">Loading…</p>
        ) : (
          admins.map((admin) => (
            <div
              key={admin.id}
              className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div>
                <p className="font-medium text-slate-900">{admin.email ?? admin.displayName ?? 'Administrator'}</p>
                <p className="text-sm text-slate-500">{admin.displayName ?? admin.email}</p>
              </div>
              <div className="flex items-center gap-3">
                <select
                  value={admin.adminRole ?? 'super_admin'}
                  disabled={busyId === admin.id}
                  onChange={(e) => onChangeRole(admin.id, e.target.value as AdminRole)}
                  className="rounded border border-slate-300 px-2 py-1 text-sm"
                >
                  {ROLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => onRevoke(admin.id)}
                  disabled={busyId === admin.id}
                  className="text-sm text-red-600 hover:underline disabled:opacity-50"
                >
                  Revoke
                </button>
              </div>
            </div>
          ))
        )}
        {!loading && admins.length === 0 && <p className="text-slate-500">No admins found.</p>}
      </div>

      <div className="mb-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="font-medium text-slate-900">Create admin account</h2>
        <p className="mb-3 text-sm text-slate-500">
          For someone who doesn&rsquo;t have a Drift account yet — creates it pre-confirmed, already an admin.
        </p>
        <form onSubmit={onCreate} className="flex flex-wrap gap-2">
          <input
            type="email"
            required
            placeholder="admin@example.com"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            className="min-w-64 flex-1 rounded border border-slate-300 px-3 py-2"
          />
          <input
            type="password"
            required
            minLength={8}
            placeholder="Password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="min-w-48 flex-1 rounded border border-slate-300 px-3 py-2"
          />
          <select
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as AdminRole)}
            className="rounded border border-slate-300 px-2 py-2 text-sm"
          >
            {ROLE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={creating}
            className="rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50"
          >
            Create account
          </button>
        </form>
        {createError && <p className="mt-2 text-sm text-red-600">{createError}</p>}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="font-medium text-slate-900">Grant admin access</h2>
        <p className="mb-3 text-sm text-slate-500">For someone who already has a Drift account — search and promote them.</p>
        <form onSubmit={onSearch} className="flex gap-2">
          <input
            placeholder="Search a user by email..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="min-w-64 flex-1 rounded border border-slate-300 px-3 py-2"
          />
          <select
            value={searchRole}
            onChange={(e) => setSearchRole(e.target.value as AdminRole)}
            className="rounded border border-slate-300 px-2 py-2 text-sm"
          >
            {ROLE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <button type="submit" disabled={searching} className="rounded border border-slate-300 px-4 py-2 disabled:opacity-50">
            Search
          </button>
        </form>
        {searchError && <p className="mt-2 text-sm text-red-600">{searchError}</p>}

        {candidates.length > 0 && (
          <div className="mt-4 space-y-2">
            {candidates.map((c) => (
              <div key={c.id} className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
                <div>
                  <p className="text-sm font-medium text-slate-900">{c.email ?? c.displayName ?? 'Account'}</p>
                  {c.displayName && <p className="text-xs text-slate-500">{c.displayName}</p>}
                </div>
                <button
                  onClick={() => onGrant(c.id)}
                  disabled={busyId === c.id}
                  className="rounded border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50 disabled:opacity-50"
                >
                  Grant as {searchRole.toUpperCase()}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

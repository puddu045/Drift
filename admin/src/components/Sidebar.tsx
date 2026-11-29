'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { supabase } from '@/lib/supabase';

const LINKS = [
  { href: '/', label: 'Overview' },
  { href: '/users', label: 'Users' },
  { href: '/reports', label: 'Reports & Safety' },
  { href: '/support', label: 'Support' },
  { href: '/destiny', label: 'Destiny' },
  { href: '/analytics', label: 'Analytics' },
  { href: '/feature-flags', label: 'Feature Flags' },
  { href: '/audit-log', label: 'Audit Log' },
  { href: '/admin-roles', label: 'Admin Roles' },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="flex h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white px-4 py-6">
      <span className="mb-8 px-2 text-lg font-semibold text-slate-900">Unwritten Admin</span>
      <nav className="flex flex-1 flex-col gap-1">
        {LINKS.map((link) => {
          const active = pathname === link.href;
          return (
            <Link
              key={link.href}
              href={link.href}
              className={`rounded-lg px-3 py-2 text-sm ${
                active ? 'bg-slate-900 font-medium text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {link.label}
            </Link>
          );
        })}
      </nav>
      <button
        onClick={() => supabase.auth.signOut()}
        className="rounded-lg px-3 py-2 text-left text-sm text-slate-500 hover:bg-slate-100 hover:text-slate-800"
      >
        Sign out
      </button>
    </aside>
  );
}

import { api } from './api';

export type AdminUser = {
  id: string;
  status: 'active' | 'suspended' | 'banned' | 'deleted';
  createdAt: string;
  profile: { displayName: string } | null;
};

export function listUsers(params: { search?: string; cursor?: string }) {
  return api.get<{ users: AdminUser[]; nextCursor: string | null }>('/admin/users', {
    search: params.search,
    cursor: params.cursor,
  });
}

export function setUserStatus(userId: string, status: 'active' | 'suspended' | 'banned') {
  return api.patch<AdminUser>(`/admin/users/${userId}/status`, { status });
}

export type AdminReport = {
  id: string;
  reporterId: string;
  targetType: 'thought' | 'reply' | 'message' | 'profile' | 'underage_suspected' | 'destiny_answer';
  thoughtId: string | null;
  replyId: string | null;
  messageId: string | null;
  reportedUserId: string | null;
  reportedUserName?: string | null;
  reason: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  assignedAdminId: string | null;
  createdAt: string;
  thought: { id: string; text: string; authorId: string; deletedAt: string | null } | null;
  reply: { id: string; text: string; authorId: string; deletedAt: string | null } | null;
  // Private message content is deliberately NOT included here — see
  // getMessageEvidence() below, which requires a stated reason and is
  // audit-logged on every call.
  message: { id: string; deletedAt: string | null } | null;
};

export function listReports(params: { status?: string; targetType?: string; cursor?: string }) {
  return api.get<{ reports: AdminReport[]; nextCursor: string | null }>('/admin/reports', {
    status: params.status,
    targetType: params.targetType,
    cursor: params.cursor,
  });
}

export type ModerationActionType = 'content_removed' | 'warning' | 'suspended' | 'banned' | 'dismissed';

export function resolveReport(reportId: string, action: ModerationActionType, notes?: string) {
  return api.post<void>(`/admin/reports/${reportId}/resolve`, { action, notes });
}

export function getMessageEvidence(reportId: string, reason: string) {
  return api.post<{ id: string; text: string; senderId: string; deletedAt: string | null }>(
    `/admin/reports/${reportId}/message-evidence`,
    { reason },
  );
}

export function assignReport(reportId: string, adminId: string | null) {
  return api.patch<AdminReport>(`/admin/reports/${reportId}/assign`, { adminId });
}

export type AssignableAdmin = { id: string; email: string | null; displayName: string | null };

/** Unlike listAdminRoles() below, this is available to anyone who can
 * resolve reports (not just Super Admin) — it's just "who can this be
 * assigned to", not admin role management. */
export function listAssignableAdmins() {
  return api.get<AssignableAdmin[]>('/admin/reports/assignable-admins');
}

export type AuditLogEntry = {
  id: string;
  actorId: string;
  actorName?: string | null;
  targetName?: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: unknown;
  createdAt: string;
};

export function listAuditLog(params: { cursor?: string }) {
  return api.get<{ entries: AuditLogEntry[]; nextCursor: string | null }>('/admin/audit-log', {
    cursor: params.cursor,
  });
}

export type FeatureFlag = { key: string; enabled: boolean; payload: unknown; updatedAt: string };

export function listFeatureFlags() {
  return api.get<FeatureFlag[]>('/admin/feature-flags');
}

export function setFeatureFlag(key: string, enabled: boolean) {
  return api.put<FeatureFlag>(`/admin/feature-flags/${key}`, { enabled });
}

export function deleteFeatureFlag(key: string) {
  return api.delete<void>(`/admin/feature-flags/${key}`);
}

export type DashboardStats = {
  totalUsers: number;
  suspendedOrBannedUsers: number;
  totalThoughts: number;
  openReports: number;
  totalReports: number;
};

export function getDashboardStats() {
  return api.get<DashboardStats>('/admin/dashboard');
}

export type AdminRole = 'super_admin' | 'moderator' | 'support' | 'security_admin' | 'readonly_admin';

export type AdminRoleUser = {
  id: string;
  email: string | null;
  role: 'user' | 'admin';
  adminRole: AdminRole | null;
  displayName: string | null;
};

export function listAdminRoles() {
  return api.get<AdminRoleUser[]>('/admin/admin-roles');
}

export function searchAdminCandidates(query: string) {
  return api.get<AdminRoleUser[]>('/admin/admin-roles/search', { query });
}

export function createAdminAccount(email: string, password: string, adminRole: AdminRole) {
  return api.post<AdminRoleUser>('/admin/admin-roles', { email, password, adminRole });
}

export function grantAdminAccess(userId: string, adminRole: AdminRole) {
  return api.post<AdminRoleUser>(`/admin/admin-roles/${userId}/grant`, { adminRole });
}

export function changeAdminRole(userId: string, adminRole: AdminRole) {
  return api.patch<AdminRoleUser>(`/admin/admin-roles/${userId}`, { adminRole });
}

export function revokeAdminAccess(userId: string) {
  return api.delete<AdminRoleUser>(`/admin/admin-roles/${userId}`);
}

export type AnalyticsStats = {
  users: { total: number; active: number; suspended: number; banned: number; new7d: number; new30d: number };
  content: { totalThoughts: number; new7d: number; new30d: number; messages7d: number };
  connections: { active: number };
  reports: { byStatus: Record<string, number>; byTargetType: Record<string, number>; new7d: number };
  moderation: { adminActions7d: number };
  translation: { charactersThisMonth: number; monthlyLimit: number };
};

export function getAnalytics() {
  return api.get<AnalyticsStats>('/admin/analytics');
}

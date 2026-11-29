import { z } from 'zod';

import { ADMIN_ROLES } from '../auth/current-user.js';

export const idParamSchema = z.uuid();

export const adminRoleSchema = z.enum(ADMIN_ROLES);

export const createAdminAccountSchema = z.object({
  email: z.email(),
  password: z.string().min(8).max(200),
  adminRole: adminRoleSchema,
});
export type CreateAdminAccount = z.infer<typeof createAdminAccountSchema>;

export const setAdminRoleSchema = z.object({ adminRole: adminRoleSchema });
export type SetAdminRole = z.infer<typeof setAdminRoleSchema>;

export const searchAdminCandidatesQuerySchema = z.object({
  query: z.string().trim().min(1).max(200),
});
export type SearchAdminCandidatesQuery = z.infer<typeof searchAdminCandidatesQuerySchema>;

export const adminUserStatusSchema = z.enum(['active', 'suspended', 'banned']);
export const setUserStatusSchema = z.object({ status: adminUserStatusSchema });
export type SetUserStatus = z.infer<typeof setUserStatusSchema>;

export const listUsersQuerySchema = z.object({
  search: z.string().trim().min(1).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

export const moderationActionTypeSchema = z.enum([
  'content_removed',
  'warning',
  'suspended',
  'banned',
  'dismissed',
]);

export const resolveReportSchema = z.object({
  action: moderationActionTypeSchema,
  notes: z.string().trim().max(1000).optional(),
});
export type ResolveReport = z.infer<typeof resolveReportSchema>;

export const reportStatusSchema = z.enum(['open', 'reviewing', 'resolved', 'dismissed']);
export const reportTargetTypeFilterSchema = z.enum(['thought', 'reply', 'profile', 'message', 'underage_suspected', 'destiny_answer']);
export const listReportsQuerySchema = z.object({
  status: reportStatusSchema.optional(),
  // Lets the admin portal surface a dedicated age-investigation queue
  // (targetType=underage_suspected) instead of it being buried among every
  // other report type.
  targetType: reportTargetTypeFilterSchema.optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});
export type ListReportsQuery = z.infer<typeof listReportsQuerySchema>;

export const listAuditLogQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});
export type ListAuditLogQuery = z.infer<typeof listAuditLogQuerySchema>;

export const viewMessageEvidenceSchema = z.object({
  reason: z.string().trim().min(10).max(500),
});
export type ViewMessageEvidence = z.infer<typeof viewMessageEvidenceSchema>;

// null unassigns the report — a single endpoint handles both directions.
export const assignReportSchema = z.object({ adminId: z.uuid().nullable() });
export type AssignReport = z.infer<typeof assignReportSchema>;

export const featureFlagKeyParamSchema = z.string().trim().min(1).max(100);

export const setFeatureFlagSchema = z.object({
  enabled: z.boolean(),
  payload: z.json().optional(),
});
export type SetFeatureFlag = z.infer<typeof setFeatureFlagSchema>;

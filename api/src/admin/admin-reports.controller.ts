import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';

import type { AuthenticatedUser } from '../auth/current-user.js';
import { AdminPolicy } from './admin.policy.js';
import type { AssignReport, ListReportsQuery, ResolveReport, ViewMessageEvidence } from './admin.schemas.js';
import {
  assignReportSchema,
  idParamSchema,
  listReportsQuerySchema,
  resolveReportSchema,
  viewMessageEvidenceSchema,
} from './admin.schemas.js';
import { AdminReportsService } from './admin-reports.service.js';

@Controller('admin/reports')
@UseGuards(AuthorizationGuard)
export class AdminReportsController {
  constructor(private readonly reports: AdminReportsService) {}

  @Get()
  @Can(AdminPolicy, 'viewReports')
  list(@Query({ schema: listReportsQuerySchema }) query: ListReportsQuery) {
    return this.reports.list(query);
  }

  @Get('assignable-admins')
  @Can(AdminPolicy, 'resolveReports')
  listAssignableAdmins() {
    return this.reports.listAssignableAdmins();
  }

  @Post(':reportId/resolve')
  @HttpCode(200)
  @Can(AdminPolicy, 'resolveReports')
  resolve(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('reportId', { schema: idParamSchema }) reportId: string,
    @Body({ schema: resolveReportSchema }) body: ResolveReport,
  ) {
    return this.reports.resolve(admin.id, reportId, body);
  }

  @Post(':reportId/message-evidence')
  @HttpCode(200)
  @Can(AdminPolicy, 'viewMessageEvidence')
  getMessageEvidence(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('reportId', { schema: idParamSchema }) reportId: string,
    @Body({ schema: viewMessageEvidenceSchema }) body: ViewMessageEvidence,
  ) {
    return this.reports.getMessageEvidence(admin.id, reportId, body);
  }

  @Patch(':reportId/assign')
  @Can(AdminPolicy, 'resolveReports')
  assign(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('reportId', { schema: idParamSchema }) reportId: string,
    @Body({ schema: assignReportSchema }) body: AssignReport,
  ) {
    return this.reports.assign(admin.id, reportId, body);
  }
}

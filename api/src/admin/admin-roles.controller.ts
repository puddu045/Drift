import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';

import type { AuthenticatedUser } from '../auth/current-user.js';
import { AdminPolicy } from './admin.policy.js';
import type { CreateAdminAccount, SearchAdminCandidatesQuery, SetAdminRole } from './admin.schemas.js';
import {
  createAdminAccountSchema,
  idParamSchema,
  searchAdminCandidatesQuerySchema,
  setAdminRoleSchema,
} from './admin.schemas.js';
import { AdminRolesService } from './admin-roles.service.js';

@Controller('admin/admin-roles')
@UseGuards(AuthorizationGuard)
@Can(AdminPolicy, 'manageAdminRoles')
export class AdminRolesController {
  constructor(private readonly adminRoles: AdminRolesService) {}

  @Get()
  list() {
    return this.adminRoles.list();
  }

  @Get('search')
  search(@Query({ schema: searchAdminCandidatesQuerySchema }) query: SearchAdminCandidatesQuery) {
    return this.adminRoles.searchCandidates(query.query);
  }

  @Post()
  createAccount(
    @CurrentUser() admin: AuthenticatedUser,
    @Body({ schema: createAdminAccountSchema }) body: CreateAdminAccount,
  ) {
    return this.adminRoles.createAccount(admin.id, body);
  }

  @Post(':userId/grant')
  @HttpCode(200)
  grant(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', { schema: idParamSchema }) userId: string,
    @Body({ schema: setAdminRoleSchema }) body: SetAdminRole,
  ) {
    return this.adminRoles.grant(admin.id, userId, body);
  }

  @Patch(':userId')
  changeRole(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', { schema: idParamSchema }) userId: string,
    @Body({ schema: setAdminRoleSchema }) body: SetAdminRole,
  ) {
    return this.adminRoles.changeRole(admin.id, userId, body);
  }

  @Delete(':userId')
  @HttpCode(200)
  revoke(@CurrentUser() admin: AuthenticatedUser, @Param('userId', { schema: idParamSchema }) userId: string) {
    return this.adminRoles.revoke(admin.id, userId);
  }
}

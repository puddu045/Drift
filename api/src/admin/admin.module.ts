import { DestinyModule } from '../destiny/destiny.module.js';
import { AdminDestinyController } from './admin-destiny.controller.js';
import { AdminDestinyService } from './admin-destiny.service.js';
import { Module } from '@nestjs/common';
import { AuthorizationModule } from '@nestjs/authorization';

import { AdminAnalyticsController } from './admin-analytics.controller.js';
import { AdminAnalyticsService } from './admin-analytics.service.js';
import { AdminAuditLogController } from './admin-audit-log.controller.js';
import { AdminAuditLogService } from './admin-audit-log.service.js';
import { AdminDashboardController } from './admin-dashboard.controller.js';
import { AdminDashboardService } from './admin-dashboard.service.js';
import { AdminFeatureFlagsController } from './admin-feature-flags.controller.js';
import { AdminFeatureFlagsService } from './admin-feature-flags.service.js';
import { AdminReportsController } from './admin-reports.controller.js';
import { AdminReportsService } from './admin-reports.service.js';
import { AdminRolesController } from './admin-roles.controller.js';
import { AdminRolesService } from './admin-roles.service.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminUsersService } from './admin-users.service.js';
import { AdminPolicy } from './admin.policy.js';
import { SupabaseAdminService } from './supabase-admin.service.js';

// `globalGuard: false` is deliberate: this is the ONLY module that imports
// AuthorizationModule, and importing it with its default global guard would
// start denying every route in the entire app that lacks @Can()/@Can.Anyone()
// — dozens of existing, already-shipped endpoints. Scoping it to
// @UseGuards(AuthorizationGuard) on just the admin controllers above keeps
// every other route's behavior untouched.
@Module({
  imports: [DestinyModule, AuthorizationModule.forRoot({ globalGuard: false })],
  controllers: [
    AdminDestinyController,
    AdminUsersController,
    AdminReportsController,
    AdminAuditLogController,
    AdminFeatureFlagsController,
    AdminDashboardController,
    AdminRolesController,
    AdminAnalyticsController,
  ],
  providers: [
    AdminDestinyService,
    AdminPolicy,
    AdminUsersService,
    AdminReportsService,
    AdminAuditLogService,
    AdminFeatureFlagsService,
    AdminDashboardService,
    AdminRolesService,
    SupabaseAdminService,
    AdminAnalyticsService,
  ],
})
export class AdminModule {}

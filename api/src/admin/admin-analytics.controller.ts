import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthorizationGuard, Can } from '@nestjs/authorization';

import { AdminPolicy } from './admin.policy.js';
import { AdminAnalyticsService } from './admin-analytics.service.js';

@Controller('admin/analytics')
@UseGuards(AuthorizationGuard)
export class AdminAnalyticsController {
  constructor(private readonly analytics: AdminAnalyticsService) {}

  @Get()
  @Can(AdminPolicy, 'viewDashboard')
  stats() {
    return this.analytics.stats();
  }
}

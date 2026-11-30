import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { z } from 'zod';
import type { AuthenticatedUser } from '../auth/current-user.js';
import { AdminPolicy } from './admin.policy.js';
import { AdminDestinyService } from './admin-destiny.service.js';

const question = z.object({
  text: z.string().trim().min(8).max(300),
  category: z.string().trim().min(1).max(60),
  enabled: z.boolean(),
});
const category = z.string().trim().min(1).max(60);
const renameCategory = z.object({ from: category, to: category });
const schedule = z.object({
  day: z.iso.date().transform((value) => new Date(value)),
  questionId: z.uuid().nullable(),
});
const settings = z.object({
  enabled: z.boolean(),
  semantic: z.boolean().optional(),
  budget: z.number().int().min(0).max(10000).optional(),
  minutes: z
    .array(z.number().int().min(1).max(10079))
    .length(3)
    .refine((v) => v.every((n, i) => !i || n > v[i - 1]))
    .optional(),
  thresholds: z
    .array(z.number().min(0.01).max(1))
    .length(4)
    .refine((v) => v.every((n, i) => !i || n <= v[i - 1]))
    .optional(),
  expiryDays: z.number().int().min(1).max(7),
});

@Controller('admin/destiny')
@UseGuards(AuthorizationGuard)
export class AdminDestinyController {
  constructor(private readonly destiny: AdminDestinyService) {}

  @Get()
  @Can(AdminPolicy, 'viewFeatureFlags')
  overview() {
    return this.destiny.overview();
  }

  @Post('questions')
  @Can(AdminPolicy, 'manageFeatureFlags')
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body({ schema: question }) body: z.output<typeof question>,
  ) {
    return this.destiny.saveQuestion(actor.id, body);
  }

  @Post('test-round')
  @Can(AdminPolicy, 'manageFeatureFlags')
  startTestRound(
    @CurrentUser() actor: AuthenticatedUser,
    @Body({ schema: z.object({ userIds: z.array(z.uuid()).min(1).max(50), questionId: z.uuid() }) })
    body: { userIds: string[]; questionId: string },
  ) {
    return this.destiny.startTestRound(actor.id, [...new Set(body.userIds)], body.questionId);
  }

  @Patch('questions/:id')
  @Can(AdminPolicy, 'manageFeatureFlags')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: question }) body: z.output<typeof question>,
  ) {
    return this.destiny.saveQuestion(actor.id, body, id);
  }

  @Patch('categories')
  @Can(AdminPolicy, 'manageFeatureFlags')
  renameCategory(
    @CurrentUser() actor: AuthenticatedUser,
    @Body({ schema: renameCategory }) body: z.output<typeof renameCategory>,
  ) {
    return this.destiny.renameCategory(actor.id, body.from, body.to);
  }

  @Post('schedule')
  @Can(AdminPolicy, 'manageFeatureFlags')
  schedule(
    @CurrentUser() actor: AuthenticatedUser,
    @Body({ schema: schedule }) body: z.output<typeof schedule>,
  ) {
    return this.destiny.schedule(actor.id, body.day, body.questionId);
  }

  @Patch('settings')
  @Can(AdminPolicy, 'manageFeatureFlags')
  settings(
    @CurrentUser() actor: AuthenticatedUser,
    @Body({ schema: settings }) body: z.output<typeof settings>,
  ) {
    return this.destiny.settings(actor.id, body);
  }
}

import {
  Headers,
  UnauthorizedException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Public, CurrentUser } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import type { AuthenticatedUser } from '../auth/current-user.js';
import { DestinyWorker } from './destiny.worker.js';
import { DestinyService } from './destiny.service.js';

const date = z.iso.date().transform((value) => new Date(value));
const submitSchema = z.object({
  mode: z.enum(['question', 'feeling']).optional(),
  day: date,
  previousQuestionId: z.uuid().optional(),
  answer: z.string().trim().min(1).max(250),
});
const decisionSchema = z.object({ connect: z.boolean() });
const reportSchema = z.object({ reason: z.string().trim().min(1).max(500) });
const translationSchema = z.object({
  previousQuestionId: z.uuid().optional(),
  field: z.enum(['question', 'own', 'stranger']),
  encounterId: z.uuid().optional(),
});

@Controller('destiny')
export class DestinyController {
  constructor(
    private readonly destiny: DestinyService,
    private readonly worker: DestinyWorker,
  ) {}

  @Public()
  @Post('recovery')
  async recover(@Headers('authorization') authorization?: string) {
    if (
      !process.env.CRON_SECRET ||
      authorization !== 'Bearer ' + process.env.CRON_SECRET
    )
      throw new UnauthorizedException();
    await this.worker.recover();
  }

  @Get('today')
  today(@CurrentUser() user: AuthenticatedUser) {
    return this.destiny.today(user.id);
  }

  @Get('history')
  history(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: z.object({ before: date.optional() }) })
    query: { before?: Date },
  ) {
    return this.destiny.history(user.id, query.before);
  }

  @Get('encounters/:id')
  encounter(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: z.uuid() }) id: string,
  ) {
    return this.destiny.encounter(user.id, id);
  }

  @Post('answers')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async submit(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: submitSchema }) body: z.output<typeof submitSchema>,
  ) {
    const result = await this.destiny.submit(
      user.id,
      body.day,
      body.answer,
      body.previousQuestionId,
      body.mode,
    );
    this.worker.wake();
    return result;
  }

  @Post('encounters/:id/decision')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async decide(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: decisionSchema }) body: z.output<typeof decisionSchema>,
  ) {
    const result = await this.destiny.decide(user.id, id, body.connect);
    this.worker.wake();
    return result;
  }

  @Post('encounters/:id/report')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  report(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: reportSchema }) body: z.output<typeof reportSchema>,
  ) {
    return this.destiny.report(user.id, id, body.reason);
  }

  @Post('translate')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  translate(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: translationSchema })
    body: z.output<typeof translationSchema>,
    @Query('confirmedTarget') confirmedTarget?: string,
  ) {
    return this.destiny.translate(user.id, { ...body, confirmedTarget });
  }
}

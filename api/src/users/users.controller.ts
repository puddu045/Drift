import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';

import type { AuthenticatedUser } from '../auth/current-user.js';
import type { ProfileSetup, SetInterests, UpdatePreferences, UpsertProfile } from './users.schemas.js';
import {
  profileSetupSchema,
  setInterestsSchema,
  updatePreferencesSchema,
  upsertProfileSchema,
  userIdParamSchema,
} from './users.schemas.js';
import { UsersService } from './users.service.js';

// Previous apps keep this value in edit state and call toLowerCase on it.
// A blank placeholder supports those builds without storing or requiring a handle.
function forProfileClient<T extends object>(profile: T, identity?: string) {
  return identity === 'name' ? profile : { ...profile, username: '' };
}

@Controller('profiles')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  async getOwnProfile(@CurrentUser() user: AuthenticatedUser, @Query('identity') identity?: string) {
    const profile = await this.users.getOwnProfile(user.id);
    if (!profile) throw new NotFoundException('Profile not set up yet');
    return forProfileClient(profile, identity);
  }

  @Post('me/setup')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  setupProfile(@CurrentUser() user: AuthenticatedUser, @Body({ schema: profileSetupSchema }) body: ProfileSetup) {
    return this.users.completeProfile(user.id, body);
  }

  @Get('me/stats')
  profileStats(@CurrentUser() user: AuthenticatedUser) {
    return this.users.profileStats(user.id);
  }

  @Patch('me')
  async upsertOwnProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: upsertProfileSchema }) body: UpsertProfile,
    @Query('identity') identity?: string,
  ) {
    return forProfileClient(await this.users.upsertProfile(user.id, body), identity);
  }

  @Patch('me/preferences')
  async updatePreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: updatePreferencesSchema }) body: UpdatePreferences,
  ) {
    return this.users.updatePreferences(user.id, body);
  }

  @Get('me/interests')
  async getMyInterests(@CurrentUser() user: AuthenticatedUser) {
    return this.users.getMyInterestIds(user.id);
  }

  @Put('me/interests')
  async setMyInterests(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: setInterestsSchema }) body: SetInterests,
  ) {
    return this.users.setMyInterests(user.id, body);
  }

  @Get('me/translation-usage')
  async getMyTranslationUsage(@CurrentUser() user: AuthenticatedUser) {
    return this.users.getTranslationUsage(user.id);
  }

  @Delete('me')
  @HttpCode(200)
  async deleteOwnAccount(@CurrentUser() user: AuthenticatedUser) {
    await this.users.deleteOwnAccount(user.id);
    return { status: 'deleted' };
  }

  @Get(':userId')
  async getPublicProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId', { schema: userIdParamSchema }) userId: string,
    @Query('identity') identity?: string,
  ) {
    return forProfileClient(await this.users.getPublicProfile(user.id, userId), identity);
  }

  @Get(':userId/thoughts')
  async getPublicThoughts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId', { schema: userIdParamSchema }) userId: string,
  ) {
    return this.users.listPublicThoughtsByAuthor(user.id, userId);
  }

  // Tighter than the app-wide default — each call hits the paid Google
  // Translate API and consumes the shared monthly character quota.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':userId/translate-bio')
  @HttpCode(200)
  async translateBio(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId', { schema: userIdParamSchema }) userId: string, @Query('confirmedTarget') confirmedTarget?: string) {
    return this.users.translateBio(user.id, userId, confirmedTarget);
  }
}

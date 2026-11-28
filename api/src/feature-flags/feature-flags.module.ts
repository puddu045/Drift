import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { FeatureFlagsService } from './feature-flags.service.js';
import { MaintenanceModeGuard } from './maintenance-mode.guard.js';

// Global so every other module can inject FeatureFlagsService without
// importing this module (same pattern as PrismaModule) — the guard itself
// must still only be registered once, which @Global() + a single import in
// AppModule guarantees.
@Global()
@Module({
  providers: [FeatureFlagsService, MaintenanceModeGuard, { provide: APP_GUARD, useExisting: MaintenanceModeGuard }],
  exports: [FeatureFlagsService],
})
export class FeatureFlagsModule {}

import { Global, Module } from '@nestjs/common';

import { PresenceService } from './presence.service.js';
import { RealtimeGateway } from './realtime.gateway.js';

// Global for the same reason as FeatureFlagsModule: almost every feature
// module (messages, connections, notifications) needs to emit an event
// after one of its own writes, and none of them should need to import this
// module just to get a provider every other module also needs.
@Global()
@Module({
  providers: [RealtimeGateway, PresenceService],
  exports: [RealtimeGateway, PresenceService],
})
export class RealtimeModule {}

import { SemanticJobs } from './semantic-jobs.js';
import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { TranslationModule } from '../translation/translation.module.js';
import { DestinyController } from './destiny.controller.js';
import { DestinyService } from './destiny.service.js';
import { DestinyWorker } from './destiny.worker.js';

@Module({
  imports: [NotificationsModule, TranslationModule],
  controllers: [DestinyController],
  providers: [DestinyService, DestinyWorker, SemanticJobs],
  exports: [DestinyService],
})
export class DestinyModule {}

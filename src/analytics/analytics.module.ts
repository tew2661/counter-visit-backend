import { AnalyticsService } from './analytics.service';
import { Module } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller';
import { SitesService } from './sites/sites.service';

@Module({
  controllers: [AnalyticsController],
  providers: [SitesService, AnalyticsService],
})
export class AnalyticsModule {}

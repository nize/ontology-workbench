import { Controller, Get, Inject, Query } from '@nestjs/common';
import { normalizeLanguage } from '@acme/shared';
import { OverviewService } from './overview.service.js';

@Controller('diagram/overview')
export class OverviewController {
  constructor(@Inject(OverviewService) private readonly overview: OverviewService) {}

  @Get()
  getOverview(@Query('workspace') workspace?: string, @Query('lang') lang?: string) {
    return this.overview.getOverview(workspace ?? process.env.DEFAULT_WORKSPACE, normalizeLanguage(lang));
  }
}

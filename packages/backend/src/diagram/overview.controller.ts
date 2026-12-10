import { BadRequestException, Controller, Get, Inject, Query } from '@nestjs/common';
import { isOverviewMethod, normalizeLanguage, OVERVIEW_METHODS } from '@acme/shared';
import { resolveWorkspace } from '../ontologies/context.js';
import { OverviewService } from './overview.service.js';

@Controller('diagram/overview')
export class OverviewController {
  constructor(@Inject(OverviewService) private readonly overview: OverviewService) {}

  @Get()
  getOverview(@Query('workspace') workspace?: string, @Query('lang') lang?: string, @Query('method') method?: string) {
    if (method !== undefined && !isOverviewMethod(method)) {
      throw new BadRequestException(`Unknown overview method. Choose ${OVERVIEW_METHODS.join(', ')}.`);
    }
    return this.overview.getOverview(resolveWorkspace(workspace), normalizeLanguage(lang), method);
  }
}

import { Controller, Get, Inject, Query } from '@nestjs/common';
import type { LanguagesResponse } from '@acme/shared';

import { resolveWorkspace } from '../ontologies/context.js';
import { LanguagesService } from './languages.service.js';

/** `GET /languages` — the language tags the UI can offer as a preferred language. */
@Controller('languages')
export class LanguagesController {
  constructor(@Inject(LanguagesService) private readonly languages: LanguagesService) {}

  @Get()
  getLanguages(@Query('workspace') workspace?: string): Promise<LanguagesResponse> {
    return this.languages.getLanguages(resolveWorkspace(workspace));
  }
}

import { Controller, Get, Inject, Param, Query } from '@nestjs/common';

import { normalizeLanguage } from '@acme/shared';

import { resolveWorkspace } from '../ontologies/context.js';
import { EntitiesService } from './entities.service.js';

@Controller('entities')
export class EntitiesController {
  constructor(@Inject(EntitiesService) private readonly entities: EntitiesService) {}

  @Get('annotation-properties')
  async listAnnotationProperties(
    @Query('workspace') workspace?: string,
    @Query('lang') lang?: string
  ) {
    return this.entities.listAnnotationProperties(resolveWorkspace(workspace), normalizeLanguage(lang));
  }

  // The IRI is an opaque identifier. Express has already decoded the path
  // segment once, which is exactly the encoding the client applied; decoding
  // again would turn a literal %2F in the IRI into "/".
  @Get(':iri')
  async getEntity(
    @Param('iri') iri: string,
    @Query('workspace') workspace?: string,
    @Query('lang') lang?: string
  ) {
    const targetWorkspace = resolveWorkspace(workspace);
    return this.entities.getEntityDetails(iri, targetWorkspace, normalizeLanguage(lang));
  }
}

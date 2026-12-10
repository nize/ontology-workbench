import { BadRequestException, Controller, Get, Inject, Query } from '@nestjs/common';

import { normalizeLanguage } from '@acme/shared';

import { resolveWorkspace } from '../ontologies/context.js';
import { TypesService } from './types.service.js';

@Controller('types')
export class TypesController {
  constructor(@Inject(TypesService) private readonly typesService: TypesService) {}

  @Get('path')
  async getTypePath(@Query('iri') iri?: string, @Query('workspace') workspace?: string, @Query('lang') lang?: string) {
    if (!iri) throw new BadRequestException('Missing iri parameter');
    return this.typesService.getTypePath(iri, resolveWorkspace(workspace), normalizeLanguage(lang));
  }

  @Get('tree')
  async getTypeTree(
    @Query('root') rootParam?: string,
    @Query('depth') depthParam?: string,
    @Query('workspace') workspace?: string,
    @Query('lang') lang?: string,
    @Query('filter') filter?: string
  ) {
    const language = normalizeLanguage(lang);
    const needle = filter?.trim();
    if (needle) {
      return this.typesService.filterTypeTree(needle, resolveWorkspace(workspace), language);
    }

    const decodedRoot = rootParam;
    const depth = depthParam ? Number.parseInt(depthParam, 10) : 1;
    const targetWorkspace = resolveWorkspace(workspace);

    return this.typesService.getTypeTree(decodedRoot, depth, targetWorkspace, language);
  }

  // Individuals whose direct rdf:type is `class`, paged. `class` is an opaque
  // IRI that Express has already decoded once; it must not be decoded again.
  @Get('individuals')
  async getIndividuals(
    @Query('class') classIri?: string,
    @Query('limit') limitParam?: string,
    @Query('offset') offsetParam?: string,
    @Query('workspace') workspace?: string,
    @Query('lang') lang?: string
  ) {
    if (!classIri) {
      throw new BadRequestException('Missing class parameter');
    }
    const limit = limitParam ? Number.parseInt(limitParam, 10) : undefined;
    const offset = offsetParam ? Number.parseInt(offsetParam, 10) : undefined;
    const targetWorkspace = resolveWorkspace(workspace);

    return this.typesService.getIndividuals(classIri, limit, offset, targetWorkspace, normalizeLanguage(lang));
  }
}

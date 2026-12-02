import { Body, Controller, Get, Inject, Put, Query } from '@nestjs/common';
import { SavedDiagramsService } from './saved-diagrams.service.js';

@Controller('diagrams')
export class SavedDiagramsController {
  constructor(@Inject(SavedDiagramsService) private readonly diagrams: SavedDiagramsService) {}

  @Get()
  list(@Query('workspace') workspace?: string) {
    return this.diagrams.list(workspace);
  }

  @Get('by-name')
  load(@Query('name') name?: string, @Query('workspace') workspace?: string) {
    return this.diagrams.load(name, workspace);
  }

  @Put('by-name')
  save(@Body() state: unknown, @Query('name') name?: string, @Query('workspace') workspace?: string) {
    return this.diagrams.save(state, name, workspace);
  }
}

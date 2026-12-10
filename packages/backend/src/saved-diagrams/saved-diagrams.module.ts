import { Module } from '@nestjs/common';
import { SavedDiagramsController } from './saved-diagrams.controller.js';
import { SavedDiagramsService } from './saved-diagrams.service.js';
import { WorkbenchStateModule } from '../state/state.module.js';

@Module({
  imports: [WorkbenchStateModule],
  controllers: [SavedDiagramsController],
  providers: [SavedDiagramsService]
})
export class SavedDiagramsModule {}

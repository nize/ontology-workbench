import { Module } from '@nestjs/common';
import { SavedDiagramsController } from './saved-diagrams.controller.js';
import { SavedDiagramsService } from './saved-diagrams.service.js';
import { createDiagramStore, DIAGRAM_STORE } from './store.js';

@Module({
  controllers: [SavedDiagramsController],
  providers: [
    { provide: DIAGRAM_STORE, useFactory: () => createDiagramStore() },
    SavedDiagramsService
  ]
})
export class SavedDiagramsModule {}

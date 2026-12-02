import { Module } from '@nestjs/common';
import { EntitiesModule } from './entities/entities.module.js';
import { GraphStoreModule } from './sparql/graphStore.module.js';
import { SearchModule } from './search/search.module.js';
import { TypesModule } from './types/types.module.js';
import { DiagramModule } from './diagram/diagram.module.js';
import { SavedDiagramsModule } from './saved-diagrams/saved-diagrams.module.js';
import { LanguagesModule } from './languages/languages.module.js';
import { HealthController } from './health/health.controller.js';

@Module({
  controllers: [HealthController],
  imports: [
    GraphStoreModule.forRoot({ isGlobal: true }),
    EntitiesModule,
    SearchModule,
    TypesModule,
    DiagramModule,
    SavedDiagramsModule,
    LanguagesModule,
  ],
})
export class AppModule {}

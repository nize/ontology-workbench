import { Module } from '@nestjs/common';
import { EntitiesModule } from './entities/entities.module.js';
import { OntologiesModule } from './ontologies/ontologies.module.js';
import { SearchModule } from './search/search.module.js';
import { TypesModule } from './types/types.module.js';
import { DiagramModule } from './diagram/diagram.module.js';
import { SavedDiagramsModule } from './saved-diagrams/saved-diagrams.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { LanguagesModule } from './languages/languages.module.js';
import { HealthController } from './health/health.controller.js';

@Module({
  controllers: [HealthController],
  imports: [
    OntologiesModule,
    EntitiesModule,
    SearchModule,
    TypesModule,
    DiagramModule,
    SavedDiagramsModule,
    SettingsModule,
    LanguagesModule,
  ],
})
export class AppModule {}

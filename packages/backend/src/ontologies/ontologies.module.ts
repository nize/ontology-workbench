import { Controller, Get, Global, Inject, Injectable, Module, RequestMethod, type MiddlewareConsumer, type NestMiddleware, type NestModule } from '@nestjs/common';
import { GraphStoreService } from '../sparql/graphStore.service.js';
import type { GraphStore } from '../sparql/graphStore.js';
import { GRAPH_STORE } from '../sparql/tokens.js';
import { ontologyContext } from './context.js';
import { OntologyCatalog } from './catalog.js';

@Injectable()
class SelectOntology implements NestMiddleware {
  constructor(@Inject(OntologyCatalog) private readonly catalog: OntologyCatalog) {}

  use(req: { query: Record<string, unknown> }, _res: unknown, next: () => void) {
    ontologyContext.run(this.catalog.resolve(req.query.ontology), next);
  }
}

@Controller('ontologies')
class OntologiesController {
  constructor(@Inject(OntologyCatalog) private readonly catalog: OntologyCatalog) {}

  @Get()
  list() { return this.catalog.publicCatalog; }
}

function ontologyReader(): GraphStore {
  function store() {
    const context = ontologyContext.getStore();
    if (!context) throw new Error('Ontology reads require a selected ontology');
    return context.store;
  }
  return {
    select: (...args) => store().select(...args),
    construct: (...args) => store().construct(...args),
    update: async () => { throw new Error('Ontology repositories are read-only in the workbench'); }
  };
}

@Global()
@Module({
  controllers: [OntologiesController],
  providers: [
    { provide: OntologyCatalog, useFactory: () => OntologyCatalog.create() },
    { provide: GRAPH_STORE, useFactory: ontologyReader },
    GraphStoreService
  ],
  exports: [GraphStoreService]
})
export class OntologiesModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(SelectOntology).exclude('ontologies', 'healthz', 'settings').forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }
}
